// Tests of the usage-reading checker (skills/acoder-orchestrator/scripts/usage-reading.mjs), S7, item 8, #24 item 3.
// Every fixture is synthetic: made-up ids, no email address, no token or key, no path, no money. No test starts a `claude` or `codex` process.
// A problem is one line `<place>: <reason>`; a place is `$` for the whole file, `$.<key>` or `$.entries[<n>].<key>`.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkReading } from '../skills/acoder-orchestrator/scripts/usage-reading.mjs';
import { tempList } from './test-helpers/test-temp.mjs';

const HELPER = fileURLToPath(new URL('../skills/acoder-orchestrator/scripts/usage-reading.mjs', import.meta.url));
// #59 (v0.4.1): the source `owner-pasted` is gone. The entry that stood first in the base file is now a second process-reported entry (a claude one),
// so the indexes of the entries (0, 1, 2) and the places the tests name stay the same. PASTED is the entry of a file that v0.4.0 wrote: it is refused.
const FIRST = {
  source: 'process-reported', tool: 'claude', session_id: 'demo-0001-wxyz', tag: 'demo-S7-B-BUILD-r7', model: 'demo-model-1', tool_calls: null, input_tokens: 900,
  output_tokens: 200, cache_read_tokens: 600, cache_write_tokens: 40, plan_percent_used: null, plan_window: null,
};
const PASTED = {
  source: 'owner-pasted', tool: 'claude', session_id: null, tag: null, model: null, tool_calls: null, input_tokens: null, output_tokens: null,
  cache_read_tokens: null, cache_write_tokens: null, plan_percent_used: 42, plan_window: 'week',
};
const PROCESS = {
  source: 'process-reported', tool: 'codex', session_id: 'demo-0123-abcd', tag: 'demo-S7-R-CODE-r9', model: 'demo-model/one:2.1', tool_calls: null, input_tokens: 1200,
  output_tokens: 300, cache_read_tokens: 800, cache_write_tokens: 50, plan_percent_used: null, plan_window: null,
};
const COUNTED = {
  source: 'report-counted', tool: 'claude', session_id: null, tag: 'demo-S7-B-BUILD-r8', model: 'demo-model-2', tool_calls: 41, input_tokens: null, output_tokens: null,
  cache_read_tokens: null, cache_write_tokens: null, plan_percent_used: null, plan_window: null,
};
const base = () => ({ format: 'acoder-usage-reading/1', stage: 'S7', taken_at: '2026-12-06T16:57:00Z', entries: [{ ...FIRST }, { ...PROCESS }, { ...COUNTED }] });
const text = object => JSON.stringify(object);
const withEntry = (index, patch) => { const file = base(); Object.assign(file.entries[index], patch); return file; };
const problems = input => checkReading(typeof input === 'string' ? input : text(input));
// A raw-text edit: the first occurrence of `from` in the compact text of the base file becomes `to` (for forms JSON.stringify cannot write).
const edit = (from, to) => { const original = text(base()); assert.ok(original.includes(from), from); return original.replace(from, to); };
const single = (input, place, fragment) => {
  const found = problems(input);
  assert.equal(found.length, 1, `one problem expected, got ${JSON.stringify(found)}`);
  assert.ok(found[0].startsWith(`${place}: `), `place ${place} in ${found[0]}`);
  if (fragment !== undefined) assert.ok(found[0].includes(fragment), `${fragment} in ${found[0]}`);
};

// ---- 1. Valid files ----

test('a file with one entry of each source is valid; so is each entry alone', () => {
  assert.deepEqual(problems(base()), []);
  for (const entry of [FIRST, PROCESS, COUNTED]) assert.deepEqual(problems({ ...base(), entries: [entry] }), []);
});

test('the bounds that are valid: a count of 0 and of 2^53 - 1, a percentage of 0 and of 100, both windows and null, a null session id', () => {
  assert.deepEqual(problems(withEntry(1, { input_tokens: 0, output_tokens: 9007199254740991, cache_read_tokens: 0 })), []);
  for (const percent of [0, 100]) assert.deepEqual(problems(withEntry(0, { plan_percent_used: percent })), [], String(percent));
  for (const window of ['session', 'week', null]) assert.deepEqual(problems(withEntry(0, { plan_window: window })), [], String(window));
  assert.deepEqual(problems(withEntry(1, { session_id: null })), []);
  assert.deepEqual(problems(withEntry(1, { session_id: 'A'.repeat(64) })), []);
  assert.deepEqual(problems({ ...base(), stage: 'S'.repeat(32) }), []);
  assert.deepEqual(problems(withEntry(1, { model: 'a'.repeat(64) })), []);
});

