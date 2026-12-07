import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT, DATA, CORE } from './config.mjs';
import { rig, RIG_DIR, RIG_CONTRACT, checkRig } from './rig.mjs';
import { KINDS, checkConnections } from './kinds.mjs';

const RIG_FILE = path.join(RIG_DIR, 'rig.json');
const HIST = path.join(RIG_DIR, '.history'), KEPT = ['rig.json', 'about.md', 'session-rules.md'];
const readJson = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const basic = () => readJson(path.join(ROOT, 'rig-basic', 'rig.json'));
const slug = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'w';
const tilde = p => (p && p.startsWith(os.homedir()) ? '~' + p.slice(os.homedir().length) : p);
const expand = p => (typeof p === 'string' && p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : p);

const entries = () => { try { return fs.readdirSync(HIST).filter(d => /^\d{13}$/.test(d)).sort(); } catch { return []; } };
const filesAt = dir => Object.fromEntries(KEPT.map(f => { try { return [f, fs.readFileSync(path.join(dir, f), 'utf8')]; } catch { return [f, null]; } }));
function commit(message) {
  fs.mkdirSync(HIST, { recursive: true });
  const now = filesAt(RIG_DIR), last = entries().at(-1);
  if (last && JSON.stringify(filesAt(path.join(HIST, last))) === JSON.stringify(now)) return false;
  let id = Date.now(); while (fs.existsSync(path.join(HIST, String(id)))) id++;
  const dir = path.join(HIST, String(id)); fs.mkdirSync(dir);
  for (const [f, t] of Object.entries(now)) if (t != null) fs.writeFileSync(path.join(dir, f), t);
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ at: new Date(id).toISOString(), text: message }) + '\n');
  if (fs.existsSync(path.join(RIG_DIR, '.git'))) { try { const g = (...x) => execFileSync('git', ['-C', RIG_DIR, ...x], { stdio: 'ignore' }); g('add', '-A'); g('commit', '-q', '-m', message); } catch {} }
  return String(id);
}
const startId = () => { try { return fs.readFileSync(path.join(HIST, 'start'), 'utf8').trim(); } catch { return null; } };

export const rawRig = () => readJson(RIG_FILE) || basic();
function writeRig(r, message) {
  const checked = checkRig(r);
  fs.mkdirSync(RIG_DIR, { recursive: true });
  fs.writeFileSync(RIG_FILE, JSON.stringify(r, null, 2) + '\n');
  commit(message);
  return checked;
}

export function status() {
  const history = entries().reverse().slice(0, 30).map(id => ({ id, ...(readJson(path.join(HIST, id, 'meta.json')) || { at: new Date(+id).toISOString(), text: '' }) }));
  return { blank: !!rig.blank, rig: rawRig(), dir: tilde(RIG_DIR), core: { version: CORE.version, support: CORE.support || null },
    kinds: Object.entries(KINDS).map(([id, k]) => ({ id, label: k.label, roads: Object.fromEntries(Object.entries(k.roads).map(([r, v]) => [r, { reads: v.reads, writes: v.writes }])), many: !!k.manyAccounts })),
    problems: checkConnections(rawRig().connections), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, history,
    hasStart: !!startId(), notesDefault: tilde(process.env.HELM_NOTES || path.join(os.homedir(), 'Helm', 'notes')), about: (() => { try { return fs.readFileSync(path.join(RIG_DIR, 'about.md'), 'utf8'); } catch { return ''; } })() };
}

const PRONOUNS = { she: { they: 'she', them: 'her', their: 'her', themself: 'herself' }, he: { they: 'he', them: 'him', their: 'his', themself: 'himself' }, they: { they: 'they', them: 'them', their: 'their', themself: 'themself' } };

