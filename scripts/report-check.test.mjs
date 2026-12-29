import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import nodeTest from 'node:test';
const ROOT = path.join(import.meta.dirname, '..');

// L2 (statement 5, #28; D-30 to D-36): the report checker. The module is loaded inside each case, so
// every case passes or fails on its own. The template is the reviewer role text of this repository, read as the checker reads it.
const t = (name, fn, timeout = 30000) => nodeTest(name, { timeout }, async (...args) => {
  // A failure that is not an assertion (a TypeError from a broken checker) is reported as an assertion failure.
  try { return await fn(...args); } catch (error) { if (error?.code === 'ERR_ASSERTION') throw error; assert.fail(`threw: ${String(error?.message ?? error)}`); }
});
const CHECKER = path.join(ROOT, 'scripts', 'report-check.mjs');
const ROLE = path.join(ROOT, 'skills', 'acoder-reviewer', 'references', 'role.md');
const FIXTURES = path.join(ROOT, 'scripts', 'fixtures', 'report-check');
const EXAMPLES = path.join(ROOT, 'examples');
const TAG = 'fx-S7-R-CODE-r1';
const roleText = fs.readFileSync(ROLE, 'utf8');
const load = () => import('./report-check.mjs');
const fixture = name => JSON.parse(fs.readFileSync(path.join(FIXTURES, `${name}.json`), 'utf8'));
const variant = change => { const report = fixture('valid-CODE'); change(report); return report; };
const inMode = (mode, change = () => {}) => variant(report => { report.session = `fx-S7-R-${mode}-r1`; report.mode = mode; change(report); });

async function check(report, tag = TAG) {
  const checker = await load();
  return checker.checkReport(report, { tag, template: checker.reportTemplate(roleText) });
}
const lines = result => result.problems.map(problem => `${problem.rule}: ${problem.path}`);
const names = result => result.problems.map(problem => problem.rule);
const linesOf = async (report, tag = TAG) => lines(await check(report, tag));

