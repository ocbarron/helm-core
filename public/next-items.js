function liveItem(a) {
  if (!a) return null; const p = S.plan, k = a.kind;
  if (k === 'task') { const t = p?.tasks?.find(x => x.id === a.id); if (t) return t; const td = (S.todoist?.tasks || []).find(x => String(x.id) === String(a.todoist || a.id));
    return td ? { ...a, title: td.content, why: td.description || a.why, todoist: td.id, dueDate: td.dueDate } : a; }
  if (k === 'message') return (S.inbox?.messages || []).find(x => x.id === a.id) || a;
  if (k === 'meeting') return (p?.meetings || []).find(x => x.id === a.id) || a;
  if (k === 'roadmap area') return [...(S.overview?.now || []), ...(S.overview?.next || [])].find(x => (x.id || x.title) === a.id) || a;
  return a;
}
const inPlan = it => !!S.plan?.tasks?.some(x => x.id === it.id);
async function addToday(it, now) {
  const link = it.href ? [{ app: it.src || it.app || 'web', label: 'Open', href: it.href }] : [];
  await api('/api/plan/add', { ref: it.id, title: it.title || it.subj || it.text || it.content, why: it.why || it.claude || it.sub || it.goal || '', links: it.links || link, todoist: it.todoist || '', now: !!now });
  toast(now ? `Now: ${it.title || it.subj || it.text}` : 'Added to today'); load();
}
const dropMenu = (e, el, t) => openMenu(e, el, 'Not relevant. Why?', [['check', 'Already done'], ['eye-off', 'Not relevant'], ['user', 'Someone else has it']].map(([icon, label]) => ({ label, icon, run: async () => {
  t.state = 'dropped'; t.reason = label; render(); await api('/api/plan/task', { id: t.id, state: 'dropped', reason: label }); toast('Dropped from today: ' + t.title, async () => { t.state = 'accepted'; render(); await api('/api/plan/task', { id: t.id, state: 'accepted' }); }); } })));

const timer = { id: null, left: 0, t: null };
const mmss = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
function startTimer(t) { stopTimer(true); timer.id = t.id; timer.left = (t.mins || 25) * 60;
  timer.t = setInterval(() => { timer.left--; document.querySelectorAll('[data-timer]').forEach(n => { n.textContent = mmss(timer.left); }); if (timer.left <= 0) { stopTimer(); notify({ title: "Time's up", body: t.title }); } }, 1000); render(); }
function stopTimer(quiet) { clearInterval(timer.t); timer.t = null; timer.id = null; if (!quiet) render(); }
const timerBtn = t => (timer.id === t.id ? U.button({ label: 'Pause', icon: 'pause', attrs: H(() => stopTimer()) }) + `<span class="ui-chip accent" data-timer>${mmss(timer.left)}</span>` : U.button({ label: `Start · ${t.mins || 25} min`, icon: 'play', attrs: H(() => startTimer(t)) }));
function notify({ title, body }) { if (document.hasFocus()) return; if ('Notification' in window && Notification.permission === 'granted') new Notification(title, { body, icon: 'icons/helm.png' }); }

