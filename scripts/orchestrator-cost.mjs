#!/usr/bin/env node
// Orchestrator cost tool (v0.4.2, issue #25): turns, tokens and list-price dollars per ticket from the orchestrator's session transcripts, and
// the size of the skill text per tag. See "Orchestrator cost tool" in docs/ci.md.
//
//   sessions    the orchestrator sessions of a release (rule of the plan sheet, 1.2)
//   tickets     calls, owner prompts, usage sums, rewrites, context and dollars per ticket, plus the pre bucket, medians and stage closes
//   calls       the sanitized per-call records behind `tickets` (JSON lines, to --out), so that every cell can be recomputed offline
//   skill-size  bytes and words of the skill text at each tag (git archive), and a token estimate from the loads the transcripts show
//
// The tool only reads. It writes to standard output or to --out, and nowhere else. It reads counts, times, ids and the closed
// pieces of the records listed in `readSession`; it never copies text, thinking, tool results, tool inputs or prompts into any output.
// Exit codes: 0 done; 2 usage error; 3 an input cannot be read or is not what it must be; 4 the ledger and the ticket files disagree
// or a boundary cannot be trusted; 5 --require-prices and a model has no price.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const FORMAT = 'acoder-orchestrator-cost/1';
const STATUS = { usage: 2, input: 3, ledger: 4, prices: 5 };
const ORCHESTRATOR = 'acoder-orchestrator';
const SYNTHETIC = '<synthetic>';
const UNRECOGNIZED = 'unrecognized';
const PRICE_UNIT = 'USD per million tokens';
const PRICE_KEYS = ['input', 'output', 'cache_write_5m', 'cache_write_1h', 'cache_read'];
const RATIO_UNIT = 'characters of loaded result per token';
const MAX_TAGS = 50;

class Refusal extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const refuse = (status, message) => { throw new Refusal(status, message); };

// ---- Closed patterns --------------------------------------------------------------------------------------------------

// An identifier that may appear in an output. Anything else is printed as `unrecognized`, never as it is.
const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,99}$/;
const safeId = value => (typeof value === 'string' && IDENTIFIER.test(value) ? value : UNRECOGNIZED);
const TAG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const TICKET_AGENT = /-S\d+-[BR]-[A-Z_]+-r\d+$/;
const KIND = /^[A-Za-z0-9._-]+?-(S\d+)-([A-Z]+-[A-Z_]+)-r\d+$/;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;
const SKILL_FILE = /(?:^|\/)skills\/(acoder-(?:orchestrator|builder|reviewer))\/(SKILL\.md|references\/(?:role|directed)\.md)$/;
const SKILLS = ['orchestrator', 'builder', 'reviewer'];

// ---- Arguments --------------------------------------------------------------------------------------------------------

const VALUE_FLAGS = {
  '--transcripts': 'transcripts', '--mailbox': 'mailbox', '--start': 'start', '--end': 'end', '--out': 'out', '--prices': 'prices', '--repo': 'repo', '--tags': 'tags',
};
const BOOLEAN_FLAGS = { '--require-prices': 'requirePrices', '--ignore-birth-time': 'ignoreBirthTime' };
const WINDOW = ['transcripts', 'mailbox', 'start', 'end'];
const COMMANDS = {
  sessions: { required: WINDOW, allowed: ['out'] },
  tickets: { required: WINDOW, allowed: ['out', 'prices', 'requirePrices', 'ignoreBirthTime'] },
  calls: { required: [...WINDOW, 'out'], allowed: ['ignoreBirthTime'] },
  'skill-size': { required: ['repo', 'tags'], allowed: ['out', ...WINDOW] },
};

function timeOf(value) {
  if (!ISO_TIME.test(value)) refuse(STATUS.usage, '--start and --end must be ISO 8601 times with a zone');
  const milliseconds = Date.parse(value);
  if (Number.isNaN(milliseconds)) refuse(STATUS.usage, '--start and --end must be ISO 8601 times with a zone');
  return milliseconds;
}

export function parseArguments(argv) {
  const command = argv[0];
  if (command === undefined || !Object.hasOwn(COMMANDS, command)) refuse(STATUS.usage, 'usage: orchestrator-cost.mjs sessions|tickets|calls|skill-size, with the options of docs/ci.md');
  const given = {};
  for (let i = 1; i < argv.length; i++) {
    const argument = argv[i];
    if (Object.hasOwn(BOOLEAN_FLAGS, argument)) {
      const key = BOOLEAN_FLAGS[argument];
      if (key in given) refuse(STATUS.usage, `${argument} was given twice`);
      given[key] = true;
    } else if (Object.hasOwn(VALUE_FLAGS, argument)) {
      const key = VALUE_FLAGS[argument];
      if (key in given) refuse(STATUS.usage, `${argument} was given twice`);
      if (argv[i + 1] === undefined || argv[i + 1].startsWith('--')) refuse(STATUS.usage, `${argument} needs a value`);
      given[key] = argv[++i];
    } else refuse(STATUS.usage, 'unknown option or argument');
  }
  const spec = COMMANDS[command];
  for (const key of Object.keys(given)) if (!spec.required.includes(key) && !spec.allowed.includes(key)) refuse(STATUS.usage, `an option is not valid for ${command}`);
  for (const key of spec.required) if (!(key in given)) refuse(STATUS.usage, `${command} needs --${key.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`);
  if (given.requirePrices && !('prices' in given)) refuse(STATUS.usage, '--require-prices needs --prices');
  const options = { command, ...given };
  if (command === 'skill-size') {
    const present = WINDOW.filter(key => key in given);
    if (present.length !== 0 && present.length !== WINDOW.length) refuse(STATUS.usage, 'skill-size takes --transcripts, --mailbox, --start and --end together or not at all');
    options.tags = given.tags.split(',');
    if (options.tags.length > MAX_TAGS || new Set(options.tags).size !== options.tags.length || !options.tags.every(tag => TAG.test(tag))) refuse(STATUS.usage, '--tags must be a list of distinct tag names');
  }
  if ('start' in given) {
    options.startMs = timeOf(given.start);
    options.endMs = timeOf(given.end);
    if (options.startMs >= options.endMs) refuse(STATUS.usage, '--start must be before --end');
  }
  return options;
}

