import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as shadow from './shadow.mjs';
import * as vault from './vault.mjs';
import { state, changed, today } from './store.mjs';
import { VAULT } from './config.mjs';
import { LEGACY } from './model.mjs';
import { entityForKey } from './ingest.mjs';

const SRC = { source: 'helm', account: 'local' };
const PRODUCER = 'helm.records';
const REL = { prep_item: 'prep_for', followup: 'about' };
const TYPES = ['decision', 'waiting', 'prep_item', 'followup'];
const sha = (s, n = 8) => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, n);
let testStore = null;
export const useStore = s => { testStore = s; };
const live = () => testStore || shadow.db();
const db = () => { const s = live(); if (!s) throw new Error('The database is not open yet. Try again in a moment.'); return s; };
const alias = (type, key) => ({ ...SRC, kind: type, external_id: key });
export const meetingKey = eventId => `cal:${eventId}`;

async function find(t, type, key) { const id = await t.resolve(alias(type, key)); return id ? t.entity(id) : null; }

async function put(t, type, key, { title, body = null, status = 'open', ext = {} }, { parent, by = 'helm', keep = false } = {}) {
  const cur = await find(t, type, key);
  const fields = keep && cur ? { title, body, status: cur.status === 'lapsed' ? 'open' : cur.status, ext: { ...ext, ...pick(cur.ext, ['until', 'reason', 'settledAt', 'task']) } } : { title, body, status, ext };
  const r = await t.upsert({ type, ...SRC, aliases: [{ kind: type, external_id: key, strength: 'strong' }], fields, principal: by === 'owner' ? 'owner' : 'helm' });
  if (parent && REL[type]) await t.reconcile({ producer: PRODUCER, scopes: [`${type}:${key}`], generation: new Date().toISOString(),
    assertions: [{ a: r.id, rel: REL[type], b: await entityForKey(t, parent), why: type === 'prep_item' ? 'Prep for this meeting' : 'Came out of this meeting' }] });
  return r.id;
}
const pick = (o = {}, ks) => Object.fromEntries(ks.filter(k => o[k] != null).map(k => [k, o[k]]));

async function patch(type, key, status, ext = {}) {
  await db().tx(async t => {
    const cur = await find(t, type, key); if (!cur) throw new Error('No such record');
    await t.upsert({ type, ...SRC, aliases: [{ kind: type, external_id: key, strength: 'strong' }], principal: 'owner',
      fields: { title: cur.title, body: cur.body, status: status ?? cur.status, ext: { ...cur.ext, ...ext } } });
  });
  changed('records');
}

export async function syncPlan(p = state.plan) {
  if (!p || !live()) return;
  const date = p.date;
  await db().tx(async t => {
    const seen = { decision: new Set(), waiting: new Set() };
    for (const h of p.headsUp || []) { seen.decision.add(h.id); await put(t, 'decision', h.id, { title: h.text, body: h.why || null, ext: { action: h.action || '', date, by: 'claude' } }, { keep: true }); }
    for (const w of p.waiting || []) { const key = 'w-' + sha(`${w.who}|${w.text}`); w.id = key; seen.waiting.add(key);
      await put(t, 'waiting', key, { title: w.text, ext: { who: w.who, sub: w.sub || '', date, by: 'claude' } }, { keep: true }); }

    for (const type of ['decision', 'waiting']) for (const e of await t.entities({ type, status: 'open' })) {
      const key = (await t.aliases(e.id)).find(a => a.kind === type)?.external_id;
      if (key && !seen[type].has(key) && e.ext.by === 'claude') await t.upsert({ type, ...SRC, aliases: [{ kind: type, external_id: key, strength: 'strong' }],
        fields: { title: e.title, body: e.body, status: 'lapsed', ext: { ...e.ext, reason: 'No longer in the plan', settledAt: new Date().toISOString() } } });
    }
    for (const m of p.meetings || []) {
      const eid = await entityForKey(t, meetingKey(m.id));
      if (m.ask) await t.judgment({ entity_id: eid, question: 'meeting_purpose', input_rev: sha(m.ask, 16), answer: 'written', note: m.ask, producer: 'claude', model: p.model || null, replaces: 'any-input' });
      for (const text of (m.prep || []).slice(0, 4)) await put(t, 'prep_item', `prep-${sha(m.id, 6)}-${sha(text, 6)}`, { title: text, ext: { meeting: m.id, date, by: 'claude' } }, { parent: meetingKey(m.id), keep: true });
    }
  });
  changed('records');
}

