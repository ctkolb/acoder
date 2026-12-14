import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { checkReport, reportTemplate } from '../launcher/container/report-check.mjs';
import { checkExamples, checkLinks, checkSkills, validate } from './validate.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

async function fixture(t) {
  const temporary = await mkdtemp(path.join(os.tmpdir(), 'acoder-check-test-'));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  for (const directory of ['skills', 'examples']) {
    await cp(path.join(root, directory), path.join(temporary, directory), { recursive: true });
  }
  return temporary;
}

async function editJson(root, name, change) {
  const file = path.join(root, 'examples', name);
  const value = JSON.parse(await readFile(file, 'utf8'));
  change(value);
  await writeFile(file, JSON.stringify(value));
}

test('current repository passes, including the deliberately rejected original report', async () => {
  await validate(root);
});

test('missing links and anchors fail; fenced examples do not create links', async t => {
  const directory = await fixture(t);
  const file = path.join(directory, 'links.md');
  await writeFile(file, '# Heading\n\n[ok](#heading)\n\n```text\n[example](missing.md)\n```\n');
  await checkLinks(directory);
  await writeFile(file, '[broken](missing.md)\n');
  await assert.rejects(checkLinks(directory), /broken link/);
  await writeFile(file, '# Heading\n\n[broken](#absent)\n');
  await assert.rejects(checkLinks(directory), /missing anchor/);
});

test('skill dependencies on sibling packages fail isolated installation', async t => {
  const directory = await fixture(t);
  const file = path.join(directory, 'skills/acoder-builder/SKILL.md');
  await writeFile(file, (await readFile(file, 'utf8')) + '\n[Sibling](../acoder-reviewer/SKILL.md)\n');
  await checkLinks(directory); // It exists in a checkout, but not when installed alone.
  await assert.rejects(checkSkills(directory), /link escapes package/);
});

test('implicit invocation cannot be enabled accidentally', async t => {
  const directory = await fixture(t);
  await writeFile(path.join(directory, 'skills/acoder-builder/agents/openai.yaml'), 'policy:\n  allow_implicit_invocation: true\n');
  await assert.rejects(checkSkills(directory), /implicit invocation/);
});

test('ledger drift and selecting an obsolete report fail', async t => {
  const directory = await fixture(t);
  await editJson(directory, 'tickets.json', value => { value.tickets[2].revision = 0; });
  await assert.rejects(checkExamples(directory), /ledger revision/);
  await editJson(directory, 'tickets.json', value => {
    value.tickets[2].revision = 1;
    value.tickets[2].report = '<mailbox>/S1/report-demo-S1-R-CODE-r3.json';
  });
  // Node may insert ANSI escapes between individual characters in its diff.
  // Check the error's values rather than its terminal-formatted message.
  await assert.rejects(checkExamples(directory), {
    code: 'ERR_ASSERTION',
    actual: '<mailbox>/S1/report-demo-S1-R-CODE-r3.json',
    expected: '<mailbox>/S1/report-demo-S1-R-CODE-r3-w1.json',
  });
});

test('invalid event transitions fail even when final ledger state is unchanged', async t => {
  const directory = await fixture(t);
  const file = path.join(directory, 'examples/ticket-events.jsonl');
  const events = (await readFile(file, 'utf8')).trim().split('\n').map(JSON.parse);
  events.splice(1, 1); // pending cannot jump directly to awaiting_validation.
  await writeFile(file, events.map(e => JSON.stringify(e)).join('\n') + '\n');
  await assert.rejects(checkExamples(directory), /Invalid transition/);
});

test('report identity, field types, and missing Markdown pairs fail', async t => {
  const directory = await fixture(t);
  const report = 'report-demo-S1-B-BUILD-r2.json';
  await editJson(directory, report, value => { value.session = 'wrong'; });
  await assert.rejects(checkExamples(directory), /session mismatch/);
  await editJson(directory, report, value => {
    value.session = 'demo-S1-B-BUILD-r2';
    value.checks = 'not an array';
  });
  await assert.rejects(checkExamples(directory), /checks must be an array/);
  await editJson(directory, report, value => { value.checks = []; });
  await rm(path.join(directory, 'examples', report.replace('.json', '.md')));
  await assert.rejects(checkExamples(directory), /ENOENT/);
});

