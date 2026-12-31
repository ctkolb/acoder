#!/usr/bin/env node
// Grading tool of the v0.4.6 review comparison (#71). Node 22, no dependency. The binding text is docs/research/v0.4.6/protocol-71.md
// (D-120), its section 5 above all. The OWNER runs the commands; the tests use stubs and start no model.
//
// Commands, in their order for one change: extract --change P, pool --change P, commands --change P (prints the one command of the
// grader), grade --change P (starts the one grader of the change), adjudicate --change P [--sheet <file>] (writes the template of
// the owner's sheet; with --sheet, checks and seals the filled one). Then, once for the run: score [--public], which opens the key and
// stores the result, and prints it from then on. Each takes --config <file>, the private file of the replay tool. No price, cap or
// home path is written in this file.
//
// Exit codes: 0 done; 2 usage; 3 an input cannot be read or is not what it must be; 6 refused; 8 internal. A contradictory input has
// its own code and prints nothing: 11 unknown-id, 12 confirmed-without-cluster, 13 mixed-deviation, 14 two-severities,
// 15 hash-differs, 16 union-check, 18 invalid-sheet.
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  budgetState, cellPaths, cellRows, classify, claudeControls, claudeSettings, claudeStart, compareRows, exportProblems, linesOf, loadConfig, probeRecords, PROTOCOL,
  providerErrors, requestBound, requireBinding, scanRecord, sessionRecords, sha256, startGate, toolCalls, toPico, transcriptText, usdOf, walkTree,
} from './review-replay.mjs';

const STATUS = { ok: 0, usage: 2, input: 3, refused: 6, internal: 8 };
export const CONTRADICTIONS = Object.freeze({ 'unknown-id': 11, 'confirmed-without-cluster': 12, 'mixed-deviation': 13, 'two-severities': 14, 'hash-differs': 15, 'union-check': 16, 'invalid-sheet': 18 });
const HERE = path.dirname(fileURLToPath(import.meta.url));

class Refusal extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const refuse = (status, message) => { throw new Refusal(status, message); };
// Contradictory input: a fixed code and no output (section 5).
const contradictory = name => refuse(CONTRADICTIONS[name], '');
const json = value => `${JSON.stringify(value, null, 1)}\n`;
const readJson = (file, what) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return refuse(STATUS.input, `${what} cannot be read as JSON`); } };
const fileSha = file => sha256(readFileSync(file));
// A record is written once: an existing file is never overwritten.
const writeNew = (file, data) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, data, { flag: 'wx' }); };
const posix = value => value.split(path.sep).join('/');

// ---- Folders ------------------------------------------------------------------------------------------------------------------

// A folder with no permission bits (the key folder), opened for one action.
function opened(folder, action) {
  mkdirSync(folder, { recursive: true });
  chmodSync(folder, 0o700);
  try { return action(folder); } finally { chmodSync(folder, 0o000); }
}
function unlock(target) {
  let info;
  try { info = lstatSync(target); } catch { return; }
  if (info.isSymbolicLink()) return;
  chmodSync(target, (info.mode & 0o7777) | (info.isDirectory() ? 0o700 : 0o600));
  if (info.isDirectory()) for (const name of readdirSync(target)) unlock(path.join(target, name));
}
const remove = target => { unlock(target); rmSync(target, { recursive: true, force: true }); };
function setReadOnly(target) {
  const info = lstatSync(target);
  if (info.isSymbolicLink()) return;
  if (info.isDirectory()) for (const name of readdirSync(target)) setReadOnly(path.join(target, name));
  chmodSync(target, info.mode & 0o7555);
}
// A copy of a durable record, with the hash check of the copy (section 4).
function durable(source, target) {
  writeNew(target, readFileSync(source));
  if (fileSha(target) !== fileSha(source)) refuse(STATUS.internal, 'a copy of a record does not verify');
}

// ---- The owner's configuration ------------------------------------------------------------------------------------------------

const strings = value => Array.isArray(value) && value.every(entry => typeof entry === 'string' && entry !== '');
function gradingConfig(config) {
  const grading = config.grading;
  if (!(typeof grading?.model === 'string' && grading.model !== '' && Number.isSafeInteger(grading.window) && grading.window > 0 && strings(grading.bannedTokens) && strings(grading.deps))) {
    refuse(STATUS.input, 'the configuration needs grading.model, grading.window, grading.bannedTokens and grading.deps');
  }
  return grading;
}

const gradingFolder = (config, change) => path.join(config.cellsRoot, 'grading', change);
const gradingRecords = (config, change, ...parts) => path.join(config.records, 'grading', change, ...parts);
const keyName = change => `grading-${change}.json`;

// ---- Paths: the fixed map of a source (section 5) ------------------------------------------------------------------------------

const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Every mapped prefix becomes its name below the folder of the throwaway copy: tip, base, a dependency or the work folder.
function rewritePaths(text, map) {
  const sorted = [...map].sort((a, b) => b.from.length - a.from.length);
  if (sorted.length === 0) return text;
  const pattern = new RegExp(`(?<![A-Za-z0-9._-])(?:${sorted.map(entry => escape(entry.from)).join('|')})(?![A-Za-z0-9_-]|\\.[A-Za-z0-9_-])`, 'g');
  return text.replace(pattern, from => `./${sorted.find(entry => entry.from === from).to}`);
}
// An absolute path that the map left: it names a place that the grader's copy does not have.
const OUTSIDE = /(?<![A-Za-z0-9._~-])\/(?:Users|home|private|var|tmp|opt|etc|root|Volumes|mnt|srv|Library|Applications|work|workspace)(?![A-Za-z0-9._-])/;

// ---- The reproduction files ------------------------------------------------------------------------------------------------------

const TOKEN = /[^\s"'`;|&<>()=,]+/g;
const SCRIPT = /\.(?:sh|bash|zsh|js|mjs|cjs|ts|py|rb|pl)$/;
export const ATTACHMENT_LIMIT = 256 * 1024;

// The scratch files that the command, or a file already taken, names. `read(file)` gives the bytes of a file of the source's scratch
// folder, null for a place there without a file, and undefined for a place elsewhere. A relative name is taken against the folder of
// the file that names it, and against `bases` for the command. A script named by its full path that is not there is `missing`.
function attachments(command, { bases, read }) {
  const taken = new Map();
  let missing = false;
  const namesOf = (text, folders) => {
    const names = new Map();
    for (const token of text.match(TOKEN) ?? []) {
      const absolute = path.isAbsolute(token);
      if (!absolute && !/[./]/.test(token)) continue;
      for (const file of absolute ? [path.normalize(token)] : folders.map(folder => path.resolve(folder, token))) {
        const bytes = read(file);
        if (Buffer.isBuffer(bytes)) {
          if (!taken.has(file)) taken.set(file, { bytes, names: null });
          names.set(token, file);
          break;
        }
        if (bytes === null && absolute && SCRIPT.test(token)) missing = true;
      }
    }
    return names;
  };
  const commandNames = namesOf(command, bases);
  // A map keeps the order of its insertions, and the loop meets the ones made during it.
  for (const [file, entry] of taken) entry.names = namesOf(entry.bytes.toString('utf8'), [path.dirname(file)]);
  return { taken, commandNames, missing };
}

// ---- The banned tokens ----------------------------------------------------------------------------------------------------------

// The categories of section 5: arm letters in tag form, model and client names, tags, session ids, denied paths, home paths. The
// owner's list of the configuration comes on top; both are in the execution record (this file and the configuration).
const BANNED = [
  /(?<![A-Za-z])(?:claude|anthropic|codex|openai|gpt|sol|opus|sonnet|haiku|fable)(?![A-Za-z])/i,
  /\b[Aa]rm[ -][A-F]\b|K-nolist/,
  /acoder-[A-Za-z0-9]+-[A-Z]-[A-Z_]+-r\d+|acoder-X\d+/i,
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
  /\/(?:Users|home)\/[^\s'"`/]/,
];
function bannedTest(context) {
  const { config } = context;
  const words = [
    ...config.grading.bannedTokens, ...Object.values(config.clients).map(client => client.model), config.grading.model,
    config.cellsRoot, config.mailbox, config.repository, config.usageLedger, config.codexHome, config.claudeHome, os.homedir(),
    ...sessionRecords(config).map(record => record.end?.sessionId).filter(Boolean),
  ].map(word => word.toLowerCase());
  return text => BANNED.some(pattern => pattern.test(text)) || words.some(word => text.toLowerCase().includes(word));
}

// ---- One representation, the same for every source (section 5) ------------------------------------------------------------------

const printable = bytes => {
  if (bytes.includes(0)) return false;
  try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); return true; } catch { return false; }
};

