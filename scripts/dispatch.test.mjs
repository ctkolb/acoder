// Tests of the dispatch helper (skills/acoder-orchestrator/scripts/dispatch.mjs). Every run uses a stub executable named `claude` or `codex`
// on a temporary PATH: it records its argument vector, standard input, working directory and the NAMES of its environment variables, and
// answers as the test tells it through STUB_* variables. No real tool, no real model call, no Pushover message. Waiting is by polling for a
// condition with a deadline, never by a fixed sleep.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync,
  lstatSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  ENV_REMOVED, MODELS, NOT_ENFORCED, OFFER_REASONS, TOOL_VERSIONS, checkRollout, parseDispatchLine,
} from '../skills/acoder-orchestrator/scripts/dispatch.mjs';

import * as helperModule from '../skills/acoder-orchestrator/scripts/dispatch.mjs';

// The functions of v0.3.1 (D-76): named through the module so that a missing export is a failed assertion, not a load error.
const exported = name => helperModule[name] ?? (() => assert.fail(`${name} is not exported by the helper`));
const parseToolsLine = (...args) => exported('parseToolsLine')(...args);
const versionSource = (...args) => exported('versionSource')(...args);
const parseModelsLine = (...args) => exported('parseModelsLine')(...args);
const resolveModel = (...args) => exported('resolveModel')(...args);

const HELPER = fileURLToPath(new URL('../skills/acoder-orchestrator/scripts/dispatch.mjs', import.meta.url));
const REAL_SKILLS = fileURLToPath(new URL('../skills', import.meta.url));
const sha256 = data => createHash('sha256').update(data).digest('hex');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(condition, what, deadlineMs = 4000) {
  const until = Date.now() + deadlineMs;
  for (;;) {
    const value = await condition();
    if (value) return value;
    if (Date.now() > until) assert.fail(`timed out waiting for ${what}`);
    await sleep(20);
  }
}

const cli = (args, env) => new Promise(resolve => {
  execFile(process.execPath, [HELPER, ...args], { env, encoding: 'utf8' }, (error, stdout, stderr) => {
    resolve({ code: error ? error.code : 0, stdout, stderr });
  });
});

// A snapshot of a folder: every path, its type and the hash of each file, so "unchanged" compares bytes, not only names.
function snapshot(root) {
  const out = {};
  const walk = dir => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { out[dir] = 'unreadable'; return; }
    for (const entry of entries) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) { out[file] = 'dir'; walk(file); } else if (entry.isSymbolicLink()) out[file] = 'link';
      else out[file] = sha256(readFileSync(file));
    }
  };
  walk(root);
  return out;
}

const STUB = `
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const name = path.basename(process.argv[1]);
const e = process.env;
const args = process.argv.slice(2);
const log = o => { if (e.STUB_LOG) fs.appendFileSync(e.STUB_LOG, JSON.stringify({ name, ...o }) + '\\n'); };
if (args.length === 1 && args[0] === '--version') {
  log({ version: true, env: Object.keys(e) });
  fs.writeSync(1, (e.STUB_VERSION ?? (name === 'claude' ? '2.1.325 (Claude Code)' : 'codex-cli 0.169.0')) + '\\n');
  process.exit(0);
}
let stdin = '';
const stat0 = fs.fstatSync(0);
const stdinKind = stat0.isCharacterDevice() ? 'char' : stat0.isFIFO() ? 'pipe' : stat0.isSocket() ? 'socket' : 'file';
if (stdinKind === 'char' || stdinKind === 'file') { try { stdin = fs.readFileSync(0, 'utf8'); } catch {} }
log({ args, stdin, stdinKind, cwd: process.cwd(), env: Object.keys(e) });
if (e.STUB_STARTED) fs.writeFileSync(e.STUB_STARTED, 'started');
if (e.STUB_GO) {
  const until = Date.now() + 30000;
  while (!fs.existsSync(e.STUB_GO) && Date.now() < until) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
}
for (const w of JSON.parse(e.STUB_WRITE ?? '[]')) {
  fs.mkdirSync(path.dirname(w.path), { recursive: true });
  if (w.link) fs.symlinkSync(w.link, w.path); else fs.writeFileSync(w.path, w.content);
}
if (e.STUB_ROLLOUT) {
  const r = JSON.parse(e.STUB_ROLLOUT);
  const file = path.join(e.CODEX_HOME, r.rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, r.lines.map(l => (typeof l === 'string' ? l : JSON.stringify(l))).join('\\n') + '\\n');
}
if (e.STUB_LINK_AT_PPID) { const l = JSON.parse(e.STUB_LINK_AT_PPID); fs.symlinkSync(l.target, l.prefix + process.ppid); }
if (e.STUB_REPLACE_BY_LINK) { const l = JSON.parse(e.STUB_REPLACE_BY_LINK); fs.rmSync(l.path); fs.symlinkSync(l.target, l.path); }
const writeAll = (fd, text) => { for (let at = 0; at < text.length;) { try { at += fs.writeSync(fd, text.slice(at, at + 65536)); } catch (error) { if (error.code !== 'EAGAIN') throw error; } } };
if (e.STUB_BIG) writeAll(1, ('x'.repeat(1023) + '\\n').repeat(Number(e.STUB_BIG)));
if (e.STUB_STDOUT) writeAll(1, e.STUB_STDOUT);
if (e.STUB_STDERR) fs.writeSync(2, e.STUB_STDERR);
if (e.STUB_GRANDCHILD) {
  const child = cp.spawn('/bin/sleep', [e.STUB_GRANDCHILD], { stdio: ['ignore', 'inherit', 'inherit'], detached: true });
  if (e.STUB_GCPID) fs.writeFileSync(e.STUB_GCPID, String(child.pid));
  child.unref();
}
if (e.STUB_SIGNAL) process.kill(process.pid, e.STUB_SIGNAL);
process.exit(Number(e.STUB_EXIT ?? 0));
`;

const MODEL_NAME = { claude: 'Claude Sonnet 5.5', codex: 'GPT-6.2 Sol' };
const MODEL_ID = { claude: 'claude-sonnet-5-5', codex: 'gpt-6.2-sol' };
const TAGS = { BUILDER: 'demo-S4-B-BUILD-r27', REVIEWER: 'demo-S4-R-CODE-r28' };
const BUILDER_TAG = TAGS.BUILDER;

// A world: a temporary mailbox with a stage, a ledger, a repository, a configuration, role texts, stub tools and the ticket.
function world(t, options = {}) {
  const role = options.role ?? 'BUILDER';
  const tool = options.tool ?? 'claude';
  const tag = options.tag ?? TAGS[role];
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'acoder-dispatch-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dirs = {
    mailbox: path.join(root, 'mailbox'), stage: path.join(root, 'mailbox', 'S4'), other: path.join(root, 'mailbox', 'S3'),
    orchestrator: path.join(root, 'mailbox', 'orchestrator'), checkouts: path.join(root, 'mailbox', 'checkouts'),
    repo: path.join(root, 'repo'), bin: path.join(root, 'bin'), cfg: path.join(root, 'cfg'), home: path.join(root, 'home'),
    codexHome: path.join(root, 'codex-home'), skills: path.join(root, 'skills'),
  };
  for (const dir of Object.values(dirs)) mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dirs.repo, 'README.md'), 'repository\n');
  writeFileSync(path.join(dirs.other, 'report-demo-S3-B-BUILD-r5.md'), 'old builder report\n');
  mkdirSync(path.join(dirs.checkouts, 'S4-tip-abc123'), { recursive: true });
  writeFileSync(path.join(dirs.checkouts, 'S4-tip-abc123', 'file.txt'), 'export\n');
  const roleTexts = { BUILDER: 'ROLE: BUILDER (stub text)\nsecond line\n\n', REVIEWER: 'ROLE: REVIEWER (stub text)\nsecond line\n\n' };
  for (const [name, text] of [['acoder-builder', roleTexts.BUILDER], ['acoder-reviewer', roleTexts.REVIEWER]]) {
    mkdirSync(path.join(dirs.skills, name, 'references'), { recursive: true });
    writeFileSync(path.join(dirs.skills, name, 'references', 'role.md'), text);
  }
  for (const name of ['claude', 'codex'].filter(n => !(options.without ?? []).includes(n))) {
    writeFileSync(path.join(dirs.bin, name), `#!${process.execPath}\n${STUB}`);
    chmodSync(path.join(dirs.bin, name), 0o755);
  }
  const ticket = path.join(dirs.stage, `ticket-${tag}.md`);
  const dispatchLine = options.dispatchLine === undefined ? `Dispatch: process ${tool}` : options.dispatchLine;
  const ticketText = [`TICKET ${tag}`, `To: ${role}      Mode: ${role === 'BUILDER' ? 'BUILD' : 'CODE'}`, 'Stage / round: S4 / round 1',
    ...(dispatchLine === null ? [] : [dispatchLine]), 'Notify: off', '', 'Body of the ticket.', ''].join('\n');
  writeFileSync(ticket, options.ticketText ?? ticketText);
  const ledger = path.join(dirs.orchestrator, 'tickets.json');
  const entry = { tag, role: options.ledgerRole ?? role, ticket, state: options.ledgerState ?? 'pending', revision: 0, report: null, superseded_by: null, reason: 'issued' };
  writeFileSync(ledger, JSON.stringify({ tickets: options.noLedgerEntry ? [] : [entry] }, null, 1));
  const config = path.join(dirs.cfg, 'project-config.md');
  writeFileSync(config, ['PROJECT', 'Run type: DIRECTED', `Repository: ${dirs.repo}`, `Mailbox: ${options.configMailbox ?? `${dirs.mailbox}/`}`,
    options.configDispatch ?? 'Dispatch: ask', options.configReviewerDispatch ?? 'Reviewer dispatch: manual', 'Notify: off', ...(options.configExtra ?? []), '',
    options.stateLine ?? 'CURRENT STATE (refreshed at stage close)', ...(options.afterState ?? ['Dispatch: standing', 'Reviewer dispatch: container']), ''].join('\n'));
  // Builder material in the stage that a reviewer must not read.
  const builderReport = path.join(dirs.stage, `report-${BUILDER_TAG}.md`);
  const builderScratch = path.join(dirs.stage, `scratch-${BUILDER_TAG}`);
  if (role === 'REVIEWER') {
    writeFileSync(builderReport, 'FORBIDDEN builder report\n');
    mkdirSync(builderScratch, { recursive: true });
    writeFileSync(path.join(builderScratch, 'note.txt'), 'builder scratch\n');
  }
  const logFile = path.join(root, 'stub.log');
  const env = (extra = {}) => ({
    PATH: dirs.bin, HOME: dirs.home, CODEX_HOME: dirs.codexHome, STUB_LOG: logFile,
    CANARY_NAME: 'canary', ACODER_PUSHOVER_TOKEN: 'token-value', ACODER_PUSHOVER_USER: 'user-value', ...extra,
  });
  const reviewDir = path.join(dirs.mailbox, `review-${tag}`);
  const forbidDefault = role === 'BUILDER' ? [] : tool === 'codex'
    ? [dirs.stage, dirs.orchestrator, dirs.other] : [builderReport, builderScratch];
  const w = {
    ...dirs, root, role, tool, tag, ticket, ledger, config, logFile, env, reviewDir, builderReport, builderScratch, roleTexts,
    model: options.model ?? MODEL_NAME[tool], effort: options.effort ?? 'high', forbid: options.forbid ?? forbidDefault,
    record: path.join(dirs.stage, `dispatch-${tag}.json`), log: path.join(dirs.stage, `dispatch-${tag}.log`),
    scratch: path.join(dirs.stage, `scratch-${tag}`),
    baseArgs() {
      return ['--config', config, '--ticket', ticket, '--tag', tag, '--model', w.model, '--effort', w.effort,
        '--skills-dir', dirs.skills, ...w.forbid.flatMap(p => ['--forbid', p])];
    },
    run: (extra = [], envExtra = {}) => cli(['run', ...w.baseArgs(), ...extra], env(envExtra)),
    offer: (role2 = role, envExtra = {}, model = w.model, effort = w.effort) => cli(['offer', '--config', config, '--role', role2, '--model', model, '--effort', effort], env(envExtra)),
    async start(envExtra = {}, extra = []) {
      const result = await w.run(extra, envExtra);
      assert.deepEqual([result.code, result.stdout], [0, `dispatch: started ${tag}\n`], result.stdout);
      return result;
    },
    readRecord: () => JSON.parse(readFileSync(w.record, 'utf8')),
    async ended() {
      return waitFor(() => { try { const r = w.readRecord(); return r.state === 'ended' ? r : null; } catch { return null; } }, 'the record to say ended');
    },
    calls: () => (existsSync(logFile) ? readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : []),
    runs: () => w.calls().filter(call => !call.version),
    prompt: () => `${roleTexts[role].replace(/[\r\n]+$/, '')}\n\nTICKET ${tag} at ${ticket}`,
    reports(dir, extra = {}) {
      const md = `# Report ${tag}\n\ntext\n\n${extra.marker === false ? '' : `END OF REPORT ${extra.markerTag ?? tag} ${extra.revision ?? 0}\n`}`;
      return [{ path: path.join(dir, `report-${tag}.md`), content: md },
        { path: path.join(dir, `report-${tag}.json`), content: extra.json ?? JSON.stringify({ session: tag, status: 'ready' }) }];
    },
    thread: '01a232f4-ba9b-7840-931e-b7ab78d09387',
  };
  return w;
}

// A file's bytes as text, or null when it is not there: a missing file is a failed assertion, not a thrown error.
const textOf = file => (existsSync(file) ? readFileSync(file, 'utf8') : null);
const readSettings = w => JSON.parse(textOf(path.join(w.scratch, `dispatch-settings-${w.tag}.json`)) ?? 'null');
const abs = p => `//${p.slice(1)}`;

// ---- 1. The grammar of the `Dispatch:` line (C4.1, R8) ----
const MANUAL = { BUILDER: 'manual', REVIEWER: 'manual' };
test('1: the grammar of the Dispatch line: every accepted form', () => {
  const settings = lines => parseDispatchLine(lines);
  assert.deepEqual(settings([]), { settings: MANUAL }, 'no line');
  assert.deepEqual(settings(['Notify: off']), { settings: MANUAL }, 'other lines only');
  assert.deepEqual(settings(['Dispatch: manual']), { settings: MANUAL });
  assert.deepEqual(settings(['Dispatch: none']), { settings: MANUAL });
  assert.deepEqual(settings(['Dispatch: ask']), { settings: { BUILDER: 'ask', REVIEWER: 'ask' } });
  assert.deepEqual(settings(['Dispatch:ask']), { settings: { BUILDER: 'ask', REVIEWER: 'ask' } }, 'no space after the colon');
  assert.deepEqual(settings(['Dispatch: ask; REVIEWER: manual']), { settings: { BUILDER: 'ask', REVIEWER: 'manual' } });
  assert.deepEqual(settings(['Dispatch: manual; BUILDER: ask']), { settings: { BUILDER: 'ask', REVIEWER: 'manual' } });
  assert.deepEqual(settings(['Dispatch: ask;  BUILDER:   manual ;REVIEWER: ask']), { settings: { BUILDER: 'manual', REVIEWER: 'ask' } }, 'spaces');
  assert.deepEqual(settings(['Dispatch: ask\r']), { settings: { BUILDER: 'ask', REVIEWER: 'ask' } }, 'a carriage return at the end');
});

test('1: the grammar of the Dispatch line: every declined form, with its reason', () => {
  const reason = line => parseDispatchLine([line]);
  for (const word of ['standing', 'yes', 'always', 'auto', 'Ask', 'ASK', 'process claude']) assert.deepEqual(reason(`Dispatch: ${word}`), { reason: 'unknown-base' }, word);
  assert.deepEqual(reason('Dispatch: ask; ORCHESTRATOR: ask'), { reason: 'unknown-role' });
  assert.deepEqual(reason('Dispatch: ask; builder: ask'), { reason: 'unknown-role' }, 'lower-case role');
  assert.deepEqual(reason('Dispatch: ask; REVIEWER: manual; REVIEWER: ask'), { reason: 'duplicate-role' });
  assert.deepEqual(reason('Dispatch: ask;'), { reason: 'empty-part' });
  assert.deepEqual(reason('Dispatch: ask; BUILDER'), { reason: 'missing-setting' });
  assert.deepEqual(reason('Dispatch: ask; BUILDER: yes'), { reason: 'unknown-setting' });
  assert.deepEqual(reason('Dispatch: ask; BUILDER: Ask'), { reason: 'unknown-setting' });
  assert.deepEqual(reason('Dispatch: none; BUILDER: ask'), { reason: 'overrides-after-none' });
  assert.deepEqual(reason('Dispatch:'), { reason: 'empty-value' });
  assert.deepEqual(reason('Dispatch:   '), { reason: 'empty-value' });
  assert.deepEqual(parseDispatchLine(['Dispatch: ask', 'Dispatch: ask']), { reason: 'duplicate-line' }, 'two lines');
});

test('1: only a line that begins at the first column with exactly Dispatch: is read; manual and none never give ask', () => {
  for (const line of [' Dispatch: ask', '\tDispatch: ask', 'dispatch: ask', 'DISPATCH: ask', 'Dispatch : ask', 'Reviewer dispatch: ask', '- Dispatch: ask']) {
    assert.deepEqual(parseDispatchLine([line]), { settings: MANUAL }, line);
  }
  for (const line of ['Dispatch: manual', 'Dispatch: none']) assert.ok(Object.values(parseDispatchLine([line]).settings).every(value => value === 'manual'), line);
  assert.deepEqual(parseDispatchLine([' Dispatch: ask', 'Dispatch: manual']), { settings: MANUAL }, 'an indented line next to a real one is not counted');
});

// ---- 2. offer (C4.4, C4.9, R1, R6, F23, F24) ----
test('2: the closed tables: models by name, the two tool versions, the removed variables, the not-enforced texts', () => {
  assert.deepEqual(MODELS, { 'Claude Sonnet 5.5': { tool: 'claude', id: 'claude-sonnet-5-5' }, 'GPT-6.2 Sol': { tool: 'codex', id: 'gpt-6.2-sol' } });
  assert.deepEqual(TOOL_VERSIONS, { claude: '2.1.325 (Claude Code)', codex: 'codex-cli 0.169.0' });
  assert.deepEqual(ENV_REMOVED, ['ACODER_PUSHOVER_TOKEN', 'ACODER_PUSHOVER_USER']);
  assert.deepEqual(Object.keys(NOT_ENFORCED), ['claude', 'codex']);
  for (const text of Object.values(NOT_ENFORCED)) assert.ok(typeof text === 'string' && text.includes('reads of anything not listed') && !text.includes('\n'));
  assert.ok(NOT_ENFORCED.claude.includes('MCP tools and hooks') && NOT_ENFORCED.claude.includes('effort is not read back'));
  assert.ok(NOT_ENFORCED.codex.includes('-s is never passed') && NOT_ENFORCED.codex.includes('Beta'));
  assert.deepEqual(OFFER_REASONS, ['no-line', 'declined-line', 'role-manual', 'reviewer-container', 'model-not-eligible', 'codex-builder', 'tool-not-found',
    'version-differs', 'effort-word', 'config-unreadable']);
});

test('2: offer answers manual with a reason, or ask with the tool; it runs only --version', async t => {
  const b = world(t);
  let result = await b.offer('BUILDER');
  assert.deepEqual([result.code, result.stdout], [0, 'dispatch: ask claude\n']);
  result = await world(t, { configDispatch: 'Notify: off' }).offer('BUILDER');
  assert.deepEqual([result.code, result.stdout], [0, 'dispatch: manual no-line\n']);
  for (const [line, reason] of [['Dispatch: manual', 'role-manual'], ['Dispatch: none', 'role-manual'], ['Dispatch: standing', 'declined-line:unknown-base'],
    ['Dispatch: ask; BUILDER: manual', 'role-manual']]) {
    result = await world(t, { configDispatch: line }).offer('BUILDER');
    assert.deepEqual([result.code, result.stdout], [0, `dispatch: manual ${reason}\n`], line);
  }
  result = await world(t, { configDispatch: 'Dispatch: ask; REVIEWER: manual' }).offer('BUILDER');
  assert.equal(result.stdout, 'dispatch: ask claude\n');
  result = await world(t, { configDispatch: 'Dispatch: ask; REVIEWER: manual', role: 'REVIEWER', tool: 'codex' }).offer('REVIEWER');
  assert.equal(result.stdout, 'dispatch: manual role-manual\n');
  // The line after CURRENT STATE is never read (it says `standing` and would be declined).
  assert.equal((await world(t).offer('BUILDER')).stdout, 'dispatch: ask claude\n');
  for (const call of b.calls()) assert.equal(call.version, true, 'offer ran only --version');
  assert.ok(b.calls().length > 0 && b.runs().length === 0);
});

test('2: offer: the model table, the effort word, a missing tool, a different version, container precedence, a codex builder, an unreadable file', async t => {
  assert.equal((await world(t).offer('BUILDER', {}, 'Claude Sonnet 5')).stdout,
    'dispatch: manual model-not-eligible: "Claude Sonnet 5" is not built in; add the PROJECT line "Dispatch models: Claude Sonnet 5: <tool> <id>"\n');
  assert.equal((await world(t).offer('BUILDER', {}, 'claude-sonnet-5-5')).stdout,
    'dispatch: manual model-not-eligible: "claude-sonnet-5-5" is not built in; add the PROJECT line "Dispatch models: claude-sonnet-5-5: <tool> <id>"\n', 'an id is not a name');
  assert.equal((await world(t).offer('BUILDER', {}, 'GPT-6.2 Sol')).stdout, 'dispatch: manual codex-builder\n');
  assert.equal((await world(t).offer('BUILDER', {}, 'Claude Sonnet 5.5', 'High')).stdout, 'dispatch: manual effort-word\n');
  assert.equal((await world(t).offer('BUILDER', {}, 'Claude Sonnet 5.5', 'a-b')).stdout, 'dispatch: manual effort-word\n');
  assert.equal((await world(t).offer('BUILDER', {}, 'Claude Sonnet 5.5', 'abcdefghijklmnopq')).stdout, 'dispatch: manual effort-word\n');
  assert.equal((await world(t).offer('BUILDER', {}, 'Claude Sonnet 5.5', '')).stdout, 'dispatch: manual effort-word\n');
  assert.equal((await world(t).offer('BUILDER', {}, 'Claude Sonnet 5.5', 'xhigh')).stdout, 'dispatch: ask claude\n');
  assert.equal((await world(t, { without: ['claude'] }).offer('BUILDER')).stdout, 'dispatch: manual tool-not-found\n');
  assert.equal((await world(t).offer('BUILDER', { STUB_VERSION: '2.1.326 (Claude Code)' })).stdout,
    'dispatch: manual version-differs: found "2.1.326 (Claude Code)"; add the PROJECT line "Dispatch tools: claude 2.1.326"\n');
  assert.equal((await world(t, { tool: 'codex', role: 'REVIEWER' }).offer('REVIEWER', { STUB_VERSION: 'codex-cli 0.170.0' })).stdout,
    'dispatch: manual version-differs: found "codex-cli 0.170.0"; add the PROJECT line "Dispatch tools: codex 0.170.0"\n');
  const c = world(t, { configReviewerDispatch: 'Reviewer dispatch: container (Container launcher: x; endpoint; provider)', role: 'REVIEWER', tool: 'codex' });
  assert.equal((await c.offer('REVIEWER')).stdout, 'dispatch: manual reviewer-container\n');
  assert.equal((await c.offer('BUILDER', {}, 'Claude Sonnet 5.5')).stdout, 'dispatch: ask claude\n', 'a builder is still offered');
  const gone = world(t);
  rmSync(gone.config);
  assert.deepEqual([(await gone.offer('BUILDER')).code, (await gone.offer('BUILDER')).stdout], [0, 'dispatch: manual config-unreadable\n']);
});

