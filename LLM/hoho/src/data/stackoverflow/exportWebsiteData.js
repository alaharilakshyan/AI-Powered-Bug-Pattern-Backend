import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJsonOr, writeJsonAtomic } from './storage.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(here, '../../..');
const dataDir = path.join(projectRoot, 'data', 'stackoverflow');
const MAX_ANSWERS_PER_QUESTION = 3;

function toAuthor(author) {
  if (!author) return null;
  return {
    display_name: author.display_name ?? null,
    profile_url: author.link ?? null
  };
}

function compareAnswers(a, b) {
  if (a.is_accepted !== b.is_accepted) return a.is_accepted ? -1 : 1;
  if (a.score !== b.score) return b.score - a.score;
  return Date.parse(b.created_at ?? 0) - Date.parse(a.created_at ?? 0);
}

function chooseAnswers(question, answers) {
  const sorted = [...answers].sort(compareAnswers);
  const selected = [];
  const accepted = sorted.find((answer) => answer.answer_id === question.accepted_answer_id || answer.is_accepted);
  if (accepted) selected.push(accepted);

  for (const answer of sorted) {
    if (selected.length >= MAX_ANSWERS_PER_QUESTION) break;
    if (!selected.some((item) => item.answer_id === answer.answer_id)) selected.push(answer);
  }

  return selected.sort(compareAnswers).map((answer) => ({
    answer_id: answer.answer_id,
    body_html: answer.body_html,
    score: answer.score,
    is_accepted: answer.is_accepted,
    created_at: answer.created_at,
    url: answer.link,
    content_license: answer.content_license,
    author: toAuthor(answer.author)
  }));
}

async function main() {
  const questionsData = await readJsonOr(path.join(dataDir, 'processed', 'questions.json'), null);
  const answersData = await readJsonOr(path.join(dataDir, 'processed', 'answers.json'), null);
  if (!questionsData?.records || !answersData?.records) {
    throw new Error('Processed question and answer files are missing. Run npm run ingest:stackoverflow first.');
  }

  const answersByQuestion = new Map();
  for (const answer of answersData.records) {
    const current = answersByQuestion.get(answer.question_id) ?? [];
    current.push(answer);
    answersByQuestion.set(answer.question_id, current);
  }

  const questions = questionsData.records.map((question) => ({
    question_id: question.question_id,
    title: question.title,
    body_html: question.body_html,
    tags: question.tags,
    collected_via_tags: question.collected_via_tags,
    score: question.score,
    answer_count: question.answer_count,
    accepted_answer_id: question.accepted_answer_id,
    is_answered: question.is_answered,
    created_at: question.created_at,
    url: question.link,
    content_license: question.content_license,
    author: toAuthor(question.author),
    answers: chooseAnswers(question, answersByQuestion.get(question.question_id) ?? [])
  }));

  const selectedAnswerCount = questions.reduce((total, question) => total + question.answers.length, 0);
  const output = {
    schema_version: 1,
    generated_at: new Date().toISOString(),
    source: 'Stack Overflow via Stack Exchange API v2.3',
    attribution_required: true,
    selection: {
      answers_per_question: MAX_ANSWERS_PER_QUESTION,
      order: 'accepted answer first, then highest score, then most recent',
      total_source_answers: answersData.records.length,
      selected_answers: selectedAnswerCount
    },
    question_count: questions.length,
    questions
  };

  const outputPath = path.join(dataDir, 'website-upload.json');
  await writeJsonAtomic(outputPath, output);
  console.log(`Created ${path.relative(projectRoot, outputPath)}`);
  console.log(`${questions.length} questions, ${selectedAnswerCount} selected answers`);
}

main().catch((error) => {
  console.error(`Website export failed: ${error.message}`);
  process.exitCode = 1;
});
