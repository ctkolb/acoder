import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import nodeTest from 'node:test';
import { RELEASE_WAIT_MS, SUPERVISOR_REFUSAL_EXIT } from '../container/entry.mjs';
import { parseSupervisorLine } from '../lib/events.mjs';
import { fixtureBase, forceRemove, LAUNCHER } from './helpers/fixtures.mjs';
import { makeTemp } from './helpers/test-temp.mjs';

// G11: every test has a finite time limit of its own and is registered from this file; every wait inside a test has its own limit and
// fails on an assertion, and the supervisor process is killed in the cleanup whatever happened.
const t = (name, fn, timeout = 30000) => nodeTest(name, { timeout }, fn);

const HELPER = path.join(LAUNCHER, 'test/helpers/entry-main.mjs');
const STUB = path.join(LAUNCHER, 'test/helpers/stub-agent.mjs');
const RUN_ID = '20261115T101500Z-a1b2c3';
const ENV_NAMES = ['ACODER_CONTAINER', 'ACODER_EVENT_PREFIX', 'ACODER_PROBE_INPUT', 'ACODER_RUN_ID', 'ACODER_TAG', 'ACODER_TICKET_SHA256', 'STUB_MARKER_VAR'];
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
// The cleanup of a run waits at most this long for the supervisor to end and for its output to be read, each (it ends at once when healthy).
const CLEANUP_WAIT_MS = 2000;

// #53: the stub agent writes the marker file with one plain write, so a read can meet a part of it. A file that is absent or does not
// parse (yet) is "not written yet": null, and the wait that asked goes on until its own limit and then fails by its own message. The
// absent file is answered before the parse, so the tolerance of a partly written file is the one catch of this function.
const readMarker = file => {
  if (!fs.existsSync(file)) return null;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
};

