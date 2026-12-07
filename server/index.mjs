import http from 'node:http';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { load, state, bus, changed, today, uid } from './store.mjs';
import { PORT, PUBLIC, ROOT, TZ, MODELS, DATA, LINEAR_TEAM, JIRA_SITE } from './config.mjs';
import * as sources from './sources.mjs';
import { newChat, send, startAction, stopChat, quickTitle } from './chats.mjs';
import { answerApproval, run as agentRun } from './agent.mjs';
import { claudeCodeRules, grantId } from './gate.mjs';
import { laterDate } from './jobkit.mjs';
import * as vault from './vault.mjs';
import * as items from './items.mjs';
import * as metrics from './metrics.mjs';
import * as shadow from './shadow.mjs';
import * as records from './records.mjs';
import * as views from './views.mjs';
import { bearings, promptText } from './bearings.mjs';
import * as hull from './hull.mjs';
import { listTools } from './tools.mjs';
import * as jira from './jira.mjs';
import * as planning from './planning.mjs';
import * as sorting from './sorting.mjs';
import * as outlook from './outlook.mjs';
import { draftTicket, draftNote } from './jira.mjs';
import { startLogin, signedOut } from './login.mjs';
import { ME, HIS, FULL, rig, RIG_PROBLEMS, conn, feature } from './rig.mjs';
import { installSessionRules } from './session-rules.mjs';
import * as setup from './setup.mjs';
import * as update from './update.mjs';
import { CORE } from './config.mjs';
import { loggedIn } from './login.mjs';

let claudeIn = null; const checkSignedIn = async () => { const was = claudeIn; claudeIn = await loggedIn(); if (was !== claudeIn) changed('login'); return claudeIn; };

load();
metrics.backfill(state.usage);
fs.mkdirSync(path.join(ROOT, 'data'), { recursive: true });

const gitHead = () => { try { const h = fs.readFileSync(path.join(ROOT, '.git', 'HEAD'), 'utf8').trim(); return h.startsWith('ref: ') ? fs.readFileSync(path.join(ROOT, '.git', h.slice(5)), 'utf8').trim().slice(0, 7) : h.slice(0, 7); } catch { return ''; } };
const assetsStamp = () => ['index.html', 'app.js', 'style.css', 'store-roadmap.js', 'bearings.js', 'planning.js', 'sorting.js', 'outlook.js'].map(f => { try { return fs.statSync(path.join(PUBLIC, f)).mtimeMs; } catch { return 0; } }).reduce((a, b) => Math.max(a, b), 0);
const STARTED_HEAD = gitHead();

const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.ico': 'image/x-icon', '.map': 'application/json' };
const VENDOR = {
  'lucide.js': 'node_modules/lucide/dist/umd/lucide.min.js',
  'marked.js': 'node_modules/marked/lib/marked.umd.js',
  'chart.js': 'node_modules/chart.js/dist/chart.umd.min.js',
};

function sendJson(res, code, data) { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(data)); }
function body(req) {
  return new Promise((resolve, reject) => {
    let b = ''; req.on('data', c => { b += c; if (b.length > 25e6) req.destroy(); });
    req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch (e) { reject(e); } });
  });
}
function serveFile(res, file) {
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(data);
  });
}

const UPLOADS = path.join(DATA, 'uploads');
const IMG_TYPES = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp' };
function saveImages(images) {
  if (!Array.isArray(images)) return [];
  fs.mkdirSync(UPLOADS, { recursive: true });
  return images.slice(0, 6).filter(i => IMG_TYPES[i?.mediaType] && typeof i.data === 'string').map(i => {
    const name = uid('img') + IMG_TYPES[i.mediaType];
    fs.writeFileSync(path.join(UPLOADS, name), Buffer.from(i.data, 'base64'));
    return { mediaType: i.mediaType, url: '/uploads/' + name, file: path.join(UPLOADS, name) };
  });
}

const planTask = id => state.plan?.tasks?.find(t => t.id === id);
function syncBriefState() {
  if (!state.plan) return;
  try {
    const order = state.plan.tasks.filter(t => t.state === 'accepted').map(t => t.id);
    vault.writeBriefState({ date: today(), focusOrder: order, pinned: [], banished: [] });
  } catch (e) { console.error('brief-state', e.message); }
  sources.writeBack();
}

function chore(title, prompt, preapproved, app = 'todoist') {
  return startAction({ kind: 'job', title, prompt: prompt + '\nDo exactly this and nothing else. Reply with one line saying what changed.', app, preapproved, model: MODELS.fetch, quiet: true });
}

