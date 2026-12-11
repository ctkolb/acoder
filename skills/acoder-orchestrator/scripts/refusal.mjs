#!/usr/bin/env node
// The provider-filter detection of acoder (S6, item 7, #41): did a provider stop a review? It reads text, a file or an exit code and answers with a
// verdict. It never writes a file, never starts a process, never sends a message and never reads the ledger or the environment. Node built-ins only.
// The role text's PROVIDER FILTER section says when to run it.
//
//   node refusal.mjs detect --role <ROLE> --tag <tag> [--tool claude|codex --log <file> [--exit-code <n>] --end-marker true|false]
//                           [--report <json file>] [--owner-message-file <file>] [--table <file>]
//
// Prints `block <step>`, `ask` or `not-applicable`, one line, exit 0. Exit 2: usage error (one line on standard error, nothing printed on standard
// output, nothing opened before every argument was checked). The owner's words go in a file so that no shell quoting touches them.
//
// The table refusal-patterns.json holds, for each tool, literal case-sensitive text and an optional exit code. Where each string comes from:
//   claude `"stop_reason":"refusal"`: the tool's documentation (the Agent SDK's stop reasons; the API's refusal stop reason). It is DOCUMENTED, never
//     OBSERVED: no run of `claude` has printed it, and the exit code of a refusal is unknown, so none is required.
//   codex `This content was flagged for possible cybersecurity risk` and `cyber_policy`: RECORDED, from a refusal of a codex session of 2026-11-26
//     that the owner supplied. The form of that refusal in the standard output of `codex exec --json` is NOT recorded. No exit code is required.
// Nothing else may be added without a recorded or documented source.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const FORMAT = 'acoder-refusal-patterns/1';
export const TOOLS = Object.freeze(['claude', 'codex']);
export const REASON = 'provider filter';
export const OWNER_PHRASE = 'blocked by provider filter';
export const DEFAULT_TABLE = fileURLToPath(new URL('./refusal-patterns.json', import.meta.url));
const OWNER_TRIM = /^[ \t\r\n]+|[ \t\r\n]+$/g;
const USAGE = 'usage: refusal.mjs detect --role <ROLE> --tag <tag> [--tool claude|codex --log <file> [--exit-code <n>] --end-marker true|false]'
  + ' [--report <json file>] [--owner-message-file <file>] [--table <file>]';

class UsageError extends Error {}

const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const sameKeys = (object, keys) => Object.keys(object).sort().join() === [...keys].sort().join();

// Parses and validates the closed shape; throws on anything else.
export function loadPatterns(text) {
  let table;
  try { table = JSON.parse(text); } catch { throw new Error('the pattern table is not valid JSON'); }
  if (!isObject(table) || !sameKeys(table, ['format', 'tools'])) throw new Error('the pattern table must have exactly the keys format and tools');
  if (table.format !== FORMAT) throw new Error(`the pattern table format must be ${FORMAT}`);
  if (!isObject(table.tools) || !sameKeys(table.tools, TOOLS)) throw new Error(`tools must have exactly ${TOOLS.join(' and ')}`);
  for (const tool of TOOLS) {
    const entry = table.tools[tool];
    if (!isObject(entry) || !sameKeys(entry, ['patterns', 'exit_code'])) throw new Error(`${tool} must have exactly the keys patterns and exit_code`);
    if (!Array.isArray(entry.patterns) || entry.patterns.some(pattern => typeof pattern !== 'string' || pattern === '')) throw new Error(`${tool}: patterns must be a list of non-empty strings`);
    if (new Set(entry.patterns).size !== entry.patterns.length) throw new Error(`${tool}: patterns must be unique`);
    if (entry.exit_code !== null && !(Number.isInteger(entry.exit_code) && entry.exit_code >= 0 && entry.exit_code <= 255)) throw new Error(`${tool}: exit_code must be null or a whole number from 0 to 255`);
  }
  return table;
}

// Only the named tool's entry is used. A required exit code must equal the observed one; null means any code. Literal, case-sensitive.
export function matchLog({ tool, log, exitCode, table }) {
  const entry = TOOLS.includes(tool) && own(table.tools, tool) ? table.tools[tool] : null;
  if (entry === null || typeof log !== 'string') return { match: false, pattern: null };
  if (entry.exit_code !== null && exitCode !== entry.exit_code) return { match: false, pattern: null };
  const pattern = entry.patterns.find(candidate => log.includes(candidate));
  return pattern === undefined ? { match: false, pattern: null } : { match: true, pattern };
}

