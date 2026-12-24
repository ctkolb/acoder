#!/usr/bin/env node
// Mutation runner for suites run with `node --test`; see "Mutation runner" in docs/ci.md.
// Test output is read from the structured events of this file's own `node --test` reporter (the default export),
// so no result depends on the console format of one Node version.
import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, mkdtempSync, openSync } from 'node:fs';
import { chmod, cp, lstat, readdir, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const FORMAT = 'acoder-mutants-result/1';
const DEFAULT_TIMEOUT_SECONDS = 120;
const DEFAULT_HEARTBEAT_SECONDS = 60;
const MAX_HEARTBEAT_SECONDS = 3600;
const MAX_JOBS = 8;
const MAX_AUTO_JOBS = 4;
const LOAD_POLL_MILLISECONDS = 2000;
const WATCH_MILLISECONDS = 200;
const REMOVE_ATTEMPTS = 5;
const REMOVE_WAIT_MILLISECONDS = 100;
const FLAGS = {
  '--mutants': 'mutants', '--out': 'out', '--root': 'root',
  '--timeout-seconds': 'timeoutSeconds', '--after-each-script': 'afterEachScript',
  '--jobs': 'jobs', '--stop-at-first-kill': 'stopAtFirstKill', '--heartbeat-seconds': 'heartbeatSeconds',
};
const FIELDS = ['anchor', 'expect', 'file', 'modules', 'name', 'replacement', 'why'];
const GLOB_CHARACTERS = /[*?[\]{}()!]/;

class UsageError extends Error {}
// What a run that a signal ended is left with: no verdict, no result file and no line on standard error.
class Interrupted extends Error {}

export function parseArguments(argv) {
  const values = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = FLAGS[argv[i]];
    if (key === undefined) throw new UsageError(`unknown argument ${JSON.stringify(argv[i])}`);
    if (argv[i + 1] === undefined || argv[i + 1] in FLAGS) throw new UsageError(`${argv[i]} needs a value`);
    if (key in values) throw new UsageError(`${argv[i]} was given twice`);
    values[key] = argv[i + 1];
  }
  for (const required of ['mutants', 'out']) {
    if (!(required in values)) throw new UsageError(`missing --${required}`);
  }
  const seconds = values.timeoutSeconds ?? String(DEFAULT_TIMEOUT_SECONDS);
  if (!/^[1-9]\d*$/.test(seconds)) throw new UsageError('--timeout-seconds must be a positive whole number');
  const script = values.afterEachScript ?? null;
  if (script !== null && !/^[\w@:.\/][\w@:.\/-]*$/.test(script)) throw new UsageError('--after-each-script must be an npm script name');
  const jobs = values.jobs ?? 'auto';
  if (jobs !== 'auto' && !(/^[1-9]\d*$/.test(jobs) && Number(jobs) <= MAX_JOBS)) throw new UsageError(`--jobs must be auto or a whole number from 1 to ${MAX_JOBS}`);
  // The hook runs in the root after a test run and cannot tell which of several concurrent runs it follows.
  if (script !== null && jobs !== 'auto' && Number(jobs) > 1) throw new UsageError('--jobs above 1 cannot be combined with --after-each-script');
  const stop = values.stopAtFirstKill ?? 'off';
  if (stop !== 'on' && stop !== 'off') throw new UsageError('--stop-at-first-kill must be on or off');
  const heartbeat = values.heartbeatSeconds ?? String(DEFAULT_HEARTBEAT_SECONDS);
  if (!/^[1-9]\d*$/.test(heartbeat) || Number(heartbeat) > MAX_HEARTBEAT_SECONDS) throw new UsageError(`--heartbeat-seconds must be a whole number from 1 to ${MAX_HEARTBEAT_SECONDS}`);
  return {
    mutants: path.resolve(values.mutants), out: path.resolve(values.out), root: path.resolve(values.root ?? '.'),
    timeoutSeconds: Number(seconds), afterEachScript: script,
    jobs: jobs === 'auto' ? (script === null ? autoJobs(os.availableParallelism()) : 1) : Number(jobs),
    stopAtFirstKill: stop === 'on', heartbeatSeconds: Number(heartbeat),
  };
}

// A further test run is started only while the 1-minute load average of the host is below the number of cores; one run is always allowed.
export const loadLimit = () => os.availableParallelism();

// Half the cores, at least 1 and at most MAX_AUTO_JOBS: a test run is not one core, and the host has other work.
export const autoJobs = cores => Math.min(MAX_AUTO_JOBS, Math.max(1, Math.floor(cores / 2)));

function relativePath(value, what) {
  if (typeof value !== 'string' || value === '' || value.includes('\0')) throw new UsageError(`${what} must be a non-empty relative path`);
  if (path.isAbsolute(value) || value.split('/').includes('..')) throw new UsageError(`${what} must stay inside the root: ${JSON.stringify(value)}`);
  const normalized = path.posix.normalize(value);
  if (normalized === '.' || normalized.endsWith('/')) throw new UsageError(`${what} must name a file: ${JSON.stringify(value)}`);
  return normalized;
}

