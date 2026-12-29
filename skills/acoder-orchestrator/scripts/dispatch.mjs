#!/usr/bin/env node
// The dispatch helper of acoder (S4, item 5): the orchestrator starts one role process for one ticket, after the owner's yes or under the owner's
// `Dispatch standing:` line (v0.4.0). It builds the command line and the settings files from closed tables, starts the tool as a detached supervisor,
// and writes a record of the run. It reads the ledger and never writes it, never sends a message, never pushes, and has no timer. Node built-ins only.
// The role text's PROCESS DISPATCH and STANDING START sections say when to run it.
//
//   node dispatch.mjs offer --config <path> --role BUILDER|REVIEWER --model "<name>" --effort <word> --tag <tag> --tier LOW|STANDARD|HIGH
//                           [--fallback-of <tag> | --follow-up-of <tag> | --retry-of <tag>]
//   node dispatch.mjs run   --config <path> --ticket <path> --tag <tag> --model "<name>" --effort <word> --basis asked|standing
//                           --offered "<tool> <x.y.z> <model id> <effort>" [--forbid <path>]... [--skills-dir <path>] [--sandbox <mode>]
//   node dispatch.mjs supervise <path of dispatch-<tag>.json>        (internal: started by `run`, never by a role)
//
// Exit codes: 0 answered or started, 2 usage error (nothing done), 3 refused (one line `dispatch: refused: <reason>`, nothing started).
// The environment is read in the command-line entry only; every other function takes it as an argument.
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  accessSync, closeSync, constants, copyFileSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync,
  writeFileSync, writeSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// ---- The closed tables ----
// The model names a ticket may be run with: the only place in tracked files that holds model ids (F23).
export const MODELS = Object.freeze({
  'Claude Sonnet 5.5': Object.freeze({ tool: 'claude', id: 'claude-sonnet-5-5' }),
  'GPT-6.2 Sol': Object.freeze({ tool: 'codex', id: 'gpt-6.2-sol' }),
});
// The version each tool was recorded with (r22, r24); a different version is manual dispatch (F24).
export const TOOL_VERSIONS = Object.freeze({ claude: '2.1.325 (Claude Code)', codex: 'codex-cli 0.169.0' });
// The two variables a dispatched process never gets (F1, DoD 4): it never sends; the orchestrator sends its event.
export const ENV_REMOVED = Object.freeze(['ACODER_PUSHOVER_TOKEN', 'ACODER_PUSHOVER_USER']);
// What each tool does not enforce for a reviewer (Q9, C4.9): printed by `offer` and held in the reviewer text.
export const NOT_ENFORCED = Object.freeze({
  claude: 'reads of anything not listed; MCP tools and hooks; the effort is not read back; CLAUDE.md of the working directory and its parent loads',
  codex: 'reads of anything not listed; -s is never passed; the permission-profile feature is Beta; a repository under the system temp folder stays writable (the temporary folders of :workspace)',
});
export const OFFER_REASONS = Object.freeze(['no-line', 'declined-line', 'role-manual', 'container-removed', 'model-not-eligible', 'codex-builder',
  'tool-not-found', 'version-differs', 'effort-word', 'config-unreadable']);

