const $ = id => document.getElementById(id), U = UI, esc = U.esc;
const qs = new URLSearchParams(location.search), PREVIEW = qs.get('date');
const store = { get: (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };

let ALL = null;
function applyWorkspace() { if (!S?.rig || S.rig.workspaces.length < 2) return;
  ALL ||= { messages: S.inbox?.messages, events: S.calendar?.events, tasks: S.todoist?.tasks };
  const cur = wsNow()?.id, first = S.rig.workspaces[0].id, of = kind => S.rig.connections.find(c => c.kind === kind && S.rig.workspaces.find(w => w.id === c.workspace)?.ai !== 'off')?.workspace || first;
  const keep = (list, ws) => (!cur || !list ? list : list.filter(x => ws(x) === cur));
  if (S.inbox) S.inbox.messages = keep(ALL.messages, m => m.workspace || of(m.src === 'calendar' ? 'calendar' : m.src));
  if (S.calendar) S.calendar.events = keep(ALL.events, e => e.workspace || of('calendar'));
  if (S.todoist) S.todoist.tasks = keep(ALL.tasks, () => of('todoist')); }
let S = null, R = { ready: false, decisions: [], waiting: [], meetings: {}, settings: {} }, REG = [];
const ui = { ws: store.get('helm.next.ws', ''), tab: store.get('helm.next.tab', 'focus'), mods: store.get('helm.next.focus', ['now', 'next', 'tasks', 'roadmap', 'waiting']), doneOpen: false, deck: store.get('helm.next.deck', 'today'), page: store.get('helm.next.page', 'today'), open: { stale: false, later: false, handled: false }, box: 'reply', view: store.get('helm.next.view', 'cards'), adding: false, rm: store.get('helm.next.rm', 'overview') };

const H = fn => { REG.push(fn); return `data-h="${REG.length - 1}"`; };
const write = fn => (PREVIEW ? 'hidden' : H(fn));
const NONE = 'hidden';
const link = href => (/^https?:\/\//i.test(href || '') ? H(() => window.open(href, '_blank', 'noopener')) : NONE);
document.addEventListener('click', e => {
  const el = e.target.closest('[data-h]');
  if (!el || !el.closest('.ui-menu')) closeMenu();
  if (el) { const fn = REG[+el.dataset.h]; if (fn) { e.preventDefault(); fn(e, el); } }
});
document.addEventListener('keydown', e => {
  const el = e.target.closest?.('input[data-enter]'); if (!el) return;
  if (e.key === 'Enter' && el.value.trim()) { e.preventDefault(); REG[+el.dataset.enter]?.(el.value.trim()); } else if (e.key === 'Escape') { ui.addPrep = null; render(); }
});
const onEnter = fn => { REG.push(fn); return `data-enter="${REG.length - 1}"`; };

const onBlur = fn => { REG.push(fn); return `data-blur="${REG.length - 1}"`; };
let held = false;
const holding = () => !!dragging || !!document.activeElement?.matches?.('#deck [data-keep]');
document.addEventListener('focusout', e => { const el = e.target; if (!el.matches?.('[data-keep]')) return;
  if (el.dataset.blur && el.value !== el.defaultValue) REG[+el.dataset.blur]?.(el.value.trim(), el);
  setTimeout(() => { if (held && !holding()) render(); }, 0); });
document.addEventListener('keydown', e => { const el = e.target; if (!el.matches?.('.ui-inline')) return;
  if (e.key === 'Enter' && !e.shiftKey && el.hasAttribute('data-single')) { e.preventDefault(); el.blur(); } else if (e.key === 'Escape') { el.value = el.defaultValue; el.blur(); } });

const DROP = {};
let dragging = null;
const drag = (group, id) => (PREVIEW ? '' : `draggable="true" data-drag="${esc(group)}" data-id="${esc(id)}"`);
const clearDrop = () => document.querySelectorAll('.ui-drop-before,.ui-drop-after').forEach(n => n.classList.remove('ui-drop-before', 'ui-drop-after'));
document.addEventListener('dragstart', e => { const el = e.target.closest?.('[data-drag]'); if (!el) return;
  dragging = { group: el.dataset.drag, id: el.dataset.id }; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', el.dataset.id); setTimeout(() => el.classList.add('ui-dragging'), 0); });
document.addEventListener('dragover', e => { if (!dragging) return; const el = e.target.closest?.(`[data-drag="${dragging.group}"]`); if (!el) return;
  e.preventDefault(); clearDrop(); if (el.dataset.id === dragging.id) return; const r = el.getBoundingClientRect(); el.classList.add(e.clientY < r.top + r.height / 2 ? 'ui-drop-before' : 'ui-drop-after'); });
document.addEventListener('drop', e => { if (!dragging) return; const g = dragging, el = e.target.closest?.(`[data-drag="${g.group}"]`); if (!el || el.dataset.id === g.id) return;
  e.preventDefault(); const after = el.classList.contains('ui-drop-after'), ids = [...document.querySelectorAll(`[data-drag="${g.group}"]`)].map(n => n.dataset.id).filter(x => x !== g.id);
  ids.splice(ids.indexOf(el.dataset.id) + (after ? 1 : 0), 0, g.id); dragging = null; DROP[g.group]?.(ids); });
document.addEventListener('dragend', () => { dragging = null; clearDrop(); document.querySelectorAll('.ui-dragging').forEach(n => n.classList.remove('ui-dragging')); if (held) render(); });
DROP.mod = ids => { ui.mods = ids.filter(id => MODULES[id]); saveLayout(); render(); };
DROP.task = ids => { const p = plan(); if (!p) return; const by = Object.fromEntries(p.tasks.map(t => [t.id, t])); p.tasks = [...ids.map(i => by[i]).filter(Boolean), ...p.tasks.filter(t => !ids.includes(t.id))]; render(); api('/api/plan/reorder', { ids }); };
async function api(path, body) {
  const r = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { toast(j.error || 'Something went wrong'); throw new Error(j.error); }
  return j;
}
const hm = s => { const [h, m] = String(s || '0:0').split(':').map(Number); return h * 60 + (m || 0); };
const fmt = m => { let h = Math.floor(m / 60), mm = m % 60; const ap = h >= 12 ? 'pm' : 'am'; h = h % 12 || 12; return h + ':' + String(mm).padStart(2, '0') + ap; };
const short = m => fmt(m).replace(/(am|pm)$/, '');
const nowMin = () => (PREVIEW && qs.get('now') ? hm(qs.get('now')) : new Date().getHours() * 60 + new Date().getMinutes());
const day = () => PREVIEW || S.today;
const plan = () => (S.plan && S.plan.date === day() ? S.plan : null);
const niceDay = d => new Date(d + 'T12:00').toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
const clock = iso => (iso ? new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).replace(' ', '').toLowerCase() : '');
const SRC = { gmail: 'Gmail', slack: 'Slack', jira: 'Jira', granola: 'Granola', hubspot: 'HubSpot', calendar: 'Calendar', docs: 'Docs', todoist: 'Todoist', asana: 'Asana' };

const setDeck = d => { ui.deck = d; store.set('helm.next.deck', d); if (!d.startsWith('chat:')) { ui.page = d; store.set('helm.next.page', d); } render(); $('deck').scrollTop = 0; };
const accepted = () => plan().tasks.filter(t => t.state === 'accepted');
const blockOf = t => plan().blocks.find(b => b.ref === t.id);

function closeMenu() { $('layer').querySelectorAll('.ui-menu').forEach(n => n.remove()); }
function openMenu(ev, el, title, items) {
  closeMenu(); ev.stopPropagation();
  const r = el.getBoundingClientRect(), d = document.createElement('div');
  d.innerHTML = U.menu({ title, items: items.map(i => ({ ...i, attrs: H(() => { closeMenu(); i.run(); }) })) });
  const m = d.firstChild; $('layer').appendChild(m); lucide.createIcons();
  m.style.top = Math.min(r.bottom + 4, innerHeight - m.offsetHeight - 8) + 'px'; m.style.left = Math.min(r.left, innerWidth - m.offsetWidth - 8) + 'px';
}
let toastT;
function toast(text, undo) {
  clearTimeout(toastT); $('layer').querySelectorAll('.ui-toast').forEach(n => n.remove());
  const d = document.createElement('div');
  d.innerHTML = U.toast({ text, action: undo ? U.button({ label: 'Undo', kind: 'soft', attrs: H(() => { d.firstChild?.remove(); undo(); }) }) : '' });
  $('layer').appendChild(d.firstChild); toastT = setTimeout(() => $('layer').querySelectorAll('.ui-toast').forEach(n => n.remove()), 6000);
}

let MREG = [];
function openModal(build) { MREG = []; $('modal').innerHTML = build(fn => { MREG.push(fn); return `data-m="${MREG.length - 1}"`; }); lucide.createIcons(); }
function closeModal() { $('modal').innerHTML = ''; MREG = []; }
document.addEventListener('click', e => { const el = e.target.closest('[data-m]'); if (el) { e.preventDefault(); MREG[+el.dataset.m]?.(e, el); } else if (e.target.classList?.contains('ui-scrim')) closeModal(); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('modal').innerHTML) return closeModal();
  if (e.key === 'Escape' && drawerOpen() && !e.target.closest?.('.ui-inline')) return drawerEsc();
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && e.target.closest?.('.ui-modal')) return $('modal').querySelector('.ui-btn.primary')?.click();
  if (e.key === 'k' && (e.metaKey || e.ctrlKey) && !PREVIEW) { e.preventDefault(); newChat(); }
});
async function taskDone(t, undo) {
  t.isDone = !undo; render();
  await api('/api/plan/done', { id: t.id, undo: !!undo });
  if (!undo) toast('Done: ' + t.title, () => taskDone(t, true));
}
function snoozeMenu(ev, el, t) {
  openMenu(ev, el, 'Move to', ['Tomorrow', 'Friday', 'Next week'].map(w => ({ label: w, icon: 'calendar-clock', run: async () => {
    t.state = 'later'; render(); await api('/api/plan/task', { id: t.id, state: 'later', when: w });
    toast(`Moved to ${w.toLowerCase()}: ${t.title}`, async () => { t.state = 'accepted'; render(); await api('/api/plan/task', { id: t.id, state: 'accepted' }); });
  } })));
}
async function seen(l) { const m = S.inbox.messages.find(x => x.id === l.id); if (m) m.box = 'done'; l.gone = true; render(); await api('/api/inbox/move', { id: l.id, box: 'done' }); }

const MODULES = {
  now: { title: 'Now', src: { label: 'Plan' }, empty: () => (plan() ? ['Done for today', 'No blocks left and no open tasks.'] : ['No plan for today yet', 'This shows what you are on once today is planned.']), get() {
    const p = plan(); if (!p) return null; const n = nowMin(), b = p.blocks.find(x => hm(x.start) <= n && n < hm(x.end));
    if (!b) {
      const nb = p.blocks.find(x => hm(x.start) > n), t = accepted().find(x => !x.isDone); if (!nb && !t) return null;
      return { body: `<b>${nb ? 'Free until ' + fmt(hm(nb.start)) : 'Nothing else scheduled today'}</b>` + (t ? U.rows([U.row({ lead: U.icon('target', 'sm'), text: t.title, sub: 'Your next open task', actions: PREVIEW ? '' : U.iconButton({ icon: 'chevron-right', label: 'Open', attrs: H(() => askAbout('task', t)) }) })], true) +
        `<div style="display:flex;gap:var(--ui-2);flex-wrap:wrap;align-items:center">${PREVIEW ? '' : timerBtn(t)}${U.button({ label: 'Done', icon: 'check', kind: 'soft', attrs: write(() => taskDone(t)) })}</div>` : '') }; }
    const t = b.kind === 'focus' && p.tasks.find(x => x.id === b.ref), left = hm(b.end) - n;
    return { body: `<b>${esc(b.label)}</b><div style="display:flex;gap:var(--ui-2);align-items:center">${U.time(`${short(hm(b.start))} to ${short(hm(b.end))}`)}${U.chip({ label: `${left} min left`, tone: 'accent' })}</div>` +
      U.progress(100 * (n - hm(b.start)) / (hm(b.end) - hm(b.start))) +
      (t && !t.isDone ? `<div style="display:flex;gap:var(--ui-2);flex-wrap:wrap;align-items:center">${PREVIEW ? '' : timerBtn(t)}${U.button({ label: 'Done', icon: 'check', kind: 'soft', attrs: write(() => taskDone(t)) })}${U.button({ label: 'Snooze', icon: 'alarm-clock', kind: 'ghost', attrs: write((e, el) => snoozeMenu(e, el, t)) })}</div>` : '') };
  } },
  next: { title: 'Up next', src: { app: 'calendar', label: 'Calendar · Plan' }, empty: () => ['Nothing coming up', 'No more blocks today and nothing on the calendar ahead.'], get() {
    const p = plan(), n = nowMin(), up = p ? p.blocks.filter(b => hm(b.start) > n).slice(0, 3) : [];
    if (!up.length) {
      const ev = (S.calendar?.events || []).filter(e => !e.declined && !e.allDay && (e.start.slice(0, 10) > day() || (!p && e.start.slice(0, 10) === day() && new Date(e.start) > new Date()))).sort((a, b) => a.start.localeCompare(b.start)); if (!ev.length) return null;
      const d = ev[0].start.slice(0, 10), list = ev.filter(e => e.start.slice(0, 10) === d).slice(0, 4);
      return { count: d === day() ? 'Today' : d === dayPlus(1) ? 'Tomorrow' : new Date(d + 'T12:00').toLocaleDateString([], { weekday: 'long' }), body: U.rows(list.map(e => U.row({ lead: U.time(clock(e.start)), text: e.title, sub: e.who || '' })), true) }; }
    return { count: up.length, body: U.rows(up.map(b => { const m = b.kind === 'meet' && meetingRecord(b);
      return U.row({ lead: U.time(short(hm(b.start))), text: b.label, meta: m && m.prep.length ? U.chip({ label: `Prep ${m.prep.filter(x => x.done).length} of ${m.prep.length}`, tone: m.prep.every(x => x.done) ? 'good' : 'warn' }) : '' }); }), true) };
  } },
  tasks: { title: "Today's tasks", src: { app: 'todoist', label: 'Plan' }, empty: () => (plan() ? ['No tasks in today\'s plan', 'Add one from Today, or accept the proposed ones.'] : ['No plan for today yet', 'Tasks show here once today is planned.']), get() {
    const p = plan(); if (!p) return null; const ts = accepted(); if (!ts.length) return null;
    return { count: `${ts.filter(t => t.isDone).length} of ${ts.length}`, body: U.rows(ts.map(t =>
      U.row({ attrs: drag('task', t.id), lead: U.check({ checked: t.isDone, attrs: write(() => taskDone(t, t.isDone)) }), text: t.title, done: t.isDone, actions: PREVIEW ? '' : U.iconButton({ icon: 'chevron-right', label: 'Open', attrs: H(() => askAbout('task', t)) }) })), true) };
  } },
  roadmap: { title: 'Roadmap: Now', src: { label: 'Roadmap' }, get() {
    const now = S.overview?.now || []; if (!now.length) return null;
    return { count: now.length, body: U.rows(now.map(a => U.row({ lead: U.dot({ green: 'good', amber: 'warn', red: 'bad' }[a.health?.level] || ''), text: a.title, meta: U.source({ label: `${a.tasks || 0} tasks` }) })), true) };
  } },
  waiting: { title: 'Waiting on', src: { label: 'Helm' }, get() {
    const w = R.waiting.filter(x => !x.closed); if (!w.length) return null;
    return { count: w.length, body: U.rows(w.slice(0, 6).map(x => U.row({ text: { html: `${x.who ? `<b>${esc(x.who)}</b> ` : ''}<span style="color:var(--ui-text-2)">${esc(x.text)}</span>` }, sub: x.sub,
      actions: U.iconButton({ icon: 'check', label: 'Got it, stop waiting', attrs: write(async () => { x.closed = true; render(); await rec('waiting', { id: x.id, op: 'close' });
        toast('No longer waiting on ' + (x.who || 'this'), async () => { await rec('waiting', { id: x.id, op: 'reopen' }); load(); }); }) }) })), true) };
  } },
  look: { title: 'Needs a look', src: { label: 'Inbox' }, get() {
    const l = looks(); if (!l.length) return null;
    return { count: l.length, body: U.rows(l.slice(0, 4).map(x => U.row({ lead: U.dot(), text: { html: `<b>${esc(x.who)}</b> <span style="color:var(--ui-text-2)">${esc(x.text)}</span>` } })), true) };
  } },
  week: { title: 'Rest of the week', src: { app: 'calendar', label: 'Calendar · Todoist' }, get() {
    const w = plan()?.weekAhead || []; if (!w.length) return null;
    return { count: w.length, body: U.rows(w.map(x => U.row({ text: x.text, sub: x.day })), true) };
  } },
};
function moduleHtml(id, fixed) {
  const M = MODULES[id]; if (!M) return '';
  const d = M.get(), i = ui.mods.indexOf(id);
  const move = to => { ui.mods.splice(i, 1); if (to != null) ui.mods.splice(to, 0, id); saveLayout(); render(); };
  return U.module({ title: M.title, count: d?.count, src: M.src, gripAttrs: fixed ? NONE : '', attrs: fixed ? '' : drag('mod', id),
    body: d ? d.body : U.empty({ icon: 'circle-dashed', title: M.empty?.()[0] || 'Nothing here', text: M.empty?.()[1] || 'This fills in when there is data for it.' }),
    menuAttrs: fixed ? NONE : H((e, el) => openMenu(e, el, M.title, [
      ...(i > 0 ? [{ label: 'Move up', icon: 'arrow-up', run: () => move(i - 1) }] : []),
      ...(i < ui.mods.length - 1 ? [{ label: 'Move down', icon: 'arrow-down', run: () => move(i + 1) }] : []),
      { label: 'Remove from Focus', icon: 'x', run: () => move(null) }])) });
}
const listModule = (title, src, count, rowsHtml) => U.module({ title, count, src, gripAttrs: NONE, menuAttrs: NONE, body: rowsHtml.length ? U.rows(rowsHtml, true) : U.empty({ icon: 'circle-dashed', title: 'Nothing here', text: 'Nothing to show right now.' }) });

const TABS = [['focus', 'target', 'Focus'], ['schedule', 'calendar', 'Schedule'], ['tasks', 'list-checks', 'Tasks'], ['roadmap', 'map', 'Roadmap'], ['inbox', 'inbox', 'Inbox'], ['chats', 'message-circle', 'Chats']];
function panelModules() {
  const p = plan(), todo = Object.fromEntries((S.todoist?.tasks || []).map(t => [t.id, t]));
  if (ui.tab === 'focus') return ui.mods.map(id => moduleHtml(id));
  if (ui.tab === 'chats') return chatModules();
  if (ui.tab === 'schedule') return [
    listModule('Today', { app: 'calendar', label: 'Calendar · Plan' }, p?.blocks.length, (p?.blocks || []).map(b => U.row({ lead: U.time(short(hm(b.start))), text: b.label, done: hm(b.end) <= nowMin() }))),
    moduleHtml('week', true)];
  if (ui.tab === 'tasks') { const g = k => (S.overview?.tasks || []).filter(t => t.group === k).map(t => todo[t.id]).filter(Boolean);
    return [['today', 'Today'], ['overdue', 'Overdue'], ['week', 'This week']].map(([k, n]) => listModule(n, { app: 'todoist', label: 'Todoist' }, g(k).length, g(k).filter(t => !t.closed && !t.snoozed).slice(0, 8).map(t => U.row({ lead: U.check({ label: 'Complete in Todoist', attrs: write(() => closeTasks([t])) }), text: t.content,
      meta: t.dueDate ? U.chip({ label: shortDate(t.dueDate), tone: t.dueDate < S.today ? 'bad' : t.dueDate === S.today ? 'accent' : 'neutral' }) : '' })))); }
  if (ui.tab === 'roadmap') return [moduleHtml('roadmap', true), listModule('Next', { label: 'Roadmap' }, (S.overview?.next || []).length, (S.overview?.next || []).map(a => U.row({ text: a.title, sub: a.note })))];
  const box = b => (S.inbox?.messages || []).filter(m => m.box === b);
  return [['reply', 'Needs a reply'], ['know', 'To know']].map(([b, n]) => listModule(n, { label: 'Inbox' }, box(b).length, box(b).slice(0, 6).map(m => U.row({ text: m.who, sub: m.subj, meta: U.source({ app: m.src, label: '' }) }))));
}
function renderPanel() {
  const label = TABS.find(t => t[0] === ui.tab)[2], focus = ui.tab === 'focus', off = Object.keys(MODULES).filter(id => !ui.mods.includes(id));
  const add = (e, el) => openMenu(e, el, 'Add to Focus', off.map(id => ({ label: MODULES[id].title, icon: 'plus', run: () => { ui.mods.push(id); saveLayout(); render(); } })));
  const lim = S.limits?.fiveHour?.pct;
  return U.panel({ title: label,
    tabItems: TABS.map(([id, icon, l]) => ({ icon, label: l, active: ui.tab === id, attrs: H(() => { ui.tab = id; store.set('helm.next.tab', id); render(); }) })),
    onModules: focus && off.length ? H(add) : false, onAdd: focus && off.length ? H(add) : false,
    onDeck: ui.tab === 'chats' || ui.deck === (focus ? 'today' : ui.tab) ? NONE : H(() => setDeck(focus ? 'today' : ui.tab)),
    modules: panelModules(),
    foot: (S.refreshing ? U.spinner() + 'Updating everything…' : U.dot(Object.values(S.sources || {}).some(x => x?.status === 'error') ? 'bad' : 'good') + `Synced ${esc(clock(S.sources?.calendar?.fetchedAt))}` +
      (PREVIEW ? '' : U.button({ label: 'Refresh', kind: 'ghost', title: 'Refresh everything now. A couple of minutes.', attrs: H(() => { S.refreshing = true; render(); api('/api/refresh', { what: 'all' }); }) }))) + `<span class="ui-grow"></span>${lim != null ? `5-hour limit ${+lim}%` : ''}` });
}

function meetingRecord(b) {
  const p = plan(), m = p.meetings.find(x => x.id === b.ref) || {}, n = nowMin(), after = hm(b.end) <= n, r = (!PREVIEW && R.meetings[b.ref]) || {};
  const note = (p.needsLook || []).find(x => x.app === 'granola' && x.text.startsWith(b.label));
  const purpose = r.purpose?.text || m.ask;

  const prep = [...p.tasks.filter(t => (t.refs || []).some(k => k === 'event:' + b.ref || k === 'cal:' + b.ref) && t.state === 'accepted').map(t => ({ id: t.id, text: t.title, done: !!t.isDone, task: t })),
    ...(r.prep || []).map(x => ({ ...x, meeting: b.ref }))];
  return { id: b.ref, title: m.title || b.label, start: short(hm(b.start)), end: short(hm(b.end)), phase: after ? 'after' : 'before', who: m.who || '',
    startsIn: after ? '' : hm(b.start) <= n ? 'Now' : hm(b.start) - n < 180 ? `In ${hm(b.start) - n} min` : '', join: m.join, cal: m.cal, notes: r.outcome?.note || note?.href,
    purpose: purpose ? { by: 'claude', text: purpose, src: { label: 'Plan' } } : null, prep, adding: ui.addPrep === b.ref, wrapped: !!r.wrapped,
    outcome: r.outcome ? { by: 'claude', text: r.outcome.text, src: { app: 'granola', label: 'Granola notes' } } : note ? { by: 'claude', text: note.text.slice(b.label.length).replace(/^[:\s]+/, ''), src: { app: 'granola', label: 'Granola notes' } } : null,
    followups: r.outcome ? (r.followups || []).filter(f => f.status !== 'dismissed').map(f => ({ ...f, owner: f.mine ? 'you' : f.owner || null })) : undefined };
}
const act = fn => write(async () => { await fn(); load(); });
const meetingOn = (a, x) => ({ 'meeting.join': () => link(x.join), 'meeting.open': () => link(x.phase === 'after' ? x.notes || x.cal : x.cal),
  'meeting.wrap': () => act(() => rec('meeting', { id: x.id, op: 'wrap' })), 'meeting.unwrap': () => act(() => rec('meeting', { id: x.id, op: 'unwrap' })),
  'prep.toggle': () => (x.task ? write(() => taskDone(x.task, x.done)) : act(() => rec('prep', { id: x.id, op: x.done || x.skipped ? 'undone' : 'done' }))),
  'prep.remove': () => (x.task ? NONE : act(() => rec('prep', { id: x.id, op: 'remove' }))),
  'prep.add': () => write(() => { ui.addPrep = ui.addPrep === x.id ? null : x.id; render(); document.querySelector('input[data-enter]')?.focus(); }),
  'prep.input': () => (PREVIEW ? NONE : onEnter(async text => { await rec('prep', { op: 'add', meeting: x.id, text }); await load(); document.querySelector('input[data-enter]')?.focus(); })),
  'prep.skip': () => act(() => rec('prep', { op: 'skipall', meeting: x.id })),
  'followup.task': () => act(async () => { const t = await api('/api/plan/add', { title: x.text, why: 'Follow-up from a meeting' }); await rec('followup', { id: x.id, op: 'task', task: t.id }); toast('Added to today'); }),
  'followup.track': () => act(async () => { await rec('followup', { id: x.id, op: 'track' }); toast('Tracking under Waiting on'); }),
  'followup.draft': () => write(() => claudeAction('draft', { kind: 'meeting follow-up', id: x.id, title: x.text, why: 'A follow-up from a meeting' + (x.ownerLabel ? ', owner ' + x.ownerLabel : '') }, 'Draft: ' + x.text.slice(0, 50))),
  'followup.dismiss': () => act(() => rec('followup', { id: x.id, op: 'dismiss' })), 'followup.reopen': () => act(() => rec('followup', { id: x.id, op: 'reopen' })),
}[a] || (() => NONE))();
const taskOn = (a, t) => ({ 'task.done': () => write(() => taskDone(t.task)), 'task.snooze': () => write((e, el) => snoozeMenu(e, el, t.task)), 'task.open': () => link(t.href),
  'task.claude': () => write((e, el) => claudeMenu(e, el, t.task, 'task')), 'task.move': () => write((e, el) => snoozeMenu(e, el, t.task)),
  'task.menu': () => write((e, el) => openMenu(e, el, t.title.slice(0, 40), [{ label: 'Open', icon: 'panel-top-open', run: () => askAbout('task', t.task) }, { label: 'Make it Now', icon: 'arrow-up-to-line', run: () => addToday(t.task, true) },
    { label: 'Start a timer', icon: 'play', run: () => startTimer(t.task) }, { label: 'Not relevant', icon: 'eye-off', run: () => dropMenu(e, el, t.task) }])) }[a] || (() => NONE))();
function taskRecord(t, b, when) {
  const l = (t.links || []).find(x => x.app === 'todoist') || (t.links || [])[0];
  return { id: t.id, task: t, title: t.title, start: b ? short(hm(b.start)) : '', end: b ? short(hm(b.end)) : '', mins: t.mins, app: l?.app, href: l?.href, current: when === 'now',
    flags: when === 'earlier' ? [{ label: 'Past its block', tone: 'warn' }] : [], why: t.why ? { text: t.why, src: 'Plan' } : null,
    next: t.next ? { by: 'claude', text: t.next + (t.doneWhen ? ' Done when: ' + t.doneWhen : '') } : null };
}
const looks = () => (plan()?.needsLook || []).filter(l => !l.gone && (S.inbox?.messages || []).find(m => m.id === l.id)?.box !== 'done')
  .map(l => { const i = l.text.indexOf(': '); return { id: l.id, who: i > 0 && i < 40 ? l.text.slice(0, i) : SRC[l.app] || '', text: i > 0 && i < 40 ? l.text.slice(i + 2) : l.text, app: l.app, appLabel: SRC[l.app] || '' }; });

const appOf = why => (/slack/i.test(why) ? 'slack' : /gmail|email/i.test(why) ? 'gmail' : /jira|ABC-\d/i.test(why) ? 'jira' : /granola/i.test(why) ? 'granola' : /todoist/i.test(why) ? 'todoist' : /asana/i.test(why) ? 'asana' : /calendar|invite/i.test(why) ? 'calendar' : '');
const decisions = () => (PREVIEW ? (plan()?.headsUp || []).map(h => ({ id: h.id, text: h.text, why: h.why, action: h.action })) : R.decisions.filter(d => !d.settled))
  .map(d => ({ id: d.id, text: d.text, why: d.why, app: appOf(d.why || ''), note: d.action, rec: d }));
async function settle(d, op, extra, said) {
  d.rec.settled = true; render(); await rec('decision', { id: d.id, op, ...extra });
  toast(said, async () => { await rec('decision', { id: d.id, op: 'reopen' }); load(); });
}
const dayPlus = n => { const x = new Date(S.today + 'T12:00'); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
const decisionOn = (a, d) => ({
  'decision.task': () => write(async () => { await api('/api/plan/add', { title: d.note || d.text, why: d.text, ref: d.id }); await settle(d, 'task', {}, 'Added to today'); }),
  'decision.done': () => write(() => settle(d, 'done', { reason: 'Handled' }, 'Marked handled')),
  'decision.snooze': () => write((e, el) => openMenu(e, el, 'Bring it back', [['Tomorrow', 1], ['In 3 days', 3], ['Next week', 7]].map(([label, n]) => ({ label, icon: 'alarm-clock', run: () => settle(d, 'snooze', { until: dayPlus(n) }, 'Snoozed until ' + shortDate(dayPlus(n))) })))),
  'decision.ask': () => write(() => askAbout('decision', { id: d.id, title: d.text, why: d.why, next: d.note })),
  'decision.wrong': () => write((e, el) => openMenu(e, el, 'Not right. Why?', [['check', 'Already handled'], ['circle-slash', 'This is wrong'], ['user', 'Not mine to decide'], ['eye-off', 'Not important']].map(([icon, label]) => ({ label, icon, run: () => settle(d, 'dismiss', { reason: label }, 'Removed: ' + label) })))),
}[a] || (() => NONE))();

const noteLine = d => { if (!d) return ''; const l = d.split('\n')[0].replace(/\[([^\]]+)\]\([^)]*\)/g, '$1'), m = l.match(/^Created automatically by Claude (\d{4}-\d\d-\d\d)(?: · source: (.+?))?(?: \(.*\))?$/);
  return (m ? (m[2] ? `From ${m[2]}, ` : 'Added by Claude ') + shortDate(m[1]) : l).slice(0, 140); };
