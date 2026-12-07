import { state, today } from './store.mjs';
import * as vault from './vault.mjs';
import { JIRA_SITE } from './config.mjs';
import { TITLE_PREFIX } from './rig.mjs';

const JIRA_RE = /\b(ABC-\d+)\b/g;
const jiraIn = (...texts) => [...new Set(texts.filter(Boolean).join(' ').match(JIRA_RE) || [])];
const todoistIn = (...hrefs) => hrefs.filter(Boolean).map(h => (String(h).match(/todoist\.com\/app\/task\/(?:[^/?#]*-)?([A-Za-z0-9]+)(?:[?#]|$)/) || [])[1]).filter(Boolean);
const linkHrefs = links => (links || []).map(l => l?.href).filter(Boolean);

export function aboutKey(t) {
  if (!t) return null;
  if (t.todoist) return `todoist:${t.todoist}`;
  const td = todoistIn(...linkHrefs(t.links));
  if (td.length === 1) return `todoist:${td[0]}`;
  const j = jiraIn(t.title, ...linkHrefs(t.links));
  return j.length === 1 ? `jira:${j[0]}` : null;
}
export const planKey = t => aboutKey(t) || `plan:${t.id}`;

export function decide(t, status, extra = {}) {
  const k = planKey(t);
  (state.decisions ||= {})[k] = { status, date: today(), at: new Date().toISOString(), title: t.title, ...extra };

  const cutoff = Date.now() - 30 * 864e5;
  for (const [key, d] of Object.entries(state.decisions)) if (Date.parse(d.at) < cutoff) delete state.decisions[key];
}

export function applyDecisions(plan) {
  const ds = state.decisions || {};
  for (const t of plan.tasks || []) {
    const d = ds[planKey(t)];
    if (!d || d.date !== plan.date) continue;
    if (d.status === 'done') Object.assign(t, { isDone: true, doneAt: d.at, state: t.state === 'proposed' ? 'accepted' : t.state });
    else if (['accepted', 'dropped', 'later'].includes(d.status)) Object.assign(t, { state: d.status, when: d.when || t.when || null, reason: d.reason || t.reason || null });
  }
}

export function graph() {
  const nodes = {}, edges = new Map();
  const node = (key, n) => { nodes[key] = { key, ...nodes[key], ...n }; return key; };
  const link = (a, b, source, why) => {
    if (!a || !b || a === b) return;
    const id = [a, b].sort().join('|');
    const prev = edges.get(id);
    if (!prev || (prev.source === 'claude' && source === 'code')) edges.set(id, { a, b, source, why });
  };
  const jiraHit = k => (state.jira.issues || []).find(i => i.key === k) || (state.jira.refs || []).find(i => i.key === k);
  const jiraNode = k => node(`jira:${k}`, { kind: 'jira', app: 'jira', title: jiraHit(k)?.summary ? `${k} ${jiraHit(k).summary}` : k, href: `https://${JIRA_SITE}/browse/${k}`, ref: k });

  for (const t of state.todoist.tasks || []) {
    const k = node(`todoist:${t.id}`, { kind: 'todoist', app: 'todoist', title: t.content, href: `https://app.todoist.com/app/task/${t.id}`, ref: t.id });
    for (const j of jiraIn(t.content, t.description)) link(k, jiraNode(j), 'code', 'names the ticket');
  }
  for (const i of state.jira.issues || []) jiraNode(i.key);
  for (const e of state.calendar.events || []) {
    const k = node(`cal:${e.id}`, { kind: 'meeting', app: 'calendar', title: e.title, href: e.htmlLink, ref: e.id });
    for (const j of jiraIn(e.title)) link(k, jiraNode(j), 'code', 'names the ticket');
  }
  for (const m of state.inbox.messages || []) {
    const k = node(`msg:${m.id}`, { kind: 'message', app: m.src, title: `${m.who}: ${m.subj}`, href: m.href, ref: m.id });
    for (const j of jiraIn(m.subj, ...(m.body || []))) link(k, jiraNode(j), 'code', 'names the ticket');
    if (m.todoist) link(k, `todoist:${m.todoist}`, 'code', 'matched task');
    for (const r of m.refs || []) link(k, r, 'claude', 'Claude linked these');
  }
  const p = state.plan && [today(), yesterdayIso()].includes(state.plan.date) ? state.plan : null;
  if (p) {
    for (const t of p.tasks || []) {
      const k = node(`plan:${t.id}`, { kind: 'task', app: 'helm', title: t.title, ref: t.id });
      const about = aboutKey(t);
      if (about) link(k, about, 'code', 'is about');
      for (const j of jiraIn(t.title, t.why, t.next, ...linkHrefs(t.links))) link(k, jiraNode(j), 'code', 'names the ticket');
      for (const td of todoistIn(...linkHrefs(t.links))) link(k, `todoist:${td}`, 'code', 'links the task');
      for (const l of t.links || []) { const m = (state.inbox.messages || []).find(x => x.href && x.href === l.href); if (m) link(k, `msg:${m.id}`, 'code', 'links the message'); }
      for (const r of t.refs || []) link(k, r, 'claude', 'Claude linked these');
    }

    for (const m of p.meetings || []) {
      const name = String(m.title || '').toLowerCase().replace(TITLE_PREFIX, '').slice(0, 18).trim();
      if (name.length < 5) continue;
      for (const t of p.tasks || []) if (t.title.toLowerCase().includes(name)) link(`plan:${t.id}`, `cal:${m.id}`, 'code', 'prep for');
    }
  }

  let areas = [];
  try { areas = vault.roadmap().areas || []; } catch {}
  const over = Object.fromEntries([...(state.overview?.now || []), ...(state.overview?.next || [])].map(a => [a.id, a]));
  for (const a of areas.filter(a => a.status !== 'done')) {
    const k = node(`area:${a.id}`, { kind: 'area', app: 'web', title: a.title, ref: a.id });
    for (const j of [...(a.jira || []).map(x => x.key || x), ...(over[a.id]?.jira || [])]) if (j) link(k, jiraNode(j), 'code', 'roadmap ticket');
    const terms = (a.match || []).filter(t => String(t).length >= 3).map(t => new RegExp(`(^|[^A-Za-z0-9])${escapeRe(String(t))}($|[^A-Za-z0-9])`, 'i'));
    if (!terms.length) continue;
    for (const [key, n] of Object.entries(nodes)) if (n.kind !== 'area' && n.kind !== 'jira' && terms.some(re => re.test(n.title || ''))) link(k, key, 'code', 'matches the roadmap area');
  }

  const ed = state.linkEdits || {};
  for (const [id, e] of Object.entries(ed)) {
    if (e.action === 'remove') edges.delete(id);
    else if (e.action === 'confirm' && edges.get(id)) edges.get(id).source = 'owner';
  }
  const links = {};
  for (const e of edges.values()) {
    if (!nodes[e.a] || !nodes[e.b]) continue;
    (links[e.a] ||= []).push({ key: e.b, source: e.source, why: e.why });
    (links[e.b] ||= []).push({ key: e.a, source: e.source, why: e.why });
  }
  return { nodes, links };
}
function escapeRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function yesterdayIso() { const d = new Date(today() + 'T12:00:00'); d.setDate(d.getDate() - 1); return d.toISOString().slice(0, 10); }

export function editLink(a, b, action) {
  (state.linkEdits ||= {})[[a, b].sort().join('|')] = { action, at: new Date().toISOString() };
}