function planDone(t, { undo = false, note = '' } = {}) {

  if (undo && t.doneBy === 'claude') t.ownerKept = true;
  t.isDone = !undo; t.doneAt = undo ? null : new Date().toISOString();
  items.decide(t, undo ? 'accepted' : 'done');
  if (undo) { delete t.doneBy; delete t.doneKind; delete t.evidence; }
  if (!undo) {
    vault.recordDismissal(t.id, { status: 'done', text: t.title, note: note ? `Helm: done. ${note}` : 'Helm: marked done', todoist: t.todoist || undefined });

    if (t.todoist) setTimeout(() => {
      if (t.isDone && !t.todoistClosed) { t.todoistClosed = true; chore('Close in Todoist: ' + t.title, `Complete this Todoist task (complete-tasks): ${t.todoist}`, [{ tool: 'complete-tasks', ids: [String(t.todoist)] }]); }
    }, 60000);
  }
  changed('plan');
}

const workspaceContext = ws => { const mine = rig.connections.filter(c => c.workspace === ws.id), others = rig.connections.filter(c => c.workspace !== ws.id && (c.settings?.address || c.account));
  return `This chat is in the workspace "${ws.name}". Use only its accounts: ${mine.map(c => `${c.kind}${c.settings?.address || c.account ? ` (${c.settings?.address || c.account})` : ''}`).join(', ') || 'none connected yet'}.` +
    (others.length ? ` Do not read from or write to the other workspaces' accounts in this chat: ${others.map(c => `${c.kind} ${c.settings?.address || c.account}`).join(', ')}. When a connector exists once per account, pick the one whose "Account address" matches.` : '') +
    (ws.ai === 'read' ? ' In this workspace you may list what exists but must not open or quote the contents of messages and files.' : ''); };
