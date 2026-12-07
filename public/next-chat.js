const chatUi = { drafts: {}, attach: {}, art: {}, qsel: {}, chrome: {}, fresh: null, focus: false, queue: (() => { try { return JSON.parse(localStorage.getItem('helm.next.queue')) || {}; } catch { return {}; } })(), sending: {} };
const saveQueue = () => store.set('helm.next.queue', Object.fromEntries(Object.entries(chatUi.queue).filter(([, q]) => q.length).map(([k, q]) => [k, q.map(x => ({ text: x.text }))])));
const KIND_LABEL = { task: 'Task', message: 'Message', meeting: 'Meeting', 'roadmap area': 'Roadmap area', decision: 'Decision' };
const DEFAULT_PROMPTS = {
  task: ['Draft what this needs', "What's the latest on this?", 'Break this into steps'], message: ['Draft a reply', "What's the context behind this?", 'Turn this into a task'],
  meeting: ['Prep me for this meeting', 'What should I ask for?', 'Draft an agenda'], 'roadmap area': ['What changed this week?', "What's at risk?", 'Draft a status update'],
  decision: ['What are my options here?', 'What would you do, and why?', 'Draft the message this needs'], chat: ['What should I do next?', 'Chart something from BigQuery', 'Draft a message'],
};
const chatId = () => (ui.deck.startsWith('chat:') && ui.deck !== 'chat:new' && ui.deck[5] !== '@' ? ui.deck.slice(5) : null);

const tabKey = () => (ui.deck.startsWith('chat:') && ui.deck !== 'chat:new' ? ui.deck.slice(5) : null);

