const SU = { st: null, form: null, loading: false, upd: null, busy: '', tokens: {} };
const suGet = (o, p) => p.split('.').reduce((x, k) => x?.[k], o);
const suSet = (o, p, v) => { const ks = p.split('.'); let x = o; for (const k of ks.slice(0, -1)) x = x[k]; x[ks.at(-1)] = v; };
async function suLoad(force) { if (SU.loading || (SU.st && !force)) return; SU.loading = true;
  try { SU.st = await api('/api/setup'); if (!SU.form || force) SU.form = suForm(SU.st); } finally { SU.loading = false; } render(); }
function suForm(st) { const r = st.rig, blank = st.blank, p = r.person || {};
  return { name: blank ? '' : p.full || p.name || '', email: blank ? '' : p.email || '', pronouns: { she: 'she', he: 'he' }[p.pronouns?.they] || 'they', intro: blank ? '' : p.intro || '',
    workspaces: (r.workspaces || []).map(w => ({ ...w })), connections: (r.connections || []).map(c => ({ ...c, settings: { ...(c.settings || {}) } })),
    notes: r.folders?.notes || st.notesDefault || '~/Helm/notes', projects: r.folders?.projects || '', goals: '', about: blank ? '' : st.about || '' }; }

const suIn = path => `data-keep data-su="${esc(path)}"`;
document.addEventListener('input', e => { const el = e.target.closest?.('[data-su]'); if (el && SU.form) suSet(SU.form, el.dataset.su, el.value); });
document.addEventListener('change', e => { const el = e.target.closest?.('[data-su]'); if (el && SU.form) { suSet(SU.form, el.dataset.su, el.value); if (el.tagName === 'SELECT') render(); } });

async function awaitRestart(said) {
  SU.busy = said || 'Restarting Helm'; render();
  await new Promise(r => setTimeout(r, 1500));
  for (let i = 0; i < 60; i++) { try { const r = await fetch('/api/state'); if (r.ok) break; } catch {} await new Promise(r => setTimeout(r, 1500)); }
  SU.busy = ''; SU.st = null; SU.form = null; SU.upd = null; await load(); await suLoad(true);
}
const suDo = (path, body, said) => async () => { try { const r = await api(path, body); if (r.restart) await awaitRestart(said); else { await suLoad(true); } return r; } catch { SU.busy = ''; render(); } };

