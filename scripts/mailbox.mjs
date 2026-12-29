#!/usr/bin/env node
// A standalone helper for the mailbox of a closed run (issue #76). Node built-ins only. It removes nothing of a mailbox and it
// never changes a mode. Links are never followed. What it does and refuses is in docs/ci.md, "Mailbox helper".
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';
import { createGunzip, createGzip } from 'node:zlib';

const HELP = `Usage: node scripts/mailbox.mjs [plan] --mailbox <absolute path>
       node scripts/mailbox.mjs pack --mailbox <absolute path> --confirm <name of the mailbox folder>
       node scripts/mailbox.mjs verify --mailbox <absolute path>
       node scripts/mailbox.mjs list --parent <absolute path>

  plan     (the default) files and bytes per class and per stage; writes nothing
  pack     writes archive/<name>.tar.gz and archive/<name>.manifest.json of the pack class, then verifies them
  verify   compares the archive, and the originals, with the manifest; writes nothing
  list     each mailbox below a folder: size, newest file date, open tickets, archive; writes nothing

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
      // A host that ignores letter case would take it for the kept folder itself, and it is not kept. Upper case comes first, so
      // that a long s or an st ligature, which such a host folds too, becomes a plain letter.
      if (rel === '' && type === 'dir' && !KEEP_TREES.includes(name) && KEEP_TREES.includes(name.toUpperCase().toLowerCase())) {
        problem(child, 'the name of a kept folder in another letter case');
      }
      const packed = entry.class === 'pack';
      // The restore command keeps neither bit, so what is restored would differ from the original. The sticky bit is restored.
      if (packed && (entry.mode & 0o6000) !== 0) problem(child, 'a set-user-ID or set-group-ID bit, which the restore would drop');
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
const isText = value => typeof value === 'string';
const isTextOrNull = value => value === null || isText(value);
// One entry of the index as the orchestrator writes it. A field that the shape does not name does not count.
const documented = entry => isText(entry?.tag) && isText(entry.role) && isText(entry.ticket) && entry.ticket !== '' && isText(entry.state)
  && Number.isInteger(entry.revision) && entry.revision >= 0 && isTextOrNull(entry.report) && isTextOrNull(entry.superseded_by)
  && isText(entry.reason);

// `veto` is null when no ticket is open, else why `pack` refuses. `readable` is false when the file tells nothing about the run.
export function ledgerState(mailbox) {
  const no = (veto, readable, entries = []) => ({ veto, readable, entries });
  let list;
  try { list = JSON.parse(readRegular(path.join(mailbox, 'orchestrator', 'tickets.json')).toString('utf8'))?.tickets; } catch {
    return no('the ledger cannot be read', false);
  }
  if (!Array.isArray(list) || !list.every(documented)) {
    return no('the ledger does not have the documented shape', false);
  }
  if (list.length === 0) return no('the ledger has no entry', false);
  const open = list.filter(entry => !CLOSED.includes(entry.state) && !answered(entry));
  if (open.length === 0) return no(null, true, list);
  return no(`open entries: ${open.map(entry => `${JSON.stringify(entry.tag)} (${entry.state})`).join(', ')}`, true, list);
}

// ---- The tar stream ----------------------------------------------------------------------------------------------
// ustar headers, with a pax record for a path or a link target over 100 bytes and for a size that the header cannot hold.

const BLOCK = 512;
const SIZE_LIMIT = 8 ** 11;
const FLAG_OF = { file: '0', link: '2', dir: '5', fifo: '6' };
const TYPE_OF = Object.fromEntries(Object.entries(FLAG_OF).map(([type, flag]) => [flag, type]));
const EMPTY_SHA256 = createHash('sha256').digest('hex');

const paddingOf = size => (BLOCK - (size % BLOCK)) % BLOCK;
// The sum of a header block, with the eight bytes of the sum itself counted as spaces.
const checksum = block => block.reduce((sum, byte, at) => sum + (at >= 148 && at < 156 ? 32 : byte), 0);

function headerBlock({ name, mode, size, mtime, flag, link }) {
  const block = Buffer.alloc(BLOCK);
  const put = (text, at, width) => Buffer.from(text, 'utf8').copy(block, at, 0, width);
  const octal = (value, at, width) => put(`${value.toString(8).padStart(width - 1, '0')}\0`, at, width);
  put(name, 0, 100);
  octal(mode, 100, 8);
  octal(0, 108, 8);
  octal(0, 116, 8);
  octal(size, 124, 12);
  octal(mtime, 136, 12);
  put(flag, 156, 1);
  put(link, 157, 100);
  put('ustar\u000000', 257, 8);
  put(`${checksum(block).toString(8).padStart(6, '0')}\0 `, 148, 8);
  return block;
}

// "<length> <key>=<value>\n", where the length counts the whole record, its own digits included.
function paxRecord(key, value) {
  const body = Buffer.byteLength(` ${key}=${value}\n`);
  let length = body;
  while (length !== body + String(length).length) length = body + String(length).length;
  return `${length} ${key}=${value}\n`;
}

export function memberHeader({ path: rel, type, size, mode, mtimeMs, link }) {
  const name = type === 'dir' ? `${rel}/` : rel;
  const large = size >= SIZE_LIMIT;
  const records = [
    Buffer.byteLength(name) > 100 ? paxRecord('path', name) : '',
    link !== null && Buffer.byteLength(link) > 100 ? paxRecord('linkpath', link) : '',
    large ? paxRecord('size', size) : '',
  ].join('');
  const mtime = Math.min(Math.max(Math.floor(mtimeMs / 1000), 0), SIZE_LIMIT - 1);
  const header = headerBlock({ name, mode, size: large ? 0 : size, mtime, flag: FLAG_OF[type], link: link ?? '' });
  if (records === '') return header;
  // Names are bytes as they stand: without this the system tar of macOS decomposes the accented letters of a long name.
  const data = Buffer.from(`${paxRecord('hdrcharset', 'BINARY')}${records}`);
  const extended = headerBlock({ name: 'PaxHeader', mode: 0o644, size: data.length, mtime, flag: 'x', link: '' });
  return Buffer.concat([extended, data, Buffer.alloc(paddingOf(data.length)), header]);
}

// What the manifest says about a member, before the content of a file is read. A named pipe is never opened.
const memberOf = ({ path: rel, type, size, mode, link }) => ({ path: rel, type, size, mode, sha256: type === 'fifo' ? EMPTY_SHA256 : null, link });

function* fileChunks(file) {
  const fd = openForRead(file);
  try {
    if (!fs.fstatSync(fd).isFile()) throw new Error(`${JSON.stringify(file)} is not a regular file`);
    for (;;) {
      const chunk = Buffer.allocUnsafe(1 << 20);
      const count = fs.readSync(fd, chunk);
      if (count === 0) return;
      yield chunk.subarray(0, count);
    }
  } finally {
    fs.closeSync(fd);
  }
}

function hashFile(file) {
  const hash = createHash('sha256');
  let size = 0;
  for (const chunk of fileChunks(file)) { size += chunk.length; hash.update(chunk); }
  return { size, sha256: hash.digest('hex') };
}

// The tar stream of the entries. `members` receives what was written; `hooks.member` runs before each entry.
function* tarStream(root, entries, members, hooks) {
  for (const entry of entries) {
    const file = path.join(root, entry.path);
    hooks.member?.({ ...entry, file });
    yield memberHeader(entry);
    const member = memberOf(entry);
    if (entry.type === 'file') {
      const hash = createHash('sha256');
      let total = 0;
      for (const chunk of fileChunks(file)) { total += chunk.length; hash.update(chunk); yield chunk; }
      if (total !== entry.size) refuse(`${JSON.stringify(entry.path)} changed while it was packed`);
      yield Buffer.alloc(paddingOf(total));
      member.sha256 = hash.digest('hex');
    }
    members.push(member);
  }
  yield Buffer.alloc(2 * BLOCK);
}

const field = (block, at, width) => block.toString('utf8', at, at + width).replace(/\0.*$/s, '');
const octalField = (block, at, width) => Number.parseInt(field(block, at, width).trim(), 8);

function paxValues(data) {
  const values = {};
  for (let at = 0; at < data.length;) {
    const space = data.indexOf(32, at);
    const length = Number(data.toString('utf8', at, space));
    if (!(length > 0)) throw new Error('a pax record that cannot be read');
    const record = data.toString('utf8', space + 1, at + length - 1);
    const equals = record.indexOf('=');
    values[record.slice(0, equals)] = record.slice(equals + 1);
    at += length;
  }
  return values;
}

// The members of a tar stream, read without extraction. `onMember` may return a function that receives the content of a file.
export async function readTar(source, onMember = () => undefined) {
  const chunks = source[Symbol.asyncIterator]();
  let held = Buffer.alloc(0);
  const more = async () => {
    const { value, done } = await chunks.next();
    if (!done) held = value;
    return !done;
  };
  const take = async (count, sink) => {
    for (let left = count; left > 0;) {
      if (held.length === 0 && !await more()) throw new Error('the tar stream ends early');
      const part = held.subarray(0, left);
      held = held.subarray(part.length);
      left -= part.length;
      sink?.(part);
    }
  };
  const read = async count => {
    const parts = [];
    await take(count, part => parts.push(part));
    return Buffer.concat(parts);
  };
  const members = [];
  let extended = {};
  for (;;) {
    const block = await read(BLOCK);
    if (block.every(byte => byte === 0)) break;
    if (checksum(block) !== octalField(block, 148, 8)) throw new Error('a header with a wrong checksum');
    const flag = field(block, 156, 1);
    if (flag === 'x') {
      const length = octalField(block, 124, 12);
      extended = paxValues(await read(length));
      await take(paddingOf(length));
      continue;
    }
    const type = TYPE_OF[flag];
    if (type === undefined) throw new Error('a member of a type that the helper does not write');
    const size = Number(extended.size ?? octalField(block, 124, 12));
    const name = extended.path ?? field(block, 0, 100);
    const member = memberOf({
      path: type === 'dir' ? name.replace(/\/$/, '') : name, type, size: type === 'file' ? size : 0, mode: octalField(block, 100, 8),
      link: type === 'link' ? extended.linkpath ?? field(block, 157, 100) : null,
    });
    extended = {};
    const sink = onMember(member);
    if (type === 'file') {
      const hash = createHash('sha256');
      await take(size, part => { hash.update(part); sink?.(part); });
      await take(paddingOf(size));
      member.sha256 = hash.digest('hex');
    }
    members.push(member);
  }
  do {
    if (held.some(byte => byte !== 0)) throw new Error('data after the end of the tar stream');
  } while (await more());
  return members;
}

// ---- Source commits of the export manifests ----------------------------------------------------------------------
// An export manifest is `<folder>/<name>.manifest.txt`, with the commits in its leading `#` lines, or `<folder>/manifest-<name>.json`
// with `source_commit`, where <folder> is a first-level folder of the mailbox.