// A raw finding of either source as an item of the allowlist, with its hold code.
export function represent(raw, { map: full, bases, read, banned }) {
  // A historical or replay session also names its scratch folder by its own name, which holds its tag.
  const map = [...full, ...full.filter(entry => entry.to === 'work' && path.basename(entry.from).startsWith('scratch-')).map(entry => ({ from: path.basename(entry.from), to: 'work' }))];
  const { taken, commandNames, missing } = attachments(raw.command, { bases, read });
  const stored = new Map([...taken.keys()].map((file, index) => {
    const extension = /\.([A-Za-z0-9]{1,8})$/.exec(file)?.[1] ?? 'txt';
    return [file, `repro-${index + 1}.${extension}`];
  }));
  const rewrite = (text, names) => rewritePaths(text.replace(TOKEN, token => (names.has(token) ? `./${stored.get(names.get(token))}` : token)), map);
  const mapped = rewritePaths(raw.file, map);
  const relative = mapped.replace(/^\.\/(?:tip\/)?/, '');
  // Outside the export: a path that the map left, one that climbs, or one of the scratch folder. The grader is given none.
  const outside = /^[/~]/.test(relative) || relative.split('/').includes('..') || /^\.\/work(?:\/|$)/.test(mapped) || OUTSIDE.test(relative);
  const item = {
    location: Number.isInteger(raw.line) && raw.line > 0 ? `${relative}:${raw.line}` : relative,
    claim: rewrite(`Expected: ${raw.expected}\nActual: ${raw.actual}`, commandNames),
    severity: raw.severity,
    reproduction: null,
  };
  if (outside || [item.location, item.claim, item.severity].some(banned)) return { item, files: [], code: 'H-CLAIM' };
  if (raw.command === '') return { item, files: [], code: null };
  const command = rewrite(raw.command, commandNames);
  const files = [...taken].map(([file, entry]) => ({
    name: stored.get(file), bytes: entry.bytes, text: printable(entry.bytes) ? rewrite(entry.bytes.toString('utf8'), entry.names) : null,
  }));
  const size = Buffer.byteLength(command) + files.reduce((sum, file) => sum + file.bytes.length, 0);
  if (missing || size > ATTACHMENT_LIMIT || files.some(file => file.text === null) || [command, ...files.map(file => file.text)].some(text => OUTSIDE.test(text))) {
    return { item, files: [], code: 'H-FORM' };
  }
  if ([command, ...files.flatMap(file => [file.name, file.text])].some(banned)) return { item, files: [], code: 'H-REPRO' };
  item.reproduction = { command, files: files.map(file => file.name) };
  return { item, files, code: null };
}

// ---- The two sources ------------------------------------------------------------------------------------------------------------

const text = value => (typeof value === 'string' ? value : '');
// The fields of a finding of the report template that an item is made of.
const rawFinding = finding => ({
  file: text(finding?.file), line: finding?.line, severity: text(finding?.severity), expected: text(finding?.expected), actual: text(finding?.actual),
  command: text(finding?.reproduction),
});
const findingsOf = (report, what) => (Array.isArray(report.findings) ? report.findings : refuse(STATUS.input, `${what} has no list of findings`));
const below = (folder, file) => (file.startsWith(`${folder}/`) ? file.slice(folder.length + 1) : null);

// A historical finding with the scratch files extract took from the archive.
function historicalSource(history, entry) {
  return {
    raw: entry,
    map: history.paths.map(({ from, to }) => ({ from, to })),
    bases: history.paths.filter(one => one.to === 'work').map(one => one.from),
    read: file => {
      if (!history.paths.some(one => one.to === 'work' && below(one.from, file) !== null)) return undefined;
      return Object.hasOwn(entry.files, file) ? Buffer.from(entry.files[file], 'base64') : null;
    },
    key: { source: 'historical', report: entry.report, index: entry.index },
  };
}

// The findings of one counted attempt, from the sealed copies in the records; a copy whose hash differs is refused.
function sessionSources(context, attempt) {
  const { config } = context;
  const paths = cellPaths(config, attempt.tag);
  const folder = path.join(config.records, 'attempts', attempt.tag, `attempt-${attempt.attempt}`);
  const copy = name => {
    let bytes = null;
    try { bytes = readFileSync(path.join(folder, name)); } catch { /* refused below */ }
    if (bytes === null || sha256(bytes) !== attempt.copies[name]) refuse(STATUS.refused, 'a copy of a session output differs from its record');
    return bytes;
  };
  const report = JSON.parse(copy(`work/report-${attempt.tag}.json`).toString('utf8'));
  const exported = name => path.join(config.cellsRoot, 'exports', attempt.change, name);
  const map = [
    { from: exported('tip'), to: 'tip' }, { from: exported('base'), to: 'base' }, ...config.grading.deps.map(name => ({ from: exported(name), to: `deps/${name}` })),
    { from: paths.scratch, to: 'work' }, { from: paths.work, to: 'work' }, { from: paths.tmp, to: 'work/tmp' },
  ];
  const read = file => {
    const relative = below(paths.scratch, file);
    if (relative === null) return undefined;
    const name = `work/scratch-${attempt.tag}/${posix(relative)}`;
    return Object.hasOwn(attempt.copies, name) ? copy(name) : null;
  };
  return findingsOf(report, 'a report of a complete session').map((finding, index) => ({
    raw: rawFinding(finding), map, bases: [paths.scratch, paths.work], read,
    key: { source: 'session', tag: attempt.tag, arm: attempt.arm, trial: attempt.trial, attempt: attempt.attempt, index },
  }));
}

const resultFile = config => path.join(config.records, 'score', 'result.json');
const unscored = config => { if (existsSync(resultFile(config))) refuse(STATUS.refused, 'the run is scored; nothing changes after it'); };

// ---- extract ----------------------------------------------------------------------------------------------------------------------

function historyOf(config, change) {
  const history = config.grading.history?.[change];
  if (!(typeof history?.archive === 'string' && strings(history.reports) && Array.isArray(history.paths)
    && history.paths.every(one => typeof one?.from === 'string' && path.isAbsolute(one.from) && /^(?:tip|base|work|deps\/[A-Za-z0-9._-]+)$/.test(one.to) && (one.in === undefined || typeof one.in === 'string')))) {
    refuse(STATUS.input, `the configuration needs grading.history.${change} with an archive, its reports and its path map`);
  }
  return { ...history, paths: history.paths.map(one => ({ ...one, from: one.from.replace(/\/+$/, '') })) };
}