const JIRA_KEY = /\b[A-Z][A-Z0-9]+-\d+\b/;
function itemHead(a) {
  const k = a.kind, it = liveItem(a), sec = (label, body) => U.section({ label, body });
  if (k === 'task') {
    const links = [...(it.links || []), ...(it.todoist && !(it.links || []).some(l => l.app === 'todoist') ? [{ app: 'todoist', label: 'Todoist', href: 'https://app.todoist.com/app/task/' + it.todoist }] : [])], planned = inPlan(it), first = S.plan?.tasks?.find(x => x.state === 'accepted' && !x.isDone)?.id === it.id;
    return U.itemHead({ icon: 'target', kind: 'Task', title: it.title, lede: it.why, meta: (it.isDone ? U.chip({ label: 'Done', tone: 'good' }) : '') + (it.mins ? U.chip({ label: it.mins + ' min' }) : '') + (it.dueDate ? U.chip({ label: 'Due ' + shortDate(it.dueDate), tone: it.dueDate < S.today ? 'bad' : 'neutral' }) : ''),
      chips: links.map(U.linkChip).join('') + (it.record ? U.chip({ label: 'Lands in ' + it.record.label }) : ''),
      sections: (it.update?.text ? U.notice({ icon: 'refresh-cw', text: `Updated ${ago(it.update.at)}: ${it.update.text}` }) : '') + (it.isDone && it.evidence ? U.notice({ icon: 'check-circle-2', text: it.evidence }) : '') +
        (it.next ? sec('Next step', U.claude(it.next + (it.doneWhen ? ' Done when: ' + it.doneWhen : ''))) : ''),
      actions: planned && !it.isDone ? timerBtn(it) + U.button({ label: 'Done', icon: 'check', kind: 'primary', attrs: write(() => taskDone(it)) }) + (first ? '' : U.button({ label: 'Make it Now', icon: 'arrow-up-to-line', attrs: write(() => addToday(it, true)) })) +
          '<span class="ui-grow"></span>' + U.button({ label: 'Snooze', icon: 'alarm-clock', kind: 'ghost', attrs: write((e, el) => snoozeMenu(e, el, it)) }) + U.button({ label: 'Not relevant', icon: 'eye-off', kind: 'ghost', attrs: write((e, el) => dropMenu(e, el, it)) })
        : !planned ? (plan() ? U.button({ label: 'Make it Now', icon: 'arrow-up-to-line', kind: 'primary', attrs: write(() => addToday(it, true)) }) + U.button({ label: 'Add to today', icon: 'plus', attrs: write(() => addToday(it)) }) : '') +
          (it.todoist ? U.button({ label: 'Complete in Todoist', icon: 'check', kind: 'ghost', attrs: write(() => { const td = (S.todoist?.tasks || []).find(x => String(x.id) === String(it.todoist)); if (td) closeTasks([td]); }) }) : '') : '' });
  }
  if (k === 'message') {
    const key = it.src === 'jira' && String(`${it.subj} ${(it.body || []).join(' ')}`).match(JIRA_KEY)?.[0], viaMail = /mail\.google\.com/.test(it.href || '') && it.src !== 'gmail', task = it.todoist && (S.todoist?.tasks || []).find(t => t.id === it.todoist);
    return U.itemHead({ icon: 'mail', kind: `${SRC[it.src] || it.src || 'Message'}${it.where ? ' · ' + it.where : ''} · ${when(it.time)}`, title: it.subj, lede: 'From ' + it.who, meta: it.box === 'done' ? U.chip({ label: 'Handled', tone: 'good' }) : it.important ? U.chip({ label: 'Changes something', tone: 'accent' }) : '',
      chips: (key ? U.linkChip({ app: 'jira', label: `Open ${key} in Jira`, href: `https://${S.jiraSite}/browse/${key}` }) : '') + (it.href && (!key || viaMail) ? U.linkChip({ app: viaMail ? 'gmail' : it.src, label: viaMail ? 'Open the email' : 'Open in ' + (SRC[it.src] || 'source'), href: it.href }) : '') +
        (task ? `<button type="button" class="ui-chip" ${H(() => askAbout('task', { id: String(task.id), title: task.content, why: task.description, todoist: task.id }))}>${U.appIcon('todoist')}${esc(task.content)}</button>` : '') + (it.area ? U.chip({ label: it.area }) : ''),
      sections: (it.claude ? sec('In short', U.claude(it.claude)) : '') + ((it.body || []).filter(Boolean).length ? sec('Message', `<div class="ui-item-body">${(it.body || []).filter(Boolean).map(esc).join('\n\n')}</div>`) : ''),
      actions: (plan() ? U.button({ label: 'Add to today', icon: 'plus', attrs: write(() => addToday({ ...it, title: `${it.who}: ${it.subj}` })) }) : '') +
        (it.box !== 'done' ? U.button({ label: 'Mark handled', icon: 'check', attrs: write(() => moveMsg(it, 'done')) }) : U.button({ label: 'Not handled', kind: 'ghost', attrs: write(() => moveMsg(it, 'know')) })) });
  }
  if (k === 'meeting') return U.itemHead({ icon: 'video', kind: 'Meeting', title: it.title, lede: it.who, meta: it.start ? U.chip({ label: `${/T/.test(it.start) ? clock(it.start) : fmt(hm(it.start))} to ${/T/.test(it.end) ? clock(it.end) : fmt(hm(it.end))}` }) : '',
    chips: U.linkChip({ app: 'meet', label: 'Join', href: it.join }) + U.linkChip({ app: 'calendar', label: 'Calendar', href: it.cal || it.htmlLink }), sections: it.ask ? sec('What you need from it', U.claude(it.ask)) : '' });
  if (k === 'roadmap area') { const jira = Array.isArray(it.jira) ? it.jira : it.jira ? [it.jira] : [];
    return U.itemHead({ icon: 'map', kind: 'Roadmap', title: it.title, lede: it.goal, meta: it.health?.label ? U.chip({ label: it.health.label, tone: { green: 'good', amber: 'warn', red: 'bad' }[it.health.level] || 'neutral' }) : '',
      chips: jira.map(j => U.linkChip({ app: 'jira', label: j, href: `https://${S.jiraSite}/browse/${j}` })).join(''),
      sections: (it.why || it.note ? sec('Where it stands', U.claude(it.why || it.note)) : '') + (it.next ? sec('Next step', U.claude(it.next)) : '') +
        ((it.milestones || []).length ? sec('Milestones', U.rows(it.milestones.map(m => U.row({ lead: U.dot(m.state === 'past' ? 'good' : ''), text: m.label, meta: U.time(shortDate(m.date)), done: m.state === 'past' })), true)) : ''),
      actions: plan() ? U.button({ label: 'Add the next step to today', icon: 'plus', attrs: write(() => addToday({ id: 'area-' + (it.id || it.title), title: it.next ? `${it.title}: ${it.next}` : it.title, why: it.why || it.note })) }) : '' }); }
  return U.itemHead({ icon: k === 'decision' ? 'flag' : 'file-text', kind: KIND_LABEL[k] || it.kind || 'Item', title: it.title || it.text, lede: it.sub || it.why,
    chips: (it.href ? U.linkChip({ app: it.app, icon: 'external-link', label: 'Open', href: it.href }) : '') + (it.links || []).map(U.linkChip).join(''), sections: it.action || it.next ? sec('Suggested', U.claude(it.action || it.next)) : '',
    actions: plan() ? U.button({ label: 'Add to today', icon: 'plus', attrs: write(() => addToday({ ...it, title: it.title || it.text })) }) : '' });
}

