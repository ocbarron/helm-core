const DW = { on: null, stack: [], tix: {}, opts: null, optsP: null, edit: null, bear: {}, bearErr: {}, more: {} };
let DREG = [];
const D = fn => { DREG.push(fn); return `data-d="${DREG.length - 1}"`; };
const drawerOpen = () => !!DW.on;
document.addEventListener('click', e => { const el = e.target.closest?.('#drawer [data-d]'); if (el) { e.preventDefault(); DREG[+el.dataset.d]?.(e, el); } });
function openDrawer(on) { if (DW.on && (DW.on.type !== on.type || DW.on.key !== on.key)) DW.stack.push(DW.on); DW.on = on; DW.edit = null; drawDrawer(); }
function closeDrawer() { DW.on = null; DW.stack = []; DW.edit = null; drawDrawer(); }
function drawerBack() { DW.on = DW.stack.pop() || null; DW.edit = null; drawDrawer(); }
function drawerEsc() { if (DW.edit) { DW.edit = null; drawDrawer(); } else closeDrawer(); }
function drawDrawer() {
  DREG = []; const el = $('drawer'), on = DW.on; if (!on) { el.innerHTML = ''; return; }
  const scroll = el.querySelector('.ui-drawer-body')?.scrollTop || 0, same = el.dataset.on === on.type + on.key;
  el.innerHTML = on.type === 'bearings' ? bearingsDrawer(on) : ticketDrawer(on); el.dataset.on = on.type + on.key;
  if (same) el.querySelector('.ui-drawer-body').scrollTop = scroll; else el.firstChild.style.animationName = '';
  lucide.createIcons();
}
const shell = d => U.drawer({ ...d, closeAttrs: D(closeDrawer), backAttrs: DW.stack.length ? D(drawerBack) : '' });

const jiraUrl = key => `https://${S.jiraSite}/browse/${encodeURIComponent(key)}`;
const TYPE_ICON = { Story: 'bookmark', Task: 'square-check', Bug: 'bug', Incident: 'siren', Epic: 'zap', 'Sub-task': 'list-tree' };
const STATUS_TONE = s => (/done|released|closed/i.test(s) ? 'good' : /progress|review|qa|test/i.test(s) ? 'accent' : /more info|blocked/i.test(s) ? 'warn' : 'neutral');
function jiraOptions() { if (DW.opts) return Promise.resolve(DW.opts);
  return (DW.optsP ||= fetch('/api/jira/options').then(r => r.json()).then(o => { if (o.error) throw new Error(o.error); DW.opts = o; return o; }).catch(e => { DW.optsP = null; throw e; })); }
async function loadTicket(key, force) {
  const c = DW.tix[key]; if (c && !force && (c.loading || c.t)) return;
  DW.tix[key] = { ...c, loading: true, err: null };
  try { const r = await fetch('/api/jira/ticket?key=' + encodeURIComponent(key)), j = await r.json(); if (!r.ok) throw new Error(j.error || 'Could not load the ticket'); DW.tix[key] = { t: j, at: Date.now() }; }
  catch (e) { DW.tix[key] = { ...DW.tix[key], loading: false, err: e.message }; }
  if (DW.on?.key === key) drawDrawer();
}
function openTicket(key) { openDrawer({ type: 'ticket', key }); loadTicket(key); }
function openDraft(panelId) { openDrawer({ type: 'draft', key: panelId }); }
const parentHtml = par => (par ? `<button type="button" class="ui-chip" ${D(() => openTicket(par.key || par))}>${U.appIcon('jira')}${esc(par.key || par)}</button>${par.summary ? ' ' + esc(par.summary) : ''}` : '');
const ticketFacts = (t, draft) => U.facts([{ label: 'Status', value: U.chip({ label: t.status || 'Backlog', tone: STATUS_TONE(t.status || '') }) }, { label: 'Assignee', value: esc(draft ? t.assignee || '' : t.assignee?.name || '') },
  { label: 'Parent', value: parentHtml(t.parent) }, { label: 'Priority', value: esc(t.priority || '') }, { label: 'Sprint', value: esc(draft ? t.sprint || '' : t.sprint?.name || '') }, { label: 'Labels', value: (t.labels || []).map(l => U.chip({ label: l })).join('') }]);
