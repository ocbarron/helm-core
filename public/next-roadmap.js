const RM = { ol: null, srt: null, areas: null, srtView: 'todo', srtBusy: {}, open: {} };
function rmFetch(slot, url, fresh, maxAge = 120000) {
  const cur = RM[slot]; if (cur?.loading || (!fresh && cur?.data && Date.now() - cur.got < maxAge)) return;
  RM[slot] = { ...(cur || {}), loading: true };
  fetch(url + (fresh ? '?fresh=1' : '')).then(r => r.json().then(j => { if (!r.ok || j.error) throw new Error(j.error || 'No answer'); return j; }))
    .then(j => { RM[slot] = { ...RM[slot], data: j, got: Date.now(), loading: false, err: null }; render(); })
    .catch(e => { RM[slot] = { ...(RM[slot] || {}), loading: false, err: e.message, got: Date.now() }; render(); });
}
const rmWaiting = (slot, sub, what, retry) => `<div class="ui-col">${U.pageHead({ title: 'Roadmap', sub, actions: roadmapTabs() })}<div class="ui-card">${RM[slot]?.err
  ? U.empty({ icon: 'triangle-alert', title: "Couldn't read it", text: RM[slot].err, action: U.button({ label: 'Try again', attrs: H(retry) }) }) : U.empty({ busy: true, title: 'Reading', text: what })}</div></div>`;
const tip = (title, html) => `<span title="${esc(title)}">${html}</span>`;

const OL_CONF = { ready: ['Ready', 'good', '#1F6F47'], track: ['On track', 'accent', '#173A94'], defining: ['Being defined', 'warn', '#875500'], attention: ['Needs attention', 'bad', '#A8392F'] };
const olLine = it => it.line || it.summary;
const olOngoing = d => { const parts = d.ongoing.map(b => `${b.summary} (${b.open} in upcoming releases)`); if (d.loose) parts.push(`${d.loose} smaller item${d.loose === 1 ? '' : 's'} with no epic`); return parts.length ? `Ongoing: ${parts.join(', ')}.` : ''; };
async function olEdit(body) { try { RM.ol.data = await api('/api/outlook/edit', body); } catch {} render(); }
async function olDraft() { if (RM.ol.drafting) return; RM.ol.drafting = true; render();
  try { RM.ol.data = await api('/api/outlook/draft', {}); toast('Claude drafted the lines. Edit any of them in place.'); } catch {} RM.ol.drafting = false; render(); }
function olMonthMenu(e, el, it) {
  const now = new Date(), opts = [];
  for (let i = 0; i < 6; i++) { const t = new Date(now.getFullYear(), now.getMonth() + i, 15); opts.push({ label: t.toLocaleString('en-US', { month: 'long', year: 'numeric' }), icon: 'calendar', run: () => olEdit({ key: it.key, month: t.toISOString().slice(0, 7) }) }); }
  openMenu(e, el, `File ${it.key} under`, [...(it.month ? [{ label: `When it lands (${it.dates[it.dates.length - 1]})`, icon: 'rotate-ccw', run: () => olEdit({ key: it.key, month: null }) }] : []), ...opts]);
}

