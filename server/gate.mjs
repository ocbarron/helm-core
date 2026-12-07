import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { VAULT, ROOT, HOME, PROJECTS, WORKSPACE } from './config.mjs';
const OWNER_EMAIL = EMAIL;
import { splitShell, words, normalize, readOnly, ruleMatcher, describe, isReadProg, callArgs } from './shell.mjs';
import { ME, HE, HIMSELF, EMAIL, rig } from './rig.mjs';

const ALWAYS_OK = new Set([
  'Read', 'Glob', 'Grep', 'LS', 'WebSearch', 'WebFetch', 'ToolSearch', 'TodoWrite', 'Task', 'Agent',
  'Skill', 'NotebookRead', 'WaitForMcpServers', 'BashOutput', 'TaskOutput', 'ListAgents', 'TaskGet', 'TaskList', 'TaskCreate', 'TaskUpdate', 'ListMcpResourcesTool', 'ReadMcpResourceTool', 'StructuredOutput',
]);

const SEND = /^(send_message|send_email|send|reply|reply_all|forward|slack_send_message|slack_schedule_message|post_message|schedule_message)$/i;
const DESTRUCT = /(^|_|-)(delete|trash|remove|archive|purge|destroy|spam|executeDestructive)(_|-|$)|^delete|^trash|executeDestructive/i;
const DRAFT = /(^|_)(create_draft|update_draft|slack_send_message_draft|draft)(_|$)/i;
const READ = /^(slack_(read|search|get|list)|get|list|search|find|read|fetch|query|view|retrieve|discover|lookup|describe|analyze|export|show|count|aggregate|user-info|user_info|atlassianUserInfo|getAccessible|suggest_time|tool_guidance|download|read_me|search_|get_|list_|find-|get-|fetch-|view-|search-|query_|executeRead|extract_images)|_(get|list|search)(-\w+)?$/i;

const BASH_BAD = /(\brm\b|\bmv\b|\bcurl\b.*-X\s*(POST|PUT|DELETE|PATCH)|\bsecurity\b|\bkill\b|\bsudo\b|\bchmod\b|\bgit (push|commit|reset|checkout)\b)/;

const CC_FILES = ['settings.json', 'settings.local.json'].map(f => path.join(HOME, '.claude', f));
let ccCache = { key: '', rules: [], match: () => false };
export function claudeCodeRules() {
  const key = CC_FILES.map(f => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } }).join();
  if (key !== ccCache.key) {
    const rules = CC_FILES.flatMap(f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')).permissions?.allow || []; } catch { return []; } }).filter(r => /^Bash\(/.test(r));
    ccCache = { key, rules, match: ruleMatcher(rules) };
  }
  return ccCache;
}

const INTERP = /^(python3?|node|ruby|perl|bun|deno|uv|npx|php)$/;

function segOk(part, grants, canWrite = () => false) {
  if (!part.writes.every(canWrite)) return false;
  const n = normalize(words(part.text));
  if (!n) return false;
  if (n.noop) return true;
  if (readOnly(n.ws, { canWrite, stdin: part.docs.length === 1 ? part.docs[0].body : null })) return true;
  if (BASH_BAD.test(part.text) || part.docs.length) return false;
  if (claudeCodeRules().match(part.text)) return true;
  const k = grantKey(n.ws);
  return !!k && (grants || []).some(g => g.kind === 'bash' && expandHome(g.prog) === k.prog && (g.script || null) === k.script);
}

const SCRATCH = [...new Set(['/tmp', '/private/tmp', fs.realpathSync(os.tmpdir()), WORKSPACE])].map(d => d + path.sep);
function scratch(f) {
  if (f === path.join(WORKSPACE, 'CLAUDE.md')) return false;
  const hit = SCRATCH.find(d => f.startsWith(d));
  return !!hit && !f.slice(hit.length).split(path.sep).some(s => s.startsWith('.'));
}

