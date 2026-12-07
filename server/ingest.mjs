import { parseLegacyKey, legacyKey, DEFAULT_ACCOUNTS, LEGACY } from './model.mjs';
import { jiraIn, todoistIn, linkHrefs, aboutKey } from './rules.mjs';
import { ME, setting } from './rig.mjs';

const JIRA_SITE = setting('jira', 'site');
const PRIORITY = { p1: 1, p2: 2, p3: 3, p4: 4 };

const need = (v, what) => { if (v == null || v === '') throw new Error(`malformed record: no ${what}`); return v; };
const legacy = key => ({ ...LEGACY, external_id: key, strength: 'provisional' });

export const mapping = {
  todoist(t, account) {
    const id = need(t.id, 'todoist id');
    return {
      type: 'task', source: 'todoist', account,
      aliases: [{ kind: 'task', external_id: id, strength: 'strong' }, ...(account === DEFAULT_ACCOUNTS.todoist ? [legacy(`todoist:${id}`)] : [])],
      fields: { title: t.content || '', body: t.description, due: t.dueDate, priority: PRIORITY[t.priority] ?? null, href: `https://app.todoist.com/app/task/${id}`, source_status: 'open', status: 'open', ext: { labels: t.labels || [], parentId: t.parentId || null, addedAt: t.addedAt || null } },
    };
  },
  area(a, account) {
    const id = need(a.id, 'area id');
    return {
      type: 'roadmap_item', source: 'vault', account,
      aliases: [{ kind: 'area', external_id: id, strength: 'strong' }, ...(account === DEFAULT_ACCOUNTS.vault ? [legacy(`area:${id}`)] : [])],
      fields: { title: a.title || id, source_status: a.status || null, status: a.status === 'done' ? 'done' : 'open', ext: { goal: a.goal || null, target: a.target || null, match: a.match || [], jira: (a.jira || []).map(x => x.key || x), dates: a.dates || [] } },
    };
  },

  jira(i, account) {
    const key = need(i.key, 'jira key');
    return {
      type: 'task', source: 'jira', account, stub: !i.id,
      aliases: [...(i.id ? [{ kind: 'issue', external_id: String(i.id), strength: 'strong' }] : []),
        { kind: 'issue_key', external_id: key, strength: 'provisional' }, ...(account === DEFAULT_ACCOUNTS.jira ? [legacy(`jira:${key}`)] : [])],
      fields: { title: i.summary ? `${key} ${i.summary}` : key, source_status: i.status || null, href: `https://${JIRA_SITE}/browse/${key}`, ext: { priority: i.priority || null, assignee: i.assignee || null, updated: i.updated || null } },
    };
  },

  calendar(e, account) {
    const id = need(e.id, 'event id');
    return {
      type: 'meeting', source: 'gcal', account, ...(e.workspace ? { workspace: e.workspace } : {}),
      aliases: [{ kind: 'event', external_id: id, strength: 'strong' }, ...(account === DEFAULT_ACCOUNTS.gcal ? [legacy(`cal:${id}`)] : [])],
      fields: { title: e.title || '', starts_at: e.start, ends_at: e.end, all_day: !!e.allDay, href: e.htmlLink, source_status: e.declined ? 'declined' : 'accepted', ext: { who: e.who || null } },
    };
  },

  message(m) {
    const id = need(m.id, 'message id');
    const thread = /^(gmail|slack|granola|jira|hubspot):./.test(id);
    return {
      type: 'message', source: m.src || 'inbox', account: 'helm', stub: !thread, ...(m.workspace ? { workspace: m.workspace } : {}),
      aliases: [...(thread ? [{ source: 'inbox', account: 'helm', kind: 'thread', external_id: id, strength: 'strong' }] : []),
        { source: 'inbox', account: 'helm', kind: 'inbox_id', external_id: id, strength: 'provisional' }, legacy(`msg:${id}`)],
      fields: { title: `${m.who || ''}: ${m.subj || ''}`, body: (m.body || []).join('\n'), href: m.href, ext: { src: m.src || null, who: m.who || null, where: m.where || null, time: m.time || null, inbox_id: id } },
    };
  },

  planEntry(t, date) {
    const id = need(t.id, 'plan task id');
    return {

      type: 'plan_entry', source: 'helm', account: 'local',
      aliases: [{ source: 'helm', account: 'local', kind: 'plan_task', external_id: id, strength: 'strong' }, legacy(`plan:${id}`)],
      fields: { title: t.title || '', ext: { date, why: t.why || null, next: t.next || null, mins: t.mins ?? null } },
    };
  },
};

export function refRecord(key) {
  key = legacyKey(key);
  const k = parseLegacyKey(key);
  if (!k) return null;
  const aliases = [k.alias, legacy(key)];
  return { type: k.type, source: k.source === 'inbox' ? 'inbox' : k.source, account: k.account, ref: true, aliases, fields: { title: k.id } };
}