test('corrected evidence cannot lose its commands', async t => {
  const directory = await fixture(t);
  await editJson(directory, 'report-demo-S1-R-CODE-r3-w1.json', value => { value.commands = []; });
  await assert.rejects(checkExamples(directory), /must supply commands/);
});

// The completion marker: the last non-empty line of a report's Markdown is exactly `END OF REPORT <tag> <revision>`.
const markerPattern = /^END OF REPORT .*$/;
async function setMarker(root, name, line) {
  const file = path.join(root, 'examples', name);
  const lines = (await readFile(file, 'utf8')).replace(/\s+$/, '').split('\n');
  if (markerPattern.test(lines.at(-1))) lines.pop();
  if (line !== null) lines.push(line);
  await writeFile(file, lines.join('\n') + '\n');
}

test('a report Markdown without the completion marker fails and names the marker', async t => {
  const directory = await fixture(t);
  await setMarker(directory, 'report-demo-S1-B-BUILD-r2.md', null);
  await assert.rejects(checkExamples(directory), /report-demo-S1-B-BUILD-r2\.md: missing completion marker/);
  await setMarker(directory, 'report-demo-S1-B-BUILD-r2.md', 'END OF REPORT demo-S1-B-BUILD-r2 0');
  await setMarker(directory, 'report-demo-S1-R-CODE-r3-w1.md', null);
  await assert.rejects(checkExamples(directory), /report-demo-S1-R-CODE-r3-w1\.md: missing completion marker/);
});

test('a marker for another tag or revision fails', async t => {
  const directory = await fixture(t);
  for (const marker of ['END OF REPORT demo-S1-B-BUILD-r9 0', 'END OF REPORT demo-S1-B-BUILD-r2 1', 'END OF REPORT demo-S1-B-BUILD-r2 0 ']) {
    await setMarker(directory, 'report-demo-S1-B-BUILD-r2.md', marker);
    await assert.rejects(checkExamples(directory), /report-demo-S1-B-BUILD-r2\.md: completion marker mismatch/, marker);
  }
  await setMarker(directory, 'report-demo-S1-B-BUILD-r2.md', 'END OF REPORT demo-S1-B-BUILD-r2 0');
  // A rework revision carries its own number.
  await setMarker(directory, 'report-demo-S1-R-CODE-r3-w1.md', 'END OF REPORT demo-S1-R-CODE-r3 0');
  await assert.rejects(checkExamples(directory), /report-demo-S1-R-CODE-r3-w1\.md: completion marker mismatch/);
});

test('an earlier correct marker does not count when the last line is a marker for another tag', async t => {
  const directory = await fixture(t);
  const name = 'report-demo-S1-B-BUILD-r2.md';
  await setMarker(directory, name, 'END OF REPORT demo-S1-B-BUILD-r2 0');
  const file = path.join(directory, 'examples', name);
  await writeFile(file, `${(await readFile(file, 'utf8')).replace(/\s+$/, '')}\n\nEND OF REPORT demo-S1-B-BUILD-r9 0\n`);
  await assert.rejects(checkExamples(directory), /report-demo-S1-B-BUILD-r2\.md: completion marker mismatch/);
});

test('a marker is not enough when the JSON does not parse', async t => {
  const directory = await fixture(t);
  await setMarker(directory, 'report-demo-S1-B-BUILD-r2.md', 'END OF REPORT demo-S1-B-BUILD-r2 0');
  await writeFile(path.join(directory, 'examples/report-demo-S1-B-BUILD-r2.json'), '{"session": "demo-S1-B-BUILD-r2"');
  await assert.rejects(checkExamples(directory), /report-demo-S1-B-BUILD-r2\.json: report JSON does not parse/);
});