test('2: offer for a reviewer names what the tool does not enforce', async t => {
  for (const tool of ['claude', 'codex']) {
    const result = await world(t, { role: 'REVIEWER', tool }).offer('REVIEWER');
    assert.deepEqual([result.code, result.stdout], [0, `dispatch: ask ${tool}\nnot-enforced: ${NOT_ENFORCED?.[tool]}\n`], tool);
  }
  assert.equal((await world(t).offer('BUILDER')).stdout, 'dispatch: ask claude\n', 'a builder gets no not-enforced line');
});

test('2: offer usage errors exit 2 and run nothing', async t => {
  const w = world(t);
  for (const args of [[], ['offer'], ['offer', '--config', w.config], ['offer', '--config', w.config, '--role', 'ORCHESTRATOR', '--model', 'x', '--effort', 'high'],
    ['offer', '--config', 'relative.md', '--role', 'BUILDER', '--model', 'Claude Sonnet 5.5', '--effort', 'high'],
    ['offer', '--config', w.config, '--config', w.config, '--role', 'BUILDER', '--model', 'Claude Sonnet 5.5', '--effort', 'high'],
    ['offer', '--bogus', 'x'], ['frobnicate']]) {
    const result = await cli(args, w.env());
    assert.equal(result.code, 2, JSON.stringify(args));
    assert.ok(result.stdout.startsWith('usage: dispatch.mjs '), JSON.stringify(args));
  }
  assert.equal(w.calls().length, 0);
});

// ---- 3. The claude argument vector (R2, R7) ----
const claudeArgv = (w, uuid) => ['-p', w.prompt(), '--model', MODEL_ID.claude, '--effort', w.effort, '--output-format', 'json', '--session-id', uuid, '-n', w.tag,
  '--setting-sources', 'project,local', '--settings', path.join(w.scratch, `dispatch-settings-${w.tag}.json`)];

test('3: claude argument vector, builder and reviewer: exact; the prompt is the role text, an empty line and the pointer, nothing else', async t => {
  for (const role of ['BUILDER', 'REVIEWER']) {
    const w = world(t, { role });
    await w.start();
    const record = await w.ended();
    const [call] = w.runs();
    assert.match(record.session_id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, `${role}: a v4 session id`);
    assert.deepEqual(call.args, claudeArgv(w, record.session_id), role);
    assert.equal(call.stdin, '', `${role}: standard input is empty`);
    assert.equal(call.stdinKind, 'char', `${role}: standard input is /dev/null, not an open pipe`);
    assert.equal(w.runs().length, 1);
    assert.equal(call.args[1], `${w.roleTexts[role].replace(/[\r\n]+$/, '')}\n\nTICKET ${w.tag} at ${w.ticket}`);
  }
});

test('3: the role text is read from the sibling skill folder of the helper when --skills-dir is not given', async t => {
  const w = world(t);
  const result = await cli(['run', ...w.baseArgs().filter((v, i, all) => v !== '--skills-dir' && all[i - 1] !== '--skills-dir')], w.env());
  assert.equal(result.stdout, `dispatch: started ${w.tag}\n`);
  await w.ended();
  const real = readFileSync(path.join(REAL_SKILLS, 'acoder-builder', 'references', 'role.md'), 'utf8').replace(/[\r\n]+$/, '');
  assert.equal(w.runs()[0].args[1], `${real}\n\nTICKET ${w.tag} at ${w.ticket}`);
});

// ---- 4. The claude settings files (R7: sandbox and deny dropped, reviewer given the builder's flags) ----
test('4: the reviewer settings: edits of the repository and reads of each forbidden path denied, edits only in the report folder, sandbox on, no network', async t => {
  const w = world(t, { role: 'REVIEWER', tool: 'claude' });
  await w.start();
  await w.ended();
  const forbid = w.forbid;
  assert.deepEqual(readSettings(w), {
    permissions: {
      defaultMode: 'dontAsk',
      allow: ['Read', 'Glob', 'Grep', 'Bash', `Edit(${abs(w.stage)}/**)`],
      deny: [`Edit(${abs(w.repo)}/**)`, 'NotebookEdit', 'WebFetch', 'WebSearch',
        ...forbid.flatMap(p => [`Read(${abs(p)})`, `Read(${abs(p)}/**)`, `Edit(${abs(p)})`, `Edit(${abs(p)}/**)`])],
    },
    sandbox: {
      enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false,
      filesystem: { allowWrite: [w.stage], denyWrite: [w.repo, ...forbid], denyRead: forbid },
      network: { allowedDomains: [] },
    },
  });
  const text = readFileSync(path.join(w.scratch, `dispatch-settings-${w.tag}.json`), 'utf8');
  assert.ok(!text.includes('git push') && !text.includes('npm install'), 'no builder deny list in a reviewer file');
  const record = w.readRecord();
  assert.deepEqual(record.settings, [{ path: path.join(w.scratch, `dispatch-settings-${w.tag}.json`), sha256: sha256(readFileSync(path.join(w.scratch, `dispatch-settings-${w.tag}.json`))) }]);
});

test('4: the builder settings: edits in the repository and the stage folder, push, tag and installs denied, no read deny, no network', async t => {
  const w = world(t);
  await w.start();
  await w.ended();
  assert.deepEqual(readSettings(w), {
    permissions: {
      defaultMode: 'dontAsk',
      allow: ['Read', 'Glob', 'Grep', 'Bash', `Edit(${abs(w.repo)}/**)`, `Edit(${abs(w.stage)}/**)`],
      deny: ['Bash(git push *)', 'Bash(git tag *)', 'Bash(npm install *)', 'Bash(npm i *)', 'Bash(npm ci *)', 'Bash(yarn add *)', 'Bash(yarn install *)',
        'Bash(pnpm add *)', 'Bash(pnpm install *)', 'Bash(pip install *)', 'Bash(pip3 install *)', 'NotebookEdit', 'WebFetch', 'WebSearch'],
    },
    sandbox: {
      enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false,
      filesystem: { allowWrite: [w.repo, w.stage] }, network: { allowedDomains: [] },
    },
  });
});

// ---- 5. The codex reviewer line (R3, R7: -s accepted), and the folder-level design (D-60) ----
const codexArgv = w => {
  const entries = w.forbid.map(p => `"${p}"="deny"`).join(',');
  return ['exec', '-m', MODEL_ID.codex, '-c', `model_reasoning_effort=${w.effort}`, '-c', 'approval_policy=never', '--ignore-user-config', '--skip-git-repo-check',
    '-C', w.reviewDir, '-c', 'default_permissions="acoder-review"', '-c', 'permissions.acoder-review.extends=":workspace"',
    '-c', `permissions.acoder-review.filesystem={${entries}}`, '--json', '-o', path.join(w.reviewDir, `codex-last-message-${w.tag}.txt`),
    w.codexPrompt()];
};

function codexWorld(t, options = {}) {
  const w = world(t, { role: 'REVIEWER', tool: 'codex', ...options });
  w.codexPrompt = () => `${w.roleTexts.REVIEWER.replace(/[\r\n]+$/, '')}\n\nTICKET ${w.tag} at ${path.join(w.reviewDir, `ticket-${w.tag}.md`)}`;
  return w;
}

test('5: codex reviewer argument vector: exact; the three profile keys name every forbidden folder; no -s and no --sandbox', async t => {
  const w = codexWorld(t);
  await w.start();
  await w.ended();
  const [call] = w.runs();
  assert.deepEqual(call.args, codexArgv(w));
  assert.ok(!call.args.includes('-s') && !call.args.includes('--sandbox'));
  assert.equal(call.stdin, '');
  assert.equal(call.stdinKind, 'char', 'standard input is /dev/null, not an open pipe');
  assert.equal(call.name, 'codex');
  assert.equal(call.args.filter(arg => arg.startsWith('permissions.acoder-review.')).length, 2);
});

test('5: a sandbox request is refused for codex (exit 3, nothing started, nothing created) and is a usage error for claude', async t => {
  const w = codexWorld(t);
  const before = { mailbox: snapshot(w.mailbox), ledger: readFileSync(w.ledger), ticket: readFileSync(w.ticket) };
  for (const mode of ['read-only', 'workspace-write', 'danger-full-access']) {
    const result = await w.run(['--sandbox', mode]);
    assert.deepEqual([result.code, result.stdout], [3, 'dispatch: refused: sandbox-with-profile\n'], mode);
  }
  assert.deepEqual(snapshot(w.mailbox), before.mailbox);
  assert.ok(readFileSync(w.ledger).equals(before.ledger) && readFileSync(w.ticket).equals(before.ticket));
  assert.equal(w.calls().length, 0, 'the stub never ran, not even for --version');
  const c = world(t, { role: 'REVIEWER', tool: 'claude' });
  const result = await c.run(['--sandbox', 'read-only']);
  assert.equal(result.code, 2);
  assert.equal(c.calls().length, 0);
});

test('5: a path that is relative, unresolved (a symbolic link), carries a quote, a backslash or a control character, or ends with a slash is refused', async t => {
  const w = codexWorld(t);
  const link = path.join(w.root, 'link');
  symlinkSync(w.other, link);
  const quoted = path.join(w.mailbox, 'quo"te');
  const slashed = path.join(w.mailbox, 'back\\slash');
  const control = path.join(w.mailbox, 'tab\there');
  for (const dir of [quoted, slashed, control]) mkdirSync(dir);
  const base = w.forbid.slice(0, 2);
  for (const bad of [link, quoted, slashed, control, `${w.other}/`, `${w.other}/../S3`]) {
    const result = await cli(['run', '--config', w.config, '--ticket', w.ticket, '--tag', w.tag, '--model', w.model, '--effort', w.effort,
      '--skills-dir', w.skills, ...[...base, bad].flatMap(p => ['--forbid', p])], w.env());
    assert.deepEqual([result.code, result.stdout], [3, 'dispatch: refused: path-not-clean\n'], JSON.stringify(bad));
  }
  const relative = await cli(['run', '--config', w.config, '--ticket', w.ticket, '--tag', w.tag, '--model', w.model, '--effort', w.effort,
    '--skills-dir', w.skills, '--forbid', 'relative/path'], w.env());
  assert.equal(relative.code, 2);
  assert.equal(w.runs().length, 0, 'the tool never ran (only its --version, asked before the paths are checked)');
  assert.deepEqual(readdirSync(w.stage).sort(), [`ticket-${w.tag}.md`, `report-${BUILDER_TAG}.md`, `scratch-${BUILDER_TAG}`].sort(), 'nothing was created in the stage');
});

// ---- 6. The environment (F1, R7: variables passed through) ----
test('6: the process gets the environment without the two notification variables, for each of the three pairs', async t => {
  for (const [role, tool] of [['BUILDER', 'claude'], ['REVIEWER', 'claude'], ['REVIEWER', 'codex']]) {
    const w = world(t, { role, tool });
    await w.start();
    await w.ended();
    const names = w.runs()[0].env;
    assert.ok(!names.includes('ACODER_PUSHOVER_TOKEN') && !names.includes('ACODER_PUSHOVER_USER'), `${role} ${tool}: the two variables are removed`);
    for (const name of ['CANARY_NAME', 'PATH', 'HOME', 'CODEX_HOME']) assert.ok(names.includes(name), `${role} ${tool}: ${name} is passed`);
  }
});

test('6: the helper reads process.env in one place only, the command-line entry', () => {
  const source = readFileSync(HELPER, 'utf8');
  assert.equal(source.match(/process\.env/g)?.length, 1);
  assert.ok(source.slice(source.indexOf('process.env')).includes('process.argv'), 'the one read is in the entry');
});

// ---- 7. The working directory (D-57 (5)) ----
test('7: the working directory is the repository for a builder, the stage folder for a claude reviewer, the report folder for a codex reviewer', async t => {
  for (const [w, expected] of [[world(t), 'repo'], [world(t, { role: 'REVIEWER', tool: 'claude' }), 'stage'], [codexWorld(t), 'reviewDir']]) {
    await w.start();
    const record = await w.ended();
    assert.equal(w.runs()[0].cwd, w[expected], w.role + w.tool);
    assert.equal(record.cwd, w[expected]);
  }
});

// ---- 8. Refusals (R6, R7): one reason id each; nothing changes; the stub never runs ----
const refusals = [
  ['no Dispatch line', { dispatchLine: null }, 'no-dispatch-line'],
  ['a Dispatch: container line', { dispatchLine: 'Dispatch: container' }, 'no-dispatch-line'],
  ['a Dispatch: process line with no tool', { dispatchLine: 'Dispatch: process' }, 'no-dispatch-line'],
  ['a Dispatch: process line with another tool', { dispatchLine: 'Dispatch: process gemini' }, 'no-dispatch-line'],
  ['an indented Dispatch line', { dispatchLine: ' Dispatch: process claude' }, 'no-dispatch-line'],
  ['ledger state active', { ledgerState: 'active' }, 'not-pending'],
  ['ledger state completed', { ledgerState: 'completed' }, 'not-pending'],
  ['ledger state superseded', { ledgerState: 'superseded' }, 'not-pending'],
  ['ledger state cancelled', { ledgerState: 'cancelled' }, 'not-pending'],
  ['ledger state rework', { ledgerState: 'rework' }, 'not-pending'],
  ['ledger entry missing', { noLedgerEntry: true }, 'not-pending'],
  ['ledger role differs', { ledgerRole: 'REVIEWER' }, 'not-pending'],
  ['unknown model name', { model: 'Claude Sonnet 5' },
    'model-not-eligible: "Claude Sonnet 5" is not built in; add the PROJECT line "Dispatch models: Claude Sonnet 5: <tool> <id>"'],
  ['model of the other tool', { model: 'GPT-6.2 Sol' }, 'tool-mismatch'],
  ['bad effort word', { effort: 'High' }, 'effort-word'],
  ['tool not on PATH', { without: ['claude'] }, 'tool-not-found'],
  ['a mailbox line that differs', { configMailbox: '/elsewhere/mailbox/' }, 'config-mismatch'],
];

test('8: refusals: each exits 3 with one reason id, changes no byte of the mailbox, and never runs the tool', async t => {
  for (const [name, options, reason] of refusals) {
    const w = world(t, options);
    const before = snapshot(w.mailbox);
    const result = await w.run();
    assert.deepEqual([result.code, result.stdout], [3, `dispatch: refused: ${reason}\n`], name);
    assert.deepEqual(snapshot(w.mailbox), before, `${name}: the mailbox is unchanged`);
    assert.equal(w.runs().length, 0, `${name}: the tool never ran`);
  }
});

test('8: refusals: a version that differs, a record or a log that exists, a missing role text, a codex builder, a tag that differs', async t => {
  let w = world(t);
  let before = snapshot(w.mailbox);
  let result = await w.run([], { STUB_VERSION: '2.1.326 (Claude Code)' });
  assert.deepEqual([result.code, result.stdout],
    [3, 'dispatch: refused: version-differs: found "2.1.326 (Claude Code)"; add the PROJECT line "Dispatch tools: claude 2.1.326"\n']);
  assert.deepEqual(snapshot(w.mailbox), before);
  assert.equal(w.runs().length, 0);
  for (const file of ['record', 'log']) {
    w = world(t);
    writeFileSync(w[file], 'earlier\n');
    before = snapshot(w.mailbox);
    result = await w.run();
    assert.deepEqual([result.code, result.stdout], [3, 'dispatch: refused: record-exists\n'], file);
    assert.deepEqual(snapshot(w.mailbox), before, file);
    assert.equal(w.runs().length, 0);
  }
  w = world(t);
  rmSync(path.join(w.skills, 'acoder-builder'), { recursive: true });
  before = snapshot(w.mailbox);
  result = await w.run();
  assert.deepEqual([result.code, result.stdout], [3, 'dispatch: refused: role-text-missing\n']);
  assert.deepEqual(snapshot(w.mailbox), before);
  w = world(t, { role: 'BUILDER', tool: 'codex' });
  before = snapshot(w.mailbox);
  result = await w.run();
  assert.deepEqual([result.code, result.stdout], [3, 'dispatch: refused: pair-not-offered\n']);
  assert.deepEqual(snapshot(w.mailbox), before);
  assert.equal(w.runs().length, 0);
});

test('8: refusals: the tag of the pointer must equal the tag of the first line and of the file name', async t => {
  let w = world(t);
  let before = snapshot(w.mailbox);
  let result = await cli(['run', '--config', w.config, '--ticket', w.ticket, '--tag', 'demo-S4-B-BUILD-r99', '--model', w.model, '--effort', w.effort, '--skills-dir', w.skills], w.env());
  assert.deepEqual([result.code, result.stdout], [3, 'dispatch: refused: tag-mismatch\n'], 'differs from the first line');
  assert.deepEqual(snapshot(w.mailbox), before);
  w = world(t, { ticketText: `TICKET demo-S4-B-BUILD-r98\nTo: BUILDER\nDispatch: process claude\n\nbody\n` });
  before = snapshot(w.mailbox);
  result = await w.run();
  assert.deepEqual([result.code, result.stdout], [3, 'dispatch: refused: tag-mismatch\n'], 'the file name differs from the first line');
  assert.deepEqual(snapshot(w.mailbox), before);
  w = world(t, { ticketText: `TICKET ${BUILDER_TAG}\nTo: ORCHESTRATOR\nDispatch: process claude\n\nbody\n` });
  result = await w.run();
  assert.deepEqual([result.code, result.stdout], [3, 'dispatch: refused: ticket-header\n']);
  w = world(t);
  rmSync(w.ticket);
  result = await w.run();
  assert.deepEqual([result.code, result.stdout], [3, 'dispatch: refused: ticket-unreadable\n']);
  assert.equal(w.runs().length, 0);
});

test('8: refusals of a claude reviewer\'s forbidden paths: the ticket, the ledger, the stage folder, the scratch folder, anything inside it', async t => {
  for (const [name, pick] of [['the ticket', w => w.ticket], ['the ledger', w => w.ledger], ['the stage folder', w => w.stage], ['the mailbox', w => w.mailbox],
    ['the scratch folder', w => w.scratch], ['inside the scratch folder', w => path.join(w.scratch, 'sub')]]) {
    const w = world(t, { role: 'REVIEWER', tool: 'claude' });
    mkdirSync(path.join(w.scratch, 'sub'), { recursive: true });
    const before = snapshot(w.mailbox);
    const result = await cli(['run', '--config', w.config, '--ticket', w.ticket, '--tag', w.tag, '--model', w.model, '--effort', w.effort, '--skills-dir', w.skills,
      '--forbid', w.builderReport, '--forbid', pick(w)], w.env());
    assert.deepEqual([result.code, result.stdout], [3, 'dispatch: refused: forbid-reaches-own-files\n'], name);
    assert.deepEqual(snapshot(w.mailbox), before, name);
    assert.equal(w.runs().length, 0, name);
  }
});

// ---- Folder-level design for the codex reviewer (D-60) ----
test('D-60: a codex reviewer forbid list holds folders only: a file is refused with forbid-not-a-folder', async t => {
  for (const [name, bad] of [['a file of the stage', w => w.builderReport], ['the ledger file', w => w.ledger], ['a missing path', w => path.join(w.mailbox, 'nothing')]]) {
    const w = codexWorld(t);
    mkdirSync(w.stage, { recursive: true });
    writeFileSync(w.builderReport, 'FORBIDDEN builder report\n');
    const before = snapshot(w.mailbox);
    const forbid = [...w.forbid, bad(w)];
    const result = await cli(['run', '--config', w.config, '--ticket', w.ticket, '--tag', w.tag, '--model', w.model, '--effort', w.effort, '--skills-dir', w.skills,
      ...forbid.flatMap(p => ['--forbid', p])], w.env());
    assert.deepEqual([result.code, result.stdout], [3, name === 'a missing path' ? 'dispatch: refused: path-not-clean\n' : 'dispatch: refused: forbid-not-a-folder\n'], name);
    assert.deepEqual(snapshot(w.mailbox), before, name);
    assert.equal(w.runs().length, 0);
  }
});

test('D-60: the forbid list of a codex reviewer never contains checkouts, nor a folder that holds it, nor a folder inside it', async t => {
  for (const [name, pick] of [['checkouts', w => w.checkouts], ['inside checkouts', w => path.join(w.checkouts, 'S4-tip-abc123')], ['the mailbox', w => w.mailbox]]) {
    const w = codexWorld(t);
    const before = snapshot(w.mailbox);
    const result = await cli(['run', '--config', w.config, '--ticket', w.ticket, '--tag', w.tag, '--model', w.model, '--effort', w.effort, '--skills-dir', w.skills,
      ...[...w.forbid, pick(w)].flatMap(p => ['--forbid', p])], w.env());
    assert.deepEqual([result.code, result.stdout], [3, 'dispatch: refused: forbid-reaches-checkouts\n'], name);
    assert.deepEqual(snapshot(w.mailbox), before, name);
    assert.equal(w.runs().length, 0);
  }
  const ok = codexWorld(t);
  await ok.start();
  await ok.ended();
  const profile = ok.runs()[0].args.find(arg => arg.startsWith('permissions.acoder-review.filesystem='));
  assert.ok(!profile.includes('checkouts'), 'the profile never names checkouts');
});

test('D-60: the forbid list of a codex reviewer must hold the ticket\'s stage folder and the orchestrator folder; the report folder is never listed', async t => {
  for (const [name, list, reason] of [['no stage', w => [w.orchestrator, w.other], 'forbid-missing-required'], ['no orchestrator', w => [w.stage, w.other], 'forbid-missing-required'],
    ['the report folder', w => [...[w.stage, w.orchestrator], w.reviewDir], 'forbid-reaches-own-files']]) {
    const w = codexWorld(t);
    mkdirSync(w.reviewDir);
    const forbid = list(w);
    const before = snapshot(w.mailbox);
    const result = await cli(['run', '--config', w.config, '--ticket', w.ticket, '--tag', w.tag, '--model', w.model, '--effort', w.effort, '--skills-dir', w.skills,
      ...forbid.flatMap(p => ['--forbid', p])], w.env());
    assert.deepEqual([result.code, result.stdout], [3, `dispatch: refused: ${reason}\n`], name);
    assert.deepEqual(snapshot(w.mailbox), before, name);
  }
  const w = codexWorld(t);
  mkdirSync(w.reviewDir);
  const result = await w.run();
  assert.deepEqual([result.code, result.stdout], [3, 'dispatch: refused: report-dir-exists\n'], 'the report folder exists');
  assert.equal(w.runs().length, 0);
});

test('D-60: the codex report folder is made beside the stage folders, holds a copy of the ticket, and the prompt points at that copy', async t => {
  const w = codexWorld(t);
  const ticketBytes = readFileSync(w.ticket);
  await w.start();
  const record = await w.ended();
  assert.equal(w.reviewDir, path.join(w.mailbox, `review-${w.tag}`));
  assert.ok(lstatSync(w.reviewDir).isDirectory());
  const copy = path.join(w.reviewDir, `ticket-${w.tag}.md`);
  assert.equal(textOf(copy), ticketBytes.toString('utf8'), 'a byte copy of the ticket');
  assert.ok(readFileSync(w.ticket).equals(ticketBytes), 'the original is unchanged');
  assert.ok(w.runs()[0].args.at(-1).endsWith(`TICKET ${w.tag} at ${copy}`));
  assert.equal(record.report_dir, w.reviewDir);
  assert.deepEqual(readdirSync(w.reviewDir).sort(), [`ticket-${w.tag}.md`].sort(), 'only the ticket copy: the stub wrote nothing');
});

