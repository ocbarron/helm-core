import { state, changed, today, uid } from './store.mjs';
import { run } from './agent.mjs';
import * as vault from './vault.mjs';
import * as items from './items.mjs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { MODELS, TODOIST_WORK_PROJECT, OWNER_SLACK_ID, JIRA_SITE, LINEAR_TEAM } from './config.mjs';
import { S, str, int, bool, arr, addDays, nowLocal, failed, FAIL, READ_ONLY, LEAN_READ_ONLY } from './jobkit.mjs';
import * as inbox from './inbox/index.mjs';
import { jiraRefKeys } from './ingest.mjs';
import * as direct from './direct.mjs';
import * as ov from './overview.mjs';
import * as dp from './dayplan.mjs';
import * as shadow from './shadow.mjs';
import * as records from './records.mjs';
import { TZ } from './config.mjs';
import { ME, HIS, HIM, HE, HIMSELF, rig, conn, feature, accountsClause, workspaceOfAccount } from './rig.mjs';

const APPS = ['slack', 'jira', 'docs', 'gmail', 'calendar', 'todoist', 'asana', 'hubspot', 'web', 'claude', 'granola', 'meet', 'vault'];
const app = { type: 'string', enum: APPS };
const link = S({ app, label: str, href: str });

const LIMIT = /session limit|usage limit|weekly limit|rate.?limit|hit your limit/i;

function resetTime(msg) {
  const m = String(msg).match(/resets\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i);
  if (!m) return new Date(Date.now() + 30 * 60000).toISOString();
  const d = new Date(); d.setHours((+m[1] % 12) + (/pm/i.test(m[3]) ? 12 : 0), +(m[2] || 0), 0, 0);
  if (d <= new Date()) d.setDate(d.getDate() + 1);
  return d.toISOString();
}
export const pausedUntil = () => state.pausedUntil && Date.parse(state.pausedUntil) > Date.now() ? state.pausedUntil : null;

const NEEDS = { calendar: ['calendar'], todoist: ['todoist'], asana: ['asana'], jira: ['jira'], linear: ['linear'], inbox: ['gmail', 'slack', 'granola'] };
export const jobOff = name => rig.blank || (NEEDS[name] && !NEEDS[name].some(k => conn(k))) || (name === 'closeout' && !feature('closeout'));
async function job(name, fn) {
  const src = (state.sources[name] ||= {});
  if (jobOff(name)) { if (src.status !== 'off') { src.status = 'off'; delete src.error; changed('sources'); } return; }
  if (src.status === 'running') return;
  src.status = 'running'; src.startedAt = new Date().toISOString(); delete src.error;
  changed('sources');
  try {
    const r = await fn();
    src.status = 'ok'; src.fetchedAt = new Date().toISOString();
    if (r === 'unchanged') src.skipped = (src.skipped || 0) + 1;
  } catch (e) {
    src.status = 'error'; src.error = String(e.message || e).slice(0, 400); src.failedAt = new Date().toISOString();
    if (LIMIT.test(src.error)) { state.pausedUntil = resetTime(src.error); state.pauseReason = 'limit'; }
    console.error(`[${name}]`, src.error);
  }
  changed('sources');
}

function fingerprint(withPlan) {
  const pick = {
    cal: (state.calendar.events || []).map(e => [e.id, e.start, e.end, e.declined]),
    todo: (state.todoist.tasks || []).map(t => [t.id, t.content, t.dueDate]),
    asana: (state.asana?.tasks || []).map(t => [t.id, t.name, t.dueDate, t.modifiedAt]),
    jira: (state.jira.issues || []).map(i => [i.key, i.status, i.updated]),
    inbox: (state.inbox.messages || []).map(m => [m.id, m.box, m.time]),
    plan: withPlan ? (state.plan?.tasks || []).map(t => [t.id, t.state, !!t.isDone]) : null,
  };
  return crypto.createHash('sha1').update(JSON.stringify(pick)).digest('hex');
}

function planInputs() {
  const p = state.plan || { tasks: [] }, d = today();
  const open = p.tasks.filter(t => !t.isDone && ['accepted', 'proposed'].includes(t.state));
  const named = JSON.stringify(open.map(t => [t.links, t.todoist, t.refs]));
  return {
    plan: p.tasks.map(t => [t.id, t.state, !!t.isDone]),
    cal: (state.calendar.events || []).filter(e => String(e.start).slice(0, 10) === d).map(e => [e.id, e.start, e.end, e.declined]),
    todo: (state.todoist.tasks || []).filter(t => (t.dueDate && t.dueDate <= d) || named.includes(String(t.id))).map(t => [t.id, t.content, t.dueDate]),
    jira: (state.jira.issues || []).filter(i => named.includes(i.key)).map(i => [i.key, i.status, i.updated]),
    asana: (state.asana?.tasks || []).filter(t => (t.dueDate && t.dueDate <= d) || named.includes(t.id)).map(t => [t.id, t.name, t.dueDate]),
    inbox: (state.inbox.messages || []).filter(m => m.box === 'reply' || m.important).map(m => [m.id, m.box, m.time]),
  };
}
function unchanged(name, withPlan, force) {
  const src = state.sources[name] || {};
  const fp = name === 'replan' ? crypto.createHash('sha1').update(JSON.stringify(planInputs())).digest('hex') : fingerprint(withPlan);
  const recent = src.ranAt && Date.now() - Date.parse(src.ranAt) < 3 * 3600e3;
  if (!force && recent && src.inputs === fp) return true;
  src.pendingInputs = fp;
  return false;
}
function ran(name) { const src = state.sources[name]; src.inputs = src.pendingInputs; src.ranAt = new Date().toISOString(); }