const restartAfter = r => { if (r?.restart) setTimeout(() => { console.log('[setup] restarting to read the change'); process.exit(0); }, 400); return r; };
const routes = {

  'GET /api/setup': async () => ({ ...setup.status(), claude: await loggedIn(), tokens: Object.fromEntries(['todoist', 'jira', 'asana', 'slack', 'granola'].map(k => [k, setup.hasToken(k)])) }),
  'POST /api/setup/save': b => restartAfter(setup.save(b)),
  'POST /api/setup/token': b => setup.saveToken(b),
  'POST /api/setup/restore': ({ to }) => restartAfter(setup.restore(to)),
  'POST /api/setup/reset': () => restartAfter(setup.resetToBasic()),
  'POST /api/setup/update/read': ({ text }) => setup.readUpdate(text),
  'POST /api/setup/update/apply': ({ text }) => restartAfter(setup.applyUpdate(text)),
  'GET /api/setup/snapshot': () => setup.snapshot(),
  'GET /api/update': () => update.check(),
  'POST /api/update/install': async () => restartAfter(await update.install()),
  'POST /api/update/rollback': () => restartAfter(update.rollback()),
  'GET /api/state': async () => {

    const b = vault.latestCloseout();
    const closeout = b ? { date: b.date, doneToday: b.data.doneToday || [], next: b.data.next || null, priorities: b.data.priorities || [], updatedAt: b.data.updatedAt, summary: state.sources.closeout?.date === b.date ? state.sources.closeout.summary : '', note: `daily/${b.date}.md` } : null;
    let graph = null; try { graph = await shadow.graph(); } catch (e) { console.error('graph', e.message); }
    return { ...state, ratings: Object.fromEntries(metrics.ratingsMap()), closeout, graph, jiraSite: JIRA_SITE, core: { version: CORE.version, support: CORE.support || null, installed: update.installed(), signedIn: claudeIn }, rig: { blank: !!rig.blank, connections: rig.connections.map(c => ({ id: c.id, kind: c.kind, workspace: c.workspace, via: c.via, address: c.settings?.address || c.account || '' })), name: ME, full: FULL, workspaces: rig.workspaces.map(w => ({ id: w.id, name: w.name, color: w.color, ai: w.ai })), features: rig.features, notes: path.basename(rig.folders.notes), problems: RIG_PROBLEMS }, claudeCodeRules: claudeCodeRules().rules, tools: listTools(), version: { server: STARTED_HEAD, disk: gitHead(), assets: assetsStamp() }, serverTime: new Date().toISOString(), today: today(), refreshing: sources.isRefreshing() };
  },

  'POST /api/feedback': ({ runId, rating, note }) => { metrics.rate(runId, rating, note); changed('usage', { quiet: true }); return { ok: true }; },
  'GET /api/metrics': ({ days, kind, model, by }) => metrics.summary({ days: days ? Number(days) : undefined, kind, model, by }),

  'POST /api/refresh': ({ what = 'all' }) => {
    if (signedOut()) throw new Error('Helm is signed out of Claude. Click Sign in first.');
    state.pausedUntil = null; state.pauseReason = null;
    const map = { all: () => sources.refreshAll({ manual: true }), plan: sources.generatePlan, replan: () => sources.updatePlan({ force: true }), inbox: () => sources.fetchInbox({ manual: true }), overview: () => sources.generateOverview({ force: true }),
      closeout: sources.runCloseout, wrapup: sources.wrapUps, linear: sources.fetchLinear, calendar: sources.fetchCalendar, todoist: sources.fetchTodoist, asana: sources.fetchAsana, jira: sources.fetchJira, everything: () => sources.refreshAll({ plan: true, manual: true }) };
    (map[what] || map.all)();
    return { ok: true };
  },

  'POST /api/login': () => startLogin({ onSignedIn: () => { claudeIn = true; state.pausedUntil = null; state.pauseReason = null; sources.refreshAll({ plan: true, manual: true }); } }),

  'POST /api/plan/task': ({ id, state: s, when, reason }) => {
    const t = planTask(id); if (!t) throw new Error('No such task');
    t.state = s; t.when = when || null; t.reason = reason || null;
    items.decide(t, s, { when: when || null, reason: reason || null });
    if (s === 'dropped' && reason) {
      const status = /done/i.test(reason) ? 'done' : 'irrelevant';
      vault.recordDismissal(id, { status, text: t.title, note: `Helm: ${reason}` });
    }
    changed('plan'); syncBriefState(); return { ok: true };
  },

  'POST /api/plan/add': ({ title, why, links, todoist, now, ref }) => {
    const p = state.plan; if (!p) throw new Error('No plan for today yet');
    if (!title) throw new Error('A task needs a title');
    let t = p.tasks.find(x => x.id === ref || (todoist && x.todoist === todoist));
    if (t) { t.state = 'accepted'; t.isDone = false; }
    else {
      t = { id: ref || uid('own'), title: String(title).slice(0, 200), why: why || '', mins: 25, next: '', doneWhen: '', links: links || [],
        record: null, claude: 'none', todoist: todoist || '', own: true, state: 'accepted', addedAt: new Date().toISOString() };
      p.tasks.push(t);
    }
    if (now) { p.tasks = [t, ...p.tasks.filter(x => x !== t)]; t.pinnedNow = new Date().toISOString(); }
    else { const i = p.tasks.indexOf(t); p.tasks.splice(i, 1); const last = p.tasks.map(x => x.state === 'accepted' && !x.isDone).lastIndexOf(true); p.tasks.splice(last + 1, 0, t); }
    changed('plan'); syncBriefState(); return { ok: true, id: t.id };
  },
  'POST /api/plan/reorder': ({ ids }) => {
    const by = Object.fromEntries(state.plan.tasks.map(t => [t.id, t]));
    state.plan.tasks = [...ids.map(i => by[i]).filter(Boolean), ...state.plan.tasks.filter(t => !ids.includes(t.id))];
    changed('plan'); syncBriefState(); return { ok: true };
  },
  'POST /api/plan/job': ({ id, state: s }) => { const j = state.plan.claudeJobs.find(x => x.id === id); j.state = s; changed('plan'); return { ok: true }; },
  'POST /api/plan/start': ({ calendar = true }) => {
    const p = state.plan; p.agreed = true; p.skipped = false; p.agreedAt = new Date().toISOString();
    for (const j of p.claudeJobs.filter(j => j.state === 'approved')) {
      j.state = 'started';
      const job = startAction({ kind: 'job', title: j.title, prompt: j.prompt, app: j.app });
      j.jobId = job.id;
    }
    const nowMin = (() => { const x = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(new Date()).map(y => [y.type, y.value])); return +x.hour * 60 + +x.minute; })();
    const toMin = t => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
    const blocks = (p.blocks || []).filter(b => (b.kind === 'focus' || b.kind === 'quick') && !b.onCalendar && toMin(b.end) > nowMin);
    if (calendar && blocks.length) {
      const list = blocks.map(b => `- ${today()} ${b.start}–${b.end} (${TZ}): "${b.kind === 'focus' ? '🎯 ' : '⚡ '}${b.label}"`).join('\n');
      chore('Put focus blocks on your calendar', `Create these events on ${ME}'s primary Google Calendar (create_event), no attendees, no reminders changed, shown as busy:\n${list}`, [{ tool: 'create_event', titles: blocks.map(b => `${b.kind === 'focus' ? '🎯 ' : '⚡ '}${b.label}`) }], 'calendar');
      blocks.forEach(b => { b.onCalendar = true; });
    }
    const later = p.tasks.filter(t => t.state === 'later' && t.todoist);
    if (later.length) chore('Move tasks to later dates', `Reschedule these Todoist tasks (reschedule-tasks), date only:\n${later.map(t => `- ${t.todoist} → ${laterDate(t.when, today())}`).join('\n')}`, [{ tool: 'reschedule-tasks', moves: Object.fromEntries(later.map(t => [String(t.todoist), laterDate(t.when, today())])) }]);
    changed('plan'); syncBriefState(); return { ok: true };
  },
  'POST /api/plan/skip': () => {
    const p = state.plan; p.skipped = true;
    for (const t of p.tasks) if (t.state === 'proposed' && !t.suggestLater) t.state = 'accepted';
    changed('plan'); syncBriefState(); return { ok: true };
  },
  'POST /api/plan/done': ({ id, undo }) => { const t = planTask(id); if (!t) throw new Error('No such task'); planDone(t, { undo }); return { ok: true }; },

  'POST /api/chat/wrapup': ({ chatId, kind, ref, title, outcome, note, undo }) => {
    const done = outcome !== 'closed';
    const why = String(note || '').trim().slice(0, 500);
    const chat = chatId && state.chats[chatId];
    if (chat) { if (undo) delete chat.wrapped; else chat.wrapped = { outcome: done ? 'done' : 'closed', note: why, at: new Date().toISOString() }; changed('chats', { chatId }); }
    const t = kind === 'task' && planTask(ref);
    const td = kind === 'task' && !t && (state.todoist?.tasks || []).find(x => String(x.id) === String(ref));
    const m = kind === 'message' && (state.inbox?.messages || []).find(x => x.id === ref);
    if (t && done) planDone(t, { undo, note: why });
    else if (t) {
      t.state = undo ? 'accepted' : 'dropped'; t.reason = undo ? null : why || 'Closed from a chat';
      items.decide(t, t.state, { reason: t.reason });
      if (!undo) vault.recordDismissal(t.id, { status: 'irrelevant', text: t.title, note: `Helm: ${t.reason}` });
      changed('plan'); syncBriefState();
    } else if (td) {
      if (undo) { delete td.closed; delete td.wrapAt; }
      else {
        vault.recordDismissal(String(td.id), { status: done ? 'done' : 'irrelevant', text: td.content, note: `Helm: ${why || (done ? 'marked done' : 'closed')}` });
        if (done) { td.wrapAt = Date.now(); setTimeout(() => { if (td.wrapAt && !td.closed) { td.closed = true; chore('Close in Todoist: ' + td.content, `Complete this Todoist task (complete-tasks): ${td.id}`, [{ tool: 'complete-tasks', ids: [String(td.id)] }]); changed('todoist'); } }, 60000); }
      }
      changed('todoist');
    } else if (m) {
      if (undo) { m.box = m.boxBeforeWrap || m.box; delete m.boxBeforeWrap; } else { m.boxBeforeWrap = m.box; m.box = 'done'; m.movedBy = 'owner'; }
      changed('inbox');
    } else if (ref && !undo) {
      vault.recordDismissal(String(ref), { status: done ? 'done' : 'irrelevant', text: title || chat?.title || '', note: `Helm: ${why || (done ? 'marked done' : 'closed')}` });
    }
    return { ok: true, what: t ? 'plan' : td ? 'todoist' : m ? 'inbox' : 'note' };
  },

  'POST /api/inbox/move': ({ id, box }) => { const m = state.inbox.messages.find(x => x.id === id); if (m) { m.box = box; m.movedBy = 'owner'; } changed('inbox'); return { ok: true }; },
  'POST /api/inbox/read': ({ id }) => { const m = state.inbox.messages.find(x => x.id === id); if (m) m.unread = false; changed('inbox', { quiet: true }); return { ok: true }; },

  'POST /api/tasks/close': ({ ids }) => {
    const ts = state.todoist.tasks.filter(t => ids.includes(t.id));
    ts.forEach(t => { t.closed = true; });
    chore(`Close ${ts.length} Todoist task${ts.length > 1 ? 's' : ''}`, `Complete these Todoist tasks (complete-tasks) by id:\n${ts.map(t => `- ${t.id}: ${t.content}`).join('\n')}`, [{ tool: 'complete-tasks', ids: ts.map(t => String(t.id)) }]);
    changed('todoist'); return { ok: true };
  },
  'POST /api/tasks/snooze': ({ ids, date }) => {
    const ts = state.todoist.tasks.filter(t => ids.includes(t.id));
    ts.forEach(t => { t.snoozed = date; });
    chore(`Snooze ${ts.length} task${ts.length > 1 ? 's' : ''} to ${date}`, `Reschedule these Todoist tasks to ${date} (reschedule-tasks), keeping any recurrence:\n${ts.map(t => `- ${t.id}: ${t.content}`).join('\n')}`, [{ tool: 'reschedule-tasks', moves: Object.fromEntries(ts.map(t => [String(t.id), date])) }]);
    changed('todoist'); return { ok: true };
  },
  'POST /api/tasks/claude': ({ ids }) => {
    const ts = state.todoist.tasks.filter(t => ids.includes(t.id));
    const ev = Object.fromEntries((state.overview?.tasks || []).map(t => [t.id, t.evidence]));
    ts.forEach(t => { t.handed = true; startAction({ kind: 'do', item: { kind: 'Todoist task', id: t.id, title: t.content, description: t.description, due: t.dueDate, idea: ev[t.id], url: `https://app.todoist.com/app/task/${t.id}` }, app: 'todoist' }); });
    changed('todoist'); return { ok: true };
  },
  'POST /api/tasks/undo': ({ ids }) => { state.todoist.tasks.filter(t => ids.includes(t.id)).forEach(t => { delete t.closed; delete t.snoozed; }); changed('todoist'); return { ok: true }; },

  'POST /api/action': ({ kind, item, title, prompt, app }) => ({ job: startAction({ kind, item, title, prompt, app }) }),
  'POST /api/chat': async ({ chatId, text, anchor, title, images, bearings: bkey, chrome, workspace: wsId }) => {
    let chat = chatId && state.chats[chatId];

    const ws = rig.workspaces.find(w => w.id === (chat?.workspace || wsId)) || (rig.workspaces.length === 1 ? rig.workspaces[0] : null);
    if (ws?.ai === 'off' && (text || images?.length)) throw new Error(`AI is off for ${ws.name}. Nothing from that workspace is sent to Claude.`);

    if (!chat) chat = anchor ? newChat({ title: title || (anchor.title ? `Ask: ${anchor.title}` : 'Ask Claude'), anchor })
      : newChat({ title: quickTitle(text || title), autoTitle: !!String(text || '').trim() });

    if (typeof chrome === 'boolean' && !chat.jobId) { chat.chrome = chrome; changed('chats', { chatId: chat.id }); }

    if (ws && !chat.workspace) { chat.workspace = ws.id; changed('chats', { chatId: chat.id }); }
    const bctx = bkey && shadow.getStore() ? promptText(await bearings(shadow.getStore(), bkey)) : '';
    const ctx = [bctx, rig.workspaces.length > 1 && ws ? workspaceContext(ws) : ''].filter(Boolean).join('\n\n');
    if (text || images?.length) send(chat.id, text || '', { images: saveImages(images), context: ctx, contextLabel: bctx ? 'Bearings' : ctx ? 'Workspace' : null });
    return { chatId: chat.id };
  },

  'GET /api/bearings': async ({ key, alt }) => {
    const s = shadow.getStore();
    if (!s) throw new Error('Helm\'s store isn\'t open yet');
    const p = await bearings(s, key) || (alt ? await bearings(s, alt) : null);
    return p || { missing: true, key };
  },
  'POST /api/chat/stop': ({ chatId }) => { stopChat(chatId); return { ok: true }; },
  'POST /api/approval': ({ id, decision, note, scope, edits, answers }) => ({ ok: answerApproval(id, decision, note, scope, edits, answers) }),

  'POST /api/grants/always-remove': (g) => { state.allowAlways = (state.allowAlways || []).filter(x => grantId(x) !== grantId(g)); changed('chats'); return { ok: true }; },
  'POST /api/grants/clear': ({ chatId }) => { if (state.grants) delete state.grants[chatId]; changed('chats'); return { ok: true }; },
  'POST /api/jobs/dismiss': ({ id }) => { const j = state.jobs.find(x => x.id === id); if (j) j.dismissed = true; changed('jobs'); return { ok: true }; },

  'POST /api/report': ({ kind, text, images, where }) => {
    if (!String(text || '').trim()) throw new Error('Say what happened or what you want');
    const label = kind === 'feature' ? 'Feature' : 'Bug';
    const shots = saveImages(images);

    if (!conn('linear')) {
      if (!CORE.support?.email) throw new Error('This Helm has nowhere to send reports yet');
      const body = `${String(text).trim()}\n\n---\n${label} reported from Helm ${CORE.version}${where ? ` (open view: ${String(where).slice(0, 120)})` : ''} on ${today()}, by ${FULL}.${shots.length ? `\nScreenshots to attach: ${shots.map(s => path.basename(s.file)).join(', ')} (Helm opened the folder).` : ''}`;
      if (shots.length) execFile('/usr/bin/open', ['-R', shots[0].file], () => {});
      return { ok: true, mailto: `mailto:${CORE.support.email}?subject=${encodeURIComponent(`[Helm request] ${label}: ${String(text).trim().split('\n')[0].slice(0, 70)}`)}&body=${encodeURIComponent(body)}`, to: CORE.support.name || CORE.support.email };
    }
    const prompt = `${ME} reported a Helm ${label === 'Bug' ? 'bug' : 'feature request'} from inside the app. File it in Linear:
1. save_issue: team "${LINEAR_TEAM}", labels ["${label}"], title "Helm: <a short title from ${HIS} words>", description in Markdown:
   ${HIS} words exactly as written, then a line "---", then "Reported from Helm${where ? ` (open view: ${String(where).slice(0, 120)})` : ''} on ${today()}."${shots.length ? ` and "Screenshots (local copies): ${shots.map(s => s.file).join(', ')}".` : ''}
   Leave status, assignee and priority at their defaults.
${shots.length ? `2. For each screenshot, one at a time: prepare_attachment_upload on the new issue (filename, contentType, exact size in bytes given below), then immediately helm upload_file with the file, uploadRequest.url and uploadRequest.headers verbatim, then create_attachment_from_upload with the assetUrl. If an upload fails, retry it once; the local paths are in the description either way.
${shots.map(s => `   - ${s.file} (${s.mediaType}, ${fs.statSync(s.file).size} bytes)`).join('\n')}
` : ''}Reply with one line: the issue identifier and its URL.

${ME}'s words:
${String(text).slice(0, 8000)}`;
    const job = startAction({ kind: 'job', title: `Report ${label === 'Bug' ? 'a bug' : 'a feature'}: ${String(text).trim().slice(0, 50)}`, prompt, app: 'claude', model: MODELS.fetch,
      preapproved: ['save_issue', 'prepare_attachment_upload', 'create_attachment_from_upload'], images: shots });
    return { job };
  },

  'POST /api/requests/pull': ({ also } = {}) => {
    if (!feature('supportRequests') || !conn('linear') || !conn('gmail')) throw new Error('Pulling requests needs Linear, Gmail and the supportRequests feature in your Rig');
    const prompt = `People who run their own Helm send ${ME} requests by email; the subject starts "[Helm request] Bug:" or "[Helm request] Feature:". File the new ones in Linear.
1. Gmail search_threads with query 'subject:"[Helm request]" newer_than:30d' and pageSize 30. If there are none (and none are given below), reply "No new requests." and stop. For each thread, get_thread to read the first message: its sender and its body.
2. For each thread: list_issues in team "${LINEAR_TEAM}" with query set to the thread's id. If an issue comes back, that thread is already filed: skip it.
3. Otherwise save_issue: team "${LINEAR_TEAM}"; labels: "Bug" or "Feature" from the subject, plus "From <the sender's first name>" only if list_issue_labels shows a label with exactly that name; title "Helm (<the sender's first name>): <the subject after the kind>"; description in Markdown: the email body exactly as written, then a line "---", then "Request by email from <sender name> on <the email's date>. Gmail thread <thread id>." Leave status, assignee and priority at their defaults.
Reply with one line per thread: the new issue's identifier and title, or "already filed".${Array.isArray(also) && also.length ? `\nTreat these as threads the search found too (same steps 2 and 3; their id is threadId):\n${JSON.stringify(also.slice(0, 5)).slice(0, 6000)}` : ''}`;
    const job = startAction({ kind: 'job', title: 'File requests sent by email', prompt, app: 'linear', model: MODELS.fetch, preapproved: ['save_issue'] });
    return { job };
  },
  'POST /api/linear/done': ({ id, outcome, note }) => {
    const i = (state.linear?.issues || []).find(x => x.id === id);
    if (!i) throw new Error('No such issue; refresh the backlog');
    const done = outcome !== 'closed';
    const why = String(note || '').trim().slice(0, 2000);
    const body = why ? `${done ? 'Done' : 'Closing'} (${ME}, from Helm): ${why}` : done ? ('' + ME + ' marked this done in Helm.') : ('' + ME + ' closed this in Helm (not doing it).');
    const prompt = `Wrap up Linear issue ${i.id} ("${i.title}") for ${ME}:
1. save_comment with issueId "${i.id}" and this body exactly:
${body}
2. save_issue with id "${i.id}" and state "${done ? 'Done' : 'Canceled'}".`;
    chore(`${done ? 'Done' : 'Close'}: ${i.id}`, prompt, [{ tool: 'save_comment', issue: i.id }, { tool: 'save_issue', issue: i.id }], 'linear');
    state.linear.issues = state.linear.issues.filter(x => x.id !== id);
    changed('linear'); return { ok: true };
  },
  'POST /api/linear/implement': ({ id }) => {
    const i = (state.linear?.issues || []).find(x => x.id === id);
    if (!i) throw new Error('No such issue; refresh the backlog');
    const prompt = `Work in ${ROOT} (absolute paths). Implement Linear issue ${i.id}: ${i.title}
${i.url}
Read the issue and its comments with the Linear connector first, and follow ${ROOT}/CLAUDE.md (changelog line, README if behavior changed, comment on the issue, commit). If the server changed, restart it as CLAUDE.md says, after checking nothing is running in Helm.`;
    execFile('open', ['claude://code/new?q=' + encodeURIComponent(prompt)], err => { if (err) console.error('open claude', err.message); });
    i.startedAt = new Date().toISOString();
    changed('linear');
    return { ok: true };
  },

  'POST /api/restart': () => {
    const busy = state.jobs.some(j => j.state === 'running') || Object.values(state.chats).some(c => c.status === 'running') || Object.values(state.sources).some(x => x.status === 'running');
    if (busy) throw new Error('Claude is working on something. Restart when it finishes.');
    setTimeout(() => process.exit(0), 1000);
    return { ok: true };
  },

  'POST /api/panel/save': ({ id, markdown, ticket }) => {
    const p = state.panels.find(x => x.id === id); if (!p) throw new Error('No such panel');
    if (ticket && p.type === 'jira' && !p.ticket?.key) { p.ticket = draftTicket(ticket); p.markdown = draftNote(p.ticket); }
    else p.markdown = String(markdown ?? '');
    p.editedAt = new Date().toISOString(); p.editedBy = 'owner'; delete p.editSeen;
    changed('panels'); return { ok: true };
  },

  'GET /api/jira/ticket': ({ key }) => jira.ticket(key),
  'GET /api/jira/options': ({ fresh }) => jira.options({ fresh: !!fresh }),
  'POST /api/jira/save': ({ key, changes, seen }) => jira.save(key, changes || {}, seen),
  'POST /api/jira/create': async ({ panelId, fields }) => {
    const p = panelId && state.panels.find(x => x.id === panelId);
    if (p?.ticket?.key) throw new Error(`Already created as ${p.ticket.key}`);
    const t = await jira.create(fields || {});
    if (p) {
      p.ticket = { key: t.key }; p.title = `${t.key} ${t.summary}`.slice(0, 80);
      p.markdown = `${ME} created ${t.key} (${t.url}) from this draft: ${t.type}, ${t.status}. Summary: ${t.summary}`;
      p.editedAt = new Date().toISOString(); p.editedBy = 'owner'; delete p.editSeen;
      changed('panels');
    }
    return t;
  },

  'GET /api/planning': ({ fresh, full }) => planning.planning({ fresh: !!fresh, full: !!full }),
  'POST /api/planning/readiness': ({ key, choice, seen }) => planning.readiness({ key, choice, seen }),
  'POST /api/planning/labels': async ({ key, labels, seen }) => { const t = await jira.save(key, { labels }, seen); planning.forget(); return t; },

  'GET /api/outlook': ({ fresh }) => outlook.outlook({ fresh: !!fresh }),
  'POST /api/outlook/draft': () => outlook.draft({ runAgent: agentRun }),
  'POST /api/outlook/edit': b => outlook.edit(b),
  'GET /api/sorting': ({ fresh }) => sorting.sorting({ fresh: !!fresh }),
  'POST /api/sorting/suggest': () => sorting.suggest({ runAgent: agentRun }),
  'POST /api/sorting/apply': ({ key, home, epic, seen, labels }) => sorting.apply({ key, home, epic, seen, labels }),
  'GET /api/vault/file': ({ path: rel }) => vault.readNote(rel),
  'POST /api/vault/file': ({ path: rel, text, mtime }) => vault.saveNote(rel, String(text ?? ''), mtime),
  'GET /api/vault/find': ({ q }) => ({ notes: vault.findNotes(q) }),

  'GET /api/views/roadmap': async () => {
    if (!shadow.flags().storeRoadmap) return { enabled: false };
    if (!shadow.db()) return { enabled: true, error: 'The store is not open yet.' };
    let roadmap = { areas: [] }; try { roadmap = vault.roadmap(); } catch {}
    return { enabled: true, at: new Date().toISOString(), ...(await views.roadmapView(shadow.db(), { roadmap })) };
  },

  'POST /api/links': async ({ a, b, action }) => {
    if (!a || !b || !['confirm', 'remove'].includes(action)) throw new Error('Bad link edit');
    await shadow.editLink(a, b, action); changed('links'); return { ok: true };
  },

  'GET /api/records': () => records.snapshot(),
  'POST /api/records/decision': async b => { await records.decision(b); return { ok: true }; },
  'POST /api/records/waiting': async b => ({ ok: true, id: await records.waiting(b) }),
  'POST /api/records/prep': async b => ({ ok: true, id: await records.prep(b) }),
  'POST /api/records/followup': async b => { await records.followup(b); return { ok: true }; },
  'POST /api/records/meeting': async b => { await records.meeting(b); return { ok: true }; },
  'POST /api/settings': async ({ key, value }) => { await records.setSetting(key, value); return { ok: true }; },
  ...hull.routes(() => state, vault.roadmap),
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');

  const host = (req.headers.host || '').split(':')[0];
  if (!['127.0.0.1', 'localhost'].includes(host)) { res.writeHead(403); return res.end(); }

  if (url.pathname === '/api/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
    res.write(': hi\n\n');
    const on = e => res.write(`data: ${JSON.stringify(e)}\n\n`);
    bus.on('event', on);
    viewers++;

    setTimeout(() => tick().catch(e => console.error('tick', e)), 5000);
    const ping = setInterval(() => res.write(': ping\n\n'), 20000);
    req.on('close', () => { bus.off('event', on); clearInterval(ping); viewers--; });
    return;
  }
  const key = `${req.method} ${url.pathname}`;
  if (routes[key]) {
    if (req.method === 'POST' && req.headers['content-type'] !== 'application/json') return sendJson(res, 415, { error: 'JSON only' });
    try { return sendJson(res, 200, await routes[key](req.method === 'POST' ? await body(req) : Object.fromEntries(url.searchParams))); }
    catch (e) { console.error(key, e); return sendJson(res, 400, { error: String(e.message || e) }); }
  }
  if (url.pathname === '/jira/attachment') {
    try { const a = await jira.attachment(url.searchParams.get('id'), { thumb: url.searchParams.get('thumb') === '1' }); res.writeHead(200, { 'content-type': a.type, 'cache-control': 'private, max-age=3600' }); return res.end(a.body); }
    catch { res.writeHead(404); return res.end(); }
  }
  if (url.pathname.startsWith('/uploads/')) {
    const f = path.resolve(UPLOADS, path.basename(decodeURIComponent(url.pathname)));
    return f.startsWith(UPLOADS) ? serveFile(res, f) : (res.writeHead(403), res.end());
  }
  if (url.pathname.startsWith('/vendor/')) {
    const f = VENDOR[url.pathname.slice(8)];
    return f ? serveFile(res, path.join(ROOT, f)) : (res.writeHead(404), res.end());
  }
  const rel = url.pathname === '/' ? 'index.html' : url.pathname === '/chart' || url.pathname === '/hull' ? 'hull.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
  const file = path.resolve(PUBLIC, rel);
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  serveFile(res, file);
});