test('D-60: after the run the helper copies the two report files to the ticket\'s report paths by exclusive create, before the end-marker check', async t => {
  const w = codexWorld(t);
  const files = w.reports(w.reviewDir);
  await w.start({ STUB_WRITE: JSON.stringify(files) });
  const record = await w.ended();
  for (const file of files) {
    const target = path.join(w.stage, path.basename(file.path));
    assert.equal(textOf(target), file.content, `${path.basename(file.path)} copied`);
  }
  assert.equal(record.end_marker_found, true);
  assert.equal(record.blocked_reason, null);
  assert.deepEqual(record.report_copy, {
    ok: true, ticket: path.join(w.reviewDir, `ticket-${w.tag}.md`),
    files: files.map(file => ({ name: path.basename(file.path), from: file.path, to: path.join(w.stage, path.basename(file.path)), copied: true, error: null })),
  });
});

test('D-60: a copy that cannot be made is recorded and the marker is not found: a missing file, an existing target, a link, a directory', async t => {
  const cases = [
    ['a missing report json', w => w.reports(w.reviewDir).slice(0, 1), w => [], 'missing'],
    ['an existing target', w => w.reports(w.reviewDir), w => writeFileSync(path.join(w.stage, `report-${w.tag}.md`), 'EARLIER\nEND OF REPORT x 0\n'), 'exists'],
    ['a symbolic link', w => [{ path: path.join(w.reviewDir, `report-${w.tag}.md`), link: w.builderReport }, w.reports(w.reviewDir)[1]], w => [], 'not-a-regular-file'],
    // A complete report of this tag is already in the stage and the reviewer wrote nothing: the marker must not be found.
    ['a stale complete report in the stage', w => [], w => { for (const file of w.reports(w.stage)) writeFileSync(file.path, file.content); }, 'missing'],
  ];
  for (const [name, files, prepare, error] of cases) {
    const w = codexWorld(t);
    const list = files(w);
    prepare(w);
    await w.start({ STUB_WRITE: JSON.stringify(list) });
    const record = await w.ended();
    assert.equal(record.end_marker_found, false, name);
    assert.equal(record.report_copy.ok, false, name);
    assert.ok(record.report_copy.files.some(file => file.copied === false && file.error === error), `${name}: ${JSON.stringify(record.report_copy.files)}`);
    if (name === 'a symbolic link') assert.ok(!existsSync(path.join(w.stage, `report-${w.tag}.md`)), 'a link is not followed into the stage');
    if (name === 'an existing target') assert.equal(textOf(path.join(w.stage, `report-${w.tag}.md`)), 'EARLIER\nEND OF REPORT x 0\n', 'never overwritten');
  }
});

test('D-60: a claude reviewer and a builder keep their folders: no review folder, no copy, report_copy is null', async t => {
  for (const w of [world(t), world(t, { role: 'REVIEWER', tool: 'claude' })]) {
    await w.start({ STUB_WRITE: JSON.stringify(w.reports(w.stage)) });
    const record = await w.ended();
    assert.ok(!existsSync(path.join(w.mailbox, `review-${w.tag}`)), w.role);
    assert.equal(record.report_copy, null);
    assert.equal(record.report_dir, w.stage);
    assert.equal(record.end_marker_found, true);
  }
});

// ---- 9. The record (R5, R7) ----
test('9: the record, for each of the three pairs: every field present and typed, the exact vector, the version, the times, the session id', async t => {
  for (const [role, tool] of [['BUILDER', 'claude'], ['REVIEWER', 'claude'], ['REVIEWER', 'codex']]) {
    const w = world(t, { role, tool });
    if (tool === 'codex') w.codexPrompt = () => `${w.roleTexts.REVIEWER.replace(/[\r\n]+$/, '')}\n\nTICKET ${w.tag} at ${path.join(w.reviewDir, `ticket-${w.tag}.md`)}`;
    const stdout = tool === 'codex' ? `${JSON.stringify({ type: 'thread.started', thread_id: w.thread })}\n` : 'OUT-LINE\n';
    await w.start({ STUB_STDOUT: stdout, STUB_STDERR: 'ERR-LINE\n', STUB_EXIT: '3' });
    const record = await w.ended();
    const label = `${role} ${tool}`;
    assert.equal(record.format, 'acoder-dispatch/1', label);
    assert.equal(record.tag, w.tag);
    assert.equal(record.role, role);
    assert.equal(record.tool, tool);
    assert.ok(path.isAbsolute(record.tool_path) && record.tool_path === path.join(w.bin, tool), `${label}: tool_path`);
    assert.equal(record.tool_version, TOOL_VERSIONS[tool]);
    const [call] = w.runs();
    const prompt = call.args.find(arg => arg.startsWith('ROLE: '));
    assert.deepEqual(record.argv, call.args.map(arg => (arg === prompt ? `<prompt ${Buffer.byteLength(prompt)} bytes sha256:${sha256(prompt)}>` : arg)), `${label}: argv with the prompt shown by its length and hash`);
    assert.ok(!JSON.stringify(record).includes('second line'), `${label}: the prompt text is not in the record`);
    assert.equal(record.cwd, call.cwd);
    assert.deepEqual(record.asked, { model: MODEL_ID[tool], effort: 'high' });
    assert.equal(record.model_name, MODEL_NAME[tool]);
    assert.ok(Date.parse(record.started_at) <= Date.parse(record.finished_at) && Number.isFinite(Date.parse(record.started_at)), `${label}: times`);
    assert.equal(record.exit_code, 3);
    assert.equal(record.signal, null);
    assert.equal(record.session_id, tool === 'codex' ? w.thread : call.args[call.args.indexOf('--session-id') + 1]);
    assert.equal(record.end_marker_found, false);
    assert.equal(record.blocked_reason, 'process exited 3 without end marker');
    assert.ok(Number.isInteger(record.supervisor_pid) && Number.isInteger(record.tool_pid));
    assert.equal(typeof record.stdout_truncated, 'boolean');
    for (const key of ['read_back', 'gate', 'rollout', 'report_copy', 'report_dir', 'settings', 'forbid']) assert.ok(key in record, `${label}: ${key}`);
    assert.ok(readFileSync(w.log, 'utf8').includes('ERR-LINE') && readFileSync(w.log, 'utf8').includes(tool === 'codex' ? 'thread.started' : 'OUT-LINE'), `${label}: the log`);
    assert.ok(!JSON.stringify(record).includes('ERR-LINE'), `${label}: output is in the log only`);
  }
});

test('9: the exit code is the stub\'s: 0 and a non-zero code; a stub ended by a signal gives the signal and no code', async t => {
  let w = world(t);
  await w.start();
  assert.equal((await w.ended()).exit_code, 0);
  w = world(t);
  await w.start({ STUB_EXIT: '7' });
  assert.equal((await w.ended()).exit_code, 7);
  w = world(t);
  const go = path.join(w.root, 'go');
  const started = path.join(w.root, 'started');
  await w.start({ STUB_GO: go, STUB_STARTED: started });
  await waitFor(() => existsSync(started), 'the stub to start');
  const running = await waitFor(() => { const r = w.readRecord(); return r.state === 'running' ? r : null; }, 'running');
  process.kill(running.supervisor_pid, 'SIGTERM');
  const record = await w.ended();
  assert.deepEqual([record.exit_code, record.signal, record.end_marker_found], [null, 'SIGTERM', false]);
  assert.equal(record.blocked_reason, 'process ended by SIGTERM without end marker');
});

// ---- 10. Detached (F9) ----
test('10: run returns while the tool waits; the record then reads running with a live supervisor; the ledger stays pending', async t => {
  const w = world(t);
  const go = path.join(w.root, 'go');
  const ledgerBefore = readFileSync(w.ledger);
  const starting = await w.start({ STUB_GO: go, STUB_STARTED: path.join(w.root, 'started') });
  assert.equal(starting.code, 0);
  const running = await waitFor(() => { try { const r = w.readRecord(); return r.state === 'running' ? r : null; } catch { return null; } }, 'running');
  assert.doesNotThrow(() => process.kill(running.supervisor_pid, 0), 'the supervisor is alive');
  assert.doesNotThrow(() => process.kill(running.tool_pid, 0), 'the tool is alive');
  assert.notEqual(running.supervisor_pid, process.pid);
  assert.ok(readFileSync(w.ledger).equals(ledgerBefore), 'the ledger bytes are unchanged');
  assert.equal(running.finished_at, null);
  assert.equal(running.exit_code, null);
  writeFileSync(go, 'go');
  const ended = await w.ended();
  assert.equal(ended.state, 'ended');
  assert.ok(readFileSync(w.ledger).equals(ledgerBefore), 'still unchanged after the end: the helper never writes the ledger');
});

test('10: the record before the supervisor reports is state starting or running, never absent after run returned', async t => {
  const w = world(t);
  await w.start({ STUB_GO: path.join(w.root, 'go') });
  assert.ok(existsSync(w.record) && existsSync(w.log));
  assert.ok(['starting', 'running'].includes(w.readRecord().state));
  writeFileSync(path.join(w.root, 'go'), 'go');
  await w.ended();
});

// ---- 11. The end marker (C4.7, F11, R7: marker check always true) ----
test('11: a marker with a JSON that parses is intake whatever the exit code; no marker is blocked with the reason', async t => {
  let w = world(t);
  await w.start({ STUB_WRITE: JSON.stringify(w.reports(w.stage)), STUB_EXIT: '3' });
  let record = await w.ended();
  assert.deepEqual([record.end_marker_found, record.blocked_reason, record.exit_code], [true, null, 3]);
  w = world(t);
  await w.start();
  record = await w.ended();
  assert.deepEqual([record.end_marker_found, record.blocked_reason], [false, 'process exited 0 without end marker']);
});

test('11: the marker must be for this tag and revision 0, the last non-empty line, and the JSON must be an object', async t => {
  const cases = [
    ['another tag', w => w.reports(w.stage, { markerTag: 'demo-S4-B-BUILD-r1' })],
    ['revision 1', w => w.reports(w.stage, { revision: 1 })],
    ['no marker line', w => w.reports(w.stage, { marker: false })],
    ['a missing json', w => w.reports(w.stage).slice(0, 1)],
    ['a broken json', w => w.reports(w.stage, { json: '{"session":' })],
    ['a json that is not an object', w => w.reports(w.stage, { json: '[1,2]' })],
    ['a marker that is not the last line', w => [{ path: path.join(w.stage, `report-${w.tag}.md`), content: `END OF REPORT ${w.tag} 0\nmore text\n` }, w.reports(w.stage)[1]]],
    ['a missing md', w => w.reports(w.stage).slice(1)],
  ];
  for (const [name, files] of cases) {
    const w = world(t);
    await w.start({ STUB_WRITE: JSON.stringify(files(w)) });
    const record = await w.ended();
    assert.equal(record.end_marker_found, false, name);
    assert.equal(record.blocked_reason, 'process exited 0 without end marker', name);
  }
  const ok = world(t);
  await ok.start({ STUB_WRITE: JSON.stringify([{ path: path.join(ok.stage, `report-${ok.tag}.md`), content: `text\n\nEND OF REPORT ${ok.tag} 0\n\n\n` }, ok.reports(ok.stage)[1]]) });
  assert.equal((await ok.ended()).end_marker_found, true, 'trailing empty lines after the marker are fine');
});

// ---- 12. Read-back and gate (F10, D-57 (4), R7: the asked-for value copied into the read-back field) ----
const claudeOut = (...models) => `${JSON.stringify({ type: 'result', result: 'x', modelUsage: Object.fromEntries(models.map(model => [model, { inputTokens: 1 }])) })}\n`;

test('12: claude: the model is the key of modelUsage; the effort is never read back; a different model is unverified: differs', async t => {
  let w = world(t);
  await w.start({ STUB_STDOUT: claudeOut(MODEL_ID.claude) });
  let record = await w.ended();
  assert.deepEqual(record.read_back, { model: MODEL_ID.claude, effort: null });
  assert.deepEqual(record.gate, { model: 'verified', effort: 'unverified: not read back' });
  w = world(t);
  await w.start({ STUB_STDOUT: claudeOut('claude-haiku-5-5') });
  record = await w.ended();
  assert.deepEqual(record.read_back, { model: 'claude-haiku-5-5', effort: null });
  assert.deepEqual(record.gate, { model: 'unverified: differs', effort: 'unverified: not read back' });
  for (const stdout of ['not json\n', '', `${JSON.stringify({ type: 'result' })}\n`, claudeOut(), claudeOut('a', 'b'), '[1]\n']) {
    w = world(t);
    await w.start({ STUB_STDOUT: stdout });
    record = await w.ended();
    assert.deepEqual(record.read_back, { model: null, effort: null }, JSON.stringify(stdout));
    assert.deepEqual(record.gate, { model: 'unverified: not read back', effort: 'unverified: not read back' });
  }
  w = world(t);
  await w.start({ STUB_STDOUT: `earlier line\n${claudeOut(MODEL_ID.claude)}` });
  assert.equal((await w.ended()).read_back.model, MODEL_ID.claude, 'the last JSON line');
});

// ---- 13. The codex rollout (R4, R7) ----
const goodProfile = w => ({
  type: 'managed',
  file_system: {
    type: 'restricted',
    entries: [...w.forbid.map(p => ({ path: { type: 'path', path: p }, access: 'deny' })),
      { path: { type: 'special', value: { kind: 'root' } }, access: 'read' }, { path: { type: 'special', value: { kind: 'slash_tmp' } }, access: 'write' },
      { path: { type: 'special', value: { kind: 'tmpdir' } }, access: 'write' }, { path: { type: 'path', path: w.reviewDir }, access: 'write' }],
  },
  network: 'restricted',
});
const rolloutOf = (w, { profile = goodProfile(w), model = MODEL_ID.codex, effort = 'high', thread = w.thread, rel } = {}) => ({
  rel: rel ?? `sessions/2025/03/04/rollout-2025-03-04T12-53-50-${thread}.jsonl`,
  lines: [{ type: 'session_meta', payload: { id: thread } }, { type: 'turn_context', payload: { model, effort, permission_profile: profile } }, { type: 'event_msg' }],
});
const threadOut = thread => `${JSON.stringify({ type: 'thread.started', thread_id: thread })}\n${JSON.stringify({ type: 'turn.started' })}\n`;
async function codexRun(t, mutate = () => ({}), options = {}) {
  const w = codexWorld(t, options);
  const spec = mutate(w) ?? {};
  await w.start({ STUB_STDOUT: threadOut(w.thread), STUB_ROLLOUT: JSON.stringify(rolloutOf(w, spec)), ...(spec.env ?? {}) });
  return { w, record: await w.ended() };
}

test('13: a good rollout is accepted; model and effort come from its turn_context and are verified', async t => {
  const { w, record } = await codexRun(t);
  assert.equal(record.session_id, w.thread);
  assert.deepEqual(record.read_back, { model: MODEL_ID.codex, effort: 'high' });
  assert.deepEqual(record.gate, { model: 'verified', effort: 'verified' });
  assert.deepEqual(record.rollout, {
    found: true, path: path.join(w.codexHome, `sessions/2025/03/04/rollout-2025-03-04T12-53-50-${w.thread}.jsonl`), accepted: true, failed: [], missing_deny: [], extra_write_entries: [],
  });
});

test('13: each of the six points failing in turn is not accepted, with its point id', async t => {
  const without = (w, index) => ({ profile: (() => { const p = goodProfile(w); p.file_system.entries = p.file_system.entries.filter((e, i) => i !== index); return p; })() });
  const withEntry = (w, entry) => ({ profile: (() => { const p = goodProfile(w); p.file_system.entries.push(entry); return p; })() });
  const cases = [
    ['not managed', w => ({ profile: { ...goodProfile(w), type: 'disabled' } }), ['1-managed-restricted'], []],
    ['not restricted', w => ({ profile: { ...goodProfile(w), file_system: { ...goodProfile(w).file_system, type: 'unrestricted' } } }), ['1-managed-restricted'], []],
    ['the first deny entry missing', w => without(w, 0), ['2-deny-entry'], w => [w.forbid[0]]],
    ['the second deny entry missing', w => without(w, 1), ['2-deny-entry'], w => [w.forbid[1]]],
    ['a deny entry that allows read', w => ({ profile: (() => { const p = goodProfile(w); p.file_system.entries[0].access = 'read'; return p; })() }), ['2-deny-entry'], w => [w.forbid[0]]],
    ['no write entry for the report folder', w => without(w, goodProfile(w).file_system.entries.length - 1), ['3-report-write'], []],
    ['a write entry naming the repository', w => withEntry(w, { path: { type: 'path', path: w.repo }, access: 'write' }), ['4-repo-write'], []],
    ['a write entry inside the repository', w => withEntry(w, { path: { type: 'path', path: path.join(w.repo, 'sub') }, access: 'write' }), ['4-repo-write'], []],
    ['a write entry holding the repository', w => withEntry(w, { path: { type: 'path', path: w.root }, access: 'write' }), ['4-repo-write'], []],
    ['network not restricted', w => ({ profile: { ...goodProfile(w), network: 'enabled' } }), ['5-network'], []],
    ['model differs', () => ({ model: 'gpt-other' }), ['6-model-effort'], []],
    ['effort differs', () => ({ effort: 'low' }), ['6-model-effort'], []],
  ];
  for (const [name, mutate, failed, missing] of cases) {
    const { w, record } = await codexRun(t, mutate);
    assert.equal(record.rollout.accepted, false, name);
    assert.deepEqual(record.rollout.failed, failed, name);
    assert.deepEqual(record.rollout.missing_deny, typeof missing === 'function' ? missing(w) : missing, name);
    assert.equal(record.rollout.found, true, name);
  }
});

test('13: another write entry that does not touch the repository is listed, not refused', async t => {
  const { w, record } = await codexRun(t, w => ({ profile: (() => { const p = goodProfile(w); p.file_system.entries.push({ path: { type: 'path', path: path.join(w.root, 'cache') }, access: 'write' }); return p; })() }));
  assert.equal(record.rollout.accepted, true);
  assert.deepEqual(record.rollout.extra_write_entries, [path.join(w.root, 'cache')]);
});

test('13: no rollout file, an unreadable rollout and a rollout without a turn_context are not accepted', async t => {
  let w = codexWorld(t);
  await w.start({ STUB_STDOUT: threadOut(w.thread) });
  let record = await w.ended();
  assert.deepEqual([record.rollout.found, record.rollout.accepted, record.rollout.failed], [false, false, ['rollout-not-found']]);
  assert.deepEqual(record.read_back, { model: null, effort: null });
  assert.deepEqual(record.gate, { model: 'unverified: not read back', effort: 'unverified: not read back' });
  w = codexWorld(t);
  await w.start({ STUB_STDOUT: threadOut(w.thread), STUB_ROLLOUT: JSON.stringify({ rel: `sessions/2025/03/04/rollout-2025-03-04T12-53-50-${w.thread}.jsonl`, lines: ['{not json', 'also not'] }) });
  record = await w.ended();
  assert.deepEqual([record.rollout.found, record.rollout.accepted, record.rollout.failed], [true, false, ['rollout-unreadable']]);
  w = codexWorld(t);
  await w.start({ STUB_STDOUT: threadOut(w.thread), STUB_ROLLOUT: JSON.stringify({ rel: `sessions/2025/03/04/rollout-2025-03-04T12-53-50-${w.thread}.jsonl`, lines: [{ type: 'session_meta' }] }) });
  record = await w.ended();
  assert.deepEqual([record.rollout.found, record.rollout.accepted, record.rollout.failed], [true, false, ['rollout-no-turn-context']]);
  w = codexWorld(t);
  await w.start({ STUB_STDOUT: 'no thread line\n', STUB_ROLLOUT: JSON.stringify(rolloutOf(w)) });
  record = await w.ended();
  assert.deepEqual([record.session_id, record.rollout.found, record.rollout.accepted], [null, false, false], 'no thread id: nothing is looked up');
});

test('13: the rollout is found by thread id under any date folder, a decoy with another thread id is not taken', async t => {
  const w = codexWorld(t);
  const decoy = rolloutOf(w, { thread: '99999999-0000-4000-8000-000000000000', model: 'gpt-decoy', rel: `sessions/2099/12/31/rollout-2099-12-31T00-00-00-99999999-0000-4000-8000-000000000000.jsonl` });
  mkdirSync(path.join(w.codexHome, path.dirname(decoy.rel)), { recursive: true });
  writeFileSync(path.join(w.codexHome, decoy.rel), `${decoy.lines.map(line => JSON.stringify(line)).join('\n')}\n`);
  const near = `sessions/2025/03/04/rollout-2025-03-04T12-53-50-x${w.thread}.jsonl`;
  mkdirSync(path.join(w.codexHome, path.dirname(near)), { recursive: true });
  writeFileSync(path.join(w.codexHome, near), `${JSON.stringify({ type: 'turn_context', payload: { model: 'gpt-near', effort: 'low' } })}\n`);
  await w.start({ STUB_STDOUT: threadOut(w.thread), STUB_ROLLOUT: JSON.stringify(rolloutOf(w, { rel: `sessions/2001/02/03/rollout-2001-02-03T01-02-03-${w.thread}.jsonl` })) });
  const record = await w.ended();
  assert.equal(record.rollout.path, path.join(w.codexHome, `sessions/2001/02/03/rollout-2001-02-03T01-02-03-${w.thread}.jsonl`));
  assert.deepEqual(record.read_back, { model: MODEL_ID.codex, effort: 'high' });
  assert.equal(record.rollout.accepted, true);
});