export const fetchCalendar = () => job('calendar', async () => {
  const d = today();
  const r = await run({
    kind: 'fetch', title: 'Calendar', model: MODELS.fetch, maxTurns: 8, noAsk: true,
    prompt: `${READ_ONLY}\nUse the Google Calendar connector's list_events on ${ME}'s primary calendar with startTime "${d}T00:00:00", endTime "${addDays(d, 7)}T23:59:00", orderBy "startTime", pageSize 100. Return every event in that range. For "who", summarize attendees briefly (e.g. "your manager, MJ · 7 from Holy Cross"), leaving out ${ME}. Times as ISO with offset. Mark declined=true if ${ME}'s own responseStatus is "declined".${accountsClause('calendar')}${FAIL}`,
    schema: S({ failed: str, events: arr(S({ id: str, title: str, start: str, end: str, allDay: bool, who: str, join: str, htmlLink: str, declined: bool, ...(accountsClause('calendar') ? { account: str } : {}) }, ['id', 'title', 'start', 'end'])) }),
  });
  if (failed(r.structured.failed)) throw new Error(failed(r.structured.failed));
  state.calendar = { events: (r.structured.events || []).map(e => (e.account ? { ...e, workspace: workspaceOfAccount('calendar', e.account) } : e)) };
});

const viaHaiku = (name, e) => { if (process.env.HELM_HOME && conn(name)?.via === 'token' && /\b40[13]\b|could not be found in the keychain/i.test(e.message)) throw new Error(`${name[0].toUpperCase() + name.slice(1)} did not accept the token Helm has for it (or there is none). Paste a new one in Setup.`);
  console.error(`[${name}] API failed, using the connector:`, e.message); state.sources[name].via = 'connector'; };
const viaApi = name => { state.sources[name].via = 'api'; };
export const fetchTodoist = () => job('todoist', async () => {
  try { state.todoist = { tasks: await direct.todoistTasks() }; viaApi('todoist'); return; } catch (e) { viaHaiku('todoist', e); }
  const r = await run({
    kind: 'fetch', title: 'Todoist', model: MODELS.fetch, maxTurns: 10, noAsk: true,
    prompt: `${READ_ONLY}\nUse Todoist find-tasks with projectId "${TODOIST_WORK_PROJECT}" (${ME}'s Work project only) and limit 100; follow the cursor until you have every open task. Return each task: id, content, description (first 300 characters), dueDate (YYYY-MM-DD or ""), priority, labels, addedAt, parentId ("" if none).${FAIL}`,
    schema: S({ failed: str, tasks: arr(S({ id: str, content: str, description: str, dueDate: str, priority: str, labels: arr(str), addedAt: str, parentId: str }, ['id', 'content'])) }),
  });
  if (failed(r.structured.failed)) throw new Error(failed(r.structured.failed));
  state.todoist = { tasks: r.structured.tasks || [] };
});

export const fetchAsana = () => job('asana', async () => {
  state.asana = { tasks: await direct.asanaTasks() };
  viaApi('asana');
});

const REF_MAX = 20;
const JIRA_JQL = 'project = CCC AND updated >= -7d AND (assignee = currentUser() OR reporter = currentUser() OR watcher = currentUser()) ORDER BY updated DESC';
export const fetchJira = () => job('jira', async () => {
  let areas = [];
  try { areas = vault.roadmap().areas || []; } catch {}
  const { wanted, lookup } = jiraRefKeys(state, areas, { max: REF_MAX });
  const fields = 'fields ["summary","status","priority","assignee","updated"]';
  const also = lookup.length ? ` Then call searchJiraIssuesUsingJql once more, same cloudId and fields, maxResults ${REF_MAX}, with this JQL: key in (${lookup.join(', ')}). Return those as "refs". If that call errors because some keys don't exist, retry once without the keys the error names; if it still errors, return refs as [] and put the error in "refsFailed". This second search never makes the job fail.` : ' Return refs as [].';
  const issue = S({ key: str, summary: str, status: str, priority: str, assignee: str, updated: str }, ['key', 'summary', 'status']);
  let got;

  try {
    const issues = await direct.jiraSearch(JIRA_JQL, { max: 40 });
    let refs = [];
    try { refs = await direct.jiraByKeys(lookup, { max: REF_MAX }); } catch (e) { console.log('[jira] ticket lookup:', e.message); }
    got = { issues, refs };
    viaApi('jira');
  } catch (e) { viaHaiku('jira', e); }
  if (!got) {
    const r = await run({
      kind: 'fetch', title: 'Jira', model: MODELS.fetch, maxTurns: 8, noAsk: true,
      prompt: `${READ_ONLY}\nUse the Atlassian searchJiraIssuesUsingJql tool with cloudId "${JIRA_SITE}", maxResults 40, ${fields}, and this JQL: ${JIRA_JQL}. Return each issue.${also}${FAIL}`,
      schema: S({ failed: str, issues: arr(issue), refs: arr(issue), refsFailed: str }),
    });
    if (failed(r.structured.failed)) throw new Error(failed(r.structured.failed));
    if (failed(r.structured.refsFailed)) console.log('[jira] ticket lookup:', failed(r.structured.refsFailed));
    got = { issues: r.structured.issues || [], refs: r.structured.refs || [] };
  }
  const issues = got.issues, at = new Date().toISOString();
  const fetched = got.refs.filter(i => lookup.includes(i.key)).map(i => ({ ...i, at }));

  const keep = (state.jira.refs || []).filter(i => wanted.includes(i.key) && !fetched.some(g => g.key === i.key));
  const inIssues = new Set(issues.map(i => i.key));
  state.jira = { issues, refs: [...fetched, ...keep].filter(i => !inIssues.has(i.key)) };
});

