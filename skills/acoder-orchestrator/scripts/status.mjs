#!/usr/bin/env node
// The run status helper of acoder (#93): it records what a run waits for, its planned stages and its closed stages, for a reader
// outside the sessions. Two files under <mailbox>/orchestrator/: run-events.jsonl, which only grows, and status.json, the fold of the
// whole log. docs/status-records.md holds both formats. The records are information only: nothing reads them to decide anything.
// Every value of a record comes from a closed list or a closed form, so no free text, question, command line or environment value
// reaches a file or the output; the one exception is a stage title, a public label held to TITLE. The only child process is one `ps`.
// Node built-ins only.
//
//   node status.mjs wait   --mailbox <folder> --on owner|process|reset [--action <id>] [--kind <id>] [--count <N>] [--tag <tag>]
//                          [--stage <id>]... [--until <time>] [--head <sha>] [--tested <sha>] [--release-tag <v>] [--config <path>]
//   node status.mjs resume --mailbox <folder> --cause owner|process|reset
//   node status.mjs plan   --mailbox <folder> --basis confirmed|proposed --source brief|sheet|roadmap|owner
//                          --stage <id>:<LOW|STANDARD|HIGH|->:<title>... [--bundle <id>+<id>]...
//   node status.mjs close  --mailbox <folder> --stage <id>... --head <sha>
//   node status.mjs show   --mailbox <folder> [--json]
//
// A call that records prints one `status:` line and exits 0; a call that is refused or fails prints one and exits 1.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  closeSync, constants, fchmodSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync,
  statSync, writeFileSync, writeSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ON = Object.freeze(['owner', 'process', 'reset']);
export const ACTIONS = Object.freeze(['decision', 'answer', 'dispatch', 'stage-closed', 'run-complete', 'paused']);
export const KINDS = Object.freeze(['start-question', 'budget', 'intake', 'plan-approval', 'tier', 'triage', 'fix-checkpoint', 'stage-decisions',
  'ticket-to-start', 'blocked', 'release-steps', 'other']);
export const BASES = Object.freeze(['confirmed', 'proposed']);
export const SOURCES = Object.freeze(['brief', 'sheet', 'roadmap', 'owner']);
export const TIERS = Object.freeze(['LOW', 'STANDARD', 'HIGH']);
export const REFUSALS = Object.freeze(['unknown-command', 'unknown-flag', 'duplicate-flag', 'missing-value', 'missing-flag', 'flag-not-allowed',
  'bad-value', 'run-folder', 'not-regular', 'hard-link', 'work-tree', 'mailbox-mismatch']);
export const PS_LIMIT_MS = 5000;
export const PS_LIMIT_BYTES = 4 * 1024 * 1024;