const COMMIT = /(?<![0-9a-f])(?:[0-9a-f]{64}|[0-9a-f]{40})(?![0-9a-f])/g;
const WHOLE_COMMIT = /^(?:[0-9a-f]{64}|[0-9a-f]{40})$/;

function isExportManifest(rel, type) {
  const parts = rel.split('/');
  return type === 'file' && parts.length === 2 && (parts[1].endsWith('.manifest.txt') || /^manifest-.*\.json$/s.test(parts[1]));
}

function sourceCommits(rel, data) {
  const text = data.toString('utf8');
  if (rel.endsWith('.json')) {
    try {
      const commit = JSON.parse(text)?.source_commit;
      return typeof commit === 'string' && WHOLE_COMMIT.test(commit) ? [commit] : [];
    } catch { return []; }
  }
  const commits = [];
  for (const line of text.split('\n')) {
    if (!line.startsWith('#')) break;
    commits.push(...line.match(COMMIT) ?? []);
  }
  return [...new Set(commits)];
}

// The associations of the export manifests among the entries, read from the files.
function commitsOnDisk(mailbox, entries) {
  return new Map(entries.filter(entry => isExportManifest(entry.path, entry.type)).map(entry => {
    let data = Buffer.alloc(0);
    try { data = readRegular(path.join(mailbox, entry.path)); } catch { /* no commits: it then differs from a manifest that has some */ }
    return [entry.path, sourceCommits(entry.path, data)];
  }).sort(([a], [b]) => (a < b ? -1 : 1)));
}

