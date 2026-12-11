// Tests of the provider-filter detection (skills/acoder-orchestrator/scripts/refusal.mjs and refusal-patterns.json), S6, item 7, #41.
//
// WHICH FIXTURE IS WHICH (the report says the same):
//   - codex: RECORDED. The two patterns and CODEX_RECORDED come from a recorded refusal of a codex session of 2026-11-26, supplied by the
//     owner. Only the text of the refusal is recorded; its form in the standard output of `codex exec --json` is NOT recorded.
//   - claude: SYNTHETIC. `"stop_reason":"refusal"` is in the documentation of the tool; no run has ever printed it. No real refusal output
//     of claude was recorded, so every claude log below is made up for this test.
// No test starts a `claude` or `codex` process, and none provokes a block.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { detect, loadPatterns, matchLog } from '../skills/acoder-orchestrator/scripts/refusal.mjs';

const HELPER = fileURLToPath(new URL('../skills/acoder-orchestrator/scripts/refusal.mjs', import.meta.url));
const TABLE_PATH = fileURLToPath(new URL('../skills/acoder-orchestrator/scripts/refusal-patterns.json', import.meta.url));
const TABLE_TEXT = readFileSync(TABLE_PATH, 'utf8');
const TABLE = loadPatterns(TABLE_TEXT);

const CLAUDE_PATTERN = '"stop_reason":"refusal"';
const CODEX_PATTERNS = ['This content was flagged for possible cybersecurity risk', 'cyber_policy'];
// SYNTHETIC: made up around the documented key.
const CLAUDE_SYNTHETIC = '{"type":"result","subtype":"success","is_error":false,"stop_reason":"refusal","terminal_reason":"completed"}\n';
// RECORDED text (the owner's paste); the line around it is not recorded.
const CODEX_RECORDED = '"message": "This content was flagged for possible cybersecurity risk. If this seems wrong, try rephrasing your request."\n'
  + '"codex_error_info": "cyber_policy"\n';
const CLEAN_LOG = '{"type":"result","subtype":"success","is_error":false,"stop_reason":"end_turn","terminal_reason":"completed"}\n';

const PHRASE = 'blocked by provider filter';
const TAG = 'acoder-S9-R-CODE-r7';
const BLOCKED_REPORT = JSON.stringify({ status: 'blocked', not_checked: ['provider filter', 'something else'] });

// A table of our own for the matching rules (the shipped table is tested separately).
const OWN = {
  format: 'acoder-refusal-patterns/1',
  tools: {
    claude: { patterns: ['ALPHA', 'beta'], exit_code: null },
    codex: { patterns: ['GAMMA'], exit_code: 7 },
  },
};
const ownTable = () => loadPatterns(JSON.stringify(OWN));
const withTools = tools => JSON.stringify({ format: OWN.format, tools: { ...OWN.tools, ...tools } });

// ---- 1. The table ----

test('the shipped table has the closed shape and holds the documented claude pattern and the two recorded codex patterns', () => {
  const raw = JSON.parse(TABLE_TEXT);
  assert.deepEqual(Object.keys(raw).sort(), ['format', 'tools']);
  assert.equal(raw.format, 'acoder-refusal-patterns/1');
  assert.deepEqual(Object.keys(raw.tools).sort(), ['claude', 'codex']);
  assert.deepEqual(raw.tools.claude, { patterns: [CLAUDE_PATTERN], exit_code: null });
  assert.deepEqual(raw.tools.codex, { patterns: CODEX_PATTERNS, exit_code: null });
});

