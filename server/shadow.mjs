import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { state, bus, today } from './store.mjs';
import { DATA } from './config.mjs';
import * as vault from './vault.mjs';
import * as items from './items.mjs';
import { open } from './db.mjs';
import { backfill } from './backfill.mjs';
import { syncFromState, editLink as dbEditLink, graphFromDb } from './links.mjs';
import { ENGINE } from './engine-links.mjs';
import { scoreAll } from './priority.mjs';

const DB = path.join(DATA, 'helm.db');
const FLAGS = path.join(DATA, 'flags.json');
const DIFFS = path.join(DATA, 'shadow-graph.jsonl');

const TRIGGERS = new Set(['sources', 'plan', 'inbox', 'overview', 'all', 'links']);

let store = null;
let running = null, again = false, timer = null;

const log = (...a) => console.log('[shadow]', ...a);
const fail = (what, e) => console.error('[shadow]', what, e?.stack || e?.message || e);

export const flags = () => { try { return JSON.parse(fs.readFileSync(FLAGS, 'utf8')); } catch { return {}; } };
export const ready = () => !!store;

export const db = () => store;
export const getStore = db;

function opts() {
  let roadmap = { areas: [] };
  try { roadmap = vault.roadmap(); } catch {}
  const roadmapRev = crypto.createHash('sha1').update(JSON.stringify(roadmap)).digest('hex').slice(0, 12);
  return { roadmap, roadmapRev, today: today() };
}

export async function start() {
  try {
    if (!fs.existsSync(FLAGS)) fs.writeFileSync(FLAGS, JSON.stringify({ dbLinks: false, tieredInbox: false }, null, 1) + '\n');
    store = await open({ file: DB });
    await store.dailyBackup();

    const b = await backfill(store, state);
    log('backfill', JSON.stringify(b).slice(0, 300));
    bus.on('event', e => { if (e?.type === 'changed' && TRIGGERS.has(e.what)) schedule(); });
    schedule(1000);
    log('started', DB, 'flags', JSON.stringify(flags()));
  } catch (e) { store = null; fail('start failed; Helm carries on as before', e); }
}

function schedule(ms = 5000) {
  clearTimeout(timer);
  timer = setTimeout(() => { if (running) again = true; else running = sync().finally(() => { running = null; if (again) { again = false; schedule(); } }); }, ms);
}

async function sync() {
  if (!store) return;
  try {
    await store.dailyBackup();

    const b = await backfill(store, state);
    if (b.ok === false) log('backfill failed', b.error);
    const r = await syncFromState(store, state, opts());
    const bad = [...Object.entries(r.imported || {}), ...Object.entries(r.links || {})].filter(([, v]) => v && v.ok === false).map(([k, v]) => `${k}: ${v.error}`);
    if (bad.length) log('not covered', bad.join('; '));

    try { const o = opts(), p = await scoreAll(store, state, { today: o.today, roadmap: o.roadmap }); if (p.written) log('priority', JSON.stringify(p)); }
    catch (e) { fail('priority', e); }
    await compare();
  } catch (e) { fail('sync', e); }
}

async function compare() {
  const pairs = g => {
    const m = new Map();
    for (const [a, ls] of Object.entries(g?.links || {})) for (const l of ls) { const id = [a, l.key].sort().join('|'); if (!m.has(id)) m.set(id, l.source); }
    return m;
  };
  let old;
  try { old = items.graph(); } catch (e) { return fail('items.graph', e); }
  const neu = await graphFromDb(store);
  const A = pairs(old), B = pairs(neu);
  const onlyOld = [...A.keys()].filter(k => !B.has(k)), onlyNew = [...B.keys()].filter(k => !A.has(k));
  const sourceDiff = [...A.keys()].filter(k => B.has(k) && A.get(k) !== B.get(k));

  const unseen = onlyNew.filter(k => k.split('|').some(n => !old.nodes?.[n]));

  const engine = await engineOnly(onlyNew, neu);
  fs.appendFileSync(DIFFS, JSON.stringify({
    at: new Date().toISOString(), today: today(),
    old: { nodes: Object.keys(old.nodes || {}).length, pairs: A.size }, new: { nodes: Object.keys(neu.nodes || {}).length, pairs: B.size },
    onlyOld: onlyOld.length, onlyNew: onlyNew.length, sourceDiff: sourceDiff.length,
    sample: { onlyOld: onlyOld.slice(0, 40), onlyNew: onlyNew.slice(0, 40), unseen: unseen.slice(0, 40), engine: engine.slice(0, 40), sourceDiff: sourceDiff.slice(0, 40).map(k => `${k} ${A.get(k)}→${B.get(k)}`) },
  }) + '\n');
}

async function engineOnly(keys, g) {
  const mine = new Set(Object.values(ENGINE));
  const by = new Map();
  for (const l of await store.links()) {
    const id = [l.a, l.b].sort().join('|');
    by.set(id, [...(by.get(id) || []), ...(l.confirmed ? ['owner'] : l.by.map(b => b.producer))]);
  }
  return keys.filter(k => {
    const [x, y] = k.split('|').map(n => g.nodes?.[n]?.id);
    const ps = x && y ? by.get([x, y].sort().join('|')) : null;
    return ps?.length && ps.every(p => mine.has(p));
  });
}

export async function recordPlan(p) {
  if (!store || !p) return;
  try {
    await store.tx(async t => t.event('plan.made', null, {
      date: p.date, generatedAt: p.generatedAt,
      shortlist: (p.shortlist || []).map(({ rank, key, title, score, reasons }) => ({ rank, key, title, score, reasons })),
      tasks: (p.tasks || []).map(x => ({ id: x.id, title: x.title, codeRank: x.codeRank ?? null, whyMoved: x.whyMoved || '' })),
      leftOut: p.leftOut || [], missingReasons: p.missingReasons || [],
    }));
  } catch (e) { fail('recordPlan', e); }
}

export async function graph() {
  if (store && flags().dbLinks) {
    try { return await graphFromDb(store); } catch (e) { fail('graphFromDb; falling back to items.graph', e); }
  }
  return items.graph();
}

export async function editLink(a, b, action) {
  if (store) {
    try { await dbEditLink(store, state, a, b, action); schedule(1000); return; } catch (e) { fail('editLink; using items.editLink', e); }
  }
  items.editLink(a, b, action);
}
