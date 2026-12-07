import { MODELS } from '../config.mjs';
import { S, str, bool, arr, nowLocal, READ_ONLY } from '../jobkit.mjs';
import { applyRules } from './rules.mjs';
import { timeOf, JIRA_KEY } from './keys.mjs';
import * as jev from '../jev.mjs';
import { ME, FULL, HE, HIM, HASNT, INTRO } from '../rig.mjs';

const QUESTIONS = ['box', 'important', 'area', 'todoist'];
const BOXES = ['reply', 'know', 'done'];

const fillSchema = S({
  cards: arr(S({
    key: str, who: str, where: str, subj: str, body: arr(str), actions: arr(str),
    box: { type: 'string', enum: ['reply', 'know', 'done', ''] }, important: bool, area: str, todoist: str,
  })),
});

export function fillPrompt(items, { areas, tasks }) {
  return `Don't call any tools: everything you need is below. For each message record, fill in plain fields and answer the open questions. ${FULL} is ${INTRO}.
- who: the sender's name as a person would say it ("MJ Eldridge"; for a meeting, the meeting's name).
- where: the Slack channel ("#ops") or "DM"; "" for email and meetings.
- subj: one line saying what it is. Quote the key sentence when that says it best. A snippet with several "Name: text" lines is one conversation: say what is being asked and what's wanted, not only the newest line.
- "before" (when there) is what was said just before in the channel, for context only. When the snippet points at something ("this", "by then", "that question"), subj says what it is, taken from "before" or the earlier lines ("Can APG return stations use cellular instead of ethernet? MJ needs to know by Wednesday").
- body: 1–3 short quotes taken word for word from the snippet or "before"; the question being asked comes first, so the card makes sense alone. Don't write new prose. No end users' personal data: no emails, phone numbers or student names.
- actions: for a meeting record, the action items its notes assign to ${ME}, word for word; otherwise [].
- Answer only the questions listed in "open" for that record; for the rest give box "", important false, area "", todoist "".
  box: "reply" if someone asks ${ME} to answer, decide or do something and ${HE} ${HASNT} (a meeting with actions for ${ME} is "reply"); "know" if it's worth knowing with nothing asked of ${HIM}; "done" for automated notices, receipts, newsletters, or something already handled.
  important: true only if it changes a plan, deadline or decision, reports a customer-facing problem, or answers ${ME}'s question.
  area: the id of the roadmap area it's about, or "".
  todoist: the id of the open task it's directly about, or "".
Now: ${nowLocal()}.
Roadmap areas (id: title): ${areas.map(a => `${a.id}: ${a.title}`).join('; ')}
${ME}'s open tasks (id: task):
${tasks.map(t => `${t.id}: ${String(t.content).slice(0, 100)}`).join('\n').slice(0, 5000)}
Records:
${JSON.stringify(items)}`;
}

export async function haikuFill(cards, { runAgent, areas, tasks }) {
  const items = cards.map(c => ({
    key: c.rec.key, src: c.src, from: c.rec.from, where: c.rec.where, subject: c.rec.subject, snippet: (c.rec.snippet || '').slice(0, 1600),
    ...(c.rec.context ? { before: c.rec.context } : {}),
    ...(c.rec.actionText ? { notes: c.rec.actionText } : {}), ownerRepliedLast: c.rec.ownerRepliedLast, open: c.open,
  }));
  const r = await runAgent({ kind: 'fetch', title: 'Inbox fill-in', model: MODELS.fetch, maxTurns: 3, noAsk: true, lean: true, prompt: fillPrompt(items, { areas, tasks }), schema: fillSchema });
  return { byKey: Object.fromEntries((r.structured?.cards || []).map(x => [x.key, x])), runId: r.runId };
}

const writeSchema = S({ cards: arr(S({ key: str, claude: str, prompts: arr(str) })) });

export function writePrompt(items, tasks) {
  return `${READ_ONLY}
These new messages in ${ME}'s Helm inbox want an answer from ${HIM} or are important. For each, write:
- claude: one useful line: what it connects to, what's already done, what you'd do. "" if nothing useful.
- prompts: 2–3 things ${ME} might ask Claude about it, written the way ${HE}'d click them, specific to it ("Draft the reply to MJ", "Prep me for Thursday"). Each under 45 characters.
"before" (when there) is what was said just before in the channel: use it to say what the message is about, instead of guessing.
You may read these threads, and only these: Gmail get_thread for a gmail key, Slack slack_read_thread for a slack key (channel and thread ts are in the key), Granola get_meetings for a granola key. Read one only when the snippet isn't enough. No end users' personal data (emails, phone numbers, student names) in what you write.
Now: ${nowLocal()}.
${ME}'s open tasks (id: task):
${tasks.map(t => `${t.id}: ${String(t.content).slice(0, 100)}`).join('\n').slice(0, 5000)}
Messages:
${JSON.stringify(items)}`;
}