// The real path of a path that may not exist yet: the real path of its nearest existing ancestor plus the rest.
function realish(target) {
  let current = path.resolve(target);
  const rest = [];
  while (!existsSync(current)) {
    rest.unshift(path.basename(current));
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return path.join(realpathSync(current), ...rest);
}
const inside = (file, directory) => {
  const relative = path.relative(directory, file);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
};

// The refusals about --out, before anything is read: it must not lie inside an input folder or be the price file, and its folder must exist.
function checkOut(options) {
  if (options.out === undefined) return;
  const target = realish(options.out);
  for (const key of ['transcripts', 'mailbox', 'repo']) {
    if (options[key] !== undefined && inside(target, realish(options[key]))) refuse(STATUS.usage, 'the --out file must not lie inside an input folder');
  }
  if (options.prices !== undefined && target === realish(options.prices)) refuse(STATUS.usage, 'the --out file must not be the price file');
  let folder;
  try { folder = statSync(path.dirname(path.resolve(options.out))); } catch { folder = null; }
  if (folder === null || !folder.isDirectory()) refuse(STATUS.usage, 'the folder of --out does not exist');
  if (existsSync(options.out) && !statSync(options.out).isFile()) refuse(STATUS.usage, 'the --out target is not a file');
}

// ---- Reading the inputs ------------------------------------------------------------------------------------------------

function requireFolder(folder, what) {
  let info;
  try { info = statSync(folder); } catch { info = null; }
  if (info === null || !info.isDirectory()) refuse(STATUS.input, `${what} is not a readable folder`);
}

function readText(file, what) {
  try { return readFileSync(file, 'utf8'); } catch { return refuse(STATUS.input, `${what} cannot be read`); }
}

// The lines of a JSONL file as objects, with their line numbers. A line that is not a JSON object is exit 3 that names the file and the line.
function* jsonLines(file, text) {
  const name = path.basename(file);
  const lines = text.split('\n');
  for (let index = 0; index < lines.length; index++) {
    if (lines[index].trim() === '') continue;
    let value;
    try { value = JSON.parse(lines[index]); } catch { refuse(STATUS.input, `${name}: line ${index + 1} is not JSON`); }
    if (value === null || typeof value !== 'object' || Array.isArray(value)) refuse(STATUS.input, `${name}: line ${index + 1} is not a JSON object`);
    yield { line: index + 1, value, name };
  }
}

const whole = value => Number.isSafeInteger(value) && value >= 0;

// The usage of a call: the four fields (exit 3 when one is not a whole number) and the 1h and 5m split (null when it is not there).
function usageOf(usage, name, line) {
  const bad = () => refuse(STATUS.input, `${name}: line ${line} has no usable usage`);
  if (usage === null || typeof usage !== 'object') bad();
  const { input_tokens: input, output_tokens: output, cache_creation_input_tokens: write, cache_read_input_tokens: read } = usage;
  if (![input, output, write, read].every(whole)) bad();
  const split = usage.cache_creation;
  const hour = split?.ephemeral_1h_input_tokens;
  const five = split?.ephemeral_5m_input_tokens;
  return { input, output, write, read, split: whole(hour) && whole(five) ? { hour, five } : null };
}
const sameUsage = (a, b) => a.input === b.input && a.output === b.output && a.write === b.write && a.read === b.read && a.split?.hour === b.split?.hour && a.split?.five === b.split?.five;
const contextOf = call => call.usage.input + call.usage.write + call.usage.read;

// The characters of one tool result: a string, or the text blocks of a list. Only the length is kept.
function charactersOf(content) {
  if (typeof content === 'string') return content.length;
  if (!Array.isArray(content)) return 0;
  return content.reduce((sum, block) => sum + (typeof block?.text === 'string' ? block.text.length : 0), 0);
}

const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// One transcript. What is read from a record, and nothing else:
//   assistant: message.id, message.model, message.usage, timestamp, effort, isSidechain, attributionSkill, and per tool_use block its id, its name, whether its
//              input names the release folder (a test; the input is not kept) and, for Read, which skill file of the closed list it names and whether it has
//              an offset or a limit
//   user:      timestamp, origin.kind, and per tool_result block its tool_use_id, is_error and the length of its content
//   agent-name: whether agentName has the shape of a ticket tag (a test; the value is not kept)
function readSession(file, mention) {
  const name = path.basename(file);
  const session = {
    name: safeId(path.basename(file, '.jsonl')), events: [], calls: new Map(), orchestratorRecords: 0, ticketAgentNames: 0, mailboxMentions: 0,
    first: null, last: null, sidechain: 0, conflicts: 0,
  };
  const touch = milliseconds => {
    session.first = session.first === null ? milliseconds : Math.min(session.first, milliseconds);
    session.last = session.last === null ? milliseconds : Math.max(session.last, milliseconds);
  };
  const timestamp = (record, line) => {
    const milliseconds = typeof record.timestamp === 'string' ? Date.parse(record.timestamp) : Number.NaN;
    if (Number.isNaN(milliseconds)) refuse(STATUS.input, `${name}: line ${line} has no usable timestamp`);
    return milliseconds;
  };
  for (const { line, value: record } of jsonLines(file, readText(file, name))) {
    if (record.type === 'agent-name') {
      if (typeof record.agentName === 'string' && TICKET_AGENT.test(record.agentName)) session.ticketAgentNames++;
    } else if (record.type === 'assistant') {
      const message = record.message;
      if (message === null || typeof message !== 'object') refuse(STATUS.input, `${name}: line ${line} has no message`);
      if (record.isSidechain === true) { session.sidechain++; continue; }
      if (message.model === SYNTHETIC) continue;
      const milliseconds = timestamp(record, line);
      touch(milliseconds);
      if (typeof message.id !== 'string' || message.id === '') refuse(STATUS.input, `${name}: line ${line} has no message id`);
      if (record.attributionSkill === ORCHESTRATOR) session.orchestratorRecords++;
      const usage = usageOf(message.usage, name, line);
      let call = session.calls.get(message.id);
      if (call === undefined) {
        call = {
          id: safeId(message.id), at: milliseconds, model: safeId(message.model), effort: typeof record.effort === 'string' ? safeId(record.effort) : 'unknown', usage, uses: [],
          index: session.events.length, load: null, startsSession: false,
        };
        session.calls.set(message.id, call);
        session.events.push({ kind: 'call', call });
      } else if (!sameUsage(call.usage, usage)) session.conflicts++;
      for (const block of Array.isArray(message.content) ? message.content : []) {
        if (block?.type !== 'tool_use') continue;
        if (mention.test(JSON.stringify(block.input ?? null))) session.mailboxMentions++;
        const skill = block.name === 'Read' && typeof block.input?.file_path === 'string' ? SKILL_FILE.exec(block.input.file_path) : null;
        call.uses.push({
          id: block.id, skill: skill === null ? null : `${skill[1]}/${skill[2]}`,
          partial: block.input?.offset !== undefined || block.input?.limit !== undefined,
        });
      }
    } else if (record.type === 'user') {
      // A user record without a usable time still separates the calls around it; it is never counted as an owner event.
      const milliseconds = typeof record.timestamp === 'string' ? Date.parse(record.timestamp) : Number.NaN;
      if (!Number.isNaN(milliseconds)) touch(milliseconds);
      const content = Array.isArray(record.message?.content) ? record.message.content : [];
      const results = content.filter(block => block?.type === 'tool_result').map(block => ({ id: block.tool_use_id, error: block.is_error === true, chars: charactersOf(block.content) }));
      session.events.push({ kind: 'user', at: milliseconds, origin: typeof record.origin?.kind === 'string' ? record.origin.kind : null, results, other: (Array.isArray(record.message?.content) ? content.length : 1) - results.length });
    }
  }
  if (session.calls.size > 0) {
    const earliest = [...session.calls.values()].reduce((best, call) => (call.at < best.at ? call : best));
    earliest.startsSession = true;
  }
  evaluateLoads(session);
  return session;
}

// A load of a skill file is eligible when one assistant message reads skill files in full and the tool results that answer it follow, then the next
// call, with no other tool result or user record in between. The message may read several files in parallel: the records of one message id are
// one call, whose results are the user records that follow it before the next call, and the group is ONE load: its characters are the sum over the
// results, its tokens are the growth of the context from this call to the next, less this call's output. Anything else is rejected, with the reason:
// a tool use that is not a full read of a skill file (concurrent), a read with an offset or a limit (partial), no result (no_result), a user record
// that holds no result (interleaved), results that are not exactly those of the message's reads or another block beside them (mixed), an errored
// result (error_result), no call after the results (no_next_call), no growth of the context (no_growth).
function evaluateLoads(session) {
  for (const [index, event] of session.events.entries()) {
    if (event.kind !== 'call') continue;
    const { call } = event;
    const skillUses = call.uses.filter(use => use.skill !== null);
    if (skillUses.length === 0) continue;
    const file = skillUses[0].skill;
    const rejected = reject => { call.load = { file, eligible: false, reject, result_chars: null, result_tokens: null }; };
    if (skillUses.length !== call.uses.length) { rejected('concurrent'); continue; }
    if (skillUses.some(use => use.partial)) { rejected('partial'); continue; }
    const answers = [];
    for (let at = index + 1; session.events[at]?.kind === 'user'; at++) answers.push(session.events[at]);
    if (answers.length === 0) { rejected('no_result'); continue; }
    if (answers.some(answer => answer.results.length === 0)) { rejected('interleaved'); continue; }
    const results = answers.flatMap(answer => answer.results);
    const wanted = new Set(skillUses.map(use => use.id));
    if (answers.some(answer => answer.other > 0) || results.length !== skillUses.length || !results.every(result => wanted.has(result.id)) || new Set(results.map(result => result.id)).size !== results.length) { rejected('mixed'); continue; }
    if (results.some(result => result.error)) { rejected('error_result'); continue; }
    const next = session.events[index + 1 + answers.length];
    if (next === undefined) { rejected('no_next_call'); continue; }
    const tokens = contextOf(next.call) - contextOf(call) - call.usage.output;
    if (tokens <= 0) { rejected('no_growth'); continue; }
    call.load = { file, eligible: true, reject: null, result_chars: results.reduce((sum, result) => sum + result.chars, 0), result_tokens: tokens };
  }
}

// Reads every transcript of the folder and chooses the orchestrator sessions of the release (plan sheet 1.2): an orchestrator record, no ticket
// agent name, the release folder named in a tool input, and first and last time overlapping the window.
function chooseSessions(options) {
  requireFolder(options.transcripts, 'the transcripts folder');
  requireFolder(options.mailbox, 'the mailbox folder');
  const mention = new RegExp(`(?<![\\w.-])${escapeRegExp(path.basename(path.resolve(options.mailbox)))}(?![\\w.-])`);
  const files = readdirSync(options.transcripts, { withFileTypes: true }).filter(entry => entry.isFile() && entry.name.endsWith('.jsonl')).map(entry => entry.name).sort();
  const chosen = [];
  // An excluded session is only counted, once, whatever number of the four conditions it fails: the output holds the number of excluded sessions and
  // nothing of a session or of the condition that failed, because every one of the four can change as a transcript grows (a record is added that names
  // the folder, is attributed to the orchestrator or has another time, as the running tool's own transcript does), and the output of a session that
  // stays excluded must not change with it.
  let excluded = 0;
  for (const name of files) {
    const session = readSession(path.join(options.transcripts, name), mention);
    session.conditions = {
      orchestrator_records: session.orchestratorRecords, ticket_agent_names: session.ticketAgentNames, mailbox_mentions: session.mailboxMentions,
      overlaps_window: session.first !== null && session.first < options.endMs && session.last >= options.startMs,
    };
    const failed = [];
    if (session.conditions.ticket_agent_names > 0) failed.push('ticket_agent_names');
    if (session.conditions.orchestrator_records === 0) failed.push('orchestrator_records');
    if (!session.conditions.overlaps_window) failed.push('overlaps_window');
    if (session.conditions.mailbox_mentions === 0) failed.push('mailbox_mentions');
    const all = [...session.calls.values()];
    session.included = all.filter(call => call.at >= options.startMs && call.at < options.endMs);
    session.gaps = { before_start: all.filter(call => call.at < options.startMs).length, at_or_after_end: all.filter(call => call.at >= options.endMs).length };
    if (failed.length === 0) chosen.push(session); else excluded++;
  }
  return { chosen, excluded, examined: files.length };
}

// ---- The ledger and the boundaries -------------------------------------------------------------------------------------

// The time of a ledger stamp: `ts` or `at`, only when it has a time of day. A date alone is not a time.
function stampTime(event) {
  for (const key of ['ts', 'at']) {
    const value = event[key];
    if (typeof value === 'string' && ISO_TIME.test(value) && !Number.isNaN(Date.parse(value))) return Date.parse(value);
  }
  return null;
}

function readLedger(options) {
  const events = path.join(options.mailbox, 'orchestrator', 'ticket-events.jsonl');
  const listed = path.join(options.mailbox, 'orchestrator', 'tickets.json');
  const tickets = new Map();
  for (const { line, value: event, name } of jsonLines(events, readText(events, 'the ledger'))) {
    if (typeof event.tag !== 'string' || !TAG.test(event.tag)) refuse(STATUS.ledger, `${name}: line ${line} has no usable tag`);
    if (event.from === null && event.to === 'pending') {
      if (tickets.has(event.tag)) refuse(STATUS.ledger, `${event.tag} is issued twice in the ledger`);
      tickets.set(event.tag, { tag: event.tag, issued: stampTime(event), completed: null });
    } else {
      const ticket = tickets.get(event.tag);
      if (ticket === undefined) refuse(STATUS.ledger, `${name}: line ${line} is an event of ${event.tag}, which was not issued before`);
      if (event.to === 'completed' && ticket.completed === null) ticket.completed = stampTime(event);
    }
  }
  if (tickets.size === 0) refuse(STATUS.ledger, 'the ledger holds no ticket');
  let known;
  try { known = JSON.parse(readText(listed, 'tickets.json')); } catch { return refuse(STATUS.input, 'tickets.json is not JSON'); }
  const names = Array.isArray(known?.tickets) ? known.tickets.map(entry => entry?.tag) : null;
  if (names === null) refuse(STATUS.ledger, 'tickets.json has no list of tickets');
  for (const tag of [...tickets.keys(), ...names]) {
    if (typeof tag !== 'string' || !TAG.test(tag)) refuse(STATUS.ledger, 'tickets.json holds a tag that is not an identifier');
    if (!tickets.has(tag) || !names.includes(tag)) refuse(STATUS.ledger, `the ledger and tickets.json disagree about ${tag}`);
  }
  return [...tickets.values()];
}

// The ticket file of a tag: `ticket-<tag>.md` in the release folder or one folder below it. The dispatch helper leaves a copy in a `review-<tag>`
// folder beside the one in the stage folder, so several hits with identical bytes are ONE ticket: the copy in the stage folder (`S<n>`) is the
// file when there is one, else the copy with the earliest time (the time the boundary uses: birth, or modification with --ignore-birth-time). The choice
// is returned, for the boundary source. Copies that differ by a byte, or two copies in stage folders, are exit 4: they are not one ticket.
const STAGE_FOLDER = /^S\d+$/;
const fileTime = (info, options) => (!options.ignoreBirthTime && Number.isFinite(info.birthtimeMs) && info.birthtimeMs > 0 ? { at: Math.floor(info.birthtimeMs), source: 'birth' } : { at: Math.floor(info.mtimeMs), source: 'mtime' });

const severalOf = tag => `the ticket file of ${tag} is in more than one folder`;

// Every copy of the ticket file of a tag, in the release folder or one folder below it. Copies that differ by a byte are refused here, for every ticket and
// whatever gives its boundary (a timed ledger event or a file time): two different texts under one tag are not one ticket.
function ticketCopies(options, tag) {
  const { mailbox } = options;
  const wanted = `ticket-${tag}.md`;
  const found = [];
  for (const entry of readdirSync(mailbox, { withFileTypes: true })) {
    if (entry.isFile() && entry.name === wanted) found.push({ file: path.join(mailbox, entry.name), folder: null });
    if (entry.isDirectory() && existsSync(path.join(mailbox, entry.name, wanted))) found.push({ file: path.join(mailbox, entry.name, wanted), folder: entry.name });
  }
  if (found.length > 1) {
    const bytes = file => { try { return readFileSync(file); } catch { return refuse(STATUS.input, 'a ticket file cannot be read'); } };
    const first = bytes(found[0].file);
    if (found.some(copy => !first.equals(bytes(copy.file)))) refuse(STATUS.ledger, `${severalOf(tag)} and the copies differ`);
  }
  return found;
}

// The copy that gives the boundary of a ticket that has no timed ledger event, from the copies that ticketCopies checked.
function findTicketFile(options, tag, found) {
  if (found.length === 0) return null;
  for (const copy of found) copy.time = fileTime(statSync(copy.file), options);
  if (found.length === 1) return { ...found[0].time, copy: null };
  const several = severalOf(tag);
  const staged = found.filter(copy => copy.folder !== null && STAGE_FOLDER.test(copy.folder));
  if (staged.length > 1) refuse(STATUS.ledger, `${several} (more than one stage folder)`);
  const pool = staged.length === 1 ? staged : found;
  // Copies of one time give the same boundary and the same label, so which of them is kept does not reach the output.
  const chosen = pool.reduce((best, copy) => (copy.time.at < best.time.at ? copy : best));
  return { ...chosen.time, copy: staged.length === 1 ? 'stage-copy' : 'earliest-copy' };
}

// Boundary of each ticket, in ledger order: the timed `from null to pending` event, else the birth time of the ticket file, else its modification
// time. The boundaries must be strictly increasing and before the end: a tie or a reversal (a mailbox copied, a file touched) is exit 4, not an adjustment.
function boundaries(options) {
  const tickets = readLedger(options);
  for (const ticket of tickets) {
    const copies = ticketCopies(options, ticket.tag);
    if (ticket.issued !== null) { ticket.at = ticket.issued; ticket.source = 'ledger'; continue; }
    const file = findTicketFile(options, ticket.tag, copies);
    if (file === null) refuse(STATUS.ledger, `${ticket.tag} has no timed ledger event and no ticket file: no boundary source`);
    ticket.at = file.at;
    ticket.source = file.copy === null ? file.source : `${file.source}:${file.copy}`;
  }
  for (let i = 1; i < tickets.length; i++) {
    if (tickets[i].at <= tickets[i - 1].at) refuse(STATUS.ledger, `ticket boundaries are not strictly increasing: ${tickets[i - 1].tag} then ${tickets[i].tag}`);
  }
  for (const ticket of tickets) if (ticket.at >= options.endMs) refuse(STATUS.ledger, `the boundary of ${ticket.tag} is at or after --end`);
  return tickets;
}

// ---- Prices ---------------------------------------------------------------------------------------------------------------

function readPrices(file) {
  const bytes = (() => { try { return readFileSync(file); } catch { return refuse(STATUS.input, 'the price file cannot be read'); } })();
  let table;
  try { table = JSON.parse(bytes.toString('utf8')); } catch { return refuse(STATUS.input, 'the price file is not JSON'); }
  const models = table?.models;
  if (table?.unit !== PRICE_UNIT || models === null || typeof models !== 'object' || Array.isArray(models)) refuse(STATUS.input, `the price file must have unit "${PRICE_UNIT}" and a models table`);
  for (const entry of Object.values(models)) {
    if (entry === null || typeof entry !== 'object' || !PRICE_KEYS.every(key => typeof entry[key] === 'number' && Number.isFinite(entry[key]) && entry[key] >= 0)) {
      refuse(STATUS.input, `every price entry needs ${PRICE_KEYS.join(', ')} as non-negative numbers`);
    }
  }
  return { models, file: path.basename(file), sha256: createHash('sha256').update(bytes).digest('hex') };
}

const round = (value, places) => Number(value.toFixed(places));

// The dollars of one call, each token category charged once (input, output, cache write as the 1h and 5m buckets, cache read), or null when the
// model has no price or the call has no split of its cache write.
function charge(call, prices) {
  if (prices === null || !Object.hasOwn(prices.models, call.model) || call.usage.split === null) return null;
  const price = prices.models[call.model];
  const { usage } = call;
  const write = (usage.split.five * price.cache_write_5m + usage.split.hour * price.cache_write_1h) / 1e6;
  return { input: usage.input * price.input / 1e6, output: usage.output * price.output / 1e6, cache_write: write, cache_read: usage.read * price.cache_read / 1e6 };
}

// ---- Buckets --------------------------------------------------------------------------------------------------------------

const emptyUsage = () => ({
  input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, cache_write_1h_tokens: 0, cache_write_5m_tokens: 0,
});
const newBucket = () => ({
  calls: 0, owner_prompts: 0, notifications: 0, usage: emptyUsage(), mismatch: { calls: 0, tokens: 0 }, splitMissing: 0, rewrite_calls: 0, rewrite_tokens: 0,
  context_first: null, context_last: null, models: new Map(), session_starts: 0, afterCompleted: 0,
  loads: { loads: 0, eligible: 0, rejected: 0, measured: 0 }, cost: { input: 0, output: 0, cache_write: 0, cache_read: 0, rewrite_write: 0 }, unpriced: false,
});

function addCall(bucket, call, prices) {
  const { usage } = call;
  bucket.calls++;
  bucket.usage.input_tokens += usage.input;
  bucket.usage.output_tokens += usage.output;
  bucket.usage.cache_creation_input_tokens += usage.write;
  bucket.usage.cache_read_input_tokens += usage.read;
  if (usage.split === null) bucket.splitMissing++;
  else {
    bucket.usage.cache_write_1h_tokens += usage.split.hour;
    bucket.usage.cache_write_5m_tokens += usage.split.five;
    if (usage.split.hour + usage.split.five !== usage.write) { bucket.mismatch.calls++; bucket.mismatch.tokens += usage.write - (usage.split.hour + usage.split.five); }
  }
  const context = contextOf(call);
  const rewrite = usage.write * 2 > context;
  if (rewrite) { bucket.rewrite_calls++; bucket.rewrite_tokens += usage.write; }
  bucket.context_first ??= context;
  bucket.context_last = context;
  const key = `${call.model}\u0000${call.effort}`;
  bucket.models.set(key, (bucket.models.get(key) ?? 0) + 1);
  if (call.startsSession) bucket.session_starts++;
  if (call.load !== null) {
    bucket.loads.loads++;
    if (call.load.eligible) { bucket.loads.eligible++; bucket.loads.measured += call.load.result_tokens; } else bucket.loads.rejected++;
  }
  const dollars = charge(call, prices);
  if (dollars === null) bucket.unpriced = true;
  else {
    for (const key of ['input', 'output', 'cache_write', 'cache_read']) bucket.cost[key] += dollars[key];
    if (rewrite) bucket.cost.rewrite_write += dollars.cache_write;
  }
}

const modelEffort = models => [...models.entries()].map(([key, calls]) => { const [model, effort] = key.split('\u0000'); return { model, effort, calls }; })
  .sort((a, b) => (a.model < b.model ? -1 : a.model > b.model ? 1 : a.effort < b.effort ? -1 : a.effort > b.effort ? 1 : 0));

function dollarsOf(bucket, prices) {
  if (prices === null || bucket.unpriced) return null;
  const { cost } = bucket;
  const gross = cost.input + cost.output + cost.cache_write + cost.cache_read;
  return {
    input: round(cost.input, 9), output: round(cost.output, 9), cache_write: round(cost.cache_write, 9), cache_read: round(cost.cache_read, 9), gross: round(gross, 9),
    without_rewrite_cache_writes: round(gross - cost.rewrite_write, 9),
  };
}

function render(bucket, prices) {
  return {
    calls: bucket.calls, owner_prompts: bucket.owner_prompts, notifications: bucket.notifications, usage: bucket.usage,
    cache_write_mismatch: bucket.mismatch, cache_write_split_missing_calls: bucket.splitMissing, rewrite_calls: bucket.rewrite_calls, rewrite_tokens: bucket.rewrite_tokens,
    context_first: bucket.context_first, context_last: bucket.context_last, by_model_effort: modelEffort(bucket.models), session_starts: bucket.session_starts,
    skill_loads: { loads: bucket.loads.loads, eligible: bucket.loads.eligible, rejected: bucket.loads.rejected, measured_tokens: bucket.loads.rejected > 0 ? null : bucket.loads.measured },
    usd: dollarsOf(bucket, prices),
  };
}

const median = numbers => {
  const sorted = [...numbers].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

// ---- The analysis ---------------------------------------------------------------------------------------------------------

// Assigns the included calls and the owner events of the chosen sessions to buckets: calls outside [start, end) are filtered out first, then
// `t(i) <= time < t(i+1)` is the interval of ticket i, and the calls before the first boundary are the pre bucket.
function analyze(options, prices) {
  const { chosen, excluded, examined } = chooseSessions(options);
  const tickets = boundaries(options);
  const calls = [];
  const owners = [];
  chosen.forEach((session, sessionIndex) => {
    session.included.forEach(call => calls.push({ call, session, sessionIndex }));
    for (const event of session.events) {
      if (event.kind !== 'user' || Number.isNaN(event.at) || event.at < options.startMs || event.at >= options.endMs) continue;
      if (event.origin === 'human') owners.push({ event: 'owner_prompt', at: event.at, session, sessionIndex });
      else if (event.origin === 'task-notification') owners.push({ event: 'notification', at: event.at, session, sessionIndex });
    }
  });
  const order = (a, b) => a.at - b.at || a.sessionIndex - b.sessionIndex;
  calls.sort((a, b) => a.call.at - b.call.at || a.sessionIndex - b.sessionIndex || a.call.index - b.call.index);
  owners.sort(order);
  const bucketOf = at => {
    let found = -1;
    for (let i = 0; i < tickets.length && tickets[i].at <= at; i++) found = i;
    return found;
  };
  const pre = newBucket();
  const rows = tickets.map(() => newBucket());
  const target = at => { const index = bucketOf(at); return index < 0 ? pre : rows[index]; };
  for (const entry of calls) {
    entry.bucket = bucketOf(entry.call.at);
    addCall(entry.bucket < 0 ? pre : rows[entry.bucket], entry.call, prices);
    const ticket = tickets[entry.bucket];
    if (ticket !== undefined && ticket.completed !== null && entry.call.at >= ticket.completed) rows[entry.bucket].afterCompleted++;
  }
  for (const owner of owners) {
    owner.bucket = bucketOf(owner.at);
    target(owner.at)[owner.event === 'owner_prompt' ? 'owner_prompts' : 'notifications']++;
  }
  const lastIndex = tickets.length - 1;
  const ticketRows = tickets.map((ticket, index) => {
    const match = KIND.exec(ticket.tag);
    return {
      tag: ticket.tag, kind: match === null ? null : match[2], stage: match === null ? null : match[1], last: index === lastIndex,
      boundary: new Date(ticket.at).toISOString(), boundary_source: ticket.source, ...render(rows[index], prices),
      calls_after_completed: ticket.completed === null ? null : rows[index].afterCompleted,
    };
  });
  return { chosen, excluded, examined, tickets, calls, owners, pre, rows, ticketRows, buckets: [pre, ...rows] };
}

// The stage closes: a stage closes at the boundary of the first ticket whose stage has not appeared before, the last stage at --end.
function stageCloses(analysis, options) {
  const stages = [];
  analysis.ticketRows.forEach((row, index) => {
    if (row.stage !== null && !stages.some(stage => stage.stage === row.stage)) stages.push({ stage: row.stage, opens: index });
  });
  return stages.map((stage, position) => {
    const next = stages[position + 1];
    const boundary = next === undefined ? options.endMs : analysis.tickets[next.opens].at;
    let context = null;
    for (const entry of analysis.calls) if (entry.call.at < boundary) context = contextOf(entry.call);
    return { stage: stage.stage, closed_by: next === undefined ? null : analysis.ticketRows[next.opens].tag, context_tokens: context };
  });
}

function mediansOf(analysis, prices) {
  const groups = new Map();
  for (const [index, row] of analysis.ticketRows.entries()) {
    if (row.last) continue;
    const key = row.kind ?? 'unclassified';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ calls: row.calls, gross: row.usd === null ? null : row.usd.gross, index });
  }
  return Object.fromEntries([...groups.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, list]) => [key, {
    n: list.length, calls: median(list.map(item => item.calls)), gross_usd: prices === null || list.some(item => item.gross === null) ? null : median(list.map(item => item.gross)),
  }]));
}