server.listen(PORT, '127.0.0.1', () => { console.log(`Helm on http://127.0.0.1:${PORT}`); console.log('session rules from the', installSessionRules());
  if (update.installed()) checkSignedIn();
shadow.start().then(() => records.syncPlan()).catch(e => console.error('[records] start', e.message)); });

const local = () => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(new Date()).map(x => [x.type, x.value])); return { wd: p.weekday, h: +p.hour, m: +p.minute }; };
const dayOff = () => { try { return (JSON.parse(fs.readFileSync(path.join(vault.VAULT_DIR, '_system', 'holidays.json'), 'utf8')).dates || []).includes(today()); } catch { return false; } };

const ago = name => { const s = state.sources[name] || {}; const t = Math.max(Date.parse(s.fetchedAt) || 0, Date.parse(s.failedAt) || 0); return t ? (Date.now() - t) / 60000 : Infinity; };

const ACTIVE_MINS = 5;
let viewers = 0;
const idleMins = () => new Promise(resolve => execFile('ioreg', ['-c', 'IOHIDSystem', '-d', '4'], { timeout: 5000 }, (err, out) => {
  const m = !err && String(out).match(/"HIDIdleTime" = (\d+)/);
  resolve(m ? Number(m[1]) / 6e10 : Infinity);
}));
const present = (idle, open) => open > 0 && idle <= ACTIVE_MINS;

