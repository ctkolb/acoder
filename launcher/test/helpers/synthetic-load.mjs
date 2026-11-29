// A synthetic host load for the container gate (#46, C2.6) and the reading of the host load that the timing tests use (C2.3).
//
// As a program: `node launcher/test/helpers/synthetic-load.mjs [--workers N] [--interval-ms MS]` starts N busy worker threads (default 60)
// and prints one line with the 1-minute load average every 5 seconds (MS changes only the interval). It stops every worker on exit,
// SIGINT or SIGTERM; the workers are threads of this process, so none outlives it. It is not wired into any npm script: the owner starts
// it in a second terminal and runs `npm run check:container` while it prints a load of 60 or more (docs/ci.md, "Container tests under
// host load"). The 1-minute average needs a few minutes to rise after the start.
//
// As a module: the limit above which a failed time bound of the launcher's own contract is reported as a node:test `todo` (the PROJECT
// block's quiet-host bound, load >= 20), the reading of the load, and assertBound for the class (b) bounds of the container tests.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';

export const HOST_LOAD_LIMIT = 20;
export const DEFAULT_WORKERS = 60;
export const SAMPLE_MS = 5000;
const MAX_WORKERS = 256;

// The 1-minute load average of the host.
export const hostLoad = () => os.loadavg()[0];

// A time limit of the test itself (its own timeout, a wait in a helper), never a bound of the launcher's contract: LOAD_SCALE times as long
// when the host load is at the limit or above when it is read (at the registration of the test for a test's own timeout), unchanged on a
// quiet host. The whole gate under a load of 60 or more took the tests more than the 240 s they had (#46, class (a)).
export const LOAD_SCALE = 4;
export const loadScaled = (ms, load = hostLoad()) => (load >= HOST_LOAD_LIMIT ? ms * LOAD_SCALE : ms);

// What a time bound that the launcher's contract states becomes: `pass` when it held; `todo` when it failed while the host load, at the
// start of the test or when the bound was checked, was at the limit or above (the host was not quiet); `fail` otherwise.
export function classifyBound({ passed, loadStart, loadEnd, limit = HOST_LOAD_LIMIT }) {
  if (passed) return 'pass';
  return Math.max(loadStart, loadEnd) >= limit ? 'todo' : 'fail';
}

// Checks one class (b) bound inside the test whose node:test context is `tc`. The bound itself is never widened. A bound that failed on a
// busy host runs as a subtest marked `todo` with the diagnostic `LOAD_SENSITIVE <test> measured=<x> bound=<y> load=<z>`: node reports it
// separately from pass, fail and skip and it does not fail the run, while every other assertion of the test still fails the test. On a quiet
// host the failed bound fails the test as an assertion would. loadStart is the load read when the test began.
export async function assertBound(tc, { test, measured, bound, passed, loadStart, loadEnd = hostLoad(), message }) {
  // Only a measured time can be load sensitive: a missing or non-numeric measurement (a NaN) is a plain failure at any load.
  if (!passed && !Number.isFinite(Number.parseFloat(measured))) assert.fail(`${message}: no measurement (${measured})`);
  const outcome = classifyBound({ passed, loadStart, loadEnd });
  if (outcome === 'pass') return;
  if (outcome === 'fail') assert.fail(message);
  const load = Math.max(loadStart, loadEnd);
  const diagnostic = `LOAD_SENSITIVE ${test} measured=${measured} bound=${bound} load=${load.toFixed(1)}`;
  tc.diagnostic(diagnostic);
  await tc.test(message, { todo: diagnostic }, () => assert.fail(message));
}

const BUSY = 'while (true) { /* a busy loop: one runnable thread */ }';

// Starts `count` busy workers and the sampler; returns {workers, stop}. `out` receives each sample line.
export function startLoad({ count = DEFAULT_WORKERS, intervalMs = SAMPLE_MS, out = line => process.stdout.write(`${line}\n`) } = {}) {
  const workers = Array.from({ length: count }, () => new Worker(BUSY, { eval: true }));
  const sample = () => out(`synthetic-load: load1=${hostLoad().toFixed(2)} workers=${workers.length} at=${new Date().toISOString()}`);
  const timer = setInterval(sample, intervalMs);
  sample();
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    await Promise.all(workers.map(worker => worker.terminate()));
  };
  return { workers, stop };
}

function parse(argv) {
  const options = { count: DEFAULT_WORKERS, intervalMs: SAMPLE_MS };
  const numeric = (name, value, max) => {
    if (!/^[1-9]\d*$/.test(value ?? '') || Number(value) > max) throw new Error(`${name} needs a whole number from 1 to ${max}`);
    return Number(value);
  };
  for (let at = 0; at < argv.length; at += 2) {
    if (argv[at] === '--workers') options.count = numeric('--workers', argv[at + 1], MAX_WORKERS);
    else if (argv[at] === '--interval-ms') options.intervalMs = numeric('--interval-ms', argv[at + 1], 3600000);
    else throw new Error(`unknown argument ${argv[at]}`);
  }
  return options;
}

async function main() {
  let options;
  try { options = parse(process.argv.slice(2)); } catch (error) { process.stderr.write(`synthetic-load: ${error.message}\n`); process.exit(2); }
  const load = startLoad(options);
  let leaving = false;
  const leave = async signal => {
    if (leaving) return;
    leaving = true;
    await load.stop();
    process.stdout.write(`synthetic-load: stopped (${signal}); no worker is left\n`);
    process.exit(0);
  };
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { void leave(signal); });
  process.on('uncaughtException', error => { process.stderr.write(`synthetic-load: ${error.message}\n`); void load.stop().then(() => process.exit(1)); });
}

// Started as a program: the real paths are compared, since the path given to node may contain a symbolic link while import.meta.url holds the real one.
const startedAsProgram = () => { try { return process.argv[1] !== undefined && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href; } catch { return false; } };
if (startedAsProgram()) await main();