test('13: the codex home is CODEX_HOME, else .codex under HOME', async t => {
  const w = codexWorld(t);
  const file = path.join(w.home, '.codex', `sessions/2025/03/04/rollout-2025-03-04T12-53-50-${w.thread}.jsonl`);
  const rollout = rolloutOf(w);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${rollout.lines.map(line => JSON.stringify(line)).join('\n')}\n`);
  const env = w.env({ STUB_STDOUT: threadOut(w.thread) });
  delete env.CODEX_HOME;
  const result = await cli(['run', ...w.baseArgs()], env);
  assert.equal(result.stdout, `dispatch: started ${w.tag}\n`);
  const record = await w.ended();
  assert.deepEqual([record.rollout.found, record.rollout.path], [true, file]);
});

test('12: the asked-for value is never copied into the read-back when the tool said nothing', async t => {
  const w = codexWorld(t);
  await w.start({ STUB_STDOUT: threadOut(w.thread), STUB_ROLLOUT: JSON.stringify({ rel: `sessions/2025/03/04/rollout-2025-03-04T12-53-50-${w.thread}.jsonl`, lines: [{ type: 'turn_context', payload: { permission_profile: goodProfile(w) } }] }) });
  const record = await w.ended();
  assert.deepEqual(record.read_back, { model: null, effort: null });
  assert.deepEqual(record.gate, { model: 'unverified: not read back', effort: 'unverified: not read back' });
  assert.equal(record.rollout.accepted, false);
});

// ---- 14. Never overwritten (F9, R7) ----
test('14: a second run for the tag is refused and the record and the log keep their bytes; two runs together: exactly one starts', async t => {
  const w = world(t);
  await w.start({ STUB_STDOUT: claudeOut(MODEL_ID.claude) });
  await w.ended();
  const before = [readFileSync(w.record), readFileSync(w.log)];
  const again = await w.run();
  assert.deepEqual([again.code, again.stdout], [3, 'dispatch: refused: record-exists\n']);
  assert.ok(readFileSync(w.record).equals(before[0]) && readFileSync(w.log).equals(before[1]));
  const x = world(t);
  const [a, b] = await Promise.all([x.run(), x.run()]);
  assert.deepEqual([a.code, b.code].sort(), [0, 3]);
  assert.equal([a, b].find(r => r.code === 3).stdout, 'dispatch: refused: record-exists\n');
  await x.ended();
  assert.equal(x.runs().length, 1, 'the tool ran once');
});

test('14: the record and the log are made by exclusive create: one that appears after the checks is never overwritten', async t => {
  const { run } = await import('../skills/acoder-orchestrator/scripts/dispatch.mjs');
  for (const planted of ['record', 'log']) {
    const w = world(t);
    const text = `planted ${planted} of another run\n`;
    const result = await run(w.baseArgs(), w.env(), { beforeCreate: () => writeFileSync(w[planted], text) });
    assert.deepEqual([result?.exitCode, result?.stdout], [3, 'dispatch: refused: record-exists\n'], planted);
    assert.equal(readFileSync(w[planted], 'utf8'), text, `the ${planted} keeps its bytes`);
    assert.ok(!existsSync(planted === 'record' ? w.log : w.record), 'the other file is not left behind');
    assert.equal(w.runs().length, 0);
    assert.ok(!existsSync(w.scratch), 'no settings file was written');
  }
});

// ---- 15. No timer, built-ins only, detached ----
test('15: the helper has no timer, imports only node: modules, does not import the notify helper, and starts the supervisor detached', () => {
  const source = readFileSync(HELPER, 'utf8');
  assert.doesNotMatch(source, /setTimeout|setInterval|timeout\s*:/);
  const imports = [...source.matchAll(/^import [^;]*? from '([^']+)'/gms)].map(match => match[1]);
  assert.ok(imports.length > 0 && imports.every(name => name.startsWith('node:')), imports.join());
  assert.doesNotMatch(source, /import\(|require\(/);
  assert.ok(/detached: true/.test(source) && /\.unref\(\)/.test(source));
  assert.doesNotMatch(source, /\bshell\s*:/, 'no shell');
});

// ---- 16. Usage of run ----
test('16: run usage errors exit 2 with the usage line and create nothing', async t => {
  const w = world(t, { role: 'REVIEWER', tool: 'claude' });
  const before = snapshot(w.mailbox);
  const good = w.baseArgs();
  const without = flag => good.filter((value, i, all) => value !== flag && all[i - 1] !== flag);
  for (const [name, args] of [['no command', []], ['no tag', ['run', ...without('--tag')]], ['a bad tag', ['run', ...good, '--tag', 'nonsense']],
    ['a flag twice', ['run', ...good, '--effort', 'low']], ['an unknown flag', ['run', ...good, '--bogus', 'x']], ['a flag without a value', ['run', ...good, '--sandbox']],
    ['a relative ticket path', ['run', ...without('--ticket'), '--ticket', 'ticket.md']], ['a reviewer without --forbid', ['run', ...without('--forbid')]],
    ['supervise with no record', ['supervise']]]) {
    const result = await cli(args, w.env());
    assert.equal(result.code, 2, name);
    assert.ok(result.stdout.startsWith('usage: dispatch.mjs '), name);
  }
  const builder = world(t);
  assert.equal((await builder.run(['--forbid', builder.repo])).code, 2, 'a builder with --forbid');
  assert.deepEqual(snapshot(w.mailbox), before);
  assert.equal(w.calls().length + builder.calls().length, 0);
});

test('16: a run that is refused prints one line, and a run that starts prints one line', async t => {
  const w = world(t, { dispatchLine: null });
  const result = await w.run();
  assert.equal(result.stdout.split('\n').filter(Boolean).length, 1);
  assert.equal(result.stderr, '');
  const ok = world(t);
  const started = await ok.start();
  assert.equal(started.stdout.split('\n').filter(Boolean).length, 1);
  assert.equal(started.stderr, '');
  await ok.ended();
});

test('16: the configuration lines after CURRENT STATE are never read: a Mailbox line there does not satisfy the check', async t => {
  const w = world(t, { configMailbox: '/elsewhere/mailbox/' });
  appendFileSync(w.config, `Mailbox: ${w.mailbox}/\n`);
  const result = await w.run();
  assert.equal(result.stdout, 'dispatch: refused: config-mismatch\n');
});

// ---- Fix round 1 (review r29, D-61): F1 to F11 ----
const killIfAlive = file => { try { process.kill(Number(readFileSync(file, 'utf8')), 'SIGKILL'); } catch { /* gone, or never started */ } };
const setState = (w, state) => writeFileSync(w.record, JSON.stringify({ ...w.readRecord(), state }, null, 2));

// F1: run starts nothing when the PROJECT block does not give the ticket's role `ask` (DoD 5, C4.1, F23).
test('r29 F1: run starts nothing when the configuration is manual, has no line, a declined line, a role set to manual, or a container reviewer', async t => {
  for (const [options, reason] of [[{ configDispatch: 'Dispatch: manual' }, 'config-not-ask'], [{ configDispatch: 'Dispatch: none' }, 'config-not-ask'], [{ configDispatch: 'Notify: off' }, 'config-not-ask'],
    [{ configDispatch: 'Dispatch: standing' }, 'config-not-ask'], [{ configDispatch: 'Dispatch: ask; BUILDER: manual' }, 'config-not-ask'],
    [{ role: 'REVIEWER', configDispatch: 'Dispatch: ask; REVIEWER: manual' }, 'config-not-ask'],
    [{ role: 'REVIEWER', configReviewerDispatch: 'Reviewer dispatch: container' }, 'reviewer-container']]) {
    const w = world(t, options);
    const before = snapshot(w.mailbox);
    const result = await w.run();
    assert.deepEqual([result.code, result.stdout], [3, `dispatch: refused: ${reason}\n`], JSON.stringify(options));
    assert.equal(w.runs().length, 0, 'no process');
    assert.equal(existsSync(w.record), false, 'no record');
    assert.deepEqual(snapshot(w.mailbox), before, 'the mailbox is unchanged');
  }
  const asked = world(t, { configDispatch: 'Dispatch: manual; BUILDER: ask' });
  await asked.start();
  await asked.ended();
  const builderUnderContainer = world(t, { configReviewerDispatch: 'Reviewer dispatch: container' });
  await builderUnderContainer.start();
  await builderUnderContainer.ended();
});

// F2: rollout point 4 for the root folder and for a write entry that is not a plain path.
test('r29 F2: a write entry for / or of a special kind other than the two temporary ones is a repository write; the two temporary kinds stay accepted', async t => {
  const entries = [{ path: { type: 'path', path: '/' }, access: 'write' }, { path: { type: 'special', value: { kind: 'root' } }, access: 'write' },
    { path: { type: 'special', value: { kind: 'home' } }, access: 'write' }, { path: { type: 'path', path: `${path.dirname(realpathSync(os.tmpdir()))}/` }, access: 'write' }];
  for (const extra of entries) {
    const { record } = await codexRun(t, w => ({ profile: (() => { const p = goodProfile(w); p.file_system.entries.push(extra); return p; })() }));
    assert.equal(record.rollout.accepted, false, JSON.stringify(extra));
    assert.deepEqual(record.rollout.failed, ['4-repo-write'], JSON.stringify(extra));
  }
  const { record } = await codexRun(t);
  assert.equal(record.rollout.accepted, true, 'the profile with slash_tmp and tmpdir write entries is accepted');
  assert.ok(NOT_ENFORCED?.codex?.includes('a repository under the system temp folder stays writable'), 'the codex statement says the temp folder stays writable');
});

// F3: the settings file is never written through a link.
test('r29 F3: a scratch folder or a settings file that is a link is refused for a builder and a reviewer; nothing is written outside the mailbox', async t => {
  for (const role of ['BUILDER', 'REVIEWER']) {
    for (const kind of ['folder', 'file']) {
      const w = world(t, { role });
      const outside = path.join(w.root, 'outside');
      mkdirSync(outside);
      const target = path.join(w.repo, 'README.md');
      if (kind === 'folder') symlinkSync(outside, w.scratch);
      else { mkdirSync(w.scratch); symlinkSync(target, path.join(w.scratch, `dispatch-settings-${w.tag}.json`)); }
      const result = await w.run();
      const label = `${role} ${kind}`;
      assert.deepEqual([result.code, result.stdout], [3, 'dispatch: refused: could-not-prepare\n'], label);
      assert.deepEqual(readdirSync(outside), [], `${label}: nothing outside the mailbox`);
      assert.equal(textOf(target), 'repository\n', `${label}: the repository file is unchanged`);
      assert.equal(existsSync(w.record) || existsSync(w.log), false, `${label}: no record, no log (the cleanup after a failed preparation)`);
      assert.equal(w.runs().length, 0, label);
    }
  }
});

// F4: the rollout file is the one of the thread id, the six points apply to every turn_context.
test('r29 F4: a rollout whose name only ends with the thread id, or has no time stamp, is not taken; a thread id with other characters is not a thread id', async t => {
  const longThread = '019aaaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee';
  let w = codexWorld(t);
  await w.start({ STUB_STDOUT: threadOut('eeeeeeeeeeee'), STUB_ROLLOUT: JSON.stringify(rolloutOf(w, { thread: longThread, rel: `sessions/2026/12/01/rollout-2026-12-01T10-00-00-${longThread}.jsonl` })) });
  let record = await w.ended();
  assert.equal(record.rollout.found, false, 'the printed id is a suffix of another thread id');
  w = codexWorld(t);
  await w.start({ STUB_STDOUT: threadOut(w.thread), STUB_ROLLOUT: JSON.stringify(rolloutOf(w, { rel: `sessions/2026/12/01/rollout-without-a-time-${w.thread}.jsonl` })) });
  record = await w.ended();
  assert.equal(record.rollout.found, false, 'no time stamp in the name');
  for (const thread of ['bad id/../x', 'a'.repeat(65), 'short']) {
    w = codexWorld(t);
    await w.start({ STUB_STDOUT: threadOut(thread) });
    record = await w.ended();
    assert.equal(record.session_id, null, `thread id ${JSON.stringify(thread)} is not accepted`);
    assert.equal(record.rollout.found, false);
  }
});

test('r29 F4: a second turn_context that fails a point, or differs in model or effort, makes the rollout not accepted; two good ones are accepted', async t => {
  const w = codexWorld(t);
  const lines = [{ type: 'session_meta' }, { type: 'turn_context', payload: { model: MODEL_ID.codex, effort: 'high', permission_profile: goodProfile(w) } },
    { type: 'turn_context', payload: { model: 'gpt-6.2', effort: 'low', permission_profile: { type: 'disabled' } } }];
  await w.start({ STUB_STDOUT: threadOut(w.thread), STUB_ROLLOUT: JSON.stringify({ rel: `sessions/2025/03/04/rollout-2025-03-04T12-53-50-${w.thread}.jsonl`, lines }) });
  const record = await w.ended();
  assert.equal(record.rollout.accepted, false);
  for (const point of ['1-managed-restricted', '2-deny-entry', '3-report-write', '5-network', '6-model-effort']) assert.ok(record.rollout.failed.includes(point), point);
  assert.deepEqual(record.rollout.failed, [...record.rollout.failed].sort(), 'the point ids are listed in order, once each');
  assert.equal(new Set(record.rollout.failed).size, record.rollout.failed.length);
  const good = codexWorld(t);
  const twice = rolloutOf(good);
  twice.lines.splice(2, 0, twice.lines[1]);
  await good.start({ STUB_STDOUT: threadOut(good.thread), STUB_ROLLOUT: JSON.stringify(twice) });
  const accepted = await good.ended();
  assert.deepEqual([accepted.rollout.accepted, accepted.rollout.failed], [true, []]);
});

// F5: a report in the stage folder before the start is never this run's report.
test('r29 F5: a claude process is not started when a report file of the tag exists in the stage folder', async t => {
  for (const role of ['BUILDER', 'REVIEWER']) {
    for (const which of [0, 1, 'both']) {
      const w = world(t, { role });
      for (const [index, file] of w.reports(w.stage).entries()) if (which === 'both' || which === index) writeFileSync(file.path, file.content);
      const before = snapshot(w.mailbox);
      const result = await w.run([], { STUB_EXIT: '1' });
      assert.deepEqual([result.code, result.stdout], [3, 'dispatch: refused: report-exists\n'], `${role} ${which}`);
      assert.equal(w.runs().length, 0);
      assert.deepEqual(snapshot(w.mailbox), before, 'nothing is created');
    }
  }
});

// F6: the root folder and an export are never forbidden.
test('r29 F6: --forbid / is refused for both tools, and an export (or checkouts) for a claude reviewer', async t => {
  const cases = [['codex', w => [w.stage, w.orchestrator, '/'], 'forbid-reaches-checkouts'], ['claude', () => ['/'], 'forbid-reaches-own-files'],
    ['claude', w => [path.join(w.checkouts, 'S4-tip-abc123')], 'forbid-reaches-checkouts'], ['claude', w => [w.builderReport, w.checkouts], 'forbid-reaches-checkouts']];
  for (const [tool, make, reason] of cases) {
    const w = world(t, { role: 'REVIEWER', tool });
    const before = snapshot(w.mailbox);
    const result = await cli(['run', '--config', w.config, '--ticket', w.ticket, '--tag', w.tag, '--model', w.model, '--effort', w.effort, '--skills-dir', w.skills,
      ...make(w).flatMap(p => ['--forbid', p])], w.env());
    assert.deepEqual([result.code, result.stdout], [3, `dispatch: refused: ${reason}\n`], `${tool} ${JSON.stringify(make(w))}`);
    assert.equal(w.runs().length, 0);
    assert.deepEqual(snapshot(w.mailbox), before);
  }
});

// F8: the supervisor finishes when the tool has exited, even while a child of the tool holds its output.
test('r29 F8: the record says ended once the tool has exited, while a child of the tool still holds the output', async t => {
  const w = world(t);
  const gcpid = path.join(w.root, 'gcpid');
  t.after(() => killIfAlive(gcpid));
  await w.start({ STUB_GRANDCHILD: '20', STUB_GCPID: gcpid, STUB_STDOUT: claudeOut(MODEL_ID.claude), STUB_WRITE: JSON.stringify(w.reports(w.stage)) });
  const record = await w.ended();
  assert.equal(record.state, 'ended');
  assert.equal(record.exit_code, 0);
  assert.equal(record.end_marker_found, true);
  assert.equal(record.read_back.model, MODEL_ID.claude, 'the output that was pending is read once');
  assert.doesNotThrow(() => process.kill(Number(readFileSync(gcpid, 'utf8')), 0), 'the child of the tool still runs: the record did not wait for it');
  const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
  await waitFor(() => !alive(record.supervisor_pid), 'the supervisor to exit although a child of the tool holds the pipes');
});

// F9: supervise starts nothing from a record that is not `starting`.
test('r29 F9: supervise on a record that says ended, or running, starts nothing and changes nothing', async t => {
  const w = world(t);
  await w.start();
  await w.ended();
  const before = readFileSync(w.record);
  for (const state of ['ended', 'running']) {
    setState(w, state);
    const bytes = readFileSync(w.record);
    const result = await cli(['supervise', w.record], w.env());
    assert.equal(result.code, 0, state);
    assert.equal(w.runs().length, 1, `${state}: the tool was started once in total`);
    assert.ok(readFileSync(w.record).equals(bytes), `${state}: the record keeps its bytes`);
  }
  assert.ok(before.length > 0);
});

// F10: a claude reviewer loads CLAUDE.md files of its working directory and its parent: refuse when they exist.
test('r29 F10: a claude reviewer is not started when CLAUDE.md or a .claude file exists in the stage folder or CLAUDE.md in the mailbox folder', async t => {
  for (const [label, plant] of [['stage CLAUDE.md', w => writeFileSync(path.join(w.stage, 'CLAUDE.md'), 'x\n')],
    ['stage .claude file', w => writeFileSync(path.join(w.stage, '.claude'), 'x\n')], ['mailbox CLAUDE.md', w => writeFileSync(path.join(w.mailbox, 'CLAUDE.md'), 'x\n')]]) {
    const w = world(t, { role: 'REVIEWER', tool: 'claude' });
    plant(w);
    const before = snapshot(w.mailbox);
    const result = await w.run();
    assert.deepEqual([result.code, result.stdout], [3, 'dispatch: refused: reviewer-context-file\n'], label);
    assert.equal(w.runs().length, 0, label);
    assert.deepEqual(snapshot(w.mailbox), before, label);
  }
  const builder = world(t);
  writeFileSync(path.join(builder.stage, 'CLAUDE.md'), 'x\n');
  await builder.start();
  await builder.ended();
  const codex = codexWorld(t);
  writeFileSync(path.join(codex.stage, 'CLAUDE.md'), 'x\n');
  await codex.start();
  await codex.ended();
});

// F11: the environment, in every place a tool or the supervisor is started.
test('r29 F11: no call of the tool, not even --version, gets the two variables; supervise run directly filters them too', async t => {
  const w = world(t);
  const offered = await w.offer('BUILDER');
  assert.equal(offered.stdout, 'dispatch: ask claude\n');
  await w.start();
  await w.ended();
  const versions = w.calls().filter(call => call.version);
  assert.ok(versions.length >= 2, 'the --version call of offer and of run');
  for (const call of versions) {
    assert.ok(Array.isArray(call.env) && call.env.includes('PATH'), 'the stub recorded the names of the --version call');
    assert.ok(!call.env.includes('ACODER_PUSHOVER_TOKEN') && !call.env.includes('ACODER_PUSHOVER_USER'), 'the --version call has neither variable');
  }
  setState(w, 'starting');
  const result = await cli(['supervise', w.record], w.env({ ACODER_PUSHOVER_TOKEN: 'token-value', ACODER_PUSHOVER_USER: 'user-value' }));
  assert.equal(result.code, 0);
  assert.equal(w.runs().length, 2, 'supervise started the tool from a record that says starting');
  assert.ok(!w.runs()[1].env.includes('ACODER_PUSHOVER_TOKEN') && !w.runs()[1].env.includes('ACODER_PUSHOVER_USER'), 'the tool started by supervise has neither variable');
});

test('r29 F11: the supervisor itself is started without the two variables', async t => {
  const { run } = await import('../skills/acoder-orchestrator/scripts/dispatch.mjs');
  const w = world(t);
  const started = [];
  const fake = (command, args, options) => { started.push({ command, args, env: options?.env, detached: options?.detached }); return { pid: 1234, on() {}, unref() {} }; };
  const result = await run(w.baseArgs(), w.env(), { spawnSupervisor: fake });
  assert.deepEqual([result?.exitCode, result?.stdout], [0, `dispatch: started ${w.tag}\n`]);
  assert.equal(started.length, 1, 'the supervisor was started once, through the given function');
  assert.equal(started[0].args[1], 'supervise');
  assert.equal(started[0].detached, true);
  assert.ok(started[0].env.PATH && started[0].env.CANARY_NAME, 'the rest of the environment is passed');
  assert.ok(!('ACODER_PUSHOVER_TOKEN' in started[0].env) && !('ACODER_PUSHOVER_USER' in started[0].env), 'the supervisor has neither variable');
});

test('r29 F11: the letter of the tag must be the role of the ticket; the Dispatch line must be in the header block; the role text may not change before the start; a thread id is checked', async t => {
  let w = world(t, { tag: TAGS.REVIEWER, role: 'BUILDER' });
  let result = await w.run();
  assert.deepEqual([result.code, result.stdout], [3, 'dispatch: refused: ticket-header\n'], 'a -R- tag with a To: BUILDER ticket');
  assert.equal(w.runs().length, 0);
  w = world(t, { ticketText: `TICKET ${BUILDER_TAG}\nTo: BUILDER      Mode: BUILD\nNotify: off\n\nBody.\nDispatch: process claude\n` });
  result = await w.run();
  assert.deepEqual([result.code, result.stdout], [3, 'dispatch: refused: no-dispatch-line\n'], 'a Dispatch line after the header block');
  w = world(t);
  await w.start();
  await w.ended();
  writeFileSync(path.join(w.skills, 'acoder-builder', 'references', 'role.md'), 'ROLE: BUILDER (changed after the run)\n');
  setState(w, 'starting');
  result = await cli(['supervise', w.record], w.env());
  const record = w.readRecord();
  assert.equal(record.state, 'ended');
  assert.equal(record.blocked_reason, 'role text changed before start');
  assert.equal(w.runs().length, 1, 'the tool was not started again with another prompt');
});

// ---- Fix round 2 (D-62): the narrowed refusal for the context files of a claude reviewer ----
const claudeReviewer = t => world(t, { role: 'REVIEWER', tool: 'claude' });
const refusedContext = async (t, label, plant, after = () => {}) => {
  const w = claudeReviewer(t);
  plant(w);
  try {
    const before = snapshot(w.mailbox);
    const result = await w.run();
    assert.deepEqual([result.code, result.stdout], [3, 'dispatch: refused: reviewer-context-file\n'], label);
    assert.equal(w.runs().length, 0, `${label}: nothing was started`);
    assert.equal(existsSync(w.record), false, `${label}: no record`);
    assert.deepEqual(snapshot(w.mailbox), before, `${label}: the mailbox is unchanged`);
  } finally { after(w); }
};
const acceptedContext = async (t, label, plant) => {
  const w = claudeReviewer(t);
  plant(w);
  await w.start();
  await w.ended();
  assert.equal(w.runs().length, 1, `${label}: the tool was started`);
};
const dotClaude = w => path.join(w.stage, '.claude');

test('D-62: a claude reviewer is refused for a CLAUDE.md in the stage folder or the mailbox folder of any type, and for a .claude that is not a real folder', async t => {
  await refusedContext(t, 'stage CLAUDE.md file', w => writeFileSync(path.join(w.stage, 'CLAUDE.md'), 'x\n'));
  await refusedContext(t, 'stage CLAUDE.md link to a file', w => symlinkSync(w.ticket, path.join(w.stage, 'CLAUDE.md')));
  await refusedContext(t, 'stage CLAUDE.md dangling link', w => symlinkSync(path.join(w.root, 'nowhere'), path.join(w.stage, 'CLAUDE.md')));
  await refusedContext(t, 'stage CLAUDE.md folder', w => mkdirSync(path.join(w.stage, 'CLAUDE.md')));
  await refusedContext(t, 'mailbox CLAUDE.md file', w => writeFileSync(path.join(w.mailbox, 'CLAUDE.md'), 'x\n'));
  await refusedContext(t, 'mailbox CLAUDE.md link', w => symlinkSync(w.ticket, path.join(w.mailbox, 'CLAUDE.md')));
  await refusedContext(t, 'mailbox CLAUDE.md folder', w => mkdirSync(path.join(w.mailbox, 'CLAUDE.md')));
  await refusedContext(t, '.claude file', w => writeFileSync(dotClaude(w), 'x\n'));
  await refusedContext(t, '.claude link to an empty folder', w => { mkdirSync(path.join(w.root, 'empty')); symlinkSync(path.join(w.root, 'empty'), dotClaude(w)); });
  await refusedContext(t, '.claude link to a file', w => symlinkSync(w.ticket, dotClaude(w)));
  await refusedContext(t, '.claude dangling link', w => symlinkSync(path.join(w.root, 'nowhere'), dotClaude(w)));
});

test('D-62: a claude reviewer is refused for a .claude folder that holds anything but the one file .cc-writes, of any type', async t => {
  const holding = (name, make) => w => { mkdirSync(dotClaude(w)); make(path.join(dotClaude(w), name), w); };
  await refusedContext(t, 'settings.json', holding('settings.json', file => writeFileSync(file, '{}\n')));
  await refusedContext(t, 'settings.local.json', holding('settings.local.json', file => writeFileSync(file, '{}\n')));
  await refusedContext(t, 'a skills folder', holding('skills', file => mkdirSync(file)));
  await refusedContext(t, 'a hidden entry', holding('.other', file => writeFileSync(file, 'x\n')));
  await refusedContext(t, 'a link entry', holding('link', (file, w) => symlinkSync(w.ticket, file)));
  await refusedContext(t, 'a name that only starts like the one file', holding('.cc-writes2', file => writeFileSync(file, 'x\n')));
  await refusedContext(t, 'a name that only ends like the one file', holding('x.cc-writes', file => writeFileSync(file, 'x\n')));
  await refusedContext(t, '.cc-writes next to another entry', w => { mkdirSync(dotClaude(w)); writeFileSync(path.join(dotClaude(w), '.cc-writes'), 'x\n'); writeFileSync(path.join(dotClaude(w), 'settings.json'), '{}\n'); });
  if (process.getuid?.() !== 0) {
    await refusedContext(t, 'a .claude folder that cannot be read', w => { mkdirSync(dotClaude(w)); chmodSync(dotClaude(w), 0o000); }, w => chmodSync(dotClaude(w), 0o755));
  }
});

test('D-62, D-64: a claude reviewer is started when .claude is absent, an empty folder, or holds only the regular file .cc-writes', async t => {
  await acceptedContext(t, 'no .claude', () => {});
  await acceptedContext(t, 'an empty .claude folder', w => mkdirSync(dotClaude(w)));
  await acceptedContext(t, '.claude holding only .cc-writes', w => { mkdirSync(dotClaude(w)); writeFileSync(path.join(dotClaude(w), '.cc-writes'), 'x\n'); });
  await refusedContext(t, '.claude holding a folder named .cc-writes', w => { mkdirSync(dotClaude(w)); mkdirSync(path.join(dotClaude(w), '.cc-writes')); });
  await refusedContext(t, '.claude holding a link named .cc-writes', w => { mkdirSync(dotClaude(w)); symlinkSync(w.ticket, path.join(dotClaude(w), '.cc-writes')); });
  await refusedContext(t, '.claude holding a dangling link named .cc-writes', w => { mkdirSync(dotClaude(w)); symlinkSync(path.join(w.root, 'nowhere'), path.join(dotClaude(w), '.cc-writes')); });
});

test('D-62: the check is for a claude reviewer only: a builder and a codex reviewer are started with a full .claude folder and a CLAUDE.md', async t => {
  for (const w of [world(t), codexWorld(t)]) {
    mkdirSync(dotClaude(w));
    writeFileSync(path.join(dotClaude(w), 'settings.json'), '{}\n');
    writeFileSync(path.join(w.stage, 'CLAUDE.md'), 'x\n');
    writeFileSync(path.join(w.mailbox, 'CLAUDE.md'), 'x\n');
    await w.start();
    await w.ended();
    assert.equal(w.runs().length, 1, `${w.role} ${w.tool}`);
  }
});

test('D-62: two claude reviewer runs in the same stage are both started when the first leaves .claude/.cc-writes', async t => {
  const w = claudeReviewer(t);
  await w.start({ STUB_WRITE: JSON.stringify([{ path: path.join(dotClaude(w), '.cc-writes'), content: 'x\n' }]) });
  await w.ended();
  assert.equal(textOf(path.join(dotClaude(w), '.cc-writes')), 'x\n', 'the first run left the file the tool makes');
  const second = 'demo-S4-R-CODE-r32';
  const ticket = path.join(w.stage, `ticket-${second}.md`);
  writeFileSync(ticket, readFileSync(w.ticket, 'utf8').replaceAll(w.tag, second));
  const ledger = JSON.parse(readFileSync(w.ledger, 'utf8'));
  ledger.tickets.push({ ...ledger.tickets[0], tag: second, ticket, state: 'pending' });
  writeFileSync(w.ledger, JSON.stringify(ledger));
  const args = w.baseArgs().map(arg => (arg === w.tag ? second : arg === w.ticket ? ticket : arg));
  const result = await cli(['run', ...args], w.env());
  assert.deepEqual([result.code, result.stdout], [0, `dispatch: started ${second}\n`]);
  await waitFor(() => { try { return JSON.parse(readFileSync(path.join(w.stage, `dispatch-${second}.json`), 'utf8')).state === 'ended'; } catch { return false; } }, 'the second record to say ended');
  assert.equal(w.runs().length, 2, 'both runs started the tool');
});

// ---- Fix round 3 (review r32, D-63): R1 to R7 ----
const turn = (w, patch = {}, profile = goodProfile(w)) => ({ type: 'turn_context', payload: { model: MODEL_ID.codex, effort: 'high', permission_profile: profile, ...patch } });
const rolloutLines = (w, ...turns) => ({ rel: `sessions/2025/03/04/rollout-2025-03-04T12-53-50-${w.thread}.jsonl`, lines: [{ type: 'session_meta' }, ...turns] });
const startRollout = async (w, ...turns) => {
  await w.start({ STUB_STDOUT: threadOut(w.thread), STUB_ROLLOUT: JSON.stringify(rolloutLines(w, ...turns)) });
  return w.ended();
};

// R1: nothing the supervisor writes goes through a link the running tool puts in the stage folder.
test('r32 R1: a link the tool puts at the temporary name of the record, or in place of the log, is never written through', async t => {
  for (const role of ['BUILDER', 'REVIEWER']) {
    let w = world(t, { role });
    const target = path.join(w.repo, 'README.md');
    await w.start({ STUB_LINK_AT_PPID: JSON.stringify({ target, prefix: `${w.record}.tmp-` }) });
    let record = await w.ended();
    assert.equal(record.state, 'ended', role);
    assert.equal(textOf(target), 'repository\n', `${role}: the file behind the link at the temporary record name is unchanged`);
    assert.equal(lstatSync(w.record).isFile(), true, `${role}: the record is a regular file, not a link`);
    w = world(t, { role });
    const other = path.join(w.repo, 'README.md');
    await w.start({ STUB_REPLACE_BY_LINK: JSON.stringify({ path: w.log, target: other }), STUB_STDOUT: 'printed after the log was replaced\n' });
    record = await w.ended();
    assert.equal(record.state, 'ended', role);
    assert.equal(textOf(other), 'repository\n', `${role}: the file behind the link in place of the log is unchanged`);
  }
});

test('r32 R1: the temporary name of the record is random and made by exclusive create, so a name that exists is never reused', async t => {
  const source = readFileSync(HELPER, 'utf8');
  assert.doesNotMatch(source, /\.tmp-\$\{process\.pid\}/, 'the temporary name does not hold the pid');
  assert.match(source, /\.tmp-\$\{randomUUID\(\)\}/);
  assert.match(source, /writeFileSync\(temporary, [^\n]*\{ flag: 'wx' \}\)/);
  const w = world(t);
  await w.start();
  const record = await w.ended();
  assert.deepEqual(readdirSync(w.stage).filter(name => name.includes('.tmp-')), [], 'no temporary file is left');
  assert.equal(record.state, 'ended');
});

test('r32 R1: a log that is a link when the supervisor starts is refused with could-not-prepare and the tool is not started; a log that is absent is made exclusively', async t => {
  const w = world(t);
  await w.start();
  await w.ended();
  const target = path.join(w.repo, 'README.md');
  rmSync(w.log);
  symlinkSync(target, w.log);
  setState(w, 'starting');
  await cli(['supervise', w.record], w.env());
  let record = w.readRecord();
  assert.equal(record.state, 'ended');
  assert.match(record.blocked_reason, /^could-not-prepare/);
  assert.equal(w.runs().length, 1, 'the tool was not started from a record whose log is a link');
  assert.equal(textOf(target), 'repository\n', 'nothing was written through the link');
  rmSync(w.log);
  setState(w, 'starting');
  await cli(['supervise', w.record], w.env({ STUB_STDOUT: 'second run\n' }));
  record = w.readRecord();
  assert.equal(w.runs().length, 2, 'with the log absent the tool is started');
  assert.equal(lstatSync(w.log).isFile(), true);
  assert.equal(textOf(w.log), 'second run\n');
});

// R2: any Reviewer dispatch line that says container refuses a reviewer.
test('r32 R2: a reviewer ticket is refused when any Reviewer dispatch line says container; a line that is indented or says Container is not read', async t => {
  for (const lines of ['Reviewer dispatch: container\nReviewer dispatch: container', 'Reviewer dispatch: manual\nReviewer dispatch: container', 'Reviewer dispatch: container\nReviewer dispatch: manual']) {
    const w = world(t, { role: 'REVIEWER', configReviewerDispatch: lines });
    const result = await w.run();
    assert.deepEqual([result.code, result.stdout], [3, 'dispatch: refused: reviewer-container\n'], JSON.stringify(lines));
    assert.equal(w.runs().length, 0);
    assert.equal((await w.offer('REVIEWER')).stdout, 'dispatch: manual reviewer-container\n', `${JSON.stringify(lines)}: offer says the same`);
  }
  for (const lines of ['Reviewer dispatch: manual', '  Reviewer dispatch: container', 'Reviewer dispatch: Container', 'Reviewer dispatch: manual\nReviewer dispatch: manual']) {
    const w = world(t, { role: 'REVIEWER', configReviewerDispatch: lines });
    await w.start();
    await w.ended();
  }
  const builder = world(t, { configReviewerDispatch: 'Reviewer dispatch: container\nReviewer dispatch: container' });
  await builder.start();
  await builder.ended();
});

// R3: a rollout path entry is a plain path only when it is an absolute string equal to its own resolved form.
test('r32 R3: a write entry that is not in resolved form makes point 4 fail; plain entries and the entries of the earlier tests are still accepted', async t => {
  const w = codexWorld(t);
  const base = { forbidden: w.forbid, reportFolder: w.reviewDir, repository: w.repo, asked: { model: MODEL_ID.codex, effort: 'high' } };
  const withExtra = extra => { const context = turn(w).payload; context.permission_profile.file_system.entries.push(extra); return checkRollout(context, base); };
  const write = value => ({ path: { type: 'path', path: value }, access: 'write' });
  for (const [label, extra] of [['a .. that resolves to the repository', write(`${w.root}/x/../repo`)], ['a double slash before the repository', write(`/${w.repo}`)],
    ['a /./ inside the path', write(w.repo.replace('/repo', '/./repo'))], ['a relative path', write('../../repo')], ['a dot', write('.')],
    ['a trailing separator on an unrelated folder', write('/opt/unrelated/')], ['no path string', { path: { type: 'path' }, access: 'write' }],
    ['a path that is a number', write(42)], ['an entry of another type', { path: { type: 'glob', pattern: '**' }, access: 'write' }]]) {
    const result = withExtra(extra);
    assert.equal(result.accepted, false, label);
    assert.ok(result.failed.includes('4-repo-write'), `${label}: ${JSON.stringify(result.failed)}`);
  }
  assert.equal(checkRollout(turn(w).payload, base).accepted, true, 'the good profile is accepted');
  assert.equal(withExtra(write('/opt/unrelated')).accepted, true, 'an unrelated absolute folder is accepted');
  assert.equal(withExtra({ path: { type: 'path', path: '/opt/relative-looking' }, access: 'read' }).accepted, true, 'a read entry is not a write');
  assert.equal(withExtra(write(w.repo)).accepted, false, 'the repository itself is refused');
});

// R4: the gate says verified only when every turn of the rollout is as planned; R7: the read-back is the first turn that differs.
test('r32 R4: the gate is unverified: differs when any turn has another model or effort, in any position', async t => {
  const cases = [['a later turn with another effort', w => [turn(w), turn(w, { effort: 'low' })], { model: 'verified', effort: 'unverified: differs' }, { model: MODEL_ID.codex, effort: 'low' }],
    ['a later turn with another model', w => [turn(w), turn(w, { model: 'gpt-6.2' })], { model: 'unverified: differs', effort: 'verified' }, { model: 'gpt-6.2', effort: 'high' }],
    ['a first turn with another effort and a good last turn', w => [turn(w, { effort: 'low' }), turn(w)], { model: 'verified', effort: 'unverified: differs' }, { model: MODEL_ID.codex, effort: 'low' }],
    ['two turns that differ: the first of them is read back', w => [turn(w), turn(w, { effort: 'low' }), turn(w, { effort: 'medium' })], { model: 'verified', effort: 'unverified: differs' }, { model: MODEL_ID.codex, effort: 'low' }],
    ['two turns as planned', w => [turn(w), turn(w)], { model: 'verified', effort: 'verified' }, { model: MODEL_ID.codex, effort: 'high' }]];
  for (const [label, make, gate, readBack] of cases) {
    const w = codexWorld(t);
    const record = await startRollout(w, ...make(w));
    assert.deepEqual(record.gate, gate, label);
    assert.deepEqual(record.read_back, readBack, label);
  }
});

test('r32 R7: a deny entry missing in any one turn is listed; a missing deny entry of the second turn only is not lost', async t => {
  const w = codexWorld(t);
  const without = turn(w, {}, (() => { const profile = goodProfile(w); profile.file_system.entries = profile.file_system.entries.filter((entry, index) => index !== 0); return profile; })());
  const record = await startRollout(w, turn(w), without);
  assert.equal(record.rollout.accepted, false);
  assert.deepEqual(record.rollout.missing_deny, [w.forbid[0]], 'the folder that only the second turn lacks is listed');
  assert.deepEqual(record.rollout.failed, ['2-deny-entry']);
});

// R5: where the file system ignores letter case, paths are compared in lower case.
const FOLDS = ['darwin', 'win32'].includes(process.platform);
test('r32 R5: a forbidden path spelled in other letters is the same folder where the file system ignores case; the file name .cc-writes is compared in the same way', async t => {
  const w = world(t, { role: 'REVIEWER', tool: 'claude' });
  const upper = path.join(w.checkouts.replace('/checkouts', '/CHECKOUTS'), 'S4-tip-abc123');
  const sameFolder = existsSync(upper);
  const result = await cli(['run', '--config', w.config, '--ticket', w.ticket, '--tag', w.tag, '--model', w.model, '--effort', w.effort, '--skills-dir', w.skills,
    '--forbid', w.builderReport, '--forbid', upper], w.env());
  assert.deepEqual([result.code, result.stdout], [3, sameFolder ? 'dispatch: refused: forbid-reaches-checkouts\n' : 'dispatch: refused: path-not-clean\n'], `same folder on this file system: ${sameFolder}`);
  assert.equal(w.runs().length, 0);
  const upperStage = world(t, { role: 'REVIEWER', tool: 'claude' });
  const stageUpper = upperStage.stage.replace('/S4', '/s4');
  const sameStage = existsSync(stageUpper);
  const outcome = await cli(['run', '--config', upperStage.config, '--ticket', upperStage.ticket, '--tag', upperStage.tag, '--model', upperStage.model, '--effort', upperStage.effort,
    '--skills-dir', upperStage.skills, '--forbid', stageUpper], upperStage.env());
  assert.deepEqual([outcome.code, outcome.stdout], [3, sameStage ? 'dispatch: refused: forbid-reaches-own-files\n' : 'dispatch: refused: path-not-clean\n'], `the stage folder in other letters: ${sameStage}`);
  const named = claudeReviewer(t);
  mkdirSync(dotClaude(named));
  writeFileSync(path.join(dotClaude(named), '.CC-WRITES'), 'x\n');
  const result3 = await named.run();
  assert.deepEqual([result3.code, result3.stdout], FOLDS ? [0, `dispatch: started ${named.tag}\n`] : [3, 'dispatch: refused: reviewer-context-file\n'], `.CC-WRITES on ${process.platform}`);
  if (FOLDS) await named.ended();
});

// R6: CLAUDE.local.md and the .claude of the mailbox folder.
test('r32 R6: a claude reviewer is refused for CLAUDE.local.md in the stage or the mailbox folder, of any type', async t => {
  for (const [folder, where] of [['stage', w => w.stage], ['mailbox', w => w.mailbox]]) {
    await refusedContext(t, `${folder} CLAUDE.local.md file`, w => writeFileSync(path.join(where(w), 'CLAUDE.local.md'), 'x\n'));
    await refusedContext(t, `${folder} CLAUDE.local.md folder`, w => mkdirSync(path.join(where(w), 'CLAUDE.local.md')));
    await refusedContext(t, `${folder} CLAUDE.local.md link`, w => symlinkSync(w.ticket, path.join(where(w), 'CLAUDE.local.md')));
    await refusedContext(t, `${folder} CLAUDE.local.md dangling link`, w => symlinkSync(path.join(w.root, 'nowhere'), path.join(where(w), 'CLAUDE.local.md')));
  }
});

test('r32 R6: a claude reviewer is refused for a mailbox .claude that is not a real folder or holds anything but .cc-writes; absent, empty and .cc-writes-only are fine', async t => {
  const mailboxClaude = w => path.join(w.mailbox, '.claude');
  await refusedContext(t, 'mailbox .claude file', w => writeFileSync(mailboxClaude(w), 'x\n'));
  await refusedContext(t, 'mailbox .claude link to an empty folder', w => { mkdirSync(path.join(w.root, 'empty')); symlinkSync(path.join(w.root, 'empty'), mailboxClaude(w)); });
  await refusedContext(t, 'mailbox .claude dangling link', w => symlinkSync(path.join(w.root, 'nowhere'), mailboxClaude(w)));
  for (const name of ['settings.json', 'CLAUDE.md', '.other', '.cc-writes2']) {
    await refusedContext(t, `mailbox .claude holding ${name}`, w => { mkdirSync(mailboxClaude(w)); writeFileSync(path.join(mailboxClaude(w), name), 'x\n'); });
  }
  await refusedContext(t, 'mailbox .claude holding a folder named .cc-writes', w => mkdirSync(path.join(mailboxClaude(w), '.cc-writes'), { recursive: true }));
  await refusedContext(t, 'mailbox .claude holding a link named .cc-writes', w => { mkdirSync(mailboxClaude(w)); symlinkSync(w.ticket, path.join(mailboxClaude(w), '.cc-writes')); });
  await refusedContext(t, 'mailbox .claude holding a dangling link named .cc-writes', w => { mkdirSync(mailboxClaude(w)); symlinkSync(path.join(w.root, 'nowhere'), path.join(mailboxClaude(w), '.cc-writes')); });
  await refusedContext(t, 'mailbox .claude holding .cc-writes and settings.json', w => { mkdirSync(mailboxClaude(w)); writeFileSync(path.join(mailboxClaude(w), '.cc-writes'), ''); writeFileSync(path.join(mailboxClaude(w), 'settings.json'), '{}\n'); });
  await acceptedContext(t, 'mailbox .claude empty', w => mkdirSync(mailboxClaude(w)));
  await acceptedContext(t, 'mailbox .claude holding only .cc-writes', w => { mkdirSync(mailboxClaude(w)); writeFileSync(path.join(mailboxClaude(w), '.cc-writes'), ''); });
  await acceptedContext(t, 'both .claude folders holding only .cc-writes', w => {
    for (const dir of [mailboxClaude(w), dotClaude(w)]) { mkdirSync(dir); writeFileSync(path.join(dir, '.cc-writes'), ''); }
  });
});

test('r32 R6: the new conditions are for a claude reviewer only; a CLAUDE.md in the stage folder is refused also when a .claude folder exists', async t => {
  for (const w of [world(t), codexWorld(t)]) {
    writeFileSync(path.join(w.stage, 'CLAUDE.local.md'), 'x\n');
    writeFileSync(path.join(w.mailbox, 'CLAUDE.local.md'), 'x\n');
    mkdirSync(path.join(w.mailbox, '.claude'));
    if (w.tool === 'codex') w.forbid = [...w.forbid, path.join(w.mailbox, '.claude')];
    writeFileSync(path.join(w.mailbox, '.claude', 'settings.json'), '{}\n');
    await w.start();
    await w.ended();
    assert.equal(w.runs().length, 1, `${w.role} ${w.tool}`);
  }
  await refusedContext(t, 'CLAUDE.md in the stage folder next to an empty .claude', w => { writeFileSync(path.join(w.stage, 'CLAUDE.md'), 'x\n'); mkdirSync(dotClaude(w)); });
  await refusedContext(t, 'CLAUDE.md in the stage folder next to a .cc-writes-only .claude', w => { writeFileSync(path.join(w.stage, 'CLAUDE.md'), 'x\n'); mkdirSync(dotClaude(w)); writeFileSync(path.join(dotClaude(w), '.cc-writes'), ''); });
});

// R7: the report-exists check does not follow a link; the output that is pending when the tool exits is read.
test('r32 R7: a report file that is a dangling link counts as existing', async t => {
  for (const extension of ['md', 'json']) {
    const w = world(t);
    symlinkSync(path.join(w.root, 'nowhere'), path.join(w.stage, `report-${w.tag}.${extension}`));
    const result = await w.run();
    assert.deepEqual([result.code, result.stdout], [3, 'dispatch: refused: report-exists\n'], extension);
    assert.equal(w.runs().length, 0);
  }
});

test('r32 R7: a lot of output that is still in the pipe when the tool exits is read, also while a child of the tool holds the pipe', async t => {
  const w = world(t);
  const gcpid = path.join(w.root, 'gcpid');
  t.after(() => killIfAlive(gcpid));
  await w.start({ STUB_BIG: '3000', STUB_STDOUT: claudeOut(MODEL_ID.claude), STUB_GRANDCHILD: '20', STUB_GCPID: gcpid });
  const record = await w.ended();
  assert.equal(record.read_back.model, MODEL_ID.claude, 'the last line of three megabytes of output was read');
  assert.ok(textOf(w.log).length > 3000 * 1024, 'the log holds all of the output');
});

test('r32 R5: the Mailbox line of the configuration in other letters is the same mailbox, and the stage folder in other letters satisfies the required forbid list, where case is ignored', async t => {
  const w = world(t);
  writeFileSync(w.config, readFileSync(w.config, 'utf8').replace(`Mailbox: ${w.mailbox}/`, `Mailbox: ${w.mailbox.replace(/mailbox$/, 'MAILBOX')}/`));
  const result = await w.run();
  assert.deepEqual([result.code, result.stdout], FOLDS ? [0, `dispatch: started ${w.tag}\n`] : [3, 'dispatch: refused: config-mismatch\n'], `the mailbox line on ${process.platform}`);
  if (FOLDS) await w.ended();
  const x = codexWorld(t);
  const stageUpper = x.stage.replace('/S4', '/s4');
  const sameFolder = existsSync(stageUpper);
  const forbid = [stageUpper, x.orchestrator, x.other];
  const outcome = await cli(['run', '--config', x.config, '--ticket', x.ticket, '--tag', x.tag, '--model', x.model, '--effort', x.effort, '--skills-dir', x.skills,
    ...forbid.flatMap(p => ['--forbid', p])], x.env());
  assert.deepEqual([outcome.code, outcome.stdout], sameFolder ? [0, `dispatch: started ${x.tag}\n`] : [3, 'dispatch: refused: path-not-clean\n'], `the stage folder in other letters: the same folder here: ${sameFolder}`);
  if (sameFolder) await x.ended();
});

// ---- Fix round 4 (second review r34, D-64): F2, F3, F5, F6 ----
test('r34 F2: a codex reviewer is refused unless the forbid list holds every folder directly in the mailbox folder, except checkouts and its own review folder', async t => {
  const cases = [['a prior stage folder', w => { w.forbid = [w.stage, w.orchestrator]; }, () => {}],
    ['the orchestrator folder', w => { w.forbid = [w.stage, w.other]; }, () => {}],
    ['an earlier review folder', w => { w.forbid = [w.stage, w.orchestrator, w.other]; }, w => mkdirSync(path.join(w.mailbox, 'review-demo-S3-R-CODE-r20'))],
    ['a folder of another name', w => { w.forbid = [w.stage, w.orchestrator, w.other]; }, w => mkdirSync(path.join(w.mailbox, 'scratch'))],
    ['a hidden folder', w => { w.forbid = [w.stage, w.orchestrator, w.other]; }, w => mkdirSync(path.join(w.mailbox, '.claude'))],
    ['a link to a folder', w => { w.forbid = [w.stage, w.orchestrator, w.other]; }, w => symlinkSync(w.other, path.join(w.mailbox, 'S9'))]];
  for (const [label, shape, plant] of cases) {
    const w = codexWorld(t);
    plant(w);
    shape(w);
    const before = snapshot(w.mailbox);
    const result = await w.run();
    assert.deepEqual([result.code, result.stdout], [3, 'dispatch: refused: forbid-missing-required\n'], label);
    assert.equal(w.runs().length, 0, label);
    assert.equal(existsSync(w.record), false, label);
    assert.deepEqual(snapshot(w.mailbox), before, label);
  }
});

test('r34 F2: files in the mailbox folder, checkouts and the reviewer\'s own review folder are not required; every folder given is accepted', async t => {
  const w = codexWorld(t);
  writeFileSync(path.join(w.mailbox, 'handoff.md'), 'x\n');
  mkdirSync(path.join(w.mailbox, 'review-demo-S3-R-CODE-r20'));
  w.forbid = [...w.forbid, path.join(w.mailbox, 'review-demo-S3-R-CODE-r20')];
  await w.start();
  await w.ended();
  const profile = w.runs()[0].args.find(arg => arg.startsWith('permissions.acoder-review.filesystem='));
  assert.ok(!profile.includes('checkouts') && !profile.includes(`review-${w.tag}`), 'neither checkouts nor its own folder is in the profile');
  assert.ok(profile.includes('review-demo-S3-R-CODE-r20'), 'the earlier review folder is');
});

test('r34 F3: a supervisor that cannot be started, at once or by an error event, leaves a record that says ended, a refusal line and exit 3, with the error code only', async t => {
  const { run } = await import('../skills/acoder-orchestrator/scripts/dispatch.mjs');
  const { EventEmitter } = await import('node:events');
  const attempts = [['an error event with a code', () => { const child = new EventEmitter(); child.unref = () => {}; setImmediate(() => child.emit('error', Object.assign(new Error('secret message text'), { code: 'EAGAIN' }))); return child; }, 'EAGAIN'],
    ['a throw with a code', () => { throw Object.assign(new Error('secret message text'), { code: 'EMFILE' }); }, 'EMFILE'],
    ['an error without a code', () => { const child = new EventEmitter(); child.unref = () => {}; setImmediate(() => child.emit('error', new Error('secret message text'))); return child; }, 'ERROR'],
    ['a code that does not fit the pattern', () => { throw Object.assign(new Error('x'), { code: 'weird code with a path /etc/passwd' }); }, 'ERROR']];
  for (const [label, spawnSupervisor, code] of attempts) {
    const w = world(t);
    const result = await run(w.baseArgs(), w.env(), { spawnSupervisor });
    assert.deepEqual([result?.exitCode, result?.stdout], [3, 'dispatch: refused: could-not-start-supervisor\n'], label);
    const record = w.readRecord();
    assert.equal(record.state, 'ended', label);
    assert.equal(record.blocked_reason, `could-not-start-supervisor: ${code}`, label);
    assert.equal(record.end_marker_found, false, label);
    assert.ok(Number.isFinite(Date.parse(record.finished_at)), `${label}: finished_at is set`);
    assert.ok(!readFileSync(w.record, 'utf8').includes('secret message text') && !readFileSync(w.record, 'utf8').includes('/etc/passwd'), `${label}: no message text in the record`);
    assert.equal(w.runs().length, 0, `${label}: the tool was not started`);
    const again = await w.run();
    assert.deepEqual([again.code, again.stdout], [3, 'dispatch: refused: record-exists\n'], `${label}: no restart: the record stays`);
  }
});

test('r34 F6: the gate of the model and the gate of the effort are computed separately over every turn; nothing read back stays not read back', async t => {
  const cases = [['differences in separate turns', w => [turn(w), turn(w, { model: 'different-model' }), turn(w, { effort: 'low' })], { model: 'unverified: differs', effort: 'unverified: differs' }, { model: 'different-model', effort: 'low' }],
    ['a model that differs and an effort that matches', w => [turn(w), turn(w, { model: 'different-model' })], { model: 'unverified: differs', effort: 'verified' }, { model: 'different-model', effort: 'high' }],
    ['the effort differs in the first turn and the model in the last', w => [turn(w, { effort: 'low' }), turn(w, { model: 'other' })], { model: 'unverified: differs', effort: 'unverified: differs' }, { model: 'other', effort: 'low' }],
    ['a turn without a model', w => [turn(w), turn(w, { model: undefined })], { model: 'unverified: not read back', effort: 'verified' }, { model: null, effort: 'high' }],
    ['a turn without an effort and another model', w => [turn(w, { effort: undefined }), turn(w, { model: 'other' })], { model: 'unverified: differs', effort: 'unverified: not read back' }, { model: 'other', effort: null }]];
  for (const [label, make, gate, readBack] of cases) {
    const w = codexWorld(t);
    const record = await startRollout(w, ...make(w));
    assert.deepEqual(record.gate, gate, label);
    assert.deepEqual(record.read_back, readBack, label);
  }
  const w = codexWorld(t);
  const record = await startRollout(w, turn(w), turn(w, { model: 'different-model' }), turn(w, { effort: 'low' }));
  assert.equal(record.rollout.accepted, false);
  assert.deepEqual(record.rollout.failed, ['6-model-effort'], 'point 6 is unchanged');
});

// ---- 17. Owner-named tool versions: the `Dispatch tools:` line (v0.3.1, D-76; D1, D3, D4, D5, D8) ----
const firstLine = result => result.stdout.split('\n')[0];
const FOUND = { claude: '2.1.332 (Claude Code)', codex: 'codex-cli 0.174.0' };

test('17 D1: the Dispatch tools line: every accepted form', () => {
  const read = lines => parseToolsLine(lines);
  assert.deepEqual(read([]), { versions: {} }, 'no line');
  assert.deepEqual(read(['Dispatch: ask', 'Notify: off']), { versions: {} }, 'other lines only');
  assert.deepEqual(read(['Dispatch tools: claude 2.1.332']), { versions: { claude: '2.1.332' } });
  assert.deepEqual(read(['Dispatch tools: codex 0.174.0']), { versions: { codex: '0.174.0' } });
  assert.deepEqual(read(['Dispatch tools: claude 2.1.332; codex 0.174.0']), { versions: { claude: '2.1.332', codex: '0.174.0' } });
  assert.deepEqual(read(['Dispatch tools:   codex 0.174.0  ;claude 2.1.332 ']), { versions: { claude: '2.1.332', codex: '0.174.0' } }, 'spaces around ; and after the colon');
  assert.deepEqual(read(['Dispatch tools:claude 2.1.332']), { versions: { claude: '2.1.332' } }, 'no space after the colon');
  assert.deepEqual(read(['Dispatch tools: claude 2.1.332\r']), { versions: { claude: '2.1.332' } }, 'a carriage return at the end');
  assert.deepEqual(read(['Dispatch tools: none']), { versions: {} }, 'none equals no line');
  assert.deepEqual(read(['Dispatch tools: claude 0.0.0']), { versions: { claude: '0.0.0' } }, 'zero parts');
  assert.deepEqual(read(['Dispatch tools: claude 999999.999999.999999']), { versions: { claude: '999999.999999.999999' } }, 'six digits');
  assert.deepEqual(read(['Dispatch tools: claude 2.1.325']), { versions: { claude: '2.1.325' } }, 'the built-in number restated');
});

test('17 D1: the Dispatch tools line: every declined form, with its reason', () => {
  const reason = line => parseToolsLine([line]);
  const table = [
    ['Dispatch tools: Claude 2.1.332', 'unknown-tool'], ['Dispatch tools: CODEX 0.174.0', 'unknown-tool'], ['Dispatch tools: gemini 1.0.0', 'unknown-tool'],
    ['Dispatch tools:\tclaude 2.1.332', 'unknown-tool'],
    ['Dispatch tools: claude 2.1.332; claude 2.1.333', 'duplicate-tool'], ['Dispatch tools: codex 0.1.0; claude 2.1.332; codex 0.1.0', 'duplicate-tool'],
    ['Dispatch tools: claude ^2.1.332', 'bad-version'], ['Dispatch tools: claude ~2.1.332', 'bad-version'], ['Dispatch tools: claude >=2.1.332', 'bad-version'],
    ['Dispatch tools: claude 2.1.x', 'bad-version'], ['Dispatch tools: claude 2.1.*', 'bad-version'], ['Dispatch tools: claude v2.1.332', 'bad-version'],
    ['Dispatch tools: claude 2.1.332-beta', 'bad-version'], ['Dispatch tools: claude 2.1.332+1', 'bad-version'], ['Dispatch tools: claude 02.1.332', 'bad-version'],
    ['Dispatch tools: claude 2.01.332', 'bad-version'], ['Dispatch tools: claude 2.1.0332', 'bad-version'], ['Dispatch tools: claude 2.1', 'bad-version'],
    ['Dispatch tools: claude 2', 'bad-version'], ['Dispatch tools: claude 2.1.3.2', 'bad-version'], ['Dispatch tools: claude 1234567.0.0', 'bad-version'],
    ['Dispatch tools: claude 0.1234567.0', 'bad-version'], ['Dispatch tools: claude 0.0.1234567', 'bad-version'], ['Dispatch tools: claude 2.1.', 'bad-version'],
    ['Dispatch tools: claude 2..1', 'bad-version'], ['Dispatch tools: claude -2.1.3', 'bad-version'],
    ['Dispatch tools: claude latest', 'bad-version'], ['Dispatch tools: claude any', 'bad-version'], ['Dispatch tools: claude all', 'bad-version'], ['Dispatch tools: claude *', 'bad-version'],
    ['Dispatch tools: claude 2.1.332 (Claude Code)', 'bad-entry'], ['Dispatch tools: claude  2.1.332', 'bad-entry'], ['Dispatch tools: claude', 'bad-entry'],
    ['Dispatch tools: latest', 'bad-entry'], ['Dispatch tools: any', 'bad-entry'], ['Dispatch tools: all', 'bad-entry'], ['Dispatch tools: *', 'bad-entry'],
    ['Dispatch tools: none; claude 2.1.332', 'bad-entry'], ['Dispatch tools: claude 2.1.332 codex 0.174.0', 'bad-entry'], ['Dispatch tools: claude, 2.1.332', 'unknown-tool'],
    ['Dispatch tools:', 'empty-value'], ['Dispatch tools:    ', 'empty-value'],
    ['Dispatch tools: claude 2.1.332;', 'empty-entry'], ['Dispatch tools: ;', 'empty-entry'], ['Dispatch tools: claude 2.1.332;;codex 0.174.0', 'empty-entry'],
  ];
  for (const [line, expected] of table) assert.deepEqual(reason(line), { reason: expected }, line);
  assert.deepEqual(parseToolsLine(['Dispatch tools: claude 2.1.332', 'Dispatch tools: codex 0.174.0']), { reason: 'duplicate-line' }, 'a second line');
  assert.deepEqual(parseToolsLine(['Dispatch tools: none', 'Dispatch tools: none']), { reason: 'duplicate-line' }, 'a second line, also of none');
});

test('17 D3: only a line that begins at the first column with exactly Dispatch tools: is read; another form declines the line', () => {
  for (const line of [' Dispatch tools: claude 2.1.332', '\tDispatch tools: claude 2.1.332', 'dispatch tools: claude 2.1.332', 'DISPATCH TOOLS: claude 2.1.332',
    'Dispatch Tools: claude 2.1.332', 'Dispatch tools : claude 2.1.332', 'Dispatch  tools: claude 2.1.332', 'Dispatch tool: claude 2.1.332', 'Dispatch tools :claude 2.1.332']) {
    assert.deepEqual(parseToolsLine([line]), { reason: 'not-read-form' }, JSON.stringify(line));
  }
  assert.deepEqual(parseToolsLine(['Dispatch tools: claude 2.1.332', ' Dispatch tools: codex 0.174.0']), { reason: 'not-read-form' }, 'an exact line with a near miss beside it');
  for (const line of ['Dispatch: ask', 'Reviewer dispatch: manual', 'Dispatch toolset: claude 2.1.332', 'Tools: claude 2.1.332', '- Dispatch tools: claude 2.1.332', 'x Dispatch tools: claude 2.1.332']) {
    assert.deepEqual(parseToolsLine([line]), { versions: {} }, `${line} is not a tools line`);
  }
});

test('17 D1, R3: a version is accepted by whole-string equality with the built-in string or the string made from the owner\'s number, per tool', () => {
  const built = { claude: '2.1.325 (Claude Code)', codex: 'codex-cli 0.169.0' };
  assert.equal(versionSource('claude', built.claude, {}), 'built-in');
  assert.equal(versionSource('codex', built.codex, {}), 'built-in');
  assert.equal(versionSource('claude', built.claude), 'built-in', 'owner versions omitted');
  assert.equal(versionSource('claude', FOUND.claude, { claude: '2.1.332' }), 'owner-line');
  assert.equal(versionSource('codex', FOUND.codex, { codex: '0.174.0' }), 'owner-line');
  assert.equal(versionSource('claude', built.claude, { claude: '2.1.332' }), 'built-in', 'the owner line never removes the built-in');
  assert.equal(versionSource('codex', built.codex, { codex: '0.174.0' }), 'built-in');
  assert.equal(versionSource('claude', built.claude, { claude: '2.1.325' }), 'built-in', 'a restated built-in number is built-in');
  for (const [tool, found, owner] of [
    ['claude', FOUND.claude, {}], ['claude', FOUND.claude, { codex: '2.1.332' }], ['claude', FOUND.claude, { claude: '2.1.33' }], ['claude', FOUND.claude, { claude: '2.1.3320' }],
    ['claude', '2.1.3320 (Claude Code)', { claude: '2.1.332' }], ['claude', '2.1.33 (Claude Code)', { claude: '2.1.332' }], ['claude', '2.1.332', { claude: '2.1.332' }],
    ['claude', '2.1.332 (Claude Code) extra', { claude: '2.1.332' }], ['claude', 'v2.1.332 (Claude Code)', { claude: '2.1.332' }], ['claude', ' 2.1.332 (Claude Code)', { claude: '2.1.332' }],
    ['claude', 'codex-cli 2.1.332', { claude: '2.1.332' }], ['claude', null, { claude: '2.1.332' }], ['claude', '', { claude: '2.1.332' }],
    ['codex', FOUND.codex, {}], ['codex', 'codex-cli 0.174.0-beta', { codex: '0.174.0' }], ['codex', 'codex-cli 0.174.01', { codex: '0.174.0' }], ['codex', 'codex-cli 0.174.0 (x)', { codex: '0.174.0' }],
    ['codex', '0.174.0', { codex: '0.174.0' }], ['codex', 'codex-cli  0.174.0', { codex: '0.174.0' }], ['codex', '0.174.0 (Claude Code)', { codex: '0.174.0' }],
    ['claude', '2.1.325 (Claude Code) x', {}], ['claude', ' 2.1.325 (Claude Code)', {}], ['claude', 'x2.1.325 (Claude Code)', {}], ['codex', 'codex-cli 0.169.0 x', {}], ['codex', 'codex-cli 0.169.01', {}],
    ['claude', 'undefined (Claude Code)', {}], ['codex', 'codex-cli undefined', {}], ['claude', 'undefined (Claude Code)', { codex: '0.174.0' }],
  ]) assert.equal(versionSource(tool, found, owner), null, `${tool} ${JSON.stringify(found)} with ${JSON.stringify(owner)}`);
});

test('17 D1, D4: offer: an owner-named version is accepted for each tool, the built-in stays accepted, a neighbouring or partial version is not', async t => {
  const line = ['Dispatch tools: claude 2.1.332; codex 0.174.0'];
  assert.equal(firstLine(await world(t, { configExtra: line }).offer('BUILDER', { STUB_VERSION: FOUND.claude })), 'dispatch: ask claude');
  assert.equal(firstLine(await world(t, { configExtra: line, role: 'REVIEWER', tool: 'codex' }).offer('REVIEWER', { STUB_VERSION: FOUND.codex })), 'dispatch: ask codex');
  assert.equal((await world(t, { configExtra: line }).offer('BUILDER')).stdout.split('\n')[0], 'dispatch: ask claude', 'the built-in claude version, with an owner line');
  assert.equal(firstLine(await world(t, { configExtra: line, role: 'REVIEWER', tool: 'codex' }).offer('REVIEWER')), 'dispatch: ask codex', 'the built-in codex version, with an owner line');
  for (const found of ['2.1.331 (Claude Code)', '2.1.333 (Claude Code)', '2.1.3320 (Claude Code)', '2.1.33 (Claude Code)', '2.1.332', '2.1.332 (Claude Code) x', 'codex-cli 2.1.332']) {
    assert.match(firstLine(await world(t, { configExtra: line }).offer('BUILDER', { STUB_VERSION: found })), /^dispatch: manual version-differs: /, found);
  }
  for (const found of ['codex-cli 0.173.0', 'codex-cli 0.174.00', 'codex-cli 0.174.0-beta', '0.174.0', '2.1.332 (Claude Code)']) {
    assert.match(firstLine(await world(t, { configExtra: line, role: 'REVIEWER', tool: 'codex' }).offer('REVIEWER', { STUB_VERSION: found })), /^dispatch: manual version-differs: /, found);
  }
  assert.match(firstLine(await world(t, { configExtra: ['Dispatch tools: codex 2.1.332'] }).offer('BUILDER', { STUB_VERSION: FOUND.claude })), /^dispatch: manual version-differs: /, 'the number of the other tool');
  const result = await world(t, { configExtra: ['Dispatch tools: none'] }).offer('BUILDER', { STUB_VERSION: FOUND.claude });
  assert.match(result.stdout, /^dispatch: manual version-differs: /, 'none equals no line');
});

test('17 D5: offer: a version not accepted names the value and the line to add; a declined line is said once and the built-ins are used', async t => {
  const refuse = (extra, found, options = {}) => world(t, { configExtra: extra, ...options }).offer(options.role ?? 'BUILDER', { STUB_VERSION: found });
  assert.deepEqual(
    [(await refuse([], '2.1.326 (Claude Code)')).code, (await refuse([], '2.1.326 (Claude Code)')).stdout],
    [0, 'dispatch: manual version-differs: found "2.1.326 (Claude Code)"; add the PROJECT line "Dispatch tools: claude 2.1.326"\n'], 'no line');
  assert.equal((await refuse(['Dispatch tools: claude 2.1.332'], '2.1.333 (Claude Code)')).stdout,
    'dispatch: manual version-differs: found "2.1.333 (Claude Code)"; add the PROJECT line "Dispatch tools: claude 2.1.333"\n', 'a line for another number');
  assert.equal((await refuse([], 'codex-cli 0.175.1', { role: 'REVIEWER', tool: 'codex' })).stdout,
    'dispatch: manual version-differs: found "codex-cli 0.175.1"; add the PROJECT line "Dispatch tools: codex 0.175.1"\n', 'codex');
  assert.equal((await refuse([], '02.1.3 (Claude Code)')).stdout,
    'dispatch: manual version-differs: found a version that is not shown; add a "Dispatch tools: claude <x.y.z>" line with the exact three-part version\n', 'a found string that is not of the fixed shape is not shown (F5)');
  assert.equal((await refuse([], 'something else')).stdout,
    'dispatch: manual version-differs: found a version that is not shown; add a "Dispatch tools: claude <x.y.z>" line with the exact three-part version\n', 'an unstructured diagnostic is not shown (F5)');
  for (const found of ['x'.repeat(64), 'a="b"', 'x'.repeat(65), 'a\u0001b', 'a\u001b[31mred', 'name=value', '']) {
    assert.equal((await refuse([], found)).stdout,
      'dispatch: manual version-differs: found a version that is not shown; add a "Dispatch tools: claude <x.y.z>" line with the exact three-part version\n', JSON.stringify(found));
  }
  // A declined line: the built-in version is still accepted and the reason is said once; another version is refused and the same sentence carries the reason.
  assert.equal((await refuse(['Dispatch tools: claude ^2.1.332'], '2.1.325 (Claude Code)')).stdout, 'dispatch: ask claude\ndispatch: note Dispatch tools: not used (bad-version)\n');
  assert.equal((await refuse(['Dispatch tools: claude ^2.1.332'], FOUND.claude)).stdout,
    'dispatch: manual version-differs: found "2.1.332 (Claude Code)"; add the PROJECT line "Dispatch tools: claude 2.1.332"; the Dispatch tools: line was not used (bad-version)\n');
  assert.equal((await refuse([' Dispatch tools: claude 2.1.332'], FOUND.claude)).stdout,
    'dispatch: manual version-differs: found "2.1.332 (Claude Code)"; add the PROJECT line "Dispatch tools: claude 2.1.332"; the Dispatch tools: line was not used (not-read-form)\n');
  assert.equal((await refuse(['Dispatch tools: claude 2.1.332', 'Dispatch tools: codex 0.174.0'], FOUND.claude)).stdout,
    'dispatch: manual version-differs: found "2.1.332 (Claude Code)"; add the PROJECT line "Dispatch tools: claude 2.1.332"; the Dispatch tools: line was not used (duplicate-line)\n', 'a second line: said once, in the answer');
  assert.equal((await refuse(['Dispatch tools: claude 2.1.332', 'Dispatch tools: codex 0.174.0'], '2.1.325 (Claude Code)')).stdout,
    'dispatch: ask claude\ndispatch: note Dispatch tools: not used (duplicate-line)\n', 'a second line: said once, as a note');
});

test('17 D3: offer: a Dispatch tools line after the CURRENT STATE line is never read; only a line that starts with CURRENT STATE and a space, a tab, ( or the end cuts', async t => {
  const tools = ['Dispatch tools: claude 2.1.332'];
  const answer = options => world(t, options).offer('BUILDER', { STUB_VERSION: FOUND.claude }).then(firstLine);
  for (const stateLine of ['CURRENT STATE (refreshed)', 'CURRENT STATE refreshed', 'CURRENT STATE\tx', 'CURRENT STATE', 'CURRENT STATE(x)']) {
    assert.match(await answer({ stateLine, afterState: tools }), /^dispatch: manual version-differs: /, JSON.stringify(stateLine));
  }
  for (const stateLine of ['CURRENT STATEMENT', 'CURRENT STATE: x', ' CURRENT STATE (x)', 'current state (x)']) {
    assert.equal(await answer({ stateLine, afterState: tools }), 'dispatch: ask claude', JSON.stringify(stateLine));
  }
  assert.equal(await answer({ configExtra: tools, afterState: [] }), 'dispatch: ask claude', 'the line above the state line');
  assert.match(await answer({ afterState: [...tools, 'CURRENT STATE (second)', 'Dispatch: standing'] }), /^dispatch: manual version-differs: /, 'the first state line cuts, not the last');
  assert.match(await answer({ configExtra: tools, afterState: ['Dispatch tools: claude 2.1.333'] }), /^dispatch: ask claude$/, 'a second line below the state line is not a second line');
});

test('17 D4: with no owner line the answers of offer are exactly the answers of today', async t => {
  assert.equal((await world(t).offer('BUILDER')).stdout, 'dispatch: ask claude\n');
  assert.equal((await world(t, { role: 'REVIEWER', tool: 'codex' }).offer('REVIEWER')).stdout, `dispatch: ask codex\nnot-enforced: ${NOT_ENFORCED.codex}\n`);
  assert.deepEqual(TOOL_VERSIONS, { claude: '2.1.325 (Claude Code)', codex: 'codex-cli 0.169.0' });
});

test('17 D1, D5, D6: run: an owner-named version starts a process; any other version is refused with the same text as offer, and nothing is written', async t => {
  let w = world(t, { configExtra: ['Dispatch tools: claude 2.1.332'] });
  await w.start({ STUB_VERSION: FOUND.claude });
  let record = await w.ended();
  assert.equal(record.tool_version, FOUND.claude);
  assert.equal(w.runs().length, 1);
  w = world(t, { configExtra: ['Dispatch tools: codex 0.174.0'], role: 'REVIEWER', tool: 'codex' });
  await w.start({ STUB_VERSION: FOUND.codex });
  record = await w.ended();
  assert.equal(record.tool_version, FOUND.codex);
  for (const [options, found, text] of [
    [{}, '2.1.333 (Claude Code)', 'version-differs: found "2.1.333 (Claude Code)"; add the PROJECT line "Dispatch tools: claude 2.1.333"'],
    [{ configExtra: ['Dispatch tools: claude 2.1.332'] }, '2.1.3320 (Claude Code)', 'version-differs: found "2.1.3320 (Claude Code)"; add the PROJECT line "Dispatch tools: claude 2.1.3320"'],
    [{ configExtra: ['Dispatch tools: claude 2.1.332', 'Dispatch tools: claude 2.1.333'] }, FOUND.claude,
      'version-differs: found "2.1.332 (Claude Code)"; add the PROJECT line "Dispatch tools: claude 2.1.332"; the Dispatch tools: line was not used (duplicate-line)'],
    [{ configExtra: ['Dispatch tools: claude latest'], afterState: [] }, FOUND.claude,
      'version-differs: found "2.1.332 (Claude Code)"; add the PROJECT line "Dispatch tools: claude 2.1.332"; the Dispatch tools: line was not used (bad-version)'],
    [{ configExtra: ['Dispatch tools: codex 0.174.0'], role: 'REVIEWER', tool: 'codex' }, 'codex-cli 0.174.1',
      'version-differs: found "codex-cli 0.174.1"; add the PROJECT line "Dispatch tools: codex 0.174.1"'],
  ]) {
    const x = world(t, options);
    const before = snapshot(x.mailbox);
    const result = await x.run([], { STUB_VERSION: found });
    assert.deepEqual([result.code, result.stdout], [3, `dispatch: refused: ${text}\n`], text);
    assert.deepEqual(snapshot(x.mailbox), before, 'the mailbox is unchanged');
    assert.equal(x.runs().length, 0, 'the tool never ran');
  }
});

test('17 D8: the new text never quotes an environment variable or its value', async t => {
  const w = world(t, { configExtra: ['Dispatch tools: claude ^2.1.332'] });
  const results = [await w.offer('BUILDER', { STUB_VERSION: FOUND.claude }), await w.offer('BUILDER', { STUB_VERSION: 'ACODER_PUSHOVER_TOKEN=token-value' }),
    await world(t, { configExtra: ['Dispatch tools: claude 2.1.332'] }).offer('BUILDER', { STUB_VERSION: 'plainword' })];
  const run = await world(t).run([], { STUB_VERSION: '2.1.333 (Claude Code)' });
  for (const result of [...results, run]) {
    for (const word of ['ACODER_PUSHOVER', 'token-value', 'user-value', 'CANARY']) assert.ok(!`${result.stdout}${result.stderr}`.includes(word), `${word} in: ${result.stdout}`);
  }
  assert.match(results[2].stdout, /^dispatch: manual version-differs: found a version that is not shown; /, 'a plain word that the tool printed is not shown (F5)');
});

// ---- 18. Owner-mapped models: the `Dispatch models:` line (v0.3.1, D-76; D2, D3, D5, D8) ----
const ALPHA = 'Alpha 1: claude claude-alpha-1';
const BETA = 'Beta 2: codex beta-2';

test('18 D2: the Dispatch models line: every accepted form', () => {
  const read = lines => parseModelsLine(lines);
  assert.deepEqual(read([]), { models: {} }, 'no line');
  assert.deepEqual(read(['Dispatch: ask', 'Dispatch tools: claude 2.1.332']), { models: {} }, 'other lines only');
  assert.deepEqual(read([`Dispatch models: ${ALPHA}`]), { models: { 'Alpha 1': { tool: 'claude', id: 'claude-alpha-1' } } });
  assert.deepEqual(read([`Dispatch models: ${ALPHA}; ${BETA}`]), { models: { 'Alpha 1': { tool: 'claude', id: 'claude-alpha-1' }, 'Beta 2': { tool: 'codex', id: 'beta-2' } } });
  assert.deepEqual(read([`Dispatch models:   ${BETA}  ;${ALPHA} `]), { models: { 'Alpha 1': { tool: 'claude', id: 'claude-alpha-1' }, 'Beta 2': { tool: 'codex', id: 'beta-2' } } }, 'spaces');
  assert.deepEqual(read([`Dispatch models:${ALPHA}`]), { models: { 'Alpha 1': { tool: 'claude', id: 'claude-alpha-1' } } }, 'no space after the colon');
  assert.deepEqual(read([`Dispatch models: ${ALPHA}\r`]), { models: { 'Alpha 1': { tool: 'claude', id: 'claude-alpha-1' } } }, 'a carriage return at the end');
  assert.deepEqual(read(['Dispatch models: Alpha 1:   claude claude-alpha-1']), { models: { 'Alpha 1': { tool: 'claude', id: 'claude-alpha-1' } } }, 'spaces after the colon of an entry');
  assert.deepEqual(read(['Dispatch models: none']), { models: {} }, 'none equals no line');
  assert.deepEqual(read(['Dispatch models: A: claude 1']), { models: { A: { tool: 'claude', id: '1' } } }, 'one character each');
  assert.deepEqual(read([`Dispatch models: ${'a'.repeat(48)}: codex ${'b'.repeat(64)}`]), { models: { ['a'.repeat(48)]: { tool: 'codex', id: 'b'.repeat(64) } } }, 'the longest name and id');
  assert.deepEqual(read(['Dispatch models: GPT-6.2 Beta: codex 9x.y-z']), { models: { 'GPT-6.2 Beta': { tool: 'codex', id: '9x.y-z' } } }, 'dot, hyphen and a digit first');
  assert.deepEqual(read(['Dispatch models: Alpha 1: claude x; Alpha 2: claude x']), { models: { 'Alpha 1': { tool: 'claude', id: 'x' }, 'Alpha 2': { tool: 'claude', id: 'x' } } }, 'one id for two names');
});

test('18 D2: the Dispatch models line: every declined form, with its reason', () => {
  const table = [
    ['Alpha claude x', 'missing-colon'], ['claude x', 'missing-colon'], ['Alpha', 'missing-colon'],
    [': claude x', 'bad-name'], [`${'a'.repeat(49)}: claude x`, 'bad-name'], ['Alpha  1: claude x', 'bad-name'], ['Alpha 1 : claude x', 'bad-name'],
    ['Al\tpha: claude x', 'bad-name'], ['Al_pha: claude x', 'bad-name'], ['a/b: claude x', 'bad-name'], ['\u00c4lpha: claude x', 'bad-name'], ['"a": claude x', 'bad-name'],
    ['a=b: claude x', 'bad-name'], ['a(b): claude x', 'bad-name'], ['a+b: claude x', 'bad-name'],
    ['Alpha: claude', 'bad-entry'], ['Alpha:', 'bad-entry'], ['Alpha: claude  x', 'bad-entry'], ['Alpha: claude x y', 'bad-entry'], ['A: B: claude x', 'bad-entry'],
    ['Alpha: Claude x', 'unknown-tool'], ['Alpha: CODEX x', 'unknown-tool'], ['Alpha: gemini x', 'unknown-tool'], ['Alpha: x claude', 'unknown-tool'], ['Alpha: claude-x x', 'unknown-tool'],
    ['Alpha: claude Claude-x', 'bad-id'], ['Alpha: claude -x', 'bad-id'], ['Alpha: claude .x', 'bad-id'], ['Alpha: claude x_y', 'bad-id'], ['Alpha: claude x/y', 'bad-id'],
    ['Alpha: claude x:y', 'bad-id'], ['Alpha: claude x@y', 'bad-id'], ['Alpha: claude \u00fcn', 'bad-id'], [`Alpha: claude ${'x'.repeat(65)}`, 'bad-id'],
    ['Claude Sonnet 5.5: claude claude-sonnet-5-5', 'built-in-name'], ['Claude Sonnet 5.5: codex x', 'built-in-name'], ['GPT-6.2 Sol: codex gpt-6.2-sol', 'built-in-name'],
    ['GPT-6.2 Sol: claude x', 'built-in-name'], ['claude sonnet 5.5: claude x', 'built-in-name'], ['GPT-6.2 SOL: codex x', 'built-in-name'],
    ['A: claude x; A: codex y', 'duplicate-name'], ['A: claude x; a: claude x', 'duplicate-name'], ['A: claude x; B: claude x; A: claude x', 'duplicate-name'],
    ['', 'empty-value'], ['   ', 'empty-value'], ['A: claude x;', 'empty-entry'], [';', 'empty-entry'], ['A: claude x;;B: codex y', 'empty-entry'],
    ['none; A: claude x', 'missing-colon'],
  ];
  for (const [value, expected] of table) assert.deepEqual(parseModelsLine([`Dispatch models: ${value}`]), { reason: expected }, value);
  assert.deepEqual(parseModelsLine([`Dispatch models: ${ALPHA}`, `Dispatch models: ${BETA}`]), { reason: 'duplicate-line' }, 'a second line');
});

test('18 D3: only a line that begins at the first column with exactly Dispatch models: is read; another form declines the line', () => {
  for (const line of [` Dispatch models: ${ALPHA}`, `\tDispatch models: ${ALPHA}`, `dispatch models: ${ALPHA}`, `DISPATCH MODELS: ${ALPHA}`, `Dispatch Models: ${ALPHA}`,
    `Dispatch models : ${ALPHA}`, `Dispatch  models: ${ALPHA}`, `Dispatch model: ${ALPHA}`]) {
    assert.deepEqual(parseModelsLine([line]), { reason: 'not-read-form' }, JSON.stringify(line));
  }
  assert.deepEqual(parseModelsLine([`Dispatch models: ${ALPHA}`, ` Dispatch models: ${BETA}`]), { reason: 'not-read-form' });
  for (const line of ['Dispatch: ask', 'Dispatch tools: claude 2.1.332', 'Dispatch modelset: x', 'Models: x', `- Dispatch models: ${ALPHA}`, `x Dispatch models: ${ALPHA}`]) {
    assert.deepEqual(parseModelsLine([line]), { models: {} }, line);
  }
  assert.deepEqual(parseToolsLine([`Dispatch models: ${ALPHA}`]), { versions: {} }, 'the two lines do not read each other');
});

test('18 D2: a name resolves to the built-in table first; an owner name adds a mapping and never changes a built-in one', () => {
  const owner = parseModelsLine([`Dispatch models: ${ALPHA}; ${BETA}`]).models;
  assert.deepEqual(resolveModel('Claude Sonnet 5.5', owner), { tool: 'claude', id: 'claude-sonnet-5-5', source: 'built-in' });
  assert.deepEqual(resolveModel('GPT-6.2 Sol', owner), { tool: 'codex', id: 'gpt-6.2-sol', source: 'built-in' });
  assert.deepEqual(resolveModel('GPT-6.2 Sol'), { tool: 'codex', id: 'gpt-6.2-sol', source: 'built-in' }, 'owner models omitted');
  assert.deepEqual(resolveModel('Alpha 1', owner), { tool: 'claude', id: 'claude-alpha-1', source: 'owner-line' });
  assert.deepEqual(resolveModel('Beta 2', owner), { tool: 'codex', id: 'beta-2', source: 'owner-line' });
  for (const name of ['alpha 1', 'Alpha', 'Alpha 1 ', 'claude-alpha-1', 'beta-2', '__proto__', 'constructor', 'toString', '']) assert.equal(resolveModel(name, owner), null, JSON.stringify(name));
  assert.equal(resolveModel('Alpha 1', {}), null);
  let withoutOwner;
  assert.doesNotThrow(() => { withoutOwner = resolveModel('Alpha 1'); }, 'owner models omitted: an empty table, not an error');
  assert.equal(withoutOwner, null, 'owner models omitted');
  assert.deepEqual(MODELS, { 'Claude Sonnet 5.5': { tool: 'claude', id: 'claude-sonnet-5-5' }, 'GPT-6.2 Sol': { tool: 'codex', id: 'gpt-6.2-sol' } }, 'the built-in table is unchanged');
});

test('18 D2, D4: offer: an owner-mapped model is accepted for its tool; a codex model is still no builder; a built-in name keeps its tool', async t => {
  const answer = (options, role, model) => world(t, options).offer(role, {}, model).then(result => result.stdout);
  assert.equal(await answer({ configExtra: [`Dispatch models: ${ALPHA}; ${BETA}`] }, 'BUILDER', 'Alpha 1'),
    'dispatch: ask claude\nsource: tool-version=built-in model=owner-line\n');
  assert.equal(await answer({ configExtra: [`Dispatch models: ${ALPHA}; ${BETA}`], role: 'REVIEWER', tool: 'codex' }, 'REVIEWER', 'Beta 2'),
    `dispatch: ask codex\nsource: tool-version=built-in model=owner-line\nnot-enforced: ${NOT_ENFORCED.codex}\n`);
  assert.equal(await answer({ configExtra: [`Dispatch models: ${ALPHA}; ${BETA}`], role: 'REVIEWER' }, 'REVIEWER', 'Alpha 1'),
    `dispatch: ask claude\nsource: tool-version=built-in model=owner-line\nnot-enforced: ${NOT_ENFORCED.claude}\n`);
  assert.equal(await answer({ configExtra: [`Dispatch models: ${BETA}`] }, 'BUILDER', 'Beta 2'), 'dispatch: manual codex-builder\n', 'a codex builder is not offered, also for an owner model');
  assert.equal(await answer({ configExtra: [`Dispatch models: ${ALPHA}`] }, 'BUILDER', 'Claude Sonnet 5.5'), 'dispatch: ask claude\n', 'the built-in model, with an owner line');
  assert.equal(await answer({ configExtra: [`Dispatch models: ${ALPHA}`], role: 'REVIEWER', tool: 'codex' }, 'REVIEWER', 'GPT-6.2 Sol'), `dispatch: ask codex\nnot-enforced: ${NOT_ENFORCED.codex}\n`);
  assert.equal(await answer({ configExtra: [`Dispatch models: ${ALPHA}`] }, 'BUILDER', 'Alpha 1 '), 'dispatch: manual model-not-eligible: the model name is not shown; add a "Dispatch models: <name>: <tool> <id>" line with a valid name\n');
});

test('18 D5: offer: a model not accepted names the value and the line to add; a declined line is said once and the built-ins are used', async t => {
  const answer = (options, model) => world(t, options).offer('BUILDER', {}, model).then(result => result.stdout);
  assert.equal(await answer({}, 'Alpha 1'), 'dispatch: manual model-not-eligible: "Alpha 1" is not built in; add the PROJECT line "Dispatch models: Alpha 1: <tool> <id>"\n', 'no line');
  assert.equal(await answer({ configExtra: [`Dispatch models: ${BETA}`] }, 'Alpha 1'),
    'dispatch: manual model-not-eligible: "Alpha 1" is not built in; add the PROJECT line "Dispatch models: Alpha 1: <tool> <id>"\n', 'a line for another name');
  assert.equal(await answer({ configExtra: [`Dispatch models: ${ALPHA}`] }, 'alpha 1'),
    'dispatch: manual model-not-eligible: "alpha 1" is not built in; add the PROJECT line "Dispatch models: alpha 1: <tool> <id>"\n', 'a name in other letters');
  for (const name of ['a"b', 'x'.repeat(49), 'a_b', 'a\u0001b', 'name=value', ' a', 'a  b', '']) {
    assert.equal(await answer({}, name), 'dispatch: manual model-not-eligible: the model name is not shown; add a "Dispatch models: <name>: <tool> <id>" line with a valid name\n', JSON.stringify(name));
  }
  assert.equal(await answer({ configExtra: ['Dispatch models: Alpha 1: claude Claude-X'] }, 'Alpha 1'),
    'dispatch: manual model-not-eligible: "Alpha 1" is not built in; add the PROJECT line "Dispatch models: Alpha 1: <tool> <id>"; the Dispatch models: line was not used (bad-id)\n');
  assert.equal(await answer({ configExtra: ['Dispatch models: Alpha 1: claude Claude-X'] }, 'Claude Sonnet 5.5'), 'dispatch: ask claude\ndispatch: note Dispatch models: not used (bad-id)\n');
  assert.equal(await answer({ configExtra: ['Dispatch models: Claude Sonnet 5.5: claude claude-sonnet-5-5'] }, 'Claude Sonnet 5.5'),
    'dispatch: ask claude\ndispatch: note Dispatch models: not used (built-in-name)\n', 'a built-in name restated is declined');
  assert.equal(await answer({ configExtra: ['Dispatch models: GPT-6.2 Sol: claude gpt-x', 'Dispatch tools: claude ^2'] }, 'Claude Sonnet 5.5'),
    'dispatch: ask claude\ndispatch: note Dispatch tools: not used (bad-version)\ndispatch: note Dispatch models: not used (built-in-name)\n', 'two lines declined: one note each');
});

test('18 D3: offer: a Dispatch models line after the CURRENT STATE line is never read; an indented one declines the line', async t => {
  const answer = options => world(t, options).offer('BUILDER', {}, 'Alpha 1').then(result => result.stdout.split('\n')[0]);
  assert.equal(await answer({ configExtra: [`Dispatch models: ${ALPHA}`] }), 'dispatch: ask claude');
  assert.match(await answer({ afterState: [`Dispatch models: ${ALPHA}`] }), /^dispatch: manual model-not-eligible: /);
  assert.equal(await answer({ stateLine: 'CURRENT STATEMENT', afterState: [`Dispatch models: ${ALPHA}`] }), 'dispatch: ask claude', 'a line that only starts like the state line does not cut');
  assert.equal(await answer({ configExtra: [` Dispatch models: ${ALPHA}`] }),
    'dispatch: manual model-not-eligible: "Alpha 1" is not built in; add the PROJECT line "Dispatch models: Alpha 1: <tool> <id>"; the Dispatch models: line was not used (not-read-form)');
});

test('18 D2, D5, D6: run: an owner-mapped model starts a process with its id; an unknown name, or a mapping to another tool than the ticket names, is refused and nothing is written', async t => {
  let w = world(t, { model: 'Alpha 1', configExtra: [`Dispatch models: ${ALPHA}`] });
  await w.start();
  let record = await w.ended();
  const [call] = w.runs();
  assert.equal(call.args[call.args.indexOf('--model') + 1], 'claude-alpha-1');
  assert.deepEqual(record.asked, { model: 'claude-alpha-1', effort: 'high' });
  assert.equal(record.model_name, 'Alpha 1');
  w = world(t, { role: 'REVIEWER', tool: 'codex', model: 'Beta 2', configExtra: [`Dispatch models: ${BETA}`] });
  await w.start();
  record = await w.ended();
  const [codexCall] = w.runs();
  assert.equal(codexCall.args[codexCall.args.indexOf('-m') + 1], 'beta-2');
  assert.deepEqual(record.asked, { model: 'beta-2', effort: 'high' });
  for (const [options, reason] of [
    [{ model: 'Alpha 1' }, 'model-not-eligible: "Alpha 1" is not built in; add the PROJECT line "Dispatch models: Alpha 1: <tool> <id>"'],
    [{ model: 'Alpha 1', configExtra: ['Dispatch models: Alpha 1: claude Bad-Id'] },
      'model-not-eligible: "Alpha 1" is not built in; add the PROJECT line "Dispatch models: Alpha 1: <tool> <id>"; the Dispatch models: line was not used (bad-id)'],
    [{ model: 'a"b' }, 'model-not-eligible: the model name is not shown; add a "Dispatch models: <name>: <tool> <id>" line with a valid name'],
    [{ model: 'Beta 2', configExtra: [`Dispatch models: ${BETA}`] }, 'tool-mismatch'],
    [{ model: 'Alpha 1', tool: 'codex', role: 'REVIEWER', configExtra: [`Dispatch models: ${ALPHA}`] }, 'tool-mismatch'],
    [{ model: 'Alpha 1', dispatchLine: 'Dispatch: process codex', configExtra: [`Dispatch models: ${ALPHA}`] }, 'pair-not-offered'],
    [{ model: 'Claude Sonnet 5.5', configExtra: ['Dispatch models: Claude Sonnet 5.5: codex gpt-x'], tool: 'codex', role: 'REVIEWER' }, 'tool-mismatch'],
  ]) {
    const x = world(t, options);
    const before = snapshot(x.mailbox);
    const result = await x.run();
    assert.deepEqual([result.code, result.stdout], [3, `dispatch: refused: ${reason}\n`], reason);
    assert.deepEqual(snapshot(x.mailbox), before, 'the mailbox is unchanged');
    assert.equal(x.runs().length, 0, 'the tool never ran');
  }
});

test('18 D8: the model refusal text never quotes an environment variable or its value', async t => {
  const results = [await world(t).offer('BUILDER', {}, 'ACODER_PUSHOVER_TOKEN'), await world(t).offer('BUILDER', {}, 'token-value=1'),
    await world(t, { model: 'plain-name' }).run(), await world(t, { configExtra: ['Dispatch models: A: claude x_y'] }).offer('BUILDER', {}, 'Nope')];
  for (const result of results) for (const word of ['token-value', 'CANARY', 'canary']) assert.ok(!`${result.stdout}${result.stderr}`.includes(word), `${word} in: ${result.stdout}`);
  assert.equal(results[1].stdout.includes('='), false, 'an equals sign is never repeated');
});

// ---- 19. Where a version and a model come from: the record and the offer (v0.3.1, D-76; D6, D7, D8) ----
const PAIRS = [['BUILDER', 'claude'], ['REVIEWER', 'claude'], ['REVIEWER', 'codex']];
const OWNER_VERSION = { claude: '2.1.332', codex: '0.174.0' };
const OWNER_MODEL = { claude: { name: 'Alpha 1', line: ALPHA, id: 'claude-alpha-1' }, codex: { name: 'Beta 2', line: BETA, id: 'beta-2' } };
const tailOf = result => result.stdout.split('\n').slice(1).join('\n');

test('19 D7: offer: a source line is printed only when the version or the model comes from an owner line', async t => {
  const answer = (options, role, model, found) => world(t, options).offer(role, found === undefined ? {} : { STUB_VERSION: found }, model).then(result => result.stdout);
  assert.equal(await answer({}, 'BUILDER', 'Claude Sonnet 5.5'), 'dispatch: ask claude\n', 'both built-in: no source line');
  assert.equal(await answer({ configExtra: ['Dispatch tools: claude 2.1.332', `Dispatch models: ${ALPHA}`] }, 'BUILDER', 'Claude Sonnet 5.5'),
    'dispatch: ask claude\n', 'owner lines present, both values built-in: no source line');
  assert.equal(await answer({ configExtra: ['Dispatch tools: claude 2.1.332'] }, 'BUILDER', 'Claude Sonnet 5.5', FOUND.claude),
    'dispatch: ask claude\nsource: tool-version=owner-line model=built-in\n');
  assert.equal(await answer({ configExtra: [`Dispatch models: ${ALPHA}`] }, 'BUILDER', 'Alpha 1'), 'dispatch: ask claude\nsource: tool-version=built-in model=owner-line\n');
  assert.equal(await answer({ configExtra: ['Dispatch tools: claude 2.1.332', `Dispatch models: ${ALPHA}`] }, 'BUILDER', 'Alpha 1', FOUND.claude),
    'dispatch: ask claude\nsource: tool-version=owner-line model=owner-line\n');
  assert.equal(await answer({ configExtra: ['Dispatch tools: claude 2.1.325'] }, 'BUILDER', 'Claude Sonnet 5.5'), 'dispatch: ask claude\n', 'a restated built-in number is built-in');
  assert.equal(await answer({ configExtra: ['Dispatch tools: codex 0.174.0', `Dispatch models: ${BETA}`], role: 'REVIEWER', tool: 'codex' }, 'REVIEWER', 'Beta 2', FOUND.codex),
    `dispatch: ask codex\nsource: tool-version=owner-line model=owner-line\nnot-enforced: ${NOT_ENFORCED.codex}\n`, 'the source line comes before the not-enforced line');
  assert.equal(await answer({ configExtra: ['Dispatch tools: claude ^1', 'Dispatch models: Alpha 1: claude Bad-Id'] }, 'BUILDER', 'Claude Sonnet 5.5'),
    'dispatch: ask claude\ndispatch: note Dispatch tools: not used (bad-version)\ndispatch: note Dispatch models: not used (bad-id)\n', 'declined lines are notes, not sources');
});

test('19 D7: the record says where the version and the model came from, and what became of each owner line; the existing fields keep their meaning', async t => {
  const cases = [
    ['both built-in', {}, {}, 'built-in', 'built-in', { tools: 'none', models: 'none' }],
    ['owner version', { tools: true }, { version: true }, 'owner-line', 'built-in', { tools: 'used', models: 'none' }],
    ['owner model', { models: true }, { model: true }, 'built-in', 'owner-line', { tools: 'none', models: 'used' }],
    ['both owner', { tools: true, models: true }, { version: true, model: true }, 'owner-line', 'owner-line', { tools: 'used', models: 'used' }],
    ['owner lines present, values built-in', { tools: true, models: true }, {}, 'built-in', 'built-in', { tools: 'used', models: 'used' }],
    ['none values', { none: true }, {}, 'built-in', 'built-in', { tools: 'none', models: 'none' }],
    ['declined lines', { declined: true }, {}, 'built-in', 'built-in', { tools: 'declined: bad-version', models: 'declined: bad-id' }],
  ];
  for (const [role, tool] of PAIRS) {
    for (const [name, lines, use, toolSource, modelSource, status] of cases) {
      const owner = OWNER_MODEL[tool];
      const configExtra = [
        ...(lines.tools ? [`Dispatch tools: ${tool} ${OWNER_VERSION[tool]}`] : []), ...(lines.models ? [`Dispatch models: ${owner.line}`] : []),
        ...(lines.none ? ['Dispatch tools: none', 'Dispatch models: none'] : []),
        ...(lines.declined ? [`Dispatch tools: ${tool} ^1`, `Dispatch models: ${owner.name}: ${tool} Bad-Id`] : []),
      ];
      const w = world(t, { role, tool, configExtra, model: use.model ? owner.name : undefined });
      await w.start({ STUB_VERSION: use.version ? FOUND[tool] : undefined });
      const record = await w.ended();
      const label = `${role} ${tool}: ${name}`;
      assert.equal(record.tool_version_source, toolSource, label);
      assert.equal(record.model_source, modelSource, label);
      assert.deepEqual(record.owner_lines, status, label);
      assert.equal(record.tool_version, use.version ? FOUND[tool] : TOOL_VERSIONS[tool], `${label}: tool_version is the string the tool printed`);
      assert.equal(record.model_name, use.model ? owner.name : MODEL_NAME[tool], `${label}: model_name is the owner's name`);
      assert.deepEqual(record.asked, { model: use.model ? owner.id : MODEL_ID[tool], effort: 'high' }, label);
      assert.equal(record.format, 'acoder-dispatch/1', `${label}: the format is unchanged`);
    }
  }
});

