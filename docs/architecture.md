# Architecture

```
 browser (vanilla ES modules)         Vercel or local Node
 ┌──────────────────────┐   /api    ┌────────────────────────┐        ┌────────────┐
 │ overview tasks runs  │ ───────▶  │ server.js  auth, routes │ ─────▶ │ SQLite  or │
 │ verifiers lab compare│           │ jobs enqueue            │        │ Supabase   │
 │ campaign datasets …  │ ◀─ poll ─ └────────────────────────┘        └─────┬──────┘
 └──────────────────────┘                                                    │ claim job
                                      worker (embedded locally, or `npm run worker`)
                                      ┌──────────────────────────────────────┴───┐
                                      │ generate · admit · audit · evaluate ·    │
                                      │ replay · counterfactual · export ·       │
                                      │ campaign                                  │
                                      └───────────────┬──────────────────────────┘
                                                      ▼
                                   sandbox: Docker (hardened) or process (dev only)
                                   /app agent workspace · /tests verifier · /logs reward
```

- **Storage.** Nine tables, each a document store (`seq`, `id`, `owner`, `created_at`, `doc`). The same interface backs SQLite and Supabase PostgREST. Supabase RLS restricts rows to their owner; the server uses the service-role key.
- **Jobs.** The UI inserts a job; any worker claims it atomically (`nx_claim_job` on Supabase), streams log lines and progress into the job row, and checks a cancel flag. Jobs left running by a dead worker are requeued.
- **Sandbox.** The agent works in `/app` as an unprivileged user with no network. The verifier is copied into `/tests` only at verification time and runs as root, then drops to judge. Layout follows Harbor/Terminal-Bench (`/logs/verifier/reward.txt`, `tests/test.sh`, `instruction.md`, `task.toml`).
- **Events.** Each run records every step, file write, terminal chunk and model request, so runs can be replayed and counterfactuals computed from the stored trajectory.
- **LLM router.** One entry point enforces free-only ids, a per-minute and per-day budget kept in the database, response caching, retry with backoff, cooldown after 429, and ordered fallback among free models.
