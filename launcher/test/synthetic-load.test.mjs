import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { classifyBound, DEFAULT_WORKERS, HOST_LOAD_LIMIT, LOAD_SCALE, loadScaled, SAMPLE_MS } from './helpers/synthetic-load.mjs';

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

// Runs `body` as a node:test file in its own process (its assertBound reads the loads given here) and returns the TAP summary.
function runTestFile(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acr-load-'));
  try {
    const file = path.join(dir, 'bound.test.mjs');
    fs.writeFileSync(file, `import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { assertBound } from ${JSON.stringify(pathToFileURL(HELPER).href)};\n${body}\n`);
    // The outer test run's NODE_TEST_CONTEXT would make this inner run report to it instead of printing TAP.
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== 'NODE_TEST_CONTEXT'));
    const run = spawnSync(process.execPath, ['--test', '--test-reporter=tap', file], { cwd: dir, env, encoding: 'utf8', timeout: 60000 });
    const count = name => Number(new RegExp(`^# ${name} (\\d+)$`, 'm').exec(run.stdout)?.[1]);
    return { code: run.status, tests: count('tests'), pass: count('pass'), fail: count('fail'), todo: count('todo'), stdout: run.stdout };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

const BOUND = (loadStart, loadEnd, passed = false) => `await assertBound(tc, { test: 'dod5-disk: detected', measured: ${passed ? 1500 : 3000}, bound: 2000, passed: ${passed}, loadStart: ${loadStart}, loadEnd: ${loadEnd}, message: 'detected within 2000 ms' });`;

test('synthetic-load: a failed bound under load is one todo with the LOAD_SENSITIVE diagnostic; the run passes', () => {
  const run = runTestFile(`test('the test', async tc => { assert.ok(true); ${BOUND(4, 60)} assert.ok(true); });`);
  assert.deepEqual([run.code, run.pass, run.fail, run.todo], [0, 1, 0, 1], run.stdout);
  assert.match(run.stdout, /# LOAD_SENSITIVE dod5-disk: detected measured=3000 bound=2000 load=60\.0/);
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
function startProgram(args) {
  const child = spawn(process.execPath, [HELPER, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  const out = [];
  const err = [];
  let seen = () => {};
  child.stdout.on('data', chunk => { out.push(chunk); seen(); });
  child.stderr.on('data', chunk => err.push(chunk));
  const done = new Promise(resolve => child.on('close', (code, signal) => resolve({ code, signal, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') })));
  const until = (pattern, ms) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no ${pattern} in: ${Buffer.concat(out).toString('utf8')}`)), ms);
    seen = () => { if (pattern.test(Buffer.concat(out).toString('utf8'))) { clearTimeout(timer); resolve(); } };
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

test('synthetic-load: a bad argument is refused with exit code 2 and no worker starts', () => {
  for (const args of [['--workers', '0'], ['--workers', 'x'], ['--workers'], ['--interval-ms', '-5'], ['--bogus', '1']]) {
    const run = spawnSync(process.execPath, [HELPER, ...args], { encoding: 'utf8', timeout: 30000 });
    assert.deepEqual([run.status, run.stdout], [2, ''], args.join(' '));
    assert.match(run.stderr, /^synthetic-load: /);
  }
});
