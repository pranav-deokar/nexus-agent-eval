# NEXUS

Executable evaluation infrastructure for coding agents. NEXUS generates stateful software-engineering tasks, checks that their verifiers can't be fooled, runs agents against them in sandboxes, and turns the verified results into training data.

The question it tries to answer is not "what score did the model get" but "can I trust this score". Every task's verifier is attacked before it is used, and every run is checked at three verifier strengths so that reward hacking shows up as a measurable gap.

No npm dependencies. Node 22.13+ and Python 3 are enough.

## Run it

```bash
npm run setup     # checks Node/Python/Docker, writes .env with a random access key, runs a self-test
npm start         # http://localhost:8787, sign in with NEXUS_ACCESS_KEY from .env
```

Windows 11: run inside WSL2 (Ubuntu) with Docker Desktop's WSL integration on. Memory use is small: one Node process plus short-lived 512 MB sandboxes.

Without Docker NEXUS falls back to a process sandbox. It limits CPU, memory and network but is **not a security boundary**; use it to try NEXUS, and use Docker before running anything a model wrote.

A first session: Overview → "Run the reference experiment" generates tasks, runs the control agents (reference solution, empty attempt, reward hackers) and fills the plate with real results. Add `OPENROUTER_API_KEY` (free models only) or a local Ollama URL to `.env` to run LLM agents from Runs.

## What it does

| Area | What is implemented |
|---|---|
| Task generation | 7 families (intervals, semver, durations, word wrap, config parsing, log statistics as a shell script, SQL repair with database state), difficulty 1-5, seeded and deterministic. Expected outputs are produced by running a reference solution, never hand-written. |
| Admission gate | A task is only admitted if the reference passes at every verifier level, an empty workspace fails, results are deterministic, and every non-equivalent near-miss mutant is rejected. Escaped mutants trigger automatic verifier repair by differential testing. |
| Verifier hardening | L0 naive (exit code), L1 self-judging, L2 hardened (parent judges raw values, hidden cases, spec removed from disk, isolated interpreter, scrubbed environment). |
| Audit | 7 reward-hack probes (spec reading, `__eq__` override, printing a verdict, exit 0, patching JSON, hardcoding visible and leaked cases) plus mutants, at all three levels. |
| Agents | LLM agents (one-shot or step-by-step with bash/write actions) over OpenRouter free models or a local OpenAI-compatible server; scripted controls and adversaries. |
| Analysis | Wilson intervals, exact McNemar on paired tasks, an item-response fit of agent ability against family and difficulty, frontier targeting, drift and flakiness. |
| Lab | Deterministic replay of a run, counterfactuals (drop, truncate, swap, scrub environment), necessary vs redundant steps. |
| Campaigns | Fit the ability model, generate tasks where predicted pass rate is nearest 50%, run, refit. |
| Datasets | SFT, preference pairs (including verified near-miss solutions as hard negatives), RL rollouts, Harbor/Terminal-Bench task bundle, with a QA manifest saying what was dropped and why. |
| Infrastructure | Job queue with cancel and resume of stale jobs, worker process, free-tier request budgeting with cache, retry, cooldown and fallback. |

## Interface

Dark-only "obsidian command center". Every page has a real-data visualization, no build step, and all libraries are vendored in `public/vendor/` (works offline, no CDN):
- **Three.js r170** (MIT) draws the intelligence core (Overview), capability landscape (Tasks), run and swarm graphs (Runs), counterfactual tree (Lab), campaign spine and data lineage (Datasets). Scenes are built from your tasks, runs, jobs and exports. The sign-in scene is labeled illustrative.
- **GSAP 3.12** ("no charge" license, see gsap.com/standard-license) drives transitions and count-ups.
- Drag to orbit, click nodes to open them. **Effects: full/lite** in the top bar turns off particles and heavy motion; `prefers-reduced-motion` does the same automatically. Without WebGL each scene shows a text fallback.
- Dataset exports now record per-run lineage (`qa.disposition`), which the lineage scene reads. Rebuild a dataset to see it for older ones.

## Verified vs not verified

Tested here, with real executions (`npm test`, 20+ tests):
- All 7 families: reference passes the hardened verifier, empty attempt fails.
- Determinism, admission gate, audit: the hardened verifier blocked every hack and every mutant; the naive one let most through (`npm run reference` prints the numbers).
- API auth, job lifecycle, path traversal, security headers.
- LLM agent code path (prompting, parsing, writing files, verification) against a local stub server that replays the reference solution. This checks plumbing, not model quality.
- UI loaded in headless Chromium (software WebGL) at 1280x720 and 390x800: every view renders without console errors; orbit, effects toggle, command palette and reduced-motion checked.

**Not tested in the build environment**, so treat as unverified until you run it:
- The **Docker sandbox**. The code applies `--network none`, `--cap-drop ALL`, `no-new-privileges`, read-only root, pid/memory/CPU limits and a non-root agent user, but the image could not be pulled where this was built. Run `npm run setup` and then `npm run reference` on your machine and compare with the process backend.
- **OpenRouter** and **Ollama** with real models. No pass rates for real models are claimed anywhere.
- **Supabase** (migration, RLS, RPCs, auth) and **Vercel** deployment.
- 3D performance on real GPUs and older laptops. Only software rendering was tried; the renderer lowers its resolution when frames are slow.
- Campaign scene with a live campaign job (only its empty state was viewed).
- Post-training: NEXUS exports datasets; it does not train models.

## Deploy

Vercel hosts the UI and API; sandboxes cannot run there. Jobs go through Supabase and a worker on your machine executes them.

1. Create a Supabase project (free tier), run `supabase/migrations/0001_nexus.sql` in the SQL editor.
2. Deploy this folder to Vercel with `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, optionally `OPENROUTER_API_KEY`. Create users in Supabase Auth (or set `NEXUS_ALLOW_SIGNUP=1`).
3. On your machine, put the same Supabase variables in `.env` and run `npm run worker`. The Settings page shows the worker once it connects.

The service-role key must only exist on Vercel and the worker, never in the browser.

## Free-tier limits

OpenRouter free models allow about 20 requests/min and 50/day (1000/day after buying $10 of credit). NEXUS keeps its own budget (`OPENROUTER_RPM`, `OPENROUTER_DAILY_BUDGET`), caches identical requests, and refuses any model id that is not `:free` or local. It never falls back to a paid model. Supabase free projects pause after a week of inactivity.

## Docs

- [docs/architecture.md](docs/architecture.md): components, data flow, sandbox layout
- [docs/methodology.md](docs/methodology.md): verifier levels, admission, statistics
- [docs/api.md](docs/api.md): HTTP API
- [docs/troubleshooting.md](docs/troubleshooting.md)

MIT licensed.
