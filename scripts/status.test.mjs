// Tests of the run status helper (skills/acoder-orchestrator/scripts/status.mjs, #93). Every call gets a mailbox folder of the test's
// own under the real path of the temporary folder, and a stub named `ps` on a PATH that holds nothing else, so no real process list is
// read and no message can be sent. The helper is imported when the file starts; when it cannot be, every call returns nothing, so the
// tests fail by their assertions and not by an import error.
import assert from 'node:assert/strict';
import childProcess, { spawn } from 'node:child_process';
import crypto, { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { devNull } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makeTemp, tempList } from './test-helpers/test-temp.mjs';

const HELPER = fileURLToPath(new URL('../skills/acoder-orchestrator/scripts/status.mjs', import.meta.url));
const REPOSITORY = fileURLToPath(new URL('..', import.meta.url));
const helper = await import(pathToFileURL(HELPER).href).catch(() => null);

const temps = tempList();
const ROOT = temps.add(makeTemp('acoder-status-'));
after(() => {
  temps.removeAll();
  assert.equal(fs.existsSync(ROOT), false, 'the temporary folder of the tests is gone');
});

const NOW = '2026-05-01T12:00:00Z';
const SHA = 'a'.repeat(40);
const SHA2 = '0123456789abcdef0123456789abcdef01234567';
const TAG = 'acoder-S1-B-BUILD-r204';
const PID = 500;
const CLAUDE = { client: 'claude', pid: 300, started_at: '2026-04-30T08:00:00Z', seen: 'ok' };
const UNKNOWN = seen => ({ client: 'unknown', pid: null, started_at: null, seen });

const row = (pid, ppid, comm, lstart = 'Thu Apr 30 09:00:00 2026') => `${String(pid).padStart(5)} ${String(ppid).padStart(5)} ${lstart}     ${comm}`;
const CHAIN = [
  row(PID, 400, 'node'),
  row(400, 300, '/bin/zsh'),
  row(300, 1, '/opt/tools/bin/claude', 'Thu Apr 30 08:00:00 2026'),
  row(1, 0, '/sbin/launchd', 'Wed Apr  1 00:00:00 2026'),
  row(900, 1, 'codex'),
];

// ---- A box: one mailbox folder named `acoder`, and a folder that holds the stub `ps` and what the stub wrote ----

let boxes = 0;
const quote = text => `'${text.replaceAll("'", "'\\''")}'`;
function box({ rows = CHAIN, script } = {}) {
  const base = path.join(ROOT, `b${++boxes}`);
  const mailbox = path.join(base, 'acoder');
  const bin = path.join(base, 'bin');
  const table = path.join(base, 'table');
  const calls = path.join(base, 'calls');
  fs.mkdirSync(mailbox, { recursive: true });
  fs.mkdirSync(bin);
  fs.writeFileSync(table, `${rows.join('\n')}\n`);
  fs.writeFileSync(path.join(bin, 'ps'), script ?? `#!/bin/sh\nprintf '%s\\n' "$*" >> ${quote(calls)}\nexec /bin/cat ${quote(table)}\n`, { mode: 0o755 });
  const orchestrator = path.join(mailbox, 'orchestrator');
  return {
    base, mailbox, bin, calls, orchestrator,
    log: path.join(orchestrator, 'run-events.jsonl'),
    snapshot: path.join(orchestrator, 'status.json'),
  };
}

const call = async (b, argv, options = {}) => (helper === null
  ? { exitCode: null, stdout: '' }
  : helper.run(argv, { env: { PATH: b.bin }, pid: PID, now: () => new Date(NOW), ...options }));
const command = (b, name, ...flags) => [name, '--mailbox', b.mailbox, ...flags];
const status = async (b, name, ...flags) => call(b, command(b, name, ...flags));
const recorded = (type, seq) => ({ exitCode: 0, stdout: `status: recorded ${type} ${seq}\n` });
const refused = text => ({ exitCode: 1, stdout: `status: refused: ${text}\n` });
const LOG_WRITE = { exitCode: 1, stdout: 'status: failed: log-write\n' };

const statOf = file => { try { return fs.statSync(file); } catch { return null; } };
const modeOf = file => (statOf(file)?.mode ?? 0) & 0o777;
const parsed = text => { try { return JSON.parse(text); } catch { return { notJson: text }; } };
const read = file => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
const events = b => read(b.log).split('\n').filter(line => line !== '').map(line => { try { return JSON.parse(line); } catch { return line; } });
const snapshot = b => { try { return JSON.parse(read(b.snapshot)); } catch { return {}; } };
const shown = async b => {
  const result = await status(b, 'show', '--json');
  try { return JSON.parse(result.stdout); } catch { return { notJson: result }; }
};
// Stands in for a function of a built-in module, also for the helper's named import of it, until the test ends.
const substitute = (t, module, name, replacement) => {
  const original = module[name];
  const set = value => { module[name] = value; syncBuiltinESMExports(); };
  set(replacement);
  t.after(() => set(original));
};
// Every entry below a folder with its kind, mode, links, size, mtime and bytes; a link is not followed.
function tree(dir, prefix = '') {
  const found = [];
  for (const name of fs.readdirSync(dir).sort()) {
    const file = path.join(dir, name);
    const info = fs.lstatSync(file);
    const entry = { name: `${prefix}${name}`, mode: info.mode, mtime: info.mtimeMs };
    if (info.isSymbolicLink()) found.push({ ...entry, to: fs.readlinkSync(file) });
    else if (info.isDirectory()) found.push(entry, ...tree(file, `${prefix}${name}/`));
    else found.push({ ...entry, links: info.nlink, bytes: fs.readFileSync(file, 'base64') });
  }
  return found;
}
const unchanged = async (b, argv, expected, label) => {
  const before = tree(b.base);
  assert.deepEqual(await call(b, argv), expected, label);
  assert.deepEqual(tree(b.base), before, `${label}: no byte, mode or entry changed, and ps was not called`);
};

const line = (type, keys, { seq = 1, at = NOW, by = CLAUDE, format = 'acoder-run-event/1' } = {}) => JSON.stringify({ format, seq, at, type, by, ...keys });
const WAIT = {
  on: 'owner', action: 'dispatch', kind: null, count: null, tag: null, stages: [], until: null, head: null, tested_commit: null, release_tag: null,
};
const STAGE = { id: 'S1', title: 'Helper', tier: 'STANDARD', bundle: null };
const PLAN = { basis: 'confirmed', source: 'sheet', stages: [STAGE] };
const seed = (b, text) => {
  fs.mkdirSync(b.orchestrator, { recursive: true });
  fs.writeFileSync(b.log, text);
};
const fold = async lines => {
  const b = box();
  seed(b, `${lines.join('\n')}\n`);
  return shown(b);
};

// ---- Recording ----

test('wait: one line that begins with a newline, the snapshot of the log, both mode 0644 under umask 077', async () => {
  const b = box();
  const old = process.umask(0o077);
  let result;
  try {
    result = await status(b, 'wait', '--on', 'owner', '--action', 'dispatch', '--kind', 'plan-approval', '--tag', TAG, '--stage', 'S1');
  } finally {
    process.umask(old);
  }
  assert.deepEqual(result, recorded('wait', 1));
  const text = read(b.log);
  const event = {
    format: 'acoder-run-event/1', seq: 1, at: NOW, type: 'wait', by: CLAUDE,
    ...WAIT, kind: 'plan-approval', tag: TAG, stages: ['S1'],
  };
  assert.equal(text, `\n${JSON.stringify(event)}\n`);
  assert.equal(modeOf(b.log), 0o644);
  assert.equal(modeOf(b.snapshot), 0o644);
  assert.deepEqual(snapshot(b), {
    format: 'acoder-run-status/1', run: 'acoder', updated_at: NOW, seq: 1, log_bytes: Buffer.byteLength(text), damaged_lines: 0,
    orchestrator: { ...CLAUDE, seen_at: NOW }, plan: null,
    wait: { seq: 1, on: 'owner', action: 'dispatch', kind: 'plan-approval', count: null, tag: TAG, stages: ['S1'], until: null, since: NOW },
    run_state: 'open', completed_at: null, tested_commit: null, release_tag: null, ledger_seen: null,
  });
  assert.deepEqual(fs.readdirSync(b.orchestrator).sort(), ['run-events.jsonl', 'status.json']);
  assert.deepEqual(fs.readdirSync(b.mailbox), ['orchestrator']);
});