function quickItems() {
  const p = plan(), ev = Object.fromEntries((S.overview?.tasks || []).map(t => [t.id, t.evidence]));
  return (p.quick || []).map(q => { const tid = (String(q.href || '').match(/todoist\.com\/app\/task\/([\w-]+)/) || [])[1], td = tid && (S.todoist?.tasks || []).find(t => String(t.id) === tid);
    if (td?.snoozed || p.tasks.some(t => td && String(t.todoist) === String(td.id) && t.state === 'accepted')) return null;
    const late = td?.dueDate && td.dueDate < S.today;
    return { id: q.id, td, text: q.title.replace(/\s*\((?:over)?due[^)]*\)\s*$/i, ''), sub: [noteLine(td?.description), ev[tid]].filter(Boolean).join(' · '), mins: q.mins || 5, done: !!td?.closed,
      due: td?.dueDate ? { label: (late ? 'Was due ' : 'Due ') + shortDate(td.dueDate), tone: late ? 'bad' : td.dueDate === S.today ? 'accent' : 'neutral' } : null }; }).filter(Boolean);
}
const quickOn = (a, i) => (!i.td ? NONE : ({ 'task.done': () => write(() => closeTasks([i.td])), 'task.snooze': () => write(() => snoozeTasks([i.td])),
  'task.claude': () => write((e, el) => claudeMenu(e, el, { id: String(i.td.id), title: i.text, todoist: String(i.td.id), why: i.td.description || '', dueDate: i.td.dueDate }, 'task')),
  'task.focus': () => write(async () => { await api('/api/plan/add', { title: i.text, todoist: String(i.td.id), links: [{ app: 'todoist', label: 'Todoist task', href: 'https://app.todoist.com/app/task/' + i.td.id }] }); toast('Added to today as its own task'); }) }[a] || (() => NONE))());

