# Website upload guide for the Stack Overflow pilot

## Files to use

Upload **`website-upload.json`** to the website project. It is generated from the processed pilot and groups each question with up to three answer candidates:

1. The accepted answer, when available.
2. The highest-scored remaining answers, with recent answers breaking score ties.

This keeps the website file smaller than the complete raw API archive while retaining useful evidence. Each question and answer includes its source URL, author details when available, score, and license field.

Keep `raw/` as the source archive. Do not upload the raw snapshots to the browser-facing website; they are for reprocessing and audit.

## Regenerate after fetching newer data

From the project root:

```bash
npm run ingest:stackoverflow
npm run export:website-data
```

The export overwrites `data/stackoverflow/website-upload.json` with the latest processed records.

## Quick demo: serve it as a static website file

In the **frontend repository**, create `public/data/` and copy `website-upload.json` there, naming it `bug-knowledge.json`:

```text
frontend/
  public/
    data/
      bug-knowledge.json
```

After redeploying the frontend, the browser can load it at `/data/bug-knowledge.json`:

```js
const response = await fetch('/data/bug-knowledge.json');
if (!response.ok) throw new Error('Could not load BugGraph knowledge data');
const knowledge = await response.json();
```

For a demo with this small pilot, the frontend can match the submitted error against question titles, bodies, and tags, then display the selected answer candidates. This makes the entire pilot publicly downloadable. For a real deployment, store the records behind the backend and have the website call a search endpoint so it returns only relevant matches.

Example request contract for that backend endpoint:

```http
POST /api/solutions/search
Content-Type: application/json
```

```json
{
  "error": "ArrayIndexOutOfBoundsException",
  "language": "java",
  "code": "for (int i = 0; i <= arr.length; i++) { ... }"
}
```

The backend should rank relevant questions/answers and return one recommended fix with its evidence. Never put database credentials or private API keys in frontend code.

## Required source display

When showing an answer, display a visible link to the original question and answer, and the author attribution when present. Keep and show the record's `content_license` value. Some records may have a null license field; do not guess a license for them. Refresh that post's metadata from the API or show only a short match with a link to the original until its license is confirmed. The Stack Exchange API terms require applications to visually identify Stack Exchange as the content source. Review the [API terms](https://stackapps.com/legal/api-terms-of-use) before publishing.

The post bodies are HTML from Stack Overflow. Do not insert `body_html` directly with `innerHTML` or an equivalent unsafe renderer. Sanitize it with a trusted HTML sanitizer, or convert it to plain text and render it as text.

## Dataset layout

- `schema_version`: upload-file format version.
- `selection`: explains how answer candidates were selected.
- `questions`: question objects with `question_id`, `title`, `body_html`, `tags`, `score`, `url`, `content_license`, `author`, and `answers`.
- `answers`: up to three answer objects with `answer_id`, `body_html`, `score`, `is_accepted`, `url`, `content_license`, and `author`.

This file is a pilot retrieval dataset. It is not yet connected to the deployed site's backend or database.