const fresh = () => (ui.deck[5] === '@' ? tabs.items[ui.deck.slice(5)] : chatUi.fresh) || null;
const chatOnDeck = () => S.chats[chatId()] || null;
const chatsFor = id => Object.values(S.chats).filter(c => c.anchor?.id === id && c.messages.length).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
const lastAt = c => c.messages[c.messages.length - 1]?.at || c.createdAt;
const pendingFor = c => (S.approvals || []).filter(a => a.state === 'pending' && a.chatId === c.id);
const when = iso => { if (!iso) return ''; const d = new Date(iso), t = clock(iso), days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5); return days === 0 ? t : days === 1 ? 'Yesterday ' + t : d.toLocaleDateString([], { month: 'short', day: 'numeric' }); };
const fmtK = n => (n >= 1e6 ? (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M' : n >= 1000 ? Math.round(n / 1000) + 'k' : String(n));
function quickTitle(text) {
  let t = String(text || '').replace(/(^|\s)@[\w-]+/g, ' ').replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim(); if (!t) return 'Ask Claude';
  if (t.length > 48) { t = t.slice(0, 48); const sp = t.lastIndexOf(' '); if (sp > 24) t = t.slice(0, sp); t = t.replace(/[\s,.;:–-]+$/, '') + '…'; }
  return t[0].toUpperCase() + t.slice(1);
}
const focusBox = () => setTimeout(() => document.querySelector('.ui-composer textarea')?.focus(), 30);

const MAX_TABS = 5;
const tabs = (() => { try { return JSON.parse(localStorage.getItem('helm.next.tabs')) || { open: [], parked: [], seen: {} }; } catch { return { open: [], parked: [], seen: {} }; } })();
tabs.items ||= {};
const KIND_ICON = { task: 'target', message: 'mail', meeting: 'video', 'roadmap area': 'map', decision: 'flag' };
const tabLive = k => (k[0] === '@' ? !!tabs.items[k] : !!S.chats[k]);
const tabTitle = k => (k[0] === '@' ? tabs.items[k]?.title : S.chats[k]?.title) || 'a tab';
const openTab = k => (k[0] === '@' ? (tabs.items[k] && (addTab(k), setDeck('chat:' + k), focusBox())) : openChat(k));
const saveTabs = () => { try { localStorage.setItem('helm.next.tabs', JSON.stringify(tabs)); } catch {} };
function addTab(id) {
  tabs.parked = tabs.parked.filter(x => x !== id); tabs.seen[id] = { at: Date.now(), n: S.chats[id]?.messages.length || 0 };
  if (!tabs.open.includes(id)) tabs.open.push(id);
  while (tabs.open.length > MAX_TABS) {
    const busy = x => S.chats[x]?.status === 'running' || (S.chats[x] && pendingFor(S.chats[x]).length), others = tabs.open.filter(x => x !== id);
    const pool = others.some(x => !busy(x)) ? others.filter(x => !busy(x)) : others, stale = pool.sort((a, b) => (tabs.seen[a]?.at || 0) - (tabs.seen[b]?.at || 0))[0];
    tabs.open = tabs.open.filter(x => x !== stale); tabs.parked = [stale, ...tabs.parked.filter(x => x !== stale)].slice(0, 20);
    const t = tabTitle(stale); setTimeout(() => toast(`Parked "${t.slice(0, 40)}" to keep it to ${MAX_TABS} tabs. It is at the top of Chats.`, () => openTab(stale)), 60);
  }
  saveTabs();
}
function closeTab(id) { const i = tabs.open.indexOf(id); if (i < 0) return; tabs.open.splice(i, 1); if (id[0] === '@') delete tabs.items[id]; saveTabs(); if (tabKey() === id) { const next = tabs.open[Math.min(i, tabs.open.length - 1)]; next ? openTab(next) : setDeck(ui.page); } else render(); }
function parkTab(id) { tabs.open = tabs.open.filter(x => x !== id); tabs.parked = [id, ...tabs.parked.filter(x => x !== id)]; saveTabs(); if (tabKey() === id) setDeck(ui.page); else render(); }
const PAGE = { setup: ['Setup', 'settings'], today: ['Today', 'sun'], schedule: ['Schedule', 'calendar'], tasks: ['Tasks', 'list-checks'], roadmap: ['Roadmap', 'map'], inbox: ['Inbox', 'inbox'], usage: ['Usage', 'gauge'], backlog: ['Backlog', 'list-todo'], vault: ['Notes', 'book-open'] };
function renderStrip() {
  const on = tabKey(), isChat = ui.deck.startsWith('chat:'), [label, icon] = PAGE[ui.page] || (String(ui.page).startsWith('note:') ? [ui.page.split('/').pop().replace(/\.md$/, '').slice(0, 24), 'file-text'] : PAGE.today);
  tabs.open = tabs.open.filter(tabLive); tabs.parked = tabs.parked.filter(tabLive);
  if (on && tabLive(on) && !tabs.open.includes(on)) addTab(on);
  if (on && tabs.seen[on]) tabs.seen[on].n = S.chats[on]?.messages.length || 0;
  const items = tabs.open.map(id => { if (id[0] === '@') { const it = tabs.items[id]; return { label: it.title, icon: KIND_ICON[it.kind] || 'file-text', active: id === on, attrs: H(() => openTab(id)), closeAttrs: H(e => { e.stopPropagation(); closeTab(id); }) }; }
    const c = S.chats[id], k = c.anchor?.kind;
    return { label: c.title, icon: c.jobId ? 'sparkles' : KIND_ICON[k] || 'message-circle', active: id === on,
      state: c.status === 'running' ? 'running' : pendingFor(c).length ? 'waiting' : id !== on && c.messages.length > (tabs.seen[id]?.n || 0) ? 'new' : '', attrs: H(() => openChat(id)), closeAttrs: H(e => { e.stopPropagation(); closeTab(id); }) }; });
  if (ui.deck === 'chat:new') items.push({ label: 'New chat', icon: 'plus', active: true, attrs: '', closeAttrs: H(() => setDeck(ui.page)) });
  return U.chatTabs({ home: { label, icon, active: !isChat, attrs: H(() => setDeck(ui.page)) }, items, onNew: PREVIEW ? NONE : H(() => newChat()),
    parked: { count: tabs.parked.length, attrs: H(() => { ui.tab = 'chats'; store.set('helm.next.tab', 'chats'); render(); }) } });
}
function openChat(id) { if (!S.chats[id]) return; chatUi.fresh = null; addTab(id); setDeck('chat:' + id); focusBox(); }

function newChat({ anchor = null, kind = 'chat', title = 'Ask Claude', prompts = null } = {}) { chatUi.fresh = { anchor: anchor ? { ...anchor, kind } : null, kind, title, prompts }; setDeck('chat:new'); focusBox(); }

function askAbout(kind, item, title) {
  const c = chatsFor(item.id)[0]; if (c) return openChat(c.id);
  const key = '@' + item.id; chatUi.fresh = null;
  tabs.items[key] = { anchor: { ...item, kind }, kind, title: title || item.title || item.subj || item.text || 'Item', prompts: item.prompts || null };
  addTab(key); setDeck('chat:' + key);
}

async function claudeAction(kind, item, title) { const r = await api('/api/action', { kind, item, title }); await load(); if (r.job?.chatId) openChat(r.job.chatId); }
function claudeMenu(e, el, item, kind) {
  openMenu(e, el, 'Claude', [{ label: 'Do it', icon: 'wand-2', run: () => claudeAction('do', { kind, ...item }) }, { label: 'Draft it', icon: 'pen-line', run: () => claudeAction('draft', { kind, ...item }) },
    { label: 'Look into it', icon: 'search', run: () => claudeAction('look', { kind, ...item }) }, { label: 'Ask about it', icon: 'message-circle', run: () => askAbout(kind, item) }]);
}

async function sendChat(text, imgs = [], extra = {}) {
  const c = chatOnDeck(), key = ui.deck, images = imgs.map(({ mediaType, data }) => ({ mediaType, data }));

  if (c?.status === 'running') { (chatUi.queue[c.id] ||= []).push({ text, imgs }); saveQueue(); return render(); }
  const mine = { role: 'user', text, images: imgs.map(a => a.preview), at: new Date().toISOString() };
  if (c) { c.messages.push(mine, { role: 'assistant', text: '' }); c.status = 'running'; c.statusText = 'Thinking'; render(); scrollEnd(); return api('/api/chat', { chatId: c.id, text, images, chrome: !!c.chrome, ...extra }); }
  const f = fresh() || { kind: 'chat', title: 'Ask Claude' }, title = f.anchor ? f.title : quickTitle(text), from = tabKey();
  const r = await api('/api/chat', { anchor: f.anchor, title, text, images, chrome: !!chatUi.chrome[key], workspace: wsNow()?.id || S.rig.workspaces[0].id, ...extra });
  S.chats[r.chatId] = { id: r.chatId, title, anchor: f.anchor, messages: [mine, { role: 'assistant', text: '' }], status: 'running', statusText: 'Thinking', createdAt: new Date().toISOString(), chrome: !!chatUi.chrome[key] };
  chatUi.fresh = null;
  if (from && from[0] === '@') { const i = tabs.open.indexOf(from); if (i >= 0) tabs.open[i] = r.chatId; delete tabs.items[from]; }
  addTab(r.chatId); setDeck('chat:' + r.chatId); scrollEnd(); focusBox();
}

function flushQueues() {
  for (const [id, q] of Object.entries(chatUi.queue)) {
    const c = S.chats[id]; if (!c) { delete chatUi.queue[id]; saveQueue(); continue; }
    if (!q.length || c.status === 'running' || chatUi.sending[id] || pendingFor(c).length) continue;
    const { text, imgs = [] } = q.shift(); saveQueue(); chatUi.sending[id] = true;
    c.messages.push({ role: 'user', text, images: imgs.map(a => a.preview), at: new Date().toISOString() }, { role: 'assistant', text: '' }); c.status = 'running'; c.statusText = 'Thinking';
    api('/api/chat', { chatId: id, text, images: imgs.map(({ mediaType, data }) => ({ mediaType, data })), chrome: !!c.chrome }).catch(() => { q.unshift({ text, imgs }); saveQueue(); }).finally(() => { delete chatUi.sending[id]; });
    if (chatId() === id) scrollEnd();
  }
}

function sendNow(c, i) { const q = chatUi.queue[c.id]; q.unshift(q.splice(i, 1)[0]); saveQueue(); api('/api/chat/stop', { chatId: c.id }); toast('Stopping this reply and sending yours.'); }
function sendFromBox() {
  const ta = document.querySelector('.ui-composer textarea'), key = ui.deck, text = ta?.value.trim() || '', imgs = chatUi.attach[key] || [];
  if (!text && !imgs.length) return;
  chatUi.drafts[key] = ''; chatUi.attach[key] = []; if (ta) ta.value = '';
  sendChat(text, imgs);
}
const scrollEnd = () => setTimeout(() => { const d = $('deck'); d.scrollTop = d.scrollHeight; }, 20);

let liveT = null;
function chatLive(id) {
  if (chatId() !== id) return;
  clearTimeout(liveT);
  liveT = setTimeout(() => {
    const c = S.chats[id], el = $('live-' + id), st = $('cstatus-' + id); if (!c || !el) return render();
    const last = c.messages[c.messages.length - 1], d = $('deck'), near = d.scrollHeight - d.scrollTop - d.clientHeight < 180;
    el.innerHTML = U.prose(last.text); if (last.text) $('box-' + id)?.removeAttribute('hidden');
    if (st) st.querySelector('span:last-child').textContent = c.statusText || 'Thinking';
    if (near) d.scrollTop = d.scrollHeight;
  }, 60);
}

const answer = (a, body) => api('/api/approval', { id: a.id, ...body });
function approvalCard(a, showOpen) {
  if (a.kind === 'question') return questionCard(a, showOpen);
  const g = a.grant;
  return U.approval({ app: a.app, summary: a.summary, forTitle: showOpen ? a.title : '', note: a.tool === 'Bash' ? a.input?.description : '', detailLabel: a.tool === 'Bash' ? 'Exact command' : 'Exact request',
    detail: (a.tool === 'Bash' ? String(a.input?.command || '') : JSON.stringify(a.input, null, 1)).slice(0, 3000),
    actions: U.button({ label: 'Approve', icon: 'check', kind: 'primary', attrs: H(() => answer(a, { decision: 'approve' })) }) +
      (g && a.chatId ? U.button({ label: `Allow ${g.label} in this chat`, title: 'Approve this, and stop asking for it for the rest of this chat. Sends, deletes and risky commands still ask.', attrs: H(() => answer(a, { decision: 'approve', scope: 'chat' })) }) : '') +
      (g && !g.noAlways ? U.button({ label: `Always allow ${g.label}`, title: 'Approve this, and never ask again for it in any chat. Take it back on the Usage page.', attrs: H(() => { answer(a, { decision: 'approve', scope: 'always' }); toast('Saved. Take it back on the Usage page.'); }) }) : '') +
      (a.editable?.length ? U.button({ label: 'Edit, then approve', icon: 'pencil', title: 'Fix the wording, then approve your version. Who it goes to stays the same.', attrs: H(() => editApproval(a)) }) : '') +
      U.button({ label: 'Reject', kind: 'ghost', attrs: H(() => rejectApproval(a)) }) + (showOpen && a.chatId ? U.button({ label: 'Open chat', kind: 'ghost', attrs: H(() => openChat(a.chatId)) }) : '') });
}
function questionCard(a, showOpen) {
  const sel = (chatUi.qsel[a.id] ||= {}), qs = a.questions || [], quick = qs.length === 1 && !qs[0].multiSelect;
  const answers = () => Object.fromEntries(qs.map((q, i) => { const s = sel[i] || {}, v = [...(s.picks || [])]; if (s.other?.trim()) v.push(s.other.trim()); return [q.question, q.multiSelect ? v : v[0] || '']; }));
  const done = () => qs.every((q, i) => (sel[i]?.picks || []).length || sel[i]?.other?.trim());
  const send = async () => { if (!done()) return toast('Answer every question first'); const r = await answer(a, { decision: 'approve', answers: answers() }); if (!r.ok) toast('That question was already answered'); delete chatUi.qsel[a.id]; };
  const pick = (i, label) => { const s = (sel[i] ||= {}), q = qs[i];
    if (q.multiSelect) { const p = new Set(s.picks || []); p.has(label) ? p.delete(label) : p.add(label); s.picks = [...p]; } else { s.picks = [label]; s.other = ''; }
    if (quick) return send(); render(); };
  return U.question({ forTitle: showOpen ? a.title : '', questions: qs.map((q, i) => ({ header: q.header, text: q.question, multi: q.multiSelect,
      options: q.options.map(o => ({ label: o.label, description: o.description, preview: o.preview, on: (sel[i]?.picks || []).includes(o.label), attrs: H(() => pick(i, o.label)) })),
      other: { value: sel[i]?.other || '', attrs: `data-qother="${esc(a.id)}:${i}"` } })),
    actions: U.button({ label: 'Send answer', icon: 'send', kind: 'primary', attrs: H(send) }) + U.button({ label: 'Skip', kind: 'ghost', title: 'Claude goes with its own best guess', attrs: H(() => answer(a, { decision: 'reject', note: '' })) }) +
      (showOpen && a.chatId ? U.button({ label: 'Open chat', kind: 'ghost', attrs: H(() => openChat(a.chatId)) }) : '') });
}
document.addEventListener('input', e => {
  const el = e.target.closest?.('[data-qother]'); if (!el) return;
  const [id, i] = el.dataset.qother.split(':'), s = ((chatUi.qsel[id] ||= {})[i] ||= {});
  s.other = el.value; if (el.value.trim() && !(S.approvals.find(x => x.id === id)?.questions?.[i]?.multiSelect)) s.picks = [];
});

function editApproval(a) {
  const f = a.editable || [];
  openModal(M => U.modal({ title: 'Edit, then approve', text: a.summary,
    body: f.map((x, i) => U.section({ label: x.label, body: U.textarea({ id: 'ape' + i, value: x.value, rows: Math.min(12, Math.max(3, String(x.value).split('\n').length + 1)) }) +
      `<details class="ui-details"><summary>Claude's version</summary><pre>${esc(x.value)}</pre></details>` })).join('') + U.notice({ text: 'Claude is told what you changed with your next message, so later drafts follow it.' }),
    actions: U.button({ label: 'Cancel', kind: 'ghost', attrs: M(closeModal) }) + U.button({ label: 'Approve my version', icon: 'check', kind: 'primary', attrs: M(async () => {
      const edits = {}; f.forEach((x, i) => { const v = $('ape' + i)?.value; if (v != null && v !== x.value) edits[x.path] = v; });
      closeModal(); const r = await answer(a, { decision: 'approve', edits }); toast(!r.ok ? 'That card was already answered' : Object.keys(edits).length ? 'Approved with your edits' : 'Approved'); }) }) }));
}
function rejectApproval(a) {
  openModal(M => U.modal({ title: 'Reject this?', text: a.summary, body: U.textarea({ id: 'rj', placeholder: 'Optional: why, or what to do instead', rows: 3 }),
    actions: U.button({ label: 'Cancel', kind: 'ghost', attrs: M(closeModal) }) + U.button({ label: 'Reject', kind: 'primary', attrs: M(() => { answer(a, { decision: 'reject', note: $('rj').value }); closeModal(); }) }) }));
  setTimeout(() => $('rj')?.focus(), 30);
}

function wrapUpModal({ title, what, onPick }) {
  openModal(M => U.modal({ title: 'Wrap up: ' + title, text: what, body: U.textarea({ id: 'wrapnote', placeholder: "What happened, or why you're closing it (optional)", rows: 3 }),
    actions: U.button({ label: 'Cancel', kind: 'ghost', attrs: M(closeModal) }) + '<span class="ui-grow"></span>' +
      U.button({ label: 'Close it', icon: 'circle-slash', title: 'Not doing it; your note says why', attrs: M(() => { const n = $('wrapnote')?.value || ''; closeModal(); onPick('closed', n); }) }) +
      U.button({ label: 'Done', icon: 'check', kind: 'primary', attrs: M(() => { const n = $('wrapnote')?.value || ''; closeModal(); onPick('done', n); }) }) }));
  setTimeout(() => $('wrapnote')?.focus(), 30);
}
function wrapChat(c) {
  const a = c.anchor, kind = { task: 'task', message: 'message', meeting: 'meeting', 'roadmap area': 'area' }[a?.kind] || (a ? 'note' : 'chat'), title = a?.title || a?.subj || c.title;
  const what = kind === 'task' ? 'Done marks the task done (and closes it in Todoist after a minute if it has one). Close drops it from today with your reason.' : kind === 'message' ? 'Moves the message to Handled.'
    : kind === 'chat' ? 'Marks this chat finished. It stays in your chat list.' : 'Notes it as handled so the plan stops bringing it back.';
  wrapUpModal({ title, what, onPick: async (outcome, note) => {
    const args = { chatId: c.id, kind, ref: a?.id || c.id, title, outcome, note };
    c.wrapped = { outcome, note, at: new Date().toISOString() }; closeTab(c.id); await api('/api/chat/wrapup', args);
    toast(`${outcome === 'done' ? 'Done' : 'Closed'}: ${title}`, async () => { delete c.wrapped; await api('/api/chat/wrapup', { ...args, undo: true }); openChat(c.id); });
  } });
}

let charts = [];
function artifactHtml(p, c, openDefault) {
  const open = chatUi.art[p.id] ?? openDefault;
  const body = (p.type === 'chart' && p.chart ? `<div class="ui-chart"><canvas id="cv-${esc(p.id)}"></canvas></div>` : '') +
    (p.type === 'table' && p.table ? U.table({ columns: p.table.columns, rows: p.table.rows }) : '') +
    (p.type === 'jira' ? (p.ticket?.key ? U.notice({ icon: 'ticket', text: `${p.ticket.key} is in Jira.`, action: U.button({ label: 'Open ticket', attrs: H(() => openTicket(p.ticket.key)) }) })
      : U.notice({ icon: 'ticket', text: { html: `<b>${esc(p.ticket?.summary || 'Ticket draft')}</b> · a draft, not in Jira yet` }, action: U.button({ label: 'Open draft', icon: 'panel-right-open', kind: 'soft', attrs: H(() => openDraft(p.id)) }) })) : '') +
    (p.markdown ? (p.editedBy === 'owner' ? U.notice({ text: 'Edited by you' }) : '') + U.prose(p.markdown) : '') +
    ((p.links || []).length ? `<div class="ui-prompts">${p.links.map(l => (/^https?:/.test(l.href) ? `<a class="ui-chip" href="${esc(l.href)}" target="_blank" rel="noopener">${esc(l.label)}</a>` : '')).join('')}</div>` : '');
  const editing = chatUi.artEdit === p.id, canEdit = open && p.type !== 'jira' && (p.type === 'markdown' || p.markdown);
  return U.artifact({ title: p.title, kind: p.type, open, toggleAttrs: H(() => { chatUi.art[p.id] = !open; render(); }),
    body: editing ? U.textarea({ id: 'pedit', value: p.markdown || '', rows: 14 }) + U.notice({ text: 'Claude sees your version with your next message.' }) : body,
    actions: !canEdit ? '' : editing ? U.button({ label: 'Cancel', kind: 'ghost', attrs: H(() => { chatUi.artEdit = null; render(); }) }) + U.button({ label: 'Save', icon: 'check', kind: 'primary', attrs: H(async () => { const t = $('pedit').value; p.markdown = t; p.editedBy = 'owner'; chatUi.artEdit = null; render(); await api('/api/panel/save', { id: p.id, markdown: t }); toast('Saved. Claude sees your version with your next message.'); }) })
      : U.button({ label: 'Edit', icon: 'pencil', kind: 'ghost', attrs: H(() => { chatUi.artEdit = p.id; render(); setTimeout(() => $('pedit')?.focus(), 20); }) }) });
}
function drawCharts(c) {
  charts.forEach(x => x.destroy()); charts = [];
  if (!c || !window.Chart) return;
  const pal = ['#1D4FAE', '#2F7A4F', '#B7791F', '#A8392F', '#4E8FB0', '#7AD8F4'];
  for (const q of (S.panels || []).filter(p => p.type === 'chart' && p.chart && (p.chatId === c.id || (c.jobId && p.jobId === c.jobId)))) {
    const cv = $('cv-' + q.id); if (!cv) continue; const pie = q.chart.kind === 'pie' || q.chart.kind === 'doughnut';
    charts.push(new Chart(cv, { type: q.chart.kind, data: { labels: q.chart.labels, datasets: q.chart.series.map((s, i) => ({ label: s.name, data: s.values, backgroundColor: pie ? pal : pal[i % pal.length] + (q.chart.kind === 'line' ? '33' : 'CC'), borderColor: pal[i % pal.length], borderWidth: q.chart.kind === 'line' ? 2 : 0, borderRadius: 4, tension: .3, fill: q.chart.kind === 'line' })) },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: q.chart.series.length > 1 || pie } }, scales: pie ? {} : { x: { grid: { display: false } }, y: { grid: { color: '#E3ECF7' } } } } }));
  }
}

