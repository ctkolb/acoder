import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, readlink, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import nodeTest, { describe } from 'node:test';
import * as runner from './mutants.mjs';
import { parseArguments, summarizeEvents, validateMutants } from './mutants.mjs';
import { withCleanup } from '../launcher/test/helpers/test-temp.mjs';

// Self-tests only share the machine (each builds its own package and TMPDIR), so they run four at a time. Registering
// through this function keeps G11 checked: a test without a finite time limit of its own stops the file from loading.
const registered = [];
const test = (name, options, fn) => {
  assert.ok(Number.isFinite(options?.timeout), `${name}: every self-test needs a finite timeout option`);
  registered.push([name, options, fn]);
};

const runnerPath = fileURLToPath(new URL('./mutants.mjs', import.meta.url));
const sha = text => createHash('sha256').update(text).digest('hex');
const attempt = fn => { try { return fn(); } catch (error) { return { thrown: String(error.message) }; } };

// The synthetic package every self-test builds in a temporary directory. `observe` records what each test run saw.
const calc = `import { spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
export const add = (a, b) => a + b;
export const mul = (a, b) => a * b;
export const work = () => 1;
export const later = () => Promise.resolve(1);
export const CASES = 2;
export const SKIP = false;
`;
const files = {
  'package.json': JSON.stringify({
    name: 'synthetic', private: true, type: 'module',
    scripts: { hook: 'node hook.mjs', 'scratch-hook': 'node scratch-hook.mjs' },
  }),
  // What a test run or a hook leaves in its temporary folder, and the named runs that wait so that their state can be read (#79).
  'scratch.mjs': `import { appendFileSync, existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
export function leave(kind, hold) {
  const name = process.env.MUTANT_NAME;
  const made = mkdtempSync(path.join(os.tmpdir(), 'left-'));
  writeFileSync(path.join(made, 'file'), 'x');
  appendFileSync(process.env.OBS + '/runs.jsonl', JSON.stringify({ kind, name, cwd: process.cwd(), temporary: os.tmpdir(), made }) + '\\n');
  if (!(hold ?? '').split(',').includes(name)) return;
  writeFileSync(process.env.FLAKE + '/held-' + name, String(process.pid));
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (const deadline = Date.now() + 15000; !existsSync(process.env.FLAKE + '/release') && Date.now() < deadline;) Atomics.wait(pause, 0, 0, 20);
  writeFileSync(process.env.FLAKE + '/woke-' + name, '1');
}
`,
  'scratch-hook.mjs': `import { leave } from './scratch.mjs';
leave('hook', process.env.HOLD_HOOK);
`,
  'test/scratch.test.mjs': `import test from 'node:test';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { leave } from '../scratch.mjs';
test('leaves a folder', () => {
  if (process.env.LOCKED) {
    const locked = mkdtempSync(path.join(os.tmpdir(), 'locked-'));
    mkdirSync(path.join(locked, 'inner'));
    writeFileSync(path.join(locked, 'inner', 'file'), 'x');
    symlinkSync(process.env.LOCKED, path.join(locked, 'linked'));
    chmodSync(path.join(locked, 'inner'), 0o500);
    chmodSync(locked, 0o500);
  }
  // A process in a group of its own, which the runner cannot stop, that writes its temporary folder again after each removal.
  const mark = process.env.FLAKE + '/writer';
  if (process.env.DETACH === process.env.MUTANT_NAME && !existsSync(mark)) {
    const writer = "const fs = require('node:fs'); const dir = process.argv[1]; const pause = new Int32Array(new SharedArrayBuffer(4));"
      + " for (const end = Date.now() + 60000; Date.now() < end; Atomics.wait(pause, 0, 0, 1)) { if (fs.existsSync(dir)) continue;"
      + " try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(dir + '/late', 'x'); } catch {} }";
    const child = spawn(process.execPath, ['-e', writer, os.tmpdir()], { detached: true, stdio: 'ignore' });
    child.unref();
    writeFileSync(mark, String(child.pid));
  }
  leave('test', process.env.HOLD);
});
`,
  'hook.mjs': `import { appendFileSync, readFileSync } from 'node:fs';
const name = process.env.MUTANT_NAME;
const log = process.env.HOOKS + '/hooks.log';
appendFileSync(log, name + ' ' + process.cwd() + '\\n');
appendFileSync(process.env.HOOKS + '/context.log', (process.env.NODE_TEST_CONTEXT ?? 'unset') + '\\n');
const count = readFileSync(log, 'utf8').split('\\n').filter(line => line.startsWith(name + ' ')).length;
if (name === process.env.FAIL_HOOK && count === Number(process.env.FAIL_HOOK_AT)) process.exit(3);
`,
  'src/calc.mjs': calc,
  'test/observe.mjs': `import { appendFileSync, lstatSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
export function observe() {
  if (process.env.RACE_OUT) writeFileSync(process.env.RACE_OUT, 'created by a test');
  if (!process.env.OBS) return;
  let modules = null;
  try { modules = lstatSync('node_modules').isSymbolicLink() ? realpathSync('node_modules') : 'directory'; } catch {}
  appendFileSync(process.env.OBS + '/obs.jsonl', JSON.stringify({
    name: process.env.MUTANT_NAME, probe: process.env.ACODER_PROBE ?? null,
    source: readFileSync('src/calc.mjs', 'utf8'), entries: readdirSync('.').sort(), modules,
  }) + '\\n');
}
`,
  'test/calc.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { add, work, later, CASES, SKIP } from '../src/calc.mjs';
import { observe } from './observe.mjs';
observe();
test('add adds', () => assert.equal(add(2, 3), 5));
test('add is commutative', () => assert.equal(add(1, 2), add(2, 1)));
test('work returns one', () => assert.equal(work(), 1));
test('later resolves', { skip: SKIP }, async () => assert.equal(await later(), 1));
for (let i = 0; i < CASES; i++) test('case ' + i, () => assert.ok(true));
`,
  'test/empty.test.mjs': '// no tests here\n',
  'test/skip.test.mjs': `import test from 'node:test';
test('only skipped', { skip: 'never runs' }, () => {});
`,
  'test/count.test.mjs': `import test from 'node:test';
import { existsSync, writeFileSync } from 'node:fs';
const seen = process.env.FLAKE + '/count-seen';
const again = existsSync(seen);
if (!again) writeFileSync(seen, '1');
test('count base', () => {});
if (again) test('count extra', () => {});
`,
  'test/grow.test.mjs': `import test from 'node:test';
import { existsSync, writeFileSync } from 'node:fs';
const seen = process.env.FLAKE + '/grow-seen';
const again = existsSync(seen);
if (!again) writeFileSync(seen, '1');
test('grow base', () => {});
if (again) test('grow extra', () => {});
`,
  'test/shrink.test.mjs': `import test from 'node:test';
import { existsSync, writeFileSync } from 'node:fs';
const seen = process.env.FLAKE + '/shrink-seen';
const again = existsSync(seen);
if (!again) writeFileSync(seen, '1');
test('shrink base', () => {});
if (!again) test('shrink extra', () => {});
`,
  // The next four files are the synthetic suites of the parallel run, the live lines, the heartbeat and the early stop.
  'test/rendezvous.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
test('rendezvous', () => {
  const peers = (process.env.PEERS ?? '').split(',').filter(Boolean);
  const me = process.env.MUTANT_NAME;
  if (!peers.includes(me)) return;
  writeFileSync(process.env.FLAKE + '/here-' + me, '1');
  const pause = new Int32Array(new SharedArrayBuffer(4));
  const missing = () => peers.filter(peer => !existsSync(process.env.FLAKE + '/here-' + peer));
  for (const deadline = Date.now() + 20000; missing().length > 0 && Date.now() < deadline;) Atomics.wait(pause, 0, 0, 20);
  assert.deepEqual(missing(), [], 'a peer never ran at the same time');
});
`,
  'test/gate.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
test('gate', () => {
  if (process.env.MUTANT_NAME !== process.env.GATED) return;
  const release = process.env.FLAKE + '/release';
  writeFileSync(process.env.FLAKE + '/gate-waiting', '1');
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (const deadline = Date.now() + 15000; !existsSync(release) && Date.now() < deadline;) Atomics.wait(pause, 0, 0, 20);
  assert.ok(existsSync(release), 'nothing was printed while this row ran');
});
`,
  'test/ordered.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { add, SKIP } from '../src/calc.mjs';
test('ordered zero', { skip: SKIP }, () => {});
test('ordered first', () => assert.equal(add(2, 3), 5));
test('ordered second', async () => {
  // A wait that lets the event loop run, so the failure of the test before it reaches the runner while this one hangs.
  if (process.env.HANG === process.env.MUTANT_NAME) await new Promise(resolve => setTimeout(resolve, 600000));
});
test('ordered third', () => {});
`,
  'test/pair.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
const mine = process.env.MUTANT_NAME === process.env.PAIR;
const flag = process.env.FLAKE + '/pair-' + process.env.MUTANT_NAME;
const again = existsSync(flag);
if (mine && !again) writeFileSync(flag, '1');
test('pair a', () => { if (mine && !again) assert.fail('the first run fails a'); });
test('pair b', () => { if (mine && again) assert.fail('the second run fails b'); });
`,
  'test/other.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
test('unrelated', () => {
  const flag = process.env.FLAKE + '/unrelated-' + process.env.MUTANT_NAME;
  if (process.env.FLAKE_UNRELATED === process.env.MUTANT_NAME && !existsSync(flag)) {
    writeFileSync(flag, '1');
    assert.fail('flaky assertion');
  }
});
`,
};

const CALC = 'test/calc.test.mjs';
const SCRATCH = 'test/scratch.test.mjs';
const RENDEZVOUS = 'test/rendezvous.test.mjs', GATE = 'test/gate.test.mjs', ORDERED = 'test/ordered.test.mjs', PAIR = 'test/pair.test.mjs';
const mutant = (name, patch = {}) => ({
  name, file: 'src/calc.mjs', anchor: 'a + b', replacement: 'a - b', modules: [CALC], expect: 'KILLED', why: 'add is asserted', ...patch,
});
const survivor = (name, patch = {}) => mutant(name, { anchor: 'a * b', replacement: 'a + b', why: 'mul has no test', ...patch });
const flaky = (kind, name = 'flaky') => mutant(name, {
  anchor: 'work = () => 1;', expect: 'EQUIVALENT', why: 'behaves like the original',
  replacement: `work = () => {
  const mark = process.env.FLAKE + '/' + process.env.MUTANT_NAME;
  const second = existsSync(mark);
  if (!second) writeFileSync(mark, '1');
  ${{ timeout: 'if (second) for (;;) {}', setup: "if (second) throw new Error('boom');", assertion: 'if (!second) return 2;' }[kind]}
  return 1;
};`,
});