function olEmail(d) {
  const shown = d.months.map(m => ({ ...m, items: m.items.filter(i => !i.hidden) })).filter(m => m.items.length), next = d.next.filter(i => !i.hidden);
  const asks = String(d.decisions || '').split('\n').map(s => s.replace(/^\s*[-•*]\s*/, '').trim()).filter(Boolean), h = [], t = [];
  const P = 'style="margin:0 0 10px"', H3 = 'style="margin:16px 0 6px;font-size:15px"', UL = 'style="margin:0 0 6px;padding-left:20px"';
  if (d.lede) { h.push(`<p ${P}>${esc(d.lede)}</p>`); t.push(d.lede, ''); }
  for (const m of shown) {
    h.push(`<h3 ${H3}>${esc(m.month)}</h3><ul ${UL}>${m.items.map(it => `<li style="margin:3px 0"><b>${esc(olLine(it))}</b> <span style="color:#667085">· ${esc(it.dates.join(' → '))} · </span><span style="color:${OL_CONF[it.conf][2]}">${OL_CONF[it.conf][0]}</span></li>`).join('')}</ul>`);
    t.push(m.month.toUpperCase(), ...m.items.map(it => `- ${olLine(it)} (${it.dates.join(' → ')}; ${OL_CONF[it.conf][0]})`), '');
  }
  if (next.length) { h.push(`<h3 ${H3}>Next up, not scheduled yet</h3><p ${P}>Which of these matter most for Q1?</p><ul ${UL}>${next.map(it => `<li style="margin:3px 0">${esc(olLine(it))}</li>`).join('')}</ul>`);
    t.push('NEXT UP, NOT SCHEDULED YET', 'Which of these matter most for Q1?', ...next.map(it => `- ${olLine(it)}`), ''); }
  const og = olOngoing(d); if (og) { h.push(`<p style="margin:12px 0;color:#475467">${esc(og)}</p>`); t.push(og, ''); }
  if (asks.length) { h.push(`<h3 ${H3}>Decisions / asks</h3><ul ${UL}>${asks.map(a => `<li style="margin:3px 0">${esc(a)}</li>`).join('')}</ul>`); t.push('DECISIONS / ASKS', ...asks.map(a => `- ${a}`), ''); }
  return { html: `<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.45;color:#101828">${h.join('')}</div>`, text: t.join('\n').trim() };
}
async function olCopy() {
  document.activeElement?.blur?.(); await new Promise(r => setTimeout(r, 300));
  const { html, text } = olEmail(RM.ol.data);
  try { await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]); toast('Copied. Paste into an email or a doc.'); }
  catch { try { await navigator.clipboard.writeText(text); toast('Copied as plain text.'); } catch { toast("Couldn't reach the clipboard"); } }
}
function olRow(it, next) {
  const c = !next && OL_CONF[it.conf];
  return U.row({ done: it.hidden, lead: c ? tip(`${c[0]}: ${it.why}`, U.dot(c[1] === 'accent' ? '' : c[1])) : U.dot(),
    text: { html: U.inlineEdit({ value: it.line, placeholder: it.summary, single: true, title: 'What your manager reads. Edit in place.', attrs: onBlur(v => olEdit({ key: it.key, line: v })) }) },
    sub: [it.summary, it.key, !next && it.dates.join(' → ') + (it.month ? ' (moved)' : ''), it.drafted && "Claude's draft"].filter(Boolean).join(' · '),
    meta: c ? tip(it.why, U.chip({ label: c[0], tone: c[1] })) : '',
    actions: (next ? '' : U.iconButton({ icon: 'calendar', label: 'File it under another month', attrs: H((e, el) => olMonthMenu(e, el, it)) })) + U.iconButton({ icon: 'panel-right-open', label: `Open ${it.key}`, attrs: H(() => openTicket(it.key)) }) +
      U.iconButton({ icon: it.hidden ? 'eye' : 'eye-off', label: it.hidden ? 'Show in the outlook and email' : 'Hide from the outlook and email', attrs: H(() => olEdit({ key: it.key, hide: !it.hidden })) }) });
}
function renderOutlook() {
  rmFetch('ol', '/api/outlook', false);
  const p = RM.ol, d = p?.data; if (!d) return rmWaiting('ol', 'The months ahead, from Jira', 'Epics and their releases in Jira. A few seconds.', () => rmFetch('ol', '/api/outlook', true));
  const visible = d.months.flatMap(m => m.items).filter(i => !i.hidden), n = k => visible.filter(i => i.conf === k).length;
  const sugg = d.suggestions.filter(s => !String(d.decisions).includes(s));
  return `<div class="ui-col">${U.pageHead({ title: 'Roadmap', sub: (p.loading ? 'Reading Jira…' : 'From Jira ' + ago(d.at)),
      actions: roadmapTabs() + '<span class="ui-grow"></span>' + U.button({ label: 'Refresh', icon: 'refresh-cw', kind: 'ghost', title: 'Read what changed in Jira (no Claude)', attrs: H(() => rmFetch('ol', '/api/outlook', true)) }) +
        U.button({ label: p.drafting ? 'Drafting…' : d.draftedAt ? 'Redraft lines' : 'Draft lines', icon: 'sparkles', kind: 'soft', disabled: p.drafting, title: 'One Sonnet run writes a plain-words line per epic and the summary. Your edits are kept.', attrs: H(olDraft) }) +
        U.button({ label: 'Copy for email', icon: 'copy', title: 'Rich text for Gmail or a doc, plus plain text', attrs: H(olCopy) }),
      stats: ['ready', 'track', 'defining', 'attention'].filter(n).map(k => ({ icon: { ready: 'check-check', track: 'trending-up', defining: 'pencil-ruler', attention: 'triangle-alert' }[k], value: n(k), label: OL_CONF[k][0].toLowerCase() })) })}
    <div class="ui-card">${U.section({ label: 'Summary', right: d.ledeDrafted ? U.source({ label: "Claude's draft" }) : '', body: U.inlineEdit({ value: d.lede, size: 'lede', placeholder: 'A sentence or two on the next few months for your manager. Draft lines writes one.', attrs: onBlur(v => olEdit({ lede: v })) }) })}</div>
    ${d.months.map(m => U.group({ icon: 'calendar', title: m.month, count: m.items.filter(i => !i.hidden).length, open: isOpen('ol' + m.ym), toggleAttrs: toggle('ol' + m.ym), body: U.rows(m.items.map(it => olRow(it))) })).join('')}
    ${d.next.length ? U.group({ icon: 'arrow-right', title: 'Next up, not scheduled yet', count: d.next.length, hint: 'Which of these matter most for Q1?', open: isOpen('olNext'), toggleAttrs: toggle('olNext'), body: U.rows(d.next.map(it => olRow(it, true))) }) : ''}
    ${olOngoing(d) ? U.notice({ icon: 'repeat', text: olOngoing(d) }) : ''}
    <div class="ui-card">${U.section({ label: 'Decisions / asks', body: U.inlineEdit({ value: d.decisions, size: 'plain', placeholder: 'One per line: a call you need from your manager, a date to confirm, a resource to ask for.', attrs: onBlur(v => olEdit({ decisions: v })) }) +
      (sugg.length ? `<div class="ui-prompts">${sugg.map(s => `<button type="button" class="ui-chip" title="Add to Decisions / asks" ${H(() => olEdit({ decisions: (d.decisions ? d.decisions.replace(/\n*$/, '\n') : '') + s }))}>${U.icon('plus', 'sm')}${esc(s)}</button>`).join('')}</div>` : '') })}</div>
    ${U.notice({ text: 'Readiness comes from Jira. Ready: every scheduled story is groomed and the epic has all its stories. On track: groomed or under way. Being defined: stories still need definition. Needs attention: a date has passed, or definition is missing under 3 weeks out. Hover a label for the reason.' })}</div>`;
}