export async function entityForKey(t, key) {
  key = legacyKey(key);
  const id = await t.resolve({ ...LEGACY, external_id: key });
  if (id) return id;
  const rec = refRecord(key);
  if (!rec) throw new Error(`can't place legacy key ${key}`);
  return (await t.upsert(rec)).id;
}

export const recordId = (t, rec) => t.resolve({ source: rec.source, account: rec.account, ...rec.aliases[0] });

export const refs = {
  todoist: t => jiraIn(t.content, t.description).map(j => `jira:${j}`),
  calendar: e => jiraIn(e.title).map(j => `jira:${j}`),
  message: m => [...jiraIn(m.subj, ...(m.body || [])).map(j => `jira:${j}`), ...(m.todoist ? [`todoist:${m.todoist}`] : []), ...(m.refs || []).map(legacyKey)],
  planEntry: t => [aboutKey(t), ...jiraIn(t.title, t.why, t.next, ...linkHrefs(t.links)).map(j => `jira:${j}`), ...todoistIn(...linkHrefs(t.links)).map(td => `todoist:${td}`), ...(t.refs || []).map(legacyKey)].filter(Boolean),
  area: (a, overview) => [...(a.jira || []).map(x => x.key || x), ...(Array.isArray(overview?.jira) ? overview.jira : jiraIn(String(overview?.jira || '')))].filter(Boolean).map(j => `jira:${j}`),
};

export function jiraRefKeys(state, areas = [], { now = Date.now(), max = 20, freshMs = 864e5 } = {}) {
  const over = Object.fromEntries([...(state.overview?.now || []), ...(state.overview?.next || [])].map(a => [a.id, a]));
  const named = [
    ...(state.plan?.tasks || []).flatMap(refs.planEntry), ...(state.inbox?.messages || []).flatMap(refs.message),
    ...areas.flatMap(a => refs.area(a, over[a.id])), ...(state.todoist?.tasks || []).flatMap(refs.todoist),
    ...(state.calendar?.events || []).flatMap(refs.calendar),
  ].filter(k => /^jira:[A-Z][A-Z0-9]+-\d+$/.test(k)).map(k => k.slice(5));
  const have = new Set((state.jira?.issues || []).map(i => i.key));
  const wanted = [...new Set(named)].filter(k => !have.has(k));
  const fresh = new Set((state.jira?.refs || []).filter(i => now - Date.parse(i.at || 0) < freshMs).map(i => i.key));
  return { wanted, lookup: wanted.filter(k => !fresh.has(k)).slice(0, max) };
}

export function usable(state, name, blob) {
  const s = state.sources?.[name];
  if (!Array.isArray(blob)) return `no ${name} cache`;
  if (s?.status === 'error') return `${name}'s last fetch failed: ${s.error || 'error'}`;
  return null;
}

const nameWords = who => new Set(String(who || '').replace(/\([^)]*\)/g, ' ').toLowerCase().split(/[^a-z]+/).filter(w => w.length >= 3));
export function sameSender(a, b) {
  const x = nameWords(a), y = nameWords(b);
  return [...x].some(w => y.has(w));
}
async function adoptRenamed(t, run, m, rec, claimed) {
  if (!m.href || await recordId(t, rec)) return;

  const exact = e => (String(e.ext?.who || '').trim() === String(m.who || '').trim() ? 1 : 0);
  const cands = (await t.entities({ type: 'message', href: m.href }))
    .filter(e => e.last_seen_run && e.last_seen_run !== run && !claimed.has(e.id) && sameSender(e.ext?.who, m.who))
    .sort((a, b) => exact(b) - exact(a) || (a.updated_at < b.updated_at ? 1 : -1));
  if (!cands.length) return;

  for (const a of rec.aliases.filter(a => a.strength !== 'strong')) await t.addAlias(cands[0].id, { source: rec.source, account: rec.account, ...a }, { run_id: run, why: 'the inbox run renamed this thread' });
}

async function importSource(store, { source, account, scope, rows, map, refsOf, failed, renames = false, goneWhenMissing = null, after = null }) {
  if (failed) return store.sync({ source, account, scope }, async () => { throw new Error(failed); });
  return store.sync({ source, account, scope }, async (t, run) => {
    const ids = [], claimed = new Set();
    for (const row of rows) {
      if (renames) await adoptRenamed(t, run, row, map(row), claimed);
      const r = await t.upsert({ ...map(row), run });
      claimed.add(r.id);
      ids.push(r.id);
      for (const key of refsOf ? refsOf(row) : []) { const rec = refRecord(key); if (rec) await t.upsert(rec); }
      if (after) await after(t, row, r.id, run);
    }
    let gone = 0;
    if (goneWhenMissing) {
      const seen = new Set(ids);
      for (const e of await t.entities({ source, type: goneWhenMissing.type, stub: 0 })) {
        if (seen.has(e.id) || e.gone_at) continue;
        if (!(await t.aliases(e.id)).some(a => a.source === source && a.account === account && a.strength === 'strong')) continue;
        if (await t.markGone(e.id, goneWhenMissing.signal, { run_id: run })) gone++;
      }
    }
    return { count: ids.length, ids, ...(goneWhenMissing ? { gone } : {}) };
  });
}