export async function snapshot() {
  const s = live(); if (!s) return { ready: false, decisions: [], waiting: [], meetings: {}, settings: {} };
  const now = new Date().toISOString(), day = today();
  const out = { ready: true, decisions: [], waiting: [], meetings: {}, settings: await s.settings() };
  const M = id => (out.meetings[id] ||= { purpose: null, outcome: null, prep: [], followups: [], wrapped: false });
  const keys = new Map((await s.allAliases()).filter(a => a.source === 'helm' && TYPES.includes(a.kind)).map(a => [a.entity_id, a.external_id]));
  for (const type of TYPES) for (const e of await s.entities({ type })) {
    if (e.gone_at || !keys.has(e.id)) continue;
    const x = e.ext || {}, r = { id: keys.get(e.id), text: e.title, status: e.status, by: x.by || 'helm' };
    if (type === 'decision') { if (e.status === 'open' || (e.status === 'snoozed' && x.until <= day)) out.decisions.push({ ...r, why: e.body || '', action: x.action || '', date: x.date }); }
    else if (type === 'waiting') { if (e.status === 'open') out.waiting.push({ ...r, who: x.who || '', sub: x.sub || '', date: x.date, meeting: x.meeting || null }); }
    else if (type === 'prep_item') { if (e.status !== 'removed' && x.meeting) M(x.meeting).prep.push({ ...r, done: e.status === 'done', skipped: e.status === 'skipped' }); }
    else if (x.meeting && e.status !== 'removed') M(x.meeting).followups.push({ ...r, owner: x.owner || '', mine: !!x.mine });
  }

  const ids = new Set([...(state.plan?.meetings || []).map(m => m.id), ...(state.calendar?.events || []).map(e => e.id), ...Object.keys(out.meetings)]);
  for (const id of ids) {
    const eid = await s.resolve({ ...LEGACY, external_id: meetingKey(id) }); if (!eid) continue;
    const js = await s.rows('judgment', { entity_id: eid, state: 'selected' });
    const pu = js.find(j => j.question === 'meeting_purpose'), oc = js.find(j => j.question === 'meeting_outcome');
    const wrapped = (await s.rows('disposition', { entity_id: eid, scope: 'wrapup' })).some(d => !d.undone_at);
    if (!pu && !oc && !wrapped && !out.meetings[id]) continue;
    Object.assign(M(id), { purpose: pu ? { text: pu.note, at: pu.created_at } : null, outcome: oc ? { text: oc.note, at: oc.created_at, model: oc.model, note: oc.dist?.note || null } : null, wrapped });
  }
  void now;
  return out;
}

