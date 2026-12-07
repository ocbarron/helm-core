import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkConnections } from './kinds.mjs';

export const RIG_CONTRACT = 1;
const here = path.dirname(fileURLToPath(import.meta.url));
const underTest = !!process.env.NODE_TEST_CONTEXT || process.execArgv.includes('--test');
export const RIG_DIR = process.env.HELM_RIG || (underTest ? path.join(here, '..', 'test', 'fixtures', 'rig') : path.join(os.homedir(), 'Helm', 'rig'));
const tilde = p => (typeof p === 'string' && p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : p);

export function checkRig(r) {
  const bad = [], str = (v, what) => { if (typeof v !== 'string' || !v.trim()) bad.push(`${what} is missing`); };
  if (!r || typeof r !== 'object') throw new Error('rig.json is not an object');
  if (r.contract !== RIG_CONTRACT) bad.push(`contract is ${r.contract}; this Helm reads contract ${RIG_CONTRACT}`);
  const p = r.person || {}; str(p.name, 'person.name'); str(p.email, 'person.email');
  const ws = Array.isArray(r.workspaces) ? r.workspaces : []; if (!ws.length) bad.push('at least one workspace is needed');
  const ids = new Set();
  for (const w of ws) { str(w.id, 'a workspace id'); if (ids.has(w.id)) bad.push(`workspace "${w.id}" is there twice`); ids.add(w.id);
    if (w.ai && !['full', 'read', 'off'].includes(w.ai)) bad.push(`workspace "${w.id}": ai must be full, read or off`); }
  const cids = new Set();
  for (const c of r.connections || []) { str(c.kind, 'a connection kind'); const id = c.id || c.kind;
    if (cids.has(id)) bad.push(`connection "${id}" is there twice`); cids.add(id);
    if (!ids.has(c.workspace)) bad.push(`connection "${id}" names workspace "${c.workspace}", which is not listed`);
    if (c.via && !['connector', 'token'].includes(c.via)) bad.push(`connection "${id}": via must be connector or token`); }
  if (bad.length) throw new Error('rig.json: ' + bad.join('; '));
  const pr = p.pronouns || {};
  return { ...r, timezone: r.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone,
    person: { full: p.name, role: '', org: '', personalEmail: '', intro: 'a busy professional', titlePrefix: '', ...p, pronouns: { they: 'they', them: 'them', their: 'their', themself: 'themself', ...pr } },
    folders: { notes: tilde(r.folders?.notes) || process.env.HELM_NOTES || path.join(os.homedir(), 'Helm', 'notes'), projects: tilde(r.folders?.projects) || '' },
    workspaces: ws.map(w => ({ name: w.id, color: '', ai: 'off', ...w })),
    connections: (r.connections || []).map(c => ({ id: c.id || c.kind, via: 'connector', settings: {}, ...c })),
    claude: { loginEmail: p.email, loginBrowser: null, chrome: {}, ...(r.claude || {}) },
    context: { coreNotes: [], planNotes: [], ...(r.context || {}), globalMemory: tilde(r.context?.globalMemory) || '' },

    protect: [...(Array.isArray(r.protect) ? r.protect : []), ...(process.env.HELM_PROTECT || '').split(':')].filter(x => typeof x === 'string' && x.trim()),
    features: { ...(r.features || {}) } };
}
export function loadRig(dir = RIG_DIR) {
  const f = path.join(dir, 'rig.json'); let raw;
  try { raw = fs.readFileSync(f, 'utf8'); }
  catch {
    try { return { ...checkRig(JSON.parse(fs.readFileSync(path.join(here, '..', 'rig-basic', 'rig.json'), 'utf8'))), blank: true }; }
    catch (e) { throw new Error(`No Rig found at ${f}, and the basic Rig could not be read: ${e.message}`); } }
  let j; try { j = JSON.parse(raw); } catch (e) { throw new Error(`${f} is not valid JSON: ${e.message}`); }
  return checkRig(j);
}
export const rig = loadRig();

export const RIG_PROBLEMS = checkConnections(rig.connections);

export const ME = rig.person.name, FULL = rig.person.full;
export const { they: HE, them: HIM, their: HIS, themself: HIMSELF } = rig.person.pronouns;
export const HE_CAP = HE[0].toUpperCase() + HE.slice(1);

const plural = HE === 'they';
export const HASNT = plural ? "haven't" : "hasn't", IS = plural ? 'are' : 'is';

const aiOff = id => rig.workspaces.find(w => w.id === id)?.ai === 'off';

export const usable = kind => rig.connections.filter(c => (!kind || c.kind === kind) && !aiOff(c.workspace));
export const conn = (kind, workspace) => usable(kind).find(c => !workspace || c.workspace === workspace) || null;

export const accountsClause = kind => { const a = usable(kind).filter(c => c.account || c.settings?.address); if (a.length < 2) return '';
  return ` There is one connector per account here: ${a.map(c => c.account || c.settings.address).join(', ')}. Do this on each of them (and on no other account), and on every record set "account" to the address of the account it came from.`; };

export const workspaceOfAccount = (kind, account) => { const a = String(account || '').toLowerCase(); return (a && usable(kind).find(c => String(c.account || c.settings?.address || '').toLowerCase() === a)?.workspace) || workspaceOf(kind); };

export const setting = (kind, key) => conn(kind)?.settings?.[key] ?? '';
export const workspace = id => rig.workspaces.find(w => w.id === id) || null;
export const DEFAULT_WORKSPACE = rig.workspaces[0].id;

export function workspaceOf(kind, connectionId) { return (usable().find(c => (connectionId ? c.id === connectionId : c.kind === kind))?.workspace) || DEFAULT_WORKSPACE; }

const SOURCE_KIND = { gcal: 'calendar' };

export const workspaceOfSource = source => workspaceOf(SOURCE_KIND[source] || source);
export const feature = name => rig.features[name] === true;

export const TITLE_PREFIX = rig.person.titlePrefix ? new RegExp('^' + rig.person.titlePrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*-\\s*') : /^$/;
export const EMAIL = rig.person.email, INTRO = rig.person.intro;

export const accountOf = kind => conn(kind)?.account || '';

export const keychainItem = kind => setting(kind, 'keychain') || `helm-${kind}`;
