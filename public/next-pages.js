const ago = iso => { if (!iso) return 'never'; const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : when(iso); };

function limitProjection() {
  const L = S.limits?.fiveHour; if (!L?.resetsAt) return '';
  const pts = (S.limitsHistory || []).filter(p => Date.parse(p.at) >= Date.now() - 3600e3 && p.five != null); if (pts.length < 2) return '';
  const a = pts[0], b = pts[pts.length - 1], mins = (Date.parse(b.at) - Date.parse(a.at)) / 60000, no = "At the last hour's pace you won't hit the 5-hour limit before it resets.";
  if (mins < 10 || b.five <= a.five) return no;
  const hit = Date.now() + (100 - b.five) / ((b.five - a.five) / mins) * 60000;
  return hit < Date.parse(L.resetsAt) ? `At the last hour's pace you'd hit the 5-hour limit around ${when(new Date(hit).toISOString())}.` : no;
}
function renderUsage() {
  const L = S.limits, runs = (S.usage || []).filter(u => u.at.slice(0, 10) === new Date().toISOString().slice(0, 10)), by = {};
  runs.forEach(u => { const k = (u.model || '').replace('claude-', ''); (by[k] ||= { n: 0, cost: 0 }).n++; by[k].cost += u.cost || 0; });
  const grants = [...(S.allowAlways || []).map(g => U.row({ text: g.label, sub: `You allowed this${g.at ? ' ' + when(g.at) : ''}${g.from ? ', from: ' + g.from : ''}`, actions: U.button({ label: 'Take back', kind: 'ghost', attrs: H(() => { api('/api/grants/always-remove', g); toast('Taken back. Claude asks again.'); }) }) })),
    ...(S.claudeCodeRules || []).map(r => U.row({ text: r.replace(/^Bash\((.*)\)$/, '$1').replace(/:\*$/, ' …'), sub: 'From your Claude Code settings' }))];
  const names = ['calendar', 'todoist', 'asana', 'jira', 'inbox', 'overview', 'plan', 'replan', 'wrapup', 'closeout', 'linear'], label = { replan: 'Plan update', wrapup: 'Meeting wrap-up', overview: 'Roadmap and task sort' };
  const five = u => (u.fiveStart != null && u.fiveEnd != null ? '+' + Math.max(0, u.fiveEnd - u.fiveStart) : '');
  return `<div class="ui-col">${U.pageHead({ title: 'Usage and sources', sub: 'What Helm ran, what it cost, and what it may do without asking' })}
    ${U.card({ icon: 'gauge', title: 'Your plan limits', body: L ? U.meter({ label: '5-hour window', pct: L.fiveHour?.pct ?? 0, note: L.fiveHour?.resetsAt ? 'resets ' + when(L.fiveHour.resetsAt) : '' }) + U.meter({ label: 'This week', pct: L.week?.pct ?? 0, note: L.week?.resetsAt ? 'resets ' + when(L.week.resetsAt) : '' }) +
        U.notice({ text: `${limitProjection()} As of ${when(L.at)}, from Helm's last Claude run. The windows cover all your Claude use, Claude Code included.` }) : U.empty({ icon: 'gauge', title: 'Not known yet', text: 'Shows up after the next Claude run.' }) })}
    ${U.card({ icon: 'shield-check', title: 'What Claude does without asking', body: U.notice({ text: 'Reads, drafts and read-only commands always run. Sends and deletes never do. Below is what you allowed from an approval card; take one back and Claude asks again.' }) +
      (grants.length ? U.rows(grants) : U.empty({ icon: 'shield', title: 'Nothing extra yet', text: 'Use "Always allow" on an approval card.' })) })}
    ${U.card({ icon: 'plug', title: 'Sources', body: U.rows(names.filter(n => S.sources[n] || !['wrapup', 'closeout', 'linear', 'asana'].includes(n)).map(n => { const s = S.sources[n] || {};
      return U.row({ lead: s.status === 'running' ? U.spinner() : U.dot(s.status === 'error' ? 'bad' : s.status === 'ok' ? 'good' : ''), text: label[n] || n[0].toUpperCase() + n.slice(1),
        sub: [s.status === 'running' ? 'Running now' : s.status === 'error' ? 'Failed: ' + String(s.error || '').slice(0, 140) : s.fetchedAt ? 'Updated ' + ago(s.fetchedAt) : 'Not run yet', s.note].filter(Boolean).join(' · '),
        actions: U.button({ label: 'Refresh', kind: 'ghost', attrs: write(() => { api('/api/refresh', { what: n }); toast('Refreshing ' + (label[n] || n).toLowerCase()); }) }) }); })) })}
    ${U.card({ icon: 'sparkles', title: "Today's Claude runs", meta: U.chip({ label: `${runs.length} runs` }),
      body: U.notice({ text: (Object.entries(by).map(([k, v]) => `${k}: ${v.n} (about $${v.cost.toFixed(2)} at API prices)`).join(' · ') || 'No runs yet today') + '. These count against your plan limits.' }) +
        (runs.length ? U.table({ columns: ['Time', 'What', 'Model', { label: 'Turns', num: true }, { label: 'Secs', num: true }, { label: '≈$', num: true }, { label: 'Cache write / read', num: true, title: 'Prompt tokens written to the cache this run and read back from it. Writes are what makes a run expensive.' }, { label: '5-hour +%', num: true, title: 'How much the 5-hour meter moved while this run was going.' }, 'Good?'],
          rows: runs.slice(-40).reverse().map(u => [when(u.at), u.title || u.kind, (u.model || '').replace('claude-', ''), u.turns ?? '', Math.round((u.ms || 0) / 1000), (u.cost || 0).toFixed(3), `${fmtK(u.cacheWrite || 0)} / ${fmtK(u.cacheRead || 0)}`, five(u), { html: rate(u.runId) }]) }) : '') })}</div>`;
}

function openBacklog() { const s = S.sources.linear; if (!s?.fetchedAt || Date.now() - Date.parse(s.fetchedAt) > 30 * 60000) api('/api/refresh', { what: 'linear' }); setDeck('backlog'); }
function renderBacklog() {
  const src = S.sources.linear || {}, issues = S.linear?.issues || [];
  const groups = [...new Set(['In Progress', 'Todo', 'Backlog', ...issues.map(i => i.status)])].map(st => [st, issues.filter(i => i.status === st)]).filter(([, l]) => l.length);
  const row = i => U.row({ lead: U.chip({ label: i.id }), text: { html: `<a href="${/^https?:/.test(i.url || '') ? esc(i.url) : '#'}" target="_blank" rel="noopener">${esc(i.title.replace(/^Helm:\s*/, ''))}</a>` },
    sub: (i.description || '').split(/\n-{3,}/)[0].replace(/\s+/g, ' ').slice(0, 170), meta: (i.labels || []).map(l => U.chip({ label: l, tone: l === 'Bug' ? 'bad' : 'neutral' })).join('') + (i.startedAt ? U.source({ label: 'Started ' + ago(i.startedAt) }) : ''),
    actions: U.button({ label: 'Done', icon: 'check', kind: 'ghost', title: 'Done, or close it with a reason', attrs: H(() => wrapUpModal({ title: `${i.id} ${i.title.replace(/^Helm:\s*/, '')}`, what: 'A small Haiku job comments your note on the issue and moves it to Done (or Canceled for Close). It can only touch this issue.',
        onPick: async (outcome, note) => { await api('/api/linear/done', { id: i.id, outcome, note }); toast(`${i.id} ${outcome === 'done' ? 'done' : 'closed'} in Linear in a moment`); } })) }) +
      U.button({ label: 'Implement now', icon: 'play', kind: 'soft', title: 'Opens a new Claude Code session that implements this issue', attrs: H(() => openModal(M => U.modal({ title: `Implement ${i.id} now?`,
        text: `Opens a new Claude Code session in the desktop app, working in Helm on "${i.title}". It commits there and comments on the issue; Helm itself doesn't change until you reload or restart it.`,
        actions: U.button({ label: 'Cancel', kind: 'ghost', attrs: M(closeModal) }) + U.button({ label: 'Open the session', icon: 'play', kind: 'primary', attrs: M(async () => { closeModal(); await api('/api/linear/implement', { id: i.id }); toast('Opening a Claude Code session'); }) }) }))) }) });
  return `<div class="ui-col">${U.pageHead({ title: 'Helm backlog', sub: src.status === 'running' ? 'Reading Linear…' : src.status === 'error' ? 'Linear failed: ' + String(src.error || '').slice(0, 100) : 'Open issues in Linear · updated ' + ago(src.fetchedAt),
      actions: '<span class="ui-grow"></span>' + (S.rig.features?.supportRequests ? U.button({ label: 'File emailed requests', icon: 'mail-plus', kind: 'ghost', title: 'Requests people sent from their own Helm (subject starts "[Helm request]") become Linear issues. A small Haiku job; it can only create issues.', attrs: H(async () => { await api('/api/requests/pull', {}); toast('Reading your mail for requests. New ones appear here after a refresh.'); }) }) : '') + U.button({ label: 'Refresh', icon: 'refresh-cw', kind: 'ghost', attrs: H(() => api('/api/refresh', { what: 'linear' })) }) + U.button({ label: 'Report an issue', icon: 'bug', attrs: H(reportIssue) }) })}
    ${groups.length ? groups.map(([st, l]) => U.group({ icon: st === 'In Progress' ? 'loader' : st === 'Todo' ? 'circle' : 'circle-dashed', title: st, count: l.length, open: isOpen('bl' + st), toggleAttrs: toggle('bl' + st), body: U.rows(l.map(row)) })).join('')
      : `<div class="ui-card">${src.status === 'running' ? U.empty({ busy: true, title: 'Reading Linear', text: 'A few seconds.' }) : U.empty({ icon: 'check', title: 'Nothing open', text: 'Report an issue to add one.' })}</div>`}</div>`;
}

