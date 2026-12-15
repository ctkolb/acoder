#!/usr/bin/env node
// The checker of the usage reading of acoder (S7, item 8, #24 item 3; the source owner-pasted removed in v0.4.1, #59). The orchestrator writes `<mailbox>/<stage>/usage-<stage>.json` at a stage
// close and runs this checker before it relies on the file. The checker reads one file, prints one line per problem, and never writes, starts a
// process, sends a message or reads the environment. Node built-ins only. The role text's SESSION HYGIENE (item 5) says when to run it.
//
//   node usage-reading.mjs --file <path>
//
// Exit 0: prints `usage-reading: no problems`. Exit 1: one line per problem, `usage-reading: problem: <place>: <reason>`, on standard output.
// Exit 2: usage error (one line on standard error, nothing on standard output): no --file, an unknown, repeated or extra argument, a file that is
// missing, is not a regular file, or is over 1 MiB (checked before it is read). A place is `$` (the whole file), `$.<key>` or `$.entries[<n>].<key>`.
// A problem line never repeats a value of the file or the name of a key that is not one of the sixteen known names: only places and reasons, so a
// file that holds an address or a sentence does not copy it out.
//
// Why a parser of its own: JSON.parse keeps the last of two equal keys without a word and turns `1.0` and `1e1` into the number 1. This checker keeps
// the text of each number, builds each object as a Map and reports a repeated key (after escapes are decoded) and any number written with a sign, a
// fraction, an exponent or a leading zero.
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const FORMAT = 'acoder-usage-reading/1';
export const MAX_BYTES = 1024 * 1024;
const MAX_DEPTH = 32;
const MAX_COUNT = 9007199254740991n;
// The two sources that measure the work itself. `owner-pasted` (a paste of the plan screen, v0.3.0 and v0.4.0) is gone since v0.4.1 (#59): a plan
// percentage is not a cost. A file that still holds such an entry is refused with one line, REMOVED_SOURCE below.
const SOURCES = ['process-reported', 'report-counted'];
const REMOVED_SOURCE = 'owner-pasted';
const TOOLS = ['claude', 'codex'];
const WINDOWS = ['session', 'week'];
const TOP_KEYS = ['format', 'stage', 'taken_at', 'entries'];
const ENTRY_KEYS = ['source', 'tool', 'session_id', 'tag', 'model', 'tool_calls', 'input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_tokens', 'plan_percent_used', 'plan_window'];
const COUNT_KEYS = ['tool_calls', 'input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_tokens'];
const STAGE = /^[A-Za-z0-9]{1,32}$/;
// Letters, digits, _ and - (F-1 of review r44: the session record of the client returns ids of the form `session_<letters and digits>`).
const SESSION_ID = /^[A-Za-z0-9_-]{1,64}$/;
const TAKEN_AT = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)Z$/;
// The tag rule of the notify helper (skills/acoder-orchestrator/scripts/notify.mjs, TAG and TAG_CHARACTERS).
const TAG = /^(.+)-([A-Za-z0-9]+)-(B|R)-(PREPARE|SURVEY|BUILD|FIX|AUDIT|SPEC|CODE|CONFIRM_FIX|DIGEST)-r[1-9][0-9]*$/;
const TAG_CHARACTERS = /^[A-Za-z0-9._-]{1,100}$/;
// The model-id rule of the launcher (launcher/lib/args.mjs, isModelId; D-2, D-3): "/"-separated segments of [A-Za-z0-9._:-], no "..", no "." segment,
// at most 64 characters. Restated here because a skill folder imports nothing from a sibling package.
const MODEL = /^[A-Za-z0-9._:-]+(?:\/[A-Za-z0-9._:-]+)*$/;
const MODEL_MAX = 64;
const COUNT_LEXEME = /^(0|[1-9][0-9]*)$/;

class ParseError extends Error {}
class UsageError extends Error {}

// F-2 of review r44: a problem line prints a key only when it is one of the sixteen known names; any other key is printed as `<unknown key>`.
const KNOWN_KEYS = new Set([...TOP_KEYS, ...ENTRY_KEYS]);
const safe = key => (KNOWN_KEYS.has(key) ? key : '<unknown key>');