// Everything a process is started with, with the folder of the world made neutral so two worlds compare.
async function startedWith(w, envExtra) {
  await w.start(envExtra);
  const record = await w.ended();
  const [call] = w.runs();
  const settingsText = textOf(path.join(w.scratch, `dispatch-settings-${w.tag}.json`));
  const neutral = value => JSON.stringify(value).replaceAll(w.root, '<root>').replace(/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/g, '<session-id>').replace(/[0-9a-f]{64}/g, '<sha256>');
  return {
    args: neutral(call.args), stdin: call.stdin, stdinKind: call.stdinKind, cwd: neutral(call.cwd), env: [...call.env].sort(), settings: settingsText === null ? null : neutral(settingsText),
    record: neutral({ argv: record.argv, cwd: record.cwd, forbid: record.forbid, report_dir: record.report_dir, report_copy: record.report_copy, prompt_source: record.prompt_source, settings: record.settings.map(entry => entry.sha256) }),
    tool: call.name, roleTextHash: record.prompt_source.role_text_sha256,
  };
}
// The model id is the one thing that may differ: the id of the owner's mapping is put back to the built-in id before the two are compared.
const withBuiltInModel = (text, pair, tool) => (text === null ? null : text.replaceAll(OWNER_MODEL[tool].id, MODEL_ID[tool]));