async function fixture(t, { mutants = [], extra = {} } = {}) {
  const work = await mkdtemp(path.join(os.tmpdir(), 'acoder-mutants-test-'));
  const cleanups = []; // Run before the folder goes: they end what a failed test left running.
  // Every step runs, also after one failed, so the folder goes in any case.
  t.after(() => withCleanup(() => {}, [...cleanups, () => rm(work, { recursive: true, force: true })]));
  const fx = {
    cleanups,
    work, root: path.join(work, 'pkg'), tmp: path.join(work, 'tmp'), obs: path.join(work, 'obs'),
    flake: path.join(work, 'flake'), hooks: path.join(work, 'hooks'), out: path.join(work, 'result.json'),
    mutantsFile: path.join(work, 'mutants.json'), pids: path.join(work, 'pids'),
  };
  for (const dir of ['tmp', 'obs', 'flake', 'hooks']) await mkdir(fx[dir]);
  const all = { ...files, 'test/pristine.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
test('source is pristine', () => {
  assert.equal(createHash('sha256').update(readFileSync('src/calc.mjs')).digest('hex'), '${sha(calc)}');
});
`, ...extra };
  for (const [name, text] of Object.entries(all)) {
    await mkdir(path.dirname(path.join(fx.root, name)), { recursive: true });
    await writeFile(path.join(fx.root, name), text);
  }
  await mkdir(path.join(fx.root, 'node_modules/dep'), { recursive: true });
  await writeFile(path.join(fx.root, 'node_modules/dep/index.mjs'), 'export default 1;\n');
  await mkdir(path.join(fx.root, '.git'));
  await writeFile(path.join(fx.root, '.git/HEAD'), 'ref: refs/heads/none\n');
  await writeFile(fx.mutantsFile, JSON.stringify(mutants));
  fx.setMutants = list => writeFile(fx.mutantsFile, typeof list === 'string' ? list : JSON.stringify(list));
  return fx;
}

const standard = fx => ['--mutants', fx.mutantsFile, '--out', fx.out, '--root', fx.root];

// Runs the runner asynchronously: a blocking spawnSync would stop the other self-tests (and their time limits) running.
function execute(fx, args = standard(fx), { env = {}, cwd = fx.work, onOutput = null, nodeArgs = [], onChild = null } = {}) {
  const inherited = { ...process.env }; // Under `node --test` this includes NODE_TEST_CONTEXT, which the runner must drop.
  return new Promise(resolve => {
    const child = spawn(process.execPath, [...nodeArgs, runnerPath, ...args], {
      cwd, env: { ...inherited, TMPDIR: fx.tmp, OBS: fx.obs, FLAKE: fx.flake, HOOKS: fx.hooks, PIDS: fx.pids, ...env }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const output = { stdout: '', stderr: '' };
    for (const stream of ['stdout', 'stderr']) child[stream].setEncoding('utf8').on('data', chunk => { output[stream] += chunk; if (stream === 'stdout') onOutput?.(output.stdout); });
    const timer = setTimeout(() => child.kill('SIGTERM'), 100_000);
    onChild?.(child);
    child.on('close', (status, signal) => { clearTimeout(timer); resolve({ status, signal, ...output }); });
  });
}

async function resultOf(fx, run) {
  assert.ok(existsSync(fx.out), `no result file; exit ${run.status}; stderr: ${run.stderr}`);
  return JSON.parse(await readFile(fx.out, 'utf8'));
}

const byName = (result, name) => result.mutants.find(m => m.name === name);

async function snapshot(dir) {
  const rows = [];
  async function visit(current) {
    for (const entry of (await readdir(current)).sort()) {
      const file = path.join(current, entry);
      const info = await lstat(file);
      const label = path.relative(dir, file);
      if (info.isSymbolicLink()) rows.push(`${label} link ${await readlink(file)}`);
      else if (info.isDirectory()) { rows.push(`${label} dir ${info.mode}`); await visit(file); }
      else rows.push(`${label} file ${info.mode} ${info.mtimeMs} ${sha(await readFile(file))}`);
    }
  }
  await visit(dir);
  return rows;
}

async function observations(fx) {
  const text = await readFile(path.join(fx.obs, 'obs.jsonl'), 'utf8').catch(() => '');
  return text.split('\n').filter(Boolean).map(line => JSON.parse(line));
}

function assertRefused(fx, run, before, after) {
  assert.equal(run.status, 2, `expected exit code 2; stderr: ${run.stderr}`);
  assert.equal(run.stderr.endsWith('\n') && run.stderr.trim().split('\n').length, 1, `one line on stderr, got: ${JSON.stringify(run.stderr)}`);
  assert.deepEqual(after, before, 'the root changed');
}

test('mutants: command line errors are exit code 2 with one line and no other effect', { timeout: 60_000 }, async t => {
  const fx = await fixture(t, { mutants: [mutant('kill')] });
  const before = await snapshot(fx.root);
  await writeFile(path.join(fx.work, 'existing.json'), 'precious bytes');
  const out = ['--out', fx.out];
  const cases = {
    'no arguments': [],
    'unknown flag': [...standard(fx), '--bogus', '1'],
    'positional argument': [...standard(fx), 'extra'],
    'missing --mutants': [...out, '--root', fx.root],
    'missing --out': ['--mutants', fx.mutantsFile, '--root', fx.root],
    'flag without a value': ['--mutants', fx.mutantsFile, '--out'],
    'repeated flag': [...standard(fx), '--out', path.join(fx.work, 'other.json')],
    'zero time limit': [...standard(fx), '--timeout-seconds', '0'],
    'negative time limit': [...standard(fx), '--timeout-seconds', '-5'],
    'non-numeric time limit': [...standard(fx), '--timeout-seconds', 'soon'],
    'fractional time limit': [...standard(fx), '--timeout-seconds', '1.5'],
    'unreadable mutants file': ['--mutants', path.join(fx.work, 'absent.json'), ...out, '--root', fx.root],
    'mutants file is a directory': ['--mutants', fx.tmp, ...out, '--root', fx.root],
    'root is missing': ['--mutants', fx.mutantsFile, ...out, '--root', path.join(fx.work, 'absent')],
    'out parent is missing': ['--mutants', fx.mutantsFile, '--out', path.join(fx.work, 'absent/result.json'), '--root', fx.root],
    'existing out file': ['--mutants', fx.mutantsFile, '--out', path.join(fx.work, 'existing.json'), '--root', fx.root],
  };
  for (const [label, args] of Object.entries(cases)) {
    const run = await execute(fx, args);
    assertRefused(fx, run, before, await snapshot(fx.root));
    assert.deepEqual(await readdir(fx.tmp), [], `${label}: temporary copies were left behind`);
    assert.equal(existsSync(fx.out), false, `${label}: wrote the result file`);
  }
  assert.equal(await readFile(path.join(fx.work, 'existing.json'), 'utf8'), 'precious bytes');
});

test('mutants: the root and the time limit take their documented defaults', { timeout: 10_000 }, () => {
  const parsed = attempt(() => parseArguments(['--mutants', 'm.json', '--out', 'o.json']));
  assert.equal(parsed.root, process.cwd());
  assert.equal(parsed.timeoutSeconds, 120);
  assert.equal(parsed.afterEachScript ?? null, null);
  const named = attempt(() => parseArguments(['--mutants', 'm.json', '--out', 'o.json', '--timeout-seconds', '7', '--after-each-script', 'clean']));
  assert.equal(named.timeoutSeconds, 7);
  assert.equal(named.afterEachScript, 'clean');
});

test('mutants: the mutants file shape is validated before anything runs', { timeout: 60_000 }, async t => {
  const fx = await fixture(t);
  const before = await snapshot(fx.root);
  const good = mutant('good');
  const without = field => { const copy = { ...good }; delete copy[field]; return copy; };
  const shapes = {
    'invalid JSON': '{not json',
    'not a list': { name: 'x' },
    'empty list': [],
    'entry is not an object': ['kill'],
    'entry is null': [null],
    'extra field': [{ ...good, extra: 1 }],
    ...Object.fromEntries(['name', 'file', 'anchor', 'replacement', 'modules', 'expect', 'why'].map(f => [`missing ${f}`, [without(f)]])),
    'duplicate names': [good, mutant('good', { replacement: 'a * b' })],
    'name of the neutral control': [mutant('neutral-control')],
    'empty name': [{ ...good, name: '' }],
    'name is not a string': [{ ...good, name: 7 }],
    'absolute file': [{ ...good, file: path.join(fx.root, 'src/calc.mjs') }],
    'file with ..': [{ ...good, file: 'src/../../outside.mjs' }],
    'file is empty': [{ ...good, file: '' }],
    'empty anchor': [{ ...good, anchor: '' }],
    'replacement is not a string': [{ ...good, replacement: 3 }],
    'modules not a list': [{ ...good, modules: CALC }],
    'modules empty': [{ ...good, modules: [] }],
    'module is not a string': [{ ...good, modules: [3] }],
    'absolute module': [{ ...good, modules: [path.join(fx.root, CALC)] }],
    'module with ..': [{ ...good, modules: ['../x.test.mjs'] }],
    'module that looks like a flag': [{ ...good, modules: ['--eval'] }],
    'module with glob characters': [{ ...good, modules: ['test/*.test.mjs'] }],
    'duplicate module': [{ ...good, modules: [CALC, CALC] }],
    'expect is neither KILLED nor EQUIVALENT': [{ ...good, expect: 'SURVIVED' }],
    'why is not a string': [{ ...good, why: null }],
  };
  for (const [label, shape] of Object.entries(shapes)) {
    await fx.setMutants(shape);
    const run = await execute(fx);
    assert.equal(run.status, 2, `${label}: expected exit code 2, got ${run.status}; stderr: ${run.stderr}`);
    assert.equal(run.stderr.trim().split('\n').length, 1, `${label}: one line on stderr, got ${JSON.stringify(run.stderr)}`);
    assert.equal(existsSync(fx.out), false, `${label}: wrote the result file`);
    assert.deepEqual(await readdir(fx.tmp), [], `${label}: temporary copies were left behind`);
  }
  assert.deepEqual(await snapshot(fx.root), before);
});

test('mutants: a zero-test and a skip-only module are INVALID', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [
    mutant('zero', { modules: ['test/empty.test.mjs'] }),
    mutant('skip-only', { modules: ['test/skip.test.mjs'] }),
    mutant('one-bad-module', { modules: [CALC, 'test/empty.test.mjs'] }),
    mutant('missing-module', { modules: ['test/absent.test.mjs'] }),
    mutant('fine'),
  ] });
  const run = await execute(fx);
  const result = await resultOf(fx, run);
  for (const name of ['zero', 'skip-only', 'one-bad-module', 'missing-module']) {
    const found = byName(result, name);
    assert.equal(found.result, 'INVALID', name);
    assert.equal(found.detail, 'baseline', name);
    assert.deepEqual(found.runs, [], `${name} must not run a test`);
  }
  assert.equal(byName(result, 'fine').result, 'KILLED');
  assert.equal(result.baseline.length, 2);
  assert.equal(run.status, 1);
});

test('mutants: a hanging test is INVALID by timeout', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [mutant('hang', {
    anchor: 'work = () => 1;',
    replacement: `work = () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  writeFileSync(process.env.PIDS, process.pid + ' ' + child.pid);
  for (;;) {}
};`,
  })] });
  const run = await execute(fx, [...standard(fx), '--timeout-seconds', '5']);
  const result = await resultOf(fx, run);
  const found = byName(result, 'hang');
  assert.equal(found.result, 'INVALID');
  assert.equal(found.detail, 'timeout');
  assert.equal(found.reruns, 0);
  assert.equal(found.runs.length, 1);
  assert.equal(run.status, 1);
  const pids = (await readFile(fx.pids, 'utf8')).split(' ').map(Number);
  assert.equal(pids.length, 2);
  for (const pid of pids) {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && attempt(() => process.kill(pid, 0)) === true) await new Promise(r => setTimeout(r, 50));
    assert.equal(attempt(() => process.kill(pid, 0)).thrown?.includes('ESRCH'), true, `process ${pid} of the hanging run is still alive`);
  }
  assert.deepEqual(await readdir(fx.tmp), [], 'the copy was not removed after the timeout');
});

test('mutants: known assertion kill', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [mutant('add-minus')] });
  const run = await execute(fx);
  const result = await resultOf(fx, run);
  const found = byName(result, 'add-minus');
  assert.equal(run.status, 0, run.stderr);
  assert.equal(found.result, 'KILLED');
  assert.equal(found.detail, null);
  assert.ok(found.assertion_failures >= 1);
  assert.ok(found.failing_tests.some(name => name.includes('add adds')), JSON.stringify(found.failing_tests));
  assert.equal(found.runs.length, 2);
  assert.equal(found.reruns, 1);
  assert.deepEqual(found.runs[0].failing_tests, found.runs[1].failing_tests);
  assert.equal(typeof found.first_failure, 'string');
  const [first, second] = result.baseline;
  for (const baseline of [first, second]) {
    assert.deepEqual([baseline.exit_code, baseline.fail, baseline.skipped, baseline.cancelled], [0, 0, 0, 0]);
    assert.equal(baseline.tests, baseline.pass);
    assert.ok(baseline.tests >= 5);
  }
  assert.deepEqual(first, second);
  assert.equal(found.tests, first.tests, 'a kill runs the same number of tests as the baseline');
});

test('mutants: survivor is rerun and reported', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [survivor('mul-plus')] });
  const run = await execute(fx);
  const result = await resultOf(fx, run);
  const found = byName(result, 'mul-plus');
  assert.equal(found.result, 'SURVIVED');
  assert.equal(found.reruns, 1);
  assert.equal(found.runs.length, 2);
  assert.deepEqual(found.runs.map(r => r.exit_code), [0, 0]);
  assert.deepEqual(found.failing_tests, []);
  assert.equal(found.assertion_failures, 0);
  assert.equal(result.summary.survived, 1);
  assert.equal(result.summary.unexpected, 1, 'a survivor that was expected to be killed is unexpected');
  assert.equal(run.status, 1);
});

test('mutants: missing and duplicate anchors are INVALID', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [
    mutant('absent-anchor', { anchor: 'no such text' }),
    mutant('duplicate-anchor', { anchor: 'export const' }),
    mutant('missing-file', { file: 'src/absent.mjs' }),
    mutant('no-op', { replacement: 'a + b' }),
    mutant('through-link', { file: 'src/link.mjs' }),
    mutant('real-kill'),
  ] });
  const outside = path.join(fx.work, 'outside.mjs');
  await writeFile(outside, 'export const add = (a, b) => a + b;\n');
  await symlink(outside, path.join(fx.root, 'src/link.mjs'));
  const run = await execute(fx);
  const result = await resultOf(fx, run);
  for (const name of ['absent-anchor', 'duplicate-anchor', 'missing-file', 'no-op', 'through-link']) {
    assert.equal(byName(result, name).result, 'INVALID', name);
    assert.equal(byName(result, name).detail, 'anchor', name);
    assert.deepEqual(byName(result, name).runs, [], `${name} must not run a test`);
  }
  assert.equal(await readFile(outside, 'utf8'), 'export const add = (a, b) => a + b;\n', 'a mutation reached outside the copy');
  assert.equal(byName(result, 'real-kill').result, 'KILLED');
  assert.equal(run.status, 1);
});

test('mutants: a load error is INVALID, not KILLED', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [
    mutant('syntax-error', { replacement: 'a +* b' }),
    mutant('missing-import', { anchor: 'export const CASES = 2;', replacement: "import 'node:no-such-module';\nexport const CASES = 2;" }),
    mutant('throws-at-load', { anchor: 'export const CASES = 2;', replacement: "throw new Error('load');\nexport const CASES = 2;" }),
    mutant('throws-in-test', { anchor: 'work = () => 1;', replacement: "work = () => { throw new TypeError('not an assertion'); };" }),
  ] });
  const run = await execute(fx);
  const result = await resultOf(fx, run);
  for (const name of ['syntax-error', 'missing-import', 'throws-at-load', 'throws-in-test']) {
    assert.equal(byName(result, name).result, 'INVALID', name);
    assert.equal(byName(result, name).detail, 'setup', name);
    assert.equal(byName(result, name).assertion_failures, 0, name);
  }
  assert.equal(run.status, 1);
});

test('mutants: an assertion failure next to another kind of failure is INVALID, not KILLED', { timeout: 100_000 }, async t => {
  const both = 'export const add = (a, b) => a + b;\nexport const mul = (a, b) => a * b;\nexport const work = () => 1;';
  const fx = await fixture(t, { mutants: [mutant('assertion-and-throw', {
    anchor: both,
    replacement: "export const add = (a, b) => a - b;\nexport const mul = (a, b) => a * b;\nexport const work = () => { throw new Error('not an assertion'); };",
  })] });
  const run = await execute(fx);
  const found = byName(await resultOf(fx, run), 'assertion-and-throw');
  assert.equal(found.result, 'INVALID');
  assert.equal(found.detail, 'setup');
  assert.ok(found.assertion_failures >= 1, 'the assertion failure is still recorded');
  assert.equal(run.status, 1);
});

test('mutants: an ordinary error that carries the assertion code is INVALID, not KILLED', { timeout: 100_000 }, async t => {
  const forge = "const error = new Error('forged'); error.code = 'ERR_ASSERTION'; throw error;";
  const fx = await fixture(t, { mutants: [
    mutant('forged-code', { anchor: 'work = () => 1;', replacement: `work = () => { ${forge} };` }),
    mutant('real-assertion'),
  ] });
  const run = await execute(fx);
  const result = await resultOf(fx, run);
  const forged = byName(result, 'forged-code');
  assert.equal(forged.result, 'INVALID');
  assert.equal(forged.detail, 'setup');
  assert.equal(forged.assertion_failures, 0, 'a writable code property is not an assertion failure');
  assert.equal(byName(result, 'real-assertion').result, 'KILLED', 'a failure from the assertion library still kills');
  assert.equal(run.status, 1);
});

test('mutants: a module that is or passes through a symbolic link is refused before any test runs', { timeout: 60_000 }, async t => {
  const fx = await fixture(t, { mutants: [mutant('kill')] });
  const outside = path.join(fx.work, 'outside');
  const sentinel = path.join(fx.work, 'sentinel');
  await mkdir(outside);
  await writeFile(path.join(outside, 'outside.test.mjs'), `import test from 'node:test';
import { writeFileSync } from 'node:fs';
writeFileSync(process.env.SENTINEL, 'a test outside the copy ran');
test('outside', () => {});
`);
  await symlink(path.join(outside, 'outside.test.mjs'), path.join(fx.root, 'test/link.test.mjs'));
  await symlink('calc.test.mjs', path.join(fx.root, 'test/alias.test.mjs'));
  await symlink(outside, path.join(fx.root, 'linked'));
  const before = await snapshot(fx.root);
  const cases = {
    'a linked test file': 'test/link.test.mjs',
    'a link to a file inside the root': 'test/alias.test.mjs',
    'a linked directory': 'linked/outside.test.mjs',
  };
  for (const [label, module] of Object.entries(cases)) {
    await fx.setMutants([mutant('kill'), mutant('linked', { modules: [CALC, module] })]);
    const run = await execute(fx, standard(fx), { env: { SENTINEL: sentinel } });
    assertRefused(fx, run, before, await snapshot(fx.root));
    assert.match(run.stderr, /symbolic link/, label);
    assert.equal(existsSync(sentinel), false, `${label}: a test outside the copy ran`);
    assert.equal(existsSync(fx.out), false, `${label}: wrote the result file`);
    assert.deepEqual(await readdir(fx.tmp), [], `${label}: temporary copies were left behind`);
  }
});

test('mutants: a root that contains the temporary directory is refused cleanly', { timeout: 60_000 }, async t => {
  const fx = await fixture(t, { mutants: [mutant('kill')] });
  await mkdir(path.join(fx.root, 'tmp/deeper'), { recursive: true });
  const before = await snapshot(fx.root);
  const cases = { 'TMPDIR inside the root': path.join(fx.root, 'tmp'), 'TMPDIR deep inside the root': path.join(fx.root, 'tmp/deeper'), 'TMPDIR is the root': fx.root };
  for (const [label, tmpdir] of Object.entries(cases)) {
    const run = await execute(fx, standard(fx), { env: { TMPDIR: tmpdir } });
    assertRefused(fx, run, before, await snapshot(fx.root));
    assert.match(run.stderr, /TMPDIR/, `${label}: the line names the cause`);
    assert.equal(existsSync(fx.out), false, `${label}: wrote the result file`);
  }
  const outside = await execute(fx);
  assert.equal(outside.status, 0, `a TMPDIR outside the root works: ${outside.stderr}`);
});

test('mutants: a result file that appears during the run is never overwritten', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [mutant('kill')] });
  const run = await execute(fx, standard(fx), { env: { RACE_OUT: fx.out } });
  assert.equal(run.status, 2, run.stderr);
  assert.equal(run.stderr.trim().split('\n').length, 1);
  assert.equal(await readFile(fx.out, 'utf8'), 'created by a test');
  assert.deepEqual(await readdir(fx.tmp), [], 'the copies were removed');
});

test('mutants: fewer tests, more tests and skipped tests than the baseline are INVALID', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [
    mutant('fewer', { anchor: 'CASES = 2;', replacement: 'CASES = 1;' }),
    mutant('more', { anchor: 'CASES = 2;', replacement: 'CASES = 3;' }),
    mutant('skipped', { anchor: 'SKIP = false;', replacement: 'SKIP = true;' }),
    mutant('exits-early', { anchor: 'work = () => 1;', replacement: 'work = () => process.exit(0);' }),
  ] });
  const run = await execute(fx);
  const result = await resultOf(fx, run);
  for (const name of ['fewer', 'more', 'skipped', 'exits-early']) {
    assert.equal(byName(result, name).result, 'INVALID', name);
    assert.equal(byName(result, name).detail, 'setup', name);
  }
  assert.equal(run.status, 1);
});

test('mutants: cancelled tests are counted and are not assertion failures', { timeout: 10_000 }, () => {
  const event = (name, extra) => ({ type: 'fail', name, nesting: 0, file: '/r/a.test.mjs', fileLevel: false, suite: false, skip: false, todo: false, ...extra });
  const summary = attempt(() => summarizeEvents([
    event('passes', { type: 'pass' }),
    event('cancelled', { failureType: 'cancelledByParent', assertion: false, message: 'Promise resolution is still pending' }),
    event('asserts', { failureType: 'testCodeFailure', assertion: true, message: 'x' }),
    event('skipped', { type: 'pass', skip: true }),
    event('suite wrapper', { suite: true, failureType: 'subtestsFailed', assertion: false }),
  ]));
  assert.deepEqual([summary.tests, summary.pass, summary.fail, summary.skipped, summary.cancelled], [4, 1, 1, 1, 1]);
  assert.equal(summary.assertion_failures, 1);
  assert.deepEqual(summary.failing_tests.length, 1);
});

test('mutants: the root is unchanged', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [
    mutant('kill'), survivor('survive'),
    mutant('bad-anchor', { anchor: 'nothing like it' }),
    mutant('bad-load', { replacement: 'a +* b' }),
  ] });
  await mkdir(path.join(fx.root, 'sub/dir'), { recursive: true });
  await writeFile(path.join(fx.root, 'sub/dir/data.txt'), 'data\n');
  const before = await snapshot(fx.root);
  const run = await execute(fx);
  const result = await resultOf(fx, run);
  assert.deepEqual(result.mutants.map(m => m.result), ['KILLED', 'SURVIVED', 'INVALID', 'INVALID']);
  assert.deepEqual(await snapshot(fx.root), before);
  assert.deepEqual(await readdir(fx.tmp), [], 'disposable copies were not removed');
  const seen = await observations(fx);
  assert.ok(seen.length >= 6);
  for (const entry of seen) {
    assert.equal(entry.entries.includes('.git'), false, 'the copy must exclude .git');
    assert.equal(entry.modules, await realpathOf(path.join(fx.root, 'node_modules')), 'the copy links node_modules to the root');
  }
});

async function realpathOf(file) {
  const { realpath } = await import('node:fs/promises');
  return realpath(file);
}

test('mutants: neutral control survives', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [mutant('kill')] });
  const run = await execute(fx);
  const result = await resultOf(fx, run);
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(result.control, { result: 'SURVIVED' });
  assert.deepEqual(result.mutants.map(m => m.name), ['kill'], 'the control is not listed among the mutants');
  const control = (await observations(fx)).filter(entry => entry.name === 'neutral-control');
  assert.equal(control.length, 2, 'the control runs twice');
  for (const entry of control) {
    assert.ok(entry.source.startsWith(calc), 'the control keeps the original text');
    const added = entry.source.slice(calc.length);
    assert.match(added, /^\/\/.*\n?$/, 'the control appends exactly one comment line');
  }
});

test('mutants: a broken control invalidates the run', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [
    mutant('kill', { modules: [CALC, 'test/pristine.test.mjs'] }),
    survivor('survive', { modules: [CALC, 'test/pristine.test.mjs'] }),
  ] });
  const run = await execute(fx);
  const result = await resultOf(fx, run);
  assert.notEqual(result.control.result, 'SURVIVED');
  for (const found of result.mutants) {
    assert.equal(found.result, 'INVALID', found.name);
    assert.equal(found.detail, 'control', found.name);
  }
  assert.equal(result.summary.killed + result.summary.survived + result.summary.equivalent, 0);
  assert.equal(run.status, 1);
});

test('mutants: a control that cannot run because no module has a valid baseline makes every result INVALID with detail control', { timeout: 60_000 }, async t => {
  const fx = await fixture(t, { mutants: [
    mutant('zero', { modules: ['test/empty.test.mjs'] }),
    mutant('skip-only', { modules: ['test/skip.test.mjs'] }),
    mutant('missing-module', { modules: ['test/absent.test.mjs'] }),
  ] });
  const run = await execute(fx);
  const result = await resultOf(fx, run);
  assert.deepEqual(result.control, { result: 'INVALID' });
  for (const found of result.mutants) {
    assert.equal(found.result, 'INVALID', found.name);
    assert.equal(found.detail, 'control', found.name);
    assert.deepEqual(found.runs, [], `${found.name} must not run a test`);
    assert.match(found.first_failure, /no module has a valid baseline/, found.name);
  }
  assert.equal(result.summary.invalid, 3);
  assert.equal(run.status, 1);
});

test('mutants: an expected EQUIVALENT that is killed is unexpected', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [
    mutant('claimed-equivalent', { expect: 'EQUIVALENT', why: 'believed harmless' }),
    survivor('real-equivalent', { expect: 'EQUIVALENT', why: 'mul has no caller' }),
    survivor('no-reason', { expect: 'EQUIVALENT', why: '  ' }),
  ] });
  const run = await execute(fx);
  const result = await resultOf(fx, run);
  assert.equal(byName(result, 'claimed-equivalent').result, 'KILLED');
  assert.equal(byName(result, 'real-equivalent').result, 'EQUIVALENT');
  assert.equal(byName(result, 'no-reason').result, 'SURVIVED', 'EQUIVALENT needs a reason');
  assert.deepEqual(result.summary, { killed: 1, survived: 1, equivalent: 1, invalid: 0, unexpected: 2 });
  assert.equal(run.status, 1);
});

function assertSchema(result, fx) {
  const keys = value => Object.keys(value).sort();
  assert.deepEqual(keys(result), ['baseline', 'control', 'format', 'mutants', 'root', 'summary']);
  assert.equal(result.format, 'acoder-mutants-result/1');
  assert.equal(result.root, fx.root);
  assert.equal(result.baseline.length, 2);
  const counts = ['tests', 'pass', 'fail', 'skipped', 'cancelled'];
  for (const baseline of result.baseline) {
    assert.deepEqual(keys(baseline), ['cancelled', 'exit_code', 'fail', 'modules', 'pass', 'skipped', 'tests']);
    assert.ok(Array.isArray(baseline.modules) && baseline.modules.every(m => typeof m === 'string'));
    for (const field of [...counts, 'exit_code']) assert.equal(Number.isInteger(baseline[field]), true, field);
  }
  assert.deepEqual(keys(result.control), ['result']);
  assert.deepEqual(keys(result.summary), ['equivalent', 'invalid', 'killed', 'survived', 'unexpected']);
  for (const value of Object.values(result.summary)) assert.equal(Number.isInteger(value), true);
  for (const found of result.mutants) {
    assert.deepEqual(keys(found), ['assertion_failures', 'detail', 'expect', 'failing_tests', 'file', 'first_failure', 'name', 'reruns', 'result', 'runs', 'tests']);
    assert.ok(['KILLED', 'SURVIVED', 'EQUIVALENT', 'INVALID'].includes(found.result));
    assert.ok(found.detail === null || typeof found.detail === 'string');
    assert.ok(found.first_failure === null || typeof found.first_failure === 'string');
    assert.ok(found.failing_tests.every(name => typeof name === 'string'));
    for (const field of ['tests', 'assertion_failures', 'reruns']) assert.equal(Number.isInteger(found[field]), true, field);
    for (const entry of found.runs) {
      assert.deepEqual(keys(entry), ['assertion_failures', 'cancelled', 'exit_code', 'fail', 'failing_tests', 'pass', 'skipped', 'stopped_early', 'tests']);
      assert.equal(typeof entry.stopped_early, 'boolean', 'stopped_early');
      for (const field of [...counts, 'exit_code', 'assertion_failures']) assert.equal(Number.isInteger(entry[field]), true, field);
    }
  }
}

test('mutants: the result file matches the schema and the exit code rule', { timeout: 120_000 }, async t => {
  const fx = await fixture(t, { mutants: [
    mutant('kill'),
    survivor('equivalent', { expect: 'EQUIVALENT', why: 'mul has no caller' }),
  ] });
  const run = await execute(fx);
  const result = await resultOf(fx, run);
  assertSchema(result, fx);
  assert.deepEqual(result.summary, { killed: 1, survived: 0, equivalent: 1, invalid: 0, unexpected: 0 });
  assert.equal(run.status, 0, 'everything equals its expectation');
  assert.equal((await execute(fx)).status, 2, 'a second run refuses the existing result file');

  await rm(fx.out);
  await fx.setMutants([mutant('kill'), mutant('bad-anchor', { anchor: 'nothing like it' })]);
  const withInvalid = await execute(fx);
  assert.equal(withInvalid.status, 1, 'an INVALID result fails the run');
  assert.equal((await resultOf(fx, withInvalid)).summary.invalid, 1);

  await rm(fx.out);
  await fx.setMutants([mutant('kill'), survivor('unexpected-survivor')]);
  const unexpected = await execute(fx);
  assert.equal(unexpected.status, 1, 'an unexpected result fails the run');
  assert.deepEqual((await resultOf(fx, unexpected)).summary, { killed: 1, survived: 1, equivalent: 0, invalid: 0, unexpected: 1 });
});

test('mutants: the caller environment and MUTANT_NAME reach every test run', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [mutant('kill'), survivor('survive')] });
  const run = await execute(fx, standard(fx), { env: { ACODER_PROBE: 'probe-value' } });
  await resultOf(fx, run);
  const seen = await observations(fx);
  assert.deepEqual(seen.map(entry => entry.name).sort(), [
    'baseline-1', 'baseline-2', 'kill', 'kill', 'neutral-control', 'neutral-control', 'survive', 'survive',
  ]);
  assert.ok(seen.every(entry => entry.probe === 'probe-value'));
});

test('mutants: NODE_TEST_CONTEXT is removed from the test runs and the hook, and the baseline stays valid', { timeout: 60_000 }, async t => {
  const fx = await fixture(t, { mutants: [mutant('kill')] });
  const run = await execute(fx, [...standard(fx), '--after-each-script', 'hook'], { env: { NODE_TEST_CONTEXT: 'child-v8', ACODER_PROBE: 'kept' } });
  const result = await resultOf(fx, run);
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(result.control, { result: 'SURVIVED' });
  assert.equal(byName(result, 'kill').result, 'KILLED');
  // `node --test` sets the marker itself for the files it starts, so the files cannot show what the runner passed on:
  // with the marker inherited, the nested `node --test` reports nothing usable and the baseline is INVALID.
  assert.ok(result.baseline.every(baseline => baseline.exit_code === 0 && baseline.fail === 0 && baseline.tests > 0));
  const seen = await observations(fx);
  assert.equal(seen.length, 6, 'two baseline runs, two control runs and two runs of the mutant');
  for (const entry of seen) {
    assert.equal(entry.probe, 'kept', `${entry.name}: another caller variable was not passed`);
  }
  const hooks = (await readFile(path.join(fx.hooks, 'context.log'), 'utf8')).trim().split('\n');
  assert.deepEqual(hooks, Array(6).fill('unset'), 'the hook saw NODE_TEST_CONTEXT');
});

test('mutants: --after-each-script runs after every test run, in the root, with MUTANT_NAME', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [mutant('kill'), mutant('bad-anchor', { anchor: 'nothing like it' })] });
  const run = await execute(fx, [...standard(fx), '--after-each-script', 'hook']);
  const result = await resultOf(fx, run);
  assert.equal(run.status, 1);
  const log = (await readFile(path.join(fx.hooks, 'hooks.log'), 'utf8')).trim().split('\n');
  const root = await realpathOf(fx.root);
  assert.deepEqual(log.map(line => line.split(' ')[0]).sort(), [
    'baseline-1', 'baseline-2', 'kill', 'kill', 'neutral-control', 'neutral-control',
  ]);
  for (const line of log) assert.equal(line.slice(line.indexOf(' ') + 1), root);
  assert.equal(byName(result, 'kill').result, 'KILLED');

  for (const [at, expectedRuns] of [[1, 1], [2, 2]]) {
    await rm(fx.out);
    await fx.setMutants([survivor('failing-hook', { expect: 'EQUIVALENT', why: 'mul has no caller' })]);
    const failing = await execute(fx, [...standard(fx), '--after-each-script', 'hook'], { env: { FAIL_HOOK: 'failing-hook', FAIL_HOOK_AT: String(at) } });
    const found = byName(await resultOf(fx, failing), 'failing-hook');
    assert.equal(found.result, 'INVALID');
    assert.match(found.detail, /^hook/);
    assert.equal(found.runs.length, expectedRuns);
    assert.equal(failing.status, 1);
    await writeFile(path.join(fx.hooks, 'hooks.log'), '');
  }
});

test('mutants-flaky: an unrelated assertion that fails once is INVALID, not KILLED', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [
    mutant('killed-but-flaky', { modules: [CALC, 'test/other.test.mjs'] }),
    flaky('assertion', 'fails-once'),
    mutant('steady-kill', { modules: [CALC, 'test/other.test.mjs'] }),
  ] });
  const run = await execute(fx, standard(fx), { env: { FLAKE_UNRELATED: 'killed-but-flaky' } });
  const result = await resultOf(fx, run);
  const found = byName(result, 'killed-but-flaky');
  assert.equal(found.result, 'INVALID');
  assert.equal(found.detail, 'unstable');
  assert.equal(found.runs.length, 2);
  assert.notDeepEqual(found.runs[0].failing_tests, found.runs[1].failing_tests);
  assert.equal(byName(result, 'fails-once').result, 'INVALID', 'a pass followed by a failure is unstable');
  assert.equal(byName(result, 'fails-once').detail, 'unstable');
  assert.equal(byName(result, 'steady-kill').result, 'KILLED');
  assert.equal(run.status, 1);
});

test('mutants-flaky: baseline runs that disagree in counts make dependent mutants INVALID', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [
    mutant('depends-on-count', { modules: [CALC, 'test/count.test.mjs'] }),
    mutant('independent'),
  ] });
  // The scenario is that the second baseline run sees what the first one left behind: the runs go one after the other.
  const run = await execute(fx, [...standard(fx), '--jobs', '1']);
  const result = await resultOf(fx, run);
  assert.equal(byName(result, 'depends-on-count').result, 'INVALID');
  assert.equal(byName(result, 'depends-on-count').detail, 'baseline');
  assert.equal(byName(result, 'independent').result, 'KILLED');
  assert.notEqual(result.baseline[0].tests, result.baseline[1].tests, 'both baseline runs are recorded');
});

test('mutants-flaky: baseline counts that move in opposite directions are compared per module', { timeout: 100_000 }, async t => {
  const GROW = 'test/grow.test.mjs', SHRINK = 'test/shrink.test.mjs';
  const fx = await fixture(t, { mutants: [
    mutant('depends-on-both', { modules: [GROW, SHRINK] }),
    mutant('depends-on-grow', { modules: [CALC, GROW] }),
    mutant('depends-on-shrink', { modules: [CALC, SHRINK] }),
    mutant('independent'),
  ] });
  // As above: the second baseline run must come after the first.
  const run = await execute(fx, [...standard(fx), '--jobs', '1']);
  const result = await resultOf(fx, run);
  const [first, second] = result.baseline;
  assert.equal(first.tests, second.tests, 'the totals over all modules are equal, so only a per-module comparison can notice');
  for (const name of ['depends-on-both', 'depends-on-grow', 'depends-on-shrink']) {
    assert.equal(byName(result, name).result, 'INVALID', name);
    assert.equal(byName(result, name).detail, 'baseline', name);
    assert.deepEqual(byName(result, name).runs, [], `${name} must not run a test`);
  }
  assert.equal(byName(result, 'independent').result, 'KILLED');
  assert.equal(run.status, 1);
});

test('mutants-flaky: a timeout, a setup failure and a hook failure in the second run are INVALID', { timeout: 120_000 }, async t => {
  const fx = await fixture(t, { mutants: [
    flaky('timeout', 'second-timeout'),
    flaky('setup', 'second-setup'),
    survivor('second-hook', { expect: 'EQUIVALENT', why: 'mul has no caller' }),
  ] });
  const run = await execute(fx, [...standard(fx), '--timeout-seconds', '5', '--after-each-script', 'hook'], { env: { FAIL_HOOK: 'second-hook', FAIL_HOOK_AT: '2' } });
  const result = await resultOf(fx, run);
  const expected = { 'second-timeout': 'timeout', 'second-setup': 'setup', 'second-hook': 'hook' };
  for (const [name, detail] of Object.entries(expected)) {
    const found = byName(result, name);
    assert.equal(found.result, 'INVALID', name);
    assert.ok(found.detail.startsWith(detail), `${name}: ${found.detail}`);
    assert.equal(found.runs.length, 2, `${name} was run twice and both runs are recorded`);
  }
  assert.equal(run.status, 1);
});

// #58: the tracked row set of the dispatch helper stays valid. A change that moves an anchor fails here until the row is repaired in the same change
// (docs/ci.md, "The row set of the dispatch helper"); the rows themselves are run by the runner, not by this test.
test('the tracked row set of the dispatch helper passes the runner\'s rules, and every anchor occurs exactly once', { timeout: 60000 }, async () => {
  const repository = path.resolve(path.dirname(runnerPath), '..');
  const rows = validateMutants(await readFile(path.join(repository, 'scripts/mutants/dispatch.json'), 'utf8'));
  const stale = [];
  for (const row of rows) {
    const text = await readFile(path.join(repository, row.file), 'utf8');
    let occurrences = 0;
    for (let at = text.indexOf(row.anchor); at !== -1; at = text.indexOf(row.anchor, at + 1)) occurrences++;
    if (occurrences !== 1) stale.push(`${row.name}: the anchor occurs ${occurrences} times in ${row.file}`);
    else if (row.replacement === row.anchor) stale.push(`${row.name}: the replacement equals the anchor`);
    for (const module of row.modules) if (!existsSync(path.join(repository, module))) stale.push(`${row.name}: the module ${module} does not exist`);
  }
  assert.deepEqual(stale, [], 'repair these rows (new anchor, same name) or retire them with a reason in docs/ci.md');
  assert.ok(rows.length > 0);
  assert.match(await readFile(path.join(repository, 'docs/ci.md'), 'utf8'), /`scripts\/mutants\/dispatch\.json` is the one current row set for the dispatch helper/);
});

// ---- #62: the options that make a run fast, and what they must not change ------------------------------------------

const need = name => { assert.equal(typeof runner[name], 'function', `scripts/mutants.mjs exports ${name}`); return runner[name]; };
const base = ['--mutants', 'm.json', '--out', 'o.json'];
const lines = text => text.split('\n').filter(Boolean);
const rowLine = (name, result) => new RegExp(`^${result}\\s+${name}(?: \\([a-z]+\\))? \\d+\\.\\ds$`, 'm');
const sameRows = result => result.mutants.map(found => ({ ...found }));

test('mutants: --jobs, --stop-at-first-kill and --heartbeat-seconds take only the documented values', { timeout: 10_000 }, () => {
  const parse = extra => attempt(() => parseArguments([...base, ...extra]));
  const cores = os.availableParallelism();
  assert.equal(parse([]).jobs, need('autoJobs')(cores), 'the default is auto');
  assert.equal(parse(['--jobs', 'auto']).jobs, need('autoJobs')(cores));
  for (const jobs of ['1', '2', '4', '8']) assert.equal(parse(['--jobs', jobs]).jobs, Number(jobs), `--jobs ${jobs}`);
  for (const jobs of ['0', '9', '16', '-1', '1.5', 'four', '', 'AUTO', ' 2', '02', '2 ', '1e1', '0x2', 'auto,2']) {
    assert.match(parse(['--jobs', jobs]).thrown ?? '', /--jobs must be auto or a whole number from 1 to 8/, `--jobs ${JSON.stringify(jobs)} is declined`);
  }
  assert.equal(parse([]).stopAtFirstKill, false, 'the default is off');
  assert.equal(parse(['--stop-at-first-kill', 'on']).stopAtFirstKill, true);
  assert.equal(parse(['--stop-at-first-kill', 'off']).stopAtFirstKill, false);
  for (const value of ['ON', 'Off', 'yes', 'true', '1', '0', '', 'on ', 'of']) {
    assert.match(parse(['--stop-at-first-kill', value]).thrown ?? '', /--stop-at-first-kill must be on or off/, `--stop-at-first-kill ${JSON.stringify(value)} is declined`);
  }
  assert.equal(parse([]).heartbeatSeconds, 60);
  for (const value of ['1', '60', '3600']) assert.equal(parse(['--heartbeat-seconds', value]).heartbeatSeconds, Number(value));
  for (const value of ['0', '3601', '-5', '1.5', 'often', '', '01']) {
    assert.match(parse(['--heartbeat-seconds', value]).thrown ?? '', /--heartbeat-seconds must be a whole number from 1 to 3600/, `--heartbeat-seconds ${JSON.stringify(value)} is declined`);
  }
  for (const flag of ['--jobs', '--stop-at-first-kill', '--heartbeat-seconds']) {
    assert.match(parse([flag, 'auto', flag, 'auto']).thrown ?? '', /given twice/, `${flag} twice`);
  }
});

test('mutants: a hook runs in the root, so --after-each-script allows one run at a time', { timeout: 10_000 }, () => {
  const parse = extra => attempt(() => parseArguments([...base, '--after-each-script', 'hook', ...extra]));
  assert.equal(parse([]).jobs, 1, 'auto becomes 1');
  assert.equal(parse(['--jobs', 'auto']).jobs, 1);
  assert.equal(parse(['--jobs', '1']).jobs, 1);
  for (const jobs of ['2', '4', '8']) assert.match(parse(['--jobs', jobs]).thrown ?? '', /--jobs .* --after-each-script/, `--jobs ${jobs} with a hook is declined`);
});

test('mutants: auto takes half the cores, at least 1 and at most 4', { timeout: 10_000 }, () => {
  const autoJobs = need('autoJobs');
  assert.deepEqual([1, 2, 3, 4, 5, 8, 9, 12, 64].map(autoJobs), [1, 1, 1, 2, 2, 4, 4, 4, 4]);
});

test('mutants: the new flags with a bad value are exit code 2 with one line and no other effect', { timeout: 60_000 }, async t => {
  const fx = await fixture(t, { mutants: [mutant('kill')] });
  const before = await snapshot(fx.root);
  const cases = {
    'jobs zero': ['--jobs', '0'], 'jobs nine': ['--jobs', '9'], 'jobs word': ['--jobs', 'many'],
    'jobs with a hook': ['--jobs', '2', '--after-each-script', 'hook'],
    'stop uppercase': ['--stop-at-first-kill', 'ON'], 'stop word': ['--stop-at-first-kill', 'yes'],
    'heartbeat zero': ['--heartbeat-seconds', '0'], 'heartbeat too long': ['--heartbeat-seconds', '3601'],
  };
  for (const [label, extra] of Object.entries(cases)) {
    const run = await execute(fx, [...standard(fx), ...extra]);
    assertRefused(fx, run, before, await snapshot(fx.root));
    assert.deepEqual(await readdir(fx.tmp), [], `${label}: temporary copies were left behind`);
    assert.equal(existsSync(fx.out), false, `${label}: wrote the result file`);
  }
  const accepted = await execute(fx, [...standard(fx), '--jobs', '2', '--stop-at-first-kill', 'off', '--heartbeat-seconds', '5']);
  assert.equal(accepted.status, 0, `the documented values are accepted: ${accepted.stderr}`);
});

test('mutants: the pool never runs more than --jobs and always lets one run', { timeout: 10_000 }, async () => {
  const createPool = need('createPool');
  const pool = createPool({ jobs: 3, loadAverage: () => 0, loadLimit: 10, wait: () => new Promise(() => {}) });
  let active = 0, most = 0;
  const gates = [];
  const started = [];
  const tasks = Array.from({ length: 7 }, (_, index) => pool.run(async () => {
    active++; most = Math.max(most, active); started.push(index);
    await new Promise(resolve => gates.push(resolve));
    active--;
    return index * 2;
  }));
  assert.deepEqual(started, [0, 1, 2], 'three start at once, in order');
  while (started.length < 7 || gates.length > 0) { gates.shift()?.(); await new Promise(resolve => setImmediate(resolve)); }
  assert.deepEqual(await Promise.all(tasks), [0, 2, 4, 6, 8, 10, 12], 'each task gives its own result, in the order given');
  assert.equal(most, 3);
  assert.deepEqual(started, [0, 1, 2, 3, 4, 5, 6], 'tasks start in the order they were given');
  const failing = createPool({ jobs: 1, loadAverage: () => 0, loadLimit: 10, wait: () => new Promise(() => {}) });
  const first = failing.run(async () => { throw new Error('boom'); });
  const second = failing.run(async () => 'after');
  await assert.rejects(first, /boom/);
  assert.equal(await second, 'after', 'a failed task frees its slot');
});

test('mutants: the pool starts no further run while the load is at the limit, and resumes when it falls', { timeout: 10_000 }, async () => {
  const createPool = need('createPool');
  let load = 20;
  const waits = [];
  const pool = createPool({ jobs: 4, loadAverage: () => load, loadLimit: 10, wait: () => new Promise(resolve => waits.push(resolve)) });
  const started = [];
  const gates = [];
  const tasks = [0, 1, 2, 3, 4].map(index => pool.run(async () => { started.push(index); await new Promise(resolve => gates.push(resolve)); }));
  assert.deepEqual(started, [0], 'one run is always allowed, and no more at a load of 20');
  assert.equal(waits.length, 1, 'the pool waits and looks again');
  waits.shift()();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(started, [0], 'still no more while the load stays at the limit');
  assert.equal(waits.length, 1);
  load = 10;
  waits.shift()();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(started, [0], 'a load equal to the limit is not below it');
  load = 9.9;
  waits.shift()();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(started, [0, 1, 2, 3], 'at most --jobs runs once the load is below the limit');
  while (gates.length > 0 || started.length < 5) { gates.shift()?.(); await new Promise(resolve => setImmediate(resolve)); }
  await Promise.all(tasks);
  load = 20;
  const alone = pool.run(async () => 'one');
  assert.equal(await alone, 'one', 'with nothing running a task starts at any load');
});

test('mutants: an aborted pool starts nothing more and rejects what is waiting', { timeout: 10_000 }, async () => {
  const createPool = need('createPool');
  const pool = createPool({ jobs: 1, loadAverage: () => 0, loadLimit: 10, wait: () => new Promise(() => {}) });
  let release;
  const running = pool.run(() => new Promise(resolve => { release = resolve; }));
  const queued = pool.run(async () => 'never');
  pool.abort(new Error('stopped by test'));
  // A promise that never settles must fail this test by its own message, not by the time limit of the whole test.
  const outcome = promise => Promise.race([promise.then(value => `resolved ${value}`, error => error.message), new Promise(resolve => setTimeout(resolve, 2000, 'still pending').unref())]);
  assert.equal(await outcome(queued), 'stopped by test', 'a waiting task is rejected at once');
  assert.equal(await outcome(pool.run(async () => 'late')), 'stopped by test', 'a task given after the abort is rejected at once');
  release('finished');
  assert.equal(await running, 'finished', 'a run that had started is not interrupted by the pool');
});

// In process, with a load average of 0 given to the pool: the host's own load decides whether a real pool lets two runs overlap
// (`npm run check` runs this file next to the whole suite), and this test is about the rows, not about the host.
test('mutants: rows run in parallel with --jobs 2', { timeout: 100_000 }, async t => {
  const peer = name => survivor(name, { modules: [RENDEZVOUS], expect: 'EQUIVALENT', why: 'mul has no caller' });
  const fx = await fixture(t, { mutants: [peer('peer-a'), peer('peer-b')] });
  const saved = { PEERS: process.env.PEERS, FLAKE: process.env.FLAKE };
  Object.assign(process.env, { PEERS: 'peer-a,peer-b', FLAKE: fx.flake });
  let status;
  try {
    status = await runner.run({
      root: fx.root, out: fx.out, timeoutSeconds: 60, afterEachScript: null, jobs: 2, stopAtFirstKill: false, heartbeatSeconds: 60, loadAverage: () => 0,
    }, validateMutants(await readFile(fx.mutantsFile, 'utf8')));
  } finally {
    for (const [name, value] of Object.entries(saved)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
  }
  const result = JSON.parse(await readFile(fx.out, 'utf8'));
  for (const name of ['peer-a', 'peer-b']) {
    assert.equal(byName(result, name).result, 'EQUIVALENT', `${name} ran at the same time as its peer`);
    assert.equal(byName(result, name).reruns, 1);
  }
  assert.equal(status, 0);
});

test('mutants: a parallel run gives the same result as a serial one, in the order of the file', { timeout: 120_000 }, async t => {
  const mixed = [
    mutant('kill'), survivor('survive'), mutant('bad-anchor', { anchor: 'nothing like it' }), mutant('bad-load', { replacement: 'a +* b' }),
    mutant('throws-in-test', { anchor: 'work = () => 1;', replacement: "work = () => { throw new TypeError('not an assertion'); };" }),
    flaky('assertion', 'fails-once'), flaky('setup', 'second-setup'), mutant('kill-two', { modules: [CALC, 'test/other.test.mjs'] }),
    mutant('missing-module', { modules: ['test/absent.test.mjs'] }), survivor('equivalent', { expect: 'EQUIVALENT', why: 'mul has no caller' }),
  ];
  const fx = await fixture(t, { mutants: mixed });
  const before = await snapshot(fx.root);
  const serial = await execute(fx, [...standard(fx), '--jobs', '1']);
  const serialResult = await resultOf(fx, serial);
  await rm(fx.out);
  await rm(fx.flake, { recursive: true });
  await mkdir(fx.flake);
  const parallel = await execute(fx, [...standard(fx), '--jobs', '3']);
  const parallelResult = await resultOf(fx, parallel);
  assert.deepEqual(parallelResult.mutants.map(found => found.name), mixed.map(row => row.name), 'the list keeps the order of the file');
  assert.deepEqual(sameRows(parallelResult), sameRows(serialResult));
  assert.deepEqual(parallelResult.baseline, serialResult.baseline);
  assert.deepEqual(parallelResult.control, serialResult.control);
  assert.deepEqual(parallelResult.summary, serialResult.summary);
  assert.equal(parallel.status, serial.status);
  assert.equal(parallelResult.baseline.length, 2);
  assert.deepEqual(await snapshot(fx.root), before, 'the root is unchanged');
  assert.deepEqual(await readdir(fx.tmp), [], 'the copies were removed');
});

test('mutants: a hanging row of a parallel run is INVALID by timeout and its processes are gone', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [
    mutant('hang', { anchor: 'work = () => 1;', replacement: `work = () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  writeFileSync(process.env.PIDS, process.pid + ' ' + child.pid);
  for (;;) {}
};` }),
    mutant('kill'), mutant('kill-again', { modules: [CALC, 'test/other.test.mjs'] }),
  ] });
  const run = await execute(fx, [...standard(fx), '--jobs', '3', '--timeout-seconds', '5']);
  const result = await resultOf(fx, run);
  assert.equal(byName(result, 'hang').result, 'INVALID');
  assert.equal(byName(result, 'hang').detail, 'timeout');
  assert.equal(byName(result, 'kill').result, 'KILLED');
  assert.equal(byName(result, 'kill-again').result, 'KILLED');
  for (const pid of (await readFile(fx.pids, 'utf8')).split(' ').map(Number)) {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && attempt(() => process.kill(pid, 0)) === true) await new Promise(r => setTimeout(r, 50));
    assert.equal(attempt(() => process.kill(pid, 0)).thrown?.includes('ESRCH'), true, `process ${pid} of the hanging run is still alive`);
  }
  assert.deepEqual(await readdir(fx.tmp), [], 'the copies were removed');
});

test('mutants: the result of a row is printed when it is known, with its name and seconds', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [mutant('fast'), mutant('slow', { modules: [CALC, GATE] })] });
  const run = await execute(fx, standard(fx), {
    env: { GATED: 'slow' },
    onOutput: output => { if (rowLine('fast', 'KILLED').test(output)) writeFileSync(path.join(fx.flake, 'release'), 'the line of fast was read'); },
  });
  const result = await resultOf(fx, run);
  const slow = byName(result, 'slow');
  assert.equal(slow.result, 'KILLED');
  assert.equal(slow.failing_tests.some(name => name.includes('gate')), false, 'the line of the earlier row was on standard output while the later row ran');
  const out = lines(run.stdout);
  for (const name of ['fast', 'slow']) assert.equal(out.filter(line => rowLine(name, 'KILLED').test(line)).length, 1, `one line for ${name}: ${run.stdout}`);
  assert.match(out.at(-1), /^killed 2, survived 0, equivalent 0, invalid 0, unexpected 0; result in /, 'the summary line stays last');
  assert.equal(run.status, 0, run.stderr);
});

test('mutants: a row that is INVALID before any run is printed too, and every row once', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [
    mutant('kill'), survivor('survive', { expect: 'EQUIVALENT', why: 'mul has no caller' }), mutant('bad-anchor', { anchor: 'nothing like it' }),
    mutant('bad-load', { replacement: 'a +* b' }),
  ] });
  const run = await execute(fx);
  const result = await resultOf(fx, run);
  const out = lines(run.stdout);
  for (const found of result.mutants) {
    const printed = out.filter(line => rowLine(found.name, found.result).test(line));
    assert.equal(printed.length, 1, `${found.name} ${found.result}: ${run.stdout}`);
    if (found.detail) assert.match(printed[0], new RegExp(`\\(${found.detail}\\)`), 'the detail of an INVALID row is shown');
  }
  assert.equal(out.filter(line => /^(KILLED|SURVIVED|EQUIVALENT|INVALID)\s/.test(line)).length, result.mutants.length);
});

test('mutants: a heartbeat line shows that a run is going while it takes long', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [mutant('slow', { modules: [CALC, GATE] })] });
  let atGate = null;
  const run = await execute(fx, [...standard(fx), '--heartbeat-seconds', '1'], {
    env: { GATED: 'slow' },
    onOutput: output => {
      const beats = (output.match(/^running: /gm) ?? []).length;
      if (!existsSync(path.join(fx.flake, 'gate-waiting'))) return;
      atGate ??= beats;
      if (beats > atGate) writeFileSync(path.join(fx.flake, 'release'), 'a heartbeat was read after the run began to wait');
    },
  });
  const result = await resultOf(fx, run);
  assert.equal(byName(result, 'slow').failing_tests.some(name => name.includes('gate')), false, 'a heartbeat line was printed while the run was going');
  const beats = lines(run.stdout).filter(line => line.startsWith('running: '));
  assert.ok(beats.length >= 1, run.stdout);
  assert.match(beats[0], /^running: \d+ of 1 rows done; \d+ runs active, longest \d+s; load \d+(\.\d+)?(; waiting for load)?$/);
  assert.equal(run.status, 0, run.stderr);
});

test('mutants: --stop-at-first-kill on kills a row at its first assertion failure and records it', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [mutant('early', { modules: [ORDERED] })] });
  const run = await execute(fx, [...standard(fx), '--stop-at-first-kill', 'on', '--timeout-seconds', '30'], { env: { HANG: 'early' } });
  const found = byName(await resultOf(fx, run), 'early');
  assert.equal(found.result, 'KILLED', `the later hanging test is not waited for: ${found.detail} ${found.first_failure}`);
  assert.equal(found.runs.length, 2, 'both runs still have to agree');
  for (const entry of found.runs) {
    assert.equal(entry.stopped_early, true);
    assert.equal(entry.tests, 2, 'the run saw only the test before the failing one and the failing one');
    assert.equal(entry.assertion_failures, 1);
    assert.deepEqual(entry.failing_tests, ['test/ordered.test.mjs > ordered first']);
  }
  assert.deepEqual(found.failing_tests, ['test/ordered.test.mjs > ordered first']);
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(await readdir(fx.tmp), [], 'the copies were removed');
});

test('mutants: without --stop-at-first-kill (the default, and off) a row runs to the end of its module', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [mutant('early', { modules: [ORDERED] })] });
  for (const extra of [[], ['--stop-at-first-kill', 'off']]) {
    const run = await execute(fx, [...standard(fx), ...extra, '--timeout-seconds', '5'], { env: { HANG: 'early' } });
    const found = byName(await resultOf(fx, run), 'early');
    assert.equal(found.result, 'INVALID', `${extra.join(' ') || 'default'}: the hanging test is reached`);
    assert.equal(found.detail, 'timeout');
    assert.equal(found.runs.every(entry => entry.stopped_early === false), true);
    await rm(fx.out);
  }
});

test('mutants: an early stop is KILLED only for an assertion failure, never for an error of the harness', { timeout: 100_000 }, async t => {
  const wholeSource = calc.slice(calc.indexOf('export const add'));
  const fx = await fixture(t, { mutants: [
    mutant('throws-first', { anchor: 'work = () => 1;', replacement: "work = () => { throw new TypeError('not an assertion'); };" }),
    mutant('forged-code', { anchor: 'work = () => 1;', replacement: "work = () => { const error = new Error('forged'); error.code = 'ERR_ASSERTION'; throw error; };" }),
    mutant('syntax-error', { replacement: 'a +* b' }),
    mutant('skipped-then-failed', { modules: [ORDERED], anchor: wholeSource, replacement: wholeSource.replace('a + b', 'a - b').replace('SKIP = false', 'SKIP = true') }),
    mutant('fewer-tests', { anchor: 'CASES = 2;', replacement: 'CASES = 1;' }),
    mutant('real-assertion'),
  ] });
  const run = await execute(fx, [...standard(fx), '--stop-at-first-kill', 'on']);
  const result = await resultOf(fx, run);
  for (const [name, detail] of Object.entries({ 'throws-first': 'setup', 'forged-code': 'setup', 'syntax-error': 'setup', 'skipped-then-failed': 'setup', 'fewer-tests': 'setup' })) {
    assert.equal(byName(result, name).result, 'INVALID', name);
    assert.equal(byName(result, name).detail, detail, name);
    if (name !== 'skipped-then-failed') assert.equal(byName(result, name).assertion_failures, 0, `${name} counts no assertion failure`);
  }
  assert.equal(byName(result, 'skipped-then-failed').assertion_failures, 1, 'the failing assertion is seen, but a skipped test came before it');
  assert.equal(byName(result, 'real-assertion').result, 'KILLED');
  assert.equal(run.status, 1);
});

test('mutants: a stop at the first failure trades the later checks of the run, and only when asked to', { timeout: 100_000 }, async t => {
  const both = 'export const add = (a, b) => a + b;\nexport const mul = (a, b) => a * b;\nexport const work = () => 1;';
  const row = mutant('assertion-then-error', {
    anchor: both, replacement: "export const add = (a, b) => a - b;\nexport const mul = (a, b) => a * b;\nexport const work = () => { throw new Error('not an assertion'); };",
  });
  const fx = await fixture(t, { mutants: [row] });
  const early = await execute(fx, [...standard(fx), '--stop-at-first-kill', 'on']);
  const stopped = byName(await resultOf(fx, early), 'assertion-then-error');
  assert.equal(stopped.result, 'KILLED', 'the error after the first failing assertion is not seen');
  assert.equal(stopped.runs.every(entry => entry.stopped_early), true);
  assert.ok(stopped.tests < 6);
  await rm(fx.out);
  const full = await execute(fx, [...standard(fx), '--stop-at-first-kill', 'off']);
  assert.equal(byName(await resultOf(fx, full), 'assertion-then-error').result, 'INVALID', 'a full run sees both and refuses the kill');
});

test('mutants: two early stops on different tests are INVALID unstable, and survivors and the control run in full', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [
    survivor('flip', { modules: [PAIR] }),
    survivor('stays-alive', { modules: [ORDERED], expect: 'EQUIVALENT', why: 'mul has no caller' }),
  ] });
  const run = await execute(fx, [...standard(fx), '--stop-at-first-kill', 'on'], { env: { PAIR: 'flip' } });
  const result = await resultOf(fx, run);
  assert.equal(byName(result, 'flip').result, 'INVALID');
  assert.equal(byName(result, 'flip').detail, 'unstable');
  assert.equal(byName(result, 'stays-alive').result, 'EQUIVALENT');
  const full = result.mutants.find(found => found.name === 'stays-alive').runs;
  assert.equal(full.every(entry => entry.stopped_early === false && entry.tests === 4 && entry.exit_code === 0), true, 'a run with no failing test is never cut');
  assert.deepEqual(result.control, { result: 'SURVIVED' });
  assert.equal(result.baseline.every(entry => entry.exit_code === 0 && entry.fail === 0), true);
});

test('mutants: the stop rule reads the first failing test of the events and names the module', { timeout: 10_000 }, () => {
  const stopDecision = need('stopDecision');
  const event = (name, extra = {}) => ({ type: 'fail', name, path: [name], nesting: 0, file: '/r/test/a.test.mjs', fileLevel: false, suite: false, skip: false, todo: false, failureType: 'testCodeFailure', assertion: true, message: 'm', ...extra });
  const modules = ['test/a.test.mjs'];
  assert.equal(stopDecision([], modules, '/r'), null, 'no events');
  assert.equal(stopDecision([event('p', { type: 'pass' }), event('s', { type: 'pass', skip: true })], modules, '/r'), null, 'passes and skips do not stop');
  assert.equal(stopDecision([event('c', { failureType: 'cancelledByParent', assertion: false })], modules, '/r'), null, 'a cancelled test does not stop');
  const wrapper = event('w', { suite: true, failureType: 'subtestsFailed', assertion: false });
  assert.deepEqual(stopDecision([event('p', { type: 'pass' }), wrapper, event('boom')], modules, '/r'), { index: 2, assertion: true, named: true }, 'a wrapper is not a failing test');
  assert.deepEqual(stopDecision([event('x', { file: '/r/test/other.test.mjs' })], modules, '/r'), { index: 0, assertion: true, named: false }, 'an assertion failure of a file the row does not name');
  assert.deepEqual(stopDecision([event('x', { file: null })], modules, '/r'), { index: 0, assertion: true, named: false }, 'no file at all');
  assert.deepEqual(stopDecision([event('t', { assertion: false, failureType: 'testCodeFailure' })], modules, '/r'), { index: 0, assertion: false, named: true }, 'an error of the harness is not an assertion failure');
  assert.deepEqual(stopDecision([event('first'), event('second')], modules, '/r'), { index: 0, assertion: true, named: true }, 'the first one decides');
});

test('mutants: the verdict of a run that was stopped at its first failing test', { timeout: 10_000 }, () => {
  const judge = need('judge');
  const counts = { tests: 1, pass: 0, fail: 1, skipped: 0, cancelled: 0 };
  const run = (stopped, patch = {}, summary = {}) => ({
    hook: null, timedOut: false, error: null, exit_code: -1, stopped,
    summary: { ...counts, failing_tests: ['test/a.test.mjs > t'], assertion_failures: 1, other_failures: 0, first_failure: 'test/a.test.mjs > t: x', ...summary }, ...patch,
  });
  const expected = { tests: 10 };
  const asserted = { index: 0, assertion: true, named: true };
  assert.deepEqual(judge(run(asserted), expected, 120), { kind: 'failed', failing: ['test/a.test.mjs > t'] }, 'an assertion failure of a named module kills, and the count of the baseline does not apply');
  assert.equal(judge(run({ ...asserted, named: false }), expected, 120).detail, 'setup', 'a file the row does not name');
  assert.equal(judge(run({ ...asserted, assertion: false }), expected, 120).detail, 'setup', 'not an assertion failure');
  assert.equal(judge(run(asserted, {}, { other_failures: 1, assertion_failures: 0 }), expected, 120).detail, 'setup', 'an error of the harness');
  assert.equal(judge(run(asserted, {}, { skipped: 1 }), expected, 120).detail, 'setup', 'a skipped test before the failure');
  assert.equal(judge(run(asserted, {}, { cancelled: 1 }), expected, 120).detail, 'setup', 'a cancelled test before the failure');
  assert.equal(judge(run(asserted, { timedOut: true }), expected, 120).detail, 'timeout');
  assert.equal(judge(run(asserted, { hook: 'npm run hook exited with 3' }), expected, 120).kind, 'invalid', 'a failing hook');
  assert.equal(judge(run(asserted, { error: 'could not start' }), expected, 120).detail, 'setup');
  assert.equal(judge(run(null, { exit_code: 1 }), expected, 120).detail, 'setup', 'a run that was not stopped still has to run as many tests as the baseline');
  assert.deepEqual(judge(run(null, { exit_code: 1 }, { tests: 10 }), expected, 120), { kind: 'failed', failing: ['test/a.test.mjs > t'] });
});

test('mutants: the load limit of the pool is the number of cores of the host', { timeout: 10_000 }, () => {
  assert.equal(need('loadLimit')(), os.availableParallelism());
});

test('mutants: the events of a killed run may end in half a line, and only then is that line left out', { timeout: 10_000 }, () => {
  const parseEvents = need('parseEvents');
  assert.deepEqual(parseEvents('{"a":1}\n{"b":2}\n', false), [{ a: 1 }, { b: 2 }]);
  assert.deepEqual(parseEvents('{"a":1}\n{"b"', true), [{ a: 1 }], 'the half line of a killed run is left out');
  assert.equal(parseEvents('{"a":1}\n{"b"', false), null, 'a half line in a run that was not killed is an unreadable file');
  assert.equal(parseEvents('not json\n{"b"', true), null, 'a complete line that is not JSON is still unreadable');
  assert.deepEqual(parseEvents('', true), []);
  assert.deepEqual(parseEvents('', false), []);
});

// Priority 4 of the ticket: documentation that drifts from the code. Every flag, every accepted value of the new ones, and the printed lines are in docs/ci.md.
test('mutants: docs/ci.md describes every flag, the printed lines and the cost, and no longer says the set takes hours', { timeout: 10_000 }, async () => {
  const repository = path.resolve(path.dirname(runnerPath), '..');
  const doc = await readFile(path.join(repository, 'docs/ci.md'), 'utf8');
  const start = doc.indexOf('## Mutation runner');
  const section = doc.slice(start, doc.indexOf('\n## ', start + 1));
  assert.ok(start >= 0);
  for (const flag of ['--mutants', '--out', '--root', '--timeout-seconds', '--after-each-script', '--jobs', '--stop-at-first-kill', '--heartbeat-seconds']) {
    assert.ok(section.includes(`\`${flag}`), `${flag} is described in the Mutation runner section`);
  }
  for (const word of ['auto', 'on', 'off', 'running:', 'stopped_early', 'load', 'estimate']) assert.ok(section.includes(word), `the section says ${word}`);
  assert.equal(/takes hours|the whole set takes hours/.test(doc), false, 'the old sentence about hours is corrected');
});

