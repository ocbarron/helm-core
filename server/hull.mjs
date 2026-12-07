import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DATA, ROOT, MODELS } from './config.mjs';
import { ME, FULL, HE, HASNT, HIM, HIS, HIMSELF, HE_CAP, IS } from './rig.mjs';

const conns = new Map();
export function openRead(file = path.join(DATA, 'helm.db')) {
  let db = conns.get(file);
  if (db?.isOpen) return db;
  if (!fs.existsSync(file)) throw new Error(`No store yet (${path.basename(file)})`);
  db = new DatabaseSync(file, { readOnly: true });
  db.exec('PRAGMA busy_timeout = 3000; PRAGMA query_only = ON;');
  conns.set(file, db);
  return db;
}
export function closeAll() { for (const db of conns.values()) if (db.isOpen) db.close(); conns.clear(); }

const parse = v => { if (typeof v !== 'string' || !/^[[{]/.test(v)) return v; try { return JSON.parse(v); } catch { return v; } };
const q = name => `"${String(name).replace(/"/g, '""')}"`;

export const TABLE_NOTES = {
  entity: 'Everything Helm knows about: tasks, tickets, meetings, messages, plan rows, roadmap areas. One row each.',
  source_identity: 'The ids each thing has in its own app (Todoist id, Jira key, Gmail thread, Helm\'s old key), pointing at its entity.',
  edge_assertion: 'Links, as each producer stated them: a code rule, or Claude in a model run. Inactive means withdrawn by a later run.',
  edge_override: 'Your word on a link: confirmed or removed. Always wins over the producers.',
  sync_run: 'One row per import of one source. complete=1 means it read the source whole; error says why one failed.',
  disposition: 'Your choices on things: done, dropped, later, snoozed.',
  judgment: 'Answers to questions about an entity (inbox box, priority…), from a rule, Haiku, Sonnet or you, with confidence.',
  question: 'The questions Helm can ask about an entity type, and their options.',
  event: 'History: every change to the store, with before/after values. Never replayed, only read.',
  entity_type: 'The kinds of entity the store knows.',
  schema_migrations: 'Which schema versions have been applied.',
  run_summary: 'Short summaries of model runs (not used yet).',
  action: 'Actions Helm could take on an entity (not used yet).',
  action_run: 'Runs of those actions (not used yet).',
  mapping: 'How a source\'s records map to entities, as data (not used yet).',
  definition_overlay: 'Per-org or per-user changes to definitions (not used yet).',
  consumer_checkpoint: 'How far each reader of the event log has got.',
  access_grant: 'Who else may see what (not used yet).',
  setting: 'Per-install choices: the Focus layout and the like.',
};

const FK = {
  entity: { owner: 'entity', last_seen_run: 'sync_run' },
  source_identity: { entity_id: 'entity' },
  edge_assertion: { a: 'entity', b: 'entity' },
  edge_override: { a: 'entity', b: 'entity' },
  disposition: { entity_id: 'entity' },
  judgment: { entity_id: 'entity', question: 'question' },
  event: { entity_id: 'entity' },
  action_run: { target: 'entity' },
};

export function tableNames(db) {
  return db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all()
    .map(r => r.name).filter(n => !/^search_(config|content|data|docsize|idx)$/.test(n));
}
const columns = (db, table) => db.prepare(`PRAGMA table_info(${q(table)})`).all().map(c => ({ name: c.name, type: c.type, pk: !!c.pk }));

export function tables({ db = openRead() } = {}) {
  return tableNames(db).map(name => ({
    name, note: TABLE_NOTES[name] || '', rows: db.prepare(`SELECT COUNT(*) AS n FROM ${q(name)}`).get().n, columns: columns(db, name), fk: FK[name] || {},
  }));
}

export function rows({ db = openRead(), table, page = 0, size = 50, sort, dir = 'asc', q: text = '', col, val } = {}) {
  if (!tableNames(db).includes(table)) throw new Error(`No table ${table}`);
  const cols = columns(db, table), names = cols.map(c => c.name);
  size = Math.min(Math.max(1, Number(size) || 50), 200);
  page = Math.max(0, Number(page) || 0);
  const where = [], args = [];
  if (col != null && col !== '') {
    if (!names.includes(col)) throw new Error(`No column ${col} in ${table}`);
    where.push(`${q(col)} = ?`); args.push(val);
  }
  if (String(text).trim()) {
    where.push('(' + names.map(n => `CAST(${q(n)} AS TEXT) LIKE ?`).join(' OR ') + ')');
    args.push(...names.map(() => `%${String(text).trim()}%`));
  }
  const W = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const by = names.includes(sort) ? sort : (cols.find(c => c.pk)?.name || names[0]);
  const order = ` ORDER BY ${q(by)} ${String(dir).toLowerCase() === 'desc' ? 'DESC' : 'ASC'}`;
  const total = db.prepare(`SELECT COUNT(*) AS n FROM ${q(table)}${W}`).get(...args).n;
  const out = db.prepare(`SELECT * FROM ${q(table)}${W}${order} LIMIT ? OFFSET ?`).all(...args, size, page * size)
    .map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, parse(v)])));

  const fk = FK[table] || {}, ids = new Set();
  for (const r of out) for (const [c, t] of Object.entries(fk)) if (t === 'entity' && r[c]) ids.add(r[c]);
  if (table === 'entity') for (const r of out) ids.add(r.id);
  return { table, columns: cols, fk, total, page, size, sort: by, dir: order.includes('DESC') ? 'desc' : 'asc', rows: out, titles: titlesFor(db, [...ids]) };
}
function titlesFor(db, ids) {
  const out = {};
  for (let i = 0; i < ids.length; i += 400) {
    const part = ids.slice(i, i + 400);
    for (const r of db.prepare(`SELECT id, type, title, source FROM entity WHERE id IN (${part.map(() => '?').join(',')})`).all(...part)) out[r.id] = { type: r.type, title: r.title, source: r.source };
  }
  return out;
}

const CACHES = [
  { name: 'calendar', path: 'calendar.events', source: 'calendar', imported: 'gcal', note: 'Your next 7 days of events.' },
  { name: 'todoist', path: 'todoist.tasks', source: 'todoist', imported: 'todoist', note: 'Open tasks in your Work project.' },
  { name: 'jira', path: 'jira.issues', source: 'jira', imported: 'jira', note: 'CCC tickets updated in 7 days that you\'re on.' },
  { name: 'jira refs', path: 'jira.refs', source: 'jira', imported: 'jira', note: 'Tickets Helm\'s items name that the 7-day window missed (titles for links).' },
  { name: 'inbox', path: 'inbox.messages', source: 'inbox', imported: 'inbox', note: 'Inbox cards from the last ~2 days.' },
  { name: 'plan', path: 'plan.tasks', source: 'plan', imported: 'helm', note: 'Today\'s plan rows.' },
  { name: 'overview', path: 'overview.tasks', source: 'overview', imported: null, note: 'Claude\'s Tasks groups and Roadmap cards. The store reads its tickets per area.' },
  { name: 'linear', path: 'linear.issues', source: 'linear', imported: null, note: 'Helm\'s own backlog. Not in the store.' },
];
const at = (obj, p) => p.split('.').reduce((o, k) => o?.[k], obj);