export function buildRig(a, from = rawRig()) {
  const name = String(a.name || '').trim(), email = String(a.email || '').trim();
  if (!name) throw new Error('Your name is needed'); if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error('A real email address is needed');

  const remap = {}, seen = new Set(), workspaces = (a.workspaces || []).filter(w => String(w.name || '').trim()).map(w => {
    let id = w.id && !/^w[0-9a-z]{7,10}$/.test(w.id) ? w.id : slug(w.name); while (seen.has(id)) id += '-2'; seen.add(id); remap[w.id] = id;
    return { id, name: String(w.name).trim(), color: w.color || '', ai: ['full', 'read', 'off'].includes(w.ai) ? w.ai : 'full' }; });
  if (!workspaces.length) throw new Error('Add at least one workspace');
  const conns = (a.connections || []).map(c => ({ ...c, workspace: remap[c.workspace] || c.workspace }));
  const ids = new Set(), connections = conns.filter(c => KINDS[c.kind] && seen.has(c.workspace)).map(c => {
    let id = c.id || (c.kind + (workspaces.length > 1 ? '-' + c.workspace : '')); while (ids.has(id)) id += '-2'; ids.add(id);
    const settings = Object.fromEntries(Object.entries(c.settings || {}).filter(([, v]) => String(v ?? '').trim()).map(([k, v]) => [k, String(v).trim()]));
    return { id, kind: c.kind, workspace: c.workspace, via: KINDS[c.kind].roads[c.via] ? c.via : Object.keys(KINDS[c.kind].roads)[0], ...(settings.address ? { account: settings.address } : {}), settings }; });
  return { ...from, contract: RIG_CONTRACT, base: from.base || basic()?.base || 1,
    person: { ...(from.person || {}), name: name.split(/\s+/)[0], full: name, email, ...(a.intro?.trim() ? { intro: a.intro.trim() } : {}), pronouns: PRONOUNS[a.pronouns] || PRONOUNS.they },
    timezone: a.timezone || from.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone,
    folders: { notes: tilde(expand(a.notes?.trim() || from.folders?.notes || process.env.HELM_NOTES || '~/Helm/notes')), ...(a.projects?.trim() ? { projects: tilde(expand(a.projects.trim())) } : {}) },
    workspaces, connections, claude: { ...(from.claude || {}), loginEmail: email }, context: { coreNotes: ['helm-learned'], planNotes: [], ...(from.context || {}) }, features: from.features || {} };
}

function scaffoldNotes(dir, r, goals) {
  for (const d of ['daily', 'inbox', 'memory', 'people', 'projects', 'meetings', 'decisions', '_system']) fs.mkdirSync(path.join(dir, d), { recursive: true });
  const put = (f, text) => { const p = path.join(dir, f); if (!fs.existsSync(p)) fs.writeFileSync(p, text); };
  put('README.md', `# ${r.person.name}'s notes\n\nHelm keeps what it learns here, as plain files you can read and edit.\n\n- \`daily/\`: one note per day\n- \`memory/\`: lasting facts and preferences (Helm reads \`memory/MEMORY.md\` in every chat)\n- \`people/\`, \`projects/\`, \`meetings/\`, \`decisions/\`: one note per thing\n- \`inbox/\`: loose notes to file later\n- \`_system/\`: files Helm's screens read (the roadmap)\n`);
  put('memory/MEMORY.md', `# What Helm should always know\n\n- [About ${r.person.name}](about.md)\n- [Goals](goals.md)\n- [Learned in chats](helm-learned.md)\n`);
  put('memory/about.md', `# About ${r.person.full}\n\n${r.person.intro ? `${r.person.name} is ${r.person.intro}.\n\n` : ''}Workspaces: ${r.workspaces.map(w => w.name).join(', ')}.\n`);
  put('memory/goals.md', `# Goals\n\n${String(goals || '').trim() || '(none written yet)'}\n`);
  put('memory/helm-learned.md', '# Learned in chats\n\nCorrections and lasting preferences, one dated line each.\n');
  put('_system/roadmap.json', JSON.stringify({ areas: r.workspaces.map(w => ({ id: w.id, title: w.name, status: 'now', workspace: w.id })) }, null, 2) + '\n');
}

export function save(a) {
  const first = !!rig.blank || !fs.existsSync(RIG_FILE), r = buildRig(a);
  const about = [a.about?.trim(), a.goals?.trim() && `Goals:\n${a.goals.trim()}`].filter(Boolean).join('\n\n');
  fs.mkdirSync(RIG_DIR, { recursive: true });
  if (about || first) fs.writeFileSync(path.join(RIG_DIR, 'about.md'), about ? about + '\n' : '');
  const checked = writeRig(r, first ? `Set up for ${r.person.full}` : 'Changed in Setup');
  if (first) {
    fs.writeFileSync(path.join(HIST, 'start'), entries().at(-1) + '\n');
    scaffoldNotes(checked.folders.notes, checked, a.goals);
    const flags = path.join(DATA, 'flags.json');
    { fs.mkdirSync(DATA, { recursive: true }); fs.writeFileSync(flags, JSON.stringify({ dbLinks: true, tieredInbox: true, storeRoadmap: true, newTasks: true, newPlan: true }) + '\n'); }
  }
  return { ok: true, first, restart: true };
}