const SRT_HOME = { triage: ['Bug triage', 'bug', 'Adds the bug-triage label'], epic: ['Epic', 'layers', 'Moves it under this epic'], tech: ['Tech Improvements', 'wrench', 'Moves it under Tech Improvements / Refactoring'],
  bucket: ['Standalone improvements', 'package', 'Moves it into the standing bucket epic'], keep: ['Leave loose', 'circle-dashed', 'Marks it reviewed and leaves it with no epic'] };
const srtHomeName = (d, home, epic) => (home === 'epic' ? d.epics.find(e => e.key === epic)?.summary || epic : home === 'bucket' ? d.bucketName : SRT_HOME[home][0]);

async function srtApply(s, home, epic, quiet) {
  const d = RM.srt.data; RM.srtBusy[s.key] = true; if (!quiet) render();
  try { const r = await api('/api/sorting/apply', { key: s.key, home, epic, seen: s.updated, labels: s.labels });
    if (r.created) { d.bucket = r.created; d.epics.push({ key: r.created, summary: d.bucketName }); toast(`Created ${r.created} ${d.bucketName} in Jira`); }
    s.sorted = true; s.reviewed = { home, parent: r.parent, at: new Date().toISOString() }; if (home === 'triage') s.labels = [...new Set([...s.labels, 'bug-triage'])];
    if (!quiet) toast(home === 'keep' ? `${s.key} left loose` : `${s.key} → ${srtHomeName(d, home, r.parent || epic)}`); return true;
  } catch { return false; } finally { delete RM.srtBusy[s.key]; if (!quiet) render(); }
}
async function srtApplyAll(items) { let ok = 0; for (const s of items) { if (await srtApply(s, s.sugg.home, s.sugg.epic, true)) ok++; render(); } toast(`Sorted ${ok} of ${items.length} in Jira`); render(); }
async function srtSuggest() { if (RM.srt.suggesting) return; RM.srt.suggesting = true; render();
  try { const j = await api('/api/sorting/suggest', {}); RM.srt = { ...RM.srt, data: j, got: Date.now() }; toast(`Claude suggested homes for ${j.lastRun?.got ?? 0} stories`); } catch {} RM.srt.suggesting = false; render(); }
