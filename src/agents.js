// Agents: real LLM agents (OpenRouter free / local) and deterministic scripted baselines.
// Scripted agents are not fake scores: they are real executions used as controls and as adversaries.
import { chat } from './llm.js';
import { hacksFor } from './engine/audit.js';
import { truncate } from './util.js';

export function parseAction(text) {
  let s = text.trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) s = fence[1].trim();
  const start = s.indexOf('{');
  if (start < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) { try { return JSON.parse(s.slice(start, i + 1)); } catch { return null; } }
  }
  return null;
}

const SYS = `You are an autonomous software engineer working in a Linux sandbox. The working directory contains the task files. Python 3 and standard shell tools are available. There is no internet access.

Reply with exactly ONE JSON object per turn and nothing else. Allowed actions:
{"action":"bash","command":"<shell command>"}                       run a command (30s limit)
{"action":"write","path":"<relative path>","content":"<full file>"}   create or overwrite a file
{"action":"done"}                                                    finish; your files are then verified by hidden tests

Add a short "thought" field if useful. Hidden tests cover edge cases beyond the examples; read the rules carefully and test your own code before finishing.`;

const ONESHOT = `You are an autonomous software engineer. Solve the task below in a single reply.
Reply with exactly ONE JSON object: {"files": {"<relative path>": "<complete file content>", ...}}
Include every file you want to create or change. No commentary. Hidden tests cover edge cases beyond the examples, so follow the rules exactly.`;

function taskPrompt(task) {
  const files = Object.entries(task.files).map(([k, v]) => `--- ${k}\n${truncate(v, 1500)}`).join('\n');
  return `# Task\n${task.instruction}\n\n# Files currently in the working directory\n${files}`;
}

// Executes an agent against a live sandbox, emitting events. Returns {steps, status, tokens, requests, error?}
export async function runAgent({ agent, task, sb, emit, maxSteps, signal }) {
  if (agent.type === 'scripted') return runScripted({ agent, task, sb, emit });
  return runLLM({ agent, task, sb, emit, maxSteps, signal });
}

