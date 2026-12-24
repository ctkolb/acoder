// The test step of `npm run check` (issue #79, D-96, D-97). It runs `npm test` with a new, private temporary folder and fails when
// anything is left in that folder. The folder is removed only when the tests passed and left it empty, and then by `rmdir`, which
// removes nothing but an empty folder. In every other case it is kept, and its path and the name of every entry in it go to
// standard error. No entry is ever removed. What this cannot see is in docs/ci.md, "Temporary folders".
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
const say = line => process.stderr.write(`check-temp: ${line}\n`);

let child;
let first = null;

// Every signal goes on to the process group of the tests; the first one decides how this process ends.
function forward(signal) {
  first ??= signal;
  if (child?.pid === undefined) return;
  try { process.kill(-child.pid, signal); } catch { /* the group has ended */ }
}

const endedBy = signal => ({ status: 128 + os.constants.signals[signal], signal });

// `forward` runs on a later turn of the event loop, never during a synchronous call. Two turns let a signal that came during the
// calls before them reach it.
const arrivals = () => new Promise(resolve => setImmediate(() => setImmediate(resolve)));

// Says why the folder is kept and what is in it. A folder that cannot be read is never taken to be empty.
function keep(folder, reason, names) {
  say(`${reason}; the folder is kept: ${folder}`);
  try { names ??= fs.readdirSync(folder); } catch (error) {
    say(`it could not be listed: ${error.message}`);
    return;
  }
  say(`entries in it: ${names.length}`);
  for (const name of names) say(`  ${JSON.stringify(name)}`);
}

// The exit status of the run, and the signal by which it ends when there is one.
async function run() {
  // Listening before the folder exists: a signal is then acted on after `npm test` has started, never in between.
  for (const signal of SIGNALS) process.on(signal, forward);
  const base = path.resolve(os.tmpdir());
  let folder;
  try { folder = fs.mkdtempSync(path.join(base, 'a-')); } catch (error) {
    say(`could not make a folder in ${base}: ${error.message}`);
    return { status: 2 };
  }

  let failure, ended;
  try {
    // A group of its own, so that a signal reaches every process of the tests. npm makes no compile cache folder when the cache
    // is off, so no name has to be left out of the count (D-97).
    child = spawn('npm', ['test'], { stdio: 'inherit', detached: true, env: { ...process.env, TMPDIR: folder, NODE_DISABLE_COMPILE_CACHE: '1' } });
    ended = await new Promise(resolve => {
      child.on('error', error => { failure = error; });
      child.on('close', (status, signal) => resolve({ status, signal }));
    });
  } catch (error) {
    failure = error;
  }

  const signal = first ?? ended?.signal;
  if (signal) {
    keep(folder, `the run was ended by ${signal}`);
    return endedBy(signal);
  }
  if (failure) {
    keep(folder, `could not run npm test: ${failure.message}`);
    return { status: 2 };
  }
  if (ended.status !== 0) {
    keep(folder, `npm test failed with status ${ended.status}`);
    return { status: ended.status };
  }
  let names;
  try { names = fs.readdirSync(folder); } catch (error) {
    keep(folder, `could not count the entries: ${error.message}`);
    return { status: 2 };
  }
  // A signal that came during the count: the folder is not removed.
  await arrivals();
  if (first) {
    keep(folder, `the run was ended by ${first}`, names);
    return endedBy(first);
  }
  if (names.length > 0) {
    keep(folder, 'the tests left entries behind', names);
    return { status: 1 };
  }
  try { fs.rmdirSync(folder); } catch (error) {
    keep(folder, `could not remove the empty folder: ${error.message}`);
    return { status: 2 };
  }
  return { status: 0 };
}

let result = await run();
// A signal that came during the last calls of `run`, the removal among them, still decides how this process ends.
await arrivals();
if (first && !result.signal) {
  say(`the run was ended by ${first}`);
  result = endedBy(first);
}
const { status, signal } = result;
process.exitCode = status;
if (signal) {
  // Once what was said has been written, the listeners go and the signal is raised again, so the caller sees the signal.
  process.stderr.write('', () => {
    for (const name of SIGNALS) process.removeListener(name, forward);
    process.kill(process.pid, signal);
  });
}