export function saveToken({ kind, token }) {
  if (!KINDS[kind]?.roads.token) throw new Error('That kind of connection does not use a token');
  if (!String(token || '').trim()) throw new Error('Paste the token first');
  const item = rawRig().connections?.find(c => c.kind === kind)?.settings?.keychain || `helm-${kind}`;
  execFileSync('/usr/bin/security', ['add-generic-password', '-U', '-a', os.userInfo().username, '-s', item, '-w', String(token).trim()], { stdio: 'ignore' });
  return { ok: true, item };
}
export const hasToken = kind => { try { execFileSync('/usr/bin/security', ['find-generic-password', '-a', os.userInfo().username, '-s', rawRig().connections?.find(c => c.kind === kind)?.settings?.keychain || `helm-${kind}`], { stdio: 'ignore' }); return true; } catch { return false; } };

export function restore(to) {
  const id = to === 'start' ? startId() : String(to);
  if (!id || !/^\d{13}$/.test(id) || !fs.existsSync(path.join(HIST, id))) throw new Error('Unknown point in the Rig\'s history');
  const then = filesAt(path.join(HIST, id)); checkRig(JSON.parse(then['rig.json']));
  commit('Before going back');
  for (const [f, t] of Object.entries(then)) { if (t == null) fs.rmSync(path.join(RIG_DIR, f), { force: true }); else fs.writeFileSync(path.join(RIG_DIR, f), t); }
  commit(`Went back to ${to === 'start' ? 'how it started' : new Date(+id).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`);
  checkRig(readJson(RIG_FILE)); return { ok: true, restart: true };
}

export function resetToBasic() {
  const cur = rawRig(), b = basic();
  const r = { ...b, person: cur.person, timezone: cur.timezone, folders: cur.folders || b.folders, workspaces: cur.workspaces?.length ? cur.workspaces : b.workspaces, claude: cur.claude };
  for (const f of ['session-rules.md']) fs.rmSync(path.join(RIG_DIR, f), { force: true });
  writeRig(r, 'Reset to the basic Rig'); return { ok: true, restart: true };
}

const SETTABLE = /^(person\.(intro|titlePrefix)|features\.\w+|context\.(coreNotes|planNotes)|workspaces|connections|protect|timezone)$/, FILES = /^(about\.md|session-rules\.md)$/;
export function readUpdate(text) {
  let u; try { u = JSON.parse(text); } catch { throw new Error('That file is not a Rig update'); }
  if (u?.helmRigUpdate !== 1) throw new Error('That file is not a Rig update');
  const cur = rawRig(), changes = [];
  for (const [k, v] of Object.entries(u.set || {})) { if (!SETTABLE.test(k)) throw new Error(`This update tries to change "${k}", which an update may not change`);
    const was = k.split('.').reduce((o, p) => o?.[p], cur); if (k === 'protect' && (cur.protect || []).some(p => !(v || []).includes(p))) throw new Error('An update cannot remove a protected folder');
    changes.push({ what: k, from: was ?? null, to: v }); }
  for (const [f, t] of Object.entries(u.files || {})) { if (!FILES.test(f)) throw new Error(`This update tries to write "${f}", which an update may not write`);
    let was = null; try { was = fs.readFileSync(path.join(RIG_DIR, f), 'utf8'); } catch {} changes.push({ what: f, from: was, to: t, file: true }); }
  return { note: String(u.note || ''), from: String(u.from || ''), changes };
}
export function applyUpdate(text) {
  const u = JSON.parse(text), p = readUpdate(text), r = rawRig();
  for (const c of p.changes.filter(c => !c.file)) { const ks = c.what.split('.'); let o = r; for (const k of ks.slice(0, -1)) o = (o[k] ||= {}); o[ks.at(-1)] = c.to; }
  checkRig(r);
  for (const c of p.changes.filter(c => c.file)) fs.writeFileSync(path.join(RIG_DIR, c.what), c.to);
  writeRig(r, `Update from ${p.from || 'support'}: ${p.note.slice(0, 80) || 'no note'}`); void u; return { ok: true, restart: true };
}

export function snapshot() {
  const r = JSON.parse(JSON.stringify(rawRig())), mask = s => String(s || '').replace(/[^@\s.]/g, (c, i) => (i === 0 ? c : '•'));
  if (r.person) { r.person.email = mask(r.person.email); if (r.person.personalEmail) r.person.personalEmail = mask(r.person.personalEmail); }
  for (const c of r.connections || []) { if (c.account) c.account = mask(c.account); for (const k of ['address', 'user', 'userId']) if (c.settings?.[k]) c.settings[k] = mask(c.settings[k]); }
  if (r.claude) r.claude = { loginEmail: mask(r.claude.loginEmail) };
  const files = {}; for (const f of ['about.md', 'session-rules.md']) { try { files[f] = fs.readFileSync(path.join(RIG_DIR, f), 'utf8'); } catch {} }
  return { helmRigSnapshot: 1, at: new Date().toISOString(), core: CORE.version, rig: r, files, problems: checkConnections(r.connections) };
}