function ticketDrawer(on) {
  if (on.type === 'draft') { const p = (S.panels || []).find(x => x.id === on.key);
    if (!p) return shell({ icon: 'ticket', kind: 'Ticket draft', body: U.empty({ icon: 'ticket', title: 'This draft is gone', text: 'It may have been cleared with its chat.' }) });
    if (p.ticket?.key) { DW.on = { type: 'ticket', key: p.ticket.key }; loadTicket(p.ticket.key); return ticketDrawer(DW.on); }
    const t = p.ticket || {}; if (DW.edit) return ticketEdit(t, true, p);
    return shell({ icon: TYPE_ICON[t.type] || 'ticket', kind: { html: `${esc(t.type || 'Story')} ${U.chip({ label: 'Draft · not in Jira yet', tone: 'warn' })}` }, title: t.summary || 'No summary yet',
      actions: U.button({ label: 'Edit', icon: 'pencil', kind: 'ghost', attrs: D(() => startEdit(t, true)) }) + U.button({ label: 'Create in Jira', icon: 'send', kind: 'primary', attrs: D((e, el) => createFromDraft(p, t, el)) }),
      body: (p.editedBy === 'owner' ? U.notice({ text: 'Edited by you' }) : '') + ticketFacts(t, true) + U.section({ label: 'Description', body: t.description ? U.prose(t.description) : '<span class="ui-none">No description.</span>' }) }); }
  const key = on.key, c = DW.tix[key], open = `<a href="${esc(jiraUrl(key))}" target="_blank" rel="noopener" title="Open in Jira">${esc(key)}</a>`;
  if (!c?.t) return shell({ icon: 'ticket', kind: { html: open }, body: c?.err ? U.empty({ icon: 'triangle-alert', title: "Couldn't load the ticket", text: c.err, action: U.button({ label: 'Try again', attrs: D(() => loadTicket(key, true)) }) }) : U.empty({ busy: true, title: 'Loading from Jira', text: key }) });
  const t = c.t; if (DW.edit) return ticketEdit(t, false);
  return shell({ icon: TYPE_ICON[t.type] || 'ticket', kind: { html: `${esc(t.type)} ${open}` }, title: t.summary,
    actions: U.iconButton({ icon: 'refresh-cw', label: `Reload from Jira (loaded ${ago(new Date(c.at).toISOString())})`, attrs: D(() => loadTicket(key, true)) }) + U.button({ label: 'Edit', icon: 'pencil', kind: 'soft', attrs: D(() => startEdit(t, false)) }),
    body: ticketFacts(t) + U.section({ label: 'Description', body: t.description ? `<div class="ui-prose">${ADF.adfToHtml(t.description, { attachments: t.attachments })}</div>` : '<span class="ui-none">No description.</span>' }) });
}
function startEdit(t, draft) {
  DW.edit = { draft, html: null, f: { type: t.type || 'Story', summary: t.summary || '', status: draft ? t.status || 'Backlog' : '', assignee: draft ? t.assignee || '' : t.assignee?.id || '', priority: t.priority || '',
    parent: draft ? t.parent || '' : t.parent?.key || '', sprint: draft ? t.sprint || '' : t.sprint ? String(t.sprint.id) : '', labels: (t.labels || []).join(', ') } };
  jiraOptions().then(() => { if (DW.edit && DW.edit.html === null) drawDrawer(); }).catch(e => toast("Could not load Jira's lists: " + e.message));
  drawDrawer(); setTimeout(() => document.querySelector('#drawer .ui-form.big input')?.focus(), 30);
}
const RICH_TOOLS = [['bold', 'bold', 'Bold (⌘B)'], ['italic', 'italic', 'Italic (⌘I)'], ['code', 'code', 'Code'], ['h', 'heading', 'Heading'], ['ul', 'list', 'Bullets'], ['ol', 'list-ordered', 'Numbered list'], ['link', 'link', 'Link'], ['out', 'indent-decrease', 'Outdent'], ['in', 'indent-increase', 'Indent']].map(([cmd, icon, label]) => ({ cmd, icon, label }));
function ticketEdit(t, draft, p) {
  const e = DW.edit, f = e.f, o = DW.opts, users = o?.users || [], wait = !o, jf = k => `data-jf="${k}"`;
  const desc = e.html ?? (draft ? (t.description ? ADF.cleanHtml(marked.parse(t.description)) : '') : t.description ? ADF.adfToHtml(t.description, { attachments: t.attachments }) : '');
  const status = draft ? ['Backlog', 'Selected for Development', 'Groomed', 'Needs More Info'].map(s => ({ value: s, label: s }))
    : [{ value: '', label: t.status + ' (now)' }, ...(t.transitions || []).filter(x => x.to !== t.status).map(x => ({ value: x.id, label: x.to === x.name ? x.to : `${x.to} (${x.name})` }))];
  const assignee = [{ value: '', label: 'Unassigned' }, ...(draft ? [...users.map(u => ({ value: u.name, label: u.name })), ...(f.assignee && !users.some(u => u.name === f.assignee) ? [{ value: f.assignee, label: f.assignee + ' (not found)' }] : [])]
    : [...(t.assignee && !users.some(u => u.id === t.assignee.id) ? [{ value: t.assignee.id, label: t.assignee.name }] : []), ...users.map(u => ({ value: u.id, label: u.name }))])];
  const sprint = [{ value: '', label: 'None (backlog)' }, ...(o?.sprints || []).map(s => ({ value: draft ? s.name : s.id, label: s.name + (s.state === 'active' ? ' (current)' : '') })), ...(!draft && t.sprint && !(o?.sprints || []).some(s => s.id === t.sprint.id) ? [{ value: t.sprint.id, label: t.sprint.name }] : [])];
  return shell({ icon: TYPE_ICON[f.type] || 'ticket', kind: draft ? 'Editing the draft' : { html: `Editing ${esc(t.key)}` },
    actions: U.button({ label: 'Cancel', kind: 'ghost', attrs: D(() => { DW.edit = null; drawDrawer(); }) }) + U.button({ label: draft ? 'Save draft' : 'Save to Jira', icon: 'check', kind: 'primary', attrs: D((ev, el) => (draft ? saveDraft(p) : saveTicket(t, el))) }),
    body: U.input({ value: f.summary, placeholder: 'Summary', big: true, attrs: jf('summary') }) +
      `<div class="ui-formgrid">${draft ? U.select({ label: 'Type', value: f.type, options: ['Story', 'Task', 'Bug', 'Incident', 'Epic'].map(x => ({ value: x, label: x })), attrs: jf('type') }) : ''}${U.select({ label: 'Status', value: f.status, options: status, attrs: jf('status') })}` +
      U.select({ label: 'Assignee', value: f.assignee, options: assignee, disabled: wait, attrs: jf('assignee') }) + U.input({ label: 'Parent', value: f.parent, placeholder: 'Epic key, e.g. ABC-2873', options: (o?.epics || []).map(x => ({ value: x.key, label: x.summary })), attrs: jf('parent') }) +
      U.select({ label: 'Priority', value: f.priority, options: [...(draft ? [{ value: '', label: 'Default' }] : []), ...(o?.priorities || [f.priority].filter(Boolean)).map(x => ({ value: x, label: x }))], disabled: wait, attrs: jf('priority') }) +
      U.select({ label: 'Sprint', value: f.sprint, options: sprint, disabled: wait, attrs: jf('sprint') }) + U.input({ label: 'Labels', value: f.labels, placeholder: 'comma, separated', attrs: jf('labels') }) + '</div>' +
      U.section({ label: 'Description', body: U.richtext({ id: 'jdesc', html: desc + (e.html === null && !/<\/p>$/.test(desc) ? '<p><br></p>' : ''), tools: RICH_TOOLS, hint: draft ? 'Saving the draft changes nothing in Jira. Claude sees your version with your next message.' : 'Images, mentions and tables from Jira stay as they are. Saving writes to Jira right away.' }) }) });
}