export function validateMutants(text) {
  let list;
  try { list = JSON.parse(text); } catch { throw new UsageError('the mutants file is not valid JSON'); }
  if (!Array.isArray(list) || list.length === 0) throw new UsageError('the mutants file must be a non-empty JSON list');
  const names = new Set();
  return list.map((entry, index) => {
    const label = `mutant ${index + 1}`;
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) throw new UsageError(`${label} is not an object`);
    if (Object.keys(entry).sort().join() !== FIELDS.join()) throw new UsageError(`${label} must have exactly the fields ${FIELDS.join(', ')}`);
    const { name, anchor, replacement, expect, why } = entry;
    if (typeof name !== 'string' || name === '' || name === CONTROL_NAME) throw new UsageError(`${label} needs a unique non-empty name other than ${CONTROL_NAME}`);
    if (names.has(name)) throw new UsageError(`duplicate mutant name ${JSON.stringify(name)}`);
    names.add(name);
    if (typeof anchor !== 'string' || anchor === '') throw new UsageError(`${label}: anchor must be a non-empty string`);
    if (typeof replacement !== 'string' || typeof why !== 'string') throw new UsageError(`${label}: replacement and why must be strings`);
    if (expect !== 'KILLED' && expect !== 'EQUIVALENT') throw new UsageError(`${label}: expect must be KILLED or EQUIVALENT`);
    if (!Array.isArray(entry.modules) || entry.modules.length === 0) throw new UsageError(`${label}: modules must be a non-empty list`);
    const modules = entry.modules.map(module => {
      const normalized = relativePath(module, `${label}: module`);
      if (GLOB_CHARACTERS.test(normalized) || normalized.startsWith('-')) throw new UsageError(`${label}: module ${JSON.stringify(module)} must be a plain file path`);
      return normalized;
    });
    if (new Set(modules).size !== modules.length) throw new UsageError(`${label}: modules lists a file twice`);
    return { name, file: relativePath(entry.file, `${label}: file`), anchor, replacement, modules, expect, why };
  });
}

export const CONTROL_NAME = 'neutral-control';

// ---- Test events -------------------------------------------------------------------------------------------------

// A `node --test` reporter: one JSON line per finished test. Wrapper failures ("1 subtest failed") are kept but flagged.
export default async function* reporter(source) {
  const started = [];
  for await (const { type, data } of source) {
    if (type === 'test:start') {
      started.length = data.nesting;
      started[data.nesting] = data.name;
      continue;
    }
    if (type !== 'test:pass' && type !== 'test:fail') continue;
    const error = data.details?.error;
    const file = data.file ?? null;
    const message = String(error?.cause?.message ?? error?.message ?? '');
    yield `${JSON.stringify({
      type: type === 'test:pass' ? 'pass' : 'fail',
      name: data.name, path: [...started.slice(0, data.nesting), data.name], nesting: data.nesting, file,
      fileLevel: file !== null && data.nesting === 0 && [file, path.basename(file), path.relative(process.cwd(), file)].includes(data.name),
      suite: data.details?.type === 'suite', skip: Boolean(data.skip), todo: Boolean(data.todo),
      failureType: error?.failureType ?? null,
      // The error crosses a process boundary as plain data, so `instanceof` is not available: an assertion failure is an
      // AssertionError by name AND by code. Either alone is a writable property that any thrown Error can carry.
      assertion: error?.cause?.name === 'AssertionError' && error?.cause?.code === 'ERR_ASSERTION',
      message: message.slice(0, 1000),
    })}\n`;
  }
}

// One line on standard output, written when the fact is known. Everything the runner prints goes through here.
const report = line => process.stdout.write(`${line}\n`);
const seconds = since => ((Date.now() - since) / 1000).toFixed(1);

const emptyCounts = () => ({ tests: 0, pass: 0, fail: 0, skipped: 0, cancelled: 0 });

// Turns reporter events into counts. A wrapper (suite, or a test whose subtests failed) is not a test; the synthetic
// pass the runner reports for a file without tests is not a test; a todo test counts as skipped.
// What one event is: null for a wrapper (not a test), else pass, skipped, cancelled or fail.
function stateOf(event) {
  const wrapper = event.type === 'fail' && (event.failureType === 'subtestsFailed' || (event.suite && event.failureType === 'cancelledByParent'));
  if (wrapper || (event.type === 'pass' && (event.suite || event.fileLevel))) return null;
  return event.skip || event.todo ? 'skipped' : event.type === 'pass' ? 'pass' : event.failureType === 'cancelledByParent' ? 'cancelled' : 'fail';
}