function rate(runId) {
  if (!runId) return '';
  const cur = S.ratings?.[runId], set = r => { const next = cur === r ? null : r; S.ratings = { ...S.ratings, [runId]: next }; if (!next) delete S.ratings[runId]; api('/api/feedback', { runId, rating: next }); render(); };
  return `<div class="ui-msg-foot">${U.iconButton({ icon: 'thumbs-up', label: 'Good answer', on: cur === 'good', attrs: H(() => set('good')) })}${U.iconButton({ icon: 'thumbs-down', label: 'Bad answer', on: cur === 'bad', attrs: H(() => set('bad')) })}</div>`;
}
function renderChat() {
  const c = chatOnDeck(), f = c ? null : fresh() || { kind: 'chat', title: 'Ask Claude' }, key = ui.deck;
  if (chatId() && !c) return `<div class="ui-col">${U.pageHead({ title: 'Chat' })}<div class="ui-card">${U.empty({ icon: 'message-circle', title: 'This chat is gone', text: 'It may have been cleared. Start a new one.', action: U.button({ label: 'New chat', icon: 'plus', attrs: H(() => newChat()) }) })}</div></div>`;
  const a = c ? c.anchor : f.anchor, kind = a?.kind || 'chat', running = c?.status === 'running', msgs = c?.messages || [], empty = !msgs.length;
  const others = a?.id ? chatsFor(a.id).filter(x => x.id !== c?.id) : [], panels = c ? (S.panels || []).filter(p => p.chatId === c.id || (c.jobId && p.jobId === c.jobId)) : [];
  const link = a && (a.href || a.cal || (a.links || [])[0]?.href || (a.todoist && 'https://app.todoist.com/app/task/' + a.todoist));

  const head = U.pageHead({ title: a ? KIND_LABEL[kind] || 'Item' : c?.title && c.title !== 'Ask Claude' ? c.title : 'What do you need?', sub: a ? (c ? 'and its chat with Claude' : 'ask Claude about it below') : 'Claude',
    actions: '<span class="ui-grow"></span>' + (a && bearingsKeys(a).length ? U.button({ label: 'Bearings', icon: 'compass', kind: 'ghost', title: "What Helm's store knows about this: where it came from, what it is linked to, what you chose", attrs: H(() => openBearings(a)) }) : '') + (others.length ? U.button({ label: `Earlier chats ${others.length}`, kind: 'ghost', attrs: H((e, el) => openMenu(e, el, 'Earlier chats about this', others.map(x => ({ label: `${x.title} · ${when(x.createdAt)}`, icon: 'message-circle', run: () => openChat(x.id) })))) }) : '') +
      (c && !c.wrapped && msgs.length && !running ? U.button({ label: 'Wrap up', icon: 'flag', title: 'Mark this done, or close it with a reason', attrs: H(() => wrapChat(c)) }) : '') });
  const about = a ? itemHead(a) + connectedHtml(a) : '';
  const thread = msgs.map((m, i) => (m.role === 'user'
    ? (c.jobId && i === 0 ? U.notice({ icon: 'sparkles', text: 'Claude action: ' + c.title }) : U.message({ role: 'user', text: m.text, images: m.images, note: m.with ? `With ${m.with} attached` : '' }))
    : U.message({ role: 'claude', text: m.text, did: m.did, id: i === msgs.length - 1 ? c.id : null, foot: m.streaming || (running && i === msgs.length - 1) ? '' : rate(m.runId) }))).join('') +
    (running ? U.working({ text: c.statusText, id: 'cstatus-' + c.id }) : '') + (c ? pendingFor(c).map(x => approvalCard(x)).join('') : '') + panels.map((p, i) => artifactHtml(p, c, i === panels.length - 1)).join('');
  const prompts = empty ? U.prompts(((f?.prompts?.length ? f.prompts : DEFAULT_PROMPTS[kind] || DEFAULT_PROMPTS.chat)).slice(0, 3).map(p => ({ label: p, attrs: H(() => sendChat(p)) }))) : '';

  const gs = (c && S.grants?.[c.id]) || [], cx = c?.context, w = c?.wrapped, chromeOn = c ? !!c.chrome : !!chatUi.chrome[key];
  const meta = [gs.length ? `<span>${U.icon('shield-check', 'sm')} Allowed in this chat without asking: ${gs.map(g => esc(g.label)).join(', ')} ${U.button({ label: 'Take back', kind: 'ghost', attrs: H(() => { api('/api/grants/clear', { chatId: c.id }); toast('Taken back. Claude asks again in this chat.'); }) })}</span>` : '',
    cx?.used && cx.window ? `<span title="How full this conversation is. Near the top, Claude summarizes older turns to keep going; a new chat starts fresh.">Context ${fmtK(cx.used)} of ${fmtK(cx.window)}</span>` : '',
    w ? `<span>Wrapped up ${esc(when(w.at))}: ${w.outcome === 'done' ? 'done' : 'closed'}${w.note ? ' · ' + esc(w.note) : ''}</span>` : ''].filter(Boolean).join('');
  const queued = (c && chatUi.queue[c.id]) || [];
  const queueHtml = queued.length ? `<div class="ui-queued">${queued.map((x, i) => U.notice({ icon: 'clock', text: { html: `<b>Queued${queued.length > 1 ? ' ' + (i + 1) : ''}:</b> ${esc(x.text.slice(0, 160))}${(x.imgs || []).length ? ` (${x.imgs.length} image${x.imgs.length > 1 ? 's' : ''})` : ''}` },
    action: (running ? U.button({ label: 'Send now', kind: 'ghost', title: 'Stops the reply in progress and sends this', attrs: H(() => sendNow(c, i)) }) : '') + U.iconButton({ icon: 'x', label: 'Remove from the queue', attrs: H(() => { queued.splice(i, 1); saveQueue(); render(); }) }) })).join('')}</div>` : '';
  const box = U.composer({ placeholder: running ? 'Type your next message. It sends when Claude finishes.' : msgs.length ? 'Reply to Claude…' : a ? 'Ask Claude about this, or pick one above' : 'Ask Claude anything. Paste screenshots with ⌘V.', value: chatUi.drafts[key] || '', running,
    above: queueHtml + (meta ? `<div class="ui-composer-meta">${meta}</div>` : ''), attach: (chatUi.attach[key] || []).map((x, i) => U.thumb({ src: x.preview, removeAttrs: H(() => { chatUi.attach[key].splice(i, 1); render(); }) })).join(''),
    tools: c?.jobId ? '' : U.toggle({ label: chromeOn ? 'Chrome on' : 'Chrome', icon: 'globe', on: chromeOn, title: chromeOn ? 'Claude can read pages in your Chrome and asks before every click or keystroke. Click to turn off.' : 'Let Claude work in your Chrome for this chat (asks before every click or keystroke)',
      attrs: H(() => { if (c) { c.chrome = !chromeOn; api('/api/chat', { chatId: c.id, chrome: !chromeOn }); } else chatUi.chrome[key] = !chromeOn; toast(!chromeOn ? 'Chrome on for this chat. Claude asks before every click or keystroke.' : 'Chrome off for this chat.'); render(); }) }),
    sendAttrs: H(sendFromBox), stopAttrs: H(() => api('/api/chat/stop', { chatId: c.id })) });
  return `<div class="ui-col chat">${head}${about}${U.thread(thread + prompts)}${box}</div>`;
}