function renderToday() {
  const p = plan();
  if (!p) { const src = S.sources || {}, busy = !PREVIEW && (S.refreshing || src.plan?.status === 'running'), err = src.plan?.status === 'error' && src.plan.error;
    const step = src.plan?.status === 'running' ? 'Writing the plan from your calendar, tasks and messages.' : src.inbox?.status === 'running' ? 'Reading your messages. The plan is written after that.' : 'Loading your calendar and tasks.';
    return `<div class="ui-col">${U.pageHead({ title: 'Today', sub: niceDay(day()) })}<div class="ui-card">${busy ? U.empty({ busy: true, title: 'Planning your day', text: step + ' This takes a couple of minutes. The page fills in by itself.' })
      : U.empty({ icon: 'calendar', title: 'No plan for today yet', text: err ? 'The last try failed: ' + String(err).slice(0, 160) : 'Your day appears here once it is planned.',
        action: U.button({ label: err ? 'Try again' : 'Plan my day', icon: 'sparkles', kind: 'soft', attrs: write(async () => { S.refreshing = true; render(); await api('/api/refresh', { what: 'everything' }); }) }) +
          (S.plan?.date ? U.button({ label: `Look at ${niceDay(S.plan.date)} instead`, kind: 'ghost', attrs: H(() => { location.search = `?date=${S.plan.date}&now=12:10`; }) }) : '') })}</div></div>`; }
  const n = nowMin(), part = { earlier: [], now: [], later: [] }, done = accepted().filter(t => t.isDone), placed = new Set();
  for (const b of p.blocks) {
    const when = hm(b.end) <= n ? 'earlier' : hm(b.start) <= n ? 'now' : 'later', range = `${short(hm(b.start))} to ${short(hm(b.end))}`;
    if (b.kind === 'meet') part[when].push(U.meetingCard(meetingRecord(b), meetingOn));
    else if (b.kind === 'focus') { const t = p.tasks.find(x => x.id === b.ref); if (!t) continue; placed.add(t.id); if (t.state === 'accepted' && !t.isDone) part[when].push(U.taskCard(taskRecord(t, b, when), taskOn)); }
    else if (b.kind === 'quick') { const items = quickItems(); if (items.length) part[when].push(U.quickCard({ start: short(hm(b.start)), end: short(hm(b.end)), app: 'todoist', items }, quickOn)); }
    else part[when].push(U.slim({ icon: /lunch/i.test(b.label) ? 'utensils' : 'coffee', time: range, text: b.label }));
  }
  accepted().filter(t => !t.isDone && !placed.has(t.id)).forEach(t => part.later.push(U.taskCard(taskRecord(t, null, 'later'), taskOn)));
  const doneSlim = done.length ? U.slim({ icon: 'check', text: `${done.length} done today` + (ui.doneOpen ? '' : ': ' + done.map(t => t.title).join(', ').slice(0, 110)),
    actions: U.iconButton({ icon: ui.doneOpen ? 'chevron-down' : 'chevron-right', label: 'Show finished items', attrs: H(() => { ui.doneOpen = !ui.doneOpen; render(); }) }) }) +
    (ui.doneOpen ? `<div class="ui-card muted">${U.rows(done.map(t => U.row({ lead: U.check({ checked: true, attrs: write(() => taskDone(t, true)) }), text: t.title, done: true })), true)}</div>` : '') : '';
  const heads = decisions(), l = looks(), ts = accepted();
  const reply = (S.inbox?.messages || []).filter(m => m.box === 'reply').length;
  const tl = ui.view === 'timeline';
  return `<div class="ui-col">${U.pageHead({ title: 'Today', sub: niceDay(day()),
      actions: '<span class="ui-grow"></span>' + U.segmented({ label: 'View', items: [['cards', 'Cards'], ['timeline', 'Timeline']].map(([k, l]) => ({ label: l, active: ui.view === k, attrs: H(() => { ui.view = k; store.set('helm.next.view', k); render(); }) })) }) +
        U.button({ label: 'Add', icon: 'plus', attrs: write(() => { ui.adding = !ui.adding; render(); setTimeout(() => $('addtask')?.focus(), 20); }) }) +
        U.button({ label: S.sources?.replan?.status === 'running' ? 'Updating…' : 'Replan', icon: 'refresh-cw', kind: 'ghost', title: 'Re-check each open task against what changed', attrs: write(() => { api('/api/refresh', { what: 'replan' }); toast('Updating the plan. About a minute.'); }) }), stats: [
      { icon: 'calendar', value: p.blocks.filter(b => b.kind === 'meet').length, label: 'meetings' }, { icon: 'list-checks', value: `${ts.filter(t => t.isDone).length} of ${ts.length}`, label: 'done' },
      { icon: 'flag', value: heads.length, label: 'decisions' }, { icon: 'inbox', value: reply, label: 'to reply', attrs: H(() => setDeck('inbox')) }] })}
    ${addTaskField()}${proposedCard()}${p.agreed && p.summary && !PREVIEW ? U.notice({ icon: 'sparkles', text: p.summary }) : ''}${todayExtras()}${heads.length ? U.decisionsCard(heads, decisionOn) : ''}
    ${tl ? doneSlim + todayTimeline() : `${part.earlier.length || doneSlim ? U.stamp({ label: 'Earlier' }) + doneSlim + part.earlier.join('') : ''}
    ${U.stamp({ label: 'Now · ' + fmt(n), current: true })}${part.now.join('') || U.slim({ icon: 'coffee', text: 'Nothing scheduled right now' })}
    ${part.later.length ? U.stamp({ label: 'Coming up' }) + part.later.join('') : ''}`}
    ${l.length ? U.lookCard(l, l.length, (a, x) => (a === 'look.seen' ? write(() => seen(x)) : a === 'inbox.open' ? H(() => setDeck('inbox')) : NONE)) : ''}
    ${todayFooter()}</div>`;
}

