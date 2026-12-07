(function () {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const at = a => (a ? ' ' + a : '');
  const txt = o => (o && typeof o === 'object' ? o.html : esc(o));
  const APPS = ['calendar', 'claude', 'docs', 'gmail', 'granola', 'helm', 'hubspot', 'jira', 'meet', 'obsidian', 'slack', 'todoist'];

  const icon = (name, cls = '') => `<i data-lucide="${esc(name)}" class="ui-ic ${cls}" aria-hidden="true"></i>`;
  const appIcon = app => (APPS.includes(app) ? `<img class="ui-app" src="/icons/${app}.png" alt="">` : '');
  const button = ({ label, icon: ic, kind = 'plain', attrs, title, disabled }) =>
    `<button type="button" class="ui-btn ${kind}"${title ? ` title="${esc(title)}"` : ''}${disabled ? ' disabled' : ''}${at(attrs)}>${ic ? icon(ic) : ''}${esc(label)}</button>`;
  const iconButton = ({ icon: ic, label, attrs, on: isOn }) =>
    `<button type="button" class="ui-ibtn${isOn ? ' on' : ''}" aria-label="${esc(label)}" title="${esc(label)}"${isOn != null ? ` aria-pressed="${!!isOn}"` : ''}${at(attrs)}>${icon(ic)}</button>`;
  const chip = ({ label, tone = 'neutral' }) => `<span class="ui-chip ${tone}">${esc(label)}</span>`;
  const check = ({ checked, label, attrs }) =>
    `<button type="button" class="ui-check${checked ? ' on' : ''}" role="checkbox" aria-checked="${!!checked}" aria-label="${esc(label || (checked ? 'Mark not done' : 'Mark done'))}"${at(attrs)}>${checked ? icon('check') : ''}</button>`;
  const source = ({ app, label }) => `<span class="ui-src">${appIcon(app)}${esc(label)}</span>`;
  const claude = text => `<div class="ui-claude"><i data-lucide="sparkles" class="ui-ic" role="img" aria-label="Written by Claude"></i><span>${txt(text)}</span></div>`;
  const label = text => `<div class="ui-label">${esc(text)}</div>`;
  const time = text => `<span class="ui-time">${esc(text)}</span>`;
  const progress = pct => `<div class="ui-progress" role="progressbar" aria-valuenow="${+pct}" aria-valuemin="0" aria-valuemax="100"><span style="width:${Math.max(0, Math.min(100, +pct))}%"></span></div>`;
  const dot = tone => `<span class="ui-dot ${tone || ''}"></span>`;
  const segmented = ({ label: l, items }) =>
    `<div class="ui-seg" role="group" aria-label="${esc(l)}">${items.map(i => `<button type="button" aria-pressed="${!!i.active}"${at(i.attrs)}>${esc(i.label)}</button>`).join('')}</div>`;
  const tabs = ({ items }) =>
    `<nav class="ui-tabs" aria-label="Panel views">${items.map(i => `<button type="button" class="ui-tab" aria-pressed="${!!i.active}" aria-label="${esc(i.label)}" title="${esc(i.label)}"${at(i.attrs)}>${icon(i.icon)}<span class="ui-tab-label">${esc(i.label)}</span></button>`).join('')}</nav>`;
  const stat = ({ icon: ic, value, label: l, attrs }) => `<button type="button" class="ui-stat"${at(attrs)}>${icon(ic)}<b>${esc(value)}</b>${esc(l)}</button>`;
  const field = ({ placeholder, kbd, icon: ic = 'search', attrs, value = '', id }) =>
    `<label class="ui-field">${icon(ic)}<input type="text"${id ? ` id="${esc(id)}"` : ''} value="${esc(value)}" aria-label="${esc(placeholder)}" placeholder="${esc(placeholder)}"${at(attrs)}>${kbd ? `<kbd>${esc(kbd)}</kbd>` : ''}</label>`;

  const row = ({ lead = '', text, sub, meta = '', actions = '', done, attrs }) =>
    `<div class="ui-row${done ? ' done' : ''}"${at(attrs)}>${lead}<span class="ui-row-main">${txt(text)}${sub ? `<span class="ui-row-sub">${esc(sub)}</span>` : ''}</span>${meta}${actions ? `<span class="ui-row-actions">${actions}</span>` : ''}</div>`;
  const rows = (list, plain) => `<div class="ui-rows${plain ? ' plain' : ''}">${list.join('')}</div>`;
  const section = ({ label: l, right = '', body }) =>
    `<div class="ui-section"><div class="ui-section-head">${label(l)}<span class="ui-grow"></span>${right}</div>${body}</div>`;
  const card = ({ icon: ic, title, time: t, meta = '', actions = '', body = '', footer = '', state = '', attrs }) =>
    `<article class="ui-card ${state}"${at(attrs)}><header class="ui-card-head">${ic ? icon(ic) : ''}<div class="ui-card-titles"><h3 class="ui-card-title">${esc(title)}</h3>` +
    `${t || meta ? `<div class="ui-card-meta">${t ? time(t) : ''}${meta}</div>` : ''}</div>${actions}</header>${body}${footer ? `<div class="ui-card-foot">${footer}</div>` : ''}</article>`;
  const slim = ({ icon: ic, time: t, text, actions = '' }) => `<div class="ui-slim">${icon(ic)}${t ? time(t) : ''}<span class="ui-row-main">${esc(text)}</span>${actions}</div>`;
  const stamp = ({ label: l, current }) => `<div class="ui-stamp${current ? ' current' : ''}">${esc(l)}</div>`;
  const module = ({ title, count, src, body, menuAttrs, gripAttrs, attrs }) =>
    `<section class="ui-module"${at(attrs)}><header class="ui-module-head"><span class="ui-module-grip" title="Drag to reorder"${at(gripAttrs)}>${icon('grip-vertical', 'sm')}</span>` +
    `<h3 class="ui-module-title">${esc(title)}${count != null && count !== '' ? `<span>${esc(count)}</span>` : ''}</h3><span class="ui-grow"></span>${src ? source(src) : ''}` +
    `${iconButton({ icon: 'ellipsis', label: title + ' module options', attrs: menuAttrs })}</header><div class="ui-module-body">${body}</div></section>`;
  const empty = ({ icon: ic, title, text, action = '', busy }) => `<div class="ui-empty">${busy ? '<span class="ui-spin" role="status" aria-label="Working"></span>' : icon(ic)}<b>${esc(title)}</b><span>${esc(text)}</span>${action}</div>`;
  const menu = ({ title, items }) => `<div class="ui-menu" role="menu">${title ? label(title) : ''}${items.map(i => `<button type="button" role="menuitem"${at(i.attrs)}>${i.icon ? icon(i.icon) : ''}${esc(i.label)}</button>`).join('')}</div>`;
  const toast = ({ text, action = '' }) => `<div class="ui-toast" role="status"><span>${esc(text)}</span>${action}</div>`;

  const bar = ({ title = 'Helm', left = '', ask, right = '' }) => `<header class="ui-bar"><span class="ui-bar-title">${esc(title)}</span>${left ? `<span class="ui-bar-tools">${left}</span>` : ''}${ask ? `<button type="button" class="ui-bar-ask"${at(ask.attrs)}>${icon('sparkles', 'sm')}${esc(ask.label)}${ask.kbd ? `<kbd>${esc(ask.kbd)}</kbd>` : ''}</button>` : ''}<span class="ui-grow"></span>${right}</header>`;
  const panel = ({ tabItems, title, onModules, onDeck, modules, onAdd, foot = '' }) =>
    `<aside class="ui-panel"><div class="ui-panel-scroll">${tabs({ items: tabItems })}<div class="ui-panel-head"><h2 class="ui-panel-title">${esc(title)}</h2>` +
    `${onModules === false ? '' : iconButton({ icon: 'sliders-horizontal', label: 'Choose modules', attrs: onModules })}${button({ label: 'Put on deck', icon: 'square-arrow-out-up-right', attrs: onDeck })}</div>` +
    `${modules.join('')}</div><div class="ui-panel-dock">${onAdd === false ? '' : `<button type="button" class="ui-add"${at(onAdd)}>${icon('plus', 'sm')}Add module</button>`}<div class="ui-panel-foot">${foot}</div></div></aside>`;
  const pageHead = ({ title, sub, actions = '', stats = [] }) =>
    `<header class="ui-page-head"><h1 class="ui-page-title">${esc(title)}</h1><span class="ui-page-sub">${esc(sub || '')}</span>${actions}</header>` +
    (stats.length ? `<div class="ui-stats">${stats.map(stat).join('')}</div>` : '');

  const noOn = () => '';
  const ownerChip = f => chip(f.owner === 'you' ? { label: f.ownerLabel || 'You', tone: 'accent' } : f.owner ? { label: f.ownerLabel || f.owner } : { label: 'No owner', tone: 'bad' });

  function meetingCard(m, on = noOn) {
    const after = m.phase === 'after';
    const live = (m.prep || []).filter(p => !p.skipped), prepDone = live.filter(p => p.done).length;
    const open = (m.followups || []).filter(f => f.status === 'open'), mine = open.filter(f => f.owner === 'you').length;
    const meta = after
      ? chip({ label: 'Ended' }) + (m.wrapped ? chip({ label: 'Wrapped up', tone: 'good' }) : !m.followups ? chip({ label: 'Notes not processed' }) : open.length ? chip({ label: mine ? `${mine} for you to place` : `${open.length} to place`, tone: 'warn' }) : chip({ label: 'All placed', tone: 'good' }))
      : (m.startsIn ? chip({ label: m.startsIn, tone: 'accent' }) : '') + (live.length ? chip({ label: `Prep ${prepDone} of ${live.length}`, tone: prepDone === live.length ? 'good' : 'warn' }) : '');
    const words = o => (o.by === 'claude' ? claude(o.text) : `<div style="color:var(--ui-text-2);line-height:1.5">${esc(o.text)}</div>`);
    const placed = { task: ['In today', 'good'], tracked: ['Tracking', 'accent'], done: ['Done', 'good'] };
    const body = after
      ? (m.outcome ? section({ label: 'Outcome', right: source(m.outcome.src), body: words(m.outcome) }) : '') +
        section({ label: 'Follow-ups', right: iconButton({ icon: 'plus', label: 'Add follow-up', attrs: on('followup.add', m) }), body: m.followups?.length
          ? rows(m.followups.map(f => row({ text: f.text, done: f.status === 'done', meta: ownerChip(f), actions:
              placed[f.status] ? chip({ label: placed[f.status][0], tone: placed[f.status][1] }) + iconButton({ icon: 'undo-2', label: 'Put back', attrs: on('followup.reopen', f) })
              : (f.owner === 'you' || !f.owner ? button({ label: 'Add to today', icon: 'plus', attrs: on('followup.task', f) }) + button({ label: 'Draft', icon: 'sparkles', kind: 'soft', attrs: on('followup.draft', f) }) : '') +
                (f.owner !== 'you' ? button({ label: 'Track', icon: 'clock', kind: 'ghost', attrs: on('followup.track', f) }) : '') +
                iconButton({ icon: 'x', label: 'Not needed', attrs: on('followup.dismiss', f) }) })))
          : m.followups ? empty({ icon: 'check', title: 'No follow-ups', text: 'Nothing came out of this one.' })
          : empty({ icon: 'clock', title: 'Not captured yet', text: 'Follow-ups appear here once the meeting notes are processed.' }) })
      : (m.purpose ? section({ label: "What it's for", right: source(m.purpose.src), body: words(m.purpose) }) : '') +
        section({ label: 'Prep', right: iconButton({ icon: 'plus', label: 'Add prep item', attrs: on('prep.add', m) }), body: (m.prep?.length
          ? rows(m.prep.map(p => row({ lead: check({ checked: p.done, attrs: on('prep.toggle', p) }), text: p.text, done: p.done || p.skipped, meta: p.skipped ? chip({ label: 'Skipped' }) : p.by === 'claude' ? source({ label: 'Suggested' }) : '',
              actions: iconButton({ icon: 'x', label: 'Remove', attrs: on('prep.remove', p) }) })))
          : m.adding ? '' : empty({ icon: 'list-checks', title: 'No prep yet', text: 'Add what you want ready before it starts.' })) +
          (m.adding ? field({ placeholder: 'What do you want ready? Press Return to add', icon: 'plus', attrs: on('prep.input', m) }) : '') });
    const footer = after
      ? '<span class="ui-grow"></span>' + (m.wrapped ? button({ label: 'Reopen', kind: 'ghost', attrs: on('meeting.unwrap', m) }) : button({ label: 'Mark wrapped up', icon: 'check', kind: 'primary', attrs: on('meeting.wrap', m) }))
      : button({ label: 'Join', icon: 'video', kind: 'primary', attrs: on('meeting.join', m) }) + button({ label: 'Meeting doc', icon: 'file-text', attrs: on('meeting.doc', m) }) + (live.some(p => !p.done) ? button({ label: 'Skip prep', kind: 'ghost', attrs: on('prep.skip', m) }) : '');
    return card({ icon: after ? 'users' : 'video', title: m.title, time: `${m.start} to ${m.end}`, meta: meta + source({ label: m.who }), state: after && m.wrapped ? 'muted' : '',
      actions: iconButton({ icon: 'external-link', label: after ? 'Open notes' : 'Open in Calendar', attrs: on('meeting.open', m) }),
      body, footer });
  }

  function taskCard(t, on = noOn) {
    return card({ icon: 'target', title: t.title, time: t.start ? `${t.start} to ${t.end}` : '', state: t.current ? 'current' : '', attrs: t.attrs,
      meta: (t.current ? chip({ label: 'Now', tone: 'accent' }) : '') + (t.flags || []).map(chip).join('') + source({ app: t.app, label: `${t.mins} min` }),
      actions: iconButton({ icon: 'external-link', label: 'Open in source', attrs: on('task.open', t) }) + iconButton({ icon: 'ellipsis', label: 'More actions', attrs: on('task.menu', t) }),
      body: (t.why ? section({ label: 'Why today', right: source({ label: t.why.src }), body: `<div style="color:var(--ui-text-2);line-height:1.5">${esc(t.why.text)}</div>` }) : '') +
            (t.next ? section({ label: 'Next step', body: t.next.by === 'claude' ? claude(t.next.text) : esc(t.next.text) }) : ''),
      footer: button({ label: 'Done', icon: 'check', kind: 'primary', attrs: on('task.done', t) }) + button({ label: 'Snooze', icon: 'alarm-clock', attrs: on('task.snooze', t) }) +
              button({ label: 'Move', icon: 'clock', attrs: on('task.move', t) }) + button({ label: 'Hand to Claude', icon: 'sparkles', kind: 'soft', attrs: on('task.claude', t) }) });
  }

  function quickCard(q, on = noOn) {
    const mins = q.items.filter(i => !i.done).reduce((a, i) => a + i.mins, 0);
    return card({ icon: 'list-checks', title: 'Quick tasks', time: `${q.start} to ${q.end}`, meta: source({ app: q.app, label: `${q.items.filter(i => !i.done).length} left · ${mins} min` }),
      actions: iconButton({ icon: 'plus', label: 'Add quick task', attrs: on('quick.add', q) }),
      body: rows(q.items.map(i => row({ lead: check({ checked: i.done, attrs: on('task.done', i) }), text: i.text, sub: i.sub, done: i.done,
        meta: (i.due && !i.done ? chip(i.due) : '') + source({ label: `${i.mins} min` }),
        actions: i.done ? '' : button({ label: 'Give it a block', icon: 'target', kind: 'ghost', attrs: on('task.focus', i) }) + iconButton({ icon: 'sparkles', label: 'Hand to Claude', attrs: on('task.claude', i) }) +
          iconButton({ icon: 'alarm-clock', label: 'Snooze', attrs: on('task.snooze', i) }) }))) });
  }

  function decisionsCard(list, on = noOn) {
    return card({ icon: 'flag', title: 'Decisions', meta: chip({ label: `${list.length} open`, tone: 'warn' }),
      body: `<div class="ui-decisions">${list.map((d, i) => `<div class="ui-decision"><span class="ui-decision-n">${i + 1}</span><div class="ui-decision-body"><div class="ui-decision-text">${esc(d.text)}</div>` +
        (d.why || d.app ? `<div class="ui-decision-why">${d.app ? appIcon(d.app) : ''}<span>${esc(d.why || d.appLabel || '')}</span></div>` : '') +
        (d.note ? `<div class="ui-decision-step">${label('Suggested next step')}${claude(d.note)}</div>` : '') +
        `<div class="ui-row-actions">` + button({ label: 'Add to today', icon: 'plus', kind: 'soft', attrs: on('decision.task', d) }) + button({ label: 'Ask Claude', icon: 'sparkles', attrs: on('decision.ask', d) }) +
        button({ label: 'Open source', icon: 'external-link', kind: 'ghost', attrs: on('decision.open', d) }) + `<span class="ui-grow"></span>` +
        button({ label: 'Snooze', icon: 'alarm-clock', kind: 'ghost', attrs: on('decision.snooze', d) }) +
        button({ label: 'Handled', icon: 'check', kind: 'ghost', attrs: on('decision.done', d) }) + button({ label: 'Not right', icon: 'x', kind: 'ghost', attrs: on('decision.wrong', d) }) +
        `</div></div></div>`).join('')}</div>` });
  }

  function lookCard(list, total, on = noOn, cap = 4) {
    const shown = list.slice(0, cap);
    return card({ icon: 'inbox', title: 'Needs a look', meta: chip({ label: total > shown.length ? `${shown.length} of ${total}` : String(total) }),
      actions: button({ label: 'Open Inbox', icon: 'square-arrow-out-up-right', kind: 'ghost', attrs: on('inbox.open') }),
      body: rows(shown.map(l => row({ text: { html: `<b>${esc(l.who)}</b> <span style="color:var(--ui-text-2)">${esc(l.text)}</span>` }, meta: source({ app: l.app, label: l.appLabel }),
        actions: iconButton({ icon: 'check', label: 'Mark seen', attrs: on('look.seen', l) }) }))) });
  }

  const group = ({ icon: ic, title, count, hint = '', open = true, toggleAttrs, action = '', body }) =>
    `<section class="ui-card ui-group"><header class="ui-group-head"><button type="button" class="ui-group-toggle" aria-expanded="${!!open}"${at(toggleAttrs)}>${icon(open ? 'chevron-down' : 'chevron-right')}${ic ? icon(ic) : ''}` +
    `<b>${esc(title)}</b>${count != null ? `<span class="ui-group-count">${esc(count)}</span>` : ''}<span class="ui-group-hint">${esc(hint)}</span></button>${action}</header>${open ? body : ''}</section>`;

  function messageRow(m, on = noOn) {
    return row({ text: { html: `<b>${esc(m.who)}</b>${m.where ? ` <span style="color:var(--ui-text-3)">${esc(m.where)}</span>` : ''} ${appIcon(m.src)}${m.important ? ' ' + chip({ label: 'Changes something', tone: 'accent' }) : ''}` +
        `<span class="ui-row-sub" style="color:var(--ui-text)">${esc(m.subj)}</span>${m.claude && m.box !== 'done' ? claude(m.claude) : ''}` },
      meta: time(m.timeLabel || ''),
      actions: (m.box === 'reply' ? button({ label: 'Draft reply', icon: 'sparkles', kind: 'soft', attrs: on('message.draft', m) }) : '') +
        (m.box === 'done' ? button({ label: 'Not handled', kind: 'ghost', attrs: on('message.unhandle', m) }) : iconButton({ icon: 'message-circle', label: 'Ask Claude about this', attrs: on('message.ask', m) }) + iconButton({ icon: 'check', label: 'Mark handled', attrs: on('message.handle', m) })) });
  }

  function areaCard(a, on = noOn, jiraUrl = k => '#') {
    const tone = { green: 'good', amber: 'warn', red: 'bad' }[a.health?.level] || 'neutral';
    return card({ icon: 'map', title: a.title, meta: (a.health?.label ? chip({ label: a.health.label, tone }) : '') + source({ label: `${a.tasks || 0} tasks · ${a.msgs || 0} messages` }),
      actions: iconButton({ icon: 'ellipsis', label: 'More actions', attrs: on('area.menu', a) }),
      body: (a.goal ? `<div style="color:var(--ui-text-2)">${esc(a.goal)}</div>` : '') + (a.why ? section({ label: 'Where it stands', body: claude(a.why) }) : '') +
        (a.milestones?.length ? section({ label: 'Milestones', right: source({ label: 'Roadmap' }), body: rows(a.milestones.map(m => row({ lead: dot(m.state === 'past' ? 'good' : ''), text: m.label, meta: time(m.dateLabel || m.date), done: m.state === 'past' })), true) }) : '') +
        (a.next ? section({ label: 'Next step', body: claude(a.next) }) : ''),
      footer: (a.jira || []).slice(0, 4).map(k => `<a class="ui-chip" href="${esc(jiraUrl(k))}" target="_blank" rel="noopener">${appIcon('jira')}${esc(k)}</a>`).join('') + '<span class="ui-grow"></span>' + button({ label: 'Ask Claude', icon: 'sparkles', kind: 'soft', attrs: on('area.ask', a) }) });
  }

  const prose = text => { let h; try { h = window.marked ? marked.parse(String(text || ''), { breaks: true }) : esc(text); } catch { h = esc(text); }
    const d = document.createElement('div'); d.innerHTML = h; d.querySelectorAll('script,iframe,object,embed,style').forEach(n => n.remove());
    d.querySelectorAll('*').forEach(n => [...n.attributes].forEach(x => { if (/^on/i.test(x.name) || (x.name === 'href' && !/^https?:|^#/i.test(x.value))) n.removeAttribute(x.name); }));
    d.querySelectorAll('a').forEach(n => { n.target = '_blank'; n.rel = 'noopener'; });
    return `<div class="ui-prose">${d.innerHTML}</div>`; };
  const spinner = () => '<span class="ui-spin sm" role="status" aria-label="Working"></span>';

  const message = m => m.role === 'user'
    ? `<div class="ui-msg user"><div class="ui-bubble">${(m.images || []).map(u => `<img class="ui-msg-img" src="${esc(u)}" alt="Attached image">`).join('')}${m.text ? `<div>${esc(m.text)}</div>` : ''}${m.note ? `<div class="ui-msg-note">${esc(m.note)}</div>` : ''}</div></div>`
    : `<div class="ui-msg claude"${m.text ? '' : ' hidden'}${m.id ? ` id="box-${esc(m.id)}"` : ''}>${icon('sparkles')}<div class="ui-msg-body"><div${m.id ? ` id="live-${esc(m.id)}"` : ''}>${m.text ? prose(m.text) : ''}</div>` +
      (m.did?.length ? `<details class="ui-did"><summary>${icon('check-check', 'sm')}Claude made ${m.did.length} change${m.did.length === 1 ? '' : 's'}</summary>${m.did.map(x => `<div>${esc(x)}</div>`).join('')}</details>` : '') + (m.foot || '') + `</div></div>`;
  const working = ({ text, id }) => `<div class="ui-working"${id ? ` id="${esc(id)}"` : ''}>${spinner()}<span>${esc(text || 'Thinking')}</span></div>`;
  const thread = html => `<div class="ui-thread">${html}</div>`;

  const prompts = list => `<div class="ui-prompts">${list.map(p => button({ label: p.label, icon: 'sparkles', kind: 'soft', attrs: p.attrs })).join('')}</div>`;
  const thumb = ({ src, removeAttrs }) => `<span class="ui-thumb"><img src="${esc(src)}" alt="Attached image">${removeAttrs ? `<button type="button" aria-label="Remove image"${at(removeAttrs)}>${icon('x')}</button>` : ''}</span>`;
  const textarea = ({ id, placeholder = '', value = '', rows: r = 3, attrs }) => `<textarea class="ui-textarea"${id ? ` id="${esc(id)}"` : ''} rows="${+r}" placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}"${at(attrs)}>${esc(value)}</textarea>`;

  const composer = c => `<div class="ui-composer-wrap">${c.above || ''}<div class="ui-composer">${c.attach ? `<div class="ui-composer-attach">${c.attach}</div>` : ''}` +
    `<textarea rows="1" placeholder="${esc(c.placeholder)}" aria-label="Message to Claude"${at(c.attrs)}>${esc(c.value || '')}</textarea>` +
    `<div class="ui-composer-foot">${c.tools || ''}<span class="ui-grow"></span>${c.running ? button({ label: 'Stop', icon: 'square', attrs: c.stopAttrs }) + button({ label: 'Queue', icon: 'list-plus', kind: 'primary', title: 'Sends when Claude finishes', attrs: c.sendAttrs }) : button({ label: 'Send', icon: 'arrow-up', kind: 'primary', attrs: c.sendAttrs })}</div></div></div>`;
  const toggle = ({ label, icon: ic, on: isOn, title, attrs }) => `<button type="button" class="ui-toggle${isOn ? ' on' : ''}" aria-pressed="${!!isOn}"${title ? ` title="${esc(title)}"` : ''}${at(attrs)}>${ic ? icon(ic, 'sm') : ''}${esc(label)}</button>`;

  const approval = a => `<div class="ui-approval"><div class="ui-approval-head">${a.app ? appIcon(a.app) : icon('shield-alert')}<b>Claude needs your OK</b></div><div class="ui-approval-text">${esc(a.summary)}</div>` +
    (a.forTitle ? `<div class="ui-row-sub">For: ${esc(a.forTitle)}</div>` : '') + (a.note ? `<div class="ui-row-sub">Claude's note: ${esc(a.note)}</div>` : '') +
    (a.detail ? `<details class="ui-details"><summary>${esc(a.detailLabel || 'Exact request')}</summary><pre>${esc(a.detail)}</pre></details>` : '') + `<div class="ui-row-actions">${a.actions || ''}</div></div>`;

  const question = q => `<div class="ui-approval ask"><div class="ui-approval-head">${icon('message-circle-question')}<b>Claude has a question</b></div>${q.forTitle ? `<div class="ui-row-sub">For: ${esc(q.forTitle)}</div>` : ''}` +
    q.questions.map(x => `<div class="ui-question"><div class="ui-question-text">${x.header ? chip({ label: x.header }) : ''}${esc(x.text)}${x.multi ? ' <span class="ui-row-sub" style="display:inline">(pick any)</span>' : ''}</div><div class="ui-choices">` +
      x.options.map(o => `<button type="button" class="ui-choice${o.on ? ' on' : ''}" aria-pressed="${!!o.on}"${at(o.attrs)}><b>${x.multi ? icon(o.on ? 'square-check' : 'square', 'sm') : ''}${esc(o.label)}</b>${o.description ? `<span>${esc(o.description)}</span>` : ''}${o.preview ? `<pre>${esc(o.preview)}</pre>` : ''}</button>`).join('') +
      `</div>${x.other ? `<label class="ui-field"><input type="text" placeholder="Or say something else" aria-label="Another answer" value="${esc(x.other.value || '')}"${at(x.other.attrs)}></label>` : ''}</div>`).join('') +
    `<div class="ui-row-actions">${q.actions || ''}</div></div>`;

  const artifact = x => `<section class="ui-artifact"><header><button type="button" class="ui-group-toggle" aria-expanded="${!!x.open}"${at(x.toggleAttrs)}>${icon(x.open ? 'chevron-down' : 'chevron-right')}${icon({ chart: 'bar-chart-3', table: 'table', jira: 'ticket' }[x.kind] || 'file-text')}<b>${esc(x.title)}</b></button>${x.actions || ''}</header>${x.open ? `<div class="ui-artifact-body">${x.body}</div>` : ''}</section>`;

  const table = ({ columns, rows: rs }) => `<div class="ui-table-wrap"><table class="ui-table"><thead><tr>${columns.map(c => { const o = typeof c === 'object' ? c : { label: c }; return `<th${o.title ? ` title="${esc(o.title)}"` : ''}${o.num ? ' class="num"' : ''}>${esc(o.label)}</th>`; }).join('')}</tr></thead><tbody>` +
    rs.map(r => `<tr>${r.map((v, i) => `<td${typeof columns[i] === 'object' && columns[i].num ? ' class="num"' : ''}>${txt(v)}</td>`).join('')}</tr>`).join('') + `</tbody></table></div>`;

  const meter = ({ label: l, pct, note = '' }) => `<div class="ui-meter ${pct >= 90 ? 'bad' : pct >= 70 ? 'warn' : ''}"><span class="ui-meter-label">${esc(l)}</span>${progress(pct)}<b>${+pct}%</b><span class="ui-row-sub" style="display:inline">${esc(note)}</span></div>`;

  const notice = ({ icon: ic = 'info', text, tone = '', action = '' }) => `<div class="ui-notice ${tone}">${icon(ic)}<span class="ui-row-main">${txt(text)}</span>${action}</div>`;

  const modal = ({ title, text, body = '', actions = '' }) => `<div class="ui-scrim"><div class="ui-modal" role="dialog" aria-modal="true" aria-label="${esc(title)}"><h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ''}${body}<div class="ui-modal-actions">${actions}</div></div></div>`;

  const stack = ({ parts, count = '' }) => `<span class="ui-stack" title="${esc(parts.filter(x => x.n).map(x => `${x.n} ${x.label}`).join(' · '))}"><span class="ui-stack-bar">${parts.map(x => (x.n ? `<i class="${x.tone}" style="flex:${+x.n}"></i>` : '')).join('')}</span>${count ? `<span class="ui-stack-n">${txt(count)}</span>` : ''}</span>`;

  const matrix = ({ corner = '', head, rows: rs }) => { const cols = `style="--ui-cols:${head.length}"`;
    return `<div class="ui-matrix"><div class="ui-matrix-row head" ${cols}><div class="ui-matrix-lead">${corner}</div>${head.map(h => `<div class="ui-matrix-col ${h.tone || ''}"${h.title ? ` title="${esc(h.title)}"` : ''}><b>${esc(h.label)}</b>${h.sub ? `<span>${esc(h.sub)}</span>` : ''}${h.note ? `<span class="note">${esc(h.note)}</span>` : ''}</div>`).join('')}</div>` +
      rs.map(r => `<div class="ui-matrix-row${r.open ? ' open' : ''}" ${cols}><button type="button" class="ui-matrix-lead"${at(r.leadAttrs)}>${r.lead}</button>${r.cells.map(c => (c ? `<button type="button" class="ui-matrix-cell ${c.tone || ''}${c.on ? ' on' : ''}"${at(c.attrs)}>${c.html}</button>` : '<span class="ui-matrix-cell none"></span>')).join('')}</div>${r.open && r.detail ? `<div class="ui-matrix-detail">${r.detail}</div>` : ''}`).join('') + `</div>`; };
  const legend = items => `<div class="ui-legend">${items.map(i => `<span><i class="${i.tone}"></i>${esc(i.label)}</span>`).join('')}</div>`;

  const chatTabs = ({ home, items, parked, more, onNew, navy }) => `<nav class="ui-ctabs${navy ? ' navy' : ''}" aria-label="Open pages and chats">` +
    (home ? `<button type="button" class="ui-ctab-home${home.active ? ' on' : ''}" aria-current="${home.active ? 'page' : 'false'}" title="${esc(home.label)}"${at(home.attrs)}>${icon(home.icon || 'layout-dashboard', 'sm')}<span>${esc(home.label)}</span></button><i class="ui-ctab-sep"></i>` : '') +
    items.map(t => `<span class="ui-ctab${t.active ? ' on' : ''}"><button type="button" class="ui-ctab-main" aria-current="${t.active ? 'page' : 'false'}" title="${esc(t.label)}"${at(t.attrs)}>` +
      `${t.state === 'running' ? spinner() : t.state === 'waiting' ? '<i class="ui-ctab-dot warn" title="Needs your OK"></i>' : t.state === 'new' ? '<i class="ui-ctab-dot" title="New reply"></i>' : icon(t.icon || 'message-circle', 'sm')}<span>${esc(t.label)}</span></button>` +
      `<button type="button" class="ui-ctab-x" aria-label="Close tab"${at(t.closeAttrs)}>${icon('x', 'sm')}</button></span>`).join('') +
    `<button type="button" class="ui-ctab-new" aria-label="New chat" title="New chat (⌘K)"${at(onNew)}>${icon('plus', 'sm')}</button><span class="ui-grow"></span>` +
    `${parked?.count ? `<button type="button" class="ui-ctab-more" title="Chats parked out of the tabs"${at(parked.attrs)}>${icon('parking-square', 'sm')}${+parked.count} parked</button>` : ''}${more?.count ? `<button type="button" class="ui-ctab-more"${at(more.attrs)}>+${+more.count} more</button>` : ''}</nav>`;

  const itemHead = x => `<article class="ui-card ui-item"><div class="ui-item-eyebrow">${x.icon ? icon(x.icon, 'sm') : ''}<span>${esc(x.kind)}</span>${x.meta || ''}</div><h2 class="ui-item-title">${esc(x.title)}</h2>` +
    `${x.lede ? `<div class="ui-item-lede">${esc(x.lede)}</div>` : ''}${x.chips ? `<div class="ui-item-chips">${x.chips}</div>` : ''}${x.sections || ''}${x.actions ? `<div class="ui-card-foot">${x.actions}</div>` : ''}</article>`;

  const linkChip = l => (/^https?:\/\//i.test(l.href || '') ? `<a class="ui-chip" href="${esc(l.href)}" target="_blank" rel="noopener">${l.app ? appIcon(l.app) : l.icon ? icon(l.icon, 'sm') : ''}${esc(l.label)}</a>` : '');

  const timeline = ({ start, end, now, blocks }) => { const H = 64, y = m => (m - start) / 60 * H, hours = [];
    for (let h = Math.ceil(start / 60); h <= Math.floor(end / 60); h++) hours.push(`<div class="ui-tl-hour" style="top:${y(h * 60)}px"><span>${h % 12 || 12}${h >= 12 ? 'pm' : 'am'}</span></div>`);
    return `<div class="ui-card ui-tl" style="height:${y(end) + 28}px">${hours.join('')}${blocks.map(b => `<button type="button" class="ui-tl-block ${b.kind || 'other'}${b.done ? ' done' : ''}" style="top:${y(b.start) + 2}px;height:${Math.max(y(b.end) - y(b.start) - 4, 22)}px"${at(b.attrs)}>` +
      `<b>${b.done ? icon('check', 'sm') : ''}${esc(b.label)}</b>${b.end - b.start >= 40 && b.sub ? `<span>${esc(b.sub)}</span>` : ''}</button>`).join('')}` +
      `${now >= start && now <= end ? `<div class="ui-tl-now" style="top:${y(now)}px"></div>` : ''}</div>`; };

  const drawer = d => `<aside class="ui-drawer" role="complementary" aria-label="${esc(d.title || d.kind || 'Details')}"><header class="ui-drawer-head">` +
    `${d.backAttrs ? iconButton({ icon: 'arrow-left', label: 'Back', attrs: d.backAttrs }) : ''}${d.icon ? icon(d.icon, 'sm') : ''}<span class="ui-drawer-kind">${txt(d.kind || '')}</span><span class="ui-grow"></span>${d.actions || ''}` +
    `${iconButton({ icon: 'x', label: 'Close (Esc)', attrs: d.closeAttrs })}</header><div class="ui-drawer-body">${d.title ? `<h2 class="ui-item-title">${esc(d.title)}</h2>` : ''}${d.body || ''}</div>${d.foot ? `<footer class="ui-drawer-foot">${d.foot}</footer>` : ''}</aside>`;

  const facts = list => `<dl class="ui-facts">${list.map(f => `<div><dt>${esc(f.label)}</dt><dd>${f.value || '<span class="ui-none">None</span>'}</dd></div>`).join('')}</dl>`;

  const select = ({ label: l, options, value = '', attrs, disabled, title }) => `<label class="ui-form"><span>${esc(l)}</span><select${at(attrs)}${disabled ? ' disabled' : ''}${title ? ` title="${esc(title)}"` : ''}>` +
    `${options.map(o => `<option value="${esc(o.value)}"${String(o.value) === String(value) ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select></label>`;
  const input = ({ label: l, value = '', placeholder = '', attrs, options, big }) => { const id = options ? 'dl' + Math.random().toString(36).slice(2, 8) : '';
    return `<label class="ui-form${big ? ' big' : ''}">${l ? `<span>${esc(l)}</span>` : ''}<input type="text" value="${esc(value)}" placeholder="${esc(placeholder)}" aria-label="${esc(l || placeholder)}"${id ? ` list="${id}"` : ''}${at(attrs)}>` +
      `${options ? `<datalist id="${id}">${options.map(o => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join('')}</datalist>` : ''}</label>`; };

  const richtext = ({ id, html = '', tools = [], hint }) => `<div class="ui-rich"><div class="ui-rich-tools">${tools.map(t => `<button type="button" class="ui-ibtn" data-cmd="${esc(t.cmd)}" title="${esc(t.label)}" aria-label="${esc(t.label)}">${icon(t.icon)}</button>`).join('')}</div>` +
    `<div class="ui-rich-box ui-prose"${id ? ` id="${esc(id)}"` : ''} contenteditable="true" spellcheck="true">${html}</div>${hint ? `<div class="ui-rich-hint">${esc(hint)}</div>` : ''}</div>`;

  const inlineEdit = ({ value = '', placeholder = '', attrs, size = '', single, title }) =>
    `<textarea class="ui-inline ${size}" rows="1" data-keep${single ? ' data-single' : ''} placeholder="${esc(placeholder)}" aria-label="${esc(title || placeholder)}"${title ? ` title="${esc(title)}"` : ''}${at(attrs)}>${esc(value)}</textarea>`;

  const choice = ({ label: l, items }) => `<div class="ui-pick" role="radiogroup" aria-label="${esc(l)}">${items.map(i => `<button type="button" role="radio" class="${i.tone || ''}" aria-checked="${!!i.active}"${at(i.attrs)}>${i.icon ? icon(i.icon) : ''}${esc(i.label)}</button>`).join('')}</div>`;

  const step = ({ n, title, hint, done, body }) => `<section class="ui-card ui-step${done ? ' done' : ''}"><header class="ui-step-head"><span class="ui-step-n">${done ? icon('check', 'sm') : esc(n)}</span><h3 class="ui-card-title">${esc(title)}</h3></header>${hint ? `<div class="ui-step-hint">${esc(hint)}</div>` : ''}${body}</section>`;

  const score = ({ value, title }) => `<span class="ui-score${value == null ? ' none' : ''}"${title ? ` title="${esc(title)}"` : ''}>${value == null ? '–' : esc(value)}</span>`;

  window.UI = { esc, icon, appIcon, button, iconButton, chip, check, source, claude, label, time, progress, dot, segmented, tabs, stat, field,
    row, rows, section, card, slim, stamp, module, empty, menu, toast, bar, panel, pageHead, meetingCard, taskCard, quickCard, decisionsCard, lookCard, group, messageRow, areaCard,
    prose, spinner, message, working, thread, prompts, thumb, textarea, composer, toggle, approval, question, artifact, table, meter, notice, modal, stack, matrix, legend, chatTabs, itemHead, linkChip, timeline,
    drawer, facts, select, input, richtext, inlineEdit, score, choice, step };
})();