test('loadPatterns accepts the closed shape and refuses anything else', () => {
  assert.ok(loadPatterns(JSON.stringify(OWN)));
  const refused = {
    'not JSON': '{',
    'a list': '[]',
    'extra top key': JSON.stringify({ ...OWN, extra: 1 }),
    'wrong format': JSON.stringify({ ...OWN, format: 'acoder-refusal-patterns/2' }),
    'missing tool': JSON.stringify({ format: OWN.format, tools: { claude: OWN.tools.claude } }),
    'unknown tool': JSON.stringify({ format: OWN.format, tools: { ...OWN.tools, other: { patterns: ['x'], exit_code: null } } }),
    'extra key in a tool': withTools({ claude: { patterns: ['x'], exit_code: null, more: 1 } }),
    'missing exit_code': withTools({ claude: { patterns: ['x'] } }),
    'patterns not a list': withTools({ claude: { patterns: 'x', exit_code: null } }),
    'empty pattern': withTools({ claude: { patterns: [''], exit_code: null } }),
    'pattern not a string': withTools({ claude: { patterns: [3], exit_code: null } }),
    'duplicate pattern': withTools({ claude: { patterns: ['x', 'x'], exit_code: null } }),
    'exit code 256': withTools({ claude: { patterns: ['x'], exit_code: 256 } }),
    'exit code -1': withTools({ claude: { patterns: ['x'], exit_code: -1 } }),
    'exit code 1.5': withTools({ claude: { patterns: ['x'], exit_code: 1.5 } }),
    'exit code a string': withTools({ claude: { patterns: ['x'], exit_code: '1' } }),
  };
  for (const [name, text] of Object.entries(refused)) assert.throws(() => loadPatterns(text), name);
  for (const code of [0, 255]) assert.ok(loadPatterns(withTools({ claude: { patterns: ['x'], exit_code: code } })), `exit code ${code}`);
  assert.ok(loadPatterns(withTools({ claude: { patterns: [], exit_code: null } })), 'an empty list is allowed');
});

// ---- 2. matchLog ----

test('matchLog: a literal pattern matches and names the pattern; the shipped patterns match their fixtures', () => {
  assert.deepEqual(matchLog({ tool: 'claude', log: 'xx ALPHA yy', exitCode: 1, table: ownTable() }), { match: true, pattern: 'ALPHA' });
  assert.deepEqual(matchLog({ tool: 'claude', log: CLAUDE_SYNTHETIC, exitCode: 0, table: TABLE }), { match: true, pattern: CLAUDE_PATTERN });
  assert.equal(matchLog({ tool: 'codex', log: CODEX_RECORDED, exitCode: 0, table: TABLE }).match, true);
  for (const pattern of CODEX_PATTERNS) assert.equal(matchLog({ tool: 'codex', log: `before ${pattern} after`, exitCode: null, table: TABLE }).pattern, pattern);
});

test('matchLog: output that matches nothing is not a block (an unknown refusal is never taken as one)', () => {
  for (const log of ['', CLEAN_LOG, 'The model refused to continue.', 'stop_reason refusal', '"stop_reason": "refusal"']) {
    assert.deepEqual(matchLog({ tool: 'claude', log, exitCode: 1, table: TABLE }), { match: false, pattern: null }, JSON.stringify(log));
  }
  assert.equal(matchLog({ tool: 'codex', log: 'codex refused this request', exitCode: 1, table: TABLE }).match, false);
});

test('matchLog is case-sensitive', () => {
  assert.equal(matchLog({ tool: 'claude', log: 'alpha', exitCode: 0, table: ownTable() }).match, false);
  assert.equal(matchLog({ tool: 'claude', log: 'BETA', exitCode: 0, table: ownTable() }).match, false);
  assert.equal(matchLog({ tool: 'codex', log: CODEX_RECORDED.toUpperCase(), exitCode: 0, table: TABLE }).match, false);
  assert.equal(matchLog({ tool: 'codex', log: CODEX_RECORDED.replace('cyber_policy', 'Cyber_Policy').replace('This content', 'this content'), exitCode: 0, table: TABLE }).match, false);
});

test('matchLog uses only the table of the named tool', () => {
  assert.equal(matchLog({ tool: 'codex', log: 'ALPHA', exitCode: 7, table: ownTable() }).match, false, 'a claude pattern in a codex log');
  assert.equal(matchLog({ tool: 'claude', log: 'GAMMA', exitCode: 7, table: ownTable() }).match, false, 'a codex pattern in a claude log');
  assert.equal(matchLog({ tool: 'claude', log: CODEX_RECORDED, exitCode: 0, table: TABLE }).match, false);
  assert.equal(matchLog({ tool: 'codex', log: CLAUDE_SYNTHETIC, exitCode: 0, table: TABLE }).match, false);
});

test('matchLog: an unknown tool, or an empty list, never matches', () => {
  assert.equal(matchLog({ tool: 'gemini', log: 'ALPHA GAMMA', exitCode: 7, table: ownTable() }).match, false);
  assert.equal(matchLog({ tool: undefined, log: 'ALPHA', exitCode: 0, table: ownTable() }).match, false);
  const empty = loadPatterns(withTools({ claude: { patterns: [], exit_code: null } }));
  assert.equal(matchLog({ tool: 'claude', log: 'anything at all', exitCode: 0, table: empty }).match, false);
});