function cli(args, { env = {}, checker = CHECKER } = {}) {
  const result = spawnSync(process.execPath, [checker, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}
const NO_TAG = { code: 2, stdout: '', stderr: 'report-check: no tag; give --tag\nusage: node report-check.mjs --report <file> --tag <tag> [--role <file>]\n' };
function withTemp(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acoder-report-check-'));
  try { return fn(dir); } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    assert.equal(fs.existsSync(dir), false, 'withTemp: the temporary folder is gone');
  }
}
async function withTempAsync(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acoder-report-check-'));
  try { return await fn(dir); } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    assert.equal(fs.existsSync(dir), false, 'withTempAsync: the temporary folder is gone');
  }
}
const writeJson = (dir, name, value) => { const file = path.join(dir, name); fs.writeFileSync(file, typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`); return file; };

// The accepted reports: the synthetic valid report and the shipped example of a code review that reran a builder mutant file (A1).
t('report-check: the synthetic valid CODE report has no problem and no warning', async () => {
  assert.deepEqual(await check(fixture('valid-CODE')), { problems: [], warnings: [] });
});

t('report-check (A1): E2 met with a rerun builder file and no own mutants is accepted (the shipped example); both arrays empty is E2_met_without_mutants', async () => {
  for (const name of ['report-demo-S1-R-CODE-r3.json', 'report-demo-S1-R-CODE-r3-w1.json']) {
    const example = JSON.parse(fs.readFileSync(path.join(EXAMPLES, name), 'utf8'));
    assert.deepEqual((await check(example, 'demo-S1-R-CODE-r3')).problems, [], name);
  }
  const example = JSON.parse(fs.readFileSync(path.join(EXAMPLES, 'report-demo-S1-R-CODE-r3-w1.json'), 'utf8'));
  assert.deepEqual([example.evidence_minimums.E2, example.mutations.length, example.builder_mutants.length], ['met', 0, 1], 'the example is the A1 shape');
  assert.deepEqual(lines(await check({ ...example, builder_mutants: [] }, 'demo-S1-R-CODE-r3')), ['E2_met_without_mutants: report.evidence_minimums.E2']);
});

// K7, A12: the template is the JSON block of the role text; a value list is pieces without spaces joined by `|`.
t('report-check (A12): the template comes from the role text; value lists are found by one closed test', async () => {
  const { isValueList, reportTemplate } = await load();
  const template = reportTemplate(roleText);
  assert.equal(template.coverage[0].depth, 'read|executed|profiled|mutated|n/a');
  for (const label of ['E1', 'E2', 'E3', 'E4', 'E5', 'E6']) assert.equal(template.evidence_minimums[label], 'met|not_required|not_met', label);
  for (const yes of ['a|b', 'read|executed|profiled|mutated|n/a', 'KILLED|EQUIVALENT']) assert.equal(isValueList(yes), true, yes);
  for (const no of ['...', '<command line>', 'n/a', 'a | b', '|a', 'a|', 'a||b', '<tag>']) assert.equal(isValueList(no), false, no);
  assert.throws(() => reportTemplate('a role text without the report block\n'));
});

// P1, P2: a file that is not one JSON object is named and nothing else is checked.
t('report-check: not_json and not_object stop the check', async () => {
  const { checkText, reportTemplate } = await load();
  const template = reportTemplate(roleText);
  const of = text => lines(checkText(text, { tag: TAG, template }));
  assert.deepEqual(of('{"session":'), ['not_json: report']);
  assert.deepEqual(of(''), ['not_json: report']);
  for (const text of ['[]', 'null', '"text"', '3', 'true', '[{"session":"fx-S7-R-CODE-r1"}]']) assert.deepEqual(of(text), ['not_object: report'], text);
  assert.deepEqual(of(JSON.stringify(fixture('valid-CODE'))), []);
});

// I1: the identity check is strict and names an absent, non-string or other session once.
t('report-check: session_mismatch for an absent, non-string or different session, reported once', async () => {
  const changes = [
    report => { delete report.session; }, report => { report.session = 5; }, report => { report.session = null; }, report => { report.session = 'another-tag'; },
    report => { report.session = `${TAG}-w1`; }, report => { report.session = TAG.slice(0, -1); }, report => { report.session = TAG.toUpperCase(); }, report => { report.session = ` ${TAG}`; },
  ];
  for (const change of changes) assert.deepEqual(await linesOf(variant(change)), ['session_mismatch: report.session'], String(change));
});

// M1, M2: the mode is the tag's; an unknown tag form skips the mode-dependent rules.
t('report-check: mode_mismatch when report.mode differs from the tag; mode_unknown for a tag without a mode, which skips the mode rules', async () => {
  assert.deepEqual(await linesOf(variant(report => { report.mode = 'AUDIT'; })), ['mode_mismatch: report.mode']);
  assert.deepEqual(await linesOf(variant(report => { report.mode = 'code'; })), ['mode_mismatch: report.mode']);
  const plain = 'fx-S7-r1';
  const unknown = variant(report => { report.session = plain; report.findings[0].status = 'fixed'; report.findings[0].confidence = 'suspected'; });
  assert.deepEqual(await linesOf(unknown, plain), ['mode_unknown: report'], 'R5, R6 and mode_mismatch are skipped');
  for (const tag of ['fx-S7-R-REVIEW-r1', 'fx-S7-R-CODE', 'fx-S7-R-CODE-rx', 'R-CODE-r1']) {
    assert.deepEqual(names(await check(variant(report => { report.session = tag; }), tag)), ['mode_unknown'], tag);
  }
  for (const mode of ['SPEC', 'CODE', 'AUDIT', 'CONFIRM_FIX', 'DIGEST']) {
    assert.ok(!names(await check(inMode(mode), `fx-S7-R-${mode}-r1`)).includes('mode_unknown'), mode);
  }
});

// W1 and the item walk: every template key, at every depth, in every item.
t('report-check: key_missing at the top level, inside objects and in every array item; run and session are outside the walk', async () => {
  assert.deepEqual(await linesOf(variant(report => { delete report.stage; })), ['key_missing: report.stage']);
  assert.deepEqual(await linesOf(variant(report => { delete report.validator.status; })), ['key_missing: report.validator.status']);
  assert.deepEqual(await linesOf(variant(report => { delete report.evidence_minimums.E5; })), ['key_missing: report.evidence_minimums.E5']);
  assert.deepEqual(await linesOf(variant(report => { delete report.coverage[0].evidence; })), ['key_missing: report.coverage[0].evidence']);
  const second = variant(report => { report.coverage.push({ attack: '2', stage: 'S1', depth: 'read', evidence: 'none' }); });
  assert.deepEqual(await linesOf(second), ['key_missing: report.coverage[1].result'], 'the second item is checked too');
  const deep = variant(report => { report.findings.push({ ...report.findings[0], id: 'F2', type: 'flaw' }); });
  assert.deepEqual(await linesOf(deep), ['value_not_allowed: report.findings[1].type']);
  assert.deepEqual((await check(variant(report => { delete report.run; }))).problems, [], 'an absent run is no problem');
  assert.deepEqual((await check(variant(report => { report.run = {}; }))).problems, [], 'run fields are never key_missing');
});

// W3: the kind of every value is the template's kind.
t('report-check: type_mismatch for array versus object, number versus array, string versus object and the other kinds', async () => {
  const cases = [
    [report => { report.builder_mutants = { file: 'x', rows: 2 }; }, 'type_mismatch: report.builder_mutants'],
    [report => { report.versions.tests_run = [12]; report.evidence_minimums.E4 = 'not_met'; }, 'type_mismatch: report.versions.tests_run'],
    [report => { report.versions = 'node 22'; report.evidence_minimums.E4 = 'not_met'; }, 'type_mismatch: report.versions'],
    [report => { report.validator = []; }, 'type_mismatch: report.validator'],
    [report => { report.coverage = ['attack 1 passed']; }, 'type_mismatch: report.coverage[0]'],
    [report => { report.findings[0].line = '12'; }, 'type_mismatch: report.findings[0].line'],
    [report => { report.repository_unchanged = 'true'; }, 'type_mismatch: report.repository_unchanged'],
    [report => { report.not_checked = 'none'; }, 'type_mismatch: report.not_checked'],
    [report => { report.stage = 1; }, 'type_mismatch: report.stage'],
    [report => { report.builder_mutants[0].rows = '4'; }, 'type_mismatch: report.builder_mutants[0].rows'],
  ];
  for (const [change, expected] of cases) assert.deepEqual(await linesOf(variant(change)), [expected], expected);
  assert.deepEqual(await linesOf(variant(report => { report.versions = 'node 22'; })), ['type_mismatch: report.versions', 'E4_met_without_commands: report.evidence_minimums.E4'], 'E4 met then fails C4 as well');
});

// W4: a value list accepts only its values.
t('report-check: value_not_allowed for a value outside a value list, such as verdict PASS and coverage depth banana', async () => {
  const cases = [
    [report => { report.verdict = 'PASS'; }, 'report.verdict'],
    [report => { report.status = 'done'; }, 'report.status'],
    [report => { report.findings[0].type = 'behavioral_defect'; }, 'report.findings[0].type'],
    [report => { report.findings[0].confidence = 'certain'; }, 'report.findings[0].confidence'],
    [report => { report.coverage[0].depth = 'banana'; }, 'report.coverage[0].depth'],
    [report => { report.coverage[0].result = 'OK'; }, 'report.coverage[0].result'],
    [report => { report.reviewed_exports[0].role = 'head'; }, 'report.reviewed_exports[0].role'],
    [report => { report.mutations[0].result = 'killed'; }, 'report.mutations[0].result'],
    [report => { report.mutations[0].expect = 'SURVIVED'; }, 'report.mutations[0].expect'],
    [report => { report.evidence_minimums.E5 = 'yes'; }, 'report.evidence_minimums.E5'],
    [report => { report.validator.status = 'ok'; }, 'report.validator.status'],
    [report => { report.verification_tooling = 'node'; }, 'report.verification_tooling'],
  ];
  for (const [change, at] of cases) assert.deepEqual(await linesOf(variant(change)), [`value_not_allowed: ${at}`], at);
  for (const depth of ['read', 'executed', 'profiled', 'mutated', 'n/a']) assert.deepEqual(await linesOf(variant(report => { report.coverage[0].depth = depth; })), [], depth);
});

// W2 and the null table (A4): exactly nine paths may be null; an open array takes any item but null; unknown keys are ignored.
t('report-check (A4): the null table allows exactly the validator fields and six finding fields; every other null is null_not_allowed', async () => {
  for (const field of ['command', 'exit_code', 'output']) assert.deepEqual(await linesOf(variant(report => { report.validator[field] = null; })), [], `validator.${field}`);
  for (const field of ['line', 'reproduction', 'reproduction_output', 'base_commit_result', 'proposed_test', 'proposed_fix']) {
    const report = variant(changed => { changed.findings[0].confidence = 'source_supported'; changed.findings[0][field] = null; });
    assert.deepEqual(await linesOf(report), [], `findings[0].${field}`);
  }
  const rejected = [
    [report => { report.stage = null; }, 'report.stage'],
    [report => { report.verdict = null; }, 'report.verdict'],
    [report => { report.coverage[0].evidence = null; }, 'report.coverage[0].evidence'],
    [report => { report.findings[0].expected = null; }, 'report.findings[0].expected'],
    [report => { report.findings[0].severity = null; }, 'report.findings[0].severity'],
    [report => { report.mutations[0].why = null; }, 'report.mutations[0].why'],
    [report => { report.isolation_note = null; }, 'report.isolation_note'],
    [report => { report.scripts[0].output = null; }, 'report.scripts[0].output'],
    [report => { report.validator = null; }, 'report.validator'],
    [report => { report.measurements = null; }, 'report.measurements'],
    [report => { report.measurements = [{ metric: 'm', method: 'x', base: null, after: 1, runs: 3, spread: 's', within_noise: false }]; }, 'report.measurements[0].base'],
    [report => { report.riskiest_points = ['a', null]; }, 'report.riskiest_points[1]'],
    [report => { report.not_checked = [null]; }, 'report.not_checked[0]'],
    [report => { report.mutations[0].modules = [null]; }, 'report.mutations[0].modules[0]'],
    [report => { report.builder_mutants[0].survived = [null]; }, 'report.builder_mutants[0].survived[0]'],
  ];
  for (const [change, at] of rejected) assert.deepEqual(await linesOf(variant(change)), [`null_not_allowed: ${at}`], at);
  const open = variant(report => { report.riskiest_points = ['a', 5, {}, []]; report.not_checked = [{ area: 'x' }]; report.builder_mutants[0].survived = ['m2']; });
  assert.deepEqual(await linesOf(open), [], 'an open array item may be any value but null');
  assert.deepEqual(await linesOf(variant(report => { report.extra = null; report.notes = { inner: null }; report.ticket = 'other'; })), [], 'keys outside the template are ignored');
});

// S1 with the null table: a null SHA is null_not_allowed, a malformed one sha_form, a non-string one type_mismatch (A15: separable).
t('report-check: SHA form of reviewed_commit and reviewed_exports[].sha; a null SHA is null_not_allowed, a non-hex SHA is sha_form', async () => {
  assert.deepEqual(await linesOf(variant(report => { report.reviewed_commit = null; })), ['null_not_allowed: report.reviewed_commit']);
  assert.deepEqual(await linesOf(variant(report => { report.reviewed_exports[0].sha = null; })), ['null_not_allowed: report.reviewed_exports[0].sha']);
  for (const bad of ['abc', 'g'.repeat(40), 'A'.repeat(40), 'a'.repeat(41), 'a'.repeat(39), 'a'.repeat(63), '', `${'a'.repeat(40)}\n`]) {
    assert.deepEqual(await linesOf(variant(report => { report.reviewed_commit = bad; })), ['sha_form: report.reviewed_commit'], JSON.stringify(bad));
    assert.deepEqual(await linesOf(variant(report => { report.reviewed_exports[0].sha = bad; })), ['sha_form: report.reviewed_exports[0].sha'], JSON.stringify(bad));
  }
  for (const good of ['0123456789abcdef0123456789abcdef01234567', 'f'.repeat(64)]) assert.deepEqual(await linesOf(variant(report => { report.reviewed_commit = good; report.reviewed_exports[0].sha = good; })), [], good);
  assert.deepEqual(await linesOf(variant(report => { report.reviewed_commit = 5; })), ['type_mismatch: report.reviewed_commit']);
  assert.deepEqual(await linesOf(variant(report => { report.reviewed_exports = []; })), [], 'a ticket without an export');
});

// R1 (A5): references outside `findings`, split on characters outside [A-Za-z0-9_-], case-sensitive, one line per reference.
t('report-check (A5): finding_ref_missing for each reference outside findings that names no finding', async () => {
  const at = (text, change = () => {}) => linesOf(variant(report => { report.coverage[0].evidence = text; change(report); }));
  assert.deepEqual(await at('F1 reproduced'), []);
  assert.deepEqual(await at('F2 found'), ['finding_ref_missing: report.coverage[0].evidence']);
  assert.deepEqual(await at('see (F-9), and F1'), ['finding_ref_missing: report.coverage[0].evidence']);
  assert.deepEqual(await at('F2 and F3'), ['finding_ref_missing: report.coverage[0].evidence', 'finding_ref_missing: report.coverage[0].evidence'], 'one line per reference');
  for (const text of ['S7-F1 and repro-F-3.sh', 'f2 lower case', 'F2x', 'xF2', 'F_2', 'F--2', 'F-']) assert.deepEqual(await at(text), [], text);
  assert.deepEqual(await at('the F1 score', report => { report.findings = []; report.evidence_minimums.E3 = 'not_met'; report.evidence_minimums.E6 = 'not_met'; }), ['finding_ref_missing: report.coverage[0].evidence'], 'prose "F1 score" is a reference');
  assert.deepEqual(await linesOf(variant(report => { report.findings[0].expected = 'like F7'; })), [], 'strings inside findings are not scanned');
  assert.deepEqual(await linesOf(variant(report => { report.not_checked = ['F4 not rerun']; })), ['finding_ref_missing: report.not_checked[0]']);
  assert.deepEqual(await linesOf(variant(report => { report.run.harness = 'F8'; })), [], 'run is not scanned (D-39: run gives warnings only)');
  assert.deepEqual(await linesOf(variant(report => { report.notes = { deep: ['F6'] }; })), ['finding_ref_missing: report.notes.deep[0]'], 'keys outside the template are scanned');
  assert.deepEqual(await linesOf(variant(report => { report.notes = { F5: 'a key' }; })), [], 'keys are not scanned');
  assert.deepEqual(await linesOf(variant(report => { report.findings[0].id = 'F-1'; report.coverage[0].evidence = 'F-1 found'; })), []);
});

// R2: E1 met needs a corpus.
t('report-check: E1_met_without_corpora; the converse is not checked', async () => {
  assert.deepEqual(await linesOf(variant(report => { report.evidence_minimums.E1 = 'met'; })), ['E1_met_without_corpora: report.evidence_minimums.E1']);
  assert.deepEqual(await linesOf(variant(report => { report.evidence_minimums.E1 = 'met'; delete report.corpora; })), ['key_missing: report.corpora', 'E1_met_without_corpora: report.evidence_minimums.E1']);
  assert.deepEqual(await linesOf(variant(report => { report.evidence_minimums.E1 = 'met'; report.corpora = [{ file: 'c.jsonl', cases: 3, seed: 1, oracle: 'o' }]; })), []);
  assert.deepEqual(await linesOf(variant(report => { report.corpora = [{ file: 'c.jsonl', cases: 3, seed: 1, oracle: 'o' }]; })), [], 'corpora with E1 not_required is accepted');
});

// E2 (A1): own mutants or a rerun builder file.
t('report-check (A1): E2_met_without_mutants only when both mutations and builder_mutants are empty', async () => {
  assert.deepEqual(await linesOf(variant(report => { report.mutations = []; report.builder_mutants = []; })), ['E2_met_without_mutants: report.evidence_minimums.E2']);
  assert.deepEqual(await linesOf(variant(report => { report.mutations = []; })), []);
  assert.deepEqual(await linesOf(variant(report => { report.builder_mutants = []; })), []);
  assert.deepEqual(await linesOf(variant(report => { report.mutations = []; report.builder_mutants = []; report.evidence_minimums.E2 = 'not_met'; })), []);
});

// E3 (A2): a reproduced finding needs a reproduction; scripts may be empty when nothing is reproduced.
t('report-check (A2): E3_met_reproduction_null per reproduced finding; E3 met with no script is accepted when nothing is reproduced', async () => {
  const nullRepro = variant(report => { report.evidence_minimums.E6 = 'not_met'; report.findings[0].reproduction = null; });
  assert.deepEqual(await linesOf(nullRepro), ['E3_met_reproduction_null: report.findings[0].reproduction']);
  const two = variant(report => { report.evidence_minimums.E6 = 'not_met'; report.findings[0].reproduction = null; report.findings.push({ ...report.findings[0], id: 'F2' }); });
  assert.deepEqual(await linesOf(two), ['E3_met_reproduction_null: report.findings[0].reproduction', 'E3_met_reproduction_null: report.findings[1].reproduction']);
  const noScript = variant(report => { report.evidence_minimums.E6 = 'not_met'; report.scripts = []; report.findings[0].confidence = 'source_supported'; report.findings[0].reproduction = null; });
  assert.deepEqual(await linesOf(noScript), []);
  assert.deepEqual(await linesOf(variant(report => { report.evidence_minimums.E3 = 'not_met'; report.evidence_minimums.E6 = 'not_met'; report.findings[0].reproduction = null; })), []);
});

// R3 (A10): E4 is standing and verified against commands and versions; never filled.
t('report-check (A10): E4_not_required, E4_met_without_commands and E4_not_met_with_commands', async () => {
  const e4 = (label, change = () => {}) => linesOf(variant(report => { report.evidence_minimums.E4 = label; change(report); }));
  assert.deepEqual(await e4('not_required'), ['E4_not_required: report.evidence_minimums.E4']);
  assert.deepEqual(await e4('not_required', report => { report.commands = []; }), ['E4_not_required: report.evidence_minimums.E4']);
  assert.deepEqual(await e4('met'), []);
  const broken = [
    report => { report.commands = []; }, report => { report.commands[0].exit_code = 1.5; }, report => { report.versions.language = '  '; },
    report => { report.versions.language = ''; }, report => { report.versions.tests_run = -1; }, report => { report.versions.tests_run = 2.5; },
    report => { report.commands.push({ command: 'npm run lint', exit_code: 0 }, { command: 'second', exit_code: -0.5 }); },
  ];
  for (const change of broken) assert.deepEqual(await e4('met', change), ['E4_met_without_commands: report.evidence_minimums.E4'], String(change));
  assert.deepEqual(await e4('met', report => { report.commands[0].exit_code = '0'; }), ['type_mismatch: report.commands[0].exit_code', 'E4_met_without_commands: report.evidence_minimums.E4']);
  assert.deepEqual(await e4('met', report => { report.versions.tests_run = 0; report.commands[0].exit_code = 0; }), [], 'zero tests and exit 0 hold');
  assert.deepEqual(await e4('not_met'), ['E4_not_met_with_commands: report.evidence_minimums.E4']);
  assert.deepEqual(await e4('not_met', report => { report.commands = []; }), []);
  assert.deepEqual(await e4('not_met', report => { report.versions.tests_run = '12'; }), ['type_mismatch: report.versions.tests_run']);
});

// E6 (A2, A9).
t('report-check (A2, A9): E6_met_without_scripts, E6_met_reproduction_null and E6_not_required_with_reproduced_defect', async () => {
  assert.deepEqual(await linesOf(variant(report => { report.scripts = []; })), ['E6_met_without_scripts: report.evidence_minimums.E6']);
  assert.deepEqual(await linesOf(variant(report => { report.evidence_minimums.E3 = 'not_met'; report.findings[0].reproduction = null; })), ['E6_met_reproduction_null: report.findings[0].reproduction']);
  assert.deepEqual(await linesOf(variant(report => { report.evidence_minimums.E6 = 'not_required'; })), ['E6_not_required_with_reproduced_defect: report.evidence_minimums.E6']);
  assert.deepEqual(await linesOf(variant(report => { report.evidence_minimums.E6 = 'not_required'; report.findings[0].type = 'decision_issue'; })), [], 'a reproduced decision issue');
  assert.deepEqual(await linesOf(variant(report => { report.evidence_minimums.E6 = 'not_required'; report.findings[0].confidence = 'source_supported'; })), [], 'a source-supported defect');
  assert.deepEqual(await linesOf(variant(report => { report.evidence_minimums.E6 = 'not_met'; report.scripts = []; })), []);
});

t('report-check: with evidence_minimums not an object no E rule runs; type_mismatch names it', async () => {
  assert.deepEqual(await linesOf(variant(report => { report.evidence_minimums = 'all met'; report.commands = []; report.scripts = []; })), ['type_mismatch: report.evidence_minimums']);
  assert.deepEqual(await linesOf(variant(report => { delete report.evidence_minimums.E4; report.commands = []; })), ['key_missing: report.evidence_minimums.E4'], 'an absent label gives key_missing only');
});

// R4 to R7: the mode-dependent rules.
t('report-check: audit_ready_with_reproduced_defect only in AUDIT', async () => {
  const audit = change => check(inMode('AUDIT', change), 'fx-S7-R-AUDIT-r1').then(lines);
  assert.deepEqual(await audit(report => { report.verdict = 'READY'; }), ['audit_ready_with_reproduced_defect: report.verdict']);
  assert.deepEqual(await audit(report => { report.verdict = 'READY_WITH_CHANGES'; }), []);
  assert.deepEqual(await audit(report => { report.verdict = 'READY'; report.findings[0].confidence = 'suspected'; }), [], 'a suspected defect is not counted');
  assert.deepEqual(await audit(report => { report.verdict = 'READY'; report.findings[0].type = 'decision_issue'; }), []);
  assert.deepEqual(await linesOf(variant(report => { report.verdict = 'READY'; })), [], 'not checked in CODE');
});

t('report-check: finding_status_not_open in CODE, AUDIT and SPEC; CONFIRM_FIX and DIGEST may use the other statuses', async () => {
  for (const mode of ['CODE', 'AUDIT', 'SPEC']) {
    assert.deepEqual(await check(inMode(mode, report => { report.findings[0].status = 'fixed'; }), `fx-S7-R-${mode}-r1`).then(lines), ['finding_status_not_open: report.findings[0].status'], mode);
  }
  for (const mode of ['CONFIRM_FIX', 'DIGEST']) {
    for (const status of ['fixed', 'disputed', 'not_checked']) assert.deepEqual(await check(inMode(mode, report => { report.findings[0].status = status; }), `fx-S7-R-${mode}-r1`).then(lines), [], `${mode} ${status}`);
  }
});

t('report-check (A11, Q2): suspected_outside_audit_spec in CODE only', async () => {
  const suspected = report => { report.findings[0].confidence = 'suspected'; };
  assert.deepEqual(await linesOf(variant(suspected)), ['suspected_outside_audit_spec: report.findings[0].confidence']);
  const decision = variant(report => { report.findings[0].confidence = 'suspected'; report.findings[0].type = 'decision_issue'; });
  assert.deepEqual(await linesOf(decision), ['suspected_outside_audit_spec: report.findings[0].confidence'], 'any finding type');
  for (const mode of ['AUDIT', 'SPEC', 'CONFIRM_FIX', 'DIGEST']) assert.deepEqual(await check(inMode(mode, suspected), `fx-S7-R-${mode}-r1`).then(lines), [], mode);
});

t('report-check: digest_verdict in DIGEST only', async () => {
  const digest = verdict => check(inMode('DIGEST', report => { report.verdict = verdict; }), 'fx-S7-R-DIGEST-r1').then(lines);
  assert.deepEqual(await digest('READY_WITH_CHANGES'), ['digest_verdict: report.verdict']);
  assert.deepEqual(await digest('READY'), []);
  assert.deepEqual(await digest('NOT_READY'), []);
  assert.deepEqual(await linesOf(variant(report => { report.verdict = 'READY_WITH_CHANGES'; })), []);
});

// K6 (A3): `run` is never a problem; warnings only.
t('report-check (A3): run_missing warnings for an absent, null or non-object run and for each empty, null or non-string field; never a problem', async () => {
  const warnings = async change => { const result = await check(variant(change)); assert.deepEqual(result.problems, [], 'run is never a problem'); return result.warnings; };
  for (const value of [undefined, null, [], 'x', 3]) {
    assert.deepEqual(await warnings(report => { if (value === undefined) delete report.run; else report.run = value; }), ['warning: run_missing: run'], String(value));
  }
  assert.deepEqual(await warnings(report => { report.run.model = null; }), ['warning: run_missing: run.model']);
  assert.deepEqual(await warnings(report => { report.run.effort = 5; }), ['warning: run_missing: run.effort']);
  assert.deepEqual(await warnings(report => { report.run.started_at = ''; }), ['warning: run_missing: run.started_at']);
  assert.deepEqual(await warnings(report => { report.run.harness = '   '; }), ['warning: run_missing: run.harness']);
  assert.deepEqual(await warnings(report => { delete report.run.finished_at; delete report.run.session_id; }), ['warning: run_missing: run.session_id', 'warning: run_missing: run.finished_at']);
  assert.deepEqual(await warnings(report => { report.run = {}; }), ['harness', 'session_id', 'model', 'effort', 'started_at', 'finished_at'].map(field => `warning: run_missing: run.${field}`));
  assert.deepEqual(await warnings(() => {}), []);
});

// K5: the fixed order of the problems.
t('report-check: the problems come in the fixed order parse, identity, mode, walk, SHA, R1, E1, E2, E3, E4, E6, R5, R6', async () => {
  const many = variant(report => {
    report.session = 'other'; report.mode = 'AUDIT'; delete report.stage; report.reviewed_commit = 'abc'; report.coverage[0].evidence = 'F9';
    report.evidence_minimums = { E1: 'met', E2: 'met', E3: 'met', E4: 'not_required', E5: 'met', E6: 'met' };
    report.mutations = []; report.builder_mutants = []; report.scripts = []; report.findings[0].reproduction = null;
    report.findings[0].status = 'fixed'; report.findings[0].confidence = 'reproduced';
    report.findings.push({ ...report.findings[0], id: 'F2', confidence: 'suspected', status: 'open', reproduction: 'node x' });
  });
  assert.deepEqual(await linesOf(many), [
    'session_mismatch: report.session', 'mode_mismatch: report.mode', 'key_missing: report.stage', 'sha_form: report.reviewed_commit',
    'finding_ref_missing: report.coverage[0].evidence', 'E1_met_without_corpora: report.evidence_minimums.E1', 'E2_met_without_mutants: report.evidence_minimums.E2',
    'E3_met_reproduction_null: report.findings[0].reproduction', 'E4_not_required: report.evidence_minimums.E4', 'E6_met_without_scripts: report.evidence_minimums.E6',
    'E6_met_reproduction_null: report.findings[0].reproduction', 'finding_status_not_open: report.findings[0].status', 'suspected_outside_audit_spec: report.findings[1].confidence',
  ]);
});

// A9 and brief revision 3 item 3 (D-25): the five synthetic fixtures of the rejected report shapes, each with the exact problems.
t('report-check fixture r4: ticket written in place of session', async () => {
  assert.deepEqual(await linesOf(fixture('r4'), 'fx-S1-R-SPEC-r4'), ['session_mismatch: report.session']);
});
t('report-check fixture r10: strings where objects belong, ticket for session, verdict PASS', async () => {
  assert.deepEqual(await linesOf(fixture('r10'), 'fx-S2-R-CODE-r10'), [
    'session_mismatch: report.session', 'value_not_allowed: report.verdict', 'type_mismatch: report.versions', 'type_mismatch: report.evidence_minimums', 'type_mismatch: report.validator',
  ]);
});
t('report-check fixture r11: nested errors', async () => {
  assert.deepEqual(await linesOf(fixture('r11'), 'fx-S2-R-CODE-r11'), [
    'type_mismatch: report.coverage[0]', 'type_mismatch: report.findings[0].line', 'type_mismatch: report.versions.tests_run', 'E4_met_without_commands: report.evidence_minimums.E4',
  ]);
});
t('report-check fixture r12: right shape, a missing finding referenced, E1 met with no corpus, E4 not_required with commands', async () => {
  assert.deepEqual(await linesOf(fixture('r12'), 'fx-S2-R-CODE-r12'), [
    'finding_ref_missing: report.coverage[0].evidence', 'E1_met_without_corpora: report.evidence_minimums.E1', 'E4_not_required: report.evidence_minimums.E4',
  ]);
});
t('report-check fixture r40: missing keys, wrong types and values, E1 met with no corpus, E6 not_required with a reproduced defect', async () => {
  assert.deepEqual(await linesOf(fixture('r40'), 'fx-S7-R-CODE-r40'), [
    'key_missing: report.stage', 'key_missing: report.reviewed_commit', 'value_not_allowed: report.findings[0].type', 'value_not_allowed: report.findings[0].status',
    'key_missing: report.measurements', 'type_mismatch: report.builder_mutants', 'key_missing: report.corpora', 'key_missing: report.scripts', 'type_mismatch: report.versions.tests_run',
    'key_missing: report.isolation_note', 'key_missing: report.riskiest_points', 'key_missing: report.not_checked', 'value_not_allowed: report.verification_tooling',
    'key_missing: report.repository_unchanged', 'key_missing: report.status', 'E1_met_without_corpora: report.evidence_minimums.E1', 'E4_met_without_commands: report.evidence_minimums.E4',
    'E6_not_required_with_reproduced_defect: report.evidence_minimums.E6', 'finding_status_not_open: report.findings[0].status',
  ]);
});
t('report-check: the fixtures carry no path, name or content of the runs they are derived from', () => {
  for (const name of ['r4', 'r10', 'r11', 'r12', 'r40', 'valid-CODE']) {
    const text = fs.readFileSync(path.join(FIXTURES, `${name}.json`), 'utf8');
    assert.ok(!/kipes|\/Users\/|\/home\/|agent-mailbox/i.test(text), name);
  }
});

// K1 to K3: the command line, its output and its exit codes.
t('report-check CLI: exit 0 with one ok line; exit 1 with one line per problem; warnings on standard error only', () => withTemp(dir => {
  const good = writeJson(dir, 'good.json', fixture('valid-CODE'));
  assert.deepEqual(cli(['--report', good, '--tag', TAG, '--role', ROLE]), { code: 0, stdout: 'report-check: no problems\n', stderr: '' });
  assert.deepEqual(cli(['--report', good, '--role', ROLE], { env: { ACODER_TAG: TAG } }), NO_TAG, 'ACODER_TAG alone is not a tag');
  const bad = writeJson(dir, 'bad.json', variant(report => { report.verdict = 'PASS'; report.coverage[0].evidence = 'F9'; delete report.run; }));
  const out = cli(['--report', bad, '--tag', TAG, '--role', ROLE]);
  assert.equal(out.code, 1, out.stderr);
  const printed = out.stdout.trimEnd().split('\n');
  assert.deepEqual(printed.map(line => line.split(': ').slice(0, 2).join(': ')), ['value_not_allowed: report.verdict', 'finding_ref_missing: report.coverage[0].evidence']);
  for (const line of printed) assert.match(line, /^[A-Za-z0-9_]+: report[^:]*: \S.*$/, line);
  assert.equal(out.stderr, 'warning: run_missing: run\n');
  const warned = writeJson(dir, 'warned.json', variant(report => { report.run.model = null; }));
  assert.deepEqual(cli(['--report', warned, '--tag', TAG, '--role', ROLE]), { code: 0, stdout: 'report-check: no problems\n', stderr: 'warning: run_missing: run.model\n' }, 'a warning never changes the exit code');
  const notJson = writeJson(dir, 'not.json', '{"session"');
  const parsed = cli(['--report', notJson, '--tag', TAG, '--role', ROLE]);
  assert.equal(parsed.code, 1);
  assert.match(parsed.stdout, /^not_json: report: \S.*\n$/);
  assert.deepEqual(cli(['--report', good, '--tag', 'another-R-CODE-r1', '--role', ROLE]).code, 1, '--tag wins over the report');
  assert.equal(cli(['--report', good, '--tag', 'another-R-CODE-r1', '--role', ROLE], { env: { ACODER_TAG: TAG } }).code, 1, '--tag wins over ACODER_TAG');
}));

t('report-check CLI: usage errors exit 2 (no --report, unknown or repeated argument, unreadable file, no tag, role without a usable block)', () => withTemp(dir => {
  const good = writeJson(dir, 'good.json', fixture('valid-CODE'));
  const noBlock = writeJson(dir, 'role-none.md', 'a role text\n');
  const badBlock = writeJson(dir, 'role-bad.md', 'report-<tag>.json: ONE valid JSON object\n```json\n{ not json\n```\n');
  const cases = [
    [['--tag', TAG, '--role', ROLE], {}], [['--report', good, '--role', ROLE], {}], [['--report', path.join(dir, 'absent.json'), '--tag', TAG, '--role', ROLE], {}],
    [['--report', dir, '--tag', TAG, '--role', ROLE], {}], [['--report', good, '--tag', TAG, '--role', noBlock], {}], [['--report', good, '--tag', TAG, '--role', badBlock], {}],
    [['--report', good, '--tag', TAG, '--role', path.join(dir, 'absent.md')], {}], [['--report', good, '--tag', TAG, '--role', ROLE, '--fill'], {}],
    [['--report', good, '--report', good, '--tag', TAG, '--role', ROLE], {}], [['--report'], { ACODER_TAG: TAG }], [['--report', good, '--tag', '', '--role', ROLE], {}],
  ];
  for (const [args, env] of cases) {
    const out = cli(args, { env });
    assert.equal(out.code, 2, `${args.join(' ')}: ${out.stdout}${out.stderr}`);
    assert.equal(out.stdout, '', 'a usage error prints no problem line');
    assert.notEqual(out.stderr, '', 'and says why on standard error');
  }
}));

t('report-check CLI (A14): without --role the template is the reviewer role beside the checker in a checkout', () => withTemp(dir => {
  const root = path.join(dir, 'checkout');
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(root, 'skills', 'acoder-reviewer', 'references'), { recursive: true });
  const copy = path.join(root, 'scripts', 'report-check.mjs');
  fs.copyFileSync(CHECKER, copy);
  const good = writeJson(dir, 'good.json', fixture('valid-CODE'));
  assert.equal(cli(['--report', good, '--tag', TAG], { checker: copy }).code, 2, 'no role text beside the checker');
  fs.copyFileSync(ROLE, path.join(root, 'skills', 'acoder-reviewer', 'references', 'role.md'));
  assert.deepEqual(cli(['--report', good, '--tag', TAG], { checker: copy }), { code: 0, stdout: 'report-check: no problems\n', stderr: '' });
  const bad = writeJson(dir, 'bad.json', variant(report => { report.verdict = 'PASS'; }));
  assert.equal(cli(['--report', bad, '--tag', TAG], { checker: copy }).code, 1);
}));

t('report-check CLI (S2-C4): without --tag the call is a usage error and the report is left unchanged', () => withTemp(dir => {
  const good = writeJson(dir, 'good.json', fixture('valid-CODE'));
  const before = fs.readFileSync(good);
  assert.deepEqual(cli(['--report', good]), NO_TAG);
  assert.deepEqual(cli(['--report', good, '--role', ROLE]), NO_TAG);
  assert.ok(fs.readFileSync(good).equals(before), 'the report is unchanged');
}));

t('report-check (S2-C4): the role default is the checkout\'s reviewer role text, also where the old container copy would be present', () => withTempAsync(async dir => {
  const good = writeJson(dir, 'good.json', fixture('valid-CODE'));
  const bad = writeJson(dir, 'bad.json', variant(report => { report.verdict = 'PASS'; }));
  const original = fs.existsSync;
  fs.existsSync = file => file === '/acoder/skill/references/role.md' || original(file);
  let accepted;
  let refused;
  try {
    accepted = await inProcess(['--report', good, '--tag', TAG]);
    refused = await inProcess(['--report', bad, '--tag', TAG]);
  } finally { fs.existsSync = original; }
  assert.deepEqual(accepted, { code: 0, stdout: 'report-check: no problems\n', stderr: '' });
  assert.equal(refused.code, 1, refused.stderr);
  assert.match(refused.stdout, /^value_not_allowed: report\.verdict: /);
}));

t('report-check CLI (S2-C4): --role gives the template in place of the checkout\'s role text', () => withTemp(dir => {
  const good = writeJson(dir, 'good.json', fixture('valid-CODE'));
  const role = writeJson(dir, 'role-other.md', 'report-<tag>.json: ONE valid JSON object\n```json\n{ "only_in_this_role": "" }\n```\n');
  const out = cli(['--report', good, '--tag', TAG, '--role', role]);
  assert.equal(out.code, 1, out.stderr);
  assert.match(out.stdout, /^key_missing: report\.only_in_this_role: [^\n]+\n$/);
}));

t('report-check: the checker imports only node built-ins, so it runs alone', () => {
  const source = fs.readFileSync(CHECKER, 'utf8');
  const imports = [...source.matchAll(/^\s*import\s[^'"]*['"]([^'"]+)['"]/gm)].map(match => match[1]);
  assert.ok(imports.length > 0 && imports.every(name => name.startsWith('node:')), imports.join(', '));
});

// r19 F-1 (A5, A13): the R1 scan has no depth limit of its own: a deeply nested value under any key is scanned to the bottom, never ends the
// checker with an uncaught error, and the problems of a bad report are still printed, one named line each.
const DEEP = 50000;
const nestedArrays = (depth, bottom) => { let value = bottom; for (let level = 0; level < depth; level += 1) value = [value]; return value; };
const nestedObjects = (depth, bottom) => { let value = bottom; for (let level = 0; level < depth; level += 1) value = { a: value }; return value; };

t('report-check (r19 F-1): a deeply nested value is scanned without an uncaught error; a reference at the bottom is named with its full path', async () => {
  assert.deepEqual(await linesOf(variant(report => { report.notes = nestedArrays(DEEP, 'F1 at the bottom'); })), [], 'a known reference at any depth');
  assert.deepEqual(await linesOf(variant(report => { report.notes = nestedArrays(DEEP, 'F9 at the bottom'); })), [`finding_ref_missing: report.notes${'[0]'.repeat(DEEP)}`]);
  assert.deepEqual(await linesOf(variant(report => { report.notes = nestedObjects(DEEP, ['F9']); })), [`finding_ref_missing: report.notes${'.a'.repeat(DEEP)}[0]`]);
  const both = variant(report => { report.notes = { first: nestedArrays(DEEP, 'F8'), second: 'F7', third: [nestedObjects(3, 'F6')] }; });
  assert.deepEqual(await linesOf(both), [`finding_ref_missing: report.notes.first${'[0]'.repeat(DEEP)}`, 'finding_ref_missing: report.notes.second', 'finding_ref_missing: report.notes.third[0].a.a.a'], 'depth first, in key and index order');
});

t('report-check CLI (r19 F-1): a deep report is accepted with exit 0, and a deep bad report prints its named problems with exit 1 and no stack trace', () => withTemp(dir => {
  const deep = text => `${JSON.stringify(fixture('valid-CODE')).replace(/}$/, `,"notes":${'['.repeat(DEEP)}${JSON.stringify(text)}${']'.repeat(DEEP)}}`)}\n`;
  assert.deepEqual(cli(['--report', writeJson(dir, 'deep.json', deep('F1')), '--tag', TAG, '--role', ROLE]), { code: 0, stdout: 'report-check: no problems\n', stderr: '' });
  const bad = writeJson(dir, 'deep-bad.json', deep('F9').replace('"verdict":"NOT_READY"', '"verdict":"PASS"'));
  const out = cli(['--report', bad, '--tag', TAG, '--role', ROLE]);
  assert.equal(out.stderr, '', 'no stack trace and no warning');
  assert.equal(out.code, 1);
  assert.deepEqual(out.stdout.trimEnd().split('\n').map(line => line.split(': ')[0]), ['value_not_allowed', 'finding_ref_missing']);
}));

// r19 F-2 (spec 1.2, A13): one problem is one line. A key outside [A-Za-z0-9_]+ is printed as JSON.stringify(key) in brackets, so a key
// cannot add a line or forge a problem line; the names of the template's keys are printed as before.
t('report-check (r19 F-2): a key outside [A-Za-z0-9_]+ is quoted in brackets in the path; other keys keep the dotted form', async () => {
  const forged = 'x\nnot_json: report: the file does not parse as JSON';
  assert.deepEqual(await linesOf(variant(report => { report[forged] = 'see F-9'; })), [`finding_ref_missing: report[${JSON.stringify(forged)}]`]);
  const cases = [
    [{ 'a.b': 'F9' }, 'report.notes["a.b"]'], [{ 'we ird': ['F9'] }, 'report.notes["we ird"][0]'], [{ 'F-1': 'F9' }, 'report.notes["F-1"]'],
    [{ '': 'F9' }, 'report.notes[""]'], [{ 'a"b': 'F9' }, 'report.notes["a\\"b"]'], [{ ok_Key9: { 'x]': 'F9' } }, 'report.notes.ok_Key9["x]"]'],
    [{ 'a\u2028b\u2029c\u0085d\re': 'F9' }, 'report.notes["a\\u2028b\\u2029c\\u0085d\\re"]'],
  ];
  for (const [notes, at] of cases) assert.deepEqual(await linesOf(variant(report => { report.notes = notes; })), [`finding_ref_missing: ${at}`], at);
});

t('report-check CLI (r19 F-2): a key holding a line break prints exactly one problem line and forges none', () => withTemp(dir => {
  const report = fixture('valid-CODE');
  report['x\nnot_json: report: the file does not parse as JSON'] = 'see F-9';
  report.notes = { 'line\u2028sep': 'F8' };
  const out = cli(['--report', writeJson(dir, 'keys.json', report), '--tag', TAG, '--role', ROLE]);
  assert.equal(out.code, 1, out.stderr);
  const printed = out.stdout.split('\n');
  assert.equal(printed.pop(), '', 'the output ends with a line break');
  assert.equal(printed.length, 2, out.stdout);
  for (const line of printed) assert.match(line, /^finding_ref_missing: report[^\n\u0085\u2028\u2029]*: F-?[89] is not the id of a finding$/u, line);
}));

// r19 F-3 (brief statement 5): a report that is not a regular file (a symbolic link, a directory) is a usage error (exit 2, the file
// unchanged); one over the report bound is one named problem `too_large` (exit 1). At the bound itself the file is read.
t('report-check (r19 F-3): the checker\'s report bound is 16 MiB', async () => {
  const { REPORT_MAX_BYTES } = await load();
  assert.equal(REPORT_MAX_BYTES, 16777216);
});

t('report-check CLI (r19 F-3): a symbolic link or other non-regular report is a usage error; the target is left unchanged', () => withTemp(dir => {
  const target = writeJson(dir, 'target.json', fixture('valid-CODE'));
  const before = fs.readFileSync(target);
  const link = path.join(dir, 'link.json');
  fs.symlinkSync(target, link);
  const toDir = path.join(dir, 'link-dir.json');
  fs.symlinkSync(dir, toDir);
  for (const file of [link, toDir, dir]) {
    const out = cli(['--report', file, '--tag', TAG, '--role', ROLE]);
    assert.equal(out.code, 2, `${file}: ${out.stdout}${out.stderr}`);
    assert.equal(out.stdout, '', 'a usage error prints no problem line');
    assert.equal(out.stderr.split('\n').filter(Boolean).length, 2, 'one message and the usage line');
    assert.match(out.stderr, /^report-check: the report .* is not a regular file/);
  }
  assert.ok(fs.readFileSync(target).equals(before), 'the target is unchanged');
  assert.ok(fs.lstatSync(link).isSymbolicLink(), 'the link is unchanged');
}));

t('report-check CLI (r19 F-3): a report of exactly the bound is checked; one byte more is the single problem too_large', async () => {
  const bound = 16777216;
  const padded = bytes => { const empty = JSON.stringify({ ...fixture('valid-CODE'), isolation_note: '' }); return JSON.stringify({ ...fixture('valid-CODE'), isolation_note: 'x'.repeat(bytes - empty.length) }); };
  withTemp(dir => {
    const at = writeJson(dir, 'at.json', padded(bound));
    const over = writeJson(dir, 'over.json', padded(bound + 1));
    assert.deepEqual([fs.statSync(at).size, fs.statSync(over).size], [bound, bound + 1]);
    assert.deepEqual(cli(['--report', at, '--tag', TAG, '--role', ROLE]), { code: 0, stdout: 'report-check: no problems\n', stderr: '' });
    const before = fs.readFileSync(over);
    const out = cli(['--report', over, '--tag', TAG, '--role', ROLE]);
    assert.equal(out.code, 1, out.stderr);
    assert.match(out.stdout, /^too_large: report: [^\n]+\n$/);
    assert.equal(out.stderr, '');
    assert.ok(fs.readFileSync(over).equals(before), 'the report is never written');
  });
}, 120000);

// r19 F-5 (A4, A5, A14, A15, spec 1.2; the reviewer's proposed cases): the closed rows the earlier cases did not pin.
// A4: the null table is closed. Every path of the template is tried with null; exactly the nine paths of A4 are accepted.
t('report-check (r19 F-5, A4): the null table is closed: null at every other template path is null_not_allowed', async () => {
  const { reportTemplate } = await load();
  const allowed = new Set(['validator.command', 'validator.exit_code', 'validator.output', 'findings[0].line', 'findings[0].reproduction',
    'findings[0].reproduction_output', 'findings[0].base_commit_result', 'findings[0].proposed_test', 'findings[0].proposed_fix']);
  const paths = [];
  const collect = (node, at) => {
    if (Array.isArray(node)) { if (node.length > 0) collect(node[0], `${at}[0]`); return; }
    if (node === null || typeof node !== 'object') return;
    for (const [key, value] of Object.entries(node)) {
      if (at === '' && (key === 'session' || key === 'run')) continue;
      const next = at === '' ? key : `${at}.${key}`;
      paths.push(next);
      collect(value, next);
    }
  };
  collect(reportTemplate(roleText), '');
  const setNull = (report, dotted) => {
    const steps = dotted.split(/\.|\[0\]/).filter(Boolean);
    let node = report;
    for (const [index, step] of steps.entries()) {
      if (Array.isArray(node)) node = node[0];
      if (node === undefined || node === null) return false;
      if (index === steps.length - 1) { node[step] = null; return true; }
      node = node[step];
    }
    return false;
  };
  let tried = 0;
  for (const at of paths) {
    const report = variant(changed => { changed.measurements = [{ metric: 'm', method: 'x', base: 1, after: 1, runs: 3, spread: 's', within_noise: false }]; changed.findings[0].confidence = 'source_supported'; });
    if (!setNull(report, at)) continue;
    tried += 1;
    const got = (await check(report)).problems.filter(problem => problem.rule === 'null_not_allowed').map(problem => problem.path);
    if (allowed.has(at)) assert.deepEqual(got, [], `${at} may be null`);
    else assert.deepEqual(got, [`report.${at}`], `${at} must not be null`);
  }
  assert.ok(tried > 60 && [...allowed].every(at => paths.includes(at)), `every template path was tried (${tried} of ${paths.length})`);
});

// Spec 1.2: every reviewed_exports[].sha is checked, not only the first.
t('report-check (r19 F-5): sha_form names the second export too', async () => {
  const report = variant(changed => { changed.reviewed_exports.push({ ...changed.reviewed_exports[0], sha: 'abc' }); });
  assert.deepEqual(await linesOf(report), ['sha_form: report.reviewed_exports[1].sha']);
});

// A5: only the TOP-LEVEL key `findings` is left out of the R1 scan, and the underscore belongs to a piece.
t('report-check (r19 F-5, A5): a key named findings below the top level is scanned; an underscore does not split a piece', async () => {
  assert.deepEqual(await linesOf(variant(report => { report.notes = { findings: ['F9 again'] }; })), ['finding_ref_missing: report.notes.findings[0]']);
  assert.deepEqual(await linesOf(variant(report => { report.coverage[0].evidence = 'kept run_F9 and F9_old'; })), []);
});

// A14: the tag pattern is anchored at its end; a rework-style suffix names no mode.
t('report-check (r19 F-5, A14): a tag with text after -r<N> gives mode_unknown', async () => {
  const tag = `${TAG}-w1`;
  assert.deepEqual(names(await check(variant(report => { report.session = tag; }), tag)), ['mode_unknown']);
});

// r19 F-1: the template walk has no depth limit of its own either (a `--role` template may nest deeply).
t('report-check (r19 F-1): a deeply nested template is walked without an uncaught error', async () => {
  const { checkReport } = await load();
  const template = { session: '<tag>', mode: '...', notes: nestedObjects(DEEP, 'a|b') };
  const report = { session: TAG, mode: 'CODE', notes: nestedObjects(DEEP, 'c'), run: {} };
  assert.deepEqual(lines(checkReport(report, { tag: TAG, template })), [`value_not_allowed: report.notes${'.a'.repeat(DEEP)}`]);
});

// r22 F4 (A3, A5, D-34, D-39): `run` gives warnings only, so the finding-reference scan leaves it out as it leaves out `findings`; a
// reference-shaped token anywhere else outside `findings` is still a missing finding.
t('report-check CLI (r22 F4, D-39): a run object holding reference-shaped strings exits 0 with the run warnings only', () => withTemp(dir => {
  const args = file => ['--report', file, '--tag', TAG, '--role', ROLE];
  const partial = variant(report => { report.run = { session_id: 'F-12 as the host names it', model: 'F9' }; });
  assert.deepEqual(cli(args(writeJson(dir, 'partial.json', partial))), {
    code: 0, stdout: 'report-check: no problems\n',
    stderr: 'warning: run_missing: run.harness\nwarning: run_missing: run.effort\nwarning: run_missing: run.started_at\nwarning: run_missing: run.finished_at\n',
  });
  const scalar = variant(report => { report.run = 'F9'; });
  assert.deepEqual(cli(args(writeJson(dir, 'scalar.json', scalar))), { code: 0, stdout: 'report-check: no problems\n', stderr: 'warning: run_missing: run\n' });
  const nested = variant(report => { report.run.model = ['F9', { deep: 'F-3' }]; });
  const out = cli(args(writeJson(dir, 'nested.json', nested)));
  assert.equal(out.code, 0, out.stdout);
  assert.match(out.stderr, /^warning: run_missing: run\.model\n$/, 'a model that is not a string is a warning, as before');
}));

t('report-check CLI (r22 F4, D-39): a reference-shaped token outside findings and run is still rejected, with run holding one too', () => withTemp(dir => {
  const report = variant(changed => { changed.run.model = 'F9'; changed.coverage[0].evidence = 'F9 found'; changed.not_checked = ['F4 not rerun']; });
  const out = cli(['--report', writeJson(dir, 'outside.json', report), '--tag', TAG, '--role', ROLE]);
  assert.equal(out.code, 1, out.stderr);
  assert.deepEqual(out.stdout.trimEnd().split('\n').map(line => line.split(': ').slice(0, 2).join(': ')), ['finding_ref_missing: report.coverage[0].evidence', 'finding_ref_missing: report.not_checked[0]']);
  assert.equal(out.stderr, '', 'a valid run has no warning');
}));

// r22 F5 (r19 F-3): how the checker reads the report: lstat, a no-follow open, fstat of
// the opened descriptor (a regular file), and at most the bound plus one byte through the descriptor. A file that is swapped or that grows
// after the pathname check is still refused. `io` and `maxBytes` of main are test seams.
async function inProcess(args, options = {}) {
  const { main } = await load();
  let stdout = '';
  let stderr = '';
  const code = main(args, { stdout: { write: text => { stdout += text; } }, stderr: { write: text => { stderr += text; } }, ...options });
  return { code, stdout, stderr };
}

t('report-check (r22 F5): a report swapped for a symbolic link after the pathname check is not read; exit 2, as for a link found by the check', () => withTempAsync(async dir => {
  const file = writeJson(dir, 'report.json', fixture('valid-CODE'));
  const other = writeJson(dir, 'other.json', fixture('valid-CODE'));
  const original = fs.lstatSync;
  let swapped = 0;
  fs.lstatSync = (...args) => {
    const info = original(...args);
    if (args[0] === file && swapped === 0) { swapped += 1; fs.rmSync(file); fs.symlinkSync(other, file); }
    return info;
  };
  let out;
  try { out = await inProcess(['--report', file, '--tag', TAG, '--role', ROLE]); } finally { fs.lstatSync = original; }
  assert.equal(swapped, 1, 'the swap happened after the pathname check');
  assert.equal(out.code, 2, `${out.stdout}${out.stderr}`);
  assert.equal(out.stdout, '', 'a usage error prints no problem line');
  assert.match(out.stderr, /^report-check: the report .* is not a regular file/);
  assert.ok(fs.lstatSync(file).isSymbolicLink(), 'the link is unchanged');
}));

t('report-check (r22 F5): the byte bound is enforced on what is read through the opened descriptor, not on the pathname check alone', () => withTempAsync(async dir => {
  const file = writeJson(dir, 'report.json', fixture('valid-CODE'));
  const size = fs.statSync(file).size;
  const stable = await inProcess(['--report', file, '--tag', TAG, '--role', ROLE], { maxBytes: size });
  assert.deepEqual(stable, { code: 0, stdout: 'report-check: no problems\n', stderr: '' }, 'exactly the bound is read');
  const over = await inProcess(['--report', file, '--tag', TAG, '--role', ROLE], { maxBytes: size - 1 });
  assert.equal(over.code, 1, over.stderr);
  assert.match(over.stdout, new RegExp(`^too_large: report: the file has ${size} bytes; the report bound is ${size - 1} bytes `));
  assert.equal(over.stderr, '');
}));

t('report-check (r22 F5): a file that has grown since the descriptor was examined is refused as too_large, and no read asks for more than the bound plus one', () => withTempAsync(async dir => {
  const file = writeJson(dir, 'report.json', fixture('valid-CODE'));
  const size = fs.statSync(file).size;
  const requested = [];
  const io = {
    ...fs,
    fstatSync: fd => { const info = fs.fstatSync(fd); return Object.create(info, { size: { value: size - 5 } }); },
    readSync: (fd, buffer, offset, length, position) => { requested.push(length); return fs.readSync(fd, buffer, offset, length, position); },
  };
  const out = await inProcess(['--report', file, '--tag', TAG, '--role', ROLE], { io, maxBytes: 16777216 });
  assert.ok(requested.length > 0, 'the report is read through the opened descriptor');
  assert.ok(requested.every(length => length <= 16777217), `no read asks for more than the bound plus one: ${requested}`);
  assert.equal(out.code, 1, `${out.stdout}${out.stderr}`);
  assert.match(out.stdout, /^too_large: report: the file has \d+ bytes; the report bound is 16777216 bytes and a larger report counts as not parsing\n$/);
}));

t('report-check (r22 F5): a report swapped for a directory after the pathname check is a usage error naming a non-regular file', () => withTempAsync(async dir => {
  const file = writeJson(dir, 'report.json', fixture('valid-CODE'));
  const original = fs.lstatSync;
  let swapped = 0;
  fs.lstatSync = (...args) => {
    const info = original(...args);
    if (args[0] === file && swapped === 0) { swapped += 1; fs.rmSync(file); fs.mkdirSync(file); }
    return info;
  };
  let out;
  try { out = await inProcess(['--report', file, '--tag', TAG, '--role', ROLE]); } finally { fs.lstatSync = original; }
  assert.equal(swapped, 1, 'the swap happened after the pathname check');
  assert.equal(out.code, 2, `${out.stdout}${out.stderr}`);
  assert.equal(out.stdout, '');
  assert.match(out.stderr, /^report-check: the report .* is not a regular file/);
}));

t('report-check (r22 F5): a report over the bound is not read at all', () => withTempAsync(async dir => {
  const file = writeJson(dir, 'report.json', fixture('valid-CODE'));
  const size = fs.statSync(file).size;
  const requested = [];
  const io = { ...fs, readSync: (...args) => { requested.push(args[4]); return fs.readSync(...args); } };
  const out = await inProcess(['--report', file, '--tag', TAG, '--role', ROLE], { io, maxBytes: size - 1 });
  assert.equal(out.code, 1, `${out.stdout}${out.stderr}`);
  assert.match(out.stdout, /^too_large: report: /);
  assert.deepEqual(requested, [], 'no byte of an over-bound report is read');
}));

// r22 F6 (A13, D-33): an argument is a flag only when it is one of the three own names; an inherited property name is an unknown argument.
t('report-check CLI (r22 F6): an inherited property name as an argument is an unknown argument, exit 2', () => withTemp(dir => {
  const file = writeJson(dir, 'report.json', fixture('valid-CODE'));
  const good = ['--report', file, '--tag', TAG, '--role', ROLE];
  assert.deepEqual(cli(good), { code: 0, stdout: 'report-check: no problems\n', stderr: '' });
  for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf']) {
    for (const args of [[name, 'x', ...good], [...good, name, 'x']]) {
      const out = cli(args);
      assert.equal(out.code, 2, `${name}: ${out.stdout}${out.stderr}`);
      assert.equal(out.stdout, '', 'a usage error prints no problem line and no success line');
      assert.match(out.stderr, new RegExp(`^report-check: unknown argument ${JSON.stringify(name)}\\n`));
    }
  }
}));