// ---- #79: what the runner leaves behind ------------------------------------------------------------------------------

// The seams of the tests below: a module loaded into the runner process only (`--import`), which holds or fails one file
// system or process step of the runner. It writes a marker file at each step it holds, and waits for the file `release`.
const SEAMS = `import childProcess from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { syncBuiltinESMExports } from 'node:module';
const env = process.env;
const mark = (name, text = '1') => fs.appendFileSync(path.join(env.SEAM_DIR, name), text + ' ');
const until = async (done, milliseconds = 20000) => {
  for (const deadline = Date.now() + milliseconds; !done() && Date.now() < deadline;) await new Promise(resolve => setTimeout(resolve, 20));
};
const hold = async () => { mark('held'); await until(() => fs.existsSync(path.join(env.SEAM_DIR, 'release'))); };
const matches = (pattern, file) => pattern !== undefined && new RegExp(pattern).test(path.basename(String(file)));
const SESSION = '^acoder-mutants-[A-Za-z0-9]{6}$';
os.loadavg = () => [0, 0, 0]; // The pool must not wait for the load of the host.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => mark('signalled', signal));

const { cp, rm, mkdtemp, readFile } = fsp;
const partial = destination => { fs.mkdirSync(destination); fs.writeFileSync(path.join(destination, 'partial'), 'x'); };
fsp.cp = async (source, destination, options) => {
  if (matches(env.COPY_FAIL, destination)) {
    partial(destination);
    mark('copy-failed');
    throw Object.assign(new Error('seam: the copy failed'), { code: 'EIO' });
  }
  if (!matches(env.COPY_HOLD, destination)) return cp(source, destination, options);
  partial(destination);
  await hold();
  await cp(source, destination, options);
  mark('settled');
};
const failed = new Map();
let heldRemoval = false;
const tried = new Map();
fsp.rm = async (target, options) => {
  // After more tries at one path than any bound, the writer is stopped: a runner without a bound then ends as if clean.
  tried.set(target, (tried.get(target) ?? 0) + 1);
  if (env.RM_AWAIT_REWRITE !== undefined && tried.get(target) > 12) {
    try { process.kill(Number(fs.readFileSync(env.RM_AWAIT_REWRITE, 'utf8')), 'SIGKILL'); } catch {}
  }
  if (matches(env.RM_FAIL, target)) {
    const count = (failed.get(target) ?? 0) + 1;
    failed.set(target, count);
    if (count <= Number(env.RM_FAIL_TIMES ?? 12)) { // 12 is more than any bound the runner may have
      mark('rm-failed', path.basename(target));
      throw Object.assign(new Error('seam: the removal failed'), { code: 'EBUSY' });
    }
  }
  if (!heldRemoval && matches(env.RM_HOLD, target)) {
    heldRemoval = true;
    await hold();
    await rm(target, options);
    mark('settled');
    return;
  }
  await rm(target, options);
  if (env.RM_AWAIT_REWRITE !== undefined && matches(SESSION, target) && tried.get(target) <= 12) await until(() => fs.existsSync(target), 5000);
};
fsp.readFile = async (file, ...rest) => {
  if (matches(env.READ_HOLD, file)) {
    await hold();
    mark('settled');
  }
  return readFile(file, ...rest);
};
// A signal that arrives while the session is being created.
const creating = prefix => env.CREATE_SIGNAL !== undefined && path.basename(prefix) === 'acoder-mutants-';
const { mkdtempSync } = fs;
fs.mkdtempSync = (prefix, ...rest) => {
  const made = mkdtempSync(prefix, ...rest);
  if (creating(prefix)) process.kill(process.pid, env.CREATE_SIGNAL);
  return made;
};
fsp.mkdtemp = async (prefix, ...rest) => {
  const made = await mkdtemp(prefix, ...rest);
  if (creating(prefix)) {
    process.kill(process.pid, env.CREATE_SIGNAL);
    await until(() => fs.existsSync(path.join(env.SEAM_DIR, 'signalled')));
  }
  return made;
};
// The exit of a child reaches the runner only after the release.
const { spawn } = childProcess;
childProcess.spawn = (command, args, options) => {
  const child = spawn(command, args, options);
  if (env.EXIT_HOLD !== undefined && options?.env?.MUTANT_NAME === env.EXIT_HOLD) {
    const on = child.on.bind(child);
    child.on = (event, listener) => on(event, event !== 'exit' ? listener : async (...values) => {
      await hold();
      mark('settled');
      listener(...values);
    });
  }
  return child;
};
syncBuiltinESMExports();
`;

