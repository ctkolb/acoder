// The mailbox helper (issue #76, sheet S6). Every mailbox here is a stub rendered at run time in a temporary folder of this file:
// no real mailbox is read. The tests run the script as a process; the few cases that a process cannot reach import the module.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { forceRemove } from './test-helpers/fixtures.mjs';
import { makeTemp, tempList } from './test-helpers/test-temp.mjs';

const CLI = fileURLToPath(new URL('./mailbox.mjs', import.meta.url));
const temps = tempList(forceRemove);
const made = [];
const temp = () => { const dir = temps.add(makeTemp('mbx-')); made.push(dir); return dir; };
after(() => {
  temps.removeAll();
  assert.deepEqual(made.filter(dir => fs.existsSync(dir)), [], 'a temporary folder of this file is left');
});

const load = () => import('./mailbox.mjs');
const run = (args, options = {}) => spawnSync(process.execPath, [CLI, ...args], {
  encoding: 'utf8', timeout: 60000, cwd: options.cwd, env: { ...process.env, ...options.env },
});
// The status with the whole output as the message, so that a failure shows what the tool said.
function expectStatus(result, status) {
  assert.equal(result.status, status, `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
  return result;
}
const lines = text => text.split('\n');
const hasLine = (text, line) => assert.ok(lines(text).includes(line), `no line ${JSON.stringify(line)} in:\n${text}`);
const sha = data => createHash('sha256').update(data).digest('hex');

function write(root, rel, content = '', mode) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  if (mode !== undefined) fs.chmodSync(file, mode);
  return file;
}

// Every entry below `root` with its type, mode, size, content hash and link target: what "byte-equal" means here.
function snapshot(root) {
  const out = {};
  const walk = relative => {
    for (const name of fs.readdirSync(path.join(root, relative)).sort()) {
      const rel = relative === '' ? name : `${relative}/${name}`;
      const full = path.join(root, rel);
      const info = fs.lstatSync(full);
      if (info.isSymbolicLink()) { out[rel] = { type: 'link', link: fs.readlinkSync(full) }; continue; }
      const item = { mode: info.mode & 0o7777 };
      out[rel] = item;
      if (info.isDirectory()) {
        item.type = 'dir';
        try { walk(rel); } catch (error) { if (error.code !== 'EACCES') throw error; item.unreadable = true; }
      } else if (info.isFile()) {
        item.type = 'file';
        item.size = info.size;
        try { item.sha256 = sha(fs.readFileSync(full)); } catch (error) { if (error.code !== 'EACCES') throw error; item.unreadable = true; }
      } else item.type = info.isFIFO() ? 'fifo' : info.isSocket() ? 'socket' : 'other';
    }
  };
  walk('');
  return out;
}

const commit = letter => letter.repeat(40);
const ledgerEntry = (mailbox, tag, stage, over = {}) => ({
  tag, role: 'BUILDER', ticket: path.join(mailbox, stage, `ticket-${tag}.md`), state: 'completed', revision: 0,
  report: null, superseded_by: null, reason: 'issued', ...over,
});
const writeLedger = (mailbox, tickets) => write(mailbox, 'orchestrator/tickets.json', `${JSON.stringify({ tickets }, null, 1)}\n`);

// A closed stub run with two stages that share `checkouts`, and one `review-<tag>` folder at the root.
function stub(name = 'demo-v1', parent = temp()) {
  const mailbox = path.join(parent, name);
  fs.mkdirSync(mailbox, { recursive: true });
  writeLedger(mailbox, [
    ledgerEntry(mailbox, 'demo-S1-B-BUILD-r1', 'S1'),
    ledgerEntry(mailbox, 'demo-S2-B-BUILD-r2', 'S2'),
    ledgerEntry(mailbox, 'demo-S1-R-CODE-r3', 'S1'),
  ]);
  write(mailbox, 'orchestrator/record-73.md', 'record of the run\n');
  write(mailbox, 'inputs/brief.md', 'the brief\n');
  write(mailbox, 'project-config.md', 'config\n');
  write(mailbox, 'S1/ticket-demo-S1-B-BUILD-r1.md', 'TICKET one\n');
  write(mailbox, 'S1/report-demo-S1-B-BUILD-r1.json', '{}\n');
  write(mailbox, 'S1/gate.log', 'gate log of stage one\n');
  write(mailbox, 'S1/scratch-demo-S1-B-BUILD-r1/note.txt', 'a note kept for an audit\n');
  fs.symlinkSync('note.txt', path.join(mailbox, 'S1/scratch-demo-S1-B-BUILD-r1/link'));
  write(mailbox, 'S2/ticket-demo-S2-B-BUILD-r2.md', 'TICKET two, longer\n');
  write(mailbox, 'S2/run.log', 'run log\n');
  write(mailbox, 'S2/manifest-demo-S2-R-CODE-r4-tip.json', `${JSON.stringify({ format: 'stub', source_commit: commit('d') })}\n`);
  write(mailbox, 'checkouts/S1-code-aaaaaaa/tree/file.mjs', 'export const one = 1;\n');
  write(mailbox, 'checkouts/S1-code-aaaaaaa.manifest.txt', `# source commit ${commit('a')} (tree/ = git archive)\n# columns\nfile 444 ${'e'.repeat(64)} tree/file.mjs\n`);
  write(mailbox, 'checkouts/S2-code-bbbbbbb.manifest.txt', `# root 606d0d4, base ${commit('c')} tip ${commit('b')} (git archive)\n`);
  write(mailbox, 'checkouts/notes/z.txt', 'zz\n');
  write(mailbox, 'review-demo-S1-R-CODE-r3/report-demo-S1-R-CODE-r3.md', 'review report\n');
  write(mailbox, 'review-demo-S1-R-CODE-r3/scratch/probe.txt', 'probe output of the reviewer\n');
  write(mailbox, 'review-unknown/x.txt', 'x\n');
  return { parent, mailbox };
}

// The stub files of each display group, by class: what `plan` has to add up.
const GROUPS = {
  'stage S1': {
    keep: ['S1/ticket-demo-S1-B-BUILD-r1.md', 'S1/report-demo-S1-B-BUILD-r1.json', 'review-demo-S1-R-CODE-r3/report-demo-S1-R-CODE-r3.md'],
    pack: ['S1/gate.log', 'S1/scratch-demo-S1-B-BUILD-r1/note.txt', 'S1/scratch-demo-S1-B-BUILD-r1/link',
      'checkouts/S1-code-aaaaaaa/tree/file.mjs', 'checkouts/S1-code-aaaaaaa.manifest.txt', 'review-demo-S1-R-CODE-r3/scratch/probe.txt'],
  },
  'stage S2': {
    keep: ['S2/ticket-demo-S2-B-BUILD-r2.md', 'S2/manifest-demo-S2-R-CODE-r4-tip.json'],
    pack: ['S2/run.log', 'checkouts/S2-code-bbbbbbb.manifest.txt'],
  },
  'checkouts (not a stage)': { keep: [], pack: ['checkouts/notes/z.txt'] },
  'inputs (not a stage)': { keep: ['inputs/brief.md'], pack: [] },
  'orchestrator (not a stage)': { keep: ['orchestrator/tickets.json', 'orchestrator/record-73.md'], pack: [] },
  'project-config.md (not a stage)': { keep: ['project-config.md'], pack: [] },
  'review-unknown (not a stage)': { keep: [], pack: ['review-unknown/x.txt'] },
};
const bytesOf = (mailbox, files) => files.reduce((sum, rel) => {
  const info = fs.lstatSync(path.join(mailbox, rel));
  return sum + (info.isFile() ? info.size : 0);
}, 0);
const amount = (mailbox, files) => `${files.length} files, ${bytesOf(mailbox, files)} bytes`;

test('class rules: first match wins, keep by path for the control trees, by name only in a first-level folder', async () => {
  const { classOf } = await load();
  const cases = [
    ['orchestrator', 'dir', 'keep'], ['orchestrator/any/thing.log', 'file', 'keep'], ['inputs/x/y', 'file', 'keep'],
    ['archive/demo.tar.gz', 'file', 'keep'], ['project-config.md', 'file', 'keep'], ['root.log', 'file', 'keep'],
    ['root-link', 'link', 'pack'], ['root-folder', 'dir', 'pack'], ['pipe', 'fifo', 'pack'],
    ['S1/ticket-a.md', 'file', 'keep'], ['S1/report-a.md', 'file', 'keep'], ['S1/report-a.json', 'file', 'keep'],
    ['S1/sheet-a.md', 'file', 'keep'], ['S1/rework-a.md', 'file', 'keep'], ['S1/triage.md', 'file', 'keep'],
    ['S1/dispatch-a.json', 'file', 'keep'], ['S1/usage-S1.json', 'file', 'keep'], ['S1/manifest-a.json', 'file', 'keep'],
    ['S1/mutants-a.json', 'file', 'keep'], ['S1/dispatch-a.log', 'file', 'pack'], ['S1/ticket-a.json', 'file', 'pack'],
    ['S1/xticket-a.md', 'file', 'pack'], ['S1/ticket-a.md.bak', 'file', 'pack'], ['S1/triage.md', 'link', 'pack'],
    ['S1/scratch-a/ticket-a.md', 'file', 'pack'], ['checkouts/S1-code-a.manifest.txt', 'file', 'pack'],
    ['S1/inputs/x', 'file', 'pack'], ['S1/orchestrator/x', 'file', 'pack'], ['S1/scratch-a', 'dir', 'pack'],
  ];
  assert.deepEqual(cases.map(([rel, type]) => [rel, type, classOf(rel, type)]), cases);
});

test('plan (the default) prints files and bytes per class and per stage, and changes nothing', () => {
  const { mailbox } = stub();
  const before = snapshot(mailbox);
  const result = expectStatus(run(['--mailbox', mailbox]), 0);
  assert.deepEqual(snapshot(mailbox), before);
  assert.equal(expectStatus(run(['plan', '--mailbox', mailbox]), 0).stdout, result.stdout);

  const all = side => Object.values(GROUPS).flatMap(group => group[side]);
  hasLine(result.stdout, `Mailbox: ${mailbox}`);
  hasLine(result.stdout, 'Ledger: no open ticket');
  hasLine(result.stdout, `  keep: ${amount(mailbox, all('keep'))}`);
  hasLine(result.stdout, `  pack: ${amount(mailbox, all('pack'))}`);
  hasLine(result.stdout, `  total: ${amount(mailbox, [...all('keep'), ...all('pack')])}`);
  for (const [group, { keep, pack }] of Object.entries(GROUPS)) {
    hasLine(result.stdout, `  ${group}: keep ${amount(mailbox, keep)}; pack ${amount(mailbox, pack)}`);
  }
  assert.equal(lines(result.stdout).filter(line => /: keep \d+ files/.test(line)).length, Object.keys(GROUPS).length);
  hasLine(result.stdout, 'No path of the pack class makes pack refuse.');
  assert.ok(!fs.existsSync(path.join(mailbox, 'archive')));
});

test('plan: a checkouts folder goes to a stage only when exactly one stage name fits it up to a dash', () => {
  const { mailbox } = stub();
  writeLedger(mailbox, [
    ledgerEntry(mailbox, 'demo-S1-B-BUILD-r1', 'S1'), ledgerEntry(mailbox, 'demo-S1x-B-BUILD-r2', 'S1-x'),
    ledgerEntry(mailbox, 'demo-S2-B-BUILD-r3', 'S2'),
  ]);
  write(mailbox, 'checkouts/S1-x-code/two', 'fits two\n');
  write(mailbox, 'checkouts/S20-code/none', 'fits none\n');
  const result = expectStatus(run(['--mailbox', mailbox]), 0);
  const stray = ['checkouts/notes/z.txt', 'checkouts/S1-x-code/two', 'checkouts/S20-code/none'];
  hasLine(result.stdout, `  checkouts (not a stage): keep 0 files, 0 bytes; pack ${amount(mailbox, stray)}`);
});

test('plan says that the ledger vetoes, and why, and still changes nothing', () => {
  const { mailbox } = stub();
  writeLedger(mailbox, [ledgerEntry(mailbox, 'demo-S1-B-BUILD-r1', 'S1', { state: 'pending' })]);
  const before = snapshot(mailbox);
  const result = expectStatus(run(['--mailbox', mailbox]), 0);
  hasLine(result.stdout, 'Ledger: vetoes pack: open entries: "demo-S1-B-BUILD-r1" (pending)');
  assert.deepEqual(snapshot(mailbox), before);
});

test('usage: an unknown command or flag, a flag that the command does not take, and a missing or relative path are refused', () => {
  const { mailbox } = stub();
  const before = snapshot(mailbox);
  const cases = [
    [], ['--mailbox'], ['remove', '--mailbox', mailbox, '--confirm', 'demo-v1'], ['plan', '--mailbox', mailbox, '--confirm', 'demo-v1'],
    ['plan', '--mailbox', mailbox, '--stage', 'S1'], ['plan', '--mailbox', mailbox, '--mailbox', mailbox],
    ['plan', 'plan', '--mailbox', mailbox], ['plan', '--parent', mailbox],
  ];
  for (const args of cases) {
    const result = expectStatus(run(args), 2);
    assert.match(result.stderr, /^mailbox: usage: /, args.join(' '));
  }
  const help = expectStatus(run(['--help']), 0).stdout;
  assert.match(help, /removes nothing/);
  assert.match(help, /delete the originals by hand after verify/);
  assert.deepEqual(snapshot(mailbox), before);
});

test('identity: a mailbox path that is not the real path of a run folder is refused with nothing written', () => {
  const { parent, mailbox } = stub();
  const alias = path.join(parent, 'alias');
  fs.symlinkSync(mailbox, alias);
  const plain = path.join(parent, 'plain');
  fs.mkdirSync(plain);
  const file = write(parent, 'a-file', 'x');
  const cases = [
    ['demo-v1', /is not an absolute path/],
    [`${mailbox}/`, /is not its own real path/],
    [`${parent}/alias`, /is not its own real path/],
    [path.join(parent, 'absent'), /does not exist or cannot be read/],
    [file, /is not a folder/],
    [plain, /holds no orchestrator folder/],
    [path.parse(mailbox).root, /is the file system root or a home folder/],
  ];
  const before = snapshot(parent);
  for (const [value, message] of cases) {
    const result = expectStatus(run(['plan', '--mailbox', value], { cwd: parent }), 1);
    assert.match(result.stderr, message, value);
  }
  assert.match(expectStatus(run(['--mailbox', mailbox], { env: { HOME: mailbox } }), 1).stderr, /is the file system root or a home folder/);
  assert.deepEqual(snapshot(parent), before);
});

test('identity: linked control paths, a linked archive, an archive that is a file and nested runs are refused', () => {
  const linked = (rel, replace) => {
    const { parent, mailbox } = stub();
    const outside = path.join(parent, 'outside');
    replace(mailbox, outside);
    const before = snapshot(parent);
    const result = expectStatus(run(['--mailbox', mailbox]), 1);
    assert.deepEqual(snapshot(parent), before);
    assert.match(result.stderr, rel);
  };
  const moveAndLink = rel => (mailbox, outside) => {
    fs.renameSync(path.join(mailbox, rel), outside);
    fs.symlinkSync(outside, path.join(mailbox, rel));
  };
  linked(/holds no orchestrator folder/, moveAndLink('orchestrator'));
  linked(/holds no orchestrator\/tickets\.json file/, moveAndLink('orchestrator/tickets.json'));
  linked(/holds no orchestrator\/tickets\.json file/, mailbox => fs.rmSync(path.join(mailbox, 'orchestrator/tickets.json')));
  linked(/archive is not a real folder/, (mailbox, outside) => { fs.mkdirSync(outside); fs.symlinkSync(outside, path.join(mailbox, 'archive')); });
  linked(/archive is not a real folder/, mailbox => write(mailbox, 'archive', 'x'));
  linked(/lies inside another run/, mailbox => write(mailbox, '../orchestrator/tickets.json', '{}'));
});

// ---- pack and verify ---------------------------------------------------------------------------------------------

const packArgs = (mailbox, confirm = path.basename(mailbox)) => ['pack', '--mailbox', mailbox, '--confirm', confirm];
const archiveOf = mailbox => path.join(mailbox, 'archive', `${path.basename(mailbox)}.tar.gz`);
const manifestOf = mailbox => path.join(mailbox, 'archive', `${path.basename(mailbox)}.manifest.json`);
const readManifest = mailbox => JSON.parse(fs.readFileSync(manifestOf(mailbox), 'utf8'));
const writeManifest = (mailbox, value) => fs.writeFileSync(manifestOf(mailbox), JSON.stringify(value));
const gate = 'S1/gate.log';
const scratch = 'S1/scratch-demo-S1-B-BUILD-r1';
const EXPORTS = [
  { manifest: 'S2/manifest-demo-S2-R-CODE-r4-tip.json', commits: [commit('d')] },
  { manifest: 'checkouts/S1-code-aaaaaaa.manifest.txt', commits: [commit('a')] },
  { manifest: 'checkouts/S2-code-bbbbbbb.manifest.txt', commits: [commit('c'), commit('b')] },
];

function packed() {
  const made = stub();
  expectStatus(run(packArgs(made.mailbox)), 0);
  return made;
}
// The lines of a refusal that name what is wrong.
const named = result => lines(result.stderr).filter(line => line.startsWith('  ')).map(line => line.slice(2));
function verifyFails(mailbox, expected) {
  const result = expectStatus(run(['verify', '--mailbox', mailbox]), 1);
  assert.match(result.stderr, /^mailbox: refused: verification failed:\n/);
  assert.deepEqual(named(result).sort(), [...expected].sort());
}
// `pack` refuses, and everything beside and inside the mailbox is as it was.
function packRefused({ parent, mailbox }, message, confirm) {
  const before = snapshot(parent);
  const result = expectStatus(run(packArgs(mailbox, confirm)), 1);
  assert.match(result.stderr, message);
  assert.deepEqual(snapshot(parent), before);
  return result;
}

test('pack writes only the archive pair, and the printed restore command restores the pack class with the system tar', async () => {
  const { classOf } = await load();
  const { parent, mailbox } = stub();
  write(mailbox, `${scratch}/${'d'.repeat(90)}/${'é'.repeat(60)}/long-name.txt`, 'deep\n');
  fs.symlinkSync(`${'x/'.repeat(80)}end`, path.join(mailbox, scratch, 'long-link'));
  assert.equal(spawnSync('mkfifo', [path.join(mailbox, scratch, 'pipe')]).status, 0);
  write(mailbox, `${scratch}/literal`, 'data\n');
  write(mailbox, `${scratch}/._literal`, 'a file of this name, not metadata\n');
  write(mailbox, `${scratch}/empty`, '');
  write(mailbox, `${scratch}/one-block`, 'b'.repeat(512));
  write(mailbox, `${scratch}/big.bin`, randomBytes(3 * 1024 * 1024 + 7));
  write(mailbox, `${scratch}/tool.sh`, '#!/bin/sh\n', 0o755);
  fs.mkdirSync(path.join(mailbox, scratch, 'empty-folder'));
  write(mailbox, `${scratch}/read-only/file`, 'frozen\n', 0o444);
  fs.chmodSync(path.join(mailbox, scratch, 'read-only'), 0o555);
  stub('other-v1', parent);
  write(parent, 'sentinel', 'beside the mailbox\n');
  const before = snapshot(parent);

  const result = expectStatus(run(packArgs(mailbox)), 0);
  const after_ = snapshot(parent);
  const added = Object.keys(after_).filter(rel => !(rel in before));
  assert.deepEqual(added.sort(), ['demo-v1/archive', 'demo-v1/archive/demo-v1.manifest.json', 'demo-v1/archive/demo-v1.tar.gz']);
  for (const rel of added) delete after_[rel];
  assert.deepEqual(after_, before);
  for (const file of [archiveOf(mailbox), manifestOf(mailbox)]) assert.equal(fs.statSync(file).mode & 0o777, 0o600, file);

  const inside = snapshot(mailbox);
  const expected = Object.fromEntries(Object.entries(inside).filter(([rel, item]) => classOf(rel, item.type) === 'pack'));
  const manifest = readManifest(mailbox);
  assert.equal(manifest.format, 'acoder-mailbox-archive/1');
  assert.deepEqual(manifest.members.map(member => member.path).sort(), Object.keys(expected).sort());
  assert.deepEqual(manifest.members.find(member => member.path === `${scratch}/pipe`),
    { path: `${scratch}/pipe`, type: 'fifo', size: 0, mode: expected[`${scratch}/pipe`].mode, sha256: sha(''), link: null });
  assert.deepEqual(manifest.source_commits, EXPORTS);
  const archive = fs.readFileSync(archiveOf(mailbox));
  assert.deepEqual(manifest.archive, { name: 'demo-v1.tar.gz', size: archive.length, sha256: sha(archive) });

  hasLine(result.stdout, 'Extended attributes are not kept.');
  hasLine(result.stdout, 'Nothing was removed. Delete the originals by hand only after `verify` passes.');
  assert.match(result.stdout, /^Archive: .*demo-v1\.tar\.gz \(\d+ bytes, ratio \d+\.\d to 1\)$/m);
  const command = lines(result.stdout).find(line => line.startsWith('  mkdir ')).trim();
  const into = temp();
  // The system `tar`, run for real: without one this fails; it is never skipped.
  const restore = spawnSync('sh', ['-c', command], { cwd: into, encoding: 'utf8', timeout: 60000 });
  assert.equal(restore.status, 0, restore.stderr);
  assert.deepEqual(snapshot(path.join(into, 'restored-demo-v1')), expected);
});

test('verify passes on a fresh archive and after a new keep file, and changes nothing', () => {
  const { mailbox } = packed();
  write(mailbox, 'S1/report-demo-S1-R-CODE-r9.md', 'written after pack\n');
  const before = snapshot(mailbox);
  const result = expectStatus(run(['verify', '--mailbox', mailbox]), 0);
  assert.match(result.stdout, /^Verified: the archive and the originals match the manifest: \d+ members /);
  assert.match(result.stdout, /^ {2}mkdir .* tar .*-xzpf /m);
  assert.deepEqual(snapshot(mailbox), before);
});

test('verify: each change of an original after pack is named', () => {
  const cases = [
    [mailbox => write(mailbox, gate, 'gate log of stage onE\n'), [`original: "${gate}": sha256 differs`]],
    [mailbox => write(mailbox, gate, 'short\n'), [`original: "${gate}": sha256 differs`, `original: "${gate}": size differs`]],
    [mailbox => fs.chmodSync(path.join(mailbox, gate), 0o600), [`original: "${gate}": mode differs`]],
    [mailbox => fs.rmSync(path.join(mailbox, gate)), [`original: "${gate}": is missing`]],
    [mailbox => write(mailbox, 'S1/new', 'x'), ['original: "S1/new": is not in the manifest']],
    [mailbox => { fs.rmSync(path.join(mailbox, scratch, 'link')); fs.symlinkSync('other', path.join(mailbox, scratch, 'link')); },
      [`original: "${scratch}/link": link differs`]],
    [mailbox => fs.linkSync(path.join(mailbox, gate), path.join(mailbox, '../twin')), [`original: "${gate}": a file with more than one link`]],
    [mailbox => fs.chmodSync(path.join(mailbox, gate), 0), [
      `original: "${gate}": a file that cannot be read`, `original: "${gate}": sha256 differs`, `original: "${gate}": mode differs`,
    ]],
    [mailbox => write(mailbox, 'S2/manifest-demo-S2-R-CODE-r4-tip.json', JSON.stringify({ source_commit: commit('f') })),
      ['original: source commits of "S2/manifest-demo-S2-R-CODE-r4-tip.json" differ']],
  ];
  for (const [change, expected] of cases) {
    const { mailbox } = packed();
    change(mailbox);
    verifyFails(mailbox, expected);
  }
});

test('verify: a corrupted or lengthened archive file is named by its size and sha256', () => {
  const corrupt = packed().mailbox;
  const bytes = fs.readFileSync(archiveOf(corrupt));
  bytes[Math.floor(bytes.length / 2)] ^= 1;
  fs.writeFileSync(archiveOf(corrupt), bytes);
  verifyFails(corrupt, ['archive: the archive file\'s sha256 differs']);
  const longer = packed().mailbox;
  fs.appendFileSync(archiveOf(longer), 'x');
  verifyFails(longer, ['archive: the archive file\'s sha256 differs', 'archive: the archive file\'s size differs']);
});

test('verify: each field of a member, its path, and a missing or doubled member are compared on both sides', () => {
  const both = text => [`archive: ${text}`, `original: ${text}`];
  const member = (manifest, rel) => manifest.members.find(one => one.path === rel);
  const cases = [
    [m => { member(m, gate).type = 'fifo'; }, both(`"${gate}": type differs`)],
    [m => { member(m, gate).size++; }, both(`"${gate}": size differs`)],
    [m => { member(m, gate).mode ^= 0o001; }, both(`"${gate}": mode differs`)],
    [m => { member(m, gate).sha256 = 'f'.repeat(64); }, both(`"${gate}": sha256 differs`)],
    [m => { member(m, `${scratch}/link`).link = 'elsewhere'; }, both(`"${scratch}/link": link differs`)],
    [m => { member(m, gate).path = 'S1/other'; }, [...both('"S1/other": is missing'), ...both(`"${gate}": is not in the manifest`)]],
    [m => { m.members = m.members.filter(one => one.path !== gate); }, both(`"${gate}": is not in the manifest`)],
    [m => { m.members.push({ ...member(m, gate) }); }, [`manifest: "${gate}": appears twice`]],
  ];
  for (const [tamper, expected] of cases) {
    const { mailbox } = packed();
    const manifest = readManifest(mailbox);
    tamper(manifest);
    writeManifest(mailbox, manifest);
    verifyFails(mailbox, expected);
  }
});

test('verify: a missing, altered or invented source commit association fails', () => {
  const first = EXPORTS[1].manifest;
  const json = EXPORTS[0].manifest;
  const cases = [
    [m => { m.source_commits.splice(1, 1); }, [`archive: source commits of "${first}" are not in the manifest`, `original: source commits of "${first}" are not in the manifest`]],
    [m => { m.source_commits[1].commits = [commit('9')]; }, [`archive: source commits of "${first}" differ`, `original: source commits of "${first}" differ`]],
    [m => { m.source_commits.splice(0, 1); }, [`original: source commits of "${json}" are not in the manifest`]],
    [m => { m.source_commits.push({ manifest: 'checkouts/none.manifest.txt', commits: [commit('a')] }); },
      ['original: source commits of "checkouts/none.manifest.txt" are listed, but there is no such export manifest']],
  ];
  for (const [tamper, expected] of cases) {
    const { mailbox } = packed();
    const manifest = readManifest(mailbox);
    tamper(manifest);
    writeManifest(mailbox, manifest);
    verifyFails(mailbox, expected);
  }
});

// The archive with other tar bytes, and a manifest that fits the new file: only reading the members can find the difference.
function retar(mailbox, change) {
  const tar = change(gunzipSync(fs.readFileSync(archiveOf(mailbox))));
  const bytes = gzipSync(tar);
  fs.writeFileSync(archiveOf(mailbox), bytes);
  const manifest = readManifest(mailbox);
  Object.assign(manifest.archive, { size: bytes.length, sha256: sha(bytes) });
  writeManifest(mailbox, manifest);
}
// The offset of the header block of a member.
function headerAt(tar, name) {
  for (let at = 0; at < tar.length; at += 512) {
    if (tar.toString('utf8', at, at + 100).replace(/\0.*$/s, '') === name) return at;
  }
  throw new Error(`no header ${name}`);
}

test('verify: the members of the archive are read and compared, whatever its size and sha256 say', () => {
  const failsWith = (change, expected) => {
    const { mailbox } = packed();
    retar(mailbox, change);
    verifyFails(mailbox, expected);
  };
  failsWith(tar => { tar[headerAt(tar, gate) + 512] ^= 1; return tar; }, [`archive: "${gate}": sha256 differs`]);
  failsWith(tar => tar.subarray(0, headerAt(tar, gate) + 512), ['archive: cannot be read: the tar stream ends early']);
  failsWith(tar => { tar[headerAt(tar, gate) + 140] ^= 1; return tar; }, ['archive: cannot be read: a header with a wrong checksum']);
  failsWith(tar => { tar[tar.length - 1] = 1; return tar; }, ['archive: cannot be read: data after the end of the tar stream']);
  failsWith(tar => {
    const at = headerAt(tar, gate);
    return Buffer.concat([tar.subarray(0, at), tar.subarray(at, at + 1024), tar.subarray(at)]);
  }, [`archive: "${gate}": appears twice`]);
  failsWith(tar => {
    const at = headerAt(tar, gate);
    return Buffer.concat([tar.subarray(0, at), tar.subarray(at + 1024)]);
  }, [`archive: "${gate}": is missing`]);
});

test('verify: a missing or unusable archive or manifest is refused', () => {
  const one = (change, message) => {
    const { mailbox } = packed();
    change(mailbox);
    const result = expectStatus(run(['verify', '--mailbox', mailbox]), 1);
    assert.match(result.stderr, message);
  };
  const edit = change => mailbox => { const manifest = readManifest(mailbox); change(manifest); writeManifest(mailbox, manifest); };
  one(mailbox => fs.rmSync(manifestOf(mailbox)), /manifest: cannot be read/);
  one(mailbox => fs.writeFileSync(manifestOf(mailbox), '{'), /manifest: cannot be read/);
  one(mailbox => { fs.renameSync(manifestOf(mailbox), path.join(mailbox, '../m')); fs.symlinkSync(path.join(mailbox, '../m'), manifestOf(mailbox)); }, /manifest: cannot be read/);
  one(mailbox => fs.rmSync(archiveOf(mailbox)), /archive: cannot be read/);
  one(mailbox => { fs.renameSync(archiveOf(mailbox), path.join(mailbox, '../a')); fs.symlinkSync(path.join(mailbox, '../a'), archiveOf(mailbox)); }, /archive: cannot be read/);
  one(edit(m => { m.format = 'acoder-mailbox-archive/2'; }), /manifest: does not have the expected shape/);
  one(edit(m => { delete m.archive; }), /manifest: does not have the expected shape/);
  one(edit(m => { m.members = {}; }), /manifest: does not have the expected shape/);
  one(edit(m => { m.members[0] = null; }), /manifest: does not have the expected shape/);
  one(edit(m => { delete m.source_commits; }), /manifest: does not have the expected shape/);
  one(edit(m => { m.source_commits = [{ manifest: 'x' }]; }), /manifest: does not have the expected shape/);
});

test('pack: an open, unknown, empty or unreadable ledger vetoes with nothing written', () => {
  const vetoed = (tickets, message) => {
    const made = stub();
    if (typeof tickets === 'string') write(made.mailbox, 'orchestrator/tickets.json', tickets);
    else writeLedger(made.mailbox, tickets(made.mailbox));
    packRefused(made, message);
  };
  const states = [['pending'], ['active'], ['awaiting_validation'], ['rework'], ['blocked'], ['on-hold'],
    ['blocked', { superseded_by: '' }], ['pending', { superseded_by: 'demo-S1-B-BUILD-r9' }]];
  for (const [state, over] of states) {
    vetoed(mailbox => [ledgerEntry(mailbox, 'demo-S1-B-BUILD-r1', 'S1'), ledgerEntry(mailbox, 'demo-S2-B-BUILD-r2', 'S2', { state, ...over })],
      new RegExp(`the ledger vetoes: open entries: "demo-S2-B-BUILD-r2" \\(${state}\\)`));
  }
  vetoed(() => [], /the ledger vetoes: the ledger has no entry/);
  vetoed('{"tickets": [', /the ledger vetoes: the ledger cannot be read/);
  for (const text of ['{"tickets": {}}', '{"entries": []}', '{"tickets": [{"tag": "a"}]}', '{"tickets": [{"state": "completed"}]}', '[]', 'null']) {
    vetoed(text, /the ledger vetoes: the ledger does not have the documented shape/);
  }
});

test('pack: an entry that lacks a field of the documented shape, or has another kind of value in it, vetoes', () => {
  const vetoed = change => {
    const made = stub();
    const entry = ledgerEntry(made.mailbox, 'demo-S1-B-BUILD-r1', 'S1');
    change(entry);
    writeLedger(made.mailbox, [ledgerEntry(made.mailbox, 'demo-S2-B-BUILD-r2', 'S2'), entry]);
    packRefused(made, /the ledger vetoes: the ledger does not have the documented shape/);
  };
  for (const field of ['tag', 'role', 'ticket', 'state', 'revision', 'report', 'superseded_by', 'reason']) {
    vetoed(entry => { delete entry[field]; });
  }
  const others = {
    tag: 1, role: 1, ticket: 1, state: 1, revision: '0', report: 1, superseded_by: 1, reason: null,
  };
  for (const [field, value] of Object.entries(others)) vetoed(entry => { entry[field] = value; });
  vetoed(entry => { entry.ticket = ''; });
  vetoed(entry => { entry.revision = -1; });
  vetoed(entry => { entry.revision = 0.5; });
  const made = stub();
  writeLedger(made.mailbox, [null]);
  packRefused(made, /the ledger vetoes: the ledger does not have the documented shape/);
  // A later revision, a report path and a field that the shape does not name are all fine.
  writeLedger(made.mailbox, [ledgerEntry(made.mailbox, 'demo-S1-B-BUILD-r1', 'S1', { revision: 2, report: 'S1/report.json', note: 'x' })]);
  expectStatus(run(packArgs(made.mailbox)), 0);
});

test('pack: completed, superseded and cancelled entries, and answered blocked and rework entries, do not veto', () => {
  for (const [state, over] of [['completed'], ['superseded'], ['cancelled'], ['blocked', { superseded_by: 'b' }], ['rework', { superseded_by: 'b' }]]) {
    const { mailbox } = stub();
    writeLedger(mailbox, [ledgerEntry(mailbox, 'demo-S1-B-BUILD-r1', 'S1', { state, ...over })]);
    expectStatus(run(packArgs(mailbox)), 0);
  }
});

test('pack: --confirm must be the name of the mailbox folder', () => {
  const made = stub();
  const before = snapshot(made.parent);
  assert.match(expectStatus(run(['pack', '--mailbox', made.mailbox]), 1).stderr, /pack needs --confirm "demo-v1"/);
  assert.deepEqual(snapshot(made.parent), before);
  for (const wrong of ['demo', 'demo-v1/', made.mailbox]) packRefused(made, /--confirm is not the name of the mailbox folder/, wrong);
});

test('pack: each path of the pack class that it cannot take is named, and nothing is written or changed', () => {
  const one = (change, expected) => {
    const made = stub();
    change(made.mailbox);
    const result = packRefused(made, /^mailbox: refused: pack cannot take these paths:\n/);
    assert.deepEqual(named(result).sort(), [...expected].sort());
  };
  one(mailbox => fs.linkSync(path.join(mailbox, gate), path.join(mailbox, 'S1/twin')),
    [`"${gate}": a file with more than one link`, '"S1/twin": a file with more than one link']);
  one(mailbox => fs.linkSync(write(mailbox, '../sentinel', 'outside\n'), path.join(mailbox, 'S1/outside')),
    ['"S1/outside": a file with more than one link']);
  one(mailbox => fs.chmodSync(path.join(mailbox, gate), 0), [`"${gate}": a file that cannot be read`]);
  // A folder that can be listed but not entered: what is in it cannot be read.
  one(mailbox => { write(mailbox, 'S1/listed/file', 'x'); fs.chmodSync(path.join(mailbox, 'S1/listed'), 0o400); }, ['"S1/listed/file": cannot be read']);
  one(mailbox => fs.chmodSync(write(mailbox, 'S1/locked/file', 'x'), 0o644) ?? fs.chmodSync(path.join(mailbox, 'S1/locked'), 0),
    ['"S1/locked": a folder that cannot be read']);
  one(mailbox => { fs.mkdirSync(path.join(mailbox, 'inputs/locked')); fs.chmodSync(path.join(mailbox, 'inputs/locked'), 0); },
    ['"inputs/locked": a folder that cannot be read']);
  one(mailbox => fs.symlinkSync(Buffer.from([0x61, 0xff]), path.join(mailbox, 'S1/bytes')),
    ['"S1/bytes": a link target that the archive format cannot hold (not UTF-8)']);
  one(mailbox => write(mailbox, 'S1/scratch-demo-S1-B-BUILD-r1/stub/orchestrator/tickets.json', '{}'),
    [`"${scratch}/stub": holds a run of its own (orchestrator/tickets.json)`]);
});

test('pack: a first-level folder named like a kept folder in another letter case is refused', () => {
  const refused = (change, name) => {
    const made = stub();
    change(made.mailbox);
    const result = packRefused(made, /^mailbox: refused: pack cannot take these paths:\n/);
    assert.deepEqual(named(result), [`"${name}": the name of a kept folder in another letter case`]);
  };
  // A host that ignores letter case renames the folder; any other host holds both.
  const respell = (from, to) => mailbox => {
    if (fs.existsSync(path.join(mailbox, from.toUpperCase()))) fs.renameSync(path.join(mailbox, from), path.join(mailbox, to));
    else write(mailbox, `${to}/note`, 'x');
  };
  refused(respell('orchestrator', 'Orchestrator'), 'Orchestrator');
  refused(respell('inputs', 'Inputs'), 'Inputs');
  refused(mailbox => fs.mkdirSync(path.join(mailbox, 'ARCHIVE')), 'ARCHIVE');
  // Characters that a host can fold to the letters of a kept name and that lower case alone leaves: long s and the st ligatures.
  refused(respell('orchestrator', 'orche\u017ftrator'), 'orche\u017ftrator');
  refused(respell('orchestrator', 'orche\ufb06rator'), 'orche\ufb06rator');
  refused(respell('orchestrator', 'orche\ufb05rator'), 'orche\ufb05rator');
  refused(respell('inputs', 'input\u017f'), 'input\u017f');
  // Only a folder, and only directly in the mailbox.
  const { mailbox } = stub();
  fs.rmSync(path.join(mailbox, 'inputs'), { recursive: true });
  write(mailbox, 'Inputs', 'a root file\n');
  write(mailbox, 'S1/Inputs/x', 'x');
  expectStatus(run(packArgs(mailbox)), 0);
});

test('plan names the paths that make pack refuse', () => {
  const { mailbox } = stub();
  fs.linkSync(path.join(mailbox, gate), path.join(mailbox, '../twin'));
  const result = expectStatus(run(['--mailbox', mailbox]), 0);
  hasLine(result.stdout, 'Pack would refuse these paths:');
  hasLine(result.stdout, `  "${gate}": a file with more than one link`);
});

test('a socket, a device and an unknown type are refused; a name that is not UTF-8 is refused', async t => {
  const { scanMailbox } = await load();
  const made = stub();
  const folder = path.join(made.mailbox, 'S1');
  const listening = spawnSync(process.execPath, ['-e', 'require("node:net").createServer().listen("s", () => process.exit(0))'], { cwd: folder, timeout: 20000 });
  if (listening.status === 0) {
    assert.deepEqual(named(packRefused(made, /pack cannot take these paths/)), ['"S1/s": a socket cannot be packed']);
    fs.rmSync(path.join(folder, 's'));
  } else t.diagnostic('this host lets no test make a socket: the socket is shown through the stat function only');
  const as = kind => file => {
    const info = fs.lstatSync(file);
    if (!file.endsWith('gate.log')) return info;
    const is = name => () => name === kind;
    return { isSymbolicLink: is('link'), isDirectory: is('dir'), isFile: is('file'), isFIFO: is('fifo'), isSocket: is('socket'),
      isBlockDevice: is('block'), isCharacterDevice: is('character'), size: 0, mode: info.mode, mtimeMs: 0, nlink: 1 };
  };
  for (const [kind, type] of [['socket', 'socket'], ['block', 'device'], ['character', 'device'], ['door', 'unknown']]) {
    assert.deepEqual(scanMailbox(made.mailbox, { stat: as(kind) }).problems, [{ path: gate, reason: `a ${type} cannot be packed` }]);
  }
  const list = dir => [...fs.readdirSync(dir, { encoding: 'buffer' }), ...(dir === folder ? [Buffer.from([0x62, 0xff])] : [])];
  assert.deepEqual(scanMailbox(made.mailbox, { list }).problems,
    [{ path: 'S1/b�', reason: 'a name that the archive format cannot hold (not UTF-8)' }]);
});

const SPECIAL = 'a set-user-ID or set-group-ID bit, which the restore would drop';

test('a pack-class entry with a set-user-ID or set-group-ID bit is refused; a sticky or kept entry is not', async () => {
  const { scanMailbox } = await load();
  const { mailbox } = stub();
  fs.mkdirSync(path.join(mailbox, scratch, 'folder'), { recursive: true });
  write(mailbox, `${scratch}/file`, 'x');
  assert.equal(spawnSync('mkfifo', [path.join(mailbox, scratch, 'pipe')]).status, 0);
  // The mode comes from the injected stat: the answer is the same on a host whose `chmod` drops the bit.
  const withBits = (rel, bits) => file => {
    const info = fs.lstatSync(file);
    return file === path.join(mailbox, rel) ? Object.assign(Object.create(info), { mode: info.mode | bits }) : info;
  };
  const found = (rel, bits) => scanMailbox(mailbox, { stat: withBits(rel, bits) });
  for (const rel of [`${scratch}/file`, `${scratch}/folder`, `${scratch}/pipe`, 'S1']) {
    for (const bits of [0o4000, 0o2000, 0o6000]) assert.deepEqual(found(rel, bits).problems, [{ path: rel, reason: SPECIAL }], `${rel} ${bits}`);
    const sticky = found(rel, 0o1000);
    assert.deepEqual(sticky.problems, [], rel);
    assert.equal(sticky.entries.find(entry => entry.path === rel).mode & 0o1000, 0o1000, rel);
  }
  for (const rel of ['orchestrator', 'orchestrator/tickets.json', 'inputs']) assert.deepEqual(found(rel, 0o6000).problems, [], rel);
});

test('pack and plan name a real file with a set-user-ID or set-group-ID bit, where this host sets the bit', t => {
  for (const [bit, name] of [[0o4000, 'set-user-ID'], [0o2000, 'set-group-ID']]) {
    const made = stub();
    const file = write(made.mailbox, `${scratch}/special`, 'x', bit | 0o755);
    const mode = fs.lstatSync(file).mode & 0o7777;
    if ((mode & bit) !== 0) {
      const line = `"${scratch}/special": ${SPECIAL}`;
      assert.deepEqual(named(packRefused(made, /^mailbox: refused: pack cannot take these paths:\n/)), [line]);
      hasLine(expectStatus(run(['--mailbox', made.mailbox]), 0).stdout, `  ${line}`);
    } else {
      t.diagnostic(`this host drops the ${name} bit on chmod: the refusal is shown through the stat function only`);
      assert.equal(mode, 0o755);
      expectStatus(run(packArgs(made.mailbox)), 0);
    }
  }
});

test('pack creates both files exclusively: what exists is preserved and a failed pack leaves nothing of its own', () => {
  const folder = stub();
  write(folder.mailbox, 'archive/older.txt', 'kept\n');
  expectStatus(run(packArgs(folder.mailbox)), 0);
  assert.equal(fs.readFileSync(path.join(folder.mailbox, 'archive/older.txt'), 'utf8'), 'kept\n');
  packRefused(folder, /already exists; nothing is overwritten/);
  for (const name of ['demo-v1.tar.gz', 'demo-v1.manifest.json']) {
    const made = stub();
    write(made.mailbox, `archive/${name}`, 'in the way\n');
    packRefused(made, new RegExp(`${name.replaceAll('.', '\\.')}" already exists; nothing is overwritten`));
  }
});

test('pack: an archive folder that cannot be written refuses, and its mode stays', () => {
  const made = stub();
  fs.mkdirSync(path.join(made.mailbox, 'archive'));
  fs.chmodSync(path.join(made.mailbox, 'archive'), 0o500);
  packRefused(made, /^mailbox: failed: /);
});

test('pack: a file that changes while it is packed, or before the verification, fails the pack and removes what it created', async () => {
  const { pack } = await load();
  const change = [
    [{ member: entry => { if (entry.path === gate) fs.truncateSync(entry.file, 3); } }, /"S1\/gate\.log" changed while it was packed/],
    [{ member: entry => { if (entry.path === gate) fs.appendFileSync(entry.file, 'more\n'); } }, /"S1\/gate\.log" changed while it was packed/],
    [{ written: mailbox => write(mailbox, gate, 'gate log of stage onE\n') }, /verification failed:\n {2}original: "S1\/gate\.log": sha256 differs/],
  ];
  for (const [hooks, message] of change) {
    for (const existing of [false, true]) {
      const { mailbox } = stub();
      if (existing) write(mailbox, 'archive/older.txt', 'kept\n');
      await assert.rejects(pack(mailbox, { confirm: 'demo-v1', hooks }), message);
      if (existing) assert.deepEqual(fs.readdirSync(path.join(mailbox, 'archive')), ['older.txt']);
      else assert.ok(!fs.existsSync(path.join(mailbox, 'archive')));
    }
  }
});

// A pack that fails at its verification because of what `change` does after both files are written. Returns why it failed.
// The cases below look at the files first and at the reason last, so that a failure shows the damage.
const failedPack = async (mailbox, change) => {
  const { pack } = await load();
  try { await pack(mailbox, { confirm: 'demo-v1', hooks: { written: change } }); } catch (error) { return error.message; }
  return 'the pack did not fail';
};
// An original that changes, and the reason that the verification then gives.
const spoil = mailbox => write(mailbox, gate, 'gate log of stage onE\n');
const spoiled = /^verification failed:\n {2}original: "S1\/gate\.log": sha256 differs/;

test('a failed pack removes only the files that it made: one that took the place of its own stays', async () => {
  const { mailbox } = stub();
  const pair = [archiveOf(mailbox), manifestOf(mailbox)];
  const reason = await failedPack(mailbox, () => {
    for (const file of pair) { fs.rmSync(file); fs.writeFileSync(file, 'of another run\n'); }
  });
  assert.deepEqual(pair.map(file => fs.existsSync(file) && fs.readFileSync(file, 'utf8')), ['of another run\n', 'of another run\n']);
  assert.match(reason, /^verification failed:\n {2}manifest: cannot be read/);
});

test('a failed pack removes nothing outside the mailbox through a folder that was swapped for a link', async () => {
  const { parent, mailbox } = stub();
  const outside = path.join(parent, 'outside');
  write(outside, 'demo-v1.tar.gz', 'outside\n');
  write(outside, 'demo-v1.manifest.json', 'outside\n');
  const before = snapshot(outside);
  const reason = await failedPack(mailbox, () => {
    fs.renameSync(path.join(mailbox, 'archive'), path.join(parent, 'moved'));
    fs.symlinkSync(outside, path.join(mailbox, 'archive'));
  });
  assert.deepEqual(snapshot(outside), before);
  assert.ok(fs.lstatSync(path.join(mailbox, 'archive'), { throwIfNoEntry: false })?.isSymbolicLink(), 'the link is not there');
  assert.match(reason, /^verification failed:\n/);
});

test('a failed pack leaves an archive folder that took the place of the one that it made', async () => {
  const { parent, mailbox } = stub();
  const folder = path.join(mailbox, 'archive');
  const reason = await failedPack(mailbox, () => { fs.renameSync(folder, path.join(parent, 'moved')); fs.mkdirSync(folder); });
  assert.ok(fs.existsSync(folder), 'the folder of somebody else was removed');
  assert.match(reason, /^verification failed:\n {2}manifest: cannot be read/);
});

test('a failed pack leaves an empty archive folder that was there before it', async () => {
  const { mailbox } = stub();
  const folder = path.join(mailbox, 'archive');
  fs.mkdirSync(folder);
  const reason = await failedPack(mailbox, () => spoil(mailbox));
  assert.ok(fs.existsSync(folder), 'the folder that was there was removed');
  assert.deepEqual(fs.readdirSync(folder), []);
  assert.match(reason, spoiled);
});

// The open is made to fail here, so that the case is the same on every host and for every user.
test('a failed pack removes the archive folder that it made and could not open, only when it is empty', async t => {
  const { pack } = await load();
  const open = fs.openSync;
  let folder;
  let inside = false;
  t.mock.method(fs, 'openSync', (file, ...rest) => {
    if (file !== folder) return open(file, ...rest);
    if (inside) fs.writeFileSync(path.join(folder, 'foreign'), 'x');
    throw new Error('the folder cannot be opened');
  });
  const empty = stub().mailbox;
  folder = path.join(empty, 'archive');
  const before = snapshot(empty);
  await assert.rejects(pack(empty, { confirm: 'demo-v1' }), /^Error: the folder cannot be opened$/);
  assert.deepEqual(snapshot(empty), before);
  const held = stub().mailbox;
  folder = path.join(held, 'archive');
  inside = true;
  await assert.rejects(pack(held, { confirm: 'demo-v1' }), /^Error: the folder cannot be opened$/);
  assert.ok(fs.existsSync(folder), 'what this run did not make was removed');
  assert.deepEqual(fs.readdirSync(folder), ['foreign']);
});

// The reason that is said stays the reason of the failure, whatever the clean-up meets.
test('a failed pack says why it failed when its folder holds more, or its files cannot be removed', async () => {
  const more = stub().mailbox;
  const first = await failedPack(more, () => { write(more, 'archive/foreign', 'x'); spoil(more); });
  assert.ok(fs.existsSync(path.join(more, 'archive/foreign')), 'what this run did not make was removed');
  assert.deepEqual(fs.readdirSync(path.join(more, 'archive')), ['foreign']);
  assert.match(first, spoiled);
  const frozen = stub().mailbox;
  const folder = path.join(frozen, 'archive');
  const second = await failedPack(frozen, () => { fs.chmodSync(folder, 0o500); spoil(frozen); });
  assert.deepEqual(fs.readdirSync(folder).sort(), ['demo-v1.manifest.json', 'demo-v1.tar.gz']);
  assert.match(second, spoiled);
});

test('an export manifest without a full commit is recorded with none', () => {
  const { mailbox } = stub();
  write(mailbox, 'S1/manifest-short.json', JSON.stringify({ source_commit: 'HEAD' }));
  write(mailbox, 'S1/manifest-broken.json', '{');
  const result = expectStatus(run(packArgs(mailbox)), 0);
  assert.deepEqual(readManifest(mailbox).source_commits.filter(one => one.manifest.startsWith('S1/')),
    [{ manifest: 'S1/manifest-broken.json', commits: [] }, { manifest: 'S1/manifest-short.json', commits: [] }]);
  hasLine(result.stdout, 'Export manifests with source commits recorded: 3 of 5');
});

test('the header of a member of 8 GiB or more carries its size in a pax record, and the reader takes it', async () => {
  const { memberHeader, readTar } = await load();
  const header = memberHeader({ path: 'big', type: 'file', size: 9_000_000_000, mode: 0o644, mtimeMs: 0, link: null });
  assert.equal(header.toString('latin1', 156, 157), 'x');
  assert.match(header.toString('latin1', 512, 1024), /^21 hdrcharset=BINARY\n19 size=9000000000\n/);
  let size;
  await assert.rejects(readTar((async function* () { yield header; })(), member => { size = member.size; }), /the tar stream ends early/);
  assert.equal(size, 9_000_000_000);
});

test('pack: an open entry vetoes at any place of the ledger, and a run two folders above is seen', () => {
  const made = stub();
  writeLedger(made.mailbox, [
    ledgerEntry(made.mailbox, 'demo-S1-B-BUILD-r1', 'S1', { state: 'active' }), ledgerEntry(made.mailbox, 'demo-S2-B-BUILD-r2', 'S2'),
  ]);
  packRefused(made, /the ledger vetoes: open entries: "demo-S1-B-BUILD-r1" \(active\)/);
  const above = temp();
  const nested = stub('demo-v1', path.join(above, 'one/two'));
  write(above, 'orchestrator/tickets.json', '{}');
  packRefused(nested, /lies inside another run/);
});

// A header holds 100 bytes of a name or a link target; one more goes into a pax record. The sticky bit is the one special mode
// bit that `pack` takes: the other two are refused.
test('pack: the sticky bit and names and link targets of 100 and 101 bytes are restored', () => {
  const { mailbox } = stub();
  const sticky = path.join(mailbox, scratch, 'sticky');
  fs.mkdirSync(sticky, { recursive: true });
  fs.chmodSync(sticky, 0o1777);
  assert.equal(fs.lstatSync(sticky).mode & 0o7777, 0o1777);
  for (const length of [100, 101]) {
    write(mailbox, `${scratch}/${'n'.repeat(length - scratch.length - 1)}`, String(length));
    fs.symlinkSync('t'.repeat(length), path.join(mailbox, scratch, `link-${length}`));
  }
  const result = expectStatus(run(packArgs(mailbox)), 0);
  const command = lines(result.stdout).find(line => line.startsWith('  mkdir ')).trim();
  const into = temp();
  const restore = spawnSync('sh', ['-c', command], { cwd: into, encoding: 'utf8', timeout: 60000 });
  assert.equal(restore.status, 0, restore.stderr);
  assert.deepEqual(snapshot(path.join(into, 'restored-demo-v1', scratch)), snapshot(path.join(mailbox, scratch)));
});

// ---- list --------------------------------------------------------------------------------------------------------

function dateFiles(folder, date) {
  for (const [rel, item] of Object.entries(snapshot(folder))) {
    if (item.type === 'file') fs.utimesSync(path.join(folder, rel), date, date);
  }
}
const sizeOfFiles = folder => Object.values(snapshot(folder)).reduce((sum, item) => sum + (item.size ?? 0), 0);

test('list names each mailbox below the parent with its size, newest real date, ledger and archive, and changes nothing', () => {
  const parent = temp();
  const closed = stub('closed-run', parent).mailbox;
  const open = stub('open-run', parent).mailbox;
  writeLedger(open, [ledgerEntry(open, 'demo-S1-B-BUILD-r1', 'S1', { state: 'active' })]);
  const broken = stub('corrupt-run', parent).mailbox;
  write(broken, 'orchestrator/tickets.json', '{');
  const empty = stub('empty-run', parent).mailbox;
  writeLedger(empty, []);
  write(parent, 'plain-folder/S1/report-a.md', 'not a run\n');
  write(parent, 'a-file', 'x\n');
  fs.symlinkSync(closed, path.join(parent, 'linked-run'));
  for (const mailbox of [closed, open, broken, empty]) dateFiles(mailbox, new Date('2024-01-02T12:00:00Z'));
  fs.utimesSync(path.join(closed, gate), new Date('2024-03-04T12:00:00Z'), new Date('2024-03-04T12:00:00Z'));
  fs.utimesSync(path.join(open, gate), new Date('2100-01-01T12:00:00Z'), new Date('2100-01-01T12:00:00Z'));
  // The archive is a real file of the run: its date counts like any other.
  expectStatus(run(packArgs(closed)), 0);
  for (const file of [archiveOf(closed), manifestOf(closed)]) fs.utimesSync(file, new Date('2024-05-06T12:00:00Z'), new Date('2024-05-06T12:00:00Z'));
  const before = snapshot(parent);

  const result = expectStatus(run(['list', '--parent', parent]), 0);
  const line = (name, date, rest) => `"${name}": ${sizeOfFiles(path.join(parent, name))} bytes, newest file ${date}, ${rest}`;
  assert.deepEqual(lines(result.stdout).filter(text => text !== ''), [
    `Mailboxes below ${parent}:`,
    line('closed-run', '2024-05-06', 'no open ticket, archive: yes'),
    line('corrupt-run', '2024-01-02', 'ledger not readable, archive: no'),
    line('empty-run', '2024-01-02', 'ledger not readable, archive: no'),
    '"linked-run": not a mailbox',
    line('open-run', '2024-01-02', 'open ticket, archive: no, 1 file(s) dated in the future and not used'),
    '"plain-folder": not a mailbox',
  ]);
  expectStatus(run(['plan', '--mailbox', closed]), 0);
  expectStatus(run(['verify', '--mailbox', closed]), 0);
  assert.deepEqual(snapshot(parent), before);
});

test('list: half an archive is not an archive, and a folder that cannot be read is said', () => {
  const parent = temp();
  const mailbox = stub('one-run', parent).mailbox;
  write(mailbox, 'archive/one-run.tar.gz', 'half\n');
  fs.mkdirSync(path.join(mailbox, 'S1/locked'));
  fs.chmodSync(path.join(mailbox, 'S1/locked'), 0);
  const result = expectStatus(run(['list', '--parent', parent]), 0);
  assert.match(result.stdout, /^"one-run": \d+ bytes, .*, archive: no, not all of it can be read$/m);
});

test('list: the parent must be an absolute real folder', () => {
  const { parent, mailbox } = stub();
  fs.symlinkSync(parent, path.join(parent, 'self'));
  const cases = [
    ['.', /is not an absolute path/], [path.join(parent, 'self'), /is not its own real path/], [`${parent}/`, /is not its own real path/],
    [path.join(parent, 'absent'), /does not exist or cannot be read/], [path.join(mailbox, gate), /is not a folder/],
  ];
  for (const [value, message] of cases) {
    const result = expectStatus(run(['list', '--parent', value], { cwd: parent }), 1);
    assert.match(result.stderr, /^mailbox: refused: the --parent path /, value);
    assert.match(result.stderr, message, value);
  }
  expectStatus(run(['list', '--mailbox', mailbox]), 2);
});