function connectedHtml(a) {
  const pre = { task: 'plan:', message: 'msg:', meeting: 'cal:', 'roadmap area': 'area:' }[a.kind]; if (!pre || !S.graph) return '';
  const key = pre + a.id, links = (S.graph.links?.[key] || []).map(l => ({ ...l, n: S.graph.nodes[l.key] })).filter(l => l.n); if (!links.length) return '';
  const kr = { area: 0, jira: 1, todoist: 2, task: 3, meeting: 4, message: 5 }, ic = { todoist: 'todoist', jira: 'jira', meeting: 'calendar' };
  links.sort((x, y) => (kr[x.n.kind] ?? 9) - (kr[y.n.kind] ?? 9));
  return U.group({ icon: 'link', title: 'Connected', count: links.length, hint: 'What Helm links this to', open: ui.open.conn === true, toggleAttrs: H(() => { ui.open.conn = ui.open.conn !== true; render(); }),
    body: U.rows(links.slice(0, 14).map(l => `<div ${H(() => openKey(l.key))} style="cursor:pointer">${U.row({ lead: l.n.kind === 'message' ? U.appIcon(l.n.app) : ic[l.n.kind] ? U.appIcon(ic[l.n.kind]) : U.icon(l.n.kind === 'area' ? 'map' : 'target', 'sm'), text: l.n.title, sub: l.why,
      meta: l.source === 'claude' ? U.chip({ label: 'Suggested', tone: 'warn' }) : '',
      actions: (l.source === 'claude' ? U.iconButton({ icon: 'check', label: 'Keep this link', attrs: H(e => { e.stopPropagation(); api('/api/links', { a: key, b: l.key, action: 'confirm' }); }) }) : '') +
        U.iconButton({ icon: 'x', label: 'Not related: remove this link', attrs: H(e => { e.stopPropagation(); api('/api/links', { a: key, b: l.key, action: 'remove' }); toast('Link removed'); }) }) })}</div>`)) });
}
function openKey(key) {
  const n = S.graph?.nodes?.[key]; if (!n) return; const [kind, ...rest] = key.split(':'), ref = rest.join(':');
  if (kind === 'plan') { const t = S.plan?.tasks?.find(x => x.id === ref); return t && askAbout('task', t); }
  if (kind === 'msg') { const m = (S.inbox?.messages || []).find(x => x.id === ref); return m && askAbout('message', m, `${m.who}: ${m.subj}`); }
  if (kind === 'cal') { const m = (S.plan?.meetings || []).find(x => x.id === ref) || (S.calendar?.events || []).find(x => x.id === ref); return m && askAbout('meeting', { ...m, cal: m.cal || m.htmlLink }); }
  if (kind === 'area') { const x = [...(S.overview?.now || []), ...(S.overview?.next || [])].find(y => y.id === ref); return askAbout('roadmap area', x ? { ...x, id: x.id || x.title } : { id: ref, title: n.title }); }
  if (kind === 'todoist') { const t = (S.todoist?.tasks || []).find(x => String(x.id) === ref); return askAbout('task', { id: ref, title: n.title, why: t?.description, todoist: ref }); }
  if (/^https?:/.test(n.href || '')) window.open(n.href, '_blank', 'noopener');
}