// S4-AC6, the unit part: entry.mjs as a plain process. scenario: the stub agent's scenario; releaseWaitMs: the release wait seam.
async function withSupervisor({ scenario = 'marker', releaseWaitMs = 20000 } = {}, fn) {
  const prefix = randomBytes(16).toString('hex');
  // The folder is removed again when a step up to the start of the supervisor throws; from there on the finally below removes it.
  const { base, scratch, child } = makeTemp('asv-', { base: fixtureBase(), remove: forceRemove, setup: made => {
    const base = fs.realpathSync(made);
    const scratch = path.join(base, 'scratch');
    fs.mkdirSync(scratch);
    const agentCommand = path.join(base, 'agent-command.json');
    fs.writeFileSync(agentCommand, JSON.stringify({ argv: [process.execPath, STUB, '--dir', scratch, '--model', scenario, '--effort', 'high', 'first message'] }));
    const env = {
      ACODER_CONTAINER: '1', ACODER_RUN_ID: RUN_ID, ACODER_TAG: 'x', ACODER_TICKET_SHA256: 'b'.repeat(64), ACODER_EVENT_PREFIX: prefix,
      ACODER_PROBE_INPUT: JSON.stringify({ env_names: ENV_NAMES, run_id: RUN_ID }), STUB_MARKER_VAR: 'marker-value', UNPLANNED_HOST_VAR: 'not passed on',
    };
    const child = spawn(process.execPath, [HELPER, JSON.stringify({ agentCommand, socketPath: path.join(base, 's'), releaseWaitMs })], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    // Without file descriptors, spawn gives a child with no pipes and an `error` event. The assertion reports it, inside the set-up.
    child.on('error', () => {});
    assert.ok(child.stdin && child.stdout && child.stderr, 'the supervisor process was started with its pipes');
    return { base, scratch, child };
  } });
  const events = [];
  const other = [];
  let exit = null;
  let pending = '';
  let started = false;
  child.stdout.on('data', chunk => {
    pending += chunk.toString('utf8');
    for (let newline = pending.indexOf('\n'); newline >= 0; newline = pending.indexOf('\n')) {
      const line = pending.slice(0, newline);
      pending = pending.slice(newline + 1);
      const parsed = parseSupervisorLine(line, { prefix, agentStarted: started });
      if (parsed.kind === 'event') { events.push({ ...parsed.event, at: Date.now() }); if (parsed.event.event === 'agent_started') started = true; }
      else other.push(line);
    }
  });
  child.stderr.on('data', () => {});
  child.stdin.on('error', () => {});
  const exited = new Promise(resolve => child.on('exit', (code, signal) => { exit = { code, signal }; resolve(exit); }));
  // 'close' comes after the exit and after the last byte of standard output was read: every event the supervisor wrote is then in `events`.
  const closed = new Promise(resolve => child.on('close', resolve));
  const markerFile = path.join(scratch, 'stub-agent-marker.json');
  const until = async (predicate, ms, what) => {
    const end = Date.now() + ms;
    while (Date.now() < end) { if (predicate()) return; await wait(25); }
    assert.fail(`${what} within ${ms} ms`);
  };
  const ofKind = kind => events.filter(event => event.event === kind);
  const exitWithin = async ms => { await until(() => exit !== null, ms, 'the supervisor exited'); return exit; };
  const send = line => child.stdin.write(`${line}\n`);
  // A test that needs "no agent was ever started" checks that the file does not exist, which a partial file does not satisfy.
  const marker = () => readMarker(markerFile);
  try {
    await until(() => ofKind('probes').length === 1, 10000, 'the probes event');
    return await fn({ child, send, events, other, ofKind, until, exitWithin, marker, markerFile, exited, base });
  } finally {
    // #53: whatever failed, no process of this run stays. The agent leads its own process group (detached), so the pid that the
    // supervisor itself reported in its agent_started event, not the marker file (which may be partial, deleted or never written, and
    // whose content is the agent's to write), names the agent and everything it started. Only a pid that this run's supervisor
    // reported is touched; no step here may throw.
    if (exit === null) {
      // The supervisor kills the group of a released agent when its input ends and refuses when it was not released; it knows its agent
      // even when no event has reached the test yet. A supervisor that does not end in time is killed.
      try { child.stdin.end(); } catch { /* closed */ }
      await Promise.race([exited, wait(CLEANUP_WAIT_MS)]);
    }
    if (exit === null) { try { child.kill('SIGKILL'); } catch { /* gone */ } }
    await Promise.race([closed, wait(CLEANUP_WAIT_MS)]);
    for (const pid of new Set(ofKind('agent_started').map(event => event.pid))) {
      if (Number.isSafeInteger(pid) && pid > 1) { try { process.kill(-pid, 'SIGKILL'); } catch { /* the group is gone */ } }
    }
    forceRemove(base);
  }
}

t('supervisor: the relay starts before the probes; one probes event, and nothing is started before the release', async () => {
  await withSupervisor({}, async ({ ofKind, markerFile, events }) => {
    assert.deepEqual(ofKind('probes')[0].results, [{ id: 'P1', result: 'pass', detail: 'relay_listening' }]);
    await wait(300);
    assert.equal(fs.existsSync(markerFile), false, 'no agent before the release');
    assert.deepEqual(events.map(event => event.event), ['probes']);
  });
});

t('supervisor: on CLOCK it replies with one clock sample; on the exact RELEASE line it starts the agent and reports released, agent_started and agent_exit', async () => {
  await withSupervisor({ scenario: 'exit-3' }, async ({ send, ofKind, until, exitWithin, marker, markerFile, events }) => {
    const before = Date.now();
    send('CLOCK');
    await until(() => ofKind('clock').length === 1, 5000, 'the clock event');
    const sample = ofKind('clock')[0].clock_epoch_ms;
    assert.ok(sample >= before - 1000 && sample <= Date.now() + 1000, 'the sample is the supervisor clock in epoch milliseconds');
    assert.equal(fs.existsSync(markerFile), false, 'no agent after CLOCK alone');
    send(`RELEASE ${RUN_ID} ${Date.now() + 60000}`);
    const exit = await exitWithin(10000);
    assert.deepEqual(exit, { code: 3, signal: null }, 'the supervisor exits with the agent\'s status');
    assert.deepEqual(events.map(event => event.event), ['probes', 'clock', 'released', 'agent_started', 'agent_exit']);
    assert.deepEqual(ofKind('agent_exit')[0], { event: 'agent_exit', code: 3, signal: null, at: ofKind('agent_exit')[0].at });
    await until(() => marker() !== null, 5000, 'the agent marker');
    assert.equal(ofKind('agent_started')[0].pid, marker().pid);
  });
});

t('supervisor: the agent gets the constructed environment (the planned names only), standard input from the null device, and its own process group', async () => {
  await withSupervisor({ scenario: 'sleep' }, async ({ send, ofKind, until, marker, child }) => {
    send('CLOCK');
    await until(() => ofKind('clock').length === 1, 5000, 'the clock event');
    send(`RELEASE ${RUN_ID} ${Date.now() + 60000}`);
    await until(() => marker() !== null, 10000, 'the agent marker');
    const agent = marker();
    // macOS adds __CF_USER_TEXT_ENCODING to the environment of every program it starts; a Linux container has no such name.
    assert.deepEqual(agent.env_names.filter(name => name !== '__CF_USER_TEXT_ENCODING'), ENV_NAMES, 'exactly the planned names; nothing else is inherited');
    assert.equal(agent.stdin_bytes, 0, 'standard input is the null device (it ended at once with no byte)');
    const pgid = spawnSync('ps', ['-o', 'pgid=', '-p', String(agent.pid)], { encoding: 'utf8' }).stdout.trim();
    assert.equal(pgid, String(agent.pid), 'the agent leads its own process group');
    assert.notEqual(pgid, String(child.pid));
  });
});

const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

t('supervisor: at the RELEASE deadline it prints deadline and kills the agent\'s whole process group', async () => {
  await withSupervisor({ scenario: 'sleep' }, async ({ send, ofKind, until, marker, exitWithin }) => {
    send('CLOCK');
    await until(() => ofKind('clock').length === 1, 5000, 'the clock event');
    send(`RELEASE ${RUN_ID} ${Date.now() + 1500}`);
    await until(() => marker() !== null, 10000, 'the agent marker');
    const agent = marker();
    const exit = await exitWithin(10000);
    assert.equal(ofKind('deadline').length, 1);
    assert.deepEqual(ofKind('agent_exit').map(event => [event.code, event.signal]), [[null, 'SIGKILL']]);
    assert.equal(exit.code, 137, 'a killed agent ends the supervisor with a failure status');
    await until(() => !alive(agent.pid) && !alive(agent.child_pid), 5000, 'the agent and its child are gone');
  });
});

t('supervisor: when its standard input ends after the release it kills the agent\'s process group and exits', async () => {
  await withSupervisor({ scenario: 'sleep' }, async ({ send, ofKind, until, marker, exitWithin, child }) => {
    send('CLOCK');
    await until(() => ofKind('clock').length === 1, 5000, 'the clock event');
    send(`RELEASE ${RUN_ID} ${Date.now() + 60000}`);
    await until(() => marker() !== null, 10000, 'the agent marker');
    const agent = marker();
    child.stdin.end();
    const exit = await exitWithin(10000);
    assert.notEqual(exit.code, 0);
    assert.equal(ofKind('deadline').length, 0);
    await until(() => !alive(agent.pid) && !alive(agent.child_pid), 5000, 'the agent and its child are gone');
  });
});

// Exit 78 without starting the agent: end of input, any other or out-of-order line, a bad RELEASE, and the release wait.
const refusal = (name, lines, { close = false, releaseWaitMs } = {}) => t(`supervisor: ${name}: exit 78 and the agent is never started`, async () => {
  await withSupervisor({ releaseWaitMs }, async ({ send, child, exitWithin, markerFile, ofKind }) => {
    for (const line of lines) { send(line); await wait(50); }
    if (close) child.stdin.end();
    const exit = await exitWithin(10000);
    assert.equal(exit.code, SUPERVISOR_REFUSAL_EXIT);
    assert.equal(exit.code, 78);
    await wait(300);
    assert.equal(fs.existsSync(markerFile), false, 'the agent marker is absent');
    assert.equal(ofKind('agent_started').length, 0);
    assert.equal(ofKind('released').length, 0);
  });
});
refusal('end of input before CLOCK', [], { close: true });
refusal('end of input after CLOCK', ['CLOCK'], { close: true });
refusal('RELEASE before CLOCK', [`RELEASE ${RUN_ID} 99999999999999`]);
refusal('a second CLOCK', ['CLOCK', 'CLOCK']);
refusal('an unknown line', ['HELLO']);
refusal('an empty line', ['']);
refusal('RELEASE for another run', ['CLOCK', 'RELEASE 20261115T101500Z-ffffff 99999999999999']);
refusal('RELEASE with extra text', ['CLOCK', `RELEASE ${RUN_ID} 99999999999999 now`]);
refusal('a lower-case release', ['CLOCK', `release ${RUN_ID} 99999999999999`]);

t('supervisor: without a release it exits 78 when the release wait ends (the seam), and the production wait is 120 s', async () => {
  assert.equal(RELEASE_WAIT_MS, 120000);
  await withSupervisor({ releaseWaitMs: 600 }, async ({ send, exitWithin, markerFile }) => {
    send('CLOCK');
    const started = Date.now();
    const exit = await exitWithin(10000);
    assert.equal(exit.code, 78);
    assert.ok(Date.now() - started < 8000);
    assert.equal(fs.existsSync(markerFile), false, 'the agent marker is absent');
  });
});

// clock-events (R9-07, S4): the RELEASE deadline is an unsigned decimal safe integer; anything else is refused with exit 78.
for (const [what, deadline] of [['signed +', '+99999999999999'], ['signed -', '-1'], ['hexadecimal', '0x5af3107a3fff'], ['fractional', '99999999999999.5'], ['exponent', '1e14'], ['empty', ''], ['unsafe integer', '9007199254740993'], ['spaces inside', '9999 9999']]) {
  t(`clock-events: a ${what} RELEASE deadline is refused: exit 78, the agent marker stays absent`, async () => {
    await withSupervisor({}, async ({ send, ofKind, until, exitWithin, markerFile }) => {
      send('CLOCK');
      await until(() => ofKind('clock').length === 1, 5000, 'the clock event');
      send(`RELEASE ${RUN_ID} ${deadline}`);
      const exit = await exitWithin(10000);
      assert.equal(exit.code, 78);
      await wait(300);
      assert.equal(fs.existsSync(markerFile), false, 'invalid input leaves the agent marker absent');
    });
  });
}

t('clock-events: the largest safe integer is a valid deadline (the boundary of the unsafe-integer refusal)', async () => {
  await withSupervisor({ scenario: 'marker' }, async ({ send, ofKind, until, exitWithin, marker }) => {
    send('CLOCK');
    await until(() => ofKind('clock').length === 1, 5000, 'the clock event');
    send(`RELEASE ${RUN_ID} ${Number.MAX_SAFE_INTEGER}`);
    const exit = await exitWithin(10000);
    assert.equal(exit.code, 0);
    assert.notEqual(marker(), null);
  });
});

// #53, the first part: a marker file that is partly written (the stub agent writes it with one plain write while the test reads it)
// is "not written yet", never a failure of the test by itself.
const PARTIAL_MARKER = '{"scenario":"fak';

t('supervisor: marker() reads a partly written marker file as not written yet, and a wait on it goes on until the file is complete', async () => {
  let timer = null;
  try {
    await withSupervisor({}, async ({ marker, markerFile, until }) => {
      fs.writeFileSync(markerFile, PARTIAL_MARKER);
      assert.doesNotThrow(() => marker(), 'reading a partly written file is not an error');
      assert.equal(marker(), null, 'a partly written file is not written yet');
      timer = setTimeout(() => { try { fs.writeFileSync(markerFile, `${JSON.stringify({ scenario: 'fake' })}\n`); } catch { /* the run is over */ } }, 200);
      await until(() => marker() !== null, 5000, 'the agent marker');
      assert.deepEqual(marker(), { scenario: 'fake' });
    });
  } finally { clearTimeout(timer); }
});

t('supervisor: a marker file that never becomes valid fails the wait by its own message within the limit of the wait', async () => {
  await withSupervisor({}, async ({ marker, markerFile, until }) => {
    fs.writeFileSync(markerFile, PARTIAL_MARKER);
    const started = Date.now();
    await assert.rejects(until(() => marker() !== null, 400, 'the agent marker'), { name: 'AssertionError', message: 'the agent marker within 400 ms' });
    assert.ok(Date.now() - started < 3000, 'the wait ended at its own limit');
  });
});

// #53, the second part: a failing run, in any step, leaves no agent process of its own. The agent leads its own process group
// (detached), so the group of the pid in the agent_started event holds the agent and its child; a group that no process belongs to
// does not exist any more (ESRCH).
const groupExists = pid => { try { process.kill(-pid, 0); return true; } catch (error) { return error.code !== 'ESRCH'; } };
const killGroup = pid => { try { process.kill(-pid, 'SIGKILL'); } catch { /* gone */ } };
// The groups of these pids that still exist after a wait of up to five seconds for their processes to end (a killed process is gone
// a moment later, when its parent or the system has collected it).
async function groupsLeft(pids) {
  const end = Date.now() + 5000;
  while (pids.some(groupExists) && Date.now() < end) await wait(25);
  return pids.filter(groupExists);
}

t('supervisor: the wait for the end of the processes of a failing run lasts until they are gone', async () => {
  const lingering = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 400)'], { detached: true, stdio: 'ignore' });
  try {
    assert.equal(groupExists(lingering.pid), true, 'the group exists when the wait starts');
    assert.deepEqual(await groupsLeft([lingering.pid]), [], 'the wait went on until the process ended by itself');
  } finally { killGroup(lingering.pid); }
});