// ---- 2. The whole file and the keys ----

test('not JSON, not an object, trailing data and a byte order mark are one problem each', () => {
  for (const bad of ['', '{', '{"a":1,}', "{'a':1}", '[]', 'null', '"x"', `${text(base())} x`, `${text(base())}${text(base())}`, `﻿${text(base())}`, '{"a":"\u0001"}']) {
    const found = problems(bad);
    assert.equal(found.length, 1, JSON.stringify(bad));
    assert.ok(found[0].startsWith('$: '), found[0]);
  }
  assert.ok(problems('[]')[0].includes('must be an object'));
  assert.ok(problems('{')[0].includes('not valid JSON'));
  assert.ok(problems(`﻿${text(base())}`)[0].includes('byte order mark'));
});

test('the top-level keys are exactly format, stage, taken_at and entries', () => {
  single({ ...base(), extra: 1 }, '$.<unknown key>', 'unknown key');
  for (const key of ['format', 'stage', 'taken_at', 'entries']) { const file = base(); delete file[key]; single(file, `$.${key}`, 'missing'); }
});

test('an entry has exactly the twelve keys, and is an object', () => {
  single(withEntry(1, { extra: 'x' }), '$.entries[1].<unknown key>', 'unknown key');
  single(withEntry(1, { price: 3 }), '$.entries[1].<unknown key>', 'unknown key');
  for (const key of Object.keys(PROCESS)) { const file = base(); delete file.entries[1][key]; single(file, `$.entries[1].${key}`, 'missing'); }
  for (const item of [null, 'x', 3, []]) single({ ...base(), entries: [item] }, '$.entries[0]', 'must be an object');
});

test('`entries` is a list of at least one entry', () => {
  single({ ...base(), entries: [] }, '$.entries', 'at least one');
  for (const bad of [{}, 'x', null, 3]) single({ ...base(), entries: bad }, '$.entries', 'must be a list');
});

test('a repeated key is refused at the top level, inside an entry, and when one spelling uses an escape; the first value stays the one that is checked', () => {
  single(edit('"stage":"S7"', '"stage":"S7","stage":"S8"'), '$.stage', 'repeated key');
  single(edit('"source":"process-reported"', '"source":"process-reported","source":"process-reported"'), '$.entries[0].source', 'repeated key');
  single(edit('"tool":"codex"', '"tool":"codex","tool":"claude"'), '$.entries[1].tool', 'repeated key');
  single(edit('"stage":"S7"', '"stage":"S7","\\u0073tage":"S7"'), '$.stage', 'repeated key');
  single(edit('"format":"acoder-usage-reading/1"', '"format":"acoder-usage-reading/1","format":"acoder-usage-reading/1"'), '$.format', 'repeated key');
  single(edit('"tool_calls":41', '"tool_calls":41,"tool_calls":null'), '$.entries[2].tool_calls', 'repeated key');
});

test('the first of two equal keys is the one that is checked, and a key with odd characters never puts them in a problem line', () => {
  single(edit('"stage":"S7"', '"stage":"S7","stage":"S 8"'), '$.stage', 'repeated key');
  assert.deepEqual(problems(edit('"stage":"S7"', '"stage":"S 7","stage":"S8"')).map(line => line.split(':')[1].trim().split(' ')[0]), ['repeated', 'stage'], 'the first value, which is wrong, is the one checked');
  const found = problems(edit('"stage":"S7"', '"stage":"S7","a\\nb@c":1'));
  assert.equal(found.length, 1);
  assert.equal(found[0], '$.<unknown key>: unknown key', 'F-2: the name of an unknown key is never printed');
});

test('a key named __proto__ is an ordinary unknown key, not a way past the checks', () => {
  single(edit('"stage":"S7"', '"stage":"S7","__proto__":{"stage":"x"}'), '$.<unknown key>', 'unknown key');
});

// ---- 3. The keys one by one ----

test('format is exactly the literal', () => {
  for (const bad of ['acoder-usage-reading/2', 'acoder-usage-reading/1 ', 'ACODER-USAGE-READING/1', '']) single({ ...base(), format: bad }, '$.format', 'must be');
  for (const bad of [1, null, ['acoder-usage-reading/1']]) single({ ...base(), format: bad }, '$.format', 'must be a string');
});