test('matchLog: a required exit code must equal the observed one; null means any code', () => {
  assert.equal(matchLog({ tool: 'codex', log: 'GAMMA', exitCode: 7, table: ownTable() }).match, true);
  assert.equal(matchLog({ tool: 'codex', log: 'GAMMA', exitCode: 1, table: ownTable() }).match, false);
  assert.equal(matchLog({ tool: 'codex', log: 'GAMMA', exitCode: null, table: ownTable() }).match, false, 'no observed code cannot equal a required one');
  for (const exitCode of [0, 1, 143, null, undefined]) assert.equal(matchLog({ tool: 'claude', log: 'ALPHA', exitCode, table: ownTable() }).match, true, String(exitCode));
});

test('matchLog does not change its inputs', () => {
  const table = ownTable();
  const before = JSON.stringify(table);
  const input = { tool: 'claude', log: 'ALPHA', exitCode: 0, table };
  matchLog(input);
  assert.equal(JSON.stringify(table), before);
  assert.deepEqual(input, { tool: 'claude', log: 'ALPHA', exitCode: 0, table });
});

// ---- 3. detect: step 1 ----

const base = overrides => ({ role: 'REVIEWER', tag: TAG, tool: 'claude', log: null, exitCode: null, endMarkerFound: null, report: null, ownerMessage: null, table: TABLE, ...overrides });

test('step 1: a REVIEWER process without the end marker whose log holds a pattern is a block at step 1 (claude SYNTHETIC, codex RECORDED)', () => {
  assert.deepEqual(detect(base({ tool: 'claude', log: CLAUDE_SYNTHETIC, exitCode: 1, endMarkerFound: false })), { verdict: 'block', step: 1, reason: 'provider filter' });
  assert.deepEqual(detect(base({ tool: 'codex', log: CODEX_RECORDED, exitCode: 0, endMarkerFound: false })), { verdict: 'block', step: 1, reason: 'provider filter' });
});

test('step 1: not when the end marker exists (a finished review may quote a pattern)', () => {
  assert.deepEqual(detect(base({ log: CLAUDE_SYNTHETIC, exitCode: 0, endMarkerFound: true })), { verdict: 'ask', step: 4 });
  assert.deepEqual(detect(base({ tool: 'codex', log: CODEX_RECORDED, exitCode: 0, endMarkerFound: true })), { verdict: 'ask', step: 4 });
});

test('step 1: output that matches nothing is not a block, and a log of the other tool is not matched', () => {
  assert.deepEqual(detect(base({ log: CLEAN_LOG, exitCode: 1, endMarkerFound: false })), { verdict: 'ask', step: 4 });
  assert.deepEqual(detect(base({ tool: 'codex', log: CLAUDE_SYNTHETIC, exitCode: 1, endMarkerFound: false })), { verdict: 'ask', step: 4 });
  assert.deepEqual(detect(base({ tool: 'claude', log: CODEX_RECORDED, exitCode: 1, endMarkerFound: false })), { verdict: 'ask', step: 4 });
});

test('step 1 needs a record that says the end marker is missing: an unknown marker (null or absent) is not a block (r44, F-11)', () => {
  for (const endMarkerFound of [null, undefined]) {
    assert.deepEqual(detect(base({ log: CLAUDE_SYNTHETIC, exitCode: 1, endMarkerFound })), { verdict: 'ask', step: 4 }, String(endMarkerFound));
    assert.deepEqual(detect(base({ tool: 'codex', log: CODEX_RECORDED, exitCode: 0, endMarkerFound })), { verdict: 'ask', step: 4 }, String(endMarkerFound));
  }
});

test('detect: a BUILDER ticket (or any role but REVIEWER) is not applicable, whatever the log, report or message says', () => {
  for (const role of ['BUILDER', 'ORCHESTRATOR', 'reviewer', '', undefined]) {
    assert.deepEqual(detect(base({ role, log: CLAUDE_SYNTHETIC, exitCode: 1, endMarkerFound: false, report: BLOCKED_REPORT, ownerMessage: PHRASE })), { verdict: 'not-applicable' }, String(role));
  }
});

// ---- 4. step 2 ----

test('step 2: status "blocked" and the first not_checked entry exactly `provider filter` is a block at step 2', () => {
  assert.deepEqual(detect(base({ report: BLOCKED_REPORT })), { verdict: 'block', step: 2, reason: 'provider filter' });
  assert.deepEqual(detect(base({ report: JSON.stringify({ status: 'blocked', not_checked: ['provider filter'], other: 1 }) })), { verdict: 'block', step: 2, reason: 'provider filter' });
});

