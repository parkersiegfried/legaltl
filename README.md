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