// The bound of the cleanup: a supervisor that ended while its agent still holds the output open (the agent inherited it) never closes
// its output, so only the bound lets the cleanup go on to stop the agent's group by the pid of the agent_started event. The test ends the
// supervisor by a kill after the agent started, measures from the failing step, and stops the group itself whatever happens.
t('supervisor: the cleanup of a supervisor whose output stays open after its end is bounded, and then stops the agent', async () => {
  const seen = { pids: [], cause: new Error('the test failed here on purpose'), failedAt: null };
  try {
    const run = withSupervisor({ scenario: 'sleep' }, async ({ send, ofKind, until, child, exited }) => {
      send('CLOCK');
      await until(() => ofKind('clock').length === 1, 5000, 'the clock event');
      send(`RELEASE ${RUN_ID} ${Date.now() + 60000}`);
      await until(() => ofKind('agent_started').length === 1, 10000, 'the agent_started event');
      seen.pids.push(ofKind('agent_started')[0].pid);
      child.kill('SIGKILL');
      await exited;
      seen.failedAt = Date.now();
      throw seen.cause;
    });
    const settled = run.then(() => 'returned', error => error);
    const failing = new Promise((resolve, reject) => {
      const timer = setInterval(() => { if (seen.failedAt !== null) { clearInterval(timer); resolve(); } }, 25);
      settled.then(value => { clearInterval(timer); reject(new Error('the run ended before its failing step', { cause: value })); });
    });
    await failing;
    const outcome = await Promise.race([settled, wait(CLEANUP_WAIT_MS + 3000).then(() => 'the cleanup did not end')]);
    assert.equal(outcome, seen.cause, 'the cleanup ended and the run failed by the error of its step');
    assert.ok(Date.now() - seen.failedAt >= CLEANUP_WAIT_MS - 200, 'the output was held open by the agent until the bound of the cleanup');
    assert.deepEqual(await groupsLeft(seen.pids), [], 'no process of the run is left in the process group of the agent');
  } finally { seen.pids.forEach(killGroup); }
});