test('every wait action and every other command writes exactly its keys', async () => {
  const b = box();
  const calls = [
    [['wait', '--on', 'owner', '--action', 'decision', '--count', '0'], { ...WAIT, action: 'decision', count: 0 }],
    [['wait', '--on', 'owner', '--action', 'answer', '--count', '999'], { ...WAIT, action: 'answer', count: 999 }],
    [['wait', '--on', 'owner', '--action', 'stage-closed', '--stage', 'S1', '--stage', 'S2', '--head', SHA2],
      { ...WAIT, action: 'stage-closed', stages: ['S1', 'S2'], head: SHA2 }],
    [['wait', '--on', 'owner', '--action', 'run-complete', '--tested', SHA, '--release-tag', 'v0.4.7'],
      { ...WAIT, action: 'run-complete', tested_commit: SHA, release_tag: 'v0.4.7' }],
    [['wait', '--on', 'owner', '--action', 'run-complete', '--tested', SHA], { ...WAIT, action: 'run-complete', tested_commit: SHA }],
    [['wait', '--on', 'owner', '--action', 'paused'], { ...WAIT, action: 'paused' }],
    [['wait', '--on', 'process', '--tag', TAG], { ...WAIT, on: 'process', action: null, tag: TAG }],
    [['wait', '--on', 'reset', '--until', '2026-05-02T03:04:05Z'], { ...WAIT, on: 'reset', action: null, until: '2026-05-02T03:04:05Z' }],
    [['wait', '--on', 'reset', '--until', '2026-05-02T03:04Z'], { ...WAIT, on: 'reset', action: null, until: '2026-05-02T03:04:00Z' }],
    [['resume', '--cause', 'owner'], { cause: 'owner' }],
    [['resume', '--cause', 'process'], { cause: 'process' }],
    [['resume', '--cause', 'reset'], { cause: 'reset' }],
    [['close', '--stage', 'S1', '--stage', 'S2', '--head', SHA], { stages: ['S1', 'S2'], head: SHA }],
    [['plan', '--basis', 'proposed', '--source', 'brief', '--stage', "S1:LOW:Fix a: b, (c) & d+e's_f.g-h", '--stage', 'S2:-:Two', '--stage', 'S3:HIGH:Three',
      '--bundle', 'S2+S3'], {
      basis: 'proposed', source: 'brief', stages: [
        { id: 'S1', title: "Fix a: b, (c) & d+e's_f.g-h", tier: 'LOW', bundle: null },
        { id: 'S2', title: 'Two', tier: null, bundle: 'S2+S3' },
        { id: 'S3', title: 'Three', tier: 'HIGH', bundle: 'S2+S3' },
      ],
    }],
  ];
  let seq = 0;
  for (const [[name, ...flags], keys] of calls) {
    seq += 1;
    assert.deepEqual(await status(b, name, ...flags), recorded(name, seq), flags.join(' '));
    assert.deepEqual(events(b).at(-1), { format: 'acoder-run-event/1', seq, at: NOW, type: name, by: CLAUDE, ...keys }, flags.join(' '));
    assert.equal(snapshot(b).seq, seq);
  }
  assert.equal(events(b).length, calls.length, 'no earlier line was lost');
  assert.equal(snapshot(b).damaged_lines, 0, 'every line the helper writes is valid to its own reader');
});

test('the closed lists are the ones of the contract', () => {
  assert.deepEqual(helper?.ON, ['owner', 'process', 'reset']);
  assert.deepEqual(helper?.ACTIONS, ['decision', 'answer', 'dispatch', 'stage-closed', 'run-complete', 'paused']);
  assert.deepEqual(helper?.KINDS, ['start-question', 'budget', 'intake', 'plan-approval', 'tier', 'triage', 'fix-checkpoint', 'stage-decisions',
    'ticket-to-start', 'blocked', 'release-steps', 'other']);
  assert.deepEqual(helper?.BASES, ['confirmed', 'proposed']);
  assert.deepEqual(helper?.SOURCES, ['brief', 'sheet', 'roadmap', 'owner']);
  assert.deepEqual(helper?.TIERS, ['LOW', 'STANDARD', 'HIGH']);
  assert.deepEqual(helper?.REFUSALS, ['unknown-command', 'unknown-flag', 'duplicate-flag', 'missing-value', 'missing-flag', 'flag-not-allowed', 'bad-value',
    'run-folder', 'not-regular', 'hard-link', 'work-tree', 'mailbox-mismatch']);
});

// ---- Refusals: one line, and nothing is written or created ----

test('the command and its flags: every refusal by name, with nothing written', async () => {
  const b = box();
  const m = ['--mailbox', b.mailbox];
  const cases = [
    [[], 'unknown-command'],
    [['stop', ...m], 'unknown-command'],
    [['toString', ...m], 'unknown-command'],
    [['resume', ...m, '--why', 'owner'], 'unknown-flag'],
    [['resume', ...m, '--cause', 'owner', 'extra'], 'unknown-flag'],
    [['resume', ...m, '--cause', 'owner', '--toString', 'x'], 'unknown-flag'],
    [['wait', ...m, '--on', 'process', '--no-notify'], 'unknown-flag'],
    [['resume', ...m, '--cause', 'owner', '--cause', 'owner'], 'duplicate-flag --cause'],
    [['wait', ...m, ...m, '--on', 'process'], 'duplicate-flag --mailbox'],
    [['show', ...m, '--json', '--json'], 'duplicate-flag --json'],
    [['resume', ...m, '--cause'], 'missing-value --cause'],
    [['resume', '--mailbox', '--cause', 'owner'], 'missing-value --mailbox'],
    [['resume', '--cause', 'owner'], 'missing-flag --mailbox'],
    [['resume', ...m], 'missing-flag --cause'],
    [['wait', ...m], 'missing-flag --on'],
    [['plan', ...m, '--source', 'sheet', '--stage', 'S1:-:a'], 'missing-flag --basis'],
    [['plan', ...m, '--basis', 'proposed', '--stage', 'S1:-:a'], 'missing-flag --source'],
    [['plan', ...m, '--basis', 'proposed', '--source', 'sheet'], 'missing-flag --stage'],
    [['close', ...m, '--head', SHA], 'missing-flag --stage'],
    [['close', ...m, '--stage', 'S1'], 'missing-flag --head'],
    [['wait', ...m, '--on', 'owner'], 'missing-flag --action'],
    [['wait', ...m, '--on', 'owner', '--action', 'decision'], 'missing-flag --count'],
    [['wait', ...m, '--on', 'owner', '--action', 'answer'], 'missing-flag --count'],
    [['wait', ...m, '--on', 'owner', '--action', 'stage-closed', '--head', SHA], 'missing-flag --stage'],
    [['wait', ...m, '--on', 'owner', '--action', 'stage-closed', '--stage', 'S1'], 'missing-flag --head'],
    [['wait', ...m, '--on', 'owner', '--action', 'run-complete'], 'missing-flag --tested'],
    [['wait', ...m, '--on', 'reset'], 'missing-flag --until'],
  ];
  for (const [argv, text] of cases) await unchanged(b, argv, refused(text), argv.filter(word => word !== b.mailbox).join(' '));
});

test('a flag that a command, an --on or an action does not take is refused', async () => {
  const b = box();
  const values = {
    '--on': 'owner', '--action': 'dispatch', '--kind': 'other', '--count': '1', '--tag': TAG, '--stage': 'S1', '--until': NOW, '--head': SHA,
    '--tested': SHA, '--release-tag': 'v1.0.0', '--config': '/nowhere', '--cause': 'owner', '--basis': 'proposed', '--source': 'sheet',
    '--bundle': 'S1+S2', '--json': null,
  };
  const allowed = {
    wait: ['--on', '--action', '--kind', '--count', '--tag', '--stage', '--until', '--head', '--tested', '--release-tag', '--config'],
    resume: ['--cause'], plan: ['--basis', '--source', '--stage', '--bundle'], close: ['--stage', '--head'], show: ['--json'],
  };
  for (const [name, takes] of Object.entries(allowed)) {
    for (const [flag, value] of Object.entries(values)) {
      if (takes.includes(flag)) continue;
      await unchanged(b, command(b, name, flag, ...(value === null ? [] : [value])), refused(`flag-not-allowed ${flag}`), `${name} ${flag}`);
    }
  }
  const owner = ['--on', 'owner', '--action', 'dispatch'];
  const conditional = [
    [['--on', 'process', '--action', 'dispatch'], '--action'], [['--on', 'reset', '--until', NOW, '--action', 'paused'], '--action'],
    [['--on', 'process', '--kind', 'other'], '--kind'], [[...owner, '--count', '1'], '--count'], [['--on', 'process', '--count', '1'], '--count'],
    [[...owner, '--head', SHA], '--head'], [['--on', 'process', '--head', SHA], '--head'], [[...owner, '--tested', SHA], '--tested'],
    [[...owner, '--release-tag', 'v1.0.0'], '--release-tag'], [['--on', 'process', '--release-tag', 'v1.0.0'], '--release-tag'],
    [[...owner, '--until', NOW], '--until'], [['--on', 'process', '--until', NOW], '--until'],
  ];
  for (const [flags, flag] of conditional) await unchanged(b, command(b, 'wait', ...flags), refused(`flag-not-allowed ${flag}`), flags.join(' '));
});

