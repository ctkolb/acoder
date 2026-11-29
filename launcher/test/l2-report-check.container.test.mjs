import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import nodeTest from 'node:test';
import { SKIP } from './helpers/container-env.mjs';
import { assertStagingGone, runInContext, withContainerEnv, withContainerRun } from './helpers/container-run.mjs';
import { LAUNCHER } from './helpers/fixtures.mjs';
import { loadScaled } from './helpers/synthetic-load.mjs';

// G11: every test has a finite time limit of its own and is registered from this file; skipped with the reason without a runtime or
// ACODER_TEST_IMAGE (S4-AC17). Each container test asserts on the record and files its own run produced.
const t = (name, fn, timeout = loadScaled(240000)) => nodeTest(name, { timeout, skip: SKIP }, fn);

// L2 (statement 5, #28; D-32, D-33): the seeded JSON report, the report checker run inside the container against the real reviewer role
// text (copied into the test skill), and the distinct identity condition. The scripted reviewer is the stub agent.
const TAG = 'ct-S7-R-CODE-r1';
const SEED = `{"session":"${TAG}","status":"incomplete"}\n`;
const ROLE = { name: 'references/role.md', text: fs.readFileSync(path.join(LAUNCHER, '..', 'skills', 'acoder-reviewer', 'references', 'role.md'), 'utf8') };
const valid = () => ({ ...JSON.parse(fs.readFileSync(path.join(LAUNCHER, 'test', 'fixtures', 'report-check', 'valid-CODE.json'), 'utf8')), session: TAG });
const withoutSession = report => Object.fromEntries(Object.entries(report).filter(([key]) => key !== 'session'));
const scratchJson = (fx, name) => JSON.parse(fs.readFileSync(path.join(fx.writable.scratch, name), 'utf8'));
const problemsOf = output => output.stdout.trimEnd().split('\n').map(line => line.split(': ').slice(0, 2).join(': '));
const MD = '# scripted review\n';

function assertStarted({ record, result, fx }, [reason, detail]) {
  assert.ok(record !== null && record.agent_started === true, 'the agent ran');
  assert.deepEqual([record.exit_reason, record.error_detail], [reason, detail], JSON.stringify({ conditions: record.conditions, exit: record.agent_exit }));
  assert.deepEqual([result.outcome, result.exit_code], [reason, reason === 'done' ? 0 : 1]);
  assertStagingGone({ fx, record });
}

// Statement 5 container test (i): the scripted reviewer omits `session`; the checker in the container names it, and the run ends in the
// distinct condition (error, never done).
t('l2-report-check: a reviewer that omits session is named by the checker in the container and ends as error / report_session_mismatch', async () => {
  const steps = [{ do: 'request' }, { do: 'reports', md: MD, json: `${JSON.stringify(withoutSession(valid()))}\n` }, { do: 'check', name: 'first' }, { do: 'exit', code: 0 }];
  await withContainerRun({ tag: TAG, scenario: 'script', steps, skillFiles: [ROLE] }, async run => {
    const checked = scratchJson(run.fx, 'check-first.json');
    assert.equal(checked.code, 1, JSON.stringify(checked));
    assert.deepEqual(problemsOf(checked), ['session_mismatch: report.session']);
    assertStarted(run, ['error', 'report_session_mismatch']);
    assert.deepEqual(run.record.conditions, ['report_session_mismatch']);
    assert.deepEqual([run.record.reports.json.exists, run.record.reports.json.parses, run.record.reports.json.session_matches], [true, true, false]);
  });
});

