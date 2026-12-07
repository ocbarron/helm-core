import fs from 'node:fs';
import path from 'node:path';
import { state, today } from '../store.mjs';
import { run as runAgent } from '../agent.mjs';
import * as vault from '../vault.mjs';
import { MODELS, OWNER_SLACK_ID, JIRA_SITE, DATA } from '../config.mjs';
import { S, str, bool, arr, addDays, nowLocal, READ_ONLY } from '../jobkit.mjs';
import { merge, keyed } from './merge.mjs';
import { timeOf } from './keys.mjs';
import { flags } from '../shadow.mjs';
import * as jev from '../jev.mjs';
import { pipeline } from './tiered.mjs';
import { fetchMailAndSlack, fetchGranola, granolaRecords, keychain } from './fetch.mjs';
import { diff } from './diff.mjs';
import { ME, HE, HASNT, conn } from '../rig.mjs';

const msgSchema = S({
  messages: arr(S({
    id: str, box: { type: 'string', enum: ['reply', 'know', 'done'] }, src: { type: 'string', enum: ['gmail', 'slack', 'jira', 'granola', 'hubspot', 'calendar', 'docs'] },
    who: str, where: str, time: str, subj: str, body: arr(str), claude: str, area: str, href: str, important: bool, todoist: str, prompts: arr(str), refs: arr(str),
  }, ['id', 'box', 'src', 'who', 'time', 'subj', 'body', 'claude', 'prompts'])),
  lede: str,
});

const sec = m => Math.floor(timeOf(m) / 1000);
export function unchangedCards(prev, records) {
  const rec = new Map(records.map(r => [r.key, r]));
  return (prev || []).filter(p => {
    const r = rec.get(p.id);
    return r && sec(p) && sec(p) === sec(r) && !!p.ownerRepliedLast === !!r.ownerRepliedLast;
  });
}

export const listSeen = records => records.map(r => `${r.key}|${Math.floor(Date.parse(r.lastAt) / 1000) || r.lastAt}|${r.ownerRepliedLast ? 1 : 0}`).sort();

export const nothingNew = (before, now) => !!before?.length && now.every(x => before.includes(x));

export function withListTimes(cards, records, kept) {
  const rec = new Map(records.map(r => [r.key, r]));
  const out = keyed(cards).map(c => {
    const r = rec.get(c.id);
    return r ? { ...c, time: r.lastAt, lastAt: r.lastAt, ownerRepliedLast: !!r.ownerRepliedLast, ...(r.workspace ? { workspace: r.workspace } : {}) } : c;
  });
  const have = new Set(out.map(c => c.id));
  return [...out, ...kept.filter(k => !have.has(k.id))];
}