const toggle = k => H(() => { ui.open[k] = ui.open[k] === false; render(); });
const isOpen = k => ui.open[k] !== false;
const shortDate = d => (d ? new Date(d + 'T12:00').toLocaleDateString([], { month: 'short', day: 'numeric' }) : '');
const confirmMenu = (title, label, run) => (e, el) => openMenu(e, el, title, [{ label, icon: 'check', run }, { label: 'Cancel', icon: 'x', run() {} }]);

const TASK_GROUPS = [['today', 'Today', 'target', "In today's plan or due today"], ['looksdone', 'Looks done', 'check-check', 'There is evidence these are finished', 'close'],
  ['answered', 'Answered', 'message-square-reply', 'Someone answered what this was waiting on', 'close'], ['week', 'This week', 'calendar', 'Due in the next few days'],
  ['overdue', 'Overdue', 'alarm-clock', 'Due in the last week'], ['stale', 'Probably stale', 'archive', 'Overdue a while and untouched', 'snooze'], ['later', 'Later', 'calendar-range', ''], ['nodate', 'No date', 'inbox', '']];
function snoozeDate() { const d = new Date(); d.setDate(d.getDate() + 14 - ((d.getDay() + 6) % 7)); return d.toISOString().slice(0, 10); }
function closeTasks(ts) {
  ts.forEach(t => { t.closed = true; }); render(); let undone = false;
  toast(ts.length > 1 ? `Closing ${ts.length} tasks in Todoist` : 'Completing in Todoist: ' + ts[0].content, () => { undone = true; ts.forEach(t => delete t.closed); render(); });
  setTimeout(() => { if (!undone) api('/api/tasks/close', { ids: ts.map(t => t.id) }); }, 5000);
}
async function snoozeTasks(ts) {
  const date = snoozeDate(); ts.forEach(t => { t.snoozed = date; }); render(); await api('/api/tasks/snooze', { ids: ts.map(t => t.id), date });
  toast(`Snoozed to ${shortDate(date)}`, async () => { ts.forEach(t => delete t.snoozed); render(); await api('/api/tasks/undo', { ids: ts.map(t => t.id) }); });
}
function renderTasks() {
  const all = (S.todoist?.tasks || []).filter(t => !t.closed && !t.snoozed && !t.handed), map = Object.fromEntries((S.overview?.tasks || []).map(t => [t.id, t]));
  const grp = t => { if (map[t.id]) return map[t.id]; if (!t.dueDate) return { group: 'nodate' };
    const d = Math.round((Date.parse(t.dueDate + 'T12:00') - Date.parse(S.today + 'T12:00')) / 864e5); return { group: d === 0 ? 'today' : d < -8 ? 'stale' : d < 0 ? 'overdue' : d <= 5 ? 'week' : 'later' }; };
  const withG = all.map(t => ({ t, ...grp(t) })), n = k => withG.filter(x => x.group === k).length;
  const groups = TASK_GROUPS.map(([k, title, icon, hint, bulk]) => {
    const list = withG.filter(x => x.group === k); if (!list.length) return '';
    const ts = list.map(x => x.t);
    const action = bulk === 'close' ? U.button({ label: `Close all ${ts.length}`, icon: 'check', attrs: write(confirmMenu(`Close ${ts.length} in Todoist?`, `Yes, close ${ts.length}`, () => closeTasks(ts))) })
      : bulk === 'snooze' ? U.button({ label: `Snooze all to ${shortDate(snoozeDate())}`, icon: 'alarm-clock', attrs: write(confirmMenu(`Snooze ${ts.length} tasks?`, `Yes, snooze ${ts.length}`, () => snoozeTasks(ts))) }) : '';
    return U.group({ icon, title, count: ts.length, hint, open: isOpen(k), toggleAttrs: toggle(k), action, body: U.rows(list.map(({ t, evidence }) => U.row({
      lead: U.check({ attrs: write(() => closeTasks([t])) }), text: t.content, sub: evidence || '',
      meta: t.dueDate ? U.chip({ label: shortDate(t.dueDate), tone: k === 'overdue' || k === 'stale' ? 'bad' : k === 'today' ? 'accent' : 'neutral' }) : '',
      actions: U.iconButton({ icon: 'alarm-clock', label: `Snooze to ${shortDate(snoozeDate())}`, attrs: write(() => snoozeTasks([t])) }) +
        U.iconButton({ icon: 'external-link', label: 'Open in Todoist', attrs: link('https://app.todoist.com/app/task/' + t.id) }) }))) });
  }).join('');
  const asana = (S.asana?.tasks || []).slice().sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999'));
  return `<div class="ui-col">${U.pageHead({ title: 'Tasks', sub: `${all.length} open in Todoist`, stats: [
      { icon: 'target', value: n('today'), label: 'today' }, { icon: 'alarm-clock', value: n('overdue'), label: 'overdue' }, { icon: 'check-check', value: n('looksdone') + n('answered'), label: 'look done' }, { icon: 'archive', value: n('stale'), label: 'stale' }] })}
    ${groups || `<div class="ui-card">${U.empty({ icon: 'list-checks', title: 'Nothing loaded yet', text: 'Your Todoist work tasks show up here.' })}</div>`}
    ${asana.length ? U.group({ icon: 'circle-dot', title: 'Asana', count: asana.length, hint: 'Assigned to you. Opens in Asana.', open: isOpen('asana'), toggleAttrs: toggle('asana'), body: U.rows(asana.map(t => U.row({
      text: t.name, sub: [t.project, t.section, t.from && 'from ' + t.from].filter(Boolean).join(' · '), meta: t.dueDate ? U.chip({ label: shortDate(t.dueDate), tone: t.dueDate < S.today ? 'bad' : 'neutral' }) : '',
      actions: U.iconButton({ icon: 'external-link', label: 'Open in Asana', attrs: link(t.url) }) }))) }) : ''}</div>`;
}

