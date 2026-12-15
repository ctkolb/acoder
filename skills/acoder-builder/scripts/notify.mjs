#!/usr/bin/env node
// The notify helper of acoder: sends the owner one Pushover message when the `Notify:` line enables the event for the role. The
// first words say who is waiting, for what and for which ticket: `<ROLE> | <phrase> | <tag>`, then `| <project>` and, where
// the action takes one, `| <count and noun>` or `| <cause>`. A call with `--config` has no ticket tag: the project stands in
// the place of the tag and is not repeated. Every field is built from the closed tables, the ticket or the folder of the
// configuration, never from free text; a tag longer than 41 characters and a message longer than MESSAGE_LIMIT characters are usage
// errors, never cut. The role text's NOTIFY section says when to run it. The three skills hold identical copies of this file; node built-ins only.
//
//   node notify.mjs --role <ROLE> --action <id> [--count <N>] [--cause <id>] (--ticket <path> | --config <path>)
//
// Checks, in this order; the first that ends the run wins: 1 the arguments, with the count, the cause and the length of the
// message (exit 2), 2 the grammar of the `Notify:` line (a declined line: exit 0), 3 the event against the role's setting
// (nothing due: exit 0, no network call, no environment read), 4 the two variables (exit 3), 5 the send (exit 0 on HTTP 200,
// else exit 4). The token and the user key are read only at step 4, from the environment passed to `run`, and are never
// printed, stored or put on a command line.
import { readFileSync, realpathSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ENDPOINT = 'https://api.pushover.net/1/messages.json';
export const SEND_LIMIT_MS = 10000;

const ROLES = ['ORCHESTRATOR', 'BUILDER', 'REVIEWER'];
const SETTINGS = ['off', 'needs-owner', 'needs-owner+done'];
const WORKERS = ['BUILDER', 'REVIEWER'];
const TOKEN_NAME = 'ACODER_PUSHOVER_TOKEN';
const USER_NAME = 'ACODER_PUSHOVER_USER';

const noun = (singular, plural) => Object.freeze({ singular, plural });
const ITEMS = noun('item', 'items');
const QUESTIONS = noun('question', 'questions');
const FINDINGS = noun('finding', 'findings');
const action = (phrase, roles, event, { count = {}, cause = false } = {}) => Object.freeze({
  phrase, roles: Object.freeze([...roles]), event,
  count: Object.freeze(Object.fromEntries(roles.map(role => [role, count[role] ?? null]))), cause,
});
// The closed action table (D-53): the roles that may use each id, its event class, its fixed phrase, for each role the noun
// of its count (null: no count is taken) and whether it takes a cause.
export const ACTIONS = Object.freeze({
  decision: action('decision needed', ['ORCHESTRATOR'], 'needs-owner', { count: { ORCHESTRATOR: ITEMS } }),
  dispatch: action('dispatch a ticket', ['ORCHESTRATOR'], 'needs-owner'),
  'stage-closed': action('stage closed', ['ORCHESTRATOR'], 'needs-owner'),
  'run-complete': action('run complete', ['ORCHESTRATOR'], 'needs-owner'),
  answer: action('answer needed', ['ORCHESTRATOR'], 'needs-owner', { count: { ORCHESTRATOR: QUESTIONS } }),
  'process-ended': action('process ended without report', ['ORCHESTRATOR'], 'needs-owner'),
  'model-gate': action('blocked: model gate', WORKERS, 'needs-owner'),
  blocked: action('blocked', WORKERS, 'needs-owner', { cause: true }),
  sheet: action('plan sheet ready', WORKERS, 'needs-owner', { count: { BUILDER: QUESTIONS, REVIEWER: QUESTIONS } }),
  'no-progress': action('blocked: no progress', WORKERS, 'needs-owner'),
  'past-estimate': action('past estimate', WORKERS, 'needs-owner'),
  'report-ready': action('report ready', WORKERS, 'done', { count: { REVIEWER: FINDINGS } }),
});

// The closed list of causes of `blocked`, in order, each with its fixed phrase (D-53).
export const CAUSES = Object.freeze({ question: 'question', 'stop-rule': 'stop condition', scope: 'scope expansion', other: 'other' });

// The closed list of decline reasons, in the order they are checked.
export const REASONS = Object.freeze(['duplicate-line', 'empty-value', 'unknown-base', 'overrides-after-off', 'empty-part',
  'missing-setting', 'unknown-role', 'unknown-setting', 'duplicate-role']);

const USAGE = 'usage: notify.mjs --role ORCHESTRATOR|BUILDER|REVIEWER --action <id> [--count <N>] [--cause <id>] (--ticket <path> | --config <path>)\n';
const FLAGS = { '--role': 'role', '--action': 'action', '--count': 'count', '--cause': 'cause', '--ticket': 'ticket', '--config': 'config' };
const TAG = /^(.+)-([A-Za-z0-9]+)-(B|R)-(PREPARE|SURVEY|BUILD|FIX|AUDIT|SPEC|CODE|CONFIRM_FIX|DIGEST)-r[1-9][0-9]*$/;
// The characters of a ticket tag and its longest length, 41 (the owner's decision of 2026-12-14). It is the largest length that keeps
// every message within MESSAGE_LIMIT: the longest closed message of a ticket call, REVIEWER `plan sheet ready` with 999 questions, is 49
// characters without its tag and project, and the project is the tag without its shortest suffix `-S-R-FIX-r1`, so a message is at most
// 49 + N + (N - 11) = 2N + 38 characters, 120 at N = 41 and 122 at N = 42 (the table of scripts/notify.test.mjs). A longer tag is a
// usage error, whatever its own message.
const TAG_CHARACTERS = /^[A-Za-z0-9._-]{1,41}$/;
const PROJECT = /^[A-Za-z0-9._-]{1,64}$/;
const ERROR_CODE = /^[A-Z][A-Z0-9_]{0,63}$/;
const LETTER = { BUILDER: 'B', REVIEWER: 'R' };
const COUNT = /^(0|[1-9][0-9]*)$/;
const COUNT_LIMIT = 999;
// The first line of a saved configuration's CURRENT STATE block: only the lines before it are read (F1 of r18, D-55).
const CURRENT_STATE = /^CURRENT STATE(?:[ \t(]|\r?$)/;
// The bound of a message (#61): 120 characters, about two lines of a phone notification. The limit on the tag keeps every message of
// every role and action within it (the orchestrator's longest, with a project of 64 characters, is 111), so this check cannot fire
// from the closed tables; it stays as the guard of the bound, and a new phrase that breaks it fails the table test of the tag limit.
const MESSAGE_LIMIT = 120;

const own = (table, key) => Object.prototype.hasOwnProperty.call(table, key);
const trimSpaces = text => text.replace(/^ +| +$/g, '');
const lineEnd = line => line.replace(/\r$/, '').replace(/ +$/, '');

// The numbers, counted from 1, of the first two lines that start with `Notify:`; only numbers, never the text of a line.
export function duplicateLines(lines) {
  const numbers = [];
  lines.forEach((line, index) => { if (numbers.length < 2 && line.startsWith('Notify:')) numbers.push(index + 1); });
  return numbers;
}

// The grammar of the `Notify:` line. `lines` are the lines that may hold it (a ticket's header block, or a saved
// configuration up to its CURRENT STATE line); only a line that starts with `Notify:` counts. Returns { settings } or { reason }.
export function parseNotifyLine(lines) {
  const found = lines.filter(line => line.startsWith('Notify:'));
  if (found.length > 1) return { reason: 'duplicate-line' };
  const settings = Object.fromEntries(ROLES.map(role => [role, 'off']));
  if (found.length === 0) return { settings };
  const value = lineEnd(found[0]).slice('Notify:'.length).replace(/^ +/, '');
  if (value === '') return { reason: 'empty-value' };
  const [base, ...parts] = value.split(';').map(trimSpaces);
  if (!['off', 'none', 'pushover'].includes(base)) return { reason: 'unknown-base' };
  if (base !== 'pushover') return parts.length > 0 ? { reason: 'overrides-after-off' } : { settings };
  const overrides = parts.map(part => {
    const colon = part.indexOf(':');
    return colon === -1 ? { part } : { part, role: part.slice(0, colon), setting: part.slice(colon + 1).replace(/^ +/, '') };
  });
  if (overrides.some(({ part }) => part === '')) return { reason: 'empty-part' };
  if (overrides.some(({ role }) => role === undefined)) return { reason: 'missing-setting' };
  if (overrides.some(({ role }) => !ROLES.includes(role))) return { reason: 'unknown-role' };
  if (overrides.some(({ setting }) => !SETTINGS.includes(setting))) return { reason: 'unknown-setting' };
  if (new Set(overrides.map(({ role }) => role)).size !== overrides.length) return { reason: 'duplicate-role' };
  for (const role of ROLES) settings[role] = 'needs-owner';
  for (const { role, setting } of overrides) settings[role] = setting;
  return { settings };
}

// The label of a send failure: the error's code when it fits the pattern, else ERROR; never the error's message.
export function errorLabel(error) {
  const code = error?.code;
  return typeof code === 'string' && ERROR_CODE.test(code) ? code : 'ERROR';
}

function parseArguments(argv) {
  const values = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = own(FLAGS, argv[i]) ? FLAGS[argv[i]] : undefined;
    if (key === undefined || key in values || i + 1 >= argv.length) return null;
    values[key] = argv[i + 1];
  }
  if (values.role === undefined || values.action === undefined) return null;
  if ((values.ticket === undefined) === (values.config === undefined)) return null;
  return values;
}

const linesOf = (readFile, file) => {
  try {
    const text = readFile(file);
    return typeof text === 'string' ? text.split('\n') : null;
  } catch {
    return null;
  }
};

// The file the call names: { project, tag, lines } (the lines that may hold the `Notify:` line), or null.
function resolveTarget(values, readFile) {
  if (values.ticket !== undefined) {
    if (!own(LETTER, values.role)) return null;
    const lines = linesOf(readFile, values.ticket);
    if (lines === null) return null;
    const first = lines[0].replace(/\r$/, '').match(/^TICKET ([^ ]+)$/);
    const tag = first?.[1];
    const parts = tag === undefined || !TAG_CHARACTERS.test(tag) ? null : tag.match(TAG);
    if (parts === null || parts[3] !== LETTER[values.role]) return null;
    const empty = lines.findIndex(line => line.replace(/\r$/, '') === '');
    return { project: parts[1], tag, lines: empty === -1 ? lines : lines.slice(0, empty) };
  }
  if (values.role !== 'ORCHESTRATOR') return null;
  const project = path.basename(path.dirname(path.resolve(values.config)));
  if (!PROJECT.test(project)) return null;
  const lines = linesOf(readFile, values.config);
  if (lines === null) return null;
  // The PROJECT part only: the lines before the first line that starts with `CURRENT STATE` followed by a space, a tab, `(`
  // or the end of the line; the whole file when there is none.
  const state = lines.findIndex(line => CURRENT_STATE.test(line));
  return { project, tag: null, lines: state === -1 ? lines : lines.slice(0, state) };
}

// The last field of the message, from the tables only: the count with its noun, or the cause's phrase, or none (an empty list).
// A count is taken exactly where the id counts for the role, a cause exactly for `blocked`; anything else is null (a usage error).
function extraOf(entry, values) {
  const noun = entry.count[values.role];
  if ((noun === null) !== (values.count === undefined)) return null;
  if (entry.cause !== (values.cause !== undefined)) return null;
  if (noun !== null) {
    if (!COUNT.test(values.count)) return null;
    const count = Number(values.count);
    if (count > COUNT_LIMIT) return null;
    return [`${count} ${count === 1 ? noun.singular : noun.plural}`];
  }
  if (entry.cause) return own(CAUSES, values.cause) ? [CAUSES[values.cause]] : null;
  return [];
}

// Step 1: the arguments. Returns { role, entry, project, tag, message, lines } or null for a usage error.
function resolveCall(argv, readFile) {
  const values = parseArguments(argv);
  if (values === null || !ROLES.includes(values.role) || !own(ACTIONS, values.action)) return null;
  const entry = ACTIONS[values.action];
  if (!entry.roles.includes(values.role)) return null;
  const target = resolveTarget(values, readFile);
  if (target === null) return null;
  const extra = extraOf(entry, values);
  if (extra === null) return null;
  // Who waits, for what and which ticket come first; the project stands in the place of a missing tag and is not repeated.
  const message = [values.role, entry.phrase, ...(target.tag === null ? [] : [target.tag]), target.project, ...extra].join(' | ');
  if (message.length > MESSAGE_LIMIT) return null;
  return { role: values.role, entry, ...target, message };
}

const isDue = (event, setting) => (event === 'needs-owner'
  ? setting === 'needs-owner' || setting === 'needs-owner+done'
  : setting === 'needs-owner+done');

// One POST with a form body; no redirect is followed and the answer is never read into the output. Returns the outcome label.
function send(endpoint, form, limitMs) {
  return new Promise(resolve => {
    let settled = false;
    let timer;
    const finish = label => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(label);
    };
    try {
      const url = new URL(endpoint);
      const client = url.protocol === 'https:' ? https : http;
      const body = form.toString();
      const request = client.request(url, {
        method: 'POST', agent: false,
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(body) },
      }, response => {
        // The status decides the outcome; the body is never read, and the connection is closed at once, so a body the
        // server never ends cannot keep the process alive.
        finish(`HTTP ${response.statusCode}`);
        request.destroy();
      });
      timer = setTimeout(() => {
        finish('TIMEOUT');
        request.destroy();
      }, limitMs);
      request.on('error', error => finish(errorLabel(error)));
      request.end(body);
    } catch (error) {
      finish(errorLabel(error));
    }
  });
}