test('stage matches ^[A-Za-z0-9]{1,32}$', () => {
  for (const bad of ['', 'S'.repeat(33), 'S 7', 'S/7', 'S.7', 'S-7', 'S7\n', 'S@7', 'S7:']) single({ ...base(), stage: bad }, '$.stage', 'stage');
  single({ ...base(), stage: 7 }, '$.stage', 'must be a string');
});

test('taken_at is a UTC time of the form YYYY-MM-DDTHH:MM:SSZ and a real calendar date and time', () => {
  for (const bad of ['2026-12-06', '2026-12-06T16:57:00', '2026-12-06T16:57:00+00:00', '2026-12-06 16:57:00Z', 'yesterday', '', '2026-12-06T16:57:00.000Z', '2026-12-6T16:57:00Z', '2026-12-06T16:57:00Z ']) {
    single({ ...base(), taken_at: bad }, '$.taken_at', 'UTC time');
  }
  for (const bad of ['2026-13-40T99:99:99Z', '2026-02-30T10:00:00Z', '2026-12-06T24:00:00Z', '2026-12-06T23:59:60Z', '2026-00-10T10:00:00Z', '2027-02-29T10:00:00Z']) {
    single({ ...base(), taken_at: bad }, '$.taken_at', 'real');
  }
  for (const good of ['2028-02-29T00:00:00Z', '2026-12-31T23:59:59Z']) assert.deepEqual(problems({ ...base(), taken_at: good }), [], good);
  single({ ...base(), taken_at: 20261206 }, '$.taken_at', 'must be a string');
});

test('source is one of two values, and the closed rule names exactly those two', () => {
  for (const bad of ['owner pasted', 'Owner-Pasted', 'process', 'manual', '']) single(withEntry(1, { source: bad }), '$.entries[1].source', 'source must be one of process-reported, report-counted');
  for (const bad of [null, 1, true]) single(withEntry(1, { source: bad }), '$.entries[1].source', 'source must be one of process-reported, report-counted');
  for (const good of ['process-reported', 'report-counted']) assert.deepEqual(problems(withEntry(1, { source: good })), [], good);
});

test('#59: an entry of the source owner-pasted, as v0.4.0 wrote it, is refused with one clear line that names the closed rule, and nothing else is said about that entry', () => {
  const found = problems(withEntry(0, PASTED));
  assert.equal(found.length, 1, JSON.stringify(found));
  assert.equal(found[0], '$.entries[0].source: source must be one of process-reported, report-counted (owner-pasted is no longer accepted)');
  // a whole v0.4.0 file: the two kept entries are still read, the pasted one is one line
  const old = { ...base(), entries: [{ ...PASTED }, { ...PROCESS }, { ...COUNTED }] };
  assert.deepEqual(problems(old), ['$.entries[0].source: source must be one of process-reported, report-counted (owner-pasted is no longer accepted)']);
  // the pasted entry alone, and in the last place
  assert.deepEqual(problems({ ...base(), entries: [{ ...PASTED }] }), ['$.entries[0].source: source must be one of process-reported, report-counted (owner-pasted is no longer accepted)']);
  assert.deepEqual(problems({ ...base(), entries: [{ ...PROCESS }, { ...COUNTED }, { ...PASTED }] }), ['$.entries[2].source: source must be one of process-reported, report-counted (owner-pasted is no longer accepted)']);
  // a problem in a kept entry beside the pasted one is still reported, so the one line hides nothing
  assert.equal(problems({ ...base(), entries: [{ ...PASTED }, { ...PROCESS, tool: 'opencode' }] }).length, 2);
  // the words are spelled exactly: another spelling is the plain closed rule, without the note
  assert.deepEqual(problems(withEntry(0, { source: 'owner-Pasted' })), ['$.entries[0].source: source must be one of process-reported, report-counted']);
});

test('tool is claude or codex; opencode and everything else is refused', () => {
  for (const bad of ['opencode', 'Claude', 'claude ', 'gemini', '']) single(withEntry(1, { tool: bad }), '$.entries[1].tool', 'tool');
  single(withEntry(1, { tool: null }), '$.entries[1].tool');
});