const SIGNAL_STATUS = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 };
const SESSION_NAME = /^acoder-mutants-[A-Za-z0-9]{6}$/;
const scratchRow = name => survivor(name, { modules: [SCRATCH], expect: 'EQUIVALENT', why: 'mul has no caller' });
const alive = pid => attempt(() => process.kill(pid, 0)) === true;
const absent = file => lstat(file).then(() => false, error => error.code === 'ENOENT');
const marker = (fx, name) => readFile(path.join(fx.work, 'seam', name), 'utf8').catch(() => '');

async function waitFor(done, what, milliseconds = 30_000) {
  for (const deadline = Date.now() + milliseconds; !await done();) {
    assert.ok(Date.now() < deadline, what);
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}

async function recordedRuns(fx) {
  const text = await readFile(path.join(fx.obs, 'runs.jsonl'), 'utf8').catch(() => '');
  return text.split('\n').filter(Boolean).map(line => JSON.parse(line));
}

// Starts the runner with the seams loaded. `at` waits for a file while the runner goes on; a runner that ended first is a failure.
async function start(fx, { args = standard(fx), env = {} } = {}) {
  const seam = path.join(fx.work, 'seam');
  await mkdir(seam, { recursive: true });
  await writeFile(path.join(fx.work, 'seams.mjs'), SEAMS);
  let child, ended = null;
  const done = execute(fx, args, {
    env: { SEAM_DIR: seam, ...env }, nodeArgs: ['--import', pathToFileURL(path.join(fx.work, 'seams.mjs')).href], onChild: started => { child = started; },
  }).then(run => (ended = run));
  const release = () => Promise.all([path.join(seam, 'release'), path.join(fx.flake, 'release')].map(file => writeFile(file, '1')));
  // The runner is stopped and waited for also when the release fails.
  fx.cleanups.push(() => withCleanup(release, [() => { if (ended === null) child.kill('SIGTERM'); }, () => done]));
  const at = (file, what = path.basename(file)) => waitFor(() => {
    assert.ok(ended === null, `the runner ended before ${what}: exit ${ended?.status}; ${ended?.stderr}${ended?.stdout}`);
    return existsSync(file);
  }, `no ${what}`);
  // Sends a signal and returns when the runner has it (or has ended).
  const signal = async name => {
    child.kill(name);
    await waitFor(async () => ended !== null || (await marker(fx, 'signalled')).includes(name), `${name} did not arrive`);
  };
  return { done, release, signal, at, held: () => at(path.join(seam, 'held')), heldRun: name => at(path.join(fx.flake, `held-${name}`)) };
}

// What holds after every run that a signal ended.
async function assertInterrupted(fx, run, name) {
  assert.equal(run.status, SIGNAL_STATUS[name], `${name}: ${run.stderr}${run.stdout}`);
  assert.equal(run.signal, null);
  assert.deepEqual(await readdir(fx.tmp), [], `${name}: something was left in the temporary directory`);
  assert.equal(run.stderr, '', `${name}: a signal is not an error`);
}

test('mutants: every test run and hook has its own short temporary folder in the session, gone before the next one', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [scratchRow('one')] });
  const running = await start(fx, { args: [...standard(fx), '--after-each-script', 'scratch-hook'], env: { HOLD: 'one' } });
  await running.heldRun('one');
  const seen = await recordedRuns(fx);
  const held = seen.at(-1);
  assert.deepEqual([held.kind, held.name, seen.length], ['test', 'one', 9], 'two baseline and two control runs with their hooks come first');
  const session = path.dirname(held.temporary);
  assert.equal(path.dirname(session), fx.tmp, 'the temporary folder of a run is inside the session');
  assert.match(path.basename(session), SESSION_NAME);
  for (const entry of seen) assert.match(path.relative(session, entry.temporary), /^\d{1,4}$/, `${entry.kind} ${entry.name}: the added path is a few bytes`);
  for (const entry of seen.slice(0, -1)) {
    for (const what of ['temporary', 'made']) assert.equal(await absent(entry[what]), true, `${entry.kind} ${entry.name}: its ${what} folder is still there`);
    if (entry.kind === 'test') assert.equal(await absent(entry.cwd), true, `${entry.name}: its copy of the root is still there`);
  }
  const folders = (await readdir(session, { withFileTypes: true })).filter(found => found.isDirectory()).map(found => found.name);
  assert.deepEqual(folders.sort(), [path.basename(held.cwd), path.basename(held.temporary)].sort(), 'only the held run has folders');
  await running.release();
  const run = await running.done;
  assert.equal(run.status, 0, run.stderr);
  const all = await recordedRuns(fx);
  assert.equal(all.length, 12);
  assert.equal(new Set(all.map(entry => entry.temporary)).size, 12, 'no temporary folder is used twice');
  assert.deepEqual(await readdir(fx.tmp), []);
});

