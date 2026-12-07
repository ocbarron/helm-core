import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import { keychainItem } from './rig.mjs';

const MAC_USER = os.userInfo().username;

export const API_DIR = '/tmp/helm-api';

const KEYS = {
  twilio: [['twilio-account-sid', MAC_USER], ['twilio-api-key-sid', MAC_USER], ['twilio-api-key-secret', MAC_USER]],
  sendgrid: [['sendgrid-api-key', null]],
  asana: [[keychainItem('asana'), MAC_USER]],
};
let cache = {};
function secrets(service, read = keychain) {
  const c = cache[service];
  if (c && Date.now() - c.at < 10 * 60_000) return c.vals;
  const vals = KEYS[service].map(([s, a]) => read(s, a));
  cache[service] = { at: Date.now(), vals };
  return vals;
}
function keychain(service, account) {
  const args = ['find-generic-password', '-s', service, ...(account ? ['-a', account] : []), '-w'];
  return execFileSync('/usr/bin/security', args, { encoding: 'utf8', timeout: 10_000 }).trim();
}

export function urlFor(service, p, params = {}, sid = '') {
  p = String(p || '').trim();
  if (!p || /\.\.|\\|[\s#@]/.test(p)) throw new Error('Give an API path like "Messages.json" or "/v3/stats".');
  let u;
  if (service === 'twilio') {
    if (/^https:\/\//.test(p)) u = new URL(p);
    else if (p.startsWith('/')) u = new URL('https://api.twilio.com' + p);
    else u = new URL(`https://api.twilio.com/2010-04-01/Accounts/${sid}/${p}`);
    if (u.protocol !== 'https:' || !/(^|\.)twilio\.com$/.test(u.hostname) || u.username || u.port) throw new Error('Twilio calls go to https://*.twilio.com only.');
  } else if (service === 'sendgrid') {
    u = new URL('https://api.sendgrid.com' + (p.startsWith('/') ? p : '/' + p));
    if (!u.pathname.startsWith('/v3/')) throw new Error('SendGrid paths start with /v3/.');
  } else if (service === 'asana') {

    u = /^https:\/\//.test(p) ? new URL(p) : new URL('https://app.asana.com/api/1.0' + (p.startsWith('/') ? p : '/' + p));
    if (u.hostname !== 'app.asana.com' || u.username || u.port || !u.pathname.startsWith('/api/1.0/')) throw new Error('Asana calls go to https://app.asana.com/api/1.0/ only.');
  } else throw new Error('service is twilio, sendgrid or asana');
  for (const [k, v] of Object.entries(params || {})) u.searchParams.set(k, String(v));
  return u;
}

export function listOf(body) {
  if (Array.isArray(body)) return body;
  const arrays = Object.entries(body || {}).filter(([k, v]) => Array.isArray(v) && k !== 'errors');
  return arrays.length === 1 ? arrays[0][1] : null;
}

export async function serviceGet({ service, path: p, params, all_pages = false, max_pages = 20, save_as }, deps = {}) {
  const read = deps.keychain || keychain, get = deps.fetch || fetch;
  const vals = secrets(service, read);
  const auth = service === 'twilio'
    ? 'Basic ' + Buffer.from(`${vals[1]}:${vals[2]}`).toString('base64')
    : 'Bearer ' + vals[0];
  let url = urlFor(service, p, params, vals[0]);
  const items = [];
  let pages = 0, body, more = null;
  while (url) {
    const r = await get(url, { method: 'GET', headers: { Authorization: auth, Accept: 'application/json' }, signal: AbortSignal.timeout(30_000) });
    const text = await r.text();
    if (!r.ok) return { ok: false, text: `${service} answered ${r.status} for ${url.pathname}: ${text.slice(0, 600)}` };
    try { body = JSON.parse(text); } catch { body = text; }
    pages++;
    const list = listOf(body);
    if (list) items.push(...list);
    const next = service === 'twilio' ? body?.next_page_uri || body?.meta?.next_page_url
      : service === 'asana' ? body?.next_page?.uri : null;
    url = null;
    if (all_pages && next && list) {
      if (pages >= Math.min(max_pages, 200)) more = next;
      else url = urlFor(service, next);
    }
  }
  const out = all_pages && pages > 1 ? { items, pages, ...(more ? { next_page_uri: more } : {}) } : body;
  const note = more ? ` Stopped at ${pages} pages; carry on from ${more}.` : '';
  if (save_as) {
    const name = String(save_as).replace(/[^\w.-]/g, '_').replace(/^\.+/, '').replace(/(\.json)?$/, '.json');
    fs.mkdirSync(API_DIR, { recursive: true });
    const file = path.join(API_DIR, name);
    fs.writeFileSync(file, JSON.stringify(out));
    const first = (all_pages && pages > 1 ? items : listOf(body) || [])[0];
    const count = all_pages && pages > 1 ? items.length : listOf(body)?.length;
    return { ok: true, text: `Saved to ${file}: ${count ?? 'one'} ${count != null ? 'items' : 'response'} from ${pages} page${pages > 1 ? 's' : ''}.${note}${first && typeof first === 'object' ? ` Item fields: ${Object.keys(first).join(', ')}.` : ''} Read it with python or jq; count, don't list, people.` };
  }
  const s = typeof out === 'string' ? out : JSON.stringify(out);
  return { ok: true, text: s.length > 60_000 ? s.slice(0, 60_000) + `\n… cut at 60,000 characters of ${s.length}. Call again with save_as to get it all in a file.` : s + note };
}

export const _test = { reset: () => { cache = {}; } };