async function moveMsg(m, box) {
  const prev = m.box; m.box = box; render(); await api('/api/inbox/move', { id: m.id, box });
  toast(box === 'done' ? 'Marked handled' : 'Moved to To know', async () => { m.box = prev; render(); await api('/api/inbox/move', { id: m.id, box: prev }); });
}
function renderInbox() {
  const all = S.inbox?.messages || [], boxes = [['reply', 'Needs a reply'], ['know', 'To know'], ['done', 'Handled']];
  const list = all.filter(m => m.box === ui.box).sort((a, b) => String(b.time).localeCompare(String(a.time)));
  const on = (a, m) => (a === 'message.handle' ? write(() => moveMsg(m, 'done')) : a === 'message.unhandle' ? write(() => moveMsg(m, 'know')) : a === 'message.ask' ? write(() => askAbout('message', m, `${m.who}: ${m.subj}`))
    : a === 'message.draft' ? write(() => claudeAction('draft', { kind: 'message', ...m }, 'Draft reply: ' + String(m.subj).slice(0, 50))) : NONE);
  return `<div class="ui-col">${U.pageHead({ title: 'Inbox', sub: 'Gmail, Slack, Jira, Granola, HubSpot, Calendar',
      actions: U.segmented({ label: 'Box', items: boxes.map(([k, l]) => ({ label: `${l} ${all.filter(m => m.box === k).length}`, active: ui.box === k, attrs: H(() => { ui.box = k; render(); }) })) }) })}
    <div class="ui-card">${list.length ? U.rows(list.map(m => `<div ${link(m.href) === NONE ? '' : `title="Open in ${esc(SRC[m.src] || 'source')}"`}>${U.messageRow({ ...m, timeLabel: clock(m.time) }, on)}</div>`))
      : U.empty({ icon: 'inbox', title: 'Nothing here', text: 'This box is empty.' })}</div></div>`;
}