// The first test of the events that failed (a wrapper, a cancelled and a skipped test are not one), or null. `assertion` says it
// was an assertion failure, `named` that it belongs to a module the row names; a run stopped there is KILLED only when both hold.
export function stopDecision(events, modules, root) {
  for (const [index, event] of events.entries()) {
    if (stateOf(event) !== 'fail') continue;
    return { index, assertion: Boolean(event.assertion), named: typeof event.file === 'string' && modules.includes(path.relative(root, event.file)) };
  }
  return null;
}

export function summarizeEvents(events, root = null) {
  const summary = { ...emptyCounts(), failing_tests: [], assertion_failures: 0, other_failures: 0, first_failure: null, files: {} };
  const label = event => [event.file === null ? '' : root === null ? event.file : path.relative(root, event.file), ...(event.path ?? [event.name])].filter(Boolean).join(' > ');
  for (const event of events) {
    const state = stateOf(event);
    if (state === null) continue;
    const file = event.file === null ? '' : root === null ? event.file : path.relative(root, event.file);
    const counts = summary.files[file] ??= emptyCounts();
    for (const target of [summary, counts]) { target.tests++; target[state]++; }
    if (state !== 'fail') continue;
    summary.failing_tests.push(label(event));
    summary[event.assertion ? 'assertion_failures' : 'other_failures']++;
    summary.first_failure ??= `${label(event)}: ${(event.message ?? '').split('\n').find(line => line.trim()) ?? event.failureType ?? 'failed'}`.slice(0, 400);
  }
  summary.failing_tests.sort();
  return summary;
}

// ---- Processes and copies -----------------------------------------------------------------------------------------

const live = new Map(); // child process -> start time in milliseconds
const sessions = new Set();
let interruptedBy = null; // the first signal that came, or null

function killGroup(child) {
  try { process.kill(-child.pid, 'SIGKILL'); } catch { /* the group is already gone */ }
}

// Runs a command in its own process group with output sent to a file; the group is killed at the time limit and
// after the command exits, so nothing a test started outlives its run. `watch`, when given, is asked every
// WATCH_MILLISECONDS while the command runs and kills the group when it answers true (the early stop). After a signal
// nothing starts, and a command that was running ends in Interrupted, so it is never judged.
function launch(command, args, { cwd, env, log, timeoutSeconds, watch = null }) {
  return new Promise((resolve, reject) => {
    if (interruptedBy !== null) {
      reject(new Interrupted());
      return;
    }
    const fd = openSync(log, 'w');
    let timedOut = false, finished = false, asking = false;
    const child = spawn(command, args, { cwd, env, detached: true, stdio: ['ignore', fd, fd] });
    live.set(child, Date.now());
    const timer = setTimeout(() => { timedOut = true; killGroup(child); }, timeoutSeconds * 1000);
    const watcher = watch === null ? null : setInterval(async () => {
      if (asking) return;
      asking = true;
      try { if (await watch() && !finished) killGroup(child); } catch { /* the read of the events after the exit decides */ } finally { asking = false; }
    }, WATCH_MILLISECONDS);
    const finish = (code, signal, error = null) => {
      finished = true;
      clearTimeout(timer);
      clearInterval(watcher);
      killGroup(child);
      live.delete(child);
      closeSync(fd);
      if (interruptedBy !== null) reject(new Interrupted());
      else resolve({ code, signal, timedOut, error });
    };
    child.on('error', error => finish(null, null, error));
    child.on('exit', (code, signal) => finish(code, signal));
  });
}

// ---- Pool -------------------------------------------------------------------------------------------------------------

// Runs tasks in the order given, at most `jobs` at a time. A further task starts only while the 1-minute load average is
// below the load limit; with nothing running one always starts, so a busy host slows the run and never stops it. `wait` is the
// pause before the load is looked at again.
export function createPool({ jobs, loadAverage = () => os.loadavg()[0], loadLimit: limit = loadLimit(), wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)) }) {
  const queue = [];
  let active = 0, throttled = false, polling = false, aborted = null;
  const start = ({ task, resolve, reject }) => {
    active++;
    let promise;
    try { promise = Promise.resolve(task()); } catch (error) { promise = Promise.reject(error); }
    promise.then(resolve, reject).finally(() => { active--; pump(); });
  };
  function pump() {
    throttled = false;
    while (queue.length > 0 && active < jobs) {
      if (active > 0 && loadAverage() >= limit) { throttled = true; break; }
      start(queue.shift());
    }
    if (throttled && !polling) {
      polling = true;
      wait(LOAD_POLL_MILLISECONDS).then(() => { polling = false; pump(); });
    }
  }
  return {
    run: task => aborted !== null ? Promise.reject(aborted) : new Promise((resolve, reject) => { queue.push({ task, resolve, reject }); pump(); }),
    // Nothing waiting starts any more and each waiting task is rejected with the error; a task that has started is left alone.
    abort(error) { aborted ??= error; for (const { reject } of queue.splice(0)) reject(aborted); },
    state: () => ({ active, queued: queue.length, throttled }),
    jobs,
  };
}