// ---- The parser: strict JSON, numbers kept as text, objects as Maps, repeated keys recorded ----
function parse(text) {
  let at = 0;
  const repeated = [];
  const fail = reason => { throw new ParseError(reason); };
  const skip = () => { while (at < text.length && (text[at] === ' ' || text[at] === '\t' || text[at] === '\n' || text[at] === '\r')) at += 1; };
  const string = () => {
    at += 1;
    let out = '';
    for (;;) {
      if (at >= text.length) fail('an unfinished string');
      const char = text[at];
      if (char === '"') { at += 1; return out; }
      if (char < ' ') fail('a control character in a string');
      if (char !== '\\') { out += char; at += 1; continue; }
      const next = text[at + 1];
      const simple = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
      if (next !== undefined && Object.prototype.hasOwnProperty.call(simple, next)) { out += simple[next]; at += 2; continue; }
      if (next === 'u' && /^[0-9A-Fa-f]{4}$/.test(text.slice(at + 2, at + 6))) { out += String.fromCharCode(parseInt(text.slice(at + 2, at + 6), 16)); at += 6; continue; }
      fail('a bad escape in a string');
    }
  };
  const value = (path, depth) => {
    if (depth > MAX_DEPTH) fail('nested too deeply');
    skip();
    const char = text[at];
    if (char === '{') {
      at += 1;
      const map = new Map();
      skip();
      if (text[at] === '}') { at += 1; return { type: 'object', map }; }
      for (;;) {
        skip();
        if (text[at] !== '"') fail('an object key was expected');
        const key = string();
        skip();
        if (text[at] !== ':') fail('a colon was expected');
        at += 1;
        const item = value(`${path}.${safe(key)}`, depth + 1);
        if (map.has(key)) repeated.push(`${path}.${safe(key)}`); else map.set(key, item);
        skip();
        if (text[at] === ',') { at += 1; continue; }
        if (text[at] === '}') { at += 1; return { type: 'object', map }; }
        fail('a comma or a closing brace was expected');
      }
    }
    if (char === '[') {
      at += 1;
      const items = [];
      skip();
      if (text[at] === ']') { at += 1; return { type: 'array', items }; }
      for (;;) {
        items.push(value(`${path}[${items.length}]`, depth + 1));
        skip();
        if (text[at] === ',') { at += 1; continue; }
        if (text[at] === ']') { at += 1; return { type: 'array', items }; }
        fail('a comma or a closing bracket was expected');
      }
    }
    if (char === '"') return { type: 'string', value: string() };
    for (const [word, node] of [['true', { type: 'boolean' }], ['false', { type: 'boolean' }], ['null', { type: 'null' }]]) {
      if (text.startsWith(word, at)) { at += word.length; return node; }
    }
    // A number is read as the text of its run of number characters, whatever its grammar, so that `01`, `1.0` or `1e1` are declined by the rule
    // of the key it stands at (a place and a reason), not as a syntax error of the whole file.
    const number = /^[-0-9][-+0-9.eE]*/.exec(text.slice(at, at + 400));
    if (number !== null) { at += number[0].length; return { type: 'number', lexeme: number[0] }; }
    return fail('a value was expected');
  };
  const root = value('$', 0);
  skip();
  if (at < text.length) fail('data after the end of the value');
  return { root, repeated };
}

// ---- The rules by key ----
const isNull = node => node.type === 'null';
const isString = node => node.type === 'string';

function wholeNumber(node, maximum) {
  if (node.type !== 'number' || !COUNT_LEXEME.test(node.lexeme)) return false;
  return BigInt(node.lexeme) <= maximum;
}

function realTime(match) {
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, 0);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    && date.getUTCHours() === hour && date.getUTCMinutes() === minute && date.getUTCSeconds() === second;
}

function checkTop(map, place, problems) {
  const add = (where, reason) => problems.push(`${where}: ${reason}`);
  for (const [key, node] of map) {
    const where = `${place}.${safe(key)}`;
    if (key === 'format') {
      if (!isString(node)) add(where, 'format must be a string');
      else if (node.value !== FORMAT) add(where, `format must be ${FORMAT}`);
    } else if (key === 'stage') {
      if (!isString(node)) add(where, 'stage must be a string');
      else if (!STAGE.test(node.value)) add(where, 'stage must be 1 to 32 letters or digits');
    } else if (key === 'taken_at') {
      const match = isString(node) ? TAKEN_AT.exec(node.value) : null;
      if (!isString(node)) add(where, 'taken_at must be a string');
      else if (match === null) add(where, 'taken_at must be a UTC time of the form YYYY-MM-DDTHH:MM:SSZ');
      else if (!realTime(match)) add(where, 'taken_at must be a real calendar date and time');
    } else if (key === 'entries') {
      if (node.type !== 'array') add(where, 'entries must be a list');
      else if (node.items.length === 0) add(where, 'entries must hold at least one entry');
      else node.items.forEach((item, index) => checkEntry(item, `${where}[${index}]`, problems));
    } else add(where, 'unknown key');
  }
  for (const key of TOP_KEYS) if (!map.has(key)) add(`${place}.${key}`, 'missing key');
}

