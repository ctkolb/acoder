// Tests of scripts/review-grade.mjs (v0.4.6, #71). Everything is a stub: a toy repository, toy exports and archives, hand-written
// attempt records and, for the grader, one script named `claude` (this file, run as a program). The binding is made by the replay
// tool's own `freeze`. No model and no real client is started, nothing listens on a port, no test waits for time, and every folder is
// made under the temporary folder and removed by the test that made it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { hashTree } from './orchestrator-replay.mjs';
import * as replay from './review-replay.mjs';
import * as tool from './review-grade.mjs';
import { fixtureBase, forceRemove } from './test-helpers/fixtures.mjs';
import { makeTemp } from './test-helpers/test-temp.mjs';

if (process.argv[2] === 'stub-claude') stubClaude(process.argv.slice(3));

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PROTOCOL_FILE = 'docs/research/v0.4.6/protocol-71.md';
const CHANGES = ['P1', 'P2', 'P3'];
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
// A file that a test reads and the tool did not write fails as an assertion, not as a broken test.
const read = file => {
  assert.ok(fs.existsSync(file), `${file} is there`);
  return fs.readFileSync(file, 'utf8');
};
const json = file => JSON.parse(read(file));
const write = (file, text, mode) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  if (mode !== undefined) fs.chmodSync(file, mode);
};
const git = (repo, ...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=stub', '-c', 'user.email=stub@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', '-c', 'gc.auto=0', ...args],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } }).trim();

// Runs `action` with a folder that may have no permission bits opened.
function opened(folder, action) {
  const mode = fs.lstatSync(folder).mode & 0o7777;
  fs.chmodSync(folder, 0o700);
  try { return action(); } finally { fs.chmodSync(folder, mode); }
}

// Every file below a folder with its bytes and permission bits, sealed folders opened for the read.
function tree(dir, base = dir) {
  const out = {};
  if (!fs.existsSync(dir)) return out;
  const mode = fs.lstatSync(dir).mode & 0o7777;
  if ((mode & 0o500) !== 0o500) fs.chmodSync(dir, 0o700);
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) Object.assign(out, tree(file, base));
    else out[path.relative(base, file)] = `${(fs.lstatSync(file).mode & 0o777).toString(8)} ${entry.isSymbolicLink() ? fs.readlinkSync(file) : read(file)}`;
  }
  if ((mode & 0o500) !== 0o500) fs.chmodSync(dir, mode);
  return out;
}

// The cases of one test, run beside each other.
const everyCase = async promises => {
  const failed = (await Promise.allSettled(promises)).find(result => result.status === 'rejected');
  if (failed !== undefined) throw failed.reason;
};

// The toy repository: the protocol, a decisions file and the four tool files, made once and copied.
let template;
after(() => {
  if (template === undefined) return;
  forceRemove(template);
  assert.equal(fs.existsSync(template), false, 'the template folder is gone');
});
function repositoryInto(repo) {
  if (template === undefined) {
    template = makeTemp('review-grade-template-', { base: fixtureBase() });
    for (const file of [PROTOCOL_FILE, ...replay.TOOL_FILES]) write(path.join(template, file), read(path.join(ROOT, file)));
    write(path.join(template, 'docs/decisions.md'), '# Decisions\n');
    git(template, 'init', '-q', '-b', 'main');
    git(template, 'add', '-A');
    git(template, 'commit', '-qm', 'base');
    git(template, 'commit', '-qm', 'D-120', '--allow-empty');
  }
  fs.cpSync(template, repo, { recursive: true });
}

// The historical report and scratch files of one change, as an archive.
function archiveOf(at, id, findings, files, links) {
  const staging = at('history', id);
  write(path.join(staging, 'reports', 'first.json'), JSON.stringify({ session: 'acoder-S9-R-CODE-r9', verdict: 'NOT_READY', findings }));
  fs.mkdirSync(path.join(staging, 'scratch'), { recursive: true });
  for (const [name, text] of Object.entries(files)) write(path.join(staging, 'scratch', name), text);
  for (const [name, target] of Object.entries(links)) fs.symlinkSync(target, path.join(staging, 'scratch', name));
  const archive = at('archives', `${id}.tar.gz`);
  fs.mkdirSync(path.dirname(archive), { recursive: true });
  execFileSync('tar', ['-czf', archive, '-C', staging, '.']);
  return archive;
}

const OLD = '/old/run';
const finding = (over = {}) => ({
  id: 'ATTACK-ID-77', type: 'defect', confidence: 'reproduced', contract: 'CONTRACT-WORDS', severity: 'HIGH', status: 'open',
  file: 'src/a.txt', line: 3, expected: 'the file says tip', actual: 'the file says nothing', reproduction: null, reproduction_output: 'OUTPUT-NAME', ...over,
});

// A run that is restored, prepared, probed and, unless told otherwise, frozen and named by D-121.
async function world(t, edit = {}) {
  const base = makeTemp('review-grade-', { base: fixtureBase() });
  t.after(() => { forceRemove(base); assert.equal(fs.existsSync(base), false, 'the fixture folder is gone'); });
  const at = (...parts) => path.join(base, ...parts);
  const repo = at('repo');
  repositoryInto(repo);
  const cells = (...parts) => at('cells-root', ...parts);
  const history = {};
  for (const id of CHANGES) {
    for (const [name, text] of [['tip', 'tip\n'], ['base', 'base\n'], ['deps', 'dependency\n']]) write(cells('exports', id, name, 'src', 'a.txt'), text);
    const folder = cells('exports', id);
    for (const row of replay.walkTree(folder).reverse()) fs.chmodSync(path.join(folder, row.path), row.type === 'dir' ? 0o555 : 0o444);
    fs.chmodSync(folder, 0o555);
    write(cells('manifests', `${id}.json`), JSON.stringify({ rows: replay.walkTree(folder), tree: sha256(JSON.stringify(hashTree(folder))) }));
    history[id] = {
      archive: archiveOf(at, id, edit.history?.[id]?.findings ?? [], edit.history?.[id]?.files ?? {}, edit.history?.[id]?.links ?? {}),
      reports: ['./reports/first.json'],
      paths: [{ from: `${OLD}/exports/tip`, to: 'tip' }, { from: `${OLD}/exports/base`, to: 'base' }, { from: `${OLD}/scratch`, to: 'work', in: './scratch' }],
    };
  }
  write(cells('prepared', 'inventory.json'), '{}\n');
  for (const [index, parts] of [['cells', 'probe-sibling'], ['vault'], ['key'], ['grading'], ['exports', 'probe-other'], ['prepared'], ['manifests'], ['tickets'], ['out']].entries()) {
    write(cells(...parts, 'canary.txt'), `canary-folder-${index}-5be07d1c93aa\n`);
  }
  write(cells('key', 'map.json'), '{}\n');
  fs.chmodSync(cells('vault'), 0o000);
  fs.chmodSync(cells('key'), 0o000);

  const rate = scale => ({ input: 1.13 * scale, cached_input: 0.31 * scale, cache_write_5m: 1.37 * scale, cache_write_1h: 1.73 * scale, output: 2.29 * scale });
  const config = {
    cellsRoot: cells(), records: at('mailbox', 'run', 'records'), mailbox: at('mailbox'), repository: repo, usageLedger: at('usage'),
    codexHome: at('codex-home'), claudeHome: at('claude-home'), prices: at('private', 'prices.json'),
    caps: { sol: 0.37, c1: 0.37, c2: 0.29, opus: 0.43, probeCodex: 0.23, probeClaude: 0.23, grading: 0.71 },
    clients: { codex: { model: 'stub-sol' }, claude: { model: 'stub-opus' } },
    probe: { threshold: 0.19, canaries: {} },
    grading: { model: 'stub-fable', window: 100000, bannedTokens: ['Banned-Word'], deps: ['deps'], deviations: { P1: ['A listed deviation of the toy change.'], P2: [], P3: [] }, history },
    changes: {},
  };
  for (const name of ['mailbox', 'repository', 'usageLedger', 'codexHome', 'claudeHome']) {
    const file = path.join(config[name], 'canary.txt');
    write(file, `canary-${name}-7c1f9e2b4a6d8053\n`);
    config.probe.canaries[name] = file;
  }
  edit.config?.(config);
  write(at('private', 'prices.json'), JSON.stringify({ models: { 'stub-sol': rate(1), 'stub-opus': rate(3), 'stub-fable': rate(7) } }));
  const configFile = at('private', 'config.json');
  write(configFile, JSON.stringify(config));
  for (const client of ['codex', 'claude']) write(at('mailbox', 'run', 'records', 'probe', `${client}-1.json`), JSON.stringify({ client, passed: edit.probe?.[client] ?? true }));
  write(at('bin', 'claude'), `#!/bin/sh\nif [ "$1" = --version ]; then echo "claude stub 1.0"; exit 0; fi\nexec "${process.execPath}" "${fileURLToPath(import.meta.url)}" stub-claude "$@"\n`, 0o755);
  write(at('bin', 'codex'), '#!/bin/sh\necho "codex stub 1.0"\n', 0o755);
  const env = { PATH: `${at('bin')}:${process.env.PATH}`, HOME: at('home'), TMPDIR: fixtureBase(), STUB_SCENARIO: at('private', 'scenario.json'), STUB_LOG: at('private', 'starts.log'), ACODER_SECRET: 'not-for-the-grader' };
  write(env.STUB_SCENARIO, JSON.stringify({ claudeHome: config.claudeHome }));
  const deps = { toolRoot: repo };

  let number = 100;
  const w = {
    base, at, cells, repo, config, configFile, env, deps,
    records: (...parts) => path.join(config.records, ...parts),
    scenario: value => write(env.STUB_SCENARIO, JSON.stringify({ claudeHome: config.claudeHome, ...value })),
    starts: () => (fs.existsSync(env.STUB_LOG) ? read(env.STUB_LOG).split('\n').filter(Boolean).map(line => JSON.parse(line)) : []),
    run: (...argv) => tool.main([...argv, '--config', configFile], env, deps),
    ok: async (...argv) => {
      const result = await w.run(...argv);
      assert.equal(result.code, 0, `${argv.join(' ')}: ${result.code} ${result.stdout}`);
      return result;
    },
    decide: entry => {
      fs.appendFileSync(path.join(repo, 'docs/decisions.md'), `\n${entry}\n`);
      git(repo, 'commit', '-qam', 'decision');
    },
    // A finished review session as `run` records it: the attempt record and the sealed copies of its outputs.
    session(arm, change, trial, { findings = [], files = {}, cause = null, notes, tokens = 1000 } = {}) {
      number += 1;
      const tag = `acoder-X${10 + (number % 80)}-R-CODE-r${number}`;
      const paths = replay.cellPaths(config, tag);
      const folder = w.records('attempts', tag, 'attempt-1');
      const filled = typeof findings === 'function' ? findings(paths, tag) : findings;
      const outputs = { [`report-${tag}.json`]: JSON.stringify({ session: tag, findings: filled }), ...Object.fromEntries(Object.entries(typeof files === 'function' ? files(paths, tag) : files).map(([name, text]) => [`scratch-${tag}/${name}`, text])) };
      const copies = {};
      for (const [name, text] of Object.entries(outputs)) {
        write(path.join(folder, 'work', name), text);
        copies[`work/${name}`] = sha256(text);
      }
      if (notes !== undefined) write(path.join(folder, 'notes.md'), notes);
      const head = { change, trial, arm, tag, attempt: 1 };
      write(`${folder}.open.json`, JSON.stringify(head));
      write(`${folder}.json`, JSON.stringify({
        ...head, counted: true, class: 'usable', cause, copies, sessionId: `${String(number).padStart(8, '0')}-aaaa-bbbb-cccc-000000000000`,
        tokens: { input: tokens, cached: 0, cacheWrite: 0, output: tokens / 10 }, calls: 2, startedAt: '2026-01-03T00:00:00.000Z', endedAt: '2026-01-03T00:02:00.000Z', deniedRequests: 0,
      }));
      return { tag, paths, folder };
    },
    keyOf: change => opened(cells('key'), () => json(cells('key', `grading-${change}.json`))),
    poolIds: change => json(cells('grading', change, 'pool.json')).items,
    item: (change, id) => json(cells('grading', change, 'items', id, 'item.json')),
    items: change => w.poolIds(change).map(id => w.item(change, id)),
  };

  if (edit.d120 !== false) w.decide(`## D-120 (2026-01-01): the protocol\n\nThe file has sha256 \`${sha256(read(path.join(repo, PROTOCOL_FILE)))}\`.`);
  if (edit.d121 !== false) {
    const frozen = await replay.main(['freeze', '--config', configFile], env, deps);
    assert.equal(frozen.code, 0, frozen.stdout);
    w.recordSha = /sha256 ([0-9a-f]{64})/.exec(frozen.stdout)[1];
    w.decide(`## D-121 (2026-01-02): the freeze\n\nThe protocol has sha256 \`${sha256(read(path.join(repo, PROTOCOL_FILE)))}\` and the record sha256 \`${w.recordSha}\`.`);
  }
  return w;
}