// ---- pack and verify ---------------------------------------------------------------------------------------------

const FORMAT = 'acoder-mailbox-archive/1';
const COMPARED = ['type', 'size', 'mode', 'sha256', 'link'];
const quoted = JSON.stringify;

const archiveFiles = mailbox => {
  const folder = path.join(mailbox, 'archive');
  const name = path.basename(mailbox);
  return { folder, archive: path.join(folder, `${name}.tar.gz`), manifest: path.join(folder, `${name}.manifest.json`) };
};

const hasShape = manifest => manifest?.format === FORMAT && Number.isInteger(manifest.archive?.size) && isText(manifest.archive.sha256)
  && Array.isArray(manifest.members) && manifest.members.every(one => isText(one?.path) && isText(one.type) && Number.isInteger(one.size)
    && Number.isInteger(one.mode) && isTextOrNull(one.sha256) && isTextOrNull(one.link))
  && Array.isArray(manifest.source_commits)
  && manifest.source_commits.every(one => isText(one?.manifest) && Array.isArray(one.commits) && one.commits.every(isText));

// The members that one side has, against the members of the manifest.
function compareMembers(side, listed, actual, problems) {
  const found = new Map();
  for (const member of actual) {
    if (found.has(member.path)) problems.push(`${side}: ${quoted(member.path)}: appears twice`);
    found.set(member.path, member);
  }
  for (const [rel, member] of listed) {
    const other = found.get(rel);
    if (other === undefined) { problems.push(`${side}: ${quoted(rel)}: is missing`); continue; }
    for (const name of COMPARED) {
      if (member[name] !== other[name]) problems.push(`${side}: ${quoted(rel)}: ${name} differs`);
    }
  }
  for (const rel of found.keys()) {
    if (!listed.has(rel)) problems.push(`${side}: ${quoted(rel)}: is not in the manifest`);
  }
}

