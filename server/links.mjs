import { convertLegacyPair, orient, legacyKey, DEFAULT_ACCOUNTS } from './model.mjs';
import { jiraIn, todoistIn, linkHrefs, aboutKey, areaTerms, yesterdayOf } from './rules.mjs';
import { mapping, entityForKey, recordId, usable, importCache } from './ingest.mjs';
import { reconcileEngine, CONFIDENCE } from './engine-links.mjs';
import { TITLE_PREFIX } from './rig.mjs';

const P = {
  jiraText: 'code:jira-key-in-text',
  inboxTodoist: 'code:inbox-todoist-match',
  inboxRefs: 'model:inbox',
  plan: 'code:plan',
  planRefs: 'model:plan',
  roadmapTicket: 'code:roadmap-ticket',
  roadmapMatch: 'code:roadmap-match',
  overview: 'model:overview',
};
export const PRODUCERS = P;

async function run(store, label, fn) {
  try { return { ok: true, ...(await store.tx(fn)) }; }
  catch (e) { return { ok: false, error: `${label}: ${e?.message || e}` }; }
}
const tally = (acc, r) => ({ asserted: (acc.asserted || 0) + r.asserted, withdrawn: (acc.withdrawn || 0) + r.withdrawn });

async function place(t, xs) {
  const out = [];
  for (const x of xs) {
    if (!x.a || !x.b || x.a === x.b) continue;
    out.push({ ...x, a: await entityForKey(t, x.a), b: await entityForKey(t, x.b) });
  }
  return out;
}
const ref = (from, to, why) => ({ ...convertLegacyPair(legacyKey(from), legacyKey(to)), why });