const report = { kind: 'bug', text: '', shots: [] };
function reportIssue() {
  const where = { today: 'Today', schedule: 'Schedule', tasks: 'Tasks', roadmap: 'Roadmap', inbox: 'Inbox', usage: 'Usage', backlog: 'Backlog' }[ui.deck] || (chatOnDeck()?.title ? 'Chat: ' + chatOnDeck().title : ui.deck);
  openModal(M => U.modal({ title: 'Report an issue', text: S.rig.connections.some(c => c.kind === 'linear') ? 'It goes to Linear for Claude Code to pick up. Paste screenshots into the box.' : `It becomes an email to ${S.core?.support?.name || 'support'} that you send yourself. Paste screenshots into the box.`,
    body: U.choice({ label: 'Kind', items: [['bug', 'Bug', 'bug', 'bad'], ['feature', 'Feature', 'lightbulb', 'good']].map(([k, l, icon, tone]) => ({ label: l, icon, tone, active: report.kind === k, attrs: M(() => { report.text = $('rtext')?.value ?? report.text; report.kind = k; reportIssue(); }) })) }) +
      U.textarea({ id: 'rtext', placeholder: 'What happened, or what you want Helm to do', value: report.text, rows: 5 }) +
      (report.shots.length ? `<div class="ui-composer-attach">${report.shots.map((a, i) => U.thumb({ src: a.preview, removeAttrs: M(() => { report.text = $('rtext')?.value ?? report.text; report.shots.splice(i, 1); reportIssue(); }) })).join('')}</div>` : ''),
    actions: U.button({ label: 'Cancel', kind: 'ghost', attrs: M(closeModal) }) + U.button({ label: S.rig.connections.some(c => c.kind === 'linear') ? 'Send to Linear' : 'Write the email', icon: 'send', kind: 'primary', attrs: M(async () => {
      const text = $('rtext').value.trim(); if (!text) return toast('Say what happened or what you want');
      closeModal(); const r = await api('/api/report', { kind: report.kind, text, where, images: report.shots.map(({ mediaType, data }) => ({ mediaType, data })) });
      report.text = ''; report.shots = []; report.kind = 'bug';
      if (r.mailto) { location.href = r.mailto; toast(`An email to ${r.to} is open in your mail app. Send it from there.`); } else toast('Filing it in Linear.'); }) }) }));
  setTimeout(() => { const ta = $('rtext'); if (!ta) return; ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
    ta.addEventListener('input', () => { report.text = ta.value; });
    ta.addEventListener('paste', e => { const files = [...(e.clipboardData?.items || [])].filter(i => i.kind === 'file' && i.type.startsWith('image/')).map(i => i.getAsFile()); if (!files.length) return; e.preventDefault();
      files.forEach(f => { const r = new FileReader(); r.onload = () => { report.shots.push({ mediaType: f.type, data: String(r.result).split(',')[1], preview: r.result }); report.text = ta.value; reportIssue(); }; r.readAsDataURL(f); }); });
  }, 30);
}

