import fs from 'node:fs';
import path from 'node:path';
import { DATA } from './config.mjs';
import { ME, FULL, HIS, HIM, INTRO } from './rig.mjs';

const URL = 'https://api.typesafe.ai/v1/systemone';

export const JEV_MODEL = 'jev-1.14.0';

export const THRESHOLDS = { box: 0.8, boxQuiet: 0.9, important: 0.8, area: 0.8, todoist: 0.85 };
const LOG = path.join(DATA, 'jev.jsonl');

export function scrub(s = '') {
  return String(s)
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]')
    .replace(/\+?\(?\d[\d\s().-]{8,}\d/g, '[number]')
    .replace(/\b\d{6,}\b/g, '[number]')
    .replace(/https?:\/\/\S+/g, '[link]')
    .replace(/\s+/g, ' ').trim();
}

export function jevState(rec, now = Date.now()) {
  return {
    from: scrub(rec.from).slice(0, 80),
    subject: scrub(rec.subject).slice(0, 200),
    snippet: scrub(rec.snippet).slice(0, 600),
    src: rec.src || rec.source,
    ownerRepliedLast: !!rec.ownerRepliedLast,
    ageHours: Math.max(0, Math.round((now - Date.parse(rec.lastAt || rec.time || now)) / 36e5)),
    messageCount: rec.count || 1,
  };
}

export function questions({ want = ['box', 'important', 'area', 'todoist'], areas = [], tasks = [] } = {}) {
  const q = {};
  if (want.includes('box')) q.box = {
    type: 'choice',
    instructions: ('This message reached ' + FULL + ', ' + INTRO + '. What should ' + ME + ' do with it?'),
    criteria: {
      reply: ('Someone asks ' + ME + (' to answer, decide, review or do something, and the newest message is not ' + HIS + ' own answer.')),
      know: ('A real update ' + ME + (' would want to know about (a status change, a decision, a report about a customer or the product), but nothing is asked of ' + HIM + '.')),
      done: ('Nothing for ' + ME + ': an automated notice, receipt, newsletter, marketing or cold pitch, or something already handled or answered.'),
      other: 'None of these fits, or it is unclear from what is shown.',
    },
  };
  if (want.includes('important')) q.important = {
    type: 'noul',
    instructions: ('Does this message change a plan, a deadline or a decision, report a customer-facing problem, or answer a question ' + ME + ' asked?'),
    criteria: { true: ('It changes a plan, deadline or decision, reports a customer-facing problem, or answers ' + ME + '\'s question.'), false: 'A routine update, notice or chat.' },
  };
  if (want.includes('area') && areas.length) q.area = {
    type: 'choice',
    instructions: 'Which of the company\'s roadmap areas is this message about?',
    criteria: { ...Object.fromEntries(areas.slice(0, 60).map(a => [a.id, a.title + (a.match?.length ? ` (${a.match.slice(0, 8).join(', ')})` : '')])), other: 'None of these areas.' },
  };
  if (want.includes('todoist') && tasks.length) q.todoist = {
    type: 'choice',
    instructions: ('Which one of ' + ME + '\'s open tasks is this message directly about?'),
    criteria: { ...Object.fromEntries(tasks.slice(0, 255).map(t => [`t${t.id}`, String(t.content).slice(0, 120)])), none: 'None of these tasks.' },
  };
  return q;
}

export async function ask(opts) {
  let r;
  for (let i = 0; i < 3; i++) {
    r = await askOnce(opts);
    if (r.ok || !['http 529', 'rate limited'].includes(r.reason)) return r;
    await new Promise(res => setTimeout(res, (opts.backoffMs ?? 500) * 2 ** i));
  }
  return r;
}

async function askOnce({ state, questions: qs, key, fetchImpl = fetch, timeoutMs = 5000, model = JEV_MODEL }) {
  const t0 = Date.now();
  try {
    const r = await fetchImpl(URL, {
      method: 'POST', signal: AbortSignal.timeout(timeoutMs),
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, state, questions: qs }),
    });
    if (!r.ok) {
      const body = await r.text().catch(() => '');
      return { ok: false, reason: r.status === 429 && /insufficient_quota/.test(body) ? 'out of credit' : r.status === 429 ? 'rate limited' : `http ${r.status}`, ms: Date.now() - t0 };
    }
    const j = await r.json();
    return { ok: true, answers: j.answers || {}, usage: j.usage || {}, model: j.model, ms: Date.now() - t0 };
  } catch (e) {
    return { ok: false, reason: /timeout|abort/i.test(e.name + e.message) ? 'timeout' : 'unreachable', ms: Date.now() - t0 };
  }
}

export function pick(name, a, thresholds = THRESHOLDS) {
  if (!a) return null;
  const t = thresholds[name] ?? 0.8;
  if (a.type === 'noul') return a.noul >= t ? { answer: true, p: a.noul } : a.noul <= 1 - t ? { answer: false, p: 1 - a.noul } : null;
  const p = a.probabilities?.[a.choice] ?? a.confidence ?? 0;
  if (p < t || ['other', 'none'].includes(a.choice) && name === 'box') return null;
  if (name === 'box' && a.choice !== 'reply' && p < (thresholds.boxQuiet ?? t)) return null;
  if (a.choice === 'other' || a.choice === 'none') return { answer: '', p };
  return { answer: name === 'todoist' ? a.choice.replace(/^t/, '') : a.choice, p };
}

export function logTry(row) {
  try { fs.appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), ...row }) + '\n'); } catch {}
}