const AI = [['full', 'Full', 'Claude reads and drafts here'], ['read', 'List only', 'Helm lists things; Claude never sees contents'], ['off', 'Off', 'Nothing from here goes to Claude']];
function suWorkspaces() { const f = SU.form;
  return U.rows(f.workspaces.map((w, i) => U.row({ lead: U.dot(), text: { html: U.input({ value: w.name, placeholder: 'Client or area of work, e.g. Personal', attrs: suIn(`workspaces.${i}.name`) }) },
    meta: U.select({ label: 'AI', value: w.ai || 'full', options: AI.map(([v, l]) => ({ value: v, label: l })), attrs: `data-su="workspaces.${i}.ai"`, title: AI.map(([, l, t]) => `${l}: ${t}`).join('\n') }),
    actions: f.workspaces.length > 1 ? U.iconButton({ icon: 'x', label: 'Remove this workspace', attrs: H(() => { const id = w.id; f.workspaces.splice(i, 1); f.connections = f.connections.filter(c => c.workspace !== id); render(); }) }) : '' }))) +
    U.button({ label: 'Add a workspace', icon: 'plus', attrs: H(() => { f.workspaces.push({ id: 'w' + Date.now().toString(36), name: '', ai: 'full' }); render(); }) });
}
function suConnections() { const f = SU.form, kinds = SU.st.kinds;
  return f.workspaces.filter(w => w.name.trim()).map(w => { const mine = f.connections.filter(c => c.workspace === w.id);
    const add = (e, el) => openMenu(e, el, `Connect to ${w.name}`, kinds.filter(k => k.many || !f.connections.some(c => c.kind === k.id)).map(k => ({ label: k.label, icon: 'plus', run: () => { f.connections.push({ kind: k.id, workspace: w.id, via: Object.keys(k.roads)[0], settings: {} }); render(); } })));
    return U.section({ label: w.name + (w.ai === 'off' ? ' · AI off' : ''), right: U.button({ label: 'Add a connection', icon: 'plus', kind: 'ghost', attrs: H(add) }),
      body: mine.length ? U.rows(mine.map(c => { const i = f.connections.indexOf(c), k = kinds.find(x => x.id === c.kind), roads = Object.keys(k.roads), token = c.via === 'token';
        return U.row({ lead: U.appIcon(c.kind === 'drive' ? 'docs' : c.kind) || U.icon('plug', 'sm'), text: k.label,
          sub: token ? 'Helm reads this in code with a token kept in your Mac\'s Keychain.' : 'Connect this account in Claude (claude.ai → Settings → Connectors). Helm uses it through your Claude sign-in.',
          meta: (roads.length > 1 ? U.select({ label: 'By', value: c.via, options: roads.map(r => ({ value: r, label: r === 'token' ? 'Token' : 'Claude connector' })), attrs: `data-su="connections.${i}.via"` }) : '') +
            (k.many || /gmail|calendar|drive/.test(c.kind) ? U.input({ label: 'Account', value: c.settings.address || '', placeholder: 'you@client.com', attrs: suIn(`connections.${i}.settings.address`) }) : '') +
            (token ? (SU.st.tokens[c.kind] || SU.tokens[c.kind] ? U.chip({ label: 'Token saved', tone: 'good' }) : `<label class="ui-form"><span>Token</span><input type="password" placeholder="Paste it here" data-keep id="tok-${esc(c.kind)}"></label>` +
              U.button({ label: 'Save', attrs: H(async () => { const v = $('tok-' + c.kind)?.value; try { await api('/api/setup/token', { kind: c.kind, token: v }); SU.tokens[c.kind] = true; toast('Saved in your Keychain'); render(); } catch {} }) })) : ''),
          actions: U.iconButton({ icon: 'x', label: 'Remove', attrs: H(() => { f.connections.splice(i, 1); render(); }) }) }); }))
        : U.notice({ text: 'Nothing connected yet. Helm still works for chats and notes; connections let it read your mail, calendar and tasks.' }) }); }).join('');
}
function suAbout() { const f = SU.form;
  return `<div class="ui-formgrid">${U.input({ label: 'Your name', value: f.name, placeholder: 'First and last name', attrs: suIn('name') })}${U.input({ label: 'Email', value: f.email, placeholder: 'The one you sign in to Claude with', attrs: suIn('email') })}` +
    U.select({ label: 'Pronouns', value: f.pronouns, options: [{ value: 'she', label: 'she / her' }, { value: 'he', label: 'he / him' }, { value: 'they', label: 'they / them' }], attrs: 'data-su="pronouns"' }) +
    U.input({ label: 'What you do, in a few words', value: f.intro, placeholder: 'an operations consultant for three clients', attrs: suIn('intro') }) + '</div>';
}
const suFolders = () => `<div class="ui-formgrid">${U.input({ label: 'Notes folder (Helm makes it if it is not there)', value: SU.form.notes, attrs: suIn('notes') })}${U.input({ label: 'Projects folder (optional)', value: SU.form.projects, placeholder: '~/Documents/Work', attrs: suIn('projects') })}</div>` +
  U.notice({ text: 'Helm keeps what it learns as plain files in the notes folder. Claude can read and edit files in these two folders without asking; anywhere else it asks first.' });
const suSave = first => U.button({ label: first ? 'Finish setting up' : 'Save changes', icon: 'check', kind: 'primary', attrs: H(suDo('/api/setup/save', SU.form, first ? 'Setting up your Helm' : 'Saving')) });

