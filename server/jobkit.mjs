import { TZ } from './config.mjs';

export const S = (props, required = Object.keys(props)) => ({ type: 'object', properties: props, required, additionalProperties: false });
export const str = { type: 'string' }, int = { type: 'integer' }, bool = { type: 'boolean' }, num = { type: 'number' };
export const arr = items => ({ type: 'array', items });

export function addDays(iso, n) { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); }

export function laterDate(when, from) {
  const d = new Date(from + 'T12:00:00Z'), day = d.getUTCDay();
  const add = /^\d{4}-\d\d-\d\d/.test(when) ? null : /tomorrow/i.test(when) ? 1 : /friday/i.test(when) ? ((5 - day + 7) % 7 || 7) : /next week/i.test(when) ? ((1 - day + 7) % 7 || 7) : 1;
  if (add === null) return String(when).slice(0, 10);
  d.setUTCDate(d.getUTCDate() + add); return d.toISOString().slice(0, 10);
}
export function nowLocal() { return new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date()); }

export const failed = f => { const v = String(f || '').trim().replace(/^["']+|["']+$/g, '').trim(); return v && !/^(none|no|false|null|n\/a)$/i.test(v) ? v : ''; };
export const FAIL = ' If you could not read the source (connector missing, timed out, or errored after calling WaitForMcpServers and retrying once), set "failed" to a one-line reason and return empty lists. Otherwise set "failed" to "".';

export const LEAN_READ_ONLY = 'This is a read-only data job: everything you need is below. Never create, change or send anything.';
export const READ_ONLY = 'This is a read-only data job: only read. Load connector tools with ToolSearch first (one batched call); if a connector\'s tools are missing, call WaitForMcpServers and search again. Never create, change or send anything.';