const EVENT_FORMAT = 'acoder-run-event/1';
const EVENT_FORMATS = /^acoder-run-event\/(0|[1-9][0-9]*)$/;
const STATUS_FORMAT = 'acoder-run-status/1';
const SEQ_LIMIT = 999999999;
const LIST_LIMIT = 32;
const COUNT_LIMIT = 999;
const WALK_LIMIT = 64;
const CLIENTS = ['claude', 'codex'];
const OPEN_STATES = ['pending', 'active', 'awaiting_validation', 'rework'];
const PS_ARGUMENTS = ['-A', '-o', 'pid=,ppid=,lstart=,comm='];
const PS_ROW = /^ *([0-9]+) +([0-9]+) +[A-Z][a-z]{2} +([A-Z][a-z]{2}) +([0-9]{1,2}) +([0-9]{2}:[0-9]{2}:[0-9]{2}) +([0-9]{4})(?: +(.*))?$/;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const RUN = /^[A-Za-z0-9._-]{1,64}$/;
const STAGE_ID = /^[A-Za-z0-9]{1,16}$/;
// The ticket tag: the pattern and the length of the other helpers of this skill.
const TAG_CHARACTERS = /^[A-Za-z0-9._-]{1,41}$/;
const TAG = /^(.+)-([A-Za-z0-9]+)-(B|R)-(PREPARE|SURVEY|BUILD|FIX|AUDIT|SPEC|CODE|CONFIRM_FIX|DIGEST)-r[1-9][0-9]*$/;
const SHA = /^[0-9a-f]{40}$/;
const RELEASE_TAG = /^v(0|[1-9][0-9]*)(\.(0|[1-9][0-9]*)){2}$/;
const COUNT = /^(0|[1-9][0-9]*)$/;
const TITLE = /^[A-Za-z0-9 .,:()&+'_-]{1,80}$/;
const LONG_WORD = /[^ ]{25}/;
const TIME = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$/;
const SHORT_TIME = /^([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2})Z$/;
// The first line of a saved configuration's CURRENT STATE block: only the lines before it are read.
const CURRENT_STATE = /^CURRENT STATE(?:[ \t(]|\r?$)/;

const matches = (pattern, value) => typeof value === 'string' && pattern.test(value);
const isObject = value => typeof value === 'object' && value !== null && !Array.isArray(value);
const own = (table, key) => Object.prototype.hasOwnProperty.call(table, key);
const stamp = date => `${date.toISOString().slice(0, 19)}Z`;
const isTime = value => {
  if (!matches(TIME, value)) return false;
  const date = new Date(value);
  return !Number.isNaN(date.getTime()) && stamp(date) === value;
};
const isTag = value => matches(TAG_CHARACTERS, value) && TAG.test(value);
const isTitle = value => matches(TITLE, value) && !value.startsWith(' ') && !value.endsWith(' ') && !LONG_WORD.test(value);
const isInteger = (value, low, high) => Number.isInteger(value) && value >= low && value <= high;
const isStageList = (value, atLeast) => Array.isArray(value) && value.length >= atLeast && value.length <= LIST_LIMIT
  && value.every(id => matches(STAGE_ID, id)) && new Set(value).size === value.length;

// ---- The lines of the log ----

function isBy(by) {
  if (!isObject(by)) return false;
  if (by.seen === 'ok') return CLIENTS.includes(by.client) && isInteger(by.pid, 1, Number.MAX_SAFE_INTEGER) && isTime(by.started_at);
  return ['ps-failed', 'no-client'].includes(by.seen) && by.client === 'unknown' && by.pid === null && by.started_at === null;
}

// A bundle is two stages of the plan that both hold the same `<id>+<id>`.
function arePlanStages(stages) {
  if (!Array.isArray(stages) || stages.length < 1 || stages.length > LIST_LIMIT) return false;
  if (!stages.every(stage => isObject(stage) && matches(STAGE_ID, stage.id) && isTitle(stage.title)
    && (stage.tier === null || TIERS.includes(stage.tier)))) return false;
  const byId = new Map(stages.map(stage => [stage.id, stage]));
  if (byId.size !== stages.length) return false;
  return stages.every(({ id, bundle }) => {
    if (bundle === null) return true;
    if (typeof bundle !== 'string') return false;
    const members = bundle.split('+');
    return members.length === 2 && members[0] !== members[1] && members.includes(id) && members.every(member => byId.get(member)?.bundle === bundle);
  });
}

function isWait(event) {
  const { on, action, kind, count, tag, stages, until, head, tested_commit: tested, release_tag: release } = event;
  const owner = on === 'owner';
  const counted = action === 'decision' || action === 'answer';
  const closing = action === 'stage-closed';
  const complete = action === 'run-complete';
  return ON.includes(on)
    && (owner ? ACTIONS.includes(action) : action === null)
    && (kind === null || (owner && KINDS.includes(kind)))
    && (counted ? isInteger(count, 0, COUNT_LIMIT) : count === null)
    && (tag === null || isTag(tag))
    && isStageList(stages, closing ? 1 : 0)
    && (on === 'reset' ? isTime(until) : until === null)
    && (closing ? matches(SHA, head) : head === null)
    && (complete ? matches(SHA, tested) : tested === null)
    && (release === null || (complete && matches(RELEASE_TAG, release)));
}

const TYPES = Object.freeze({
  plan: event => BASES.includes(event.basis) && SOURCES.includes(event.source) && arePlanStages(event.stages),
  wait: isWait,
  resume: event => ON.includes(event.cause),
  close: event => isStageList(event.stages, 1) && matches(SHA, event.head),
});

// One non-empty line: its event when it is valid, else 'ignored' (another major number, or a type this file does not know) or 'damaged'.
function classify(text) {
  let event;
  try { event = JSON.parse(text); } catch { return 'damaged'; }
  if (!isObject(event)) return 'damaged';
  if (event.format !== EVENT_FORMAT) return matches(EVENT_FORMATS, event.format) ? 'ignored' : 'damaged';
  if (typeof event.type !== 'string') return 'damaged';
  if (!own(TYPES, event.type)) return 'ignored';
  const valid = isInteger(event.seq, 1, SEQ_LIMIT) && isTime(event.at) && isBy(event.by) && TYPES[event.type](event);
  return valid ? event : 'damaged';
}

// ---- The fold ----

// The snapshot of a log. Only the keys named here are copied, so an extra key of a line reaches no output.
function fold(bytes, { run, now, ledger }) {
  let seq = 0;
  let damaged = 0;
  let last = null;
  let plan = null;
  let open = null;
  let complete = null;
  const closed = new Map();
  for (const text of bytes.toString('utf8').split('\n')) {
    if (text === '') continue;
    const event = classify(text);
    if (event === 'damaged') damaged += 1;
    if (typeof event === 'string') continue;
    seq = Math.max(seq, event.seq);
    last = event;
    if (event.type === 'plan') {
      plan = event;
      complete = null;
    } else if (event.type === 'wait') {
      // A wait on a process or a reset never takes the place of an open wait on the owner.
      if (event.on === 'owner' || open?.on !== 'owner') open = event;
      if (event.action === 'run-complete') complete = event;
    } else if (event.type === 'resume' && open?.on === event.cause) {
      open = null;
    }
    if (event.type === 'close' || event.action === 'stage-closed' && event.type === 'wait') {
      for (const id of event.stages) closed.set(id, { closed_at: event.at, closed_head: event.head });
    }
  }
  let state = 'open';
  if (open?.action === 'paused') state = 'paused';
  if (complete !== null) state = 'complete';
  return {
    format: STATUS_FORMAT,
    run,
    updated_at: stamp(now()),
    seq,
    log_bytes: bytes.length,
    damaged_lines: damaged,
    orchestrator: last === null ? null
      : { client: last.by.client, pid: last.by.pid, started_at: last.by.started_at, seen: last.by.seen, seen_at: last.at },
    plan: plan === null ? null : {
      basis: plan.basis, source: plan.source, at: plan.at,
      stages: plan.stages.map(({ id, title, tier, bundle }) => ({
        id, title, tier, bundle, state: closed.has(id) ? 'closed' : 'open', ...(closed.get(id) ?? { closed_at: null, closed_head: null }),
      })),
    },
    wait: open === null ? null : {
      seq: open.seq, on: open.on, action: open.action, kind: open.kind, count: open.count, tag: open.tag, stages: open.stages,
      until: open.until, since: open.at,
    },
    run_state: state,
    completed_at: complete?.at ?? null,
    tested_commit: complete?.tested_commit ?? null,
    release_tag: complete?.release_tag ?? null,
    ledger_seen: ledger,
  };
}

// What the ticket ledger shows, so that a reader can tell how old the snapshot is; null when it cannot be read as a ledger.
function readLedger(file) {
  try {
    const info = lstatSync(file);
    if (!info.isFile()) return null;
    const tickets = JSON.parse(readFileSync(file, 'utf8'))?.tickets;
    if (!Array.isArray(tickets)) return null;
    return { tickets: tickets.length, open: tickets.filter(entry => OPEN_STATES.includes(entry?.state)).length, mtime: stamp(info.mtime) };
  } catch {
    return null;
  }
}

// ---- The arguments ----

class Refusal extends Error {}
class LogWrite extends Error {}
const refuse = (reason, flag) => { throw new Refusal(flag === undefined ? reason : `${reason} ${flag}`); };

const VALUE_FLAGS = ['--mailbox', '--on', '--action', '--kind', '--count', '--tag', '--stage', '--until', '--head', '--tested', '--release-tag',
  '--config', '--cause', '--basis', '--source', '--bundle'];
const BARE_FLAGS = ['--json'];
const REPEATED = ['--stage', '--bundle'];
const COMMANDS = Object.freeze({
  wait: { needs: ['--on'], takes: ['--action', '--kind', '--count', '--tag', '--stage', '--until', '--head', '--tested', '--release-tag', '--config'] },
  resume: { needs: ['--cause'], takes: [] },
  plan: { needs: ['--basis', '--source', '--stage'], takes: ['--bundle'] },
  close: { needs: ['--stage', '--head'], takes: [] },
  show: { needs: [], takes: ['--json'] },
});

// The command and its flags: { name, values } where `values` maps a flag to the list of what it was given.
function parseArguments(argv) {
  const [name, ...rest] = argv;
  if (!own(COMMANDS, name ?? '')) refuse('unknown-command');
  const needs = ['--mailbox', ...COMMANDS[name].needs];
  const takes = [...needs, ...COMMANDS[name].takes];
  const values = new Map();
  for (let i = 0; i < rest.length; i += 1) {
    const flag = rest[i];
    const bare = BARE_FLAGS.includes(flag);
    if (!bare && !VALUE_FLAGS.includes(flag)) refuse('unknown-flag');
    if (!takes.includes(flag)) refuse('flag-not-allowed', flag);
    if (values.has(flag) && !REPEATED.includes(flag)) refuse('duplicate-flag', flag);
    let value = true;
    if (!bare) {
      value = rest[i += 1];
      if (value === undefined || value.startsWith('--')) refuse('missing-value', flag);
    }
    values.set(flag, [...(values.get(flag) ?? []), value]);
  }
  for (const flag of needs) if (!values.has(flag)) refuse('missing-flag', flag);
  return { name, values };
}

const one = (values, flag) => values.get(flag)?.[0] ?? null;
// The value of a flag held to its closed form; null when the flag was not given.
const checked = (values, flag, accepts) => {
  const value = one(values, flag);
  if (value !== null && !accepts(value)) refuse('bad-value', flag);
  return value;
};
const stageList = values => {
  const ids = values.get('--stage') ?? [];
  if (!isStageList(ids, 0)) refuse('bad-value', '--stage');
  return ids;
};

function waitKeys(values) {
  const on = checked(values, '--on', value => ON.includes(value));
  const rule = (flag, allowed, required) => {
    if (values.has(flag) && !allowed) refuse('flag-not-allowed', flag);
    if (required && !values.has(flag)) refuse('missing-flag', flag);
  };
  const owner = on === 'owner';
  rule('--action', owner, owner);
  rule('--kind', owner, false);
  const action = checked(values, '--action', value => ACTIONS.includes(value));
  const counted = action === 'decision' || action === 'answer';
  const closing = action === 'stage-closed';
  const complete = action === 'run-complete';
  rule('--count', counted, counted);
  rule('--stage', true, closing);
  rule('--head', closing, closing);
  rule('--tested', complete, complete);
  rule('--release-tag', complete, false);
  rule('--until', on === 'reset', on === 'reset');
  const kind = checked(values, '--kind', value => KINDS.includes(value));
  const count = checked(values, '--count', value => COUNT.test(value) && Number(value) <= COUNT_LIMIT);
  const until = one(values, '--until')?.replace(SHORT_TIME, '$1:00Z') ?? null;
  if (until !== null && !isTime(until)) refuse('bad-value', '--until');
  return {
    on,
    action,
    kind,
    count: count === null ? null : Number(count),
    tag: checked(values, '--tag', isTag),
    stages: stageList(values),
    until,
    head: checked(values, '--head', value => SHA.test(value)),
    tested_commit: checked(values, '--tested', value => SHA.test(value)),
    release_tag: checked(values, '--release-tag', value => RELEASE_TAG.test(value)),
  };
}

function planKeys(values) {
  const basis = checked(values, '--basis', value => BASES.includes(value));
  const source = checked(values, '--source', value => SOURCES.includes(value));
  const stages = values.get('--stage').map(text => {
    const parts = text.match(/^([^:]*):([^:]*):(.*)$/s);
    if (parts === null) refuse('bad-value', '--stage');
    return { id: parts[1], title: parts[3], tier: parts[2] === '-' ? null : parts[2], bundle: null };
  });
  if (!arePlanStages(stages)) refuse('bad-value', '--stage');
  // A stage is named by one --bundle only. A bundle of two is kept; a larger one is not, and leaves its stages unbundled.
  const named = new Set();
  for (const bundle of values.get('--bundle') ?? []) {
    const members = bundle.split('+').map(id => stages.find(stage => stage.id === id));
    if (members.length < 2 || new Set(members).size !== members.length) refuse('bad-value', '--bundle');
    if (!members.every(stage => stage !== undefined && !named.has(stage))) refuse('bad-value', '--bundle');
    for (const stage of members) {
      named.add(stage);
      if (members.length === 2) stage.bundle = bundle;
    }
  }
  return { basis, source, stages };
}

// The keys of the event a command records, in the order of the format.
const KEYS = Object.freeze({
  wait: waitKeys,
  resume: values => ({ cause: checked(values, '--cause', value => ON.includes(value)) }),
  plan: planKeys,
  close: values => ({ stages: stageList(values), head: checked(values, '--head', value => SHA.test(value)) }),
});

// ---- The mailbox ----

const lstatIfThere = file => {
  try {
    return lstatSync(file);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
};

// The folder of the run and its files, only when nothing on the way to them could take a write elsewhere. Checked at the start of
// a call; a folder that is moved or swapped during the call is an accepted limit (docs/status-records.md).
function confine(mailbox) {
  // A `..` is refused: resolving it would take a link out of the path without looking at it.
  if (mailbox === '' || mailbox.split(path.sep).includes('..')) refuse('run-folder');
  const folder = path.resolve(mailbox);
  let at = path.parse(folder).root;
  for (const part of folder.slice(at.length).split(path.sep).filter(Boolean)) {
    at = path.join(at, part);
    let info = null;
    try { info = lstatSync(at); } catch { /* refused below */ }
    if (!info?.isDirectory()) refuse('run-folder');
  }
  const run = path.basename(folder);
  if (!RUN.test(run)) refuse('run-folder');
  for (let above = folder; ; above = path.dirname(above)) {
    let found = null;
    try { found = lstatIfThere(path.join(above, '.git')); } catch { refuse('run-folder'); }
    if (found !== null) refuse('work-tree');
    if (above === path.dirname(above)) break;
  }
  const orchestrator = path.join(folder, 'orchestrator');
  const files = {
    run, folder, orchestrator,
    log: path.join(orchestrator, 'run-events.jsonl'),
    snapshot: path.join(orchestrator, 'status.json'),
    ledger: path.join(orchestrator, 'tickets.json'),
  };
  const parent = lstatIfThere(orchestrator);
  if (parent !== null) {
    if (!parent.isDirectory()) refuse('not-regular');
    const log = lstatIfThere(files.log);
    const snapshot = lstatIfThere(files.snapshot);
    if ([log, snapshot].some(info => info !== null && !info.isFile())) refuse('not-regular');
    if (log !== null && log.nlink > 1) refuse('hard-link');
  }
  return files;
}

// Whether the saved configuration has exactly one `Mailbox:` line, and it names this folder.
function namesMailbox(config, folder) {
  try {
    if (!statSync(config).isFile()) return false;
    const lines = readFileSync(config, 'utf8').split('\n');
    const state = lines.findIndex(line => CURRENT_STATE.test(line));
    const found = (state === -1 ? lines : lines.slice(0, state)).filter(line => line.startsWith('Mailbox:'));
    if (found.length !== 1) return false;
    const value = found[0].replace(/\r$/, '').replace(/ +$/, '').slice('Mailbox:'.length).replace(/^ +/, '');
    return path.isAbsolute(value) && realpathSync.native(value) === realpathSync.native(folder);
  } catch {
    return false;
  }
}

// ---- The client that called ----

const unseen = seen => ({ client: 'unknown', pid: null, started_at: null, seen });

// The rows of `ps` by process id, or null when a row cannot be read.
function processTable(output) {
  const table = new Map();
  for (const line of output.split('\n')) {
    if (line === '') continue;
    const row = line.match(PS_ROW);
    if (row === null) return null;
    const [, pid, ppid, month, day, time, year, command = ''] = row;
    const started = `${year}-${String(MONTHS.indexOf(month) + 1).padStart(2, '0')}-${day.padStart(2, '0')}T${time}Z`;
    if (!isTime(started)) return null;
    table.set(Number(pid), { pid: Number(pid), ppid: Number(ppid), started, name: command.slice(command.lastIndexOf('/') + 1) });
  }
  return table;
}

// The nearest ancestor of `pid` that is a client, from one `ps` that asks for no arguments and no environment.
function identify({ env, pid, psLimitMs, psLimitBytes }) {
  const result = spawnSync('ps', PS_ARGUMENTS, {
    env: { PATH: env.PATH, LC_ALL: 'C', TZ: 'UTC0' },
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: psLimitMs, maxBuffer: psLimitBytes, killSignal: 'SIGKILL',
  });
  if (result.error !== undefined || result.status !== 0) return unseen('ps-failed');
  const table = processTable(result.stdout);
  let current = table?.get(pid);
  if (current === undefined) return unseen('ps-failed');
  const walked = new Set([pid]);
  for (let step = 0; step < WALK_LIMIT; step += 1) {
    current = table.get(current.ppid);
    if (current === undefined || walked.has(current.pid)) break;
    walked.add(current.pid);
    if (CLIENTS.includes(current.name)) return { client: current.name, pid: current.pid, started_at: current.started, seen: 'ok' };
  }
  return unseen('no-client');
}

// ---- The two files ----

const NO_FOLLOW = constants.O_NOFOLLOW | constants.O_NONBLOCK;

function readLog(file) {
  let fd;
  try {
    fd = openSync(file, constants.O_RDONLY | NO_FOLLOW);
  } catch (error) {
    if (error.code === 'ENOENT') return Buffer.alloc(0);
    throw error;
  }
  try { return readFileSync(fd); } finally { closeSync(fd); }
}

// Appends one event and returns its seq. The one write begins with a newline, so what another call left half written cannot join it.
function append(files, event, write) {
  let fd;
  try {
    try { mkdirSync(files.orchestrator); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    fd = openSync(files.log, constants.O_RDWR | constants.O_APPEND | constants.O_CREAT | NO_FOLLOW, 0o644);
    // Checked on the open file, before any byte or mode of it changes.
    const info = fstatSync(fd);
    if (!info.isFile()) refuse('not-regular');
    if (info.nlink !== 1) refuse('hard-link');
    const seq = fold(readFileSync(fd), { run: files.run, now: () => new Date(0), ledger: null }).seq + 1;
    if (seq > SEQ_LIMIT) throw new LogWrite();
    fchmodSync(fd, 0o644);
    const bytes = Buffer.from(`\n${JSON.stringify({ format: EVENT_FORMAT, seq, ...event })}\n`);
    if (write(fd, bytes) !== bytes.length) throw new LogWrite();
    return seq;
  } catch (error) {
    if (error instanceof Refusal) throw error;
    throw new LogWrite();
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function writeSnapshot(files, snapshot, { pid, rename }) {
  const temporary = `${files.snapshot}.${pid}.${randomBytes(6).toString('hex')}.tmp`;
  const fd = openSync(temporary, 'wx', 0o644);
  try {
    try {
      writeFileSync(fd, `${JSON.stringify(snapshot)}\n`);
      fchmodSync(fd, 0o644);
    } finally {
      closeSync(fd);
    }
    rename(temporary, files.snapshot);
  } finally {
    rmSync(temporary, { force: true });
  }
}

// ---- The commands ----

function describe(status) {
  const lines = [`run: ${status.run}`, `state: ${status.run_state}`];
  const { wait } = status;
  const fields = wait === null ? ['nothing'] : [
    `on ${wait.on}`,
    ...['action', 'kind', 'count', 'tag'].filter(key => wait[key] !== null).map(key => `${key} ${wait[key]}`),
    ...(wait.stages.length > 0 ? [`stages ${wait.stages.join(' ')}`] : []),
    ...(wait.until === null ? [] : [`until ${wait.until}`]),
    `since ${wait.since}`,
  ];
  lines.push(`waiting: ${fields.join(', ')}`);
  for (const stage of status.plan?.stages ?? []) {
    const state = stage.state === 'closed' ? `closed ${stage.closed_at} ${stage.closed_head}` : 'open';
    const bundle = stage.bundle === null ? '' : `, bundle ${stage.bundle}`;
    lines.push(`stage ${stage.id}: ${state}, tier ${stage.tier ?? '-'}${bundle}, ${stage.title}`);
  }
  return `${lines.join('\n')}\n`;
}

function execute(argv, options) {
  const { now, write } = options;
  const { name, values } = parseArguments(argv);
  const keys = name === 'show' ? null : KEYS[name](values);
  const files = confine(one(values, '--mailbox'));
  const view = () => fold(readLog(files.log), { run: files.run, now, ledger: readLedger(files.ledger) });
  if (name === 'show') {
    const status = view();
    return { exitCode: 0, stdout: values.has('--json') ? `${JSON.stringify(status)}\n` : describe(status) };
  }
  if (values.has('--config') && !namesMailbox(one(values, '--config'), files.folder)) refuse('mailbox-mismatch');
  const event = { at: stamp(now()), type: name, by: identify(options), ...keys };
  const seq = append(files, event, write);
  try {
    writeSnapshot(files, view(), options);
  } catch {
    return { exitCode: 1, stdout: `status: recorded ${name} ${seq}, snapshot not written\n` };
  }
  return { exitCode: 0, stdout: `status: recorded ${name} ${seq}\n` };
}

// The helper as a function. Returns { exitCode, stdout }; it prints no argument, path, file content or error text of its own.
export function run(argv, {
  env = process.env, pid = process.pid, now = () => new Date(), write = (fd, bytes) => writeSync(fd, bytes), rename = renameSync,
  psLimitMs = PS_LIMIT_MS, psLimitBytes = PS_LIMIT_BYTES,
} = {}) {
  try {
    return execute(argv, { env, pid, now, write, rename, psLimitMs, psLimitBytes });
  } catch (error) {
    let line = 'failed: internal';
    if (error instanceof Refusal) line = `refused: ${error.message}`;
    if (error instanceof LogWrite) line = 'failed: log-write';
    return { exitCode: 1, stdout: `status: ${line}\n` };
  }
}

// ---- Command-line entry: runs only when this file is the program, also when it is started through a symbolic link ----
const realPath = file => {
  try { return realpathSync(file); } catch { return null; }
};
if (process.argv[1] !== undefined && realPath(process.argv[1]) === realPath(fileURLToPath(import.meta.url))) {
  const result = run(process.argv.slice(2));
  process.stdout.write(result.stdout);
  process.exitCode = result.exitCode;
}
