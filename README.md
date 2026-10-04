# legaltl

A translator for legalese in contracts. Localhost prototype — see `CLAUDE.md` for the full brief.

## Development

Requires Node.js ≥ 22.12 and pnpm 10.

```sh
pnpm install
cp .env.example .env   # then fill in the values
pnpm db:seed           # create data/legaltl.sqlite with sample vocabulary and [SAMPLE] pages
pnpm dev               # server on http://127.0.0.1:8787, web on http://127.0.0.1:5173
```

| Command             | What it does                                               |
| ------------------- | ---------------------------------------------------------- |
| `pnpm dev`          | Runs the server and web app together                       |
| `pnpm check`        | Typecheck, then lint (ESLint + Prettier), then unit tests  |
| `pnpm test [path]`  | Runs Vitest, optionally limited to a path                  |
| `pnpm format`       | Formats the repo with Prettier                             |
| `pnpm db:migrate`   | Applies pending database migrations                        |
| `pnpm db:seed`      | Migrates, then adds sample vocabulary and `[SAMPLE]` pages |
| `pnpm db:generate`  | Writes a migration after editing `src/db/schema.ts`        |
| `pnpm smoke:models` | Manual: one real classifier + generator call (uses `.env`) |

App settings live in `config/app.yaml` and are validated at startup; the server refuses to start
if the file is invalid. Secrets live in `.env`.

The SQLite database (`database.path`, default `data/legaltl.sqlite`) holds the tag vocabulary, wiki
pages, and the audit log. It never holds uploaded documents. `pnpm db:seed` is safe to re-run: it
only adds missing sample rows and never changes existing ones. The sample pages are placeholders,
not legal content; delete them before real use.

## Query pipeline

`POST /api/query` takes `{ sessionId?, source: "chat" | "highlight", text }`. The classifier labels
the query; code then serves a published wiki page, generates an explanation (audited), posts a
redirect message, or returns the rickroll URL. Queries longer than `query.maxTextChars` (default
20,000) are rejected with `QUERY_TOO_LONG`.

What the generator sees depends on the request:

| Request                  | Contract text sent to the generator                                              |
| ------------------------ | -------------------------------------------------------------------------------- |
| Highlight, `clause`      | The excerpt plus `generator.excerptContextChars` on each side                    |
| Chat, `clause`           | Only the sections the question names ("section 5", "the indemnification clause") |
| `general`                | The full text, or chunk summaries over `generator.maxDocumentTokens`             |
| No document, or no match | None: the question alone                                                         |

Chat clause questions are matched to sections by code, not a model: numbered references
("section 5.1", "Article IV") first, then heading words. If the generator declines or its answer is
cut off at `maxOutputTokens`, the user gets `GENERATOR_REFUSED` or `GENERATOR_OUTPUT_TRUNCATED` and
nothing is audited. Prompts are versioned files in `apps/server/src/prompts/`; the versions used are
logged and stored with each audit record.

## Scanned PDFs (optional OCR)

PDFs without a text layer are rejected with `PDF_NO_TEXT_LAYER` unless local OCR is installed:

- macOS: `brew install ocrmypdf`
- Debian/Ubuntu: `apt install ocrmypdf`

With `ocr.enabled: auto` (the default) the server detects `ocrmypdf` at startup and logs whether
OCR is available. `true` makes it required (startup fails without it); `false` turns it off.