function renderRoadmap() {
  const o = S.overview;
  if (!o) return `<div class="ui-col">${U.pageHead({ title: 'Roadmap' })}<div class="ui-card">${U.empty({ icon: 'map', title: 'Not loaded yet', text: 'Your roadmap areas with milestones, health and next steps.' })}</div></div>`;
  const jira = k => `https://${S.jiraSite}/browse/${encodeURIComponent(k)}`;
  return `<div class="ui-col" style="max-width:1180px">${U.pageHead({ title: 'Roadmap', sub: `${o.now.length} now · ${o.next.length} next · ${o.later.length} later`, actions: PREVIEW ? '' : roadmapTabs() })}
    ${U.stamp({ label: 'Now', current: true })}<div class="ui-grid2">${o.now.map(a => U.areaCard({ ...a, milestones: (a.milestones || []).map(m => ({ ...m, dateLabel: shortDate(m.date) })) }, (act, x) => (act === 'area.ask' ? write(() => askAbout('roadmap area', { ...x, id: x.id || x.title })) : NONE), jira)).join('')}</div>
    ${o.next.length ? U.group({ icon: 'arrow-right', title: 'Next', count: o.next.length, open: isOpen('next'), toggleAttrs: toggle('next'), body: U.rows(o.next.map(a => U.row({ text: a.title, sub: a.note,
      meta: a.jira ? `<a class="ui-chip" href="${esc(jira(a.jira))}" target="_blank" rel="noopener">${U.appIcon('jira')}${esc(a.jira)}</a>` : '' }))) }) : ''}
    ${o.later.length ? U.group({ icon: 'calendar-range', title: 'Later', count: o.later.length, open: isOpen('later'), toggleAttrs: toggle('later'), body: U.rows(o.later.map(l => U.row({ text: l }))) }) : ''}</div>`;
}

