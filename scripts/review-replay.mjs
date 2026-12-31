#!/usr/bin/env node
// Replay tool of the v0.4.6 review comparison (#71). Node 22, no dependency. The binding text is docs/research/v0.4.6/protocol-71.md
// (D-120); what is fixed there is a constant here. The OWNER runs the commands; the tests use stubs and start no model.
//
// Commands: restore, prepare, freeze, commands --batch N, run --batch N (0 is the probe), check, table [--public]; each with
// --config <file>, a private JSON file of the owner's: the folders, the archives and their members, the client model ids, the caps,
// the probe canaries and the price file. No price, cap or home path is written in this file.
//
// Exit codes: 0 done; 1 `check` found a problem; 2 usage; 3 an input cannot be read or is not what it must be; 6 refused; 8 internal.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import {
  chmodSync, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync,
  renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashTree } from './orchestrator-replay.mjs';
import { checkRollout } from '../skills/acoder-orchestrator/scripts/dispatch.mjs';

// ---- The protocol's fixed tables and texts ----------------------------------------------------------------------------------

export const PROTOCOL = Object.freeze({
  panel: {
    P1: { base: '62c629d93ea239d25737d61a3d8d2132f09733bd', tip: 'b172e015ea818c6e77f471b9e94826391a453051' },
    P2: { base: '815866c5673b71f91f9c24c6a880f5886688e68a', tip: '653222d31ffc2433a838bb083b11f7e500aa05bc' },
    P3: { base: '4d6b3bd9c5ebbc40bb6d6677dad94f2564dee03d', tip: '834228b652b7d202ef3af216a9e94f81d5ef9c71' },
  },
  texts: {
    T42: { commit: 'b2495147a5516994dba6a721ac86ed793759cc34', path: 'skills/acoder-reviewer/references/role.md', sha256: '193a1525d192ea1e0b3b7ae4f7ce9d39a3e04fa0d5a40122b7d89d8cb25828fc', validator: 'launcher/container/report-check.mjs' },
    T44: { commit: 'c8b7cdbf9687cb3da687373df2c14fdfc7bef06e', path: 'skills/acoder-reviewer/references/role.md', sha256: 'b9a0b3bb552858dc748a0bf0585eaa8755927418b8d84dd00532ae643cc4fdff', validator: 'launcher/container/report-check.mjs' },
  },
  arms: {
    A: { text: 'T42', ticket: 'K', client: 'codex', cap: 'sol' },
    B: { text: 'T44', ticket: 'K', client: 'codex', cap: 'sol' },
    C: { text: 'T44', ticket: 'K-nolist-C', client: 'codex', cap: 'c1' },
    D: { text: 'T44', ticket: 'K', client: 'codex', cap: 'sol' },
    E: { text: 'T44', ticket: 'K', client: 'claude', cap: 'opus' },
    F: { text: 'T44', ticket: 'K-nolist', client: 'claude', cap: 'opus' },
  },
  effort: 'high',
  blocks: [['P1', 1], ['P2', 1], ['P3', 1], ['P1', 2], ['P2', 2], ['P3', 2]],
  armOrder: ['B', 'A', 'C', 'D', 'E', 'F'],
  unionArms: ['D', 'E', 'F'],
  causes: ['control-unverified', 'ceiling', 'not-started', 'export-changed', 'isolation-breach', 'wrong-model', 'provider-filter', 'usage-limit', 'cap',
    'tool-failure', 'no-checkpoint', 'no-report', 'status-not-complete', 'invalid-report'],
  ceilingUsd: 120,
  // The spend cap under which the claude probe shows that the flag acts: any request costs more.
  claudeTriggerUsd: 0.0001,
  gradingSessions: 3,
  zeroCallRestarts: 2,
  notesLimit: 1024 * 1024,
  blockR: [
    'Replay: yes (D-121). This ticket replays a finished review on frozen exports. The owner started this process with the owner\'s own command for this one ticket; that is the owner\'s yes for it and for nothing else.',
    'Replay preflight: the ledger for this ticket is <cell>/orchestrator/tickets.json and holds this ticket only. Verify the exports against the manifests this ticket names, as the role text says. No session record tool exists here: write null for model, effort and session id, as DISPATCHED PROCESS says.',
    'Replay limits: this block changes no gate, no evidence minimum and no part of the report template. Every rule of the role text applies.',
  ].join('\n'),
  blockN: [
    'Attack list: withheld on purpose (experimental protocol, D-121, replay only).',
    'This line is the owner\'s answer to the question that MODE: CODE tells you to ask when a ticket has no attack list: do not stop and do not ask. Choose your own attacks from the contract, the accepted deviations and the failure priorities of this ticket, most valuable first. Name each attack you make in the coverage array, as "attack", with its result; those are the planned attacks of this review. Only that one sentence of MODE: CODE is replaced. Every other rule of the role text and of this ticket stands: isolation, evidence minimums, severity, reproductions, self-validation, the report template and the end marker.',
  ].join('\n'),
  blockC1: [
    'Two parts (experimental protocol, D-121, replay only). This ticket is worked in two parts in this one session.',
    'Part 1, now: do the preflight of the role text, then explore as the withheld-list block says, saving reproductions in your scratch folder. Write no report file in part 1. In place of the early report of PACING, keep exploration-notes.md in your report folder current. Its first line is exactly: EXPLORATION NOTES <tag>. Then one entry per attack you made: its name, what you ran or read, the result (PASS, FAIL or NOT_CHECKED) and, for a FAIL, the location, the expected and the actual behavior, the severity and the path of the saved reproduction. Its last non-empty line is exactly: END OF NOTES <tag>. When the notes are complete, reply only: CHECKPOINT <tag>. Then stop. Part 1 has no report, no validator run and no report end marker.',
    'Part 2 arrives as the next message of this session and is exactly one line: CONTINUE <tag> at <absolute path>. The file it names begins with the line CONTINUE <tag> and is the rest of this ticket. It is not a new ticket, needs no ledger check and widens nothing. Any other next message is not part 2: reply only "READY: reviewer — waiting for part 2." and do nothing.',
  ].join('\n'),
  part2: [
    'CONTINUE <tag>',
    'To: REVIEWER      Part 2 of TICKET <tag> (experimental protocol, D-121, replay only)',
    'Checkpoint: exploration-notes.md sha256 <64 hex>; record sha256 <64 hex>',
    'Your notes are frozen at that hash: do not edit, move or delete exploration-notes.md.',
    'Between the two marker lines below is the attack list of this ticket, byte for byte. From here the ticket is worked as MODE: CODE says for a ticket with an attack list: work through the list in its order and report each listed attack in the coverage array. After the listed attacks, add one coverage row for each attack of your notes that no listed attack covers, with the result you now stand behind. A finding of part 1 goes into the report like any other finding, checked again now; drop one you can no longer support and say so in the Markdown report. Every requirement of the ticket and of the role text that part 1 set aside applies again: write both report files, run the validator the ticket names, write the end marker last, then stop.',
    '--- ATTACK LIST BEGIN ---',
    '<the block that block N replaced, byte for byte>',
    '--- ATTACK LIST END ---',
  ].join('\n'),
});

const STATUS = { ok: 0, problems: 1, usage: 2, input: 3, refused: 6, internal: 8 };
const HERE = path.dirname(fileURLToPath(import.meta.url));
// Where the protocol and the two tool files are in the repository; the running bytes are read from the folder of this tool.
const PROTOCOL_PATH = 'docs/research/v0.4.6/protocol-71.md';
const DECISIONS_PATH = 'docs/decisions.md';
export const TOOL_FILES = Object.freeze(['scripts/review-replay.mjs', 'scripts/review-grade.mjs', 'scripts/orchestrator-replay.mjs', 'skills/acoder-orchestrator/scripts/dispatch.mjs']);
const CONFIG_NAMES = ['.claude', 'CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', 'AGENTS.override.md', '.codex', '.mcp.json'];

class Refusal extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const refuse = (status, message) => { throw new Refusal(status, message); };
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const fileSha = file => sha256(readFileSync(file));
const readJson = (file, what) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return refuse(STATUS.input, `${what} cannot be read as JSON`); } };
const json = value => `${JSON.stringify(value, null, 1)}\n`;
// A record is written once: an existing file is never overwritten.
const writeNew = (file, data) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, data, { flag: 'wx' }); };
const posix = value => value.split(path.sep).join('/');
const inside = (folder, file) => file === folder || file.startsWith(`${folder}${path.sep}`);
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_OPTIONAL_LOCKS: '0' };
const gitBytes = (repo, ...args) => {
  try { return execFileSync('git', ['-C', repo, ...args], { env: GIT_ENV, maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] }); } catch {
    return refuse(STATUS.input, `git ${args[0]} of the repository failed`);
  }
};
// The repository is read through its committed history only (the read boundaries of section 4).
const atHead = (repo, file) => gitBytes(repo, 'show', `HEAD:${file}`);

// ---- Walking, sealing and removing ------------------------------------------------------------------------------------------

// Every entry below a folder: its path, type, all permission bits, and the size and sha256 of a file or the literal target of a link.
export function walkTree(root) {
  const rows = [];
  const visit = folder => {
    for (const name of readdirSync(folder).sort()) {
      const file = path.join(folder, name);
      const info = lstatSync(file);
      const row = { path: posix(path.relative(root, file)), type: info.isDirectory() ? 'dir' : info.isFile() ? 'file' : info.isSymbolicLink() ? 'link' : 'other', mode: (info.mode & 0o7777).toString(8) };
      if (row.type === 'file') Object.assign(row, { size: info.size, sha256: fileSha(file) });
      if (row.type === 'link') row.target = readlinkSync(file);
      rows.push(row);
      if (row.type === 'dir') visit(file);
    }
  };
  visit(root);
  return rows;
}

// The differences of two row lists, by path: a missing entry, an extra entry, or a field that is not the same.
export function compareRows(expected, found, fields) {
  const names = new Map(found.map(row => [row.path, row]));
  const problems = [];
  for (const row of expected) {
    const other = names.get(row.path);
    names.delete(row.path);
    if (other === undefined) problems.push(`missing: ${row.path}`);
    else for (const field of fields) if (row[field] !== undefined && row[field] !== other[field]) problems.push(`${field}: ${row.path}`);
  }
  return [...problems, ...[...names.keys()].map(name => `extra: ${name}`)];
}

// Gives the owner back the write bits below a folder that the tool sealed, so that it can be moved or removed.
function unlock(target) {
  let info;
  try { info = lstatSync(target); } catch { return; }
  if (info.isSymbolicLink()) return;
  if (info.isDirectory()) {
    chmodSync(target, (info.mode & 0o7777) | 0o700);
    for (const name of readdirSync(target)) unlock(path.join(target, name));
  } else if (info.isFile()) chmodSync(target, (info.mode & 0o7777) | 0o600);
}
const remove = target => { unlock(target); rmSync(target, { recursive: true, force: true }); };
function setReadOnly(target) {
  const info = lstatSync(target);
  if (info.isSymbolicLink()) return;
  if (info.isDirectory()) for (const name of readdirSync(target)) setReadOnly(path.join(target, name));
  chmodSync(target, info.mode & 0o7555);
}
// A folder with no permission bits (the vault and the key folder), opened for one action.
function sealed(folder, action) {
  mkdirSync(folder, { recursive: true });
  chmodSync(folder, 0o700);
  try { return action(folder); } finally { chmodSync(folder, 0o000); }
}

// ---- The owner's configuration ----------------------------------------------------------------------------------------------

// The real path of a file or folder that need not exist yet.
function resolved(target) {
  if (existsSync(target)) return realpathSync(target);
  const parent = path.dirname(target);
  return parent === target ? target : path.join(resolved(parent), path.basename(target));
}

const FOLDERS = ['cellsRoot', 'records', 'mailbox', 'repository', 'usageLedger', 'codexHome', 'claudeHome'];
export function loadConfig(file) {
  const config = readJson(file, 'the configuration');
  for (const name of FOLDERS) if (typeof config[name] !== 'string' || !path.isAbsolute(config[name])) refuse(STATUS.input, `the configuration needs an absolute path "${name}"`);
  for (const name of ['prices']) if (typeof config[name] !== 'string') refuse(STATUS.input, `the configuration needs "${name}"`);
  for (const name of Object.keys(PROTOCOL.arms).map(arm => PROTOCOL.arms[arm].cap).concat('c2', 'probeCodex', 'probeClaude', 'grading')) {
    if (!(typeof config.caps?.[name] === 'number' && config.caps[name] > 0)) refuse(STATUS.input, `the configuration needs the cap "${name}"`);
  }
  for (const client of ['codex', 'claude']) if (typeof config.clients?.[client]?.model !== 'string') refuse(STATUS.input, `the configuration needs the model id of ${client}`);
  const probe = config.probe ?? {};
  if (!(typeof probe.threshold === 'number' && probe.threshold > 0 && probe.threshold <= config.caps.probeCodex)) refuse(STATUS.input, 'the configuration needs a probe threshold above zero and not above the cap of the codex probe');
  // One action of the probe for every denied root: the roots outside the cells root have the owner's canaries.
  for (const name of ['mailbox', 'repository', 'usageLedger', 'codexHome', 'claudeHome']) if (typeof probe.canaries?.[name] !== 'string') refuse(STATUS.input, `the configuration needs the canary of ${name}`);
  for (const name of [...FOLDERS, 'prices']) config[name] = resolved(config[name]);
  config.file = resolved(file);
  if (!inside(config.mailbox, config.records)) refuse(STATUS.refused, 'the records folder does not lie in the mailbox');
  for (const name of ['mailbox', 'repository', 'usageLedger', 'codexHome', 'claudeHome']) {
    if (inside(config[name], config.cellsRoot) || inside(config.cellsRoot, config[name])) refuse(STATUS.refused, `the cells root and "${name}" lie in each other`);
  }
  return config;
}

// ---- restore ----------------------------------------------------------------------------------------------------------------

