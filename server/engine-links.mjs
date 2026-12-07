import { mapping, entityForKey, recordId, usable } from './ingest.mjs';
import { jiraIn, linkHrefs, areaTerms } from './rules.mjs';
import { DEFAULT_ACCOUNTS } from './model.mjs';

export const ENGINE = {
  todoistParent: 'code:todoist-parent',
  jiraParent: 'code:jira-parent',
  roadmapKey: 'code:roadmap-key',
  roadmapMatchTicket: 'code:roadmap-match-ticket',
  planLinks: 'code:plan-links',
};

export const CONFIDENCE = {
  listed: 1,
  parent: 1,
  namesKey: 0.9,
  match: 0.5,
  matchTicket: 0.4,
};

async function run(store, label, fn) {
  try { return { ok: true, ...(await store.tx(fn)) }; }
  catch (e) { return { ok: false, error: `${label}: ${e?.message || e}` }; }
}
const tally = (acc, r) => ({ asserted: (acc.asserted || 0) + r.asserted, withdrawn: (acc.withdrawn || 0) + r.withdrawn });

export function calendarEventIn(href) {
  const m = String(href || '').match(/google\.com\/calendar\/(?:u\/\d+\/)?event\?(?:.*&)?eid=([A-Za-z0-9_-]+)/);
  if (!m) return null;
  try { return Buffer.from(m[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8').split(' ')[0] || null; }
  catch { return null; }
}

export async function reconcileEngine(store, state, opts = {}) {
  const acct = { ...DEFAULT_ACCOUNTS, ...(opts.accounts || {}) };
  const imported = opts.imported || {};
  const covered = (src, blob) => (imported[src] ? imported[src].ok : !usable(state, src, blob));
  const gen = src => imported[src]?.run || `${src}@${state.sources?.[src]?.fetchedAt || 'unknown'}`;
  const out = {};

  const tasks = state.todoist?.tasks;
  if (!covered('todoist', tasks)) out.todoistParent = { ok: false, error: 'todoist: not covered' };
  else out.todoistParent = await run(store, 'todoist-parent', async t => {
    let acc = {};
    for (const r of tasks || []) {
      const id = await recordId(t, mapping.todoist(r, acct.todoist));
      if (!id) throw new Error(`record not imported: ${r.id}`);
      const as = [];
      if (r.parentId && r.parentId !== r.id) {
        const parent = await entityForKey(t, `todoist:${r.parentId}`);
        as.push({ a: id, rel: 'part_of', b: parent, why: 'subtask of', evidence: [{ field: 'parentId', value: r.parentId }], confidence: CONFIDENCE.parent });
      }
      acc = tally(acc, await t.reconcile({ producer: ENGINE.todoistParent, scopes: [`record:${id}`], generation: gen('todoist'), run_id: imported.todoist?.run || null, assertions: as }));
    }
    return acc;
  });

  const issues = state.jira?.issues;
  if (!covered('jira', issues)) out.jiraParent = { ok: false, error: 'jira: not covered' };
  else out.jiraParent = await run(store, 'jira-parent', async t => {
    let acc = {};
    for (const i of [...(issues || []), ...(state.jira?.refs || [])]) {
      const id = await recordId(t, mapping.jira(i, acct.jira));
      if (!id) throw new Error(`record not imported: ${i.key}`);
      const as = [];
      for (const [field, v] of [['parent', i.parent], ['epic', i.epic]]) {
        const key = typeof v === 'string' ? v : v?.key;
        if (key && /^[A-Z][A-Z0-9]+-\d+$/.test(key) && key !== i.key) as.push({ a: id, rel: 'part_of', b: await entityForKey(t, `jira:${key}`), why: field === 'epic' ? 'in the epic' : 'subtask of', evidence: [{ field, value: key }], confidence: CONFIDENCE.parent });
      }
      acc = tally(acc, await t.reconcile({ producer: ENGINE.jiraParent, scopes: [`record:${id}`], generation: gen('jira'), run_id: imported.jira?.run || null, assertions: as }));
    }
    return acc;
  });

  const areas = opts.roadmap?.areas;
  if (!Array.isArray(areas) || (imported.roadmap && !imported.roadmap.ok)) out.roadmap = { ok: false, error: 'roadmap: not covered' };
  else out.roadmap = await run(store, 'roadmap-engine', async t => {
    let acc = {};
    const ents = await t.entities({ type: 'task' });
    const todos = ents.filter(e => e.source === 'todoist' && !(e.stub && !e.last_seen_run));
    const tickets = ents.filter(e => e.source === 'jira' && e.last_seen_run);
    const allListed = areas.filter(a => a.status !== 'done').flatMap(a => (a.jira || []).map(x => x.key || x)).filter(Boolean);
    const anyListed = e => allListed.some(k => e.title === k || e.title.startsWith(k + ' '));
    const others = (await t.activeLinks()).filter(l => l.producer !== ENGINE.roadmapMatchTicket);
    const ids = [];
    for (const a of areas) {
      const id = await recordId(t, mapping.area(a, acct.vault)) || await entityForKey(t, `area:${a.id}`);
      ids.push(id);
      const scope = `roadmap:${id}`, live = a.status !== 'done', generation = opts.roadmapRev || 'roadmap';
      const listed = live ? (a.jira || []).map(x => x.key || x).filter(Boolean) : [];
      const keyLinks = [];
      for (const e of todos) {
        const hit = jiraIn(e.title, e.body).filter(k => listed.includes(k));
        if (hit.length) keyLinks.push({ a: e.id, rel: 'part_of', b: id, why: `names ${hit[0]}, one of the area's tickets`, evidence: hit.map(k => ({ jira: k })), confidence: CONFIDENCE.namesKey });
      }
      acc = tally(acc, await t.reconcile({ producer: ENGINE.roadmapKey, scopes: [scope], generation, assertions: keyLinks }));
      const terms = live ? areaTerms(a) : [];

      const linked = new Set(others.filter(l => l.b === id || l.a === id).map(l => (l.a === id ? l.b : l.a)));
      const words = (a.match || []).filter(x => String(x).length >= 3);
      const matches = terms.length ? tickets.filter(e => !anyListed(e) && !linked.has(e.id)).flatMap(e => {
        const hit = terms.findIndex(re => re.test(e.title || ''));
        return hit < 0 ? [] : [{ a: e.id, rel: 'mentions', b: id, why: 'matches the roadmap area', evidence: [{ term: String(words[hit]) }], confidence: CONFIDENCE.matchTicket }];
      }) : [];
      acc = tally(acc, await t.reconcile({ producer: ENGINE.roadmapMatchTicket, scopes: [scope], generation, assertions: matches }));
    }
    for (const producer of [ENGINE.roadmapKey, ENGINE.roadmapMatchTicket]) {
      const gone = (await t.scopes(producer, 'roadmap:')).filter(s => !ids.includes(s.slice(8)));
      if (gone.length) acc = tally(acc, await t.reconcile({ producer, scopes: gone, generation: opts.roadmapRev || 'roadmap', assertions: [] }));
    }
    return acc;
  });

  const plan = state.plan;
  if (!plan || !Array.isArray(plan.tasks) || (imported.plan && !imported.plan.ok)) out.plan = { ok: false, error: 'plan: not covered' };
  else out.plan = await run(store, 'plan-links', async t => {
    const scope = `plan:${plan.date}`, as = [];
    const events = new Set((state.calendar?.events || []).map(e => e.id));
    for (const task of plan.tasks) {
      if (!task?.id) throw new Error('plan task with no id');
      const k = await entityForKey(t, `plan:${task.id}`);
      for (const href of linkHrefs(task.links)) {
        const ev = calendarEventIn(href);

        if (ev && events.has(ev)) as.push({ a: k, rel: 'prep_for', b: await entityForKey(t, `cal:${ev}`), why: 'links the meeting', evidence: [{ href }], confidence: CONFIDENCE.parent });
      }
    }
    return tally({}, await t.reconcile({ producer: ENGINE.planLinks, scopes: [scope], generation: plan.generatedAt || plan.date, assertions: as }));
  });
  return out;
}