export async function decision({ id, op, reason = '', until = null }) {
  const cur = await db().tx(t => find(t, 'decision', id)); if (!cur) throw new Error('No such decision');
  if (op === 'reopen') return patch('decision', id, 'open', { reason: null, until: null, settledAt: null });
  const status = { done: 'done', dismiss: 'dismissed', snooze: 'snoozed', task: 'task' }[op]; if (!status) throw new Error('Unknown action');
  await patch('decision', id, status, { reason, until, settledAt: new Date().toISOString() });

  if (!testStore && (op === 'done' || op === 'dismiss')) try { vault.recordDismissal(id, { status: op === 'done' ? 'done' : 'irrelevant', text: cur.title, note: `Helm: ${reason || (op === 'done' ? 'handled' : 'dismissed')}` }); } catch (e) { console.error('[records] dismissal', e.message); }
}
export async function waiting({ id, op, who, text }) {
  if (op === 'add') { const key = 'w-' + sha(`${who}|${text}|${Date.now()}`); await db().tx(t => put(t, 'waiting', key, { title: text, ext: { who: who || '', sub: '', date: today(), by: 'owner' } }, { by: 'owner' })); changed('records'); return key; }
  return patch('waiting', id, op === 'reopen' ? 'open' : 'closed', { settledAt: op === 'reopen' ? null : new Date().toISOString() });
}
export async function prep({ id, op, meeting, text }) {
  if (op === 'add') {
    if (!meeting || !String(text || '').trim()) throw new Error('A prep item needs a meeting and some text');
    const key = `prep-${sha(meeting, 6)}-${sha(text + Date.now(), 6)}`;
    await db().tx(t => put(t, 'prep_item', key, { title: String(text).trim().slice(0, 200), ext: { meeting, date: today(), by: 'owner' } }, { parent: meetingKey(meeting), by: 'owner' }));
    changed('records'); return key;
  }
  if (op === 'skipall') { const snap = await snapshot(); for (const x of snap.meetings[meeting]?.prep || []) if (!x.done) await patch('prep_item', x.id, 'skipped'); return; }
  const status = { done: 'done', undone: 'open', skip: 'skipped', remove: 'removed' }[op]; if (!status) throw new Error('Unknown action');
  return patch('prep_item', id, status);
}
export async function followup({ id, op, task = null }) {
  const cur = await db().tx(t => find(t, 'followup', id)); if (!cur) throw new Error('No such follow-up');
  if (op === 'track') {
    await db().tx(t => put(t, 'waiting', 'w-' + sha(id), { title: cur.title, ext: { who: cur.ext.owner || '', sub: 'From a meeting follow-up', date: today(), by: 'owner', meeting: cur.ext.meeting } }, { by: 'owner' }));
    return patch('followup', id, 'tracked');
  }
  const status = { task: 'task', dismiss: 'dismissed', reopen: 'open', done: 'done' }[op]; if (!status) throw new Error('Unknown action');
  return patch('followup', id, status, task ? { task } : {});
}
export async function meeting({ id, op }) {
  await db().tx(async t => { const eid = await entityForKey(t, meetingKey(id));
    if (op === 'unwrap') await t.undoDisposition(eid, 'wrapup'); else await t.disposition({ principal: 'owner', entity_id: eid, scope: 'wrapup', choice: 'wrapped' }); });
  changed('records');
}

export async function hasOutcome(eventId) {
  const s = db(), eid = await s.resolve({ ...LEGACY, external_id: meetingKey(eventId) });
  return !!eid && (await s.rows('judgment', { entity_id: eid, question: 'meeting_outcome', state: 'selected' })).length > 0;
}
export async function saveWrapUp(eventId, { outcome, followups = [] }, { noteId, noteHref, model, runId }) {
  await db().tx(async t => {
    const eid = await entityForKey(t, meetingKey(eventId));
    await t.judgment({ entity_id: eid, question: 'meeting_outcome', input_rev: sha(noteId, 16), answer: 'written', note: outcome, dist: { note: noteHref || null }, producer: 'claude', model, run_id: runId || null, replaces: 'any-input' });
    for (const f of followups.slice(0, 8)) await put(t, 'followup', `fu-${sha(eventId, 6)}-${sha(f.text, 6)}`, { title: f.text, ext: { meeting: eventId, owner: f.owner || '', mine: !!f.mine, date: today(), by: 'claude', note: noteId } }, { parent: meetingKey(eventId), keep: true });
  });
  changed('records');
}

const EXPORT = path.join(VAULT, '_system', 'helm-settings.json');
export async function setSetting(key, value) {
  if (!/^[a-z][\w.-]{0,60}$/.test(String(key))) throw new Error('Bad setting name');
  await db().tx(t => t.setSetting(key, value));

  if (!testStore) try { fs.mkdirSync(path.dirname(EXPORT), { recursive: true }); fs.writeFileSync(EXPORT, JSON.stringify({ exportedAt: new Date().toISOString(), note: 'Export of Helm settings. The source is data/helm.db (table setting).', settings: await db().settings() }, null, 1) + '\n'); }
  catch (e) { console.error('[records] settings export', e.message); }
  changed('records', { quiet: true });
}