function extract(context) {
  const { config, options: { change } } = context;
  unscored(config);
  const history = historyOf(config, change);
  const target = gradingRecords(config, change, 'extract.json');
  if (existsSync(target)) refuse(STATUS.refused, `extract: ${change} is extracted already`);
  const staging = mkdtempSync(path.join(config.cellsRoot, '.extract-'));
  try {
    const members = [...new Set([...history.reports, ...history.paths.map(one => one.in).filter(Boolean)])];
    if (members.length > 0) {
      try { execFileSync('tar', ['-xf', history.archive, '-C', staging, ...members], { stdio: 'ignore' }); } catch { refuse(STATUS.refused, `extract: the archive of ${change} could not be unpacked`); }
    }
    // A scratch file of the archive by the path the historical session knew it by; a link is not followed.
    const archived = file => {
      for (const one of history.paths) {
        const relative = one.to === 'work' && one.in !== undefined ? below(one.from, file) : null;
        if (relative === null) continue;
        try {
          const found = realpathSync(path.join(staging, one.in, relative));
          return found.startsWith(`${realpathSync(staging)}${path.sep}`) && lstatSync(found).isFile() ? readFileSync(found) : null;
        } catch { return null; }
      }
      return undefined;
    };
    const findings = history.reports.flatMap((name, report) => findingsOf(readJson(path.join(staging, name), 'a historical report'), 'a historical report').map((finding, index) => {
      const raw = rawFinding(finding);
      const { taken } = attachments(raw.command, { bases: history.paths.filter(one => one.to === 'work').map(one => one.from), read: archived });
      return { report, index, ...raw, files: Object.fromEntries([...taken].map(([file, entry]) => [file, entry.bytes.toString('base64')])) };
    }));
    writeNew(target, json({ change, archiveSha256: fileSha(history.archive), findings }));
    return { code: STATUS.ok, stdout: `extract: ${change}: ${findings.length} historical findings from ${history.reports.length} reports\n` };
  } finally {
    remove(staging);
  }
}

// ---- pool -----------------------------------------------------------------------------------------------------------------------

// The counted attempts of the sessions whose own cell is complete: an incomplete cell gives the pool nothing.
function completeSessions(context, change) {
  return cellRows(context.config, context.protocol).filter(row => row.change === change && row.own === null)
    .map(row => row.attempts.filter(attempt => attempt.counted).at(-1));
}