test('19 D6: a process of an owner-named version and an owner-mapped model is started with the same command line, settings, prompt, working directory and environment as a built-in one, apart from the model id', async t => {
  for (const [role, tool] of PAIRS) {
    const builtIn = await startedWith(world(t, { role, tool }), { STUB_VERSION: TOOL_VERSIONS[tool] });
    const owner = OWNER_MODEL[tool];
    const mapped = await startedWith(world(t, { role, tool, model: owner.name, configExtra: [`Dispatch tools: ${tool} ${OWNER_VERSION[tool]}`, `Dispatch models: ${owner.line}`] }), { STUB_VERSION: FOUND[tool] });
    const label = `${role} ${tool}`;
    assert.notEqual(mapped.args, builtIn.args, `${label}: the model id differs`);
    for (const key of ['args', 'settings', 'record']) assert.equal(withBuiltInModel(mapped[key], null, tool), builtIn[key], `${label}: ${key}`);
    for (const key of ['stdin', 'stdinKind', 'cwd', 'tool']) assert.deepEqual(mapped[key], builtIn[key], `${label}: ${key}`);
    assert.deepEqual(mapped.env, builtIn.env, `${label}: the environment names`);
    assert.equal(mapped.roleTextHash, builtIn.roleTextHash, `${label}: the role text`);
    assert.ok(!mapped.env.includes('ACODER_PUSHOVER_TOKEN') && !mapped.env.includes('ACODER_PUSHOVER_USER'), `${label}: the two variables are still removed`);
    if (tool === 'claude') assert.notEqual(mapped.settings, null);
  }
});

