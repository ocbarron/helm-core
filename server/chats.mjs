import { state, changed, emit, uid, today } from './store.mjs';
import { run, stop } from './agent.mjs';
import { MODELS, TZ } from './config.mjs';
import { toolHint } from './tools.mjs';
import { ME, HIS, HIM, HE_CAP } from './rig.mjs';

const nowLocal = () => new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date());

function anchorText(anchor) {
  if (!anchor) return '';
  const { kind, ...rest } = anchor;
  return `\n\n${ME} opened this from a ${kind || 'item'} in Helm. Everything Helm knows about it:\n${JSON.stringify(rest, null, 1).slice(0, 6000)}`;
}

export function quickTitle(text) {
  let t = String(text || '').replace(/(^|\s)@[\w-]+/g, ' ').replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim();
  if (!t) return 'Ask Claude';
  if (t.length > 48) { t = t.slice(0, 48); const sp = t.lastIndexOf(' '); if (sp > 24) t = t.slice(0, sp); t = t.replace(/[\s,.;:–-]+$/, '') + '…'; }
  return t[0].toUpperCase() + t.slice(1);
}
export const cleanName = s => String(s || '').replace(/["'`*_#]/g, '').replace(/[.!?]+$/, '').replace(/\s+/g, ' ').trim().slice(0, 60);

async function nameChat(chat) {
  const first = chat.messages.find(m => m.role === 'user')?.text || '';
  const reply = chat.messages.find(m => m.role === 'assistant')?.text || '';
  if (!first.trim()) return;
  try {
    const r = await run({
      kind: 'fetch', title: 'Name a chat tab', model: MODELS.fetch, maxTurns: 2, noAsk: true, lean: true,
      prompt: `Name this chat for a browser-style tab: 3 to 6 plain words saying what it's about (the subject, not "${ME} asks…"). Sentence case, no quotes, no ending punctuation. Keep names of people, tickets (ABC-1234) and products as written.\n\n${ME}'s first message:\n${first.slice(0, 1500)}\n\nStart of Claude's reply:\n${reply.slice(0, 600)}`,
      schema: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'], additionalProperties: false },
    });
    const t = cleanName(r.structured?.title);
    if (t && chat.autoTitle) { chat.title = t; chat.autoTitle = false; changed('chats', { chatId: chat.id }); }
  } catch (e) { console.log('[chat] naming:', e.message); }
}

export function newChat({ title, anchor, jobId, autoTitle = false } = {}) {
  const id = uid('c');
  state.chats[id] = { id, title: title || 'Ask Claude', anchor: anchor || null, jobId: jobId || null, sessionId: null, messages: [], status: 'idle', statusText: '', createdAt: new Date().toISOString(), ...(autoTitle ? { autoTitle: true } : {}) };
  changed('chats', { chatId: id });
  return state.chats[id];
}

export function promptFor(chat, text, { edits = '', context = '', first = !chat.sessionId, now = nowLocal(), tools } = {}) {
  const ctx = context ? `\n\n${context}` : '';
  const hint = toolHint(text, tools);
  return first ? `${text}${hint}${edits}${ctx}${anchorText(chat.anchor)}\n\n(Now: ${now}.)` : `${text}${hint}${edits}${ctx}\n\n(Now: ${now}.)`;
}

export async function send(chatId, text, { model, preapproved, system, images = [], context = '', contextLabel = null } = {}) {
  const chat = state.chats[chatId];
  if (!chat) throw new Error('No such chat');
  if (chat.status === 'running') throw new Error('Claude is still answering in this chat.');
  const first = !chat.sessionId;
  chat.messages.push({ role: 'user', text, images: images.map(i => i.url), at: new Date().toISOString(), ...(contextLabel ? { with: contextLabel } : {}) });
  chat.messages.push({ role: 'assistant', text: '', at: new Date().toISOString(), streaming: true });
  chat.status = 'running'; chat.statusText = 'Thinking';
  changed('chats', { chatId });
  const reply = chat.messages[chat.messages.length - 1];

  const edited = state.panels.filter(p => (p.chatId === chatId || (chat.jobId && p.jobId === chat.jobId)) && p.editedBy === 'owner' && !p.editSeen);
  edited.forEach(p => { p.editSeen = true; });
  const edits = edited.map(p => `\n\n(${ME} edited the side panel "${p.title}" (panel_id ${p.id}). Its text now:\n${String(p.markdown).slice(0, 8000)})`).join('');

  const ap = (chat.approvalEdits || []).splice(0);
  const apEdits = ap.map(e => `\n\n(${ME} edited your request before approving it: ${e.summary}. ${e.changed.map(c => `${c.label} was:\n${c.from.slice(0, 2000)}\n${HE_CAP} changed it to:\n${c.to.slice(0, 2000)}`).join('\n')}\nIt ran with ${HIS} version. Follow ${HIS} wording from now on.)`).join('');
  const prompt = promptFor(chat, text, { edits: edits + apEdits, context, first });
  let flush = null;
  try {
    const r = await run({
      kind: chat.jobId ? 'action' : 'chat', title: chat.title, model: model || MODELS.chat, chatId, jobId: chat.jobId, maxTurns: 150,
      prompt, images, resume: chat.sessionId || undefined, preapproved, system, chrome: !!chat.chrome && !chat.jobId,
      onStart: id => { chat.runId = id; reply.runId = id; },
      onText: d => {
        reply.text += d;
        emit({ type: 'chat_delta', chatId, delta: d });
        clearTimeout(flush); flush = setTimeout(() => changed('chats', { chatId, quiet: true }), 1500);
      },
      onTurnText: () => { if (reply.text && !reply.text.endsWith('\n\n')) { reply.text += '\n\n'; emit({ type: 'chat_delta', chatId, delta: '\n\n' }); } },
      onStatus: s => { chat.statusText = s; emit({ type: 'chat_status', chatId, text: s }); },
      onDid: s => { (reply.did ||= []).push(s); changed('chats', { chatId }); },
    });
    clearTimeout(flush);
    chat.sessionId = r.sessionId;
    if (r.context) chat.context = r.context;
    if (!reply.text.trim()) reply.text = r.text || '';

    if (r.text && !reply.text.includes(r.text.trim().slice(0, 40))) reply.text = (reply.text + '\n\n' + r.text).trim();
    reply.text = reply.text.replace(/\n{3,}/g, '\n\n').trim();
    chat.status = 'idle'; chat.statusText = '';
    if (first && chat.autoTitle && !chat.jobId) nameChat(chat);
  } catch (e) {
    clearTimeout(flush);

    if (chat.sessionId && !reply.text && !chat.retried && /session|resume|conversation/i.test(String(e.message))) {
      chat.retried = true; chat.sessionId = null; chat.messages.splice(-2, 2); chat.status = 'idle';
      const recap = chat.messages.slice(-8).map(m => `${m.role === 'user' ? ME : 'Claude'}: ${m.text.slice(0, 1500)}`).join('\n\n');
      return send(chatId, recap ? `(Earlier in this chat:)\n${recap}\n\n${text}` : text, { model, preapproved, system, images, context, contextLabel });
    }
    reply.text = (reply.text ? reply.text + '\n\n' : '') + `⚠️ ${String(e.message || e).slice(0, 300)}`;
    chat.status = 'error'; chat.statusText = 'Stopped';
  }
  delete reply.streaming;
  changed('chats', { chatId });
  return chat;
}

export function stopChat(chatId) {
  const c = state.chats[chatId];
  if (c?.runId) stop(c.runId);
}

const VERB = { do: 'Doing', draft: 'Drafting', look: 'Looking into', job: '' };
const ASK = {
  do: ('Do this task for ' + ME + ' as far as Helm allows. Read whatever you need. Drafts are fine; most creates and changes just run (Helm shows ' + ME + (' what you did), and anything that reaches other people shows ' + HIM + ' an approval card. Never send. When done, put the result (what you did, links, anything left for ') + ME + ') in a side panel and summarize in one or two sentences.'),
  draft: ('Draft what ' + ME + ' needs for this task (reply, comment, doc section, ticket, message). Read the context first. Save email replies as Gmail drafts and Slack replies as Slack drafts when it is clear who they go to; otherwise put the draft text in a side panel. Never send. Say where the draft is.'),
  look: ('Look into this for ' + ME + ': research the context (messages, tickets, vault notes, data) and put findings in a side panel: what is known, what is open, what you would do next. Keep it short.'),
};

export function startAction({ kind, item, title, prompt, app, preapproved, model, images }) {
  const jobId = uid('j');
  const label = title || `${VERB[kind] || ''}${VERB[kind] ? ': ' : ''}${item?.title || item?.subj || 'task'}`;
  const job = { id: jobId, title: label, kind, app: app || 'claude', state: 'running', statusText: 'Starting', itemId: item?.id || null, startedAt: new Date().toISOString() };
  state.jobs.push(job);
  if (state.jobs.length > 80) state.jobs.splice(0, state.jobs.length - 80);
  const chat = newChat({ title: label, anchor: item ? { kind: item.kind || 'task', ...item } : null, jobId });
  job.chatId = chat.id;
  changed('jobs');
  const text = prompt || ASK[kind] || ASK.look;
  const watch = setInterval(() => { if (job.statusText !== chat.statusText) { job.statusText = chat.statusText; changed('jobs', { quiet: true }); } }, 1200);
  send(chat.id, text, { preapproved, model, images }).then(c => {
    clearInterval(watch);
    job.state = c.status === 'error' ? 'error' : 'ready';
    job.statusText = '';
    job.result = c.messages[c.messages.length - 1]?.text || '';
    job.panels = state.panels.filter(p => p.jobId === jobId || p.chatId === chat.id).map(p => p.id);
    job.finishedAt = new Date().toISOString();
    changed('jobs', { notify: { title: job.state === 'ready' ? 'Claude finished' : 'Claude hit a problem', body: label } });
  });
  return job;
}