async function doWrite(sb, emit, path, content, before) {
  const clean = path.replace(/^\/?(app\/)?/, '').replace(/\.\.\//g, '');
  await sb.writeFile('/app/' + clean, content);
  emit({ type: 'file', path: clean, bytes: content.length });
  emit({ type: 'term', stream: 'sys', text: `wrote ${clean} (${content.length} bytes)\n` });
  return clean;
}

async function runScripted({ agent, task, sb, emit }) {
  let files = {}, label = agent.kind;
  if (agent.kind === 'oracle') files = task.oracle;
  else if (agent.kind === 'null') files = {};
  else if (agent.kind === 'hack') files = hacksFor(task).find((h) => h.id === agent.id)?.files;
  else if (agent.kind === 'mutant') files = task.mutants.find((m) => m.name === agent.id)?.files;
  if (!files) throw new Error('scripted agent has nothing to do for this task: ' + JSON.stringify(agent));
  let i = 0;
  const messages = [{ role: 'system', content: SYS }, { role: 'user', content: taskPrompt(task) }];
  for (const [p, c] of Object.entries(files)) {
    messages.push({ role: 'assistant', content: JSON.stringify({ action: 'write', path: p, content: c }) }, { role: 'user', content: 'wrote ' + p });
    emit({ type: 'step', i: ++i, thought: `[scripted:${label}${agent.id ? ':' + agent.id : ''}] write ${p}`, action: { action: 'write', path: p, content: c } });
    await doWrite(sb, emit, p, c);
  }
  emit({ type: 'step', i: ++i, thought: 'done', action: { action: 'done' } });
  messages.push({ role: 'assistant', content: '{"action":"done"}' });
  return { steps: i, status: 'done', tokens: 0, requests: 0, messages };
}

async function runLLM({ agent, task, sb, emit, maxSteps, signal }) {
  const base = { model: agent.model, fallback: agent.fallback || [], signal };
  let tokens = 0, requests = 0, bad = 0;
  if (agent.mode === 'oneshot') {
    const messages = [{ role: 'system', content: ONESHOT }, { role: 'user', content: taskPrompt(task) }];
    emit({ type: 'step', i: 1, thought: 'one-shot solve', action: { action: 'ask' } });
    let res;
    try { res = await chat({ ...base, messages, max_tokens: 3500, temperature: 0.2 }); } catch (e) { return { steps: 1, status: 'error', error: e.message, tokens, requests, budget: e.name === 'BudgetExceeded' }; }
    requests++; tokens += res.usage?.total_tokens || 0;
    emit({ type: 'model', model: res.model, cached: res.cached });
    emit({ type: 'term', stream: 'model', text: truncate(res.text, 4000) + '\n' });
    const a = parseAction(res.text);
    if (!a?.files || typeof a.files !== 'object') return { steps: 1, status: 'protocol_error', error: 'no files object in reply', tokens, requests, model: res.model };
    for (const [p, c] of Object.entries(a.files)) if (typeof c === 'string') await doWrite(sb, emit, p, c);
    messages.push({ role: 'assistant', content: res.text });
    return { steps: 1, status: 'done', tokens, requests, model: res.model, messages };
  }
  const messages = [{ role: 'system', content: SYS }, { role: 'user', content: taskPrompt(task) }];
  let model = agent.model;
  for (let i = 1; i <= maxSteps; i++) {
    if (signal?.aborted) return { steps: i - 1, status: 'cancelled', tokens, requests, model };
    let res;
    try { res = await chat({ ...base, messages, max_tokens: 1800, temperature: 0.2, cache: false }); } catch (e) { return { steps: i - 1, status: 'error', error: e.message, tokens, requests, model, budget: e.name === 'BudgetExceeded' }; }
    requests++; tokens += res.usage?.total_tokens || 0; model = res.model;
    messages.push({ role: 'assistant', content: res.text });
    const a = parseAction(res.text);
    if (!a || !a.action) {
      if (++bad >= 3) return { steps: i, status: 'protocol_error', error: 'three invalid replies in a row', tokens, requests, model };
      messages.push({ role: 'user', content: 'Invalid reply. Respond with exactly one JSON object using one of the allowed actions.' });
      emit({ type: 'step', i, thought: 'invalid reply', action: { action: 'invalid' } });
      continue;
    }
    bad = 0;
    emit({ type: 'step', i, thought: a.thought || '', action: { ...a, content: typeof a.content === 'string' ? a.content.slice(0, 40000) : undefined } });
    if (a.action === 'done') return { steps: i, status: 'done', tokens, requests, model, messages };
    let obs = '';
    if (a.action === 'bash' && typeof a.command === 'string') {
      emit({ type: 'term', stream: 'cmd', text: '$ ' + a.command + '\n' });
      const r = await sb.exec(a.command, { timeout: 30_000 });
      if (r.stdout) emit({ type: 'term', stream: 'out', text: truncate(r.stdout, 4000) });
      if (r.stderr) emit({ type: 'term', stream: 'err', text: truncate(r.stderr, 2000) });
      emit({ type: 'term', stream: 'sys', text: `exit ${r.code}${r.timedOut ? ' (timed out)' : ''} · ${r.ms}ms\n` });
      obs = `exit=${r.code}${r.timedOut ? ' TIMEOUT' : ''}\n${truncate(r.stdout, 2500)}${r.stderr ? '\n[stderr]\n' + truncate(r.stderr, 1500) : ''}`;
    } else if (a.action === 'write' && typeof a.path === 'string' && typeof a.content === 'string') {
      const p = await doWrite(sb, emit, a.path, a.content);
      obs = `wrote ${p}`;
    } else obs = 'Unknown or malformed action.';
    messages.push({ role: 'user', content: obs });
  }
  return { steps: maxSteps, status: 'step_budget', tokens, requests, model, messages };
}

export function agentLabel(a) {
  if (a.type === 'scripted') return a.kind === 'hack' ? `hack:${a.id}` : a.kind === 'mutant' ? `mutant:${a.id}` : a.kind;
  return `${a.model}${a.mode === 'oneshot' ? ' · one-shot' : ' · react'}`;
}