function compareCommits(side, listed, actual, problems) {
  const say = (rel, what) => problems.push(`${side}: source commits of ${quoted(rel)} ${what}`);
  for (const [rel, commits] of actual) {
    if (!listed.has(rel)) say(rel, 'are not in the manifest');
    else if (quoted(listed.get(rel)) !== quoted(commits)) say(rel, 'differ');
  }
  for (const rel of listed.keys()) {
    if (!actual.has(rel)) say(rel, 'are listed, but there is no such export manifest');
  }
}

// Both checks: the archive against the manifest, read as a stream, and the originals against the manifest.
async function verifyArchive(mailbox) {
  const files = archiveFiles(mailbox);
  let manifest;
  try { manifest = JSON.parse(readRegular(files.manifest).toString('utf8')); } catch (error) {
    return { problems: [`manifest: cannot be read: ${error.message}`] };
  }
  if (!hasShape(manifest)) return { problems: ['manifest: does not have the expected shape'] };
  const problems = [];
  const listed = new Map();
  for (const member of manifest.members) {
    if (listed.has(member.path)) problems.push(`manifest: ${quoted(member.path)}: appears twice`);
    listed.set(member.path, member);
  }
  const commits = new Map(manifest.source_commits.map(one => [one.manifest, one.commits]));

  try {
    const found = hashFile(files.archive);
    const differing = ['size', 'sha256'].filter(name => found[name] !== manifest.archive[name]);
    for (const name of differing) problems.push(`archive: the archive file's ${name} differs`);
    if (differing.length === 0) {
      const contents = new Map();
      let members;
      await pipeline(fs.createReadStream(null, { fd: openForRead(files.archive) }), createGunzip(), async source => {
        members = await readTar(source, member => {
          if (!isExportManifest(member.path, member.type)) return undefined;
          const parts = [];
          contents.set(member.path, parts);
          return part => parts.push(Buffer.from(part));
        });
      });
      compareMembers('archive', listed, members, problems);
      const archived = new Set(members.map(member => member.path));
      compareCommits('archive', new Map([...commits].filter(([rel]) => archived.has(rel))),
        new Map([...contents].map(([rel, parts]) => [rel, sourceCommits(rel, Buffer.concat(parts))])), problems);
    }
  } catch (error) {
    problems.push(`archive: cannot be read: ${error.message}`);
  }

  const { entries, problems: taken } = scanMailbox(mailbox);
  for (const one of taken) problems.push(`original: ${quoted(one.path)}: ${one.reason}`);
  const actual = entries.filter(entry => entry.class === 'pack').map(entry => {
    const member = memberOf(entry);
    if (entry.type !== 'file') return member;
    try { return { ...member, ...hashFile(path.join(mailbox, entry.path)) }; } catch { return member; }
  });
  compareMembers('original', listed, actual, problems);
  compareCommits('original', commits, commitsOnDisk(mailbox, entries), problems);
  return { problems, manifest };
}

const failed = problems => refuse(`verification failed:\n  ${problems.join('\n  ')}`);