const baseName = value => path.basename(path.resolve(value));
const windowOf = options => ({ start: new Date(options.startMs).toISOString(), end: new Date(options.endMs).toISOString() });

function inputsOf(options) {
  return {
    transcripts: options.transcripts === undefined ? null : baseName(options.transcripts), mailbox: options.mailbox === undefined ? null : baseName(options.mailbox),
    prices: options.prices === undefined ? null : baseName(options.prices), ignore_birth_time: options.ignoreBirthTime === true,
  };
}

// ---- Sub-commands ---------------------------------------------------------------------------------------------------------

function sessionsCommand(options) {
  const { chosen, excluded, examined } = chooseSessions(options);
  return {
    format: FORMAT, command: 'sessions', inputs: inputsOf(options), window: windowOf(options), examined,
    sessions: chosen.map(session => ({
      session: session.name, first: new Date(session.first).toISOString(), last: new Date(session.last).toISOString(), calls: session.included.length, calls_total: session.calls.size,
      ...session.gaps, conditions: session.conditions,
    })),
    excluded: { total: excluded },
  };
}

function ticketsCommand(options) {
  const prices = options.prices === undefined ? null : readPrices(options.prices);
  const analysis = analyze(options, prices);
  const unpriced = new Set();
  if (prices !== null) for (const entry of analysis.calls) if (!Object.hasOwn(prices.models, entry.call.model)) unpriced.add(entry.call.model);
  if (options.requirePrices && unpriced.size > 0) refuse(STATUS.prices, `no price for the model ${[...unpriced].sort().join(', ')}`);
  const total = newBucket();
  for (const entry of analysis.calls) addCall(total, entry.call, prices);
  total.owner_prompts = analysis.buckets.reduce((sum, bucket) => sum + bucket.owner_prompts, 0);
  total.notifications = analysis.buckets.reduce((sum, bucket) => sum + bucket.notifications, 0);
  const totals = render(total, prices);
  const all = new Map();
  for (const entry of analysis.calls) {
    const key = `${entry.call.model}\u0000${entry.call.effort}`;
    all.set(key, (all.get(key) ?? 0) + 1);
  }
  return {
    format: FORMAT, command: 'tickets', inputs: inputsOf(options), window: windowOf(options),
    sessions: analysis.chosen.map(session => session.name),
    session_gaps: analysis.chosen.map(session => ({ session: session.name, ...session.gaps })),
    prices: prices === null ? null : { file: prices.file, sha256: prices.sha256, unit: PRICE_UNIT, models: Object.keys(prices.models).sort() },
    pre: { bucket: 'pre', ...render(analysis.pre, prices) },
    tickets: analysis.ticketRows,
    totals: { calls: totals.calls, owner_prompts: totals.owner_prompts, notifications: totals.notifications, usage: totals.usage, rewrite_calls: totals.rewrite_calls, rewrite_tokens: totals.rewrite_tokens, usd: totals.usd },
    medians: mediansOf(analysis, prices), stage_close: stageCloses(analysis, options), calls_by_model_effort: modelEffort(all), unpriced_models: [...unpriced].sort(),
    usage_conflicts: analysis.chosen.reduce((sum, session) => sum + session.conflicts, 0), sidechain_records_skipped: analysis.chosen.reduce((sum, session) => sum + session.sidechain, 0),
  };
}