for (const [name, held, jobs] of [['SIGINT', ['one', 'two'], '2'], ['SIGTERM', ['one'], '1'], ['SIGHUP', ['one'], '1']]) {
  test(`mutants: ${name} during ${held.length} test run(s) stops the group, removes everything and exits ${SIGNAL_STATUS[name]}`, { timeout: 100_000 }, async t => {
    const fx = await fixture(t, { mutants: [scratchRow('one'), scratchRow('two')] });
    const running = await start(fx, { args: [...standard(fx), '--jobs', jobs], env: { HOLD: held.join() } });
    for (const row of held) await running.heldRun(row);
    const pids = await Promise.all(held.map(async row => Number(await readFile(path.join(fx.flake, `held-${row}`), 'utf8'))));
    await running.signal(name);
    const run = await running.done;
    await assertInterrupted(fx, run, name);
    for (const pid of pids) await waitFor(() => !alive(pid), `process ${pid} of a test run is still alive`, 5000);
    for (const row of held) assert.equal(existsSync(path.join(fx.flake, `woke-${row}`)), false, 'the test run was stopped, not waited for');
    assert.equal((await recordedRuns(fx)).length, 4 + held.length, 'no run starts after the signal');
    assert.equal(/^(KILLED|SURVIVED|EQUIVALENT|INVALID)\s/m.test(run.stdout), false, 'a stopped run gives no verdict');
    assert.equal(existsSync(fx.out), false);
  });
}