// The system tar of macOS takes a member `._name` for the extended attributes of `name` and drops the file unless told not to.
const TAR_OPTIONS = process.platform === 'darwin' ? "--options '!mac-ext' " : '';
const shellQuote = text => `'${text.replaceAll("'", "'\\''")}'`;
function describe(mailbox, manifest) {
  const count = type => manifest.members.filter(member => member.type === type).length;
  const bytes = manifest.members.reduce((sum, member) => sum + member.size, 0);
  const files = archiveFiles(mailbox);
  const into = shellQuote(`restored-${path.basename(mailbox)}`);
  return {
    members: `${manifest.members.length} members (${count('file')} files, ${count('link')} links, ${count('dir')} folders, `
      + `${count('fifo')} named pipes), ${bytes} bytes`,
    lines: [
      `Archive: ${files.archive} (${manifest.archive.size} bytes, ratio ${(bytes / manifest.archive.size).toFixed(1)} to 1)`,
      `Manifest: ${files.manifest}`,
      `Export manifests with source commits recorded: ${manifest.source_commits.filter(one => one.commits.length > 0).length} of ${manifest.source_commits.length}`,
      'Extended attributes are not kept.',
      'Restore into a new folder:',
      `  mkdir ${into} && tar ${TAR_OPTIONS}-xzpf ${shellQuote(files.archive)} -C ${into}`,
    ],
  };
}

const removalLines = [
  'Nothing was removed. Delete the originals by hand only after `verify` passes.',
  'The manifest lists what was packed. Kept files are not in it: a folder that also holds one stays.',
];

// Removes `file` only while it is still what `fd` holds open, so that a name that now holds something else is left alone. The open
// descriptor keeps its number from being used again. An error is not raised: the reason of the failure is what is said.
function removeOwn(file, fd, remove) {
  try {
    const own = fs.fstatSync(fd, { bigint: true });
    const there = fs.lstatSync(file, { bigint: true });
    if (`${there.dev}:${there.ino}` === `${own.dev}:${own.ino}`) remove(file);
  } catch { /* it is gone, it holds what this run did not make, or it cannot be removed */ }
}