export const fetchLinear = () => job('linear', async () => {
  const r = await run({
    kind: 'fetch', title: 'Linear backlog', model: MODELS.fetch, maxTurns: 8, noAsk: true,
    prompt: `${READ_ONLY}\nUse the Linear connector's list_issues with team "${LINEAR_TEAM}", limit 100, fields ["id","title","description","labels","status","statusType","priority","url","createdAt","updatedAt"]. Return every issue whose statusType is not completed, canceled or duplicate. description: the first 400 characters, without image markup. priority: its name.${FAIL}`,
    schema: S({ failed: str, issues: arr(S({ id: str, title: str, description: str, labels: arr(str), status: str, priority: str, url: str, createdAt: str, updatedAt: str }, ['id', 'title', 'status', 'url'])) }),
  });
  if (failed(r.structured.failed)) throw new Error(failed(r.structured.failed));
  const prev = Object.fromEntries((state.linear?.issues || []).map(i => [i.id, i]));
  state.linear = { issues: (r.structured.issues || []).map(i => ({ ...i, startedAt: prev[i.id]?.startedAt })) };
});

export const fetchInbox = ({ manual = false } = {}) => job('inbox', () => inbox.run({ manual })).then(() => wrapUps());

const wrapSchema = S({ outcome: str, followups: arr(S({ text: str, owner: str, mine: bool }, ['text', 'owner', 'mine'])) }, ['outcome', 'followups']);
const localHM = iso => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
const localDay = iso => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));

export function eventForNote(n, { events = [], plan = null } = {}) {
  const at = n.calendar_event?.scheduled_start_time || n.created_at; if (!at) return null;
  const title = String(n.calendar_event?.event_title || n.title || '').trim().toLowerCase(), t = Date.parse(at);
  const near = events.filter(e => e.start && !e.allDay && Math.abs(Date.parse(e.start) - t) <= 10 * 60000);
  const hit = near.find(e => String(e.title || '').trim().toLowerCase() === title) || (near.length === 1 ? near[0] : null);
  if (hit) return { id: hit.id, title: hit.title };
  if (plan && plan.date === localDay(at)) { const m = (plan.meetings || []).filter(x => x.start === localHM(at)); const pm = m.find(x => String(x.title || '').trim().toLowerCase() === title) || (m.length === 1 ? m[0] : null); if (pm) return { id: pm.id, title: pm.title }; }
  return null;
}
export const wrapUps = () => (state.pausedUntil || !shadow.db() ? Promise.resolve() : job('wrapup', async () => {
  const { fetchGranola } = await import('./inbox/fetch.mjs');
  const notes = await fetchGranola({ since: Date.now() - 36 * 3600e3 });
  let made = 0;
  for (const n of notes) {
    if (made >= 3) break;
    const text = n.summary_markdown || n.summary_text || ''; if (text.length < 80) continue;
    const ev = eventForNote(n, { events: state.calendar.events || [], plan: state.plan }); if (!ev || await records.hasOutcome(ev.id)) continue;
    const r = await run({ kind: 'wrapup', title: 'Wrap up: ' + ev.title, model: MODELS.wrapup, maxTurns: 2, noAsk: true, lean: true, schema: wrapSchema,
      prompt: `${LEAN_READ_ONLY}
${ME}'s meeting "${ev.title}" has ended. Below are ${HIS} Granola notes. Write for Helm's meeting card:
- outcome: 1 to 2 plain sentences on what was decided or learned. Facts from the notes only, names included. No filler.
- followups: every action item the notes give, at most 8. text: the action in a few plain words, starting with a verb. owner: the first name of who owes it ("${ME}" for ${HIS} own, "" if the notes don't say). mine: true when ${ME} owes it.
If the notes hold no decisions and no actions, outcome says so in one sentence and followups is [].
Notes:
${text.slice(0, 12000)}`,
    });
    if (!r.structured?.outcome) continue;
    await records.saveWrapUp(ev.id, r.structured, { noteId: n.id, noteHref: n.web_url || `https://notes.granola.ai/d/${n.id}`, model: MODELS.wrapup, runId: r.runId });
    made++;
  }
  return made ? undefined : 'unchanged';
}));

const compact = v => Array.isArray(v) ? v.map(compact) : v && typeof v === 'object'
  ? Object.fromEntries(Object.entries(v).filter(([, x]) => !(x === '' || x == null || x === false || (Array.isArray(x) && !x.length))).map(([k, x]) => [k, compact(x)])) : v;
function bundle() {
  const b = vault.latestBrief();
  return compact({
    now: nowLocal(), today: today(),
    calendar: state.calendar.events,
    todoist: state.todoist.tasks,
    asana: state.asana?.tasks,
    jira: state.jira.issues,

    inbox: (state.inbox.messages || []).map(({ body, prompts, producer, unread, ...m }) => ({ ...m, body: (body || []).join(' ').slice(0, m.box === 'done' ? 160 : 400) })),
    latestBrief: b ? { date: b.date, data: b.data } : null,
    roadmap: vault.roadmap(),
    briefState: vault.briefState(),
    recentDismissals: vault.recentDismissals(10),
  });
}