// The helper as a function: `env` is the environment to read the two variables from. Returns { exitCode, stdout }.
export async function run(argv, env, { endpoint, limitMs = SEND_LIMIT_MS, readFile = file => readFileSync(file, 'utf8') } = {}) {
  const call = resolveCall(argv, readFile);
  if (call === null) return { exitCode: 2, stdout: USAGE };
  const parsed = parseNotifyLine(call.lines);
  if (parsed.reason !== undefined) {
    // Two lines are named by their numbers only; every other reason is printed alone.
    const where = parsed.reason === 'duplicate-line' ? ` (lines ${duplicateLines(call.lines).join(' and ')})` : '';
    return { exitCode: 0, stdout: `notify: line not used: ${parsed.reason}${where}\n` };
  }
  if (!isDue(call.entry.event, parsed.settings[call.role])) return { exitCode: 0, stdout: '' };
  const token = env[TOKEN_NAME];
  const user = env[USER_NAME];
  const missing = [[TOKEN_NAME, token], [USER_NAME, user]].filter(([, value]) => typeof value !== 'string' || value === '').map(([name]) => name);
  if (missing.length > 0) return { exitCode: 3, stdout: `notify: not sent: ${missing.join(', ')} not set\n` };
  const { message } = call;
  const label = await send(endpoint, new URLSearchParams({ token, user, message, priority: '0' }), limitMs);
  return label === 'HTTP 200' ? { exitCode: 0, stdout: 'notify: sent\n' } : { exitCode: 4, stdout: `notify: send failed: ${label}\n` };
}

// ---- Command-line entry: runs only when this file is the program, also when it is started through a symbolic link ----
const realPath = file => {
  try { return realpathSync(file); } catch { return null; }
};
if (process.argv[1] !== undefined && realPath(process.argv[1]) === realPath(fileURLToPath(import.meta.url))) {
  const result = await run(process.argv.slice(2), process.env, { endpoint: ENDPOINT, limitMs: SEND_LIMIT_MS });
  process.stdout.write(result.stdout);
  process.exitCode = result.exitCode;
}