const ROLES = ['BUILDER', 'REVIEWER'];
const SETTINGS = ['manual', 'ask'];
const LETTER = { BUILDER: 'B', REVIEWER: 'R' };
const SKILL = { BUILDER: 'acoder-builder', REVIEWER: 'acoder-reviewer' };
const TAG = /^(.+)-([A-Za-z0-9]+)-(B|R)-(PREPARE|SURVEY|BUILD|FIX|AUDIT|SPEC|CODE|CONFIRM_FIX|DIGEST)-r[1-9][0-9]*$/;
// The characters of an incoming ticket tag and its longest length, 41: the limit of the notify helper and of the usage reading (#68).
const TAG_CHARACTERS = /^[A-Za-z0-9._-]{1,41}$/;
// A ledger is read, not written: an entry that an earlier release saved may carry a tag of up to 100 characters, and it must still stop a standing start.
const LEDGER_TAG_CHARACTERS = /^[A-Za-z0-9._-]{1,100}$/;
const EFFORT_WORD = /^[a-z]{1,16}$/;
const THREAD_ID = /^[A-Za-z0-9-]{8,64}$/;
const CURRENT_STATE = /^CURRENT STATE(?:[ \t(]|\r?$)/;
const STDOUT_LIMIT = 8 * 1024 * 1024;
const SIGNALS = ['SIGTERM', 'SIGINT', 'SIGHUP'];
const USAGE = 'usage: dispatch.mjs offer --config <path> --role BUILDER|REVIEWER --model "<name>" --effort <word> --tag <tag> --tier LOW|STANDARD|HIGH'
  + ' [--fallback-of <tag> | --follow-up-of <tag> | --retry-of <tag>]\n'
  + '       dispatch.mjs run --config <path> --ticket <path> --tag <tag> --model "<name>" --effort <word> --basis asked|standing'
  + ' --offered "<tool> <x.y.z> <model id> <effort>" [--forbid <path>]... [--skills-dir <path>] [--sandbox <mode>]\n';
const OFFER_FLAGS = { '--config': 'config', '--role': 'role', '--model': 'model', '--effort': 'effort', '--tag': 'tag', '--tier': 'tier',
  '--fallback-of': 'fallbackOf', '--follow-up-of': 'followUpOf', '--retry-of': 'retryOf' };
const RUN_FLAGS = { '--config': 'config', '--ticket': 'ticket', '--tag': 'tag', '--model': 'model', '--effort': 'effort', '--skills-dir': 'skillsDir', '--sandbox': 'sandbox', '--forbid': 'forbid',
  '--basis': 'basis', '--offered': 'offered' };
const TIERS = ['LOW', 'STANDARD', 'HIGH'];
const BASES = ['asked', 'standing'];
// The three header lines of PROVIDER FILTER, and the link that the named ticket of each must have (K-3, S15a): none for a fallback.
const PROVIDER_LINES = Object.freeze({ 'Fallback of:': null, 'Follow-up of:': 'Fallback of:', 'Retry of:': 'Follow-up of:' });
const PROVIDER_FLAGS = Object.freeze({ fallbackOf: 'Fallback of:', followUpOf: 'Follow-up of:', retryOf: 'Retry of:' });

const own = (table, key) => Object.prototype.hasOwnProperty.call(table, key);
const trimSpaces = text => text.replace(/^ +| +$/g, '');
const lineEnd = line => line.replace(/\r$/, '').replace(/ +$/, '');
const sha256 = data => createHash('sha256').update(data).digest('hex');
const now = () => new Date().toISOString();
// The label of an error: its code when it fits the pattern, else ERROR; never its message.
const errorLabel = error => (typeof error?.code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(error.code) ? error.code : 'ERROR');
// Where the host file system ignores letter case, paths and the names of the context files are compared in lower case (R5 of r32); elsewhere exactly.
const FOLDS_CASE = process.platform === 'darwin' || process.platform === 'win32';
const fold = text => (FOLDS_CASE ? text.toLowerCase() : text);
const reaches = (outer, inner) => {
  const [a, b] = [fold(outer), fold(inner)];
  return b === a || b.startsWith(a.endsWith(path.sep) ? a : `${a}${path.sep}`);
};
const refuse = reason => ({ exitCode: 3, stdout: `dispatch: refused: ${reason}\n` });
const usage = () => ({ exitCode: 2, stdout: USAGE });

// ---- The grammar of the `Dispatch:` line (C4.1) ----
// `lines` are the lines that may hold it (a saved configuration up to its CURRENT STATE line); only a line that starts with `Dispatch:` counts.
// Returns { settings } (a setting of `manual` or `ask` for each role) or { reason }.
export function parseDispatchLine(lines) {
  const found = lines.filter(line => line.startsWith('Dispatch:'));
  if (found.length > 1) return { reason: 'duplicate-line' };
  const settings = Object.fromEntries(ROLES.map(role => [role, 'manual']));
  if (found.length === 0) return { settings };
  const value = lineEnd(found[0]).slice('Dispatch:'.length).replace(/^ +/, '');
  if (value === '') return { reason: 'empty-value' };
  const [base, ...parts] = value.split(';').map(trimSpaces);
  if (!['manual', 'none', 'ask'].includes(base)) return { reason: 'unknown-base' };
  if (base === 'none') return parts.length > 0 ? { reason: 'overrides-after-none' } : { settings };
  const overrides = parts.map(part => {
    const colon = part.indexOf(':');
    return colon === -1 ? { part } : { part, role: part.slice(0, colon), setting: part.slice(colon + 1).replace(/^ +/, '') };
  });
  if (overrides.some(({ part }) => part === '')) return { reason: 'empty-part' };
  if (overrides.some(({ role }) => role === undefined)) return { reason: 'missing-setting' };
  if (overrides.some(({ role }) => !ROLES.includes(role))) return { reason: 'unknown-role' };
  if (overrides.some(({ setting }) => !SETTINGS.includes(setting))) return { reason: 'unknown-setting' };
  if (new Set(overrides.map(({ role }) => role)).size !== overrides.length) return { reason: 'duplicate-role' };
  for (const role of ROLES) settings[role] = base;
  for (const { role, setting } of overrides) settings[role] = setting;
  return { settings };
}

// ---- The grammar of the `Dispatch tools:` line (v0.3.1, D-76) ----
// The owner may add an exact version for each of the two tools. The line is read by the same first-column rule as `Dispatch:` (the caller passes the lines
// above the CURRENT STATE line), and a line in any near form is declined, not guessed at. The built-in versions never go away.
const TOOLS = ['claude', 'codex'];
const VERSION_PART = '(?:0|[1-9][0-9]{0,5})';
const VERSION = new RegExp(`^${VERSION_PART}\\.${VERSION_PART}\\.${VERSION_PART}$`);
// What each tool prints for `--version`, round the number: made from the owner's number, and read back for the line a refusal proposes.
const FIXED_TEXT = Object.freeze({
  claude: Object.freeze({ make: number => `${number} (Claude Code)`, read: /^(\S+) \(Claude Code\)$/ }),
  codex: Object.freeze({ make: number => `codex-cli ${number}`, read: /^codex-cli (\S+)$/ }),
});
// The value of an owner line: { reason }, { entries } (trimmed, not yet checked) or {} for no line or `none`. `key` is the spelling, `word` the pattern of its second word.
// A near miss is a line with the same words in another form: with a colon after them, or without one when what follows has the shape of an entry (`shape`);
// a prose line that merely begins with the words is ordinary text.
function ownerLine(lines, key, word, shape) {
  const near = new RegExp(`^\\s*dispatch\\s+${word}\\s*(?::|${shape})`, 'i');
  const found = lines.filter(line => line.startsWith(`${key}:`));
  if (lines.some(line => !line.startsWith(`${key}:`) && near.test(line))) return { reason: 'not-read-form' };
  if (found.length > 1) return { reason: 'duplicate-line' };
  if (found.length === 0) return {};
  const value = lineEnd(found[0]).slice(key.length + 1).replace(/^ +/, '');
  if (value === '') return { reason: 'empty-value' };
  return value === 'none' ? {} : { entries: value.split(';').map(trimSpaces) };
}
// Returns { versions } (the owner's number for a tool, possibly none) or { reason }.
export function parseToolsLine(lines) {
  const read = ownerLine(lines, 'Dispatch tools', 'tools?', '\\s+(?:claude|codex)(?:\\s|$)');
  if (read.reason !== undefined) return { reason: read.reason };
  const versions = {};
  for (const entry of read.entries ?? []) {
    if (entry === '') return { reason: 'empty-entry' };
    const parts = entry.split(' ');
    if (parts.length !== 2) return { reason: 'bad-entry' };
    const [tool, number] = parts;
    if (!TOOLS.includes(tool)) return { reason: 'unknown-tool' };
    if (own(versions, tool)) return { reason: 'duplicate-tool' };
    if (!VERSION.test(number)) return { reason: 'bad-version' };
    versions[tool] = number;
  }
  return { versions };
}
// Where a version that a tool printed comes from: `built-in`, `owner-line` or null. Whole-string equality only; the owner's line adds a version and removes none.
export function versionSource(tool, found, versions = {}) {
  if (found === TOOL_VERSIONS[tool]) return 'built-in';
  return own(versions, tool) && found === FIXED_TEXT[tool].make(versions[tool]) ? 'owner-line' : null;
}
const declinedClause = (line, parsed) => (parsed.reason === undefined ? '' : `; the ${line} line was not used (${parsed.reason})`);
// The refusal for a version that is not accepted: the value found, the line the owner would add, and a declined line said once. The text a tool printed is
// repeated only when it has exactly the fixed shape of that tool's version text with a valid three-part number; any other text is not shown.
function versionRefusal(tool, found, tools) {
  const number = typeof found === 'string' ? FIXED_TEXT[tool].read.exec(found)?.[1] : undefined;
  const shown = number !== undefined && VERSION.test(number);
  const advice = shown ? `add the PROJECT line "Dispatch tools: ${tool} ${number}"`
    : `add a "Dispatch tools: ${tool} <x.y.z>" line with the exact three-part version`;
  return `version-differs: ${shown ? `found "${found}"` : 'found a version that is not shown'}; ${advice}${declinedClause('Dispatch tools:', tools)}`;
}

// ---- The grammar of the `Dispatch models:` line (v0.3.1, D-76) ----
// `<name>: <tool> <id>` entries: the owner maps an extra model name to a tool and an id. A name that is built in is declined, also restated, and so is one that
// differs from a built-in or an earlier name only in letter case; the built-in table is never changed.
const MODEL_NAME = /^[A-Za-z0-9.-]+(?: [A-Za-z0-9.-]+)*$/;
const MODEL_ID = /^[a-z0-9][a-z0-9.-]{0,63}$/;
const validName = name => typeof name === 'string' && name.length <= 48 && MODEL_NAME.test(name);
// Returns { models } (name to { tool, id }) or { reason }.
export function parseModelsLine(lines) {
  const read = ownerLine(lines, 'Dispatch models', 'models?', '\\s+[^:]*:\\s*(?:claude|codex)\\s');
  if (read.reason !== undefined) return { reason: read.reason };
  const models = {};
  for (const entry of read.entries ?? []) {
    if (entry === '') return { reason: 'empty-entry' };
    const colon = entry.indexOf(':');
    if (colon === -1) return { reason: 'missing-colon' };
    const name = entry.slice(0, colon);
    if (!validName(name)) return { reason: 'bad-name' };
    const parts = entry.slice(colon + 1).replace(/^ +/, '').split(' ');
    if (parts.length !== 2) return { reason: 'bad-entry' };
    const [tool, id] = parts;
    if (!TOOLS.includes(tool)) return { reason: 'unknown-tool' };
    if (!MODEL_ID.test(id)) return { reason: 'bad-id' };
    const folded = name.toLowerCase();
    if (Object.keys(MODELS).some(builtIn => builtIn.toLowerCase() === folded)) return { reason: 'built-in-name' };
    if (Object.keys(models).some(known => known.toLowerCase() === folded)) return { reason: 'duplicate-name' };
    models[name] = { tool, id };
  }
  return { models };
}
// The tool and id of a model name and where the mapping comes from: the built-in table first, then the owner's names; null when the name is in neither.
export function resolveModel(name, owner = {}) {
  if (own(MODELS, name)) return { ...MODELS[name], source: 'built-in' };
  return own(owner, name) ? { ...owner[name], source: 'owner-line' } : null;
}
function modelRefusal(name, models) {
  const advice = validName(name) ? `"${name}" is not built in; add the PROJECT line "Dispatch models: ${name}: <tool> <id>"`
    : 'the model name is not shown; add a "Dispatch models: <name>: <tool> <id>" line with a valid name';
  return `model-not-eligible: ${advice}${declinedClause('Dispatch models:', models)}`;
}
// What became of an owner line, for the record: `used` (at least one entry), `none` (no line, or `none`) or `declined: <reason id>`.
const ownerStatus = (parsed, entries) => (parsed.reason !== undefined ? `declined: ${parsed.reason}` : Object.keys(entries ?? {}).length > 0 ? 'used' : 'none');
// One note for each owner line that was declined and that the answer itself does not already name.
const declinedNotes = (owner, answer) => owner.filter(({ line, parsed }) => parsed.reason !== undefined && !answer.includes(`the ${line} line was not used`))
  .map(({ line, parsed }) => `dispatch: note ${line} not used (${parsed.reason})\n`).join('');

// ---- The grammar of the `Dispatch standing:` line (v0.4.0, G-1 to G-3) ----
// `<ROLE> <tier>[, <tier>][; <ROLE> <tier>[, <tier>]]`: the owner's yes, given in advance, for LOW and STANDARD tickets of the listed roles. Read by the
// first-column rule of the other owner lines; a line in any other form grants nothing. Returns { grants, present } or { reason }.
const STANDING_TIERS = ['LOW', 'STANDARD'];
export function parseStandingLine(lines) {
  const read = ownerLine(lines, 'Dispatch standing', 'standing', '\\s+(?:builder|reviewer)(?:\\s|$)');
  if (read.reason !== undefined) return { reason: read.reason };
  const grants = { BUILDER: [], REVIEWER: [] };
  const listed = [];
  for (const entry of read.entries ?? []) {
    if (entry === '') return { reason: 'empty-entry' };
    const space = entry.indexOf(' ');
    if (space === -1) return { reason: 'missing-tiers' };
    const role = entry.slice(0, space);
    if (!ROLES.includes(role)) return { reason: 'unknown-role' };
    if (listed.includes(role)) return { reason: 'duplicate-role' };
    listed.push(role);
    const seen = [];
    for (const tier of entry.slice(space + 1).split(',').map(trimSpaces)) {
      if (tier === '') return { reason: 'empty-tier' };
      if (tier === 'HIGH') return { reason: 'high-tier' };
      if (!STANDING_TIERS.includes(tier)) return { reason: 'unknown-tier' };
      if (seen.includes(tier)) return { reason: 'duplicate-tier' };
      seen.push(tier);
    }
    grants[role] = STANDING_TIERS.filter(tier => seen.includes(tier));
  }
  return { grants, present: read.entries !== undefined };
}

// ---- The standing evaluation (K-1 to K-4) ----
// The reason ids, in the order they are tested. `offer` tests the ones marked for it; `run` tests the first fourteen at its step 5b and the last four at
// its step 11 (section 5.3 of the stage B sheet; `stage-blocked` was added by r29 F2).
export const STANDING_REASONS = Object.freeze(['line-declined', 'no-standing-line', 'role-not-listed', 'tier-unreadable', 'tier-high', 'tier-not-listed',
  'header-lines', 'plan-mismatch', 'skills-dir-flag', 'stage-mismatch', 'control-not-clean', 'control-temporary', 'control-in-repository', 'control-in-stage',
  'original-not-standing', 'chain-not-allowed', 'stage-blocked', 'cap-reached']);
export const STANDING_CAP = 6;
const OFFER_STANDING = STANDING_REASONS.filter(id => !['tier-unreadable', 'header-lines', 'plan-mismatch', 'skills-dir-flag', 'stage-mismatch'].includes(id));
const RUN_EARLY = STANDING_REASONS.slice(0, 14);
const RUN_LATE = STANDING_REASONS.slice(14);
// The temporary roots of CF-1: a closed list of eight; the TMPDIR of the environment given to a call is added to whatever list is used.
export const TEMPORARY_ROOTS = Object.freeze(['/tmp', '/private/tmp', '/var/tmp', '/private/var/tmp', '/var/folders', '/private/var/folders', '/dev/shm', os.tmpdir()]);
const HELPER_FILE = fileURLToPath(import.meta.url);
// Two stage names are one stage for the count when they are equal in lower case, on every platform (K-2).
export const sameStage = (a, b) => a.toLowerCase() === b.toLowerCase();

// The tier of a ticket header (K-2): exactly one `Stage / round:` line, one `Tier:` declaration in the whole header and in that line, and a value of
// the three; else null (`tier-unreadable`).
function headerTier(header) {
  const rounds = header.map((line, index) => (line.startsWith('Stage / round:') ? index : -1)).filter(index => index !== -1);
  if (rounds.length !== 1) return null;
  const declarations = header.flatMap((line, index) => [...line.matchAll(/\btier\s*:/gi)].map(match => ({ index, at: match.index, text: match[0] })));
  if (declarations.length !== 1 || declarations[0].index !== rounds[0] || declarations[0].text !== 'Tier:') return null;
  const rest = header[rounds[0]].slice(declarations[0].at + 'Tier:'.length);
  const end = rest.indexOf('Run type:');
  const value = (end === -1 ? rest : rest.slice(0, end)).replace(/^[ \t]+|[ \t]+$/g, '');
  return TIERS.includes(value) ? value : null;
}
// A tag of this run's form, with the reviewer letter, the project part and the stage part of the ticket's own tag, that is not the ticket's own tag;
// its length is not looked at here.
function reviewerTagOfStage(text, ownTag) {
  if (!TAG.test(text) || text === ownTag) return false;
  const [, project, stage, letter] = text.match(TAG);
  const own = ownTag.match(TAG);
  return letter === 'R' && project === own[1] && stage === own[2];
}
// A provider tag of a ticket (K-3): such a tag of at most 41 characters. Only such a text is ever used as a part of a file name.
const providerTag = (text, ownTag) => TAG_CHARACTERS.test(text) && reviewerTagOfStage(text, ownTag);
const isProviderLine = text => Object.keys(PROVIDER_LINES).some(key => text.startsWith(key));
const namedBy = (text, line) => text.slice(line.length).replace(/^ +/, '').replace(/ +$/, '');
// The link of a header block (S7, S15a): { line: null } for none, { line, tag } for one valid line, null for anything else.
function headerLink(header, ownTag, role) {
  const found = header.filter(isProviderLine);
  if (found.length === 0) return { line: null };
  if (found.length > 1 || role !== 'REVIEWER') return null;
  const line = Object.keys(PROVIDER_LINES).find(key => found[0].startsWith(key));
  const named = namedBy(found[0], line);
  return providerTag(named, ownTag) ? { line, tag: named } : null;
}
// A provider line of a reviewer ticket, alone or with others, that names a tag over the limit (#68): an asked start is refused for it too, so that it is
// dispatched by hand; a standing start already is, as `header-lines`. Any other malformed link is left as it was.
function linkOverLimit(header, ownTag, role) {
  if (role !== 'REVIEWER') return false;
  return header.filter(isProviderLine).some(text => {
    const named = namedBy(text, Object.keys(PROVIDER_LINES).find(key => text.startsWith(key)));
    return !TAG_CHARACTERS.test(named) && reviewerTagOfStage(named, ownTag);
  });
}
// S7a: one `Planned model and effort:` line whose value begins with `<name>, effort <word>` and then `.`, a space or the end of the line. The orchestrator
// writes it with the full stop (W-9); the reader also takes the other two endings.
function planMatches(header, modelName, effort) {
  const found = header.filter(line => line.startsWith('Planned model and effort:'));
  if (found.length !== 1) return false;
  const value = found[0].slice('Planned model and effort:'.length).replace(/^ +/, '');
  const expected = `${modelName}, effort ${effort}`;
  return value.startsWith(expected) && /^(?:$|[. ])/.test(value.slice(expected.length));
}
// The lines of a ticket file, with one trailing carriage return removed from each: the same reader for a ticket and for a named ticket (F6 of r23).
const ticketLinesOf = text => text.split('\n').map(line => line.replace(/\r$/, ''));
const headerOf = lines => { const empty = lines.indexOf(''); return empty === -1 ? lines : lines.slice(0, empty); };

// The fixed rule of a record file (K-4): read as a record when it is a regular file (never a link) whose content is a JSON object whose `start_basis` is
// exactly `standing` or `asked`; every other record file is unreadable (basis null).
function recordAt(file) {
  try {
    if (!lstatSync(file).isFile()) return { basis: null, value: null };
    const value = asObject(readFileSync(file, 'utf8'));
    return value !== null && BASES.includes(value.start_basis) ? { basis: value.start_basis, value } : { basis: null, value: null };
  } catch { return { basis: null, value: null }; }
}
// S15: a launched standing start of the named ticket: a standing record whose tag is exactly that ticket's tag (F1 of r25) and that says ended with an exit
// code and no signal, or a signal and no exit code (F6 of r23).
const launchedStanding = ({ basis, value }, named) => basis === 'standing' && value.tag === named && value.state === 'ended'
  && ((Number.isInteger(value.exit_code) && value.signal === null) || (value.exit_code === null && typeof value.signal === 'string' && value.signal !== ''));
// S15a: the link of the named ticket, read from its ticket file in the stage folder (a regular file, never a link): its line, or null when the header
// is not a valid header of that tag (an invalid header equals no required value).
function namedLink(stageFolder, named) {
  const file = path.join(stageFolder, `ticket-${named}.md`);
  let lines;
  try {
    if (!lstatSync(file).isFile()) return undefined;
    lines = ticketLinesOf(readFileSync(file, 'utf8'));
  } catch { return undefined; }
  if (lines[0] !== `TICKET ${named}` || !lines[1]?.startsWith('To: REVIEWER')) return undefined;
  const link = headerLink(headerOf(lines), named, 'REVIEWER');
  return link === null ? undefined : link.line;
}
// K-4: the standing starts of a stage, counted from the dispatch records of every folder directly in the mailbox whose name is the same stage. A record read
// as `asked` does not count; every other record file does. A listing that fails, or an entry of the stage's name that is not a real folder, gives the cap.
function standingCount(mailbox, stage) {
  let names;
  try { names = readdirSync(mailbox); } catch { return STANDING_CAP; }
  let count = 0;
  for (const name of names.filter(entry => sameStage(entry, stage))) {
    const folder = path.join(mailbox, name);
    let files;
    try {
      if (!lstatSync(folder).isDirectory()) return STANDING_CAP;
      files = readdirSync(folder);
    } catch { return STANDING_CAP; }
    for (const file of files) if (file.startsWith('dispatch-') && file.endsWith('.json') && recordAt(path.join(folder, file)).basis !== 'asked') count += 1;
  }
  return count;
}

// Item 3 of the stop list, as far as the ledger shows it (r29 F2): an entry of this stage in the state `blocked` or `rework` that no ticket supersedes
// (`superseded_by` is not a tag). A ledger that cannot be read holds it; in `offer` a ledger that does not exist yet does not, and neither does the entry
// that `--fallback-of` or `--retry-of` names, which the orchestrator records superseded when it writes that successor. It only adds a refusal.
function stageBlocked(c) {
  let list;
  try { list = JSON.parse(regularText(path.join(c.mailbox, 'orchestrator', 'tickets.json')))?.tickets; } catch (error) { return !(c.offer && error?.code === 'ENOENT'); }
  if (!Array.isArray(list)) return true;
  const exempt = c.offer && ['Fallback of:', 'Retry of:'].includes(c.line) ? c.named : undefined;
  return list.some(entry => {
    const parts = typeof entry?.tag === 'string' && LEDGER_TAG_CHARACTERS.test(entry.tag) ? entry.tag.match(TAG) : null;
    return parts !== null && sameStage(parts[2], c.stage) && ['blocked', 'rework'].includes(entry.state)
      && !(typeof entry.superseded_by === 'string' && entry.superseded_by !== '') && entry.tag !== exempt;
  });
}

// The resolved form of a path: its own real path, or that of its nearest existing ancestor joined with the rest; null when nothing resolves.
function resolvedForm(p) {
  const rest = [];
  for (let current = p; ;) {
    try { return path.join(realpathSync.native(current), ...rest); } catch { /* not there: try the folder that holds it */ }
    const parent = path.dirname(current);
    if (parent === current) return null;
    rest.unshift(path.basename(current));
    current = parent;
  }
}
const formsOf = p => [...new Set([p, resolvedForm(p)].filter(form => form !== null))];
// CF-1 to CF-3: a path lies under a folder when, as given or resolved, it is that folder or lies inside it, for the folder as given or resolved.
function under(folder, p) {
  let real = null;
  try { real = realpathSync.native(folder); } catch { /* the folder as given only */ }
  return [...new Set([folder, real].filter(form => form !== null))].some(outer => formsOf(p).some(form => reaches(outer, form)));
}
// CF-3: a control file that lies inside the mailbox lies directly in it or directly in its `orchestrator` folder.
function inStage(mailbox, file) {
  let real = null;
  try { real = realpathSync.native(mailbox); } catch { /* as given only */ }
  return [...new Set([mailbox, real].filter(form => form !== null))].some(outer => formsOf(file).some(form => reaches(outer, form)
    && ![outer, path.join(outer, 'orchestrator')].some(allowed => fold(path.dirname(form)) === fold(allowed))));
}
// S11: in `offer` a missing `orchestrator` folder or ledger passes (the first ticket makes them); only a path that does not exist is missing (F14 of r23).
function kindProblem(p, wanted, missingPasses) {
  try {
    const found = lstatSync(p);
    return wanted === 'folder' ? !found.isDirectory() : !found.isFile();
  } catch (error) { return !(missingPasses && error?.code === 'ENOENT'); }
}

// One function for `offer` and `run`: the first reason id of `ids` that holds, in the order of STANDING_REASONS, or null. `c` holds what each test reads.
function standingProblem(c, ids) {
  const tests = {
    'line-declined': () => c.standing.reason !== undefined,
    'no-standing-line': () => !c.standing.present,
    'role-not-listed': () => c.standing.grants[c.role].length === 0,
    'tier-unreadable': () => c.tier === null,
    'tier-high': () => c.tier === 'HIGH',
    'tier-not-listed': () => !c.standing.grants[c.role].includes(c.tier),
    'header-lines': () => c.link === null,
    'plan-mismatch': () => !planMatches(c.header, c.modelName, c.effort),
    'skills-dir-flag': () => c.skillsDirFlag,
    'stage-mismatch': () => c.folderName !== c.stage || ['orchestrator', 'checkouts'].includes(c.stage.toLowerCase()),
    'control-not-clean': () => !isClean(c.config) || kindProblem(c.config, 'file', false) || c.mailbox === null || c.repository === null
      || kindProblem(path.join(c.mailbox, 'orchestrator'), 'folder', c.offer) || kindProblem(path.join(c.mailbox, 'orchestrator', 'tickets.json'), 'file', c.offer),
    'control-temporary': () => {
      const roots = [...(c.temporaryRoots ?? TEMPORARY_ROOTS), ...(typeof c.env.TMPDIR === 'string' && path.isAbsolute(c.env.TMPDIR) ? [c.env.TMPDIR] : [])];
      return [c.mailbox, c.config, HELPER_FILE, c.rolePath, c.repository].some(p => roots.some(root => under(root, p)));
    },
    'control-in-repository': () => [c.mailbox, c.config, HELPER_FILE, c.rolePath].some(p => under(c.repository, p)) || under(c.mailbox, c.repository),
    'control-in-stage': () => [c.config, HELPER_FILE, c.rolePath].some(p => inStage(c.mailbox, p)),
    'original-not-standing': () => c.named !== undefined && !launchedStanding(recordAt(path.join(c.stageFolder, `dispatch-${c.named}.json`)), c.named),
    'chain-not-allowed': () => c.named !== undefined && namedLink(c.stageFolder, c.named) !== PROVIDER_LINES[c.line],
    'stage-blocked': () => stageBlocked(c),
    'cap-reached': () => (c.count = standingCount(c.mailboxOfStage, c.stage)) >= STANDING_CAP,
  };
  return STANDING_REASONS.find(id => ids.includes(id) && tests[id]()) ?? null;
}

// ---- Arguments ----
function parseFlags(argv, flags, repeatable = []) {
  const values = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = own(flags, argv[i]) ? flags[argv[i]] : undefined;
    if (key === undefined || i + 1 >= argv.length) return null;
    if (repeatable.includes(key)) (values[key] ??= []).push(argv[i + 1]);
    else if (key in values) return null;
    else values[key] = argv[i + 1];
  }
  return values;
}