test('missing run fields give a warning, never a failure', async t => {
  const directory = await fixture(t);
  const report = 'report-demo-S1-B-BUILD-r2.json';
  for (const name of ['report-demo-S1-B-BUILD-r2.md', 'report-demo-S1-B-PREPARE-r1.md', 'report-demo-S1-R-CODE-r3.md']) {
    await setMarker(directory, name, `END OF REPORT ${name.replace(/^report-|\.md$/g, '')} 0`);
  }
  await setMarker(directory, 'report-demo-S1-R-CODE-r3-w1.md', 'END OF REPORT demo-S1-R-CODE-r3 1');
  const fields = ['harness', 'session_id', 'model', 'effort', 'started_at', 'finished_at'];
  const run = { harness: 'demo', session_id: 's-1', model: 'm', effort: 'high', started_at: '2026-01-01T00:00:00Z', finished_at: '2026-01-01T00:10:00Z' };
  await editJson(directory, report, value => { value.run = run; });
  const forBuild = warnings => warnings.filter(w => w.includes(report));
  assert.deepEqual(forBuild(await checkExamples(directory)), [], 'a complete run object gives no warning');
  await editJson(directory, report, value => { delete value.run; });
  assert.deepEqual(forBuild(await checkExamples(directory)), [`run_missing: ${report}: run`]);
  for (const field of fields) {
    await editJson(directory, report, value => { value.run = { ...run, [field]: null }; });
    assert.deepEqual(forBuild(await checkExamples(directory)), [`run_missing: ${report}: run.${field}`], field);
    await editJson(directory, report, value => { delete value.run[field]; });
    assert.deepEqual(forBuild(await checkExamples(directory)), [`run_missing: ${report}: run.${field}`], field);
  }
  await editJson(directory, report, value => { value.run = { ...run, model: '' }; });
  assert.deepEqual(forBuild(await checkExamples(directory)), [`run_missing: ${report}: run.model`]);
});

test('the command line prints the run warning on stderr and still exits zero', async t => {
  const directory = await fixture(t);
  const result = spawnSync(process.execPath, [path.join(root, 'scripts/validate.mjs'), directory], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /^warning: run_missing: report-demo-S1-R-CODE-r3\.json: run$/m);
});

test('the command line exits 1 and names the report when a completion marker is missing', async t => {
  const directory = await fixture(t);
  await setMarker(directory, 'report-demo-S1-B-BUILD-r2.md', null);
  const result = spawnSync(process.execPath, [path.join(root, 'scripts/validate.mjs'), directory], { encoding: 'utf8' });
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /report-demo-S1-B-BUILD-r2\.md: missing completion marker/);
  assert.doesNotMatch(result.stdout, /Validated/);
});

// #57: a real builder report without a run field gives a warning on the command line, never a failure.
const builderRun = { harness: 'claude', session_id: 's-1', model: 'm', effort: 'high', started_at: '2026-01-01T00:00:00Z', finished_at: '2026-01-01T00:10:00Z' };
const builderRunFields = Object.keys(builderRun);
const builderName = 'report-acoder-S2-B-BUILD-r3.json';

async function builderReport(t, value, text = JSON.stringify(value)) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'acoder-builder-report-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, builderName);
  await writeFile(file, text);
  return file;
}

const checkBuilderReport = (...files) => spawnSync(process.execPath, [path.join(root, 'scripts/validate.mjs'), '--builder-report', ...files], { encoding: 'utf8' });
const warningLines = stderr => stderr.split('\n').filter(line => line !== '');

test('#57: a builder report without a run object gives one warning and exit code 0', async t => {
  const file = await builderReport(t, { session: 'acoder-S2-B-BUILD-r3', status: 'ready' });
  const result = checkBuilderReport(file);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(warningLines(result.stderr), [`warning: run_missing: ${builderName}: run`]);
});

test('#57: a run that is not an object is one missing item, whatever it is', async t => {
  for (const run of [null, [], 'claude', 7, true]) {
    const result = checkBuilderReport(await builderReport(t, { session: 'x', run }));
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(warningLines(result.stderr), [`warning: run_missing: ${builderName}: run`], JSON.stringify(run));
  }
});

test('#57: each missing, null, blank or non-text key of the run object gives its own warning line', async t => {
  for (const field of builderRunFields) {
    for (const change of [object => { delete object[field]; }, object => { object[field] = null; }, object => { object[field] = '  '; }, object => { object[field] = 5; }]) {
      const run = { ...builderRun };
      change(run);
      const result = checkBuilderReport(await builderReport(t, { session: 'x', run }));
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(warningLines(result.stderr), [`warning: run_missing: ${builderName}: run.${field}`], `${field}: ${JSON.stringify(run[field])}`);
    }
  }
});