function callsCommand(options) {
  const analysis = analyze(options, null);
  const records = [];
  for (const entry of analysis.calls) {
    const ticket = analysis.tickets[entry.bucket];
    const { call } = entry;
    records.push({
      at: call.at, order: 0, record: {
        type: 'call', session: entry.session.name, message_id: call.id, ts: new Date(call.at).toISOString(), model: call.model, effort: call.effort,
        input_tokens: call.usage.input, output_tokens: call.usage.output, cache_creation_input_tokens: call.usage.write, cache_read_input_tokens: call.usage.read,
        cache_write_1h_tokens: call.usage.split?.hour ?? 0, cache_write_5m_tokens: call.usage.split?.five ?? 0,
        cache_write_split_present: call.usage.split !== null,
        bucket: ticket === undefined ? 'pre' : 'ticket', ticket: ticket?.tag ?? null, boundary_source: ticket?.source ?? null, load: call.load,
      },
    });
  }
  for (const owner of analysis.owners) {
    const ticket = analysis.tickets[owner.bucket];
    records.push({ at: owner.at, order: 1, record: { type: 'event', event: owner.event, session: owner.session.name, ts: new Date(owner.at).toISOString(), bucket: ticket === undefined ? 'pre' : 'ticket', ticket: ticket?.tag ?? null } });
  }
  records.sort((a, b) => a.at - b.at || a.order - b.order);
  return { lines: records.map(entry => `${JSON.stringify(entry.record)}\n`).join(''), summary: { format: FORMAT, command: 'calls', records: records.length } };
}