export function caches({ state, db = openRead(), roadmap = null } = {}) {
  const last = lastRuns(db);
  const list = CACHES.map(c => {
    const v = at(state, c.path), src = state.sources?.[c.source] || {};
    const arr = Array.isArray(v) ? v : null;
    const fields = arr?.length ? [...new Set(arr.slice(0, 20).flatMap(x => Object.keys(x || {})))] : [];
    const runs = c.imported ? Object.entries(last).filter(([k]) => k.startsWith(c.imported + '|')).map(([, r]) => r) : [];
    return {
      ...c, count: arr ? arr.length : v == null ? null : 1, fields,
      status: src.status || null, fetchedAt: src.fetchedAt || (c.name === 'inbox' ? state.inbox?.fetchedAt : null) || (c.name === 'plan' ? state.plan?.generatedAt : null) || (c.name === 'overview' ? state.overview?.generatedAt : null) || null,
      failedAt: src.failedAt || null, error: src.error || null, note2: src.note || null, skipped: src.skipped || 0, date: c.name === 'plan' ? state.plan?.date || null : undefined,
      store: runs[0] || null, sample: arr?.slice(0, 3) || null,
    };
  });
  if (roadmap) list.push({ name: 'roadmap', path: 'vault _system/roadmap.json', source: 'vault', imported: 'vault', note: 'Your roadmap areas (read from the vault, not state.json).', count: (roadmap.areas || []).length, fields: [...new Set((roadmap.areas || []).flatMap(a => Object.keys(a)))], store: last[`vault|notes`] || null, sample: (roadmap.areas || []).slice(0, 3) });
  return { caches: list, sync: syncHistory({ db }) };
}

function lastRuns(db) {
  const out = {};
  for (const r of db.prepare('SELECT * FROM sync_run ORDER BY started_at DESC, id DESC').all()) {
    const k = `${r.source}|${r.account}`;
    if (!out[k]) out[k] = { last: r.started_at, ok: !r.error, error: r.error, scope: parse(r.scope) };
  }
  return out;
}

export function syncHistory({ db = openRead() } = {}) {
  const rows = db.prepare(`SELECT source, account, COUNT(*) AS runs, SUM(error IS NOT NULL) AS failures,
      MAX(CASE WHEN error IS NULL AND complete = 1 THEN COALESCE(ended_at, started_at) END) AS lastOk,
      MAX(CASE WHEN error IS NOT NULL THEN started_at END) AS lastFail, MIN(started_at) AS first
    FROM sync_run GROUP BY source, account ORDER BY source, account`).all();
  const err = db.prepare('SELECT error FROM sync_run WHERE source = ? AND account = ? AND error IS NOT NULL ORDER BY started_at DESC LIMIT 1');
  return rows.map(r => ({ ...r, lastError: r.failures ? err.get(r.source, r.account)?.error : null }));
}

const junk = k => /(^|\|)jira:[^|]?$/.test(k) || /(^|\|)jira:.(\||$)/.test(k);
const overviewKind = s => /^area:[^|]+\|jira:\S+ code→claude$/.test(s);
export function shadowSummary({ file = path.join(DATA, 'shadow-graph.jsonl'), days = 3, flagsFile = path.join(DATA, 'flags.json'), now = Date.now() } = {}) {
  let lines = [];
  try { lines = fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return { syncs: 0, total: 0 }; }
  const total = lines.length;
  lines = lines.filter(l => Date.parse(l.at) >= now - days * 864e5);
  const unexpected = { onlyOld: new Set(), onlyNew: new Set(), sourceDiff: new Set() };
  let junkN = 0, overviewN = 0, unseenN = 0;
  for (const l of lines) {
    for (const k of l.sample?.onlyOld || []) junk(k) ? junkN++ : unexpected.onlyOld.add(k);
    for (const k of l.sample?.onlyNew || []) (l.sample.unseen || []).includes(k) ? unseenN++ : unexpected.onlyNew.add(k);
    for (const s of l.sample?.sourceDiff || []) overviewKind(s) ? overviewN++ : unexpected.sourceDiff.add(s);
  }
  let flags = {}; try { flags = JSON.parse(fs.readFileSync(flagsFile, 'utf8')); } catch {}
  const last = lines.at(-1) || null;
  return {
    days, total, syncs: lines.length, flags, last: last && { at: last.at, old: last.old, new: last.new, onlyOld: last.onlyOld, onlyNew: last.onlyNew, sourceDiff: last.sourceDiff },
    expected: { junk: junkN, overview: overviewN, unseen: unseenN },
    unexpected: { onlyOld: [...unexpected.onlyOld], onlyNew: [...unexpected.onlyNew], sourceDiff: [...unexpected.sourceDiff] },
    series: lines.slice(-60).map(l => ({ at: l.at, old: l.old?.pairs, new: l.new?.pairs })),
  };
}

const current = db => {

  const m = new Map();
  for (const r of db.prepare('SELECT id, source, account FROM sync_run WHERE complete = 1 ORDER BY started_at, id').all()) m.set(r.source + '|' + r.account, r.id);
  return new Set(m.values());
};

const hiddenOf = (e, cur) => !(e.source === 'jira' && e.type !== 'message') && ((e.stub && !e.last_seen_run) || (e.last_seen_run && !cur.has(e.last_seen_run)));
const legacyKeys = (db, ids) => {
  const out = {};
  for (let i = 0; i < ids.length; i += 400) {
    const part = ids.slice(i, i + 400);
    for (const r of db.prepare(`SELECT entity_id, external_id FROM source_identity WHERE kind = 'legacy_key' AND entity_id IN (${part.map(() => '?').join(',')}) ORDER BY external_id`).all(...part)) (out[r.entity_id] ||= []).push(r.external_id);
  }
  return out;
};

export function search({ db = openRead(), q: text = '', limit = 30 } = {}) {
  const t = String(text).trim();
  if (!t) return [];
  const like = `%${t}%`;
  const ids = db.prepare(`SELECT id FROM entity WHERE id = ? OR title LIKE ?
    UNION SELECT entity_id FROM source_identity WHERE external_id LIKE ? LIMIT 400`).all(t, like, like).map(r => r.id);
  if (!ids.length) return [];
  const cur = current(db), keys = legacyKeys(db, ids);
  const ents = db.prepare(`SELECT e.*, (SELECT COUNT(*) FROM edge_assertion x WHERE x.active = 1 AND (x.a = e.id OR x.b = e.id)) AS links
    FROM entity e WHERE e.id IN (${ids.map(() => '?').join(',')})`).all(...ids);
  const exact = e => (e.id === t || (keys[e.id] || []).some(k => k === t || k.endsWith(':' + t)) ? 0 : 1);
  return ents.sort((a, b) => exact(a) - exact(b) || hiddenOf(a, cur) - hiddenOf(b, cur) || b.links - a.links || String(b.updated_at).localeCompare(String(a.updated_at)))
    .slice(0, limit).map(e => ({ id: e.id, type: e.type, title: e.title, source: e.source, stub: !!e.stub, hidden: hiddenOf(e, cur), links: e.links, keys: keys[e.id] || [] }));
}

