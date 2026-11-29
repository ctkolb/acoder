// The reviewer report checker (statement 5, #28; D-30 to D-36): `node report-check.mjs --report <file> [--tag <tag>] [--role <file>]`.
// It only verifies; it never writes the report. The template is the JSON block of the reviewer role text (`--role`, else the skill copy in
// the container at /acoder/skill/references/role.md, else the reviewer role of the checkout this file is in). The tag is `--tag`, else
// ACODER_TAG. Exit codes: 0 no problem, 1 at least one problem (one line each on standard output: `<rule>: <json path>: <message>`),
// 2 usage error. Warnings (`run`) go to standard error and never change the exit code. Only node built-ins are imported: this file ships
// alone in the container payload (/acoder/container/report-check.mjs). The report is read as the launcher reads it (r19 F-3, r22 F5): lstat,
// a no-follow open, fstat of the opened descriptor and a read of at most the bound plus one byte through it. A report that is not a regular
// file (a symbolic link, a directory) is a usage error, and one over the launcher's report bound is the problem too_large.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BLOCK = /report-<tag>\.json: ONE valid JSON object[\s\S]*?```json\n([\s\S]*?)\n```/;
const VALUE_LIST = /^[^|\s]+(\|[^|\s]+)+$/;
const TAG_MODE = /^.+-R-(SPEC|CODE|AUDIT|CONFIRM_FIX|DIGEST)-r[0-9]+$/;
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const REFERENCE = /^F-?[0-9]+$/;
// A4 (D-31): the only places where null is allowed; `run` is outside the walk (A3).
const NULLABLE = new Set([
  'validator.command', 'validator.exit_code', 'validator.output',
  'findings[].line', 'findings[].reproduction', 'findings[].reproduction_output', 'findings[].base_commit_result', 'findings[].proposed_test', 'findings[].proposed_fix',
]);
// Top-level keys the walk skips: `session` has its own identity rule, `run` gives warnings only.
const NOT_WALKED = new Set(['session', 'run']);
const RUN_FIELDS = ['harness', 'session_id', 'model', 'effort', 'started_at', 'finished_at'];
const STATUS_OPEN_MODES = new Set(['CODE', 'AUDIT', 'SPEC']);
const ROLE_IN_CONTAINER = '/acoder/skill/references/role.md';
const USAGE = 'usage: node report-check.mjs --report <file> [--tag <tag>] [--role <file>]';
// The launcher's report bound (SCAN_BOUNDS.reportMaxBytes of launcher/lib/redact.mjs, A8.6): a JSON report of more bytes is recorded as not
// parsing (report_invalid). This file cannot import it (it ships alone); the test report-check.test.mjs keeps the two values equal.
export const REPORT_MAX_BYTES = 16777216;
// r19 F-2: a key of the template's form is printed dotted; any other key as its JSON string in brackets, so a key never adds a line. The
// line separators that JSON.stringify leaves as they are (U+0085, U+2028, U+2029) are escaped too.
const PLAIN_KEY = /^[A-Za-z0-9_]+$/;
const quote = text => JSON.stringify(text).replace(/[\u0085\u2028\u2029]/g, character => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
const keyPath = (at, key) => (PLAIN_KEY.test(key) ? `${at}.${key}` : `${at}[${quote(key)}]`);

const kind = value => (value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value);
const isObject = value => kind(value) === 'object';
const nonEmptyArray = value => Array.isArray(value) && value.length > 0;
const problem = (rule, at, message) => ({ rule, path: at, message });

// A12: a template string names its allowed values when it is pieces without white space joined by `|`.
export const isValueList = value => typeof value === 'string' && VALUE_LIST.test(value);

// K7: the template is the parsed JSON block of the role text's REPORT section.
export function reportTemplate(roleText) {
  const block = BLOCK.exec(roleText);
  if (block === null) throw new Error('the role text has no JSON report block');
  let template;
  try { template = JSON.parse(block[1]); } catch { throw new Error('the JSON report block of the role text does not parse'); }
  if (!isObject(template)) throw new Error('the JSON report block is not an object');
  return template;
}

// W1 to W4: every key of the template at every depth, each array item against the template's first item (an empty template array leaves its
// items open, but never null). `shape` is the path without indexes, for the null table. Depth first with an explicit stack (r19 F-1), so no
// depth of the template ends the checker; a step is a value to walk or a problem found while its parent was walked, kept in order.
function walk(report, rootTemplate, problems) {
  const stack = [{ value: report, template: rootTemplate, at: 'report', shape: '' }];
  while (stack.length > 0) {
    const step = stack.pop();
    if (step.problem !== undefined) { problems.push(step.problem); continue; }
    const { value, template, at, shape } = step;
    if (value === null) {
      if (!NULLABLE.has(shape)) problems.push(problem('null_not_allowed', at, 'null is not allowed here'));
      continue;
    }
    const want = kind(template);
    if (kind(value) !== want || (want === 'number' && !Number.isFinite(value))) {
      problems.push(problem('type_mismatch', at, `expected ${want}, got ${kind(value)}`));
      continue;
    }
    const next = [];
    if (want === 'string') {
      if (isValueList(template) && !template.split('|').includes(value)) problems.push(problem('value_not_allowed', at, `${quote(value)} is not one of ${template.split('|').join(', ')}`));
    } else if (want === 'array') {
      value.forEach((item, index) => {
        if (template.length > 0) next.push({ value: item, template: template[0], at: `${at}[${index}]`, shape: `${shape}[]` });
        else if (item === null) next.push({ problem: problem('null_not_allowed', `${at}[${index}]`, 'an item is never null') });
      });
    } else if (want === 'object') {
      for (const key of Object.keys(template)) {
        if (shape === '' && NOT_WALKED.has(key)) continue;
        const keyShape = shape === '' ? key : `${shape}.${key}`;
        if (!Object.hasOwn(value, key)) next.push({ problem: problem('key_missing', keyPath(at, key), 'is missing') });
        else next.push({ value: value[key], template: template[key], at: keyPath(at, key), shape: keyShape });
      }
    }
    for (let index = next.length - 1; index >= 0; index -= 1) stack.push(next[index]);
  }
}

// S1: the form of the SHAs; null is the null table's, another kind the walk's.
function shaForm(report, problems) {
  const check = (value, at) => { if (typeof value === 'string' && !SHA.test(value)) problems.push(problem('sha_form', at, 'must be 40 or 64 lower-case hex characters')); };
  check(report.reviewed_commit, 'report.reviewed_commit');
  if (Array.isArray(report.reviewed_exports)) report.reviewed_exports.forEach((entry, index) => { if (isObject(entry)) check(entry.sha, `report.reviewed_exports[${index}].sha`); });
}

const findingsOf = report => (Array.isArray(report.findings) ? report.findings.map((finding, index) => [finding, index]).filter(([finding]) => isObject(finding)) : []);

// R1 (A5): every string value outside the top-level `findings` and `run`, at any depth (keys excluded), split on characters outside
// [A-Za-z0-9_-]; each piece of the form F<n> or F-<n> must be the id of a finding. `run` is left out (r22 F4, D-39): it gives warnings only
// (A3, D-34), so a host string in it never fails a report. Depth first in key and index order, with an explicit stack (r19 F-1): no
// nesting depth ends the checker.
function references(report, problems) {
  const ids = new Set(findingsOf(report).map(([finding]) => finding.id).filter(id => typeof id === 'string'));
  const stack = [];
  const pushChildren = entries => { for (let index = entries.length - 1; index >= 0; index -= 1) stack.push(entries[index]); };
  pushChildren(Object.entries(report).filter(([key]) => key !== 'findings' && key !== 'run').map(([key, value]) => [value, keyPath('report', key)]));
  while (stack.length > 0) {
    const [value, at] = stack.pop();
    if (typeof value === 'string') {
      for (const piece of value.split(/[^A-Za-z0-9_-]/)) if (REFERENCE.test(piece) && !ids.has(piece)) problems.push(problem('finding_ref_missing', at, `${piece} is not the id of a finding`));
    } else if (Array.isArray(value)) pushChildren(value.map((item, index) => [item, `${at}[${index}]`]));
    else if (isObject(value)) pushChildren(Object.entries(value).map(([key, item]) => [item, keyPath(at, key)]));
  }
}

// R3's condition C4: commands with their exit codes, the language and the number of tests.
function commandsHold({ commands, versions }) {
  return nonEmptyArray(commands) && commands.every(entry => isObject(entry) && typeof entry.command === 'string' && Number.isInteger(entry.exit_code))
    && isObject(versions) && typeof versions.language === 'string' && versions.language.trim() !== '' && Number.isInteger(versions.tests_run) && versions.tests_run >= 0;
}

// R2, R3, E2, E3, E6 (A1, A2, A9, A10): the labels that the other sections decide; verified, never filled.
function evidence(report, problems) {
  const labels = report.evidence_minimums;
  if (!isObject(labels)) return;
  const at = label => `report.evidence_minimums.${label}`;
  const reproduced = findingsOf(report).filter(([finding]) => finding.confidence === 'reproduced');
  const reproductionNull = rule => {
    for (const [finding, index] of reproduced) {
      if (finding.reproduction === null || finding.reproduction === undefined) problems.push(problem(rule, `report.findings[${index}].reproduction`, 'a reproduced finding needs its reproduction'));
    }
  };
  if (labels.E1 === 'met' && !nonEmptyArray(report.corpora)) problems.push(problem('E1_met_without_corpora', at('E1'), 'E1 met needs a corpus in corpora'));
  if (labels.E2 === 'met' && !nonEmptyArray(report.mutations) && !nonEmptyArray(report.builder_mutants)) problems.push(problem('E2_met_without_mutants', at('E2'), 'E2 met needs mutations or builder_mutants'));
  if (labels.E3 === 'met') reproductionNull('E3_met_reproduction_null');
  const held = commandsHold(report);
  if (labels.E4 === 'not_required') problems.push(problem('E4_not_required', at('E4'), 'E4 applies to every report'));
  else if (labels.E4 === 'met' && !held) problems.push(problem('E4_met_without_commands', at('E4'), 'E4 met needs commands with integer exit codes, versions.language and an integer versions.tests_run'));
  else if (labels.E4 === 'not_met' && held) problems.push(problem('E4_not_met_with_commands', at('E4'), 'the commands and versions meet E4'));
  if (labels.E6 === 'met') {
    if (!nonEmptyArray(report.scripts)) problems.push(problem('E6_met_without_scripts', at('E6'), 'E6 met needs scripts'));
    reproductionNull('E6_met_reproduction_null');
  } else if (labels.E6 === 'not_required' && reproduced.some(([finding]) => finding.type === 'defect')) {
    problems.push(problem('E6_not_required_with_reproduced_defect', at('E6'), 'a reproduced defect needs its reproduction (E6)'));
  }
}

// R4 to R7: the rules that depend on the tag's mode.
function modeRules(report, mode, problems) {
  const findings = findingsOf(report);
  if (mode === 'AUDIT' && report.verdict === 'READY' && findings.some(([finding]) => finding.type === 'defect' && finding.confidence === 'reproduced')) {
    problems.push(problem('audit_ready_with_reproduced_defect', 'report.verdict', 'READY in AUDIT means no defect was found'));
  }
  if (STATUS_OPEN_MODES.has(mode)) {
    for (const [finding, index] of findings) if (finding.status !== 'open') problems.push(problem('finding_status_not_open', `report.findings[${index}].status`, `is "open" in ${mode}`));
  }
  if (mode === 'CODE') {
    for (const [finding, index] of findings) if (finding.confidence === 'suspected') problems.push(problem('suspected_outside_audit_spec', `report.findings[${index}].confidence`, 'only AUDIT and SPEC may use "suspected"'));
  }
  if (mode === 'DIGEST' && report.verdict !== 'READY' && report.verdict !== 'NOT_READY') problems.push(problem('digest_verdict', 'report.verdict', 'DIGEST uses READY or NOT_READY'));
}

// K6 (A3): `run` gives warnings only.
function runWarnings(report, warnings) {
  if (!isObject(report.run)) { warnings.push('warning: run_missing: run'); return; }
  for (const field of RUN_FIELDS) if (typeof report.run[field] !== 'string' || report.run[field].trim() === '') warnings.push(`warning: run_missing: run.${field}`);
}

// K5: parse, identity, mode, walk, SHA, R1, E1, E2, E3, E4, E6, R4 to R7, in that order. report is the parsed JSON value.
export function checkReport(report, { tag, template }) {
  const problems = [];
  const warnings = [];
  if (!isObject(report)) return { problems: [problem('not_object', 'report', 'the report is not one JSON object')], warnings };
  if (report.session !== tag) problems.push(problem('session_mismatch', 'report.session', 'must be the ticket tag'));
  const mode = TAG_MODE.exec(tag)?.[1] ?? null;
  if (mode === null) problems.push(problem('mode_unknown', 'report', 'the tag names no review mode; the mode rules are skipped'));
  else if (report.mode !== mode) problems.push(problem('mode_mismatch', 'report.mode', `must be ${mode}, the mode of the tag`));
  walk(report, template, problems);
  shaForm(report, problems);
  references(report, problems);
  evidence(report, problems);
  if (mode !== null) modeRules(report, mode, problems);
  runWarnings(report, warnings);
  return { problems, warnings };
}

export function checkText(text, options) {
  let report;
  try { report = JSON.parse(text); } catch { return { problems: [problem('not_json', 'report', 'the file does not parse as JSON')], warnings: [] }; }
  return checkReport(report, options);
}

class UsageError extends Error {}
const FLAGS = { '--report': 'report', '--tag': 'tag', '--role': 'role' };
const flagKey = name => (Object.hasOwn(FLAGS, name) ? FLAGS[name] : undefined); // r22 F6: an inherited name (constructor, __proto__) is no flag

function parseArguments(argv) {
  const values = {};
  for (let index = 0; index < argv.length; index += 2) {
    const key = flagKey(argv[index]);
    if (key === undefined) throw new UsageError(`unknown argument ${JSON.stringify(argv[index])}`);
    if (index + 1 >= argv.length) throw new UsageError(`${argv[index]} needs a value`);
    if (Object.hasOwn(values, key)) throw new UsageError(`${argv[index]} was given twice`);
    values[key] = argv[index + 1];
  }
  if (values.report === undefined) throw new UsageError('missing --report');
  return values;
}

function roleFile(given, here) {
  if (given !== undefined) return given;
  for (const candidate of [ROLE_IN_CONTAINER, path.resolve(here, '..', '..', 'skills', 'acoder-reviewer', 'references', 'role.md')]) if (fs.existsSync(candidate)) return candidate;
  throw new UsageError('no reviewer role text found; give --role');
}

const HERE = path.dirname(fileURLToPath(import.meta.url));

// r19 F-3, r22 F5: the report as the launcher reads it (reportFacts of launcher/lib/run.mjs): lstat, an open with no-follow, fstat of the
// opened descriptor (a regular file), then at most one byte more than the bound through that descriptor, so a file that grows or is swapped
// after the pathname check is still refused. Returns {text}, or {bytes} for a report over the bound (not read whole); a file that is not a
// regular file is a usage error. io and maxBytes are test seams (the file system functions used, the bound).
function readReport(file, { io = fs, maxBytes = REPORT_MAX_BYTES } = {}) {
  const unreadable = error => new UsageError(`the report ${file} cannot be read: ${error.code ?? error.message}`);
  const notRegular = () => new UsageError(`the report ${file} is not a regular file; the launcher records it as missing`);
  let info;
  try { info = io.lstatSync(file); } catch (error) { throw unreadable(error); }
  if (!info.isFile()) throw notRegular();
  let fd;
  try { fd = io.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK); } catch (error) { throw error.code === 'ELOOP' ? notRegular() : unreadable(error); }
  try {
    const opened = io.fstatSync(fd);
    if (!opened.isFile()) throw notRegular();
    if (opened.size > maxBytes) return { bytes: opened.size };
    // One byte more than the size: a file that grew since the fstat is still not read whole.
    const buffer = Buffer.alloc(opened.size + 1);
    let length = 0;
    for (let got = -1; got !== 0 && length < buffer.length;) {
      got = io.readSync(fd, buffer, length, buffer.length - length, null);
      length += got;
    }
    if (length > maxBytes || length > opened.size) return { bytes: Math.max(length, opened.size) };
    return { text: buffer.subarray(0, length).toString('utf8') };
  } catch (error) { throw error instanceof UsageError ? error : unreadable(error); } finally { io.closeSync(fd); }
}

