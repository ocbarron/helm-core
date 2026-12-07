import { JIRA_SITE } from '../config.mjs';

export const JIRA_KEY = /\b([A-Z][A-Z0-9]+-\d+)\b/;
const HEX16 = /^[0-9a-f]{15,16}$/;

export function gmailThreadId(s) {
  const v = String(s || '');
  let m = v.match(/thread-f:(\d{15,20})\b/);
  if (m) return BigInt(m[1]).toString(16);
  m = v.match(/thread-f:([0-9a-f]{15,16})\b/) || v.match(/#[a-z]+\/([0-9a-f]{15,16})\b/i) || v.match(/^(?:gmail[-:])?([0-9a-f]{15,16})$/);
  return m ? m[1].toLowerCase() : null;
}

export function slackKey(href) {
  const m = String(href || '').match(/slack\.com\/archives\/([A-Z0-9]+)\/p(\d{10})(\d{6})/);
  if (!m) return null;
  const thread = String(href).match(/[?&]thread_ts=(\d{10}\.\d{6})/);
  return `slack:${m[1]}:${thread ? thread[1] : `${m[2]}.${m[3]}`}`;
}

export const slackThreadKey = (channel, ts, threadTs) => `slack:${channel}:${threadTs || ts}`;

const granolaId = s => (String(s || '').match(/granola\.ai\/d\/([0-9a-f-]{36})/) || String(s || '').match(/^(?:granola[-:])?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/) || [])[1] || null;
const jiraBrowse = s => (String(s || '').match(new RegExp(`${JIRA_SITE.replace(/\./g, '\\.')}/browse/([A-Z][A-Z0-9]+-\\d+)`)) || [])[1] || null;
const hubspotTicket = s => (String(s || '').match(/hubspot\.com\/.*?\/ticket\/(\d+)/) || [])[1] || null;

export function cardKey(m) {
  const href = m.href || '';
  let k;

  if (m.src === 'jira') {
    const key = jiraBrowse(href) || (String(m.subj || '').match(JIRA_KEY) || [])[1];
    if (key) return `jira:${key}`;
  }
  if ((k = slackKey(href))) return k;
  if ((k = granolaId(href) || granolaId(m.id))) return `granola:${k}`;
  if ((k = hubspotTicket(href))) return `hubspot:${k}`;
  if ((k = jiraBrowse(href))) return `jira:${k}`;
  if ((k = gmailThreadId(href) || gmailThreadId(m.id))) return `gmail:${k}`;
  if (/^(gmail|slack|granola|jira|hubspot):/.test(m.id || '')) return m.id;
  return `${m.src || 'inbox'}:${m.id}`;
}

export const timeOf = m => { const t = Date.parse(m?.lastAt || m?.time || ''); return Number.isFinite(t) ? t : 0; };
