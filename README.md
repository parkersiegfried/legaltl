# legaltl

A translator for legalese in contracts. Localhost prototype — see `CLAUDE.md` for the full brief.

## Development

Requires Node.js ≥ 22.12 and pnpm 10.

```sh
pnpm install
cp .env.example .env   # then fill in the values
pnpm dev               # server on http://127.0.0.1:8787, web on http://127.0.0.1:5173
```

| Command             | What it does                                               |
| ------------------- | ---------------------------------------------------------- |
| `pnpm dev`          | Runs the server and web app together                       |
| `pnpm check`        | Typecheck, then lint (ESLint + Prettier), then unit tests  |
| `pnpm test [path]`  | Runs Vitest, optionally limited to a path                  |
| `pnpm format`       | Formats the repo with Prettier                             |
| `pnpm db:migrate`   | Applies database migrations _(Phase 2)_                    |
| `pnpm db:seed`      | Seeds sample vocabulary and pages _(Phase 2)_              |
| `pnpm smoke:models` | Manual: one real classifier + generator call (uses `.env`) |

App settings live in `config/app.yaml` and are validated at startup; the server refuses to start
if the file is invalid. Secrets live in `.env`.