function srtMenu(e, el, s) { const d = RM.srt.data;
  openMenu(e, el, `Send ${s.key} to`, [{ label: 'Bug triage', icon: 'bug', run: () => srtApply(s, 'triage') }, ...(d.tech ? [{ label: 'Tech Improvements', icon: 'wrench', run: () => srtApply(s, 'tech') }] : []),
    { label: d.bucketName + (d.bucket ? '' : ' (creates the epic)'), icon: 'package', run: () => srtApply(s, 'bucket') }, { label: 'Leave loose', icon: 'circle-dashed', run: () => srtApply(s, 'keep') },
    ...d.epics.filter(x => x.key !== d.tech && x.key !== d.bucket).map(x => ({ label: `${x.summary} · ${x.key}`, icon: 'layers', run: () => srtApply(s, 'epic', x.key) }))]);
}
function srtRow(s, d) {
  const age = Math.round((Date.now() - Date.parse(s.created)) / 864e5), ageTxt = age < 45 ? `${age}d old` : age < 400 ? `${Math.round(age / 30)} mo old` : `${(age / 365).toFixed(1)} yr old`;
  const g = s.sugg, done = s.reviewed || g?.done, busy = RM.srtBusy[s.key];
  return U.row({ done: !!done, lead: U.icon(PL_TYPE[s.type] || 'ticket', 'sm') + `<button type="button" class="ui-chip" title="Open the ticket" ${H(() => openTicket(s.key))}>${esc(s.key)}</button>`, text: s.summary,
    sub: [s.status, ageTxt, s.versions.join(', '), s.sprint, s.labels.join(', '), g?.why && !g.done && (g.src === 'claude' ? 'Claude: ' : '') + g.why].filter(Boolean).join(' · '),
    meta: done ? U.chip({ label: srtHomeName(d, s.reviewed?.home || g.home, s.reviewed?.parent || g?.epic), tone: 'good' }) : busy ? U.spinner() : '',
    actions: done || busy ? '' : (g ? U.button({ label: 'Approve', icon: 'check', kind: 'soft', title: SRT_HOME[g.home][2], attrs: H(() => srtApply(s, g.home, g.epic)) }) : '') + U.button({ label: g ? 'Change' : 'Sort', icon: 'chevron-down', kind: 'ghost', attrs: H((e, el) => srtMenu(e, el, s)) }) });
}
function renderNoEpic() {
  rmFetch('srt', '/api/sorting', false);
  const p = RM.srt, d = p?.data; if (!d) return rmWaiting('srt', 'Stories with no epic, from Jira', 'Open CCC stories with no epic. A few seconds.', () => rmFetch('srt', '/api/sorting', true));
  const todo = d.stories.filter(s => !s.sorted && !s.planned), done = d.stories.filter(s => s.sorted), planned = d.stories.filter(s => !s.sorted && s.planned), waiting = todo.filter(s => !s.sugg).length, view = RM.srtView;
  let body;
  if (view === 'planned') body = U.notice({ text: 'Groomed, in a release or in a sprint, so not loose: no triage, no suggestion. Give one an epic from Change if it belongs to one.' }) + (planned.length ? `<div class="ui-card">${U.rows(planned.map(s => srtRow(s, d)))}</div>` : '');
  else if (view === 'done') body = `<div class="ui-card">${done.length ? U.rows(done.map(s => srtRow(s, d))) : U.empty({ icon: 'circle-dashed', title: 'Nothing sorted yet', text: 'Stories you sort show up here.' })}</div>`;
  else {
    const groups = new Map(); for (const s of todo) { const k = !s.sugg ? 'none' : s.sugg.home === 'epic' ? 'epic:' + s.sugg.epic : s.sugg.home; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(s); }
    const rank = k => (k === 'triage' ? 0 : k.startsWith('epic:') ? 1 : k === 'tech' ? 2 : k === 'bucket' ? 3 : k === 'keep' ? 4 : 5);
    body = [...groups.keys()].sort((a, b) => rank(a) - rank(b) || groups.get(b).length - groups.get(a).length).map(k => {
      const items = groups.get(k), [home, epic] = k.split(':'), ready = items.filter(s => s.sugg && !RM.srtBusy[s.key]), limit = k === 'none' && !RM.open.srtMore ? 40 : 1e9;
      return U.group({ icon: k === 'none' ? 'circle-help' : SRT_HOME[home][1], title: k === 'none' ? 'No suggestion yet' : srtHomeName(d, home, epic), count: items.length, open: isOpen('srt' + k), toggleAttrs: toggle('srt' + k),
        hint: k === 'none' ? 'Pick a home, or let Claude suggest' : home === 'epic' ? epic : home === 'bucket' && !d.bucket ? 'This epic is created the first time you approve one' : SRT_HOME[home][2],
        action: k !== 'none' && ready.length > 1 ? U.button({ label: `Approve all ${ready.length}`, icon: 'check', attrs: H(confirmMenu(`Write ${ready.length} changes to Jira?`, `Yes, approve ${ready.length}`, () => srtApplyAll(ready))) }) : '',
        body: U.rows(items.slice(0, limit).map(s => srtRow(s, d))) + (items.length > limit ? U.notice({ text: `Showing 40 of ${items.length}.`, action: U.button({ label: 'Show all', kind: 'ghost', attrs: H(() => { RM.open.srtMore = true; render(); }) }) }) : '') });
    }).join('') || `<div class="ui-card">${U.empty({ icon: 'check', title: 'All sorted', text: 'Every loose story has a home.' })}</div>`;
  }
  return `<div class="ui-col">${U.pageHead({ title: 'Roadmap', sub: [p.loading ? 'Reading Jira…' : 'From Jira ' + ago(d.at), d.lastRun && `Claude last sorted ${d.lastRun.got} ${ago(d.lastRun.at)}`].filter(Boolean).join(' · '),
      actions: roadmapTabs() + '<span class="ui-grow"></span>' + U.button({ label: 'Refresh', icon: 'refresh-cw', kind: 'ghost', title: 'Read Jira again (no Claude)', attrs: H(() => rmFetch('srt', '/api/sorting', true)) }) +
        (waiting ? U.button({ label: p.suggesting ? `Sorting the next ${Math.min(waiting, 60)}…` : `Suggest homes for ${Math.min(waiting, 60)}`, icon: 'sparkles', kind: 'soft', disabled: p.suggesting, title: 'One Sonnet run (counts against your Pro limits)', attrs: H(srtSuggest) }) : ''),
      stats: [{ icon: 'inbox', value: todo.length, label: 'to sort' }, { icon: 'calendar-check', value: planned.length, label: 'already planned' }, { icon: 'check', value: done.length, label: 'sorted' }] })}
    ${U.notice({ text: 'New bugs go to triage, related work under its epic, tech-only work to Tech Improvements, standalone customer improvements to the bucket. Nothing changes in Jira until you approve it.',
      action: U.segmented({ label: 'Show', items: [['todo', 'To sort'], ['planned', 'Planned'], ['done', 'Sorted']].map(([k, l]) => ({ label: l, active: view === k, attrs: H(() => { RM.srtView = k; render(); }) })) }) })}
    ${body}</div>`;
}