const AUTH_RE = /Failed to authenticate|OAuth session expired|not logged in|Please run \/login|invalid api key/i;
const signedOut = () => { const at = S.login?.status === 'ok' ? Date.parse(S.login.doneAt) : 0; return Object.values(S.sources || {}).some(x => x?.status === 'error' && AUTH_RE.test(x.error || '') && Date.parse(x.failedAt || 0) > at); };
let loadedAssets = null;
async function applyUpdate(server) {
  if (!server) return location.reload();
  await api('/api/restart', {}); toast('Restarting Helm…'); const t0 = Date.now(); await new Promise(r => setTimeout(r, 2000));
  while (Date.now() - t0 < 60000) { try { const r = await fetch('/api/state'); if (r.ok) { const j = await r.json(); if (j.version?.server === j.version?.disk) return location.reload(); } } catch {} await new Promise(r => setTimeout(r, 1500)); }
  toast('Helm is taking a while to restart. Reload in a minute.');
}
function renderNotices() {
  if (PREVIEW) return ''; const out = [], l = S.login || {}, v = S.version, p = plan();
  if (l.status === 'waiting') out.push(U.notice({ icon: 'key-round', tone: 'warn', text: 'Finish signing in in your browser.', action: U.button({ label: 'Open again', kind: 'ghost', attrs: H(() => api('/api/login', {})) }) }));
  else if (S.core?.installed && S.core.signedIn === false && !S.rig.blank) out.push(U.notice({ icon: 'key-round', tone: 'warn', text: 'Helm is not signed in to Claude yet, so it cannot read or plan anything.', action: U.button({ label: 'Sign in to Claude', kind: 'primary', attrs: H(() => { api('/api/login', {}); toast('Opening the sign-in page in your browser.'); }) }) }));
  else if (signedOut()) out.push(U.notice({ icon: 'key-round', tone: 'warn', text: 'Helm is signed out of Claude, so nothing can refresh.' + (l.status === 'error' && l.error ? ' ' + l.error : ''), action: U.button({ label: 'Sign in', kind: 'primary', attrs: H(() => { api('/api/login', {}); toast('Opening sign-in in your browser.'); }) }) }));
  if (v) { loadedAssets ??= v.assets; const server = v.server && v.disk && v.server !== v.disk, screens = v.assets !== loadedAssets;
    if (server || screens) out.push(U.notice({ icon: 'sparkles', tone: 'accent', text: 'A Helm update is ready.', action: U.button({ label: server ? 'Restart Helm' : 'Reload', title: server ? "Restarts Helm's server (a few seconds), then reloads" : 'Reloads the screens', attrs: H(() => applyUpdate(server)) }) })); }
  if (S.pausedUntil && Date.parse(S.pausedUntil) > Date.now()) out.push(U.notice({ icon: 'pause', text: `Background updates are paused until ${when(S.pausedUntil)} (${S.pauseReason === 'brake' ? 'your 5-hour usage is over 60%' : 'your plan limit was hit'}). Refresh still works.` }));
  if (p?.skipped && !p.agreed) out.push(U.notice({ icon: 'circle-alert', text: "You skipped agreeing to today, so it uses Claude's proposed order.", action: U.button({ label: 'Review my day', kind: 'ghost', attrs: H(async () => { p.skipped = false; setDeck('today'); }) }) }));
  return out.join('');
}