test('session_id is 1 to 64 letters, digits, _ and -, or null (F-1: the form that the client\'s session record returns has an underscore)', () => {
  for (const good of ['session_01AbCdEfGhIjKlMnOpQrStUv', 'a_b', '_', 'A_b-c_9', 'a'.repeat(64)]) assert.deepEqual(problems(withEntry(1, { session_id: good })), [], good);
  assert.deepEqual(problems(withEntry(1, { session_id: 'a_'.repeat(32) })), [], '64 characters with underscores');
  single(withEntry(1, { session_id: 'a_'.repeat(32) + 'b' }), '$.entries[1].session_id', 'session_id');
  for (const bad of ['', 'A'.repeat(65), 'a b', 'a@b', 'a.b', 'a/b', 'a:b', 'a\nb', 'a\\b', 'a,b', 'a;b']) single(withEntry(1, { session_id: bad }), '$.entries[1].session_id', 'session_id');
  single(withEntry(1, { session_id: 12 }), '$.entries[1].session_id');
});

test('tag follows the tag rule of the notify helper; a space, @, a path or prose is refused', () => {
  for (const good of ['demo-S7-B-BUILD-r8', 'acoder-S6-R-CODE-r41', 'x.y_z-S1-B-FIX-r10', 'a-b-S12-R-CONFIRM_FIX-r3']) assert.deepEqual(problems(withEntry(1, { tag: good })), [], good);
  for (const bad of ['demo', 'demo-S7-B-BUILD', 'demo-S7-B-BUILD-r0', 'demo-S7-B-BUILD-r08', 'demo-S7-X-BUILD-r8', 'demo S7-B-BUILD-r8', 'a@b-S7-B-BUILD-r8', '/tmp/demo-S7-B-BUILD-r8',
    'my demo-S7-B-BUILD-r8', 'a'.repeat(95) + '-S7-B-BUILD-r8', 'the build went well', 'demo-S7-B-BUILD-r8\n']) single(withEntry(1, { tag: bad }), '$.entries[1].tag', 'tag');
  single(withEntry(1, { tag: 7 }), '$.entries[1].tag');
});

test('v0.4.5 S4 (#68): a tag of 41 characters is taken and one of 42 is refused', () => {
  const tagOfLength = length => { const head = 'demo-S7-B-BUILD-r1'; return head + '0'.repeat(length - head.length); };
  assert.equal(tagOfLength(41).length, 41);
  assert.deepEqual(problems(withEntry(1, { tag: tagOfLength(41) })), []);
  single(withEntry(1, { tag: tagOfLength(42) }), '$.entries[1].tag', 'tag');
});

test('model follows the model-id rule: segments of [A-Za-z0-9._:-], no .. and no . segment, 1 to 64 characters', () => {
  for (const good of ['demo', 'vendor/demo-model:1.5', 'a/b/c', 'A.b_c-d:e']) assert.deepEqual(problems(withEntry(1, { model: good })), [], good);
  for (const bad of ['', 'a'.repeat(65), 'demo model', 'a@b', 'a..b', '..', './x', 'a/./b', '/a', 'a/', 'a//b', 'a\\b', 'a,b', 'a;b', 'a\nb']) single(withEntry(1, { model: bad }), '$.entries[1].model', 'model');
  single(withEntry(1, { model: 9 }), '$.entries[1].model');
});

test('tag and model are never null: the exemption of the owner-pasted entry is gone', () => {
  for (const index of [0, 1, 2]) {
    single(withEntry(index, { tag: null }), `$.entries[${index}].tag`, 'null');
    single(withEntry(index, { model: null }), `$.entries[${index}].model`, 'null');
  }
  assert.equal(problems(withEntry(1, { tag: null, model: null })).length, 2);
  for (const line of [...problems(withEntry(1, { tag: null })), ...problems(withEntry(1, { model: null }))]) assert.doesNotMatch(line, /owner-pasted/, 'the old reason is gone');
});

test('the five counts are JSON integers written without sign, fraction, exponent or leading zero, at most 2^53 - 1, or null', () => {
  for (const key of ['tool_calls', 'input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_tokens']) {
    const place = `$.entries[1].${key}`;
    for (const bad of [-1, 1.5, 0.1]) single(withEntry(1, { [key]: bad }), place, key);
    for (const bad of ['7', true, [], {}]) single(withEntry(1, { [key]: bad }), place);
    for (const lexeme of ['-0', '1.0', '1e1', '1E1', '1e+1', '1.5e3', '01', '00', '9007199254740992', '18446744073709551616', '-5', '0.0']) {
      const raw = text(withEntry(1, { [key]: 123456 })).replace(`"${key}":123456`, `"${key}":${lexeme}`);
      single(raw, place, key);
    }
    assert.deepEqual(problems(withEntry(1, { [key]: 9007199254740991 })), [], `${key} at the bound`);
    assert.deepEqual(problems(withEntry(1, { [key]: 0 })), [], `${key} zero`);
  }
});

