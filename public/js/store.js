import { get } from './api.js';
const cache = new Map();
export function cached(key, fn, ttl = 3000) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < ttl) return hit.p;
  const p = fn().catch((e) => { cache.delete(key); throw e; });
  cache.set(key, { t: Date.now(), p });
  return p;
}
export const bust = (...keys) => (keys.length ? keys.forEach((k) => cache.delete(k)) : cache.clear());
export const tasks = (ttl) => cached('tasks', () => get('/tasks'), ttl);
export const families = () => cached('families', () => get('/families'), 600000);
export const status = (ttl = 4000) => cached('status', () => get('/status'), ttl);
export const models = () => cached('models', () => get('/models'), 300000);
export const hacks = () => cached('hacks', () => get('/hacks'), 600000);
export const FAMILY_NAMES = { intervals: 'Merge intervals', semver: 'Sort versions', duration: 'Parse durations', wrapping: 'Word wrap', config: 'Config parser', logstats: 'Log statistics', sqlfix: 'SQL repair' };
export const agentOptions = (m) => [
  ['scripted:oracle', 'Reference solution (control)'], ['scripted:null', 'Does nothing (control)'],
];