// Waits for every promise (so that no run is left going when the session is removed) and then throws the first failure.
async function settleAll(pool, promises) {
  const settled = await Promise.allSettled(promises.map(promise => promise.catch(error => { pool.abort(error); throw error; })));
  const failure = settled.find(outcome => outcome.status === 'rejected');
  if (failure) throw failure.reason;
  return settled.map(outcome => outcome.value);
}

async function copyRoot(root, destination) {
  const modules = path.join(root, 'node_modules');
  await cp(root, destination, {
    recursive: true, verbatimSymlinks: true,
    filter: source => path.basename(source) !== '.git' && source !== modules,
  });
  if (await lstat(modules).then(() => true, () => false)) await symlink(await realpath(modules), path.join(destination, 'node_modules'), 'dir');
}

// A test may leave a folder without write permission, which stops a removal. Only folders are changed; no link is followed.
async function makeWritable(directory) {
  const info = await lstat(directory).catch(() => null);
  if (!info?.isDirectory()) return;
  await chmod(directory, info.mode | 0o700).catch(() => {});
  for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
    if (entry.isDirectory()) await makeWritable(path.join(directory, entry.name));
  }
}

// Removes a folder the runner made. A removal that fails, or after which the path is there again, is tried a few times;
// then the path is named on standard error, `context.unclean` is set and the answer is false.
async function removeOwned(context, directory) {
  let failure;
  for (let attempt = 1; attempt <= REMOVE_ATTEMPTS; attempt++) {
    if (attempt > 1) await new Promise(resolve => setTimeout(resolve, REMOVE_WAIT_MILLISECONDS * (attempt - 1)));
    try {
      await rm(directory, { recursive: true, force: true });
      if (await lstat(directory).then(() => false, error => error.code === 'ENOENT')) return true;
      failure = 'it was written again after its removal';
    } catch (error) {
      failure = error.code ?? error.message;
      await makeWritable(directory);
    }
  }
  context.unclean = true;
  process.stderr.write(`mutants: could not remove ${directory}: ${failure}\n`);
  return false;
}

// The --after-each-script hook runs in the root after every test run, also after a time-out, under the same time limit.
async function afterEach(context, name, label) {
  const script = context.afterEachScript;
  if (script === null) return null;
  const outcome = await launchIsolated(context, name, 'npm', ['run', '--silent', script], {
    cwd: context.root, log: path.join(context.session, `${label}.hook.log`), timeoutSeconds: context.timeoutSeconds,
  });
  if (outcome.error) return `could not start npm: ${outcome.error.message}`;
  if (outcome.timedOut) return `npm run ${script} exceeded ${context.timeoutSeconds} seconds`;
  return outcome.code === 0 ? null : `npm run ${script} exited with ${outcome.code ?? outcome.signal}`;
}

// The environment of every process the runner starts: the caller's, plus MUTANT_NAME and a TMPDIR of its own. NODE_TEST_CONTEXT is Node's own
// marker for a process started by `node --test`; passed on, it makes a nested `node --test` misreport its tests (owner
// decision D-R22), so it is the one caller variable that is removed.
function childEnvironment(name) {
  const environment = { ...process.env, MUTANT_NAME: name };
  delete environment.NODE_TEST_CONTEXT;
  return environment;
}

// Launches a test run or a hook with a new temporary folder inside the session, which is removed when its process group has
// ended, so what it left there goes too, also when it was killed. The name is a number: tests put local sockets under it.
async function launchIsolated(context, name, command, args, options) {
  const temporary = path.join(context.session, String(++context.temporaries));
  mkdirSync(temporary);
  try { return await launch(command, args, { ...options, env: { ...childEnvironment(name), TMPDIR: temporary } }); }
  finally { await removeOwned(context, temporary); }
}

// The lines of the events file as events, or null when one is not JSON. A killed run may end in half a line: with
// `dropLast` that last piece is left out.
export const parseEvents = (text, dropLast) => {
  const lines = text.split('\n');
  if (dropLast) lines.pop();
  try { return lines.filter(Boolean).map(line => JSON.parse(line)); } catch { return null; }
};