async function legacy({ keep = [] } = {}) {
  const since = addDays(today(), -2);
  const tasks = (state.todoist.tasks || []).map(t => `${t.id}: ${t.content}`).join('\n').slice(0, 6000);
  const r = await runAgent({
    kind: 'inbox', title: 'Inbox', model: MODELS.inbox, maxTurns: 45, noAsk: true,
    prompt: `${READ_ONLY}
Build ${ME}'s Helm inbox: every message from the last ~2 days (since ${since}) ${HE} should know about. Now: ${nowLocal()}.
Gather:
1. Gmail: search_threads "in:inbox newer_than:2d -category:promotions -category:social" (pageSize 30). Read the full thread (get_thread) for human-written threads that matter (at most 8).
2. Slack (user ${OWNER_SLACK_ID}): slack_search_public_and_private with filters "to:<@${OWNER_SLACK_ID}> after:${since}" and a second search for keyword "${ME.toLowerCase()}" with "after:${since}" excluding from ${ME}. Skip ${ME}'s own messages, but read them to know what ${HE} already answered.
3. Granola: list_meetings for the last 2 days; for work meetings ${ME} attended, get_meetings and pull action items assigned to ${ME}.
4. HubSpot ticket mentions and calendar invite responses arrive as Gmail notifications; label them src "hubspot" / "calendar".
Then sort each item:
- box "reply": wants an answer or action from ${ME} and ${HE} ${HASNT} given it.
- box "know": worth knowing, no action.
- box "done": noise, receipts, auto-replies, or something ${ME} (or someone) already handled. Say why in "claude".
One item per thread. For each: id (the thread's key: "gmail:<threadId>", "slack:<channel id>:<thread_ts, or ts for a message with no thread>", "granola:<note id>", or "jira:<KEY>" for Jira notification emails, one item per ticket), who (sender's name, e.g. "MJ Eldridge"), where (Slack channel/"DM", else ""), time (ISO with offset, of the newest message in the thread), subj (one line; quote the key sentence if useful), body (1–3 short paragraphs or quoted messages; no personal data of end users: no emails, phone numbers or student names), claude (one useful line: what it connects to, what's already done, what you'd do; "" if nothing useful), area (short topic like "SOC 2", "Pitt", "Clover (Holy Cross)"), href (the thing itself, never empty: for a Jira notification email https://${JIRA_SITE}/browse/<KEY>, for a HubSpot one the ticket URL in the email; else the Gmail thread viewUrl, Slack permalink or Granola URL), important (true only if it changes a plan or answers an open question), todoist (id of the matching open task below, or ""), refs (keys of other items this message is about: jira:<KEY> for tickets it discusses, todoist:<id> for related open tasks below; [] if none), prompts: 2–3 things ${ME} might ask Claude about this item, written the way ${HE}'d click them, specific to it ("Draft the reply to MJ", "What does 360 hold that BARR doesn't?", "Prep me for Thursday"). Each under 45 characters.
Also "lede": one plain sentence summing up the inbox ("6 things want an answer from you. ..."); any count in it must equal the number of items you put in that box.
${keep.length ? `These threads have no new message since the last run and keep their cards: don't read them and don't write items for them, but count them in the lede (key · box · who · subject):
${keep.map(k => `${k.id} · ${k.box} · ${k.who} · ${String(k.subj || '').slice(0, 80)}`).join('\n')}
` : ''}${ME}'s open Work tasks:
${tasks}`,
    schema: msgSchema,
  });
  return { messages: r.structured.messages || [], lede: r.structured.lede, runId: r.runId };
}

export function apply(result, { producer = 'sonnet' } = {}) {
  const prevIds = new Set((state.inbox.messages || []).map(m => m.id));
  const out = merge(state.inbox.messages, result.messages, { producer });
  state.inbox = { messages: out.messages, lede: result.lede, fetchedAt: new Date().toISOString(), reused: out.reused };

  const fresh = out.added.filter(m => !prevIds.has(m.id) && m.box !== 'done');
  try { vault.appendSweep(fresh, today()); } catch (e) { console.error('sweep', e.message); }
  return out;
}