// The test owns the pids it saw and kills them itself, so a run that shows the defect leaves nothing behind either.
async function failingRun(scenario, fn) {
  const seen = { pids: [], cause: new Error('the test failed here on purpose') };
  try {
    await assert.rejects(withSupervisor({ scenario }, async context => {
      const { send, ofKind, until } = context;
      send('CLOCK');
      await until(() => ofKind('clock').length === 1, 5000, 'the clock event');
      await fn.before?.(context);
      send(`RELEASE ${RUN_ID} ${Date.now() + 60000}`);
      await until(() => ofKind('agent_started').length === 1, 10000, 'the agent_started event');
      seen.pids.push(ofKind('agent_started')[0].pid);
      await fn.after(context);
      throw seen.cause;
    }), error => error === seen.cause);
    assert.deepEqual(await groupsLeft(seen.pids), [], 'no process of the run is left in the process group of the agent');
  } finally { seen.pids.forEach(killGroup); }
}

for (const [what, damage] of [['partly written', file => fs.writeFileSync(file, PARTIAL_MARKER)], ['deleted', file => fs.rmSync(file)]]) {
  t(`supervisor: a run that fails after the agent started leaves no process when its marker file is ${what}`, async () => {
    await failingRun('sleep', {
      after: async ({ until, markerFile }) => {
        await until(() => readMarker(markerFile) !== null, 10000, 'the agent marker');
        damage(markerFile);
      },
    });
  });
}

t('supervisor: a run that fails after the agent started leaves no process when the agent could not write its marker file at all', async () => {
  await failingRun('sleep', {
    // The scratch folder is gone before the release: the stub starts its child, then fails to write the marker and ends; the child stays.
    before: ({ markerFile }) => fs.rmSync(path.dirname(markerFile), { recursive: true }),
    after: async ({ ofKind, until }) => {
      await until(() => ofKind('agent_exit').length === 1, 10000, 'the agent_exit event');
    },
  });
});