// One `node --test` run of `modules` in `directory` (module paths never start with `-`, see validateMutants); counts come from the reporter events, never from the console.
// With `stopAtFirstKill` the run is killed at its first failing test and judged on the events up to it (`stopped` says what that
// test was); the poll only decides when to kill, the judged events are always cut at the first failing test of the file.
async function testRun(context, { directory, modules, name, label, stopAtFirstKill = false }) {
  const events = path.join(context.session, `${label}.events`);
  const real = await realpath(directory);
  const watch = stopAtFirstKill ? async () => {
    const text = await readFile(events, 'utf8').catch(() => '');
    const seen = parseEvents(text.slice(0, text.lastIndexOf('\n') + 1), false);
    return seen !== null && stopDecision(seen, modules, real) !== null;
  } : null;
  const outcome = await launchIsolated(context, name, process.execPath, [
    '--test', `--test-reporter=${import.meta.filename}`, `--test-reporter-destination=${events}`, ...modules,
  ], { cwd: directory, log: path.join(context.session, `${label}.log`), timeoutSeconds: context.timeoutSeconds, watch });
  const hook = await afterEach(context, name, label);
  const text = await readFile(events, 'utf8').catch(() => '');
  let parsed = parseEvents(text, stopAtFirstKill && !text.endsWith('\n'));
  const stopped = stopAtFirstKill && parsed !== null ? stopDecision(parsed, modules, real) : null;
  if (stopped !== null) parsed = parsed.slice(0, stopped.index + 1);
  const summary = summarizeEvents(parsed ?? [], real);
  return { exit_code: outcome.code ?? -1, timedOut: outcome.timedOut, hook, error: outcome.error?.message ?? (parsed === null ? 'unreadable test events' : null), summary, stopped };
}

// ---- Baseline ---------------------------------------------------------------------------------------------------

// The two clean runs of the whole file (never stopped early); with more than one job they overlap.
async function baselineRuns(context, pool, modules) {
  return settleAll(pool, [1, 2].map(number => pool.run(async () => {
    const started = Date.now();
    const directory = path.join(context.session, `baseline-${number}`);
    try {
      await copyRoot(context.root, directory);
      const run = await testRun(context, { directory, modules, name: `baseline-${number}`, label: `baseline-${number}` });
      report(`baseline ${number} of 2: ${run.summary.tests} tests, exit ${run.exit_code}, ${seconds(started)}s`);
      return run;
    } finally { await removeOwned(context, directory); }
  })));
}

const sameCounts = (a, b) => Object.keys(emptyCounts()).every(key => a[key] === b[key]);

// A module has a usable baseline only when both clean runs ran it, agree on its counts, and it ran at least one test
// with no failure, skip or cancellation. A timed-out or crashed run, or a non-zero exit with no failing test, taints all.
function baselineModules(modules, runs) {
  const tainted = runs.some(run => run.timedOut || run.error || run.hook || (run.exit_code !== 0 && run.summary.fail + run.summary.cancelled === 0));
  return new Map(modules.map(module => {
    const [a, b] = runs.map(run => run.summary.files[module]);
    const clean = !tainted && a && b && a.tests > 0 && a.fail + a.skipped + a.cancelled === 0 && sameCounts(a, b);
    return [module, clean ? a : null];
  }));
}

// ---- Main ----------------------------------------------------------------------------------------------------------

const failedPrerequisite = explanation => ({ invalid: explanation });

// The text of a file of the root, or why it cannot be used. The root is only read, never written, and the path must
// reach a regular file without passing through a symbolic link, so a copy cannot lead back to the root.
async function sourceText(root, file) {
  let current = root;
  const segments = file.split('/');
  for (const [index, segment] of segments.entries()) {
    current = path.join(current, segment);
    const info = await lstat(current).catch(() => null);
    if (info === null) return failedPrerequisite(`${file} does not exist`);
    if (info.isSymbolicLink()) return failedPrerequisite(`${file} passes through a symbolic link`);
    if (index === segments.length - 1 ? !info.isFile() : !info.isDirectory()) return failedPrerequisite(`${file} is not a regular file inside the root`);
  }
  const buffer = await readFile(current);
  const text = buffer.toString('utf8');
  return Buffer.from(text, 'utf8').equals(buffer) ? { text } : failedPrerequisite(`${file} is not UTF-8 text`);
}

// Refuses a module that is, or passes through, a symbolic link: the copy keeps links as they are, so such a module could
// run a file outside the copy before anything is checked. Nothing has been created or run when this throws; a module
// that does not exist is left to its baseline, where it is INVALID.
async function refuseLinkedModules(root, mutants) {
  for (const module of new Set(mutants.flatMap(mutant => mutant.modules))) {
    let current = root;
    for (const segment of module.split('/')) {
      current = path.join(current, segment);
      const info = await lstat(current).catch(() => null);
      if (info === null) break;
      if (info.isSymbolicLink()) throw new UsageError(`module ${JSON.stringify(module)} passes through a symbolic link`);
    }
  }
}