const planSchema = S({
  summary: str,
  tasks: arr(S({ id: str, title: str, why: str, mins: int, next: str, doneWhen: str, links: arr(link), record: S({ app, label: str }),
    claude: { type: 'string', enum: ['do', 'draft', 'look', 'none'] }, cant: str, suggestLater: str, todoist: str, startBy: str, prompts: arr(str), refs: arr(str) },
    ['id', 'title', 'why', 'mins', 'next', 'doneWhen', 'links', 'record', 'claude', 'prompts'])),
  blocks: arr(S({ start: str, end: str, kind: { type: 'string', enum: ['meet', 'focus', 'quick', 'personal'] }, label: str, ref: str }, ['start', 'end', 'kind', 'label'])),
  meetings: arr(S({ id: str, title: str, start: str, end: str, who: str, join: str, cal: str, ask: str, prep: arr(str) }, ['id', 'title', 'start', 'end'])),
  quick: arr(S({ id: str, title: str, mins: int, app, href: str }, ['id', 'title', 'mins', 'app'])),
  claudeJobs: arr(S({ id: str, title: str, why: str, app, prompt: str }, ['id', 'title', 'why', 'app', 'prompt'])),
  waiting: arr(S({ who: str, text: str, sub: str }, ['who', 'text', 'sub'])),
  needsLook: arr(S({ id: str, text: str, sub: str, app, href: str }, ['id', 'text', 'sub', 'app'])),
  headsUp: arr(S({ id: str, text: str, why: str, action: str }, ['id', 'text', 'why', 'action'])),
  weekAhead: arr(S({ day: str, text: str, sub: str, app }, ['day', 'text', 'sub', 'app'])),
  doneYesterday: arr(str),
});

const PLAN_NOTES = rig.context.planNotes;
const planNotes = () => PLAN_NOTES.map(f => {
  try { return `### ${f}\n` + fs.readFileSync(path.join(vault.VAULT_DIR, f), 'utf8').replace(/^---\n[\s\S]*?\n---\n/, '').trim(); } catch { return ''; }
}).filter(Boolean).join('\n\n');

const codePlanSchema = S({
  ...planSchema.properties,
  tasks: arr(S({ ...planSchema.properties.tasks.items.properties, codeRank: int, whyMoved: str }, [...planSchema.properties.tasks.items.required, 'codeRank', 'whyMoved'])),

  leftOut: arr(S({ rank: int, why: str }, ['rank', 'why'])),
}, [...planSchema.required, 'leftOut']);
async function planCandidates() {
  let view = null;
  try { const { roadmapView } = await import('./views.mjs'); if (shadow.db()) view = await roadmapView(shadow.db(), { roadmap: vault.roadmap() }); }
  catch (e) { console.error('[plan] roadmap view', e.message); }
  let exclude = new Map();
  try {
    const { taskGroups } = await import('./overview.mjs');
    exclude = new Map(taskGroups(state, { today: today() }).tasks.filter(t => t.group === 'looksdone').map(t => [`todoist:${t.id}`, t.evidence]));
  } catch (e) { console.error('[plan] looks-done tasks', e.message); }
  return dp.shortlist(state, view, { today: today(), exclude });
}
async function generatePlanInCode() {
  const list = await planCandidates();
  const b = bundle();
  const r = await run({
    kind: 'plan', title: 'Plan the day', model: MODELS.plan, maxTurns: 4, noAsk: true, lean: true,
    prompt: `${LEAN_READ_ONLY}
Plan ${ME}'s work day for Helm's "Start my day" screen. Now: ${nowLocal()}. ${ME} agrees to the plan before the day starts, so propose; don't presume.
How ${ME} works and the house rules (from ${HIS} vault):
${planNotes()}
**The order is decided by code.** "shortlist" below is today's candidates ranked by a priority score, each with its reasons. Build tasks from it, in its order:
- Take candidates top down, at most 6 tasks. codeRank = the candidate's rank; whyMoved = "".
- You may leave a candidate out or put it earlier or later than its rank. Don't reorder for taste.
- **Every candidate ranked 1–5 that isn't one of your tasks goes in leftOut** with its rank and a one-line reason from the data ("Josh wrote that the extension is signed", "waits on Holy Cross sign-off"). No exceptions: if you can't say why, take it.
- **Every task taken out of order needs whyMoved** in one plain line ("Moved up: the 1:30 call needs it"): one with codeRank above 5, or placed ahead of a candidate with a lower codeRank.
- You may add meeting prep for one of today's calendar events (codeRank 0, whyMoved "Prep for <meeting> at <time>"), placed before that meeting.
- refs: the candidate's key, plus keys of other items in the data it depends on.
For each task: a one-line why (use the reasons; plain), mins, one next step under 2 minutes, doneWhen, links (real URLs only, from the data), record (where the outcome lands), claude ("do", "draft", "look" or "none"; cant when a missing ability blocks it), prompts (2–3 things ${ME} might ask Claude about it, under 45 characters each), suggestLater ("" unless it probably shouldn't be today).
Also, from the data: blocks (today's time blocks from now until ~5pm: real meetings as kind meet with ref = event id, plus focus/quick/lunch; "HH:MM" 24h local; never overlapping meetings), meetings (today's work meetings: id, title, start, end, who, join, cal = htmlLink, ask = what ${ME} needs from it or "", prep = up to 3 short things to have ready before it, each a concrete check or item from the data, [] when it needs none; never repeat a task already in tasks), quick (2–15 minute Todoist or Asana tasks with their URL), claudeJobs (up to 4, drafts only, each with a full prompt), waiting (asks of ${ME}'s others haven't answered), needsLook (new things since yesterday that might need ${HIM}), headsUp (at most 3 risks, each a fact with its source and one action), weekAhead (dated items for the next 5 days), doneYesterday (from the latest closeout, Todoist and messages).
Never write "amber", "red" or "green" for a roadmap area: say what is at risk and why ("Clover has open blockers before the Dec 14 lock").
summary: 1–2 plain sentences on the shape of the day and what to do first. Calm and plain. ${ME}'s workday starts at 9:00 ET; before then, describe the day, don't push. No urgency words unless something is truly due within the hour. Never comment on what ${ME} hasn't done yet.
Skip anything dismissed in recentDismissals. Use stable ids (reuse ids from latestBrief when it's the same item, date-stamped otherwise).
shortlist:
${JSON.stringify(list)}
Data:
${JSON.stringify({ ...b, todoist: (b.todoist || []).map(({ description, ...t }) => t) })}`,
    schema: codePlanSchema,
  });
  const p = r.structured;
  p.leftOut ||= [];
  p.missingReasons = dp.missingReasons(p.tasks, p.leftOut, list);
  if (p.missingReasons.length) console.log('[plan] no reason given:', JSON.stringify(p.missingReasons));
  for (const t of p.tasks) if (t.whyMoved) t.why = `${t.why} (${t.whyMoved})`;
  return { ...p, shortlist: list.map(({ rank, key, title, score, reasons }) => ({ rank, key, title, score, reasons })) };
}