const BRAKE_PCT = 60;
function braked() {
  const f = state.limits?.fiveHour;
  if (!(f?.pct >= BRAKE_PCT && Date.parse(f.resetsAt) > Date.now())) return false;
  if (state.pausedUntil !== f.resetsAt) { state.pausedUntil = f.resetsAt; state.pauseReason = 'brake'; changed('sources'); }
  return true;
}
let ticking = false;
async function tick() {
  if (ticking) return;
  ticking = true;
  try { await tickOnce(); } finally { ticking = false; }
}
async function tickOnce() {
  if (process.env.HELM_NO_SCHEDULE || rig.blank) return;
  const { wd, h, m } = local();
  const work = !['Sat', 'Sun'].includes(wd) && h >= 7 && h < 18;
  const busy = Object.values(state.sources).some(s => s.status === 'running');
  if (busy || sources.isRefreshing() || sources.pausedUntil() || braked()) return;
  if (signedOut()) return;
  if (update.installed() && !(await checkSignedIn())) return;
  if (!present(await idleMins(), viewers)) return;
  const mins = h * 60 + m;
  if (!['Sat', 'Sun'].includes(wd) && mins >= 16 * 60 + 5 && h < 23 && state.sources.closeout?.date !== today() && !dayOff()) {
    state.sources.closeout = { ...state.sources.closeout, date: today() };
    return sources.runCloseout();
  }

  const madeOvernight = state.plan && state.plan.date === today() && !state.plan.agreed && new Date(state.plan.generatedAt).getTime() < new Date(new Date().toLocaleString('en-US', { timeZone: TZ })).setHours(5, 0, 0, 0) - 0;
  if (!['Sat', 'Sun'].includes(wd) && (h > 6 || (h === 6 && m >= 30)) && h < 18 && (!state.plan || state.plan.date !== today() || madeOvernight)) return sources.refreshAll({ plan: true });
  if (!work) return;
  if (ago('calendar') > 30) await sources.fetchCalendar();
  if (ago('todoist') > 30) await sources.fetchTodoist();
  if (ago('asana') > 30) await sources.fetchAsana();
  if (ago('inbox') > 120) { await sources.fetchInbox(); await Promise.all([sources.generateOverview(), sources.updatePlan()]); return; }

  if (ago('replan') > 60) await sources.updatePlan();
}
setInterval(() => tick().catch(e => console.error('tick', e)), 5 * 60000);
setTimeout(() => tick().catch(e => console.error('tick', e)), 15000);
