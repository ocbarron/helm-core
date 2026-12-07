import crypto from 'node:crypto';
import { jiraIn } from './rules.mjs';

const DONE = /^(done|closed|resolved|released|won't do|cancel+ed)$/i;

export const FOLLOW_UP = /^\s*(ask|check|double[- ]check|confirm|verify|find out|follow[- ]up( on| with)?|make sure|ping|chase|remind|tell|let \S+( \S+)? know|see (if|whether))\b/i;
const dayDiff = (a, b) => Math.round((Date.parse(a + 'T12:00') - Date.parse(b + 'T12:00')) / 864e5);
const short = iso => { const d = new Date(iso); return Number.isFinite(+d) ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' }) : ''; };

function inPlan(state, today) {
  const p = state.plan?.date === today ? state.plan : null;
  const ids = new Set();
  for (const t of p?.tasks || []) {
    if (t.todoist) ids.add(String(t.todoist));
    for (const r of t.refs || []) if (String(r).startsWith('todoist:')) ids.add(String(r).slice(8));
  }
  return ids;
}

export function groupTask(t, { today, planIds, jira, inbox, closedInPlan, decisions }) {
  if (planIds.has(String(t.id))) return { id: t.id, group: 'today', evidence: '' };

  const marked = decisions?.[`todoist:${t.id}`];
  if (marked?.status === 'done') return { id: t.id, group: 'looksdone', evidence: `You marked it done in the plan on ${short(marked.at || marked.date)}` };
  const named = jiraIn(t.content, t.description).map(k => jira.get(k));
  const closed = !FOLLOW_UP.test(t.content || '') && named.every(i => i && DONE.test(i.status || '')) ? named : [];
  if (closed.length) return { id: t.id, group: 'looksdone', evidence: `${closed.map(i => i.key).join(', ')} ${closed.length > 1 ? 'are' : 'is'} ${closed[0].status} in Jira` };
  if (closedInPlan.has(String(t.id))) return { id: t.id, group: 'looksdone', evidence: closedInPlan.get(String(t.id)) };

  const reply = inbox.filter(m => String(m.todoist || '') === String(t.id) && m.box === 'know' && !m.ownerRepliedLast
    && (!t.addedAt || Date.parse(m.lastAt || m.time || 0) > Date.parse(t.addedAt)))
    .sort((a, b) => Date.parse(b.lastAt || b.time || 0) - Date.parse(a.lastAt || a.time || 0))[0];
  if (reply) return { id: t.id, group: 'answered', evidence: `${reply.who || 'Someone'} wrote ${short(reply.lastAt || reply.time)}: ${String(reply.subj || '').slice(0, 90)}` };
  if (!t.dueDate) {
    const age = t.addedAt ? dayDiff(today, String(t.addedAt).slice(0, 10)) : 0;
    return age > 90 ? { id: t.id, group: 'stale', evidence: `No date, added ${age} days ago` } : { id: t.id, group: 'nodate', evidence: '' };
  }
  const d = dayDiff(t.dueDate, today);
  return { id: t.id, group: d === 0 ? 'today' : d < -8 ? 'stale' : d < 0 ? 'overdue' : d <= 5 ? 'week' : 'later', evidence: d < -8 ? `Due ${-d} days ago` : '' };
}

export function taskGroups(state, { today }) {
  const jira = new Map([...(state.jira?.refs || []), ...(state.jira?.issues || [])].map(i => [i.key, i]));
  const closedInPlan = new Map();
  if (state.plan?.date === today) for (const t of state.plan.tasks || []) if (t.isDone && t.todoist && t.doneBy === 'claude' && t.evidence) closedInPlan.set(String(t.todoist), t.evidence);
  const ctx = { today, planIds: inPlan(state, today), jira, inbox: state.inbox?.messages || [], closedInPlan, decisions: state.decisions || {} };
  const tasks = (state.todoist?.tasks || []).map(t => groupTask(t, ctx));
  const n = g => tasks.filter(t => t.group === g).length;
  const parts = [n('today') && `${n('today')} for today`, n('overdue') && `${n('overdue')} overdue`, n('looksdone') && `${n('looksdone')} look done`,
    n('answered') && `${n('answered')} answered`, n('stale') && `${n('stale')} probably stale`].filter(Boolean);
  const first = n('looksdone') + n('answered') ? 'Clear the ones that look done or answered first.' : n('overdue') ? 'Overdue ones first.' : '';
  return { tasks, tasksLede: `${tasks.length} open work tasks${parts.length ? ': ' + parts.join(', ') : ''}. ${first}`.trim() };
}

function milestones(a, today) {
  const ds = (a.dates || []).filter(d => d.date).sort((x, y) => x.date.localeCompare(y.date));
  const nextIdx = ds.findIndex(d => d.date >= today);
  return ds.map((d, i) => {
    const dd = dayDiff(d.date, today);
    return { date: d.date, label: d.label || '', state: dd < 0 ? 'past' : i === nextIdx && dd <= 7 ? 'cur' : dd <= 21 ? 'soon' : 'future' };
  });
}

export function areaFacts(state, roadmap, { today, counts = new Map() }) {
  const jira = new Map([...(state.jira?.refs || []), ...(state.jira?.issues || [])].map(i => [i.key, i]));
  const msgs = a => (state.inbox?.messages || []).filter(m => m.box !== 'done' && m.area && m.area === a.title);
  const areas = (roadmap?.areas || []).filter(a => a.status !== 'done');
  const card = a => {
    const keys = (a.jira || []).map(x => x.key || x);
    const c = counts.get(a.id) || { tasks: 0, titles: [] };
    return {
      id: a.id, title: a.title, goal: a.goal || '', target: a.target || '', milestones: milestones(a, today), jira: keys,
      tickets: keys.map(k => ({ key: k, status: jira.get(k)?.status || null, summary: jira.get(k)?.summary || null })),
      tasks: c.tasks, taskTitles: c.titles.slice(0, 8), msgs: msgs(a).length, msgSubjects: msgs(a).slice(0, 5).map(m => `${m.who}: ${String(m.subj || '').slice(0, 100)}`),
    };
  };
  return {
    now: areas.filter(a => a.status === 'now').map(card),
    next: areas.filter(a => a.status === 'next').map(card),
    later: areas.filter(a => !['now', 'next'].includes(a.status)).map(a => a.title),
  };
}

export const factsRev = facts => crypto.createHash('sha1').update(JSON.stringify([...facts.now, ...facts.next]
  .map(({ msgs, msgSubjects, tasks, ...a }) => ({ ...a, taskTitles: [...a.taskTitles].sort() })))).digest('hex').slice(0, 16);

export async function areaCounts(store, roadmap) {
  const counts = new Map();
  if (!store) return counts;
  const { roadmapView } = await import('./views.mjs');
  const v = await roadmapView(store, { roadmap });
  for (const a of v.areas || []) {
    const id = String(a.key || '').replace(/^area:/, '');
    counts.set(id, { tasks: a.items.length, titles: a.items.map(x => x.title) });
  }
  return counts;
}

export function assemble(facts, words = {}, tasks) {
  const w = id => words.areas?.find(x => x.id === id) || {};
  return {
    ...tasks,
    roadmapLede: words.roadmapLede || `${facts.now.length} areas now, ${facts.next.length} next.`,
    now: facts.now.map(a => ({
      id: a.id, title: a.title, goal: a.goal, milestones: a.milestones, jira: a.jira, tasks: a.tasks, msgs: a.msgs,
      health: w(a.id).health || { level: 'grey', label: 'Not judged yet' }, why: w(a.id).why || '', next: w(a.id).next || '', propose: w(a.id).propose || '',
    })),
    next: facts.next.map(a => ({ id: a.id, title: a.title, note: w(a.id).note || a.goal || '', jira: a.jira[0] || '', flag: !!w(a.id).flag })),
    later: facts.later,
  };
}