export const generatePlan = () => job('plan', async () => {
  const r = shadow.flags().newPlan ? { structured: await generatePlanInCode() } : await run({
    kind: 'plan', title: 'Plan the day', model: MODELS.plan, maxTurns: 4, noAsk: true, lean: true,
    prompt: `${LEAN_READ_ONLY}
Plan ${ME}'s work day for Helm's "Start my day" screen. Now: ${nowLocal()}. ${ME} agrees to the plan before the day starts, so propose; don't presume.
How ${ME} works and the house rules (from ${HIS} vault):
${planNotes()}
Rules:
- Opinionated: tasks in the order you'd do them, at most 6, each with a one-line why, a time estimate in minutes, one next step under 2 minutes, "doneWhen", links (real URLs only, from the data), and record (where the outcome lands).
- Meeting prep is a task when a meeting needs it. Only calendar events are meetings. If a task needs someone else, say how in "next" (a Slack message, a comment); if it needs a meeting that isn't booked, the next step is to send the invite, and add a claudeJob to draft it. Respect focus time; put the 2-minute wins first.
- "claude": what Claude could do for this task in Helm: "do" (fully), "draft", "look" (research), or "none". If ${ME} would want Claude to do it but no tool allows it (e.g. charging Stripe), set claude "none" and cant to the missing ability.
- prompts: 2–3 things ${ME} might ask Claude about this item, written the way ${HE}'d click them, specific to it (\"Draft the reply to MJ\", \"What does 360 hold that BARR doesn't?\", \"Prep me for Thursday\"). Each under 45 characters.
- suggestLater: "Friday" etc. if it probably shouldn't be today, else "".
- refs: keys of the other items in the data this task is about or depends on: todoist:<id>, asana:<id>, jira:<KEY>, cal:<calendar event id>, msg:<inbox id>, area:<roadmap area id>. Only items you can see in the data; [] if none.
- blocks: today's time blocks from now until ~5pm: real meetings from the calendar (kind meet, ref the meeting id) plus proposed focus/quick/lunch blocks; "HH:MM" 24h local. Don't overlap meetings.
- meetings: today's work meetings (id = calendar event id; who; join = Meet link; cal = htmlLink; ask = what ${ME} needs from this meeting, from tasks/waiting/brief, or "").
- quick: 2–15 minute tasks from Todoist with their Todoist URL (https://app.todoist.com/app/task/<id>), or from Asana with its url (app "asana").
- asana: open Asana tasks assigned to ${ME} (projects and account management; "from" is who assigned it). Treat one from someone else like an ask from them. Link it with app "asana" and its url. Old ones with long-past due dates are probably stale: don't plan them unless something in the data revives them.
- claudeJobs: up to 4 things Claude can take off ${ME}'s plate today (drafts, research, closing tasks that are clearly done). Each has a full prompt Claude will run later. Drafts only; never send.
- waiting: asks ${ME} made that others haven't answered. needsLook: new things since yesterday that might need ${HIM}. headsUp: up to 3 risks, each a fact with its source and one action (stale roadmap dates, asks waiting > 3 working days, deadlines close).
- weekAhead: dated items for the next 5 days (meetings, deadlines). doneYesterday: what ${ME} finished yesterday (from the latest closeout's doneToday, Todoist and messages).
- Skip anything dismissed in recentDismissals. Use stable ids (reuse ids from latestBrief when it's the same item, date-stamped otherwise).
- summary: 1–2 plain sentences: the shape of the day and what to do first. No motivation. Tone: calm and plain. ${ME}'s workday starts at 9:00 ET; before then, describe the day, don't push. No urgency words (\"needs to be ready\", \"before X\", \"tonight\") unless something is truly due within the hour. Never comment on what ${ME} hasn't done yet.
Data:
${JSON.stringify(bundle())}`,
    schema: planSchema,
  });
  const p = r.structured;
  const prev = state.plan && state.plan.date === today() ? state.plan : null;
  state.plan = {
    ...p, date: today(), generatedAt: new Date().toISOString(),
    agreed: prev?.agreed || false, skipped: prev?.skipped || false,
    tasks: p.tasks.map(t => ({ ...t, state: prev?.tasks?.find(x => x.id === t.id)?.state || 'proposed' })),
    claudeJobs: p.claudeJobs.map(j => ({ ...j, state: 'proposed' })),
  };
  items.applyDecisions(state.plan);
  if (state.plan.shortlist) shadow.recordPlan(state.plan);
  await records.syncPlan(state.plan).catch(e => console.error('[records] syncPlan', e.message));
  writeBack(true);
});

