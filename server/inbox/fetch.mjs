import os from 'node:os';

import { execFile } from 'node:child_process';
import { MODELS, OWNER_SLACK_ID } from '../config.mjs';
import { S, str, int, bool, arr, failed, FAIL, READ_ONLY } from '../jobkit.mjs';
import { gmailThreadId, slackThreadKey } from './keys.mjs';
import { slackSearch, slackContext } from '../direct.mjs';
import { ME, EMAIL, accountsClause, workspaceOfAccount, conn } from '../rig.mjs';

export const OWNER_EMAIL = EMAIL;

const secrets = new Map();

export function keychain(service, account = os.userInfo().username) {
  const id = `${service}\n${account}`;
  if (!secrets.has(id)) secrets.set(id, new Promise((resolve, reject) =>
    execFile('/usr/bin/security', ['find-generic-password', '-s', service, '-a', account, '-w'], (err, out) => {
      if (err) { secrets.delete(id); reject(new Error(`${service} not in the Keychain`)); } else resolve(out.trim());
    })));
  return secrets.get(id);
}

const GRANOLA = 'https://public-api.granola.ai/v1';
const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function fetchGranola({ since, key, fetchImpl = fetch } = {}) {
  key ||= await keychain('granola-api-key');
  const get = async p => {
    const r = await fetchImpl(GRANOLA + p, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`Granola ${r.status}`);
    await sleep(220);
    return r.json();
  };
  const list = [];
  let cursor = null;
  for (let i = 0; i < 5; i++) {
    const page = await get(`/notes?created_after=${encodeURIComponent(new Date(since).toISOString().replace(/\.\d+Z$/, 'Z'))}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    list.push(...(page.notes || []));
    cursor = page.cursor;
    if (!page.hasMore || !cursor) break;
  }
  const notes = [];
  for (const n of list) {
    if (n.deleted_at || (n.owner?.email && n.owner.email !== OWNER_EMAIL)) continue;
    notes.push(await get(`/notes/${n.id}`));
  }
  return notes;
}

function actionPart(md = '') {
  const m = md.match(/#+\s*(next steps|action items|follow[- ]ups?|to-?dos?)[^\n]*\n([\s\S]*?)(?=\n#+\s|$)/i);
  return (m ? m[2] : md).trim().slice(0, 2500);
}

export const granolaRecords = notes => notes.map(n => ({
  key: `granola:${n.id}`, source: 'granola',
  lastAt: n.created_at, time: n.calendar_event?.scheduled_start_time || n.created_at,
  from: n.calendar_event?.event_title || n.title || 'Meeting', fromAddr: '', subject: n.title || n.calendar_event?.event_title || 'Meeting',
  snippet: (n.summary_text || '').slice(0, 600), where: '', href: n.web_url || `https://notes.granola.ai/d/${n.id}`,
  ownerRepliedLast: false, count: 1, labels: [], people: (n.attendees || []).length,
  actionText: actionPart(n.summary_markdown || n.summary_text || ''),
}));

const MANY_GMAIL = !!accountsClause('gmail');
const listSchema = S({
  failed: str,
  gmail: arr(S({ threadId: str, fromName: str, fromAddress: str, subject: str, snippet: str, lastAt: str, labels: arr(str), lastSenderIsOwner: bool, messageCount: int, viewUrl: str, ...(MANY_GMAIL ? { account: str } : {}) })),
  slack: arr(S({ channel: str, channelName: str, ts: str, threadTs: str, user: str, userName: str, text: str, permalink: str })),
});

export function listPrompt(since, { slack = true } = {}) {
  return `${READ_ONLY}
List ${ME}'s recent messages as raw records. Don't judge, sort or summarize anything: copy fields from the tool results.
1. Gmail: search_threads with query "in:inbox newer_than:2d -category:promotions -category:social" and pageSize 30. Don't open threads, except: when a thread's snippet is empty, get_thread it (at most 8 such threads) and use the first 600 characters of its newest message as the snippet. One record per thread: threadId, fromName and fromAddress (the newest message's sender), subject, snippet (as the tool gives it), lastAt (the newest message's time, ISO with offset), labels, lastSenderIsOwner (true if the newest message is from ${MANY_GMAIL ? 'that account\'s own address' : OWNER_EMAIL}), messageCount, viewUrl.${accountsClause('gmail')}
${slack ? `2. Slack: slack_search_public_and_private three times, each with "after:${since}": "to:<@${OWNER_SLACK_ID}>", the keyword "${ME.toLowerCase()}", and "from:<@${OWNER_SLACK_ID}>". One record per message found (${ME}'s own included; leave out exact duplicates): channel (the id, like C09NRAKAHK5 or D07T5TCR5J6), channelName ("DM" for a direct message, else "#name"), ts, threadTs ("" if it isn't in a thread), user (the id), userName, text (the first 1,000 characters), permalink.` : 'Slack is fetched separately: return slack as [] and don\'t use the Slack connector.'}${FAIL}`;
}

export const BURST_GAP_S = 10 * 60;
function burstKeys(msgs) {
  const byChannel = new Map();
  for (const m of msgs) if (m.channelName !== 'DM' && !m.threadTs) byChannel.set(m.channel, [...(byChannel.get(m.channel) || []), m]);
  const keyOf = new Map();
  for (const list of byChannel.values()) {
    list.sort((a, b) => +a.ts - +b.ts);
    let start = null, prev = null;
    for (const m of list) {
      if (!prev || +m.ts - +prev.ts > BURST_GAP_S) start = m;
      keyOf.set(m, { key: slackThreadKey(m.channel, start.ts), start });
      prev = m;
    }
  }
  return keyOf;
}

