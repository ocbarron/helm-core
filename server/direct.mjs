import { keychain } from './inbox/fetch.mjs';
import { TODOIST_WORK_PROJECT, JIRA_SITE, ASANA_WORKSPACE } from './config.mjs';
import { ME, EMAIL, setting, keychainItem } from './rig.mjs';

const TIMEOUT = 20000;
const JIRA_USER = setting('jira', 'user') || EMAIL;

async function getJson(url, init = {}, fetchImpl = fetch) {
  const r = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(TIMEOUT) });
  const body = await r.text();
  let data = null;
  try { data = body ? JSON.parse(body) : null; } catch {}
  if (!r.ok) {
    const e = new Error(`${new URL(url).host} ${r.status}`);
    e.status = r.status; e.data = data;
    throw e;
  }
  return data;
}

export const todoistTask = t => ({
  id: String(t.id), content: t.content || '', description: (t.description || '').slice(0, 300),
  dueDate: t.due?.date ? String(t.due.date).slice(0, 10) : '', priority: `p${5 - (t.priority || 1)}`,
  labels: t.labels || [], addedAt: t.added_at || '', parentId: t.parent_id ? String(t.parent_id) : '',
});

export async function todoistTasks({ key, project = TODOIST_WORK_PROJECT, fetchImpl } = {}) {
  key ||= await keychain(keychainItem('todoist'));
  const out = [];
  let cursor = null;
  for (let i = 0; i < 10; i++) {
    const q = new URLSearchParams({ ...(project ? { project_id: project } : {}), limit: '200', ...(cursor ? { cursor } : {}) });
    const page = await getJson(`https://api.todoist.com/api/v1/tasks?${q}`, { headers: { Authorization: `Bearer ${key}` } }, fetchImpl);
    out.push(...(page?.results || []).filter(t => !t.checked && !t.is_deleted));
    cursor = page?.next_cursor;
    if (!cursor) break;
  }
  return out.map(todoistTask);
}

export const jiraIssue = i => ({
  id: i.id || '', key: i.key, summary: i.fields?.summary || '', status: i.fields?.status?.name || '',
  priority: i.fields?.priority?.name || '', assignee: i.fields?.assignee?.displayName || '', updated: i.fields?.updated || '',
});

async function jiraAuth() {
  return 'Basic ' + Buffer.from(`${JIRA_USER}:${await keychain(keychainItem('jira'), JIRA_USER)}`).toString('base64');
}

export async function jiraSearch(jql, { max = 40, auth, fetchImpl } = {}) {
  auth ||= await jiraAuth();
  const page = await getJson(`https://${JIRA_SITE}/rest/api/3/search/jql`, {
    method: 'POST',
    headers: { Authorization: auth, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ jql, maxResults: max, fields: ['summary', 'status', 'priority', 'assignee', 'updated'] }),
  }, fetchImpl);
  return (page?.issues || []).map(jiraIssue);
}

export const missingKeys = data => [...String((data?.errorMessages || []).join(' ')).matchAll(/key '([A-Z][A-Z0-9]+-\d+)'/g)].map(m => m[1]);

export async function jiraByKeys(keys, { max = 20, auth, fetchImpl } = {}) {
  if (!keys.length) return [];
  auth ||= await jiraAuth();
  try {
    return await jiraSearch(`key in (${keys.join(', ')})`, { max, auth, fetchImpl });
  } catch (e) {
    const gone = e.status === 400 ? missingKeys(e.data) : [];
    const rest = keys.filter(k => !gone.includes(k));
    if (!gone.length || !rest.length) throw e;
    return jiraSearch(`key in (${rest.join(', ')})`, { max, auth, fetchImpl });
  }
}

const ASANA_FIELDS = 'name,notes,due_on,due_at,permalink_url,modified_at,created_at,created_by.name,assignee.gid,projects.name,memberships.section.name';
export const asanaTask = t => {
  const sec = (t.memberships || []).map(m => m.section?.name).find(n => n && n !== 'Untitled section') || '';
  const byOther = t.created_by?.gid && t.assignee?.gid && t.created_by.gid !== t.assignee.gid;
  return {
    id: String(t.gid), name: t.name || '', notes: (t.notes || '').slice(0, 300),
    dueDate: t.due_on || (t.due_at ? String(t.due_at).slice(0, 10) : ''),
    project: (t.projects || []).map(p => p.name).filter(Boolean).join(', '), section: sec,
    from: byOther ? t.created_by.name || '' : '', url: t.permalink_url || '',
    modifiedAt: t.modified_at || '', createdAt: t.created_at || '',
  };
};