const dayUi = { calendar: true };
function proposedCard() {
  const p = plan(); if (!p || p.agreed || p.skipped || PREVIEW) return '';
  const set = (t, state, extra = {}) => { Object.assign(t, { state, when: null, reason: null, ...extra }); render(); return api('/api/plan/task', { id: t.id, state, ...extra }); };
  const acc = p.tasks.filter(t => t.state === 'accepted'), mins = acc.reduce((n, t) => n + (t.mins || 0), 0), undecided = p.tasks.filter(t => t.state === 'proposed').length, jobs = p.claudeJobs || [], appr = jobs.filter(j => j.state === 'approved').length;
  const blocks = (p.blocks || []).filter(b => (b.kind === 'focus' || b.kind === 'quick') && !b.onCalendar && hm(b.end) > nowMin()), later = p.tasks.filter(t => t.state === 'later' && t.todoist).length;
  const taskRow = t => { const st = t.state, on = st === 'accepted';
    return U.row({ lead: U.check({ checked: on, label: on ? 'Take off today' : 'Do today', attrs: H(() => set(t, on ? 'proposed' : 'accepted')) }), text: t.title, sub: st === 'later' ? `Moved to ${t.when}` : st === 'dropped' ? `Dropped: ${t.reason}` : t.why || '', done: st === 'later' || st === 'dropped',
      meta: (t.suggestLater && st === 'proposed' ? U.chip({ label: 'Claude suggests ' + t.suggestLater, tone: 'warn' }) : '') + (t.mins ? U.chip({ label: t.mins + ' min' }) : ''),
      actions: st === 'later' || st === 'dropped' ? U.button({ label: 'Undo', kind: 'ghost', attrs: H(() => set(t, 'proposed')) })
        : U.iconButton({ icon: 'calendar-clock', label: 'Not today: move it', attrs: H((e, el) => openMenu(e, el, 'Move to', ['Tomorrow', 'Friday', 'Next week'].map(w => ({ label: w, icon: 'calendar-clock', run: () => set(t, 'later', { when: w }) })))) }) +
          U.iconButton({ icon: 'x', label: 'Drop it', attrs: H((e, el) => openMenu(e, el, 'Drop it. Why?', [['check', 'Already done'], ['eye-off', 'Not relevant'], ['user', 'Someone else has it']].map(([icon, label]) => ({ label, icon, run: () => set(t, 'dropped', { reason: label }) })))) }) +
          U.iconButton({ icon: 'sparkles', label: 'Hand to Claude', attrs: H((e, el) => claudeMenu(e, el, t, 'task')) }) }); };
  const setJob = (j, state) => { j.state = state; render(); api('/api/plan/job', { id: j.id, state }); };
  const jobRow = j => U.row({ lead: j.app ? U.appIcon(j.app) : U.icon('sparkles', 'sm'), text: j.title, sub: j.why, done: j.state === 'held',
    actions: j.state === 'proposed' ? U.button({ label: 'Approve', icon: 'check', kind: 'soft', attrs: H(() => setJob(j, 'approved')) }) + U.button({ label: 'Hold', kind: 'ghost', attrs: H(() => setJob(j, 'held')) })
      : j.state === 'started' ? U.chip({ label: 'Started', tone: 'accent' }) : U.chip({ label: j.state === 'held' ? 'On hold' : 'Approved', tone: j.state === 'held' ? 'neutral' : 'good' }) + U.button({ label: 'Undo', kind: 'ghost', attrs: H(() => setJob(j, 'proposed')) }) });
  const will = [`${acc.length} task${acc.length === 1 ? '' : 's'}, ${mins} min of focus work`, appr ? `starts Claude on ${appr} job${appr === 1 ? '' : 's'} (drafts only)` : '', later ? `moves ${later} task${later === 1 ? '' : 's'} to later dates in Todoist` : '', undecided ? `${undecided} still to decide` : ''].filter(Boolean).join(' · ');
  return U.card({ icon: 'sunrise', title: 'Your day is ready to review', meta: U.chip({ label: `${acc.length} of ${p.tasks.length} picked`, tone: 'accent' }),
    body: (p.summary ? U.claude(p.summary) : '') + U.section({ label: 'Your tasks', right: U.button({ label: 'Pick all', kind: 'ghost', attrs: H(() => p.tasks.filter(t => t.state === 'proposed').forEach(t => set(t, 'accepted'))) }), body: U.rows(p.tasks.map(taskRow)) }) +
      (jobs.length ? U.section({ label: 'Claude can handle these', right: U.source({ label: 'Starts when you start the day' }), body: U.rows(jobs.map(jobRow)) }) : '') + U.notice({ text: will }),
    footer: U.button({ label: 'Start the day', icon: 'arrow-right', kind: 'primary', attrs: H(async () => { if (!acc.length) return toast('Pick at least one task first.'); await api('/api/plan/start', { calendar: dayUi.calendar && blocks.length > 0 }); p.agreed = true; render(); toast('Day started.'); }) }) +
      (blocks.length ? U.toggle({ label: `Put ${blocks.length} focus block${blocks.length === 1 ? '' : 's'} on my calendar`, icon: 'calendar-plus', on: dayUi.calendar, attrs: H(() => { dayUi.calendar = !dayUi.calendar; render(); }) }) : '') +
      '<span class="ui-grow"></span>' + U.button({ label: 'Skip for today', kind: 'ghost', attrs: H(async () => { await api('/api/plan/skip', {}); load(); }) }) });
}