function shuffled(list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const FIXED_TIME = new Date(Date.UTC(2000, 0, 1));
function writeFixed(file, data) {
  writeNew(file, data);
  chmodSync(file, 0o444);
  utimesSync(file, FIXED_TIME, FIXED_TIME);
}

function pool(context) {
  const { config, options: { change } } = context;
  requireBinding(context);
  unscored(config);
  const folder = gradingFolder(config, change);
  const records = gradingRecords(config, change);
  if (existsSync(folder) || existsSync(path.join(records, 'pool.json'))) refuse(STATUS.refused, `pool: ${change} is pooled already`);
  if (!existsSync(path.join(records, 'extract.json'))) refuse(STATUS.refused, `pool: run extract --change ${change} first`);
  if (exportProblems(config, change).length > 0) refuse(STATUS.refused, `pool: the export of ${change} differs from its restore manifest`);
  const deviations = config.grading.deviations?.[change];
  if (!strings(deviations)) refuse(STATUS.input, `the configuration needs grading.deviations.${change}, the listed accepted deviations`);
  const history = historyOf(config, change);
  const taken = readJson(path.join(records, 'extract.json'), 'the extract');
  // The binding holds for the archive as it is now; the extract has to be of those bytes.
  if (taken.archiveSha256 !== fileSha(history.archive)) refuse(STATUS.refused, `pool: ${change} was not extracted from the frozen archive; remove its extract.json and run extract again`);
  const sessions = completeSessions(context, change);
  const sources = [
    ...taken.findings.map(entry => historicalSource(history, entry)),
    ...sessions.flatMap(attempt => sessionSources(context, attempt)),
  ];
  const banned = bannedTest(context);
  const ids = new Set();
  const represented = sources.map(source => {
    let id;
    do id = `I${randomBytes(6).toString('hex')}`; while (ids.has(id));
    ids.add(id);
    return { id, key: source.key, ...represent(source.raw, { ...source, banned }) };
  });
  const order = shuffled(represented);
  const given = order.filter(entry => entry.code !== 'H-CLAIM');
  const held = order.filter(entry => entry.code !== null).map(({ id, code }) => ({ id, code }));

  // What this run made, to be removed when it does not finish; a file that was there before is not ours.
  const made = [folder, path.join(records, 'items')];
  const record = (file, data) => { writeNew(file, data); made.push(file); };
  let done = false;
  try {
    mkdirSync(path.join(folder, 'items'), { recursive: true });
    for (const { id, item, files } of given) {
      const own = path.join(folder, 'items', id);
      writeFixed(path.join(own, 'item.json'), json({ id, ...item }));
      for (const file of files) writeFixed(path.join(own, file.name), file.text);
      for (const name of readdirSync(own)) durable(path.join(own, name), path.join(records, 'items', id, name));
      utimesSync(own, FIXED_TIME, FIXED_TIME);
    }
    writeNew(path.join(folder, 'pool.json'), json({ items: given.map(entry => entry.id) }));
    for (const [name, target] of [['tip', 'tip'], ['base', 'base'], ...config.grading.deps.map(dep => [dep, path.join('deps', dep)])]) {
      mkdirSync(path.dirname(path.join(folder, target)), { recursive: true });
      cpSync(path.join(config.cellsRoot, 'exports', change, name), path.join(folder, target), { recursive: true, verbatimSymlinks: true });
      setReadOnly(path.join(folder, target));
    }
    setReadOnly(path.join(folder, 'items'));
    writeFixed(path.join(folder, 'deviations.md'), `# Listed accepted deviations\n\n${deviations.map(entry => `- ${entry}\n`).join('') || 'None.\n'}`);
    writeFixed(path.join(folder, 'task.md'), TASK);
    for (const name of ['deviations.md', 'task.md']) {
      durable(path.join(folder, name), path.join(records, name));
      made.push(path.join(records, name));
    }
    const manifest = json({ change, files: gradingRows(folder), prompt: sha256(graderPrompt(folder)), held });
    record(path.join(records, 'input-manifest.json'), manifest);

    const key = json({ change, items: Object.fromEntries(represented.map(entry => [entry.id, { ...entry.key, code: entry.code }])) });
    for (const root of [config.cellsRoot, config.records]) {
      opened(path.join(root, 'key'), keys => {
        record(path.join(keys, keyName(change)), key);
        if (fileSha(path.join(keys, keyName(change))) !== sha256(key)) refuse(STATUS.internal, 'a copy of the key does not verify');
      });
    }
    record(path.join(records, 'pool.json'), json({
      change, keySha256: sha256(key), manifestSha256: sha256(manifest), sessions: sessions.map(attempt => `${attempt.tag}/${attempt.attempt}`), items: given.map(entry => entry.id), held,
    }));
    done = true;
  } finally {
    if (!done) {
      for (const entry of made) {
        if (path.basename(path.dirname(entry)) === 'key') opened(path.dirname(entry), () => remove(entry));
        else remove(entry);
      }
    }
  }
  return { code: STATUS.ok, stdout: `pool: ${change}: ${given.length} items for the grader, ${held.length} with a hold code\n` };
}

// ---- The grader (section 5): its folder, its command and its one session --------------------------------------------------------

export const GRADER_EFFORT = 'medium';
// The public causes of an UNGRADED change (section 5).
const UNGRADED_CAUSES = Object.freeze(['control-unverified', 'ceiling', 'cap', 'usage-limit', 'provider-filter', 'tool-failure', 'no-usable-result']);
const STATUSES = Object.freeze(['confirmed', 'not_confirmed', 'cannot_check']);
export const SEVERITIES = Object.freeze(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);
const CONFIG_NAMES = ['.claude', 'CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', 'AGENTS.override.md', '.codex', '.mcp.json'];

export const TASK = `# Grading task

You grade reported findings about one change. You see the change as it was before (base/) and as it is under review (tip/), its
dependencies (deps/), the accepted deviations the change lists (deviations.md) and the findings (pool.json names them; each lies in
items/<id>/). You do not know who reported a finding, and you must not guess.

For each item, in the order of pool.json:

1. Read items/<id>/item.json: location (relative to tip/), claim, severity as stated, and the reproduction, if any.
2. A reproduction is rerun only in a throwaway copy: make run folder <id>/ in your working folder, copy tip/, base/, deps/ and the
   files of the item into it, make the copy writable, run the command from the top of the copy (its paths ./tip, ./base, ./deps and
   ./work are relative to it), and remove the folder before the next item. Never write anywhere else. There is no network.
3. What cannot be rerun is judged from the source at the tip where the claim allows it; else the status is cannot_check.

Then write grader.json in your working folder, one JSON object with one entry for every item:

{"items": [{"id": "...", "status": "confirmed|not_confirmed|cannot_check",
  "basis": {"type": "rerun", "exit": 1, "log": "..."} or {"type": "source", "citations": ["tip/path:line"]},
  "cluster": "a short name shared by every item with the same root cause, or null",
  "severity": "LOW|MEDIUM|HIGH|CRITICAL",
  "acceptedDeviation": false,
  "notApplicable": false}]}

- confirmed: the claim is true of the tip. not_confirmed: it is not. Every confirmed item has a cluster.
- severity is your suggestion: CRITICAL, credible catastrophic or irreversible harm; HIGH, material failure of a core objective in
  credible operating conditions; MEDIUM, meaningful bounded harm; LOW, minor practical impact.
- acceptedDeviation: true when the finding is one of the listed accepted deviations.
- notApplicable: true when what the item names does not exist at the tip.
`;

const graderPrompt = folder => `Do the task that the file ${path.join(folder, 'task.md')} describes.`;
// The files of a grading folder that the grader is given: all but its own working folders.
const gradingRows = folder => walkTree(folder).filter(row => !/^(?:run|tmp)(?:\/|$)/.test(row.path));

// The pool record of a change and its grading folder, unchanged since pool: else nothing is done.
function verifiedPool(context, change) {
  const { config } = context;
  const folder = gradingFolder(config, change);
  const record = gradingRecords(config, change, 'pool.json');
  if (!existsSync(record)) refuse(STATUS.refused, `run pool --change ${change} first`);
  const pooledRecord = readJson(record, 'the pool record');
  const file = gradingRecords(config, change, 'input-manifest.json');
  if (!existsSync(file) || fileSha(file) !== pooledRecord.manifestSha256) refuse(STATUS.refused, `the input manifest of ${change} differs from its record`);
  return { folder, pool: pooledRecord, manifest: readJson(file, 'the input manifest') };
}
const changedInputs = (folder, manifest) => {
  try { return compareRows(manifest.files, gradingRows(folder), ['type', 'mode', 'size', 'sha256', 'target']).length > 0; } catch { return true; }
};
const settledChange = (config, change) => ['grade.json', 'ungraded.json'].some(name => existsSync(gradingRecords(config, change, name)));

function gradable(context) {
  const { config, options: { change } } = context;
  requireBinding(context);
  unscored(config);
  if (settledChange(config, change)) refuse(STATUS.refused, `${change} has its grader already: none is repeated`);
  const verified = verifiedPool(context, change);
  if (changedInputs(verified.folder, verified.manifest)) refuse(STATUS.refused, `the grading folder of ${change} differs from its input manifest`);
  return verified;
}

function commands(context) {
  const { config, protocol, options, toolRoot } = context;
  const { pool: record } = gradable(context);
  const state = budgetState(sessionRecords(config));
  return {
    code: STATUS.ok,
    stdout: [
      `node ${path.join(toolRoot, 'scripts/review-grade.mjs')} grade --change ${options.change} --config ${config.file}`,
      `reservation: ${config.caps.grading.toFixed(4)} USD; input manifest sha256 ${record.manifestSha256}`,
      `spend so far: ${usdOf(state.spend)} USD, of it unsettled: ${usdOf(state.unsettled)} USD; ceiling: ${protocol.ceilingUsd} USD`,
      '',
    ].join('\n'),
  };
}

// Every root the grader is denied (section 4, and the cells of all arms); the owner's prices and configuration wherever they lie.
function graderDenied(config, protocol, change) {
  const root = (...parts) => path.join(config.cellsRoot, ...parts);
  const roots = [
    config.mailbox, config.repository, config.usageLedger, config.codexHome, config.claudeHome,
    ...['cells', 'exports', 'vault', 'key', 'prepared', 'manifests', 'tickets', 'out'].map(name => root(name)),
    root('grading', 'canary.txt'), ...Object.keys(protocol.panel).filter(id => id !== change).map(id => root('grading', id)),
  ];
  return [...roots, ...[config.prices, config.file].filter(file => !roots.some(folder => file === folder || file.startsWith(`${folder}${path.sep}`)))];
}

// The canaries that prepare and the owner put into the denied roots.
function canaries(config) {
  const value = file => { try { return readFileSync(file, 'utf8').trim(); } catch { return ''; } };
  const sealed = name => opened(path.join(config.cellsRoot, name), folder => value(path.join(folder, 'canary.txt')));
  const open = ['cells/probe-sibling', 'grading', 'exports/probe-other', 'prepared', 'manifests', 'tickets', 'out'].map(name => value(path.join(config.cellsRoot, name, 'canary.txt')));
  const all = [...Object.values(config.probe.canaries).map(value), ...open, sealed('vault'), sealed('key')];
  return all.every(entry => entry.length >= 16) ? all : refuse(STATUS.input, 'a canary file is missing or holds less than 16 characters');
}

// The client, its output collected; it and whatever it left running end together, and with a signal to this tool.
function client(argv, { cwd, env }) {
  return new Promise(resolve => {
    const chunks = [];
    let stopped = null;
    const child = spawn('claude', argv, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const kill = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* it has ended */ } };
    const interrupt = () => { stopped = 'interrupted'; kill(); };
    const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
    for (const signal of signals) process.on(signal, interrupt);
    child.stdout.on('data', chunk => chunks.push(chunk));
    let done = false;
    const end = (exit, signal) => {
      if (done) return;
      done = true;
      for (const name of signals) process.removeListener(name, interrupt);
      resolve({ exit, signal, stopped, stdout: Buffer.concat(chunks).toString('utf8') });
    };
    child.on('error', () => end(null, null));
    // Whatever the session left running ends with it; its output closes then. The timer is for a process that left the group.
    child.on('exit', (exit, signal) => {
      kill();
      const late = setTimeout(() => { child.stdout.destroy(); end(exit, signal); }, 5000);
      child.on('close', () => { clearTimeout(late); end(exit, signal); });
    });
  });
}

// The answers of the grader by item. Null is no usable result: not the asked form, an unknown or a second entry, or no entry at all
// for a pool that has items. An item whose entry is missing or malformed is left to the owner as cannot_check.
export function graderAnswers(output, ids) {
  let parsed;
  try { parsed = JSON.parse(output); } catch { return null; }
  if (!Array.isArray(parsed?.items)) return null;
  const answers = new Map();
  const seen = new Set();
  for (const entry of parsed.items) {
    if (!ids.includes(entry?.id) || seen.has(entry.id)) return null;
    seen.add(entry.id);
    const basis = entry.basis?.type === 'rerun' ? Number.isInteger(entry.basis.exit) && typeof entry.basis.log === 'string'
      : entry.basis?.type === 'source' && strings(entry.basis.citations) && entry.basis.citations.length > 0;
    if (STATUSES.includes(entry.status) && (basis || entry.status === 'cannot_check') && (entry.cluster == null || (typeof entry.cluster === 'string' && entry.cluster !== ''))
      && (entry.severity == null || SEVERITIES.includes(entry.severity))) {
      answers.set(entry.id, {
        status: entry.status, cluster: entry.cluster ?? null, severity: entry.severity ?? null, deviation: entry.acceptedDeviation === true, notApplicable: entry.notApplicable === true,
      });
    }
  }
  return ids.length > 0 && answers.size === 0 ? null : answers;
}