test('mutants: a signal during the after-each hook stops it and removes its temporary folder', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [scratchRow('one')] });
  const running = await start(fx, { args: [...standard(fx), '--after-each-script', 'scratch-hook'], env: { HOLD_HOOK: 'one' } });
  await running.heldRun('one');
  await running.signal('SIGTERM');
  await assertInterrupted(fx, await running.done, 'SIGTERM');
  assert.equal(existsSync(path.join(fx.flake, 'woke-one')), false, 'the hook was stopped, not waited for');
  assert.equal((await recordedRuns(fx)).length, 10);
  assert.equal(existsSync(fx.out), false);
});

test('mutants: a signal during a copy waits for the copy, removes it and starts no run', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [scratchRow('one')] });
  const running = await start(fx, { args: [...standard(fx), '--jobs', '1'], env: { COPY_HOLD: '^baseline-1$' } });
  await running.held();
  await running.signal('SIGINT');
  await running.release();
  await assertInterrupted(fx, await running.done, 'SIGINT');
  assert.notEqual(await marker(fx, 'settled'), '', 'the runner ended while the copy was still going');
  assert.deepEqual(await recordedRuns(fx), [], 'no run starts after the signal');
  assert.equal(existsSync(fx.out), false);
});

test('mutants: a signal waits for the exit of the stopped test run before it removes and ends', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [scratchRow('one')] });
  const running = await start(fx, { env: { HOLD: 'one', EXIT_HOLD: 'one' } });
  await running.heldRun('one');
  await running.signal('SIGTERM');
  await running.held();
  await running.release();
  await assertInterrupted(fx, await running.done, 'SIGTERM');
  assert.notEqual(await marker(fx, 'settled'), '', 'the runner ended before it had the exit of its test run');
});