export async function reconcileFromState(store, state, opts = {}) {
  const acct = { ...DEFAULT_ACCOUNTS, ...(opts.accounts || {}) };
  const imported = opts.imported || {};
  const covered = src => (imported[src] ? imported[src].ok : !usable(state, src, src === 'calendar' ? state.calendar?.events : src === 'inbox' ? state.inbox?.messages : state[src]?.[src === 'todoist' ? 'tasks' : 'issues']));
  const out = {};
  const gen = src => imported[src]?.run || `${src}@${state.sources?.[src]?.fetchedAt || 'unknown'}`;

  async function records(src, rows, map, rules) {
    if (!covered(src)) return { ok: false, error: `${src}: not covered (fetch or import failed)` };
    return run(store, src, async t => {
      let acc = {};
      for (const row of rows || []) {
        const key = map(row), id = await recordId(t, key);
        if (!id) throw new Error(`record not imported: ${key.aliases[0].external_id}`);
        for (const [producer, xs] of Object.entries(rules(row))) {

          const as = [];
          for (const x of xs) {
            const a = x.a === 'self' ? id : await entityForKey(t, x.a), b = x.b === 'self' ? id : await entityForKey(t, x.b);
            if (a !== b) as.push({ a, rel: x.rel, b, why: x.why });
          }
          acc = tally(acc, await t.reconcile({ producer, scopes: [`record:${id}`], generation: gen(src), run_id: imported[src]?.run || null, assertions: as }));
        }
      }
      return acc;
    });
  }
  out.todoist = await records('todoist', state.todoist?.tasks, r => mapping.todoist(r, acct.todoist), r => ({
    [P.jiraText]: jiraIn(r.content, r.description).map(j => ({ a: 'self', rel: 'mentions', b: `jira:${j}`, why: 'names the ticket' })),
  }));
  out.calendar = await records('calendar', state.calendar?.events, r => mapping.calendar(r, acct.gcal), r => ({
    [P.jiraText]: jiraIn(r.title).map(j => ({ a: 'self', rel: 'mentions', b: `jira:${j}`, why: 'names the ticket' })),
  }));
  out.inbox = await records('inbox', state.inbox?.messages, mapping.message, m => ({
    [P.jiraText]: jiraIn(m.subj, ...(m.body || [])).map(j => ({ a: 'self', rel: 'mentions', b: `jira:${j}`, why: 'names the ticket' })),
    [P.inboxTodoist]: m.todoist ? [{ a: 'self', rel: 'about', b: `todoist:${m.todoist}`, why: 'matched task' }] : [],
    [P.inboxRefs]: (m.refs || []).map(r => ref(`msg:${m.id}`, r, 'Claude linked these')),
  }));

  const plan = state.plan;
  if (!plan || !Array.isArray(plan.tasks) || (imported.plan && !imported.plan.ok)) out.plan = { ok: false, error: 'plan: not covered' };
  else out.plan = await run(store, 'plan', async t => {
    const scope = `plan:${plan.date}`, generation = plan.generatedAt || plan.date;
    const code = [], model = [];

    const msgByHref = {};
    for (const m of state.inbox?.messages || []) if (m.href) msgByHref[m.href] ??= m.id;
    for (const task of plan.tasks) {
      if (!task?.id) throw new Error('plan task with no id');
      const k = `plan:${task.id}`;
      const about = aboutKey(task);
      if (about) code.push({ a: k, rel: 'about', b: about, why: 'is about' });
      for (const j of jiraIn(task.title, task.why, task.next, ...linkHrefs(task.links))) code.push({ a: k, rel: 'mentions', b: `jira:${j}`, why: 'names the ticket' });
      for (const td of todoistIn(...linkHrefs(task.links))) code.push({ a: k, rel: 'about', b: `todoist:${td}`, why: 'links the task' });
      for (const l of task.links || []) if (msgByHref[l?.href]) code.push({ a: k, rel: 'about', b: `msg:${msgByHref[l.href]}`, why: 'links the message' });
      for (const r of task.refs || []) model.push(ref(k, r, 'Claude linked these'));
    }

    for (const m of plan.meetings || []) {
      const name = String(m.title || '').toLowerCase().replace(TITLE_PREFIX, '').slice(0, 18).trim();
      if (name.length < 5) continue;
      for (const task of plan.tasks) if (String(task.title || '').toLowerCase().includes(name)) code.push({ a: `plan:${task.id}`, rel: 'prep_for', b: `cal:${m.id}`, why: 'prep for' });
    }

    let acc = tally({}, await t.reconcile({ producer: P.plan, scopes: [scope], generation, assertions: await place(t, code) }));
    acc = tally(acc, await t.reconcile({ producer: P.planRefs, scopes: [scope], generation, assertions: await place(t, model) }));
    return acc;
  });

  const areas = opts.roadmap?.areas;
  if (!Array.isArray(areas) || (imported.roadmap && !imported.roadmap.ok)) out.roadmap = { ok: false, error: 'roadmap: not covered' };
  else out.roadmap = await run(store, 'roadmap', async t => {
    let acc = {};
    const today = opts.today || plan?.date;
    const oldPlan = e => e.type === 'plan_entry' && today && (e.ext?.date || '') < yesterdayOf(today);
    const candidates = (await t.entities()).filter(e => e.type !== 'roadmap_item' && !(e.type === 'task' && e.source === 'jira') && !oldPlan(e) && !(e.stub && !e.last_seen_run));
    const ids = [];
    for (const a of areas) {
      const id = await recordId(t, mapping.area(a, acct.vault)) || await entityForKey(t, `area:${a.id}`);
      ids.push(id);
      const scope = `roadmap:${id}`, live = a.status !== 'done';
      const listed = live ? (a.jira || []).map(x => x.key || x).filter(Boolean).map(j => ({ a: `jira:${j}`, rel: 'part_of', b: `area:${a.id}`, why: 'roadmap ticket', evidence: [{ listed: j }], confidence: CONFIDENCE.listed })) : [];
      acc = tally(acc, await t.reconcile({ producer: P.roadmapTicket, scopes: [scope], generation: opts.roadmapRev || 'roadmap', assertions: await place(t, listed) }));
      const terms = live ? areaTerms(a) : [];
      const matches = terms.length ? candidates.filter(e => terms.some(re => re.test(e.title || ''))).map(e => ({ a: e.id, rel: 'mentions', b: id, why: 'matches the roadmap area', confidence: CONFIDENCE.match })) : [];
      acc = tally(acc, await t.reconcile({ producer: P.roadmapMatch, scopes: [scope], generation: opts.roadmapRev || 'roadmap', assertions: matches }));
    }

    for (const producer of [P.roadmapTicket, P.roadmapMatch]) {
      const gone = (await t.scopes(producer, 'roadmap:')).filter(s => !ids.includes(s.slice(8)));
      if (gone.length) acc = tally(acc, await t.reconcile({ producer, scopes: gone, generation: opts.roadmapRev || 'roadmap', assertions: [] }));
    }
    return acc;
  });

  if (!state.overview) out.overview = { ok: false, error: 'overview: not covered' };
  else out.overview = await run(store, 'overview', async t => {

    const keys = j => (Array.isArray(j) ? j.filter(Boolean) : jiraIn(String(j || '')));
    const xs = [...(state.overview.now || []), ...(state.overview.next || [])].flatMap(a => keys(a.jira).map(j => ref(`area:${a.id}`, `jira:${j}`, 'roadmap ticket')));
    return tally({}, await t.reconcile({ producer: P.overview, scopes: ['overview'], generation: state.overview.generatedAt || 'overview', assertions: await place(t, xs) }));
  });

  for (const [k, v] of Object.entries(await reconcileEngine(store, state, opts))) out[`engine.${k}`] = v;

  const today = opts.today || plan?.date;
  out.expired = today ? await store.tx(t => t.expirePlans(yesterdayOf(today))) : 0;
  return out;
}

