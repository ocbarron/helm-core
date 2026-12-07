import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { state, changed } from './store.mjs';
import { ROOT, DATA, LOGIN_EMAIL, LOGIN_BROWSER, CLAUDE_BIN } from './config.mjs';

const OPENER = path.join(ROOT, 'scripts/open-work-browser.sh');
const URL_FILE = path.join(DATA, 'login-url.txt');
const TIMEOUT = 10 * 60_000;
let child = null;

export const AUTH_RE = /Failed to authenticate|OAuth session expired|not logged in|Please run \/login|invalid api key/i;

export function signedOut() {
  const at = state.login?.status === 'ok' ? Date.parse(state.login.doneAt) : 0;
  return Object.values(state.sources || {}).some(x => x?.status === 'error' && AUTH_RE.test(x.error || '') && Date.parse(x.failedAt || 0) > at);
}

const set = (o) => { state.login = { ...(state.login || {}), ...o }; changed('login'); };

function openAgain() {
  let url = ''; try { url = fs.readFileSync(URL_FILE, 'utf8').trim(); } catch {}
  if (!url) return false;
  execFile(LOGIN_BROWSER ? OPENER : '/usr/bin/open', [url], { env: openerEnv() }, err => { if (err) console.error('[login] reopen', err.message); });
  return true;
}

const openerEnv = () => ({ ...process.env, HELM_LOGIN_URL_FILE: URL_FILE, ...(LOGIN_BROWSER ? { HELM_LOGIN_APP: LOGIN_BROWSER.app, HELM_LOGIN_PROFILE: LOGIN_BROWSER.profile } : {}) });

export function loggedIn() {
  return new Promise(resolve => execFile(CLAUDE_BIN, ['auth', 'status'], { timeout: 15_000 }, (err, out) => {
    try { resolve(!!JSON.parse(out).loggedIn); } catch { resolve(false); }
  }));
}

export function startLogin({ onSignedIn } = {}) {
  if (child) { openAgain(); return { ok: true, reopened: true }; }
  try { fs.rmSync(URL_FILE, { force: true }); } catch {}
  set({ status: 'waiting', startedAt: new Date().toISOString(), error: null, manualUrl: null });
  child = spawn(CLAUDE_BIN, ['auth', 'login', '--claudeai', ...(LOGIN_EMAIL && !/@example\.com$/.test(LOGIN_EMAIL) ? ['--email', LOGIN_EMAIL] : [])], { env: { ...openerEnv(), ...(LOGIN_BROWSER ? { BROWSER: OPENER } : {}) }, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  const read = d => {
    out += d;
    const m = out.match(/visit:\s*(https:\/\/\S+)/);
    if (m && !state.login?.manualUrl) set({ manualUrl: m[1] });
  };
  child.stdout.on('data', read); child.stderr.on('data', read);
  const timer = setTimeout(() => { child?.kill(); }, TIMEOUT);
  child.on('exit', async code => {
    clearTimeout(timer); child = null;
    const ok = await loggedIn();
    console.log('[login] exit', code, 'signed in:', ok);
    if (ok) { set({ status: 'ok', doneAt: new Date().toISOString(), manualUrl: null }); onSignedIn?.(); }
    else set({ status: 'error', error: code === null ? 'Sign-in timed out. Try again.' : (out.split('\n').filter(Boolean).pop() || 'Sign-in did not finish.').slice(0, 200) });
  });
  child.on('error', err => { child = null; set({ status: 'error', error: err.message }); });
  return { ok: true };
}
