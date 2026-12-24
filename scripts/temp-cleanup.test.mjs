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
import { makeTemp, tempList, withCleanup } from '../launcher/test/helpers/test-temp.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

// Loaded into the child with --import. TEMP_FAULT names the module function, the argument that is compared, the text it has to contain,
// and the file that records each call that was made to fail. `listen` fails a Unix socket server instead of a module function.
// `noPipes` makes a failed spawn answer as Node does without file descriptors: a child with no stdio that emits `error`. `redirect`
// sends a folder of a fixed prefix into the temporary folder. `kills` records each signal that is sent to a child process.
const FAULT = `import cp from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const fault = JSON.parse(process.env.TEMP_FAULT);
const record = fs.appendFileSync;
const hit = value => {
  if (!String(value).includes(fault.match)) return false;
  record(fault.proof, String(value) + '\\n');
  return true;
};
const failure = () => new Error(fault.message);
let used = false;
if (fault.redirect) {
  const mkdtemp = fs.mkdtempSync;
  fs.mkdtempSync = (prefix, ...rest) => mkdtemp(prefix.startsWith(fault.redirect) ? path.join(os.tmpdir(), path.basename(prefix)) : prefix, ...rest);
}
if (fault.kills) {
  const kill = cp.ChildProcess.prototype.kill;
  cp.ChildProcess.prototype.kill = function (signal) {
    record(fault.proof + '.kills', signal + '\\n');
    return kill.call(this, signal);
  };
}
for (const { module, name } of fault.calls ?? []) {
  const target = { fs, fsp, cp, net }[module];
  const real = target[name];
  target[name] = Object.assign(function (...args) {
    if (!(fault.once && used) && hit(args[fault.at ?? 0])) {
      used = true;
      if (module === 'fsp') return Promise.reject(failure());
      if (fault.noPipes) {
        const child = new EventEmitter();
        process.nextTick(() => child.emit('error', Object.assign(failure(), { code: 'EMFILE' })));
        return Object.assign(child, { pid: undefined, kill: () => false });
      }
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
  const kills = fs.existsSync(`${proof}.kills`) ? fs.readFileSync(`${proof}.kills`, 'utf8').trim().split('\n') : [];
  return { tmp, kills, code: run.status, pass: count('pass'), fail: count('fail'), stdout: run.stdout, reached, left: fs.readdirSync(tmp).sort() };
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
  ['makeFakeRuntime, a step of its set-up', 'launcher/test/runtime.test.mjs', '^runtime: a daemon that does not answer', { calls: [fsCall('chmodSync')], match: '/afr-', once: true }],
  ['the sidecar harness, the real path of its folder', 'launcher/test/proxy-phase.test.mjs', '^spec14-phase: the probe header', { calls: [fsCall('realpathSync')], match: '/acs-' }],
  ['sidecar-start.test, the real path of its folder', 'launcher/test/sidecar-start.test.mjs', '^sidecar-start: ready', { calls: [fsCall('realpathSync')], match: '/acm-' }],
  ['probe.test, the real path of the P1 folder', 'launcher/test/probe.test.mjs', '^p1-sources: the sources are read', { calls: [fsCall('realpathSync')], match: '/ap1-' }],
  ['probe.test, the real path of the P3 folder', 'launcher/test/probe.test.mjs', '^P3: ', { calls: [fsCall('realpathSync')], match: '/ap3-' }],
  ['probe.test, the real path of the P7 folder', 'launcher/test/probe.test.mjs', '^P7: the read-only places refuse', { calls: [fsCall('realpathSync')], match: '/ap7-' }],
  ['supervisor.test, a spawn that throws', 'launcher/test/supervisor.test.mjs', '^supervisor: the relay starts before', { calls: [{ module: 'cp', name: 'spawn' }], at: 1, match: 'entry-main.mjs' }],
  ['supervisor.test, a spawn that gives a child without pipes', 'launcher/test/supervisor.test.mjs', '^supervisor: the relay starts before', { calls: [{ module: 'cp', name: 'spawn' }], at: 1, match: 'entry-main.mjs', noPipes: true }],
  ['relay.test, the construction of its echo server', 'launcher/test/relay.test.mjs', '^relay: arbitrary bytes', { calls: [{ module: 'net', name: 'createServer' }], match: '', once: true }],
  // The socket folder of this test has a fixed place in /tmp; the redirect puts it where this case can see it.
  ['snapshot.test, the construction of its socket server', 'launcher/test/snapshot.test.mjs', '^spec27-special-files: a Unix socket in the mailbox', { calls: [{ module: 'net', name: 'createServer' }], match: '', once: true, redirect: '/tmp/ac-s-' }],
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

// The release of a held runner fails in the test and again in its cleanup: the cleanup still stops the runner and removes the folder.
test('temp-cleanup: mutants.test stops its runner and removes its folder when the release of the runner fails', t => {
  const fault = { calls: [{ module: 'fsp', name: 'writeFile' }], match: '/seam/release', kills: true };
  const run = childTests(t, 'scripts/mutants.test.mjs', ['^mutants: a signal during a copy waits'], fault);
  assert.equal(run.reached.length, 2, run.stdout);
  assert.equal(run.code, 1, run.stdout);
  assert.deepEqual(run.kills, ['SIGINT', 'SIGTERM'], 'the signal of the test, then the stop by the cleanup');
  assert.deepEqual(run.left, []);
});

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

// ---- The helper (launcher/test/helpers/test-temp.mjs) ----

// A folder of this file for one helper test, with a file outside of what the helper is given to remove.
function arena(t) {
  const root = makeTemp('tch-');
  t.after(() => forceRemove(root));
  const sentinel = path.join(root, 'sentinel');
  fs.writeFileSync(sentinel, 'sentinel bytes\n');
  return { root, sentinel, make: name => { const dir = path.join(root, name); fs.mkdirSync(dir); return dir; } };
}

test('temp-cleanup: makeTemp gives the real path of a new folder under its base, and removes the folder when the set-up throws', t => {
  const { root, sentinel } = arena(t);
  const dir = makeTemp('own-', { base: root });
  assert.equal(dir, fs.realpathSync(dir));
  assert.deepEqual([path.dirname(dir), path.basename(dir).startsWith('own-')], [root, true]);
  assert.equal(makeTemp('own-', { base: root, setup: made => `${made} is set up` }).endsWith(' is set up'), true);
  const before = fs.readdirSync(root).sort();
  const failure = new Error('the set-up failed');
  let seen = null;
  assert.throws(() => makeTemp('gone-', { base: root, setup: made => { seen = made; fs.writeFileSync(path.join(made, 'part'), 'x'); throw failure; } }), error => error === failure);
  assert.equal(fs.existsSync(seen), false);
  assert.deepEqual(fs.readdirSync(root).sort(), before);
  assert.equal(fs.readFileSync(sentinel, 'utf8'), 'sentinel bytes\n');
});

test('temp-cleanup: a removal that also fails does not replace the error of the set-up', t => {
  const { root } = arena(t);
  const failure = new Error('the set-up failed');
  const second = new Error('the removal failed');
  assert.throws(() => makeTemp('kept-', { base: root, setup: () => { throw failure; }, remove: () => { throw second; } }), error => error === failure);
  assert.deepEqual(failure.cleanupErrors, [second]);
});

test('temp-cleanup: removeAll removes each listed folder, and a link in one of them but not what it points to', t => {
  const { sentinel, make } = arena(t);
  const list = tempList();
  const dirs = [list.add(make('a')), list.add(make('b'))];
  const sibling = make('sibling');
  fs.symlinkSync(sentinel, path.join(dirs[0], 'link'));
  fs.symlinkSync(sibling, path.join(dirs[1], 'link'));
  list.removeAll();
  assert.deepEqual(dirs.map(dir => fs.existsSync(dir)), [false, false]);
  assert.equal(fs.existsSync(sibling), true);
  assert.equal(fs.readFileSync(sentinel, 'utf8'), 'sentinel bytes\n');
});

test('temp-cleanup: removeAll tries every folder after a failure, reports the failures, and keeps what it could not remove', t => {
  const { make } = arena(t);
  const failing = new Set();
  const tried = [];
  const list = tempList(dir => { tried.push(path.basename(dir)); if (failing.has(dir)) throw new Error(`no removal of ${path.basename(dir)}`); fs.rmdirSync(dir); });
  const [a, b, c] = ['a', 'b', 'c'].map(name => list.add(make(name)));
  failing.add(a);
  assert.throws(() => list.removeAll(), /^Error: no removal of a$/);
  assert.deepEqual(tried, ['a', 'b', 'c']);
  assert.deepEqual([a, b, c].map(dir => fs.existsSync(dir)), [true, false, false]);
  const d = list.add(make('d'));
  failing.add(d);
  assert.throws(() => list.removeAll(), error => error instanceof AggregateError && error.errors.length === 2 && /no removal of a; no removal of d/.test(error.message));
  failing.clear();
  tried.length = 0;
  list.removeAll();
  assert.deepEqual(tried, ['a', 'd']);
});

test('temp-cleanup: release removes a listed folder at once and forgets it: a later folder at the same path stays', t => {
  const { make } = arena(t);
  const list = tempList();
  const dir = list.add(make('a'));
  list.release(dir);
  assert.equal(fs.existsSync(dir), false);
  make('a');
  fs.writeFileSync(path.join(dir, 'replacement'), 'replacement bytes\n');
  list.release(dir);
  list.removeAll();
  assert.equal(fs.existsSync(path.join(dir, 'replacement')), true, 'the later folder stays');
  assert.equal(fs.readFileSync(path.join(dir, 'replacement'), 'utf8'), 'replacement bytes\n');
});

test('temp-cleanup: release does not remove a folder that was never listed, and a release that fails stays listed', t => {
  const { make } = arena(t);
  let fail = true;
  const list = tempList(dir => { if (fail) throw new Error('no removal'); fs.rmdirSync(dir); });
  const other = make('other');
  assert.doesNotThrow(() => list.release(other), 'a folder that was never listed is not handed to the removal');
  assert.equal(fs.existsSync(other), true);
  const dir = list.add(make('a'));
  assert.throws(() => list.release(dir), /no removal/);
  fail = false;
  list.removeAll();
  assert.deepEqual([fs.existsSync(dir), fs.existsSync(other)], [false, true]);
});

test('temp-cleanup: withCleanup runs every step after the body, also when the body or a step fails', async () => {
  const ran = [];
  const step = (name, error = null) => () => { ran.push(name); if (error !== null) throw error; };
  assert.equal(await withCleanup(async () => 'result', [step('a'), step('b')]), 'result');
  const body = new Error('the body failed');
  const first = new Error('the first step failed');
  const second = new Error('the second step failed');
  await assert.rejects(withCleanup(() => { throw body; }, [step('c', first), step('d')]), error => error === body);
  assert.deepEqual(body.cleanupErrors, [first]);
  await assert.rejects(withCleanup(() => 1, [step('e', first), step('f')]), error => error === first);
  await assert.rejects(withCleanup(() => 1, [step('g', first), () => Promise.reject(second), step('h')]), error => error instanceof AggregateError && error.errors[0] === first && error.errors[1] === second);
  assert.deepEqual(ran, ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
});
