import crypto from 'node:crypto';
import { CONFIDENCE } from './engine-links.mjs';
import { ME } from './rig.mjs';

export const QUESTION = {
  id: 'helm.priority', version: 1, applies_to: 'task', options: [], tiers: ['rule'],
  prompt: ('How much does this item need ' + ME + ' now? A score from code, each point with its reason.'),
};
const OWNER = new RegExp('^' + ME.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i');

const DAY = 864e5;
const days = (from, to) => Math.round((Date.parse(to + 'T12:00:00') - Date.parse(String(from).slice(0, 10) + 'T12:00:00')) / DAY);
const fmt = d => new Date(String(d).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

const TODOIST_P = { 1: [30, 'Todoist priority 1'], 2: [20, 'Todoist priority 2'], 3: [10, 'Todoist priority 3'] };
const JIRA_P = { Highest: [30, 'Jira priority Highest'], High: [20, 'Jira priority High'], Medium: [5, 'Jira priority Medium'] };
const JIRA_S = {
  'Needs More Info': [20, 'needs more info, maybe from you'], 'In Review': [15, 'in review'],
  'In Progress': [5, 'in progress'], Backlog: [-10, 'in the backlog'],
};

const HEALTH = { red: [15, 'is off track on the roadmap'], amber: [8, 'is at risk on the roadmap'] };
const AREA_STATUS = { now: [15, 'a "now" roadmap area'], next: [5, 'a "next" roadmap area'] };

export function score(f) {
  const out = [];
  const add = (key, points, reason) => { if (points) out.push({ key, points, reason }); };
  const today = f.today;

  const c = f.choice, age = c?.date ? days(c.date, today) : 0, on = c?.date === today ? 'today' : `on ${fmt(c?.date)}`;
  if (c?.kind === 'closed') add('choice', -100, 'you closed it in Helm');
  else if (c?.kind === 'snoozed') add('choice', -50, `you snoozed it to ${fmt(c.until)}`);
  else if (age > 6) {  }
  else if (c?.kind === 'done') age <= 1 ? add('choice', -100, `you marked it done ${on}`) : add('choice', -20, `you marked it done ${on}, but it's still open`);
  else if (c?.kind === 'dropped') add('choice', age <= 1 ? -60 : -20, `you said ${c.reason ? `"${c.reason}"` : 'not now'} ${on}`);
  else if (c?.kind === 'later' && age <= 1) add('choice', -40, `you moved it to later${c.until ? ` (${c.until})` : ''} ${on}`);
  else if (c?.kind === 'accepted' && age <= 1) add('choice', 10, `you kept it in the plan ${on}`);

  if (f.plan) add('plan', f.plan.date === today ? 15 : 5, f.plan.date === today ? "in today's plan" : `in the plan for ${fmt(f.plan.date)}`);

  if (f.due) {
    const late = days(f.due, today);
    if (late === 0) add('due', 40, 'due today');
    else if (late === -1) add('due', 20, 'due tomorrow');
    else if (late < 0 && late >= -7) add('due', 10, `due in ${plural(-late, 'day')}`);
    else if (late > 0 && late <= 2) add('due', 35, `overdue by ${plural(late, 'day')}`);
    else if (late > 2 && late < 14) add('due', 25, `overdue by ${plural(late, 'day')}`);
    else if (late >= 14) add('due', 10, `overdue for ${plural(late, 'day')}; maybe it's stale`);
  }
  if (f.priority && TODOIST_P[f.priority]) add('priority', ...TODOIST_P[f.priority]);
  if (f.jira) {
    if (JIRA_P[f.jira.priority]) add('priority', ...JIRA_P[f.jira.priority]);
    if (JIRA_S[f.jira.status]) add('status', ...JIRA_S[f.jira.status]);
    if (f.jira.mine) add('mine', 15, 'assigned to you');
  }
  if (f.waiting?.length) add('waiting', 35, f.waiting.length === 1 && f.waiting[0] === 'a meeting' ? 'a meeting follow-up is waiting on you' : `${f.waiting.slice(0, 2).join(' and ')}${f.waiting.length > 2 ? ` and ${f.waiting.length - 2} more` : ''} waiting on your reply`);

  const area = [...(f.areas || [])].sort((a, b) => b.confidence - a.confidence || areaWeight(b) - areaWeight(a))[0];
  if (area) {
    const weak = area.confidence < CONFIDENCE.namesKey ? ' (by keyword)' : '';
    if (AREA_STATUS[area.status]) add('area', Math.round(AREA_STATUS[area.status][0] * (weak ? 0.5 : 1)), `part of ${AREA_STATUS[area.status][1]}: ${area.title}${weak}`);
    if (HEALTH[area.health]) add('health', HEALTH[area.health][0], `${area.title} ${HEALTH[area.health][1]}`);
    if (area.next_date && days(area.next_date, today) <= 0 && days(area.next_date, today) >= -7) add('date', 10, `${area.title} has a date on ${fmt(area.next_date)}`);
  }

  if (f.kind === 'todoist' && !f.due && f.added && days(f.added, today) > 60) add('stale', -10, `open ${plural(days(f.added, today), 'day')} with no date`);
  if (f.kind === 'jira' && f.updated && days(f.updated, today) > 30) add('stale', -5, `no change in ${plural(days(f.updated, today), 'day')}`);

  out.sort((a, b) => Math.abs(b.points) - Math.abs(a.points));
  return { score: Math.round(out.reduce((s, x) => s + x.points, 0)), factors: out };
}
const areaWeight = a => (AREA_STATUS[a.status]?.[0] || 0) + (HEALTH[a.health]?.[0] || 0);

const keyOf = aliases => {
  const m = new Map();
  for (const a of aliases) if (a.kind === 'legacy_key' && !m.has(a.entity_id)) m.set(a.entity_id, a.external_id);
  return m;
};

export async function collect(store, state, { today, roadmap } = {}) {
  const [entities, aliases, links, runs] = [await store.entities(), await store.allAliases(), await store.links(), await store.runs({ complete: 1 })];
  const byId = new Map(entities.map(e => [e.id, e]));
  const key = keyOf(aliases);
  const latest = new Map();
  for (const r of runs) latest.set(r.source + '|' + r.account, r.id);
  const current = new Set(latest.values());
  const fresh = e => e.last_seen_run && current.has(e.last_seen_run);

  const choice = new Map();
  for (const [k, d] of Object.entries(state?.decisions || {})) choice.set(k, { kind: d.status, until: d.when || null, reason: d.reason || null, date: d.date });
  for (const t of state?.todoist?.tasks || []) {
    if (t.closed) choice.set(`todoist:${t.id}`, { kind: 'closed', date: today });
    else if (t.snoozed && t.snoozed > today) choice.set(`todoist:${t.id}`, { kind: 'snoozed', until: t.snoozed, date: today });
  }
  const box = new Map((state?.inbox?.messages || []).map(m => [`msg:${m.id}`, m]));
  const health = new Map([...(state?.overview?.now || []), ...(state?.overview?.next || []), ...(state?.overview?.later || [])].map(a => [`area:${a.id}`, a.health?.level || null]));
  const areaDef = new Map((roadmap?.areas || []).map(a => [`area:${a.id}`, a]));

  const near = new Map();
  const push = (x, y, l) => { (near.get(x) || near.set(x, []).get(x)).push({ id: y, l }); };
  for (const l of links) { push(l.a, l.b, l); push(l.b, l.a, l); }
  const conf = l => (l.confirmed ? 1 : Math.max(0, ...l.by.map(b => b.confidence ?? (b.producer.startsWith('code:') ? 0.5 : 0.3))));

  const areasOf = id => (near.get(id) || []).filter(n => byId.get(n.id)?.type === 'roadmap_item' && byId.get(n.id).status !== 'done').map(({ id: aid, l }) => {
    const a = byId.get(aid), def = areaDef.get(key.get(aid)) || {};
    const next = (def.dates || []).map(d => d.date).filter(d => d >= today).sort()[0] || null;
    return { title: a.title, status: a.source_status, health: health.get(key.get(aid)) || null, next_date: next, confidence: conf(l) };
  });
  const waitingOn = id => (near.get(id) || []).map(n => byId.get(n.id)).filter(e => e?.type === 'message').map(e => box.get(key.get(e.id)) || null).filter(m => m && m.box === 'reply').map(m => (m.src === 'granola' ? 'a meeting' : String(m.who || 'Someone').split(/[\s/,(]/)[0]));
  const touchesOwner = id => (near.get(id) || []).some(n => { const e = byId.get(n.id); return e && ((e.type === 'task' && e.source === 'todoist') || e.type === 'plan_entry' || e.type === 'message'); });

  const base = (e, kind) => {
    const k = key.get(e.id) || null;
    return { kind, today, choice: (k && choice.get(k)) || null, waiting: [...new Set(waitingOn(e.id))], areas: areasOf(e.id) };
  };
  const out = [];
  for (const e of entities) {
    if (e.type !== 'task' || !fresh(e)) continue;
    if (e.source === 'todoist') {
      out.push({ id: e.id, key: key.get(e.id), title: e.title, kind: 'todoist', facts: { ...base(e, 'todoist'), due: e.due || null, priority: e.priority || null, added: e.ext?.addedAt || null } });
    } else if (e.source === 'jira') {
      if (/^(done|closed|resolved|won't do)$/i.test(e.source_status || '')) continue;
      const mine = OWNER.test(e.ext?.assignee || '');
      if (!mine && !touchesOwner(e.id)) continue;
      out.push({ id: e.id, key: key.get(e.id), title: e.title, kind: 'jira', facts: { ...base(e, 'jira'), jira: { priority: e.ext?.priority || null, status: e.source_status || null, mine }, updated: e.ext?.updated || null } });
    }
  }

  const plan = state?.plan;
  const factsById = new Map(out.map(x => [x.id, x.facts]));
  for (const e of entities) {
    if (e.type !== 'plan_entry' || !plan || e.ext?.date !== plan.date) continue;
    const k = key.get(e.id), row = (plan.tasks || []).find(t => `plan:${t.id}` === k);
    if (!row) continue;
    const about = (near.get(e.id) || []).find(n => n.l.a === e.id && n.l.rel === 'about' && factsById.has(n.id));
    const target = about ? factsById.get(about.id) : {};
    const own = row.isDone ? { kind: 'done', date: plan.date } : ['dropped', 'later'].includes(row.state) ? { kind: row.state, until: row.when || null, reason: row.reason || null, date: plan.date } : row.state === 'accepted' ? { kind: 'accepted', date: plan.date } : null;
    const b = base(e, 'plan');
    out.push({ id: e.id, key: k, title: e.title, kind: 'plan', about: about?.id || null, facts: {
      ...target, kind: 'plan', today, plan: { date: plan.date, state: row.state || null },
      choice: own || b.choice || target.choice || null,
      waiting: [...new Set([...(target.waiting || []), ...b.waiting])],
      areas: [...(target.areas || []), ...b.areas],
    } });
  }
  return out;
}

export const RULES_REV = crypto.createHash('sha1').update([score, areaWeight].map(String).join('\n') + JSON.stringify([TODOIST_P, JIRA_P, JIRA_S, HEALTH, AREA_STATUS, CONFIDENCE])).digest('hex').slice(0, 8);
export const inputRev = facts => crypto.createHash('sha1').update(JSON.stringify([QUESTION.version, RULES_REV, facts])).digest('hex').slice(0, 16);

export async function scoreAll(store, state, opts = {}) {
  const items = await collect(store, state, opts);
  const have = new Map((await store.selected(QUESTION.id)).map(j => [j.entity_id, j]));
  let written = 0;
  await store.tx(async t => {
    await t.ensureQuestion(QUESTION);
    for (const it of items) {
      const rev = inputRev(it.facts);
      if (have.get(it.id)?.input_rev === rev && have.get(it.id)?.question_ver === QUESTION.version) continue;
      const r = score(it.facts);
      const res = await t.judgment({
        entity_id: it.id, question: QUESTION.id, question_ver: QUESTION.version, input_rev: rev, options: [],
        answer: JSON.stringify(r), producer: 'code:priority', runtime: 'code', state: 'selected', replaces: 'any-input',
      });
      if (res.created) written++;
    }
  });
  return { scored: items.length, written, unchanged: items.length - written };
}

export async function readScores(store, ids = null) {
  const want = ids ? new Set(ids) : null, out = new Map();
  for (const j of await store.selected(QUESTION.id)) {
    if (out.has(j.entity_id) || (want && !want.has(j.entity_id)) || j.question_ver !== QUESTION.version) continue;
    let a = null; try { a = JSON.parse(j.answer); } catch {}
    if (a) out.set(j.entity_id, { ...a, input_rev: j.input_rev, at: j.created_at });
  }
  return out;
}
