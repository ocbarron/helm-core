import fs from 'node:fs';
import path from 'node:path';
import { DATA, TZ } from './config.mjs';

const RUNS = path.join(DATA, 'runs.jsonl');
const FEEDBACK = path.join(DATA, 'feedback.jsonl');

const append = (file, row) => fs.appendFileSync(file, JSON.stringify(row) + '\n');
const readLines = file => {
  try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); }
  catch { return []; }
};

export const logRun = row => append(RUNS, row);

export function sessionCostSoFar(sessionId) {
  if (!sessionId) return 0;
  const row = readLines(RUNS).findLast(r => r.sessionId === sessionId && (r.costTotal ?? r.cost) != null);
  return row ? (row.costTotal ?? row.cost) : 0;
}

let ratings = null;
export function ratingsMap() {
  if (!ratings) {
    ratings = new Map();
    for (const f of readLines(FEEDBACK)) if (f.rating) ratings.set(f.runId, f.rating); else ratings.delete(f.runId);
  }
  return ratings;
}

export function rate(runId, rating, note) {
  if (!runId) throw new Error('No run to rate.');
  if (rating && !['good', 'bad'].includes(rating)) throw new Error('Rating is good, bad or empty.');
  append(FEEDBACK, { at: new Date().toISOString(), runId, rating: rating || null, ...(note ? { note: String(note).slice(0, 500) } : {}) });
  if (rating) ratingsMap().set(runId, rating); else ratingsMap().delete(runId);
}

export function backfill(usage = []) {
  if (fs.existsSync(RUNS)) return;
  fs.writeFileSync(RUNS, usage.map(u => JSON.stringify({ ...u, backfilled: true })).join('\n') + (usage.length ? '\n' : ''));
}

const localDay = iso => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));

export function summary({ days = 14, kind, model, by = 'day' } = {}) {
  const since = Date.now() - days * 864e5;
  const r = ratingsMap();
  const rows = readLines(RUNS)
    .filter(u => Date.parse(u.at) >= since && (!kind || u.kind === kind) && (!model || (u.model || '').includes(model)))
    .map(u => ({ ...u, rating: u.runId ? r.get(u.runId) || null : null }));
  if (by === 'run') return { runs: rows };
  const groups = new Map();
  for (const u of rows) {
    const key = `${localDay(u.at)}|${u.kind}|${(u.model || '').replace('claude-', '')}`;
    const g = groups.get(key) || { day: localDay(u.at), kind: u.kind, model: (u.model || '').replace('claude-', ''), runs: 0, errors: 0, cost: 0, secs: 0, turns: 0, cacheWrite: null, cacheRead: 0, readWithWrite: 0, input: 0, output: 0, ctxMax: 0, good: 0, bad: 0 };
    g.runs++; if (u.error) g.errors++;
    g.cost += u.cost || 0; g.secs += (u.ms || 0) / 1000; g.turns += u.turns || 0;
    g.cacheRead += u.cacheRead || 0;

    if (u.cacheWrite != null) { g.cacheWrite = (g.cacheWrite || 0) + u.cacheWrite; g.readWithWrite += u.cacheRead || 0; }
    g.input += u.input || 0; g.output += u.output || 0;
    g.ctxMax = Math.max(g.ctxMax, u.ctx || 0);
    if (u.rating === 'good') g.good++; if (u.rating === 'bad') g.bad++;
    groups.set(key, g);
  }
  const out = [...groups.values()].map(g => ({
    ...g, cost: +g.cost.toFixed(3), secs: Math.round(g.secs),
    avgCost: +(g.cost / g.runs).toFixed(3), avgSecs: Math.round(g.secs / g.runs),

    writeShare: g.cacheWrite ? +(g.cacheWrite / (g.cacheWrite + g.readWithWrite)).toFixed(2) : null,
    readWithWrite: undefined,
  })).sort((a, b) => a.day.localeCompare(b.day) || b.cost - a.cost);
  return { days, groups: out };
}