test('#57: several missing keys give one line each, in the order of the run fields', async t => {
  const run = { ...builderRun };
  for (const field of ['finished_at', 'model', 'harness']) delete run[field];
  const result = checkBuilderReport(await builderReport(t, { session: 'x', run }));
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(warningLines(result.stderr), ['harness', 'model', 'finished_at'].map(field => `warning: run_missing: ${builderName}: run.${field}`));
});

test('#57: a complete run object gives no warning, and the exit code is the same with and without warnings', async t => {
  const complete = checkBuilderReport(await builderReport(t, { session: 'x', run: builderRun }));
  const missing = checkBuilderReport(await builderReport(t, { session: 'x' }));
  assert.equal(complete.status, 0, complete.stderr);
  assert.equal(warningLines(complete.stderr).length, 0, complete.stderr);
  assert.equal(missing.status, complete.status);
});

test('#57: a report that cannot be checked fails with one fixed line and no warning, and is not changed', async t => {
  const cases = [
    ['{"session": "x"', `${builderName}: report JSON does not parse`],
    ['[]', `${builderName}: a report must be a JSON object`],
    ['null', `${builderName}: a report must be a JSON object`],
    ['"text"', `${builderName}: a report must be a JSON object`],
  ];
  for (const [text, line] of cases) {
    const file = await builderReport(t, null, text);
    const result = checkBuilderReport(file);
    assert.equal(result.status, 1, `${text}: ${result.stdout}`);
    assert.deepEqual(warningLines(result.stderr), [line], text);
    assert.equal(await readFile(file, 'utf8'), text, 'the report is the same after');
  }
  const absent = path.join(path.dirname(await builderReport(t, {})), 'report-absent.json');
  const result = checkBuilderReport(absent);
  assert.equal(result.status, 1);
  assert.deepEqual(warningLines(result.stderr), ['report-absent.json: cannot read the report']);
});

test('#57: a failure of one report does not hide the warnings of another, and the exit code is 1', async t => {
  const broken = await builderReport(t, null, '{');
  const missing = await builderReport(t, { session: 'x' });
  const result = checkBuilderReport(missing, broken);
  assert.equal(result.status, 1, result.stdout);
  assert.deepEqual(warningLines(result.stderr), [`warning: run_missing: ${builderName}: run`, `${builderName}: report JSON does not parse`]);
});

test('#57: the flag needs a file, and it never prints the success line of the repository check', async t => {
  const none = checkBuilderReport();
  assert.equal(none.status, 1);
  assert.deepEqual(warningLines(none.stderr), ['--builder-report needs at least one report file']);
  const ok = checkBuilderReport(await builderReport(t, { session: 'x', run: builderRun }));
  assert.doesNotMatch(ok.stdout, /Validated/);
});

// #44 (C1.1, C1.2, C1.8): the verdicts a reviewer report may carry depend on the mode in the ticket's tag, and the statuses depend on the role.
const reviewerRole = path.join(root, 'skills/acoder-reviewer/references/role.md');
const builderRole = path.join(root, 'skills/acoder-builder/references/role.md');
const reviewerTemplate = async () => reportTemplate(await readFile(reviewerRole, 'utf8'));
const MODES = ['SPEC', 'CODE', 'AUDIT', 'CONFIRM_FIX', 'DIGEST'];
const REAL_VERDICTS = ['READY', 'READY_WITH_CHANGES', 'NOT_READY'];
// `undefined` stands for a missing key. A space or case change is a different value.
const OTHER_VERDICTS = ['ready', '', null, undefined, 5, 'READY '];
const allowedVerdict = (mode, verdict) => REAL_VERDICTS.includes(verdict) && !(mode === 'DIGEST' && verdict === 'READY_WITH_CHANGES');

async function examplesFixture(t) {
  const temporary = await mkdtemp(path.join(os.tmpdir(), 'acoder-verdict-test-'));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  await cp(path.join(root, 'examples'), path.join(temporary, 'examples'), { recursive: true });
  return temporary;
}