function todayExtras() {
  const p = plan(), out = []; if (!p) return '';
  const cd = PREVIEW ? [] : p.tasks.filter(t => t.isDone && t.doneBy === 'claude' && !t.seen);
  if (cd.length) out.push(U.card({ icon: 'check-check', title: 'Claude thinks these are finished', meta: U.chip({ label: String(cd.length) }), body: U.rows(cd.map(t => U.row({ text: t.title, sub: `${t.doneKind === 'overtaken' ? 'No longer needed' : 'Looks done'}: ${t.evidence || ''}`,
    actions: (t.todoist && !t.todoistClosed ? U.button({ label: 'Close in Todoist', icon: 'check', attrs: write(() => { t.todoistClosed = true; render(); api('/api/tasks/close', { ids: [t.todoist] }); toast('Closing it in Todoist'); }) }) : '') +
      U.button({ label: "It isn't done", icon: 'undo-2', kind: 'ghost', attrs: write(() => { t.isDone = false; render(); api('/api/plan/done', { id: t.id, undo: true }); }) }) + U.iconButton({ icon: 'x', label: 'Hide', attrs: H(() => { t.seen = true; render(); }) }) }))) }));
  return out.join('');
}
function todayFooter() {
  const p = plan(), c = S.closeout, out = []; if (!p || PREVIEW) return '';
  if (c) out.push(U.group({ icon: 'moon', title: c.date === S.today ? 'Closeout' : 'Last closeout', hint: c.date === S.today ? '' : shortDate(c.date), open: ui.open.closeout === true, toggleAttrs: H(() => { ui.open.closeout = ui.open.closeout !== true; render(); }),
    action: U.button({ label: 'Open the daily note', icon: 'book-open', kind: 'ghost', attrs: H(() => openNote(c.note)) }),
    body: (c.summary ? U.section({ label: 'What the closeout did', body: U.prose(c.summary) }) : '') + ((c.doneToday || []).length ? U.section({ label: 'Done that day', body: U.rows(c.doneToday.map(x => U.row({ lead: U.icon('check', 'sm'), text: typeof x === 'string' ? x : x.text || x.title || '' })), true) }) : '') }));
  if ((p.doneYesterday || []).length) out.push(U.group({ icon: 'history', title: 'Yesterday', count: p.doneYesterday.length, hint: 'done', open: ui.open.yday === true, toggleAttrs: H(() => { ui.open.yday = ui.open.yday !== true; render(); }), body: U.rows(p.doneYesterday.map(x => U.row({ lead: U.icon('check', 'sm'), text: x }))) }));
  return out.join('');
}