const PL = { data: null, got: 0, loading: false, err: '', cell: null, ready: {}, all: {} };
const PL_STAGE = { stub: ['Stub', 'bad', 'No definition of done or acceptance criteria yet'], defined: ['Defined', 'warn', 'Done is defined; not marked has-all-stories'], scoped: ['Scoped', 'warn', 'Has all its stories; some are still thin'],
  ready: ['Ready', 'good', 'Every story is groomed'], flight: ['Building', 'accent', 'Work has started'], bucket: ['Bucket', 'neutral', 'A standing bucket: work being worked down, no fixed target'] };
const PL_LEVEL = { thin: ['Needs definition', 'warn'], ready: ['Groomed', 'neutral'], active: ['In progress', 'accent'], done: ['Done', 'good'] };
const PL_TYPE = { Story: 'bookmark', Task: 'square-check', Bug: 'bug', Incident: 'siren' };
const PL_READY = { needs: 'Needs stories', all: 'Has all stories', bucket: 'Bucket' };
function planningFetch(fresh) {
  if (PL.loading || (!fresh && PL.data && Date.now() - PL.got < 300000)) return;
  PL.loading = true;
  fetch('/api/planning' + (fresh ? '?fresh=1' : '')).then(r => r.json().then(j => { if (!r.ok) throw new Error(j.error || 'Jira did not answer'); return j; }))
    .then(j => { Object.assign(PL, { data: j, got: Date.now(), loading: false, err: '' }); if (fresh && j.changed != null) toast(j.changed ? `${j.changed} ticket${j.changed === 1 ? '' : 's'} changed in Jira` : 'Up to date with Jira'); render(); })
    .catch(e => { Object.assign(PL, { loading: false, err: e.message, got: Date.now() }); render(); });
}
const plDays = d => (d < 0 ? `${-d}d overdue` : d === 0 ? 'today' : `in ${d}d`);
const plBar = c => U.stack({ parts: [{ n: c.done, tone: 'good', label: 'done' }, { n: c.active, tone: 'accent', label: 'in progress' }, { n: c.ready, tone: 'neutral', label: 'groomed' }, { n: c.thin, tone: 'warn', label: 'need definition' }],
  count: { html: (c.thin ? `<b class="${c.risk === 'red' ? 'bad' : c.risk === 'amber' ? 'warn' : ''}">${+c.thin}</b>/` : '') + (+c.total) } });