function namedSnippet(msgs) {
  const lines = msgs.map(m => `${m.userName || m.user}: ${String(m.text || '').slice(0, 500)}`);
  while (lines.length > 2 && lines.join('\n').length > 1500) lines.splice(1, 1);
  return lines.join('\n').slice(0, 1500);
}

export function slackRecords(msgs) {
  msgs = msgs || [];
  const threads = new Map();
  const isDm = m => m.channelName === 'DM' && !m.threadTs;
  const bursts = burstKeys(msgs);
  for (const m of msgs) {
    const b = bursts.get(m);
    const key = isDm(m) ? `dm:${m.channel}` : b ? b.key : slackThreadKey(m.channel, m.ts, m.threadTs);
    const t = threads.get(key) || { others: [], owner: [], start: b?.start || null };
    (m.user === OWNER_SLACK_ID ? t.owner : t.others).push(m);
    threads.set(key, t);
  }
  const out = [];
  for (const [key, t] of threads) {
    if (!t.others.length) continue;
    const seen = new Set();
    const others = t.others.filter(m => !seen.has(m.ts) && seen.add(m.ts)).sort((a, b) => +a.ts - +b.ts);
    const last = others.at(-1);
    const ownerLast = Math.max(0, ...t.owner.map(m => +m.ts));
    const open = others.filter(m => +m.ts > ownerLast);
    const at = new Date(+last.ts * 1000).toISOString();
    const dm = key.startsWith('dm:');

    const shown = open.length ? open : [last];
    const snippet = dm ? shown.map(m => m.text || '').join('\n') || last.text || ''
      : shown.length > 1 ? namedSnippet(shown) : last.text || '';
    out.push({
      key: dm ? slackThreadKey(last.channel, last.ts) : key, source: 'slack', lastAt: at, time: at,
      from: last.userName || last.user, fromAddr: last.user, subject: (shown[0].text || '').split('\n')[0].slice(0, 200),
      snippet: dm ? snippet.slice(-1000) : snippet,
      where: last.channelName || '', href: (t.start || last).permalink || last.permalink || '', ownerRepliedLast: ownerLast > +last.ts, count: others.length, labels: [],
      channel: last.channel, ts: last.ts, threadTs: last.threadTs || '', ...(t.start ? { startTs: t.start.ts } : {}),

      ...(new Set(shown.map(m => m.userName || m.user)).size > 1 ? { senders: [...new Set(shown.map(m => m.userName || m.user))] } : {}),
    });
  }
  return out;
}

export const gmailRecords = threads => (threads || []).map(t => {
  const id = gmailThreadId(t.threadId) || t.threadId;
  return {
    key: `gmail:${id}`, source: 'gmail', lastAt: t.lastAt, time: t.lastAt,
    from: t.fromName || t.fromAddress, fromAddr: (t.fromAddress || '').toLowerCase(), subject: t.subject || '', snippet: (t.snippet || '').slice(0, 1000),
    where: '', href: t.viewUrl || `https://mail.google.com/mail/?authuser=${t.account || OWNER_EMAIL}#all/${id}`,
    ownerRepliedLast: !!t.lastSenderIsOwner, count: t.messageCount || 1, labels: t.labels || [],
    ...(t.account ? { account: t.account, workspace: workspaceOfAccount('gmail', t.account) } : {}),
  };
});

export async function fetchMailAndSlack({ since, runAgent, slackImpl = slackSearch, contextImpl = slackContext }) {
  let slack = null, slackError = null;
  if (!conn('slack')) slack = [];
  else try { slack = await slackImpl({ since, owner: OWNER_SLACK_ID }); } catch (e) { slackError = e.message; console.error('[inbox] Slack API, falling back to the connector:', e.message); }
  const r = await runAgent({ kind: 'fetch', title: slack ? 'Inbox list (Gmail)' : 'Inbox list', model: MODELS.fetch, maxTurns: slack ? 8 : 12, noAsk: true, prompt: listPrompt(since, { slack: !slack }), schema: listSchema });
  const s = r.structured || {};
  if (failed(s.failed)) throw new Error(failed(s.failed));
  const slackRecs = slackRecords(slack || s.slack);

  if (slack) await addSlackContext(slackRecs, contextImpl);
  return { records: [...gmailRecords(s.gmail), ...slackRecs], runId: r.runId, slackError };
}

const clock = ts => new Date(+ts * 1000).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }).replace(' ', '').toLowerCase();

export async function addSlackContext(recs, contextImpl = slackContext, { max = 20 } = {}) {
  const want = recs.filter(r => r.where !== 'DM' || r.threadTs).sort((a, b) => Date.parse(b.lastAt) - Date.parse(a.lastAt)).slice(0, max);
  for (const rec of want) {
    try {
      const ctx = (await contextImpl(rec)).filter(m => m.text && !String(rec.snippet || '').includes(m.text.slice(0, 80)));
      if (ctx.length) rec.context = ctx.map(m => `${m.userName} (${clock(m.ts)}): ${m.text}`).join('\n').slice(-1200);
    } catch (e) { console.error('[inbox] Slack context', rec.key, e.message); }
  }
  return recs;
}