function renderOnboarding() {
  suLoad(); const st = SU.st;
  if (!st || !SU.form) return `<div class="ui-col"><div class="ui-card">${U.empty({ busy: true, title: 'Getting ready', text: 'One moment.' })}</div></div>`;
  if (SU.busy) return `<div class="ui-col"><div class="ui-card">${U.empty({ busy: true, title: SU.busy, text: 'About ten seconds. This page comes back by itself.' })}</div></div>`;
  const signIn = st.claude ? U.notice({ icon: 'check', tone: 'good', text: 'Helm is signed in to Claude.' })
    : U.notice({ text: 'Helm signs in to Claude by itself, in its own folder. Your other Claude apps and their settings are not touched.', action: U.button({ label: S.login?.status === 'waiting' ? 'Waiting for you in the browser…' : 'Sign in to Claude', icon: 'log-in', kind: 'primary', attrs: H(async () => { await api('/api/login', {}); toast('Finish signing in in your browser, then come back here.'); const t = setInterval(async () => { const s = await api('/api/setup').catch(() => null); if (s?.claude) { clearInterval(t); SU.st = { ...SU.st, claude: true }; render(); } }, 3000); }) }) });
  return `<div class="ui-col">${U.pageHead({ title: 'Welcome to Helm', sub: 'Set it up once. Everything here can be changed later.' })}
    ${U.step({ n: 1, title: 'Sign in to Claude', done: st.claude, body: signIn })}
    ${U.step({ n: 2, title: 'About you', body: suAbout() })}
    ${U.step({ n: 3, title: 'Your workspaces', hint: 'One per client or area of work. Helm keeps each one\'s accounts and material apart.', body: suWorkspaces() })}
    ${U.step({ n: 4, title: 'Connect your tools', hint: 'For each workspace, the accounts Helm may use. Skip any you are not allowed to connect.', body: suConnections() || U.notice({ text: 'Name a workspace first.' }) })}
    ${U.step({ n: 5, title: 'Your notes and files', body: suFolders() })}
    ${U.step({ n: 6, title: 'What you want from Helm', hint: 'In your own words. Claude reads this in every chat, and you can edit it any time.', body: U.textarea({ value: SU.form.goals, rows: 5, placeholder: 'What takes too much of your day? What do you keep dropping? What would a good week look like?', attrs: suIn('goals') }) })}
    <div class="ui-card">${U.notice({ text: 'Finishing writes your setup to ' + st.dir + ' and restarts Helm. Nothing is sent anywhere.', action: suSave(true) })}</div></div>`;
}

async function updCheck() { SU.upd = { loading: true }; render(); try { SU.upd = await api('/api/update'); } catch { SU.upd = { error: 'Could not check' }; } render(); }
function rigUpdateFile() { const inp = Object.assign(document.createElement('input'), { type: 'file', accept: '.json,.helmrig,application/json' });
  inp.onchange = async () => { const text = await inp.files[0]?.text(); if (!text) return; let p; try { p = await api('/api/setup/update/read', { text }); } catch { return; }
    openModal(M => U.modal({ title: 'Apply this update to your Rig?', text: (p.from ? `From ${p.from}. ` : '') + (p.note || 'No note.'),
      body: U.rows(p.changes.map(c => U.row({ lead: U.icon(c.file ? 'file-text' : 'sliders-horizontal', 'sm'), text: c.what, sub: c.file ? (c.from == null ? 'New file' : 'Replaces your current file') + `, ${String(c.to).length} characters` : `${JSON.stringify(c.from)} → ${JSON.stringify(c.to)}`.slice(0, 200) })), true) + U.notice({ text: 'You can go back afterwards from History.' }),
      actions: U.button({ label: 'Cancel', kind: 'ghost', attrs: M(closeModal) }) + U.button({ label: 'Apply', icon: 'check', kind: 'primary', attrs: M(() => { closeModal(); suDo('/api/setup/update/apply', { text }, 'Applying the update')(); }) }) })); };
  inp.click(); }