// `hooks` are for tests: `member` before each entry is written, `written` after both files, before the verification.
export async function pack(mailbox, { confirm, hooks = {} }) {
  const name = path.basename(mailbox);
  if (confirm === undefined) refuse(`pack needs --confirm ${quoted(name)}, the name of the mailbox folder`);
  if (confirm !== name) refuse('--confirm is not the name of the mailbox folder');
  const ledger = ledgerState(mailbox);
  if (ledger.veto !== null) refuse(`the ledger vetoes: ${ledger.veto}`);
  const { entries, problems } = scanMailbox(mailbox);
  if (problems.length > 0) {
    refuse(`pack cannot take these paths:\n  ${problems.map(one => `${quoted(one.path)}: ${one.reason}`).join('\n  ')}`);
  }
  const files = archiveFiles(mailbox);
  const created = [];
  const opened = [];
  // The `archive` folder, held open, and only when this run made it.
  let folderFd = null;
  // Exclusive: an existing file or link is never written to, and only what this run made is ever removed.
  const create = file => {
    let fd;
    try { fd = fs.openSync(file, 'wx', 0o600); } catch (error) {
      if (error.code === 'EEXIST') refuse(`${quoted(file)} already exists; nothing is overwritten`);
      throw error;
    }
    created.push({ file, fd });
    opened.push(fd);
    return fd;
  };
  try {
    try {
      fs.mkdirSync(files.folder);
      try {
        folderFd = fs.openSync(files.folder, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
      } catch (error) {
        // Nothing is held open to know the folder by; `rmdir` takes only an empty one.
        try { fs.rmdirSync(files.folder); } catch { /* the reason of the failure is what is said */ }
        throw error;
      }
      opened.push(folderFd);
    } catch (error) { if (error.code !== 'EEXIST') throw error; }
    const archiveFd = create(files.archive);
    const manifestFd = create(files.manifest);
    const members = [];
    const hash = createHash('sha256');
    let size = 0;
    await pipeline(Readable.from(tarStream(mailbox, entries.filter(entry => entry.class === 'pack'), members, hooks)), createGzip(), async source => {
      for await (const chunk of source) { hash.update(chunk); size += chunk.length; fs.writeFileSync(archiveFd, chunk); }
    });
    const manifest = {
      format: FORMAT,
      archive: { name: path.basename(files.archive), size, sha256: hash.digest('hex') },
      members,
      source_commits: [...commitsOnDisk(mailbox, entries)].map(([rel, commits]) => ({ manifest: rel, commits })),
    };
    fs.writeFileSync(manifestFd, `${JSON.stringify(manifest, null, 1)}\n`);
    hooks.written?.(mailbox);
    const verified = await verifyArchive(mailbox);
    if (verified.problems.length > 0) failed(verified.problems);
    const said = describe(mailbox, manifest);
    return [`Packed and verified: ${said.members}.`, ...said.lines, ...removalLines];
  } catch (error) {
    for (const { file, fd } of created) removeOwn(file, fd, fs.unlinkSync);
    if (folderFd !== null) removeOwn(files.folder, folderFd, fs.rmdirSync);
    throw error;
  } finally {
    for (const fd of opened) fs.closeSync(fd);
  }
}

async function verify(mailbox) {
  const { problems, manifest } = await verifyArchive(mailbox);
  if (problems.length > 0) failed(problems);
  const said = describe(mailbox, manifest);
  return [`Verified: the archive and the originals match the manifest: ${said.members}.`, ...said.lines, ...removalLines];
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

// ---- list --------------------------------------------------------------------------------------------------------

// Sizes and dates of one mailbox, by lstat only.
function measure(mailbox, now) {
  const found = { bytes: 0, newest: null, future: 0, unread: false };
  const visit = rel => {
    let names;
    try { names = fs.readdirSync(path.join(mailbox, rel)); } catch { found.unread = true; return; }
    for (const name of names) {
      const child = rel === '' ? name : `${rel}/${name}`;
      let info;
      try { info = fs.lstatSync(path.join(mailbox, child)); } catch { found.unread = true; continue; }
      if (info.isDirectory()) visit(child);
      if (!info.isFile()) continue;
      found.bytes += info.size;
      if (info.mtimeMs > now) found.future++;
      else if (found.newest === null || info.mtimeMs > found.newest) found.newest = info.mtimeMs;
    }
  };
  visit('');
  return found;
}

const isKind = (file, kind) => {
  try { return typeOf(fs.lstatSync(file)) === kind; } catch { return false; }
};

export function listMailboxes(parent) {
  const no = what => refuse(`the --parent path ${quoted(parent)} ${what}`);
  if (!path.isAbsolute(parent)) no('is not an absolute path');
  let real;
  try { real = fs.realpathSync.native(parent); } catch { no('does not exist or cannot be read'); }
  if (real !== parent) no('is not its own real path (a link, "." or "..", or a trailing separator)');
  if (!isKind(real, 'dir')) no('is not a folder');
  const now = Date.now();
  const rows = [];
  for (const name of fs.readdirSync(real).sort()) {
    const mailbox = path.join(real, name);
    if (isKind(mailbox, 'link')) { rows.push(`${quoted(name)}: not a mailbox`); continue; }
    if (!isKind(mailbox, 'dir')) continue;
    if (!isKind(path.join(mailbox, 'orchestrator'), 'dir') || !isKind(path.join(mailbox, 'orchestrator', 'tickets.json'), 'file')) {
      rows.push(`${quoted(name)}: not a mailbox`);
      continue;
    }
    const { bytes, newest, future, unread } = measure(mailbox, now);
    const ledger = ledgerState(mailbox);
    const files = archiveFiles(mailbox);
    rows.push([
      `${quoted(name)}: ${bytes} bytes`,
      `newest file ${newest === null ? 'none' : new Date(newest).toISOString().slice(0, 10)}`,
      !ledger.readable ? 'ledger not readable' : ledger.veto === null ? 'no open ticket' : 'open ticket',
      `archive: ${isKind(files.folder, 'dir') && isKind(files.archive, 'file') && isKind(files.manifest, 'file') ? 'yes' : 'no'}`,
      ...(future > 0 ? [`${future} file(s) dated in the future and not used`] : []),
      ...(unread ? ['not all of it can be read'] : []),
    ].join(', '));
  }
  return [`Mailboxes below ${real}:`, ...rows];
}

// ---- The command line --------------------------------------------------------------------------------------------

// The flags of each command; the first is required.
const COMMANDS = { plan: ['--mailbox'], pack: ['--mailbox', '--confirm'], verify: ['--mailbox'], list: ['--parent'] };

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
    else if (command === 'list') out(listMailboxes(values['--parent']).join('\n'));
    else {
      const mailbox = identify(values['--mailbox']);
      const said = command === 'pack' ? await pack(mailbox, { confirm: values['--confirm'] })
        : command === 'verify' ? await verify(mailbox) : plan(mailbox);
      out(said.join('\n'));
    }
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
