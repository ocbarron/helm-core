import { jiraIn, todoistIn, linkHrefs } from './rules.mjs';

const DONE = /^(done|closed|resolved|released|won't do|cancel+ed)$/i;
const hrs = (a, b) => (Date.parse(b) - Date.parse(a)) / 36e5;
const dayDiff = (a, b) => Math.round((Date.parse(a + 'T12:00') - Date.parse(b + 'T12:00')) / 864e5);

export function scoreMessage(m, now) {
  const f = [];
  const add = (points, reason) => f.push({ points, reason });
  if (m.box === 'reply') add(35, `${m.who || 'someone'} is waiting on your reply`);
  if (m.important) add(15, 'marked important by the inbox');
  const age = m.lastAt || m.time ? hrs(m.lastAt || m.time, now) : 0;
  if (age > 48) add(15, `waiting ${Math.round(age / 24)} days`);
  else if (age > 20) add(8, 'waiting since yesterday');
  if (m.area) add(5, `about ${m.area}`);
  return { score: f.reduce((s, x) => s + x.points, 0), factors: f };
}

export function scoreAsana(t, today) {
  const f = [];
  const add = (points, reason) => f.push({ points, reason });
  if (t.dueDate) {
    const d = dayDiff(t.dueDate, today);
    if (d === 0) add(40, 'due today'); else if (d === 1) add(20, 'due tomorrow'); else if (d < 0 && d >= -13) add(25, `overdue by ${-d} days`);
    else if (d > 1 && d <= 5) add(10, `due in ${d} days`);
  }
  if (t.from) add(15, `${t.from} asked for it`);
  return { score: f.reduce((s, x) => s + x.points, 0), factors: f };
}

export function shortlist(state, view, { today, now = new Date().toISOString(), max = 12, exclude = new Map() } = {}) {
  const out = [];
  const seen = new Set();

  for (const it of [...(view?.areas || []).flatMap(a => a.items.map(x => ({ ...x, area: a.title }))), ...(view?.none || [])]) {
    if (it.score == null || it.score <= 0 || seen.has(it.key) || exclude.has(it.key)) continue;
    if (it.kind === 'jira' && DONE.test(it.status || '')) continue;
    seen.add(it.key);
    out.push({ key: it.key, kind: it.kind, title: it.title, href: it.href, due: it.due || null, area: it.area || null, score: it.score, reasons: it.factors.filter(x => x.points > 0).map(x => x.reason) });
  }
  for (const m of state.inbox?.messages || []) {
    if (!(m.box === 'reply' || m.important) || m.ownerRepliedLast) continue;
    const key = `msg:${m.id}`;

    const task = m.todoist && out.find(x => x.key === `todoist:${m.todoist}`);
    if (task) { task.score += 20; task.reasons.unshift(`${m.who || 'someone'} wrote about it`); task.msg = key; continue; }
    const s = scoreMessage(m, now);
    out.push({ key, kind: 'message', title: `${m.who}: ${m.subj}`, href: m.href, area: m.area || null, score: s.score, reasons: s.factors.map(x => x.reason) });
  }
  for (const t of state.asana?.tasks || []) {
    const s = scoreAsana(t, today);
    if (s.score >= 25) out.push({ key: `asana:${t.id}`, kind: 'asana', title: t.name, href: t.url, due: t.dueDate || null, score: s.score, reasons: s.factors.map(x => x.reason) });
  }
  return out.sort((a, b) => b.score - a.score || String(a.due || '9').localeCompare(String(b.due || '9'))).slice(0, max).map((x, i) => ({ rank: i + 1, ...x }));
}

export function missingReasons(tasks, leftOut, list) {
  const taken = new Set(tasks.map(t => t.codeRank).filter(n => n > 0));
  const explained = new Set((leftOut || []).filter(x => String(x.why || '').trim()).map(x => x.rank));
  const out = list.filter(c => c.rank <= 5 && !taken.has(c.rank) && !explained.has(c.rank)).map(c => ({ rank: c.rank, key: c.key, missing: 'left out' }));
  const ranked = tasks.filter(t => t.codeRank > 0);
  ranked.forEach((t, i) => {
    const jumped = t.codeRank > 5 || ranked.slice(i + 1).some(x => x.codeRank < t.codeRank);
    if (jumped && !String(t.whyMoved || '').trim()) out.push({ rank: t.codeRank, id: t.id, missing: 'moved' });
  });
  return out;
}

const keysOf = t => new Set([
  ...(t.todoist ? [`todoist:${t.todoist}`] : []), ...(t.refs || []),
  ...todoistIn(...linkHrefs(t.links)).map(x => `todoist:${x}`), ...jiraIn(t.title, t.next, ...linkHrefs(t.links)).map(k => `jira:${k}`),
]);

export function checks(plan, state, { now = new Date().toISOString(), since }) {
  const open = new Set((state.todoist?.tasks || []).map(t => String(t.id)));
  const todoistOk = state.sources?.todoist?.status !== 'error';
  const jira = new Map([...(state.jira?.refs || []), ...(state.jira?.issues || [])].map(i => [i.key, i]));
  const events = new Map((state.calendar?.events || []).map(e => [e.id, e]));
  const inbox = state.inbox?.messages || [];
  return plan.tasks.filter(t => !t.isDone && ['accepted', 'proposed'].includes(t.state) && !t.ownerKept).map(t => {
    const keys = keysOf(t);
    const td = [...keys].filter(k => k.startsWith('todoist:')).map(k => k.slice(8));
    if (todoistOk && td.length && td.every(id => !open.has(id))) return { id: t.id, status: 'done', evidence: 'Closed in Todoist' };
    const tickets = [...keys].filter(k => k.startsWith('jira:')).map(k => jira.get(k.slice(5))).filter(Boolean);
    if (tickets.length && tickets.every(i => DONE.test(i.status || ''))) return { id: t.id, status: 'done', evidence: `${tickets.map(i => i.key).join(', ')} ${tickets.length > 1 ? 'are' : 'is'} ${tickets[0].status} in Jira` };
    const meeting = [...keys].filter(k => k.startsWith('cal:')).map(k => events.get(k.slice(4))).find(Boolean);
    if (meeting && /\bprep/i.test(t.title) && Date.parse(meeting.end) < Date.parse(now)) {
      return { id: t.id, status: 'overtaken', evidence: `${meeting.title} ended at ${new Date(meeting.end).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })}` };
    }
    const hrefs = new Set(linkHrefs(t.links));
    const fresh = inbox.filter(m => (keys.has(`msg:${m.id}`) || keys.has(m.id) || (m.href && hrefs.has(m.href)) || td.includes(String(m.todoist || '')))
      && Date.parse(m.lastAt || m.time || 0) > Date.parse(since));
    if (fresh.length) return { id: t.id, status: 'activity', evidence: '', messages: fresh.map(m => ({ who: m.who, when: m.lastAt || m.time, subj: m.subj, body: (m.body || []).join(' ').slice(0, 600), ownerRepliedLast: !!m.ownerRepliedLast })) };
    return { id: t.id, status: 'open', evidence: '' };
  });
}

export function needsLook(plan, state) {
  const since = Date.parse(plan.generatedAt || 0);
  const covered = new Set(plan.tasks.flatMap(t => [...keysOf(t)]));
  return (state.inbox?.messages || []).filter(m => (m.box === 'reply' || m.important) && !m.ownerRepliedLast && Date.parse(m.lastAt || m.time || 0) > since && !covered.has(`msg:${m.id}`))
    .slice(0, 8).map(m => ({ id: m.id, text: `${m.who}: ${String(m.subj || '').slice(0, 120)}`, sub: [m.where, m.area].filter(Boolean).join(' · '), app: ['gmail', 'slack', 'jira', 'granola', 'hubspot', 'calendar'].includes(m.src) ? m.src : 'gmail', href: m.href || '' }));
}