async function rigShare() { const s = await api('/api/setup/snapshot'), a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([JSON.stringify(s, null, 2)], { type: 'application/json' })), download: `helm-rig-${S.rig.name.toLowerCase()}-${S.today}.json` });
  a.click(); const to = S.core?.support; toast('Saved to Downloads: your settings with emails masked. No data, no tokens.' + (to?.email ? ' Attach it to an email to ' + (to.name || to.email) + '.' : ''));
  if (to?.email) setTimeout(() => { location.href = `mailto:${to.email}?subject=${encodeURIComponent('[Helm rig] ' + S.rig.full)}&body=${encodeURIComponent('My Helm setup is attached (the file Helm just saved to Downloads).')}`; }, 800); }
function renderSetup() {
  suLoad(); const st = SU.st;
  if (!st || !SU.form) return `<div class="ui-col">${U.pageHead({ title: 'Setup' })}<div class="ui-card">${U.empty({ busy: true, title: 'Reading your setup', text: 'One moment.' })}</div></div>`;
  if (SU.busy) return `<div class="ui-col">${U.pageHead({ title: 'Setup' })}<div class="ui-card">${U.empty({ busy: true, title: SU.busy, text: 'About ten seconds. This page comes back by itself.' })}</div></div>`;
  if (!SU.upd) updCheck(); const u = SU.upd || {}, open = k => ui.open['su' + k] === true, tog = k => H(() => { ui.open['su' + k] = !open(k); render(); });
  const confirm = (title, label, run) => confirmMenu(title, label, run);
  const updates = u.loading ? U.empty({ busy: true, title: 'Checking for updates', text: '' }) : !u.installed ? U.notice({ text: u.note || 'Updates are not set up in this copy.' })
    : U.rows([U.row({ lead: U.icon('package', 'sm'), text: `Helm ${u.version}`, sub: u.error || (u.newer ? `Version ${u.latest} is ready` + (u.publishedAt ? `, released ${shortDate(u.publishedAt.slice(0, 10))}` : '') : 'You are on the latest version') + (u.busy ? ` · ${u.busy}…` : ''),
        meta: u.newer ? U.chip({ label: 'Update ready', tone: 'accent' }) : U.chip({ label: 'Up to date', tone: 'good' }),
        actions: U.button({ label: 'Check', kind: 'ghost', attrs: H(updCheck) }) + (u.newer ? U.button({ label: `Update to ${u.latest}`, icon: 'download', kind: 'primary', attrs: H(async () => { SU.busy = 'Updating Helm. A minute or two'; render(); try { await api('/api/update/install', {}); await awaitRestart('Starting the new version'); } catch { SU.busy = ''; SU.upd = null; render(); } }) }) : '') })], true) +
      (u.newer && u.notes ? U.section({ label: 'What changed', body: U.prose(u.notes) }) : '') +
      (u.previous ? U.notice({ text: `The version before this one (${u.previous}) is kept on this Mac.`, action: U.button({ label: `Go back to ${u.previous}`, icon: 'undo-2', attrs: H(confirm(`Go back to ${u.previous}?`, 'Yes, go back', suDo('/api/update/rollback', {}, 'Going back a version'))) }) }) : '') +
      U.notice({ text: 'An update replaces Helm\'s own code only. Your Rig, your notes and your data are in other folders and are not touched. Before switching, the new version is checked against your setup; if that fails, Helm stays where it is.' });
  return `<div class="ui-col">${U.pageHead({ title: 'Setup', sub: `${S.rig.full} · Rig in ${st.dir}` })}
    <div class="ui-card">${U.section({ label: 'Helm updates', body: updates })}</div>
    ${U.group({ icon: 'user', title: 'About you', open: open('about'), toggleAttrs: tog('about'), body: suAbout() + U.section({ label: 'What Claude is told about you and your goals', body: U.textarea({ value: SU.form.about, rows: 6, attrs: suIn('about') }) }) + `<div class="ui-card-foot">${suSave()}</div>` })}
    ${U.group({ icon: 'layers', title: 'Workspaces and connections', count: SU.form.workspaces.length, hint: 'Each client or area of work, and the accounts Helm may use in it', open: open('ws'), toggleAttrs: tog('ws'), body: suWorkspaces() + suConnections() + (st.problems.length ? st.problems.map(p => U.notice({ icon: 'triangle-alert', text: p })).join('') : '') + `<div class="ui-card-foot">${suSave()}</div>` })}
    ${U.group({ icon: 'folder', title: 'Notes and files', open: open('folders'), toggleAttrs: tog('folders'), body: suFolders() + `<div class="ui-card-foot">${suSave()}</div>` })}
    ${U.group({ icon: 'history', title: 'History of your Rig', count: st.history.length, hint: 'Every change is kept. Go back to any point.', open: open('hist'), toggleAttrs: tog('hist'), body: U.rows(st.history.map((h, i) => U.row({ lead: U.time(shortDate(h.at.slice(0, 10))), text: h.text, sub: clock(h.at),
        actions: i ? U.button({ label: 'Go back to this', kind: 'ghost', attrs: H(confirm('Put your Rig back to this point?', 'Yes, go back', suDo('/api/setup/restore', { to: h.id }, 'Going back'))) }) : U.chip({ label: 'Now', tone: 'accent' }) }))) +
      `<div class="ui-card-foot">${st.hasStart ? U.button({ label: 'Back to how it started', icon: 'undo-2', title: 'Your Rig as it was right after you first set Helm up', attrs: H(confirm('Put your Rig back to how it started?', 'Yes', suDo('/api/setup/restore', { to: 'start' }, 'Going back'))) }) : ''}` +
      U.button({ label: 'Reset to the basic Rig', icon: 'rotate-ccw', title: 'Keeps who you are, your folders and your workspaces. Removes connections and custom rules.', attrs: H(confirm('Reset to the basic Rig? You can undo this from History.', 'Yes, reset', suDo('/api/setup/reset', {}, 'Resetting'))) }) + '</div>' })}
    <div class="ui-card">${U.section({ label: 'Help from ' + (st.core.support?.name || 'support'), body: U.rows([
      U.row({ lead: U.icon('file-down', 'sm'), text: 'Apply an update to your Rig', sub: 'A file sent to you. Helm shows what it changes before anything happens.', actions: U.button({ label: 'Choose the file', attrs: H(rigUpdateFile) }) }),
      U.row({ lead: U.icon('share', 'sm'), text: 'Share your setup', sub: 'Your settings only, with emails masked. Never your notes, messages or tokens.', actions: U.button({ label: 'Save and email it', attrs: H(rigShare) }) }),
      U.row({ lead: U.icon('bug', 'sm'), text: 'Ask for something or report a problem', sub: 'Opens an email you send yourself.', actions: U.button({ label: 'Report', attrs: H(reportIssue) }) })], true) })}</div></div>`;
}

const wsNow = () => (S.rig.workspaces.length > 1 ? S.rig.workspaces.find(w => w.id === ui.ws) || null : S.rig.workspaces[0]);
function workspaceSwitch() { const ws = S.rig?.workspaces || []; if (ws.length < 2) return '';
  const cur = wsNow(), pick = id => { ui.ws = id; store.set('helm.next.ws', id); applyWorkspace(); render(); };
  return U.button({ label: cur ? cur.name : 'All workspaces', icon: 'layers', kind: 'ghost', title: 'Which workspace you are in. New chats start in it.', attrs: H((e, el) => openMenu(e, el, 'Workspace', [{ label: 'All workspaces', icon: 'layers', run: () => pick('') }, ...ws.map(w => ({ label: w.name + (w.ai === 'off' ? ' (AI off)' : ''), icon: 'circle', run: () => pick(w.id) }))])) });
}
