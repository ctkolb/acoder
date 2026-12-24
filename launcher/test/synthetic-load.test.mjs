import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { classifyBound, DEFAULT_WORKERS, HOST_LOAD_LIMIT, LOAD_SCALE, loadScaled, SAMPLE_MS, startLoad } from './helpers/synthetic-load.mjs';
import { withCleanup } from './helpers/test-temp.mjs';

// #46, C2.3 and C2.6 (D-47): the classification of a failed time bound of the launcher's contract by the host load, the report of a load
// sensitive bound as a node:test `todo` while every other assertion of the same test still fails, and the synthetic load program. No
// container runtime is needed.
const HELPER = fileURLToPath(new URL('./helpers/synthetic-load.mjs', import.meta.url));

test('synthetic-load: the limit is 20 and the program defaults are 60 workers and a 5 s sample', () => {
  assert.deepEqual([HOST_LOAD_LIMIT, DEFAULT_WORKERS, SAMPLE_MS], [20, 60, 5000]);
});

test('synthetic-load: a bound that held is a pass at any load', () => {
  for (const load of [0, 19.9, 20, 60, 250]) assert.equal(classifyBound({ passed: true, loadStart: load, loadEnd: load }), 'pass');
});

test('synthetic-load: a failed bound is a fail below load 20 and a todo at 20 or above, read at the start or at the end of the test', () => {
  const failed = (loadStart, loadEnd) => classifyBound({ passed: false, loadStart, loadEnd });
  assert.equal(failed(0, 0), 'fail');
  assert.equal(failed(19.9, 19.9), 'fail');
  assert.equal(failed(19.99, 5), 'fail');
  assert.equal(failed(20, 5), 'todo', 'the load at the start counts');
  assert.equal(failed(5, 20), 'todo', 'the load at the end counts');
  assert.equal(failed(60, 61), 'todo');
  assert.equal(classifyBound({ passed: false, loadStart: 30, loadEnd: 30, limit: 40 }), 'fail', 'the limit is a parameter');
});

test('synthetic-load: a time limit of a test is unchanged below load 20 and four times as long at 20 or above', () => {
  assert.equal(loadScaled(240000, 19.9), 240000);
  assert.equal(loadScaled(240000, 20), 960000);
  assert.equal(loadScaled(300000, 60), 1200000);
  assert.equal(LOAD_SCALE, 4);
});

// Runs `body` as a node:test file in its own process and returns the TAP summary; `hostLoad` (when given) replaces os.loadavg in that
// process before the helper loads, so a call without loadEnd reads it.
function runTestFile(body, hostLoad = null) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acr-load-'));
  try {
    const file = path.join(dir, 'bound.test.mjs');
    fs.writeFileSync(file, `import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { assertBound } from ${JSON.stringify(pathToFileURL(HELPER).href)};\n${body}\n`);
    // The outer test run's NODE_TEST_CONTEXT would make this inner run report to it instead of printing TAP.
    const args = [];
    if (hostLoad !== null) {
      fs.writeFileSync(path.join(dir, 'load.mjs'), `import os from 'node:os';\nos.loadavg = () => [${hostLoad}, ${hostLoad}, ${hostLoad}];\n`);
      args.push('--import', pathToFileURL(path.join(dir, 'load.mjs')).href);
    }
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== 'NODE_TEST_CONTEXT'));
    const run = spawnSync(process.execPath, [...args, '--test', '--test-reporter=tap', file], { cwd: dir, env, encoding: 'utf8', timeout: 60000 });
    const count = name => Number(new RegExp(`^# ${name} (\\d+)$`, 'm').exec(run.stdout)?.[1]);
    return { code: run.status, tests: count('tests'), pass: count('pass'), fail: count('fail'), todo: count('todo'), stdout: run.stdout };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

const BOUND = (loadStart, loadEnd, passed = false) => `await assertBound(tc, { test: 'dod5-disk: detected', measured: ${passed ? 1500 : 3000}, bound: 2000, passed: ${passed}, loadStart: ${loadStart}, loadEnd: ${loadEnd}, message: 'detected within 2000 ms' });`;