export async function asanaTasks({ key, workspace = ASANA_WORKSPACE, fetchImpl } = {}) {
  key ||= await keychain(keychainItem('asana'));
  const out = [];
  let offset = null;
  for (let i = 0; i < 10; i++) {
    const q = new URLSearchParams({ assignee: 'me', workspace, completed_since: 'now', limit: '100', opt_fields: ASANA_FIELDS, ...(offset ? { offset } : {}) });
    const page = await getJson(`https://app.asana.com/api/1.0/tasks?${q}`, { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' } }, fetchImpl);
    out.push(...(page?.data || []));
    offset = page?.next_page?.offset;
    if (!offset) break;
  }
  return out.map(asanaTask);
}

const names = new Map();

async function slackGet(method, params, key, fetchImpl) {
  const d = await getJson(`https://slack.com/api/${method}?${new URLSearchParams(params)}`, { headers: { Authorization: `Bearer ${key}` } }, fetchImpl);
  if (!d?.ok) throw new Error(`Slack ${method}: ${d?.error || 'failed'}`);
  return d;
}

async function realName(user, fallback, key, fetchImpl) {
  if (!user) return fallback || '';
  if (!names.has(user)) {
    try {
      const d = await slackGet('users.info', { user }, key, fetchImpl);
      names.set(user, d.user?.real_name || d.user?.profile?.display_name || fallback || user);
    } catch { return fallback || user; }
  }
  return names.get(user);
}

const threadOf = permalink => { try { return new URL(permalink).searchParams.get('thread_ts') || ''; } catch { return ''; } };
const whereOf = c => c?.is_im ? 'DM' : c?.is_mpim ? 'Group DM' : c?.name ? `#${c.name}` : '';

export const slackText = m => [m.text, ...(m.attachments || []).map(a => a.text || a.fallback)].filter(Boolean).join('\n');

export async function slackMessage(m, key, fetchImpl) {
  return {
    channel: m.channel?.id || '', channelName: whereOf(m.channel), ts: m.ts, threadTs: threadOf(m.permalink),
    user: m.user || '', userName: await realName(m.user, m.username, key, fetchImpl), text: slackText(m).slice(0, 1000), permalink: m.permalink || '',
  };
}

export async function slackContext(rec, { key, fetchImpl, limit = 4, withinS = 30 * 60 } = {}) {
  key ||= await keychain(keychainItem('slack'));
  const shape = async m => ({ ts: m.ts, userName: await realName(m.user, m.username, key, fetchImpl), text: slackText(m).slice(0, 500) });
  if (rec.threadTs) {
    if (rec.threadTs === rec.ts) return [];
    const d = await slackGet('conversations.replies', { channel: rec.channel, ts: rec.threadTs, limit: '1' }, key, fetchImpl);
    const parent = (d.messages || []).find(m => m.ts === rec.threadTs);
    return parent ? [await shape(parent)] : [];
  }
  const start = rec.startTs || rec.ts;
  const d = await slackGet('conversations.history', { channel: rec.channel, latest: start, inclusive: 'false', limit: String(limit) }, key, fetchImpl);
  const before = (d.messages || []).filter(m => (!m.subtype || m.subtype === 'thread_broadcast') && +start - +m.ts <= withinS && slackText(m));
  return Promise.all(before.reverse().map(shape));
}

export async function slackSearch({ since, owner, key, fetchImpl } = {}) {
  key ||= await keychain(keychainItem('slack'));
  const queries = [`to:<@${owner}> after:${since}`, `${ME.toLowerCase()} after:${since}`, `from:<@${owner}> after:${since}`];
  const seen = new Set(), out = [];
  for (const query of queries) {
    for (let page = 1; page <= 3; page++) {
      const d = await slackGet('search.messages', { query, count: '100', sort: 'timestamp', page: String(page) }, key, fetchImpl);
      for (const m of d.messages?.matches || []) {
        const id = `${m.channel?.id}:${m.ts}`;
        if (seen.has(id)) continue;
        seen.add(id);
        out.push(await slackMessage(m, key, fetchImpl));
      }
      if (page >= (d.messages?.paging?.pages || 1)) break;
    }
  }

  try {
    for (const m of await slackDms({ since, key, fetchImpl })) {
      const id = `${m.channel}:${m.ts}`;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(m);
    }
  } catch (e) { console.error('[slack] DM history:', e.message); }
  return out;
}

let teamUrl = null;

export async function slackDms({ since, key, fetchImpl, max = 60 } = {}) {
  key ||= await keychain(keychainItem('slack'));
  const oldest = String(Math.floor(new Date(`${since}T00:00:00`).getTime() / 1000));
  teamUrl ||= (await slackGet('auth.test', {}, key, fetchImpl)).url || null;
  const base = teamUrl || 'https://slack.com/';
  const ims = [];
  let cursor = '';
  do {
    const d = await slackGet('users.conversations', { types: 'im', exclude_archived: 'true', limit: '200', ...(cursor ? { cursor } : {}) }, key, fetchImpl);
    ims.push(...(d.channels || []));
    cursor = d.response_metadata?.next_cursor || '';
  } while (cursor && ims.length < max);
  const out = [];
  for (const c of ims.slice(0, max)) {
    const h = await slackGet('conversations.history', { channel: c.id, oldest, limit: '50' }, key, fetchImpl);
    for (const m of h.messages || []) {
      if (m.subtype && m.subtype !== 'thread_broadcast') continue;
      out.push({
        channel: c.id, channelName: 'DM', ts: m.ts, threadTs: m.thread_ts && m.thread_ts !== m.ts ? m.thread_ts : '',
        user: m.user || '', userName: await realName(m.user, '', key, fetchImpl), text: (m.text || '').slice(0, 1000),
        permalink: `${base}archives/${c.id}/p${String(m.ts).replace('.', '')}`,
      });
    }
  }
  return out;
}
