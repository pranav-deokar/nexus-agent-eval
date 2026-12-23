# HTTP API

All routes are under `/api`. Send `Authorization: Bearer <token>` from `POST /api/auth/login` (`{"key": "..."}` locally, `{"email","password"}` with Supabase). Downloads also accept `?token=`.

| Route | Purpose |
|---|---|
| `GET /config` | mode (local/supabase), version |
| `POST /auth/login`, `/auth/signup` | sign in (signup only if enabled) |
| `GET /status` | database, sandbox backend, workers, quota |
| `GET /families`, `/hacks`, `/models` | catalogues; `POST /models/test` sends one test request |
| `GET /tasks`, `/tasks/:id`; `DELETE /tasks/:id` | tasks |
| `POST /jobs` `{type, params}` | types: generate, evaluate, audit, repair, replay, counterfactual, export, campaign |
| `GET /jobs`, `/jobs/:id`; `POST /jobs/:id/cancel` | job state, log, result |
| `GET /runs`, `/runs/:id`, `/runs/:id/events?after=` | runs and their event stream |
| `GET /audits` | verifier audits |
| `GET /analytics/overview`, `/compare?a=&b=`, `/drift?agent=`, `/groups` | analysis; `a`/`b` are `agent:<label>` or `exp:<name>` |
| `GET /report` | markdown research report |
| `GET /exports`, `/exports/:id/preview/:file`, `/exports/:id/download/:file` | datasets |

Errors are `{ "error": "message" }` with an HTTP status.