test('synthetic-load: a failed bound under load is one todo with the LOAD_SENSITIVE diagnostic; the run passes', () => {
  const run = runTestFile(`test('the test', async tc => { assert.ok(true); ${BOUND(4, 60)} assert.ok(true); });`);
  assert.deepEqual([run.code, run.pass, run.fail, run.todo], [0, 1, 0, 1], run.stdout);
  assert.match(run.stdout, /# LOAD_SENSITIVE dod5-disk: detected measured=3000 bound=2000 load=60\.0/);
  assert.match(run.stdout, /^\s*not ok \d+ - detected within 2000 ms # TODO LOAD_SENSITIVE/m, 'the todo is a missed bound: its own body fails');
});

test('synthetic-load: a failed bound under load does not excuse another failed assertion of the same test', () => {
  const run = runTestFile(`test('the test', async tc => { ${BOUND(4, 60)} assert.equal(1, 2, 'another assertion'); });`);
  assert.deepEqual([run.code, run.fail, run.todo], [1, 1, 1], run.stdout);
  assert.match(run.stdout, /another assertion/);
});

test('synthetic-load: a failed bound on a quiet host fails the test and reports no todo', () => {
  const run = runTestFile(`test('the test', async tc => { ${BOUND(4, 19.9)} });`);
  assert.deepEqual([run.code, run.fail, run.todo], [1, 1, 0], run.stdout);
  assert.match(run.stdout, /detected within 2000 ms/);
  assert.doesNotMatch(run.stdout, /LOAD_SENSITIVE/);
});

test('synthetic-load: a bound that held reports neither a todo nor a failure at any load', () => {
  const run = runTestFile(`test('the test', async tc => { ${BOUND(4, 60, true)} });`);
  assert.deepEqual([run.code, run.tests, run.pass, run.fail, run.todo], [0, 1, 1, 0, 0], run.stdout);
});

// The program: it prints samples, and SIGTERM and SIGINT end it with exit code 0 after the workers are stopped.
function startProgram(args, withPath = false) {
  const child = spawn(process.execPath, withPath ? args : [HELPER, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  const out = [];
  const err = [];
  let seen = () => {};
  child.stdout.on('data', chunk => { out.push(chunk); seen(); });
  child.stderr.on('data', chunk => err.push(chunk));
  const done = new Promise(resolve => child.on('close', (code, signal) => resolve({ code, signal, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') })));
  const until = (pattern, ms) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new assert.AssertionError({ message: `no ${pattern} in: ${Buffer.concat(out).toString('utf8')}` })), ms);
    seen = () => { if (pattern.test(Buffer.concat(out).toString('utf8'))) { clearTimeout(timer); resolve(); } };
    void done.then(ended => { clearTimeout(timer); reject(new assert.AssertionError({ message: `the program ended (${ended.code}) before ${pattern}: ${JSON.stringify(ended.stdout)}` })); });
    seen();
  });
  return { child, done, until };
}

for (const signal of ['SIGTERM', 'SIGINT']) {
  test(`synthetic-load: the program samples the load, and ${signal} stops every worker and ends it with exit code 0`, async () => {
    const program = startProgram(['--workers', '3', '--interval-ms', '100']);
    try {
      await program.until(/load1=\d+\.\d\d workers=3 at=\S+\n[\s\S]*load1=\d+\.\d\d workers=3/, 30000);
      program.child.kill(signal);
      const ended = await program.done;
      assert.deepEqual([ended.code, ended.signal, ended.stderr], [0, null, '']);
      assert.match(ended.stdout, new RegExp(`synthetic-load: stopped \\(${signal}\\); no worker is left\\n$`));
    } finally { program.child.kill('SIGKILL'); }
  });
}

// F1: a bound without a measurement (a NaN, as the dod5-release-deadline call site computes it when the RELEASE line carries no deadline)
// is not a missed time bound: it fails the test at any load and reports no todo.
test('synthetic-load: a bound without a measurement fails under load and reports no todo', () => {
  const run = runTestFile(`test('the test', async tc => { const off = Math.abs(Number(undefined) - 4000); await assertBound(tc, { test: 'dod5-release-deadline', measured: \`\${off}ms\`, bound: '200ms', passed: off <= 200, loadStart: 60, loadEnd: 60, message: 'the deadline is release plus wall_seconds' }); });`);
  assert.deepEqual([run.code, run.fail, run.todo], [1, 1, 0], run.stdout);
  assert.doesNotMatch(run.stdout, /LOAD_SENSITIVE/);
});

// The call sites give no loadEnd: the load is then the host's own reading when the bound is checked.
const DEFAULTED = loadStart => `test('the test', async tc => { await assertBound(tc, { test: 'dod5-disk: detected', measured: '3000ms', bound: '2000ms', passed: false, loadStart: ${loadStart}, message: 'detected within 2000 ms' }); });`;
test('synthetic-load: without a loadEnd the host load at the check decides: a miss fails on a quiet host', () => {
  const run = runTestFile(DEFAULTED(0), 3);
  assert.deepEqual([run.code, run.fail, run.todo], [1, 1, 0], run.stdout);
});
test('synthetic-load: without a loadEnd the host load at the check decides: a miss is a todo on a busy host', () => {
  const run = runTestFile(DEFAULTED(0), 60);
  assert.deepEqual([run.code, run.fail, run.todo], [0, 0, 1], run.stdout);
  assert.match(run.stdout, /# LOAD_SENSITIVE dod5-disk: detected measured=3000ms bound=2000ms load=60\.0/);
});

// F2: the program starts the load when its path contains a symbolic link (the guard compares real paths).
test('synthetic-load: the program starts when it is run through a symbolic link', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acr-load-'));
  const link = path.join(dir, 'helpers');
  let program = null;
  await withCleanup(async () => {
    fs.symlinkSync(path.dirname(HELPER), link);
    program = startProgram([path.join(link, 'synthetic-load.mjs'), '--workers', '1', '--interval-ms', '100'], true);
    await program.until(/load1=\d+\.\d\d workers=1 at=\S+\n/, 20000);
  }, [
    async () => { if (program !== null) { program.child.kill('SIGKILL'); await program.done; } },
    () => fs.rmSync(dir, { recursive: true, force: true }),
  ]);
});

// F3, the mutants that survived: the default of 60 workers and a 5 s sample (the second sample is not earlier than the interval), stop()
// ending every worker thread, and the handler of an uncaught exception (a closed output pipe: EPIPE).
test('synthetic-load: started without arguments the program runs 60 workers and samples every 5 s', async () => {
  const program = startProgram([]);
  try {
    await program.until(/workers=60 at=\S+\n[\s\S]*workers=60 at=\S+\n/, 30000);
    program.child.kill('SIGTERM');
    const ended = await program.done;
    const [first, second] = [...ended.stdout.matchAll(/workers=60 at=(\S+)\n/g)].map(match => Date.parse(match[1]));
    assert.ok(second - first >= 4500, `the second sample came ${second - first} ms after the first`);
  } finally { program.child.kill('SIGKILL'); }
});

test('synthetic-load: stop() ends every worker thread and the sampler', async () => {
  const lines = [];
  const load = startLoad({ count: 2, intervalMs: 100000, out: line => lines.push(line) });
  try {
    assert.ok(load.workers.every(worker => worker.threadId >= 0), 'the workers run');
    await load.stop();
    assert.deepEqual(load.workers.map(worker => worker.threadId), [-1, -1], 'every worker thread is gone');
  } finally { await Promise.all(load.workers.map(worker => worker.terminate())); }
  assert.equal(lines.length, 1, 'the first sample only');
});

test('synthetic-load: an uncaught exception (a closed output pipe) stops the workers, names the error and ends with exit code 1', async () => {
  const program = startProgram(['--workers', '1', '--interval-ms', '100']);
  try {
    await program.until(/load1=/, 20000);
    program.child.stdout.destroy();
    const ended = await program.done;
    assert.equal(ended.code, 1);
    assert.match(ended.stderr, /^synthetic-load: write EPIPE\n/);
  } finally { program.child.kill('SIGKILL'); }
});

test('synthetic-load: a bad argument is refused with exit code 2 and no worker starts', () => {
  for (const args of [['--workers', '0'], ['--workers', 'x'], ['--workers'], ['--interval-ms', '-5'], ['--bogus', '1']]) {
    const run = spawnSync(process.execPath, [HELPER, ...args], { encoding: 'utf8', timeout: 30000 });
    assert.deepEqual([run.status, run.stdout], [2, ''], args.join(' '));
    assert.match(run.stderr, /^synthetic-load: /);
  }
});