export function writeBack(morning = false) {
  const p = state.plan, d = today();
  if (!p || p.date !== d) return;
  try {
    const wrote = vault.writeMorningBrief(p, d);
    if (morning) {
      const note = vault.writeMorningNote(p, d);
      vault.commit([wrote && path.join(vault.VAULT_DIR, 'daily', `${d} brief.json`), note], `[helm] intake ${d}: morning plan: ${(p.tasks[0]?.title || 'no tasks').slice(0, 70)}`);
    }
  } catch (e) { console.error('vault write-back', e.message); }
}

const updateSchema = S({
  summary: str,
  tasks: arr(S({ id: str, status: { type: 'string', enum: ['open', 'done', 'overtaken', 'changed'] }, evidence: str, title: str, why: str, next: str, doneWhen: str, prompts: arr(str) },
    ['id', 'status', 'evidence', 'title', 'why', 'next', 'doneWhen', 'prompts'])),
  needsLook: arr(S({ id: str, text: str, sub: str, app, href: str }, ['id', 'text', 'sub', 'app', 'href'])),
  waiting: arr(S({ who: str, text: str, sub: str }, ['who', 'text', 'sub'])),
  headsUp: arr(S({ id: str, text: str, why: str, action: str }, ['id', 'text', 'why', 'action'])),
});

async function updatePlanInCode(p) {
  const since = p.updatedAt || p.generatedAt, at = new Date().toISOString();
  const res = dp.checks(p, state, { since });
  const busy = res.filter(x => x.status === 'activity');
  let u = { tasks: [] };
  if (busy.length) {
    const r = await run({
      kind: 'replan', title: 'Update the plan', model: MODELS.overview, maxTurns: 4, noAsk: true, lean: true,
      prompt: `${LEAN_READ_ONLY}
Some tasks in ${ME}'s day plan got new messages since ${since}. Now: ${nowLocal()}. For each task below, read its new messages and decide:
- done: the messages show ${ME} did it (${HIS} reply, ownerRepliedLast true and it answers the ask).
- overtaken: it no longer makes sense today (someone else settled it, the question was answered another way).
- changed: still open but the facts moved. Rewrite title/why/next/doneWhen to match now (next stays one step under 2 minutes).
- open: nothing that matters changed.
evidence: one line with who and when ("MJ replied at 2:14pm: yes through March"); "" when open. prompts: 2–3 things ${ME} might ask Claude about it now, under 45 characters each.
Then summary: 1–2 plain sentences on the rest of ${ME}'s day (what's left, what to do next). Calm, no urgency words, never comment on what ${ME} hasn't done.
Only claim what you can see.
Tasks and their new messages:
${JSON.stringify(busy.map(x => { const t = p.tasks.find(y => y.id === x.id); return { id: t.id, title: t.title, why: t.why, next: t.next, doneWhen: t.doneWhen, own: !!t.own, newMessages: x.messages }; }))}
Rest of the plan (for the summary): ${JSON.stringify(p.tasks.map(t => ({ title: t.title, done: !!t.isDone })))}`,
      schema: S({ summary: str, tasks: updateSchema.properties.tasks }),
    });
    u = r.structured;
  }
  const verdicts = [...res.filter(x => x.status === 'done' || x.status === 'overtaken'), ...(u.tasks || [])];
  return { u, verdicts, at };
}