function checkEntry(entry, place, problems) {
  const add = (where, reason) => problems.push(`${where}: ${reason}`);
  if (entry.type !== 'object') { add(place, 'an entry must be an object'); return; }
  // An entry of the removed source is one line, the closed rule with a note, and nothing else is said about that entry.
  const source = entry.map.get('source');
  if (source !== undefined && isString(source) && source.value === REMOVED_SOURCE) {
    add(`${place}.source`, `source must be one of ${SOURCES.join(', ')} (${REMOVED_SOURCE} is no longer accepted)`);
    return;
  }
  for (const [key, node] of entry.map) {
    const where = `${place}.${safe(key)}`;
    if (key === 'source') {
      if (!isString(node) || !SOURCES.includes(node.value)) add(where, `source must be one of ${SOURCES.join(', ')}`);
    } else if (key === 'tool') {
      if (!isString(node) || !TOOLS.includes(node.value)) add(where, `tool must be one of ${TOOLS.join(', ')}`);
    } else if (key === 'session_id') {
      if (!isNull(node) && !(isString(node) && SESSION_ID.test(node.value))) add(where, 'session_id must be 1 to 64 letters, digits, _ or -, or null');
    } else if (key === 'tag') {
      if (!(isString(node) && TAG_CHARACTERS.test(node.value) && TAG.test(node.value))) add(where, isNull(node) ? 'tag must be a ticket tag, not null' : 'tag must be a ticket tag');
    } else if (key === 'model') {
      const value = isString(node) ? node.value : '';
      if (!(isString(node) && value.length <= MODEL_MAX && MODEL.test(value) && !value.includes('..') && !value.split('/').includes('.'))) add(where, isNull(node) ? 'model must be a model id, not null' : 'model must be a model id');
    } else if (COUNT_KEYS.includes(key)) {
      if (!isNull(node) && !wholeNumber(node, MAX_COUNT)) add(where, `${key} must be a whole number written in digits, at most 9007199254740991, or null`);
    } else if (key === 'plan_percent_used') {
      if (!isNull(node) && !wholeNumber(node, 100n)) add(where, 'plan_percent_used must be a whole number from 0 to 100, or null');
    } else if (key === 'plan_window') {
      if (!isNull(node) && !(isString(node) && WINDOWS.includes(node.value))) add(where, 'plan_window must be session, week or null');
    } else add(where, 'unknown key');
  }
  for (const key of ENTRY_KEYS) if (!entry.map.has(key)) add(`${place}.${key}`, 'missing key');
}

// The problems of a text, one `<place>: <reason>` string each; [] when the file is valid.
export function checkReading(text) {
  if (typeof text !== 'string') return ['$: not valid JSON (not text)'];
  if (text.charCodeAt(0) === 0xFEFF) return ['$: a byte order mark is not allowed'];
  let parsed;
  try { parsed = parse(text); } catch (error) {
    if (!(error instanceof ParseError)) throw error;
    return [error.message === 'nested too deeply' ? '$: nested too deeply' : `$: not valid JSON (${error.message})`];
  }
  const problems = parsed.repeated.map(place => `${place}: repeated key`);
  if (parsed.root.type !== 'object') return [...problems, '$: the file must be an object'];
  checkTop(parsed.root.map, '$', problems);
  return problems;
}

// ---- The command line ----
function readFile(argv) {
  if (argv.length !== 2 || argv[0] !== '--file' || argv[1] === '') throw new UsageError('usage: usage-reading.mjs --file <path>');
  let info;
  try { info = statSync(argv[1]); } catch { throw new UsageError('cannot read the file'); }
  if (!info.isFile()) throw new UsageError('the file is not a regular file');
  if (info.size > MAX_BYTES) throw new UsageError('the file is over 1 MiB');
  try { return readFileSync(argv[1], 'utf8'); } catch { throw new UsageError('cannot read the file'); }
}

export function main(argv, stdout = process.stdout, stderr = process.stderr) {
  try {
    const found = checkReading(readFile(argv));
    stdout.write(found.length === 0 ? 'usage-reading: no problems\n' : found.map(line => `usage-reading: problem: ${line}\n`).join(''));
    return found.length === 0 ? 0 : 1;
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    stderr.write(`usage-reading: ${error.message}\n`);
    return 2;
  }
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = main(process.argv.slice(2));