const style = (by, ov) => {
  if (ov?.verdict === 'removed') return 'removed';
  if (ov?.verdict === 'confirmed') return 'owner';
  const live = by.filter(b => b.active);
  if (!live.length) return 'withdrawn';
  return live.some(b => b.producer.startsWith('code:')) ? 'code' : 'claude';
};

function edgesFor(db, ids, touching = true) {
  if (!ids.length) return [];
  const ph = ids.map(() => '?').join(',');
  const as = db.prepare(`SELECT * FROM edge_assertion WHERE a IN (${ph}) ${touching ? 'OR' : 'AND'} b IN (${ph})`).all(...ids, ...ids);
  const ov = db.prepare(`SELECT * FROM edge_override WHERE a IN (${ph}) ${touching ? 'OR' : 'AND'} b IN (${ph})`).all(...ids, ...ids);
  const pair = (x, y) => (x < y ? x + '|' + y : y + '|' + x);
  const ovBy = new Map();
  for (const o of ov.sort((x, y) => String(x.at).localeCompare(String(y.at)))) ovBy.set(pair(o.a, o.b), o);
  const m = new Map();
  for (const e of as) {
    const k = [e.a, e.rel, e.b].join('|');
    const l = m.get(k) || { a: e.a, rel: e.rel, b: e.b, by: [] };
    l.by.push({ producer: e.producer, scope: e.scope, why: e.why, active: !!e.active, generation: e.generation, run_id: e.run_id, confidence: e.confidence, evidence: parse(e.evidence) });
    m.set(k, l);
  }
  for (const o of ovBy.values()) {
    const k = [o.a, o.rel, o.b].join('|');
    if (!m.has(k)) m.set(k, { a: o.a, rel: o.rel, b: o.b, by: [] });
  }
  return [...m.values()].map(l => {
    const o = ovBy.get(pair(l.a, l.b));
    return { ...l, override: o ? { verdict: o.verdict, by: o.by, at: o.at, why: o.why } : null, style: style(l.by, o) };
  });
}

