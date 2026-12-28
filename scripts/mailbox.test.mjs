// The mailbox helper (issue #76, sheet S6). Every mailbox here is a stub rendered at run time in a temporary folder of this file:
// no real mailbox is read. The tests run the script as a process; the few cases that a process cannot reach import the module.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';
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
  write(mailbox, 'checkouts/S2-code-bbbbbbb.manifest.txt', `# base ${commit('c')} tip ${commit('b')} (git archive)\n`);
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
