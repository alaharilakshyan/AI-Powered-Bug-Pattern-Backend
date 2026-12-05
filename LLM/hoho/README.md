# BugGraph Stack Overflow pilot ingestion

This workspace starts with the data-acquisition milestone from the project notes. The linked BugGraph repository is a Node.js CLI/workstation client; it does not currently contain the central database schema. This tool therefore stores a small pilot as versioned raw API JSON plus deduplicated processed JSON, keeping the source IDs and attribution needed for a later database import.

## Fetch and store a pilot

Requires Node.js 18.17 or newer. No npm packages are required.

```bash
npm run ingest:stackoverflow
```

The default run fetches up to 30 high-vote questions for each of `java`, `python`, `javascript`, `reactjs`, `spring`, and `sql`, then fetches their answers. This caps the pilot at 180 questions before cross-tag deduplication.

You can reduce or expand the pilot:

```bash
npm run ingest:stackoverflow -- --tags java,python,javascript --per-tag 20
```

An optional Stack Exchange API key can be set in the environment to increase the request quota:

```bash
export STACKEXCHANGE_KEY='your-api-key'
npm run ingest:stackoverflow
```

Answer lookups use batches of ten question IDs so the unauthenticated pilot stays below the API's page-25 restriction. If your account or IP hits a separate quota limit, add a Stack Exchange API key and rerun; fetched raw responses are cached for one minute.

## Where the data goes

- `data/stackoverflow/raw/questions/` and `data/stackoverflow/raw/answers/` contain timestamped, unmodified API response snapshots.
- `data/stackoverflow/raw/cache-index.json` points to responses cached for one minute to avoid repeated identical requests.
- `data/stackoverflow/processed/questions.json` and `answers.json` are idempotently merged by source ID. Running the importer again updates existing IDs and adds new ones.
- `data/stackoverflow/processed/last-run.json` records the latest run summary.

Question and answer bodies remain in the API's HTML form so code blocks and source formatting are not lost. The raw response is retained alongside the normalized records.

## Attribution and next integration step

Each processed record retains its Stack Overflow URL, author display name and profile URL when supplied, source ID, and `content_license`. Keep these fields with any solution surfaced by BugGraph and visibly attribute the source. Stack Exchange API responses include a `backoff` field that this importer honors; its one-minute request cache also avoids repeating an identical query too soon. The API's body fields are included with its `withbody` filter.

The next milestone is a small importer from these JSON files into the actual backend database. The linked workstation repository only has a client-side API wrapper; it does not define the target database/schema. Once the backend repository or schema is available, map these records into it rather than adding a second database to the CLI.

See [Stack Exchange API filters](https://api.stackexchange.com/docs/filters), [API throttles](https://api.stackexchange.com/docs/throttle), [answers on questions](https://api.stackexchange.com/docs/answers-on-questions), and [API terms](https://stackapps.com/legal/api-terms-of-use).