// A second ticket in a copy of the examples, cloned from one of the walkthrough's tickets, under the given tag, role and mode. `write` edits
// a copy of the cloned report and writes it.
async function addTicket(directory, { source, tag, role, mode }) {
  const examples = path.join(directory, 'examples');
  const retag = text => text.replaceAll(source, tag);
  const header = text => retag(text).replace(/^To: \w+/m, `To: ${role}`).replace(/Mode: \w+/, `Mode: ${mode}`);
  await writeFile(path.join(examples, `ticket-${tag}.md`), header(await readFile(path.join(examples, `ticket-${source}.md`), 'utf8')));
  await writeFile(path.join(examples, `report-${tag}.md`), retag(await readFile(path.join(examples, `report-${source}.md`), 'utf8')));
  const report = JSON.parse(retag(await readFile(path.join(examples, `report-${source}.json`), 'utf8')));
  await editJson(directory, 'tickets.json', value => value.tickets.push({
    tag, role, ticket: `<mailbox>/S1/ticket-${tag}.md`, state: 'pending', revision: 0,
    report: `<mailbox>/S1/report-${tag}.json`, superseded_by: null, reason: 'synthetic verdict case',
  }));
  await writeFile(path.join(examples, 'ticket-events.jsonl'), `${await readFile(path.join(examples, 'ticket-events.jsonl'), 'utf8')}${JSON.stringify({ tag, state: 'pending', revision: 0, reason: 'synthetic verdict case' })}\n`);
  const write = async (edit = () => {}) => {
    const copy = structuredClone(report);
    copy.mode = mode;
    edit(copy);
    await writeFile(path.join(examples, `report-${tag}.json`), JSON.stringify(copy));
    return copy;
  };
  return { tag, file: `report-${tag}.json`, write };
}

// A reviewer ticket cloned from the walkthrough's CODE review, with the given mode in its tag (or the given tag).
async function addReviewer(directory, mode, tag = `demo-S1-R-${mode}-r9`) {
  const { file, write } = await addTicket(directory, { source: 'demo-S1-R-CODE-r3', tag, role: 'REVIEWER', mode });
  const set = (verdict, edit = () => {}) => write(copy => {
    if (verdict === undefined) delete copy.verdict; else copy.verdict = verdict;
    edit(copy);
  });
  return { tag, file, set };
}

// The checker's answer for the same cell: a problem at report.verdict from the value, type, null, key, DIGEST or AUDIT rule.
const VERDICT_RULES = new Set(['value_not_allowed', 'digest_verdict', 'type_mismatch', 'null_not_allowed', 'key_missing', 'audit_ready_with_reproduced_defect']);
async function checkerProblems(tag, mode, edit) {
  const base = JSON.parse(await readFile(path.join(root, 'launcher/test/fixtures/report-check/valid-CODE.json'), 'utf8'));
  const report = { ...base, session: tag, mode, findings: [] };
  edit(report);
  return checkReport(report, { tag, template: await reviewerTemplate() }).problems;
}
async function checkerRefuses(mode, verdict, findings = []) {
  const problems = await checkerProblems(`fx-S1-R-${mode}-r1`, mode, report => {
    report.findings = findings;
    if (verdict === undefined) delete report.verdict; else report.verdict = verdict;
  });
  return problems.some(entry => entry.path === 'report.verdict' && VERDICT_RULES.has(entry.rule));
}

test('the reviewer template names the three verdicts and the three statuses the validator is held to', async () => {
  const template = await reviewerTemplate();
  assert.equal(template.verdict, REAL_VERDICTS.join('|'));
  assert.equal(template.status, 'complete|incomplete|blocked');
  assert.equal(reportTemplate(await readFile(builderRole, 'utf8')).status, 'ready|blocked');
});

for (const mode of MODES) {
  test(`${mode}: the validator accepts and refuses the same verdicts as the report checker`, async t => {
    const directory = await examplesFixture(t);
    const { tag, file, set } = await addReviewer(directory, mode);
    for (const verdict of [...REAL_VERDICTS, ...OTHER_VERDICTS]) {
      const label = `${mode} ${verdict === undefined ? 'missing' : JSON.stringify(verdict)}`;
      await set(verdict);
      const accepted = allowedVerdict(mode, verdict);
      if (accepted) await checkExamples(directory);
      else {
        await assert.rejects(checkExamples(directory), error => error.message.includes(file) && error.message.includes('verdict') && error.message.includes(mode), label);
      }
      assert.equal(await checkerRefuses(mode, verdict), !accepted, `${label}: the checker answers differently`);
    }
    assert.ok(tag.includes(`-${mode}-`));
  });
}

test('a reviewer tag with no review mode is refused, whatever the verdict', async t => {
  const directory = await examplesFixture(t);
  const { file, set } = await addReviewer(directory, 'FOO');
  await set('READY');
  await assert.rejects(checkExamples(directory), error => error.message.includes(file) && error.message.includes('mode'));
});