function renderSchedule() {
  const p = plan(), n = nowMin(), ev = (S.calendar?.events || []).filter(e => !e.declined && e.start.slice(0, 10) > day()), days = [...new Set(ev.map(e => e.start.slice(0, 10)))];
  const kind = { meet: 'video', focus: 'target', quick: 'list-checks', personal: 'coffee' };
  return `<div class="ui-col">${U.pageHead({ title: 'Schedule', sub: niceDay(day()) })}
    ${p ? U.group({ icon: 'sun', title: 'Today', count: p.blocks.length, hint: 'Calendar and plan blocks', open: isOpen('sToday'), toggleAttrs: toggle('sToday'), body: U.rows(p.blocks.map(b => { const m = b.kind === 'meet' && p.meetings.find(x => x.id === b.ref);
        return U.row({ lead: U.icon(kind[b.kind] || 'clock') + U.time(`${short(hm(b.start))} to ${short(hm(b.end))}`), text: b.label, sub: m?.who || '', done: hm(b.end) <= n,
          meta: hm(b.start) <= n && n < hm(b.end) ? U.chip({ label: 'Now', tone: 'accent' }) : '', actions: m?.join && hm(b.end) > n ? U.button({ label: 'Join', icon: 'video', attrs: link(m.join) }) : '' }); })) })
      : `<div class="ui-card">${U.empty({ icon: 'calendar', title: 'No plan for today', text: 'Today has no planned blocks.' })}</div>`}
    ${days.map(d => { const list = ev.filter(e => e.start.slice(0, 10) === d); return U.group({ icon: 'calendar', title: niceDay(d), count: list.length, open: isOpen('d' + d), toggleAttrs: toggle('d' + d), body: U.rows(list.map(e => U.row({
        lead: U.time(e.allDay ? 'All day' : `${clock(e.start)} to ${clock(e.end)}`), text: e.title, sub: e.who || '',
        actions: U.iconButton({ icon: 'external-link', label: 'Open in Calendar', attrs: link(e.htmlLink) }) }))) }); }).join('')}</div>`;
}