export function entity({ db = openRead(), id, key, hops = 2, max = 140 } = {}) {
  if (!id && key) id = db.prepare('SELECT entity_id FROM source_identity WHERE external_id = ? ORDER BY kind = \'legacy_key\' DESC LIMIT 1').get(key)?.entity_id;
  const e = id && db.prepare('SELECT * FROM entity WHERE id = ?').get(id);
  if (!e) throw new Error(`No entity ${key || id}`);
  const cur = current(db);

  const hop = new Map([[e.id, 0]]);
  let frontier = [e.id];
  for (let h = 1; h <= hops && frontier.length; h++) {
    const next = [];
    const es = edgesFor(db, frontier).sort((x, y) => (['withdrawn', 'removed'].includes(x.style) ? 1 : 0) - (['withdrawn', 'removed'].includes(y.style) ? 1 : 0));
    for (const l of es) for (const n of [l.a, l.b]) if (!hop.has(n) && hop.size < max) { hop.set(n, h); next.push(n); }
    frontier = next;
  }
  const ids = [...hop.keys()];
  const ents = db.prepare(`SELECT * FROM entity WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids);
  const keys = legacyKeys(db, ids);
  const nodes = ents.map(x => ({ id: x.id, type: x.type, title: x.title, source: x.source, stub: !!x.stub, hidden: hiddenOf(x, cur), hop: hop.get(x.id), keys: keys[x.id] || [] }));
  const edges = edgesFor(db, ids, false);
  const own = edgesFor(db, [e.id]);
  const titles = titlesFor(db, [...new Set(own.flatMap(l => [l.a, l.b]))]);
  const run = e.last_seen_run && db.prepare('SELECT * FROM sync_run WHERE id = ?').get(e.last_seen_run);
  return {
    entity: Object.fromEntries(Object.entries(e).map(([k, v]) => [k, parse(v)])), hidden: hiddenOf(e, cur), lastSeen: run ? { ...run, scope: parse(run.scope), current: cur.has(run.id) } : null,
    aliases: db.prepare('SELECT * FROM source_identity WHERE entity_id = ? ORDER BY source, kind').all(e.id),
    links: own.map(l => ({ ...l, other: l.a === e.id ? l.b : l.a, dir: l.a === e.id ? 'out' : 'in', otherTitle: titles[l.a === e.id ? l.b : l.a] })),
    dispositions: db.prepare('SELECT * FROM disposition WHERE entity_id = ? ORDER BY at DESC').all(e.id),
    judgments: db.prepare('SELECT * FROM judgment WHERE entity_id = ? ORDER BY created_at DESC LIMIT 50').all(e.id).map(j => ({ ...j, options: parse(j.options), answer: parse(j.answer), dist: parse(j.dist) })),
    events: db.prepare('SELECT * FROM event WHERE entity_id = ? ORDER BY seq DESC LIMIT 40').all(e.id).map(x => ({ ...x, data: parse(x.data) })),
    eventCount: db.prepare('SELECT COUNT(*) AS n FROM event WHERE entity_id = ?').get(e.id).n,
    graph: { nodes, edges, capped: hop.size >= max },
  };
}

export function linkOverview({ db = openRead() } = {}) {

  const T = e => `CASE WHEN ${e}.type = 'task' THEN 'task:' || ${e}.source ELSE ${e}.type END`;
  const byPair = db.prepare(`SELECT ${T('ea')} AS ta, ${T('eb')} AS tb, x.rel, x.producer, SUM(x.active) AS active, SUM(1 - x.active) AS withdrawn
    FROM edge_assertion x JOIN entity ea ON ea.id = x.a JOIN entity eb ON eb.id = x.b
    GROUP BY ta, tb, x.rel, x.producer ORDER BY active DESC, withdrawn DESC`).all();
  const byProducer = db.prepare('SELECT producer, SUM(active) AS active, SUM(1 - active) AS withdrawn, COUNT(DISTINCT scope) AS scopes FROM edge_assertion GROUP BY producer ORDER BY active DESC').all();
  const overrides = db.prepare('SELECT o.*, ea.title AS aTitle, eb.title AS bTitle FROM edge_override o JOIN entity ea ON ea.id = o.a JOIN entity eb ON eb.id = o.b ORDER BY at DESC').all();
  const cur = current(db);
  const all = db.prepare(`SELECT e.*, (SELECT COUNT(*) FROM edge_assertion x WHERE x.active = 1 AND (x.a = e.id OR x.b = e.id))
      + (SELECT COUNT(*) FROM edge_override o WHERE o.verdict = 'confirmed' AND (o.a = e.id OR o.b = e.id)) AS links FROM entity e`).all();
  const types = {};
  for (const e of all) {
    const k = e.type === 'task' ? `task:${e.source}` : e.type;
    const t = (types[k] ||= { type: k, total: 0, shown: 0, hidden: 0, noLinks: 0, stubsNeverFetched: 0 });
    t.total++; hiddenOf(e, cur) ? t.hidden++ : t.shown++;
    if (!e.links) t.noLinks++;
    if (e.stub && !e.last_seen_run) t.stubsNeverFetched++;
  }
  const pick = e => ({ id: e.id, type: e.type, title: e.title, source: e.source, hidden: hiddenOf(e, cur), updated_at: e.updated_at });
  return {
    totals: { entities: all.length, active: byProducer.reduce((s, p) => s + p.active, 0), withdrawn: byProducer.reduce((s, p) => s + p.withdrawn, 0), overrides: overrides.length },
    byPair, byProducer, overrides, types: Object.values(types).sort((a, b) => b.total - a.total),
    noLinks: all.filter(e => !e.links && !hiddenOf(e, cur)).sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at))).slice(0, 60).map(pick),
    neverFetched: all.filter(e => e.stub && !e.last_seen_run).sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at))).slice(0, 60).map(pick),
  };
}

export const LANES = [
  { id: 'source', title: 'Your apps', sub: 'Where the data lives' },
  { id: 'fetch', title: 'Fetch jobs', sub: 'Claude reads each app' },
  { id: 'cache', title: 'Fetched', sub: 'caches in data/state.json' },
  { id: 'think', title: 'Model runs', sub: 'Claude writes the screens' },
  { id: 'written', title: 'Written by Claude', sub: 'also in data/state.json' },
  { id: 'store', title: 'Store', sub: 'data/helm.db' },
  { id: 'screen', title: 'Screens', sub: 'What you see' },
];
const SCHED = 'server/index.mjs';
export const STAGES = [

  { id: 'src-cal', lane: 'source', title: 'Google Calendar', kind: 'app', to: ['fetch-cal', 'think-chat'] },
  { id: 'src-todoist', lane: 'source', title: 'Todoist', kind: 'app', to: ['fetch-todoist', 'think-chat'] },
  { id: 'src-asana', lane: 'source', title: 'Asana', kind: 'app', to: ['fetch-asana'] },
  { id: 'src-jira', lane: 'source', title: 'Jira', kind: 'app', to: ['fetch-jira', 'think-replan'] },
  { id: 'src-mail', lane: 'source', title: 'Gmail · Slack · Granola', kind: 'app', sub: 'HubSpot and invites arrive as Gmail', to: ['fetch-inbox', 'fetch-tiered', 'think-replan'] },
  { id: 'src-vault', lane: 'source', title: 'Vault', sub: 'roadmap.json, latest brief, dismissals, memory', kind: 'app', to: ['store-sync', 'think-plan', 'think-overview', 'think-closeout'] },
  { id: 'src-linear', lane: 'source', title: 'Linear', kind: 'app', to: ['fetch-linear'] },

  {
    id: 'fetch-cal', lane: 'fetch', title: 'Calendar fetch', kind: 'model', model: 'fetch', code: [{ file: 'server/sources.mjs', fn: 'fetchCalendar' }, { file: SCHED, fn: 'tick' }],
    runs: { kind: 'fetch', title: 'Calendar' }, source: 'calendar', to: ['cache-cal'],
    trigger: 'Every 30 minutes on weekdays 7am–6pm (tick), and in every full refresh.',
    what: 'Haiku calls list_events on your primary calendar for today and the next 7 days and copies each event. Read-only.',
    quotes: [{ file: 'server/sources.mjs', text: ('Mark declined=true if ' + ME + '\'s own responseStatus is "declined".') }],
    fields: ['id', 'title', 'start', 'end', 'allDay', 'who', 'join', 'htmlLink', 'declined'], writes: ['state.calendar.events'],
  },
  {
    id: 'fetch-todoist', lane: 'fetch', title: 'Todoist fetch', kind: 'model', model: 'fetch', code: [{ file: 'server/sources.mjs', fn: 'fetchTodoist' }, { file: 'server/direct.mjs', fn: 'todoistTasks' }, { file: SCHED, fn: 'tick' }],
    runs: { kind: 'fetch', title: 'Todoist' }, source: 'todoist', to: ['cache-todoist'],
    trigger: 'Every 30 minutes on weekdays 7am–6pm, and in every full refresh.',
    what: 'Code reads every open task in your Work project from Todoist\'s API (no Claude, no tokens). If the API fails, Haiku pages through find-tasks instead.',
    quotes: [{ file: 'server/sources.mjs', text: 'Use Todoist find-tasks with projectId' }],
    fields: ['id', 'content', 'description', 'dueDate', 'priority', 'labels', 'addedAt', 'parentId'], writes: ['state.todoist.tasks'],
  },
  {
    id: 'fetch-asana', lane: 'fetch', title: 'Asana fetch', kind: 'code', code: [{ file: 'server/direct.mjs', fn: 'asanaTasks' }, { file: 'server/sources.mjs', fn: 'fetchAsana' }, { file: SCHED, fn: 'tick' }],
    source: 'asana', to: ['cache-asana'],
    trigger: 'Every 30 minutes on weekdays 7am–6pm, and in every full refresh.',
    what: 'Code reads every open Asana task assigned to you in your workspace from Asana\'s API (no Claude, no tokens). Read-only. No connector fallback: Helm sessions leave Asana out (USE-79).',
    fields: ['id', 'name', 'notes', 'dueDate', 'project', 'section', 'from', 'url', 'modifiedAt', 'createdAt'], writes: ['state.asana.tasks'],
  },
  {
    id: 'fetch-jira', lane: 'fetch', title: 'Jira fetch', kind: 'model', model: 'fetch', code: [{ file: 'server/sources.mjs', fn: 'fetchJira' }, { file: 'server/direct.mjs', fn: 'jiraSearch' }, { file: 'server/ingest.mjs', fn: 'jiraRefKeys' }, { file: 'server/sources.mjs', fn: 'refreshAll' }],
    runs: { kind: 'fetch', title: 'Jira' }, source: 'jira', to: ['cache-jira'],
    trigger: 'Only in a full refresh: the morning plan refresh, or when you click Updated…/Plan my day. Not on the 30-minute tick.',
    what: 'Code searches Jira\'s API (no Claude, no tokens; Haiku only if the API fails) for CCC tickets updated in 7 days that you\'re assigned, reported or watching (40 max), then looks up to 20 more tickets Helm\'s items name but that window missed, so links show titles.',
    quotes: [{ file: 'server/sources.mjs', text: 'project = CCC AND updated >= -7d AND (assignee = currentUser() OR reporter = currentUser() OR watcher = currentUser()) ORDER BY updated DESC' }],
    fields: ['key', 'summary', 'status', 'priority', 'assignee', 'updated', 'refs', 'refsFailed'], writes: ['state.jira.issues', 'state.jira.refs'],
  },
  {
    id: 'fetch-inbox', lane: 'fetch', title: 'Inbox run', sub: 'fetches and sorts in one run', kind: 'model', model: 'inbox', code: [{ file: 'server/inbox/index.mjs', fn: 'legacy' }, { file: 'server/inbox/index.mjs', fn: 'apply' }, { file: 'server/inbox/merge.mjs', fn: 'merge' }, { file: SCHED, fn: 'tick' }],
    runs: { kind: 'inbox', title: 'Inbox' }, source: 'inbox', flagOff: 'tieredInbox', to: ['cache-inbox'],
    trigger: 'Every 2 hours on weekdays 7am–6pm, and in every full refresh. A scheduled run first lists threads cheaply (Haiku for Gmail, code for Slack and Granola) and stops before Sonnet when nothing is new or changed since the last full run. After it, the overview and the plan update run.',
    what: 'One Sonnet run searches Gmail and Slack, reads Granola, and writes every card: which box it goes in, a summary, Claude\'s note, the Todoist task it matches, and links. A thread with no new message keeps its old card (merge, code). Your own box moves always win.',
    order: { how: 'model', text: 'The box (reply / know / done) is Sonnet\'s judgment from the rules below. There is no score. On the screen, cards in a box are sorted newest first by code.',
      quotes: [{ file: 'server/inbox/index.mjs', text: ('- box "reply": wants an answer or action from ' + ME + (' and ' + HE + ' ' + HASNT + ' given it.')) }, { file: 'server/inbox/index.mjs', text: 'important (true only if it changes a plan or answers an open question)' }] },
    fields: ['id', 'box', 'src', 'who', 'where', 'time', 'subj', 'body', 'claude', 'area', 'href', 'important', 'todoist', 'prompts', 'refs', 'lede'], writes: ['state.inbox.messages', 'vault daily/<date> sweep.md'],
  },
  {
    id: 'fetch-tiered', lane: 'fetch', title: 'Tiered inbox', sub: 'shadow: runs beside it, for comparison', kind: 'mixed', model: 'fetch',
    code: [{ file: 'server/inbox/tiered.mjs', fn: 'pipeline' }, { file: 'server/inbox/fetch.mjs', fn: 'fetchMailAndSlack' }, { file: 'server/inbox/fetch.mjs', fn: 'fetchGranola' }, { file: 'server/inbox/rules.mjs', fn: 'applyRules' }, { file: 'server/inbox/tiered.mjs', fn: 'haikuFill' }, { file: 'server/inbox/tiered.mjs', fn: 'sonnetWrite' }, { file: 'server/inbox/index.mjs', fn: 'shadow' }],
    runs: [{ kind: 'fetch', title: 'Inbox list' }, { kind: 'fetch', title: 'Inbox fill-in' }, { kind: 'inbox', title: 'Inbox notes' }], source: 'inbox', flagOn: 'tieredInbox', to: ['cache-shadow'],
    trigger: 'Right after every inbox run while the tieredInbox flag is off. When it\'s on, it replaces the Sonnet run.',
    what: 'Cheapest first, each step only gets what the step before couldn\'t settle: Haiku lists Gmail (copies, no judging), Slack and Granola come in by code → a thread with no new message reuses its card → code rules (receipts, outages…) → TypeSafe\'s Jev (sender, subject, scrubbed snippet only) → Haiku fills in → Sonnet writes notes only for new reply/important cards.',
    order: { how: 'mixed', text: 'The box is decided by the first tier that is sure: a code rule (p=1), Jev above its threshold, else Haiku. Each answer is kept as a judgment with who made it. No priority score.',
      quotes: [{ file: 'server/inbox/tiered.mjs', text: ('box: "reply" if someone asks ' + ME + (' to answer, decide or do something and ' + HE + ' ' + HASNT)) }] },
    fields: ['key', 'who', 'where', 'subj', 'body', 'actions', 'box', 'important', 'area', 'todoist'], writes: ['data/inbox-shadow.json', 'data/trial/tiered *.json'],
  },
  {
    id: 'fetch-linear', lane: 'fetch', title: 'Linear backlog fetch', kind: 'model', model: 'fetch', code: [{ file: 'server/sources.mjs', fn: 'fetchLinear' }],
    runs: { kind: 'fetch', title: 'Linear backlog' }, source: 'linear', to: ['screen-backlog'],
    trigger: 'Only when you open or refresh the Helm backlog.', what: 'Haiku lists open issues in your team.',
    fields: ['id', 'title', 'description', 'labels', 'status', 'priority', 'url', 'createdAt', 'updatedAt'], writes: ['state.linear.issues'],
  },

  { id: 'cache-cal', lane: 'cache', title: 'calendar.events', kind: 'data', cache: 'calendar', to: ['store-sync', 'think-plan', 'screen-mast'] },
  { id: 'cache-todoist', lane: 'cache', title: 'todoist.tasks', kind: 'data', cache: 'todoist', to: ['store-sync', 'think-plan', 'think-overview'] },
  { id: 'cache-asana', lane: 'cache', title: 'asana.tasks', kind: 'data', cache: 'asana', to: ['think-plan', 'think-overview'] },
  { id: 'cache-jira', lane: 'cache', title: 'jira.issues + refs', kind: 'data', cache: 'jira', to: ['store-sync', 'think-plan', 'think-overview'] },
  { id: 'cache-inbox', lane: 'cache', title: 'inbox.messages', kind: 'data', cache: 'inbox', to: ['store-sync', 'think-plan', 'think-overview', 'screen-inbox'] },
  { id: 'cache-shadow', lane: 'cache', title: 'inbox-shadow.json', kind: 'data', sub: 'compared, not shown', to: [] },
  { id: 'cache-plan', lane: 'written', title: 'plan', kind: 'data', cache: 'plan', to: ['store-sync', 'screen-today', 'screen-mast', 'think-replan'] },
  { id: 'cache-overview', lane: 'written', title: 'overview', kind: 'data', cache: 'overview', to: ['store-sync', 'screen-tasks', 'screen-roadmap'] },

  {
    id: 'store-sync', lane: 'store', title: 'Import and link', kind: 'code', code: [{ file: 'server/shadow.mjs', fn: 'sync' }, { file: 'server/links.mjs', fn: 'syncFromState' }, { file: 'server/ingest.mjs', fn: 'importCache' }, { file: 'server/links.mjs', fn: 'reconcileFromState' }],
    trigger: '5 seconds after any fetch, plan, inbox or overview save (and 1 second after you confirm or remove a link).', to: ['store-db'],
    what: 'Code, free and the same every time. Imports each cache whose last fetch didn\'t fail as entities (one sync_run per source), then each producer re-states its links. A run only withdraws its own links in the scopes it fully read; a failed fetch changes nothing.',
    producers: true, writes: ['helm.db: entity, source_identity, sync_run, edge_assertion, event'],
  },
  {
    id: 'store-db', lane: 'store', title: 'helm.db', kind: 'data', store: true, code: [{ file: 'server/db.mjs', fn: 'open' }, { file: 'server/links.mjs', fn: 'graphFromDb' }, { file: 'server/shadow.mjs', fn: 'graph' }],
    what: 'Entities, their ids in each app, links with who made them, your link edits and choices. The screens read links from here (graphFromDb) while the dbLinks flag is on.', to: ['screen-connected'],
  },

  {
    id: 'think-plan', lane: 'think', title: 'Day plan', kind: 'model', model: 'plan', code: [{ file: 'server/sources.mjs', fn: 'generatePlan' }, { file: 'server/sources.mjs', fn: 'bundle' }, { file: 'server/items.mjs', fn: 'applyDecisions' }, { file: SCHED, fn: 'tick' }],
    runs: { kind: 'plan', title: 'Plan the day' }, source: 'plan', to: ['cache-plan'],
    trigger: 'Once each weekday, the first time there\'s no plan for today after 6:30am (redone in the morning if it was made before 5am and not agreed). Also when you click Plan my day.',
    what: 'One Sonnet run gets everything in the bundle below and proposes the day: up to 6 tasks in order, time blocks, meetings, quick wins, things Claude can do, waiting, needs a look, heads-up, week ahead. Then code re-applies what you already decided today (done, dropped, later), even under a new id.',
    inputs: [
      { name: 'now, today', note: 'the time' }, { name: 'calendar', from: 'calendar.events', note: 'every event, next 7 days' },
      { name: 'todoist', from: 'todoist.tasks', note: 'every open Work task' }, { name: 'asana', from: 'asana.tasks', note: 'every open Asana task assigned to you' }, { name: 'jira', from: 'jira.issues', note: 'tickets updated in 7 days' },
      { name: 'inbox', from: 'inbox.messages', note: 'every card, body cut to 400 characters (160 for done), without Helm\'s click prompts; empty fields dropped' }, { name: 'latestBrief', note: 'the vault\'s latest daily/<date> brief.json' },
      { name: 'roadmap', note: 'the vault\'s _system/roadmap.json, whole' }, { name: 'briefState', note: 'your focus order from the Brief pane' },
      { name: 'recentDismissals', note: 'what you dismissed in the last 10 days' },
    ],
    bundleCode: { file: 'server/sources.mjs', fields: ['now', 'today', 'calendar', 'todoist', 'asana', 'jira', 'inbox', 'latestBrief', 'roadmap', 'briefState', 'recentDismissals'] },
    order: { how: 'model', text: 'The order is Sonnet\'s judgment. The prompt asks for "the order you\'d do them" and to put 2-minute wins first, with your working-style and prioritization notes and the morning-brief rules pasted in. No score is computed, nothing ranks the candidates in code, and the reasons are only the one-line "why" per task.',
      quotes: [{ file: 'server/sources.mjs', text: '- Opinionated: tasks in the order you\'d do them, at most 6' }, { file: 'server/sources.mjs', text: 'Respect focus time; put the 2-minute wins first.' }, { file: 'server/sources.mjs', text: 'const PLAN_NOTES = rig.context.planNotes;' }] },
    fields: ['summary', 'tasks', 'blocks', 'meetings', 'quick', 'claudeJobs', 'waiting', 'needsLook', 'headsUp', 'weekAhead', 'doneYesterday', 'refs', 'suggestLater', 'startBy'],
    writes: ['state.plan', 'vault daily/<date> brief.json', 'vault daily note "Morning plan (Helm)" (committed)'],
  },
  {
    id: 'think-replan', lane: 'think', title: 'Plan update', kind: 'model', model: 'overview', code: [{ file: 'server/sources.mjs', fn: 'updatePlan' }, { file: 'server/sources.mjs', fn: 'fingerprint' }, { file: 'server/sources.mjs', fn: 'unchanged' }],
    runs: { kind: 'replan', title: 'Update the plan' }, source: 'replan', to: ['cache-plan'],
    trigger: 'Hourly on weekdays and after every inbox run, but skipped when nothing it reads changed (forced at least every 3 hours, and on a full refresh).',
    what: 'Sonnet re-checks each open plan task against fresh data and its own Slack, Gmail or Jira thread, and says open, done, overtaken or changed, with one line of evidence. It rewrites the side lists. Your own choices win: it never touches a task you marked or kept.',
    order: { how: 'none', text: 'It never reorders tasks. It can only mark them done or rewrite their text; the order stays the morning plan\'s, plus your own moves.' },
    quotes: [{ file: 'server/sources.mjs', text: ('- done: there is evidence ' + ME + ' did it') }],
    fields: ['summary', 'tasks', 'status', 'evidence', 'needsLook', 'waiting', 'headsUp'], writes: ['state.plan (task status, text, side lists)', 'vault daily/<date> brief.json'],
  },
  {
    id: 'think-overview', lane: 'think', title: 'Tasks + Roadmap sort', kind: 'model', model: 'overview', code: [{ file: 'server/sources.mjs', fn: 'generateOverview' }, { file: 'server/sources.mjs', fn: 'bundle' }],
    runs: { kind: 'overview', title: 'Tasks + Roadmap' }, source: 'overview', to: ['cache-overview'],
    trigger: 'After every inbox run (skipped when nothing it reads changed, forced every 3 hours) and on a full refresh.',
    what: 'Sonnet puts every Todoist task in one group with a line of evidence, and writes the Roadmap: full cards for "now" areas (health, why, next step, milestones, tickets), a line for "next", titles for "later". Same bundle as the day plan.',
    order: { how: 'model', text: 'Which group a task lands in is Sonnet\'s judgment. The groups\' order on the Tasks screen is fixed in code; inside a group, tasks keep Todoist\'s order. Roadmap areas show in the order Sonnet returns them.',
      quotes: [{ file: 'server/sources.mjs', text: 'TASKS: put every Todoist task (by id) in exactly one group:' }] },
    fields: ['tasksLede', 'tasks', 'group', 'evidence', 'roadmapLede', 'now', 'next', 'later', 'health', 'milestones', 'propose'], writes: ['state.overview'],
  },
  {
    id: 'think-closeout', lane: 'think', title: 'Closeout', kind: 'model', model: 'closeout', code: [{ file: 'server/sources.mjs', fn: 'runCloseout' }, { file: SCHED, fn: 'tick' }],
    runs: { kind: 'closeout', title: 'End-of-day closeout' }, source: 'closeout', to: ['screen-today'],
    trigger: 'Once each weekday from 4:05pm (until 11pm if the Mac was asleep), skipping days off in the vault\'s holidays.json.',
    what: 'Sonnet follows the vault\'s _system/routines/closeout.md: writes the day\'s notes and commits them in the vault, may create Todoist tasks, and proposes everything else for you to tick.',
    quotes: [{ file: 'server/sources.mjs', text: 'Read ${vault.VAULT_DIR}/_system/routines/closeout.md and follow it' }], writes: ['vault daily note + brief.json (committed)', 'Todoist (new tasks only)'],
  },
  {
    id: 'think-chat', lane: 'think', title: 'Chats and Claude actions', kind: 'model', model: 'chat', code: [{ file: 'server/chats.mjs', fn: 'startAction' }, { file: 'server/agent.mjs', fn: 'run' }, { file: 'server/agent.mjs', fn: 'ownerContext' }, { file: 'server/gate.mjs', fn: 'decide' }],
    runs: [{ kind: 'chat' }, { kind: 'action' }], to: ['screen-panel'],
    trigger: 'When you ask: Ask Claude, Do it, Draft it, Look into it, a prompt chip, Start the day\'s Claude jobs.',
    what: 'Opus, up to 150 turns, with your standing rules (global hard rules and writing style, the vault memory index and core notes) added to every session. Every tool call goes through the gate: reads and drafts run; creates and edits run and are listed; anything that reaches people or costs money waits for your OK; sends and deletes are always blocked.',
    writes: ['state.chats, state.panels', 'whatever you approve'],
  },

  { id: 'screen-today', lane: 'screen', title: 'Today / Start my day', kind: 'screen', code: [{ file: 'public/app.js', fn: 'renderStart' }, { file: 'public/app.js', fn: 'renderToday' }],
    what: 'The plan: tasks in plan order, blocks on a timeline, meetings, quick wins, Claude jobs, waiting, heads-up. You accept, drop or move tasks; dragging reorders them.',
    order: { how: 'owner', text: 'Plan order from the morning run, then your own: dragging (reorder), Make it Now (to the top), Add (after the last open task).', quotes: [{ file: 'server/index.mjs', text: "'POST /api/plan/reorder'" }] } },
  { id: 'screen-mast', lane: 'screen', title: 'Mast (left panel)', kind: 'screen', code: [{ file: 'public/app.js', fn: 'renderMast' }],
    what: 'Now (the first agreed, open task), Up next (the rest in order), Claude\'s "looks done" marks, Nice to have (quick wins), Schedule (next meetings and blocks).',
    order: { how: 'code', text: 'Now and Up next: agreed plan tasks in plan order, done ones left out. Schedule: today\'s live calendar meetings plus the plan\'s focus/quick blocks, sorted by start time, first 6.',
      quotes: [{ file: 'public/app.js', text: "const queue = live ? p.tasks.filter(t => t.state === 'accepted' && !t.isDone) : [];" }] } },
  { id: 'screen-inbox', lane: 'screen', title: 'Messages', kind: 'screen', code: [{ file: 'public/app.js', fn: 'renderInbox' }],
    what: 'Inbox cards in three boxes. Moving a card is yours and sticks.',
    order: { how: 'code', text: 'Newest first inside the box you\'re looking at.', quotes: [{ file: 'public/app.js', text: '.sort((a, b) => String(b.time).localeCompare(String(a.time)))' }] } },
  { id: 'screen-tasks', lane: 'screen', title: 'Tasks', kind: 'screen', code: [{ file: 'public/app.js', fn: 'renderTasks' }, { file: 'public/app.js', fn: 'groupOf' }],
    what: 'Every open Todoist task, in the group the overview gave it. A task the overview didn\'t place gets a group from its due date, by code.',
    order: { how: 'code', text: 'Groups in a fixed order (Today, Looks done, Answered, Claude can take these, This week, Overdue, Probably stale, Later, No date); inside each, Todoist\'s order.', quotes: [{ file: 'public/app.js', text: "['looksdone', 'Looks done', 'check-check'" }] } },
  { id: 'screen-roadmap', lane: 'screen', title: 'Roadmap', kind: 'screen', code: [{ file: 'public/app.js', fn: 'renderRoadmap' }],
    what: 'Now / Next / Later areas from the overview. Health, milestones and the proposed change are Sonnet\'s words.' },
  { id: 'screen-connected', lane: 'screen', title: 'Connected strip', kind: 'screen', code: [{ file: 'public/app.js', fn: 'connectedHtml' }],
    what: 'On a task, message, meeting or area: the things linked to it. Claude\'s suggestions have Keep; any link has Remove.',
    order: { how: 'code', text: 'By kind (area, ticket, Todoist, plan task, meeting, message), then yours before code before Claude. First 14.', quotes: [{ file: 'public/app.js', text: 'kindRank = { area: 0, jira: 1, todoist: 2, task: 3, meeting: 4, message: 5 }' }] } },
  { id: 'screen-panel', lane: 'screen', title: 'Side panel and chats', kind: 'screen', code: [{ file: 'public/app.js', fn: 'renderCenter' }],
    what: 'Claude\'s panels (show_panel), chat tabs, approval cards.' },
  { id: 'screen-backlog', lane: 'screen', title: 'Helm backlog', kind: 'screen', what: 'Linear issues in your team, with Implement now.' },
];

const readRuns = (file = path.join(DATA, 'runs.jsonl')) => {
  try { return fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; }
};
const matches = (r, m) => [].concat(m).some(x => r.kind === x.kind && (!x.title || r.title === x.title));
const dayOf = iso => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(iso));

export function systemMap({ state, db = null, runsFile, flagsFile = path.join(DATA, 'flags.json'), now = Date.now() } = {}) {
  const runs = readRuns(runsFile);
  let flags = {}; try { flags = JSON.parse(fs.readFileSync(flagsFile, 'utf8')); } catch {}
  const today = dayOf(now), weekAgo = now - 7 * 864e5;
  let producers = [], counts = null;
  try {
    db ||= openRead();
    producers = db.prepare('SELECT producer, SUM(active) AS active, SUM(1 - active) AS withdrawn FROM edge_assertion GROUP BY producer ORDER BY producer').all();
    counts = Object.fromEntries(['entity', 'edge_assertion', 'edge_override', 'sync_run', 'event', 'judgment'].filter(t => tableNames(db).includes(t)).map(t => [t, db.prepare(`SELECT COUNT(*) AS n FROM ${q(t)}`).get().n]));
  } catch (e) { counts = { error: e.message }; }
  const cacheCount = c => {
    const s = state || {};
    return { calendar: s.calendar?.events?.length, todoist: s.todoist?.tasks?.length, jira: (s.jira?.issues?.length ?? 0) + (s.jira?.refs?.length ?? 0), inbox: s.inbox?.messages?.length, plan: s.plan?.tasks?.length, overview: s.overview?.tasks?.length }[c];
  };
  const stages = STAGES.map(st => {
    const live = {};
    if (st.runs) {
      const mine = runs.filter(r => matches(r, st.runs));
      const last = mine.at(-1);
      const sum = xs => +xs.reduce((s, r) => s + (r.cost || 0), 0).toFixed(4);
      const t = mine.filter(r => dayOf(r.at) === today), w = mine.filter(r => Date.parse(r.at) >= weekAgo);
      live.last = last ? { at: last.at, model: last.model, cost: last.cost, ms: last.ms, turns: last.turns, error: last.error || null, title: last.title } : null;
      live.today = { runs: t.length, cost: sum(t) };
      live.week = { runs: w.length, cost: sum(w), avg: w.length ? +(sum(w) / w.length).toFixed(4) : 0 };
      live.errors7d = w.filter(r => r.error).length;
    }
    if (st.source && state?.sources?.[st.source]) {
      const s = state.sources[st.source];
      live.status = s.status; live.fetchedAt = s.fetchedAt || null; live.failedAt = s.failedAt || null; live.error = s.error || null; live.skipped = s.skipped || 0; live.note = s.note || null;
    }
    if (st.cache) live.count = cacheCount(st.cache);
    if (st.flagOn) live.active = !!flags[st.flagOn];
    if (st.flagOff) live.active = !flags[st.flagOff];
    if (st.producers) live.producers = producers;
    if (st.store) live.counts = counts;
    if (st.id === 'store-db') live.dbLinks = !!flags.dbLinks;
    return { ...st, modelId: st.model ? MODELS[st.model] : null, live };
  });
  return { lanes: LANES, stages, flags, models: MODELS, generatedAt: new Date(now).toISOString() };
}

export function planExample({ state, db = null, roadmap = null, runsFile } = {}) {
  const p = state?.plan;
  if (!p) return { plan: null };
  const runs = readRuns(runsFile).filter(r => r.kind === 'plan');
  const run = runs.findLast(r => Math.abs(Date.parse(r.at) - Date.parse(p.generatedAt)) < 15 * 60e3) || runs.at(-1) || null;
  const inputs = {
    calendar: state.calendar?.events?.length || 0, todoist: state.todoist?.tasks?.length || 0, jira: state.jira?.issues?.length || 0,
    inbox: state.inbox?.messages?.length || 0, roadmap: roadmap ? (roadmap.areas || []).length : null,
  };
  let entityOf = () => null, linksOf = () => [], priority = { question: false, judgments: {} };
  try {
    db ||= openRead();
    const byKey = db.prepare("SELECT e.id, e.type, e.title, e.source FROM source_identity s JOIN entity e ON e.id = s.entity_id WHERE s.kind = 'legacy_key' AND s.external_id = ?");
    entityOf = key => byKey.get(key) || null;
    linksOf = id => edgesFor(db, [id]).map(l => {
      const other = l.a === id ? l.b : l.a;
      const e = db.prepare('SELECT id, type, title, source FROM entity WHERE id = ?').get(other);
      return { rel: l.rel, style: l.style, producers: [...new Set(l.by.map(b => b.producer))], other: e, why: l.by[0]?.why || l.override?.why || null };
    });
    priority.question = !!db.prepare("SELECT 1 FROM question WHERE id = 'helm.priority'").get();
    if (priority.question) {
      for (const j of db.prepare("SELECT * FROM judgment WHERE question = 'helm.priority' AND state = 'selected' ORDER BY created_at").all()) priority.judgments[j.entity_id] = { answer: parse(j.answer), p: j.p, note: j.note, producer: j.producer, dist: parse(j.dist), at: j.created_at };
    }
  } catch {}
  const tasks = (p.tasks || []).map((t, i) => {
    const e = entityOf(`plan:${t.id}`);
    return {
      pos: i + 1, id: t.id, title: t.title, why: t.why, mins: t.mins, state: t.state, isDone: !!t.isDone, doneBy: t.doneBy || null, doneKind: t.doneKind || null, own: !!t.own,
      pinnedNow: t.pinnedNow || null, startBy: t.startBy || null, suggestLater: t.suggestLater || null, claude: t.claude,
      refs: (t.refs || []).map(k => ({ key: k, entity: entityOf(k) })), links: t.links || [],
      entity: e, storeLinks: e ? linksOf(e.id) : [], priority: e ? priority.judgments[e.id] || null : null,
    };
  });
  return {
    plan: { date: p.date, generatedAt: p.generatedAt, updatedAt: p.updatedAt || null, agreed: !!p.agreed, agreedAt: p.agreedAt || null, summary: p.summary,
      counts: { blocks: (p.blocks || []).length, meetings: (p.meetings || []).length, quick: (p.quick || []).length, claudeJobs: (p.claudeJobs || []).length, waiting: (p.waiting || []).length, needsLook: (p.needsLook || []).length, headsUp: (p.headsUp || []).length } },
    run: run && { at: run.at, model: run.model, cost: run.cost, ms: run.ms, turns: run.turns, input: run.input, output: run.output, cacheRead: run.cacheRead, cacheWrite: run.cacheWrite },
    inputs, tasks, priority: { question: priority.question, count: Object.keys(priority.judgments).length },
  };
}

export function checkMap({ root = ROOT } = {}) {
  const text = new Map();

  const WORDS = { ME, FULL, HE, HIM, HIS, HIMSELF, HE_CAP, HASNT, IS };
  const named = t => t.replace(/\$\{(\w+)\}|['"] \+ (\w+) \+ ['"]/g, (m, x, y) => WORDS[x || y] ?? m);
  const read = f => { if (!text.has(f)) { try { text.set(f, named(fs.readFileSync(path.join(root, f), 'utf8'))); } catch { text.set(f, null); } } return text.get(f); };
  const defines = (src, fn) => new RegExp(`(function\\*?\\s+${fn}\\s*\\(|(const|let|var)\\s+${fn}\\s*=|^\\s*${fn}\\s*\\(.*\\)\\s*\\{)`, 'm').test(src);
  const out = [];
  for (const st of STAGES) {
    for (const c of st.code || []) {
      const src = read(c.file);
      out.push({ ok: !!src && defines(src, c.fn), what: `${st.id}: ${c.file} defines ${c.fn}` });
    }
    if (st.model) out.push({ ok: !!MODELS[st.model], what: `${st.id}: MODELS.${st.model} exists` });
    if (st.model && st.code?.length) {
      const files = [...new Set(st.code.map(c => c.file))].map(read).join('\n');
      out.push({ ok: files.includes(`MODELS.${st.model}`), what: `${st.id}: its code uses MODELS.${st.model}` });
    }
    for (const qt of [...(st.quotes || []), ...(st.order?.quotes || [])]) out.push({ ok: !!read(qt.file)?.includes(qt.text), what: `${st.id}: ${qt.file} still says "${qt.text.slice(0, 60)}"` });
    const main = st.code?.[0] && read(st.code[0].file);
    for (const f of st.fields || []) out.push({ ok: !!main && new RegExp(`\\b${f}\\s*:`).test(main), what: `${st.id}: ${st.code?.[0]?.file} has field ${f}` });
    if (st.bundleCode) {
      const src = read(st.bundleCode.file), body = src?.match(/function bundle\(\)\s*\{[\s\S]*?\n\}/)?.[0] || '';
      const has = [...body.matchAll(/^\s+(\w+)\s*:/gm)].map(m => m[1]).concat([...body.matchAll(/\b(now|today)\s*:/g)].map(m => m[1]));
      for (const f of st.bundleCode.fields) out.push({ ok: has.includes(f), what: `${st.id}: bundle() sends ${f}` });
      for (const f of new Set(has)) out.push({ ok: st.bundleCode.fields.includes(f), what: `${st.id}: the map lists bundle() field ${f}` });
    }
    for (const t of st.to || []) out.push({ ok: STAGES.some(x => x.id === t), what: `${st.id}: arrow to ${t} has a box` });
  }
  return out;
}

export function routes(getState, getRoadmap) {
  const roadmap = () => { try { return getRoadmap(); } catch { return null; } };
  return {
    'GET /api/hull/tables': () => ({ tables: tables() }),
    'GET /api/hull/rows': ({ table, page, size, sort, dir, q: text, col, val }) => rows({ table, page, size, sort, dir, q: text, col, val }),
    'GET /api/hull/caches': () => ({ ...caches({ state: getState(), roadmap: roadmap() }), shadow: shadowSummary() }),
    'GET /api/hull/search': ({ q: text }) => ({ results: search({ q: text }) }),
    'GET /api/hull/entity': ({ id, key }) => entity({ id, key }),
    'GET /api/hull/links': () => linkOverview(),
    'GET /api/hull/map': () => ({ ...systemMap({ state: getState() }), example: planExample({ state: getState(), roadmap: roadmap() }) }),
  };
}