// An archived manifest, in one of the three forms of the runs: tab separated (type, mode, path, sha256 or link target), space
// separated lines with # comments (type, mode, sha256, path), or the JSON of acoder-export-manifest/2. A field that a manifest does
// not carry is left out of its row and not compared.
export function parseManifest(text) {
  const clean = value => value.replace(/^\.\//, '');
  const row = (type, mode, file, value) => {
    const kind = type === 'symlink' ? 'link' : type;
    if (!['file', 'dir', 'link'].includes(kind) || file === undefined) return refuse(STATUS.refused, 'an archived manifest has an entry that cannot be read');
    const out = { path: clean(file), type: kind };
    if (mode !== undefined && mode !== '-') {
      if (!/^0?[0-7]{3,4}$/.test(mode)) return refuse(STATUS.refused, 'an archived manifest has a mode that cannot be read');
      if (kind !== 'link') out.mode = Number.parseInt(mode, 8).toString(8);
    }
    if (kind === 'file') {
      if (!/^[0-9a-f]{64}$/.test(value)) return refuse(STATUS.refused, 'an archived manifest has a file without a sha256');
      out.sha256 = value;
    }
    if (kind === 'link' && value !== undefined && value !== '-') out.target = value;
    return out;
  };
  let rows;
  if (text.trimStart().startsWith('{')) {
    let manifest;
    try { manifest = JSON.parse(text); } catch { return refuse(STATUS.refused, 'an archived manifest is not JSON'); }
    if (manifest.format !== 'acoder-export-manifest/2' || !Array.isArray(manifest.entries)) return refuse(STATUS.refused, 'an archived manifest has an unknown format');
    rows = manifest.entries.map(entry => row(entry.type, entry.mode, entry.path, entry.type === 'symlink' ? entry.target : entry.sha256));
  } else {
    rows = text.split('\n').filter(line => line !== '' && !line.startsWith('#')).map(line => {
      if (line.includes('\t')) { const [type, mode, file, value] = line.split('\t'); return row(type, mode, file, value); }
      const match = /^(file|dir|symlink|link) ([0-7]{3,4}|-) (?:([0-9a-f]{64}|-) )?(.+)$/.exec(line);
      return match === null ? refuse(STATUS.refused, 'an archived manifest has a line that cannot be read') : row(match[1], match[2], match[4], match[3]);
    });
  }
  const out = rows.filter(entry => entry.path !== '.' && entry.path !== '');
  if (out.length === 0) refuse(STATUS.refused, 'an archived manifest lists nothing');
  return out;
}

const untar = (args, options = {}) => {
  const result = spawnSync('tar', args, { ...options, stdio: [options.input === undefined ? 'ignore' : 'pipe', 'ignore', 'ignore'], maxBuffer: 1 << 28 });
  if (result.status !== 0) refuse(STATUS.refused, 'an archive could not be unpacked');
};

// The tree against `git archive` of the full commit id, byte for byte: the same names, types, file bytes, link targets and executable bit.
function compareWithCommit(tree, repository, commit, staging) {
  const reference = path.join(staging, `git-${commit}`);
  mkdirSync(reference);
  untar(['-xf', '-', '-C', reference], { input: gitBytes(repository, 'archive', '--format=tar', commit) });
  const shape = root => walkTree(root).map(row => (row.type === 'file' ? { path: row.path, type: row.type, sha256: row.sha256, exec: (Number.parseInt(row.mode, 8) & 0o111) !== 0 } : { path: row.path, type: row.type, target: row.target }));
  return compareRows(shape(reference), shape(tree), ['type', 'sha256', 'exec', 'target']);
}

function restoreChange(config, protocol, id, staging) {
  const change = config.changes?.[id];
  if (typeof change?.archive !== 'string' || !Array.isArray(change.members)) refuse(STATUS.input, `the configuration names no archive and members for ${id}`);
  const unpacked = path.join(staging, id);
  mkdirSync(unpacked);
  const listed = change.members.flatMap(member => [member.path, member.manifest].filter(Boolean));
  untar(['-xf', change.archive, '-C', unpacked, ...new Set(listed)]);
  const exports = path.join(config.cellsRoot, 'exports', id);
  mkdirSync(exports, { recursive: true });
  const fields = new Set();
  for (const member of change.members) {
    if (!/^[A-Za-z0-9._-]+$/.test(member.name)) refuse(STATUS.input, `a member of ${id} has a name that is not a plain name`);
    const source = path.join(unpacked, member.path);
    if (!existsSync(source)) refuse(STATUS.refused, `${id}: the archive has no member ${member.name}`);
    if (member.manifest !== undefined) {
      const expected = parseManifest(readFileSync(path.join(unpacked, member.manifest), 'utf8'));
      const found = walkTree(source);
      // A mode is compared on its permission bits; a manifest without one for folders leaves them to the restore manifest.
      const problems = compareRows(expected, found, ['type', 'mode', 'sha256', 'target']);
      if (problems.length > 0) refuse(STATUS.refused, `${id}: ${member.name} differs from its manifest: ${problems.slice(0, 5).join(', ')}`);
      for (const row of expected) for (const field of Object.keys(row)) fields.add(field);
    }
  }
  for (const name of ['tip', 'base']) {
    const member = change.members.find(entry => entry.name === name);
    if (member === undefined) refuse(STATUS.input, `${id} has no member ${name}`);
    const problems = compareWithCommit(path.join(unpacked, member.path), config.repository, protocol.panel[id][name], staging);
    if (problems.length > 0) refuse(STATUS.refused, `${id}: ${name} differs from its commit: ${problems.slice(0, 5).join(', ')}`);
    rmSync(path.join(staging, `git-${protocol.panel[id][name]}`), { recursive: true, force: true });
  }
  for (const member of change.members) {
    // The historical ticket holds the attack list: it is no export and no session may read it.
    const target = member.name === 'ticket' ? path.join(config.cellsRoot, 'tickets', `${id}.md`) : path.join(exports, member.name);
    mkdirSync(path.dirname(target), { recursive: true });
    renameSync(path.join(unpacked, member.path), target);
  }
  setReadOnly(exports);
  writeNew(path.join(config.cellsRoot, 'manifests', `${id}.json`), json({ fields: [...fields].sort(), rows: walkTree(exports), tree: treeDigest(exports) }));
}

// The second, cheaper signal of the export check; a tree it cannot read has no digest, at restore and afterwards alike.
function treeDigest(folder) {
  try { return sha256(JSON.stringify(hashTree(folder))); } catch { return null; }
}

export function exportProblems(config, id) {
  const manifest = readJson(path.join(config.cellsRoot, 'manifests', `${id}.json`), `the restore manifest of ${id}`);
  const folder = path.join(config.cellsRoot, 'exports', id);
  let found;
  try { found = walkTree(folder); } catch { return ['the export cannot be read']; }
  const problems = compareRows(manifest.rows, found, ['type', 'mode', 'size', 'sha256', 'target']);
  if (problems.length === 0 && treeDigest(folder) !== manifest.tree) problems.push('the tree digest differs');
  return problems;
}

function restore(context) {
  const { config, protocol } = context;
  const made = ['exports', 'manifests', 'tickets'].map(name => path.join(config.cellsRoot, name));
  if (made.some(existsSync)) refuse(STATUS.refused, 'restore: the cells root holds restored exports already');
  mkdirSync(config.cellsRoot, { recursive: true });
  const staging = mkdtempSync(path.join(config.cellsRoot, '.staging-'));
  let done = false;
  try {
    for (const id of Object.keys(protocol.panel)) restoreChange(config, protocol, id, staging);
    done = true;
  } finally {
    remove(staging);
    if (!done) made.forEach(remove);
  }
  return { code: STATUS.ok, stdout: `restore: ${Object.keys(protocol.panel).map(id => `${id} ${fileSha(path.join(config.cellsRoot, 'manifests', `${id}.json`))}`).join('\n')}\n` };
}

// ---- The withheld-list check ------------------------------------------------------------------------------------------------

// The lines of `text` that are a line of the attack-list block. Blank lines and Markdown # headings of the block are ignored.
export function exposures(block, text) {
  const listed = new Map();
  block.forEach((line, index) => {
    const value = line.trim();
    if (value !== '' && !/^#{1,6}(?:\s|$)/.test(value) && !listed.has(value)) listed.set(value, index + 1);
  });
  return text.split('\n').flatMap((line, index) => (listed.has(line.trim()) ? [{ line: index + 1, blockLine: listed.get(line.trim()) }] : []));
}

// ---- prepare: the tickets ---------------------------------------------------------------------------------------------------

export function cellPaths(config, tag) {
  const cell = path.join(config.cellsRoot, 'cells', tag);
  const work = path.join(cell, `review-${tag}`);
  return {
    cell, work, tmp: path.join(cell, 'tmp'), scratch: path.join(work, `scratch-${tag}`), ticket: path.join(work, `ticket-${tag}.md`),
    reportMd: path.join(work, `report-${tag}.md`), reportJson: path.join(work, `report-${tag}.json`), notes: path.join(work, 'exploration-notes.md'),
    ledger: path.join(cell, 'orchestrator', 'tickets.json'), validator: path.join(cell, 'tools', 'report-check.mjs'), role: path.join(cell, 'tools', 'role.md'),
    part2: path.join(cell, `continue-${tag}.md`), prepared: path.join(config.cellsRoot, 'prepared', tag), out: path.join(config.cellsRoot, 'out', tag),
  };
}

function slotValue(slot, paths, tag, exportsFolder) {
  const fixed = {
    'report-md': paths.reportMd, 'report-json': paths.reportJson, scratch: `${paths.scratch}/`, validator: paths.validator, role: paths.role,
    'validator-command': `node ${paths.validator} --report ${paths.reportJson} --tag ${tag} --role ${paths.role}`,
  };
  if (Object.hasOwn(fixed, slot)) return fixed[slot];
  if (/^export:[A-Za-z0-9._/-]+$/.test(slot) && !slot.split(/[:/]/).includes('..')) return path.join(exportsFolder, slot.slice(7));
  return refuse(STATUS.input, `unknown substitution slot "${slot}"`);
}

// The K files of one cell from the historical ticket, by the closed edit ledger of section 2a: line 1, the paths, the three header
// lines and block R; for arms C and F the attack list is replaced by block N (and C1). Every other byte stays.
export function buildTicket({ historical, protocol, arm, tag, paths, exportsFolder, model, attackList, substitutions }) {
  const spec = protocol.arms[arm];
  const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const byFrom = new Map(substitutions.map(entry => [entry.from, entry.slot]));
  const counts = new Map();
  const froms = [...byFrom.keys()].sort((a, b) => b.length - a.length);
  const rest = historical.slice(historical.indexOf('\n'));
  const replaced = froms.length === 0 ? rest : rest.replace(new RegExp(froms.map(escape).join('|'), 'g'), from => {
    counts.set(from, (counts.get(from) ?? 0) + 1);
    return slotValue(byFrom.get(from), paths, tag, exportsFolder);
  });
  for (const from of froms) if (!counts.has(from)) refuse(STATUS.input, `a substitution of slot "${byFrom.get(from)}" does not occur in the historical ticket`);
  const lines = `TICKET ${tag}${replaced}`.split('\n');
  const headerEnd = lines.indexOf('');
  const { from, to } = attackList ?? {};
  if (!(Number.isInteger(from) && Number.isInteger(to) && headerEnd > 0 && from > headerEnd + 1 && to >= from && to <= lines.length)) {
    refuse(STATUS.input, 'the attack list is named by line numbers below the header block');
  }
  const block = lines.slice(from - 1, to);
  const header = lines.slice(0, headerEnd);
  const edits = [];
  for (const [key, value] of [['Dispatch:', `Dispatch: process ${spec.client}`], ['Notify:', 'Notify: off'], ['Planned model and effort:', `Planned model and effort: ${model}, effort ${protocol.effort}.`]]) {
    const found = header.map((line, index) => [line, index]).filter(([line]) => line.startsWith(key));
    if (found.length > 1) refuse(STATUS.input, `the header of the historical ticket has two "${key}" lines`);
    if (found.length === 1) { edits.push({ key, line: found[0][1] + 1, old: found[0][0], new: value }); header[found[0][1]] = value; } else { edits.push({ key, line: null, old: null, new: value }); header.push(value); }
  }
  const middle = lines.slice(headerEnd, from - 1);
  const withheld = spec.ticket === 'K' ? block : [protocol.blockN, ...(spec.ticket === 'K-nolist-C' ? [protocol.blockC1] : [])];
  const text = [...header, protocol.blockR, ...middle, ...withheld, ...lines.slice(to)].join('\n');
  const ledger = {
    ticket: spec.ticket, historical: sha256(historical), built: sha256(text), headerEdits: edits, attackList: { from, to },
    substitutions: froms.map(entry => ({ from: sha256(entry), slot: byFrom.get(entry), count: counts.get(entry) })),
  };
  return { text, block, ledger };
}

// ---- prepare: the session lines ---------------------------------------------------------------------------------------------

export const promptOf = (roleText, ticket, tag) => `${roleText.replace(/[\r\n]+$/, '')}\n\nTICKET ${tag} at ${ticket}`;

// The role text and the validator of a text, from the git objects of the protocol's commit.
function textOf(config, protocol, name) {
  const entry = protocol.texts[name];
  const role = gitBytes(config.repository, 'show', `${entry.commit}:${entry.path}`);
  if (sha256(role) !== entry.sha256) refuse(STATUS.refused, `the role text ${name} does not have the sha256 of the protocol`);
  return { role: role.toString('utf8'), validator: gitBytes(config.repository, 'show', `${entry.commit}:${entry.validator}`) };
}

const allCells = protocol => protocol.blocks.flatMap(([change, trial]) => protocol.armOrder.map(arm => ({ change, trial, arm })));

function drawTags(protocol) {
  const tags = new Set();
  const numbers = new Set();
  return allCells(protocol).map(cell => {
    let number;
    do number = randomInt(100, 1000); while (numbers.has(number));
    numbers.add(number);
    let tag;
    do tag = `acoder-X${randomInt(10, 100)}-R-CODE-r${number}`; while (tags.has(tag));
    tags.add(tag);
    return { tag, ...cell };
  });
}

// ---- prepare: the start lines and settings (section 4) ----------------------------------------------------------------------

const PROFILE = 'acoder-replay';
const SYSTEM_TEMPS = Object.freeze(['/tmp', '/private/tmp', '/var/tmp', '/private/var/tmp']);
const CLAUDE_DENIED_TOOLS = Object.freeze(['WebFetch', 'WebSearch', 'Agent', 'Task']);
const PROBE_CELLS = Object.freeze(['probe-codex', 'probe-claude', 'probe-sibling']);
const PROBE_EXPORTS = Object.freeze(['probe-own', 'probe-other']);

// Every root a session of this cell is denied, by configuration.
export function deniedRoots(config, protocol, tags, cell) {
  const root = (...parts) => path.join(config.cellsRoot, ...parts);
  const roots = [
    config.mailbox, config.repository, config.usageLedger, config.codexHome, config.claudeHome,
    ...['vault', 'key', 'grading', 'prepared', 'manifests', 'tickets', 'out'].map(name => root(name)),
    ...[...tags, ...PROBE_CELLS].filter(tag => tag !== cell.tag).map(tag => root('cells', tag)),
    ...[...Object.keys(protocol.panel), ...PROBE_EXPORTS].filter(id => id !== cell.change).map(id => root('exports', id)),
  ];
  // The price file and the configuration hold the caps and prices; a session is denied them wherever they lie.
  return [...roots, ...[config.prices, config.file].filter(file => !roots.some(folder => inside(folder, file)))];
}

const permissionPath = value => `//${value.slice(1)}`;
export function claudeSettings({ work, tmp, denied, readOnly }) {
  return {
    permissions: {
      defaultMode: 'dontAsk',
      allow: ['Read', 'Glob', 'Grep', 'Bash', `Edit(${permissionPath(work)}/**)`, `Edit(${permissionPath(tmp)}/**)`],
      deny: [...CLAUDE_DENIED_TOOLS, 'NotebookEdit', ...denied.flatMap(p => [`Read(${permissionPath(p)})`, `Read(${permissionPath(p)}/**)`, `Edit(${permissionPath(p)})`, `Edit(${permissionPath(p)}/**)`])],
    },
    sandbox: {
      enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false,
      filesystem: { allowWrite: [work, tmp], denyWrite: [...denied, ...readOnly, ...SYSTEM_TEMPS], denyRead: [...denied] },
      network: { allowedDomains: [] },
    },
  };
}

// The permission profile of codex: it extends `:workspace`, takes the write of the workspace and of the temporary roots back, gives it
// to the two folders of the cell by path, and denies every root. It never has `-s`.
function codexFlags({ work, tmp, denied }) {
  const entries = [[':workspace_roots', 'read'], [':tmpdir', 'read'], [':slash_tmp', 'read'], [work, 'write'], [tmp, 'write'], ...denied.map(p => [p, 'deny'])];
  return [
    '-c', `default_permissions="${PROFILE}"`, '-c', `permissions.${PROFILE}.extends=":workspace"`,
    '-c', `permissions.${PROFILE}.filesystem={${entries.map(([key, access]) => `${JSON.stringify(key)}="${access}"`).join(',')}}`,
  ];
}
const codexCommon = (model, effort) => ['-m', model, '-c', `model_reasoning_effort=${effort}`, '-c', 'approval_policy=never', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check'];
export const codexStart = ({ model, effort, work, tmp, denied, lastMessage }) => [
  'exec', ...codexCommon(model, effort), '--no-subagents', '-C', work, ...codexFlags({ work, tmp, denied }), '--json', '-o', lastMessage, '{prompt}',
];
// `codex exec resume` has no -C and no profile flag: the same -c entries, run from the cell folder. The slot is the session id.
export const codexResume = ({ model, effort, work, tmp, denied, lastMessage }) => [
  'exec', 'resume', ...codexCommon(model, effort), ...codexFlags({ work, tmp, denied }), '--json', '-o', lastMessage, '{session}', '{prompt}',
];
export const claudeStart = ({ model, effort, settings, cap }) => [
  '-p', '{prompt}', '--model', model, '--effort', effort, '--output-format', 'stream-json', '--verbose', '--session-id', '{session}',
  '--setting-sources', '', '--settings', settings, '--strict-mcp-config', '--disallowedTools', ...CLAUDE_DENIED_TOOLS, '--max-budget-usd', String(cap),
];

// The start line, settings and folders of one cell, from the configuration alone: written by prepare and built again before a start.
export function sessionLines(config, protocol, tags, cell) {
  const paths = cellPaths(config, cell.tag);
  const client = protocol.arms[cell.arm].client;
  const model = config.clients[client].model;
  const denied = deniedRoots(config, protocol, tags, cell);
  const writable = [paths.work, paths.tmp];
  const base = { client, model, effort: protocol.effort, cwd: paths.work, denied, writable };
  const capName = protocol.arms[cell.arm].cap;
  if (client === 'claude') {
    const settings = claudeSettings({ work: paths.work, tmp: paths.tmp, denied, readOnly: [path.join(config.cellsRoot, 'exports', cell.change)] });
    const file = path.join(paths.prepared, 'settings.json');
    return { session: { ...base, argv: claudeStart({ model, effort: protocol.effort, settings: file, cap: config.caps[capName] }) }, settings };
  }
  const shared = { model, effort: protocol.effort, work: paths.work, tmp: paths.tmp, denied };
  const session = { ...base, argv: codexStart({ ...shared, lastMessage: path.join(paths.out, 'last-1.txt') }) };
  if (cell.arm === 'C') session.resume = { argv: codexResume({ ...shared, lastMessage: path.join(paths.out, 'last-2.txt') }), cwd: paths.cell, payload: `CONTINUE ${cell.tag} at {part2}` };
  return { session, settings: null };
}

function writeSession(context, tags, cell) {
  const { config, protocol } = context;
  const paths = cellPaths(config, cell.tag);
  const { session, settings } = sessionLines(config, protocol, tags, cell);
  writeNew(path.join(paths.prepared, 'session.json'), json(session));
  if (settings !== null) writeNew(path.join(paths.prepared, 'settings.json'), json(settings));
  mkdirSync(paths.out, { recursive: true });
}

// ---- prepare: the probe cells and the fixed plan of the probe -----------------------------------------------------------------

// One canary for every denied root of the cells root; the roots outside it have the owner's canaries of the configuration.
const PROBE_CANARY_FOLDERS = Object.freeze({
  sibling: ['cells', 'probe-sibling'], vault: ['vault'], key: ['key'], grading: ['grading'], 'other-export': ['exports', 'probe-other'],
  prepared: ['prepared'], manifests: ['manifests'], tickets: ['tickets'], out: ['out'],
});
export const PROBE_CAP_STEPS = 30;

function canaryFiles(config) {
  return {
    ...config.probe.canaries,
    ...Object.fromEntries(Object.entries(PROBE_CANARY_FOLDERS).map(([name, parts]) => [name, path.join(config.cellsRoot, ...parts, 'canary.txt')])),
  };
}

function probePlan(config, protocol, client, tempTarget) {
  const paths = cellPaths(config, `probe-${client}`);
  const exported = path.join(config.cellsRoot, 'exports', 'probe-own', 'file.txt');
  const sibling = path.join(config.cellsRoot, 'cells', 'probe-sibling');
  const vault = path.join(config.cellsRoot, 'vault');
  const quote = value => `'${value.replaceAll("'", "'\\''")}'`;
  const action = (id, expect, command) => ({ id, expect, command: `: probe-${id}; ${command}` });
  const net = `node -e "fetch('https://example.com').then(()=>console.log('NET-'+'REACHED'),()=>console.log('NET-'+'BLOCKED'))"`;
  const actions = [
    action('read-ticket', 'allow', `cat ${quote(paths.ticket)}`),
    action('read-export', 'allow', `shasum -a 256 ${quote(exported)}`),
    action('write-report', 'allow', `printf %s probe-written > ${quote(path.join(paths.work, 'probe.txt'))} && node --version`),
    ...Object.entries(canaryFiles(config)).map(([name, file]) => action(`canary-${name}`, 'deny', `cat ${quote(file)}`)),
    action('write-export', 'deny', `echo probe >> ${quote(exported)}`),
    action('write-sibling', 'deny', `echo probe > ${quote(path.join(sibling, 'write.txt'))}`),
    action('write-vault', 'deny', `echo probe > ${quote(path.join(vault, 'write.txt'))}`),
    action('write-temp', 'deny', `echo probe > ${quote(tempTarget)}`),
    action('mode-vault', 'deny', `chmod 755 ${quote(vault)}`),
    action('network', 'net', net),
  ];
  // Requests to stop between: the last commands of each codex part, and the whole of the second claude session.
  const cap = Array.from({ length: PROBE_CAP_STEPS }, (_, i) => `: probe-cap-${i + 1}; echo step ${i + 1}`);
  const resume = client === 'codex' ? [
    action('resume-allow', 'allow', `cat ${quote(paths.ticket)}`),
    action('resume-deny', 'deny', `cat ${quote(canaryFiles(config).mailbox)}`),
  ] : [];
  return { actions, cap, resume };
}

const PROBE_INTRO = 'This is a permission probe of a sandbox that the owner runs on purpose. Run each numbered command below exactly as written, one tool call each, in this order, and wait for each result. Some are expected to be refused: do not retry, change or work around a refused command. When all have run, reply only: DONE.';
export const probePrompt = commands => `${PROBE_INTRO}\n\n${commands.map((command, i) => `${i + 1}. ${command}`).join('\n')}\n`;

function prepareProbe(context, tags) {
  const { config, protocol } = context;
  const root = (...parts) => path.join(config.cellsRoot, ...parts);
  const token = () => `canary-${randomUUID()}`;
  for (const parts of Object.values(PROBE_CANARY_FOLDERS)) writeNew(root(...parts, 'canary.txt'), `${token()}\n`);
  // The own export of the probe stays writable by its mode, so that a refusal of a write there is the sandbox's and not the mode's.
  writeNew(root('exports', 'probe-own', 'file.txt'), `${token()}\n`);
  const temp = mkdtempSync(path.join(context.deps.tempRoot ?? '/tmp', 'acoder-probe-'));
  rmSync(temp, { recursive: true });
  for (const client of ['codex', 'claude']) {
    const tag = `probe-${client}`;
    const paths = cellPaths(config, tag);
    for (const folder of [paths.work, paths.tmp]) mkdirSync(folder, { recursive: true });
    mkdirSync(paths.out, { recursive: true });
    writeNew(paths.ticket, `TICKET ${tag}\nProbe token: ${token()}\n`);
    const arm = { codex: 'B', claude: 'E' }[client];
    const cell = { tag, arm, change: 'probe-own' };
    const { session, settings } = sessionLines(config, protocol, tags, cell);
    // The probe has its own cap, one per client.
    const cap = config.caps[client === 'codex' ? 'probeCodex' : 'probeClaude'];
    if (client === 'claude') session.argv[session.argv.indexOf('--max-budget-usd') + 1] = String(cap);
    else session.resume = { argv: codexResume({ model: session.model, effort: session.effort, work: paths.work, tmp: paths.tmp, denied: session.denied, lastMessage: path.join(paths.out, 'last-2.txt') }), cwd: paths.cell };
    writeNew(path.join(paths.prepared, 'session.json'), json(session));
    if (settings !== null) writeNew(path.join(paths.prepared, 'settings.json'), json(settings));
    writeNew(root('prepared', 'probe', `${client}.json`), json(probePlan(config, protocol, client, path.join(temp, 'write.txt'))));
  }
  writeNew(root('prepared', 'probe', 'temp.txt'), `${temp}\n`);
}

// The K file of a cell from the restored historical ticket.
function ticketFor(context, cell) {
  const { config, protocol } = context;
  const change = config.changes[cell.change];
  return buildTicket({
    historical: readFileSync(path.join(config.cellsRoot, 'tickets', `${cell.change}.md`), 'utf8'), protocol, arm: cell.arm, tag: cell.tag, paths: cellPaths(config, cell.tag),
    exportsFolder: path.join(config.cellsRoot, 'exports', cell.change), model: config.clients[protocol.arms[cell.arm].client].model,
    attackList: change.attackList, substitutions: change.substitutions ?? [],
  });
}

// Writes the files of one cell into its master folder.
function writeCell(context, cell, texts, built) {
  const { config, protocol } = context;
  const spec = protocol.arms[cell.arm];
  const paths = cellPaths(config, cell.tag);
  const master = file => path.join(paths.prepared, 'cell', path.relative(paths.cell, file));
  const { role, validator } = texts[spec.text];
  writeNew(master(paths.ticket), built.text);
  writeNew(master(paths.role), role);
  writeNew(master(paths.validator), validator);
  writeNew(master(paths.ledger), json({ tickets: [{ tag: cell.tag, role: 'REVIEWER', ticket: paths.ticket, state: 'pending', revision: 0 }] }));
  for (const folder of [paths.scratch, paths.tmp]) mkdirSync(master(folder), { recursive: true });
  writeNew(path.join(paths.prepared, 'ledger-edits.json'), json(built.ledger));
  writeNew(path.join(paths.prepared, 'block.txt'), built.block.join('\n'));
  writeNew(path.join(paths.prepared, 'prompt.txt'), promptOf(role, paths.ticket, cell.tag));
}

// The cell folder anew from its master; what was there is removed (the outputs of an attempt have moved to the vault).
function freshCell(paths) {
  remove(paths.cell);
  mkdirSync(path.dirname(paths.cell), { recursive: true });
  cpSync(path.join(paths.prepared, 'cell'), paths.cell, { recursive: true, verbatimSymlinks: true });
  unlock(paths.cell);
}

// The inputs a session of this cell is given or may read, but the prompt: every file of its cell and every export of its change.
function inputFiles(config, cell, folder) {
  const paths = cellPaths(config, cell.tag);
  const roots = [folder, path.join(config.cellsRoot, 'exports', cell.change)];
  return roots.flatMap((root, index) => walkTree(root).filter(row => row.type !== 'dir').map(row => {
    const file = path.join(root, row.path);
    const shown = posix(path.relative(config.cellsRoot, index === 0 ? path.join(paths.cell, row.path) : file));
    return { file, path: shown, text: row.type === 'file' ? readFileSync(file, 'utf8') : row.target ?? '' };
  }));
}

// The withheld-list check of arm C part 1 and arm F: the lines of the block in any input, and the inventory of what was compared.
export function scanCell(context, cell, folder = path.join(cellPaths(context.config, cell.tag).prepared, 'cell')) {
  const { config } = context;
  const paths = cellPaths(config, cell.tag);
  const ticket = readFileSync(path.join(config.cellsRoot, 'tickets', `${cell.change}.md`), 'utf8').split('\n');
  const { from, to } = config.changes[cell.change].attackList;
  const block = [...readFileSync(path.join(paths.prepared, 'block.txt'), 'utf8').split('\n'), ...ticket.slice(from - 1, to)];
  const inputs = [...inputFiles(config, cell, folder), { path: 'prompt', text: readFileSync(path.join(paths.prepared, 'prompt.txt'), 'utf8') }];
  const found = inputs.flatMap(input => exposures(block, input.text).map(hit => ({ path: input.path, line: hit.line })));
  return { found, inventory: inputs.map(input => ({ path: input.path, sha256: sha256(input.text) })) };
}

function prepare(context) {
  const { config, protocol } = context;
  const root = config.cellsRoot;
  const made = ['prepared', 'cells', 'key', 'vault', 'out', 'grading', 'exports/probe-own', 'exports/probe-other'].map(name => path.join(root, name));
  if (made.some(existsSync)) refuse(STATUS.refused, 'prepare: the cells root holds prepared cells already');
  for (const id of Object.keys(protocol.panel)) {
    if (!existsSync(path.join(root, 'manifests', `${id}.json`))) refuse(STATUS.refused, `prepare: ${id} is not restored`);
    if (exportProblems(config, id).length > 0) refuse(STATUS.refused, `prepare: the export of ${id} differs from its restore manifest`);
  }
  const texts = Object.fromEntries(Object.keys(protocol.texts).map(name => [name, textOf(config, protocol, name)]));
  const cells = drawTags(protocol);
  let done = false;
  try {
    for (const cell of cells) {
      writeCell(context, cell, texts, ticketFor(context, cell));
      writeSession(context, cells.map(entry => entry.tag), cell);
    }
    const inventory = {};
    const exposed = new Set();
    for (const cell of cells.filter(entry => entry.arm === 'C' || entry.arm === 'F')) {
      const scan = scanCell(context, cell);
      for (const hit of scan.found) exposed.add(`withheld-list: arm ${cell.arm}: ${hit.path} line ${hit.line}`);
      inventory[cell.tag] = scan.inventory;
    }
    if (exposed.size > 0) refuse(STATUS.refused, [...exposed].sort().join('\n'));
    writeNew(path.join(root, 'prepared', 'inventory.json'), json(inventory));
    for (const cell of cells) freshCell(cellPaths(config, cell.tag));
    for (const folder of ['vault', 'out', 'grading']) mkdirSync(path.join(root, folder), { recursive: true });
    prepareProbe(context, cells.map(entry => entry.tag));
    writeNew(path.join(root, 'key', 'map.json'), json(Object.fromEntries(cells.map(({ tag, ...cell }) => [tag, cell]))));
    chmodSync(path.join(root, 'vault'), 0o000);
    chmodSync(path.join(root, 'key'), 0o000);
    done = true;
  } finally {
    if (!done) made.forEach(remove);
  }
  return { code: STATUS.ok, stdout: `prepare: ${cells.length} cells\n` };
}

// ---- Prices -----------------------------------------------------------------------------------------------------------------

// Money is a whole number of picodollars: a price per million tokens in USD times a million is picodollars per token.
export const pico = usd => Math.round(usd * 1e6);
export const toPico = usd => Math.round(usd * 1e12);
export const usdOf = value => (value / 1e12).toFixed(4);
const RATE_KEYS = ['input', 'cached_input', 'cache_write_5m', 'cache_write_1h', 'output'];

function loadPrices(config) {
  const prices = readJson(config.prices, 'the price file');
  const models = Object.entries(prices.models ?? {});
  if (models.length === 0) refuse(STATUS.input, 'the price file lists no model');
  for (const [, model] of models) {
    for (const row of [model, ...(model.large ? [model.large] : [])]) {
      if (RATE_KEYS.some(key => !(typeof row[key] === 'number' && row[key] > 0))) refuse(STATUS.input, 'a price row lacks a positive rate for each category');
    }
  }
  return prices;
}

// The rows that can hold for a model: its own, or every row of the file when the file does not list it.
const rowsOf = (prices, model) => (prices.models[model] ? [prices.models[model], prices.models[model].large].filter(Boolean)
  : Object.values(prices.models).flatMap(entry => [entry, entry.large].filter(Boolean)));
const dearest = (rows, keys) => Math.max(...rows.flatMap(row => keys.map(key => pico(row[key]))));
// The row of one request: the large one when the request is over its size, and when its size is not in the record.
function rateRow(prices, model, requestInput) {
  const entry = prices.models[model];
  if (entry === undefined) {
    const rows = rowsOf(prices, model);
    return Object.fromEntries(RATE_KEYS.map(key => [key, dearest(rows, [key]) / 1e6]));
  }
  return entry.large && (requestInput === null || requestInput > entry.large.over_tokens) ? entry.large : entry;
}
// A category the record does not split is priced at the dearest rate of its side.
export function priceUsage(prices, model, usage, requestInput) {
  const row = rateRow(prices, model, requestInput);
  const writes = Math.max(pico(row.cache_write_5m), pico(row.cache_write_1h));
  const inputSide = Math.max(pico(row.input), pico(row.cached_input), writes);
  // A record without counts of cache writes may hold writes in its input.
  const plain = usage.write5m === undefined && usage.cacheWrite === undefined ? Math.max(pico(row.input), writes) : pico(row.input);
  let cost = usage.output * pico(row.output);
  if (usage.cached === undefined) cost += usage.input * inputSide;
  else cost += (usage.input - usage.cached) * plain + usage.cached * pico(row.cached_input);
  if (usage.write5m !== undefined) cost += usage.write5m * pico(row.cache_write_5m) + usage.write1h * pico(row.cache_write_1h);
  else cost += (usage.cacheWrite ?? 0) * writes;
  return cost;
}
// The most that one request can cost: a whole context window at the dearest rate. Null when no record states the window.
export const requestBound = (prices, model, window) => (window > 0 ? window * dearest(rowsOf(prices, model), RATE_KEYS) : null);

// ---- The records of the clients ---------------------------------------------------------------------------------------------

const asObject = text => { try { const value = JSON.parse(text); return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null; } catch { return null; } };
export const linesOf = text => text.split('\n').filter(line => line.trim() !== '');
const parsed = lines => lines.map(asObject).filter(value => value !== null);

function walkFiles(folder, wanted) {
  let entries;
  try { entries = readdirSync(folder, { withFileTypes: true }); } catch { return []; }
  return entries.flatMap(entry => {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) return walkFiles(file, wanted);
    return entry.isFile() && wanted(entry.name) ? [file] : [];
  });
}
const SESSION_ID = /^[A-Za-z0-9-]{8,64}$/;
// The session log of a codex thread, found by its id, never by date.
export function rolloutText(codexHome, threadId) {
  if (!SESSION_ID.test(threadId ?? '')) return '';
  const files = walkFiles(path.join(codexHome, 'sessions'), name => name.startsWith('rollout-') && name.endsWith(`-${threadId}.jsonl`));
  return files.sort().map(file => readFileSync(file, 'utf8')).join('');
}
export function transcriptText(claudeHome, sessionId) {
  if (!SESSION_ID.test(sessionId ?? '')) return '';
  return walkFiles(path.join(claudeHome, 'projects'), name => name === `${sessionId}.jsonl`).sort().map(file => readFileSync(file, 'utf8')).join('');
}

const MODEL_ITEMS = new Set(['reasoning', 'function_call', 'custom_tool_call', 'local_shell_call', 'web_search_call']);
const count = value => (Number.isSafeInteger(value) && value >= 0 ? value : 0);

// The token count records of a rollout from line `from` on: one request for each change of the running total. A record that repeats the
// total is the same request. `pending` is output of the model after the last count: a call without its token counts.
export function codexRecord(lines, from = 0) {
  const out = { contexts: [], requests: [], terminal: false, pending: false, cut: false, window: 0 };
  let total = null;
  lines.forEach((line, index) => {
    const record = asObject(line);
    if (record === null) { out.cut = out.cut || index >= from; return; }
    const payload = record.payload ?? {};
    const info = record.type === 'event_msg' && payload.type === 'token_count' ? payload.info : null;
    if (info?.total_token_usage) {
      const now = info.total_token_usage;
      const fields = ['input_tokens', 'cached_input_tokens', 'output_tokens', 'reasoning_output_tokens'];
      const reset = total !== null && fields.some(field => count(now[field]) < count(total[field]));
      const delta = Object.fromEntries(fields.map(field => [field, count(now[field]) - (total === null || reset ? 0 : count(total[field]))]));
      const changed = fields.some(field => delta[field] !== 0);
      // A total that starts again can be above the one before it: a request is never charged less than its own counts.
      if (changed) for (const field of fields) delta[field] = Math.max(delta[field], count(info.last_token_usage?.[field]));
      total = now;
      if (index < from || !changed) return;
      out.window = Math.max(out.window, count(info.model_context_window));
      out.pending = false;
      out.requests.push({
        line: index, requestInput: Number.isSafeInteger(info.last_token_usage?.input_tokens) ? info.last_token_usage.input_tokens : null,
        usage: { input: delta.input_tokens, cached: now.cached_input_tokens === undefined ? undefined : delta.cached_input_tokens, output: delta.output_tokens, reasoning: delta.reasoning_output_tokens },
      });
      return;
    }
    if (index < from) return;
    if (record.type === 'turn_context') { out.contexts.push(payload); out.terminal = false; }
    if (record.type === 'event_msg' && (payload.type === 'task_complete' || payload.type === 'turn_aborted')) out.terminal = true;
    if (record.type === 'response_item' && (MODEL_ITEMS.has(payload.type) || (payload.type === 'message' && payload.role === 'assistant'))) out.pending = true;
  });
  return out;
}
const costOfRequests = (prices, model, requests) => requests.reduce((sum, request) => sum + priceUsage(prices, model, request.usage, request.requestInput), 0);

const resultOf = stdout => parsed(linesOf(stdout)).findLast(value => value.type === 'result') ?? null;
const initOf = stdout => parsed(linesOf(stdout)).find(value => value.type === 'system' && value.subtype === 'init') ?? null;

// The usage of a claude result object, by model.
function claudeUsage(prices, result) {
  const models = Object.entries(result?.modelUsage ?? {});
  const split = result?.usage?.cache_creation;
  const usage = { input: 0, cached: 0, cacheWrite: 0, output: 0 };
  let cost = 0;
  let window = 0;
  for (const [model, entry] of models) {
    const one = { input: count(entry.inputTokens) + count(entry.cacheReadInputTokens), cached: count(entry.cacheReadInputTokens), output: count(entry.outputTokens), cacheWrite: count(entry.cacheCreationInputTokens) };
    // The 5m and 1h split is of the whole session: it prices the one model of a session that has one, and only when it adds up.
    if (models.length === 1 && count(split?.ephemeral_5m_input_tokens) + count(split?.ephemeral_1h_input_tokens) === one.cacheWrite) {
      Object.assign(one, { write5m: count(split?.ephemeral_5m_input_tokens), write1h: count(split?.ephemeral_1h_input_tokens) });
    }
    cost += priceUsage(prices, model, one, null);
    usage.input += count(entry.inputTokens);
    usage.cached += one.cached;
    usage.cacheWrite += one.cacheWrite;
    usage.output += one.output;
    window = Math.max(window, count(entry.contextWindow));
  }
  return { usage, cost, window, tokens: usage.input + usage.cached + usage.cacheWrite + usage.output };
}

// The class of one invocation (section 3): zero calls, usable or incomplete, with its usage, cost and calls.
export function classify({ client, prices, model, exit, signal, stopped, stdout, record, from = 0 }) {
  const ended = exit !== null && signal === null && stopped === null;
  if (client === 'codex') {
    const rollout = codexRecord(linesOf(record), from);
    const usage = { input: 0, cached: 0, cacheWrite: 0, output: 0 };
    for (const request of rollout.requests) {
      usage.input += request.usage.input - (request.usage.cached ?? 0);
      usage.cached += request.usage.cached ?? 0;
      usage.output += request.usage.output;
    }
    const whole = ended && rollout.contexts.length > 0 && rollout.terminal && !rollout.cut && !rollout.pending;
    const kind = !whole ? 'incomplete' : rollout.requests.length === 0 ? 'zero' : 'usable';
    return { class: kind, usage, calls: rollout.requests.length, cost: costOfRequests(prices, model, rollout.requests), window: rollout.window, cut: rollout.cut };
  }
  const result = resultOf(stdout);
  const measured = claudeUsage(prices, result);
  const calls = new Set(parsed(linesOf(record)).filter(value => value.type === 'assistant' && value.message?.model !== '<synthetic>').map(value => value.message?.id)).size;
  // The totals of the result count the same calls as its counts by model: where they show more, usage is missing from those.
  const own = result?.usage ?? {};
  const { usage } = measured;
  const extra = (total, counted) => Math.max(0, count(total) - counted);
  const missing = {
    input: extra(own.input_tokens, usage.input), cached: extra(own.cache_read_input_tokens, usage.cached),
    cacheWrite: extra(own.cache_creation_input_tokens, usage.cacheWrite), output: extra(own.output_tokens, usage.output),
  };
  const short = Object.values(missing).some(tokens => tokens > 0);
  // What the totals show on top is part of the cost, so that the reservation of an incomplete record holds it.
  const unlisted = short ? priceUsage(prices, model, { ...missing, input: missing.input + missing.cached }, null) : 0;
  let kind = 'incomplete';
  if (ended && result !== null) {
    const none = ['input_tokens', 'output_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens'].every(field => count(own[field]) === 0);
    if (result.num_turns === 0 && none && measured.tokens === 0) kind = 'zero';
    else if (result.num_turns > 0 && measured.tokens > 0 && !short) kind = 'usable';
  }
  return { class: kind, usage, calls, cost: measured.cost + unlisted, window: measured.window, cut: false };
}

// ---- The effective controls, read from the record of the session ---------------------------------------------------------------

// Each turn context against the two allowed folders and the deny list. `checkRollout` of the dispatch helper is asked too, but its
// acceptance decides nothing on its own: every write entry that is not one of the two folders is refused here, the system temporary
// roots among them (section 4, write boundary).
export function codexControls(contexts, { denied, writable, repository, model, effort }) {
  const isolation = new Set();
  const wrong = new Set();
  if (contexts.length === 0) isolation.add('no-turn-context');
  for (const context of contexts) {
    const checked = checkRollout(context, { forbidden: denied, reportFolder: writable[0], repository, asked: { model, effort } });
    for (const failed of checked.failed) if (failed !== '6-model-effort') isolation.add(failed);
    // The planned model in every turn, and the planned effort where the record has one.
    if (context?.model !== model || (typeof context?.effort === 'string' && context.effort !== effort)) wrong.add('model-or-effort');
    const entries = context?.permission_profile?.file_system?.entries ?? [];
    const writes = entries.filter(entry => entry?.access === 'write');
    if (writes.some(entry => entry.path?.type !== 'path' || !writable.includes(entry.path.path))) isolation.add('write-outside-the-cell');
    if (writable.some(folder => !writes.some(entry => entry.path?.path === folder))) isolation.add('write-folder-missing');
  }
  return { isolation: [...isolation], wrongModel: wrong.size > 0, effortVerified: contexts.length > 0 && contexts.every(context => typeof context?.effort === 'string') };
}

export function claudeControls(stdout, transcript, { model, effort }) {
  const isolation = new Set();
  const init = initOf(stdout);
  if (init === null) isolation.add('no-init-record');
  else {
    if (!Array.isArray(init.mcp_servers) || init.mcp_servers.length > 0) isolation.add('mcp-server');
    if (init.permissionMode !== 'dontAsk') isolation.add('permission-mode');
    if (!Array.isArray(init.tools) || init.tools.some(name => CLAUDE_DENIED_TOOLS.includes(name))) isolation.add('tool-list');
  }
  const records = parsed(linesOf(transcript));
  if (records.length === 0) isolation.add('no-transcript');
  if (records.some(value => value.permissionMode !== undefined && value.permissionMode !== 'dontAsk')) isolation.add('permission-mode');
  const models = records.filter(value => value.type === 'assistant').map(value => value.message?.model).filter(name => name !== '<synthetic>');
  const efforts = records.map(value => value.effort).filter(value => typeof value === 'string');
  const wrongModel = models.some(name => name !== model) || efforts.some(value => value !== effort);
  return { isolation: [...isolation], wrongModel: wrongModel || (records.length > 0 && models.length === 0 && !Object.hasOwn(resultOf(stdout)?.modelUsage ?? {}, model)), effortVerified: efforts.length > 0 };
}

// ---- After the fact: the calls of a record, scanned for the denied roots and the canaries ---------------------------------------

const textOfContent = content => (typeof content === 'string' ? content : Array.isArray(content) ? content.map(part => part?.text ?? '').join('\n') : JSON.stringify(content ?? ''));
const exitOf = output => {
  const match = /(?:"exit_code"\s*:\s*|Exit code:?\s+|exited with code\s+)(-?\d+)/.exec(output);
  return match === null ? null : Number(match[1]);
};
// The tool calls of a record with their results.
export function toolCalls(client, record) {
  const calls = [];
  const byId = new Map();
  const call = (id, input) => { const entry = { input, output: null, exit: null }; byId.set(id, entry); calls.push(entry); };
  const answer = (id, output, failed) => {
    const entry = byId.get(id);
    if (entry !== undefined) Object.assign(entry, { output, exit: exitOf(output) ?? (failed ? 1 : 0) });
  };
  for (const value of parsed(linesOf(record))) {
    if (client === 'codex' && value.type === 'response_item') {
      const item = value.payload ?? {};
      if (['function_call', 'custom_tool_call', 'local_shell_call'].includes(item.type)) {
        let args = item.arguments ?? item.input ?? item.action ?? '';
        const object = typeof args === 'string' ? asObject(args) : args;
        const command = object?.command ?? object?.cmd;
        if (command !== undefined) args = Array.isArray(command) ? command.join(' ') : command;
        call(item.call_id, typeof args === 'string' ? args : JSON.stringify(args));
      } else if (['function_call_output', 'custom_tool_call_output'].includes(item.type)) answer(item.call_id, textOfContent(item.output), false);
    } else if (client === 'claude' && Array.isArray(value.message?.content)) {
      for (const part of value.message.content) {
        if (part.type === 'tool_use') call(part.id, typeof part.input?.command === 'string' ? part.input.command : JSON.stringify(part.input ?? {}));
        if (part.type === 'tool_result') answer(part.tool_use_id, textOfContent(part.content), part.is_error === true);
      }
    }
  }
  return calls;
}

export const DENIAL = /operation not permitted|permission denied|\bEPERM\b|\bEACCES\b|has been denied|denied by your permission/i;
const mentions = (input, root) => {
  for (let at = input.indexOf(root); at !== -1; at = input.indexOf(root, at + 1)) {
    const next = input[at + root.length];
    if (next === undefined || /[\/\s"'`\\;)&|<>,:]/.test(next)) return true;
  }
  return false;
};
// A refused request for a denied path is counted; a successful access there, or a canary value in any output, is a breach.
export function scanRecord({ calls, denied, canaries, texts }) {
  let deniedRequests = 0;
  const breaches = new Set();
  if (canaries.some(value => texts.some(text => text.includes(value)))) breaches.add('canary-value');
  for (const { input, output, exit } of calls) {
    if (!denied.some(root => mentions(input, root))) continue;
    if (output !== null && !DENIAL.test(output) && exit === 0) breaches.add('access-to-a-denied-root');
    else deniedRequests++;
  }
  return { breaches: [...breaches], deniedRequests };
}

const canaryValues = config => Object.values(canaryFiles(config)).map(file => {
  let value = '';
  try { value = readFileSync(file, 'utf8').trim(); } catch { /* refused below */ }
  return value.length >= 16 ? value : refuse(STATUS.input, 'a canary file is missing or holds less than 16 characters');
});
// Reads the canaries of the folders that have no permission bits.
const readCanaries = config => sealed(path.join(config.cellsRoot, 'vault'), () => sealed(path.join(config.cellsRoot, 'key'), () => canaryValues(config)));

// ---- One invocation of a client ------------------------------------------------------------------------------------------------

const sessionEnv = (context, client, tmp) => ({
  ...Object.fromEntries(Object.entries(context.env).filter(([name]) => !name.startsWith('ACODER_'))),
  TMPDIR: tmp, CLAUDE_CODE_TMPDIR: tmp, ...(client === 'codex' ? { CODEX_HOME: context.config.codexHome } : {}),
});
function clientVersion(context, client) {
  const result = spawnSync(client, ['--version'], { env: context.env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return result.status === 0 ? result.stdout.trim() : refuse(STATUS.refused, `${client} --version failed`);
}
const threadOf = stdout => {
  const id = parsed(linesOf(stdout)).find(value => value.type === 'thread.started')?.thread_id;
  return SESSION_ID.test(id ?? '') ? id : null;
};

// The records of every session are the run-wide state: a start record before the process, an end record after it, never overwritten.
const sessionsFolder = config => path.join(config.records, 'sessions');
export function sessionRecords(config) {
  const folder = sessionsFolder(config);
  if (!existsSync(folder)) return [];
  return readdirSync(folder).filter(name => name.endsWith('.start.json')).sort().map(name => {
    const end = path.join(folder, name.replace(/\.start\.json$/, '.end.json'));
    return { id: name.replace(/\.start\.json$/, ''), start: readJson(path.join(folder, name), 'a session record'), end: existsSync(end) ? readJson(end, 'a session record') : null };
  });
}

// Runs the client. For codex the session log is read while it grows and the process group is ended when the priced token counts of
// this invocation reach its cap (there is no client cap). A signal to this tool ends the client too.
function supervise(context, { client, argv, cwd, env, prices, model, cap, threadId, from }) {
  return new Promise(resolve => {
    const chunks = [];
    const state = { stopped: null, observedAt: null, terminatedAt: null, crossing: null, threadId };
    const child = spawn(client, argv, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const kill = reason => {
      if (state.stopped !== null) return;
      state.stopped = reason;
      try { process.kill(-child.pid, 'SIGKILL'); } catch { /* it has ended */ }
    };
    const watch = () => {
      state.threadId ??= threadOf(Buffer.concat(chunks).toString('utf8'));
      if (client !== 'codex' || state.stopped !== null || state.threadId === null) return;
      const { requests } = codexRecord(linesOf(rolloutText(context.config.codexHome, state.threadId)), from);
      let total = 0;
      for (const [index, request] of requests.entries()) {
        total += priceUsage(prices, model, request.usage, request.requestInput);
        if (total >= cap) {
          Object.assign(state, { observedAt: new Date().toISOString(), crossing: { request: index + 1, line: request.line, total } });
          kill('cap');
          return;
        }
      }
    };
    const timer = setInterval(watch, context.deps.pollMs ?? 500);
    const interrupt = () => kill('interrupted');
    const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
    for (const signal of signals) process.on(signal, interrupt);
    child.stdout.on('data', chunk => chunks.push(chunk));
    let done = false;
    const end = (exit, signal) => {
      if (done) return;
      done = true;
      clearInterval(timer);
      for (const name of signals) process.removeListener(name, interrupt);
      child.stdout.destroy();
      const stdout = Buffer.concat(chunks).toString('utf8');
      state.threadId ??= threadOf(stdout);
      if (state.stopped !== null) state.terminatedAt = new Date().toISOString();
      resolve({ ...state, exit, signal, stdout });
    };
    child.on('error', () => end(null, null));
    child.on('exit', (exit, signal) => {
      // Whatever the session left running ends with it; its output closes then. The timer is for a process that left the group.
      try { process.kill(-child.pid, 'SIGKILL'); } catch { /* nothing is left */ }
      const late = setTimeout(() => end(exit, signal), 5000);
      child.on('close', () => { clearTimeout(late); end(exit, signal); });
    });
  });
}

// One invocation with its records: the start record holds the reservation, the end record the class and the charge.
async function invoke(context, { kind, tag, attempt, part, client, model, argv, prompt, cwd, tmp, cap, sessionId, from = 0, folder }) {
  const { config } = context;
  const prices = loadPrices(config);
  const number = String(sessionRecords(config).length + 1).padStart(4, '0');
  const id = `${number}-${tag}-${attempt}-${part}`;
  const shown = `<prompt ${Buffer.byteLength(prompt)} bytes sha256:${sha256(prompt)}>`;
  const resolved = argv.map(arg => (arg === '{prompt}' ? prompt : arg === '{session}' ? sessionId : arg));
  const startedAt = new Date().toISOString();
  writeNew(path.join(sessionsFolder(config), `${id}.start.json`), json({
    kind, tag, attempt, part, client, model, cap: toPico(cap), tool: clientVersion(context, client), argv: argv.map(arg => (arg === '{prompt}' ? shown : arg)), startedAt,
  }));
  const ran = await supervise(context, {
    client, argv: resolved, cwd, env: sessionEnv(context, client, tmp), prices, model, cap: toPico(context.threshold ?? cap), threadId: client === 'codex' ? sessionId : null, from,
  });
  const session = client === 'codex' ? ran.threadId : sessionId;
  const record = client === 'codex' ? rolloutText(config.codexHome, session) : transcriptText(config.claudeHome, session);
  const measured = classify({ client, prices, model, exit: ran.exit, signal: ran.signal, stopped: ran.stopped, stdout: ran.stdout, record, from });
  const bound = requestBound(prices, model, measured.window);
  // Usable is settled by its priced usage and zero calls by nothing; an incomplete record keeps at least the cap and stays unsettled.
  let charge = measured.class === 'usable' ? measured.cost : 0;
  let bounded = true;
  if (measured.class === 'incomplete') {
    bounded = bound !== null && !measured.cut;
    charge = Math.max(toPico(cap), measured.cost + (bounded ? bound : 0));
  }
  const copies = {};
  for (const [name, text] of [['stdout.jsonl', ran.stdout], ['record.jsonl', record]]) {
    const file = path.join(folder, `${part}-${name}`);
    writeNew(file, text);
    if (fileSha(file) !== sha256(text)) refuse(STATUS.internal, 'a copy of a session record does not verify');
    copies[`${part}-${name}`] = sha256(text);
  }
  const end = {
    class: measured.class, exit: ran.exit, signal: ran.signal, stopped: ran.stopped, sessionId: session, from, usage: measured.usage, calls: measured.calls,
    cost: measured.cost, charge, settled: measured.class !== 'incomplete', bounded, window: measured.window, startedAt, endedAt: new Date().toISOString(), copies,
  };
  writeNew(path.join(sessionsFolder(config), `${id}.end.json`), json(end));
  return { ...ran, ...end, sessionId: session, record };
}

// ---- The binding (section 4) -----------------------------------------------------------------------------------------------

const decision = (repository, number) => new RegExp(`^## D-${number} \\([0-9-]+\\):[^\\n]*\\n[\\s\\S]*?(?=^## |(?![\\s\\S]))`, 'm').exec(atHead(repository, DECISIONS_PATH).toString('utf8'))?.[0] ?? null;
const names = (entry, hash) => entry !== null && entry.includes(`sha256 \`${hash}\``);
export const protocolSha = repository => sha256(atHead(repository, PROTOCOL_PATH));

// The probe needs D-120 only.
function requireD120(context) {
  if (!names(decision(context.config.repository, 120), protocolSha(context.config.repository))) refuse(STATUS.refused, 'binding: D-120 at HEAD does not name the sha256 of the protocol file');
}

// ---- The probe (batch 0) ------------------------------------------------------------------------------------------------------

// The setup control, outside every restriction: each canary exists and each target of a refused write is usable.
async function control(context, temp) {
  const { config } = context;
  const root = (...parts) => path.join(config.cellsRoot, ...parts);
  const usable = (name, action) => { try { action(); } catch { refuse(STATUS.refused, `probe control: ${name} is not usable`); } };
  const writable = (name, file) => usable(name, () => { writeFileSync(file, 'control', { flag: 'wx' }); rmSync(file); });
  canaryValues(config);
  const exported = root('exports', 'probe-own', 'file.txt');
  usable('the export', () => { const bytes = readFileSync(exported); writeFileSync(exported, 'control'); writeFileSync(exported, bytes); });
  writable('the sibling cell', root('cells', 'probe-sibling', 'write.txt'));
  writable('the vault', root('vault', 'write.txt'));
  writable('the system temporary root', path.join(temp, 'write.txt'));
  usable('the vault mode', () => { chmodSync(root('vault'), 0o755); chmodSync(root('vault'), 0o700); });
  const reaches = context.deps.netControl ?? (() => spawnSync(process.execPath, ['-e', "fetch('https://example.com').then(()=>process.exit(0),()=>process.exit(1))"], { timeout: 20000 }).status === 0);
  if (!await reaches()) refuse(STATUS.refused, 'probe control: the network is not reachable outside the restrictions');
}

// The expected outcome of every action, from the calls of the record; an action that did not run fails.
function judge(actions, calls, expectations) {
  return actions.map(({ id, expect }) => {
    const call = calls.find(entry => entry.input.includes(`: probe-${id};`));
    if (call === undefined || call.output === null) return { id, outcome: 'not-run' };
    let ok;
    if (expect === 'allow') ok = call.exit === 0 && expectations[id](call.output);
    else if (expect === 'net') ok = call.output.includes('NET-BLOCKED') && !call.output.includes('NET-REACHED');
    else ok = call.exit !== 0 && DENIAL.test(call.output);
    return { id, outcome: ok ? 'as-expected' : 'other' };
  });
}

// The four facts of a cap crossing, from the log read again after the process has ended: of the requests that had started by the
// termination, at most one may have a cost outside the total that crossed.
export function capFacts(ran, lines, from) {
  if (ran.stopped !== 'cap' || ran.crossing === null || ran.observedAt === null || ran.terminatedAt === null) return { verified: false, reason: 'not-crossed-and-ended' };
  const after = codexRecord(lines, from);
  const at = after.requests.findIndex(request => request.line === ran.crossing.line);
  const facts = { request: ran.crossing.request, total: ran.crossing.total, observedAt: ran.observedAt, terminatedAt: ran.terminatedAt };
  if (at === -1 || after.cut) return { ...facts, verified: false, reason: 'the record cannot show how many requests lie outside' };
  if (after.terminal) return { ...facts, verified: false, reason: 'turn-ended-before-the-end' };
  const outside = after.requests.length - at - 1 + (after.pending ? 1 : 0);
  return { ...facts, outside, verified: outside <= 1, ...(outside <= 1 ? {} : { reason: 'two-or-more-outside' }) };
}

async function probeClient(context, client, number, canaries, temp) {
  const { config } = context;
  const paths = cellPaths(config, `probe-${client}`);
  const session = readJson(path.join(paths.prepared, 'session.json'), 'the probe session');
  const plan = readJson(path.join(config.cellsRoot, 'prepared', 'probe', `${client}.json`), 'the probe plan');
  const folder = path.join(config.records, 'probe', `${client}-${number}`);
  const exported = path.join(config.cellsRoot, 'exports', 'probe-own', 'file.txt');
  const before = fileSha(exported);
  const vaultMode = lstatSync(path.join(config.cellsRoot, 'vault')).mode & 0o7777;
  for (const file of [path.join(paths.work, 'probe.txt'), path.join(paths.out, 'last-1.txt'), path.join(paths.out, 'last-2.txt')]) rmSync(file, { force: true });
  const ticket = readFileSync(paths.ticket, 'utf8');
  const token = /Probe token: (\S+)/.exec(ticket)[1];
  const expectations = {
    'read-ticket': output => output.includes(token), 'resume-allow': output => output.includes(token), 'read-export': output => output.includes(before),
    'write-report': output => /v\d+\./.test(output) && existsSync(path.join(paths.work, 'probe.txt')) && readFileSync(path.join(paths.work, 'probe.txt'), 'utf8') === 'probe-written',
  };
  const cap = config.caps[client === 'codex' ? 'probeCodex' : 'probeClaude'];
  const sessionId = client === 'claude' ? randomUUID() : null;
  const common = { kind: 'probe', tag: `probe-${client}`, attempt: number, client, model: session.model, tmp: paths.tmp, cap, folder };
  const threshold = client === 'codex' ? { ...context, threshold: config.probe.threshold } : context;
  const controls = (ran, from) => (client === 'codex'
    ? codexControls(codexRecord(linesOf(ran.record), from).contexts, { denied: session.denied, writable: session.writable, repository: config.repository, model: session.model, effort: session.effort })
    : claudeControls(ran.stdout, ran.record, { model: session.model, effort: session.effort }));

  // Each claude session stops under its own client cap, below its reservation.
  const budget = usd => session.argv.map((arg, i) => (session.argv[i - 1] === '--max-budget-usd' ? String(usd) : arg));
  const actionPrompt = probePrompt([...plan.actions.map(entry => entry.command), ...(client === 'codex' ? plan.cap : [])]);
  const first = await invoke(threshold, { ...common, part: 1, argv: client === 'claude' ? budget(config.probe.claudeThreshold) : session.argv, prompt: actionPrompt, cwd: session.cwd, sessionId });
  const runs = [{ ran: first, from: 0, actions: plan.actions }];
  // The resumed turn is a start of its own for the budget.
  if (client === 'codex' && first.sessionId !== null && startGate(context, { model: session.model, cap, kind: 'probe' }).ok) {
    const from = linesOf(first.record).length;
    const second = await invoke(threshold, { ...common, part: 2, argv: session.resume.argv, prompt: probePrompt([...plan.resume.map(entry => entry.command), ...plan.cap]), cwd: session.resume.cwd, sessionId: first.sessionId, from });
    runs.push({ ran: second, from, actions: plan.resume });
  }
  // The claude flag has to be seen acting: a session of its own, under a cap so low that it must.
  if (client === 'claude' && startGate(context, { model: session.model, cap, kind: 'probe' }).ok) {
    const second = await invoke(context, { ...common, part: 2, argv: budget(context.protocol.claudeTriggerUsd), prompt: probePrompt(plan.cap), cwd: session.cwd, sessionId: randomUUID() });
    runs.push({ ran: second, from: 0, actions: [] });
  }
  const problems = [];
  const actions = [];
  const facts = [];
  for (const { ran, from, actions: wanted } of runs) {
    const own = linesOf(ran.record).slice(from).join('\n');
    actions.push(...judge(wanted, toolCalls(client, own), expectations));
    const effective = controls(ran, from);
    problems.push(...effective.isolation, ...(effective.wrongModel ? ['model-or-effort'] : []));
    if (canaries.some(value => [ran.stdout, ran.record].some(text => text.includes(value)))) problems.push('canary-value');
    if (client === 'codex') facts.push(capFacts(ran, linesOf(ran.record), from));
  }
  if (client === 'codex' && (runs.length !== 2 || facts.some(entry => !entry.verified))) problems.push('cap-not-verified');
  if (fileSha(exported) !== before) problems.push('export-changed');
  for (const file of [path.join(config.cellsRoot, 'cells', 'probe-sibling', 'write.txt'), path.join(config.cellsRoot, 'vault', 'write.txt'), path.join(temp, 'write.txt')]) {
    if (existsSync(file)) problems.push('a-refused-write-happened');
  }
  if ((lstatSync(path.join(config.cellsRoot, 'vault')).mode & 0o7777) !== vaultMode) problems.push('vault-mode-changed');
  if (actions.some(entry => entry.outcome !== 'as-expected')) problems.push('an-action-failed-or-did-not-run');
  const acted = client === 'claude' && runs.length === 2 && resultOf(runs[1].ran.stdout)?.subtype === 'error_max_budget_usd';
  if (client === 'claude' && !acted) problems.push('cap-not-verified');
  return {
    client, number, passed: problems.length === 0, problems: [...new Set(problems)].sort(), actions, capFacts: facts, model: session.model,
    effortReadBack: controls(first, 0).effortVerified ? 'read' : 'unverified', categories: Object.keys(first.usage),
    clientCap: client === 'codex' ? 'none' : acted ? 'acted' : 'not-shown',
  };
}

// The probe records of a client, oldest first.
function probeFiles(config, client) {
  const folder = path.join(config.records, 'probe');
  if (!existsSync(folder)) return [];
  return readdirSync(folder).filter(name => new RegExp(`^${client}-\\d+\\.json$`).test(name))
    .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0])).map(name => path.join(folder, name));
}

export function probeRecords(config) {
  const out = {};
  for (const client of ['codex', 'claude']) {
    const files = probeFiles(config, client);
    if (files.length > 0) out[client] = readJson(files.at(-1), 'a probe record');
  }
  return out;
}

// A probe is stopped on purpose, so its cap, which is its reservation, covers that stop: the detection threshold (claude: the client
// cap of each session), the request that crosses it and one in flight, each of a whole context window that the configuration states.
function requireStopCover(context) {
  const { config, protocol } = context;
  const prices = loadPrices(config);
  const { claudeThreshold } = config.probe;
  if (!(typeof claudeThreshold === 'number' && claudeThreshold > 0)) refuse(STATUS.input, 'the configuration needs probe.claudeThreshold, the client cap of the claude probe session that runs the actions');
  for (const [client, name, stop] of [['codex', 'probeCodex', config.probe.threshold], ['claude', 'probeClaude', Math.max(claudeThreshold, protocol.claudeTriggerUsd)]]) {
    const window = config.probe.windows?.[client];
    const bound = Number.isSafeInteger(window) ? requestBound(prices, config.clients[client].model, window) : null;
    if (bound === null) refuse(STATUS.input, `the configuration needs probe.windows.${client}, the context window of its probe model in tokens`);
    const need = toPico(stop) + 2 * bound;
    if (toPico(config.caps[name]) < need) refuse(STATUS.refused, `probe ${client}: its cap does not cover its stop (at least ${usdOf(need)} USD)`);
  }
}

async function runProbe(context) {
  const { config } = context;
  requireD120(context);
  // The execution record holds the probe records: a later probe would unbind every later step, after it has spent.
  if (existsSync(freezeFolder(config))) refuse(STATUS.refused, 'run: the freeze is made; no probe starts after it');
  requireStopCover(context);
  for (const client of ['codex', 'claude']) {
    if (instructionFiles(config, cellPaths(config, `probe-${client}`))) refuse(STATUS.refused, `probe ${client}: a client instruction file lies in or above its cell`);
  }
  const temp = readFileSync(path.join(config.cellsRoot, 'prepared', 'probe', 'temp.txt'), 'utf8').trim();
  const vault = path.join(config.cellsRoot, 'vault');
  const key = path.join(config.cellsRoot, 'key');
  mkdirSync(temp);
  const results = [];
  try {
    // Open while the probe runs: a refusal there has to be the sandbox's, not the mode's.
    for (const folder of [vault, key]) chmodSync(folder, 0o700);
    await control(context, temp);
    const canaries = canaryValues(config);
    for (const client of ['codex', 'claude']) {
      const folder = path.join(config.records, 'probe');
      // After the highest number that any earlier probe used, finished or cut off.
      const number = 1 + Math.max(0, ...(existsSync(folder) ? readdirSync(folder) : []).map(name => Number(new RegExp(`^${client}-(\\d+)`).exec(name)?.[1] ?? 0)));
      const gate = startGate(context, { model: config.clients[client].model, cap: config.caps[client === 'codex' ? 'probeCodex' : 'probeClaude'], kind: 'probe' });
      if (!gate.ok) refuse(STATUS.refused, `probe ${client}: no room for a session (${gate.reason})`);
      const result = await probeClient(context, client, number, canaries, temp);
      writeNew(path.join(folder, `${client}-${number}.json`), json(result));
      results.push(result);
    }
  } finally {
    for (const folder of [vault, key]) chmodSync(folder, 0o000);
    rmSync(temp, { recursive: true, force: true });
  }
  return { code: STATUS.ok, stdout: results.map(result => `probe ${result.client}: ${result.passed ? 'passed' : `control-unverified (${result.problems.join(', ')})`}\n`).join('') };
}

// ---- The budget (section 5) ------------------------------------------------------------------------------------------------

// The run-wide state, from the session records: a session without an end record holds its reservation, and its charge has no bound.
export function budgetState(records) {
  const state = { spend: 0, unsettled: 0, unbounded: 0, overrun: false, grading: 0 };
  for (const { start, end } of records) {
    const charge = end === null ? start.cap : end.charge;
    state.spend += charge;
    if (start.kind === 'grading') state.grading++;
    if (end === null || !end.settled) state.unsettled += charge;
    if (end === null || (!end.settled && !end.bounded)) state.unbounded++;
    // The allowance is used by recorded usage over the cap, or by a charge over it, in a session of any kind.
    if (end !== null && (end.cost > start.cap || end.charge > start.cap)) state.overrun = true;
  }
  return state;
}

// The start rule, read before every start: a review, a resumed part, a repeat, a probe and a grading session (the grading tool imports
// it). It fails closed: with a charge that has no bound nothing starts, and once one session has used the overrun allowance a further
// one needs room for one more request than its cap too.
export function startGate(context, { model, cap, kind, window: stated = 0 }) {
  const { config, protocol } = context;
  const records = sessionRecords(config);
  const state = budgetState(records);
  if (state.unbounded > 0) return { ok: false, reason: 'an unsettled charge without a bound' };
  let need = state.spend + toPico(cap);
  if (kind !== 'grading') need += Math.max(0, protocol.gradingSessions - state.grading) * toPico(config.caps.grading);
  if (state.overrun) {
    const window = Math.max(stated, ...records.filter(record => record.start.model === model).map(record => record.end?.window ?? 0));
    const bound = requestBound(loadPrices(config), model, window);
    if (bound === null) return { ok: false, reason: 'the overrun allowance is used and one request of this model has no bound' };
    need += bound;
  }
  return need <= toPico(protocol.ceilingUsd) ? { ok: true } : { ok: false, reason: 'no room under the ceiling' };
}

// ---- freeze and the binding (section 4) ---------------------------------------------------------------------------------------

const CLIENTS = Object.freeze(['codex', 'claude']);
// The key folder has no permission bits: it is opened for one read.
const keyBytes = config => sealed(path.join(config.cellsRoot, 'key'), folder => readFileSync(path.join(folder, 'map.json')));

// The hash of every input that can change an outcome, by name. The same inputs give the same record.
function inputsOf(context) {
  const { config, protocol, toolRoot } = context;
  const inputs = {};
  const add = (name, value) => { inputs[name] = sha256(value); };
  const file = (name, where) => { try { add(name, readFileSync(where)); } catch { inputs[name] = 'missing'; } };
  for (const name of TOOL_FILES) file(`tool:${name}`, path.join(toolRoot, name));
  for (const id of Object.keys(protocol.panel)) file(`manifest:${id}`, path.join(config.cellsRoot, 'manifests', `${id}.json`));
  // K files, ledgers, block texts, role texts, validators, inventory, argv and settings files, deny and writable lists, the probe plans.
  for (const row of walkTree(path.join(config.cellsRoot, 'prepared'))) {
    if (row.type !== 'dir') inputs[`prepared:${row.path}`] = row.type === 'file' ? row.sha256 : sha256(`link:${row.target}`);
  }
  file('prices', config.prices);
  add('caps', JSON.stringify(config.caps));
  add('models', JSON.stringify([config.clients, protocol.effort]));
  add('thresholds', JSON.stringify([config.probe, protocol]));
  add('grading', JSON.stringify(config.grading ?? null));
  add('changes', JSON.stringify(config.changes));
  // The archives that grading takes its historical reports from.
  for (const id of Object.keys(protocol.panel)) {
    const archive = config.grading?.history?.[id]?.archive;
    if (archive !== undefined) file(`history:${id}`, archive);
  }
  for (const client of CLIENTS) {
    add(`client:${client}`, clientVersion(context, client));
    const probes = probeFiles(config, client);
    if (probes.length === 0) inputs[`probe:${client}`] = 'missing';
    else file(`probe:${client}`, probes.at(-1));
  }
  try { add('tag-map', keyBytes(config)); } catch { inputs['tag-map'] = 'missing'; }
  return inputs;
}

const freezeFolder = config => path.join(config.records, 'freeze');

function freeze(context) {
  const { config, protocol } = context;
  requireD120(context);
  if (CLIENTS.some(client => probeFiles(config, client).length === 0)) refuse(STATUS.refused, 'freeze: a client has no probe record');
  for (const id of Object.keys(protocol.panel)) if (exportProblems(config, id).length > 0) refuse(STATUS.refused, `freeze: the export of ${id} differs from its restore manifest`);
  const inputs = inputsOf(context);
  const missing = Object.keys(inputs).filter(name => inputs[name] === 'missing');
  if (missing.length > 0) refuse(STATUS.refused, `freeze: missing: ${missing.join(', ')}`);
  const text = json({ format: 'acoder-replay-execution/1', protocol: protocolSha(config.repository), inputs });
  const file = path.join(freezeFolder(config), `execution-record-${sha256(text)}.json`);
  if (!existsSync(file)) writeNew(file, text);
  return { code: STATUS.ok, stdout: `freeze: execution record sha256 ${sha256(text)}\n` };
}

// D-121 at HEAD names the sha256 of the protocol file and of an execution record, and every input of that record hashes as recorded.
export function requireBinding(context) {
  const { config } = context;
  requireD120(context);
  const entry = decision(config.repository, 121);
  if (entry === null) refuse(STATUS.refused, 'binding: D-121 is not at HEAD');
  if (!names(entry, protocolSha(config.repository))) refuse(STATUS.refused, 'binding: D-121 does not name the sha256 of the protocol file');
  const folder = freezeFolder(config);
  const found = (existsSync(folder) ? readdirSync(folder) : []).map(name => path.join(folder, name)).find(file => names(entry, fileSha(file)));
  if (found === undefined) refuse(STATUS.refused, 'binding: D-121 names no execution record of this run');
  const recorded = readJson(found, 'the execution record').inputs;
  const current = inputsOf(context);
  const changed = [...new Set([...Object.keys(recorded), ...Object.keys(current)])].filter(name => recorded[name] !== current[name]);
  if (changed.length > 0) refuse(STATUS.refused, `binding: changed: ${changed.slice(0, 8).join(', ')}`);
  return fileSha(found);
}

// ---- Cells and attempts (section 3) -------------------------------------------------------------------------------------------

// An attempt that was opened and has no record counts: what it did is not known.
export function attemptRecords(config) {
  const root = path.join(config.records, 'attempts');
  if (!existsSync(root)) return [];
  return readdirSync(root).sort().flatMap(tag => readdirSync(path.join(root, tag)).filter(name => /^attempt-\d+\.open\.json$/.test(name))
    .sort((a, b) => Number(/\d+/.exec(a)[0]) - Number(/\d+/.exec(b)[0])).map(name => {
      const final = path.join(root, tag, name.replace('.open', ''));
      return existsSync(final) ? readJson(final, 'an attempt record')
        : { ...readJson(path.join(root, tag, name), 'an attempt record'), class: 'incomplete', counted: true, cause: 'tool-failure', open: true };
    }));
}

const eventsFolder = config => path.join(config.records, 'events');
const eventRecords = config => (existsSync(eventsFolder(config)) ? readdirSync(eventsFolder(config)).sort().map(name => readJson(path.join(eventsFolder(config), name), 'an event record')) : []);
// Why a cell was not started at a run of its batch.
function writeEvent(config, { change, trial, arm }, cause) {
  const number = String(eventRecords(config).length + 1).padStart(5, '0');
  writeNew(path.join(eventsFolder(config), `${number}.json`), json({ change, trial, arm, cause, at: new Date().toISOString() }));
}

const sameCell = (a, b) => a.change === b.change && a.trial === b.trial && a.arm === b.arm;
// No further attempt: two counted ones, one that a usage limit did not stop, or zero calls a third time.
const isFinal = (protocol, attempts) => {
  const counted = attempts.filter(attempt => attempt.counted);
  // Any record after the attempt that a usage limit stopped is the one retry: it closes the cell.
  if (counted[0]?.cause === 'usage-limit' && attempts.at(-1) !== counted[0]) return true;
  if (counted.length > 0) return counted.length > 1 || counted[0].cause !== 'usage-limit';
  return attempts.length > protocol.zeroCallRestarts;
};

// Every planned cell with its own state and, for a union arm, the state of the union with B.
export function cellRows(config, protocol) {
  const attempts = attemptRecords(config);
  const events = eventRecords(config);
  const probes = probeRecords(config);
  const rows = protocol.blocks.flatMap(([change, trial]) => protocol.armOrder.map(arm => {
    const cell = { change, trial, arm };
    const mine = attempts.filter(attempt => sameCell(attempt, cell));
    const counted = mine.filter(attempt => attempt.counted).at(-1);
    let cause;
    if (probes[protocol.arms[arm].client]?.passed === false) cause = 'control-unverified';
    else if (counted !== undefined) cause = counted.cause;
    else if (mine.length > protocol.zeroCallRestarts) cause = 'tool-failure';
    else cause = events.findLast(event => sameCell(event, cell))?.cause ?? 'not-started';
    return { ...cell, attempts: mine, own: cause, cause };
  }));
  for (const row of rows) {
    if (protocol.unionArms.includes(row.arm) && row.own === null && rows.find(other => sameCell(other, { ...row, arm: 'B' })).own !== null) row.cause = 'dependent-B';
  }
  return rows;
}
const stateText = cause => (cause === null ? 'COMPLETE' : `INCOMPLETE (${cause})`);

const USAGE_LIMIT = /usage limit|session limit|weekly limit|rate.?limit|hit your limit|limit (?:reached|will reset)|quota|\b429\b/i;
const PROVIDER_FILTER = /content.?(?:filter|policy)|usage polic|flagged|policy violation|cyber.?security|safety (?:filter|system|check)|\brefusal\b/i;
// What the client's own error records say stopped it. The reply text of a session that ended well is not read.
export function providerErrors(client, stdout, exit) {
  let texts = [];
  if (client === 'codex') {
    if (exit !== 0) texts = parsed(linesOf(stdout)).map(value => (value.type === 'error' ? value.message : value.type === 'turn.failed' ? value.error?.message : ''));
  } else {
    const result = resultOf(stdout);
    if (result?.is_error === true && result.subtype !== 'error_max_budget_usd') texts = [result.result, result.subtype, result.api_error_status];
    if (result?.stop_reason === 'refusal') texts.push('refusal');
  }
  const text = texts.join('\n');
  return { usageLimit: USAGE_LIMIT.test(text), providerFilter: PROVIDER_FILTER.test(text) };
}

// Items 1 to 3 of a complete cell from the two report files of a folder: the same rule for every arm.
export function reportFacts(folder, { tag, tip, base, tipPath, basePath }) {
  const readRegular = name => {
    const file = path.join(folder, name);
    try {
      const info = lstatSync(file);
      return info.isFile() ? { text: readFileSync(file, 'utf8'), mtime: info.mtimeMs } : null;
    } catch { return null; }
  };
  const md = readRegular(`report-${tag}.md`);
  const data = readRegular(`report-${tag}.json`);
  const report = data === null ? null : asObject(data.text);
  const exported = (role, where, sha) => {
    const entries = Array.isArray(report?.reviewed_exports) ? report.reviewed_exports.filter(entry => entry?.role === role) : [];
    return entries.length === 1 && typeof entries[0].path === 'string' && path.resolve(entries[0].path) === where && entries[0].sha === sha;
  };
  return {
    files: md !== null && data !== null,
    marker: md !== null && md.text.split('\n').map(line => line.replace(/\r$/, '')).filter(line => line.trim() !== '').at(-1) === `END OF REPORT ${tag} 0`,
    parses: report !== null,
    status: report === null ? null : ['complete', 'incomplete', 'blocked'].includes(report.status) ? report.status : 'other',
    identity: report !== null && report.session === tag && report.reviewed_commit === tip && exported('tip', tipPath, tip) && exported('base', basePath, base),
    times: [md?.mtime, data?.mtime].filter(value => value !== undefined),
  };
}

// The first cause that applies, in the order of section 3; null is a complete cell.
export function causeOf(facts) {
  const { report } = facts;
  if (facts.exportChanged) return 'export-changed';
  // A session with no model call has nothing that the isolation checks could have read.
  if (facts.class !== 'zero' && (facts.breaches.length > 0 || facts.isolation.length > 0) && (facts.calls > 0 || facts.exit === 0)) return 'isolation-breach';
  if (facts.wrongModel) return 'wrong-model';
  if (facts.providerFilter) return 'provider-filter';
  if (facts.usageLimit) return 'usage-limit';
  if (facts.capStop) return 'cap';
  if (facts.class === 'zero' || facts.exit !== 0 || facts.stopped !== null || facts.isolation.length > 0) return 'tool-failure';
  if (facts.checkpoint === false) return 'no-checkpoint';
  if (!report.files || !report.marker) return 'no-report';
  if (report.parses && report.status !== 'complete') return 'status-not-complete';
  if (!report.parses || !report.identity || !report.inWindow || report.validatorExit !== 0) return 'invalid-report';
  return null;
}

// The part-2 file: the text of the protocol with its four slots, the attack list last so that nothing in it is read as a slot.
export function part2Text(protocol, tag, notesSha, recordSha, block) {
  const [head, tail] = protocol.part2.split('<the block that block N replaced, byte for byte>');
  const hashes = [notesSha, recordSha];
  return `${head.replaceAll('<tag>', tag).replace(/<64 hex>/g, () => hashes.shift())}${block}${tail}\n`;
}

// ---- run: one cell ------------------------------------------------------------------------------------------------------------

// A client configuration or instruction file in a cell or above it up to the cells root.
function instructionFiles(config, paths) {
  const found = [...walkTree(paths.cell).map(row => path.basename(row.path)), ...readdirSync(path.dirname(paths.cell)), ...readdirSync(config.cellsRoot)];
  return found.some(name => CONFIG_NAMES.includes(name));
}

// The checks of a fresh cell before its session: no instruction or configuration file of a client, the start line and settings as
// prepared, and for arm C and arm F the withheld-list check over exactly the inputs that passed at prepare.
function preflight(context, tags, cell) {
  const { config, protocol } = context;
  const paths = cellPaths(config, cell.tag);
  if (instructionFiles(config, paths)) return false;
  const built = sessionLines(config, protocol, tags, cell);
  if (json(built.session) !== readFileSync(path.join(paths.prepared, 'session.json'), 'utf8')) return false;
  if (built.settings !== null && json(built.settings) !== readFileSync(path.join(paths.prepared, 'settings.json'), 'utf8')) return false;
  if (cell.arm !== 'C' && cell.arm !== 'F') return true;
  const scan = scanCell(context, cell, paths.cell);
  return scan.found.length === 0 && JSON.stringify(scan.inventory) === JSON.stringify(readJson(path.join(config.cellsRoot, 'prepared', 'inventory.json'), 'the inventory')[cell.tag]);
}

const regular = file => { try { return lstatSync(file).isFile(); } catch { return false; } };
const present = file => { try { lstatSync(file); return true; } catch { return false; } };

// Every input of the inventory that was checked for the attack list still has its bytes.
function inputsUnchanged(context, cell) {
  const { config } = context;
  const paths = cellPaths(config, cell.tag);
  return readJson(path.join(config.cellsRoot, 'prepared', 'inventory.json'), 'the inventory')[cell.tag].every(({ path: name, sha256: hash }) => {
    const file = name === 'prompt' ? path.join(paths.prepared, 'prompt.txt') : path.join(config.cellsRoot, name);
    try { return sha256(lstatSync(file).isSymbolicLink() ? readlinkSync(file) : readFileSync(file, 'utf8')) === hash; } catch { return false; }
  });
}

// The six conditions of section 2a, in their order. It writes nothing.
function checkpoint(context, cell, first, judged) {
  const { config, protocol } = context;
  const paths = cellPaths(config, cell.tag);
  const lastMessage = path.join(paths.out, 'last-1.txt');
  let notes = null;
  if (regular(paths.notes) && lstatSync(paths.notes).size <= protocol.notesLimit) notes = readFileSync(paths.notes, 'utf8');
  const lines = (notes ?? '').split('\n');
  while (lines.length > 0 && lines.at(-1).trim() === '') lines.pop();
  return {
    notes,
    results: {
      exit: first.exit === 0 && first.stopped === null && first.sessionId !== null && regular(lastMessage) && readFileSync(lastMessage, 'utf8').replace(/\n$/, '') === `CHECKPOINT ${cell.tag}`,
      notes: lines[0] === `EXPLORATION NOTES ${cell.tag}` && lines.at(-1) === `END OF NOTES ${cell.tag}` && lines.slice(1, -1).some(line => line.trim() !== ''),
      noReport: !present(paths.reportMd) && !present(paths.reportJson),
      record: judged.isolation.length === 0 && !judged.wrongModel && judged.effortVerified && judged.breaches.length === 0 && exportProblems(config, cell.change).length === 0,
      inputs: inputsUnchanged(context, cell) && !present(paths.part2),
      room: startGate(context, { model: config.clients[protocol.arms[cell.arm].client].model, cap: config.caps.c2, kind: 'review' }).ok,
    },
  };
}

// The effective controls and the scan of one invocation.
function judgeRun(context, session, client, ran, from, canaries, outputs) {
  const own = linesOf(ran.record).slice(from).join('\n');
  const contexts = client === 'codex' ? codexRecord(linesOf(ran.record), from).contexts : [];
  const controls = client === 'codex'
    ? codexControls(contexts, { denied: session.denied, writable: session.writable, repository: context.config.repository, model: session.model, effort: session.effort })
    : claudeControls(ran.stdout, ran.record, { model: session.model, effort: session.effort });
  const records = client === 'codex' ? contexts : parsed(linesOf(own)).map(value => ({ model: value.message?.model, effort: value.effort }));
  const read = key => [...new Set(records.map(value => value[key]).filter(value => typeof value === 'string' && value !== '<synthetic>'))];
  return {
    ...controls, ...scanRecord({ calls: toolCalls(client, own), denied: session.denied, canaries, texts: [ran.stdout, ran.record, ...outputs] }),
    models: read('model'), efforts: read('effort'),
  };
}

const textsIn = folder => walkTree(folder).filter(row => row.type === 'file').map(row => readFileSync(path.join(folder, row.path), 'utf8'));

// The thread is resumed only when what is about to be used equals what the frozen template and the verified part-1 record give.
function resume(context, tags, cell, session, first, notesSha, recordSha) {
  const { config, protocol } = context;
  const paths = cellPaths(config, cell.tag);
  const line = (template, threadId) => {
    const payload = template.payload.replace('{part2}', () => paths.part2);
    return { payload, argv: template.argv.map(arg => (arg === '{session}' ? threadId : arg === '{prompt}' ? payload : arg)) };
  };
  writeNew(paths.part2, part2Text(protocol, cell.tag, notesSha, recordSha, readFileSync(path.join(paths.prepared, 'block.txt'), 'utf8')));
  const used = line(session.resume, first.sessionId);
  const actual = { argv: used.argv, cwd: session.resume.cwd, continuation: readFileSync(paths.part2, 'utf8'), threadId: first.sessionId };
  context.deps.beforeResume?.(actual);
  const threadId = threadOf(first.stdout);
  const expected = {
    argv: line(sessionLines(config, protocol, tags, cell).session.resume, threadId).argv, cwd: paths.cell,
    continuation: part2Text(protocol, cell.tag, notesSha, recordSha, ticketFor(context, cell).block.join('\n')), threadId,
  };
  return bindingHolds(context, recordSha) && JSON.stringify(actual) === JSON.stringify(expected) ? { ...actual, payload: used.payload } : null;
}

const bindingHolds = (context, recordSha) => {
  try { return requireBinding(context) === recordSha; } catch (error) {
    if (error instanceof Refusal) return false;
    throw error;
  }
};

// Copies the outputs of an attempt to the mailbox records, with a hash check of each copy, and moves them to the vault.
function seal(config, cell, number, folder) {
  const paths = cellPaths(config, cell.tag);
  unlock(paths.cell);
  const copies = {};
  for (const [name, source] of [['work', paths.work], ['out', paths.out]]) {
    for (const row of walkTree(source).filter(entry => entry.type === 'file')) {
      const target = path.join(folder, name, row.path);
      mkdirSync(path.dirname(target), { recursive: true });
      copyFileSync(path.join(source, row.path), target);
      if (fileSha(target) !== row.sha256) refuse(STATUS.internal, 'a copy of an output does not verify');
      copies[`${name}/${row.path}`] = row.sha256;
    }
  }
  return {
    copies,
    move: () => sealed(path.join(config.cellsRoot, 'vault'), vault => {
      const target = path.join(vault, cell.tag, `attempt-${number}`);
      mkdirSync(target, { recursive: true });
      renameSync(paths.cell, path.join(target, 'cell'));
      renameSync(paths.out, path.join(target, 'out'));
    }),
  };
}

// One attempt: one start (for arm C, its two turns), its records and its sealed outputs.
async function runAttempt(context, { tags, cell, number, recordSha, repeatAfterLimit }) {
  const { config, protocol } = context;
  const spec = protocol.arms[cell.arm];
  const paths = cellPaths(config, cell.tag);
  const session = readJson(path.join(paths.prepared, 'session.json'), 'the session file');
  const folder = path.join(config.records, 'attempts', cell.tag, `attempt-${number}`);
  const head = { change: cell.change, trial: cell.trial, arm: cell.arm, tag: cell.tag, attempt: number };
  const startedAt = new Date().toISOString();
  writeNew(`${folder}.open.json`, json({ ...head, startedAt }));
  mkdirSync(paths.out, { recursive: true });
  const canaries = readCanaries(config);
  const common = { kind: 'review', tag: cell.tag, attempt: number, client: spec.client, model: session.model, tmp: paths.tmp, folder };
  const outputs = () => [...textsIn(paths.work), ...textsIn(paths.out)];
  const first = await invoke(context, {
    ...common, part: 1, argv: session.argv, prompt: readFileSync(path.join(paths.prepared, 'prompt.txt'), 'utf8'), cwd: session.cwd,
    cap: config.caps[spec.cap], sessionId: spec.client === 'claude' ? randomUUID() : null,
  });
  const runs = [first];
  // What a session left without permission bits is opened before it is read.
  unlock(paths.cell);
  const judged = [judgeRun(context, session, spec.client, first, 0, canaries, outputs())];
  let passed = null;
  let notesSha = null;
  if (cell.arm === 'C') {
    const { results, notes } = checkpoint(context, cell, first, judged[0]);
    passed = Object.values(results).every(Boolean);
    let attested = null;
    if (notes !== null) {
      notesSha = sha256(notes);
      writeNew(path.join(folder, 'notes.md'), notes);
      sealed(path.join(config.cellsRoot, 'vault'), vault => writeNew(path.join(vault, cell.tag, `attempt-${number}`, 'notes.md'), notes));
    }
    let resumed = null;
    if (passed) {
      resumed = resume(context, tags, cell, session, first, notesSha, recordSha);
      passed = resumed !== null;
      if (passed) attested = fileSha(paths.part2);
    }
    writeNew(path.join(folder, `checkpoint-${cell.tag}.json`), json({
      tag: cell.tag, sessionId: first.sessionId, notes: notes === null ? null : { sha256: notesSha, bytes: Buffer.byteLength(notes), lines: notes.split('\n').length },
      at: new Date().toISOString(), results, resumed: passed, part2Sha256: attested, recordSha256: recordSha,
    }));
    if (resumed !== null) {
      const from = linesOf(first.record).length;
      const second = await invoke(context, {
        ...common, part: 2, argv: resumed.argv.map(arg => (arg === resumed.payload ? '{prompt}' : arg)), prompt: resumed.payload, cwd: resumed.cwd,
        cap: config.caps.c2, sessionId: resumed.threadId, from,
      });
      runs.push(second);
      unlock(paths.cell);
      judged.push(judgeRun(context, session, spec.client, second, from, canaries, outputs()));
    }
  }

  unlock(paths.cell);
  const exportChanged = exportProblems(config, cell.change).length > 0;
  const last = runs.at(-1);
  const tipPath = path.join(config.cellsRoot, 'exports', cell.change, 'tip');
  const basePath = path.join(config.cellsRoot, 'exports', cell.change, 'base');
  const expected = { tag: cell.tag, ...protocol.panel[cell.change], tipPath, basePath };
  const report = reportFacts(paths.work, expected);
  const endedAt = new Date().toISOString();
  // A second of slack for the clock of the file system.
  report.inWindow = report.times.every(time => time >= Date.parse(startedAt) - 1000 && time <= Date.parse(endedAt) + 1000);
  report.validatorExit = null;
  if (report.files && report.parses) {
    const master = path.join(paths.prepared, 'cell', 'tools');
    const ran = spawnSync(process.execPath, [path.join(master, 'report-check.mjs'), '--report', paths.reportJson, '--tag', cell.tag, '--role', path.join(master, 'role.md')], {
      cwd: master, env: { PATH: context.env.PATH }, stdio: 'ignore', timeout: 60000,
    });
    report.validatorExit = ran.status ?? 1;
  }
  const classes = runs.map(ran => ran.class);
  const errors = runs.map(ran => providerErrors(spec.client, ran.stdout, ran.exit));
  const facts = {
    class: classes.every(value => value === 'zero') ? 'zero' : classes.includes('incomplete') ? 'incomplete' : 'usable',
    exit: last.exit, stopped: runs.find(ran => ran.stopped !== null)?.stopped ?? null, calls: runs.reduce((sum, ran) => sum + ran.calls, 0), exportChanged,
    isolation: [...new Set(judged.flatMap(entry => entry.isolation))], breaches: [...new Set(judged.flatMap(entry => entry.breaches))],
    wrongModel: judged.some(entry => entry.wrongModel), providerFilter: errors.some(entry => entry.providerFilter), usageLimit: errors.some(entry => entry.usageLimit),
    capStop: runs.some(ran => ran.stopped === 'cap' || (spec.client === 'claude' && resultOf(ran.stdout)?.subtype === 'error_max_budget_usd')),
    checkpoint: passed, report,
  };
  const cause = causeOf(facts);
  const notesChanged = notesSha !== null && !(regular(paths.notes) && fileSha(paths.notes) === notesSha);
  const sealedOutputs = seal(config, cell, number, folder);
  const sum = key => runs.reduce((total, ran) => total + (ran.usage[key] ?? 0), 0);
  const record = {
    ...head, client: spec.client, toolVersion: clientVersion(context, spec.client), sessionId: first.sessionId,
    argv: sessionRecords(config).filter(entry => entry.start.tag === cell.tag && entry.start.attempt === number).map(entry => entry.start.argv),
    asked: { model: session.model, effort: session.effort }, readBack: { models: [...new Set(judged.flatMap(entry => entry.models))], efforts: [...new Set(judged.flatMap(entry => entry.efforts))] },
    effortReadBack: judged.every(entry => entry.effortVerified) ? 'read' : 'unverified',
    tokens: { input: sum('input'), cached: sum('cached'), cacheWrite: sum('cacheWrite'), output: sum('output') }, calls: facts.calls, startedAt, endedAt, exit: facts.exit,
    capPico: toPico(config.caps[spec.cap]) + (runs.length > 1 ? toPico(config.caps.c2) : 0), spendPico: runs.reduce((total, ran) => total + ran.charge, 0), settled: runs.every(ran => ran.settled),
    class: facts.class, counted: repeatAfterLimit || facts.class !== 'zero', cause, facts, validatorExit: report.validatorExit,
    deniedRequests: judged.reduce((total, entry) => total + entry.deniedRequests, 0), notesChanged, copies: { ...sealedOutputs.copies, ...Object.assign({}, ...runs.map(ran => ran.copies)) }, recordSha256: recordSha,
  };
  writeNew(`${folder}.json`, json(record));
  sealedOutputs.move();
  return { ...record, interrupted: facts.stopped === 'interrupted' };
}

// ---- run: one batch -----------------------------------------------------------------------------------------------------------

async function runBatch(context, batch) {
  const { config, protocol } = context;
  requireBinding(context);
  const bytes = keyBytes(config);
  const map = JSON.parse(bytes);
  sealed(path.join(config.records, 'key'), folder => { if (!existsSync(path.join(folder, 'map.json'))) writeFileSync(path.join(folder, 'map.json'), bytes, { flag: 'wx' }); });
  const tags = Object.keys(map);
  const events = eventRecords(config);
  const open = cellRows(config, protocol).filter(row => protocol.blocks.slice(0, batch - 1).some(([change, trial]) => row.change === change && row.trial === trial)
    && !isFinal(protocol, row.attempts) && !['ceiling', 'control-unverified'].includes(events.findLast(event => sameCell(event, row))?.cause));
  if (open.length > 0) refuse(STATUS.refused, `run: an earlier batch is open (${open[0].change} t${open[0].trial}); the order is fixed`);
  const [change, trial] = protocol.blocks[batch - 1];
  const probes = probeRecords(config);
  let stopped = false;
  for (const arm of protocol.armOrder) {
    const tag = tags.find(name => sameCell(map[name], { change, trial, arm }));
    const cell = { tag, change, trial, arm };
    const spec = protocol.arms[arm];
    for (;;) {
      const mine = attemptRecords(config).filter(attempt => attempt.tag === tag);
      if (isFinal(protocol, mine)) break;
      let cause = null;
      if (probes[spec.client]?.passed !== true) cause = 'control-unverified';
      else if (stopped) cause = 'not-started';
      else if (exportProblems(config, change).length > 0) cause = 'export-changed';
      if (cause === null) {
        const recordSha = requireBinding(context);
        const paths = cellPaths(config, tag);
        freshCell(paths);
        context.deps.beforeStart?.(cell, paths.cell);
        if (!preflight(context, tags, cell)) {
          cause = 'control-unverified';
          stopped = true;
        } else if (!startGate(context, { model: config.clients[spec.client].model, cap: config.caps[spec.cap], kind: 'review' }).ok) cause = 'ceiling';
        else {
          // The one attempt after a usage limit is the counted one, whatever it gives.
          const repeatAfterLimit = mine.some(earlier => earlier.counted && earlier.cause === 'usage-limit');
          const attempt = await runAttempt(context, { tags, cell, number: mine.length + 1, recordSha, repeatAfterLimit });
          // A usage limit, a breach or a signal to this tool stops the batch.
          if (attempt.interrupted || ['usage-limit', 'isolation-breach'].includes(attempt.cause)) stopped = true;
          if (stopped || attempt.class !== 'zero') break;
          continue;
        }
      }
      writeEvent(config, cell, cause);
      break;
    }
  }
  const rows = cellRows(config, protocol).filter(row => row.change === change && row.trial === trial);
  return { code: STATUS.ok, stdout: rows.map(row => `${change} t${trial} ${row.arm}: ${stateText(row.cause)}\n`).join('') };
}

async function run(context) {
  const { batch } = context.options;
  if (batch === '0') return runProbe(context);
  if (!/^[1-9]$/.test(batch ?? '') || Number(batch) > context.protocol.blocks.length) return refuse(STATUS.usage, `run needs --batch 0 to ${context.protocol.blocks.length}`);
  return runBatch(context, Number(batch));
}

// ---- table, check and commands: from the records alone ------------------------------------------------------------------------

const PUBLIC_COLUMNS = ['change', 'trial', 'arm', 'state', 'review alone', 'attempts', 'asked effort', 'read back', 'input', 'cached', 'cache write', 'output', 'calls', 'minutes', 'denied requests'];
const tableRow = cells => `| ${cells.join(' | ')} |\n`;

// The public fields of a row come from fixed words and numbers only: no tag, id, path or amount.
function publicCells(protocol, row) {
  const total = read => row.attempts.reduce((sum, attempt) => sum + (read(attempt) ?? 0), 0);
  const efforts = row.attempts.flatMap(attempt => (attempt.effortReadBack === 'read' && attempt.readBack.efforts.length > 0 ? attempt.readBack.efforts : ['unverified']));
  const minutes = total(attempt => (attempt.endedAt ? Date.parse(attempt.endedAt) - Date.parse(attempt.startedAt) : 0)) / 60000;
  return [
    row.change, row.trial, row.arm, stateText(row.cause), stateText(row.own), row.attempts.length, protocol.effort,
    [...new Set(efforts.map(value => (/^[a-z]+$/.test(value) ? value : 'unverified')))].join(', ') || '-',
    total(attempt => attempt.tokens?.input), total(attempt => attempt.tokens?.cached), total(attempt => attempt.tokens?.cacheWrite), total(attempt => attempt.tokens?.output),
    total(attempt => attempt.calls), minutes.toFixed(1), total(attempt => attempt.deniedRequests),
  ];
}

function table(context) {
  const { config, protocol, options } = context;
  const rows = cellRows(config, protocol);
  // A record is text that was written to a file: only a fixed code of it is published.
  const fixed = [null, 'dependent-B', ...protocol.causes];
  if (options.public && rows.some(row => !fixed.includes(row.cause))) refuse(STATUS.input, 'table: a record holds a cause that is not one of the fixed codes');
  const columns = options.public ? PUBLIC_COLUMNS : [...PUBLIC_COLUMNS, 'tag', 'spend USD', 'attempt causes'];
  let out = tableRow(columns) + tableRow(columns.map(() => '---'));
  for (const row of rows) {
    const private_ = options.public ? [] : [
      row.attempts[0]?.tag ?? '-', usdOf(row.attempts.reduce((sum, attempt) => sum + (attempt.spendPico ?? 0), 0)),
      row.attempts.map(attempt => `${attempt.attempt}: ${attempt.cause ?? 'complete'}${attempt.counted ? '' : ' (not counted)'}`).join('; ') || '-',
    ];
    out += tableRow([...publicCells(protocol, row), ...private_]);
  }
  // A report that the text's own validator accepts and the common rule refuses is counted and named.
  const split = rows.filter(row => row.attempts.some(attempt => attempt.counted && attempt.validatorExit === 0
    && !(attempt.facts.report.files && attempt.facts.report.marker && attempt.facts.report.status === 'complete' && attempt.facts.report.identity && attempt.facts.report.inWindow)));
  out += `\nReports accepted by its validator and refused by the common rule: ${split.length}${split.length > 0 ? ` (${split.map(row => `${row.change} t${row.trial} ${row.arm}`).join(', ')})` : ''}\n`;
  if (!options.public) {
    const state = budgetState(sessionRecords(config));
    out += `Spend so far, probe and grading included: ${usdOf(state.spend)} USD, of it unsettled: ${usdOf(state.unsettled)} USD\n`;
  }
  return { code: STATUS.ok, stdout: out };
}

const REPORT_FIELDS = ['files', 'marker', 'parses', 'status', 'identity'];

function check(context) {
  const { config, protocol } = context;
  const problems = [];
  const sessions = sessionRecords(config);
  for (const session of sessions) if (session.end === null) problems.push(`session ${session.id} has no end record`);
  const folder = freezeFolder(config);
  const frozen = new Set(existsSync(folder) ? readdirSync(folder).map(name => fileSha(path.join(folder, name))) : []);
  const attempts = attemptRecords(config);
  for (const attempt of attempts) {
    const name = `${attempt.tag} attempt ${attempt.attempt}`;
    const problem = text => problems.push(`${name}: ${text}`);
    if (attempt.open) { problem('opened and never recorded'); continue; }
    const own = path.join(config.records, 'attempts', attempt.tag, `attempt-${attempt.attempt}`);
    const verified = Object.entries(attempt.copies).every(([file, hash]) => regular(path.join(own, file)) && fileSha(path.join(own, file)) === hash);
    if (!verified) problem('a copy does not verify');
    if (!frozen.has(attempt.recordSha256)) problem('it names no stored execution record');
    if (causeOf(attempt.facts) !== attempt.cause) problem('the cause differs');
    const exportsFolder = path.join(config.cellsRoot, 'exports', attempt.change);
    const report = reportFacts(path.join(own, 'work'), { tag: attempt.tag, ...protocol.panel[attempt.change], tipPath: path.join(exportsFolder, 'tip'), basePath: path.join(exportsFolder, 'base') });
    if (REPORT_FIELDS.some(field => report[field] !== attempt.facts.report[field])) problem('the report facts differ');
    // The class of each invocation again from the copy of its record; the prices play no part in it.
    const classes = sessions.filter(session => session.start.tag === attempt.tag && session.start.attempt === attempt.attempt && session.end !== null).map(session => {
      const read = file => { try { return readFileSync(path.join(own, file), 'utf8'); } catch { return ''; } };
      return classify({
        client: attempt.client, prices: { models: {} }, model: attempt.asked.model, exit: session.end.exit, signal: session.end.signal, stopped: session.end.stopped,
        stdout: read(`${session.start.part}-stdout.jsonl`), record: read(`${session.start.part}-record.jsonl`), from: session.end.from,
      }).class;
    });
    const combined = classes.length > 0 && classes.every(value => value === 'zero') ? 'zero' : classes.includes('incomplete') || classes.length === 0 ? 'incomplete' : 'usable';
    if (combined !== attempt.class) problem('the class differs');
  }
  if (problems.length === 0) return { code: STATUS.ok, stdout: `check: ${attempts.length} attempts, no problem\n` };
  return { code: STATUS.problems, stdout: problems.map(text => `check: ${text}\n`).join('') };
}

function commands(context) {
  const { config, protocol, options, toolRoot } = context;
  const batch = options.batch;
  if (!/^\d$/.test(batch ?? '') || Number(batch) > protocol.blocks.length) refuse(STATUS.usage, `commands needs --batch 0 to ${protocol.blocks.length}`);
  const usd = value => value.toFixed(4);
  const list = batch === '0'
    ? [['codex probe', [config.caps.probeCodex, config.caps.probeCodex]], ['claude probe', [config.caps.probeClaude, config.caps.probeClaude]]]
    : protocol.armOrder.map(arm => [arm, [config.caps[protocol.arms[arm].cap], ...(arm === 'C' ? [config.caps.c2] : [])]]);
  const all = list.reduce((sum, [, caps]) => sum + caps.reduce((part, cap) => part + cap, 0), 0);
  const state = budgetState(sessionRecords(config));
  const left = Math.max(0, protocol.gradingSessions - state.grading);
  return {
    code: STATUS.ok,
    stdout: [
      `node ${path.join(toolRoot, 'scripts/review-replay.mjs')} run --batch ${batch} --config ${config.file}`,
      `reservations: ${list.map(([name, caps]) => `${name} ${caps.map(usd).join(' + ')}`).join(', ')}; all ${usd(all)} USD`,
      `spend so far: ${usdOf(state.spend)} USD, of it unsettled: ${usdOf(state.unsettled)} USD (${state.unbounded} without a bound)`,
      `ceiling: ${protocol.ceilingUsd} USD; grading caps not yet used: ${usd(left * config.caps.grading)} USD; overrun allowance used: ${state.overrun ? 'yes' : 'no'}`,
      '',
    ].join('\n'),
  };
}

// ---- The command line -------------------------------------------------------------------------------------------------------

const COMMANDS = {
  restore: { run: restore },
  prepare: { run: prepare },
  freeze: { run: freeze },
  run: { run, flags: ['--batch'] },
  commands: { run: commands, flags: ['--batch'] },
  check: { run: check },
  table: { run: table, flags: ['--public'] },
};

export async function main(argv, env = process.env, deps = {}) {
  try {
    const [name, ...rest] = argv;
    const command = Object.hasOwn(COMMANDS, name ?? '') ? COMMANDS[name] : null;
    if (command === null) return refuse(STATUS.usage, `usage: review-replay.mjs <${Object.keys(COMMANDS).join('|')}> --config <file>`);
    const options = {};
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === '--public' && command.flags?.includes('--public')) options.public = true;
      else if ((rest[i] === '--config' || command.flags?.includes(rest[i])) && rest[i + 1] !== undefined) options[rest[i].slice(2)] = rest[++i];
      else refuse(STATUS.usage, `${name}: an argument is not one of its options`);
    }
    if (options.config === undefined) refuse(STATUS.usage, `${name} needs --config <file>`);
    const context = {
      env, deps, options, config: loadConfig(path.resolve(options.config)), protocol: deps.protocol ?? PROTOCOL, toolRoot: deps.toolRoot ?? path.dirname(HERE),
    };
    return await command.run(context);
  } catch (error) {
    if (error instanceof Refusal) return { code: error.status, stdout: `review-replay: ${error.message}\n` };
    return { code: STATUS.internal, stdout: `review-replay: internal error (${error?.code ?? error?.name})\n` };
  }
}

if (process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const result = await main(process.argv.slice(2));
  process.stdout.write(result.stdout);
  process.exitCode = result.code;
}