const plStory = s => `<div ${H(() => window.open(s.url, '_blank', 'noopener'))} style="cursor:pointer" title="Open in Jira">${U.row({ lead: U.icon(PL_TYPE[s.type] || 'ticket', 'sm') + U.chip({ label: s.key }), text: s.summary,
  sub: [s.status, s.assignee, s.sprint, s.versions.map(v => v.replace(' - APP', ' app')).join(', ') || (s.level !== 'done' ? 'no release' : ''), ...s.reasons, ...(s.gaps || [])].filter(Boolean).join(' · '), meta: U.chip({ label: PL_LEVEL[s.level][0], tone: PL_LEVEL[s.level][1] }) })}</div>`;
function plReadiness(r) {
  const st = PL.ready[r.key], shown = st?.choice || r.readiness;
  const pick = async c => { const prev = r.readiness; PL.ready[r.key] = { choice: c, state: 'saving' }; render();
    try { const j = await api('/api/planning/readiness', { key: r.key, choice: c, seen: r.updated }), i = PL.data.rows.findIndex(x => x.key === r.key);
      if (j.row && i >= 0) PL.data.rows[i] = j.row; else Object.assign(r, { readiness: c, labels: j.labels });
      PL.ready[r.key] = { choice: c, state: 'saved' }; toast(`${r.key} marked "${PL_READY[c]}" in Jira`); setTimeout(() => { if (PL.ready[r.key]?.state === 'saved') { delete PL.ready[r.key]; render(); } }, 2500);
    } catch { delete PL.ready[r.key]; r.readiness = prev; } render(); };
  return U.section({ label: 'Readiness in Jira', right: st?.state === 'saving' ? U.spinner() : st?.state === 'saved' ? U.chip({ label: 'Saved to Jira', tone: 'good' }) : !r.readiness ? U.source({ label: 'Not set in Jira' }) : '',
    body: `<div style="display:flex;gap:var(--ui-3);align-items:center;flex-wrap:wrap">${U.chip({ label: PL_STAGE[r.stage][0], tone: PL_STAGE[r.stage][1] })}<span class="ui-row-main" style="color:var(--ui-text-2)">${esc(r.why)}</span>` +
      U.segmented({ label: 'Readiness in Jira', items: Object.entries(PL_READY).map(([c, l]) => ({ label: l, active: shown === c, attrs: shown === c || st?.state === 'saving' ? '' : H(() => pick(c)) })) }) + `</div>` +
      (r.readiness === 'all' && r.note && !st ? U.notice({ text: r.note, action: U.button({ label: 'Update all-groomed', kind: 'ghost', attrs: H(() => pick('all')) }) }) : '') });
}
function plDetail(r, d) {
  if (!r.key) { const col = PL.cell?.col, all = Object.values(d.stories).filter(s => !s.epic && s.level !== 'done' && (col == null ? s.col : s.col === col));
    return U.notice({ text: col == null ? `Stories with no epic that are in an upcoming release. ${d.loose.unscheduled} more have no epic and no release.` : `${shortDate(col)} release, no epic` }) + (all.length ? U.rows(all.map(plStory)) : U.empty({ icon: 'check', title: 'None', text: 'Nothing here.' })); }
  const whole = PL.cell?.col == null; let mine = Object.values(d.stories).filter(s => s.epic === r.key && (whole || s.col === PL.cell.col)), narrowed = '';
  if (r.bucket && whole && !PL.all[r.key]) { const sched = mine.filter(s => s.col), thin = sched.filter(s => s.level === 'thin'), pick = thin.length ? thin : sched;
    if (pick.length && pick.length < mine.length) { narrowed = U.notice({ text: `${pick.length} ${thin.length ? 'in upcoming releases need definition' : 'in upcoming releases'}`, action: U.button({ label: `View all ${mine.length}`, kind: 'ghost', attrs: H(() => { PL.all[r.key] = true; render(); }) }) }); mine = pick; } }
  const order = { thin: 0, ready: 1, active: 2, done: 3 }; mine.sort((a, b) => (a.col || '9').localeCompare(b.col || '9') || order[a.level] - order[b.level]);
  return (whole ? '' : U.notice({ text: `${shortDate(PL.cell.col)} release`, action: U.button({ label: `Show all ${r.stories} stories`, kind: 'ghost', attrs: H(() => { PL.cell = { row: r.key, col: null }; render(); }) }) })) + narrowed + (whole && r.stage !== 'shipped' ? plReadiness(r) : '') +
    (mine.length ? U.rows(mine.map(plStory)) : U.empty({ icon: 'ticket', title: 'No stories yet', text: 'Add stories to this epic in Jira.', action: U.button({ label: `Open ${r.key} in Jira`, icon: 'external-link', attrs: H(() => window.open(r.url, '_blank', 'noopener')) }) }));
}
function plRows(list, d) {
  return list.map(r => { const k = r.key || 'loose', open = PL.cell?.row === k, st = r.stage && PL_STAGE[r.stage], tog = col => H(() => { PL.cell = open && PL.cell.col === col ? null : { row: k, col }; render(); });
    return { open, leadAttrs: tog(null), detail: open ? plDetail(r, d) : '',
      lead: `<b>${esc(r.summary)}</b><span class="ui-matrix-lead-meta">${r.key ? esc(r.key) : ''}${st ? U.chip({ label: st[0], tone: st[1] }) : ''}${r.unscheduled ? `<span title="Open stories with no release">${+r.unscheduled} no release</span>` : ''}</span>`,
      cells: d.cols.map(c => { const cell = r.cells[c.id]; return cell ? { html: plBar(cell), attrs: tog(c.id), on: open && PL.cell.col === c.id } : null; }) }; });
}
function renderReleases() {
  planningFetch(false);
  const seg = roadmapTabs(), d = PL.data;
  if (!d) return `<div class="ui-col">${U.pageHead({ title: 'Roadmap', sub: 'Releases, from Jira', actions: seg })}<div class="ui-card">${PL.err ? U.empty({ icon: 'triangle-alert', title: "Couldn't read Jira", text: PL.err, action: U.button({ label: 'Try again', attrs: H(() => planningFetch(true)) }) })
    : U.empty({ busy: true, title: 'Reading Jira', text: 'Releases, sprints, epics and stories in CCC. A few seconds.' })}</div></div>`;
  const sp = d.sprints.find(s => s.state === 'active'), nx = d.sprints.find(s => s.state === 'future'), soon = d.cols.filter(c => c.days <= 45);
  const soonThin = d.queue.filter(g => soon.some(c => c.id === g.col)).reduce((n, g) => n + g.items.length, 0), sched = d.rows.filter(r => r.first), unsched = d.rows.filter(r => !r.first);
  const head = d.cols.map(c => ({ label: shortDate(c.date), sub: c.versions.map(v => v.name.replace(' - APP', ' app')).join(' · '), note: plDays(c.days), tone: c.overdue ? 'bad' : '', title: c.versions.map(v => v.name + (v.description ? ': ' + v.description : '')).join('\n') }));
  const q = d.queue.filter(g => g.col), none = d.queue.find(g => !g.col), colName = id => { const c = d.cols.find(x => x.id === id); return `${shortDate(c.date)} · ${c.versions.map(v => v.name).join(' + ')}`; };
  return `<div class="ui-col" style="max-width:1280px">${U.pageHead({ title: 'Roadmap', sub: [PL.loading ? 'Reading Jira…' : 'From Jira ' + ago(d.at), sp && `Sprint ${sp.name} ends ${shortDate(sp.end)}`, nx && `next ${nx.name} (${shortDate(nx.start)} to ${shortDate(nx.end)})`].filter(Boolean).join(' · '),
      actions: seg + '<span class="ui-grow"></span>' + U.button({ label: 'Refresh', icon: 'refresh-cw', kind: 'ghost', title: 'Read what changed in Jira since the last read (no Claude)', attrs: H(() => planningFetch(true)) }),
      stats: [{ icon: 'pencil-ruler', value: soonThin, label: `need definition in the next ${soon.length} release${soon.length === 1 ? '' : 's'}` }, { icon: 'zap', value: d.needStories.length, label: 'epics need stories' }] })}
    ${U.matrix({ corner: 'Epic', head, rows: plRows([...sched, d.loose], d) })}
    ${U.legend([{ tone: 'good', label: 'Done' }, { tone: 'accent', label: 'In progress' }, { tone: 'neutral', label: 'Groomed' }, { tone: 'warn', label: 'Needs definition' }])}
    ${unsched.length ? U.group({ icon: 'calendar-off', title: 'Epics with nothing in a release yet', count: unsched.length, open: ui.open.plUnsched === true, toggleAttrs: H(() => { ui.open.plUnsched = ui.open.plUnsched !== true; render(); }), body: U.matrix({ corner: 'Epic', head, rows: plRows(unsched, d) }) }) : ''}
    ${U.stamp({ label: `Grooming queue · ${q.reduce((n, g) => n + g.items.length, 0)} in upcoming releases` })}
    ${d.needStories.length ? U.group({ icon: 'zap', title: 'Roadmap epics that need stories', count: d.needStories.length, open: isOpen('plNeed'), toggleAttrs: toggle('plNeed'), body: U.rows(d.needStories.map(e => `<div ${H(() => window.open(e.url, '_blank', 'noopener'))} style="cursor:pointer">${U.row({ lead: U.chip({ label: e.key }), text: e.summary,
      sub: PL_STAGE[e.stage][2] + (e.stories ? ` · ${e.stories} stor${e.stories === 1 ? 'y' : 'ies'} so far` : ' · no stories yet'), meta: U.chip({ label: PL_STAGE[e.stage][0], tone: PL_STAGE[e.stage][1] }) })}</div>`)) }) : ''}
    ${q.map(g => U.group({ icon: 'package', title: colName(g.col), count: g.items.length, open: isOpen('plq' + g.col), toggleAttrs: toggle('plq' + g.col), body: U.rows(g.items.map(plStory)) })).join('') || `<div class="ui-card">${U.empty({ icon: 'check', title: 'All groomed', text: 'Nothing in an upcoming release needs definition.' })}</div>`}
    ${none ? U.group({ icon: 'inbox', title: 'Not in a release yet', count: none.items.length, hint: 'Stories that need definition', open: ui.open.plNone === true, toggleAttrs: H(() => { ui.open.plNone = ui.open.plNone !== true; render(); }),
      body: U.rows([...none.items].sort((a, b) => String(b.updated).localeCompare(String(a.updated))).slice(0, 80).map(plStory)) + (none.items.length > 80 ? U.notice({ text: 'Showing the 80 most recently updated.' }) : '') }) : ''}</div>`;
}
const roadmapTabs = () => U.segmented({ label: 'Roadmap view', items: [['overview', 'Overview'], ...(S.rig?.features?.jiraPlanning ? [['outlook', 'Outlook'], ['releases', 'Releases'], ['noepic', 'No epic']] : []), ['areas', 'By area']].map(([k, l]) => ({ label: l, active: (ui.rm || 'overview') === k, attrs: H(() => { ui.rm = k; store.set('helm.next.rm', k); render(); }) })) });