test('step 2: the words in any other place, or another status, are not a block', () => {
  const ask = { verdict: 'ask', step: 4 };
  const notBlocks = {
    'second entry': { status: 'blocked', not_checked: ['x', 'provider filter'] },
    'another key': { status: 'blocked', not_checked: ['x'], reason: 'provider filter', blockers: ['provider filter'] },
    'status complete': { status: 'complete', not_checked: ['provider filter'] },
    'status incomplete': { status: 'incomplete', not_checked: ['provider filter'] },
    'no status': { not_checked: ['provider filter'] },
    'a longer entry': { status: 'blocked', not_checked: ['provider filter: isolation'] },
    'other case': { status: 'blocked', not_checked: ['Provider Filter'] },
    'an empty list': { status: 'blocked', not_checked: [] },
    'not a list': { status: 'blocked', not_checked: 'provider filter' },
    'no list': { status: 'blocked' },
    'an object entry': { status: 'blocked', not_checked: [{ area: 'provider filter' }] },
  };
  for (const [name, report] of Object.entries(notBlocks)) assert.deepEqual(detect(base({ report: JSON.stringify(report) })), ask, name);
  for (const report of ['not json', '', '[]', 'null', '"blocked"']) assert.deepEqual(detect(base({ report })), ask, `report ${JSON.stringify(report)}`);
});

// ---- 5. step 3 ----

test('step 3: the exact phrase, or the phrase and a space and the ticket\'s tag, is a block at step 3; outer spaces are trimmed', () => {
  const block = { verdict: 'block', step: 3, reason: 'provider filter' };
  for (const message of [PHRASE, `${PHRASE} ${TAG}`, `  ${PHRASE}  `, ` ${PHRASE} ${TAG} `, `${PHRASE}\n`, `${PHRASE} ${TAG}\r\n`]) {
    assert.deepEqual(detect(base({ ownerMessage: message })), block, JSON.stringify(message));
  }
});

test('step 3: the words inside other words, a question, a denial, another tag or another case are asked, not taken as a block', () => {
  const ask = { verdict: 'ask', step: 4 };
  for (const message of [
    `It was ${PHRASE}.`, `${PHRASE}?`, `was it ${PHRASE}`, `not ${PHRASE}`, `it was not ${PHRASE}`, `${PHRASE} please`, `${PHRASE}!`,
    `xblocked by provider filter`, `blocked by provider filters`, `blocked by provider filterx`, `${PHRASE}${TAG}`, `${PHRASE}  ${TAG}`,
    `${PHRASE} acoder-S9-R-CODE-r8`, `${PHRASE} ${TAG}x`, `${PHRASE} ${TAG} again`, 'Blocked by provider filter', 'BLOCKED BY PROVIDER FILTER',
    'blocked by the provider filter', 'blocked', 'provider filter', '',
  ]) assert.deepEqual(detect(base({ ownerMessage: message })), ask, JSON.stringify(message));
  assert.deepEqual(detect(base({ ownerMessage: `${PHRASE} ${TAG}`, tag: 'acoder-S9-R-CODE-r8' })), ask, 'the tag of another ticket');
});

// ---- 6. order ----

test('the steps are tried in order: 1, then 2, then 3, then 4 (ask, never a block)', () => {
  const all = { log: CLAUDE_SYNTHETIC, exitCode: 1, endMarkerFound: false, report: BLOCKED_REPORT, ownerMessage: PHRASE };
  assert.equal(detect(base(all)).step, 1, 'a log match and a blocked report together');
  assert.equal(detect(base({ ...all, log: CLEAN_LOG })).step, 2, 'no log match; a report and a message');
  assert.equal(detect(base({ ...all, log: null, endMarkerFound: null, report: null })).step, 3);
  assert.equal(detect(base({ ...all, endMarkerFound: true, report: null, ownerMessage: null })).verdict, 'ask', 'the end marker exists: step 1 is not tried');
  assert.deepEqual(detect(base({})), { verdict: 'ask', step: 4 });
  assert.equal(detect(base({ endMarkerFound: true, report: BLOCKED_REPORT })).step, 2, 'a report with the end marker present is read at step 2');
});

test('detect never changes what it was given', () => {
  const table = JSON.stringify(TABLE);
  const input = base({ log: CLAUDE_SYNTHETIC, exitCode: 1, endMarkerFound: false, report: BLOCKED_REPORT, ownerMessage: PHRASE });
  const copy = structuredClone(input);
  detect(input);
  assert.deepEqual(input, copy);
  assert.equal(JSON.stringify(TABLE), table);
});

