// Tests that the tests of this repository leave no temporary folder behind (issue #79, D-96). Each case runs real tests of one file in a
// child process whose temporary folder is a new, empty folder of this file, and lists that folder before removing it. A fault case loads a
// module into the child that makes one call fail at a chosen place, and records that the call was reached.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fixtureBase, forceRemove } from '../launcher/test/helpers/fixtures.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

// Loaded into the child with --import. TEMP_FAULT names the module function, the argument that is compared, the text it has to contain,
// and the file that records each call that was made to fail. `listen` fails a Unix socket server instead of a module function.
const FAULT = `import cp from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';

const fault = JSON.parse(process.env.TEMP_FAULT);
const record = fs.appendFileSync;
const hit = value => {
  if (!String(value).includes(fault.match)) return false;
  record(fault.proof, String(value) + '\\n');
  return true;
};
const failure = () => new Error(fault.message);
let used = false;
for (const { module, name } of fault.calls ?? []) {
  const target = { fs, fsp, cp }[module];
  const real = target[name];
  target[name] = Object.assign(function (...args) {
    if (!(fault.once && used) && hit(args[fault.at ?? 0])) {
      used = true;
      if (module === 'fsp') return Promise.reject(failure());
      throw failure();
    }
    return real.apply(this, args);
  }, real);
}
if (fault.listen) {
  const listen = net.Server.prototype.listen;
  const close = net.Server.prototype.close;
  const faulty = new WeakSet();
  net.Server.prototype.listen = function (...args) {
    if (typeof args[0] !== 'string' || !hit(args[0])) return listen.apply(this, args);
    faulty.add(this);
    if (fault.listen === 'throw') throw failure();
    if (fault.listen === 'error') process.nextTick(() => this.emit('error', failure()));
    else process.nextTick(args.at(-1));
    return this;
  };
  net.Server.prototype.close = function (...args) {
    if (fault.listen === 'close' && faulty.has(this)) throw failure();
    return close.apply(this, args);
  };
}
syncBuiltinESMExports();
`;

// The tests of \`file\` whose names match \`names\`, in a child whose temporary folder is new and empty. \`left\` is what stayed in it.
function childTests(t, file, names, fault = null) {
  // Under fixtureBase() and with a short name: the launcher's fixtures refuse a folder under /tmp, and a socket path has a short limit.
  const made = fs.mkdtempSync(path.join(fixtureBase(), 'tcl-'));
  // A child that fails to clean up may leave read-only export trees: forceRemove takes those too.
  t.after(() => forceRemove(made));
  const parent = fs.realpathSync(made);
  const tmp = path.join(parent, 't');
  fs.mkdirSync(tmp);
  const env = { ...process.env, TMPDIR: tmp };
  // The outer run's NODE_TEST_CONTEXT would make this inner run report to it instead of printing TAP.
  delete env.NODE_TEST_CONTEXT;
  delete env.NODE_COMPILE_CACHE;
  delete env.ACODER_TEST_IMAGE;
  const args = [];
  const proof = path.join(parent, 'proof');
  if (fault !== null) {
    const module = path.join(parent, 'fault.mjs');
    fs.writeFileSync(module, FAULT);
    args.push('--import', pathToFileURL(module).href);
    env.TEMP_FAULT = JSON.stringify({ message: 'injected by temp-cleanup.test', proof, ...fault });
  }
  // --test, as `npm test` runs a file: only then does a file-level hook that throws fail the run.
  args.push('--test', '--test-reporter=tap', ...names.map(name => `--test-name-pattern=${name}`), path.join(ROOT, file));
  const run = spawnSync(process.execPath, args, { cwd: ROOT, env, encoding: 'utf8', timeout: 90000 });
  const count = key => Number(new RegExp(`^# ${key} (\\d+)$`, 'm').exec(run.stdout)?.[1]);
  const reached = fs.existsSync(proof) ? fs.readFileSync(proof, 'utf8').trim().split('\n') : [];
  return { tmp, code: run.status, pass: count('pass'), fail: count('fail'), stdout: run.stdout, reached, left: fs.readdirSync(tmp).sort() };
}

test('temp-cleanup: real replay tests that make temporary folders pass and leave nothing', t => {
  const names = [
    '^R3 the toy repository is built by a script',
    '^R3 the toy repository stops at the commit',
    '^R3 a prepared run folder',
    '^R3 F-4 hashTree: a file, a folder or a link that vanishes',
    '^R5 D5 pilot --duty accepts only',
  ];
  const run = childTests(t, 'scripts/orchestrator-replay.test.mjs', names);
  assert.deepEqual([run.code, run.pass, run.fail], [0, names.length, 0], run.stdout);
  assert.deepEqual(run.left, []);
});

// relay.test.mjs listens on a Unix socket in its own folder; the fault is on that listen only.
const RELAY = ['launcher/test/relay.test.mjs', ['^relay: arbitrary bytes']];

