import { keychain } from './inbox/fetch.mjs';
import { JIRA_SITE } from './config.mjs';
import * as actions from './actions.mjs';
import { ME, keychainItem, setting, EMAIL } from './rig.mjs';

const USER = setting('jira', 'user') || EMAIL;
export const PROJECT = 'CCC';
export const BOARD = 68;
export const SPRINT_FIELD = 'customfield_10020';
const FIELDS = ['summary', 'issuetype', 'status', 'assignee', 'priority', 'labels', 'parent', SPRINT_FIELD, 'description', 'updated', 'attachment'];
const TIMEOUT = 20000;

export const auth = async () => 'Basic ' + Buffer.from(`${USER}:${await keychain(keychainItem('jira'), USER)}`).toString('base64');

export async function call(path, { method = 'GET', body, auth: a, fetchImpl = fetch, raw = false } = {}) {
  const r = await fetchImpl(`https://${JIRA_SITE}${path}`, {
    method, signal: AbortSignal.timeout(TIMEOUT),
    headers: { Authorization: a || await auth(), Accept: raw ? '*/*' : 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (raw) { if (!r.ok) throw new Error(`Jira ${r.status}`); return r; }
  const text = await r.text();
  let data = null; try { data = text ? JSON.parse(text) : null; } catch {}
  const isWrite = method !== 'GET' && !/\/search\/jql$/.test(path);
  if (!r.ok) {
    const why = [...(data?.errorMessages || []), ...Object.entries(data?.errors || {}).map(([k, v]) => `${k}: ${v}`)].join('; ');
    const e = new Error(`Jira said no (${r.status})${why ? ': ' + why : ''}`); e.status = r.status;
    if (isWrite) recordWrite(path, method, body, e.message, false);
    throw e;
  }
  if (isWrite) recordWrite(path, method, body, data, true);
  return data;
}

function recordWrite(path, method, body, result, ok) {
  const key = (path.match(/\/issue\/([A-Z][A-Z0-9]+-\d+)/) || [])[1] || (ok && result?.key) || null;
  const what = /\/transitions$/.test(path) ? 'changed status' : /\/sprint\/|\/backlog\/issue/.test(path) ? (path.includes('backlog') ? 'moved to the backlog' : 'moved to a sprint')
    : method === 'POST' && /\/issue$/.test(path) ? 'created a ticket' : method === 'PUT' ? `edited ${Object.keys(body?.fields || body?.update || {}).join(', ') || 'fields'}` : `${method} ${path}`;
  const keys = key ? [key] : body?.issues || [];
  for (const k of keys.length ? keys : [null]) {
    actions.record({ system: 'jira', what, target: k ? `jira:${k}` : null, by: 'owner', how: 'click', input: { method, path, body }, result, ok }).catch(() => {});
  }
}

const KEY = /^[A-Z][A-Z0-9]+-\d+$/;
const checkKey = k => { if (!KEY.test(String(k || ''))) throw new Error('Not a ticket key'); return k; };
const sprintOf = f => { const s = (f[SPRINT_FIELD] || []).filter(x => x.state !== 'closed'); const x = s[s.length - 1]; return x ? { id: x.id, name: x.name } : null; };

export function shape(i, transitions = []) {
  const f = i.fields || {};
  return {
    key: i.key, url: `https://${JIRA_SITE}/browse/${i.key}`, updated: f.updated || '',
    summary: f.summary || '', type: f.issuetype?.name || '', status: f.status?.name || '', statusCategory: f.status?.statusCategory?.key || '',
    assignee: f.assignee ? { id: f.assignee.accountId, name: f.assignee.displayName } : null,
    priority: f.priority?.name || '', labels: f.labels || [],
    parent: f.parent ? { key: f.parent.key, summary: f.parent.fields?.summary || '' } : null,
    sprint: sprintOf(f),
    description: f.description || null,
    attachments: (f.attachment || []).map(a => ({ id: a.id, filename: a.filename, mimeType: a.mimeType })),
    transitions: transitions.map(t => ({ id: t.id, name: t.name, to: t.to?.name || t.name })),
  };
}

export async function ticket(key, o = {}) {
  checkKey(key);
  const a = o.auth || await auth();
  const [i, tr] = await Promise.all([
    call(`/rest/api/3/issue/${key}?fields=${FIELDS.join(',')}`, { ...o, auth: a }),
    call(`/rest/api/3/issue/${key}/transitions`, { ...o, auth: a }).catch(() => ({ transitions: [] })),
  ]);
  return shape(i, tr.transitions || []);
}

let cached = null;
export async function options(o = {}) {
  if (cached && Date.now() - cached.at < 600000 && !o.fresh) return cached.data;
  const a = o.auth || await auth();
  const get = (p, fb) => call(p, { ...o, auth: a }).catch(() => fb);
  const [pri, types, users, sprints, epics] = await Promise.all([
    get('/rest/api/3/priority', []),
    get(`/rest/api/3/issue/createmeta/${PROJECT}/issuetypes`, { issueTypes: [] }),
    get(`/rest/api/3/user/assignable/search?project=${PROJECT}&maxResults=100`, []),
    get(`/rest/agile/1.0/board/${BOARD}/sprint?state=active,future`, { values: [] }),
    call('/rest/api/3/search/jql', { ...o, auth: a, method: 'POST', body: { jql: `project = ${PROJECT} AND issuetype = Epic AND statusCategory != Done ORDER BY updated DESC`, maxResults: 100, fields: ['summary'] } }).catch(() => ({ issues: [] })),
  ]);
  const data = {
    priorities: pri.map(p => p.name),
    types: (types.issueTypes || []).filter(t => !t.subtask).map(t => ({ id: t.id, name: t.name })),
    users: users.filter(u => u.accountType === 'atlassian' && u.active !== false).map(u => ({ id: u.accountId, name: u.displayName })).sort((x, y) => x.name.localeCompare(y.name)),
    sprints: (sprints.values || []).map(s => ({ id: s.id, name: s.name, state: s.state })),
    epics: (epics.issues || []).map(e => ({ key: e.key, summary: e.fields?.summary || '' })),
  };
  cached = { at: Date.now(), data };
  return data;
}

const isDoc = d => d && d.type === 'doc' && Array.isArray(d.content);

export function fieldsFor(ch) {
  const f = {};
  if ('summary' in ch) { const s = String(ch.summary || '').trim(); if (!s) throw new Error('A ticket needs a summary'); f.summary = s.slice(0, 255); }
  if ('description' in ch) { if (ch.description !== null && !isDoc(ch.description)) throw new Error('Bad description'); f.description = ch.description; }
  if ('priority' in ch && ch.priority) f.priority = { name: String(ch.priority) };
  if ('assignee' in ch) f.assignee = ch.assignee ? { accountId: String(ch.assignee) } : null;
  if ('labels' in ch) f.labels = [...new Set((ch.labels || []).map(l => String(l).trim().replace(/\s+/g, '-')).filter(Boolean))];
  if ('parent' in ch) f.parent = ch.parent ? { key: checkKey(ch.parent) } : null;
  return f;
}

async function moveSprint(key, sprint, o) {
  if (sprint) await call(`/rest/agile/1.0/sprint/${Number(sprint)}/issue`, { ...o, method: 'POST', body: { issues: [key] } });
  else await call('/rest/agile/1.0/backlog/issue', { ...o, method: 'POST', body: { issues: [key] } });
}

export async function save(key, ch = {}, seen, o = {}) {
  checkKey(key);
  const a = o.auth || await auth(); o = { ...o, auth: a };
  if (seen) {
    const now = await call(`/rest/api/3/issue/${key}?fields=updated`, o);
    if (now.fields?.updated && now.fields.updated !== seen) throw new Error(`${key} changed in Jira since you opened it. Reload the card and make your change again.`);
  }
  const fields = fieldsFor(ch);
  if (Object.keys(fields).length) await call(`/rest/api/3/issue/${key}`, { ...o, method: 'PUT', body: { fields } });
  if (ch.status) await call(`/rest/api/3/issue/${key}/transitions`, { ...o, method: 'POST', body: { transition: { id: String(ch.status) } } });
  if ('sprint' in ch) await moveSprint(key, ch.sprint, o);
  return ticket(key, o);
}

export async function create(ch = {}, o = {}) {
  const a = o.auth || await auth(); o = { ...o, auth: a };
  if (!ch.type) throw new Error('Pick a ticket type');
  const fields = { project: { key: PROJECT }, issuetype: { name: String(ch.type) }, ...fieldsFor({ summary: ch.summary, ...ch }) };
  if (!fields.description) delete fields.description;
  if (!fields.assignee) delete fields.assignee;
  if (!fields.parent) delete fields.parent;
  const made = await call('/rest/api/3/issue', { ...o, method: 'POST', body: { fields } });
  const key = made.key;
  const after = [];
  if (ch.status && ch.status !== 'Backlog') {
    const { transitions = [] } = await call(`/rest/api/3/issue/${key}/transitions`, o);
    const t = transitions.find(x => (x.to?.name || x.name) === ch.status);
    if (t) await call(`/rest/api/3/issue/${key}/transitions`, { ...o, method: 'POST', body: { transition: { id: t.id } } });
    else after.push(`couldn't move it to ${ch.status}`);
  }
  if (ch.sprint) await moveSprint(key, ch.sprint, o).catch(e => after.push(`couldn't add it to the sprint (${e.message})`));
  return { ...(await ticket(key, o)), warnings: after };
}

export async function attachment(id, { thumb = false, ...o } = {}) {
  if (!/^\d+$/.test(String(id))) throw new Error('Bad attachment id');
  const r = await call(`/rest/api/3/attachment/${thumb ? 'thumbnail' : 'content'}/${id}`, { ...o, raw: true });
  return { type: r.headers.get('content-type') || 'application/octet-stream', body: Buffer.from(await r.arrayBuffer()) };
}

const DRAFT_KEYS = ['type', 'summary', 'description', 'parent', 'status', 'assignee', 'priority', 'labels', 'sprint'];

export function draftTicket(t = {}) {
  const out = {};
  for (const k of DRAFT_KEYS) if (t[k] != null && t[k] !== '') out[k] = k === 'labels' ? [].concat(t[k]).map(String) : String(t[k]).slice(0, k === 'description' ? 30000 : 300);
  return out;
}

export const draftNote = t => [
  `Draft ticket (edited by ${ME}, not created yet): ${t.type || 'Story'}${t.parent ? ' under ' + t.parent : ''}, ${t.status || 'Backlog'}`,
  `Summary: ${t.summary || ''}`,
  ...[['Assignee', t.assignee], ['Priority', t.priority], ['Labels', (t.labels || []).join(', ')], ['Sprint', t.sprint]].filter(x => x[1]).map(([k, v]) => `${k}: ${v}`),
  '', t.description || '',
].join('\n');