export async function syncFromState(store, state, opts = {}) {
  const imported = await importCache(store, state, opts);
  const links = await reconcileFromState(store, state, { ...opts, imported });
  return { imported, links };
}

export async function editLink(store, state, keyA, keyB, action, { why = null, rel = null, at } = {}) {
  const verdict = { confirm: 'confirmed', remove: 'removed' }[action];
  if (!verdict) throw new Error(`bad link action ${action}`);
  at = at || new Date().toISOString();
  const typed = rel ? { a: keyA, rel, b: keyB } : convertLegacyPair(keyA, keyB);
  await store.tx(async t => {
    const a = await entityForKey(t, typed.a), b = await entityForKey(t, typed.b);
    await t.override({ ...orient(a, typed.rel, b), verdict, why, by: 'owner', at });
  });
  (state.linkEdits ||= {})[[keyA, keyB].sort().join('|')] = { action, at };
}

const KIND = { roadmap_item: ['area', 'web'], plan_entry: ['task', 'helm'], meeting: ['meeting', 'calendar'] };
function nodeOf(e, key) {
  const [kind, app] = KIND[e.type] || (e.type === 'message' ? ['message', e.ext?.src || e.source] : e.source === 'jira' ? ['jira', 'jira'] : ['todoist', 'todoist']);
  return { key, kind, app, title: e.title, href: e.href || undefined, ref: key.slice(key.indexOf(':') + 1), id: e.id, stub: !!e.stub };
}

export async function graphFromDb(store, { showAll = false } = {}) {
  const [entities, aliases, links, runs] = [await store.entities(), await store.allAliases(), await store.links(), await store.runs({ complete: 1 })];
  const byId = new Map(entities.map(e => [e.id, e]));

  const keyOf = new Map();
  const shown = new Map(aliases.filter(a => a.kind !== 'legacy_key' && a.strength === 'provisional').map(a => [a.entity_id + '|' + a.external_id, true]));
  const legacyKeys = new Set();
  for (const a of aliases.filter(a => a.kind === 'legacy_key')) {
    legacyKeys.add(a.entity_id + '|' + a.external_id);
    const cur = keyOf.get(a.entity_id);
    const id = a.external_id.slice(a.external_id.indexOf(':') + 1);
    if (!cur || shown.has(a.entity_id + '|' + id)) keyOf.set(a.entity_id, a.external_id);
  }
  for (const e of entities) if (e.type === 'message' && e.ext?.inbox_id && legacyKeys.has(`${e.id}|msg:${e.ext.inbox_id}`)) keyOf.set(e.id, `msg:${e.ext.inbox_id}`);
  const key = id => keyOf.get(id) || `helm:${id}`;

  const latest = new Map();
  for (const r of runs) latest.set(r.source + '|' + r.account, r.id);
  const current = new Set(latest.values());

  const ticket = e => e.source === 'jira' && e.type !== 'message';
  const refOnly = e => e.stub && !e.last_seen_run && !ticket(e);
  const hidden = e => !showAll && !ticket(e) && (refOnly(e) || (e.last_seen_run && !current.has(e.last_seen_run)));
  const nodes = {}, out = {};
  for (const e of entities) if (!hidden(e)) nodes[key(e.id)] = nodeOf(e, key(e.id));
  const pairs = new Map();
  for (const l of links) {
    const A = byId.get(l.a), B = byId.get(l.b);
    if (!A || !B) continue;
    if (!l.confirmed && (hidden(A) || hidden(B))) continue;
    for (const e of [A, B]) nodes[key(e.id)] ||= nodeOf(e, key(e.id));
    const source = l.confirmed ? 'owner' : l.by.some(b => b.producer.startsWith('code:')) ? 'code' : 'claude';
    const why = l.override?.why || (l.by.find(b => b.producer.startsWith('code:')) || l.by[0])?.why || null;
    const id = [key(l.a), key(l.b)].sort().join('|');
    const prev = pairs.get(id);
    const rank = { owner: 3, code: 2, claude: 1 };

    if (!prev || rank[source] > rank[prev.source]) pairs.set(id, { a: key(l.a), b: key(l.b), rel: l.rel, source, why });
  }
  for (const e of pairs.values()) {
    (out[e.a] ||= []).push({ key: e.b, source: e.source, why: e.why, rel: e.rel });
    (out[e.b] ||= []).push({ key: e.a, source: e.source, why: e.why, rel: e.rel });
  }
  return { nodes, links: out };
}
