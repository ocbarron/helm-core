import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rig, setting } from './rig.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, '..');
export const HOME = os.homedir();

export const VAULT = rig.folders.notes;
export const PROJECTS = rig.folders.projects;

export const DATA = process.env.HELM_DATA || path.join(ROOT, 'data');
export const WORKSPACE = process.env.HELM_WORKSPACE || path.join(ROOT, 'workspace');

export const CORE = (() => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'core.json'), 'utf8')); } catch { return { version: 'dev' }; } })();

try { if (process.env.HELM_SUPPORT) CORE.support = JSON.parse(fs.readFileSync(process.env.HELM_SUPPORT, 'utf8')); } catch {}

export const CLAUDE_BIN = (() => { const b = path.join(ROOT, 'node_modules', '@anthropic-ai', `claude-agent-sdk-${process.platform}-${process.arch}`, 'claude'); return fs.existsSync(b) ? b : 'claude'; })();
export const PUBLIC = path.join(ROOT, 'public');
export const PORT = Number(process.env.HELM_PORT || 4711);
export const TZ = rig.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;

export const MODELS = {

  chat: 'claude-opus-5-5',
  plan: 'claude-sonnet-5-5',
  overview: 'claude-sonnet-5-5',
  inbox: 'claude-sonnet-5-5',
  closeout: 'claude-sonnet-5-5',
  wrapup: 'claude-sonnet-5-5',
  fetch: 'claude-haiku-5-5',
};

export const TODOIST_WORK_PROJECT = setting('todoist', 'project');
export const OWNER_SLACK_ID = setting('slack', 'userId');
export const JIRA_SITE = setting('jira', 'site');
export const JIRA_PROJECT = setting('jira', 'project');

export const ASANA_WORKSPACE = setting('asana', 'workspace');

export const LINEAR_TEAM = setting('linear', 'team');

export const LOGIN_EMAIL = rig.claude.loginEmail;
export const LOGIN_BROWSER = rig.claude.loginBrowser;