test('mutants: a signal while the session is created leaves no session and starts no run', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [scratchRow('one')] });
  const running = await start(fx, { env: { CREATE_SIGNAL: 'SIGTERM' } });
  await assertInterrupted(fx, await running.done, 'SIGTERM');
  assert.deepEqual(await recordedRuns(fx), []);
  assert.equal(existsSync(fx.out), false);
});

test('mutants: a signal before there is anything to remove ends the runner at once', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [scratchRow('one')] });
  const running = await start(fx, { env: { READ_HOLD: '^mutants\\.json$' } });
  await running.held();
  await running.signal('SIGHUP');
  await assertInterrupted(fx, await running.done, 'SIGHUP');
  assert.equal(await marker(fx, 'settled'), '', 'the runner waited for the read');
});

test('mutants: a signal after the last run and before the result publishes no result', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [scratchRow('one')] });
  const running = await start(fx, { env: { RM_HOLD: '^mutant-0-2$' } });
  await running.held();
  await running.signal('SIGTERM');
  await running.release();
  await assertInterrupted(fx, await running.done, 'SIGTERM');
  assert.equal(existsSync(fx.out), false);
});

test('mutants: signals during the final removal let it finish, and the first one gives the exit code', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [scratchRow('one')] });
  const running = await start(fx, { env: { RM_HOLD: '^acoder-mutants-[A-Za-z0-9]{6}$' } });
  await running.held();
  await running.signal('SIGTERM');
  await running.signal('SIGINT');
  await running.release();
  await assertInterrupted(fx, await running.done, 'SIGTERM');
  assert.equal((await resultOf(fx, { status: 143, stderr: '' })).mutants[0].result, 'EQUIVALENT', 'the published result stays');
});