test('plan_percent_used is a whole number from 0 to 100, or null', () => {
  for (const bad of [101, 1000, -1, 12.5]) single(withEntry(0, { plan_percent_used: bad }), '$.entries[0].plan_percent_used');
  for (const bad of ['50%', '50', true]) single(withEntry(0, { plan_percent_used: bad }), '$.entries[0].plan_percent_used');
  const raw = text(withEntry(0, { plan_percent_used: 42 }));
  single(raw.replace('"plan_percent_used":42', '"plan_percent_used":42.0'), '$.entries[0].plan_percent_used');
  single(raw.replace('"plan_percent_used":42', '"plan_percent_used":4.2e1'), '$.entries[0].plan_percent_used');
});

test('plan_window is session, week or null', () => {
  for (const bad of ['Session', 'day', 'month', '', 'week ']) single(withEntry(0, { plan_window: bad }), '$.entries[0].plan_window', 'plan_window');
  single(withEntry(0, { plan_window: 7 }), '$.entries[0].plan_window');
});

test('no free text anywhere: an email address, a path, an amount or a sentence in any string field is refused', () => {
  const words = ['someone@example.invalid', '/srv/someone/file', 'USD:12.50', 'it went fine today', 'a b'];
  for (const word of words) {
    for (const key of ['session_id', 'tag', 'model']) {
      if (key === 'model' && word === 'USD:12.50') continue; // a legal model id by the model-id rule (D-2): letters, digits and . : -
      assert.ok(problems(withEntry(1, { [key]: word })).length >= 1, `${key}: ${word}`);
    }
    assert.ok(problems({ ...base(), stage: word }).length >= 1, `stage: ${word}`);
    assert.ok(problems({ ...base(), taken_at: word }).length >= 1, `taken_at: ${word}`);
  }
});

test('several faults are one line each, in the order of the file', () => {
  const file = withEntry(1, { tool: 'opencode', model: 'a b' });
  file.stage = 'S 7';
  const found = problems(file);
  assert.equal(found.length, 3);
  assert.deepEqual(found.map(line => line.split(':')[0]), ['$.stage', '$.entries[1].tool', '$.entries[1].model']);
});

test('a file nested deeper than the bound is one problem, not a crash', () => {
  const deep = `${'['.repeat(200)}${']'.repeat(200)}`;
  const found = checkReading(deep);
  assert.equal(found.length, 1);
  assert.ok(found[0].startsWith('$: ') && found[0].includes('nested too deeply'), found[0]);
  const inEntry = checkReading(edit('"tool_calls":41', `"tool_calls":${'['.repeat(200)}${']'.repeat(200)}`));
  assert.equal(inEntry.length, 1);
  assert.ok(inEntry[0].includes('nested too deeply'), inEntry[0]);
});

// ---- 3b. Review r44: F-2 and the depth bound ----

test('F-2: a problem line never copies out the name of an unknown key, at the top, in an entry, or when the key is repeated; known names are printed as they are', () => {
  const key = 'someone.surname@example.invalid paid 12 dollars';
  const words = ['someone', 'surname', 'example', 'invalid', 'paid', 'dollars'];
  for (const found of [problems({ ...base(), [key]: 1 }), problems(withEntry(1, { [key]: 1 })), problems(edit('"stage":"S7"', `"stage":"S7","${key}":1,"${key}":2`))]) {
    assert.ok(found.length >= 1);
    for (const line of found) for (const word of words) assert.ok(!line.includes(word), `${word} in ${line}`);
  }
  assert.deepEqual(problems({ ...base(), [key]: 1 }), ['$.<unknown key>: unknown key']);
  assert.deepEqual(problems(withEntry(1, { [key]: 1 })), ['$.entries[1].<unknown key>: unknown key']);
  assert.deepEqual(problems(edit('"stage":"S7"', `"stage":"S7","${key}":1,"${key}":2`)), ['$.<unknown key>: repeated key', '$.<unknown key>: unknown key']);
  // a known name in the wrong place is still a known name
  assert.deepEqual(problems(withEntry(1, { stage: 'S7' })), ['$.entries[1].stage: unknown key']);
  assert.deepEqual(problems(edit('"tool":"codex"', '"tool":"codex","tool":"claude"')), ['$.entries[1].tool: repeated key']);
  // N-6 of review r46: a repeated key under an unknown key names neither, and a key that differs from a known name only by case is unknown
  assert.deepEqual(problems(edit('"stage":"S7"', '"stage":"S7","an unknown key":{"a":1,"a":2}')), ['$.<unknown key>.<unknown key>: repeated key', '$.<unknown key>: unknown key']);
  assert.deepEqual(problems(edit('"stage":"S7"', '"stage":"S7","Stage":1')), ['$.<unknown key>: unknown key']);
  assert.deepEqual(problems(withEntry(1, { Tool: 'x' })), ['$.entries[1].<unknown key>: unknown key']);
  // a nested unknown key is not named either
  assert.deepEqual(problems({ ...base(), [key]: { inner: 1 } }), ['$.<unknown key>: unknown key']);
});

