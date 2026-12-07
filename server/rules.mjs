export const JIRA_RE = /\b(ABC-\d+)\b/g;
export const jiraIn = (...texts) => [...new Set(texts.filter(Boolean).join(' ').match(JIRA_RE) || [])];
export const todoistIn = (...hrefs) => hrefs.filter(Boolean).map(h => (String(h).match(/todoist\.com\/app\/task\/(?:[^/?#]*-)?([A-Za-z0-9]+)(?:[?#]|$)/) || [])[1]).filter(Boolean);
export const linkHrefs = links => (links || []).map(l => l?.href).filter(Boolean);

export function aboutKey(t) {
  if (!t) return null;
  if (t.todoist) return `todoist:${t.todoist}`;
  const td = todoistIn(...linkHrefs(t.links));
  if (td.length === 1) return `todoist:${td[0]}`;
  const j = jiraIn(t.title, ...linkHrefs(t.links));
  return j.length === 1 ? `jira:${j[0]}` : null;
}
export const planKey = t => aboutKey(t) || `plan:${t.id}`;

export const escapeRe = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function yesterdayOf(date) { const d = new Date(date + 'T12:00:00'); d.setDate(d.getDate() - 1); return d.toISOString().slice(0, 10); }

export const areaTerms = a => (a.match || []).filter(t => String(t).length >= 3).map(t => new RegExp(`(^|[^A-Za-z0-9])${escapeRe(String(t))}($|[^A-Za-z0-9])`, 'i'));