test('values outside their closed form are refused and nothing is written', async () => {
  const b = box();
  const cases = [];
  const add = (flag, argv, values) => { for (const value of values) cases.push([argv(value), flag, value]); };
  const wait = (...flags) => command(b, 'wait', ...flags);
  const owner = (...flags) => wait('--on', 'owner', ...flags);
  add('--on', v => wait('--on', v), ['me', 'Owner', '', 'owner ']);
  add('--action', v => owner('--action', v), ['stop', 'toString', '']);
  add('--kind', v => owner('--action', 'dispatch', '--kind', v), ['question', 'constructor']);
  add('--count', v => owner('--action', 'decision', '--count', v), ['1000', '01', '-1', '1.5', '1e2', '', ' 1']);
  add('--tag', v => wait('--on', 'process', '--tag', v), ['x', 'acoder-S1-B-BUILD-r0', `${'a'.repeat(28)}-S1-B-BUILD-r1`, 'a b-S1-B-BUILD-r1', 'a/-S1-B-BUILD-r1',
    `${TAG}\n`]);
  add('--stage', v => wait('--on', 'process', '--stage', v), ['', 'S 1', 'S1+S2', 'a'.repeat(17), 'S-1']);
  add('--stage', v => wait('--on', 'process', '--stage', 'S1', '--stage', v), ['S1']);
  add('--stage', () => wait('--on', 'process', ...Array.from({ length: 33 }, (_, i) => ['--stage', `S${i}`]).flat()), ['33 stages']);
  add('--stage', v => command(b, 'close', '--stage', v, '--head', SHA), ['S.1']);
  add('--head', v => command(b, 'close', '--stage', 'S1', '--head', v), ['a'.repeat(39), 'a'.repeat(41), 'A'.repeat(40), 'g'.repeat(40)]);
  add('--head', v => owner('--action', 'stage-closed', '--stage', 'S1', '--head', v), ['abc']);
  add('--tested', v => owner('--action', 'run-complete', '--tested', v), ['HEAD']);
  add('--release-tag', v => owner('--action', 'run-complete', '--tested', SHA, '--release-tag', v), ['0.4.7', 'v0.4', 'v01.2.3', 'v1.2.3-rc1', 'v1.2.3.4']);
  add('--until', v => wait('--on', 'reset', '--until', v), ['tomorrow', '2026-02-30T00:00:00Z', '2026-05-01T24:00:00Z', '2026-13-01T00:00:00Z', '2026-05-01 12:00Z', '2026-05-01T12:00:00+01:00',
    '2026-05-01T12:00:00.000Z', '2026-05-01']);
  add('--cause', v => command(b, 'resume', '--cause', v), ['model', '']);
  add('--basis', v => command(b, 'plan', '--basis', v, '--source', 'sheet', '--stage', 'S1:-:a'), ['agreed']);
  add('--source', v => command(b, 'plan', '--basis', 'proposed', '--source', v, '--stage', 'S1:-:a'), ['chat']);
  const plan = (...flags) => command(b, 'plan', '--basis', 'proposed', '--source', 'sheet', ...flags);
  add('--stage', v => plan('--stage', v), ['S1', 'S1:LOW', 'S1:low:a', 'S1::a', 'S 1:LOW:a', 'S1:LOW:', 'S1:LOW: a', 'S1:LOW:a ', `S1:LOW:${'a'.repeat(25)}`,
    `S1:LOW:${'ab '.repeat(27)}`, `S1:LOW:${'a'.repeat(24)} ${'b'.repeat(24)} ${'c'.repeat(24)} dddddd`, 'S1:LOW:a/b', 'S1:LOW:a"b', 'S1:LOW:a\nb', 'S1:LOW:a\tb', 'S1:LOW:a@b', 'S1:LOW:what?', 'S1:LOW:é', 'S1:LOW:a=b', 'S1:LOW:$HOME']);
  add('--stage', v => plan('--stage', 'S1:-:a', '--stage', v), ['S1:-:b']);
  add('--stage', () => plan(...Array.from({ length: 33 }, (_, i) => ['--stage', `S${i}:-:a`]).flat()), ['33 stages']);
  const three = ['--stage', 'S1:-:a', '--stage', 'S2:-:b', '--stage', 'S3:-:c'];
  add('--bundle', v => plan(...three, '--bundle', v), ['S1', 'S1+S1', 'S1+S4', 'S1+S2+S2', 'S1+S2+S4', 'S1+S2+', 'S1+', 'S1,S2']);
  add('--bundle', v => plan(...three, '--bundle', 'S1+S2', '--bundle', v), ['S2+S3', 'S1+S2', 'S1+S2+S3']);
  add('--bundle', v => plan(...three, '--bundle', 'S1+S2+S3', '--bundle', v), ['S1+S2', 'S1+S2+S3']);
  add('--mailbox', v => ['resume', '--mailbox', v, '--cause', 'owner'], ['']);
  for (const [argv, flag, value] of cases) {
    if (flag !== '--mailbox') await unchanged(b, argv, refused(`bad-value ${flag}`), `${flag} ${JSON.stringify(value)}`);
    else assert.deepEqual(await call(b, argv), refused('run-folder'), 'an empty --mailbox is not the current folder');
  }
});

test('the longest values of each closed form are accepted', async () => {
  const b = box();
  const tag = `${'a'.repeat(27)}-S1-B-BUILD-r1`;
  assert.equal(tag.length, 41);
  assert.deepEqual(await status(b, 'wait', '--on', 'process', '--tag', tag, ...Array.from({ length: 32 }, (_, i) => ['--stage', `S${i}`]).flat()), recorded('wait', 1));
  const title = `${'a'.repeat(24)} ${'b'.repeat(24)} ${'c'.repeat(24)} ddddd`;
  assert.equal(title.length, 80);
  assert.deepEqual(await status(b, 'plan', '--basis', 'proposed', '--source', 'owner', '--stage', `${'S'.repeat(16)}:-:${title}`,
    ...Array.from({ length: 31 }, (_, i) => ['--stage', `T${i}:LOW:x`]).flat()), recorded('plan', 2));
  assert.equal(events(b)[1]?.stages?.[0]?.title, title);
  assert.equal(snapshot(b).damaged_lines, 0);
});

// ---- Privacy: no caller text, no environment value, no argument in a record or an output ----

test('no token of the environment and no text of an argument, a damaged line, an extra key or the ps output reaches a record or an output', async () => {
  const marker = `zz${randomBytes(12).toString('hex')}`;
  const token = randomBytes(15).toString('hex');
  const b = box({ rows: [...CHAIN, row(901, 1, `/x/${marker} --key ${marker}`)] });
  fs.writeFileSync(path.join(b.bin, 'ps'), `${fs.readFileSync(path.join(b.bin, 'ps'), 'utf8').replace('exec /bin/cat', `echo ${marker} >&2\nexec /bin/cat`)}`);
  seed(b, `${marker} is damaged\n${line('resume', { cause: 'owner', note: marker })}\n${line(marker, {})}\n`);
  const env = { PATH: b.bin, ACODER_PUSHOVER_TOKEN: token, ACODER_PUSHOVER_USER: token };
  const outputs = [];
  for (const argv of [
    [marker, '--mailbox', b.mailbox], command(b, 'resume', `--${marker}`, 'x'), command(b, 'resume', '--cause', marker), command(b, 'resume', '--cause', 'owner', marker),
    command(b, 'wait', '--on', 'process', '--tag', marker), ['resume', '--mailbox', path.join(b.base, marker), '--cause', 'owner'],
    command(b, 'plan', '--basis', 'proposed', '--source', 'sheet', '--stage', `S1:-:${marker}/${token}`),
    command(b, 'wait', '--on', 'owner', '--action', 'dispatch', '--config', path.join(b.base, marker)),
    command(b, 'wait', '--on', 'owner', '--action', 'dispatch'), command(b, 'show'), command(b, 'show', '--json'),
  ]) outputs.push((await call(b, argv, { env })).stdout);
  assert.equal(outputs.length, 11);
  assert.ok(outputs.every(text => text !== ''), 'every call answered');
  assert.equal(outputs.filter(text => text.includes(marker) || text.includes(token)).length, 0);
  const written = read(b.log).split('\n').filter(text => text.includes('"wait"')).join() + read(b.snapshot);
  assert.ok(written.includes('"dispatch"'));
  assert.ok(!written.includes(marker) && !written.includes(token));
});

// ---- ps: one call, identity only ----

const by = async b => {
  const result = await status(b, 'resume', '--cause', 'owner');
  assert.deepEqual(result, recorded('resume', 1));
  return events(b)[0]?.by;
};

test('ps is called once for a recorded call with the fixed arguments and environment, never for show or a refusal', async () => {
  const b = box();
  const seen = path.join(b.base, 'seen');
  fs.writeFileSync(path.join(b.bin, 'ps'), `#!${process.execPath}\nconst fs = require('node:fs');\n`
    + `fs.appendFileSync(${JSON.stringify(seen)}, JSON.stringify({ argv: process.argv.slice(2), env: process.env }) + '\\n');\n`
    + `process.stdout.write(fs.readFileSync(${JSON.stringify(path.join(b.base, 'table'))}));\n`, { mode: 0o755 });
  const env = { PATH: b.bin, HOME: '/nowhere', LANG: 'de_DE.UTF-8', TZ: 'Europe/Berlin', SECRET: 'x' };
  assert.deepEqual(await call(b, command(b, 'resume', '--cause', 'owner'), { env }), recorded('resume', 1));
  await call(b, command(b, 'show'), { env });
  await call(b, command(b, 'resume'), { env });
  const calls = read(seen).trim().split('\n').map(text => JSON.parse(text || 'null'));
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0]?.argv, ['-A', '-o', 'pid=,ppid=,lstart=,comm=']);
  const passed = { ...calls[0]?.env };
  delete passed.__CF_USER_TEXT_ENCODING; // macOS adds it to every process
  assert.deepEqual(passed, { PATH: b.bin, LC_ALL: 'C', TZ: 'UTC0' });
  assert.deepEqual(events(b)[0]?.by, CLAUDE);
});

test('the nearest ancestor whose executable is exactly claude or codex is recorded, and no other process', async () => {
  const codex = box({ rows: [row(PID, 400, 'node'), row(400, 300, '/Applications/My Tools/bin/codex', 'Fri May  1 01:02:03 2026'), row(300, 1, 'claude')] });
  assert.deepEqual(await by(codex), { client: 'codex', pid: 400, started_at: '2026-05-01T01:02:03Z', seen: 'ok' });
  const names = box({ rows: [row(PID, 400, 'node'), row(400, 300, 'claude-helper'), row(300, 200, 'Claude'), row(200, 1, '/claude/bin/sh'), row(1, 0, 'init'), row(7, 1, 'claude')] });
  assert.deepEqual(await by(names), UNKNOWN('no-client'));
  const empty = box({ rows: [...CHAIN, row(77, 1, '')] });
  assert.deepEqual(await by(empty), CLAUDE, 'a row with no command name is readable');
});

test('a chain with a cycle or longer than 64 steps ends as no-client', async () => {
  const cycle = box({ rows: [row(PID, 400, 'node'), row(400, PID, 'zsh')] });
  assert.deepEqual(await by(cycle), UNKNOWN('no-client'));
  const self = box({ rows: [row(PID, 400, 'claude'), row(400, PID, 'zsh')] });
  assert.deepEqual(await by(self), UNKNOWN('no-client'), 'a cycle does not make the caller its own ancestor');
  const chain = steps => [row(PID, 1000, 'node'), ...Array.from({ length: steps - 1 }, (_, i) => row(1000 + i, 1001 + i, 'sh')), row(999 + steps, 1, 'claude')];
  assert.equal((await by(box({ rows: chain(64) })))?.seen, 'ok');
  assert.deepEqual(await by(box({ rows: chain(65) })), UNKNOWN('no-client'));
});