// The files of a tag from `git archive`: a minimal reader of the ustar stream (the pax headers git adds are skipped).
function archiveFiles(repo, tag) {
  const environment = { ...process.env };
  for (const name of execFileSync('git', ['rev-parse', '--local-env-vars'], { encoding: 'utf8' }).trim().split('\n')) delete environment[name];
  let tar;
  try {
    tar = execFileSync('git', ['-C', repo, 'archive', '--format=tar', tag, '--', 'skills'], { env: environment, maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch { return refuse(STATUS.input, 'a tag or the repository cannot be read with git archive'); }
  const files = new Map();
  for (let at = 0; at + 512 <= tar.length;) {
    const header = tar.subarray(at, at + 512);
    if (header.every(byte => byte === 0)) break;
    const field = (from, to) => header.subarray(from, to).toString('latin1').replace(/\0.*$/s, '');
    const size = parseInt(field(124, 136).trim() || '0', 8);
    const type = field(156, 157);
    const prefix = field(345, 500);
    const name = prefix === '' ? field(0, 100) : `${prefix}/${field(0, 100)}`;
    at += 512;
    if (type === '0' || type === '') files.set(name, tar.subarray(at, at + size));
    at += Math.ceil(size / 512) * 512;
  }
  return files;
}

const wordCount = buffer => (buffer.toString('utf8').match(/\S+/g) ?? []).length;

function skillSizeCommand(options) {
  requireFolder(options.repo, 'the repository folder');
  let calibration = null;
  let ratio = null;
  if (options.transcripts !== undefined) {
    const { chosen } = chooseSessions(options);
    const rejected = {};
    const ratios = [];
    for (const session of chosen) {
      for (const call of session.included) {
        if (call.load === null) continue;
        if (call.load.eligible) ratios.push(call.load.result_chars / call.load.result_tokens);
        else rejected[call.load.reject] = (rejected[call.load.reject] ?? 0) + 1;
      }
    }
    ratio = ratios.length === 0 ? null : { median: round(median(ratios), 6), min: round(Math.min(...ratios), 6), max: round(Math.max(...ratios), 6) };
    calibration = {
      unit: RATIO_UNIT, eligible_loads: ratios.length, rejected_loads: Object.values(rejected).reduce((sum, count) => sum + count, 0),
      rejected: Object.fromEntries(Object.entries(rejected).sort(([a], [b]) => (a < b ? -1 : 1))), ratio,
    };
  }
  const estimate = bytes => ({
    tokens_est: ratio === null ? null : Math.round(bytes / ratio.median),
    tokens_est_range: ratio === null ? null : [Math.round(bytes / ratio.max), Math.round(bytes / ratio.min)],
  });
  const measure = buffers => {
    const bytes = buffers.reduce((sum, buffer) => sum + buffer.length, 0);
    return { bytes, words: buffers.reduce((sum, buffer) => sum + wordCount(buffer), 0), ...estimate(bytes) };
  };
  const tags = options.tags.map(tag => {
    const files = archiveFiles(options.repo, tag);
    const skills = {};
    for (const skill of SKILLS) {
      const found = ['SKILL.md', 'references/role.md', 'references/directed.md'].map(file => ({ path: file, buffer: files.get(`skills/acoder-${skill}/${file}`) })).filter(file => file.buffer !== undefined);
      const always = found.filter(file => file.path !== 'references/directed.md');
      const directed = found.filter(file => file.path === 'references/directed.md');
      skills[skill] = found.length === 0 ? null : {
        files: found.map(file => ({ path: file.path, bytes: file.buffer.length, words: wordCount(file.buffer) })),
        always_loaded: measure(always.map(file => file.buffer)), directed_module: directed.length === 0 ? null : measure(directed.map(file => file.buffer)),
      };
    }
    return { tag, label: 'snapshot estimate', skills };
  });
  return {
    format: FORMAT, command: 'skill-size', inputs: { ...inputsOf(options), repo: baseName(options.repo), tags: options.tags },
    window: options.startMs === undefined ? null : windowOf(options),
    estimate_basis: 'bytes of the tag file divided by the median ratio of characters of loaded result per token; bytes are taken as characters. A snapshot estimate, not an observed cost.',
    calibration, tags,
  };
}

// ---- Main -----------------------------------------------------------------------------------------------------------------

export function execute(argv) {
  const options = parseArguments(argv);
  checkOut(options);
  const writeOut = text => writeFileSync(options.out, text);
  if (options.command === 'calls') {
    const { lines, summary } = callsCommand(options);
    writeOut(lines);
    return `${JSON.stringify(summary)}\n`;
  }
  const result = { sessions: sessionsCommand, tickets: ticketsCommand, 'skill-size': skillSizeCommand }[options.command](options);
  const text = `${JSON.stringify(result, null, 2)}\n`;
  if (options.out === undefined) return text;
  writeOut(text);
  return '';
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    process.stdout.write(execute(process.argv.slice(2)));
  } catch (error) {
    // Only the message of a refusal is printed; it is built from fixed text, file names, line numbers and identifiers. Any other error is not echoed.
    process.stderr.write(`orchestrator-cost: ${error instanceof Refusal ? error.message : 'internal error'}\n`);
    process.exitCode = error instanceof Refusal ? error.status : 1;
  }
}