const INBOX_QUESTIONS = [
  { id: 'important', applies_to: 'message', prompt: ('Does this thread change a plan, deadline or decision, or answer ' + ME + '?'), options: ['true', 'false'] },
  { id: 'roadmap_area', applies_to: 'message', prompt: 'Which roadmap area is this thread about?', options: [] },
  { id: 'todoist_match', applies_to: 'message', prompt: 'Which open Todoist task is this thread directly about?', options: [] },
];
const KNOWN_QUESTIONS = new Set(['inbox_box', ...INBOX_QUESTIONS.map(q => q.id)]);
async function inboxJudgments(t, m, id, run) {
  const done = new Set();
  for (const j of m.judgments || []) {

    if (!KNOWN_QUESTIONS.has(j.question) || !j.producer || done.has(j.question)) continue;
    done.add(j.question);
    if (j.question !== 'inbox_box') for (const q of INBOX_QUESTIONS) if (q.id === j.question) await t.ensureQuestion({ ...q, tiers: ['rule', 'fast', 'smart'] });
    await t.judgment({
      entity_id: id, question: j.question, input_rev: `${m.lastAt || m.time || ''}`, answer: j.answer == null ? null : String(j.answer),
      p: typeof j.p === 'number' ? Math.max(0, Math.min(1, j.p)) : null, note: j.why || null, producer: String(j.producer),
      model: j.model || null, run_id: run, state: 'selected',
    });
  }
}

export async function importCache(store, state, opts = {}) {
  const acct = { ...DEFAULT_ACCOUNTS, ...(opts.accounts || {}) };
  const out = {};
  const areas = opts.roadmap?.areas;
  const over = Object.fromEntries([...(state.overview?.now || []), ...(state.overview?.next || [])].map(a => [a.id, a]));
  out.roadmap = await importSource(store, {
    source: 'vault', account: acct.vault, scope: { file: '_system/roadmap.json', rev: opts.roadmapRev || null },
    rows: areas || [], map: a => mapping.area(a, acct.vault), refsOf: a => refs.area(a, over[a.id]),
    failed: Array.isArray(areas) ? null : 'roadmap.json was not read',
  });
  out.todoist = await importSource(store, {
    source: 'todoist', account: acct.todoist, scope: { blob: 'todoist.tasks', fetchedAt: state.sources?.todoist?.fetchedAt || null },
    rows: state.todoist?.tasks, map: t => mapping.todoist(t, acct.todoist), refsOf: refs.todoist, failed: usable(state, 'todoist', state.todoist?.tasks),

    goneWhenMissing: state.sources?.todoist?.via === 'api' ? { type: 'task', signal: 'not in a complete fetch of open tasks' } : null,
  });
  out.jira = await importSource(store, {
    source: 'jira', account: acct.jira, scope: { blob: 'jira.issues', window: 'updated in the last 7 days', fetchedAt: state.sources?.jira?.fetchedAt || null },
    rows: [...(state.jira?.issues || []), ...(state.jira?.refs || [])], map: i => mapping.jira(i, acct.jira), failed: usable(state, 'jira', state.jira?.issues),
  });
  out.calendar = await importSource(store, {
    source: 'gcal', account: acct.gcal, scope: { blob: 'calendar.events', window: 'next 7 days', fetchedAt: state.sources?.calendar?.fetchedAt || null },
    rows: state.calendar?.events, map: e => mapping.calendar(e, acct.gcal), refsOf: refs.calendar, failed: usable(state, 'calendar', state.calendar?.events),
  });
  out.inbox = await importSource(store, {
    source: 'inbox', account: 'helm', scope: { blob: 'inbox.messages', window: 'last 2 days', fetchedAt: state.inbox?.fetchedAt || null },
    rows: state.inbox?.messages, map: mapping.message, refsOf: refs.message, failed: usable(state, 'inbox', state.inbox?.messages), renames: true,
    after: inboxJudgments,
  });
  const plan = state.plan;
  out.plan = await importSource(store, {
    source: 'helm', account: 'local', scope: { blob: 'plan', date: plan?.date || null, generatedAt: plan?.generatedAt || null },
    rows: plan?.tasks || [], map: t => mapping.planEntry(t, plan.date),
    refsOf: t => [...refs.planEntry(t), ...(plan.meetings || []).map(m => `cal:${m.id}`)],
    failed: plan ? (Array.isArray(plan.tasks) ? null : 'plan has no tasks') : 'no plan',
  });
  return out;
}
