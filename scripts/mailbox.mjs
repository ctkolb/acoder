#!/usr/bin/env node
// A standalone helper for the mailbox of a closed run (issue #76). Node built-ins only. It removes nothing of a mailbox and it
// never changes a mode. Links are never followed. What it does and refuses is in docs/ci.md, "Mailbox helper".
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const HELP = `Usage: node scripts/mailbox.mjs [plan] --mailbox <absolute path>

  plan     (the default) files and bytes per class and per stage; writes nothing

The helper removes nothing. You delete the originals by hand after verify.
`;

export class Refusal extends Error {}
class Usage extends Error {}
const refuse = message => { throw new Refusal(message); };

// ---- Classes and types -------------------------------------------------------------------------------------------

const KEEP_TREES = ['orchestrator', 'inputs', 'archive'];
const KEEP_NAMES = /^(?:(?:ticket|sheet|rework)-.*\.md|report-.*\.(?:md|json)|triage\.md|(?:dispatch|usage|manifest|mutants)-.*\.json)$/s;

// `keep` or `pack`, by the path inside the mailbox; the first rule that fits wins.
export function classOf(rel, type) {
  const parts = rel.split('/');
  if (KEEP_TREES.includes(parts[0])) return 'keep';
  if (type !== 'file') return 'pack';
  if (parts.length === 1) return 'keep';
  return parts.length === 2 && KEEP_NAMES.test(parts[1]) ? 'keep' : 'pack';
}

export function typeOf(info) {
  if (info.isSymbolicLink()) return 'link';
  if (info.isDirectory()) return 'dir';
  if (info.isFile()) return 'file';
  if (info.isFIFO()) return 'fifo';
  if (info.isSocket()) return 'socket';
  return info.isBlockDevice() || info.isCharacterDevice() ? 'device' : 'unknown';
}

// The text of a name or a link target, or null when its bytes are not UTF-8: the archive holds names as UTF-8.
const decode = bytes => {
  const text = bytes.toString('utf8');
  return Buffer.from(text, 'utf8').equals(bytes) ? text : null;
};

// ---- Reading the mailbox -----------------------------------------------------------------------------------------