export const updatePlan = ({ force } = {}) => job('replan', async () => {
  const p = state.plan;
  if (!p || p.date !== today()) return;
  if (shadow.flags().newPlan) {
    const { u, verdicts, at } = await updatePlanInCode(p);
    if (state.plan !== p) return;
    applyPlanVerdicts(p, verdicts, at);
    if (u.summary) p.summary = u.summary;
    p.needsLook = dp.needsLook(p, state);
    p.updatedAt = at;
    ran('replan');
    writeBack();
    changed('plan');
    return;
  }
  if (unchanged('replan', true, force)) return 'unchanged';
  const open = p.tasks.filter(t => !t.isDone && ['accepted', 'proposed'].includes(t.state) && !t.ownerKept);
  const since = p.updatedAt || p.generatedAt;
  const r = await run({
    kind: 'replan', title: 'Update the plan', model: MODELS.overview, maxTurns: 24, noAsk: true,
    prompt: `${READ_ONLY}
${ME}'s day plan was written at ${since}. Now: ${nowLocal()}. Things have happened since. Bring the plan up to date.
For EACH open task below:
1. Check the fresh data (calendar, inbox, Todoist, Asana, Jira) for anything about it since ${since}.
2. If it has a Slack, Gmail or Jira link, read that thread live (slack_read_thread / slack_read_channel with a small limit, get_thread, getJiraIssue) for messages after ${since}, including ${ME}'s own (Slack user ${OWNER_SLACK_ID}): ${HIS} reply can be what finishes the task.
3. Decide a status:
   - done: there is evidence ${ME} did it (${HE} replied, the doc exists, the ticket moved, the Todoist task is gone from the open list).
   - overtaken: it no longer makes sense today (the meeting it prepares for already happened; someone else settled it; the question was answered another way).
   - changed: still open but the facts moved (new reply, new time, new ask). Rewrite title/why/next/doneWhen to match now.
   - open: nothing relevant changed.
   evidence: one line with who and when ("Sydney sent an invite for 4:00 ET at 9:46"); "" when open.
   title/why/next/doneWhen: the current text, rewritten only when status is changed. next stays one step under 2 minutes.
   prompts: 2–3 things ${ME} might ask Claude about this item, written the way ${HE}'d click them, specific to it (\"Draft the reply to MJ\", \"What does 360 hold that BARR doesn't?\", \"Prep me for Thursday\"). Each under 45 characters. Fit them to where the task stands now.
Write summary: 1–2 plain sentences on the rest of ${ME}'s day from now (what's left, what to do next). No motivation. Tone: calm and plain. ${ME}'s workday starts at 9:00 ET; before then, describe the day, don't push. No urgency words (\"needs to be ready\", \"before X\", \"tonight\") unless something is truly due within the hour. Never comment on what ${ME} hasn't done yet. Tasks ${ME} added ${HIMSELF} (own: true) stay as ${HE} wrote them.
Then rewrite the side lists from the fresh data: needsLook (new things since this morning that might need ${ME}; drop what's handled; keep ids of items that stay), waiting (asks of ${ME}'s still unanswered; drop answered ones), headsUp (at most 3 risks still true).
Only claim what you can see. A Granola note for a meeting means the meeting happened.
Open tasks:
${JSON.stringify(open.map(({ id, title, why, next, doneWhen, links, todoist, state: s, own }) => ({ id, title, why, next, doneWhen, links, todoist, agreed: s === 'accepted', own: !!own })))}
Current side lists:
${JSON.stringify({ needsLook: p.needsLook, waiting: p.waiting, headsUp: p.headsUp })}
Fresh data:
${JSON.stringify(bundle())}`,
    schema: updateSchema,
  });
  const u = r.structured, at = new Date().toISOString();
  if (state.plan !== p) return;
  applyPlanVerdicts(p, u.tasks || [], at);
  if (u.summary) p.summary = u.summary;
  if (u.needsLook) p.needsLook = u.needsLook;
  if (u.waiting) p.waiting = u.waiting;
  if (u.headsUp) p.headsUp = u.headsUp;
  p.updatedAt = at;
  ran('replan');
  await records.syncPlan(p).catch(e => console.error('[records] syncPlan', e.message));
  writeBack();
  changed('plan');
});

function applyPlanVerdicts(p, verdicts, at) {
  for (const x of verdicts) {
    const t = p.tasks.find(y => y.id === x.id);
    if (!t) continue;
    if (x.prompts?.length) t.prompts = x.prompts.slice(0, 3);
    if (t.isDone || t.ownerKept) continue;
    if (x.status === 'done' || x.status === 'overtaken') {
      Object.assign(t, { isDone: true, doneAt: at, doneBy: 'claude', doneKind: x.status, evidence: x.evidence });

      for (const j of state.jobs) if (j.itemId === t.id && j.state === 'ready') j.dismissed = true;
    } else if (x.status === 'changed' && !t.own) {
      Object.assign(t, { title: x.title || t.title, why: x.why || t.why, next: x.next || t.next, doneWhen: x.doneWhen || t.doneWhen, update: { text: x.evidence, at } });
    }
  }
}

const overviewSchema = S({
  tasksLede: str,
  tasks: arr(S({ id: str, group: { type: 'string', enum: ['today', 'looksdone', 'answered', 'claude', 'week', 'overdue', 'stale', 'nodate', 'later'] }, evidence: str }, ['id', 'group', 'evidence'])),
  roadmapLede: str,
  now: arr(S({ id: str, title: str, goal: str, health: S({ level: { type: 'string', enum: ['green', 'amber', 'red', 'grey'] }, label: str }), why: str, next: str,
    milestones: arr(S({ date: str, label: str, state: { type: 'string', enum: ['past', 'cur', 'soon', 'future'] } })), jira: arr(str), tasks: int, msgs: int, propose: str },
    ['id', 'title', 'goal', 'health', 'why', 'next', 'milestones', 'jira', 'tasks', 'msgs', 'propose'])),
  next: arr(S({ id: str, title: str, note: str, jira: str, flag: bool }, ['id', 'title', 'note', 'jira', 'flag'])),
  later: arr(str),
});

