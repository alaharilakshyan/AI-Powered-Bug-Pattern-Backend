import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStackExchangeClient } from './api.js';
import { mergeById, readJsonOr, writeJsonAtomic } from './storage.js';

const DEFAULT_TAGS = ['java', 'python', 'javascript', 'reactjs', 'spring', 'sql'];
const DEFAULT_PER_TAG = 30;
const PAGE_SIZE_MAX = 100;
// Smaller batches keep unauthenticated requests below the API's page-25 restriction.
const ANSWER_ID_BATCH_SIZE = 10;
const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(here, '../../..');

function usage() {
  return `Usage: npm run ingest:stackoverflow -- [options]

Options:
  --tags java,python,...   Stack Overflow tags (default: ${DEFAULT_TAGS.join(',')})
  --per-tag N              Maximum questions to fetch for each tag (default: ${DEFAULT_PER_TAG}; max: 300)
  --output-dir PATH        Data directory (default: ./data/stackoverflow)
  --help                   Show this help

Optional environment variable:
  STACKEXCHANGE_KEY        Stack Exchange API key for a larger quota
`;
}

function parseArgs(argv) {
  const options = { tags: DEFAULT_TAGS, perTag: DEFAULT_PER_TAG, outputDir: path.join(projectRoot, 'data', 'stackoverflow') };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') return { ...options, help: true };
    if (arg === '--tags') {
      options.tags = String(argv[++i] ?? '').split(',').map((tag) => tag.trim().toLowerCase()).filter(Boolean);
    } else if (arg === '--per-tag') {
      options.perTag = Number(argv[++i]);
    } else if (arg === '--output-dir') {
      options.outputDir = path.resolve(argv[++i] ?? '');
    } else {
      throw new Error(`Unknown option: ${arg}\n\n${usage()}`);
    }
  }

  if (!options.tags.length || options.tags.some((tag) => !/^[a-z0-9.+#-]+$/.test(tag))) {
    throw new Error('Provide one or more valid Stack Overflow tags with --tags.');
  }
  if (!Number.isInteger(options.perTag) || options.perTag < 1 || options.perTag > 300) {
    throw new Error('--per-tag must be a whole number between 1 and 300.');
  }
  if (new Set(options.tags).size !== options.tags.length) {
    options.tags = [...new Set(options.tags)];
  }

  return options;
}

function timestampRunId() {
  return new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-');
}

function pad(value) {
  return String(value).padStart(3, '0');
}

function questionRecord(question, now) {
  return {
    question_id: question.question_id,
    title: question.title,
    body_html: question.body,
    tags: question.tags ?? [],
    collected_via_tags: question.collected_via_tags ?? [],
    score: question.score ?? 0,
    answer_count: question.answer_count ?? 0,
    accepted_answer_id: question.accepted_answer_id ?? null,
    is_answered: question.is_answered ?? false,
    created_at: question.creation_date ? new Date(question.creation_date * 1000).toISOString() : null,
    last_activity_at: question.last_activity_date ? new Date(question.last_activity_date * 1000).toISOString() : null,
    link: question.link,
    content_license: question.content_license ?? null,
    author: question.owner ? {
      user_id: question.owner.user_id ?? null,
      display_name: question.owner.display_name ?? null,
      link: question.owner.link ?? null
    } : null,
    source: 'Stack Overflow',
    fetched_at: now
  };
}

function answerRecord(answer, acceptedAnswerIds, now) {
  return {
    answer_id: answer.answer_id,
    question_id: answer.question_id,
    body_html: answer.body,
    score: answer.score ?? 0,
    is_accepted: answer.is_accepted ?? acceptedAnswerIds.get(answer.question_id) === answer.answer_id,
    created_at: answer.creation_date ? new Date(answer.creation_date * 1000).toISOString() : null,
    last_activity_at: answer.last_activity_date ? new Date(answer.last_activity_date * 1000).toISOString() : null,
    link: `https://stackoverflow.com/a/${answer.answer_id}`,
    question_link: `https://stackoverflow.com/questions/${answer.question_id}`,
    content_license: answer.content_license ?? null,
    author: answer.owner ? {
      user_id: answer.owner.user_id ?? null,
      display_name: answer.owner.display_name ?? null,
      link: answer.owner.link ?? null
    } : null,
    source: 'Stack Overflow',
    fetched_at: now
  };
}

function mergeQuestion(previous, current) {
  if (!previous) return current;
  return {
    ...previous,
    ...current,
    collected_via_tags: [...new Set([...(previous.collected_via_tags ?? []), ...(current.collected_via_tags ?? [])])]
  };
}

function mergeAnswer(previous, current) {
  return previous ? { ...previous, ...current } : current;
}

async function fetchQuestions(client, tags, perTag, runId) {
  const allQuestions = new Map();
  const byTag = new Map();

  for (const tag of tags) {
    const tagQuestions = [];
    let page = 1;
    let hasMore = true;

    while (tagQuestions.length < perTag && hasMore) {
      const pageSize = Math.min(PAGE_SIZE_MAX, perTag - tagQuestions.length);
      const response = await client.get('questions', {
        order: 'desc',
        sort: 'votes',
        tagged: tag,
        pagesize: pageSize,
        page,
        filter: 'withbody'
      }, {
        method: 'questions',
        runId,
        snapshotPrefix: 'questions',
        snapshotName: `${tag}-page-${pad(page)}`
      });

      const items = response.items ?? [];
      tagQuestions.push(...items);
      for (const question of items) {
        const existing = allQuestions.get(question.question_id);
        allQuestions.set(question.question_id, existing
          ? { ...existing, collected_via_tags: [...new Set([...existing.collected_via_tags, tag])] }
          : { ...question, collected_via_tags: [tag] });
      }

      hasMore = Boolean(response.has_more) && items.length > 0;
      page += 1;
    }

    byTag.set(tag, tagQuestions);
    console.log(`Fetched ${tagQuestions.length} questions for [${tag}].`);
  }

  return { questions: [...allQuestions.values()], byTag };
}

async function fetchAnswers(client, questions, runId) {
  const questionIds = [...new Set(questions.map((question) => question.question_id))];
  const answerItems = [];

  for (let offset = 0; offset < questionIds.length; offset += ANSWER_ID_BATCH_SIZE) {
    const batch = questionIds.slice(offset, offset + ANSWER_ID_BATCH_SIZE);
    const batchNumber = Math.floor(offset / ANSWER_ID_BATCH_SIZE) + 1;
    const ids = batch.join(';');
    let page = 1;
    let hasMore = true;

    while (hasMore) {
      const response = await client.get(`questions/${ids}/answers`, {
        order: 'desc',
        sort: 'votes',
        pagesize: PAGE_SIZE_MAX,
        page,
        filter: 'withbody'
      }, {
        method: 'answers-on-questions',
        runId,
        snapshotPrefix: 'answers',
        snapshotName: `batch-${pad(batchNumber)}-page-${pad(page)}`
      });

      const items = response.items ?? [];
      answerItems.push(...items);
      hasMore = Boolean(response.has_more) && items.length > 0;
      page += 1;
    }

    console.log(`Fetched answers for question batch ${batchNumber} (${batch.length} questions).`);
  }

  return answerItems;
}

async function saveProcessedData(dataDir, questions, answers) {
  const now = new Date().toISOString();
  const questionsPath = path.join(dataDir, 'processed', 'questions.json');
  const answersPath = path.join(dataDir, 'processed', 'answers.json');
  const previousQuestions = await readJsonOr(questionsPath, { schema_version: 1, records: [] });
  const previousAnswers = await readJsonOr(answersPath, { schema_version: 1, records: [] });
  const acceptedAnswerIds = new Map(questions.map((question) => [question.question_id, question.accepted_answer_id]));
  const normalizedQuestions = questions.map((question) => questionRecord(question, now));
  const normalizedAnswers = answers.map((answer) => answerRecord(answer, acceptedAnswerIds, now));
  const mergedQuestions = mergeById(previousQuestions.records, normalizedQuestions, 'question_id', mergeQuestion);
  const mergedAnswers = mergeById(previousAnswers.records, normalizedAnswers, 'answer_id', mergeAnswer);

  await writeJsonAtomic(questionsPath, { schema_version: 1, updated_at: now, source: 'Stack Exchange API v2.3', records: mergedQuestions });
  await writeJsonAtomic(answersPath, { schema_version: 1, updated_at: now, source: 'Stack Exchange API v2.3', records: mergedAnswers });

  return { questionsPath, answersPath, questionCount: mergedQuestions.length, answerCount: mergedAnswers.length };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(usage());
    return;
  }

  const dataDir = path.resolve(options.outputDir);
  const runId = timestampRunId();
  const client = createStackExchangeClient({ dataDir, apiKey: process.env.STACKEXCHANGE_KEY });

  console.log(`Starting Stack Overflow pilot: ${options.tags.length} tags × up to ${options.perTag} questions.`);
  console.log(`Raw responses: ${path.join(dataDir, 'raw')}`);

  const { questions } = await fetchQuestions(client, options.tags, options.perTag, runId);
  const answers = await fetchAnswers(client, questions, runId);
  const saved = await saveProcessedData(dataDir, questions, answers);

  const summary = {
    run_id: runId,
    fetched_questions: questions.length,
    fetched_answers: answers.length,
    total_stored_questions: saved.questionCount,
    total_stored_answers: saved.answerCount,
    questions_file: path.relative(projectRoot, saved.questionsPath),
    answers_file: path.relative(projectRoot, saved.answersPath),
    raw_directory: path.relative(projectRoot, path.join(dataDir, 'raw'))
  };
  await writeJsonAtomic(path.join(dataDir, 'processed', 'last-run.json'), summary);

  console.log('\nIngestion complete.');
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((error) => {
  console.error(`Ingestion failed: ${error.message}`);
  process.exitCode = 1;
});