export function snapshot(name, data) {
  try {
    const dir = path.join(DATA, 'trial'); fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${name} ${new Date().toISOString().slice(0, 16).replace(':', '')}.json`), JSON.stringify(data, null, 1));
  } catch (e) { console.error('trial snapshot', e.message); }
}

const SHADOW = path.join(DATA, 'inbox-shadow.json');
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const costOf = runIds => runIds.reduce((s, id) => s + ((state.usage || []).findLast(u => u.runId === id)?.cost || 0), 0);

async function list() {
  const sinceDay = addDays(today(), -2);
  const notes = { list: [], error: null };
  const [mail] = await Promise.all([
    fetchMailAndSlack({ since: sinceDay, runAgent }),
    conn('granola') ? fetchGranola({ since: `${sinceDay}T00:00:00` }).then(n => { notes.list = n; }, e => { notes.error = e.message; }) : null,
  ]);
  return { records: [...mail.records, ...granolaRecords(notes.list)], runId: mail.runId, granolaError: notes.error };
}

export function keepGmailIfEmpty(prev, records, messages) {
  if (records.some(r => r.source === 'gmail')) return [];
  const have = new Set(messages.map(m => m.id));
  return (prev || []).filter(m => String(m.id).startsWith('gmail:') && !have.has(m.id));
}

async function tiered(prev, listed) {
  listed ||= await list();
  let jevKey = null;
  try { jevKey = await keychain('jev-api-key'); } catch {}
  let areas = [];
  try { areas = vault.roadmap().areas || []; } catch {}
  const r = await pipeline(listed.records, {
    prev, areas, tasks: state.todoist.tasks || [], deps: { runAgent, jevKey, logJev: jev.logTry },
  });
  r.runIds.unshift(listed.runId);
  if (listed.granolaError) r.stats.granolaError = listed.granolaError;

  const keptGmail = keepGmailIfEmpty(prev, listed.records, r.messages);
  if (keptGmail.length) { r.messages = [...r.messages, ...keptGmail].sort((a, b) => timeOf(b) - timeOf(a)); r.stats.gmailKept = keptGmail.length; }
  r.stats.cost = +(costOf(r.runIds) + r.stats.jevTokens * 0.042e-6).toFixed(4);
  return r;
}

const note = s => [s.jevSkipped && `Jev skipped (${s.jevSkipped})`, s.granolaError && `Granola skipped (${s.granolaError})`, s.gmailKept && `Gmail list came back empty, kept the last ${s.gmailKept} cards`].filter(Boolean).join(' · ');

async function shadow(listed) {
  const prev = readJson(SHADOW, { messages: [] }).messages;
  const r = await tiered(prev, listed);
  const out = merge(prev, r.messages, { producer: 'tiered' });
  fs.writeFileSync(SHADOW, JSON.stringify({ messages: out.messages, lede: r.lede, at: new Date().toISOString() }, null, 1));
  const fresh = new Set(r.messages.filter(m => !prev.some(p => p.id === m.id && p.lastAt === m.lastAt)).map(m => m.id));
  snapshot('tiered', { at: new Date().toISOString(), lede: r.lede, stats: r.stats, runIds: r.runIds, diff: diff(state.inbox.messages || [], out.messages, fresh), messages: out.messages });
  console.log('[inbox shadow]', JSON.stringify({ ...r.stats, decidedBy: r.stats.decidedBy }));
  return r;
}

export async function run({ manual = false } = {}) {
  const src = state.sources.inbox || {};
  if (flags().tieredInbox) {
    const r = await tiered(state.inbox.messages || []);
    apply({ messages: r.messages, lede: r.lede }, { producer: 'tiered' });
    src.note = note(r.stats);
    snapshot('tiered', { at: new Date().toISOString(), lede: r.lede, stats: r.stats, runIds: r.runIds, messages: state.inbox.messages });
    if (manual) {
      try {
        const old = await legacy();
        const keyedOld = merge([], old.messages).messages;
        snapshot('inbox', { messages: keyedOld, lede: old.lede, diff: diff(keyedOld, state.inbox.messages) });
      } catch (e) { console.error('[inbox] Sonnet comparison', e.message); }
    }
    return;
  }

  let listed = null;
  try { listed = await list(); } catch (e) { console.error('[inbox] list', e.message); }

  const seen = listed && listSeen(listed.records);
  if (listed && !manual && nothingNew(src.listSeen, seen)) {
    src.note = 'Nothing new since the last run, so Sonnet was skipped';
    return 'unchanged';
  }
  const keep = listed ? unchangedCards(state.inbox.messages, listed.records) : [];
  const r = await legacy({ keep });
  if (seen) src.listSeen = seen;
  apply({ ...r, messages: listed ? withListTimes(r.messages, listed.records, keep) : r.messages });
  src.kept = keep.length;

  snapshot('inbox', state.inbox);

  try {
    if (!listed) throw new Error('the list failed');
    const s = await shadow(listed); src.note = note(s.stats);
  } catch (e) { src.note = `Tiered shadow failed: ${String(e.message || e).slice(0, 120)}`; console.error('[inbox shadow]', e.stack || e.message); }
}