test('a ps that is refused, missing, hangs, floods or prints an unreadable row gives ps-failed, and the record is written', async () => {
  const failing = [
    box({ script: '#!/bin/sh\n/bin/cat <<EOF\nx\nEOF\nexit 1\n' }),
    box({ rows: CHAIN, script: `#!/bin/sh\nprintf '%s\\n' ${quote(row(PID, 1, 'claude'))}\nexit 1\n` }),
    box({ rows: [...CHAIN, 'PID PPID STARTED COMMAND'] }),
    box({ rows: [...CHAIN, row(12, 1, 'sh', 'yesterday')] }),
    box({ rows: [...CHAIN, row(12, 1, 'sh', 'Thu Xyz 30 09:00:00 2026')] }),
    box({ rows: [row(9, 1, 'claude')] }),
    box({ rows: [] }),
    box({ script: `#!/bin/sh\nprintf '%s\\n' ${quote(row(PID, 1, 'claude'))}\nkill -9 $$\n` }),
  ];
  for (const [index, b] of failing.entries()) assert.deepEqual(await by(b), UNKNOWN('ps-failed'), `case ${index}`);
  const missing = box();
  fs.rmSync(path.join(missing.bin, 'ps'));
  assert.deepEqual(await by(missing), UNKNOWN('ps-failed'), 'no ps on the PATH');
});

test('ps is held to its time and size bounds', async () => {
  assert.equal(helper?.PS_LIMIT_MS, 5000);
  assert.equal(helper?.PS_LIMIT_BYTES, 4 * 1024 * 1024);
  // A slow ps that would answer well after its bound, and one that never stops printing.
  const slow = box();
  fs.writeFileSync(path.join(slow.bin, 'ps'), `#!/bin/sh\n/bin/sleep 3\nexec /bin/cat ${quote(path.join(slow.base, 'table'))}\n`, { mode: 0o755 });
  const cases = [
    [slow, { psLimitMs: 100 }],
    [box({ script: '#!/bin/sh\nexec /usr/bin/yes\n' }), { psLimitBytes: 1024 }],
  ];
  for (const [b, options] of cases) {
    assert.deepEqual(await call(b, command(b, 'resume', '--cause', 'owner'), options), recorded('resume', 1));
    assert.deepEqual(events(b)[0]?.by, UNKNOWN('ps-failed'));
  }
});

test('the call of ps names a signal it cannot ignore', async t => {
  const b = box();
  const calls = [];
  substitute(t, childProcess, 'spawnSync', (name, args, options) => {
    calls.push([name, options.killSignal]);
    return { status: null, signal: 'SIGKILL', stdout: '' };
  });
  assert.deepEqual(await by(b), UNKNOWN('ps-failed'));
  assert.deepEqual(calls, [['ps', 'SIGKILL']]);
});

test('output of ps over the size bound is not used though ps ended well', async () => {
  const long = box({ rows: [...CHAIN, ...Array.from({ length: 100 }, (_, i) => row(2000 + i, 1, 'sh'))] });
  assert.deepEqual(await call(long, command(long, 'resume', '--cause', 'owner'), { psLimitBytes: 1024 }), recorded('resume', 1));
  assert.deepEqual(events(long)[0]?.by, UNKNOWN('ps-failed'));
});

// ---- The log only grows; damaged and half-written lines, two calls at once, a failed write ----

test('a half-written last line and damaged lines stay, are counted, and lose no earlier event', async () => {
  const b = box();
  const first = line('wait', WAIT);
  const half = line('resume', { cause: 'owner' }, { seq: 2 }).slice(0, 40);
  seed(b, `${first}\n\nnot json\n[1]\n"a"\nnull\n \n${half}`);
  const before = fs.readFileSync(b.log);
  const view = await shown(b);
  assert.equal(view.damaged_lines, 6);
  assert.equal(view.wait?.action, 'dispatch');
  assert.deepEqual(await status(b, 'wait', '--on', 'process'), recorded('wait', 2));
  const after = fs.readFileSync(b.log);
  assert.ok(after.subarray(0, before.length).equals(before), 'the old bytes stay a prefix');
  assert.equal(snapshot(b).damaged_lines, 6);
  assert.equal(snapshot(b).seq, 2);
  assert.equal(snapshot(b).wait?.on, 'owner');
  assert.equal(snapshot(b).log_bytes, after.length);
});

test('an unterminated valid line is valid and stays valid after the next append', async () => {
  const b = box();
  seed(b, line('wait', WAIT));
  assert.equal((await shown(b)).wait?.action, 'dispatch');
  await status(b, 'resume', '--cause', 'process');
  assert.equal(snapshot(b).damaged_lines, 0);
  assert.equal(snapshot(b).wait?.action, 'dispatch');
});

test('a partial line appended between the read and the write of another call does not join its line', async () => {
  const b = box();
  await status(b, 'resume', '--cause', 'owner');
  const half = `\n${line('resume', { cause: 'owner' }, { seq: 2 }).slice(0, 30)}`;
  const write = (fd, buffer) => {
    fs.appendFileSync(b.log, half);
    return fs.writeSync(fd, buffer);
  };
  assert.deepEqual(await call(b, command(b, 'wait', '--on', 'owner', '--action', 'paused'), { write }), recorded('wait', 2));
  assert.equal(snapshot(b).wait?.action, 'paused');
  assert.equal(snapshot(b).damaged_lines, 1);
  assert.equal((await shown(b)).wait?.action, 'paused');
});

test('a whole call made between the read and the write of another: both events survive and seq repeats', async () => {
  const b = box();
  let inner;
  const write = (fd, buffer) => {
    inner = helper.run(command(b, 'resume', '--cause', 'process'), { env: { PATH: b.bin }, pid: PID });
    return fs.writeSync(fd, buffer);
  };
  assert.deepEqual(await call(b, command(b, 'wait', '--on', 'owner', '--action', 'paused'), { write }), recorded('wait', 1));
  assert.deepEqual(await inner, recorded('resume', 1));
  assert.deepEqual(events(b).map(event => event.type), ['resume', 'wait']);
  assert.equal(snapshot(b).wait?.action, 'paused', 'file order rules');
});