for (const [label, listen] of [['an error event', 'error'], ['a synchronous throw', 'throw'], ['a close that throws', 'close']]) {
  test(`temp-cleanup: relay.test fails and leaves nothing when its echo server meets ${label}`, t => {
    const run = childTests(t, ...RELAY, { match: '/arl-', listen });
    assert.equal(run.reached.length, 1, run.stdout);
    assert.equal(path.dirname(path.dirname(run.reached[0])), run.tmp, 'the arl- folder was made inside the temporary folder of the child');
    assert.match(path.basename(path.dirname(run.reached[0])), /^arl-/);
    assert.equal(run.code, 1, run.stdout);
    // Only the listen faults reach the test as their own error; after a failing close the test may fail for its own reason first.
    if (listen !== 'close') assert.match(run.stdout, /injected by temp-cleanup\.test/);
    assert.deepEqual(run.left, []);
  });
}

// One fault for each place where a folder could be made and not yet be protected. `match` is part of the path that the failing call gets.
const fsCall = name => ({ module: 'fs', name });
const FAULTS = [
  ['dispatch.test, the real path of a new world', 'scripts/dispatch.test.mjs', '^2: offer for a reviewer names', { calls: [fsCall('realpathSync')], match: '/acoder-dispatch-' }],
  ['orchestrator-cost.test, the constructor of a stub', 'scripts/orchestrator-cost.test.mjs', '^usage: a missing command', { calls: [fsCall('mkdirSync')], match: '/acoder-cost-' }],
  ['makeFixture, the real path of its base', 'launcher/test/payload.test.mjs', '^S4-AC3: the agent payload', { calls: [fsCall('realpathSync')], match: '/acoder-t-' }],
  ['makeFixture, a write of its set-up', 'launcher/test/payload.test.mjs', '^S4-AC3: the agent payload', { calls: [fsCall('writeFileSync')], match: '/skill/SKILL.md' }],
  ['payload.test, a release that fails', 'launcher/test/payload.test.mjs', '^S4-AC3: the agent payload', { calls: [fsCall('rmSync')], match: '/acoder-staging-', once: true }],
  ['payload.test, the write of the sidecar double', 'launcher/test/payload.test.mjs', '^S4-AC3: a sidecar double', { calls: [fsCall('writeFileSync')], match: '/double.mjs' }],
  ['makeFakeRuntime, a step of its set-up', 'launcher/test/runtime.test.mjs', '^runtime: a daemon that does not answer', { calls: [fsCall('chmodSync')], match: '/afr-' }],
  ['the sidecar harness, the real path of its folder', 'launcher/test/proxy-phase.test.mjs', '^spec14-phase: the probe header', { calls: [fsCall('realpathSync')], match: '/acs-' }],
  ['sidecar-start.test, the real path of its folder', 'launcher/test/sidecar-start.test.mjs', '^sidecar-start: ready', { calls: [fsCall('realpathSync')], match: '/acm-' }],
  ['probe.test, the real path of the P1 folder', 'launcher/test/probe.test.mjs', '^p1-sources: the sources are read', { calls: [fsCall('realpathSync')], match: '/ap1-' }],
  ['probe.test, the real path of the P3 folder', 'launcher/test/probe.test.mjs', '^P3: ', { calls: [fsCall('realpathSync')], match: '/ap3-' }],
  ['probe.test, the real path of the P7 folder', 'launcher/test/probe.test.mjs', '^P7: the read-only places refuse', { calls: [fsCall('realpathSync')], match: '/ap7-' }],
  ['supervisor.test, a spawn that throws', 'launcher/test/supervisor.test.mjs', '^supervisor: the relay starts before', { calls: [{ module: 'cp', name: 'spawn' }], at: 1, match: 'entry-main.mjs' }],
  ['synthetic-load.test, the link to the helpers', 'launcher/test/synthetic-load.test.mjs', '^synthetic-load: the program starts when it is run through', { calls: [fsCall('symlinkSync')], at: 1, match: '/acr-load-' }],
];

for (const [label, file, name, fault] of FAULTS) {
  test(`temp-cleanup: nothing is left after a fault: ${label}`, t => {
    const run = childTests(t, file, [name], fault);
    assert.ok(run.reached.length >= 1, `the fault was reached: ${run.stdout}`);
    assert.equal(run.code, 1, run.stdout);
    assert.deepEqual(run.left, []);
  });
}

// A first removal that fails: the later folders are still removed, so only the one that could not be removed stays.
for (const [label, file, name, prefix] of [
  ['notify.test', 'scripts/notify.test.mjs', '^the endpoint is the constant Pushover URL', 'acoder-notify-mailbox-'],
  ['refusal.test', 'scripts/refusal.test.mjs', '^command line: ', 'refusal-test-'],
  ['usage-reading.test', 'scripts/usage-reading.test.mjs', '^command line: ', 'usage-reading-test-'],
]) {
  test(`temp-cleanup: ${label} removes its other folders when one removal fails, and fails`, t => {
    const run = childTests(t, file, [name], { calls: [fsCall('rmSync'), { module: 'fsp', name: 'rm' }], match: `/${prefix}`, once: true });
    assert.equal(run.reached.length, 1, run.stdout);
    assert.equal(run.code, 1, run.stdout);
    assert.deepEqual(run.left, [path.basename(run.reached[0])]);
  });
}
