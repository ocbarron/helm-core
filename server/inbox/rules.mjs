import { JIRA_SITE } from '../config.mjs';
import { JIRA_KEY } from './keys.mjs';

const text = r => `${r.subject || ''}\n${r.snippet || ''}`;
const sender = r => `${r.from || ''} ${r.fromAddr || ''}`;
const OUTAGE = /\b(down|outage|offline|unreachable|critical|sev ?[12]|p[01]\b|failing|failed for all|incident)/i;

export const RULES = {

  receipt(r) {
    const s = r.subject || '';
    if (/^(re|fwd?):/i.test(s) || /twilio/i.test(sender(r))) return null;
    if (/^(your )?(receipt|invoice)\b|\breceipt from\b|\byour invoice\b|payment (received|confirmation|successful)|\bstatement for\b|billing statement/i.test(s)
      || (/airtable/i.test(sender(r)) && /statement/i.test(s))) return { box: 'done', why: 'a receipt' };
    return null;
  },

  calendarReply(r) {
    if (r.source !== 'gmail') return null;
    if (/^(accepted|declined|tentative(ly accepted)?|canceled|cancelled)(:| event)/i.test(r.subject || '')) return { box: 'done', src: 'calendar', why: 'a calendar answer' };
    if (/^(invitation|updated invitation)( from google calendar)?:/i.test(r.subject || '')) return { src: 'calendar', why: 'a calendar invitation' };
    return null;
  },

  jira(r) {
    if (r.source !== 'gmail' || !/jira@|atlassian\.net|^jira\b/i.test(sender(r))) return null;
    const key = ((r.subject || '').match(JIRA_KEY) || [])[1];
    if (!key) return /weekly update/i.test(r.subject || '') ? { box: 'done', src: 'jira', why: 'the weekly Jira digest' } : { src: 'jira', why: 'a Jira notification' };
    return { src: 'jira', jira: key, href: `https://${JIRA_SITE}/browse/${key}`, why: 'a Jira notification' };
  },

  hubspot(r) {
    if (r.source !== 'gmail' || !/hubspot/i.test(sender(r))) return null;
    if (/optional scopes|test send/i.test(r.subject || '')) return { box: 'done', src: 'hubspot', why: 'a HubSpot product notice' };
    return { src: 'hubspot', why: 'a HubSpot notification' };
  },

  ownerAnswered(r) {
    return r.ownerRepliedLast && r.source !== 'granola' ? { why: 'you already answered' } : null;
  },

  digest(r) {
    if (r.source !== 'gmail' || OUTAGE.test(text(r))) return null;
    if ((/datadog/i.test(sender(r)) && /security events/i.test(r.subject || ''))
      || (/data studio|looker studio/i.test(sender(r)))
      || (/wordpress/i.test(sender(r)) && !/\b(error|critical|down)\b/i.test(r.subject || ''))) return { box: 'done', why: 'a scheduled digest' };
    return null;
  },
};

export function applyRules(r) {
  const out = { rules: [] };
  for (const [name, fn] of Object.entries(RULES)) {
    const v = fn(r);
    if (!v) continue;
    out.rules.push(name);
    for (const k of ['src', 'href', 'jira']) if (v[k] && !out[k]) out[k] = v[k];
    if (v.box && !out.box) { out.box = v.box; out.why = v.why; out.rule = name; }
  }
  return out;
}