test('a builder report allows ready and blocked; a reviewer report allows complete, incomplete and blocked', async t => {
  const directory = await fixture(t);
  const builder = 'report-demo-S1-B-BUILD-r2.json';
  const reviewer = 'report-demo-S1-R-CODE-r3.json';
  const status = async (name, value) => editJson(directory, name, report => { report.status = value; });
  for (const value of ['ready', 'blocked']) { await status(builder, value); await checkExamples(directory); }
  for (const value of ['complete', 'incomplete', 'Ready', null]) {
    await status(builder, value);
    await assert.rejects(checkExamples(directory), new RegExp(`${builder}: invalid status`), `builder ${value}`);
  }
  await status(builder, 'ready');
  for (const value of ['complete', 'incomplete', 'blocked']) { await status(reviewer, value); await checkExamples(directory); }
  for (const value of ['ready', 'Complete', null]) {
    await status(reviewer, value);
    await assert.rejects(checkExamples(directory), new RegExp(`${reviewer}: invalid status`), `reviewer ${value}`);
  }
});

// Review r3 of S1: F1 to F4.
const defect = { id: 'F1', type: 'defect', confidence: 'reproduced', contract: 'c', severity: 'LOW', status: 'open', file: 'a', line: 1, expected: 'e', actual: 'a', reproduction: 'node x.mjs', reproduction_output: 'o', base_commit_result: 'same', proposed_test: 't', proposed_fix: 'f' };

test('F1: a reviewer report whose mode is not the mode of its tag is refused, as the checker refuses it', async t => {
  const directory = await examplesFixture(t);
  const { tag, file, set } = await addReviewer(directory, 'CODE');
  // `R` and `S1` are pieces of the tag; the others are other spellings or modes.
  for (const mode of ['R', 'S1', 'CODE ', 'code', 'AUDIT']) {
    await set('READY', copy => { copy.mode = mode; });
    await assert.rejects(checkExamples(directory), error => error.message.includes(file) && error.message.includes('mode mismatch'), mode);
    const problems = await checkerProblems(tag, 'CODE', report => { report.mode = mode; });
    assert.ok(problems.some(entry => entry.rule === 'mode_mismatch'), `${mode}: the checker answers differently`);
  }
  await set('READY');
  await checkExamples(directory);
});

test('F2: AUDIT with READY and a reproduced defect is refused by both tools; the neighbouring cells are accepted by both', async t => {
  const directory = await examplesFixture(t);
  const { file, set } = await addReviewer(directory, 'AUDIT');
  const cells = [
    ['READY', [defect], false],
    ['READY', [], true],
    ['READY', [{ ...defect, confidence: 'suspected' }], true],
    ['READY', [{ ...defect, type: 'decision_issue' }], true],
    ['NOT_READY', [defect], true],
    ['READY_WITH_CHANGES', [defect], true],
  ];
  for (const [verdict, findings, accepted] of cells) {
    const label = `AUDIT ${verdict} with ${JSON.stringify(findings.map(finding => [finding.type, finding.confidence]))}`;
    await set(verdict, copy => { copy.findings = findings; });
    if (accepted) await checkExamples(directory);
    else await assert.rejects(checkExamples(directory), error => error.message.includes(file) && error.message.includes('AUDIT') && error.message.includes('READY'), label);
    assert.equal(await checkerRefuses('AUDIT', verdict, findings), !accepted, `${label}: the checker answers differently`);
  }
  // The rule belongs to AUDIT: a code review may be READY with a reproduced defect among its findings (the checker has no rule for it).
  const code = await examplesFixture(t);
  await (await addReviewer(code, 'CODE')).set('READY', copy => { copy.findings = [defect]; });
  await checkExamples(code);
  assert.equal(await checkerRefuses('CODE', 'READY', [defect]), false);
});