function todayTimeline() {
  const p = plan(), bs = p.blocks || [], start = Math.min(8 * 60, ...bs.map(b => hm(b.start))), end = Math.max(17 * 60, ...bs.map(b => hm(b.end))), lab = { meet: 'Meeting', focus: 'Focus', quick: 'Quick tasks' };
  return U.timeline({ start, end, now: nowMin(), blocks: bs.map(b => { const t = p.tasks.find(x => x.id === b.ref), m = p.meetings.find(x => x.id === b.ref);
    return { start: hm(b.start), end: hm(b.end), label: b.label, kind: ['meet', 'focus', 'quick'].includes(b.kind) ? b.kind : 'other', done: !!t?.isDone, sub: `${short(hm(b.start))} to ${short(hm(b.end))} · ${lab[b.kind] || ''}${b.onCalendar ? ' · on calendar' : ''}`,
      attrs: m ? H(() => askAbout('meeting', m)) : t ? H(() => askAbout('task', t)) : '' }; }) });
}

function addTaskField() {
  return ui.adding ? `<div class="ui-card">${U.field({ id: 'addtask', icon: 'plus', placeholder: 'What do you need to do? Return adds it. Shift-Return makes it Now.', attrs: 'data-addtask' })}</div>` : '';
}
document.addEventListener('keydown', async e => {
  const el = e.target.closest?.('[data-addtask]'); if (!el) return;
  if (e.key === 'Escape') { ui.adding = false; return render(); }
  if (e.key !== 'Enter' || !el.value.trim()) return;
  e.preventDefault(); const title = el.value.trim(); ui.adding = false; await api('/api/plan/add', { title, now: e.shiftKey }); toast(e.shiftKey ? `Now: ${title}` : `Added to today: ${title}`); load();
});

function useTool(t) { newChat({ title: t.label }); chatUi.drafts['chat:new'] = `@${t.name} `; render(); focusBox(); }
function toolsModule() {
  const ts = S.tools || []; if (!ts.length) return '';
  return U.module({ title: 'Tools', count: ts.length, src: { label: 'or type @ in a chat' }, gripAttrs: NONE, menuAttrs: NONE, body: ui.open.tools === true
    ? U.rows(ts.map(t => `<div ${H(() => useTool(t))} style="cursor:pointer" title="${esc(t.hint)}">${U.row({ lead: U.icon(t.icon || 'wrench', 'sm'), text: t.label, sub: '@' + t.name })}</div>`), true) + U.button({ label: 'Hide', kind: 'ghost', attrs: H(() => { ui.open.tools = false; render(); }) })
    : U.button({ label: 'Show tools', icon: 'wrench', attrs: H(() => { ui.open.tools = true; render(); }) }) });
}
let at = null;
function atClose() { document.querySelectorAll('.ui-menu.at').forEach(n => n.remove()); at = null; }
function atShow(ta) {
  const m = /(^|[\s(])@([a-z0-9-]*)$/i.exec(ta.value.slice(0, ta.selectionStart)); if (!m) return atClose();
  const q = m[2].toLowerCase(), items = (S.tools || []).filter(t => t.name.includes(q) || t.label.toLowerCase().includes(q)); if (!items.length) return atClose();
  at = { ta, start: ta.selectionStart - m[2].length - 1, items, sel: Math.min(at?.sel || 0, items.length - 1) };
  document.querySelectorAll('.ui-menu.at').forEach(n => n.remove());
  const d = document.createElement('div'); d.innerHTML = U.menu({ title: 'Tools · ↑↓ then Return', items: items.slice(0, 8).map((t, i) => ({ label: `${t.label}  @${t.name}`, icon: i === at.sel ? 'chevron-right' : t.icon || 'wrench', attrs: `data-at="${i}"` })) });
  const el = d.firstChild, r = ta.closest('.ui-composer').getBoundingClientRect(); el.classList.add('at'); $('layer').appendChild(el); lucide.createIcons();
  el.style.left = r.left + 'px'; el.style.top = Math.max(8, r.top - el.offsetHeight - 6) + 'px';
  el.querySelectorAll('[data-at]').forEach(n => n.addEventListener('mousedown', ev => { ev.preventDefault(); atPick(+n.dataset.at); }));
}
function atPick(i) { const st = at, t = st?.items[i]; if (!t) return; const { ta } = st, end = ta.selectionStart;
  ta.value = ta.value.slice(0, st.start) + `@${t.name} ` + ta.value.slice(end); const pos = st.start + t.name.length + 2; ta.setSelectionRange(pos, pos); ta.dispatchEvent(new Event('input', { bubbles: true })); atClose(); ta.focus(); }
function atKey(e) { if (!at) return false; const n = Math.min(at.items.length, 8);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); at.sel = (at.sel + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; atShow(at.ta); return true; }
  if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); atPick(at.sel); return true; }
  if (e.key === 'Escape') { e.preventDefault(); atClose(); return true; } return false; }