function bashOk(cmd, grants, auto = false, start = null) {
  const parts = splitShell(cmd);
  if (!parts || !parts.length || !parts.subs.every(s => bashOk(s, grants, auto, start))) return false;

  let cwds = [start], depth = 0, listStart = cwds;
  return parts.every((p, k) => {
    if (!depth && (k === 0 || p.op === ';' || p.op === '&')) listStart = cwds;

    const opens = (p.text.match(/^[({\s]+/)?.[0].match(/[({]/g) || []).length;
    depth += opens;
    const under = ok => f => {
      const e = expandHome(f);
      return path.isAbsolute(e) ? ok(path.resolve(e)) : cwds.every(c => c && ok(path.resolve(c, e)));
    };
    const canWrite = under(f => scratch(f) || (auto && autoFile(f)));
    if (!segOk(p, grants, canWrite) && !(auto && autoPart(p, { canWrite, canDelete: under(scratch), before: parts.slice(0, k), cwds, all: parts }))) return false;
    const ws = normalize(words(p.text))?.ws;
    if (ws?.[0] === 'cd') {
      const to = c => !ws[1] ? HOME : /[$`*]/.test(ws[1]) || ws[1] === '-' ? null : path.isAbsolute(expandHome(ws[1])) ? path.resolve(expandHome(ws[1])) : c ? path.resolve(c, ws[1]) : null;
      const moved = cwds.map(to);
      const made = d => parts.slice(0, k).some(q => { const w = normalize(words(q.text))?.ws; return w?.[0] === 'mkdir' && w.includes('-p') && w.slice(1).some(a => path.resolve(expandHome(a)) === d); });
      const sure = parts[k + 1]?.op === '&&' || (parts[k + 1]?.op === ';' && moved.every(d => d && (isDir(d) || made(d))));
      cwds = !depth && sure ? moved : [...cwds, ...moved];
    }
    depth = Math.max(0, depth - (p.text.match(/[)}\s]+$/)?.[0].match(/[)}]/g) || []).length);
    if (!depth && parts[k + 1]?.op === '&') cwds = [...new Set([...listStart, ...cwds])];
    return true;
  });
}
const isDir = d => { try { return fs.statSync(d).isDirectory(); } catch { return false; } };

const ASK_PROG = /^(sudo|su|doas|ssh|scp|sftp|rsync|osascript|launchctl|defaults|crontab|dd|chown|chmod|chflags|xattr|kill|pkill|killall|shutdown|reboot|halt|diskutil|hdiutil|networksetup|systemsetup|scutil|pmset|csrutil|spctl|tccutil|eval|exec|source|\.|wget|nc|ncat|telnet|ftp|mail|sendmail|gem|cargo|go|npx|bunx|pnpm|yarn|uvx|php|docker|kubectl|helm|terraform|stripe|twilio|sf|trash|srm|shred|truncate|ln|install|mount|umount|xargs|env)$/;

const CLOUD = /^(gcloud|firebase|vercel|wrangler|supabase|heroku|fly|flyctl|aws|az|gsutil|bq)$/;
const CLOUD_WRITE = /^(create|delete|deploy|update|set|unset|add|remove|rm|destroy|apply|run|exec|ssh|scp|cp|mv|push|publish|enable|disable|start|stop|restart|import|export|rollback|promote|login|logout|auth|activate|reset|cancel|patch|put|post|send|invoke|call|mk|rb|query)$/;

const CODE_RISK = new RegExp([
  String.raw`\b(requests|httpx|session|client|aiohttp|axios|got|s)\s*\.\s*(post|put|patch|delete)\s*\(`,
  String.raw`method\s*[=:]\s*['"\`]?(POST|PUT|PATCH|DELETE)`,
  String.raw`\b(Request|urlopen)\s*\([^)]*\bdata\s*=`,
  String.raw`smtplib|imaplib|ftplib|paramiko|\bsocket\s*\.\s*socket|ctypes|\bpty\b|nodemailer`,
  String.raw`\bos\s*\.\s*(remove|unlink|rmdir|removedirs|kill|chmod|chown|fork)\b|shutil\s*\.\s*(rmtree|move)|\.(unlink|rmdir)\s*\(|\bfs\s*\.\s*(rm|rmSync|unlink\w*|rmdir\w*)\b`,

  String.raw`['"\`](rm|rmdir|sudo|osascript|launchctl|ssh|scp|rsync|kill|pkill|killall|defaults|crontab|chmod|chown|dd|mv|trash|shred)(\s[^'"\`]*)?['"\`]`,
  String.raw`git['"\`,\s]+(push|reset|clean|rebase)|\bgit (push|reset|clean|rebase)\b`,
  String.raw`(delete|add|set|dump|export|import)-(generic|internet)-password|dump-keychain|unlock-keychain|set-keychain`,
].join('|'));
const RISKY_ARG = /^(rm|rmdir|unlink|sudo|osascript|launchctl|ssh|scp|rsync|kill|pkill|killall|defaults|crontab|chmod|chown|dd|mv|trash|shred|push|reset|clean|rebase|security|curl|wget|sh|bash|zsh|open|npx|pip3?|brew|npm)$/;
const INTERP_AUTO = /^(python3?|node|ruby|perl)$/;
const SHELLS = /^(sh|bash|zsh|fish)$/;

const KNOWN_HOSTS = /(^|\.)(twilio\.com|sentry\.io|stripe\.com|esper\.cloud|atlassian\.net|atlassian\.com|googleapis\.com|google\.com|github\.com|githubusercontent\.com|linear\.app|asana\.com|sendgrid\.com|hubapi\.com|hubspot\.com|slack\.com|todoist\.com|company\.us|localhost|127\.0\.0\.1)$/i;
const SECRET_READ = /find-generic-password|\bkeyring\b/;
const hostsIn = text => [...String(text).matchAll(/https?:\/\/([^/\s'"`:?#)$]+)/gi)].map(m => m[1]);

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const END = `(?=/|$|[\\s"'\`;)])`;
const PROTECTED = new RegExp([esc(ROOT) + `(?!/workspace${END})`, esc(ROOT.replace(HOME, '~')), ...rig.protect.flatMap(p => [esc(p), esc(p.replace(/^~(?=\/)/, HOME)) + END]), `/\\.(claude|ssh|config|gnupg|aws)${END}`, `/_system${END}`, `/(backups?|archives?)${END}`,
  '/Library/LaunchAgents', `\\.(zshrc|zprofile|zshenv|bashrc|bash_profile|profile|gitconfig)${END}`].join('|'));

const protectedDir = c => !!c && PROTECTED.test(c + '/') && !(c === WORKSPACE || c.startsWith(WORKSPACE + path.sep));
const protectedText = t => PROTECTED.test(String(t).split(WORKSPACE).join('<ws>'));

function autoPart(part, { canWrite, canDelete, before, cwds, all }) {
  if (!part.writes.every(canWrite) || cwds.some(protectedDir)) return false;
  const n = normalize(words(part.text));
  if (!n || n.noop) return !!n;

  const vars = shellVars(before, all.subs);
  const ws = n.ws.slice();

  while (ws[0] === 'nohup' || ws[0] === 'time' || (ws[0] === 'caffeinate' && /^-\w+$/.test(ws[1] || '') && ws.splice(1, 1))) ws.shift();
  if (!ws.length) return true;
  if (/^\$/.test(ws[0]) && !/^\$HOME(\/|$)/.test(ws[0])) { ws[0] = resolveVar(ws[0], vars); if (ws[0] == null) return false; }
  const prog = path.basename(expandHome(ws[0])), args = ws.slice(1);
  const pos = args.filter(a => !a.startsWith('-'));
  if (protectedText(part.text) || part.docs.some(d => protectedText(d.body))) return false;

  const secretsOk = extra => !SECRET_READ.test(all.map(p => p.text + p.docs.map(d => d.body).join('\n')).join('\n') + extra)
    || [...hostsIn(all.map(p => p.text + p.docs.map(d => d.body).join('\n')).join('\n')), ...hostsIn(extra)].every(h => KNOWN_HOSTS.test(h));
  if (!secretsOk('')) return false;
  if (CLOUD.test(prog)) return !args.some(a => CLOUD_WRITE.test(a));
  switch (prog) {
    case 'rm': case 'rmdir': case 'unlink': return pos.length > 0 && pos.every(canDelete);
    case 'mv': return pos.length > 1 && pos.every(canWrite);
    case 'cp': case 'touch': return pos.length > 0 && (prog === 'cp' ? canWrite(pos.at(-1)) : pos.every(canWrite));
    case 'mkdir': return !args.some(a => /^-m|^--mode/.test(a));
    case 'git': return gitAuto(args, canWrite);
    case 'gh': return ghAuto(args, canWrite);
    case 'security': return false;

    case 'chmod': {
      const flags = args.filter(a => a.startsWith('-')), [mode, ...files] = pos;
      return flags.every(f => /^-[Rv]+$/.test(f)) && files.length > 0 && files.every(canWrite)
        && (/^0?[0-7]{3}$/.test(mode || '') || /^([ugoa]*[+=-][rwxX]*)(,[ugoa]*[+=-][rwxX]*)*$/.test(mode || ''));
    }

    case 'open': return !args.some(a => /^-[abeEtFWnRg]/.test(a)) && pos.length > 0;
    case 'pip': case 'pip3': return /^(list|show|freeze|check|search|index)$/.test(pos[0] || '');
    case 'brew': return /^(list|ls|info|search|deps|outdated|config|doctor|--prefix|--version)$/.test(args[0] || '');
    case 'npm': return /^(ls|list|view|info|outdated|run|run-script|test|start|config|prefix|root|--version|-v)$/.test(pos[0] || '') && !(pos[0] === 'config' && /^(set|delete|edit)$/.test(pos[1] || ''));
    case 'uv': return /^(run|pip)$/.test(pos[0] || '') && (pos[0] !== 'pip' || /^(list|show|freeze)$/.test(pos[1] || ''));
    case 'adb': {
      const a = args[0] === '-s' ? args.slice(2) : args, sub = a[0], sh = a.slice(1).join(' ');
      return /^(devices|version|get-state|get-serialno|get-devpath)$/.test(sub || '') || (sub === 'logcat' && a.includes('-d'))
        || (sub === 'shell' && /^(getprop|dumpsys|pm (list|path)|settings get|cat|ls|ps|df|uname|wm size|wm density)\b/.test(sh) && !/[;&|>`$]/.test(sh));
    }
  }

  if (SHELLS.test(prog)) {
    const c = args.findIndex(a => /^-\w*c\w*$/.test(a));
    return c >= 0 && args[c + 1] != null && args.slice(0, c).every(a => /^-\w+$/.test(a)) && bashOk(args[c + 1], [], true, cwds.length === 1 ? cwds[0] : null);
  }
  if (prog === 'node' && args.length === 2 && /^(--check|-c)$/.test(args[0])) return true;
  if (INTERP_AUTO.test(prog) || /python/.test(prog)) {
    const got = codeOf(prog, args, part, before, cwds);
    if (!got || protectedText(got.code)) return false;

    const runs = /subprocess|child_process|os\s*\.\s*(system|popen)|Popen|execSync|execFile|\bspawn|\bexec\s*\(/.test(got.code);
    const argv = got.argv.map(a => resolveVar(a, vars));

    const passesArgv = /\[[^\]\n]*\b(sys\.argv|process\.argv|ARGV|@ARGV)\b|\b(run|call|check_output|check_call|Popen|system|popen|spawn\w*|exec\w*)\s*\([^)\n]*\b(sys\.argv|process\.argv|ARGV)\b/.test(got.code);
    if (runs && (argv.some(a => a == null ? passesArgv : RISKY_ARG.test(path.basename(expandHome(a)))) || /['"`](push|reset|clean|rebase|--force|-X|POST|PUT|DELETE|PATCH)['"`]/.test(got.code))) return false;
    return !CODE_RISK.test(got.code) && secretsOk(got.code);
  }

  if (/\//.test(ws[0])) {
    const rel = !path.isAbsolute(expandHome(ws[0]));
    const dirs = [...new Set(cwds)];
    const file = rel ? (dirs.length === 1 && dirs[0] ? path.resolve(dirs[0], ws[0]) : null) : path.resolve(expandHome(ws[0]));
    if (!file) return false;
    if (canWrite(file) || autoFile(file) || writableLocal(file)) return scriptOk(file, args, part, before, cwds, all, secretsOk);
  }
  if (ASK_PROG.test(prog) || INTERP.test(prog)) return false;

  if (prog === 'curl') return false;
  if (/^(sed|tee|sort|find|awk|sips|plutil|date|mkdir|base64|iconv|textutil|pdftotext|tree)$/.test(prog)) return false;
  return true;
}

let scriptDepth = 0;
function scriptOk(file, args, part, before, cwds, all, secretsOk) {
  const got = codeOf('script', [file, ...args], part, before, cwds);
  if (!got || protectedText(got.code) || scriptDepth > 3) return false;
  const bang = (got.code.match(/^#!\s*(\S+)(?:\s+(\S+))?/) || []);
  const runner = path.basename(bang[1] === '/usr/bin/env' ? bang[2] || '' : bang[1] || '') || (/\.py$/.test(file) ? 'python3' : /\.m?js$/.test(file) ? 'node' : 'sh');
  scriptDepth++;
  try {
    if (SHELLS.test(runner)) return bashOk(got.code, [], true, path.dirname(file)) && secretsOk(got.code);
    if (INTERP_AUTO.test(runner) || /python/.test(runner)) {
      const runs = /subprocess|child_process|os\s*\.\s*(system|popen)|Popen|execSync|execFile|\bspawn|\bexec\s*\(/.test(got.code);
      if (runs && /['"`](push|reset|clean|rebase|--force|-X|POST|PUT|DELETE|PATCH)['"`]/.test(got.code)) return false;
      return !CODE_RISK.test(got.code) && secretsOk(got.code);
    }
    return false;
  } finally { scriptDepth--; }
}

function codeOf(prog, args, part, before, cwds = [null]) {
  let i = 0;
  while (/^-[IPEsSBuW]+$/.test(args[i] || '') && !/^-[ce]$/.test(args[i])) i++;
  const has = (code, argv) => code == null ? null : { code, argv };
  if (/^-[ce]$|^--eval$/.test(args[i] || '')) return has(args[i + 1], args.slice(i + 2));
  if (args[i] === '-' || args[i] === undefined) return has(part.docs.length === 1 ? part.docs[0].body : null, args.slice(i + 1));
  if (args[i].startsWith('-')) return null;

  const rel = !path.isAbsolute(expandHome(args[i]));
  const dirs = [...new Set(cwds)];
  if (rel && (dirs.length !== 1 || !dirs[0])) return null;
  const file = path.resolve(rel ? dirs[0] : '/', expandHome(args[i])), argv = args.slice(i + 1);
  const written = before.filter(p => p.docs.length === 1 && p.writes.some(w => path.resolve(expandHome(w)) === file)).at(-1);
  if (written) return has(written.docs[0].body, argv);
  try { const st = fs.statSync(file); return st.size < 500_000 ? has(fs.readFileSync(file, 'utf8'), argv) : null; } catch { return null; }
}

function shellVars(before, subs = []) {
  const vars = new Map();
  let seen = 0;
  for (const p of before) {
    let ws = words(p.text);
    if (ws[0] === 'export') ws = ws.slice(1);
    const assigns = ws.length && ws.every(w => /^[A-Za-z_]\w*=/.test(w));
    if (assigns) for (const w of ws) {
      const [name, ...v] = w.split('='), raw = v.join('=');
      const val = raw === '$HELM_SUB' ? progFromSub(subs[seen]) : /[$`]/.test(raw) ? null : raw;
      seen += (w.match(/\$HELM_SUB/g) || []).length;
      vars.set(name, vars.has(name) && vars.get(name) !== val ? null : val);
    }
    else seen += (p.text.match(/\$HELM_SUB/g) || []).length;
  }
  return vars;
}

function progFromSub(sub) {
  if (sub == null) return null;
  const parts = splitShell(sub);
  if (!parts || parts.subs.length || parts.length > 2 || parts.some(p => p.writes.length || p.docs.length)) return null;
  if (parts[1] && !(parts[1].op === '|' && /^head(\s+-n\s*1|\s+-1)?$/.test(parts[1].text.trim()))) return null;
  const ws = words(parts[0].text).filter(w => !/^2>/.test(w));
  const [prog, ...args] = ws[0] === 'command' && ws[1] === '-v' ? ['which', ...ws.slice(2)] : ws;
  const names = args.filter(a => !/^-\w+$/.test(a));
  if (!/^(ls|which)$/.test(prog) || !names.length || names.some(a => /[$`]/.test(a))) return null;
  const base = [...new Set(names.map(a => path.basename(a)))];
  return base.length === 1 && !/[*?[]/.test(base[0]) && (prog === 'ls' ? names.every(a => a.includes('/')) : true) ? base[0] : null;
}

function resolveVar(word, vars) {
  if (!/\$/.test(word)) return word;
  if (/^\$HOME(\/|$)/.test(word) && !/\$/.test(word.slice(5))) return word;
  const m = String(word).match(/^\$(?:\{(\w+)\}|(\w+))([^$`]*)$/);
  const val = m && vars.get(m[1] || m[2]);
  return val == null ? null : val + m[3];
}

const GIT_AUTO = /^(clone|checkout|switch|add|commit|stash|pull|fetch|merge|branch|tag|worktree|restore|apply|cherry-pick|init|sparse-checkout|submodule)$/;
function gitAuto(args, canWrite) {
  let i = 0, dir = '.';
  while (/^(-C|--no-pager|-c)$/.test(args[i] || '')) { if (args[i] === '-C') dir = args[i + 1]; i += args[i] === '--no-pager' ? 1 : 2; }
  if (args.slice(0, i).includes('-c')) return false;
  const sub = args[i], rest = args.slice(i + 1), pos = rest.filter(a => !a.startsWith('-'));
  if (!GIT_AUTO.test(sub || '') || rest.some(a => /^--(exec|upload-pack|receive-pack|template|config)\b|^-[uf]$|^--force/.test(a))) return false;
  if (sub === 'clone') { const dest = pos[1]; return dest ? canWrite(path.join(expandHome(dest), 'x')) : canWrite('x'); }
  if (sub === 'branch' && rest.some(a => /^-[dD]$|^--delete/.test(a))) return false;
  if (sub === 'tag' && rest.some(a => /^-d$|^--delete/.test(a))) return false;
  if (sub === 'stash' && /^(drop|clear)$/.test(pos[0] || '')) return false;
  if (sub === 'commit' && rest.includes('--amend')) return false;
  if ((sub === 'checkout' || sub === 'restore') && (rest.includes('--') || pos.includes('.'))) return false;
  const repo = path.join(expandHome(dir), 'x');
  return canWrite(repo) && !(path.isAbsolute(expandHome(dir)) && path.resolve(expandHome(dir)).startsWith(VAULT));
}

function ghAuto(args, canWrite) {
  const [noun, verb] = args, pos = args.filter(a => !a.startsWith('-'));
  if (noun === 'api') return !args.some((a, k) => /^(-f|-F|--field|--raw-field|--input)$/.test(a) || (/^(-X|--method)$/.test(a) && !/^GET$/i.test(args[k + 1] || '')) || /^--method=(?!GET)/i.test(a));
  if (noun === 'repo' && verb === 'clone') { const dest = pos[3]; return dest ? canWrite(path.join(expandHome(dest), 'x')) : canWrite('x'); }
  if (noun === 'search') return true;
  if (noun === 'auth' && verb === 'status') return true;
  return /^(list|view|status|diff|checks)$/.test(verb || '');
}
const expandHome = p => String(p || '').replace(/^~(?=\/|$)/, HOME).replace(/^\$HOME(?=\/|$)/, HOME);

function grantKey(ws) {
  if (!ws.length || /=/.test(ws[0])) return null;
  const prog = expandHome(ws[0]), base = path.basename(prog);
  if (NO_GRANT_PROG.test(base) || isReadProg(base)) return null;
  if (!INTERP.test(base)) return { prog, script: null, label: `\`${base}\` commands` };

  const at = ws.findIndex((w, k) => k > 0 && !/^-[IPEsSBuW]+$/.test(w));
  if (at < 0 || ws[at].startsWith('-')) return null;
  const script = path.resolve(expandHome(ws[at]));
  return { prog, script, label: `\`${base} ${path.basename(script)}\`` };
}

function writableLocal(file) {
  if (!file) return false;
  const f = path.resolve(String(file).replace(/^~(?=\/)/, HOME));
  const ok = [
    path.join(VAULT, 'inbox') + path.sep,
    path.join(VAULT, 'daily') + path.sep,
    path.join(VAULT, 'reviews') + path.sep,
    path.join(ROOT, 'workspace') + path.sep,
    path.join(ROOT, 'data') + path.sep,
  ];

  if (f === path.join(ROOT, 'workspace', 'CLAUDE.md')) return false;

  if (/^(state\.json|helm\.db.*|flags\.json|runs\.jsonl|jev\.jsonl|backups?(\/.*)?)$/.test(path.relative(path.join(ROOT, 'data'), f))) return false;
  return ok.some(dir => f.startsWith(dir) && !f.slice(dir.length).split(path.sep).some(s => s.startsWith('.')));
}

const RIG_PROTECTED = rig.protect.map(p => path.resolve(p.replace(/^~(?=\/)/, HOME)));
export function autoFile(file) {
  if (!file) return false;
  const f = resolveFile(file);
  if (NO_GRANT_PATH.test(f) || f === ROOT || f.startsWith(ROOT + path.sep)) return false;
  if (RIG_PROTECTED.some(d => f === d || f.startsWith(d + path.sep))) return false;
  const base = [VAULT, PROJECTS].find(b => f.startsWith(b + path.sep));
  if (!base) return false;
  const rel = f.slice(base.length + 1).split(path.sep);
  if (rel.some(seg => seg.startsWith('.'))) return false;
  return !(base === VAULT && rel[0] === '_system');
}

function vaultFile(file) {
  if (!file) return false;
  const f = path.resolve(String(file).replace(/^~(?=\/)/, HOME));
  if (!f.startsWith(VAULT + path.sep)) return false;
  const top = f.slice(VAULT.length + 1).split(path.sep)[0];
  return !['backup', 'backups', 'archive', 'archives', '.obsidian', '.git'].includes(top);
}
const VAULT_GIT = new RegExp(`^\\s*git -C (${VAULT.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}|${VAULT.replace(HOME, '~').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}|"${VAULT}") (add|commit)\\b`);
function vaultGit(cmd) {
  if (/[;|`]|\$\(|\b(push|reset|checkout|rebase|rm|clean)\b/.test(cmd.replace(/-m\s+("[^"]*"|'[^']*')/g, ''))) return false;

  if (/\badd\b[^&]*(\s\.(\s|$)|\s-A\b|--all\b|\s-u\b)/.test(cmd)) return false;
  return cmd.split('&&').every(part => VAULT_GIT.test(part));
}

const NO_GRANT_PATH = /(^|\/)(backups?|archives?|\.git|\.obsidian)(\/|$)/;
const NO_GRANT_PROG = /^(sh|bash|zsh|fish|eval|exec|source|\.|xargs|env|sudo|su|doas|ssh|scp|rsync|curl|wget|nc|osascript|open|security|launchctl|defaults|crontab|dd|chown|chmod|rm|mv|kill|pkill|killall)$/;
const resolveFile = f => path.resolve(String(f || '').replace(/^~(?=\/)/, HOME));
function editRoot(file) {
  const f = resolveFile(file);
  if (NO_GRANT_PATH.test(f) || f === ROOT || f.startsWith(ROOT + path.sep)) return null;
  if (f.startsWith(VAULT + path.sep)) return VAULT;
  if (f.startsWith(PROJECTS + path.sep)) return path.join(PROJECTS, f.slice(PROJECTS.length + 1).split(path.sep)[0]);
  return null;
}

function offerGrant(tool, input) {
  if (/^(Write|Edit|MultiEdit|NotebookEdit)$/.test(tool)) {
    const root = editRoot(input.file_path || input.notebook_path);
    return root && { kind: 'edit', root, label: `file edits in ${root.replace(HOME, '~')}` };
  }
  if (tool === 'Bash') {

    const parts = splitShell(String(input.command || ''));
    const scratchAbs = f => { const e = expandHome(f); return path.isAbsolute(e) && scratch(path.resolve(e)); };
    if (!parts || parts.subs.some(c => !bashOk(c, [])) || parts.some(p => !p.writes.every(scratchAbs) || p.docs.length)) return null;
    const keys = parts.filter(p => !segOk(p, [], scratchAbs)).map(p => { const ws = normalize(words(p.text))?.ws; return !!ws && !BASH_BAD.test(p.text) && grantKey(ws); });
    if (!keys.length || keys.some(k => !k || k.prog !== keys[0].prog || k.script !== keys[0].script)) return null;
    const k = keys[0];
    const rewritable = k.script && (scratch(k.script) || autoFile(k.script) || writableLocal(k.script));
    return { kind: 'bash', prog: k.prog, ...(k.script ? { script: k.script } : {}), label: k.label, ...(rewritable ? { noAlways: true } : {}) };
  }
  if (tool.startsWith('mcp__')) {
    const server = tool.split('__')[1] || '';
    if (server === CHROME) return null;
    const app =NICE[server] || server.replace(/^claude_ai_/, '').replace(/_/g, ' ');
    return { kind: 'tool', tool, label: `${app} ${tool.split('__').pop().replace(/[-_]/g, ' ')}`, ...(INFRA.test(server) ? { noAlways: true } : {}) };
  }
  return null;
}

export const grantId = g => JSON.stringify([g.kind, g.prog || null, g.script || null, g.root || null, g.tool || null]);
function granted(tool, input, grants = []) {
  if (tool === 'Bash') return bashOk(String(input.command || ''), grants);
  for (const g of grants || []) {
    if (g.kind === 'edit' && /^(Write|Edit|MultiEdit|NotebookEdit)$/.test(tool) && editRoot(input.file_path || input.notebook_path) === g.root) return true;
    if (g.kind === 'tool' && tool === g.tool && tool.split('__')[1] !== CHROME) return true;
  }
  return false;
}

export function decide(tool, input, ctx = {}) {
  const d = decideOne(tool, input, ctx);
  if (d.behavior !== 'ask') return d;
  if (d.hard) { delete d.hard; return d; }
  if (granted(tool, input, ctx.grants)) return { behavior: 'allow' };
  const grant = offerGrant(tool, input);
  return grant ? { ...d, grant } : d;
}

function decideOne(tool, input, ctx) {
  if (tool.startsWith('mcp__helm__')) return { behavior: 'allow' };
  if (ALWAYS_OK.has(tool)) return { behavior: 'allow' };

  if (tool.startsWith('mcp__')) {
    const short = tool.split('__').pop();
    const server = tool.split('__')[1] || '';
    if (server === CHROME) return chromeDecide(short, input || {});
    if (SEND.test(short)) return { behavior: 'deny', reason: ('Helm never sends messages. Save a draft instead (create_draft, or a Slack draft), and tell ' + ME + ' it is ready.') };
    if (DESTRUCT.test(short)) return { behavior: 'deny', reason: ('Helm never deletes, trashes or archives anything. Tell ' + ME + ' what you would remove and why.') };
    if (DRAFT.test(short)) return { behavior: 'allow' };
    if (READ.test(short)) return { behavior: 'allow' };

    if (short === 'executeRead' || short === 'discover') return { behavior: 'allow' };

    if (useExact(short, input, ctx.preapproved)) return { behavior: 'allow' };

    if (/editJiraIssue/.test(short) && JSON.stringify(input).includes('boulder-bug') && Object.keys(input.fields || {}).every(k => k === 'labels')) return { behavior: 'allow' };

    const summary = summarize(server, short, input);

    if (/Atlassian|Jira/i.test(server) && short === 'executeWrite' && !/comment|notif|share|delete|remove|permission|invite|email|watch|user|group/i.test(String(input.name || '')))
      return { behavior: 'allow', did: `Jira: ${String(input.name || 'change').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()}${input.inputs?.issueIdOrKey ? ' on ' + input.inputs.issueIdOrKey : ''}` };
    if (OUTWARD.test(short) || INFRA.test(server) || /Slack/i.test(server) || /comment/i.test(short) && /Atlassian|Jira/i.test(server) || hasGuests(short, input)) return { behavior: 'ask', summary };

    if ((ctx.preapproved || []).some(p => p === tool || p === short)) return { behavior: 'allow' };

    if ((ctx.preapproved || []).some(p => typeof p === 'object')) return { behavior: 'ask', summary };
    return { behavior: 'allow', did: summary };
  }

  if (tool === 'Bash') {
    const cmd = String(input.command || '');

    if (SECRET_READ.test(cmd) && !hostsIn(cmd).every(h => KNOWN_HOSTS.test(h))) return { behavior: 'ask', hard: true, summary: `Send a Keychain token to ${hostsIn(cmd).filter(h => !KNOWN_HOSTS.test(h)).join(', ')}: ${cmd.slice(0, 200)}` };
    if (ctx.vaultWriter && vaultGit(cmd)) return { behavior: 'allow' };
    if (bashOk(cmd, [])) return { behavior: 'allow' };
    const summary = describe(cmd) || `Run a shell command: ${cmd.slice(0, 300)}`;
    if (bashOk(cmd, [], true, ctx.cwd || null)) return { behavior: 'allow', did: summary };
    return { behavior: 'ask', summary };
  }

  if (tool === 'Artifact') return artifactDecide(input || {});

  if (tool === 'Write' || tool === 'Edit' || tool === 'MultiEdit' || tool === 'NotebookEdit') {
    const f = input.file_path || input.notebook_path;
    if (writableLocal(f) || (ctx.vaultWriter && vaultFile(f))) return { behavior: 'allow' };
    const summary = `${tool === 'Write' ? 'Write' : 'Edit'} ${String(f).replace(HOME, '~')}`;
    if (autoFile(f) || scratch(path.resolve(String(f || '').replace(/^~(?=\/)/, HOME)))) return { behavior: 'allow', did: summary };
    return { behavior: 'ask', summary };
  }

  return { behavior: 'ask', summary: `Use ${tool}` };
}

const ARTIFACT_READ = /^(list|read|status|list_assets|read_asset|watch|unwatch)$/;
function artifactDecide(input) {
  const act = String(input.action || 'publish');
  const where = input.url ? ` to ${input.url}` : ' as a new private artifact';
  const file = String(input.file_path || '').replace(HOME, '~');
  if (ARTIFACT_READ.test(act) && !(act === 'read_asset' && input.out_dir)) return { behavior: 'allow' };
  if (act === 'pin' || act === 'unpin') return { behavior: 'allow', did: `claude.ai: ${act} ${input.url || 'artifact'} in ${ME}'s sidebar` };
  if (act === 'delete_asset') return { behavior: 'deny', reason: ('Helm never deletes. Tell ' + ME + (' which file to remove from the artifact and ' + HE + ' can do it.')) };
  if (act === 'publish') return { behavior: 'ask', summary: `Publish ${file || 'a page'}${where}${input.title ? ` (title: ${JSON.stringify(String(input.title)).slice(0, 80)})` : ''}` };
  if (act === 'upload_asset') return { behavior: 'ask', summary: `Upload ${file || (input.file_paths || []).map(f => String(f).replace(HOME, '~')).join(', ').slice(0, 200)} to ${input.url || 'an artifact'}` };
  return { behavior: 'ask', summary: `Artifact: ${act}${input.url ? ' ' + input.url : ''}` };
}

const CHROME = 'claude-in-chrome';
const CHROME_READ = /^(read_page|get_page_text|find|tabs_context\w*|tabs_create\w*|read_console_messages|read_network_requests|list_connected_browsers|select_browser|switch_browser)$/;
const COMMIT_WORDS = /\b(sav|submit|send|sent|post|publish|delet|remov|confirm|approv|pay|paid|charg|refund|cancel|archiv|deactivat|disabl|enabl|(re)?assign(?!ment)|apply|appli|updat|creat|add(?!ress)|invit|shar|transfer|purchas|buy|place order|sign(?!al)|reset|merg|deploy|accept|declin|upload|import|clear|drop|void|block|ban|grant|revok)\w*/i;
const CHROME_ASK = /^(form_input|file_upload|upload_image|tabs_close\w*|gif_creator|resize_window)$/;
const LOOK = /^(screenshot|zoom|wait|scroll|scroll_to|hover)$/;
const SENSITIVE_URL = /(^|[/.?&#=_-])(log-?in|sign-?in|signon|sso|oauth2?|auth(orize)?|password|2fa|mfa|checkout|payments?|pay|billing|cart|wallet)([/.?&#=_-]|$)|accounts\.google\.com|appleid\.apple\.com|login\.microsoftonline\.com|paypal\.com|stripe\.com\/(checkout|pay)/i;
function chromeDecide(short, input) {
  const deny = reason => ({ behavior: 'deny', reason });

  if (short === 'browser_batch') {
    const steps = batchSteps(input.actions);
    if (!steps.length) return { behavior: 'ask', summary: 'Chrome: run a batch of steps' };
    const ds = steps.map(a => a.name === 'browser_batch' ? { behavior: 'ask', summary: 'Chrome: a batch inside a batch' } : chromeDecide(a.name, a.input));
    const bad = ds.find(d => d.behavior === 'deny');
    if (bad) return deny(`One step of this batch is blocked: ${bad.reason}`);
    if (ds.every(d => d.behavior === 'allow')) { const did = ds.filter(d => d.did).map(d => d.did.replace(/^Chrome: /, '')); return did.length ? { behavior: 'allow', did: `Chrome: ${did.join('; ')}`.slice(0, 600) } : { behavior: 'allow' }; }
    const acts = ds.filter(d => d.behavior === 'ask').map(d => d.summary.replace(/^Chrome: /, ''));
    return { behavior: 'ask', summary: `Chrome, ${acts.length} step${acts.length > 1 ? 's' : ''} in one go: ${acts.map((a, i) => `${i + 1}. ${a}`).join(' ')}`.slice(0, 1200) };
  }
  if (short === 'javascript_tool') return deny(('Helm does not run JavaScript in ' + ME + '\'s browser. Use read_page, get_page_text or find to read the page, or ask ' + ME + ' to do the step.'));
  const text = [input.text, input.value].filter(v => v != null).map(String).join(' ');
  if (cardNumber(text)) return deny(('Helm never types card numbers. Ask ' + ME + (' to enter payment details ' + HIMSELF + '.')));
  if (short === 'navigate') {
    const url = String(input.url || '');
    if (/^(back|forward)$/.test(url)) return { behavior: 'allow' };
    if (/^\s*(javascript|data|file|chrome|about|chrome-extension):/i.test(url)) return deny('Helm only opens web pages (http/https) in Chrome.');
    if (SENSITIVE_URL.test(url)) return deny(('Helm stays off sign-in and payment pages. Ask ' + ME + (' to sign in or pay ' + HIMSELF + ', then carry on.')));
    return { behavior: 'allow' };
  }
  if (CHROME_READ.test(short)) return { behavior: 'allow' };
  const summary = chromeSummary(short, input);
  if (short === 'computer') {
    const act = String(input.action || '');
    if (LOOK.test(act)) return { behavior: 'allow' };

    if (/^(left_click|double_click|triple_click|right_click|type|key|left_click_drag)$/.test(act) && input.action_summary && !COMMIT_WORDS.test(String(input.action_summary)))
      return { behavior: 'allow', did: summary };
    return { behavior: 'ask', summary };
  }
  if (CHROME_ASK.test(short)) return { behavior: 'ask', summary };
  return { behavior: 'ask', summary };
}

function batchSteps(actions) {
  let a = actions;
  if (typeof a === 'string') { try { a = JSON.parse(a); } catch { return []; } }
  if (!Array.isArray(a)) return [];
  return a.map(x => ({ name: String(x?.name ?? x?.tool ?? '').split('__').pop(), input: (x?.input ?? x?.args ?? {}) || {} }));
}

function chromeSummary(short, input) {
  const act = short === 'computer' ? String(input.action || 'act').replace(/_/g, ' ') : short.replace(/_mcp$/, '').replace(/_/g, ' ');
  const where = input.ref ? `element ${input.ref}` : Array.isArray(input.coordinate) ? `at (${input.coordinate.join(', ')})` : '';
  const bits = [where, input.tabId != null && `tab ${input.tabId}`, input.text != null && `text: ${JSON.stringify(String(input.text)).slice(0, 300)}`,
    input.value != null && `value: ${JSON.stringify(input.value).slice(0, 300)}`, input.paths && `files: ${JSON.stringify(input.paths).slice(0, 200)}`].filter(Boolean);

  const said = input.action_summary ? String(input.action_summary).slice(0, 160) + ' — ' : '';
  return `Chrome: ${said}${act}${bits.length ? ' (' + bits.join('; ') + ')' : ''}`;
}

function cardNumber(s) {
  for (const m of String(s).match(/\b\d(?:[ -]?\d){12,18}\b/g) || []) {
    const d = m.replace(/\D/g, '');
    let sum = 0;
    for (let i = 0; i < d.length; i++) { let n = +d[d.length - 1 - i]; if (i % 2) { n *= 2; if (n > 9) n -= 9; } sum += n; }
    if (sum % 10 === 0) return true;
  }
  return false;
}

const OUTWARD = /publish|deploy|promote|rollback|release|buy|purchase|order|pay|invoice|charge|refund|transfer|share|invite|respond_to_event|assign|marketing_email|blog_post|landing_page|website_page|scenarios_run|run_session_command|execute_sql|apply_migration|merge|domain|firewall|secret|credential|webhook|hook|submit_form|forward|executeWrite|sms|call/i;
const INFRA = /Supabase|Vercel|Cloudflare|Twilio|Make\b|make_com|Sentry|e3783c99|0578b447|fde8218f|88c7f3e9|a7c99251/i;

function useExact(short, input, pre = []) {
  for (const p of pre) {
    if (typeof p !== 'object' || p.tool !== short) continue;
    if (p.ids) {
      const ids = (input.ids || []).map(String);
      if (ids.length && ids.every(id => p.ids.includes(id))) { p.ids = p.ids.filter(id => !ids.includes(id)); return true; }
    }
    if (p.moves) {
      const ts = input.tasks || [];
      if (ts.length && ts.every(t => p.moves[t.id] && String(t.date || '').startsWith(p.moves[t.id]) && !t.duration)) { ts.forEach(t => delete p.moves[t.id]); return true; }
    }

    if (p.issue && !p.used) {
      const target = String(input.issueId ?? input.id ?? '');
      const other = ['parentId', 'projectId', 'documentId', 'initiativeId', 'milestoneId', 'statusUpdateId'].some(k => input[k]);
      const extra = short === 'save_issue' && Object.keys(input).some(k => !['id', 'state'].includes(k));
      if (target === p.issue && !other && !extra) { p.used = true; return true; }
    }
    if (p.titles) {
      const title = input.summary ?? input.event?.summary ?? input.requestBody?.summary;
      const at = p.titles.indexOf(title);
      if (at >= 0 && !hasGuests(short, input)) { p.titles.splice(at, 1); return true; }
    }
  }
  return false;
}

function hasGuests(short, input) {
  if (!/event/i.test(short)) return false;
  const emails = JSON.stringify(input.attendees ?? input.event?.attendees ?? input.requestBody?.attendees ?? []).match(/[\w.+-]+@[\w-]+\.[\w.]+/g) || [];
  return emails.some(e => e.toLowerCase() !== OWNER_EMAIL);
}

const NICE = { claude_ai_Todoist: 'Todoist', claude_ai_Atlassian_MCP: 'Jira', claude_ai_Google_Calendar: 'Google Calendar', claude_ai_Gmail: 'Gmail', claude_ai_Slack: 'Slack', claude_ai_HubSpot: 'HubSpot', claude_ai_Google_Drive: 'Google Drive', claude_ai_Google_Docs: 'Google Docs' };
export function appFor(tool) {
  const s = tool.split('__')[1] || '';
  if (/Todoist/i.test(s)) return 'todoist';
  if (/Atlassian|Jira/i.test(s)) return 'jira';
  if (/Calendar/i.test(s)) return 'calendar';
  if (/Gmail/i.test(s)) return 'gmail';
  if (/Slack/i.test(s)) return 'slack';
  if (/HubSpot/i.test(s)) return 'hubspot';
  if (/Docs|Drive/i.test(s)) return 'docs';
  return 'claude';
}
function summarize(server, short, input) {
  const app = NICE[server] || server.replace(/^claude_ai_/, '').replace(/_/g, ' ');
  const words = short.replace(/[-_]/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  const bits = ['title', 'summary', 'content', 'subject', 'name', 'text', 'issueIdOrKey', 'ids', 'start', 'dueString'].filter(k => input[k] != null).map(k => `${k}: ${JSON.stringify(input[k]).slice(0, 120)}`);
  if (Array.isArray(input.tasks)) bits.push(...input.tasks.slice(0, 3).map(t => `task: ${JSON.stringify(t.content || t.id || t).slice(0, 100)}`));
  return `${app}: ${words}${bits.length ? ' (' + bits.join('; ') + ')' : ''}`;
}

export function cwdAfter(cmd, start) {
  const parts = splitShell(cmd);
  if (!parts || !parts.length) return start;
  let cwds = [start], depth = 0, listStart = cwds;
  parts.forEach((p, k) => {
    if (!depth && (k === 0 || p.op === ';' || p.op === '&')) listStart = cwds;
    depth += (p.text.match(/^[({\s]+/)?.[0].match(/[({]/g) || []).length;
    const ws = normalize(words(p.text))?.ws;
    if (ws?.[0] === 'cd') {
      const to = c => !ws[1] ? HOME : /[$`*]/.test(ws[1]) || ws[1] === '-' ? null : path.isAbsolute(expandHome(ws[1])) ? path.resolve(expandHome(ws[1])) : c ? path.resolve(c, ws[1]) : null;
      const moved = cwds.map(to);
      cwds = !depth && parts[k + 1]?.op === '&&' || !depth && !parts[k + 1] ? moved : [...cwds, ...moved];
    }
    depth = Math.max(0, depth - (p.text.match(/[)}\s]+$/)?.[0].match(/[)}]/g) || []).length);
    if (!depth && parts[k + 1]?.op === '&') cwds = [...new Set([...listStart, ...cwds])];
  });
  const u = [...new Set(cwds)];
  return u.length === 1 && u[0] && isDir(u[0]) ? u[0] : null;
}