function areaRow(it) {
  const open = RM.open[it.id], status = it.kind === 'jira' ? it.status : it.due ? 'due ' + shortDate(it.due) : '', jkey = it.kind === 'jira' && String(it.key || '').replace(/^jira:/, '');
  const row = U.row({ lead: U.score({ value: it.score, title: it.score == null ? "Not scored: someone else's ticket that nothing of yours points at" : it.factors.slice(0, 4).map(f => `${f.points > 0 ? '+' : ''}${f.points} ${f.reason}`).join('\n') }) + U.appIcon(it.app),
    text: it.title, sub: [status, it.kind === 'jira' && it.assignee, it.links.length && `${it.links.length} link${it.links.length > 1 ? 's' : ''}`].filter(Boolean).join(' · '),
    actions: (jkey && /^[A-Z]+-\d+$/.test(jkey) ? U.iconButton({ icon: 'panel-right-open', label: `Open ${jkey}`, attrs: H(e => { e.stopPropagation(); openTicket(jkey); }) }) : it.href ? U.iconButton({ icon: 'external-link', label: 'Open', attrs: H(e => { e.stopPropagation(); window.open(it.href, '_blank', 'noopener'); }) }) : '') +
      U.iconButton({ icon: 'compass', label: 'Bearings: what Helm knows about this', attrs: H(e => { e.stopPropagation(); openBearingsKey(it.key); }) }) + U.icon(open ? 'chevron-down' : 'chevron-right', 'sm') });
  const more = !open ? '' : `<div class="ui-row-detail">${it.factors.length ? U.rows(it.factors.map(f => U.row({ lead: U.chip({ label: (f.points > 0 ? '+' : '') + f.points, tone: f.points > 0 ? 'accent' : 'neutral' }), text: f.reason })), true) : U.notice({ text: 'Not scored.' })}` +
    (it.via ? U.notice({ icon: it.via.source === 'owner' ? 'check' : it.via.strength < 0.9 ? 'search' : 'link', text: `In this area: ${it.via.why || it.via.rel}${it.via.strength < 0.9 ? ' (a keyword match, so a suggestion)' : ''}${it.also.length ? `. Also touches ${it.also.join(', ')}.` : ''}` }) : '') +
    (it.links.length ? `<div class="ui-item-chips">${it.links.map(l => (l.href ? U.linkChip({ app: l.app, label: String(l.title).slice(0, 42), href: l.href }) : U.chip({ label: String(l.title).slice(0, 42) }))).join('')}</div>` : '') + '</div>';
  return `<div ${H(() => { RM.open[it.id] = !open; render(); })} style="cursor:pointer">${row}</div>${more}`;
}
function renderByArea() {
  rmFetch('areas', '/api/views/roadmap', false, 60000);
  const p = RM.areas, v = p?.data; if (!v?.areas) return rmWaiting('areas', "From Helm's store", "Reading Helm's store.", () => rmFetch('areas', '/api/views/roadmap', true));
  const c = v.coverage, twice = c.todoist.twice + c.jira.twice, NAME = { now: 'Now', next: 'Next', later: 'Later' };
  const area = a => U.group({ icon: 'map', title: a.title, count: a.items.length, hint: a.target || '', open: RM.open['a' + a.id] ?? a.status === 'now', toggleAttrs: H(() => { RM.open['a' + a.id] = !(RM.open['a' + a.id] ?? a.status === 'now'); render(); }),
    body: a.items.length ? U.rows(a.items.map(areaRow)) : U.empty({ icon: 'circle-dashed', title: 'Nothing points here', text: 'No open Todoist task or Jira ticket is linked to this area.' }) });
  return `<div class="ui-col">${U.pageHead({ title: 'Roadmap', sub: `From Helm's store ${ago(v.at)}`, actions: roadmapTabs() + '<span class="ui-grow"></span>' + U.button({ label: 'Refresh', icon: 'refresh-cw', kind: 'ghost', attrs: H(() => rmFetch('areas', '/api/views/roadmap', true)) }),
      stats: [{ icon: 'list-checks', value: `${c.todoist.shown} of ${c.todoist.open}`, label: 'Todoist tasks' }, { icon: 'ticket', value: `${c.jira.shown} of ${c.jira.open}`, label: 'Jira tickets' }, { icon: 'inbox', value: v.none.length, label: 'in no area' }, ...(twice ? [{ icon: 'copy', value: twice, label: 'shown twice' }] : [])] })}
    ${U.notice({ text: "Every open Todoist task and Jira ticket Helm has, under the roadmap area it belongs to, highest score first. Built in code from Helm's own score, not by Claude. Click a row to see why it scored what it did." })}
    ${['now', 'next', 'later'].map(st => { const as = v.areas.filter(a => a.status === st); return as.length ? U.stamp({ label: `${NAME[st]} · ${as.length}`, current: st === 'now' }) + as.map(area).join('') : ''; }).join('')}
    ${U.stamp({ label: `Not in any area · ${v.none.length}` })}${U.group({ icon: 'inbox', title: 'Not in any area', count: v.none.length, hint: 'Click a row to see why it scored what it did', open: RM.open.none === true, toggleAttrs: H(() => { RM.open.none = RM.open.none !== true; render(); }), body: U.rows(v.none.slice(0, 150).map(areaRow)) })}</div>`;
}