// ---- Files ----
const linesOfText = text => text.split('\n');
// Only a regular file is read (a link to one is followed): a named pipe or a device is never opened, so a read cannot wait for a writer (F2 of r25).
function readLines(file) {
  try { return statSync(file).isFile() ? linesOfText(readFileSync(file, 'utf8')) : null; } catch { return null; }
}
// The text of a regular file (a link to one is followed), for the ticket and the ledger: a named pipe, a device or a folder is never opened, so a read
// cannot wait for a writer (r29 F1); it throws instead, as a read that fails does.
function regularText(file) {
  if (!statSync(file).isFile()) throw Object.assign(new Error('not a regular file'), { code: 'ENOTREG' });
  return readFileSync(file, 'utf8');
}
// The PROJECT part of a saved configuration: the lines before the first CURRENT STATE line.
function projectLines(file) {
  const lines = readLines(file);
  if (lines === null) return null;
  const state = lines.findIndex(line => CURRENT_STATE.test(line));
  return state === -1 ? lines : lines.slice(0, state);
}
// A reviewer is never run as a process when ANY line that begins with exactly `Reviewer dispatch:` says container (R2 of r32); read case-sensitively.
const reviewerContainer = lines => lines.some(line => line.startsWith('Reviewer dispatch:') && /^container\b/.test(lineEnd(line).slice('Reviewer dispatch:'.length).replace(/^ +/, '')));
const valueOf = (lines, key) => {
  const found = lines.filter(line => line.startsWith(key));
  return found.length === 1 ? lineEnd(found[0]).slice(key.length).replace(/^ +/, '') : null;
};