export function main(argv, { env = process.env, stdout = process.stdout, stderr = process.stderr, here = HERE, io = fs, maxBytes = REPORT_MAX_BYTES } = {}) {
  let tag;
  let template;
  let read;
  try {
    const values = parseArguments(argv);
    tag = values.tag ?? env.ACODER_TAG;
    if (typeof tag !== 'string' || tag === '') throw new UsageError('no tag; give --tag or set ACODER_TAG');
    const role = roleFile(values.role, here);
    try { template = reportTemplate(fs.readFileSync(role, 'utf8')); } catch (error) { throw new UsageError(`the role text ${role} cannot be used: ${error.code ?? error.message}`); }
    read = readReport(values.report, { io, maxBytes });
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    stderr.write(`report-check: ${error.message}\n${USAGE}\n`);
    return 2;
  }
  const result = read.text === undefined
    ? { problems: [problem('too_large', 'report', `the file has ${read.bytes} bytes; the launcher reads at most ${maxBytes} and records a larger report as not parsing`)], warnings: [] }
    : checkText(read.text, { tag, template });
  for (const warning of result.warnings) stderr.write(`${warning}\n`);
  if (result.problems.length === 0) { stdout.write('report-check: no problems\n'); return 0; }
  for (const { rule, path: at, message } of result.problems) stdout.write(`${rule}: ${at}: ${message}\n`);
  return 1;
}

const entry = (() => { try { return process.argv[1] !== undefined && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } })();
if (entry) process.exitCode = main(process.argv.slice(2));
