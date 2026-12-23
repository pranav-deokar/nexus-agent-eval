# Troubleshooting

- **`node:sqlite` not found / Node too old.** Install Node 22.13 or newer.
- **Sandbox shows "Process (development only)".** Docker isn't reachable. Start Docker Desktop with WSL integration, then Settings → Re-detect Docker. Run `npm run setup` to pull the image.
- **Docker permission denied (WSL).** Add your user to the `docker` group or use Docker Desktop's WSL integration.
- **"No LLM provider configured".** Set `OPENROUTER_API_KEY` or `LOCAL_LLM_BASE_URL` in `.env` and restart.
- **429 or budget exhausted.** Free models are rate limited. NEXUS waits, falls back to other free models, then stops; the daily budget resets at UTC midnight. Raise `OPENROUTER_DAILY_BUDGET` only if your account allows it.
- **Vercel deploy shows no data / jobs stay queued.** Supabase variables must be set on Vercel, and a worker (`npm run worker`) must be running with the same variables.
- **Supabase 401/404 on `/rpc/nx_patch`.** Run `supabase/migrations/0001_nexus.sql` and confirm you used the service-role key on the server.
- **Jobs stuck "running".** A worker died; they are requeued after a timeout, or cancel them in the UI.
- **Port in use.** Set `PORT` in `.env`.
