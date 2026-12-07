import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ROOT, CORE } from './config.mjs';

const run = promisify(execFile);
const VERSIONS = path.dirname(ROOT), HULL = path.dirname(VERSIONS), CURRENT = path.join(HULL, 'current'), PREVIOUS = path.join(HULL, 'previous');
const CHANNEL = CORE.updates?.repoId ? `https://api.github.com/repositories/${CORE.updates.repoId}` : CORE.updates?.repo ? `https://api.github.com/repos/${CORE.updates.repo}` : null;
export const installed = () => !!CHANNEL && path.basename(VERSIONS) === 'versions';
const cmp = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); return 0; };
export const versions = () => { try { return fs.readdirSync(VERSIONS).filter(v => /^\d+\.\d+\.\d+$/.test(v)).sort(cmp); } catch { return []; } };
const previous = () => { try { const v = fs.readFileSync(PREVIOUS, 'utf8').trim(); return versions().includes(v) && v !== CORE.version ? v : null; } catch { return null; } };

let busy = null, last = null;

export async function check({ fetchImpl = fetch } = {}) {
  const base = { version: CORE.version, installed: installed(), versions: versions(), previous: previous(), busy, last };
  if (!installed()) return { ...base, note: 'This is a developer copy of Helm. It updates with git, not from here.' };
  try {
    const r = await fetchImpl(`${CHANNEL}/releases/latest`, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'helm' } });
    if (!r.ok) throw new Error(`The update server answered ${r.status}`);
    const j = await r.json(), latest = String(j.tag_name || '').replace(/^v/, ''), asset = n => { const a = (j.assets || []).find(a => a.name === n); return a ? `${CHANNEL}/releases/assets/${a.id}` : undefined; };
    return { ...base, latest, newer: cmp(latest, CORE.version) > 0, notes: String(j.body || '').slice(0, 4000), publishedAt: j.published_at, tarball: asset('helm-core.tar.gz'), sha: asset('helm-core.sha256') };
  } catch (e) { return { ...base, error: `Could not check for updates: ${e.message}` }; }
}
const linkCurrent = v => { const tmp = CURRENT + '.new'; fs.rmSync(tmp, { force: true }); fs.symlinkSync(path.join('versions', v), tmp); fs.renameSync(tmp, CURRENT); };
const step = text => { busy = text; };

export async function install({ fetchImpl = fetch, rigDir = process.env.HELM_RIG } = {}) {
  if (busy) throw new Error('An update is already running');
  const c = await check({ fetchImpl });
  if (c.error) throw new Error(c.error); if (!c.newer) throw new Error('Helm is already on the latest version'); if (!c.tarball || !c.sha) throw new Error('That release has no download yet');
  const v = c.latest, tmp = path.join(VERSIONS, `.${v}.tmp`), tgz = path.join(VERSIONS, `.${v}.tar.gz`);
  try {
    step('Downloading'); fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
    const raw = { headers: { accept: 'application/octet-stream', 'user-agent': 'helm' } };
    const buf = Buffer.from(await (await fetchImpl(c.tarball, raw)).arrayBuffer()), want = (await (await fetchImpl(c.sha, raw)).text()).trim().split(/\s+/)[0];
    const got = crypto.createHash('sha256').update(buf).digest('hex');
    if (got !== want) throw new Error('The download did not match its checksum, so it was not installed');
    fs.writeFileSync(tgz, buf);
    step('Unpacking'); await run('/usr/bin/tar', ['-xzf', tgz, '-C', tmp, '--strip-components', '1']);
    step('Installing packages'); const npm = path.join(path.dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js');
    await run(process.execPath, [npm, 'ci', '--omit=dev', '--no-audit', '--no-fund'], { cwd: tmp, env: { ...process.env, PATH: `${path.dirname(process.execPath)}:${process.env.PATH}` }, maxBuffer: 1 << 26, timeout: 600000 });
    step('Checking it against your Rig');
    try { await run(process.execPath, ['server/preflight.mjs'], { cwd: tmp, env: { ...process.env, ...(rigDir ? { HELM_RIG: rigDir } : {}) }, timeout: 60000 }); }
    catch (e) { throw new Error('The new version did not pass its check with your setup, so Helm stayed on this one: ' + String(e.stderr || e.message).trim().split('\n').pop().slice(0, 300)); }
    step('Switching'); fs.rmSync(path.join(VERSIONS, v), { recursive: true, force: true }); fs.renameSync(tmp, path.join(VERSIONS, v));
    fs.writeFileSync(PREVIOUS, CORE.version + '\n'); linkCurrent(v);
    for (const old of versions().filter(x => x !== v && x !== CORE.version).slice(0, -1)) fs.rmSync(path.join(VERSIONS, old), { recursive: true, force: true });
    last = { ok: true, version: v, at: new Date().toISOString() }; return { ok: true, version: v, restart: true };
  } catch (e) { last = { ok: false, error: e.message, at: new Date().toISOString() }; fs.rmSync(tmp, { recursive: true, force: true }); throw e; }
  finally { busy = null; fs.rmSync(tgz, { force: true }); }
}

export function rollback() {
  const v = previous(); if (!installed() || !v) throw new Error('There is no earlier version to go back to');
  fs.writeFileSync(PREVIOUS, CORE.version + '\n'); linkCurrent(v);
  return { ok: true, version: v, restart: true };
}