test('19 D6: the forbid handling is the same for an owner-mapped pair: the same refusal as a built-in pair, and the same settings denies', async t => {
  for (const [role, tool] of PAIRS.filter(([role]) => role === 'REVIEWER')) {
    const owner = OWNER_MODEL[tool];
    const refusals = [];
    for (const options of [{}, { model: owner.name, configExtra: [`Dispatch tools: ${tool} ${OWNER_VERSION[tool]}`, `Dispatch models: ${owner.line}`] }]) {
      const w = world(t, { role, tool, ...options });
      const before = snapshot(w.mailbox);
      const result = await w.run(['--forbid', '/'], options.model ? { STUB_VERSION: FOUND[tool] } : {});
      assert.deepEqual(snapshot(w.mailbox), before, 'the mailbox is unchanged');
      refusals.push([result.code, result.stdout]);
    }
    assert.deepEqual(refusals[1], refusals[0], `${tool}: the same refusal`);
    assert.equal(refusals[0][0], 3);
    assert.match(refusals[0][1], /^dispatch: refused: (path-not-clean|forbid-[a-z-]+)\n$/);
    const settings = [];
    for (const options of [{}, { model: owner.name, configExtra: [`Dispatch models: ${owner.line}`] }]) {
      const w = world(t, { role, tool, ...options });
      await w.start();
      await w.ended();
      settings.push(tool === 'claude' ? JSON.parse(textOf(path.join(w.scratch, `dispatch-settings-${w.tag}.json`)).replaceAll(w.root, '<root>')) : null);
    }
    assert.deepEqual(settings[1], settings[0], `${tool}: the denies, the sandbox and the allowed writes`);
  }
});