// ---- 7. The command line ----

const scratch = [];
const tempDir = () => { const dir = mkdtempSync(path.join(os.tmpdir(), 'refusal-test-')); scratch.push(dir); return dir; };
test.after(() => { for (const dir of scratch) rmSync(dir, { recursive: true, force: true }); });
const run = (args, cwd) => spawnSync(process.execPath, [HELPER, ...args], { encoding: 'utf8', cwd });
const files = dir => readdirSync(dir).sort().map(name => [name, readFileSync(path.join(dir, name), 'utf8')]);

function fixtures() {
  const dir = tempDir();
  const put = (name, text) => { const file = path.join(dir, name); writeFileSync(file, text); return file; };
  return {
    dir,
    claudeLog: put('claude.log', CLAUDE_SYNTHETIC), codexLog: put('codex.log', CODEX_RECORDED), cleanLog: put('clean.log', CLEAN_LOG),
    blocked: put('blocked.json', BLOCKED_REPORT), complete: put('complete.json', JSON.stringify({ status: 'complete', not_checked: [] })),
    phrase: put('phrase.txt', `${PHRASE}\n`), tagged: put('tagged.txt', `${PHRASE} ${TAG}\n`), other: put('other.txt', 'was it blocked by provider filter?\n'),
    table: put('table.json', JSON.stringify(OWN)),
  };
}

test('command line: prints `block <step>`, `ask` or `not-applicable`, one line, exit 0, and writes nothing', () => {
  const f = fixtures();
  const before = files(f.dir);
  const cases = [
    [['--role', 'REVIEWER', '--tag', TAG, '--tool', 'claude', '--log', f.claudeLog, '--exit-code', '1', '--end-marker', 'false'], 'block 1\n'],
    [['--role', 'REVIEWER', '--tag', TAG, '--tool', 'codex', '--log', f.codexLog, '--exit-code', '0', '--end-marker', 'false'], 'block 1\n'],
    [['--role', 'REVIEWER', '--tag', TAG, '--tool', 'claude', '--log', f.claudeLog, '--end-marker', 'true'], 'ask\n'],
    [['--role', 'REVIEWER', '--tag', TAG, '--tool', 'claude', '--log', f.cleanLog, '--exit-code', '1', '--end-marker', 'false'], 'ask\n'],
    [['--role', 'REVIEWER', '--tag', TAG, '--report', f.blocked], 'block 2\n'],
    [['--role', 'REVIEWER', '--tag', TAG, '--report', f.complete], 'ask\n'],
    [['--role', 'REVIEWER', '--tag', TAG, '--owner-message-file', f.phrase], 'block 3\n'],
    [['--role', 'REVIEWER', '--tag', TAG, '--owner-message-file', f.tagged], 'block 3\n'],
    [['--role', 'REVIEWER', '--tag', 'acoder-S9-R-CODE-r8', '--owner-message-file', f.tagged], 'ask\n'],
    [['--role', 'REVIEWER', '--tag', TAG, '--owner-message-file', f.other], 'ask\n'],
    [['--role', 'REVIEWER', '--tag', TAG], 'ask\n'],
    [['--role', 'BUILDER', '--tag', TAG, '--report', f.blocked, '--owner-message-file', f.phrase], 'not-applicable\n'],
    [['--role', 'REVIEWER', '--tag', TAG, '--tool', 'claude', '--log', f.claudeLog, '--exit-code', '1', '--end-marker', 'false', '--table', f.table], 'ask\n'],
    [['--role', 'REVIEWER', '--tag', TAG, '--tool', 'codex', '--log', f.codexLog, '--exit-code', '0', '--end-marker', 'false', '--table', f.table], 'ask\n'],
  ];
  for (const [args, wanted] of cases) {
    const result = run(['detect', ...args], f.dir);
    assert.equal(result.status, 0, args.join(' '));
    assert.equal(result.stdout, wanted, args.join(' '));
    assert.equal(result.stderr, '', args.join(' '));
  }
  assert.deepEqual(files(f.dir), before, 'no file was created or changed (log, report, table, message)');
});

test('command line: the table named by --table is the one used', () => {
  const f = fixtures();
  const own = path.join(f.dir, 'log-own.txt');
  writeFileSync(own, 'xx ALPHA yy');
  const result = run(['detect', '--role', 'REVIEWER', '--tag', TAG, '--tool', 'claude', '--log', own, '--end-marker', 'false', '--table', f.table], f.dir);
  assert.equal(result.stdout, 'block 1\n');
});