const roadmapWordsSchema = S({
  roadmapLede: str,
  areas: arr(S({ id: str, health: S({ level: { type: 'string', enum: ['green', 'amber', 'red', 'grey'] }, label: str }), why: str, next: str, propose: str, note: str, flag: bool }, ['id'])),
});
async function overviewInCode() {
  const d = today(), roadmap = vault.roadmap();
  let counts = new Map();
  try { counts = await ov.areaCounts(shadow.db(), roadmap); } catch (e) { console.error('[overview] area counts', e.message); }
  const facts = ov.areaFacts(state, roadmap, { today: d, counts });
  const tasks = ov.taskGroups(state, { today: d });
  const src = state.sources.overview, rev = `${d}:${ov.factsRev(facts)}`;
  let words = src.roadmapWords && src.roadmapRev === rev ? src.roadmapWords : null;
  if (!words) {
    const r = await run({
      kind: 'overview', title: 'Roadmap cards', model: MODELS.overview, maxTurns: 4, noAsk: true, lean: true,
      prompt: `${LEAN_READ_ONLY}
Write the judgment lines for ${ME}'s Roadmap screen. Now: ${nowLocal()}. Code already worked out the facts below (milestones, tickets with Jira status, open tasks and messages placed in each area); don't restate counts.
For each "now" area: health (green/amber/red/grey, with a short label like "release slipped a week" or "on track for Dec 3"), why (facts only, with dates, from the data), next (one concrete next step), propose (a status change you'd suggest to roadmap.json, e.g. "Date passed. Mark done?", or "").
For each "next" area: note (one line on what changed recently, or its goal if nothing did) and flag (true only if something new matters).
roadmapLede: 1–2 plain sentences on the roadmap as a whole. Never invent facts; when unsure say so. Calm, plain tone.
Facts:
${JSON.stringify(facts)}`,
      schema: roadmapWordsSchema,
    });
    words = r.structured;
    src.roadmapWords = words; src.roadmapRev = rev;
  }
  state.overview = { ...ov.assemble(facts, words, tasks), generatedAt: new Date().toISOString(), by: 'code' };
}

export const generateOverview = ({ force } = {}) => job('overview', async () => {
  if (shadow.flags().newTasks) { await overviewInCode(); return; }
  if (unchanged('overview', false, force)) return 'unchanged';
  const r = await run({
    kind: 'overview', title: 'Tasks + Roadmap', model: MODELS.overview, maxTurns: 4, noAsk: true, lean: true,
    prompt: `${LEAN_READ_ONLY}
Build two Helm views from the data below. Now: ${nowLocal()}.
TASKS: put every Todoist task (by id) in exactly one group:
 today (in today's plan or due today), looksdone (evidence it's finished: say the evidence with a date), answered (the question it waits on got answered: say by whom/when),
 claude (Claude could do it in Helm: say what Claude would do), week (due in the next 5 days), overdue (due within the last 8 days), stale (overdue 9+ days or old and untouched),
 nodate, later. "evidence" is one short line ("" if none). Only claim evidence you can see in the data.
 tasksLede: 1–2 sentences on the pile and what to clear first.
ROADMAP (from roadmap.json; ${ME}'s source of truth): "now" areas get full cards: health (green/amber/red/grey with a short label, e.g. "3 working days of Josh left"), why (facts only, with dates),
 next (one next step), milestones (from dates in roadmap.json and facts in the data; state past/cur/soon/future), jira keys, tasks/msgs (how many open Todoist and Asana tasks and inbox messages relate), and propose (a status change Claude would suggest, e.g. "Date passed. Mark done?", or "").
 "next" areas: one-line note with what changed recently; flag true if something new matters. "later": titles only. roadmapLede: 1–2 sentences.
Never invent facts; when unsure say so.
Data:
${JSON.stringify(bundle())}`,
    schema: overviewSchema,
  });
  state.overview = { ...r.structured, generatedAt: new Date().toISOString() };
  ran('overview');
});

const CLOSEOUT = `It is the weekday end-of-day closeout. Read ${vault.VAULT_DIR}/_system/routines/closeout.md and follow it, with these differences because you are running in ${ME}'s Helm app, not in Claude Code:
- There is no PushNotification tool and no closeout widget. Where the routine says to send a push notification, stop and say why in your final reply (Helm shows it to ${ME}). Skip drawing the widget: the daily/<date> brief.json you write is what Helm and the Brief pane show.
- Skip step 4b (Helm threads): it needs the desktop app's session tools, which you don't have. Say "Helm threads not checked (closeout ran in the Helm app)" under Still open.
- Commit with git -C ${vault.VAULT_DIR} add <each file you wrote> && git -C ${vault.VAULT_DIR} commit -q -m "<message>". One line message, no heredocs, no "git add ." or -A. Never push.
- Load connector tools with ToolSearch first (one batched call); if a connector's tools are missing, call WaitForMcpServers and search again before calling it unavailable.
- You can write vault files, commit, and create Todoist tasks (add-tasks). Anything else that changes something (Jira, HubSpot, calendar, other Todoist edits) is refused in this background run: put it in the daily note as a proposal instead.
End with the short summary the routine asks for.`;

export const runCloseout = () => job('closeout', async () => {
  const r = await run({
    kind: 'closeout', title: 'End-of-day closeout', model: MODELS.closeout, maxTurns: 120, noAsk: true, vaultWriter: true,
    preapproved: ['add-tasks'], prompt: `${CLOSEOUT}\n\n(Now: ${nowLocal()}.)`,
  });
  const src = state.sources.closeout;
  src.date = today(); src.summary = String(r.text || '').slice(0, 4000);
  changed('closeout', { notify: { title: 'Closeout done', body: src.summary.split('\n').find(l => l.trim()) || 'Vault updated' } });
});

let refreshing = null;
export function refreshAll({ plan = false, manual = false } = {}) {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    await Promise.all([fetchCalendar(), fetchTodoist(), fetchAsana(), fetchJira()]);
    await fetchInbox({ manual });
    const fresh = plan || !state.plan || state.plan.date !== today();
    await Promise.all([generateOverview({ force: true }), fresh ? generatePlan() : updatePlan({ force: true })]);
  })().finally(() => { refreshing = null; changed('all'); });
  return refreshing;
}
export const isRefreshing = () => !!refreshing;