document.addEventListener('input', e => { const el = e.target; if (!DW.edit || !el.closest?.('#drawer')) return; if (el.dataset?.jf) DW.edit.f[el.dataset.jf] = el.value; if (el.closest('#jdesc')) DW.edit.html = $('jdesc').innerHTML; });
document.addEventListener('change', e => { if (DW.edit && e.target.dataset?.jf && e.target.closest('#drawer')) DW.edit.f[e.target.dataset.jf] = e.target.value; });
document.addEventListener('mousedown', e => { if (e.target.closest?.('.ui-rich [data-cmd]')) e.preventDefault(); });
document.addEventListener('click', e => {
  const b = e.target.closest?.('.ui-rich [data-cmd]'), box = b?.closest('.ui-rich').querySelector('.ui-rich-box'); if (!box) return;
  e.preventDefault(); box.focus(); document.execCommand('defaultParagraphSeparator', false, 'p'); const c = b.dataset.cmd;
  if (c === 'bold' || c === 'italic') document.execCommand(c); else if (c === 'ul') document.execCommand('insertUnorderedList'); else if (c === 'ol') document.execCommand('insertOrderedList');
  else if (c === 'in') document.execCommand('indent'); else if (c === 'out') document.execCommand('outdent');
  else if (c === 'h') document.execCommand('formatBlock', false, document.queryCommandValue('formatBlock').toLowerCase() === 'h3' ? 'p' : 'h3');
  else if (c === 'code') { const s = getSelection(); if (s.rangeCount && !s.isCollapsed) document.execCommand('insertHTML', false, `<code>${esc(s.toString())}</code>&#8203;`); }
  else if (c === 'link') { const u = prompt('Link to (https://…)'); if (u && /^https?:\/\//i.test(u)) document.execCommand('createLink', false, u); }
  if (DW.edit && box.id === 'jdesc') DW.edit.html = box.innerHTML;
});
document.addEventListener('paste', e => { if (e.target.closest?.('.ui-rich-box')) { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')); } });
document.addEventListener('keydown', e => { if (DW.edit && e.key === 'Enter' && (e.metaKey || e.ctrlKey) && e.target.closest?.('#drawer')) { e.preventDefault(); document.querySelector('#drawer .ui-drawer-head .ui-btn.primary')?.click(); } });
const parseLabels = s => [...new Set(String(s || '').split(',').map(x => x.trim().replace(/\s+/g, '-')).filter(Boolean))];
function descAdf() { const box = $('jdesc'), tmp = document.createElement('div'); tmp.innerHTML = box ? box.innerHTML.replace(/​/g, '') : DW.edit?.html || ''; return ADF.domToAdf(tmp); }
const sameDoc = (a, b) => JSON.stringify(ADF.normalize(a?.content || [])) === JSON.stringify(ADF.normalize(b?.content || []));
async function saveTicket(t, btn) {
  const f = DW.edit.f, ch = {};
  if (f.summary.trim() !== t.summary) ch.summary = f.summary.trim();
  if (f.status) ch.status = f.status;
  if (f.assignee !== (t.assignee?.id || '')) ch.assignee = f.assignee || null;
  if (f.priority && f.priority !== t.priority) ch.priority = f.priority;
  if (f.parent.trim().toUpperCase() !== (t.parent?.key || '')) ch.parent = f.parent.trim().toUpperCase() || null;
  if (f.sprint !== (t.sprint ? String(t.sprint.id) : '')) ch.sprint = f.sprint ? +f.sprint : null;
  const labels = parseLabels(f.labels); if (labels.join() !== (t.labels || []).join()) ch.labels = labels;
  if (DW.edit.html !== null) { const d = descAdf(); if (!sameDoc(d, t.description)) ch.description = d.content.length ? d : null; }
  if (!Object.keys(ch).length) { DW.edit = null; drawDrawer(); return toast('No changes'); }
  btn.disabled = true;
  try { const fresh = await api('/api/jira/save', { key: t.key, changes: ch, seen: t.updated }); DW.tix[t.key] = { t: fresh, at: Date.now() }; DW.edit = null; drawDrawer(); toast(`Saved ${t.key} in Jira`); } catch { btn.disabled = false; }
}
async function saveDraft(p) {
  const f = DW.edit.f, t = { ...p.ticket, type: f.type, summary: f.summary.trim(), status: f.status, assignee: f.assignee, priority: f.priority, parent: f.parent.trim().toUpperCase(), sprint: f.sprint, labels: parseLabels(f.labels) };
  if (DW.edit.html !== null) t.description = ADF.adfToMarkdown(descAdf());
  p.ticket = t; p.editedBy = 'owner'; DW.edit = null; drawDrawer(); render();
  await api('/api/panel/save', { id: p.id, ticket: t }); toast('Draft saved. Claude sees your version with your next message.');
}
async function createFromDraft(p, t, btn) {
  if (!t.summary) return toast('Add a summary first (Edit)');
  let o; try { o = await jiraOptions(); } catch (e) { return toast('Could not reach Jira: ' + e.message); }
  const user = t.assignee ? o.users.find(u => u.name.toLowerCase() === String(t.assignee).toLowerCase()) : null; if (t.assignee && !user) return toast(`No Jira user named ${t.assignee}. Edit the draft and pick one.`);
  const sprint = t.sprint ? o.sprints.find(s => s.name === t.sprint || s.name === String(t.sprint).replace('.', '-')) : null; if (t.sprint && !sprint) return toast(`No open sprint named ${t.sprint}. Edit the draft and pick one.`);
  const tmp = document.createElement('div'); tmp.innerHTML = ADF.cleanHtml(marked.parse(t.description || ''));
  const fields = { type: t.type || 'Story', summary: t.summary, description: t.description ? ADF.domToAdf(tmp) : null, status: t.status || 'Backlog', assignee: user?.id || null, parent: t.parent || null, labels: t.labels || [], sprint: sprint?.id || null, ...(t.priority ? { priority: t.priority } : {}) };
  btn.disabled = true;
  try { const made = await api('/api/jira/create', { panelId: p.id, fields }); DW.tix[made.key] = { t: made, at: Date.now() }; p.ticket = { key: made.key }; DW.on = { type: 'ticket', key: made.key }; drawDrawer(); render();
    toast(`Created ${made.key}${made.warnings?.length ? ', but ' + made.warnings.join('; ') : ''}`); } catch { btn.disabled = false; }
}

function linkTickets(root) {
  root.querySelectorAll('.ui-prose').forEach(box => { if (box.isContentEditable || !/\bABC-\d+\b/.test(box.textContent)) return;
    const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT, { acceptNode: n => (n.parentElement.closest('a, code, pre') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) }), hits = [];
    while (walk.nextNode()) if (/\bABC-\d+\b/.test(walk.currentNode.nodeValue)) hits.push(walk.currentNode);
    for (const t of hits) { const frag = document.createDocumentFragment();
      t.nodeValue.split(/(\bABC-\d+\b)/).forEach((part, i) => { if (i % 2) { const a = document.createElement('a'); a.href = jiraUrl(part); a.target = '_blank'; a.rel = 'noopener'; a.textContent = part; frag.appendChild(a); } else if (part) frag.appendChild(document.createTextNode(part)); });
      t.replaceWith(frag); } });
}
document.addEventListener('click', e => {
  const a = e.target.closest?.('.ui-prose a[href], a.ui-chip[href]'); if (!a || e.metaKey || e.ctrlKey || a.closest('[contenteditable="true"]') || !S?.jiraSite) return;
  const m = a.getAttribute('href').match(/^https:\/\/([^/]+)\/browse\/([A-Z][A-Z0-9]+-\d+)\/?(?:[?#].*)?$/);
  if (m && m[1] === S.jiraSite) { e.preventDefault(); e.stopPropagation(); openTicket(m[2]); }
}, true);

function bearingsKeys(a) {
  if (!a?.id) return []; const k = a.kind;
  if (k === 'task') { const it = liveItem(a) || a, td = it.todoist || a.todoist, plan = inPlan(it) && it.id !== td ? 'plan:' + it.id : null; return [plan, td && 'todoist:' + td, !plan && !td && 'plan:' + a.id].filter(Boolean); }
  return { message: ['msg:' + a.id], meeting: ['cal:' + a.id], 'roadmap area': ['area:' + a.id] }[k] || [];
}
function openBearings(a) { const ks = bearingsKeys(a); if (!ks.length) return toast('Bearings works on tasks, messages, meetings and roadmap areas.'); openDrawer({ type: 'bearings', key: ks[0], alt: ks[1] || '', anchor: a }); loadBearings(ks[0], ks[1]); }
function openBearingsKey(key) { openDrawer({ type: 'bearings', key, alt: '', anchor: DW.on?.type === 'bearings' ? DW.on.anchor : null }); loadBearings(key); }
async function loadBearings(key, alt, force) {
  const c = DW.bear[key]; if (c?.loading || (!force && c?.data && Date.now() - c.got < 60000)) return;
  DW.bear[key] = { ...c, loading: true }; delete DW.bearErr[key];
  try { const r = await fetch('/api/bearings?key=' + encodeURIComponent(key) + (alt ? '&alt=' + encodeURIComponent(alt) : '')), j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "Could not read Helm's store");
    if (j.missing) throw new Error("Helm's store has nothing on this yet. It may be from before the store started (Oct 27), or from a source the store doesn't read.");
    DW.bear[key] = { data: j, got: Date.now() };
  } catch (e) { DW.bear[key] = { ...DW.bear[key], loading: false }; DW.bearErr[key] = e.message; }
  if (DW.on?.type === 'bearings' && DW.on.key === key) drawDrawer();
}
const bIcon = o => (o.type === 'roadmap_item' ? U.icon('map', 'sm') : o.type === 'meeting' ? U.appIcon('calendar') : o.type === 'plan_entry' ? U.icon('circle-dot', 'sm') : o.type === 'message' ? U.appIcon(o.src || 'gmail') || U.icon('mail', 'sm') : U.appIcon(o.source) || U.icon('file-text', 'sm'));
const bWhen = iso => (iso ? when(iso) + (new Date(iso).toDateString() === new Date().toDateString() ? '' : ' ' + clock(iso)) : '?');
function bOpen(o) {
  if (S.graph?.nodes?.[o.key]) { closeDrawer(); return openKey(o.key); }
  const jk = o.key.startsWith('jira:') && o.key.slice(5); if (jk && /^[A-Z]+-\d+$/.test(jk)) return openTicket(jk);
  if (o.key.startsWith('todoist:')) { closeDrawer(); return askAbout('task', { id: o.key.slice(8), title: o.title, todoist: o.key.slice(8) }); }
  if (o.key.startsWith('area:')) { closeDrawer(); return askAbout('roadmap area', { id: o.key.slice(5), title: o.title }); }
  if (o.href) return window.open(o.href, '_blank', 'noopener');
  toast('Helm has no link for this one.');
}
const bRow = (o, sub, meta = '', off) => U.row({ done: off, lead: bIcon(o), text: { html: `<button type="button" class="ui-linkbtn" title="Show its Bearings" ${D(() => openBearingsKey(o.key))}>${esc(o.title)}</button>` }, sub, meta, actions: U.iconButton({ icon: 'arrow-up-right', label: 'Open it', attrs: D(() => bOpen(o)) }) });
function bLink(l) {
  const by = l.by.filter(b => b.active || !l.shown), who = [l.override?.verdict === 'confirmed' && l.confirmed ? 'You confirmed' + (l.override.why ? ': ' + l.override.why : '') : '', ...by.map(b => (b.kind === 'claude' ? 'Claude: ' : '') + b.label + (b.active ? '' : ' (stopped)'))].filter(Boolean).join(' · ');
  return bRow({ ...l.other }, [who, !l.shown && 'Hidden: ' + l.hiddenWhy].filter(Boolean).join(' · '), by.some(b => b.kind === 'claude' && b.active) && !l.confirmed ? U.chip({ label: 'Suggested', tone: 'warn' }) : '', !l.shown);
}
function bearingsDrawer(on) {
  const key = on.key, c = DW.bear[key], err = DW.bearErr[key], head = { icon: 'compass', kind: 'Bearings', actions: U.iconButton({ icon: 'refresh-cw', label: "Read Helm's store again", attrs: D(() => loadBearings(key, on.alt, true)) }) };
  if (err) return shell({ ...head, body: U.empty({ icon: 'compass', title: 'Nothing to show', text: err }) });
  if (!c?.data) return shell({ ...head, body: U.empty({ busy: true, title: "Reading Helm's store", text: 'No Claude involved.' }) });
  const p = c.data, e = p.entity, sec = (label, body, right = '') => (body ? U.section({ label, right, body }) : '');
  const facts = [...(e.due ? [{ label: 'Due', value: esc(shortDate(e.due)) }] : []), ...(e.startsAt ? [{ label: 'When', value: esc(bWhen(e.startsAt) + (e.endsAt ? ' to ' + clock(e.endsAt) : '')) }] : []),
    ...Object.entries(e.facts || {}).map(([k, v]) => ({ label: k[0].toUpperCase() + k.slice(1), value: esc(Array.isArray(v) ? v.join(', ') : noteLine(String(v)) || String(v).slice(0, 300)) }))];
  const groups = {}; for (const l of p.links) (groups[l.label] ||= []).push(l);
  const linked = Object.entries(groups).map(([label, ls]) => { const shown = ls.filter(l => l.shown), hid = ls.filter(l => !l.shown), open = DW.more[key + label], cut = hid.length > 3 && !open ? hid.length - 3 : 0;
    return U.label(label) + U.rows([...shown, ...hid.slice(0, open ? hid.length : 3)].map(bLink), true) + (cut ? U.button({ label: `${cut} more hidden`, kind: 'ghost', attrs: D(() => { DW.more[key + label] = true; drawDrawer(); }) }) : ''); }).join('');
  const choice = x => U.row({ lead: U.chip({ label: x.label, tone: x.choice === 'done' ? 'good' : 'neutral' }), text: [x.date && `on ${shortDate(x.date)}'s plan`, x.until && `until ${x.until}`, x.reason && `“${x.reason}”`].filter(Boolean).join(', ') || ' ', sub: [x.on && String(x.on).slice(0, 60), bWhen(x.at)].filter(Boolean).join(' · ') });
  const choices = p.choices.map(choice).join('') + p.plans.map(t => bRow(t, [shortDate(t.date), t.why].filter(Boolean).join(' · ')) + t.choices.map(choice).join('')).join('');
  const judg = p.judgments.map(j => U.row({ done: !j.current, lead: j.score != null ? U.score({ value: j.score }) : j.answer != null ? U.chip({ label: String(j.answer).slice(0, 28) }) : '', text: j.prompt,
    sub: [...(j.factors || []).slice(0, 4).map(f => (typeof f === 'string' ? f : f.label || f.why || f.text || f.reason || '')), j.note, `${j.by} · ${bWhen(j.at)}${j.current ? '' : ' · replaced since'}`].filter(Boolean).join(' · ') })).join('');
  const near = p.nearby.map(n => bRow(n.other, `${n.label} · via ${String(n.via.title).slice(0, 50)}${n.by === 'claude' ? ' · Claude' : ''}`)).join('');
  const a = on.anchor, chat = a && chatsFor(a.id)[0];
  return shell({ ...head, kind: { html: `Bearings · ${esc(e.typeLabel)}` }, title: e.title,
    body: U.notice({ icon: 'compass', text: `From Helm's store as of ${bWhen(p.asOf)}. Read in code; Claude is not involved.` }) +
      sec('What this is', `<div class="ui-item-chips">${[e.sourceStatus && U.chip({ label: e.sourceStatus }), e.status && e.status !== e.sourceStatus && U.chip({ label: 'Helm: ' + e.status }), e.href && U.linkChip({ app: e.source, icon: 'external-link', label: 'Open in ' + e.sourceLabel.split(',')[0], href: e.href })].filter(Boolean).join('')}</div>` +
        (facts.length ? U.facts(facts) : '') + (e.onScreen ? '' : U.notice({ icon: 'eye-off', text: "Off Helm's screens: " + e.hiddenWhy })) +
        (p.written ? U.claude([p.written.why && 'Why: ' + p.written.why, p.written.next && 'Next: ' + p.written.next, p.written.mins != null && p.written.mins + ' min'].filter(Boolean).join(' ')) : '')) +
      sec('Where it comes from', U.facts([{ label: 'From', value: esc(e.sourceLabel) }, { label: 'First seen', value: esc(bWhen(e.firstSeen)) }, { label: 'Last seen', value: esc(e.lastSeen ? bWhen(e.lastSeen) : 'never fetched') },
        { label: 'Latest fetch', value: e.inLatestFetch === true ? U.chip({ label: 'In it', tone: 'good' }) : e.inLatestFetch === false ? U.chip({ label: 'Not in it', tone: 'warn' }) : '' }]) +
        (e.refOnly ? U.notice({ text: 'Helm has only seen this named somewhere. It has never fetched it.' }) : e.stub && e.type !== 'plan_entry' ? U.notice({ text: 'A partial record: what the fetch passed on, not yet checked against the source itself.' }) : '') +
        `<div class="ui-item-chips">${p.aliases.map(x => U.chip({ label: `${x.system === 'helm' && x.kind === 'legacy_key' ? 'Helm key' : `${x.system} ${x.kind.replace(/_/g, ' ')}`} ${x.id}`, tone: x.strength === 'strong' ? 'accent' : 'neutral' })).join('')}</div>`) +
      sec('Linked to', linked || '<span class="ui-none">Nothing yet.</span>', U.source({ label: `${p.counts.shown} shown${p.counts.hidden ? ` · ${p.counts.hidden} hidden` : ''}` })) +
      sec('Your choices', choices && U.rows([choices], true)) + sec("Helm's judgments", judg && U.rows([judg], true)) + sec('Nearby', near && U.rows([near], true), U.source({ label: 'Two steps away' })),
    foot: a && !PREVIEW ? U.textarea({ id: 'bask', rows: 2, placeholder: chat?.status === 'running' ? 'Claude is working…' : 'Ask Claude about this, e.g. why is it linked to that ticket?' }) +
      U.button({ label: 'Ask', icon: 'arrow-up', kind: 'primary', title: "Goes to this item's chat with what you see here attached", attrs: D(() => bearAsk(on, e.key || key)) }) : '' });
}
function bearAsk(on, key) {
  const text = $('bask')?.value.trim(); if (!text) return; const a = on.anchor;
  closeDrawer(); askAbout(a.kind, a, a.title || a.subj); sendChat(text, [], { bearings: key });
}