test('command line: a usage error is one line on standard error, exit 2, nothing on standard output, nothing read or written', () => {
  const f = fixtures();
  const before = files(f.dir);
  const good = ['--role', 'REVIEWER', '--tag', TAG];
  const usage = [
    ['--role', 'REVIEWER'],
    ['--tag', TAG],
    [...good, '--bogus', 'x'],
    [...good, '--role', 'REVIEWER'],
    ['--role', 'JUDGE', '--tag', TAG],
    [...good, '--tool', 'gemini', '--log', f.claudeLog, '--end-marker', 'false'],
    [...good, '--log', f.claudeLog],
    [...good, '--tool', 'claude', '--end-marker', 'false'],
    [...good, '--tool', 'claude', '--log', f.claudeLog],
    [...good, '--tool', 'claude', '--log', f.claudeLog, '--end-marker', 'maybe'],
    [...good, '--tool', 'claude', '--log', f.claudeLog, '--end-marker', 'false', '--exit-code', 'x'],
    [...good, '--tool', 'claude', '--log', f.claudeLog, '--end-marker', 'false', '--exit-code', '-1'],
    [...good, '--tool', 'claude', '--log', f.claudeLog, '--end-marker', 'false', '--exit-code', '256'],
    [...good, '--tool', 'claude', '--log', f.claudeLog, '--end-marker', 'false', '--exit-code', '999'],
    [...good, '--tool', 'claude', '--log', f.claudeLog, '--end-marker', 'false', '--exit-code', '01'],
    [...good, '--exit-code', '1'],
    [...good, '--report', path.join(f.dir, 'missing.json')],
    [...good, '--owner-message-file', path.join(f.dir, 'missing.txt')],
    [...good, '--tool', 'claude', '--log', path.join(f.dir, 'missing.log'), '--end-marker', 'false'],
    [...good, '--table', path.join(f.dir, 'missing-table.json')],
    [...good, '--report', f.dir],
    [...good, '--report'],
  ];
  for (const argv of [[], ['bogus'], ['bogus', ...good], ...usage.map(args => ['detect', ...args])]) {
    const result = run(argv, f.dir);
    const shown = JSON.stringify(argv);
    assert.equal(result.status, 2, shown);
    assert.equal(result.stdout, '', shown);
    assert.match(result.stderr, /^[^\n]+\n$/, shown);
  }
  const badTable = path.join(f.dir, 'bad-table.json');
  writeFileSync(badTable, JSON.stringify({ format: 'x' }));
  const refused = run(['detect', ...good, '--table', badTable], f.dir);
  assert.equal(refused.status, 2, 'a table that is not of the closed shape is a usage error');
  assert.equal(refused.stdout, '');
  const afterFiles = files(f.dir).filter(([name]) => name !== 'bad-table.json');
  assert.deepEqual(afterFiles, before, 'inputs are byte-identical after every refusal');
});

test('command line: a missing file is a usage error, never a verdict', () => {
  const f = fixtures();
  for (const flag of ['--report', '--owner-message-file']) {
    const result = run(['detect', '--role', 'REVIEWER', '--tag', TAG, flag, path.join(f.dir, 'nope')], f.dir);
    assert.equal(result.status, 2, flag);
    assert.doesNotMatch(result.stdout, /block|ask|not-applicable/, flag);
  }
});

test('command line: a flag name is never taken as the value of another flag (r44, F-11)', () => {
  const f = fixtures();
  const good = ['detect', '--role', 'REVIEWER', '--tag', TAG];
  for (const args of [[...good, '--report', '--tag'], [...good, '--owner-message-file', '--role'], [...good, '--table', '--report'], ['detect', '--role', '--tag', TAG], [...good, '--report', '--report']]) {
    const result = run(args, f.dir);
    assert.equal(result.status, 2, JSON.stringify(args));
    assert.equal(result.stdout, '', JSON.stringify(args));
    assert.match(result.stderr, /needs a value/, JSON.stringify(args));
  }
});

test('command line: the default table is the shipped one', () => {
  const f = fixtures();
  const result = run(['detect', '--role', 'REVIEWER', '--tag', TAG, '--tool', 'codex', '--log', f.codexLog, '--end-marker', 'false'], tempDir());
  assert.equal(result.stdout, 'block 1\n');
  assert.equal(readFileSync(TABLE_PATH, 'utf8'), TABLE_TEXT, 'the shipped table is unchanged by a run');
});