const notes = { q: '', list: null, loading: false, open: {} };
const openNote = rel => setDeck('note:' + rel);
function renderVault() {
  if (!notes.list && !notes.loading) { notes.loading = true; api('/api/vault/find?q=' + encodeURIComponent(notes.q)).then(r => { notes.list = r.notes; notes.loading = false; render(); const el = $('vfind'); if (el && notes.q) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }); }
  return `<div class="ui-col">${U.pageHead({ title: 'Notes', sub: 'Your vault. Newest first.' })}<div class="ui-card">${U.field({ id: 'vfind', placeholder: 'Search by name or folder, for example daily, Pitt, memory', value: notes.q, attrs: 'data-vfind' })}
    ${notes.list ? (notes.list.length ? U.rows(notes.list.map(n => `<div ${H(() => openNote(n.path))} style="cursor:pointer">${U.row({ lead: U.icon('file-text', 'sm'), text: n.path.split('/').pop().replace(/\.md$/, ''), sub: n.path, meta: U.time(when(new Date(n.mtime).toISOString())) })}</div>`)) : U.empty({ icon: 'search', title: 'No notes match', text: 'Try a folder name.' })) : U.empty({ busy: true, title: 'Reading the vault', text: '' })}</div></div>`;
}
let vfT; document.addEventListener('input', e => { if (!e.target.closest?.('[data-vfind]')) return; clearTimeout(vfT); const v = e.target.value; vfT = setTimeout(() => { notes.q = v; notes.list = null; render(); }, 250); });
async function loadNote(rel) { notes.open[rel] = { loading: true }; try { notes.open[rel] = await api('/api/vault/file?path=' + encodeURIComponent(rel)); } catch (e) { notes.open[rel] = { error: e.message }; } render(); }
function renderNote() {
  const rel = ui.deck.slice(5), n = notes.open[rel], title = rel.split('/').pop().replace(/\.md$/, ''), back = U.button({ label: 'All notes', icon: 'arrow-left', kind: 'ghost', attrs: H(() => setDeck('vault')) });
  if (!n) { loadNote(rel); }
  if (!n || n.loading) return `<div class="ui-col">${U.pageHead({ title, sub: 'Vault note', actions: back })}<div class="ui-card">${U.empty({ busy: true, title: 'Loading', text: rel })}</div></div>`;
  if (n.error) return `<div class="ui-col">${U.pageHead({ title, sub: 'Vault note', actions: back })}<div class="ui-card">${U.empty({ icon: 'triangle-alert', title: "Couldn't open it", text: n.error })}</div></div>`;
  const fm = n.text.match(/^---\n[\s\S]*?\n---\n/)?.[0] || '';
  return `<div class="ui-col">${U.pageHead({ title, sub: n.path || rel, actions: back + '<span class="ui-grow"></span>' + (n.editing
      ? U.button({ label: 'Cancel', kind: 'ghost', attrs: H(() => { n.editing = false; render(); }) }) + U.button({ label: 'Save', icon: 'check', kind: 'primary', title: 'Saving commits it to the vault as your edit', attrs: H(async () => { const t = $('nedit')?.value ?? n.text; const r = await api('/api/vault/file', { path: rel, text: t, mtime: n.mtime }); Object.assign(n, { text: t, mtime: r.mtime, editing: false }); toast('Saved to the vault'); render(); }) })
      : U.button({ label: 'Reload', icon: 'refresh-cw', kind: 'ghost', attrs: H(() => loadNote(rel)) }) + U.button({ label: 'Edit', icon: 'pencil', attrs: H(() => { n.editing = true; render(); setTimeout(() => $('nedit')?.focus(), 20); }) })) })}
    <div class="ui-card">${n.editing ? U.textarea({ id: 'nedit', value: n.text, rows: 28 }) : (fm ? `<details class="ui-details"><summary>Properties</summary><pre>${esc(fm)}</pre></details>` : '') + U.prose(n.text.slice(fm.length))}</div></div>`;
}
