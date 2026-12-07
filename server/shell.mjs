import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { VAULT, HOME } from './config.mjs';

export function splitShell(cmd) {
  cmd = String(cmd);
  const parts = [], subs = [], pending = [];
  let cur = '', q = null, op = '', writes = [], docs = [];
  const push = next => { if (cur.trim() || writes.length || docs.length) parts.push({ text: cur.trim(), op, writes, docs }); cur = ''; op = next; writes = []; docs = []; };
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i], n = cmd[i + 1];
    if (q === "'") { cur += c; if (c === "'") q = null; continue; }
    if (c === '\\') { cur += c + (n ?? ''); i++; continue; }
    if (c === '$' && n === '(') {
      const j = closeParen(cmd, i + 2);
      if (j < 0) return null;
      const inner = cmd.slice(i + 2, j);
      if (inner.startsWith('(')) { if (!/^\([\w\s+\-*/%$()#]*\)$/.test(inner)) return null; cur += '0'; }
      else { subs.push(inner); cur += '$HELM_SUB'; }
      i = j; continue;
    }
    if (c === '`') return null;
    if (q === '"') { cur += c; if (c === '"') q = null; continue; }
    if (c === "'" || c === '"') { q = c; cur += c; continue; }
    if ((c === '<' || c === '>') && n === '(') return null;
    if (c === '<' && n === '<') {
      if (cmd[i + 2] === '<') {
        const w = readWord(cmd, skipSpace(cmd, i + 3));
        if (!w || /`|\$\(/.test(w.raw)) return null;
        i = w.end - 1; continue;
      }
      const dash = cmd[i + 2] === '-';
      const w = readWord(cmd, skipSpace(cmd, i + (dash ? 3 : 2)));
      if (!w || !w.word) return null;
      const doc = { body: null, quoted: /['"\\]/.test(w.raw) };
      docs.push(doc); pending.push({ doc, delim: w.word, dash });
      i = w.end - 1; continue;
    }
    if (c === '>' || (c === '&' && n === '>')) {
      const m = cmd.slice(i).match(/^&?>>?\s*(&\d|\/dev\/null)(?=\s|$|[;&|)])/);
      if (m) { cur += m[0] + ' '; i += m[0].length - 1; continue; }
      const lead = cmd.slice(i).match(/^&?>>?\s*/)[0];
      const w = readWord(cmd, i + lead.length);
      if (!w || !w.word || /[$`*?]/.test(w.raw)) return null;
      cur = cur.replace(/(^|\s)\d$/, '$1');
      writes.push(w.word); i = w.end - 1; continue;
    }
    if (c === '|' && n === '&') return null;

    if (c === '&' && n !== '&') { push('&'); continue; }
    if (c === '\n' && pending.length) {
      let k = i + 1;
      for (const p of pending) {
        const lines = [];
        for (;;) {
          if (k > cmd.length) return null;
          let e = cmd.indexOf('\n', k); if (e < 0) e = cmd.length;
          const line = p.dash ? cmd.slice(k, e).replace(/^\t+/, '') : cmd.slice(k, e);
          k = e + 1;
          if (line === p.delim) break;
          lines.push(line);
        }
        p.doc.body = lines.join('\n');
        if (!p.doc.quoted && /`|\$\(/.test(p.doc.body)) return null;
      }
      pending.length = 0; i = k - 1;
      push(';'); continue;
    }
    if (c === ';' || c === '\n') { push(';'); continue; }
    if (c === '&' || (c === '|' && n === '|')) { push(c + c); i++; continue; }
    if (c === '|') { push('|'); continue; }
    cur += c;
  }
  if (q || pending.length) return null;
  push('');
  parts.subs = subs;
  return parts;
}

function closeParen(cmd, start) {
  let depth = 1, q = null;
  for (let k = start; k < cmd.length; k++) {
    const ch = cmd[k];
    if (q === "'") { if (ch === "'") q = null; continue; }
    if (ch === '\\') { k++; continue; }
    if (ch === '$' && cmd[k + 1] === '(') { k = closeParen(cmd, k + 2); if (k < 0) return -1; continue; }
    if (q === '"') { if (ch === '"') q = null; continue; }
    if (ch === "'" || ch === '"') { q = ch; continue; }
    if (ch === '(') depth++;
    if (ch === ')' && !--depth) return k;
  }
  return -1;
}
const skipSpace = (s, i) => { while (s[i] === ' ' || s[i] === '\t') i++; return i; };

function readWord(cmd, i) {
  let word = '', q = null, j = i;
  for (; j < cmd.length; j++) {
    const c = cmd[j];
    if (q) { if (c === q) q = null; else if (c === '\\' && q === '"' && /["\\$`]/.test(cmd[j + 1])) word += cmd[++j]; else word += c; continue; }
    if (c === "'" || c === '"') { q = c; continue; }
    if (c === '\\') { word += cmd[++j] ?? ''; continue; }
    if (/[\s;&|<>()]/.test(c)) break;
    word += c;
  }
  return q ? null : { word, raw: cmd.slice(i, j), end: j };
}

export function words(text) {
  const out = []; let w = null, q = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === q) q = null; else if (c === '\\' && q === '"' && /["\\$`]/.test(text[i + 1])) w += text[++i]; else w += c; continue; }
    if (c === "'" || c === '"') { q = c; w ??= ''; continue; }
    if (c === '\\') { w = (w ?? '') + (text[++i] ?? ''); continue; }
    if (/\s/.test(c)) { if (w != null) out.push(w); w = null; continue; }
    if (c === '#' && w == null) break;
    w = (w ?? '') + c;
  }
  if (w != null) out.push(w);

  return out.filter((x, k) => !/^(\d|&)?>>?(&\d|\/dev\/null)?$/.test(x) && !(x === '/dev/null' && /^(\d|&)?>>?$/.test(out[k - 1] || '')) && !/^&\d$/.test(x));
}

const KEYWORDS = new Set(['do', 'then', 'else', 'elif', 'if', 'while', 'until', '!', 'time', '{', '(']);
const SHELL_VAR = /^(PATH|HOME|CDPATH|ENV|BASH_ENV|BASH\w*|SHELL\w*|ZDOTDIR|FPATH|PS\d|PROMPT_COMMAND|TMPDIR|LD_\w+|DYLD_\w+|PYTHON(?!(HASHSEED|UNBUFFERED|IOENCODING|DONTWRITEBYTECODE)$)\w*|NODE_(?!ENV$)\w+|NPM_\w+|GIT_\w+|CURL_\w+|\w*_PROXY|\w*_proxy|PAGER|MANPAGER|EDITOR|VISUAL|PERL\w*|RUBY\w*|JAVA_TOOL_OPTIONS|_JAVA_OPTIONS|JDK_JAVA_OPTIONS|GEM_\w+|BUNDLE_\w+|PIP_\w+|UV_\w+|SSH_\w+|XDG_\w+|AWS_\w+|GOOGLE_APPLICATION_CREDENTIALS|CLOUDSDK_\w+|SSL_CERT_\w+|REQUESTS_CA_BUNDLE|NODE_EXTRA_CA_CERTS|OPENSSL_\w+|MallocStackLogging|DOTNET_\w+)$/;
export function normalize(ws) {
  ws = ws.slice();
  for (let i = 0; i < ws.length; i++) {
    if (/^\d?<$/.test(ws[i])) ws.splice(i--, 2);
    else if (/^\d?<[^<(]/.test(ws[i])) ws.splice(i--, 1);
  }
  while (ws.length) {
    if (KEYWORDS.has(ws[0])) { ws.shift(); continue; }
    if (/^[({]./.test(ws[0]) && ws[0] !== '{}') { ws[0] = ws[0].replace(/^[({]+/, ''); continue; }
    break;
  }
  while (ws.length && /[)}]$/.test(ws.at(-1)) && ws.at(-1) !== '{}') {
    const t = ws.at(-1).replace(/[)}]+$/, '');
    if (t) { ws[ws.length - 1] = t; break; }
    ws.pop();
  }
  if (!ws.length) return { noop: true };
  if (['done', 'fi'].includes(ws[0])) return ws.length === 1 ? { noop: true } : null;
  if (ws[0] === 'for') return /^\w+$/.test(ws[1] || '') && (ws.length === 2 || ws[2] === 'in') ? { noop: true, loop: ws.slice(3) } : null;
  let i = 0;
  while (i < ws.length && /^[A-Za-z_]\w*=/.test(ws[i])) i++;
  const names = ws.slice(0, i).map(w => w.split('=')[0]);
  if (names.some(v => SHELL_VAR.test(v))) return null;
  if (i === ws.length) return { noop: true };

  return { ws: ws.slice(i) };
}

const expand = p => String(p).replace(/^~(?=\/|$)/, HOME).replace(/^\$HOME(?=\/|$)/, HOME);
export const progName = w => path.basename(expand(w || ''));

const READ_PROGS = new Set(['ls', 'cat', 'head', 'tail', 'grep', 'egrep', 'fgrep', 'rg', 'find', 'wc', 'date', 'jq', 'sort', 'uniq',
  'cut', 'tr', 'awk', 'sed', 'pwd', 'echo', 'printf', 'basename', 'dirname', 'stat', 'file', 'diff', 'comm', 'column', 'nl',
  'tree', 'du', 'df', 'which', 'whoami', 'true', 'test', 'cd', 'bqro', 'proddb', 'git', 'python3', 'mdfind', 'plutil',

  'xargs', 'xxd', 'od', 'strings', 'base64', 'shasum', 'md5', 'cksum', 'realpath', 'readlink', 'mdls', 'sw_vers', 'uname',
  'hostname', 'id', 'ps', 'lsof', 'sleep', 'seq', 'paste', 'rev', 'tac', 'fold', 'fmt', 'join', 'iconv', 'launchctl', 'npm',
  'read', 'set', ':', 'false', '[', '[[', 'exit', 'continue', 'break', 'type', 'pdfinfo', 'textutil',
  'mkdir', 'tee', 'curl', 'sips', 'pdftotext', 'security']);
const WRITERS = new Set(['python3', 'mkdir', 'tee', 'curl', 'sips', 'pdftotext', 'textutil']);

export const isReadProg = base => READ_PROGS.has(base) && !WRITERS.has(base);
const GIT_READ = /^(status|log|diff|show|branch|blame|rev-parse|ls-files|shortlog|describe|remote|rev-list|cat-file|ls-tree|grep|fetch|pull|tag|stash|config|reflog|worktree)$/;

const EACH_OK = new Set(['ls', 'cat', 'head', 'tail', 'grep', 'egrep', 'fgrep', 'rg', 'wc', 'stat', 'du', 'basename', 'dirname',
  'echo', 'file', 'jq', 'shasum', 'md5', 'mdls', 'realpath', 'readlink']);
const eachOk = (ws, opts) => !ws.length || (EACH_OK.has(ws[0]) && readOnly(ws, opts));

const valueOf = (args, flags) => { const i = args.findIndex(a => flags.includes(a)); return i >= 0 ? args[i + 1] : null; };

export function readOnly(ws, opts = {}) {
  const canWrite = opts.canWrite || (() => false);
  if (!ws.length || /=/.test(ws[0])) return false;
  const p = progName(ws[0]), args = ws.slice(1);

  if (args.length === 1 && /^--(version|help)$/.test(args[0]) && !/^(sh|bash|zsh|env|xargs|sudo)$/.test(p)) return true;
  if (!READ_PROGS.has(p)) return false;

  if ((p === 'bqro' || p === 'proddb') && !['bqro', 'proddb', `${HOME}/bin/${p}`].includes(expand(ws[0]))) return false;
  if (p !== 'bqro' && p !== 'proddb' && ws[0].includes('/')) return false;
  switch (p) {
    case 'sed': {

      if (args.some(a => /(^|[;}\n])\s*[\d,$]*\s*[wWe](\s|$)/.test(a) || /s([^\\\n\w\s])(?:\\.|(?!\1).)*\1(?:\\.|(?!\1).)*\1[gpiImM\d]*[we]/.test(a))) return false;
      const k = args.findIndex(a => /^(-i|--in-place)/.test(a));
      if (k < 0) return true;

      const rest = args.filter((a, j) => !(j === k + 1 && a === '' && args[k] === '-i'));
      const pos = []; const script = !rest.some(a => a === '-e' || a === '-f');
      for (let j = 0; j < rest.length; j++) { if (/^-[ef]$/.test(rest[j])) { if (rest[j] === '-f') return false; j++; } else if (!rest[j].startsWith('-')) pos.push(rest[j]); }
      const targets = script ? pos.slice(1) : pos;
      return targets.length > 0 && targets.every(canWrite);
    }
    case 'find': {
      for (let i = 0; i < args.length; i++) {
        if (/^-(ok|okdir|delete|fprint|fprint0|fprintf|fls)$/.test(args[i])) return false;
        if (args[i] === '-exec' || args[i] === '-execdir') {
          const j = args.findIndex((x, k) => k > i && (x === ';' || x === '+'));
          if (j < 0 || !eachOk(args.slice(i + 1, j).filter(x => x !== '{}'), opts) || !args[i + 1]) return false;
          i = j;
        }
      }
      return true;
    }
    case 'xargs': {
      let i = 0, repl = null;
      while (i < args.length && args[i].startsWith('-')) {
        if (/^-[IJ]$/.test(args[i])) { repl = args[i + 1]; i += 2; }
        else if (/^-[nLPdEsRS]$|^--(max-args|max-lines|max-procs|delimiter|eof|replace)$/.test(args[i])) i += 2;
        else i++;
      }
      return eachOk(args.slice(i).filter(x => x !== repl && x !== '{}'), opts);
    }

    case 'awk': return !args.some(a => /system|getline|\bprintf?\b[^;}]*[>|]/.test(a));
    case 'sort': return !args.some(a => /^-o|^--output|^--compress-program/.test(a));
    case 'rg': return !args.some(a => /^--pre\b/.test(a));
    case 'uniq': return args.filter(a => !a.startsWith('-')).length <= 1;
    case 'tree': return !args.some(a => /^-[oR]$/.test(a));
    case 'file': return !args.includes('-C');
    case 'git': {
      let i = 0;
      while (args[i] === '-C' || args[i] === '--no-pager') i += args[i] === '--no-pager' ? 1 : 2;
      const sub = args[i], rest = args.slice(i + 1), pos = rest.filter(a => !a.startsWith('-'));
      if (!GIT_READ.test(sub || '')) return false;
      if (rest.some(a => /^--(output|ext-diff|upload-pack|exec)/.test(a))) return false;
      if (sub === 'branch' && rest.some(a => /^-[dDmMcCfu]|^--(delete|move|copy|force|set-upstream|unset-upstream)/.test(a))) return false;
      if (sub === 'remote' && pos.length && !['show', 'get-url'].includes(pos[0])) return false;
      if (sub === 'pull' && !rest.includes('--ff-only')) return false;
      if (sub === 'tag' && pos.length && !rest.some(a => /^-l$|^--list$|^--(contains|no-contains|points-at|merged|no-merged)\b/.test(a))) return false;
      if (sub === 'stash' && !['list', 'show'].includes(pos[0])) return false;
      if (sub === 'config' && !rest.some(a => /^--(get|get-all|get-regexp|list)$|^-l$/.test(a))) return false;
      if (sub === 'reflog' && pos.length && pos[0] !== 'show') return false;
      if (sub === 'worktree' && pos[0] !== 'list') return false;
      return true;
    }
    case 'python3': {
      if (args[0] === '-m' && args[1] === 'json.tool' && args.length <= 3) return true;

      let i = 0, flags = '';
      while (/^-[IPEsSBu]+$/.test(args[i] || '')) flags += args[i++];
      const safePath = /[IP]/.test(flags) || (!/E/.test(flags) && pySafeEnv());
      if (!safePath) return false;
      if (args[i] === '-c') return pyOk(args[i + 1], canWrite);
      if ((args[i] === '-' || args[i] === undefined) && opts.stdin != null) return pyOk(opts.stdin, canWrite);
      return false;
    }
    case 'security': {

      if (args[0] !== 'find-generic-password') return false;

      let item = null, account = null;
      for (let j = 1; j < args.length; j++) {
        if (args[j] === '-s') item = args[++j];
        else if (args[j] === '-a') account = args[++j];
        else if (args[j] !== '-w') return false;
      }
      return secretItems().has(item ?? account);
    }
    case 'date': return !args.some(a => /^-s|^--set/.test(a));
    case 'plutil': return !args.some(a => /^-(convert|insert|replace|remove|create)$/.test(a)) || valueOf(args, ['-o']) === '-';
    case 'mkdir': return args.filter(a => !a.startsWith('-')).every(canWrite) && !args.includes('-m');
    case 'tee': return args.filter(a => !a.startsWith('-')).every(canWrite);
    case 'curl': {

      const get = args.some(a => a === '--get' || /^-[^-]*G/.test(a));
      for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (get && /^(-d|--data|--data-ascii|--data-raw|--data-urlencode)$/.test(a)) {
          const v = args[++i] ?? '';
          if (a === '--data-urlencode' ? /^[^=]*@/.test(v) : a !== '--data-raw' && v.startsWith('@')) return false;
          continue;
        }
        if (/^--(data|form|json|upload-file|remote-name|remote-header-name|config|cookie-jar|trace|libcurl|create-dirs|stderr|etag-save|hsts|alt-svc|ftp-port|quote|mail-|netrc-file|unix-socket)/.test(a)) return false;
        if (/^-[^-]/.test(a) && /[dFTOKcJPQ]/.test(a.slice(1))) return false;
        if (/^-[^-]*[oXD]./.test(a) || /^-[^-]*[oXD].*[oXD]/.test(a)) return false;
        const out = /^-[^-]*[oD]$|^--(output|dump-header)$/.test(a) ? args[i + 1] : /^--(output|dump-header)=/.test(a) ? a.split('=')[1] : null;
        if (out != null && !(out === '-' || out === '/dev/null' || canWrite(out))) return false;
        const verb = /^-[^-]*X$|^--request$/.test(a) ? args[i + 1] : /^--request=/.test(a) ? a.split('=')[1] : null;
        if (verb != null && !/^(GET|HEAD)$/i.test(verb)) return false;
      }
      return true;
    }
    case 'sips': {
      if (args.some(a => /^(-j|--js)$/.test(a))) return false;
      const out = valueOf(args, ['--out', '-o']);
      if (out != null) return canWrite(out);
      return args.filter(a => a.startsWith('-')).every(a => /^(-g|--getProperty|-1|--oneLine)$/.test(a));
    }
    case 'pdftotext': {
      const pos = []; for (let i = 0; i < args.length; i++) { if (/^-(f|l|r|x|y|W|H|enc|eol|opw|upw)$/.test(args[i])) i++; else if (!args[i].startsWith('-') || args[i] === '-') pos.push(args[i]); }
      return pos.length >= 2 && (pos[1] === '-' || canWrite(pos[1]));
    }
    case 'textutil': return args.includes('-stdout') && !args.includes('-output');
    case 'xxd': { const pos = []; for (let i = 0; i < args.length; i++) { if (/^-(c|g|l|s|o|n|cols|len|seek|groupsize)$/.test(args[i])) i++; else if (!args[i].startsWith('-')) pos.push(args[i]); } return pos.length <= 1; }
    case 'base64': case 'iconv': { const out = valueOf(args, ['-o', '--output']); return out == null || canWrite(out); }
    case 'launchctl': return /^(list|print|print-disabled|blame|version|help)$/.test(args[0] || '');
    case 'npm': return /^(ls|list|view|info|outdated|root|prefix)$/.test(args[0] || '') || (args[0] === 'config' && /^(get|list)$/.test(args[1] || ''));
    case 'hostname': return args.every(a => a.startsWith('-'));
    default: return true;
  }
}

