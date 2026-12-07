import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { DATA, TZ } from './config.mjs';

export const bus = new EventEmitter();
bus.setMaxListeners(50);

const FILE = path.join(DATA, 'state.json');

export function today() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

function blank() {
  return {
    version: 1,
    sources: {},
    calendar: { events: [] },
    todoist: { tasks: [] },
    asana: { tasks: [] },
    jira: { issues: [] },
    inbox: { messages: [] },
    plan: null,
    overview: null,
    jobs: [],
    chats: {},
    panels: [],
    approvals: [],
    abilities: null,
    usage: [],
  };
}

export let state = blank();

let loaded = false;
export function load() {
  fs.mkdirSync(DATA, { recursive: true });
  try { state = { ...blank(), ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; }
  catch { state = blank(); }
  loaded = true;
  try {
    const copy = path.join(DATA, 'backups', `state-${today()}.json`);
    if (fs.existsSync(FILE) && fs.statSync(FILE).size > 2000 && !fs.existsSync(copy)) { fs.mkdirSync(path.dirname(copy), { recursive: true }); fs.copyFileSync(FILE, copy); }
  } catch (e) { console.error('[store] daily copy', e.message); }

  for (const j of state.jobs) if (j.state === 'running') { j.state = 'error'; j.error = 'Helm restarted while this was running.'; }
  for (const a of state.approvals) if (a.state === 'pending') a.state = 'expired';
  for (const c of Object.values(state.chats)) if (c.status === 'running') c.status = 'idle';
  for (const s of Object.values(state.sources)) if (s.status === 'running') s.status = s.fetchedAt ? 'ok' : 'idle';
  return state;
}

let saveTimer = null;
export function save() {
  if (!loaded) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state, null, 1));
    fs.renameSync(tmp, FILE);
  }, 300);
}

export function changed(what, extra = {}) {
  save();
  bus.emit('event', { type: 'changed', what, ...extra });
}

export function emit(evt) { bus.emit('event', evt); }

export const uid = (p = 'x') => p + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