// The control is judged by the code that judges a row, so it stands for one.
for (const attemptName of ['baseline', 'control']) {
  test(`mutants: a partial ${attemptName} copy is removed by the attempt that made it, while another one goes on`, { timeout: 100_000 }, async t => {
    const fx = await fixture(t, { mutants: [scratchRow('one')] });
    const running = await start(fx, { args: [...standard(fx), '--jobs', '2'], env: { COPY_FAIL: `^${attemptName}-1$`, COPY_HOLD: `^${attemptName}-2$` } });
    await running.held();
    await waitFor(async () => await marker(fx, 'copy-failed') !== '', 'the copy did not fail');
    const [session] = await readdir(fx.tmp);
    await waitFor(() => absent(path.join(fx.tmp, session, `${attemptName}-1`)), 'the partial copy is still there while the other copy goes on', 5000);
    await running.release();
    const run = await running.done;
    assert.equal(run.status, 2, run.stderr);
    assert.match(run.stderr, /^mutants: internal error: seam: the copy failed\n$/);
    assert.deepEqual(await readdir(fx.tmp), []);
  });
}

test('mutants: a setup that fails after the session is created removes the session', { timeout: 60_000 }, async t => {
  const fx = await fixture(t);
  const code = `import { run } from ${JSON.stringify(pathToFileURL(runnerPath).href)};
await run({ root: process.env.ROOT, out: process.env.OUT, timeoutSeconds: 60, afterEachScript: null }, undefined).then(() => console.log('resolved'), error => console.log(error.name));`;
  const env = { ...process.env, TMPDIR: fx.tmp, ROOT: fx.root, OUT: fx.out };
  delete env.NODE_TEST_CONTEXT;
  const output = await new Promise((resolve, reject) => {
    execFile(process.execPath, ['--input-type=module', '-e', code], { env, timeout: 30_000 }, (error, stdout) => (error ? reject(error) : resolve(stdout)));
  });
  assert.equal(output, 'TypeError\n');
  assert.deepEqual(await readdir(fx.tmp), []);
});

test('mutants: a removal that fails for a moment is tried again and the run is clean', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [scratchRow('one')] });
  const running = await start(fx, { env: { RM_FAIL: '^(acoder-mutants-[A-Za-z0-9]{6}|mutant-0-1)$', RM_FAIL_TIMES: '2' } });
  const run = await running.done;
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stderr, '');
  assert.equal((await marker(fx, 'rm-failed')).trim().split(' ').length, 4, 'both removals failed twice');
  assert.deepEqual(await readdir(fx.tmp), []);
});

test('mutants: a session that cannot be removed is named on standard error and the run exits 2 with its result', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [scratchRow('one')] });
  const running = await start(fx, { env: { RM_FAIL: '^acoder-mutants-[A-Za-z0-9]{6}$' } });
  const run = await running.done;
  assert.equal(run.status, 2, run.stderr);
  const [session, ...more] = await readdir(fx.tmp);
  assert.match(session, SESSION_NAME);
  assert.deepEqual(more, []);
  assert.equal(run.stderr, `mutants: could not remove ${path.join(fx.tmp, session)}: EBUSY\n`);
  const tries = (await marker(fx, 'rm-failed')).trim().split(' ').length;
  assert.ok(tries >= 3 && tries <= 10, `a bounded number of tries, not ${tries}`);
  assert.equal((await resultOf(fx, run)).mutants[0].result, 'EQUIVALENT', 'the verdicts stay');
});

test('mutants: a run folder that cannot be removed is named and the run exits 2, with all verdicts', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [scratchRow('one')] });
  const running = await start(fx, { env: { RM_FAIL: '^\\d+$' } });
  const run = await running.done;
  assert.equal(run.status, 2, run.stderr);
  const named = lines(run.stderr);
  assert.equal(named.length, 6, `one line for each test run: ${run.stderr}`);
  for (const line of named) assert.match(line, /^mutants: could not remove .*acoder-mutants-[A-Za-z0-9]{6}[\\/]\d+: EBUSY$/);
  assert.equal((await resultOf(fx, run)).mutants[0].result, 'EQUIVALENT');
  assert.deepEqual(await readdir(fx.tmp), [], 'the removal of the session takes what the runs could not');
});

test('mutants: after a signal, a session that cannot be removed is named and the signal gives the exit code', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [scratchRow('one')] });
  const running = await start(fx, { env: { HOLD: 'one', RM_FAIL: '^acoder-mutants-[A-Za-z0-9]{6}$' } });
  await running.heldRun('one');
  await running.signal('SIGTERM');
  const run = await running.done;
  assert.equal(run.status, 143, run.stderr);
  const left = await readdir(fx.tmp);
  assert.equal(left.length, 1, 'the session is still there');
  assert.equal(run.stderr, `mutants: could not remove ${path.join(fx.tmp, left[0])}: EBUSY\n`);
});

test('mutants: a folder without write permission is removed, and what a link in it points to keeps its mode', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [scratchRow('one')] });
  const sentinel = path.join(fx.work, 'sentinel');
  await mkdir(sentinel);
  await writeFile(path.join(sentinel, 'file'), 'precious');
  await chmod(sentinel, 0o500);
  const writable = async dir => {
    await chmod(dir, 0o700);
    for (const found of await readdir(dir, { withFileTypes: true })) if (found.isDirectory()) await writable(path.join(dir, found.name));
  };
  fx.cleanups.push(() => writable(fx.tmp), () => chmod(sentinel, 0o700));
  const run = await execute(fx, standard(fx), { env: { LOCKED: sentinel } });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stderr, '');
  assert.deepEqual(await readdir(fx.tmp), []);
  assert.equal((await lstat(sentinel)).mode & 0o777, 0o500);
  assert.equal(await readFile(path.join(sentinel, 'file'), 'utf8'), 'precious');
});

test('mutants: a process that left the group of its run does not keep the runner going, and what it writes again is named', { timeout: 100_000 }, async t => {
  const fx = await fixture(t, { mutants: [scratchRow('one')] });
  fx.cleanups.push(async () => {
    const pid = Number(await readFile(path.join(fx.flake, 'writer'), 'utf8').catch(() => ''));
    if (!pid || !alive(pid)) return;
    process.kill(pid, 'SIGKILL');
    await waitFor(() => !alive(pid), `the writer ${pid} did not stop`, 5000);
  });
  const running = await start(fx, { env: { DETACH: 'one', RM_AWAIT_REWRITE: path.join(fx.flake, 'writer') } });
  const run = await running.done;
  assert.ok(alive(Number(await readFile(path.join(fx.flake, 'writer'), 'utf8'))), 'the writer is still going: the runner did not wait for it');
  assert.equal(run.status, 2, `${run.stderr}${run.stdout}`);
  const left = (await readdir(fx.tmp)).filter(name => SESSION_NAME.test(name));
  assert.equal(left.length, 1, 'the writer made the session again');
  // The writer also writes while a removal is going, so either reason can be the last one.
  const session = `mutants: could not remove ${path.join(fx.tmp, left[0])}: `;
  const reasons = lines(run.stderr).filter(line => line.startsWith(session)).map(line => line.slice(session.length));
  assert.equal(reasons.length, 1, run.stderr);
  assert.match(reasons[0], /^(it was written again after its removal|ENOTEMPTY)$/);
  assert.equal((await resultOf(fx, run)).mutants[0].result, 'EQUIVALENT');
});

describe('mutants', { concurrency: 4 }, () => {
  for (const [name, options, fn] of registered) nodeTest(name, options, fn);
});