const lstatOrNull = file => {
  try { return fs.lstatSync(file); } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  }
};
// A link is not followed and a pipe does not block: what is opened is checked before it is read.
const openForRead = file => fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
const canRead = file => {
  try { fs.closeSync(openForRead(file)); return true; } catch { return false; }
};
function readRegular(file) {
  const fd = openForRead(file);
  try {
    if (!fs.fstatSync(fd).isFile()) throw new Error('not a regular file');
    return fs.readFileSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

const holdsRun = folder => {
  try { fs.lstatSync(path.join(folder, 'orchestrator', 'tickets.json')); return true; } catch { return false; }
};

// Every entry of the mailbox, parents before what they hold, and every path that makes `pack` refuse. `list` and `stat` stand for
// the file system, so that a test can show what it cannot make on every host.
export function scanMailbox(root, { list = folder => fs.readdirSync(folder, { encoding: 'buffer' }), stat = fs.lstatSync } = {}) {
  const entries = [];
  const problems = [];
  const problem = (rel, reason) => problems.push({ path: rel, reason });
  const visit = rel => {
    let names;
    try { names = list(path.join(root, rel)); } catch { problem(rel, 'a folder that cannot be read'); return; }
    for (const bytes of names.sort(Buffer.compare)) {
      const name = decode(bytes);
      const child = `${rel === '' ? '' : `${rel}/`}${bytes.toString('utf8')}`;
      if (name === null) { problem(child, 'a name that the archive format cannot hold (not UTF-8)'); continue; }
      const full = path.join(root, child);
      let info;
      try { info = stat(full); } catch { problem(child, 'cannot be read'); continue; }
      const type = typeOf(info);
      const entry = {
        path: child, type, class: classOf(child, type), size: type === 'file' ? info.size : 0,
        mode: info.mode & 0o7777, mtimeMs: info.mtimeMs, link: null,
      };
      entries.push(entry);
      const packed = entry.class === 'pack';
      if (type === 'link') {
        entry.link = decode(fs.readlinkSync(full, { encoding: 'buffer' }));
        if (packed && entry.link === null) problem(child, 'a link target that the archive format cannot hold (not UTF-8)');
      } else if (type === 'dir') {
        if (holdsRun(full)) problem(child, 'holds a run of its own (orchestrator/tickets.json)');
        visit(child);
      } else if (packed && type === 'file') {
        if (info.nlink > 1) problem(child, 'a file with more than one link');
        else if (!canRead(full)) problem(child, 'a file that cannot be read');
      } else if (packed && type !== 'fifo') {
        problem(child, `a ${type} cannot be packed`);
      }
    }
  };
  visit('');
  return { entries, problems };
}

// The mailbox path, checked before anything else: its own real path, a run folder, and not inside another run.
export function identify(mailbox) {
  const no = what => refuse(`the --mailbox path ${JSON.stringify(mailbox)} ${what}`);
  if (!path.isAbsolute(mailbox)) no('is not an absolute path');
  let real;
  try { real = fs.realpathSync.native(mailbox); } catch { no('does not exist or cannot be read'); }
  if (real !== mailbox) no('is not its own real path (a link, "." or "..", or a trailing separator)');
  const info = fs.lstatSync(real);
  if (!info.isDirectory()) no('is not a folder');
  let home = null;
  try { home = fs.statSync(os.homedir()); } catch { /* no home folder to compare with */ }
  if (path.dirname(real) === real || (home !== null && home.dev === info.dev && home.ino === info.ino)) no('is the file system root or a home folder');
  if (!lstatOrNull(path.join(real, 'orchestrator'))?.isDirectory()) no('holds no orchestrator folder');
  if (!lstatOrNull(path.join(real, 'orchestrator', 'tickets.json'))?.isFile()) no('holds no orchestrator/tickets.json file');
  const archive = lstatOrNull(path.join(real, 'archive'));
  if (archive !== null && !archive.isDirectory()) no('is not usable: archive is not a real folder');
  for (let below = real; path.dirname(below) !== below; below = path.dirname(below)) {
    const above = path.dirname(below);
    if (lstatOrNull(path.join(above, 'orchestrator', 'tickets.json')) !== null) no(`lies inside another run: ${JSON.stringify(above)}`);
  }
  return real;
}

// ---- The ledger --------------------------------------------------------------------------------------------------

const CLOSED = ['completed', 'superseded', 'cancelled'];
const answered = entry => ['blocked', 'rework'].includes(entry.state) && typeof entry.superseded_by === 'string' && entry.superseded_by !== '';

// `veto` is null when no ticket is open, else why `pack` refuses. `readable` is false when the file tells nothing about the run.
export function ledgerState(mailbox) {
  const no = (veto, readable, entries = []) => ({ veto, readable, entries });
  let list;
  try { list = JSON.parse(readRegular(path.join(mailbox, 'orchestrator', 'tickets.json')).toString('utf8'))?.tickets; } catch {
    return no('the ledger cannot be read', false);
  }
  if (!Array.isArray(list) || !list.every(entry => typeof entry?.tag === 'string' && typeof entry.state === 'string')) {
    return no('the ledger does not have the documented shape', false);
  }
  if (list.length === 0) return no('the ledger has no entry', false);
  const open = list.filter(entry => !CLOSED.includes(entry.state) && !answered(entry));
  if (open.length === 0) return no(null, true, list);
  return no(`open entries: ${open.map(entry => `${JSON.stringify(entry.tag)} (${entry.state})`).join(', ')}`, true, list);
}

// ---- plan --------------------------------------------------------------------------------------------------------

// The group of a path, for display only: it selects nothing.
function groupsOf(mailbox, tickets) {
  const stageOf = entry => {
    if (typeof entry?.ticket !== 'string') return null;
    const parts = path.relative(mailbox, path.resolve(mailbox, entry.ticket)).split(path.sep);
    return parts.length > 1 && parts[0] !== '..' ? parts[0] : null;
  };
  const stages = [...new Set(tickets.map(stageOf).filter(stage => stage !== null))];
  return rel => {
    const [first, second] = rel.split('/');
    if (stages.includes(first)) return `stage ${first}`;
    if (first.startsWith('review-')) {
      const stage = stageOf(tickets.find(entry => entry.tag === first.slice('review-'.length)));
      if (stage !== null) return `stage ${stage}`;
    }
    if (first === 'checkouts' && second !== undefined) {
      const fit = stages.filter(stage => second === stage || second.startsWith(`${stage}-`));
      if (fit.length === 1) return `stage ${fit[0]}`;
    }
    return `${first} (not a stage)`;
  };
}

const tally = () => ({ files: 0, bytes: 0 });
const add = (total, entry) => { total.files++; total.bytes += entry.size; };
const amount = total => `${total.files} files, ${total.bytes} bytes`;

function plan(mailbox) {
  const ledger = ledgerState(mailbox);
  const { entries, problems } = scanMailbox(mailbox);
  const group = groupsOf(mailbox, ledger.entries);
  const classes = { keep: tally(), pack: tally(), total: tally() };
  const groups = new Map();
  for (const entry of entries) {
    if (entry.type === 'dir') continue;
    add(classes[entry.class], entry);
    add(classes.total, entry);
    const name = group(entry.path);
    if (!groups.has(name)) groups.set(name, { keep: tally(), pack: tally() });
    add(groups.get(name)[entry.class], entry);
  }
  return [
    `Mailbox: ${mailbox}`,
    `Ledger: ${ledger.veto === null ? 'no open ticket' : `vetoes pack: ${ledger.veto}`}`,
    'Class totals:',
    ...Object.entries(classes).map(([name, total]) => `  ${name}: ${amount(total)}`),
    'Groups (for display only):',
    ...[...groups.keys()].sort().map(name => `  ${name}: keep ${amount(groups.get(name).keep)}; pack ${amount(groups.get(name).pack)}`),
    ...(problems.length === 0 ? ['No path of the pack class makes pack refuse.']
      : ['Pack would refuse these paths:', ...problems.map(one => `  ${JSON.stringify(one.path)}: ${one.reason}`)]),
  ];
}

// ---- The command line --------------------------------------------------------------------------------------------

// The flags of each command; the first is required.
const COMMANDS = { plan: ['--mailbox'] };

export function parseArguments(argv) {
  const usage = message => { throw new Usage(message); };
  if (argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h')) return { command: 'help', values: {} };
  const rest = [...argv];
  const command = rest.length > 0 && !rest[0].startsWith('-') ? rest.shift() : 'plan';
  if (!Object.hasOwn(COMMANDS, command)) usage(`unknown command ${JSON.stringify(command)}`);
  const values = {};
  for (let i = 0; i < rest.length; i += 2) {
    const flag = rest[i];
    if (!COMMANDS[command].includes(flag)) usage(`${command} does not take ${JSON.stringify(flag)}`);
    if (Object.hasOwn(values, flag)) usage(`${flag} was given twice`);
    if (rest[i + 1] === undefined) usage(`${flag} needs a value`);
    values[flag] = rest[i + 1];
  }
  const [required] = COMMANDS[command];
  if (!Object.hasOwn(values, required)) usage(`${command} needs ${required}`);
  return { command, values };
}

export async function main(argv) {
  const out = text => process.stdout.write(`${text}\n`);
  try {
    const { command, values } = parseArguments(argv);
    if (command === 'help') process.stdout.write(HELP);
    else out(plan(identify(values['--mailbox'])).join('\n'));
    return 0;
  } catch (error) {
    const kind = error instanceof Usage ? 'usage' : error instanceof Refusal ? 'refused' : 'failed';
    process.stderr.write(`mailbox: ${kind}: ${error.message}\n`);
    return kind === 'usage' ? 2 : 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  process.exitCode = await main(process.argv.slice(2));
}