async function mutatedText(root, mutant) {
  const source = await sourceText(root, mutant.file);
  if (source.invalid) return source;
  const { text } = source;
  let occurrences = 0;
  for (let at = text.indexOf(mutant.anchor); at !== -1; at = text.indexOf(mutant.anchor, at + 1)) occurrences++;
  if (occurrences !== 1) return failedPrerequisite(`the anchor occurs ${occurrences} times in ${mutant.file}`);
  if (mutant.replacement === mutant.anchor) return failedPrerequisite('the replacement equals the anchor');
  const start = text.indexOf(mutant.anchor);
  return { text: text.slice(0, start) + mutant.replacement + text.slice(start + mutant.anchor.length) };
}

// One run of a mutant in its own fresh copy of the root.
async function mutantRun(context, mutant, text, label, stopAtFirstKill) {
  const directory = path.join(context.session, label);
  try {
    await copyRoot(context.root, directory);
    const target = path.join(directory, mutant.file);
    const { mode } = await stat(target);
    await rm(target);
    await writeFile(target, text, { mode: mode & 0o777 });
    return await testRun(context, { directory, modules: mutant.modules, name: mutant.name, label, stopAtFirstKill });
  } finally {
    await removeOwned(context, directory);
  }
}

const sumCounts = (usable, modules) => modules.reduce((total, module) => {
  for (const key of Object.keys(total)) total[key] += usable.get(module)[key];
  return total;
}, emptyCounts());

// Judges one run against the summed counts of the clean baseline of the same modules. A failing test that is not an
// assertion failure (a load error, a thrown error, a timeout) is never evidence of a kill. The baseline modules have no
// failing test in either clean run, so a failing test here is never one that already failed there.
export function judge(run, expected, timeoutSeconds) {
  const { summary } = run;
  if (run.hook) return { kind: 'invalid', detail: `hook: ${run.hook}`, explanation: run.hook };
  if (run.timedOut) return { kind: 'invalid', detail: 'timeout', explanation: `the run exceeded ${timeoutSeconds} seconds` };
  const setup = explanation => ({ kind: 'invalid', detail: 'setup', explanation });
  if (run.error) return setup(run.error);
  if (summary.other_failures > 0) return setup(summary.first_failure ?? 'a test failed without an assertion failure');
  if (summary.skipped > 0 || summary.cancelled > 0) return setup(`${summary.skipped} skipped and ${summary.cancelled} cancelled tests`);
  // A run stopped at its first failing test is partial, so the count of the baseline does not apply to it; it kills only when
  // that test failed an assertion in a module the row names (an error of the harness was caught above).
  if (run.stopped) return run.stopped.assertion && run.stopped.named ? { kind: 'failed', failing: summary.failing_tests } : setup('the first failing test is not an assertion failure of a module the row names');
  if (summary.tests !== expected.tests) return setup(`${summary.tests} tests ran; the baseline ran ${expected.tests}`);
  if (run.exit_code === 0 && summary.fail === 0) return { kind: 'survived' };
  if (summary.assertion_failures > 0 && run.exit_code !== 0) return { kind: 'failed', failing: summary.failing_tests };
  return setup(`exit code ${run.exit_code} without a failing test`);
}

const runRecord = ({ exit_code, summary, stopped }) => ({
  exit_code, tests: summary.tests, pass: summary.pass, fail: summary.fail, skipped: summary.skipped, cancelled: summary.cancelled,
  failing_tests: summary.failing_tests, assertion_failures: summary.assertion_failures, stopped_early: stopped !== null,
});

// Runs a mutant twice (a second time only while the first run is valid) and judges each run on its own. With a pool both runs
// are started at once and the second is dropped when the first is invalid, which gives the same runs and verdicts.
async function runTwice(context, mutant, text, expected, label, { early = false, pool = null } = {}) {
  const runs = [], verdicts = [];
  const both = pool === null ? null : [1, 2].map(number => pool.run(() => mutantRun(context, mutant, text, `${label}-${number}`, early)));
  const finished = both === null ? null : await settleAll(pool, both);
  for (const number of [1, 2]) {
    const run = finished === null ? await mutantRun(context, mutant, text, `${label}-${number}`, early) : finished[number - 1];
    runs.push(run);
    verdicts.push(judge(run, expected, context.timeoutSeconds));
    if (verdicts.at(-1).kind === 'invalid') break;
  }
  return { runs, verdicts };
}

// KILLED needs the same assertion failures in both runs; any disagreement or invalid run is INVALID, never a kill.
function settle(verdicts) {
  const [first, second] = verdicts;
  const last = verdicts.at(-1);
  if (last.kind === 'invalid') return { outcome: 'INVALID', detail: last.detail, explanation: last.explanation };
  if (first.kind !== second.kind || (first.kind === 'failed' && first.failing.join('\n') !== second.failing.join('\n'))) {
    return { outcome: 'INVALID', detail: 'unstable', explanation: 'two runs of the same mutant disagree' };
  }
  return { outcome: first.kind === 'survived' ? 'SURVIVED' : 'KILLED', detail: null, explanation: null };
}