// Statement 5 container tests (ii) and (iii), and the seed (b): the reviewer starts from the seed, edits only the other fields, runs the
// checker, which names the problem, fixes it, runs the checker again (exit 0), and the run ends done with the seeded session kept.
async function fixAndRerun(bad, fix, expected) {
  const steps = [
    { do: 'request' }, { do: 'seen', name: 'start' }, { do: 'edit', set: withoutSession(bad) }, { do: 'check', name: 'bad' },
    { do: 'edit', set: fix }, { do: 'check', name: 'fixed' }, { do: 'reports', md: MD, json: null }, { do: 'exit', code: 0 },
  ];
  await withContainerRun({ tag: TAG, scenario: 'script', steps, skillFiles: [ROLE] }, async run => {
    const { fx, record } = run;
    assert.equal(fs.readFileSync(path.join(fx.writable.scratch, 'seen-start.txt'), 'utf8'), SEED, 'the reviewer found the seed');
    const first = scratchJson(fx, 'check-bad.json');
    assert.equal(first.code, 1, JSON.stringify(first));
    assert.deepEqual(problemsOf(first), expected);
    assert.deepEqual(scratchJson(fx, 'check-fixed.json'), { code: 0, stdout: 'report-check: no problems\n', stderr: '' });
    assertStarted(run, ['done', null]);
    assert.deepEqual(record.conditions, []);
    const report = JSON.parse(fs.readFileSync(fx.writable.reportJson, 'utf8'));
    assert.equal(report.session, TAG, 'the seeded session was kept by a reviewer that edited only the other fields');
    assert.deepEqual([record.reports.json.exists, record.reports.json.parses, record.reports.json.session_matches], [true, true, true]);
  });
}

t('l2-report-check: a reviewer that references a missing finding is told by name, fixes the file, reruns the checker and ends done', async () => {
  const bad = valid();
  bad.coverage[0].evidence = 'F9 found in the input check';
  await fixAndRerun(bad, { coverage: valid().coverage }, ['finding_ref_missing: report.coverage[0].evidence']);
});

t('l2-report-check: a reviewer that mislabels E1 and E4 is told by name, fixes the labels, reruns the checker and ends done', async () => {
  const bad = valid();
  bad.evidence_minimums = { ...bad.evidence_minimums, E1: 'met', E4: 'not_required' };
  await fixAndRerun(bad, { evidence_minimums: valid().evidence_minimums }, ['E1_met_without_corpora: report.evidence_minimums.E1', 'E4_not_required: report.evidence_minimums.E4']);
});

// A7: an untouched seed in a started run is no report: the cleanup removes it before the facts are read, so the record says the JSON report
// is absent and the run ends report_missing (the Markdown report is not empty, so only the seed decides).
t('l2-report-check: a reviewer that leaves the seed untouched and writes the Markdown report ends as error / report_missing; the seed is removed', async () => {
  const steps = [{ do: 'request' }, { do: 'seen', name: 'start' }, { do: 'reports', md: MD, json: null }, { do: 'exit', code: 0 }];
  await withContainerRun({ tag: TAG, scenario: 'script', steps }, async run => {
    const { fx, record } = run;
    assert.equal(fs.readFileSync(path.join(fx.writable.scratch, 'seen-start.txt'), 'utf8'), SEED);
    assertStarted(run, ['error', 'report_missing']);
    assert.deepEqual(record.conditions, ['report_missing']);
    assert.equal(fs.existsSync(fx.writable.reportJson), false, 'the untouched seed is removed after the run');
    assert.deepEqual(record.reports.json, { path: fx.writable.reportJson, exists: false, bytes: 0, sha256: null, parses: false, session_matches: false });
    assert.deepEqual(record.reports.md.bytes, Buffer.byteLength(MD));
    // The record's cleanup field is checked by assertStarted (assertStagingGone): complete, or incomplete with the leftovers named (S4-AC18).
  });
});

// A7 and L1: a not-started attempt (here the volume creation fails) had seeded the JSON report and leaves no seeded file behind.
t('l2-report-check: a not-started attempt seeded the JSON report and leaves no report file behind', async () => {
  const seen = { fx: null, json: null };
  const failCall = args => {
    if (args[0] !== 'volume' || args[1] !== 'create') return false;
    seen.json = seen.fx === null ? null : fs.readFileSync(seen.fx.writable.reportJson, 'utf8');
    return true;
  };
  await withContainerEnv({ tag: TAG, scenario: 'marker', failCall }, async context => {
    seen.fx = context.fx;
    const run = await runInContext({ tag: TAG, scenario: 'marker', failCall }, context);
    assert.equal(run.result.outcome, 'not-started', JSON.stringify(run.result));
    assert.equal(seen.json, SEED, 'the attempt had seeded the JSON report');
    for (const file of [context.fx.writable.reportJson, context.fx.writable.reportMd]) assert.equal(fs.existsSync(file), false, `${path.basename(file)} is removed`);
    assert.deepEqual(run.record.reports.json, { path: context.fx.writable.reportJson, exists: false, bytes: 0, sha256: null, parses: false, session_matches: false });
  });
});