test('19 D8: no record, settings file or output of the new paths quotes an environment variable or its value', async t => {
  for (const [role, tool] of PAIRS) {
    const owner = OWNER_MODEL[tool];
    const w = world(t, { role, tool, model: owner.name, configExtra: [`Dispatch tools: ${tool} ${OWNER_VERSION[tool]}`, `Dispatch models: ${owner.line}`] });
    const started = await w.start({ STUB_VERSION: FOUND[tool] });
    const record = await w.ended();
    const files = [JSON.stringify(record), started.stdout, textOf(path.join(w.scratch, `dispatch-settings-${w.tag}.json`)) ?? ''];
    for (const text of files) for (const word of ['ACODER_PUSHOVER', 'token-value', 'user-value', 'CANARY', 'canary']) assert.ok(!text.includes(word), `${role} ${tool}: ${word}`);
    assert.ok(!(await w.offer(role, { STUB_VERSION: FOUND[tool] }, owner.name)).stdout.includes('ACODER_PUSHOVER'));
  }
});

// ---- 19. Fix round 1 of the bundle (review r3, F1 to F5; D1, D3, D5, D8) ----
// F1: a header with the right words and no colon declines the owner line only when what follows has the shape of an entry; a prose line stays ordinary text.
const GOOD_TOOLS = 'Dispatch tools: claude 2.1.332';
const GOOD_MODELS = `Dispatch models: ${ALPHA}`;
const GOOD_MODELS_PARSED = { models: { 'Alpha 1': { tool: 'claude', id: 'claude-alpha-1' } } };
const TOOLS_HEADERS_DECLINED = ['Dispatch tools claude 4.5.7', '  Dispatch tools claude 4.5.7', 'dispatch TOOLS codex 0.174.0', 'DISPATCH TOOL claude 1.0.0'];
const MODELS_HEADERS_DECLINED = ['Dispatch models Field Alt: claude field-alt', '  Dispatch models Field Alt: codex field-alt', 'dispatch MODELS Field Alt: claude field-alt', 'Dispatch model Field Alt: claude field-alt'];
const PROSE = ['Dispatch tools are described below', 'Dispatch models are described below: see the notes', 'Dispatch tools', 'Dispatch models', 'Dispatch tools and models are chosen by the owner'];

test('19 F1 D3: a header with the right words and no colon declines the line with not-read-form, also when a well-formed line is present, before it or after it', () => {
  for (const row of TOOLS_HEADERS_DECLINED) {
    assert.deepEqual(parseToolsLine([row]), { reason: 'not-read-form' }, `alone: ${JSON.stringify(row)}`);
    assert.deepEqual(parseToolsLine([GOOD_TOOLS, row]), { reason: 'not-read-form' }, `after a good line: ${JSON.stringify(row)}`);
    assert.deepEqual(parseToolsLine([row, GOOD_TOOLS]), { reason: 'not-read-form' }, `before a good line: ${JSON.stringify(row)}`);
  }
  for (const row of MODELS_HEADERS_DECLINED) {
    assert.deepEqual(parseModelsLine([row]), { reason: 'not-read-form' }, `alone: ${JSON.stringify(row)}`);
    assert.deepEqual(parseModelsLine([GOOD_MODELS, row]), { reason: 'not-read-form' }, `after a good line: ${JSON.stringify(row)}`);
    assert.deepEqual(parseModelsLine([row, GOOD_MODELS]), { reason: 'not-read-form' }, `before a good line: ${JSON.stringify(row)}`);
  }
  // The reviewer's proposed test, as given.
  assert.deepEqual(parseToolsLine(['Dispatch tools: claude 4.5.6', 'Dispatch tools claude 4.5.7']), { reason: 'not-read-form' });
  assert.deepEqual(parseModelsLine(['Dispatch models: Field Mapper: claude field-mapper', 'Dispatch models Field Alt: claude field-alt']), { reason: 'not-read-form' });
});

test('19 F1 D3: a prose line that begins with the words stays ordinary text: the well-formed line is still used and no line is declined', () => {
  for (const row of PROSE) {
    assert.deepEqual(parseToolsLine([GOOD_TOOLS, row]), { versions: { claude: '2.1.332' } }, `tools: ${JSON.stringify(row)}`);
    assert.deepEqual(parseToolsLine([row]), { versions: {} }, `tools alone: ${JSON.stringify(row)}`);
    assert.deepEqual(parseModelsLine([GOOD_MODELS, row]), GOOD_MODELS_PARSED, `models: ${JSON.stringify(row)}`);
    assert.deepEqual(parseModelsLine([row]), { models: {} }, `models alone: ${JSON.stringify(row)}`);
  }
  assert.deepEqual(parseModelsLine([GOOD_MODELS, 'Dispatch tools claude 4.5.7']), GOOD_MODELS_PARSED, 'a tools header does not touch the models line');
  assert.deepEqual(parseToolsLine([GOOD_TOOLS, 'Dispatch models Field Alt: claude field-alt']), { versions: { claude: '2.1.332' } }, 'a models header does not touch the tools line');
});

test('19 F1 D3: offer on a real configuration file: a header without a colon keeps the owner version and the owner model from being offered; prose does not', async t => {
  for (const row of TOOLS_HEADERS_DECLINED) {
    const result = await world(t, { configExtra: [GOOD_TOOLS, row] }).offer('BUILDER', { STUB_VERSION: FOUND.claude });
    assert.equal(result.stdout, 'dispatch: manual version-differs: found "2.1.332 (Claude Code)"; add the PROJECT line "Dispatch tools: claude 2.1.332"; the Dispatch tools: line was not used (not-read-form)\n', JSON.stringify(row));
  }
  for (const row of MODELS_HEADERS_DECLINED) {
    const result = await world(t, { configExtra: [GOOD_MODELS, row] }).offer('BUILDER', {}, 'Alpha 1');
    assert.equal(result.stdout, 'dispatch: manual model-not-eligible: "Alpha 1" is not built in; add the PROJECT line "Dispatch models: Alpha 1: <tool> <id>"; the Dispatch models: line was not used (not-read-form)\n', JSON.stringify(row));
  }
  for (const row of PROSE) {
    assert.equal((await world(t, { configExtra: [GOOD_TOOLS, row] }).offer('BUILDER', { STUB_VERSION: FOUND.claude })).stdout,
      'dispatch: ask claude\nsource: tool-version=owner-line model=built-in\n', `tools: ${JSON.stringify(row)}`);
    assert.equal((await world(t, { configExtra: [GOOD_MODELS, row] }).offer('BUILDER', {}, 'Alpha 1')).stdout,
      'dispatch: ask claude\nsource: tool-version=built-in model=owner-line\n', `models: ${JSON.stringify(row)}`);
  }
});

// F2: only one conventional line ending is removed from the text a tool printed; any other leading or trailing character makes the text different.
test('19 F2 D1: offer: text padded with spaces, a tab or a second line ending is not the version; one final line ending (\\n or \\r\\n) is removed, for an owner version and a built-in one', async t => {
  const owner = ['Dispatch tools: claude 2.1.332; codex 0.174.0'];
  for (const found of [` ${FOUND.claude}`, `${FOUND.claude} `, `\t${FOUND.claude}`, `${FOUND.claude}\t`, `${FOUND.claude}\n`, `${FOUND.claude}\r\r`, `\n${FOUND.claude}`, ` ${TOOL_VERSIONS.claude}`, `${TOOL_VERSIONS.claude} `]) {
    assert.match(firstLine(await world(t, { configExtra: owner }).offer('BUILDER', { STUB_VERSION: found })), /^dispatch: manual version-differs: /, JSON.stringify(found));
  }
  for (const found of [` ${FOUND.codex}`, `${FOUND.codex} `, `${TOOL_VERSIONS.codex} `, ` ${TOOL_VERSIONS.codex}`]) {
    assert.match(firstLine(await world(t, { configExtra: owner, role: 'REVIEWER', tool: 'codex' }).offer('REVIEWER', { STUB_VERSION: found })), /^dispatch: manual version-differs: /, JSON.stringify(found));
  }
  // The stub prints the text and one `\n`, so a text that ends in `\r` reaches the helper as `\r\n`.
  assert.equal(firstLine(await world(t, { configExtra: owner }).offer('BUILDER', { STUB_VERSION: `${FOUND.claude}\r` })), 'dispatch: ask claude', 'one \\r\\n is removed');
  assert.equal(firstLine(await world(t, { configExtra: owner }).offer('BUILDER', { STUB_VERSION: FOUND.claude })), 'dispatch: ask claude', 'one \\n is removed');
  assert.equal(firstLine(await world(t).offer('BUILDER', { STUB_VERSION: TOOL_VERSIONS.claude })), 'dispatch: ask claude', 'the built-in text, unpadded');
});

test('19 F2 D1: run: a padded version is refused like any other version, nothing is written and the tool never runs; the unpadded version starts', async t => {
  for (const found of [` ${FOUND.claude}`, `${FOUND.claude} `, ` ${TOOL_VERSIONS.claude}`]) {
    const x = world(t, { configExtra: ['Dispatch tools: claude 2.1.332'] });
    const before = snapshot(x.mailbox);
    const result = await x.run([], { STUB_VERSION: found });
    assert.equal(result.code, 3, JSON.stringify(found));
    assert.match(result.stdout, /^dispatch: refused: version-differs: /, JSON.stringify(found));
    assert.deepEqual(snapshot(x.mailbox), before, 'the mailbox is unchanged');
    assert.equal(x.runs().length, 0, 'the tool never ran');
  }
  const w = world(t, { configExtra: ['Dispatch tools: claude 2.1.332'] });
  await w.start({ STUB_VERSION: `${FOUND.claude}\r` });
  assert.equal((await w.ended()).tool_version, FOUND.claude, 'the record holds the text without its line ending');
});

// F5: the refusal for a version quotes the text a tool printed only when it has exactly the fixed shape of that tool's version text with a valid three-part number.
test('19 F5 D5, D8: offer and run quote the found text only in the fixed shape of the tool\'s version text; every other text is "not shown" with the generic advice', async t => {
  const NOT_SHOWN = tool => `version-differs: found a version that is not shown; add a "Dispatch tools: ${tool} <x.y.z>" line with the exact three-part version`;
  const SHOWN_AS = (tool, found, number) => `version-differs: found "${found}"; add the PROJECT line "Dispatch tools: ${tool} ${number}"`;
  const claude = [['2.1.326 (Claude Code)', '2.1.326'], ['0.0.0 (Claude Code)', '0.0.0'], ['999999.999999.999999 (Claude Code)', '999999.999999.999999']];
  const codex = [['codex-cli 0.175.1', '0.175.1'], ['codex-cli 0.0.0', '0.0.0']];
  const strange = ['error: unknown option', 'permission denied', '2.1 (Claude Code)', '2.1.3.4 (Claude Code)', '02.1.3 (Claude Code)', '1234567.0.0 (Claude Code)', '2.1.326 (Claude Code) x',
    '2.1.326  (Claude Code)', '2.1.326', 'v2.1.326 (Claude Code)', 'codex-cli 0.175.1', 'plainword', '(Claude Code)', ' (Claude Code)', 'x'.repeat(64)];
  const strangeCodex = ['error: unknown option', 'codex-cli 0.175', 'codex-cli 00.175.1', 'codex-cli 0.175.1 x', 'codex-cli  0.175.1', '0.175.1', '2.1.326 (Claude Code)', 'codex-cli', 'codex-cli '];
  const results = async (options, found) => {
    const role = options.role ?? 'BUILDER';
    const x = world(t, options);
    const before = snapshot(x.mailbox);
    const offered = await x.offer(role, { STUB_VERSION: found });
    const refused = await x.run([], { STUB_VERSION: found });
    assert.deepEqual(snapshot(x.mailbox), before, `${JSON.stringify(found)}: the mailbox is unchanged`);
    assert.equal(x.runs().length, 0, `${JSON.stringify(found)}: the tool never ran`);
    return [offered.stdout, refused.stdout];
  };
  for (const [found, number] of claude) assert.deepEqual(await results({}, found), [`dispatch: manual ${SHOWN_AS('claude', found, number)}\n`, `dispatch: refused: ${SHOWN_AS('claude', found, number)}\n`], found);
  for (const [found, number] of codex) {
    const options = { role: 'REVIEWER', tool: 'codex' };
    assert.deepEqual(await results(options, found), [`dispatch: manual ${SHOWN_AS('codex', found, number)}\n`, `dispatch: refused: ${SHOWN_AS('codex', found, number)}\n`], found);
  }
  for (const found of strange) assert.deepEqual(await results({}, found), [`dispatch: manual ${NOT_SHOWN('claude')}\n`, `dispatch: refused: ${NOT_SHOWN('claude')}\n`], JSON.stringify(found));
  for (const found of strangeCodex) {
    assert.deepEqual(await results({ role: 'REVIEWER', tool: 'codex' }, found), [`dispatch: manual ${NOT_SHOWN('codex')}\n`, `dispatch: refused: ${NOT_SHOWN('codex')}\n`], JSON.stringify(found));
  }
  // The text of the other tool, and a declined line: the clause is kept, the value is still judged by its shape.
  assert.equal((await world(t, { configExtra: ['Dispatch tools: claude ^2'] }).offer('BUILDER', { STUB_VERSION: 'oops' })).stdout, `dispatch: manual ${NOT_SHOWN('claude')}; the Dispatch tools: line was not used (bad-version)\n`);
});

test('19 F1 D3: a header whose tool word is only the start of another word, or that lacks the colon of an entry, stays ordinary text', () => {
  for (const row of ['Dispatch tools claudex 1.0.0', 'Dispatch tools codexes are used', 'Dispatch tools are listed in the notes']) {
    assert.deepEqual(parseToolsLine([GOOD_TOOLS, row]), { versions: { claude: '2.1.332' } }, JSON.stringify(row));
  }
  for (const row of ['Dispatch models Field Alt: claudex x', 'Dispatch models are chosen, claude is the default', 'Dispatch models Field Alt claude field-alt', 'Dispatch models Field Alt: claude']) {
    assert.deepEqual(parseModelsLine([GOOD_MODELS, row]), GOOD_MODELS_PARSED, JSON.stringify(row));
  }
});