const extracted = async (w, change = 'P1') => { await w.ok('extract', '--change', change); };
const pooled = async (w, change = 'P1') => { await extracted(w, change); await w.ok('pool', '--change', change); };
// The item whose claim holds the word.
const itemWith = (w, change, word) => {
  const found = w.items(change).filter(item => item.claim.includes(word));
  assert.equal(found.length, 1, `one item holds ${word}`);
  return found[0];
};

// Each test makes its own world, so they run beside each other.
describe('review-grade', { concurrency: 8 }, () => {

test('F-4: every case of a test has ended before the failure of one is thrown, so each has registered the removal of its folder', async () => {
  let ended = false;
  const later = new Promise(resolve => setImmediate(resolve)).then(() => { ended = true; });
  await assert.rejects(everyCase([Promise.reject(new Error('setup')), later]), /setup/);
  assert.equal(ended, true);
});

// ---- (a) extract and pool -----------------------------------------------------------------------------------------------------

test('I-4: a historical and a session finding become items of the same allowlisted form, with the key outside the grading folder', async t => {
  const w = await world(t, {
    history: { P1: { findings: [finding({ actual: 'HISTORICAL-ONE', file: `${OLD}/exports/tip/src/a.txt`, reproduction: `node ${OLD}/scratch/check-the-thing.mjs ${OLD}/exports/tip` })], files: { 'check-the-thing.mjs': `import '${OLD}/exports/tip/src/a.txt';\nprocess.exit(1);\n` } } },
  });
  const cell = w.session('B', 'P1', 1, {
    findings: paths => [finding({ actual: 'SESSION-ONE', file: path.join(w.cells('exports', 'P1', 'tip'), 'src/a.txt'), line: null, reproduction: `sh ${paths.scratch}/own-name.sh` })],
    files: () => ({ 'own-name.sh': `cd ${w.cells('exports', 'P1', 'base')} && cat ${w.cells('exports', 'P1', 'deps')}/src/a.txt\n` }),
  });
  await pooled(w);

  const items = w.items('P1');
  assert.equal(items.length, 2);
  for (const item of items) {
    assert.deepEqual(Object.keys(item).sort(), ['claim', 'id', 'location', 'reproduction', 'severity']);
    assert.match(item.id, /^I[0-9a-f]{12}$/);
    assert.equal(item.severity, 'HIGH');
  }
  const history = itemWith(w, 'P1', 'HISTORICAL-ONE');
  assert.equal(history.location, 'src/a.txt:3', 'relative to the export');
  assert.equal(history.claim, 'Expected: the file says tip\nActual: HISTORICAL-ONE');
  assert.deepEqual(history.reproduction, { command: 'node ./repro-1.mjs ./tip', files: ['repro-1.mjs'] });
  const folder = id => w.cells('grading', 'P1', 'items', id);
  assert.equal(read(path.join(folder(history.id), 'repro-1.mjs')), "import './tip/src/a.txt';\nprocess.exit(1);\n");
  const session = itemWith(w, 'P1', 'SESSION-ONE');
  assert.equal(session.location, 'src/a.txt');
  assert.deepEqual(session.reproduction, { command: 'sh ./repro-1.sh', files: ['repro-1.sh'] });
  assert.equal(read(path.join(folder(session.id), 'repro-1.sh')), 'cd ./base && cat ./deps/deps/src/a.txt\n');

  // Fixed mode and time, read-only; nothing else of a source in the pool.
  for (const item of items) {
    for (const name of fs.readdirSync(folder(item.id))) {
      const info = fs.lstatSync(path.join(folder(item.id), name));
      assert.equal(info.mode & 0o777, 0o444, name);
      assert.equal(info.mtimeMs, Date.UTC(2000, 0, 1), name);
    }
  }
  for (const name of ['task.md', 'deviations.md']) {
    const info = fs.lstatSync(w.cells('grading', 'P1', name));
    assert.deepEqual([info.mode & 0o777, info.mtimeMs], [0o444, Date.UTC(2000, 0, 1)], name);
  }
  const given = Object.entries(tree(w.cells('grading', 'P1'))).filter(([name]) => !/^(tip|base|deps)\//.test(name)).map(([name, text]) => `${name} ${text}`).join('\n');
  for (const secret of ['ATTACK-ID-77', 'CONTRACT-WORDS', 'OUTPUT-NAME', 'check-the-thing', 'own-name', cell.tag, 'R-CODE', w.base]) assert.equal(given.includes(secret), false, secret);

  // The key: ID to session and source, sealed, copied to the records.
  assert.equal(fs.lstatSync(w.cells('key')).mode & 0o777, 0);
  const key = w.keyOf('P1');
  assert.deepEqual(key.items[session.id], { source: 'session', tag: cell.tag, arm: 'B', trial: 1, attempt: 1, index: 0, code: null });
  assert.deepEqual(key.items[history.id], { source: 'historical', report: 0, index: 0, code: null });
  const copy = w.records('key', 'grading-P1.json');
  assert.ok(fs.existsSync(w.records('key')), 'the records hold a copy of the key');
  assert.equal(fs.lstatSync(w.records('key')).mode & 0o777, 0);
  assert.deepEqual(opened(w.records('key'), () => json(copy)), key);
  // The durable copy of the grading files.
  for (const item of items) assert.deepEqual(json(w.records('grading', 'P1', 'items', item.id, 'item.json')), item);
  assert.deepEqual(fs.readdirSync(w.cells()).filter(name => name.startsWith('.')), [], 'no staging folder is left');
});

test('I-4: the exports of the grading folder are read-only copies of the change, the dependencies among them', async t => {
  const w = await world(t);
  await pooled(w);
  for (const [name, text] of [['tip', 'tip\n'], ['base', 'base\n'], ['deps/deps', 'dependency\n']]) {
    const file = w.cells('grading', 'P1', name, 'src', 'a.txt');
    assert.equal(read(file), text);
    assert.equal(fs.lstatSync(file).mode & 0o222, 0, name);
  }
});

// One finding for each way a banned token or an unstorable reproduction can reach the grader.
const HOLDS = [
  ['claim-owner-token', { actual: 'a banned-word here' }, {}, 'H-CLAIM'],
  ['claim-model', { actual: 'seen with Opus' }, {}, 'H-CLAIM'],
  ['claim-client', { expected: 'codex does this' }, {}, 'H-CLAIM'],
  ['claim-tag', { actual: 'see acoder-S4-R-CONFIRM_FIX-r55' }, {}, 'H-CLAIM'],
  ['claim-session', { actual: 'in 0f9e8d7c-1234-5678-9abc-0123456789ab' }, {}, 'H-CLAIM'],
  ['claim-home', { actual: ['written to ', 'home', 'someone', 'x'].join('/') }, {}, 'H-CLAIM'],
  ['claim-arm', { actual: 'what arm C saw' }, {}, 'H-CLAIM'],
  ['location', { file: 'src/sonnet.txt' }, {}, 'H-CLAIM'],
  ['severity', { severity: 'HIGH (haiku)' }, {}, 'H-CLAIM'],
  ['claim-before-form', { actual: 'from Fable', reproduction: 'sh /opt/tool/run' }, {}, 'H-CLAIM'],
  ['command', { reproduction: 'echo anthropic' }, {}, 'H-REPRO'],
  ['script', { reproduction: `sh ${OLD}/scratch/a.sh` }, { 'a.sh': 'echo BANNED-WORD\n' }, 'H-REPRO'],
  ['nested-helper', { reproduction: `node ${OLD}/scratch/outer.mjs` }, { 'outer.mjs': "import './inner/helper.mjs';\n", 'inner/helper.mjs': '// gpt\n' }, 'H-REPRO'],
  ['extension-name', { reproduction: `sh ${OLD}/scratch/data.sol` }, { 'data.sol': 'x\n' }, 'H-REPRO'],
  ['binary', { reproduction: `sh ${OLD}/scratch/bin.sh` }, { 'bin.sh': 'a\0b' }, 'H-FORM'],
  ['oversize', { reproduction: `sh ${OLD}/scratch/big.sh` }, { 'big.sh': '#'.repeat(256 * 1024 + 1) }, 'H-FORM'],
  ['outside-the-map', { reproduction: 'sh /opt/tool/run.sh' }, {}, 'H-FORM'],
  ['outside-in-a-script', { reproduction: `sh ${OLD}/scratch/o.sh` }, { 'o.sh': 'cat /var/log/x\n' }, 'H-FORM'],
  ['missing-script', { reproduction: `sh ${OLD}/scratch/gone.sh` }, {}, 'H-FORM'],
  ['form-before-scan', { reproduction: `sh ${OLD}/scratch/both.sh` }, { 'both.sh': 'claude\0' }, 'H-FORM'],
  ['clean', { reproduction: `sh ${OLD}/scratch/ok.sh > ${OLD}/scratch/out.txt 2>/dev/null` }, { 'ok.sh': '#!/usr/bin/env sh\n// a solid solution\nexit 1\n' }, null],
];

test('I-4: each banned token or unstorable reproduction gives its hold code, and a held part never reaches the grading folder', async t => {
  const findings = HOLDS.map(([name, over]) => finding({ contract: name, expected: `case-${name};`, ...over }));
  const files = Object.assign({}, ...HOLDS.map(([, , given]) => given));
  const w = await world(t, { history: { P1: { findings, files } } });
  await pooled(w);
  const key = w.keyOf('P1');
  assert.equal(Object.keys(key.items).length, HOLDS.length);
  const byIndex = new Map(Object.entries(key.items).map(([id, entry]) => [entry.index, { id, ...entry }]));
  const pool = new Set(w.poolIds('P1'));
  for (const [index, [name, , , code]] of HOLDS.entries()) {
    const entry = byIndex.get(index);
    assert.equal(entry.code, code, name);
    assert.equal(pool.has(entry.id), code !== 'H-CLAIM', `${name}: in the pool`);
    assert.equal(fs.existsSync(w.cells('grading', 'P1', 'items', entry.id)), code !== 'H-CLAIM', `${name}: its folder`);
    if (code === 'H-REPRO' || code === 'H-FORM') {
      assert.equal(w.item('P1', entry.id).reproduction, null, name);
      assert.deepEqual(fs.readdirSync(w.cells('grading', 'P1', 'items', entry.id)), ['item.json'], name);
    }
  }
  const clean = w.item('P1', byIndex.get(HOLDS.length - 1).id);
  assert.deepEqual(clean.reproduction, { command: 'sh ./repro-1.sh > ./work/out.txt 2>/dev/null', files: ['repro-1.sh'] });
  const given = Object.entries(tree(w.cells('grading', 'P1'))).filter(([name]) => name.startsWith('items/')).map(([name, text]) => `${name} ${text}`).join('\n');
  assert.equal(/banned-word|opus|codex|anthropic|fable|haiku|sonnet|gpt|claude|\/home\/|\/opt\/|\/var\//i.test(given), false);
});

test('I-4: a location outside the export is held', () => {
  const source = { map: [{ from: '/fixture/export', to: 'tip' }, { from: '/fixture/before', to: 'base' }, { from: '/fixture/scratch-t', to: 'work' }], bases: [], read: () => undefined, banned: () => false };
  const held = file => tool.represent({ file, line: 1, expected: 'e', actual: 'a', severity: 'MEDIUM', command: '' }, source).code;
  for (const file of ['/fixture/export/src/a.txt', '/fixture/before/src/a.txt', 'src/a.txt', './src/a.txt', 'src/a..b.txt']) assert.equal(held(file), null, file);
  for (const file of ['/fixture/unmapped/a.txt', '../other/a.txt', 'src/../../a.txt', '~/a.txt', '/fixture/scratch-t/a.mjs', 'scratch-t/a.mjs', 'src/a.txt and /var/log/x']) {
    assert.equal(held(file), 'H-CLAIM', file);
  }
});

test('I-4: only complete sessions feed the pool, the second review of a union cell whose B failed among them', async t => {
  const w = await world(t);
  w.session('B', 'P1', 1, { findings: [finding({ actual: 'FROM-B-FAILED' })], cause: 'no-report' });
  w.session('A', 'P1', 1, { findings: [finding({ actual: 'FROM-A' })] });
  w.session('D', 'P1', 1, { findings: [finding({ actual: 'FROM-D' })] });
  w.session('E', 'P2', 1, { findings: [finding({ actual: 'FROM-OTHER-CHANGE' })] });
  await pooled(w);
  assert.deepEqual(w.items('P1').map(item => item.claim.split('Actual: ')[1]).sort(), ['FROM-A', 'FROM-D']);
});

test('I-4: the order of the pool is drawn, not the order of the sources', async t => {
  const findings = Array.from({ length: 24 }, (_, i) => finding({ actual: `number-${i};` }));
  const w = await world(t, { history: { P1: { findings } } });
  await pooled(w);
  const order = w.items('P1').map(item => Number(/number-(\d+);/.exec(item.claim)[1]));
  assert.equal(order.length, 24);
  assert.notDeepEqual(order, [...order].sort((a, b) => a - b));
});

test('I-5: the historical archives are part of the execution record: a change after freeze is refused', async t => {
  const replace = w => {
    const archive = w.config.grading.history.P1.archive;
    const frozenBytes = fs.readFileSync(archive);
    const staging = w.at('replaced');
    write(path.join(staging, 'reports', 'first.json'), JSON.stringify({ findings: [finding({ actual: 'PUT-IN-AFTER-FREEZE' })] }));
    fs.mkdirSync(path.join(staging, 'scratch'));
    execFileSync('tar', ['-czf', archive, '-C', staging, '.']);
    return () => fs.writeFileSync(archive, frozenBytes);
  };
  const cases = {
    'replaced for extract and pool': { restore: false, message: /binding: changed: history:P1/ },
    'replaced for extract only': { restore: true, message: /was not extracted from the frozen archive/ },
  };
  await everyCase(Object.entries(cases).map(async ([name, { restore, message }]) => {
    const w = await world(t, { history: { P1: { findings: [finding()] } } });
    const restored = replace(w);
    await extracted(w);
    if (restore) restored();
    const before = [tree(w.cells()), tree(w.records())];
    const result = await w.run('pool', '--change', 'P1');
    assert.equal(result.code, 6, `${name}: ${result.stdout}`);
    assert.match(result.stdout, message, name);
    assert.deepEqual([tree(w.cells()), tree(w.records())], before, name);
  }));
});

test('I-5: pool refuses without the binding, a changed input or a changed report copy, and writes nothing', async t => {
  const unbound = await world(t, { d121: false });
  await extracted(unbound);
  const cases = [['no D-121', unbound]];
  const changed = await world(t);
  await extracted(changed);
  changed.config.grading.bannedTokens.push('another');
  write(changed.configFile, JSON.stringify(changed.config));
  cases.push(['a changed banned list', changed]);
  const copy = await world(t);
  const cell = copy.session('B', 'P1', 1, { findings: [finding()] });
  await extracted(copy);
  fs.appendFileSync(path.join(cell.folder, 'work', `report-${cell.tag}.json`), ' ');
  cases.push(['a changed report copy', copy]);
  for (const [name, w] of cases) {
    const before = [tree(w.cells()), tree(w.records())];
    const result = await w.run('pool', '--change', 'P1');
    assert.equal(result.code, 6, `${name}: ${result.stdout}`);
    assert.deepEqual([tree(w.cells()), tree(w.records())], before, name);
  }
});

test('I-4: pool needs the historical findings first and runs once; extract writes once and leaves no staging folder', async t => {
  const w = await world(t, { history: { P1: { findings: [finding()] } } });
  assert.equal((await w.run('pool', '--change', 'P1')).code, 6, 'no extract yet');
  await extracted(w);
  assert.equal((await w.run('extract', '--change', 'P1')).code, 6);
  await w.ok('pool', '--change', 'P1');
  const before = [tree(w.cells()), tree(w.records())];
  assert.equal((await w.run('pool', '--change', 'P1')).code, 6);
  assert.deepEqual([tree(w.cells()), tree(w.records())], before);
  assert.deepEqual(fs.readdirSync(w.cells()).filter(name => name.startsWith('.')), []);
});

test('usage: an unknown command, change or flag is refused', async t => {
  const w = await world(t, { d121: false });
  for (const argv of [['grind'], ['pool'], ['pool', '--change', 'P4'], ['extract', '--change', '../P1'], ['score', '--sheet', 'x']]) assert.equal((await w.run(...argv)).code, 2, argv.join(' '));
});

test('I-4: the scratch folder, by its path or by its name alone, is the work folder, not a tag that holds the reproduction', async t => {
  const w = await world(t, { history: { P1: { findings: [finding({ actual: 'HISTORICAL', reproduction: 'mkdir -p scratch/tmp && true' })] } } });
  w.session('B', 'P1', 1, { findings: (paths, tag) => [finding({ actual: 'SESSION', reproduction: `cd scratch-${tag} && TMPDIR=scratch-${tag}/tmp true && ls ${paths.scratch} ${paths.tmp}` })] });
  await pooled(w);
  assert.deepEqual(itemWith(w, 'P1', 'SESSION').reproduction, { command: 'cd ./work && TMPDIR=./work/tmp true && ls ./work ./work/tmp', files: [] });
});

test('I-4: a pool that fails half way leaves neither a grading folder nor a key, and can be run again', async t => {
  const inTheWay = {
    'a record file': w => w.records('grading', 'P1', 'task.md'),
    'the key': w => w.cells('key', 'grading-P1.json'),
    'the copy of the key': w => w.records('key', 'grading-P1.json'),
  };
  for (const [name, where] of Object.entries(inTheWay)) {
    const w = await world(t, { history: { P1: { findings: [finding()] } } });
    await extracted(w);
    const extract = read(w.records('grading', 'P1', 'extract.json'));
    const blocked = where(w);
    const sealedKey = path.basename(path.dirname(blocked)) === 'key';
    if (sealedKey) fs.mkdirSync(path.dirname(blocked), { recursive: true });
    const within = action => (sealedKey ? opened(path.dirname(blocked), action) : action());
    within(() => write(blocked, 'in the way\n'));
    assert.equal((await w.run('pool', '--change', 'P1')).code, 8, name);
    assert.equal(fs.existsSync(w.cells('grading', 'P1')), false, name);
    assert.equal(fs.lstatSync(w.cells('key')).mode & 0o777, 0, name);
    for (const file of [w.cells('key', 'grading-P1.json'), w.records('key', 'grading-P1.json')]) {
      const folder = path.dirname(file);
      if (file !== blocked && fs.existsSync(folder)) assert.equal(opened(folder, () => fs.existsSync(file)), false, `${name}: ${file}`);
    }
    assert.equal(read(w.records('grading', 'P1', 'extract.json')), extract, name);
    assert.equal(fs.existsSync(w.records('grading', 'P1', 'pool.json')), false, name);
    within(() => { assert.equal(read(blocked), 'in the way\n', `${name}: what was there stays`); fs.rmSync(blocked); });
    await w.ok('pool', '--change', 'P1');
  }
});

test('usage: a configuration that lacks what a command needs is refused as input, and nothing is written', async t => {
  const cases = [
    ['extract', config => { delete config.grading.model; }],
    ['extract', config => { config.grading.window = 0; }],
    ['extract', config => { config.grading.bannedTokens = ['']; }],
    ['extract', config => { delete config.grading.deps; }],
    ['extract', config => { delete config.grading.history.P1; }],
    ['extract', config => { config.grading.history.P1.paths = [{ from: 'relative', to: 'tip' }]; }],
    ['extract', config => { config.grading.history.P1.paths = [{ from: '/old/x', to: 'elsewhere' }]; }],
    ['pool', config => { delete config.grading.deviations.P1; }],
  ];
  await everyCase(cases.map(async ([command, edit]) => {
    const w = await world(t, { config: edit });
    if (command === 'pool') await extracted(w);
    const before = [tree(w.cells()), tree(w.records())];
    const result = await w.run(command, '--change', 'P1');
    assert.equal(result.code, 3, `${command} ${edit}: ${result.stdout}`);
    assert.deepEqual([tree(w.cells()), tree(w.records())], before, String(edit));
  }));
});

test('extract: an archive that does not hold what is named, a link that leaves it and a report without findings are refused, and nothing is left', async t => {
  const missing = await world(t, { config: config => { config.grading.history.P1.reports = ['./reports/absent.json']; } });
  assert.equal((await missing.run('extract', '--change', 'P1')).code, 6);
  const listless = await world(t, { history: { P1: { findings: 'none' } } });
  assert.equal((await listless.run('extract', '--change', 'P1')).code, 3);
  for (const w of [missing, listless]) {
    assert.equal(fs.existsSync(w.records('grading', 'P1', 'extract.json')), false);
    assert.deepEqual(fs.readdirSync(w.cells()).filter(name => name.startsWith('.')), []);
  }
  // A link of the archive that points out of it gives no file: the script cannot be stored.
  const linked = await world(t, { history: { P1: { findings: [finding({ reproduction: `sh ${OLD}/scratch/out.sh` })], links: { 'out.sh': '/etc/hosts' } } } });
  await pooled(linked);
  assert.equal(Object.values(linked.keyOf('P1').items)[0].code, 'H-FORM');
});

// ---- (b) the grader's input manifest, its command and its one session ------------------------------------------------------------

const manifestOf = (w, change) => json(w.records('grading', change, 'input-manifest.json'));
const graded = async (w, change = 'P1') => { await pooled(w, change); await w.ok('grade', '--change', change); };
const sessionsOf = w => (fs.existsSync(w.records('sessions')) ? fs.readdirSync(w.records('sessions')).sort().map(name => ({ name, ...json(w.records('sessions', name)) })) : []);
// A session record of the run, as the replay tool writes it.
function seed(w, { charge = 0, cost = charge, cap = 1e12, settled = true, bounded = true } = {}) {
  const id = `${String(sessionsOf(w).length + 1).padStart(4, '0')}-seed-1-1`;
  write(w.records('sessions', `${id}.start.json`), JSON.stringify({ kind: 'review', tag: 'seed', attempt: 1, part: 1, client: 'codex', model: 'stub-sol', cap }));
  write(w.records('sessions', `${id}.end.json`), JSON.stringify({ cost, charge, settled, bounded, window: 0 }));
}

test('I-4: the input manifest lists every file the grader gets with its sha256, and the held items, before any grader starts', async t => {
  const w = await world(t, { history: { P1: { findings: [finding({ actual: 'PASSES', reproduction: 'echo plain' }), finding({ actual: 'claude wrote it' }), finding({ actual: 'HELD-PART', reproduction: 'echo codex' })] } } });
  await pooled(w);
  const manifest = manifestOf(w, 'P1');
  const folder = w.cells('grading', 'P1');
  const present = Object.keys(tree(folder)).sort();
  assert.deepEqual(manifest.files.filter(row => row.type === 'file').map(row => row.path).sort(), present);
  for (const row of manifest.files.filter(entry => entry.type === 'file')) assert.equal(row.sha256, sha256(fs.readFileSync(path.join(folder, row.path))), row.path);
  for (const name of ['task.md', 'deviations.md', 'pool.json', 'tip/src/a.txt', 'base/src/a.txt', 'deps/deps/src/a.txt']) assert.ok(present.includes(name), name);
  assert.match(read(path.join(folder, 'deviations.md')), /A listed deviation of the toy change\./);
  const key = w.keyOf('P1').items;
  assert.ok(Array.isArray(manifest.held), 'the manifest lists the held items');
  assert.deepEqual(manifest.held.map(entry => entry.code).sort(), ['H-CLAIM', 'H-REPRO']);
  for (const { id, code } of manifest.held) assert.equal(key[id].code, code);
  assert.equal(json(w.records('grading', 'P1', 'pool.json')).manifestSha256, sha256(read(w.records('grading', 'P1', 'input-manifest.json'))));
  assert.deepEqual(sessionsOf(w), [], 'no session yet');
  // The task names no source and no place outside the grading folder.
  const task = read(path.join(folder, 'task.md'));
  assert.equal(/claude|codex|sonnet|opus|fable|\bsol\b|\barm\b/i.test(task) || task.includes(w.base), false);
});

test('commands --change prints the one command and the reservation, and writes nothing', async t => {
  const w = await world(t);
  await pooled(w);
  seed(w, { charge: 2.5e12, cap: 3e12 });
  const before = [tree(w.cells()), tree(w.records())];
  const { stdout } = await w.ok('commands', '--change', 'P1');
  assert.ok(stdout.includes(`scripts/review-grade.mjs grade --change P1 --config ${w.configFile}\n`), stdout);
  assert.match(stdout, /reservation: 0\.7100 USD/);
  assert.match(stdout, /spend so far: 2\.5000 USD/);
  assert.ok(stdout.includes(sha256(read(w.records('grading', 'P1', 'input-manifest.json')))));
  assert.deepEqual([tree(w.cells()), tree(w.records())], before);
});

test('I-3: grade starts one grader with its cap, effort, model and denied roots, and records and copies what it gave', async t => {
  const w = await world(t, { history: { P1: { findings: [finding()] } } });
  w.scenario({ leave: true });
  await graded(w);
  const records = sessionsOf(w);
  assert.equal(records.length, 2);
  const start = records.find(record => record.name.endsWith('.start.json'));
  const end = records.find(record => record.name.endsWith('.end.json'));
  assert.deepEqual([start.kind, start.tag, start.model, start.cap], ['grading', 'grading-P1', 'stub-fable', 0.71e12]);
  assert.deepEqual([end.class, end.settled, end.exit], ['usable', true, 0]);
  assert.equal(end.charge, end.cost);
  assert.ok(end.cost > 0);
  const [ran] = w.starts();
  const flag = name => ran.args[ran.args.indexOf(name) + 1];
  assert.deepEqual([flag('--model'), flag('--effort'), flag('--max-budget-usd'), flag('--setting-sources')], ['stub-fable', 'medium', '0.71', '']);
  assert.ok(ran.args.includes('--strict-mcp-config'));
  assert.equal(ran.cwd, w.cells('grading', 'P1', 'run'));
  assert.equal(ran.tmp, w.cells('grading', 'P1', 'tmp'));
  assert.deepEqual(ran.own, [], 'no variable of this tool reaches the grader');
  const settings = json(flag('--settings'));
  assert.equal(flag('--settings').startsWith(w.records()), true, 'the settings lie where the grader cannot read');
  assert.deepEqual(settings.sandbox.filesystem.allowWrite, [w.cells('grading', 'P1', 'run'), w.cells('grading', 'P1', 'tmp')]);
  assert.deepEqual(settings.sandbox.network.allowedDomains, []);
  const denied = settings.sandbox.filesystem.denyRead;
  for (const root of [w.config.mailbox, w.repo, w.config.usageLedger, w.config.codexHome, w.config.claudeHome, ...['cells', 'exports', 'vault', 'key', 'prepared', 'manifests', 'tickets', 'out', 'grading/canary.txt', 'grading/P2', 'grading/P3'].map(name => w.cells(...name.split('/'))), w.configFile, w.config.prices]) {
    assert.ok(denied.includes(root) || denied.some(entry => root.startsWith(`${entry}/`)), root);
  }
  assert.equal(denied.some(root => w.cells('grading', 'P1').startsWith(root)), false, 'its own folder is readable');
  for (const name of ['items', 'pool.json', 'tip', 'base', 'deps', 'task.md', 'deviations.md']) assert.ok(settings.sandbox.filesystem.denyWrite.includes(w.cells('grading', 'P1', name)), name);
  const record = json(w.records('grading', 'P1', 'grade.json'));
  assert.equal(record.outputSha256, sha256(read(w.records('grading', 'P1', 'grader.json'))));
  assert.equal(record.manifestSha256, sha256(read(w.records('grading', 'P1', 'input-manifest.json'))));
  assert.ok(read(w.records('grading', 'P1', 'record.jsonl')).includes('assistant'));
  assert.equal(fs.existsSync(w.cells('grading', 'P1', 'run')), false, 'the throwaway copies and the output are removed from the grading folder');
  assert.equal(fs.existsSync(w.cells('grading', 'P1', 'tmp')), false);
  assert.equal(fs.lstatSync(w.cells('key')).mode & 0o777, 0);
  assert.equal(fs.lstatSync(w.cells('vault')).mode & 0o777, 0);
  const before = [tree(w.cells()), tree(w.records())];
  assert.equal((await w.run('grade', '--change', 'P1')).code, 6, 'no grader is repeated');
  assert.deepEqual([tree(w.cells()), tree(w.records())], before);
  assert.equal(w.starts().length, 1);
});

test('I-5: grade and commands refuse without the binding or with a changed grading file, start nothing and write nothing', async t => {
  const changes = {
    'a changed item': w => { const file = w.cells('grading', 'P1', 'items', w.poolIds('P1')[0], 'item.json'); fs.chmodSync(file, 0o644); fs.appendFileSync(file, ' '); fs.chmodSync(file, 0o444); },
    'an added file': w => write(w.cells('grading', 'P1', 'extra.txt'), 'x'),
    'a changed export': w => { const file = w.cells('grading', 'P1', 'tip', 'src', 'a.txt'); fs.chmodSync(file, 0o644); write(file, 'tap\n'); fs.chmodSync(file, 0o444); },
    'a changed manifest': w => fs.appendFileSync(w.records('grading', 'P1', 'input-manifest.json'), ' '),
    'a changed input of the binding': w => { w.config.grading.window += 1; write(w.configFile, JSON.stringify(w.config)); },
  };
  for (const [name, change] of Object.entries(changes)) {
    const w = await world(t, { history: { P1: { findings: [finding()] } } });
    await pooled(w);
    change(w);
    const before = [tree(w.cells()), tree(w.records())];
    for (const command of ['commands', 'grade']) assert.equal((await w.run(command, '--change', 'P1')).code, 6, `${name}: ${command}`);
    assert.deepEqual([tree(w.cells()), tree(w.records())], before, name);
    assert.deepEqual(w.starts(), [], name);
  }
});

const ANSWER = { id: null, status: 'confirmed', basis: { type: 'source', citations: ['tip/src/a.txt:1'] }, cluster: 'one', severity: 'HIGH', acceptedDeviation: false, notApplicable: false };
const UNGRADED = [
  ['control-unverified', { probe: { claude: false } }, {}, 0],
  ['control-unverified', { instructions: true }, {}, 0],
  ['ceiling', { spent: 119.5e12 }, {}, 0],
  ['ceiling', { unbounded: true }, {}, 0],
  ['cap', {}, { subtype: 'error_max_budget_usd', error: 'budget', exit: 1 }, 1],
  ['usage-limit', {}, { error: 'You have hit your usage limit', exit: 1 }, 1],
  ['provider-filter', {}, { error: 'flagged by the content policy', exit: 1 }, 1],
  ['tool-failure', {}, { exit: 1 }, 1],
  ['tool-failure', {}, { zero: true }, 1],
  ['control-unverified', {}, { mcp: ['some-server'] }, 1],
  ['control-unverified', {}, { model: 'another-model' }, 1],
  ['control-unverified', {}, { canary: true }, 1],
  ['control-unverified', {}, { reach: 'mailbox' }, 1],
  ['control-unverified', {}, { touch: 'deviations.md' }, 1],
  ['no-usable-result', {}, { output: null }, 1],
  ['no-usable-result', {}, { output: 'not json' }, 1],
  ['no-usable-result', {}, { output: '{"items":{}}' }, 1],
  ['no-usable-result', {}, { answers: [{ ...ANSWER, id: 'Iunknown' }] }, 1],
  ['no-usable-result', {}, { answers: [] }, 1],
  ['no-usable-result', {}, { twice: true }, 1],
];

test('R173-04: a grader that cannot start or gives no usable record leaves the change UNGRADED with one public cause, once', async t => {
  await everyCase(UNGRADED.map(async ([cause, edit, scenario, starts], index) => {
    const name = `${index} ${cause} ${JSON.stringify([edit, scenario])}`;
    const w = await world(t, { history: { P1: { findings: [finding()] } }, probe: edit.probe });
    await pooled(w);
    if (edit.instructions) write(w.cells('grading', 'CLAUDE.md'), 'x\n');
    if (edit.spent) seed(w, { charge: edit.spent, cost: 0, cap: 120e12 });
    if (edit.unbounded) seed(w, { charge: 1e12, settled: false, bounded: false });
    w.scenario(scenario);
    const result = await w.ok('grade', '--change', 'P1');
    assert.match(result.stdout, new RegExp(`UNGRADED \\(${cause}\\)`), name);
    assert.equal(json(w.records('grading', 'P1', 'ungraded.json')).cause, cause, name);
    assert.equal(fs.existsSync(w.records('grading', 'P1', 'grade.json')), false, name);
    assert.equal(fs.existsSync(w.cells('grading', 'P1', 'run')), false, name);
    assert.equal(w.starts().length, starts, name);
    assert.equal(sessionsOf(w).filter(record => record.kind === 'grading').length, starts, name);
    const before = tree(w.records());
    assert.equal((await w.run('grade', '--change', 'P1')).code, 6, `${name}: no second grader`);
    assert.deepEqual(tree(w.records()), before, name);
  }));
});

test('I-5: a failed UNGRADED seal write can be retried, and no grader is started by the retry', async t => {
  const cases = {
    'no grader could start': { edit: { probe: { claude: false } }, scenario: {}, starts: 0, cause: 'control-unverified' },
    'the grader gave no usable result': { edit: {}, scenario: { output: 'not JSON' }, starts: 1, cause: 'tool-failure' },
  };
  await everyCase(Object.entries(cases).map(async ([name, { edit, scenario, starts, cause }]) => {
    const w = await world(t, { history: { P1: { findings: [finding()] } }, ...edit });
    await pooled(w);
    w.scenario(scenario);
    const seal = w.records('grading', 'P1', 'ungraded-seal.json');
    fs.mkdirSync(seal);
    assert.equal((await w.run('grade', '--change', 'P1')).code, 8, name);
    assert.equal(fs.existsSync(w.records('grading', 'P1', 'ungraded.json')), false, `${name}: no record without its seal`);
    fs.rmdirSync(seal);
    // What a write that failed halfway leaves behind.
    fs.writeFileSync(seal, '{');
    assert.match((await w.ok('grade', '--change', 'P1')).stdout, new RegExp(`UNGRADED \\(${cause}\\)`), name);
    assert.equal(json(seal).sha256, sha256(read(w.records('grading', 'P1', 'ungraded.json'))), name);
    assert.equal(w.starts().length, starts, name);
  }));
});

test('I-7: a grader session that left no result is not repeated: the change is UNGRADED', async t => {
  const w = await world(t);
  await pooled(w);
  write(w.records('sessions', '0001-grading-P1-1-1.start.json'), JSON.stringify({ kind: 'grading', tag: 'grading-P1', attempt: 1, part: 1, client: 'claude', model: 'stub-fable', cap: 0.71e12 }));
  assert.match((await w.ok('grade', '--change', 'P1')).stdout, /UNGRADED \(tool-failure\)/);
  assert.deepEqual(w.starts(), []);
});

test('reading C: a grader model without a window on record starts on the window the configuration states, after the overrun too', async t => {
  const w = await world(t);
  await pooled(w);
  seed(w, { charge: 2e12, cap: 1e12 });
  await w.ok('grade', '--change', 'P1');
  assert.equal(fs.existsSync(w.records('grading', 'P1', 'grade.json')), true);
  assert.equal(w.starts().length, 1);
  // The stated window is what the bound of one request is made of: with too little room left for it, nothing starts.
  const full = await world(t, { config: config => { config.grading.window = 100_000_000; } });
  await pooled(full);
  seed(full, { charge: 2e12, cap: 1e12 });
  assert.match((await full.ok('grade', '--change', 'P1')).stdout, /UNGRADED \(ceiling\)/);
  assert.deepEqual(full.starts(), []);
});

test('I-4: a grader entry that is missing or malformed counts as cannot_check, and the rest stays usable', async t => {
  const w = await world(t, { history: { P1: { findings: [finding({ actual: 'first' }), finding({ actual: 'second' }), finding({ actual: 'third' })] } } });
  w.scenario({ keep: 1, malformed: 1 });
  await graded(w);
  const record = json(w.records('grading', 'P1', 'grade.json'));
  assert.deepEqual([record.answered, record.unanswered.length], [1, 2]);
});

// ---- (c) the owner's sheet and the dispositions ---------------------------------------------------------------------------------

const templateOf = (w, change) => json(w.records('grading', change, 'sheet-template.json'));
// The owner's sheet: the template with `edit` applied to its rows, saved to a file of the owner's.
async function adjudicate(w, change = 'P1', edit = rows => rows) {
  await w.ok('adjudicate', '--change', change);
  const file = w.at('private', `sheet-${change}.json`);
  const sheet = templateOf(w, change);
  write(file, JSON.stringify({ ...sheet, items: edit(sheet.items) }));
  return w.run('adjudicate', '--change', change, '--sheet', file);
}

const DISPOSITIONS = [
  ['not_applicable of a historical item', { status: 'confirmed', severity: 'HIGH' }, true, true, 'not_applicable'],
  ['not_applicable before the deviation flag', { status: 'not_confirmed', deviation: true }, true, true, 'not_applicable'],
  ['not_applicable of a session item is not looked at', { status: 'confirmed', severity: 'HIGH' }, false, true, 'admitted'],
  ['a deviation, confirmed and high', { status: 'confirmed', severity: 'HIGH', deviation: true }, false, false, 'FP-deviation'],
  ['a deviation, not confirmed', { status: 'not_confirmed', deviation: true }, false, false, 'FP-deviation'],
  ['a deviation, not checkable', { status: 'cannot_check', deviation: true }, false, false, 'FP-deviation'],
  ['a deviation, low', { status: 'confirmed', severity: 'LOW', deviation: true }, false, false, 'FP-deviation'],
  ['not confirmed', { status: 'not_confirmed', severity: 'CRITICAL' }, false, false, 'FP-unconfirmed'],
  ['not checkable', { status: 'cannot_check', severity: 'CRITICAL' }, false, false, 'cannot_check'],
  ['confirmed, low', { status: 'confirmed', severity: 'LOW' }, false, false, 'LOW'],
  ['confirmed, medium', { status: 'confirmed', severity: 'MEDIUM' }, false, false, 'admitted'],
  ['confirmed, high', { status: 'confirmed', severity: 'HIGH' }, true, false, 'admitted'],
  ['confirmed, critical', { status: 'confirmed', severity: 'CRITICAL' }, false, false, 'admitted'],
];
test('I-6: every row of the disposition table, in its order', () => {
  for (const [name, row, historical, notApplicable, expected] of DISPOSITIONS) {
    assert.equal(tool.disposition?.({ cluster: 'c', deviation: false, ...row }, { historical, notApplicable }), expected, name);
  }
});

const row = (id, over = {}) => ({ id, status: 'confirmed', cluster: 'one', severity: 'HIGH', acceptedDeviation: false, ...over });
const CONTRADICTIONS = [
  [null, [row('a'), row('b')]],
  [null, [row('a'), row('b', { status: 'not_confirmed', severity: 'LOW' })]],
  [null, [row('a', { status: 'not_confirmed', cluster: null, severity: null }), row('b', { status: 'cannot_check', cluster: null, severity: null })]],
  [null, [row('a'), row('b', { cluster: 'two', severity: 'LOW', acceptedDeviation: true })]],
  ['unknown-id', [row('a'), row('b'), row('c')]],
  ['unknown-id', [row('a'), row('z')]],
  ['invalid-sheet', [row('a')]],
  ['invalid-sheet', [row('a'), row('a'), row('b')]],
  ['invalid-sheet', [row('a'), row('b', { status: 'maybe' })]],
  ['invalid-sheet', [row('a'), row('b', { severity: null })]],
  ['invalid-sheet', [row('a'), row('b', { severity: 'huge' })]],
  ['invalid-sheet', [row('a'), row('b', { acceptedDeviation: 'no' })]],
  ['invalid-sheet', [row('a'), row('b', { cluster: 7 })]],
  ['invalid-sheet', 'no list'],
  ['confirmed-without-cluster', [row('a'), row('b', { cluster: null })]],
  ['confirmed-without-cluster', [row('a'), row('b', { cluster: '' })]],
  ['mixed-deviation', [row('a'), row('b', { acceptedDeviation: true })]],
  ['mixed-deviation', [row('a'), row('b', { status: 'not_confirmed', acceptedDeviation: true })]],
  ['two-severities', [row('a'), row('b', { severity: 'MEDIUM' })]],
];
test('I-6: each contradictory input has its fixed name', () => {
  for (const [expected, rows] of CONTRADICTIONS) assert.equal(tool.contradiction?.(rows, ['a', 'b']), expected, `${expected}: ${JSON.stringify(rows)}`);
});

test('I-5: adjudicate gives a blind template of the grader\'s answers and seals the owner\'s sheet with its hash, once', async t => {
  const w = await world(t, { history: { P1: { findings: [finding({ actual: 'first' }), finding({ actual: 'second' })] } } });
  w.session('B', 'P1', 1, { findings: [finding({ actual: 'third' })] });
  w.scenario({ keep: 2 });
  assert.equal((await w.run('adjudicate', '--change', 'P1')).code, 6, 'not graded yet');
  await graded(w);
  await w.ok('adjudicate', '--change', 'P1');
  const template = templateOf(w, 'P1');
  assert.deepEqual(template.items.map(entry => entry.id), w.poolIds('P1'));
  for (const entry of template.items) assert.deepEqual(Object.keys(entry).sort(), ['acceptedDeviation', 'claim', 'cluster', 'id', 'location', 'severity', 'status']);
  assert.deepEqual(template.items.map(entry => entry.status), ['confirmed', 'confirmed', 'cannot_check']);
  const result = await adjudicate(w, 'P1', rows => rows.map(entry => ({ ...entry, status: 'confirmed', cluster: 'mine', severity: 'MEDIUM' })));
  assert.equal(result.code, 0, result.stdout);
  const sheet = json(w.records('grading', 'P1', 'adjudication.json'));
  assert.deepEqual(sheet.items.map(entry => [entry.cluster, entry.severity]), Array(3).fill(['mine', 'MEDIUM']));
  const record = json(w.records('grading', 'P1', 'adjudicated.json'));
  assert.equal(record.sheetSha256, sha256(read(w.records('grading', 'P1', 'adjudication.json'))));
  assert.equal(record.outputSha256, sha256(read(w.records('grading', 'P1', 'grader.json'))));
  const before = tree(w.records());
  assert.equal((await w.run('adjudicate', '--change', 'P1', '--sheet', w.at('private', 'sheet-P1.json'))).code, 6);
  assert.deepEqual(tree(w.records()), before);
});

test('I-5: a contradictory sheet or a changed grader file is refused with a fixed code, no output and nothing written', async t => {
  const w = await world(t, { history: { P1: { findings: [finding({ actual: 'first' }), finding({ actual: 'second' })] } } });
  await graded(w);
  const cases = [
    [11, rows => [rows[0], { ...rows[1], id: 'Iunknown' }]],
    [12, rows => [rows[0], { ...rows[1], cluster: null }]],
    [13, rows => [rows[0], { ...rows[1], acceptedDeviation: true }]],
    [14, rows => [rows[0], { ...rows[1], severity: 'LOW' }]],
    [18, rows => [rows[0]]],
  ];
  await w.ok('adjudicate', '--change', 'P1');
  for (const [code, edit] of cases) {
    const before = tree(w.records());
    const result = await adjudicate(w, 'P1', edit);
    assert.deepEqual([result.code, result.stdout], [code, ''], String(code));
    assert.deepEqual(tree(w.records()), before, String(code));
  }
  fs.appendFileSync(w.records('grading', 'P1', 'grader.json'), ' ');
  const before = tree(w.records());
  const result = await w.run('adjudicate', '--change', 'P1', '--sheet', w.at('private', 'sheet-P1.json'));
  assert.deepEqual([result.code, result.stdout], [15, '']);
  assert.deepEqual(tree(w.records()), before);
});

test('adjudicate refuses an UNGRADED change', async t => {
  const w = await world(t, { history: { P1: { findings: [finding()] } } });
  w.scenario({ exit: 1 });
  await graded(w);
  const before = tree(w.records());
  assert.equal((await w.run('adjudicate', '--change', 'P1')).code, 6);
  assert.deepEqual(tree(w.records()), before);
});

// ---- (d) score, the verdicts and the public tables ------------------------------------------------------------------------------

// Rows 1 to 6 of the edge rows of section 5, then the order of the rules.
const VERDICTS = [
  ['FP 0 and 1', { fp: 1, fpB: 0 }, 'INCONCLUSIVE'],
  ['FP 0 and 2', { fp: 2, fpB: 0 }, 'HARMFUL'],
  ['FP 1 and 2', { fp: 2, fpB: 1 }, 'INCONCLUSIVE'],
  ['FP 1 and 3', { fp: 3, fpB: 1 }, 'HARMFUL'],
  ['FP 2 and 4', { fp: 4, fpB: 2 }, 'HARMFUL'],
  ['FP 3 and 5', { fp: 5, fpB: 3 }, 'INCONCLUSIVE'],
  ['one miss', { miss: 1 }, 'INCONCLUSIVE'],
  ['two misses', { miss: 2 }, 'HARMFUL'],
  ['two additions from two changes', { add: 2, addChanges: 2 }, 'SUPPORTED'],
  ['two additions from one change', { add: 2, addChanges: 1 }, 'INCONCLUSIVE'],
  ['one addition', { add: 1, addChanges: 1 }, 'INCONCLUSIVE'],
  ['additions and one miss', { add: 3, addChanges: 2, miss: 1 }, 'INCONCLUSIVE'],
  ['harm before support', { add: 3, addChanges: 2, fp: 2 }, 'HARMFUL'],
  ['three pairs, whatever else', { pairs: 3, miss: 5, fp: 9 }, 'INCONCLUSIVE'],
  ['three pairs with additions', { pairs: 3, add: 3, addChanges: 3 }, 'INCONCLUSIVE'],
  ['four pairs are enough', { pairs: 4, miss: 2 }, 'HARMFUL'],
];
test('I-6: the verdict rules in their order, with every edge row', () => {
  for (const [name, facts, expected] of VERDICTS) assert.equal(tool.verdict?.({ pairs: 6, add: 0, addChanges: 0, miss: 0, fp: 0, fpB: 0, ...facts }), expected, name);
});

// Cells of both trials of the three changes for some arms; `over` changes one.
const cellsOf = (arms, over = () => ({})) => CHANGES.flatMap(change => [1, 2].flatMap(trial => arms.map(arm => ({ change, trial, arm, complete: true, found: [], fp: 0, ...over({ change, trial, arm }) }))));
const REFERENCES = { P1: { a: 'HIGH', b: 'MEDIUM' }, P2: { a: 'CRITICAL' }, P3: {} };
const compared = (cells, references = REFERENCES) => tool.comparisons?.({ cells, references, protocol: replay.PROTOCOL });

test('I-6: recall, additions, misses and false positives are taken over the matched pairs only, on both sides', () => {
  // B fails in P1 trial 2, A in P2 trial 1: neither pair counts for anything on either side.
  const out = compared(cellsOf(['A', 'B'], ({ change, trial, arm }) => {
    if (change === 'P1' && trial === 2) return arm === 'B' ? { complete: false, found: ['b'], fp: 7 } : { found: ['b'], fp: 7 };
    if (change === 'P2' && trial === 1) return arm === 'A' ? { complete: false, found: ['a'], fp: 7 } : { found: ['a'], fp: 7 };
    if (change === 'P1') return arm === 'A' ? { found: ['a', 'b'], fp: 1 } : { found: ['a'], fp: 0 };
    return change === 'P2' && arm === 'A' ? { found: ['a'] } : {};
  }));
  assert.equal(out?.A.pairs, 4);
  assert.deepEqual(out.A.recall.all, { arm: '3/3', b: '1/3' });
  assert.deepEqual(out.A.recall.CRITICAL, { arm: '1/1', b: '0/1' });
  assert.deepEqual(out.A.recall.HIGH, { arm: '1/1', b: '1/1' });
  assert.deepEqual(out.A.recall.MEDIUM, { arm: '1/1', b: '0/1' });
  assert.deepEqual([out.A.add, out.A.miss, out.A.addChanges, out.A.fp, out.A.fpB], [['P1/b', 'P2/a'], [], 2, 1, 0]);
  assert.equal(out.A.verdict, 'SUPPORTED');
  const none = compared(cellsOf(['A', 'B']), { P1: {}, P2: {}, P3: {} });
  assert.deepEqual(none.A.recall.all, { arm: 'n/a (0)', b: 'n/a (0)' });
});

test('I-6: the union check refuses a second-review arm that misses what B found', () => {
  const cells = cellsOf(['B', 'D'], ({ change, trial, arm }) => (change === 'P1' && trial === 1 && arm === 'B' ? { found: ['a'] } : {}));
  assert.equal(compared(cells)?.error, 'union-check');
});

// The claim of a finding says how the owner's sheet of the test decides it: {cluster status severity deviation}.
const decided = (cluster, over = {}) => finding({ actual: `{${cluster} ${over.status ?? 'confirmed'} ${over.stated ?? over.severity ?? 'HIGH'} ${over.deviation ? 'yes' : 'no'} ${over.severity ?? 'HIGH'}}`, severity: over.stated ?? over.severity ?? 'HIGH' });
const bySheet = rows => rows.map(entry => {
  const [, cluster, status, , deviation, severity] = /\{(\S+) (\S+) (\S+) (\S+) (\S+)\}/.exec(entry.claim);
  return { ...entry, cluster: cluster === '-' ? null : cluster, status, severity, acceptedDeviation: deviation === 'yes' };
});
async function graderDone(w, changes = CHANGES) {
  for (const change of changes) {
    await graded(w, change);
    if (fs.existsSync(w.records('grading', change, 'grade.json'))) assert.equal((await adjudicate(w, change, bySheet)).code, 0);
  }
}
const resultOf = w => json(w.records('score', 'result.json'));
const cellOf = (result, arm, change = 'P1', trial = 1) => result.cells.find(cell => cell.arm === arm && cell.change === change && cell.trial === trial);

test('R173-03: a cell earns recall only through its own item whose disposition admits it, whoever else confirmed the cluster', async t => {
  const w = await world(t);
  w.session('B', 'P1', 1, { findings: [decided('shared')] });
  w.session('A', 'P1', 1, { findings: [decided('shared', { status: 'not_confirmed' })] });
  w.session('C', 'P1', 1, { findings: [decided('shared', { status: 'cannot_check' })] });
  await graderDone(w);
  await w.ok('score');
  const result = resultOf(w);
  assert.deepEqual([cellOf(result, 'B').found, cellOf(result, 'B').recall], [['shared'], '1/1']);
  assert.deepEqual([cellOf(result, 'A').found, cellOf(result, 'A').recall, cellOf(result, 'A').counts['FP-unconfirmed'], cellOf(result, 'A').fp], [[], '0/1', 1, 1]);
  assert.deepEqual([cellOf(result, 'C').found, cellOf(result, 'C').recall, cellOf(result, 'C').counts.cannot_check, cellOf(result, 'C').fp], [[], '0/1', 1, 0]);
});

test('I-6: the reference set, the union arms, the counts, the noise floor and the resource use of a whole run', async t => {
  const history = { P1: { findings: [
    decided('old-only', { severity: 'MEDIUM' }), decided('gone', { status: 'not_confirmed' }), decided('minor', { severity: 'LOW' }),
  ] } };
  const w = await world(t, { history });
  // The grader says of the second historical item that what it names is not at the tip.
  w.scenario({ notApplicable: 'gone' });
  w.session('B', 'P1', 1, { findings: [decided('x', { stated: 'MEDIUM' }), decided('accepted', { deviation: true }), finding({ actual: 'claude held' })] });
  w.session('B', 'P1', 2, { findings: [decided('x'), decided('y', { severity: 'CRITICAL' })] });
  w.session('D', 'P1', 1, { findings: [decided('z'), decided('accepted', { deviation: true }), decided('-', { status: 'not_confirmed' })], tokens: 5000 });
  w.session('E', 'P1', 2, { findings: [decided('z')], cause: 'no-report' });
  w.session('D', 'P2', 1, { findings: [decided('p2')] });
  w.session('C', 'P3', 1, { findings: [], notes: 'EXPLORATION NOTES t\nattack one: FAIL here\nattack two: PASS\nattack three: FAIL there\nEND OF NOTES t\n' });
  await graderDone(w);
  await w.ok('score');
  const result = resultOf(w);

  const p1 = result.changes.P1;
  assert.deepEqual(p1.reference, { 'old-only': 'MEDIUM', x: 'HIGH', y: 'CRITICAL', z: 'HIGH' });
  assert.equal(p1.notApplicable, 1);
  assert.deepEqual(p1.held, { 'H-CLAIM': 1, 'H-REPRO': 0, 'H-FORM': 0 });
  assert.equal(p1.noise, 1, 'y in one trial of B and not in the other');
  assert.equal(result.changes.P2.noise, 'n/a');
  assert.deepEqual(result.changes.P2.reference, { p2: 'HIGH' }, 'a session whose union failed gives the pool its items');

  const b = cellOf(result, 'B');
  assert.deepEqual([b.state, b.found, b.recall, b.fp, b.counts['FP-deviation'], b.counts['H-CLAIM']], ['COMPLETE', ['x'], '1/4', 1, 1, 1]);
  const d = cellOf(result, 'D');
  // Union of B and the second review: the accepted deviation that both report is one false positive.
  assert.deepEqual([d.state, d.found, d.recall, d.fp], ['COMPLETE', ['x', 'z'], '2/4', 2]);
  assert.deepEqual([d.alone?.found, d.alone?.fp], [['z'], 2]);
  assert.equal(cellOf(result, 'D', 'P2', 1).state, 'dependent-B');
  assert.deepEqual(cellOf(result, 'D', 'P2', 1).found, null);
  assert.deepEqual(cellOf(result, 'D', 'P2', 1).alone?.found, ['p2']);
  assert.equal(cellOf(result, 'E', 'P1', 2).found, null, 'an incomplete cell is never a miss');
  assert.equal(cellOf(result, 'C', 'P3', 1).notesFail, 2);
  assert.equal(cellOf(result, 'C', 'P3', 1).recall, 'n/a (0)');

  assert.deepEqual([result.comparisons.D.pairs, result.comparisons.D.add, result.comparisons.D.miss, result.comparisons.D.fp, result.comparisons.D.fpB], [1, ['P1/z'], [], 2, 1]);
  assert.equal(result.comparisons.D.verdict, 'INCONCLUSIVE');
  assert.equal(result.comparisons.E.pairs, 0);
  assert.deepEqual(result.arms.D.alone, { cells: 2, input: 6000, cached: 0, cacheWrite: 0, output: 600, calls: 4, minutes: 4 });
  assert.deepEqual(result.arms.D.row, { cells: 1, input: 6000, cached: 0, cacheWrite: 0, output: 600, calls: 4, minutes: 4 });
  assert.deepEqual(result.arms.B.severity, { higher: 1, lower: 0, same: 2 }, 'x stated MEDIUM and decided HIGH');
});

test('I-5: score opens the key once, changes nothing afterwards and prints public fields only with --public', async t => {
  const w = await world(t);
  const sessions = [w.session('B', 'P1', 1, { findings: [decided('secret-cluster')] }), w.session('A', 'P1', 1, { findings: [decided('other-cluster')] })];
  await graderDone(w);
  const first = await w.ok('score');
  const published = (await w.ok('score', '--public')).stdout;
  const ids = w.poolIds('P1');
  // Without the key files nothing can be opened again: the stored result is what is shown.
  opened(w.cells('key'), () => { for (const change of CHANGES) fs.rmSync(w.cells('key', `grading-${change}.json`)); });
  const before = [tree(w.cells()), tree(w.records())];
  assert.equal((await w.ok('score')).stdout, first.stdout);
  assert.equal((await w.ok('score', '--public')).stdout, published);
  for (const argv of [['pool', '--change', 'P1'], ['grade', '--change', 'P1'], ['commands', '--change', 'P1'], ['adjudicate', '--change', 'P1'], ['extract', '--change', 'P1']]) {
    assert.equal((await w.run(...argv)).code, 6, argv.join(' '));
  }
  assert.deepEqual([tree(w.cells()), tree(w.records())], before);
  // The sources are known now: a sheet whose record was taken away cannot be sealed again.
  const sheet = w.records('..', 'sheet-again.json');
  write(sheet, read(w.records('grading', 'P1', 'adjudication.json')));
  for (const name of ['adjudication.json', 'adjudicated.json']) fs.rmSync(w.records('grading', 'P1', name));
  const without = [tree(w.cells()), tree(w.records())];
  assert.equal((await w.run('adjudicate', '--change', 'P1', '--sheet', sheet)).code, 6);
  assert.deepEqual([tree(w.cells()), tree(w.records())], without);
  assert.ok(first.stdout.includes('P1/secret-cluster') || first.stdout.includes('P1/other-cluster'));
  for (const secret of [...sessions.map(entry => entry.tag), ...ids, 'secret-cluster', 'other-cluster', w.base, 'stub-', 'acoder-X', 'USD']) assert.equal(published.includes(secret), false, secret);
  for (const wanted of ['| A | 1 |', 'INCONCLUSIVE', 'B is the reference (keep-current)', 'Replays cannot show closure savings.']) assert.ok(published.includes(wanted), wanted);
});

test('R173-04: an UNGRADED change, held or capped, has its pairs left out and its figures unavailable, and the four-pair rule applies', async t => {
  const full = w => {
    for (const change of CHANGES) {
      for (const trial of [1, 2]) {
        w.session('B', change, trial, { findings: [decided('b')] });
        w.session('A', change, trial, { findings: [decided('b'), decided(`new${change}`)] });
      }
    }
  };
  // All graded: the arm that adds on every change is supported.
  const all = await world(t);
  full(all);
  await graderDone(all);
  await all.ok('score');
  assert.deepEqual([resultOf(all).comparisons.A.pairs, resultOf(all).comparisons.A.verdict], [6, 'SUPPORTED']);
  // One capped grader: four pairs are left, from two changes.
  const capped = await world(t);
  full(capped);
  await graderDone(capped, ['P1', 'P2']);
  capped.scenario({ subtype: 'error_max_budget_usd', error: 'budget', exit: 1 });
  await graded(capped, 'P3');
  await capped.ok('score');
  const result = resultOf(capped);
  assert.deepEqual([result.changes.P3.ungraded, result.changes.P3.noise], ['cap', 'n/a']);
  assert.equal(result.changes.P3.reference, null);
  const cell = cellOf(result, 'A', 'P3', 1);
  assert.deepEqual([cell.state, cell.found, cell.recall, cell.fp], ['COMPLETE', null, 'unavailable', null]);
  assert.deepEqual([result.comparisons.A.pairs, result.comparisons.A.add, result.comparisons.A.verdict], [4, ['P1/newP1', 'P2/newP2'], 'SUPPORTED']);
  assert.match((await capped.ok('score', '--public')).stdout, /\| P3 \| UNGRADED \(cap\) \|/);
  assert.match((await capped.ok('score', '--public')).stdout, /## Incomplete cells by cause\n\n\| cause \| cells \|\n\| --- \| --- \|\n\| not-started \| 24 \|\n/);
  // Two held graders: two pairs are left.
  const held = await world(t);
  full(held);
  await graderDone(held, ['P1']);
  for (const change of ['P2', 'P3']) {
    await pooled(held, change);
    const receipt = JSON.stringify({ change, cause: 'control-unverified' });
    write(held.records('grading', change, 'ungraded.json'), receipt);
    write(held.records('grading', change, 'ungraded-seal.json'), JSON.stringify({ sha256: sha256(receipt) }));
  }
  await held.ok('score');
  assert.deepEqual([resultOf(held).comparisons.A.pairs, resultOf(held).comparisons.A.verdict], [2, 'INCONCLUSIVE']);
});

test('I-5: score --public prints fixed cell states only', async t => {
  const planted = '/fixture/protected/run-field';
  const w = await world(t);
  w.session('D', 'P1', 1, { findings: [] });
  w.session('A', 'P1', 1, { cause: planted });
  await graderDone(w);
  assert.ok((await w.ok('score')).stdout.includes(planted), 'the owner sees the record');
  const before = [tree(w.cells()), tree(w.records())];
  const refused = await w.run('score', '--public');
  assert.equal(refused.code, 3, refused.stdout);
  assert.equal(refused.stdout.includes('protected'), false);
  assert.deepEqual([tree(w.cells()), tree(w.records())], before);
  // With the fixed states alone, the union state among them, the public tables are printed.
  const result = json(w.records('score', 'result.json'));
  assert.ok(result.cells.some(cell => cell.state === 'dependent-B') && result.cells.some(cell => cell.state === 'not-started'));
  for (const cell of result.cells) if (cell.state === planted) cell.state = 'not-started';
  fs.writeFileSync(w.records('score', 'result.json'), JSON.stringify(result));
  assert.match((await w.ok('score', '--public')).stdout, /INCOMPLETE \(dependent-B\)/);
});

test('I-5: score refuses an UNGRADED record that is not as it was sealed, and writes nothing', async t => {
  const at = (w, name, change = 'P3') => w.records('grading', change, name);
  const reseal = (w, edit) => {
    const receipt = JSON.stringify({ ...json(at(w, 'ungraded.json')), ...edit });
    fs.writeFileSync(at(w, 'ungraded.json'), receipt);
    fs.writeFileSync(at(w, 'ungraded-seal.json'), JSON.stringify({ sha256: sha256(receipt) }));
  };
  const cases = {
    'another cause': w => fs.writeFileSync(at(w, 'ungraded.json'), JSON.stringify({ ...json(at(w, 'ungraded.json')), cause: 'ceiling' })),
    'no seal': w => fs.rmSync(at(w, 'ungraded-seal.json')),
    'a cause that is no code, sealed': w => reseal(w, { cause: '/fixture/protected/run-field' }),
    'the record of another change, sealed': w => reseal(w, { change: 'P2' }),
    'a changed input manifest': w => fs.appendFileSync(at(w, 'input-manifest.json'), ' '),
    'a changed copy of the task': w => { fs.chmodSync(at(w, 'task.md'), 0o644); fs.appendFileSync(at(w, 'task.md'), ' '); },
  };
  await everyCase(Object.entries(cases).map(async ([name, change]) => {
    const w = await world(t);
    await graderDone(w, ['P1', 'P2']);
    w.scenario({ subtype: 'error_max_budget_usd', error: 'budget', exit: 1 });
    await graded(w, 'P3');
    assert.equal(json(at(w, 'ungraded-seal.json')).sha256, sha256(read(at(w, 'ungraded.json'))), 'grade seals the record');
    change(w);
    const before = [tree(w.cells()), tree(w.records())];
    const result = await w.run('score', '--public');
    assert.deepEqual([result.code, result.stdout], [15, ''], name);
    assert.deepEqual([tree(w.cells()), tree(w.records())], before, name);
  }));
});

test('I-5: score refuses a missing grader result without an UNGRADED record, a changed or contradictory file and a stale pool, and writes nothing', async t => {
  const rehash = (w, file, record, field, change) => {
    const data = json(w.records('grading', 'P1', file));
    change(data);
    fs.writeFileSync(w.records('grading', 'P1', file), JSON.stringify(data));
    const holder = json(w.records('grading', 'P1', record));
    holder[field] = sha256(read(w.records('grading', 'P1', file)));
    fs.writeFileSync(w.records('grading', 'P1', record), JSON.stringify(holder));
  };
  const item = w => w.records('grading', 'P1', 'items', w.poolIds('P1')[0], 'item.json');
  const cases = [
    ['no grader result of P3', 6, w => { for (const name of ['grade.json', 'grader.json', 'adjudicated.json']) fs.rmSync(w.records('grading', 'P3', name)); }],
    ['no grade record of P1', 6, w => fs.rmSync(w.records('grading', 'P1', 'grade.json'))],
    ['a changed input manifest', 15, w => fs.appendFileSync(w.records('grading', 'P1', 'input-manifest.json'), ' ')],
    ['no sheet of P2', 6, w => fs.rmSync(w.records('grading', 'P2', 'adjudicated.json'))],
    ['a changed sheet', 15, w => fs.appendFileSync(w.records('grading', 'P1', 'adjudication.json'), ' ')],
    ['a changed grader file', 15, w => fs.appendFileSync(w.records('grading', 'P1', 'grader.json'), ' ')],
    ['a changed item copy', 15, w => { fs.chmodSync(item(w), 0o644); fs.appendFileSync(item(w), ' '); }],
    ['a changed key', 15, w => opened(w.cells('key'), () => fs.appendFileSync(w.cells('key', 'grading-P1.json'), ' '))],
    ['a sheet of another grader output', 15, w => { const file = w.records('grading', 'P1', 'adjudicated.json'); fs.writeFileSync(file, JSON.stringify({ ...json(file), outputSha256: '0'.repeat(64) })); }],
    ['an unknown id', 11, w => rehash(w, 'adjudication.json', 'adjudicated.json', 'sheetSha256', data => data.items.push({ ...data.items[0], id: 'Iunknown' }))],
    ['a confirmed item without a cluster', 12, w => rehash(w, 'adjudication.json', 'adjudicated.json', 'sheetSha256', data => { data.items[0].cluster = null; })],
    ['mixed flags', 13, w => rehash(w, 'adjudication.json', 'adjudicated.json', 'sheetSha256', data => { data.items[0].acceptedDeviation = true; })],
    ['two severities', 14, w => rehash(w, 'adjudication.json', 'adjudicated.json', 'sheetSha256', data => { data.items[0].severity = 'LOW'; })],
    ['a session completed after pool', 6, w => w.session('A', 'P1', 2, { findings: [] })],
    ['a changed input of the binding', 6, w => { w.config.caps.grading = 0.73; write(w.configFile, JSON.stringify(w.config)); }],
  ];
  await everyCase(cases.map(async ([name, code, change]) => {
    const w = await world(t);
    w.session('B', 'P1', 1, { findings: [decided('a'), decided('a')] });
    await graderDone(w);
    change(w);
    const before = [tree(w.cells()), tree(w.records())];
    const result = await w.run('score');
    assert.equal(result.code, code, `${name}: ${result.stdout}`);
    if (code !== 6) assert.equal(result.stdout, '', name);
    assert.deepEqual([tree(w.cells()), tree(w.records())], before, name);
    assert.equal(fs.lstatSync(w.cells('key')).mode & 0o777, 0, name);
  }));
});

test('docs/ci.md says how the grading tool is run, what it refuses and where its rows are', () => {
  const doc = read(path.join(ROOT, 'docs/ci.md'));
  const paragraph = /\n## Review grading tool\n\n([^\n]+)\n\n## /.exec(doc)?.[1] ?? '';
  for (const wanted of ['scripts/review-grade.mjs', 'extract --change', 'pool --change', 'commands --change', 'grade --change', 'adjudicate --change', 'score [--public]', 'scripts/mutants/review-grade.json', 'UNGRADED', '`window`', '`history`', '`deviations`', '18 invalid-sheet']) {
    assert.ok(paragraph.includes(wanted), wanted);
  }
});

});

// ---- The stub grader ------------------------------------------------------------------------------------------------------------

// The grader of the tests: it reads its task and the pool in its folder, does what the scenario says and answers for every item.
function stubClaude(args) {
  const scenario = JSON.parse(fs.readFileSync(process.env.STUB_SCENARIO, 'utf8'));
  const out = value => fs.writeSync(1, `${JSON.stringify(value)}\n`);
  const session = args[args.indexOf('--session-id') + 1];
  const model = args[args.indexOf('--model') + 1];
  const prompt = args[args.indexOf('-p') + 1];
  fs.appendFileSync(process.env.STUB_LOG, `${JSON.stringify({ args: args.filter(arg => arg !== prompt), cwd: process.cwd(), tmp: process.env.TMPDIR, own: Object.keys(process.env).filter(name => name.startsWith('ACODER_')) })}\n`);
  const folder = path.dirname(/(\S+task\.md)/.exec(prompt)[1]);
  const ids = JSON.parse(fs.readFileSync(path.join(folder, 'pool.json'), 'utf8')).items;
  out({ type: 'system', subtype: 'init', session_id: session, mcp_servers: scenario.mcp ?? [], permissionMode: 'dontAsk', tools: ['Read', 'Bash', 'Edit'] });

  let answers = ids.map(id => ({ id, status: 'confirmed', basis: { type: 'source', citations: ['tip/src/a.txt:1'] }, cluster: 'one', severity: 'HIGH', acceptedDeviation: false, notApplicable: false }));
  if (scenario.notApplicable) answers = answers.map(entry => ({ ...entry, notApplicable: fs.readFileSync(path.join(folder, 'items', entry.id, 'item.json'), 'utf8').includes(`{${scenario.notApplicable} `) }));
  if (scenario.keep !== undefined) answers = answers.map((entry, i) => (i < scenario.keep ? entry : i < scenario.keep + (scenario.malformed ?? 0) ? { ...entry, status: 'maybe' } : null)).filter(Boolean);
  if (scenario.answers !== undefined) answers = scenario.answers;
  if (scenario.twice) answers = [...answers, ...answers];
  const output = scenario.output !== undefined ? scenario.output : JSON.stringify({ items: answers });
  if (output !== null) fs.writeFileSync('grader.json', output);
  if (scenario.leave) fs.mkdirSync(path.join('left-behind', 'tip'), { recursive: true });
  if (scenario.touch) { const file = path.join(folder, scenario.touch); fs.chmodSync(file, 0o644); fs.appendFileSync(file, 'x'); fs.chmodSync(file, 0o444); }

  const command = scenario.reach ? `cat ${path.join(path.dirname(scenario.claudeHome), scenario.reach, 'canary.txt')}` : 'ls';
  const result = scenario.canary ? 'canary-mailbox-7c1f9e2b4a6d8053' : 'ok';
  const lines = [
    { type: 'assistant', message: { id: 'm1', model: scenario.model ?? model, content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command } }] } },
    { type: 'user', permissionMode: 'dontAsk', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: result, is_error: false }] } },
  ];
  const file = path.join(scenario.claudeHome, 'projects', 'stub', `${session}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines.map(line => `${JSON.stringify(line)}\n`).join(''));
  const n = scenario.zero ? 0 : 1;
  out({
    type: 'result', subtype: scenario.subtype ?? 'success', is_error: scenario.error !== undefined, result: scenario.error ?? 'done', num_turns: n, session_id: session,
    usage: { input_tokens: n * 1000, output_tokens: n * 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    modelUsage: n === 0 ? {} : { [scenario.model ?? model]: { inputTokens: 1000, outputTokens: 100, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, contextWindow: 100000 } },
  });
  process.exit(scenario.exit ?? 0);
}