async function evaluate(context, mutant, usable, index) {
  const prepared = await mutatedText(context.root, mutant);
  if (prepared.invalid) return invalidResult(mutant, 'anchor', prepared.invalid);
  const { runs, verdicts } = await runTwice(context, mutant, prepared.text, sumCounts(usable, mutant.modules), `mutant-${index}`, { early: context.stopAtFirstKill });
  const { outcome, detail, explanation } = settle(verdicts);
  const equivalent = outcome === 'SURVIVED' && mutant.expect === 'EQUIVALENT' && mutant.why.trim() !== '';
  const { summary } = runs[0];
  return {
    name: mutant.name, file: mutant.file, expect: mutant.expect, result: equivalent ? 'EQUIVALENT' : outcome, detail, tests: summary.tests,
    assertion_failures: summary.assertion_failures, failing_tests: summary.failing_tests, reruns: runs.length - 1,
    first_failure: explanation ?? (outcome === 'KILLED' ? summary.first_failure : null), runs: runs.map(runRecord),
  };
}

const HASH_COMMENTS = /\.(?:sh|bash|py|rb|ya?ml|toml|conf|ini)$/;

// The neutral control appends one comment line to the first mutated file and must survive on every usable module.
// It is not a mutant: it has no entry in the result list. It is INVALID when it cannot run because no module has a valid
// baseline, and null when no mutated file can be read (every mutant is then INVALID on its own anchor).
async function runControl(context, pool, mutants, usable, modules) {
  const controlModules = modules.filter(module => usable.get(module) !== null);
  if (controlModules.length === 0) return { result: 'INVALID', explanation: 'the neutral control could not run: no module has a valid baseline' };
  for (const { file } of mutants) {
    const source = await sourceText(context.root, file);
    if (source.invalid) continue;
    const comment = HASH_COMMENTS.test(file) ? '# acoder-mutants neutral control' : '// acoder-mutants neutral control';
    const text = `${source.text}${source.text.endsWith('\n') ? '' : '\n'}${comment}\n`;
    const { verdicts } = await runTwice(context, { name: CONTROL_NAME, file, modules: controlModules }, text, sumCounts(usable, controlModules), 'control', { pool: pool.jobs > 1 ? pool : null });
    const { outcome, explanation } = settle(verdicts);
    return { result: outcome, explanation: `the neutral control did not survive (${explanation ?? outcome})` };
  }
  return null;
}

// The session holds copies of the root, so it must not be inside the root: copying a directory into itself fails.
async function refuseTemporaryDirectoryInRoot(root) {
  const temporary = await realpath(os.tmpdir()).catch(() => path.resolve(os.tmpdir()));
  const relative = path.relative(await realpath(root), temporary);
  if (relative.split(path.sep)[0] !== '..' && !path.isAbsolute(relative)) {
    throw new UsageError(`--root contains the temporary directory ${temporary}; set TMPDIR to a directory outside the root`);
  }
}

// One line per row, written when its result is known: result, name, the reason when INVALID, and the seconds the row took.
const rowLine = (result, since) => `${result.result.padEnd(10)} ${result.name}${result.detail ? ` (${result.detail})` : ''} ${seconds(since)}s`;

// A line every `heartbeatSeconds` while the run is going, so that a long run can be told from a stuck one: how many rows are
// done, how many test runs are active and for how long the oldest has been, and the load the pool looks at.
function startHeartbeat(options, pool, progress) {
  const timer = setInterval(() => {
    const now = Date.now();
    const longest = Math.max(0, ...[...live.values()].map(startedAt => Math.floor((now - startedAt) / 1000)));
    report(`running: ${progress.done} of ${progress.total} rows done; ${live.size} runs active, longest ${longest}s; load ${os.loadavg()[0].toFixed(2)}${pool.state().throttled ? '; waiting for load' : ''}`);
  }, options.heartbeatSeconds * 1000);
  timer.unref();
  return timer;
}