// A path is clean when it is absolute, has no `..`, no trailing slash, no quote, backslash or control character, and is already resolved.
function isClean(p) {
  if (typeof p !== 'string' || !path.isAbsolute(p) || p.split('/').includes('..') || (p.length > 1 && p.endsWith('/'))) return false;
  if (/["\\\u0000-\u001f\u007f]/.test(p)) return false;
  // The native realpath gives the name as the file system holds it, so a path in other letters is judged by the fold and not by the spelling.
  try { return fold(realpathSync.native(p)) === fold(p); } catch { return false; }
}
const isFolder = p => { try { return statSync(p).isDirectory(); } catch { return false; } };
const present = p => { try { lstatSync(p); return true; } catch { return false; } };
const isRegularFile = p => { try { return lstatSync(p).isFile(); } catch { return false; } };
// The names in a folder; a folder that cannot be read counts as holding something.
const namesIn = dir => { try { return readdirSync(dir); } catch { return ['(unreadable)']; } };
// A `.claude` that would load: one that is not a real folder, or holds anything but the one file `.cc-writes` that the tool itself makes (D-62, D-63). Never follows a link.
function holdsContext(folder) {
  let found = null;
  try { found = lstatSync(folder); } catch { return false; }
  // The one entry that may be there is the regular file `.cc-writes`: a folder or a link of that name, whatever it points to, is not it (F5 of r34).
  return !found.isDirectory() || namesIn(folder).some(name => fold(name) !== '.cc-writes' || !isRegularFile(path.join(folder, name)));
}

// The environment a tool gets: the helper's own minus exactly the two notification variables (F1).
export const toolEnv = env => Object.fromEntries(Object.entries(env).filter(([name]) => !ENV_REMOVED.includes(name)));

// The tool is found by a scan of PATH for an executable file: no shell, no `command -v`.
function findTool(name, env) {
  for (const dir of String(env.PATH ?? '').split(path.delimiter)) {
    if (dir === '' || !path.isAbsolute(dir)) continue;
    const candidate = path.join(dir, name);
    try {
      if (!statSync(candidate).isFile()) continue;
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch { /* not here */ }
  }
  return null;
}
function versionOf(tool, env) {
  const result = spawnSync(tool, ['--version'], { env: toolEnv(env), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  // Only one conventional line ending is removed: any other leading or trailing character, a space included, makes the text a different version.
  return result.error || result.status !== 0 ? null : String(result.stdout).replace(/\r?\n$/, '');
}

// ---- offer: asked BEFORE the ticket exists ----
export async function offer(argv, env, options = {}) {
  const values = parseFlags(argv, OFFER_FLAGS);
  if (values === null || ['config', 'role', 'model', 'effort', 'tag', 'tier'].some(key => typeof values[key] !== 'string')) return usage();
  if (!ROLES.includes(values.role) || !path.isAbsolute(values.config)) return usage();
  if (!TAG_CHARACTERS.test(values.tag) || !TAG.test(values.tag) || values.tag.match(TAG)[3] !== LETTER[values.role] || !TIERS.includes(values.tier)) return usage();
  const providerFlags = Object.keys(PROVIDER_FLAGS).filter(key => values[key] !== undefined);
  if (providerFlags.length > 1 || (providerFlags.length === 1 && values.role !== 'REVIEWER')) return usage();
  const named = providerFlags.length === 1 ? values[providerFlags[0]] : undefined;
  if (named !== undefined && !providerTag(named, values.tag)) return usage();
  const lines = projectLines(values.config);
  if (lines === null) return { exitCode: 0, stdout: 'dispatch: manual config-unreadable\n' };
  const tools = parseToolsLine(lines);
  const models = parseModelsLine(lines);
  const standing = parseStandingLine(lines);
  const owner = [{ line: 'Dispatch tools:', parsed: tools }, { line: 'Dispatch models:', parsed: models }, { line: 'Dispatch standing:', parsed: standing }];
  const say = (first, middle = '') => ({ exitCode: 0, stdout: `${first}\n${middle}${declinedNotes(owner, first)}` });
  // K-6: a well-formed line that lists a role which `Dispatch:` leaves manual is said once, so the owner sees that it does nothing there.
  const manual = reason => {
    const answer = say(`dispatch: manual ${reason}`);
    const listed = standing.reason === undefined && standing.grants[values.role].length > 0
      && (['no-line', 'role-manual', 'container-removed'].includes(reason) || reason.startsWith('declined-line:'));
    return listed ? { ...answer, stdout: `${answer.stdout}dispatch: note Dispatch standing: no effect for ${values.role} (${reason})\n` } : answer;
  };
  const parsed = parseDispatchLine(lines);
  if (parsed.reason !== undefined) return manual(`declined-line:${parsed.reason}`);
  if (!lines.some(line => line.startsWith('Dispatch:'))) return manual('no-line');
  if (parsed.settings[values.role] !== 'ask') return manual('role-manual');
  if (values.role === 'REVIEWER' && reviewerContainer(lines)) return manual('container-removed');
  const mapping = resolveModel(values.model, models.models);
  if (mapping === null) return manual(modelRefusal(values.model, models));
  const { tool } = mapping;
  if (tool === 'codex' && values.role === 'BUILDER') return manual('codex-builder');
  if (!EFFORT_WORD.test(values.effort)) return manual('effort-word');
  const found = findTool(tool, env);
  if (found === null) return manual('tool-not-found');
  const version = versionOf(found, env);
  const versionFrom = versionSource(tool, version, tools.versions);
  if (versionFrom === null) return manual(versionRefusal(tool, version, tools));
  // The source line appears only when something comes from an owner line; with none, the answer is the answer of every earlier release.
  const sources = versionFrom === 'owner-line' || mapping.source === 'owner-line' ? `source: tool-version=${versionFrom} model=${mapping.source}\n` : '';
  const notEnforced = values.role === 'REVIEWER' ? `not-enforced: ${NOT_ENFORCED[tool]}\n` : '';
  const offered = offeredValue(tool, version, mapping.id, values.effort);
  // The paths of S11 to S13 come from the configuration's own lines (K-3); a line that is missing or names no clean folder is `control-not-clean`.
  const mailboxLine = valueOf(lines, 'Mailbox:');
  const mailbox = mailboxLine !== null && path.isAbsolute(mailboxLine) && isClean(path.resolve(mailboxLine)) && isFolder(mailboxLine) ? path.resolve(mailboxLine) : null;
  const repositoryLine = valueOf(lines, 'Repository:');
  const repository = repositoryLine !== null && path.isAbsolute(repositoryLine) && isFolder(repositoryLine) ? repositoryLine : null;
  const stage = values.tag.match(TAG)[2];
  const skillsDir = options.skillsDir ?? fileURLToPath(new URL('../../', import.meta.url));
  const c = {
    standing, role: values.role, tier: values.tier, offer: true, config: values.config, mailbox, repository, env, temporaryRoots: options.temporaryRoots,
    rolePath: path.join(skillsDir, SKILL[values.role], 'references', 'role.md'), stage, named, line: named === undefined ? undefined : PROVIDER_FLAGS[providerFlags[0]],
    stageFolder: mailbox === null ? null : path.join(mailbox, stage), mailboxOfStage: mailbox, count: null,
  };
  const problem = standingProblem(c, OFFER_STANDING);
  const standingLine = problem === null ? `standing: start ${c.count + 1} of ${STANDING_CAP} in ${stage}\n` : problem === 'no-standing-line' ? '' : `standing: no ${problem}\n`;
  return say(`dispatch: ${problem === null ? 'standing' : 'ask'} ${tool}`, `offered: ${offered}\n${sources}${notEnforced}${standingLine}`);
}

// The offered value (AB-1): the tool, the three-part number of the accepted version text, the model id and the effort word, joined by single spaces.
const offeredValue = (tool, version, id, effort) => `${tool} ${FIXED_TEXT[tool].read.exec(version)[1]} ${id} ${effort}`;
const OFFERED_PARTS = [/^(?:claude|codex)$/, VERSION, MODEL_ID, EFFORT_WORD];
const offeredForm = value => value.split(' ').length === 4 && value.split(' ').every((part, index) => OFFERED_PARTS[index].test(part));

// ---- The command lines and the settings files (closed constants; R1 to R3) ----
const permissionPath = p => `//${p.slice(1)}`;
const SANDBOX_ON = { enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false };

export function claudeSettings(role, { repository, reportFolder, forbidden }) {
  if (role === 'REVIEWER') {
    return {
      permissions: {
        defaultMode: 'dontAsk',
        allow: ['Read', 'Glob', 'Grep', 'Bash', `Edit(${permissionPath(reportFolder)}/**)`],
        deny: [`Edit(${permissionPath(repository)}/**)`, 'NotebookEdit', 'WebFetch', 'WebSearch',
          ...forbidden.flatMap(p => [`Read(${permissionPath(p)})`, `Read(${permissionPath(p)}/**)`, `Edit(${permissionPath(p)})`, `Edit(${permissionPath(p)}/**)`])],
      },
      sandbox: { ...SANDBOX_ON, filesystem: { allowWrite: [reportFolder], denyWrite: [repository, ...forbidden], denyRead: [...forbidden] }, network: { allowedDomains: [] } },
    };
  }
  return {
    permissions: {
      defaultMode: 'dontAsk',
      allow: ['Read', 'Glob', 'Grep', 'Bash', `Edit(${permissionPath(repository)}/**)`, `Edit(${permissionPath(reportFolder)}/**)`],
      deny: ['Bash(git push *)', 'Bash(git tag *)', 'Bash(npm install *)', 'Bash(npm i *)', 'Bash(npm ci *)', 'Bash(yarn add *)', 'Bash(yarn install *)',
        'Bash(pnpm add *)', 'Bash(pnpm install *)', 'Bash(pip install *)', 'Bash(pip3 install *)', 'NotebookEdit', 'WebFetch', 'WebSearch'],
    },
    sandbox: { ...SANDBOX_ON, filesystem: { allowWrite: [repository, reportFolder] }, network: { allowedDomains: [] } },
  };
}

export function claudeArgv({ prompt, model, effort, sessionId, tag, settingsPath }) {
  return ['-p', prompt, '--model', model, '--effort', effort, '--output-format', 'json', '--session-id', sessionId, '-n', tag,
    '--setting-sources', 'project,local', '--settings', settingsPath];
}

// The codex reviewer line (D-57 (1), r23 section 5, r24): a permission profile that names every forbidden folder with `deny`; never `-s`.
export function codexArgv({ prompt, model, effort, reportFolder, forbidden, outputPath }) {
  const entries = forbidden.map(p => `"${p}"="deny"`).join(',');
  return ['exec', '-m', model, '-c', `model_reasoning_effort=${effort}`, '-c', 'approval_policy=never', '--ignore-user-config', '--skip-git-repo-check',
    '-C', reportFolder, '-c', 'default_permissions="acoder-review"', '-c', 'permissions.acoder-review.extends=":workspace"',
    '-c', `permissions.acoder-review.filesystem={${entries}}`, '--json', '-o', outputPath, prompt];
}

const promptOf = (roleText, pointer, tag) => `${roleText.replace(/[\r\n]+$/, '')}\n\nTICKET ${tag} at ${pointer}`;
const shownPrompt = prompt => `<prompt ${Buffer.byteLength(prompt)} bytes sha256:${sha256(prompt)}>`;

// ---- run ----
// The ledger entry of a tag: the one entry with that tag, or null when there is none or more than one (v0.4.0).
function readLedgerEntry(ledger, tag) {
  try {
    const list = JSON.parse(regularText(ledger))?.tickets;
    const entries = Array.isArray(list) ? list.filter(entry => entry?.tag === tag) : [];
    return entries.length === 1 ? entries[0] : null;
  } catch { return null; }
}

// The forbidden paths of a reviewer (R6, D-60). Returns a reason id or null.
function forbidProblem({ tool, forbid, ticket, ledger, stage, scratch, mailbox, reviewDir }) {
  if (forbid.some(p => !isClean(p))) return 'path-not-clean';
  const checkouts = path.join(mailbox, 'checkouts');
  if (tool === 'claude') {
    // A claude reviewer's report folder is the stage folder; one path may be a single file (R-C9) or a folder.
    if (forbid.some(p => reaches(p, ticket) || reaches(p, ledger) || reaches(p, stage) || reaches(p, scratch)
      || (fold(p) !== fold(scratch) && fold(p).startsWith(`${fold(scratch)}${path.sep}`)))) return 'forbid-reaches-own-files';
    return forbid.some(p => reaches(p, checkouts) || reaches(checkouts, p)) ? 'forbid-reaches-checkouts' : null;
  }
  // A codex reviewer's profile names folders only (D-60): the exports under checkouts are readable, its own folder is writable.
  if (forbid.some(p => !isFolder(p))) return 'forbid-not-a-folder';
  if (forbid.some(p => reaches(p, checkouts) || reaches(checkouts, p))) return 'forbid-reaches-checkouts';
  if (forbid.some(p => reaches(p, reviewDir) || reaches(reviewDir, p))) return 'forbid-reaches-own-files';
  // Every folder directly in the mailbox folder holds material of other tickets (every stage folder, the orchestrator folder, every earlier review folder, anything
  // else): all must be forbidden, except `checkouts` (the exports a codex reviewer reads) and this process's own review folder (F2 of r34). Files are not required.
  let names;
  try { names = readdirSync(mailbox); } catch { return 'forbid-missing-required'; }
  const required = [stage, path.join(mailbox, 'orchestrator')];
  for (const name of names) {
    const folder = path.join(mailbox, name);
    if (fold(name) !== 'checkouts' && fold(folder) !== fold(reviewDir) && isFolder(folder)) required.push(folder);
  }
  if (required.some(folder => !forbid.some(p => fold(p) === fold(folder)))) return 'forbid-missing-required';
  return null;
}

function createRecordFiles(record, log, data) {
  writeFileSync(record, data, { flag: 'wx' });
  try { writeFileSync(log, '', { flag: 'wx' }); } catch (error) { rmSync(record, { force: true }); throw error; }
}

export async function run(argv, env, options = {}) {
  const values = parseFlags(argv, RUN_FLAGS, ['forbid']);
  if (values === null || ['config', 'ticket', 'tag', 'model', 'effort', 'basis', 'offered'].some(key => typeof values[key] !== 'string')) return usage();
  if (!BASES.includes(values.basis) || !offeredForm(values.offered)) return usage();
  const forbid = values.forbid ?? [];
  if (![values.config, values.ticket, ...forbid, ...(values.skillsDir === undefined ? [] : [values.skillsDir])].every(p => path.isAbsolute(p))) return usage();
  const { tag } = values;
  if (!TAG_CHARACTERS.test(tag) || !TAG.test(tag)) return usage();
  const standingBasis = values.basis === 'standing';

  // The ticket (step 2).
  let ticketLines;
  try { ticketLines = ticketLinesOf(regularText(values.ticket)); } catch { return refuse('ticket-unreadable'); }
  if (!isClean(values.ticket)) return refuse('path-not-clean');
  const first = ticketLines[0].match(/^TICKET ([^ ]+)$/);
  if (first === null) return refuse('ticket-header');
  if (first[1] !== tag || path.basename(values.ticket) !== `ticket-${tag}.md`) return refuse('tag-mismatch');
  const role = ['BUILDER', 'REVIEWER'].find(name => ticketLines[1]?.startsWith(`To: ${name}`));
  if (role === undefined || tag.match(TAG)[3] !== LETTER[role]) return refuse('ticket-header');
  if (role === 'BUILDER' && forbid.length > 0) return usage();
  if (role === 'REVIEWER' && forbid.length === 0) return usage();
  const stage = path.dirname(values.ticket);
  const mailbox = path.dirname(stage);
  const ledger = path.join(mailbox, 'orchestrator', 'tickets.json');
  const scratch = path.join(stage, `scratch-${tag}`);
  const reviewDir = path.join(mailbox, `review-${tag}`);
  const recordFile = path.join(stage, `dispatch-${tag}.json`);
  const logFile = path.join(stage, `dispatch-${tag}.log`);

  // The configuration: the mailbox line must be the mailbox the ticket lies in, and the repository is named there.
  const configLines = projectLines(values.config);
  if (configLines === null) return refuse('config-unreadable');
  const configMailbox = valueOf(configLines, 'Mailbox:');
  if (configMailbox === null || !path.isAbsolute(configMailbox) || fold(path.resolve(configMailbox)) !== fold(mailbox)) return refuse('config-mismatch');
  const repository = valueOf(configLines, 'Repository:');
  if (repository === null || !isFolder(repository)) return refuse('repository-missing');
  if (!isClean(repository)) return refuse('path-not-clean');

  // The PROJECT block must give this role `ask` (DoD 5, C4.1; a declined line counts as manual), and a container reviewer is never run as a process (F23).
  const configured = parseDispatchLine(configLines);
  if (configured.reason !== undefined || configured.settings[role] !== 'ask') return refuse('config-not-ask');
  if (role === 'REVIEWER' && reviewerContainer(configLines)) return refuse('container-removed');

  // The `Dispatch: process <tool>` line of the header block (step 5, R-1); with `--basis standing` it must be the standing form (R-2); `--basis asked`
  // takes either form (R-5).
  const header = headerOf(ticketLines);
  const dispatchLines = header.filter(line => line.startsWith('Dispatch:'));
  // A reviewer ticket written for the container path, which was removed in v0.4.5, keeps a refusal of its own, so that its removal can be said.
  if (role === 'REVIEWER' && dispatchLines.some(entry => lineEnd(entry) === 'Dispatch: container')) return refuse('container-removed');
  const line = dispatchLines.length === 1 ? dispatchLines[0].replace(/ +$/, '').match(/^Dispatch: process (claude|codex)( standing)?$/) : null;
  if (line === null) return refuse('no-dispatch-line');
  if (standingBasis && line[2] === undefined) return refuse('basis-mismatch');
  const tool = line[1];
  // Step 5b: the standing reasons S1 to S13 (R-3).
  const skillsDir = values.skillsDir ?? options.skillsDir ?? fileURLToPath(new URL('../../', import.meta.url));
  const rolePath = path.join(skillsDir, SKILL[role], 'references', 'role.md');
  const link = headerLink(header, tag, role);
  const standingContext = {
    standing: parseStandingLine(configLines), role, tier: headerTier(header), link, header, modelName: values.model, effort: values.effort,
    skillsDirFlag: values.skillsDir !== undefined, folderName: path.basename(stage), stage: tag.match(TAG)[2], offer: false, config: values.config,
    mailbox, repository, env, temporaryRoots: options.temporaryRoots, rolePath, named: link?.tag, line: link?.line, stageFolder: stage,
    mailboxOfStage: mailbox, count: null,
  };
  if (standingBasis) {
    const problem = standingProblem(standingContext, RUN_EARLY);
    if (problem !== null) return refuse(`standing-refused: ${problem}`);
  }
  if (linkOverLimit(header, tag, role)) return refuse('ticket-header');
  if (role === 'BUILDER' && tool === 'codex') return refuse('pair-not-offered');
  const ownerModels = parseModelsLine(configLines);
  const mapping = resolveModel(values.model, ownerModels.models);
  if (mapping === null) return refuse(modelRefusal(values.model, ownerModels));
  if (mapping.tool !== tool) return refuse('tool-mismatch');
  if (!EFFORT_WORD.test(values.effort)) return refuse('effort-word');
  if (values.sandbox !== undefined) return tool === 'codex' ? refuse('sandbox-with-profile') : usage();

  // The ledger (step 5) and the files that must not exist yet (step 6).
  const entry = readLedgerEntry(ledger, tag);
  if (entry === null || entry.role !== role || entry.state !== 'pending' || entry.revision !== 0) return refuse('not-pending');
  for (const file of [recordFile, logFile]) { try { lstatSync(file); return refuse('record-exists'); } catch { /* absent, as it must be */ } }

  // A claude process writes its report into the stage folder itself: a report that lies there before the start is never this run's report.
  // (A codex reviewer's report is copied there by exclusive create, which already refuses an existing file.)
  if (tool === 'claude') {
    for (const extension of ['md', 'json']) { try { lstatSync(path.join(stage, `report-${tag}.${extension}`)); return refuse('report-exists'); } catch { /* absent, as it must be */ } }
  }
  // A claude reviewer loads the CLAUDE.md files and the .claude folder of its working directory and its parent into its context (r22 section 5). D-62: it is
  // refused for a CLAUDE.md or CLAUDE.local.md in either folder (of any type), and for the `.claude` of either that is not a real folder or holds anything but the one file `.cc-writes` that the
  // tool itself makes in its working directory; an absent or empty `.claude`, or one with only that entry, is fine. Nothing here follows a link.
  if (role === 'REVIEWER' && tool === 'claude') {
    if (present(path.join(stage, 'CLAUDE.md'))) return refuse('reviewer-context-file');
    if (present(path.join(mailbox, 'CLAUDE.md'))) return refuse('reviewer-context-file');
    if (present(path.join(stage, 'CLAUDE.local.md'))) return refuse('reviewer-context-file');
    if (present(path.join(mailbox, 'CLAUDE.local.md'))) return refuse('reviewer-context-file');
    if (holdsContext(path.join(stage, '.claude'))) return refuse('reviewer-context-file');
    if (holdsContext(path.join(mailbox, '.claude'))) return refuse('reviewer-context-file');
  }

  // The tool and its version (step 7).
  const toolPath = findTool(tool, env);
  if (toolPath === null) return refuse('tool-not-found');
  const version = versionOf(toolPath, env);
  const ownerTools = parseToolsLine(configLines);
  const versionFrom = versionSource(tool, version, ownerTools.versions);
  if (versionFrom === null) return refuse(versionRefusal(tool, version, ownerTools));
  // Step 9 (AB-3): the value the owner's yes or the standing offer bound must be what was resolved now, as a whole string.
  const offered = offeredValue(tool, version, mapping.id, values.effort);
  if (offered !== values.offered) return refuse('offer-changed');

  // The role text, the forbidden paths and the report folder (step 10).
  let roleText;
  try { roleText = readFileSync(rolePath, 'utf8'); } catch { return refuse('role-text-missing'); }
  if (role === 'REVIEWER') {
    const problem = forbidProblem({ tool, forbid, ticket: values.ticket, ledger, stage, scratch, mailbox, reviewDir });
    if (problem !== null) return refuse(problem);
  }
  const codexReviewer = tool === 'codex';
  if (codexReviewer) { try { lstatSync(reviewDir); return refuse('report-dir-exists'); } catch { /* absent, as it must be */ } }
  // Step 11 (R-4): the chain and the count, read from the stage folder just before the record is made.
  if (standingBasis) {
    const problem = standingProblem(standingContext, RUN_LATE);
    if (problem !== null) return refuse(`standing-refused: ${problem}`);
  }
  const standingRecord = standingBasis
    ? { n: standingContext.count + 1, cap: STANDING_CAP, stage: standingContext.stage, tier: standingContext.tier } : null;

  const model = mapping.id;
  const reportFolder = codexReviewer ? reviewDir : stage;
  const ticketCopy = path.join(reviewDir, `ticket-${tag}.md`);
  // The pointer a process is given: for a codex reviewer the copy in its own folder, since the ticket's folder is one it cannot read.
  const pointer = codexReviewer ? ticketCopy : values.ticket;
  const prompt = promptOf(roleText, pointer, tag);
  const settingsPath = path.join(scratch, `dispatch-settings-${tag}.json`);
  const sessionId = tool === 'claude' ? randomUUID() : null;
  const settingsText = tool === 'claude'
    ? `${JSON.stringify(claudeSettings(role, { repository, reportFolder, forbidden: forbid }), null, 2)}\n` : null;
  const realArgv = tool === 'claude'
    ? claudeArgv({ prompt, model, effort: values.effort, sessionId, tag, settingsPath })
    : codexArgv({ prompt, model, effort: values.effort, reportFolder, forbidden: forbid, outputPath: path.join(reviewDir, `codex-last-message-${tag}.txt`) });
  const promptIndex = realArgv.indexOf(prompt);
  const record = {
    format: 'acoder-dispatch/1', state: 'starting', tag, role, tool, tool_path: toolPath, tool_version: version,
    tool_version_source: versionFrom, model_source: mapping.source,
    owner_lines: { tools: ownerStatus(ownerTools, ownerTools.versions), models: ownerStatus(ownerModels, ownerModels.models) },
    start_basis: values.basis, offered, standing: standingRecord,
    argv: realArgv.map((arg, index) => (index === promptIndex ? shownPrompt(prompt) : arg)),
    prompt_source: { index: promptIndex, role_text: rolePath, role_text_sha256: sha256(roleText), pointer, sha256: sha256(prompt) },
    cwd: role === 'BUILDER' ? repository : reportFolder, stage, ticket: values.ticket, repository, forbid,
    settings: settingsText === null ? [] : [{ path: settingsPath, sha256: sha256(settingsText) }],
    asked: { model, effort: values.effort }, model_name: values.model, read_back: { model: null, effort: null },
    gate: { model: 'unverified: not read back', effort: 'unverified: not read back' },
    started_at: null, finished_at: null, exit_code: null, signal: null, session_id: sessionId, end_marker_found: false, blocked_reason: null,
    supervisor_pid: null, tool_pid: null, rollout: null, stdout_truncated: false, report_dir: reportFolder,
    report_copy: codexReviewer ? { ok: null, ticket: ticketCopy, files: [] } : null,
  };

  // Creation: the record is the arbiter (exclusive create), then the log, the settings or the report folder, then the supervisor.
  options.beforeCreate?.();
  const created = [];
  try {
    createRecordFiles(recordFile, logFile, `${JSON.stringify(record, null, 2)}\n`);
    created.push(recordFile, logFile);
  } catch (error) { return refuse(error?.code === 'EEXIST' ? 'record-exists' : 'could-not-prepare'); }
  try {
    if (codexReviewer) {
      mkdirSync(reviewDir);
      created.push(reviewDir);
      copyFileSync(values.ticket, ticketCopy, constants.COPYFILE_EXCL);
    } else if (settingsText !== null) {
      mkdirSync(scratch, { recursive: true });
      if (realpathSync(scratch) !== scratch) throw Object.assign(new Error('the scratch folder is a link'), { code: 'ELINK' });
      writeFileSync(settingsPath, settingsText, { flag: 'wx' });
    }
  } catch (error) {
    for (const file of created.reverse()) rmSync(file, { recursive: true, force: true });
    return refuse(error?.code === 'EEXIST' && codexReviewer ? 'report-dir-exists' : 'could-not-prepare');
  }
  const startSupervisor = options.spawnSupervisor ?? spawn;
  // A supervisor that cannot be started, at once or by an error event (for example EAGAIN), leaves a record that says so and a refusal: nothing runs, nothing is restarted (F3 of r34).
  const failed = error => {
    writeRecord(recordFile, { ...record, state: 'ended', finished_at: now(), end_marker_found: false, blocked_reason: `could-not-start-supervisor: ${errorLabel(error)}` });
    return refuse('could-not-start-supervisor');
  };
  let child;
  try {
    child = startSupervisor(process.execPath, [fileURLToPath(import.meta.url), 'supervise', recordFile], { detached: true, stdio: 'ignore', env: toolEnv(env) });
  } catch (error) { return failed(error); }
  child.on('error', () => {});
  // A started process has its pid at once; a failed start has none and reports why by an event.
  const startError = child.pid !== undefined ? null : await new Promise(resolve => { child.once('error', resolve); child.once('spawn', () => resolve(null)); });
  child.unref();
  if (startError !== null) return failed(startError);
  const second = standingRecord === null ? '' : `standing: start ${standingRecord.n} of ${STANDING_CAP} in ${standingRecord.stage}\n`;
  return { exitCode: 0, stdout: `dispatch: started ${tag}\n${second}` };
}

// ---- The end of a run: the read-back, the gate, the rollout checks, the report copy and the end marker ----
const asObject = text => { try { const value = JSON.parse(text); return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null; } catch { return null; } };

// claude: the model is the key of `modelUsage` in the last JSON line of standard output (only when there is exactly one); the effort is never read back.
export function claudeReadBack(stdout) {
  const candidates = [stdout.trim(), ...stdout.trim().split('\n').reverse()];
  for (const text of candidates) {
    const value = asObject(text);
    if (value !== null) {
      const used = value.modelUsage;
      const models = used !== null && typeof used === 'object' && !Array.isArray(used) ? Object.keys(used) : [];
      return { model: models.length === 1 ? models[0] : null, effort: null };
    }
  }
  return { model: null, effort: null };
}

const threadOf = stdout => {
  for (const text of stdout.split('\n')) {
    const value = asObject(text.trim());
    if (value?.type === 'thread.started') return typeof value.thread_id === 'string' && THREAD_ID.test(value.thread_id) ? value.thread_id : null;
  }
  return null;
};

// The rollout is found by a name search on the thread id, never by date.
export function findRollout(codexHome, threadId) {
  const wanted = new RegExp(`^rollout-\\d{4}-\\d{2}-\\d{2}T\\d{2}-\\d{2}-\\d{2}-${threadId.replace(/[^A-Za-z0-9-]/g, '')}\\.jsonl$`);
  const walk = dir => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return null; }
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) { const hit = walk(file); if (hit !== null) return hit; } else if (entry.isFile() && wanted.test(entry.name)) return file;
    }
    return null;
  };
  return walk(path.join(codexHome, 'sessions'));
}

const noRollout = (found, file, failed) => ({ found, path: file, accepted: false, failed, missing_deny: [], extra_write_entries: [] });

// The six points of the codex checks (R4, D-57 (6), r24 section 4), looked up by entry, never by position.
export function checkRollout(payload, { forbidden, reportFolder, repository, asked }) {
  const profile = payload?.permission_profile;
  const entries = Array.isArray(profile?.file_system?.entries) ? profile.file_system.entries : [];
  const paths = entries.filter(entry => entry?.path?.type === 'path' && typeof entry.path.path === 'string');
  const failed = [];
  if (!(profile?.type === 'managed' && profile?.file_system?.type === 'restricted')) failed.push('1-managed-restricted');
  const missingDeny = forbidden.filter(folder => !paths.some(entry => entry.path.path === folder && entry.access === 'deny'));
  if (missingDeny.length > 0) failed.push('2-deny-entry');
  if (!paths.some(entry => entry.path.path === reportFolder && entry.access === 'write')) failed.push('3-report-write');
  const writes = paths.filter(entry => entry.access === 'write' && entry.path.path !== reportFolder).map(entry => entry.path.path);
  const touchesRepository = p => reaches(repository, p) || reaches(p, repository);
  // A write entry that is not a plain path is allowed only for the two temporary kinds that `:workspace` carries; any other (for example `root`) may hold the repository.
  // A `path` entry counts as plain only when its path is an absolute string equal to its own resolved form (R3 of r32): `..`, `.`, a doubled or trailing separator and
  // a relative path would otherwise be compared as text and miss the repository.
  const plain = entry => entry?.path?.type === 'path' && typeof entry.path.path === 'string' && path.isAbsolute(entry.path.path) && path.resolve(entry.path.path) === entry.path.path;
  const temporary = entry => entry?.path?.type !== 'path' && ['slash_tmp', 'tmpdir'].includes(entry?.path?.value?.kind);
  const otherWrites = entries.filter(entry => entry?.access === 'write' && !plain(entry) && !temporary(entry));
  if (writes.some(touchesRepository) || otherWrites.length > 0) failed.push('4-repo-write');
  if (profile?.network !== 'restricted') failed.push('5-network');
  if (!(payload?.model === asked.model && payload?.effort === asked.effort)) failed.push('6-model-effort');
  return { accepted: failed.length === 0, failed, missing_deny: missingDeny, extra_write_entries: writes.filter(p => !touchesRepository(p)) };
}

function inspectRollout(env, record, threadId) {
  const home = env.CODEX_HOME ?? path.join(env.HOME ?? os.homedir(), '.codex');
  const none = { rollout: noRollout(false, null, ['rollout-not-found']), readBack: { model: null, effort: null } };
  if (threadId === null) return none;
  const file = findRollout(home, threadId);
  if (file === null) return none;
  let parsed = [];
  try { parsed = readFileSync(file, 'utf8').split('\n').map(text => asObject(text.trim())).filter(value => value !== null); } catch { /* unreadable */ }
  if (parsed.length === 0) return { rollout: noRollout(true, file, ['rollout-unreadable']), readBack: { model: null, effort: null } };
  const contexts = parsed.filter(value => value.type === 'turn_context').map(value => value.payload);
  if (contexts.length === 0) return { rollout: noRollout(true, file, ['rollout-no-turn-context']), readBack: { model: null, effort: null } };
  // The gate says verified only when every turn is as planned (R4 of r32), for the model and for the effort separately (F6 of r34): the read-back of a field is its first
  // value that differs from the plan; else the value every turn agrees on; null when some turn gives none.
  const objects = contexts.map(context => (context !== null && typeof context === 'object' ? context : {}));
  const readField = field => {
    const values = objects.map(context => context[field]);
    const difference = values.find(value => typeof value === 'string' && value !== record.asked[field]);
    if (difference !== undefined) return difference;
    return values.every(value => typeof value === 'string') ? values[0] : null;
  };
  const readBack = { model: readField('model'), effort: readField('effort') };
  // The six points apply to every turn_context line of the rollout (F4 of r29): a later turn may change the model, the effort or the profile.
  const checks = contexts.map(context => checkRollout(context, { forbidden: record.forbid, reportFolder: record.report_dir, repository: record.repository, asked: record.asked }));
  const failed = [...new Set(checks.flatMap(check => check.failed))].sort();
  const checked = {
    accepted: failed.length === 0, failed,
    missing_deny: record.forbid.filter(folder => checks.some(check => check.missing_deny.includes(folder))),
    extra_write_entries: [...new Set(checks.flatMap(check => check.extra_write_entries))],
  };
  return { rollout: { found: true, path: file, ...checked }, readBack };
}

const gateOf = (asked, got) => (got === null ? 'unverified: not read back' : got === asked ? 'verified' : 'unverified: differs');

// The two report files are copied from the report folder to the ticket's report paths by exclusive create; a file that is not a regular file is refused.
function copyReports(record) {
  const files = ['md', 'json'].map(extension => {
    const name = `report-${record.tag}.${extension}`;
    const from = path.join(record.report_dir, name);
    const to = path.join(record.stage, name);
    const result = { name, from, to, copied: false, error: null };
    let stat;
    try { stat = lstatSync(from); } catch { return { ...result, error: 'missing' }; }
    if (!stat.isFile()) return { ...result, error: 'not-a-regular-file' };
    try {
      writeFileSync(to, readFileSync(from), { flag: 'wx' });
      return { ...result, copied: true };
    } catch (error) { return { ...result, error: error?.code === 'EEXIST' ? 'exists' : 'write-failed' }; }
  });
  return { ok: files.every(file => file.copied), ticket: record.report_copy.ticket, files };
}

// The end marker (C4.7, F11): the last non-empty line of the report is exactly `END OF REPORT <tag> 0` and its JSON is an object.
function markerFound(stage, tag) {
  try {
    const lines = readFileSync(path.join(stage, `report-${tag}.md`), 'utf8').split('\n').map(line => line.replace(/\r$/, '')).filter(line => line.trim() !== '');
    return lines.at(-1) === `END OF REPORT ${tag} 0` && asObject(readFileSync(path.join(stage, `report-${tag}.json`), 'utf8')) !== null;
  } catch { return false; }
}

const writeRecord = (file, record) => {
  // A name nobody can know beforehand, made by exclusive create: a process that may write the stage folder cannot put a link there first (R1 of r32).
  const temporary = `${file}.tmp-${randomUUID()}`;
  writeFileSync(temporary, `${JSON.stringify(record, null, 2)}\n`, { flag: 'wx' });
  renameSync(temporary, file);
};

// ---- supervise: the detached process that stays alive until the tool has ended ----
export function supervise(recordFile, env) {
  return new Promise(resolve => {
    const record = JSON.parse(readFileSync(recordFile, 'utf8'));
    // A record that is not `starting` has been started already: starting the tool again would run it twice on one ticket (F9 of r29).
    if (record.state !== 'starting') return resolve();
    const logFile = recordFile.replace(/\.json$/, '.log');
    let done = false;
    const finish = patch => {
      if (done) return;
      done = true;
      Object.assign(record, patch, { state: 'ended', finished_at: now() });
      writeRecord(recordFile, record);
      resolve();
    };
    let roleText;
    try { roleText = readFileSync(record.prompt_source.role_text, 'utf8'); } catch { return finish({ blocked_reason: 'role text unreadable before start' }); }
    const prompt = promptOf(roleText, record.prompt_source.pointer, record.tag);
    if (sha256(prompt) !== record.prompt_source.sha256) return finish({ blocked_reason: 'role text changed before start' });
    const argv = record.argv.map((arg, index) => (index === record.prompt_source.index ? prompt : arg));
    const chunks = [];
    let kept = 0;
    let child;
    // The log is opened once, before the tool starts, and written through that handle: a link the tool puts in its place later moves no write (R1 of r32). It must be
    // absent (made here by exclusive create) or a regular file, never a link.
    let logFd;
    try {
      let existing = null;
      try { existing = lstatSync(logFile); } catch { /* absent */ }
      if (existing === null) logFd = openSync(logFile, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_EXCL);
      else if (existing.isFile()) logFd = openSync(logFile, constants.O_WRONLY | constants.O_APPEND | constants.O_NOFOLLOW);
      else return finish({ blocked_reason: 'could-not-prepare: the log is not a regular file' });
    } catch { return finish({ blocked_reason: 'could-not-prepare: the log could not be opened' }); }
    const logWrite = chunk => { try { writeSync(logFd, chunk); } catch { /* a lost chunk of the log must not end the run */ } };
    try {
      child = spawn(record.tool_path, argv, { cwd: record.cwd, env: toolEnv(env), stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) { return finish({ blocked_reason: `process could not start (${error?.code ?? 'ERROR'})` }); }
    child.on('error', error => {
      if (child.pid === undefined) finish({ blocked_reason: `process could not start (${error?.code ?? 'ERROR'})` });
    });
    if (child.pid === undefined) return undefined;
    for (const signal of SIGNALS) process.on(signal, () => child.kill(signal));
    Object.assign(record, { state: 'running', started_at: now(), supervisor_pid: process.pid, tool_pid: child.pid });
    writeRecord(recordFile, record);
    child.stdout.on('data', chunk => {
      logWrite(chunk);
      if (kept + chunk.length <= STDOUT_LIMIT) { chunks.push(chunk); kept += chunk.length; } else record.stdout_truncated = true;
    });
    child.stderr.on('data', logWrite);
    // The run ends when the tool has exited, not when every holder of its output has closed it: a child of the tool may keep the pipes open for as long
    // as it lives (F8 of r29). `close` is the normal end; after `exit` the output that is already waiting is read once more (two turns of the event loop,
    // no timer) and the pipes are then closed.
    let ended = false;
    const end = (code, signal) => {
      if (ended) return;
      ended = true;
      child.stdout.destroy();
      child.stderr.destroy();
      closeSync(logFd);
      const stdout = Buffer.concat(chunks).toString('utf8');
      const patch = { exit_code: code, signal };
      let readBack = { model: null, effort: null };
      let copied = true;
      if (record.tool === 'codex') {
        const threadId = threadOf(stdout);
        patch.session_id = threadId;
        const inspected = inspectRollout(env, record, threadId);
        patch.rollout = inspected.rollout;
        readBack = inspected.readBack;
        patch.report_copy = copyReports(record);
        copied = patch.report_copy.ok;
      } else readBack = claudeReadBack(stdout);
      patch.read_back = readBack;
      patch.gate = { model: gateOf(record.asked.model, readBack.model), effort: gateOf(record.asked.effort, readBack.effort) };
      patch.end_marker_found = copied && markerFound(record.stage, record.tag);
      patch.blocked_reason = patch.end_marker_found ? null
        : signal !== null ? `process ended by ${signal} without end marker` : `process exited ${code} without end marker`;
      patch.stdout_truncated = record.stdout_truncated;
      finish(patch);
    };
    child.on('close', end);
    child.on('exit', (code, signal) => setImmediate(() => setImmediate(() => end(code, signal))));
    return undefined;
  });
}

// ---- Command-line entry: runs only when this file is the program ----
const realPath = file => {
  try { return realpathSync(file); } catch { return null; }
};
if (process.argv[1] !== undefined && realPath(process.argv[1]) === realPath(fileURLToPath(import.meta.url))) {
  const env = process.env;
  const [command, ...rest] = process.argv.slice(2);
  if (command === 'supervise') {
    if (rest.length !== 1 || !path.isAbsolute(rest[0])) { process.stdout.write(USAGE); process.exitCode = 2; } else await supervise(rest[0], env);
  } else {
    const handler = { offer, run }[command];
    const result = handler === undefined ? usage() : await handler(rest, env);
    process.stdout.write(result.stdout);
    process.exitCode = result.exitCode;
  }
}
