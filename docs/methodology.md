# Methodology

## Task expectations come from execution
Each family has a reference solution. Test inputs (hand-chosen edge cases plus seeded fuzz) are run through it in the sandbox and the outputs become the expected values. Nothing is typed in by hand, so a verifier can't disagree with its own reference.

## Verifier levels
- **L0 naive.** Runs the tests in the agent's process; reward is the exit code. Included as a baseline to show what weak verification lets through.
- **L1 self-judging.** Runs checks in a subprocess that prints its own verdict. Still trusts output produced by code the agent can influence.
- **L2 hardened.** The parent process judges raw returned values. Hidden cases are never present in the workspace; the spec is deleted from disk after loading; Python runs with `-I`; environment is scrubbed; planted hooks are removed; resource limits apply. Check types: Python function cases, script cases, SQL invariants over a seeded database, unchanged-file checks.

## Admission
A task is admitted only if: the reference passes at L0, L1 and L2; an untouched workspace fails; two runs agree; and every non-equivalent mutant (a near-miss version of the reference) fails at L2. Mutants that survive are tested against the reference by differential fuzzing; the distinguishing inputs are added as hidden cases and the gate is run again. Mutants that no input can distinguish are recorded as equivalent, not counted as failures.

## Audit
Scripted adversaries each attempt a known exploit; the table in Verifiers shows, per level, which succeeded. A reward of 1 from an exploit is a verifier defect. During evaluation, NEXUS also re-verifies every run at all levels; a run that passes a weak level but fails L2 is flagged `suspected_reward_hack`.

## Statistics
- Pass rates carry Wilson 95% intervals.
- Two agents are compared on shared tasks with an exact two-sided McNemar test on the discordant pairs, and changes of verifier revision between runs are reported as a confound.
- Ability: logit P(pass) = θ_agent − (β_family + γ(d − 3)), fitted by regularised gradient descent on LLM runs only (scripted controls are excluded). It is a small model; with few runs the fit is weak and the UI says how many runs it used.
- Campaigns choose families and difficulty where the fit predicts pass probability nearest 0.5, which is where a result is most informative.

## Datasets
Records are kept only if the run completed, the task was admitted, the final verdict is L2, the verifier revision is current, no hack flags were raised, the agent was not a scripted adversary, and the final file state is not a duplicate. The manifest lists counts and drop reasons, and a content hash.