function bindChat() {
  const ta = document.querySelector('.ui-composer textarea'); if (!ta) return;
  const key = ui.deck, grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, Math.round(innerHeight * 0.4)) + 'px'; };
  grow(); if (chatUi.focus) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
  ta.addEventListener('focus', () => { chatUi.focus = true; }); ta.addEventListener('blur', () => { chatUi.focus = false; });
  ta.addEventListener('input', () => { chatUi.drafts[key] = ta.value; grow(); atShow(ta); });
  ta.addEventListener('blur', () => setTimeout(atClose, 150));
  ta.addEventListener('keydown', e => { if (atKey(e)) return; if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendFromBox(); } });
  ta.addEventListener('paste', e => {
    const files = [...(e.clipboardData?.items || [])].filter(i => i.kind === 'file' && i.type.startsWith('image/')).map(i => i.getAsFile()); if (!files.length) return;
    e.preventDefault();
    files.forEach(f => { const r = new FileReader(); r.onload = () => { (chatUi.attach[key] ||= []).push({ mediaType: f.type, data: String(r.result).split(',')[1], preview: r.result }); chatUi.drafts[key] = ta.value; chatUi.focus = true; render(); }; r.readAsDataURL(f); });
  });
  drawCharts(chatOnDeck());
}

function chatModules() {
  const wsOn = wsNow(), all = Object.values(S.chats).filter(c => c.messages.length && (S.rig.workspaces.length < 2 || !wsOn || !c.workspace || c.workspace === wsOn.id)).sort((a, b) => String(lastAt(b)).localeCompare(String(lastAt(a))));
  const pend = (S.approvals || []).filter(a => a.state === 'pending');
  const row = c => { const p = pendingFor(c).length; return `<div ${H(() => openChat(c.id))} style="cursor:pointer">${U.row({ lead: c.status === 'running' ? U.spinner() : U.icon(c.jobId ? 'sparkles' : c.anchor ? 'file-text' : 'message-circle', 'sm'),
    text: c.title, sub: [c.anchor && KIND_LABEL[c.anchor.kind], when(lastAt(c))].filter(Boolean).join(' · '),
    meta: p ? U.chip({ label: 'Needs your OK', tone: 'warn' }) : c.wrapped ? U.chip({ label: c.wrapped.outcome === 'done' ? 'Done' : 'Closed' }) : chatId() === c.id ? U.chip({ label: 'On deck', tone: 'accent' }) : '' })}</div>`; };
  const itemRow = k => { const it = tabs.items[k]; return `<div ${H(() => openTab(k))} style="cursor:pointer">${U.row({ lead: U.icon(KIND_ICON[it.kind] || 'file-text', 'sm'), text: it.title, sub: KIND_LABEL[it.kind] || 'Item', meta: tabKey() === k ? U.chip({ label: 'On deck', tone: 'accent' }) : '' })}</div>`; };
  const tabRow = k => (k[0] === '@' ? itemRow(k) : row(S.chats[k]));
  const parked = tabs.parked.filter(tabLive), inTabs = tabs.open.filter(tabLive), shown = new Set([...tabs.parked, ...tabs.open]);
  const open = all.filter(c => !c.wrapped && !shown.has(c.id)).slice(0, 12), done = all.filter(c => c.wrapped && !shown.has(c.id)).slice(0, 6);
  return [
    U.module({ title: 'Ask Claude', gripAttrs: NONE, menuAttrs: NONE, body: U.button({ label: 'New chat', icon: 'plus', kind: 'primary', attrs: H(() => newChat()) }) }),
    toolsModule(),
    pend.length ? U.module({ title: 'Waiting on you', count: pend.length, gripAttrs: NONE, menuAttrs: NONE, body: U.rows(pend.slice(0, 5).map(a => `<div ${a.chatId ? H(() => openChat(a.chatId)) : ''} style="cursor:pointer">${U.row({ lead: U.icon(a.kind === 'question' ? 'message-circle-question' : 'shield-alert', 'sm'), text: a.summary, sub: a.title || '' })}</div>`), true) }) : '',
    parked.length ? listModule('Parked', { label: 'Out of the tabs' }, parked.length, parked.map(tabRow)) : '', inTabs.length ? listModule('Open in tabs', { label: `Up to ${MAX_TABS}` }, inTabs.length, inTabs.map(tabRow)) : '',
    listModule('Recent', { label: 'Claude' }, open.length, open.map(row)), done.length ? listModule('Wrapped up', { label: 'Claude' }, done.length, done.map(row)) : ''];
}