function reportBlocked(report) {
  if (typeof report !== 'string') return false;
  let value;
  try { value = JSON.parse(report); } catch { return false; }
  return isObject(value) && value.status === 'blocked' && Array.isArray(value.not_checked) && value.not_checked[0] === REASON;
}

function ownerSaysBlocked(message, tag) {
  if (typeof message !== 'string') return false;
  const trimmed = message.replace(OWNER_TRIM, '');
  return trimmed === OWNER_PHRASE || trimmed === `${OWNER_PHRASE} ${tag}`;
}

// The steps are tried in order, and a step is tried only when the one before it did not decide.
export function detect({ role, tag, tool, log, exitCode, endMarkerFound, report, ownerMessage, table }) {
  if (role !== 'REVIEWER') return { verdict: 'not-applicable' };
  if (endMarkerFound === false && matchLog({ tool, log, exitCode, table }).match) return { verdict: 'block', step: 1, reason: REASON };
  if (reportBlocked(report)) return { verdict: 'block', step: 2, reason: REASON };
  if (ownerSaysBlocked(ownerMessage, tag)) return { verdict: 'block', step: 3, reason: REASON };
  return { verdict: 'ask', step: 4 };
}

const FLAGS = {
  '--role': 'role', '--tag': 'tag', '--tool': 'tool', '--log': 'log', '--exit-code': 'exitCode', '--end-marker': 'endMarker',
  '--report': 'report', '--owner-message-file': 'ownerMessageFile', '--table': 'table',
};

// Checks every argument before anything is opened.
export function parseArguments(argv) {
  if (argv[0] !== 'detect') throw new UsageError('the only command is detect');
  const values = {};
  for (let i = 1; i < argv.length; i += 2) {
    const key = own(FLAGS, argv[i]) ? FLAGS[argv[i]] : undefined;
    if (key === undefined) throw new UsageError(`unknown argument ${JSON.stringify(argv[i])}`);
    if (argv[i + 1] === undefined || own(FLAGS, argv[i + 1])) throw new UsageError(`${argv[i]} needs a value`);
    if (key in values) throw new UsageError(`${argv[i]} was given twice`);
    values[key] = argv[i + 1];
  }
  for (const required of ['role', 'tag']) if (!(required in values)) throw new UsageError(`missing --${required}`);
  if (!['REVIEWER', 'BUILDER', 'ORCHESTRATOR'].includes(values.role)) throw new UsageError('--role must be REVIEWER, BUILDER or ORCHESTRATOR');
  const group = ['tool', 'log', 'endMarker'].filter(key => key in values);
  if (group.length !== 0 && group.length !== 3) throw new UsageError('--tool, --log and --end-marker go together');
  if (group.length === 3 && !TOOLS.includes(values.tool)) throw new UsageError('--tool must be claude or codex');
  if ('endMarker' in values && values.endMarker !== 'true' && values.endMarker !== 'false') throw new UsageError('--end-marker must be true or false');
  if ('exitCode' in values && !('log' in values)) throw new UsageError('--exit-code goes with --log');
  if ('exitCode' in values && !/^(0|[1-9][0-9]{0,2})$/.test(values.exitCode)) throw new UsageError('--exit-code must be a whole number from 0 to 255');
  if ('exitCode' in values && Number(values.exitCode) > 255) throw new UsageError('--exit-code must be a whole number from 0 to 255');
  return values;
}

function readText(file, flag) {
  try { return readFileSync(file, 'utf8'); } catch { throw new UsageError(`${flag}: cannot read ${JSON.stringify(file)}`); }
}

export function main(argv, stdout = process.stdout, stderr = process.stderr) {
  try {
    const values = parseArguments(argv);
    let table;
    try { table = loadPatterns(readText(values.table ?? DEFAULT_TABLE, '--table')); } catch (error) {
      throw error instanceof UsageError ? error : new UsageError(`--table: ${error.message}`);
    }
    const verdict = detect({
      role: values.role, tag: values.tag, tool: values.tool, table,
      log: 'log' in values ? readText(values.log, '--log') : null,
      exitCode: 'exitCode' in values ? Number(values.exitCode) : null,
      endMarkerFound: 'endMarker' in values ? values.endMarker === 'true' : null,
      report: 'report' in values ? readText(values.report, '--report') : null,
      ownerMessage: 'ownerMessageFile' in values ? readText(values.ownerMessageFile, '--owner-message-file') : null,
    });
    stdout.write(verdict.verdict === 'block' ? `block ${verdict.step}\n` : verdict.verdict === 'ask' ? 'ask\n' : 'not-applicable\n');
    return 0;
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    stderr.write(`refusal: ${error.message} (${USAGE})\n`);
    return 2;
  }
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = main(process.argv.slice(2));