const SECRETS_INDEX = path.join(HOME, '.config', 'agent-secrets', 'INDEX.md');
let secretsCache = { key: null, items: new Set() };
export function secretItems() {
  let key = 0; try { key = fs.statSync(SECRETS_INDEX).mtimeMs; } catch {}
  if (key !== secretsCache.key) {
    let text = ''; try { text = fs.readFileSync(SECRETS_INDEX, 'utf8'); } catch {}

    const lines = text.split('\n').filter(l => l.includes('find-generic-password'));
    secretsCache = { key, items: new Set(lines.flatMap(l => [...l.matchAll(/(?:^|[\s`])-s ([\w.-]+)/g)].map(m => m[1]))) };
  }
  return secretsCache.items;
}

let pySafe = null;
export function pySafeEnv() {
  if (pySafe != null) return pySafe;
  if (process.env.PYTHONSAFEPATH !== '1') return false;
  try {
    const out = execFileSync('/bin/zsh', ['-lc', 'python3 -c "import sys; print(sys.flags.safe_path)"'], { cwd: HOME, timeout: 5000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    pySafe = out.trim().split('\n').pop() === 'True';
  } catch { pySafe = false; }
  return pySafe;
}

const PY_SAFE = new Set(['json', 'sys', 're', 'collections', 'datetime', 'time', 'math', 'statistics', 'itertools', 'functools',
  'operator', 'csv', 'textwrap', 'pprint', 'string', 'base64', 'binascii', 'hashlib', 'html', 'unicodedata', 'decimal',
  'fractions', 'zoneinfo', 'calendar', 'bisect', 'heapq', 'copy', 'dataclasses', 'typing', 'enum', 'difflib', 'glob',
  'fnmatch', 'struct', 'uuid', 'random', 'shlex', 'ipaddress', 'urllib.parse', 'xml.etree.ElementTree', 'PIL', 'PIL.Image']);

export function pyOk(code, canWrite = () => false) {
  if (typeof code !== 'string' || !code.trim()) return false;
  const c = code.replace(/\bsys\.(stdout|stderr)\.write\(/g, 'print(');
  if (/__|\b(exec|eval|compile|getattr|setattr|delattr|globals|locals|vars|breakpoint)\s*\(|\bsys\s*\.\s*(modules|path|meta_path|settrace|setprofile)\b|\.(show|write_text|write_bytes|unlink|rename|mkdir|rmdir|touch|chmod|truncate)\s*\(/.test(c)) return false;
  const literal = arg => {
    const a = String(arg || '').trim(), m = a.match(/^[rbu]?(['"])([^'"\\]*)\1$/);
    if (m) return m[2];
    if (!/^\w+$/.test(a)) return null;
    const sets = [...c.matchAll(new RegExp(`(^|[\\s;,(])${a}\\s*=(?!=)\\s*([^\\n;]*)`, 'g'))];
    return sets.length === 1 ? literal(sets[0][2]) : null;
  };
  const writable = arg => { const f = literal(arg); return f != null && f !== '' && canWrite(f); };
  let writes = false;
  for (const m of c.matchAll(/\.save\s*\(/g)) { const a = callArgs(c, m.index + m[0].length); if (!a || !writable(a[0])) return false; writes = true; }
  let bad = false;
  const rest = c.replace(/\bfrom[ \t]+([\w.]+)[ \t]+import[ \t]+(\([^)]*\)|[^\n;]*)/g, (_, mod) => { if (!PY_SAFE.has(mod)) bad = true; return ''; });
  for (const m of rest.matchAll(/\bimport[ \t]+([^\n;]+)/g))
    for (const part of m[1].split(',')) if (!PY_SAFE.has(part.trim().split(/\s+/)[0])) bad = true;
  if (bad) return false;
  if (/\bopen\b(?!\s*\()/.test(c)) return false;

  for (const m of c.matchAll(/\bopen\s*\(/g)) {
    const a = callArgs(c, m.index + m[0].length);
    if (!a) return false;
    for (const [k, arg] of a.entries()) {
      if (k === 0) continue;
      const kw = arg.match(/^\s*(\w+)\s*=\s*([\s\S]*)$/);
      const name = kw ? kw[1] : k === 1 ? 'mode' : 'buffering', val = (kw ? kw[2] : arg).trim();
      if (name === 'mode' && !/^(['"])r[bt]?\1$/.test(val)) { if (!/^(['"])[wax]\+?[bt]?\1$/.test(val) || !writable(a[0])) return false; writes = true; }
      if (!['mode', 'buffering', 'encoding', 'errors', 'newline'].includes(name)) return false;
    }
  }
  if (/\.(write|writelines)\s*\(/.test(c) && !writes) return false;
  return true;
}

export function callArgs(s, i) {
  const out = []; let cur = '', depth = 0, q = null;
  for (; i < s.length; i++) {
    const ch = s[i];
    if (q) { cur += ch; if (ch === '\\') cur += s[++i] ?? ''; else if (ch === q) q = null; continue; }
    if (ch === "'" || ch === '"') { q = ch; cur += ch; continue; }
    if ('([{'.includes(ch)) depth++;
    if (')]}'.includes(ch)) { if (!depth) { if (cur.trim()) out.push(cur); return out; } depth--; }
    if (ch === ',' && !depth) { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  return null;
}

export function ruleMatcher(rules) {
  const pats = [];
  for (const r of rules || []) {
    const m = String(r).match(/^Bash\((.+)\)$/s); if (!m) continue;
    const body = m[1], prefix = body.endsWith(':*') ? body.slice(0, -2) : body.endsWith(' *') ? body.slice(0, -2) : null;
    pats.push(prefix != null ? { prefix: expand(prefix) } : { exact: expand(body) });
  }
  return text => {
    const t = expand(text.trim());
    return pats.some(p => p.exact != null ? t === p.exact : t === p.prefix || t.startsWith(p.prefix + ' '));
  };
}

const short = p => {
  const f = expand(p);
  if (f === VAULT) return 'the vault';
  if (f.startsWith(VAULT + '/')) return 'vault/' + f.slice(VAULT.length + 1);
  return f.startsWith(HOME + '/') ? '~/' + f.slice(HOME.length + 1) : p;
};
const clip = (s, n = 60) => s.length > n ? s.slice(0, n - 1) + '…' : s;
const quote = s => `“${clip(s)}”`;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const files = xs => xs.length ? xs.slice(0, 3).map(short).join(', ') + (xs.length > 3 ? ` and ${xs.length - 3} more` : '') : '';

const VALUED = { grep: /^-[efmABCd]$|^--(include|exclude|exclude-dir)$/, rg: /^-[egtTmABCM]$|^--(glob|type|max-count)$/, head: /^-n$/, tail: /^-n$/, sort: /^-[kt]$/, cut: /^-[dfc]$/ };
function positional(p, args) {
  const out = []; let skip = false, done = false;
  for (const a of args) {
    if (skip) { skip = false; continue; }
    if (!done && a === '--') { done = true; continue; }
    if (!done && a.startsWith('-') && a !== '-') { if (VALUED[p]?.test(a)) skip = true; continue; }
    out.push(a);
  }
  return out;
}
const num = (args, def) => { const i = args.findIndex(a => a === '-n'); const v = i >= 0 ? args[i + 1] : (args.find(a => /^-\d+$/.test(a)) || '').slice(1) || (args.find(a => /^-n\d+$/.test(a)) || '').slice(2); return v || def; };

function describeOne(ws, piped) {
  const p = progName(ws[0]), args = ws.slice(1), pos = positional(p, args), flags = args.filter(a => a.startsWith('-')).join(' ');
  switch (p) {
    case 'grep': case 'egrep': case 'fgrep': case 'rg': {
      const e = args.indexOf('-e'), pat = e >= 0 ? args[e + 1] : pos[0], where = e >= 0 ? pos : pos.slice(1);
      const how = /l/.test(flags.replace(/--\S+/g, '')) ? ', listing the files that match' : /c/.test(flags.replace(/--\S+/g, '')) ? ', counting matches' : /o/.test(flags.replace(/--\S+/g, '')) ? ', keeping just the matching text' : '';
      return `search ${where.length ? files(where) : piped ? 'that' : 'the current folder'} for ${quote(pat || '')}${how}`;
    }
    case 'head': return `keep the first ${plural(num(args, 10), 'line')}`;
    case 'tail': return `keep the last ${plural(num(args, 10), 'line')}`;
    case 'sort': return /-\w*r/.test(flags) && /-\w*n/.test(flags) ? 'sort by number, highest first' : 'sort';
    case 'uniq': return /-\w*c/.test(flags) ? 'count repeats' : 'drop repeats';
    case 'wc': return /-\w*l/.test(flags) ? 'count lines' : 'count words';
    case 'cat': return pos.length ? `read ${files(pos)}` : 'pass it on';
    case 'ls': return `list ${pos.length ? files(pos) : 'the current folder'}`;
    case 'find': {
      const n = args.indexOf('-name') >= 0 ? args[args.indexOf('-name') + 1] : args.indexOf('-iname') >= 0 ? args[args.indexOf('-iname') + 1] : null;
      const dirs = args.slice(0, args.findIndex(a => a.startsWith('-')) >= 0 ? args.findIndex(a => a.startsWith('-')) : args.length);
      return `find files${n ? ` named ${quote(n)}` : ''} in ${dirs.length ? files(dirs) : 'the current folder'}${args.includes('-delete') ? ' and delete them' : args.some(a => /^-(exec|execdir|ok)$/.test(a)) ? ' and run a command on each' : ''}`;
    }
    case 'sed': if (args.some(a => /^(-i|--in-place)/.test(a))) return `edit ${files(pos.filter(Boolean).slice(1))} in place`; { const r = (pos[0] || '').match(/^(\d+)(?:,(\d+|\$))?p$/); return r ? `read lines ${r[1]}${r[2] ? '–' + r[2] : ''}${pos[1] ? ' of ' + short(pos[1]) : ''}` : `pick lines${pos[1] ? ' from ' + short(pos[1]) : ''}`; }
    case 'jq': return `pick fields from the JSON${pos[1] ? ' in ' + short(pos[1]) : ''}`;
    case 'awk': case 'cut': return 'pick columns';
    case 'tr': return 'change characters';
    case 'date': return 'check the date';
    case 'echo': case 'printf': return `print ${quote(pos.join(' '))}`;
    case 'pwd': return 'show the current folder';
    case 'git': {
      const c = args.indexOf('-C'), dir = c >= 0 ? args[c + 1] : null, sub = args.find((a, i) => !a.startsWith('-') && (c < 0 || (i !== c + 1)));
      return `git ${sub || ''}${dir ? ' in ' + short(dir) : ''}`;
    }
    case 'bqro': return 'run a read-only BigQuery query';
    case 'proddb': return 'run a read-only query on the prod database';
    case 'python3': case 'python': case 'node': {
      if (args[0] === '-m' && args[1] === 'json.tool') return 'pretty-print JSON';
      if (args.find(a => !/^-[IPEsSBu]+$/.test(a)) === '-c' || args[0] === '-e' || pos[0] === '-' || !pos.length) return `run inline ${p === 'node' ? 'JavaScript' : 'Python'} code`;
      return pos[0] ? `run the script ${short(pos[0])}${pos.length > 1 ? ' with ' + quote(pos.slice(1).join(' ')) : ''}` : `run ${p}`;
    }
    case 'curl': return `fetch ${clip(pos.find(a => /^https?:/.test(a)) || pos[0] || 'a URL')}`;
    case 'cd': return `go to ${short(pos[0] || '~')}`;
    case 'mkdir': return `make the folder ${files(pos)}`;
    case 'cp': return `copy ${files(pos.slice(0, -1))} to ${short(pos[pos.length - 1] || '')}`;
    case 'mv': return `move ${files(pos.slice(0, -1))} to ${short(pos[pos.length - 1] || '')}`;
    case 'rm': return `delete ${files(pos)}`;
    case 'touch': return `create ${files(pos)}`;
    case 'open': return `open ${files(pos)}`;
    case 'xargs': { const i = args.findIndex(a => !a.startsWith('-')); return i >= 0 ? describeOne(args.slice(i), true).replace('the current folder', 'those files') : 'pass it on'; }
    case 'mdls': return `read the file details of ${files(pos)}`;
    case 'sips': return args.some(a => /^(-g|--getProperty)$/.test(a)) ? `read image details of ${files(pos)}` : `resize or crop ${files(pos)}`;
    case 'pdftotext': return `read the text of ${files(pos.slice(0, 1))}`;
    case 'security': return `read the ${quote(valueOf(args, ['-s']) || valueOf(args, ['-a']) || '?')} key from the Keychain`;
    case ':': case 'true': return 'do nothing';
    default: return `run \`${clip(ws.join(' '), 80)}\``;
  }
}

export function describe(cmd) {
  const parts = splitShell(cmd);
  if (!parts || !parts.length) return null;
  const chunks = [];
  for (const pt of parts) {
    const n = normalize(words(pt.text));
    let d = n?.loop ? `for each of ${clip(n.loop.join(', '))}:` : n?.ws ? describeOne(n.ws, pt.op === '|' && chunks.length) : null;
    if (pt.writes.length) d = (d && d !== 'do nothing' ? d + ', saving to ' : 'empty ') + files(pt.writes);
    if (!d) continue;
    if (pt.op === '|' && chunks.length) chunks[chunks.length - 1] += ', then ' + d;
    else chunks.push(d);
  }
  const s = chunks.join('; then ').replace(/:; then /g, ': ').replace(/\$HELM_SUB/g, '(…)');
  return s ? s[0].toUpperCase() + s.slice(1) + '.' : null;
}