export async function sonnetWrite(cards, { runAgent, tasks }) {
  const items = cards.map(c => ({ key: c.id, src: c.src, who: c.who, where: c.where, subj: c.subj, body: c.body, ...(c.context ? { before: c.context } : {}), box: c.box, important: c.important, href: c.href, todoist: c.todoist }));
  const r = await runAgent({ kind: 'inbox', title: 'Inbox notes', model: MODELS.inbox, maxTurns: 20, noAsk: true, prompt: writePrompt(items, tasks), schema: writeSchema });
  return { byKey: Object.fromEntries((r.structured?.cards || []).map(x => [x.key, x])), runId: r.runId };
}

const first = s => String(s || '').split(/[\s(,]/)[0];
export function templatePrompts(c) {
  const p = c.box === 'reply' ? [`Draft a reply to ${first(c.who)}`.slice(0, 44), 'What is this about?']
    : c.box === 'know' ? ['What does this change?', 'Summarize the thread'] : ['Why is this done?'];
  if (c.src === 'jira' && c.refs?.[0]) p.push(`Open ${c.refs[0].slice(5)} in Jira`);
  return p.slice(0, 3);
}

export function lede(cards) {
  const n = b => cards.filter(c => c.box === b).length;
  const r = n('reply'), k = n('know');
  if (!r && !k) return 'Nothing waits on you in the inbox.';
  const parts = [];
  if (r) parts.push(`${r} ${r === 1 ? 'thing wants' : 'things want'} an answer from you.`);
  if (k) parts.push(`${k} to know.`);
  return parts.join(' ');
}

const judgment = (question, answer, p, producer, extra = {}) => ({ question, answer, p, producer, ...extra });

export async function pipeline(records, { prev = [], areas = [], tasks = [], deps = {} } = {}) {
  const now = deps.now ?? Date.now();
  const stats = { records: records.length, reused: 0, rules: 0, jev: 0, jevTried: 0, haiku: 0, sonnetCards: 0, abstained: 0, jevSkipped: null, jevTokens: 0, decidedBy: {} };
  const runIds = [];
  const before = new Map((prev || []).map(p => [p.id, p]));

  const fresh = [];
  const out = [];
  for (const rec of records) {
    const p = before.get(rec.key);
    if (p && timeOf(p) && timeOf(p) === timeOf(rec)) { out.push(p); stats.reused++; continue; }
    fresh.push({ rec, src: rec.source, judgments: [], open: [...QUESTIONS] });
  }

  for (const c of fresh) {
    const r = applyRules(c.rec);
    if (r.src) c.src = r.src;
    if (r.href) c.href = r.href;
    if (r.jira) c.jira = r.jira;
    if (r.box) {
      c.judgments.push(judgment('inbox_box', r.box, 1, `rule:${r.rule}`, { why: r.why }));
      c.open = c.open.filter(q => q !== 'box');
      if (r.box === 'done') c.open = [];
      c.why = r.why;
      stats.rules++;
    }

    if (c.src === 'granola') c.notForJev = ['box'];
  }

  const jevWants = c => c.open.filter(q => !(c.notForJev || []).includes(q));
  const forJev = fresh.filter(c => jevWants(c).length);
  if (forJev.length && deps.jevKey) {
    const queue = [...forJev];
    const worker = async () => {
      while (queue.length && !stats.jevSkipped) {
        const c = queue.shift();
        const qs = jev.questions({ want: jevWants(c), areas, tasks });
        const r = await jev.ask({ state: jev.jevState({ ...c.rec, src: c.src }, now), questions: qs, key: deps.jevKey, fetchImpl: deps.fetchImpl });
        stats.jevTried++;
        if (!r.ok) {
          if (['out of credit', 'timeout', 'unreachable'].includes(r.reason) || /^http (401|5)/.test(r.reason)) stats.jevSkipped = r.reason;
          deps.logJev?.({ key: c.rec.key, error: r.reason, ms: r.ms });
          continue;
        }
        stats.jevTokens += r.usage?.input_tokens || 0;
        for (const name of Object.keys(qs)) {
          const kept = jev.pick(name, r.answers[name]);
          const a = r.answers[name];
          deps.logJev?.({ key: c.rec.key, question: name, choice: a?.choice ?? a?.noul, p: a?.probabilities?.[a?.choice] ?? a?.noul, kept: !!kept, model: r.model });
          if (!kept) continue;
          c.judgments.push(judgment(name === 'box' ? 'inbox_box' : name === 'area' ? 'roadmap_area' : name === 'todoist' ? 'todoist_match' : name, kept.answer, kept.p, 'jev', { model: r.model }));
          c.open = c.open.filter(q => q !== name);
          if (name === 'box') stats.jev++;
        }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
  } else if (forJev.length) stats.jevSkipped = 'no key';

  let filled = { byKey: {} };
  if (fresh.length) {
    try { filled = await haikuFill(fresh, { runAgent: deps.runAgent, areas, tasks }); runIds.push(filled.runId); }
    catch (e) { stats.haikuError = String(e.message || e).slice(0, 200); }
  }
  const qName = { box: 'inbox_box', important: 'important', area: 'roadmap_area', todoist: 'todoist_match' };
  for (const c of fresh) {
    const h = filled.byKey[c.rec.key];
    c.fill = h;
    if (!h) continue;
    for (const q of c.open) {
      let a = h[q];
      if (q === 'box' && c.src === 'granola' && h.actions?.length) a = 'reply';
      if (q === 'box' && !BOXES.includes(a)) continue;
      if (q === 'area' && !areas.some(x => x.id === a)) a = '';
      if (q === 'todoist' && !tasks.some(t => t.id === a)) a = '';
      c.judgments.push(judgment(qName[q], a, null, 'haiku', { model: MODELS.fetch, runId: filled.runId }));
      if (q === 'box') stats.haiku++;
    }
  }

  const cards = fresh.map(c => {
    const sel = q => c.judgments.find(j => j.question === q);
    const box = sel('inbox_box');
    if (!box) stats.abstained++;
    const h = c.fill || {};
    const area = areas.find(a => a.id === sel('roadmap_area')?.answer);
    const todoist = sel('todoist_match')?.answer || '';
    const text = `${c.rec.subject} ${c.rec.snippet}`;
    const refs = [...new Set([...(c.jira ? [`jira:${c.jira}`] : []), ...[...text.matchAll(new RegExp(JIRA_KEY, 'g'))].map(m => `jira:${m[1]}`), ...(todoist ? [`todoist:${todoist}`] : [])])];
    const producer = Object.fromEntries([['box', 'inbox_box'], ['important', 'important'], ['area', 'roadmap_area'], ['todoist', 'todoist_match']].map(([f, q]) => [f, sel(q)?.producer || 'default']));
    producer.text = c.fill ? 'haiku' : 'code';
    const boxV = box?.answer || 'know';
    stats.decidedBy[producer.box] = (stats.decidedBy[producer.box] || 0) + 1;
    return {
      id: c.rec.key, ...(c.rec.workspace ? { workspace: c.rec.workspace } : {}), box: boxV, src: c.src, who: h.who || c.rec.from || '', where: h.where ?? c.rec.where ?? '',
      time: c.rec.time || c.rec.lastAt, lastAt: c.rec.lastAt,
      subj: h.subj || c.rec.subject || '', body: h.actions?.length ? h.actions : h.body?.length ? h.body : [c.rec.snippet].filter(Boolean).map(s => s.slice(0, 400)),
      claude: boxV === 'done' ? c.why || '' : '',
      area: area ? area.title : '', href: c.href || c.rec.href || '', important: !!sel('important')?.answer, todoist, refs,
      ...(c.rec.context ? { context: c.rec.context } : {}),
      prompts: [], producer, judgments: c.judgments,
    };
  });
  for (const c of cards) c.prompts = templatePrompts(c);

  const needs = cards.filter(c => c.box === 'reply' || c.important);
  stats.sonnetCards = needs.length;
  if (needs.length) {
    try {
      const w = await sonnetWrite(needs, { runAgent: deps.runAgent, tasks });
      runIds.push(w.runId);
      for (const c of needs) {
        const x = w.byKey[c.id];
        if (!x) continue;
        c.claude = x.claude || '';
        if (x.prompts?.length) c.prompts = x.prompts.map(p => p.slice(0, 45)).slice(0, 3);
        c.producer.text = 'sonnet';
      }
    } catch (e) { stats.sonnetError = String(e.message || e).slice(0, 200); }
  }

  const messages = [...out, ...cards].sort((a, b) => timeOf(b) - timeOf(a));
  return { messages, lede: lede(messages), stats, runIds };
}