test('the depth bound is 32: 33 nested lists are read (and are not an object), 34 are too deep, and 40 are too deep', () => {
  const nested = count => `${'['.repeat(count)}${']'.repeat(count)}`;
  assert.deepEqual(checkReading(nested(33)), ['$: the file must be an object']);
  for (const count of [34, 40, 64, 65]) assert.deepEqual(checkReading(nested(count)), ['$: nested too deeply'], String(count));
});

// ---- 4. The command line ----

const scratch = tempList();
const tempDir = () => scratch.add(mkdtempSync(path.join(os.tmpdir(), 'usage-reading-test-')));
test.after(() => scratch.removeAll());
const run = (args, cwd) => spawnSync(process.execPath, [HELPER, ...args], { encoding: 'utf8', cwd });
const files = dir => readdirSync(dir).sort().map(name => [name, readFileSync(path.join(dir, name), 'utf8')]);

test('command line: a valid file prints `usage-reading: no problems`, exit 0, and the file and its folder are unchanged', () => {
  const dir = tempDir();
  const file = path.join(dir, 'usage-S7.json');
  writeFileSync(file, `${text(base())}\n`);
  const before = files(dir);
  const result = run(['--file', file], dir);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, 'usage-reading: no problems\n');
  assert.equal(result.stderr, '');
  assert.deepEqual(files(dir), before);
});

test('command line: a file with problems prints one line for each, exit 1, nothing on standard error, and changes nothing', () => {
  const dir = tempDir();
  const file = path.join(dir, 'usage-S7.json');
  const bad = withEntry(1, { tool: 'opencode', model: 'a b' });
  bad.stage = 'S 7';
  writeFileSync(file, text(bad));
  const before = files(dir);
  const result = run(['--file', file], dir);
  assert.equal(result.status, 1);
  const lines = result.stdout.split('\n').filter(line => line !== '');
  assert.equal(lines.length, 3);
  for (const line of lines) assert.match(line, /^usage-reading: problem: \$[^:]*: .+$/);
  assert.equal(result.stderr, '');
  assert.deepEqual(files(dir), before);
});

test('command line: a usage error is one line on standard error, exit 2, nothing on standard output, and nothing is written', () => {
  const dir = tempDir();
  const good = path.join(dir, 'usage-S7.json');
  writeFileSync(good, text(base()));
  const folder = tempDir();
  const big = path.join(dir, 'big.json');
  writeFileSync(big, ' '.repeat(1024 * 1024 + 1));
  const before = files(dir);
  const cases = [[], ['--file'], ['--bogus', good], ['--file', good, '--file', good], ['--file', good, 'extra'], ['--file', path.join(dir, 'missing.json')], ['--file', folder], ['--file', big], ['--file', '']];
  for (const args of cases) {
    const result = run(args, dir);
    const shown = JSON.stringify(args);
    assert.equal(result.status, 2, shown);
    assert.equal(result.stdout, '', shown);
    assert.match(result.stderr, /^usage-reading: [^\n]+\n$/, shown);
  }
  assert.deepEqual(files(dir), before, 'no file changed or appeared');
});

test('command line: a file of exactly 1 MiB is read, and one byte more is a usage error', () => {
  const dir = tempDir();
  const exact = path.join(dir, 'exact.json');
  const padded = `${text(base())}${' '.repeat(1024 * 1024 - text(base()).length)}`;
  assert.equal(Buffer.byteLength(padded), 1024 * 1024);
  writeFileSync(exact, padded);
  const result = run(['--file', exact], dir);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, 'usage-reading: no problems\n');
});