test('F3: a ticket whose tag names one role and whose ledger names the other is refused', async t => {
  const crossed = [
    ['demo-S1-R-CODE-r9', 'BUILDER', 'demo-S1-B-BUILD-r2', 'CODE'],
    ['demo-S1-B-BUILD-r9', 'REVIEWER', 'demo-S1-R-CODE-r3', 'BUILD'],
  ];
  for (const [tag, role, source, mode] of crossed) {
    const directory = await examplesFixture(t);
    const ticket = await addTicket(directory, { source, tag, role, mode });
    await ticket.write();
    await assert.rejects(checkExamples(directory), error => error.message.includes(tag) && error.message.includes('ledger role'), `${tag} with ${role}`);
  }
});

test('F4: a tag that the full pattern refuses and a shortened one accepts names no review mode, in both tools', async t => {
  for (const tag of ['demo-S1-R-CODE-r9x', 'demo-S1-R-CODE-r9-x']) {
    const directory = await examplesFixture(t);
    const { file, set } = await addReviewer(directory, 'CODE', tag);
    await set('READY');
    await assert.rejects(checkExamples(directory), error => error.message.includes(file) && error.message.includes('review mode'), tag);
    const problems = await checkerProblems(tag, 'CODE', () => {});
    assert.ok(problems.some(entry => entry.rule === 'mode_unknown'), `${tag}: the checker answers differently`);
  }
});

// Review r5 of S1: F10. The role letter of a tag is the one of its last <B|R>-<MODE>-r<N> group, as the review mode is.
const MIXED_REVIEWER_TAG = 'a-B-X-r1-R-CODE-r9'; // the project name holds a builder-looking group
const MIXED_BUILDER_TAG = 'a-R-X-r1-B-BUILD-r9'; // the project name holds a reviewer-looking group

test('F10 (a): a reviewer tag whose project name holds a builder-looking group is accepted under REVIEWER, as the checker accepts its mode', async t => {
  const directory = await examplesFixture(t);
  const { tag, set } = await addReviewer(directory, 'CODE', MIXED_REVIEWER_TAG);
  await set('READY');
  await checkExamples(directory);
  assert.ok(!(await checkerProblems(tag, 'CODE', () => {})).some(entry => ['mode_unknown', 'mode_mismatch'].includes(entry.rule)), 'the checker answers differently');
});

test('F10 (b): the same tag under the ledger role BUILDER with a builder report is refused', async t => {
  const directory = await examplesFixture(t);
  await (await addTicket(directory, { source: 'demo-S1-B-BUILD-r2', tag: MIXED_REVIEWER_TAG, role: 'BUILDER', mode: 'CODE' })).write();
  await assert.rejects(checkExamples(directory), error => error.message.includes(MIXED_REVIEWER_TAG) && error.message.includes('ledger role'));
});

test('F10 (c): a builder tag whose project name holds a reviewer-looking group is accepted under BUILDER', async t => {
  const directory = await examplesFixture(t);
  await (await addTicket(directory, { source: 'demo-S1-B-BUILD-r2', tag: MIXED_BUILDER_TAG, role: 'BUILDER', mode: 'BUILD' })).write();
  await checkExamples(directory);
});

// S5 (C5.6, D-50 Q5.1): the builder report's `calls_limit` is `calls_estimate`; the examples carry the new name.
test('S5: a builder example report needs `calls_estimate` (a whole number, 0 or more); `calls_limit` no longer stands for it', async t => {
  const directory = await fixture(t);
  const name = 'report-demo-S1-B-BUILD-r2.json';
  const original = JSON.parse(await readFile(path.join(directory, 'examples', name), 'utf8'));
  assert.ok(Number.isInteger(original.calls_estimate) && original.calls_limit === undefined, 'the example report carries calls_estimate and no calls_limit');
  await editJson(directory, name, value => { value.calls_limit = value.calls_estimate; delete value.calls_estimate; });
  await assert.rejects(checkExamples(directory), /Invalid calls_estimate/);
  await editJson(directory, name, value => { value.calls_estimate = -1; delete value.calls_limit; });
  await assert.rejects(checkExamples(directory), /Invalid calls_estimate/);
  await editJson(directory, name, value => { value.calls_estimate = original.calls_estimate; });
  await checkExamples(directory);
});

test('S5: the PREPARE example report carries `calls_estimate` too, and the repository\'s examples pass', async () => {
  const report = JSON.parse(await readFile(path.join(root, 'examples', 'report-demo-S1-B-PREPARE-r1.json'), 'utf8'));
  assert.ok(Number.isInteger(report.calls_estimate) && report.calls_limit === undefined);
  await checkExamples(root);
});