const start = (argv, env) => new Promise(resolve => {
  const child = spawn(process.execPath, argv, { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const out = [];
  const err = [];
  child.stdout.on('data', data => out.push(data));
  child.stderr.on('data', data => err.push(data));
  child.on('close', (code, signal) => resolve({ exitCode: code, signal, stdout: out.join(''), stderr: err.join('') }));
});
// A stub ps for the command line: its parent is the helper, whatever its process id is. The id of the client is one that no process
// can have, so that the helper's own id is never the same.
const CLI_CLAUDE = { ...CLAUDE, pid: 9000000 };
const cliStub = b => fs.writeFileSync(path.join(b.bin, 'ps'), `#!/bin/sh\nprintf '%s\\n' "$PPID ${CLI_CLAUDE.pid} Thu Apr 30 09:00:00 2026 node" `
  + `"${CLI_CLAUDE.pid} 1 Thu Apr 30 08:00:00 2026 claude"\n`, { mode: 0o755 });
// A module to preload into command-line calls: the append of each (its write of a buffer with writeSync) waits until `count` calls
// are at theirs. Each has then read the log before any has written, so how the calls overlap does not depend on how the processes
// are scheduled. The deadline only ends a run in which a call never arrives; that call set then fails.
const holdAppends = (b, count) => {
  const ready = path.join(b.base, 'ready');
  const preload = path.join(b.base, 'hold.mjs');
  fs.mkdirSync(ready);
  fs.writeFileSync(preload, `import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const ready = ${JSON.stringify(ready)};
const original = fs.writeSync;
let held = false;
fs.writeSync = (fd, data, ...rest) => {
  if (!held && Buffer.isBuffer(data)) {
    held = true;
    fs.closeSync(fs.openSync(ready + '/' + process.pid, 'w'));
    const deadline = Date.now() + 30000;
    while (fs.readdirSync(ready).length < ${count}) {
      if (Date.now() > deadline) throw new Error('not every call arrived');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
  }
  return original(fd, data, ...rest);
};
syncBuiltinESMExports();
`);
  return { ready, args: ['--import', pathToFileURL(preload).href] };
};

test('the command line prints one line, exits with its code and records the client; calls at once lose no event', async () => {
  const b = box();
  cliStub(b);
  const first = await start([HELPER, ...command(b, 'wait', '--on', 'process')], { PATH: b.bin });
  assert.deepEqual(first, { exitCode: 0, signal: null, stdout: 'status: recorded wait 1\n', stderr: '' });
  assert.deepEqual(events(b)[0]?.by, CLI_CLAUDE);
  const hold = holdAppends(b, 8);
  const results = await Promise.all(Array.from({ length: 8 }, () => start([...hold.args, HELPER, ...command(b, 'resume', '--cause', 'owner')], { PATH: b.bin })));
  assert.equal(fs.readdirSync(hold.ready).length, 8, 'all eight calls were at their append at once');
  assert.deepEqual(results, Array(8).fill({ exitCode: 0, signal: null, stdout: 'status: recorded resume 2\n', stderr: '' }));
  assert.equal(events(b).length, 9);
  assert.equal((await shown(b)).damaged_lines, 0);
  const no = await start([HELPER, 'nothing'], { PATH: b.bin });
  assert.deepEqual(no, { exitCode: 1, signal: null, stdout: 'status: refused: unknown-command\n', stderr: '' });
});

test('the helper runs when it is started through a symbolic link', async () => {
  const b = box();
  cliStub(b);
  const link = path.join(b.base, 'link.mjs');
  fs.symlinkSync(HELPER, link);
  const result = await start([link, ...command(b, 'wait', '--on', 'process')], { PATH: b.bin });
  assert.equal(result.stdout, 'status: recorded wait 1\n');
});

test('a short write and a write that throws are log-write, exit 1, and no snapshot is written', async () => {
  const short = box();
  const result = await call(short, command(short, 'resume', '--cause', 'owner'), { write: (fd, buffer) => fs.writeSync(fd, buffer.subarray(0, 10)) });
  assert.deepEqual(result, LOG_WRITE);
  assert.equal(fs.existsSync(short.snapshot), false);
  assert.equal((await shown(short)).damaged_lines, 1);
  const throwing = box();
  const failed = await call(throwing, command(throwing, 'resume', '--cause', 'owner'), { write: () => { throw new Error('disk full at /private'); } });
  assert.deepEqual(failed, LOG_WRITE);
  assert.equal(read(throwing.log), '');
});

test('a log that cannot be opened or a folder that cannot be made is log-write', async () => {
  const b = box();
  seed(b, '');
  fs.chmodSync(b.log, 0o000);
  try {
    // A host that runs as root, or a sandbox that hides permission bits, would open the file all the same.
    if (!canOpen(b.log)) assert.deepEqual(await status(b, 'resume', '--cause', 'owner'), LOG_WRITE);
  } finally {
    fs.chmodSync(b.log, 0o644);
  }
  const folder = box();
  fs.chmodSync(folder.mailbox, 0o500);
  try {
    if (!canWrite(folder.mailbox)) assert.deepEqual(await status(folder, 'resume', '--cause', 'owner'), LOG_WRITE);
  } finally {
    fs.chmodSync(folder.mailbox, 0o755);
  }
});
function canOpen(file) { try { fs.closeSync(fs.openSync(file, 'r+')); return true; } catch { return false; } }
function canWrite(dir) { try { fs.accessSync(dir, fs.constants.W_OK); return true; } catch { return false; } }

test('a snapshot that cannot be written says so and exits 1; the event stands and no temporary file stays', async () => {
  const b = box();
  const rename = () => { throw new Error('no'); };
  const result = await call(b, command(b, 'resume', '--cause', 'owner'), { rename });
  assert.deepEqual(result, { exitCode: 1, stdout: 'status: recorded resume 1, snapshot not written\n' });
  assert.equal(events(b).length, 1);
  assert.deepEqual(fs.readdirSync(b.orchestrator), ['run-events.jsonl']);
});

test('a temporary snapshot file that is already there is not overwritten', async t => {
  const b = box();
  substitute(t, crypto, 'randomBytes', size => Buffer.alloc(size, 17));
  const temporary = path.join(b.orchestrator, `status.json.${PID}.${'11'.repeat(6)}.tmp`);
  fs.mkdirSync(b.orchestrator);
  fs.writeFileSync(temporary, 'kept');
  assert.deepEqual(await status(b, 'resume', '--cause', 'owner'), { exitCode: 1, stdout: 'status: recorded resume 1, snapshot not written\n' });
  assert.equal(read(temporary), 'kept');
});

test('the snapshot is written to a temporary file of its own and renamed into place', async () => {
  const b = box();
  const renames = [];
  const rename = (from, to) => {
    renames.push([path.relative(b.orchestrator, from), path.relative(b.orchestrator, to), fs.statSync(from).mode & 0o777]);
    fs.renameSync(from, to);
  };
  await call(b, command(b, 'resume', '--cause', 'owner'), { rename });
  assert.equal(renames.length, 1);
  assert.match(renames[0]?.[0] ?? '', new RegExp(`^status\\.json\\.${PID}\\.[0-9a-f]+\\.tmp$`));
  assert.equal(renames[0]?.[1], 'status.json');
  assert.equal(renames[0]?.[2], 0o644);
});

test('a call killed between the append and the rename keeps its event, and a reader sees the stale snapshot by log_bytes', async () => {
  const b = box();
  await status(b, 'wait', '--on', 'process');
  const script = path.join(b.base, 'killed.mjs');
  fs.writeFileSync(script, `import { run } from ${JSON.stringify(pathToFileURL(HELPER).href)};\n`
    + `run(${JSON.stringify(command(b, 'wait', '--on', 'owner', '--action', 'paused'))}, `
    + `{ env: { PATH: ${JSON.stringify(b.bin)} }, pid: ${PID}, rename: () => process.kill(process.pid, 'SIGKILL') });\n`);
  const result = await start([script], {});
  assert.equal(result.signal, 'SIGKILL');
  assert.equal(snapshot(b).seq, 1);
  assert.notEqual(snapshot(b).log_bytes, fs.statSync(b.log).size);
  assert.equal((await shown(b)).wait?.action, 'paused');
});

test('an unexpected error prints failed: internal and nothing of the error', async () => {
  const b = box();
  const result = await call(b, command(b, 'resume', '--cause', 'owner'), { now: () => { throw new Error('/private/secret'); } });
  assert.deepEqual(result, { exitCode: 1, stdout: 'status: failed: internal\n' });
});

test('seq is valid from 1 to 999999999; the call that would need a larger one writes nothing', async () => {
  const low = await fold([line('resume', { cause: 'owner' }, { seq: 1 })]);
  assert.deepEqual([low.seq, low.damaged_lines], [1, 0]);
  const b = box();
  seed(b, `${line('resume', { cause: 'owner' }, { seq: 999999998 })}\n${line('resume', { cause: 'owner' }, { seq: 1000000000 })}\n`);
  assert.deepEqual(await status(b, 'resume', '--cause', 'owner'), recorded('resume', 999999999));
  assert.equal(snapshot(b).damaged_lines, 1);
  const bytes = fs.readFileSync(b.log);
  const mtime = statOf(b.snapshot)?.mtimeMs;
  assert.deepEqual(await status(b, 'resume', '--cause', 'owner'), LOG_WRITE);
  assert.ok(fs.readFileSync(b.log).equals(bytes));
  assert.equal(statOf(b.snapshot)?.mtimeMs, mtime);
});

test('the next seq is the largest of the valid lines, not of the last line or of an ignored one', async () => {
  const b = box();
  seed(b, `${line('resume', { cause: 'owner' }, { seq: 7 })}\n${line('resume', { cause: 'owner' }, { seq: 3 })}\n${line('notify', {}, { seq: 50 })}\n`);
  assert.deepEqual(await status(b, 'resume', '--cause', 'owner'), recorded('resume', 8));
});

// ---- Lines: valid, ignored, damaged ----

test('a line of another major number or of an unlisted type is ignored: not folded, not counted, no seq', async () => {
  const view = await fold([
    line('wait', WAIT, { format: 'acoder-run-event/2', seq: 9 }), line('notify', {}, { seq: 9 }), line('toString', {}, { seq: 9 }),
    JSON.stringify({ format: 'acoder-run-event/10' }),
  ]);
  assert.deepEqual([view.seq, view.damaged_lines, view.wait, view.orchestrator], [0, 0, null, null]);
});

test('a line that breaks a key or a cross-field rule is damaged', async () => {
  const wait = changes => line('wait', { ...WAIT, ...changes });
  const without = key => { const keys = { ...WAIT }; delete keys[key]; return line('wait', keys); };
  const plan = stages => line('plan', { ...PLAN, stages });
  const stage = changes => ({ ...STAGE, ...changes });
  const process_ = { on: 'process', action: null };
  const bad = [
    line('resume', { cause: 'owner' }, { format: 'acoder-run-event/01' }), line('resume', { cause: 'owner' }, { format: 'other/1' }),
    line('resume', { cause: 'owner' }, { seq: 0 }), line('resume', { cause: 'owner' }, { seq: 1.5 }), line('resume', { cause: 'owner' }, { seq: '1' }),
    line('resume', { cause: 'owner' }, { at: '2026-05-01T12:00Z' }), line('resume', { cause: 'owner' }, { at: 1 }), line(5, {}), line(null, {}),
    line('resume', { cause: 'owner' }, { by: null }), line('resume', { cause: 'owner' }, { by: { ...CLAUDE, client: 'other' } }),
    line('resume', { cause: 'owner' }, { by: { ...CLAUDE, client: 'unknown' } }), line('resume', { cause: 'owner' }, { by: { ...CLAUDE, pid: 0 } }),
    line('resume', { cause: 'owner' }, { by: { ...CLAUDE, started_at: null } }), line('resume', { cause: 'owner' }, { by: { ...CLAUDE, seen: 'yes' } }),
    line('resume', { cause: 'owner' }, { by: { ...UNKNOWN('ps-failed'), pid: 3 } }), line('resume', { cause: 'owner' }, { by: { ...UNKNOWN('no-client'), client: 'claude' } }),
    line('resume', { cause: 'owner' }, { by: { ...UNKNOWN('no-client'), started_at: NOW } }),
    line('resume', { cause: 'owner' }, { by: UNKNOWN('yes') }), line('resume', {}), line('resume', { cause: 'x' }),
    ...Object.keys(WAIT).map(without),
    wait({ on: 'x' }), wait({ on: 'x', action: null }), wait({ action: null }), wait({ action: 'x' }), wait({ ...process_, action: 'dispatch' }), wait({ kind: 'x' }), wait({ ...process_, kind: 'other' }),
    wait({ count: 1 }), wait({ action: 'decision' }), wait({ action: 'answer', count: -1 }), wait({ action: 'answer', count: 1000 }), wait({ action: 'answer', count: '1' }),
    wait({ tag: 'x' }), wait({ stages: null }), wait({ stages: ['S 1'] }), wait({ stages: ['S1', 'S1'] }), wait({ stages: Array.from({ length: 33 }, (_, i) => `S${i}`) }),
    wait({ action: 'stage-closed', head: SHA }), wait({ action: 'stage-closed', stages: ['S1'] }), wait({ head: SHA }),
    wait({ until: NOW }), wait({ on: 'reset', action: null }), wait({ action: 'run-complete' }), wait({ tested_commit: SHA }), wait({ release_tag: 'v1.0.0' }),
    wait({ action: 'run-complete', tested_commit: SHA, release_tag: '1.0.0' }),
    line('close', { stages: [], head: SHA }), line('close', { stages: ['S1'], head: null }), line('close', { head: SHA }),
    line('plan', { ...PLAN, basis: 'x' }), line('plan', { ...PLAN, source: 'x' }), plan([]), plan('S1'), plan([null]),
    plan(Array.from({ length: 33 }, (_, i) => stage({ id: `S${i}` }))), plan([STAGE, STAGE]), plan([stage({ id: 'S 1' })]), plan([stage({ title: ' a' })]),
    plan([stage({ title: 'a/b' })]), plan([stage({ title: null })]), plan([stage({ tier: 'x' })]), plan([{ id: 'S1', title: 'a', tier: null }]),
    plan([stage({ bundle: 'S1+S2' })]), plan([stage({ bundle: 'S1+S1' })]), plan([stage({ bundle: 'S1+S2' }), stage({ id: 'S2' })]),
    plan([stage({ bundle: 'S2+S3' }), stage({ id: 'S2', bundle: 'S2+S3' }), stage({ id: 'S3', bundle: 'S2+S3' })]),
    plan([stage({ bundle: 'S1+S2+S3' }), stage({ id: 'S2', bundle: 'S1+S2+S3' }), stage({ id: 'S3', bundle: 'S1+S2+S3' })]),
    plan([stage({ bundle: 'S1+S2' }), stage({ id: 'S2', bundle: 'S2+S1' })]),
  ];
  const b = box();
  for (const [index, text] of bad.entries()) {
    seed(b, `${text}\n`);
    const view = await shown(b);
    assert.deepEqual([view.damaged_lines, view.seq], [1, 0], `bad line ${index}: ${text}`);
  }
});

test('a valid line may hold extra keys, which reach no output', async () => {
  const view = await fold([
    line('plan', { ...PLAN, extra: 1, stages: [{ ...STAGE, extra: 'x' }] }, { by: { ...UNKNOWN('no-client'), extra: 'x' } }),
  ]);
  assert.equal(view.damaged_lines, 0);
  assert.deepEqual(view.plan?.stages, [{ ...STAGE, state: 'open', closed_at: null, closed_head: null }]);
  assert.deepEqual(view.orchestrator, { ...UNKNOWN('no-client'), seen_at: NOW });
});

// ---- The fold: waits, plan, stages, run state ----

const EVENT = {
  owner: ['wait', '--on', 'owner', '--action', 'dispatch'], process: ['wait', '--on', 'process'], reset: ['wait', '--on', 'reset', '--until', '2026-05-02T00:00:00Z'],
};
const STEP = {
  'wait owner': ['wait', '--on', 'owner', '--action', 'paused'], 'wait process': EVENT.process, 'wait reset': EVENT.reset,
  'resume owner': ['resume', '--cause', 'owner'], 'resume process': ['resume', '--cause', 'process'], 'resume reset': ['resume', '--cause', 'reset'],
  plan: ['plan', '--basis', 'proposed', '--source', 'sheet', '--stage', 'S1:-:a'], close: ['close', '--stage', 'S1', '--head', SHA],
};
// Rows: event; columns: the open wait before it (none, owner, process, reset). `new` marks that the event's own wait is the open one.
const TABLE = {
  'wait owner': ['owner new', 'owner new', 'owner new', 'owner new'],
  'wait process': ['process new', 'owner', 'process new', 'process new'],
  'wait reset': ['reset new', 'owner', 'reset new', 'reset new'],
  'resume owner': ['none', 'none', 'process', 'reset'],
  'resume process': ['none', 'owner', 'none', 'reset'],
  'resume reset': ['none', 'owner', 'process', 'none'],
  plan: ['none', 'owner', 'process', 'reset'],
  close: ['none', 'owner', 'process', 'reset'],
};

test('transitions: every cell of the table', async () => {
  for (const [event, cells] of Object.entries(TABLE)) {
    for (const [column, open] of ['none', 'owner', 'process', 'reset'].entries()) {
      const b = box();
      if (open !== 'none') await status(b, ...EVENT[open]);
      await status(b, ...STEP[event]);
      const wait = (await shown(b)).wait;
      const last = events(b).at(-1)?.seq;
      const seen = wait === null ? 'none' : `${wait?.on}${wait?.seq === last ? ' new' : ''}`;
      assert.equal(seen, cells[column], `${event} with ${open} open`);
    }
  }
});

const run = async (b, steps) => {
  const seen = [];
  for (const step of steps) {
    await status(b, ...step);
    const view = await shown(b);
    seen.push(`${view.wait === null ? 'none' : `${view.wait?.on} ${view.wait?.action}`}; ${view.run_state}`);
  }
  return seen;
};
const owner = (action, ...rest) => ['wait', '--on', 'owner', '--action', action, ...rest];
const resume = cause => ['resume', '--cause', cause];

test('transitions: the case rows', async () => {
  const toProcess = ['wait', '--on', 'process', '--tag', TAG];
  const cases = {
    'dispatch question, yes': [[owner('decision', '--count', '1'), resume('owner'), toProcess, resume('process')],
      ['owner decision; open', 'none; open', 'process null; open', 'none; open']],
    'manual dispatch, seen as launched': [[owner('dispatch', '--tag', TAG), resume('owner'), toProcess, resume('process')],
      ['owner dispatch; open', 'none; open', 'process null; open', 'none; open']],
    'waiting with only the question left': [[toProcess, owner('answer', '--count', '1'), resume('owner')],
      ['process null; open', 'owner answer; open', 'none; open']],
    'old process ends under an owner gate': [[owner('decision', '--count', '1'), resume('process')], ['owner decision; open', 'owner decision; open']],
    'usage reset': [[['wait', '--on', 'reset', '--until', NOW], resume('reset'), toProcess], ['reset null; open', 'none; open', 'process null; open']],
    paused: [[owner('paused'), resume('owner')], ['owner paused; paused', 'none; open']],
    'run complete': [[owner('run-complete', '--tested', SHA), resume('owner'), owner('paused'), resume('owner')],
      ['owner run-complete; complete', 'none; complete', 'owner paused; complete', 'none; complete']],
    'later plan': [[owner('run-complete', '--tested', SHA), resume('owner'), STEP.plan, owner('decision', '--count', '1', '--kind', 'plan-approval'),
      resume('owner')], ['owner run-complete; complete', 'none; complete', 'none; open', 'owner decision; open', 'none; open']],
  };
  for (const [name, [steps, expected]] of Object.entries(cases)) assert.deepEqual(await run(box(), steps), expected, name);
});

test('run-complete gives the completion keys while the run is complete, and a later plan clears them', async () => {
  const b = box();
  await status(b, ...owner('run-complete', '--tested', SHA, '--release-tag', 'v0.4.7'));
  await status(b, ...resume('owner'));
  const view = snapshot(b);
  assert.deepEqual([view.run_state, view.completed_at, view.tested_commit, view.release_tag], ['complete', NOW, SHA, 'v0.4.7']);
  await status(b, ...STEP.plan);
  const later = snapshot(b);
  assert.deepEqual([later.run_state, later.completed_at, later.tested_commit, later.release_tag], ['open', null, null, null]);
});

test('a stage is closed by any close or stage-closed wait that names it, the latest gives time and head, and stays closed under a later plan', async () => {
  const at = day => `2026-05-0${day}T00:00:00Z`;
  const stages = [STAGE, { id: 'S2', title: 'Two', tier: null, bundle: null }, { id: 'S3', title: 'Three', tier: 'LOW', bundle: null }];
  const view = await fold([
    line('close', { stages: ['S2'], head: SHA }, { seq: 1, at: at(1) }),
    line('plan', { ...PLAN, stages }, { seq: 2, at: at(2) }),
    line('close', { stages: ['S1'], head: SHA }, { seq: 3, at: at(3) }),
    line('wait', { ...WAIT, action: 'stage-closed', stages: ['S1'], head: SHA2 }, { seq: 4, at: at(4) }),
    line('plan', { basis: 'proposed', source: 'owner', stages }, { seq: 5, at: at(5) }),
  ]);
  assert.deepEqual(view.plan, {
    basis: 'proposed', source: 'owner', at: at(5), stages: [
      { ...stages[0], state: 'closed', closed_at: at(4), closed_head: SHA2 },
      { ...stages[1], state: 'closed', closed_at: at(1), closed_head: SHA },
      { ...stages[2], state: 'open', closed_at: null, closed_head: null },
    ],
  });
});

// ---- Fold inputs: the folder name and the ledger; show ----

test('ledger_seen counts the tickets and the open ones, and is null for a ledger that is missing, a link or unreadable', async () => {
  const b = box();
  const ledger = path.join(b.orchestrator, 'tickets.json');
  const mtime = new Date('2026-04-02T03:04:05Z');
  const put = text => { fs.writeFileSync(ledger, text); fs.utimesSync(ledger, mtime, mtime); };
  const states = ['pending', 'active', 'awaiting_validation', 'rework', 'completed', 'blocked', 'cancelled', 'superseded'];
  seed(b, `${line('wait', WAIT)}\n`);
  const seen = async () => (await shown(b)).ledger_seen;
  const base = await shown(b);
  assert.equal(base.ledger_seen, null);
  const cases = [
    [JSON.stringify({ tickets: [{ state: 'pending' }] }), { tickets: 1, open: 1 }],
    [JSON.stringify({ tickets: [{ state: 'completed' }] }), { tickets: 1, open: 0 }],
    [JSON.stringify({ tickets: states.map(state => ({ state })) }), { tickets: 8, open: 4 }],
    [JSON.stringify({ tickets: [] }), { tickets: 0, open: 0 }],
    [JSON.stringify({ tickets: [null, 3] }), { tickets: 2, open: 0 }],
    ['{"tickets":', null], ['{}', null], ['null', null], ['{"tickets":{}}', null],
  ];
  for (const [text, expected] of cases) {
    put(text);
    assert.deepEqual(await seen(), expected === null ? null : { ...expected, mtime: '2026-04-02T03:04:05Z' }, text);
  }
  put(JSON.stringify({ tickets: [] }));
  assert.deepEqual({ ...await shown(b), ledger_seen: null }, base, 'the ledger changes ledger_seen only');
  fs.renameSync(ledger, `${ledger}.real`);
  fs.symlinkSync(`${ledger}.real`, ledger);
  assert.equal(await seen(), null, 'a link');
  fs.rmSync(ledger);
  fs.mkdirSync(ledger);
  assert.equal(await seen(), null, 'a folder');
  await status(b, ...resume('process'));
  assert.equal(snapshot(b).ledger_seen, null, 'a bad ledger blocks no call');
});

test('a renamed mailbox folder changes run only', async () => {
  const b = box();
  await status(b, 'wait', '--on', 'process');
  const before = await shown(b);
  const moved = { ...b, mailbox: path.join(b.base, 'Other.run_2-x') };
  fs.renameSync(b.mailbox, moved.mailbox);
  assert.deepEqual(await shown(moved), { ...before, run: 'Other.run_2-x' });
});

test('show prints the run, its state, the open wait and one line per stage, and writes nothing', async () => {
  const b = box();
  const empty = tree(b.base);
  assert.deepEqual(await status(b, 'show'), { exitCode: 0, stdout: 'run: acoder\nstate: open\nwaiting: nothing\n' });
  const json = await status(b, 'show', '--json');
  assert.equal(json.exitCode, 0);
  assert.equal(json.stdout.indexOf('\n'), json.stdout.length - 1, 'one line');
  assert.ok(json.stdout.startsWith('{"format":"acoder-run-status/1",'));
  assert.deepEqual(tree(b.base), empty, 'show creates no folder');
  await status(b, 'plan', '--basis', 'confirmed', '--source', 'sheet', '--stage', 'S1:STANDARD:Helper', '--stage', 'S2:-:Role text', '--stage', 'S3:LOW:Records', '--bundle', 'S2+S3');
  await status(b, 'close', '--stage', 'S1', '--head', SHA);
  await status(b, 'wait', '--on', 'owner', '--action', 'decision', '--kind', 'triage', '--count', '2', '--tag', TAG, '--stage', 'S2', '--stage', 'S3');
  const before = tree(b.base);
  assert.deepEqual(await status(b, 'show'), {
    exitCode: 0,
    stdout: 'run: acoder\nstate: open\n'
      + `waiting: on owner, action decision, kind triage, count 2, tag ${TAG}, stages S2 S3, since ${NOW}\n`
      + `stage S1: closed ${NOW} ${SHA}, tier STANDARD, Helper\n`
      + 'stage S2: open, tier -, bundle S2+S3, Role text\n'
      + 'stage S3: open, tier LOW, bundle S2+S3, Records\n',
  });
  await status(b, 'show', '--json');
  assert.deepEqual(tree(b.base).map(entry => [entry.name, entry.mtime, entry.bytes]), before.map(entry => [entry.name, entry.mtime, entry.bytes]));
  await status(b, 'wait', '--on', 'owner', '--action', 'paused');
  await status(b, 'resume', '--cause', 'owner');
  await status(b, 'wait', '--on', 'reset', '--until', NOW);
  assert.match((await status(b, 'show')).stdout, new RegExp(`\nwaiting: on reset, until ${NOW}, since ${NOW}\n`));
});

// ---- Confinement ----

const RESUME = b => command(b, 'resume', '--cause', 'owner');
const SHOW = b => command(b, 'show');
const confined = async (b, text, label, mailbox = b.mailbox) => {
  for (const argv of [RESUME, SHOW]) await unchanged(b, argv({ ...b, mailbox }), refused(text), `${label}: ${argv(b)[0]}`);
};

test('confinement: a link at any level of the mailbox path, a missing folder, a file, a bad name', async () => {
  const b = box();
  fs.symlinkSync(b.mailbox, path.join(b.base, 'link'));
  await confined(b, 'run-folder', 'the folder itself', path.join(b.base, 'link'));
  fs.symlinkSync(b.base, `${b.base}-link`);
  await confined(b, 'run-folder', 'a parent', path.join(`${b.base}-link`, 'acoder'));
  await confined(b, 'run-folder', 'a step back over a link', `${b.base}/link/../acoder`);
  await confined(b, 'run-folder', 'missing', path.join(b.base, 'absent'));
  fs.writeFileSync(path.join(b.base, 'file'), '');
  await confined(b, 'run-folder', 'a file', path.join(b.base, 'file'));
  for (const name of ['a b', 'é', 'x'.repeat(65)]) {
    fs.mkdirSync(path.join(b.base, name));
    await confined(b, 'run-folder', name, path.join(b.base, name));
  }
  fs.mkdirSync(path.join(b.base, 'x'.repeat(64)));
  assert.equal((await call(b, ['show', '--mailbox', `${path.join(b.base, 'x'.repeat(64))}/`])).exitCode, 0, 'the longest name, with a trailing slash');
});

test('confinement: no .git folder, file or link in the mailbox or above it', async () => {
  for (const [label, make] of [
    ['a folder', file => fs.mkdirSync(file)], ['a file', file => fs.writeFileSync(file, 'gitdir: x\n')], ['a link', file => fs.symlinkSync('absent', file)],
  ]) {
    for (const level of ['mailbox', 'base']) {
      const b = box();
      make(path.join(b[level], '.git'));
      await confined(b, 'work-tree', `${label} in the ${level}`);
    }
  }
});

test('confinement: orchestrator, the log and the snapshot are absent or a real folder and regular files', async () => {
  const cases = [
    ['orchestrator is a file', b => fs.writeFileSync(b.orchestrator, '')],
    ['orchestrator is a link', b => { fs.mkdirSync(path.join(b.base, 'elsewhere')); fs.symlinkSync(path.join(b.base, 'elsewhere'), b.orchestrator); }],
    ['the log is a link', b => { fs.mkdirSync(b.orchestrator); fs.writeFileSync(path.join(b.base, 'target'), 'keep'); fs.symlinkSync(path.join(b.base, 'target'), b.log); }],
    ['the log is a dangling link', b => { fs.mkdirSync(b.orchestrator); fs.symlinkSync(path.join(b.base, 'target'), b.log); }],
    ['the log is a folder', b => { fs.mkdirSync(b.log, { recursive: true }); }],
    ['the snapshot is a link', b => { fs.mkdirSync(b.orchestrator); fs.writeFileSync(path.join(b.base, 'target'), 'keep'); fs.symlinkSync(path.join(b.base, 'target'), b.snapshot); }],
    ['the snapshot is a folder', b => { fs.mkdirSync(b.snapshot, { recursive: true }); }],
  ];
  for (const [label, make] of cases) {
    const b = box();
    make(b);
    await confined(b, 'not-regular', label);
  }
});

test('confinement: a log with a second hard link is refused, and its bytes and mode stay', async () => {
  const b = box();
  seed(b, `${line('wait', WAIT)}\n`);
  fs.chmodSync(b.log, 0o600);
  fs.linkSync(b.log, path.join(b.base, 'second'));
  await confined(b, 'hard-link', 'two links');
});

test('confinement: the log is checked again on the open file, before any byte or mode changes', async () => {
  const b = box();
  seed(b, 'kept\n');
  fs.chmodSync(b.log, 0o600);
  // The stub ps runs after the first check and before the log is opened.
  fs.writeFileSync(path.join(b.bin, 'ps'), `#!/bin/sh\n/bin/ln ${quote(b.log)} ${quote(path.join(b.base, 'second'))}\n`, { mode: 0o755 });
  assert.deepEqual(await status(b, 'resume', '--cause', 'owner'), refused('hard-link'));
  assert.equal(read(b.log), 'kept\n');
  assert.equal(fs.statSync(b.log).mode & 0o777, 0o600);
});

test('--config: exactly one Mailbox: line before CURRENT STATE that names this folder, else mailbox-mismatch and nothing written', async () => {
  const b = box();
  const config = path.join(b.base, 'PROJECT.md');
  const argv = command(b, 'wait', '--on', 'owner', '--action', 'dispatch', '--config', config);
  const bad = {
    'another folder': `Mailbox: ${b.base}\n`, 'no line': 'PROJECT\n', 'two lines': `Mailbox: ${b.mailbox}\nMailbox: ${b.mailbox}\n`,
    'only after CURRENT STATE': `PROJECT\nCURRENT STATE (x)\nMailbox: ${b.mailbox}\n`, 'a relative path': `Mailbox: ${path.relative(process.cwd(), b.mailbox)}\n`,
    'a missing folder': `Mailbox: ${b.mailbox}/absent\n`, 'an empty value': 'Mailbox:\n', 'an indented line': `  Mailbox: ${b.mailbox}\n`,
  };
  for (const [label, text] of Object.entries(bad)) {
    fs.writeFileSync(config, text);
    await unchanged(b, argv, refused('mailbox-mismatch'), label);
  }
  fs.rmSync(config);
  await unchanged(b, argv, refused('mailbox-mismatch'), 'no file');
  fs.mkdirSync(config);
  await unchanged(b, argv, refused('mailbox-mismatch'), 'a folder');
  fs.rmdirSync(config);
  fs.symlinkSync(b.mailbox, path.join(b.base, 'alias'));
  const good = [`Mailbox: ${b.mailbox}\n`, `Mailbox: ${b.mailbox}/   \r\nCURRENT STATE\nMailbox: /elsewhere\n`, `Notify: pushover\nMailbox: ${b.base}/alias\n`];
  for (const [index, text] of good.entries()) {
    fs.writeFileSync(config, text);
    assert.deepEqual(await call(b, argv), recorded('wait', index + 1), text);
  }
});

// A read of a named pipe would wait for a writer. A folder stands for it here, and the read is counted, so that no test can hang.
test('--config: what is not a regular file is not read', async t => {
  const b = box();
  const config = path.join(b.base, 'PROJECT.md');
  fs.mkdirSync(config);
  const original = fs.readFileSync;
  let reads = 0;
  substitute(t, fs, 'readFileSync', (file, ...rest) => {
    if (file === config) reads += 1;
    return original(file, ...rest);
  });
  await unchanged(b, command(b, 'wait', '--on', 'owner', '--action', 'dispatch', '--config', config), refused('mailbox-mismatch'), 'a folder');
  assert.equal(reads, 0);
});

// The stub ps runs after the first check and before the log is opened, so it can stand for another actor between the two.
const swap = (b, commands) => fs.writeFileSync(path.join(b.bin, 'ps'), `#!/bin/sh\n${commands}\n`, { mode: 0o755 });

test('a log that turns into a link or a pipe after the first check is not written to', async () => {
  const linked = box();
  seed(linked, '');
  const target = path.join(linked.base, 'target');
  fs.writeFileSync(target, 'kept\n');
  swap(linked, `/bin/rm ${quote(linked.log)}\n/bin/ln -s ${quote(target)} ${quote(linked.log)}`);
  assert.deepEqual(await status(linked, 'resume', '--cause', 'owner'), LOG_WRITE);
  assert.equal(read(target), 'kept\n');
  const piped = box();
  seed(piped, '');
  swap(piped, `/bin/rm ${quote(piped.log)}\n/usr/bin/mkfifo ${quote(piped.log)}`);
  assert.deepEqual(await status(piped, 'resume', '--cause', 'owner'), refused('not-regular'));
});

test('a log that turns into a link after the write is not folded from the link', async () => {
  const b = box();
  const write = (fd, bytes) => {
    const written = fs.writeSync(fd, bytes);
    fs.renameSync(b.log, path.join(b.base, 'moved'));
    fs.symlinkSync(path.join(b.base, 'moved'), b.log);
    return written;
  };
  assert.deepEqual(await call(b, command(b, 'resume', '--cause', 'owner'), { write }), { exitCode: 1, stdout: 'status: recorded resume 1, snapshot not written\n' });
  assert.equal(fs.existsSync(b.snapshot), false);
});

test('a log or a folder that cannot be looked into fails show, and a mailbox whose .git cannot be looked for is refused', async () => {
  const cases = [
    [b => b.log, 0o000, { exitCode: 1, stdout: 'status: failed: internal\n' }],
    [b => b.orchestrator, 0o600, { exitCode: 1, stdout: 'status: failed: internal\n' }],
    [b => b.mailbox, 0o600, refused('run-folder')],
  ];
  for (const [which, mode, expected] of cases) {
    const b = box();
    seed(b, `${line('wait', WAIT)}\n`);
    const file = which(b);
    const kept = fs.statSync(file).mode & 0o777;
    fs.chmodSync(file, mode);
    try {
      // A host that runs as root, or a sandbox that hides permission bits, would look all the same.
      if (!canOpen(b.log)) assert.deepEqual(await status(b, 'show'), expected, path.basename(file));
    } finally {
      fs.chmodSync(file, kept);
    }
  }
});

test('every file the helper opens is closed, also when a call is refused or fails', async () => {
  const lowest = () => {
    const fd = fs.openSync(devNull, 'r');
    fs.closeSync(fd);
    return fd;
  };
  const b = box();
  await status(b, 'resume', '--cause', 'owner');
  const free = lowest();
  await status(b, 'resume', '--cause', 'owner');
  await status(b, 'show');
  await call(b, command(b, 'resume', '--cause', 'owner'), { write: () => 0 });
  await call(b, command(b, 'resume', '--cause', 'owner'), { rename: () => { throw new Error('no'); } });
  swap(b, `/bin/ln ${quote(b.log)} ${quote(path.join(b.base, 'second'))}`);
  assert.deepEqual(await status(b, 'resume', '--cause', 'owner'), refused('hard-link'));
  assert.equal(lowest(), free);
});

// ---- status.mjs only records ----

test('the helper starts no child but ps: no notify helper beside it runs, and the source has one spawn', async () => {
  const b = box();
  const copy = path.join(b.base, 'skill');
  fs.mkdirSync(copy);
  const marker = path.join(b.base, 'notified');
  fs.writeFileSync(path.join(copy, 'notify.mjs'), `import fs from 'node:fs';\nfs.writeFileSync(${JSON.stringify(marker)}, 'ran');\nexport const run = () => {};\n`);
  if (fs.existsSync(HELPER)) fs.copyFileSync(HELPER, path.join(copy, 'status.mjs'));
  cliStub(b);
  const config = path.join(b.base, 'PROJECT.md');
  fs.writeFileSync(config, `Mailbox: ${b.mailbox}\nNotify: pushover\n`);
  const result = await start([path.join(copy, 'status.mjs'), ...command(b, 'wait', '--on', 'owner', '--action', 'dispatch', '--config', config)], { PATH: b.bin });
  assert.equal(result.stdout, 'status: recorded wait 1\n');
  assert.equal(fs.existsSync(marker), false);
  const source = read(HELPER);
  assert.match(source, /from 'node:child_process'/);
  assert.deepEqual(source.match(/\b(spawn|spawnSync|exec|execSync|execFile|execFileSync|fork)\(/g)?.filter(name => name !== 'exec('), ['spawnSync(']);
  assert.ok(!/notify|node:https?|node:net|fetch\(/.test(source));
});

test('no other skill script names the two files', () => {
  const skills = path.join(REPOSITORY, 'skills');
  let scanned = 0;
  for (const skill of fs.readdirSync(skills)) {
    const folder = path.join(skills, skill, 'scripts');
    for (const name of fs.existsSync(folder) ? fs.readdirSync(folder) : []) {
      if (name === 'status.mjs') continue;
      scanned += 1;
      assert.ok(!/run-events\.jsonl|(?<![\w.-])status\.json\b|'status\.json'/.test(read(path.join(folder, name))), `${skill}/${name}`);
    }
  }
  assert.ok(scanned > 0);
});

// ---- A bundle of three or more stages; a process name with a trailing space ----

test('a bundle of three or more known stages records the plan and leaves those stages unbundled', async () => {
  const b = box();
  const stages = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9'].flatMap(id => ['--stage', `${id}:LOW:x`]);
  const result = await status(b, 'plan', '--basis', 'confirmed', '--source', 'sheet', ...stages,
    '--bundle', 'S1+S2+S3', '--bundle', 'S4+S5', '--bundle', 'S6+S7+S8+S9');
  assert.deepEqual(result, recorded('plan', 1));
  assert.deepEqual(events(b)[0]?.stages?.map(({ id, bundle }) => [id, bundle]),
    [['S1', null], ['S2', null], ['S3', null], ['S4', 'S4+S5'], ['S5', 'S4+S5'], ['S6', null], ['S7', null], ['S8', null], ['S9', null]]);
  assert.equal(snapshot(b).damaged_lines, 0);
});

test('a ps executable with a trailing space does not match a client', async () => {
  for (const name of ['/fixtures/codex ', 'claude  ']) {
    assert.deepEqual(await by(box({ rows: [row(PID, 400, 'node'), row(400, 0, name)] })), UNKNOWN('no-client'), JSON.stringify(name));
  }
});

// ---- The documented rules and examples ----

test('docs/status-records.md: the tag grammar is the one the helper holds a line to', async () => {
  const doc = read(path.join(REPOSITORY, 'docs/status-records.md'));
  const block = doc.match(/<!-- grammar: tag -->\n+```text\n([\s\S]*?)\n```/)?.[1] ?? '';
  const patterns = block.split('\n').map(text => new RegExp(text));
  assert.equal(patterns.length, 2);
  const stages = ['PREPARE', 'SURVEY', 'BUILD', 'FIX', 'AUDIT', 'SPEC', 'CODE', 'CONFIRM_FIX', 'DIGEST'];
  const tags = [
    ...stages.map(mode => `p-S1-B-${mode}-r1`), 'p-S1-R-CODE-r10', 'a.b_c-d-S1-B-FIX-r2', `${'a'.repeat(27)}-S1-B-BUILD-r1`,
    `${'a'.repeat(28)}-S1-B-BUILD-r1`, 'p-S1-B-BUILD-r0', 'p-S1-B-BUILD-r01', 'p-S1-X-BUILD-r1', 'p-S1-B-OTHER-r1', 'p-S.1-B-FIX-r1',
    '-S1-B-FIX-r1', 'p q-S1-B-FIX-r1', 'p-S1-B-FIX', 'x',
  ];
  for (const tag of tags) {
    const view = await fold([line('wait', { ...WAIT, tag })]);
    assert.equal(view.damaged_lines === 0, patterns.every(pattern => pattern.test(tag)), tag);
  }
});

test('docs/status-records.md: only an unlisted type that is a string is ignored', async () => {
  const doc = read(path.join(REPOSITORY, 'docs/status-records.md')).replace(/\s+/g, ' ');
  assert.ok(doc.includes('with a `type` that is a string and is not listed'));
  assert.ok(doc.includes('whose `type` is missing or is not a string'));
  const view = await fold([line('later', {}), line(undefined, {}), line(5, {}), line(null, {}), line(['wait'], {})]);
  assert.equal(view.damaged_lines, 4);
  assert.ok(doc.includes('has no `tickets` array'), 'the ledger test holds the behaviour');
});

// The examples.

test('docs/status-records.md: the example log folds to the example status', async () => {
  const doc = read(path.join(REPOSITORY, 'docs/status-records.md'));
  const block = (name, language) => doc.match(new RegExp(`<!-- example: ${name} -->\\n+\`\`\`${language}\\n([\\s\\S]*?)\\n\`\`\``))?.[1] ?? '';
  const log = block('log', 'jsonl');
  const ledger = block('ledger', 'json');
  const expected = block('status', 'json');
  assert.ok(log !== '' && ledger !== '' && expected !== '', 'the three examples are there');
  const view = JSON.parse(expected);
  const b = box();
  b.mailbox = path.join(b.base, view.run);
  fs.mkdirSync(path.join(b.mailbox, 'orchestrator'), { recursive: true });
  fs.writeFileSync(path.join(b.mailbox, 'orchestrator/run-events.jsonl'), `${log}\n`);
  const file = path.join(b.mailbox, 'orchestrator/tickets.json');
  fs.writeFileSync(file, `${ledger}\n`);
  const mtime = new Date(view.ledger_seen.mtime);
  fs.utimesSync(file, mtime, mtime);
  const result = await call(b, command(b, 'show', '--json'), { now: () => new Date(view.updated_at) });
  assert.deepEqual(parsed(result.stdout), view);
  assert.equal(view.damaged_lines, 0);
  assert.deepEqual([...new Set(log.split('\n').map(text => JSON.parse(text).type))].sort(), ['close', 'plan', 'resume', 'wait']);
});