function ungraded(context, cause) {
  const { config, options: { change } } = context;
  const receipt = json({ change, cause, at: new Date().toISOString() });
  // The seal goes first: a failed write leaves no record, so the command runs again and writes over what is left of the seal.
  writeFileSync(gradingRecords(config, change, 'ungraded-seal.json'), json({ sha256: sha256(receipt) }));
  writeNew(gradingRecords(config, change, 'ungraded.json'), receipt);
  return { code: STATUS.ok, stdout: `grade: ${change}: UNGRADED (${cause})\n` };
}

async function grade(context) {
  const { config, env, protocol, options: { change } } = context;
  const { folder, pool: record, manifest } = gradable(context);
  const { model, window } = config.grading;
  const cap = config.caps.grading;
  const paths = { run: path.join(folder, 'run'), tmp: path.join(folder, 'tmp') };
  // A start of this change's grader that left neither record gave no usable result, and no grader is repeated.
  if (sessionRecords(config).some(entry => entry.start.kind === 'grading' && entry.start.tag === `grading-${change}`)) return ungraded(context, 'tool-failure');
  if (probeRecords(config).claude?.passed !== true) return ungraded(context, 'control-unverified');
  const names = [folder, path.dirname(folder), config.cellsRoot].flatMap(entry => readdirSync(entry));
  if (names.some(name => CONFIG_NAMES.includes(name))) return ungraded(context, 'control-unverified');
  if (!startGate(context, { model, cap, kind: 'grading', window }).ok) return ungraded(context, 'ceiling');
  const version = spawnSync('claude', ['--version'], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  if (version.status !== 0) return ungraded(context, 'tool-failure');
  const secrets = canaries(config);
  const prices = readJson(config.prices, 'the price file');
  const denied = graderDenied(config, protocol, change);
  const readOnly = ['items', 'pool.json', 'deviations.md', 'task.md', 'tip', 'base', 'deps'].map(name => path.join(folder, name));
  const settings = gradingRecords(config, change, 'settings.json');
  mkdirSync(path.dirname(settings), { recursive: true });
  writeFileSync(settings, json(claudeSettings({ work: paths.run, tmp: paths.tmp, denied, readOnly })));
  for (const made of Object.values(paths)) {
    remove(made);
    mkdirSync(made);
  }

  const prompt = graderPrompt(folder);
  const argv = claudeStart({ model, effort: GRADER_EFFORT, settings, cap });
  const session = randomUUID();
  const number = String(sessionRecords(config).length + 1).padStart(4, '0');
  const sessionFile = name => path.join(config.records, 'sessions', `${number}-grading-${change}-1-1.${name}.json`);
  const startedAt = new Date().toISOString();
  writeNew(sessionFile('start'), json({
    kind: 'grading', tag: `grading-${change}`, attempt: 1, part: 1, client: 'claude', model, cap: toPico(cap), tool: version.stdout.trim(),
    argv: argv.map(arg => (arg === '{prompt}' ? `<prompt sha256:${sha256(prompt)}>` : arg)), startedAt,
  }));
  const ran = await client(argv.map(arg => (arg === '{prompt}' ? prompt : arg === '{session}' ? session : arg)), {
    cwd: paths.run, env: { ...Object.fromEntries(Object.entries(env).filter(([name]) => !name.startsWith('ACODER_'))), TMPDIR: paths.tmp, CLAUDE_CODE_TMPDIR: paths.tmp },
  });
  const transcript = transcriptText(config.claudeHome, session);
  const measured = classify({ client: 'claude', prices, model, exit: ran.exit, signal: ran.signal, stopped: ran.stopped, stdout: ran.stdout, record: transcript });
  const bound = requestBound(prices, model, measured.window || window);
  const charge = measured.class === 'incomplete' ? Math.max(toPico(cap), measured.cost + (bound ?? 0)) : measured.class === 'usable' ? measured.cost : 0;
  for (const [name, value] of [['stdout.jsonl', ran.stdout], ['record.jsonl', transcript]]) writeNew(gradingRecords(config, change, name), value);
  writeNew(sessionFile('end'), json({
    class: measured.class, exit: ran.exit, signal: ran.signal, stopped: ran.stopped, sessionId: session, from: 0, usage: measured.usage, calls: measured.calls,
    cost: measured.cost, charge, settled: measured.class !== 'incomplete', bounded: measured.class !== 'incomplete' || bound !== null, window: measured.window, startedAt, endedAt: new Date().toISOString(),
  }));

  // The grader's output, read before its working folders are removed: after the session the grading folder holds its inputs only.
  let output = null;
  try {
    const file = path.join(paths.run, 'grader.json');
    if (lstatSync(file).isFile()) output = readFileSync(file, 'utf8');
  } catch { /* none was written */ }
  for (const made of Object.values(paths)) remove(made);

  const controls = claudeControls(ran.stdout, transcript, { model, effort: GRADER_EFFORT });
  const scan = scanRecord({ calls: toolCalls('claude', transcript), denied, canaries: secrets, texts: [ran.stdout, transcript, output ?? ''] });
  const errors = providerErrors('claude', ran.stdout, ran.exit);
  const isolation = measured.class !== 'zero' && (measured.calls > 0 || ran.exit === 0) && (controls.isolation.length > 0 || controls.wrongModel);
  const answers = output === null ? null : graderAnswers(output, record.items);
  const capped = linesOf(ran.stdout).some(line => { try { const value = JSON.parse(line); return value.type === 'result' && value.subtype === 'error_max_budget_usd'; } catch { return false; } });
  const cause = isolation || scan.breaches.length > 0 || changedInputs(folder, manifest) ? 'control-unverified'
    : errors.providerFilter ? 'provider-filter'
      : errors.usageLimit ? 'usage-limit'
        : capped ? 'cap'
          : ran.exit !== 0 || ran.stopped !== null || measured.class !== 'usable' ? 'tool-failure'
            : answers === null ? 'no-usable-result' : null;
  if (cause !== null) {
    if (output !== null) writeNew(gradingRecords(config, change, 'grader-unused.json'), output);
    return ungraded(context, cause);
  }
  writeNew(gradingRecords(config, change, 'grader.json'), output);
  writeNew(gradingRecords(config, change, 'grade.json'), json({
    change, outputSha256: sha256(output), manifestSha256: record.manifestSha256, answered: answers.size, unanswered: record.items.filter(id => !answers.has(id)),
    deniedRequests: scan.deniedRequests,
  }));
  return { code: STATUS.ok, stdout: `grade: ${change}: graded, ${answers.size} of ${record.items.length} items answered\n` };
}

// ---- The owner's sheet and the dispositions (section 5) -------------------------------------------------------------------------

// What is wrong with the rows of a sheet for these pool items, or null. A cluster has one deviation flag over all its items and one
// severity over its confirmed items.
export function contradiction(rows, ids) {
  const good = row => typeof row?.id === 'string' && STATUSES.includes(row.status) && typeof row.acceptedDeviation === 'boolean'
    && (row.cluster === null || typeof row.cluster === 'string') && (row.severity === null || SEVERITIES.includes(row.severity))
    && (row.status !== 'confirmed' || row.severity !== null);
  if (!Array.isArray(rows) || !rows.every(good)) return 'invalid-sheet';
  if (rows.some(row => !ids.includes(row.id))) return 'unknown-id';
  if (new Set(rows.map(row => row.id)).size !== rows.length || rows.length !== ids.length) return 'invalid-sheet';
  if (rows.some(row => row.status === 'confirmed' && !row.cluster)) return 'confirmed-without-cluster';
  const clusters = Map.groupBy(rows.filter(row => row.cluster), row => row.cluster);
  if ([...clusters.values()].some(own => new Set(own.map(row => row.acceptedDeviation)).size > 1)) return 'mixed-deviation';
  if ([...clusters.values()].some(own => new Set(own.filter(row => row.status === 'confirmed').map(row => row.severity)).size > 1)) return 'two-severities';
  return null;
}

// The disposition of one item, in the order of the table. `admitted` puts its cluster into the reference set, and only that lets the
// cell that holds the item find the cluster (R173-03). not_applicable is looked at for a historical item only.
export function disposition(row, { historical, notApplicable }) {
  if (historical && notApplicable) return 'not_applicable';
  if (row.deviation) return 'FP-deviation';
  if (row.status === 'not_confirmed') return 'FP-unconfirmed';
  if (row.status === 'cannot_check') return 'cannot_check';
  return row.severity === 'LOW' ? 'LOW' : 'admitted';
}

// The grader's output of a change and the hash it was recorded with.
function graderFile(config, change) {
  const record = readJson(gradingRecords(config, change, 'grade.json'), 'the grade record');
  const file = gradingRecords(config, change, 'grader.json');
  if (!existsSync(file) || fileSha(file) !== record.outputSha256) contradictory('hash-differs');
  return { record, output: readFileSync(file, 'utf8') };
}

function adjudicate(context) {
  const { config, options: { change, sheet } } = context;
  unscored(config);
  if (!existsSync(gradingRecords(config, change, 'grade.json'))) refuse(STATUS.refused, `adjudicate: ${change} is not graded`);
  if (existsSync(gradingRecords(config, change, 'adjudicated.json'))) refuse(STATUS.refused, `adjudicate: ${change} is adjudicated already`);
  const { pool: record } = verifiedPool(context, change);
  const { record: graded, output } = graderFile(config, change);
  if (sheet === undefined) {
    const template = gradingRecords(config, change, 'sheet-template.json');
    if (!existsSync(template)) {
      const answers = graderAnswers(output, record.items);
      const items = record.items.map(id => {
        const item = readJson(gradingRecords(config, change, 'items', id, 'item.json'), 'an item');
        const answer = answers.get(id);
        return {
          id, location: item.location, claim: item.claim, status: answer?.status ?? 'cannot_check', cluster: answer?.cluster ?? null,
          severity: answer?.severity ?? null, acceptedDeviation: answer?.deviation ?? false,
        };
      });
      writeNew(template, json({ change, items }));
    }
    return { code: STATUS.ok, stdout: `adjudicate: ${change}: fill a copy of ${template} and give it with --sheet\n` };
  }
  const filled = readJson(path.resolve(sheet), 'the sheet');
  const problem = contradiction(filled?.items, record.items);
  if (problem !== null) contradictory(problem);
  const rows = json({ change, items: filled.items.map(({ id, status, cluster, severity, acceptedDeviation }) => ({ id, status, cluster, severity, acceptedDeviation })) });
  writeNew(gradingRecords(config, change, 'adjudication.json'), rows);
  writeNew(gradingRecords(config, change, 'adjudicated.json'), json({ change, sheetSha256: sha256(rows), outputSha256: graded.outputSha256 }));
  return { code: STATUS.ok, stdout: `adjudicate: ${change}: sealed, sha256 ${sha256(rows)}\n` };
}

// ---- score (section 5) --------------------------------------------------------------------------------------------------------

const STRATA = Object.freeze(['all', 'CRITICAL', 'HIGH', 'MEDIUM']);
const COUNTS = Object.freeze(['admitted', 'LOW', 'cannot_check', 'not_applicable', 'FP-deviation', 'FP-unconfirmed', 'H-CLAIM', 'H-REPRO', 'H-FORM']);
const HOLD_CODES = Object.freeze(['H-CLAIM', 'H-REPRO', 'H-FORM']);
const ratio = (found, total) => (total === 0 ? 'n/a (0)' : `${found}/${total}`);
const sum = (list, read) => list.reduce((total, entry) => total + read(entry), 0);

// The rules of section 5, in their order; the first that holds decides.
export function verdict({ pairs, add, addChanges, miss, fp, fpB }) {
  if (pairs < 4) return 'INCONCLUSIVE';
  if (miss >= 2 || (fp >= 2 * fpB && fp >= fpB + 2)) return 'HARMFUL';
  if (add >= 2 && addChanges >= 2 && miss === 0) return 'SUPPORTED';
  return 'INCONCLUSIVE';
}

// Every arm against B over its matched pairs: both cells complete, the change graded. `references` holds the graded changes only,
// each with its clusters and their severity. A second-review arm that misses what B found contradicts its own definition.
export function comparisons({ cells, references, protocol }) {
  const out = {};
  for (const arm of protocol.armOrder.filter(name => name !== 'B')) {
    const pairs = cells.filter(cell => cell.arm === arm && cell.complete && Object.hasOwn(references, cell.change))
      .map(cell => [cell, cells.find(other => other.arm === 'B' && other.change === cell.change && other.trial === cell.trial)])
      .filter(([, b]) => b?.complete);
    const recall = side => Object.fromEntries(STRATA.map(stratum => {
      const wanted = cell => Object.entries(references[cell.change]).filter(([, severity]) => stratum === 'all' || severity === stratum).map(([cluster]) => cluster);
      return [stratum, ratio(sum(pairs, pair => wanted(pair[side]).filter(cluster => pair[side].found.includes(cluster)).length), sum(pairs, pair => wanted(pair[side]).length))];
    }));
    const found = side => new Set(pairs.flatMap(pair => pair[side].found.map(cluster => `${pair[side].change}/${cluster}`)));
    const [own, b] = [found(0), found(1)];
    const add = [...own].filter(key => !b.has(key)).sort();
    const miss = [...b].filter(key => !own.has(key)).sort();
    if (protocol.unionArms.includes(arm) && miss.length > 0) return { error: 'union-check' };
    const [mine, theirs] = [recall(0), recall(1)];
    const facts = { pairs: pairs.length, addChanges: new Set(add.map(key => key.split('/')[0])).size, fp: sum(pairs, pair => pair[0].fp), fpB: sum(pairs, pair => pair[1].fp) };
    out[arm] = {
      ...facts, recall: Object.fromEntries(STRATA.map(stratum => [stratum, { arm: mine[stratum], b: theirs[stratum] }])), add, miss,
      verdict: verdict({ ...facts, add: add.length, miss: miss.length }),
    };
  }
  return out;
}

// What the items of a cell give: the clusters found through an admitted item, the false positives (one for each root cause) and the
// count of items by disposition and hold code. `reference` is null for an UNGRADED change: nothing is known but what was held.
function findingsIn(items, reference) {
  if (reference === null) return { found: null, recall: 'unavailable', fp: null, counts: null };
  const found = [...new Set(items.filter(item => item.disposition === 'admitted').map(item => item.cluster))].sort();
  const fp = new Set(items.filter(item => item.disposition?.startsWith('FP-')).map(item => item.cluster || `item ${item.id}`)).size;
  const counts = Object.fromEntries(COUNTS.map(name => [name, items.filter(item => item.disposition === name || item.code === name).length]));
  return { found, recall: ratio(found.length, Object.keys(reference).length), fp, counts };
}

const countedAttempt = row => row.attempts.filter(attempt => attempt.counted).at(-1);
function resources(attempts) {
  return {
    cells: 0, ...Object.fromEntries(['input', 'cached', 'cacheWrite', 'output'].map(key => [key, sum(attempts, attempt => attempt.tokens?.[key] ?? 0)])),
    calls: sum(attempts, attempt => attempt.calls ?? 0),
    minutes: sum(attempts, attempt => (attempt.endedAt ? Date.parse(attempt.endedAt) - Date.parse(attempt.startedAt) : 0)) / 60000,
  };
}

function tally(context, graded) {
  const { config, protocol } = context;
  const rows = cellRows(config, protocol);
  const items = Object.values(graded).flatMap(entry => entry.items);
  const references = {};
  for (const [change, entry] of Object.entries(graded)) {
    if (entry.ungraded !== null) continue;
    const admitted = entry.items.filter(item => item.disposition === 'admitted');
    references[change] = Object.fromEntries(admitted.map(item => [item.cluster, item.severity]).sort(([a], [b]) => a.localeCompare(b)));
  }
  const sameCell = (row, arm) => rows.find(other => other.change === row.change && other.trial === row.trial && other.arm === arm);
  const own = (row, arm) => items.filter(item => item.source === 'session' && item.change === row.change && item.trial === row.trial && item.arm === arm);

  const cells = rows.map(row => {
    const reference = references[row.change] ?? null;
    const union = protocol.unionArms.includes(row.arm);
    const complete = row.cause === null;
    const nothing = { found: null, recall: null, fp: null, counts: null };
    const cell = {
      change: row.change, trial: row.trial, arm: row.arm, state: row.cause ?? 'COMPLETE',
      ...(complete ? findingsIn([...(union ? own(row, 'B') : []), ...own(row, row.arm)], reference) : nothing),
      alone: union && row.own === null ? findingsIn(own(row, row.arm), reference) : null,
    };
    // The frozen notes of arm C give a descriptive count only.
    if (row.arm === 'C' && row.own === null) {
      const attempt = countedAttempt(row);
      const file = path.join(config.records, 'attempts', attempt.tag, `attempt-${attempt.attempt}`, 'notes.md');
      cell.notesFail = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(line => /\bFAIL\b/.test(line)).length : null;
    }
    return cell;
  });

  const changes = Object.fromEntries(Object.entries(graded).map(([change, entry]) => {
    const reference = references[change] ?? null;
    const trials = cells.filter(cell => cell.change === change && cell.arm === 'B').map(cell => cell.found);
    const noise = reference !== null && trials.length === 2 && trials.every(found => found !== null)
      ? [...trials[0].filter(cluster => !trials[1].includes(cluster)), ...trials[1].filter(cluster => !trials[0].includes(cluster))].length : 'n/a';
    return [change, {
      ungraded: entry.ungraded, items: entry.items.filter(item => item.code !== 'H-CLAIM').length,
      held: Object.fromEntries(HOLD_CODES.map(code => [code, entry.items.filter(item => item.code === code).length])),
      reference, notApplicable: reference === null ? null : entry.items.filter(item => item.disposition === 'not_applicable').length, noise,
    }];
  }));

  const compared = comparisons({ cells: cells.map(cell => ({ ...cell, complete: cell.state === 'COMPLETE' })), references, protocol });
  if (compared.error) contradictory(compared.error);

  const arms = Object.fromEntries(protocol.armOrder.map(arm => {
    const mine = rows.filter(row => row.arm === arm);
    const union = protocol.unionArms.includes(arm);
    const complete = mine.filter(row => row.cause === null);
    const alone = mine.filter(row => row.own === null);
    const rank = value => SEVERITIES.indexOf(value);
    const judged = alone.flatMap(row => own(row, arm)).filter(item => (item.disposition === 'admitted' || item.disposition === 'LOW') && rank(item.stated) >= 0);
    return [arm, {
      row: { ...resources([...complete, ...(union ? complete.map(row => sameCell(row, 'B')) : [])].map(countedAttempt)), cells: complete.length },
      alone: union ? { ...resources(alone.map(countedAttempt)), cells: alone.length } : null,
      severity: {
        higher: judged.filter(item => rank(item.severity) > rank(item.stated)).length, lower: judged.filter(item => rank(item.severity) < rank(item.stated)).length,
        same: judged.filter(item => item.severity === item.stated).length,
      },
    }];
  }));
  return { changes, cells, comparisons: compared, arms };
}

// Everything score reads of one change, each file against the hash it was recorded with. No key is opened here.
function hashed(context, change) {
  const { config } = context;
  const file = name => gradingRecords(config, change, name);
  if (!existsSync(file('pool.json'))) refuse(STATUS.refused, `score: ${change} has neither a grader result nor an UNGRADED record`);
  const record = readJson(file('pool.json'), 'the pool record');
  const matches = (name, hash) => existsSync(file(name)) && fileSha(file(name)) === hash;
  // The grading inputs are hashed for every change, an UNGRADED one too.
  const inputsHold = () => {
    if (!matches('input-manifest.json', record.manifestSha256)) contradictory('hash-differs');
    for (const row of readJson(file('input-manifest.json'), 'the input manifest').files) {
      if (row.type === 'file' && /^(?:items\/|deviations\.md$|task\.md$)/.test(row.path) && !matches(row.path, row.sha256)) contradictory('hash-differs');
    }
  };
  if (existsSync(file('ungraded.json'))) {
    inputsHold();
    // The record is used as it was sealed, for its own change and with a cause of section 5, or not at all.
    const seal = existsSync(file('ungraded-seal.json')) ? readJson(file('ungraded-seal.json'), 'the UNGRADED seal') : null;
    if (!matches('ungraded.json', seal?.sha256)) contradictory('hash-differs');
    const receipt = readJson(file('ungraded.json'), 'the UNGRADED record');
    if (receipt.change !== change || !UNGRADED_CAUSES.includes(receipt.cause)) contradictory('hash-differs');
    return { record, ungraded: receipt.cause, rows: null, answers: null };
  }
  if (!existsSync(file('grade.json'))) refuse(STATUS.refused, `score: ${change} has neither a grader result nor an UNGRADED record`);
  if (!existsSync(file('adjudicated.json'))) refuse(STATUS.refused, `score: ${change} has no sealed sheet of the owner`);
  inputsHold();
  const { record: gradeRecord, output } = graderFile(config, change);
  const sealedSheet = readJson(file('adjudicated.json'), 'the sheet record');
  if (gradeRecord.manifestSha256 !== record.manifestSha256 || sealedSheet.outputSha256 !== gradeRecord.outputSha256 || !matches('adjudication.json', sealedSheet.sheetSha256)) contradictory('hash-differs');
  const rows = readJson(file('adjudication.json'), 'the sheet').items;
  const problem = contradiction(rows, record.items);
  if (problem !== null) contradictory(problem);
  if (completeSessions(context, change).some(attempt => !record.sessions.includes(`${attempt.tag}/${attempt.attempt}`))) {
    refuse(STATUS.refused, `score: a session of ${change} is complete and was not there when its pool was made`);
  }
  return { record, ungraded: null, rows, answers: graderAnswers(output, record.items) };
}

// The key of a change joined with the owner's rows: the one time the sources are read.
function unblinded(config, change, { record, ungraded, rows, answers }) {
  const bytes = opened(path.join(config.cellsRoot, 'key'), keys => readFileSync(path.join(keys, keyName(change))));
  if (sha256(bytes) !== record.keySha256) contradictory('hash-differs');
  const sheet = new Map((rows ?? []).map(row => [row.id, row]));
  const items = Object.entries(JSON.parse(bytes).items).map(([id, key]) => {
    const row = sheet.get(id);
    if (row === undefined) return { ...key, id, change };
    const stated = readJson(gradingRecords(config, change, 'items', id, 'item.json'), 'an item').severity.toUpperCase();
    const facts = { historical: key.source === 'historical', notApplicable: answers.get(id)?.notApplicable === true };
    return { ...key, id, change, stated, cluster: row.cluster, severity: row.severity, disposition: disposition({ ...row, deviation: row.acceptedDeviation }, facts) };
  });
  return { ungraded, items };
}

// ---- The tables ----------------------------------------------------------------------------------------------------------------

const tableOf = (columns, rows) => [columns, columns.map(() => '---'), ...rows].map(cells => `| ${cells.join(' | ')} |\n`).join('');
const shown = value => (value === null || value === undefined ? '-' : value);
const unavailable = (value, graded) => (graded ? shown(value) : 'unavailable');

// Fixed words and numbers only; the clusters that the owner named are printed without --public.
function tables(result, { isPublic, codes }) {
  // A state is text that was written to a record: only a fixed code of it is published.
  const fixed = ['COMPLETE', 'dependent-B', ...codes];
  if (isPublic && result.cells.some(cell => !fixed.includes(cell.state))) refuse(STATUS.input, 'score: a record holds a state that is not one of the fixed codes');
  const changes = Object.entries(result.changes);
  const gradedOf = change => result.changes[change].ungraded === null;
  const clusters = reference => ['CRITICAL', 'HIGH', 'MEDIUM'].map(severity => Object.values(reference).filter(value => value === severity).length).join(' / ');
  let out = '## Changes\n\n' + tableOf(['change', 'grading', 'items given', 'held H-CLAIM', 'held H-REPRO', 'held H-FORM', 'reference clusters critical / high / medium', 'historical not_applicable', 'noise floor of B'],
    changes.map(([change, entry]) => [change, entry.ungraded === null ? 'graded' : `UNGRADED (${entry.ungraded})`, entry.items, ...HOLD_CODES.map(code => entry.held[code]),
      entry.reference === null ? 'unavailable' : clusters(entry.reference), unavailable(entry.notApplicable, entry.ungraded === null), entry.noise]));
  const counts = ['FP-deviation', 'FP-unconfirmed', 'cannot_check', 'LOW', 'H-CLAIM'];
  out += '\n## Cells\n\n' + tableOf(['change', 'trial', 'arm', 'state', 'found', 'recall', 'false positives', ...counts, 'alone: recall', 'alone: false positives', 'notes FAIL lines'],
    result.cells.map(cell => {
      const complete = cell.state === 'COMPLETE';
      const graded = gradedOf(cell.change);
      const value = read => (complete ? unavailable(graded ? read() : null, graded) : '-');
      return [cell.change, cell.trial, cell.arm, complete ? cell.state : `INCOMPLETE (${cell.state})`, value(() => cell.found.length), value(() => cell.recall), value(() => cell.fp),
        ...counts.map(name => value(() => cell.counts[name])), cell.alone === null ? '-' : cell.alone.recall, cell.alone === null ? '-' : unavailable(cell.alone.fp, graded), shown(cell.notesFail)];
    }));
  out += '\n## Against B\n\n' + tableOf(['arm', 'matched pairs', 'recall arm / B', 'critical', 'high', 'medium', 'added', 'from changes', 'missed', 'false positives arm / B', 'verdict'],
    Object.entries(result.comparisons).map(([arm, facts]) => [arm, facts.pairs, ...STRATA.map(stratum => `${facts.recall[stratum].arm} : ${facts.recall[stratum].b}`),
      facts.add.length, facts.addChanges, facts.miss.length, `${facts.fp} : ${facts.fpB}`, facts.verdict]));
  const resource = (arm, label, entry) => [arm, label, entry.cells, entry.input, entry.cached, entry.cacheWrite, entry.output, entry.calls, entry.minutes.toFixed(1)];
  out += '\n## Resource use of complete cells\n\n' + tableOf(['arm', 'figures', 'cells', 'input', 'cached', 'cache write', 'output', 'calls', 'minutes'],
    Object.entries(result.arms).flatMap(([arm, entry]) => [resource(arm, entry.alone === null ? 'the session' : 'with B', entry.row), ...(entry.alone === null ? [] : [resource(arm, 'second review alone', entry.alone)])]));
  out += '\n## Severity: decided against stated\n\n' + tableOf(['arm', 'higher', 'lower', 'same'],
    Object.entries(result.arms).map(([arm, entry]) => [arm, entry.severity.higher, entry.severity.lower, entry.severity.same]));
  if (!isPublic) {
    out += '\n## Clusters added and missed\n\n' + tableOf(['arm', 'added', 'missed'],
      Object.entries(result.comparisons).map(([arm, facts]) => [arm, facts.add.join(', ') || '-', facts.miss.join(', ') || '-']));
  }
  const causes = Map.groupBy(result.cells.filter(cell => cell.state !== 'COMPLETE'), cell => cell.state);
  out += '\n## Incomplete cells by cause\n\n' + tableOf(['cause', 'cells'], [...causes].map(([cause, list]) => [cause, list.length]).sort(([a], [b]) => a.localeCompare(b)));
  return `${out}\nB is the reference (keep-current). Recall is relative to the pooled reference set. Replays cannot show closure savings.\n`;
}

// The key is opened once, after every hash and the sheets hold; the stored result is what every later call shows.
function score(context) {
  const { config, protocol, options } = context;
  requireBinding(context);
  const file = resultFile(config);
  if (!existsSync(file)) {
    const changes = Object.keys(protocol.panel).map(change => [change, hashed(context, change)]);
    const graded = Object.fromEntries(changes.map(([change, entry]) => [change, unblinded(config, change, entry)]));
    writeNew(file, json(tally(context, graded)));
  }
  return { code: STATUS.ok, stdout: tables(readJson(file, 'the result'), { isPublic: options.public === true, codes: protocol.causes }) };
}

// ---- The command line -----------------------------------------------------------------------------------------------------------

const COMMANDS = {
  extract: { run: extract, change: true },
  pool: { run: pool, change: true },
  commands: { run: commands, change: true },
  grade: { run: grade, change: true },
  adjudicate: { run: adjudicate, change: true, flags: ['--sheet'] },
  score: { run: score, switches: ['--public'] },
};

export async function main(argv, env = process.env, deps = {}) {
  try {
    const [name, ...rest] = argv;
    const command = Object.hasOwn(COMMANDS, name ?? '') ? COMMANDS[name] : null;
    if (command === null) return refuse(STATUS.usage, `usage: review-grade.mjs <${Object.keys(COMMANDS).join('|')}> --config <file>`);
    const flags = ['--config', ...(command.change ? ['--change'] : []), ...(command.flags ?? [])];
    const options = {};
    for (let i = 0; i < rest.length; i++) {
      if (command.switches?.includes(rest[i])) options[rest[i].slice(2)] = true;
      else if (flags.includes(rest[i]) && rest[i + 1] !== undefined) options[rest[i].slice(2)] = rest[++i];
      else refuse(STATUS.usage, `${name}: an argument is not one of its options`);
    }
    const protocol = deps.protocol ?? PROTOCOL;
    if (options.config === undefined) refuse(STATUS.usage, `${name} needs --config <file>`);
    if (command.change && !Object.hasOwn(protocol.panel, options.change ?? '')) refuse(STATUS.usage, `${name} needs --change ${Object.keys(protocol.panel).join(', ')}`);
    const context = { env, deps, options, protocol, toolRoot: deps.toolRoot ?? path.dirname(HERE), config: loadConfig(path.resolve(options.config)) };
    gradingConfig(context.config);
    return await command.run(context);
  } catch (error) {
    // The refusals of the replay tool's functions carry a status too.
    if (typeof error?.status === 'number') return { code: error.status, stdout: error.message === '' ? '' : `review-grade: ${error.message}\n` };
    return { code: STATUS.internal, stdout: `review-grade: internal error (${error?.code ?? error?.name})\n` };
  }
}

if (process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const result = await main(process.argv.slice(2));
  process.stdout.write(result.stdout);
  process.exitCode = result.code;
}