export async function run(options, mutants) {
  await refuseTemporaryDirectoryInRoot(options.root);
  // Made and registered in one synchronous step, so that no signal can come between the two.
  const session = mkdtempSync(path.join(os.tmpdir(), 'acoder-mutants-'));
  sessions.add(session);
  const context = {
    root: options.root, session, timeoutSeconds: options.timeoutSeconds, afterEachScript: options.afterEachScript,
    stopAtFirstKill: options.stopAtFirstKill ?? false, temporaries: 0, unclean: false,
  };
  let heartbeat, code;
  try {
    // `options.loadAverage` is for the self-tests: the pool then reads the load from it instead of the host.
    const pool = createPool({ jobs: options.jobs ?? 1, ...(options.loadAverage ? { loadAverage: options.loadAverage } : {}) });
    const progress = { done: 0, total: mutants.length };
    heartbeat = startHeartbeat({ heartbeatSeconds: options.heartbeatSeconds ?? DEFAULT_HEARTBEAT_SECONDS }, pool, progress);
    const modules = [...new Set(mutants.flatMap(mutant => mutant.modules))];
    const runs = await baselineRuns(context, pool, modules);
    const usable = baselineModules(modules, runs);
    const controlStarted = Date.now();
    const control = await runControl(context, pool, mutants, usable, modules);
    if (control !== null) report(`control: ${control.result}, ${seconds(controlStarted)}s`);
    // A row whose prerequisites failed is settled at once; the others are tasks of the pool, started in the order of the file.
    const results = await settleAll(pool, mutants.map((mutant, index) => {
      const settled = (result, started) => { progress.done++; report(rowLine(result, started)); return result; };
      if (control !== null && control.result !== 'SURVIVED') return Promise.resolve(settled(invalidResult(mutant, 'control', control.explanation), Date.now()));
      if (mutant.modules.some(module => usable.get(module) === null)) return Promise.resolve(settled(invalidResult(mutant, 'baseline', 'a baseline of its modules is not valid'), Date.now()));
      return pool.run(async () => {
        const started = Date.now();
        return settled(await evaluate(context, mutant, usable, index), started);
      });
    }));
    code = await finish(options, runs, modules, control?.result ?? 'INVALID', results);
  } finally {
    clearInterval(heartbeat);
    // The session stays registered until it is gone.
    if (await removeOwned(context, session)) sessions.delete(session);
  }
  return context.unclean ? 2 : code;
}

function invalidResult(mutant, detail, explanation) {
  return {
    name: mutant.name, file: mutant.file, expect: mutant.expect, result: 'INVALID', detail, tests: 0, assertion_failures: 0,
    failing_tests: [], reruns: 0, first_failure: explanation, runs: [],
  };
}

async function finish(options, runs, modules, control, mutants) {
  const count = result => mutants.filter(mutant => mutant.result === result).length;
  const summary = {
    killed: count('KILLED'), survived: count('SURVIVED'), equivalent: count('EQUIVALENT'), invalid: count('INVALID'),
    unexpected: mutants.filter(mutant => mutant.result !== 'INVALID' && mutant.result !== mutant.expect).length,
  };
  const result = {
    format: FORMAT, root: options.root,
    baseline: runs.map(({ exit_code, summary: { tests, pass, fail, skipped, cancelled } }) => ({ modules, tests, pass, fail, skipped, cancelled, exit_code })),
    control: { result: control }, mutants, summary,
  };
  if (interruptedBy !== null) throw new Interrupted();
  await writeFile(options.out, `${JSON.stringify(result, null, 2)}\n`, { flag: 'wx' }).catch(error => {
    throw new UsageError(`cannot create ${options.out}: ${error.code ?? error.message}`);
  });
  process.stdout.write(`killed ${summary.killed}, survived ${summary.survived}, equivalent ${summary.equivalent}, invalid ${summary.invalid}, unexpected ${summary.unexpected}; result in ${options.out}\n`);
  return summary.invalid === 0 && summary.unexpected === 0 ? 0 : 1;
}

async function main(argv) {
  const options = parseArguments(argv);
  const rootInfo = await stat(options.root).catch(() => null);
  if (!rootInfo?.isDirectory()) throw new UsageError(`--root is not a directory: ${options.root}`);
  const text = await readFile(options.mutants, 'utf8').catch(error => { throw new UsageError(`cannot read the mutants file: ${error.code ?? error.message}`); });
  const mutants = validateMutants(text);
  if (await lstat(options.out).then(() => true, () => false)) throw new UsageError(`the result file already exists: ${options.out}`);
  if (!(await stat(path.dirname(options.out)).catch(() => null))?.isDirectory()) throw new UsageError(`the directory of --out does not exist: ${path.dirname(options.out)}`);
  await refuseLinkedModules(options.root, mutants);
  return run(options, mutants);
}

const signalStatus = () => 128 + os.constants.signals[interruptedBy];

// The first signal is latched: the process groups the runner started are stopped and no run starts any more, but the
// copies, child exits and removals under way are waited for, so that nothing is written after a removal; then the run
// unwinds, removes its session and exits. A later signal changes nothing. With no session there is nothing to remove.
function interrupted(signal) {
  if (interruptedBy !== null) return;
  interruptedBy = signal;
  if (sessions.size === 0) process.exit(signalStatus());
  for (const child of live.keys()) killGroup(child);
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => interrupted(signal));
  main(process.argv.slice(2)).then(code => { process.exitCode = code; }, error => {
    if (error instanceof Interrupted) return;
    process.stderr.write(`mutants: ${error instanceof UsageError ? '' : 'internal error: '}${String(error.message).replace(/\s+/g, ' ')}\n`);
    process.exitCode = 2;
  }).finally(() => {
    if (interruptedBy !== null) process.exit(signalStatus());
  });
}