function render() {
  if (!S) return;
  if (holding()) { held = true; return; }
  held = false; REG = []; closeMenu();
  const scroll = $('deck').scrollTop;
  const pend = (S.approvals || []).filter(x => x.state === 'pending'), lim = S.limits?.fiveHour?.pct;
  $('bar').innerHTML = U.bar({
    left: U.iconButton({ icon: 'gauge', label: `Usage and sources${lim != null ? ` (5-hour limit ${lim}%)` : ''}`, on: ui.deck === 'usage', attrs: H(() => setDeck('usage')) }) +
      (S.rig.connections.some(c => c.kind === 'linear') ? U.iconButton({ icon: 'list-todo', label: 'Helm backlog', on: ui.deck === 'backlog', attrs: H(openBacklog) }) : '') + U.iconButton({ icon: 'bug', label: 'Report an issue', attrs: H(reportIssue) }) +
      U.iconButton({ icon: 'book-open', label: 'Notes (your vault)', on: ui.deck === 'vault' || ui.deck.startsWith('note:'), attrs: H(() => setDeck('vault')) }) + U.iconButton({ icon: 'map-pinned', label: 'Chart: what Helm knows and how it works', attrs: S.core?.installed ? NONE : H(() => { location.href = '/chart'; }) }) + U.iconButton({ icon: 'settings', label: 'Setup: your Rig, updates, going back', on: ui.deck === 'setup', attrs: H(() => setDeck('setup')) }) + workspaceSwitch(),
    right: (PREVIEW ? U.chip({ label: `Looking at ${niceDay(PREVIEW)}, read-only`, tone: 'warn' }) : '') +
      (pend.length ? U.button({ label: `${pend.length} waiting on you`, icon: 'shield-alert', kind: 'ghost', attrs: H(() => (pend[0].chatId ? openChat(pend[0].chatId) : (ui.tab = 'chats', render()))) }) : '') +
      (S.core?.installed ? '' : U.button({ label: 'Classic Helm', icon: 'arrow-left', kind: 'ghost', attrs: H(() => { localStorage.setItem('helm.ui', 'classic'); location.href = '/'; }) })) });
  $('strip').innerHTML = S.rig?.blank ? '' : renderStrip();
  $('notices').innerHTML = renderNotices();
  const pscroll = document.querySelector('.ui-panel-scroll')?.scrollTop || 0;
  $('panel').innerHTML = S.rig?.blank ? '' : renderPanel(); if (!S.rig?.blank) document.querySelector('.ui-panel-scroll').scrollTop = pscroll;
  const isChat = ui.deck.startsWith('chat:') && !S.rig?.blank;
  $('deck').innerHTML = S.rig?.blank ? renderOnboarding() : isChat ? renderChat() : ({ setup: renderSetup, today: renderToday, schedule: renderSchedule, tasks: renderTasks, roadmap: () => ({ ...(S.rig?.features?.jiraPlanning ? { releases: renderReleases, outlook: renderOutlook, noepic: renderNoEpic } : {}), areas: renderByArea }[ui.rm] || renderRoadmap)(), inbox: renderInbox, usage: renderUsage, backlog: renderBacklog, vault: renderVault }[ui.deck] || (ui.deck.startsWith('note:') ? renderNote : renderToday))();
  $('deck').scrollTop = scroll;
  if (isChat) bindChat();
  linkTickets($('deck'));
  lucide.createIcons();
}
let reloadT;
async function load() {
  [S, R] = await Promise.all([api('/api/state'), api('/api/records').catch(() => R)]); ALL = null; applyWorkspace();
  if (!PREVIEW) flushQueues();

  const saved = R.settings?.['layout.focus'];
  if (Array.isArray(saved)) ui.mods = saved.filter(id => MODULES[id]); else if (R.ready && !PREVIEW) saveLayout();
  render();
}
const saveLayout = () => { store.set('helm.next.focus', ui.mods); if (R.ready && !PREVIEW) api('/api/settings', { key: 'layout.focus', value: ui.mods }).catch(() => {}); };
const rec = (path, body) => api('/api/records/' + path, body);
function connect() {
  const es = new EventSource('/api/events');
  es.onmessage = ev => { const e = JSON.parse(ev.data);
    if (e.type === 'chat_delta') { const c = S?.chats?.[e.chatId]; if (!c) return; const last = c.messages[c.messages.length - 1]; if (last) last.text += e.delta; chatLive(e.chatId); }
    else if (e.type === 'chat_status') { const c = S?.chats?.[e.chatId]; if (c) { c.statusText = e.text; chatLive(e.chatId); } }
    else if (e.type === 'changed') { if (e.notify) notify(e.notify); if (e.quiet && e.what === 'chats') return; clearTimeout(reloadT); reloadT = setTimeout(load, e.what === 'chats' ? 400 : 300); } };
  es.onerror = () => { es.close(); setTimeout(connect, 3000); };
}
load().then(connect);
setInterval(render, 60000);
