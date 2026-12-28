// Tests of the dispatch helper (skills/acoder-orchestrator/scripts/dispatch.mjs). Every run uses a stub executable named `claude` or `codex`
// on a temporary PATH: it records its argument vector, standard input, working directory and the NAMES of its environment variables, and
// answers as the test tells it through STUB_* variables. No real tool, no real model call, no Pushover message. Waiting is by polling for a
// condition with a deadline, never by a fixed sleep.
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync,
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
import { makeTemp } from './test-helpers/test-temp.mjs';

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
const DEFAULT_NUMBER = { claude: '2.1.325', codex: '0.169.0' };
const VERSION_NUMBER = /^(?:0|[1-9][0-9]{0,5})\.(?:0|[1-9][0-9]{0,5})\.(?:0|[1-9][0-9]{0,5})$/;
// The answer `dispatch: ask <tool>` of v0.4.0: its second line is the offered value (E-2).
const ASK = (tool, effort = 'high', number = DEFAULT_NUMBER[tool], id = MODEL_ID[tool]) => `dispatch: ask ${tool}\noffered: ${tool} ${number} ${id} ${effort}\n`;
const TAGS = { BUILDER: 'demo-S4-B-BUILD-r27', REVIEWER: 'demo-S4-R-CODE-r28' };
const BUILDER_TAG = TAGS.BUILDER;

// A world: a temporary mailbox with a stage, a ledger, a repository, a configuration, role texts, stub tools and the ticket.
function world(t, options = {}) {
  const role = options.role ?? 'BUILDER';
  const tool = options.tool ?? 'claude';
  const tag = options.tag ?? TAGS[role];
  const root = makeTemp('acoder-dispatch-');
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
  const ticketText = [`TICKET ${tag}`, `To: ${role}      Mode: ${role === 'BUILDER' ? 'BUILD' : 'CODE'}`,
    `Stage / round: S4 / round 1${options.tier === undefined ? '' : `      Tier: ${options.tier}      Run type: DIRECTED`}`,
    ...(dispatchLine === null ? [] : [dispatchLine]), ...(options.headerExtra ?? []), 'Notify: off', '', 'Body of the ticket.', ''].join('\n');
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
    model: options.model ?? MODEL_NAME[tool], effort: options.effort ?? 'high', forbid: options.forbid ?? forbidDefault, offered: options.offered,
    record: path.join(dirs.stage, `dispatch-${tag}.json`), log: path.join(dirs.stage, `dispatch-${tag}.log`),
    scratch: path.join(dirs.stage, `scratch-${tag}`),
    // The offered value of v0.4.0 (E-1): the world's tool, the number of the version the stub prints, the model id and the effort; a part that cannot be
    // computed takes the world's default, so the value is always well-formed and an earlier refusal is still reached.
    offeredValue(envExtra = {}) {
      if (w.offered !== undefined) return w.offered;
      const text = typeof envExtra.STUB_VERSION === 'string' ? envExtra.STUB_VERSION.replace(/\r$/, '') : undefined;
      const number = text === undefined ? undefined : (tool === 'claude' ? /^(\S+) \(Claude Code\)$/ : /^codex-cli (\S+)$/).exec(text)?.[1];
      let lines = [];
      try { lines = readFileSync(config, 'utf8').split('\n'); } catch { /* no configuration: the default id */ }
      const state = lines.findIndex(line => /^CURRENT STATE(?:[ \t(]|\r?$)/.test(line));
      const mapping = resolveModel(w.model, parseModelsLine(state === -1 ? lines : lines.slice(0, state)).models ?? {});
      const id = mapping !== null && /^[a-z0-9][a-z0-9.-]{0,63}$/.test(mapping.id) ? mapping.id : MODEL_ID[tool];
      return `${tool} ${number !== undefined && VERSION_NUMBER.test(number) ? number : DEFAULT_NUMBER[tool]} ${id} ${/^[a-z]{1,16}$/.test(w.effort) ? w.effort : 'high'}`;
    },
    asked: (envExtra = {}) => ['--basis', 'asked', '--offered', w.offeredValue(envExtra)],
    baseArgs(envExtra = {}) {
      return ['--config', config, '--ticket', ticket, '--tag', tag, '--model', w.model, '--effort', w.effort,
        '--skills-dir', dirs.skills, ...w.forbid.flatMap(p => ['--forbid', p]), ...w.asked(envExtra)];
    },
    run: (extra = [], envExtra = {}) => cli(['run', ...w.baseArgs(envExtra), ...extra], env(envExtra)),
    offer: (role2 = role, envExtra = {}, model = w.model, effort = w.effort) => cli(['offer', '--config', config, '--role', role2, '--model', model, '--effort', effort,
      '--tag', TAGS[role2], '--tier', 'LOW'], env(envExtra)),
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
  assert.deepEqual(OFFER_REASONS, ['no-line', 'declined-line', 'role-manual', 'container-removed', 'model-not-eligible', 'codex-builder', 'tool-not-found',
    'version-differs', 'effort-word', 'config-unreadable']);
});

test('2: offer answers manual with a reason, or ask with the tool; it runs only --version', async t => {
  const b = world(t);
  let result = await b.offer('BUILDER');
  assert.deepEqual([result.code, result.stdout], [0, ASK('claude')]);
  result = await world(t, { configDispatch: 'Notify: off' }).offer('BUILDER');
  assert.deepEqual([result.code, result.stdout], [0, 'dispatch: manual no-line\n']);
  for (const [line, reason] of [['Dispatch: manual', 'role-manual'], ['Dispatch: none', 'role-manual'], ['Dispatch: standing', 'declined-line:unknown-base'],
    ['Dispatch: ask; BUILDER: manual', 'role-manual']]) {
    result = await world(t, { configDispatch: line }).offer('BUILDER');
    assert.deepEqual([result.code, result.stdout], [0, `dispatch: manual ${reason}\n`], line);
  }
  result = await world(t, { configDispatch: 'Dispatch: ask; REVIEWER: manual' }).offer('BUILDER');
  assert.equal(result.stdout, ASK('claude'));
  result = await world(t, { configDispatch: 'Dispatch: ask; REVIEWER: manual', role: 'REVIEWER', tool: 'codex' }).offer('REVIEWER');
  assert.equal(result.stdout, 'dispatch: manual role-manual\n');
  // The line after CURRENT STATE is never read (it says `standing` and would be declined).
  assert.equal((await world(t).offer('BUILDER')).stdout, ASK('claude'));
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
  assert.equal((await world(t).offer('BUILDER', {}, 'Claude Sonnet 5.5', 'xhigh')).stdout, ASK('claude', 'xhigh'));
  assert.equal((await world(t, { without: ['claude'] }).offer('BUILDER')).stdout, 'dispatch: manual tool-not-found\n');
  assert.equal((await world(t).offer('BUILDER', { STUB_VERSION: '2.1.326 (Claude Code)' })).stdout,
    'dispatch: manual version-differs: found "2.1.326 (Claude Code)"; add the PROJECT line "Dispatch tools: claude 2.1.326"\n');
  assert.equal((await world(t, { tool: 'codex', role: 'REVIEWER' }).offer('REVIEWER', { STUB_VERSION: 'codex-cli 0.170.0' })).stdout,
    'dispatch: manual version-differs: found "codex-cli 0.170.0"; add the PROJECT line "Dispatch tools: codex 0.170.0"\n');
  const c = world(t, { configReviewerDispatch: 'Reviewer dispatch: container (Container launcher: x; endpoint; provider)', role: 'REVIEWER', tool: 'codex' });
  assert.equal((await c.offer('REVIEWER')).stdout, 'dispatch: manual container-removed\n');
  assert.equal((await c.offer('BUILDER', {}, 'Claude Sonnet 5.5')).stdout, ASK('claude'), 'a builder is still offered');
  const gone = world(t);
  rmSync(gone.config);
  assert.deepEqual([(await gone.offer('BUILDER')).code, (await gone.offer('BUILDER')).stdout], [0, 'dispatch: manual config-unreadable\n']);
});

test('2: offer for a reviewer names what the tool does not enforce', async t => {
  for (const tool of ['claude', 'codex']) {
    const result = await world(t, { role: 'REVIEWER', tool }).offer('REVIEWER');
    assert.deepEqual([result.code, result.stdout], [0, `${ASK(tool)}not-enforced: ${NOT_ENFORCED?.[tool]}\n`], tool);
  }
  assert.equal((await world(t).offer('BUILDER')).stdout, ASK('claude'), 'a builder gets no not-enforced line');
});

test('2: offer usage errors exit 2 and run nothing', async t => {
  const w = world(t);
  const ticketFlags = ['--tag', TAGS.BUILDER, '--tier', 'LOW'];
  for (const args of [[], ['offer'], ['offer', '--config', w.config], ['offer', '--config', w.config, '--role', 'ORCHESTRATOR', '--model', 'x', '--effort', 'high', ...ticketFlags],
    ['offer', '--config', 'relative.md', '--role', 'BUILDER', '--model', 'Claude Sonnet 5.5', '--effort', 'high', ...ticketFlags],
    ['offer', '--config', w.config, '--config', w.config, '--role', 'BUILDER', '--model', 'Claude Sonnet 5.5', '--effort', 'high', ...ticketFlags],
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
    const result = await cli(['run', '--config', w.config, '--ticket', w.ticket, '--tag', w.tag, '--model', w.model, '--effort', w.effort, ...w.asked(),
      '--skills-dir', w.skills, ...[...base, bad].flatMap(p => ['--forbid', p])], w.env());
    assert.deepEqual([result.code, result.stdout], [3, 'dispatch: refused: path-not-clean\n'], JSON.stringify(bad));
  }
  const relative = await cli(['run', '--config', w.config, '--ticket', w.ticket, '--tag', w.tag, '--model', w.model, '--effort', w.effort, ...w.asked(),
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
  let result = await cli(['run', '--config', w.config, '--ticket', w.ticket, '--tag', 'demo-S4-B-BUILD-r99', '--model', w.model, '--effort', w.effort, ...w.asked(), '--skills-dir', w.skills], w.env());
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
    const result = await cli(['run', '--config', w.config, '--ticket', w.ticket, '--tag', w.tag, '--model', w.model, '--effort', w.effort, ...w.asked(), '--skills-dir', w.skills,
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
    const result = await cli(['run', '--config', w.config, '--ticket', w.ticket, '--tag', w.tag, '--model', w.model, '--effort', w.effort, ...w.asked(), '--skills-dir', w.skills,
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
    const result = await cli(['run', '--config', w.config, '--ticket', w.ticket, '--tag', w.tag, '--model', w.model, '--effort', w.effort, ...w.asked(), '--skills-dir', w.skills,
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
    const result = await cli(['run', '--config', w.config, '--ticket', w.ticket, '--tag', w.tag, '--model', w.model, '--effort', w.effort, ...w.asked(), '--skills-dir', w.skills,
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
    for (const key of ['read_back', 'gate', 'rollout', 'report_copy', 'report_dir', 'settings', 'forbid', 'start_basis', 'offered', 'standing']) assert.ok(key in record, `${label}: ${key}`);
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
    [{ role: 'REVIEWER', configReviewerDispatch: 'Reviewer dispatch: container' }, 'container-removed']]) {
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
    const result = await cli(['run', '--config', w.config, '--ticket', w.ticket, '--tag', w.tag, '--model', w.model, '--effort', w.effort, ...w.asked(), '--skills-dir', w.skills,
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
  assert.equal(offered.stdout, ASK('claude'));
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
    assert.deepEqual([result.code, result.stdout], [3, 'dispatch: refused: container-removed\n'], JSON.stringify(lines));
    assert.equal(w.runs().length, 0);
    assert.equal((await w.offer('REVIEWER')).stdout, 'dispatch: manual container-removed\n', `${JSON.stringify(lines)}: offer says the same`);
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
  const result = await cli(['run', '--config', w.config, '--ticket', w.ticket, '--tag', w.tag, '--model', w.model, '--effort', w.effort, ...w.asked(), '--skills-dir', w.skills,
    '--forbid', w.builderReport, '--forbid', upper], w.env());
  assert.deepEqual([result.code, result.stdout], [3, sameFolder ? 'dispatch: refused: forbid-reaches-checkouts\n' : 'dispatch: refused: path-not-clean\n'], `same folder on this file system: ${sameFolder}`);
  assert.equal(w.runs().length, 0);
  const upperStage = world(t, { role: 'REVIEWER', tool: 'claude' });
  const stageUpper = upperStage.stage.replace('/S4', '/s4');
  const sameStage = existsSync(stageUpper);
  const outcome = await cli(['run', '--config', upperStage.config, '--ticket', upperStage.ticket, '--tag', upperStage.tag, '--model', upperStage.model, '--effort', upperStage.effort, ...upperStage.asked(),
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
  const outcome = await cli(['run', '--config', x.config, '--ticket', x.ticket, '--tag', x.tag, '--model', x.model, '--effort', x.effort, ...x.asked(), '--skills-dir', x.skills,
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
  assert.equal((await refuse(['Dispatch tools: claude ^2.1.332'], '2.1.325 (Claude Code)')).stdout, ASK('claude') + 'dispatch: note Dispatch tools: not used (bad-version)\n');
  assert.equal((await refuse(['Dispatch tools: claude ^2.1.332'], FOUND.claude)).stdout,
    'dispatch: manual version-differs: found "2.1.332 (Claude Code)"; add the PROJECT line "Dispatch tools: claude 2.1.332"; the Dispatch tools: line was not used (bad-version)\n');
  assert.equal((await refuse([' Dispatch tools: claude 2.1.332'], FOUND.claude)).stdout,
    'dispatch: manual version-differs: found "2.1.332 (Claude Code)"; add the PROJECT line "Dispatch tools: claude 2.1.332"; the Dispatch tools: line was not used (not-read-form)\n');
  assert.equal((await refuse(['Dispatch tools: claude 2.1.332', 'Dispatch tools: codex 0.174.0'], FOUND.claude)).stdout,
    'dispatch: manual version-differs: found "2.1.332 (Claude Code)"; add the PROJECT line "Dispatch tools: claude 2.1.332"; the Dispatch tools: line was not used (duplicate-line)\n', 'a second line: said once, in the answer');
  assert.equal((await refuse(['Dispatch tools: claude 2.1.332', 'Dispatch tools: codex 0.174.0'], '2.1.325 (Claude Code)')).stdout,
    ASK('claude') + 'dispatch: note Dispatch tools: not used (duplicate-line)\n', 'a second line: said once, as a note');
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

test('17 D4: with no owner line the answers of offer are the answers of v0.3.1 plus the offered line', async t => {
  assert.equal((await world(t).offer('BUILDER')).stdout, ASK('claude'));
  assert.equal((await world(t, { role: 'REVIEWER', tool: 'codex' }).offer('REVIEWER')).stdout, `${ASK('codex')}not-enforced: ${NOT_ENFORCED.codex}\n`);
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
    ASK('claude', 'high', '2.1.325', 'claude-alpha-1') + 'source: tool-version=built-in model=owner-line\n');
  assert.equal(await answer({ configExtra: [`Dispatch models: ${ALPHA}; ${BETA}`], role: 'REVIEWER', tool: 'codex' }, 'REVIEWER', 'Beta 2'),
    `${ASK('codex', 'high', '0.169.0', 'beta-2')}source: tool-version=built-in model=owner-line\nnot-enforced: ${NOT_ENFORCED.codex}\n`);
  assert.equal(await answer({ configExtra: [`Dispatch models: ${ALPHA}; ${BETA}`], role: 'REVIEWER' }, 'REVIEWER', 'Alpha 1'),
    `${ASK('claude', 'high', '2.1.325', 'claude-alpha-1')}source: tool-version=built-in model=owner-line\nnot-enforced: ${NOT_ENFORCED.claude}\n`);
  assert.equal(await answer({ configExtra: [`Dispatch models: ${BETA}`] }, 'BUILDER', 'Beta 2'), 'dispatch: manual codex-builder\n', 'a codex builder is not offered, also for an owner model');
  assert.equal(await answer({ configExtra: [`Dispatch models: ${ALPHA}`] }, 'BUILDER', 'Claude Sonnet 5.5'), ASK('claude'), 'the built-in model, with an owner line');
  assert.equal(await answer({ configExtra: [`Dispatch models: ${ALPHA}`], role: 'REVIEWER', tool: 'codex' }, 'REVIEWER', 'GPT-6.2 Sol'), `${ASK('codex')}not-enforced: ${NOT_ENFORCED.codex}\n`);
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
  assert.equal(await answer({ configExtra: ['Dispatch models: Alpha 1: claude Claude-X'] }, 'Claude Sonnet 5.5'), ASK('claude') + 'dispatch: note Dispatch models: not used (bad-id)\n');
  assert.equal(await answer({ configExtra: ['Dispatch models: Claude Sonnet 5.5: claude claude-sonnet-5-5'] }, 'Claude Sonnet 5.5'),
    ASK('claude') + 'dispatch: note Dispatch models: not used (built-in-name)\n', 'a built-in name restated is declined');
  assert.equal(await answer({ configExtra: ['Dispatch models: GPT-6.2 Sol: claude gpt-x', 'Dispatch tools: claude ^2'] }, 'Claude Sonnet 5.5'),
    ASK('claude') + 'dispatch: note Dispatch tools: not used (bad-version)\ndispatch: note Dispatch models: not used (built-in-name)\n', 'two lines declined: one note each');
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
  assert.equal(await answer({}, 'BUILDER', 'Claude Sonnet 5.5'), ASK('claude'), 'both built-in: no source line');
  assert.equal(await answer({ configExtra: ['Dispatch tools: claude 2.1.332', `Dispatch models: ${ALPHA}`] }, 'BUILDER', 'Claude Sonnet 5.5'),
    ASK('claude'), 'owner lines present, both values built-in: no source line');
  assert.equal(await answer({ configExtra: ['Dispatch tools: claude 2.1.332'] }, 'BUILDER', 'Claude Sonnet 5.5', FOUND.claude),
    ASK('claude', 'high', '2.1.332') + 'source: tool-version=owner-line model=built-in\n');
  assert.equal(await answer({ configExtra: [`Dispatch models: ${ALPHA}`] }, 'BUILDER', 'Alpha 1'), ASK('claude', 'high', '2.1.325', 'claude-alpha-1') + 'source: tool-version=built-in model=owner-line\n');
  assert.equal(await answer({ configExtra: ['Dispatch tools: claude 2.1.332', `Dispatch models: ${ALPHA}`] }, 'BUILDER', 'Alpha 1', FOUND.claude),
    ASK('claude', 'high', '2.1.332', 'claude-alpha-1') + 'source: tool-version=owner-line model=owner-line\n');
  assert.equal(await answer({ configExtra: ['Dispatch tools: claude 2.1.325'] }, 'BUILDER', 'Claude Sonnet 5.5'), ASK('claude'), 'a restated built-in number is built-in');
  assert.equal(await answer({ configExtra: ['Dispatch tools: codex 0.174.0', `Dispatch models: ${BETA}`], role: 'REVIEWER', tool: 'codex' }, 'REVIEWER', 'Beta 2', FOUND.codex),
    `${ASK('codex', 'high', '0.174.0', 'beta-2')}source: tool-version=owner-line model=owner-line\nnot-enforced: ${NOT_ENFORCED.codex}\n`, 'the source line comes before the not-enforced line');
  assert.equal(await answer({ configExtra: ['Dispatch tools: claude ^1', 'Dispatch models: Alpha 1: claude Bad-Id'] }, 'BUILDER', 'Claude Sonnet 5.5'),
    ASK('claude') + 'dispatch: note Dispatch tools: not used (bad-version)\ndispatch: note Dispatch models: not used (bad-id)\n', 'declined lines are notes, not sources');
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
      ASK('claude', 'high', '2.1.332') + 'source: tool-version=owner-line model=built-in\n', `tools: ${JSON.stringify(row)}`);
    assert.equal((await world(t, { configExtra: [GOOD_MODELS, row] }).offer('BUILDER', {}, 'Alpha 1')).stdout,
      ASK('claude', 'high', '2.1.325', 'claude-alpha-1') + 'source: tool-version=built-in model=owner-line\n', `models: ${JSON.stringify(row)}`);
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

// ---- 20. The standing start (v0.4.0, stage B: the `Dispatch standing:` line, offer, run, the count, the chain and the record; DoD-3, DoD-4) ----
// Every new test begins with a guard on each new export it uses, so on a helper without them it fails at an assertion. A standing start that must start
// is run in this process (`inProcess`) with `temporaryRoots: []`, since every world lies under a temporary folder; the supervisor it starts is the real one.
const helper = helperModule;
const STANDING = 'Dispatch standing: BUILDER LOW, STANDARD; REVIEWER LOW';
const BUILT_OFFERED = { claude: 'claude 2.1.325 claude-sonnet-5-5 high', codex: 'codex 0.169.0 gpt-6.2-sol high' };
const guard = (...names) => { for (const name of names) assert.notEqual(helper[name], undefined, `${name} is exported by the helper`); };
const roleOfTag = tag => (/-B-[A-Z_]+-r[0-9]+$/.test(tag) ? 'BUILDER' : 'REVIEWER');
function standingWorld(t, options = {}) {
  const tool = options.tool ?? 'claude';
  const plan = `Planned model and effort: ${options.model ?? MODEL_NAME[tool]}, effort ${options.effort ?? 'high'}.`;
  return world(t, { tier: 'LOW', dispatchLine: `Dispatch: process ${tool} standing`, configExtra: [STANDING], ...options,
    headerExtra: [...(options.plan === undefined ? [plan] : options.plan === null ? [] : [options.plan]), ...(options.headerExtra ?? [])] });
}
// A further ticket of the world's mailbox, with its pending ledger entry at revision 0 (unless `ledger: false`).
function addTicket(w, tag, spec = {}) {
  const role = roleOfTag(tag);
  const tool = spec.tool ?? (role === 'BUILDER' ? 'claude' : w.tool);
  const file = path.join(spec.folder ?? w.stage, `ticket-${tag}.md`);
  const lines = spec.lines ?? [`TICKET ${tag}`, `To: ${role}      Mode: ${role === 'BUILDER' ? 'BUILD' : 'CODE'}`,
    `Stage / round: S4 / round 2      Tier: ${spec.tier ?? 'LOW'}      Run type: DIRECTED`, spec.dispatchLine ?? `Dispatch: process ${tool} standing`,
    `Planned model and effort: ${MODEL_NAME[tool]}, effort high.`, ...(spec.header ?? []), 'Notify: off', '', 'Body.', ''];
  writeFileSync(file, lines.join(spec.crlf ? '\r\n' : '\n'));
  if (spec.ledger !== false) {
    const book = JSON.parse(readFileSync(w.ledger, 'utf8'));
    book.tickets.push({ tag, role, ticket: file, state: 'pending', revision: 0, report: null, superseded_by: null, reason: 'issued', ...(spec.entry ?? {}) });
    writeFileSync(w.ledger, JSON.stringify(book, null, 1));
  }
  return file;
}
const forbidFor = (w, tag) => (roleOfTag(tag) === 'BUILDER' ? [] : tag === w.tag || w.tool === 'codex' ? w.forbid : [w.other]);
const toolOf = (w, tag) => (roleOfTag(tag) === 'BUILDER' ? 'claude' : w.tool);
// `run` in this process. A call names the ticket by its tag (a ticket of the stage folder) or by its path.
async function inProcess(w, basis = 'standing', call = {}) {
  const tag = call.tag ?? w.tag;
  const ticket = call.ticket ?? (tag === w.tag ? w.ticket : path.join(w.stage, `ticket-${tag}.md`));
  const tool = toolOf(w, tag);
  const args = call.args ?? ['--config', call.config ?? w.config, '--ticket', ticket, '--tag', tag, '--model', call.model ?? (tag === w.tag ? w.model : MODEL_NAME[tool]),
    '--effort', call.effort ?? w.effort, ...(call.forbid ?? forbidFor(w, tag)).flatMap(p => ['--forbid', p]), '--basis', basis,
    '--offered', call.offered ?? (tag === w.tag ? w.offeredValue(call.envExtra) : BUILT_OFFERED[tool]), ...(call.extra ?? [])];
  const result = await helper.run(args, w.env(call.envExtra), { skillsDir: w.skills, temporaryRoots: [], ...(call.options ?? {}) });
  return { code: result?.exitCode, stdout: result?.stdout };
}
async function offerIn(w, flags = {}, options = {}, envExtra = {}) {
  const role = flags.role ?? w.role;
  const args = ['--config', flags.config ?? w.config, '--role', role, '--model', flags.model ?? (role === w.role ? w.model : MODEL_NAME.claude),
    '--effort', flags.effort ?? w.effort, '--tag', flags.tag ?? TAGS[role], '--tier', flags.tier ?? 'LOW', ...(flags.extra ?? [])];
  const result = await helper.offer(args, w.env(envExtra), { skillsDir: w.skills, temporaryRoots: [], ...options });
  return { code: result?.exitCode, stdout: result?.stdout };
}
const recordAt = (folder, tag) => path.join(folder, `dispatch-${tag}.json`);
const endedAt = (folder, tag) => waitFor(() => { try { const r = JSON.parse(readFileSync(recordAt(folder, tag), 'utf8')); return r.state === 'ended' ? r : null; } catch { return null; } },
  `the record of ${tag} to say ended`);
// A standing start that must start: its exact answer is checked and its record is awaited.
async function launch(w, tag, spec = {}, call = {}) {
  if (tag !== w.tag) addTicket(w, tag, spec);
  const result = await inProcess(w, 'standing', { tag, ...call });
  assert.equal(result.code, 0, `${tag}: ${result.stdout}`);
  assert.match(result.stdout, new RegExp(`^dispatch: started ${tag}\\nstanding: start [1-6] of 6 in S4\\n$`), tag);
  return endedAt(path.dirname(call.ticket ?? (tag === w.tag ? w.ticket : path.join(w.stage, 'x'))), tag);
}
// A refusal: the exact line, no byte of the mailbox changed, the tool never run.
async function refusedIn(w, call, reason, label) {
  const before = snapshot(w.mailbox);
  const runs = w.runs().length;
  const result = await inProcess(w, call.basis ?? 'standing', call);
  assert.deepEqual([result.code, result.stdout], [3, `dispatch: refused: ${reason}\n`], label);
  assert.deepEqual(snapshot(w.mailbox), before, `${label}: the mailbox is unchanged`);
  assert.equal(w.runs().length, runs, `${label}: the tool never ran`);
}
// A seeded record carries the tag of its file name unless `content` names another one (F1 of r25).
const seedRecord = (folder, tag, content) => writeFileSync(recordAt(folder, tag), typeof content === 'string' ? content : JSON.stringify({ tag, ...content }));
// The answer of offer, built from the declared inputs only.
function answerText({ first, tool = 'claude', role = 'BUILDER', offered, source = '', standing = '', notes = '' }) {
  if (first.startsWith('dispatch: manual')) return `${first}\n${notes}`;
  return `${first}\noffered: ${offered ?? BUILT_OFFERED[tool]}\n${source}${role === 'REVIEWER' ? `not-enforced: ${NOT_ENFORCED[tool]}\n` : ''}${standing}${notes}`;
}
const builderHeader = (tag, lines) => [`TICKET ${tag}`, 'To: BUILDER      Mode: BUILD', ...lines, 'Notify: off', '', 'Body.', ''].join('\n');

test('20 G-2: the Dispatch standing line: every accepted form', () => {
  guard('parseStandingLine');
  const read = lines => helper.parseStandingLine(lines);
  const grants = (builder, reviewer) => ({ grants: { BUILDER: builder, REVIEWER: reviewer }, present: true });
  const none = { grants: { BUILDER: [], REVIEWER: [] }, present: false };
  assert.deepEqual(read([]), none, 'no line');
  assert.deepEqual(read(['Dispatch: ask', 'Notify: off']), none, 'other lines only');
  assert.deepEqual(read(['Dispatch standing: none']), none);
  assert.deepEqual(read(['Dispatch standing:none']), none);
  assert.deepEqual(read(['Dispatch standing: BUILDER LOW']), grants(['LOW'], []));
  assert.deepEqual(read(['Dispatch standing: BUILDER LOW, STANDARD']), grants(['LOW', 'STANDARD'], []));
  assert.deepEqual(read(['Dispatch standing: BUILDER STANDARD, LOW; REVIEWER LOW']), grants(['LOW', 'STANDARD'], ['LOW']), 'the fixed order LOW, STANDARD');
  assert.deepEqual(read(['Dispatch standing: REVIEWER LOW,STANDARD ;BUILDER  LOW']), grants(['LOW'], ['LOW', 'STANDARD']), 'spaces');
  assert.deepEqual(read(['Dispatch standing: BUILDER LOW\r']), grants(['LOW'], []), 'a carriage return at the end');
  assert.deepEqual(read(['Dispatch standing: BUILDER  LOW , STANDARD']), grants(['LOW', 'STANDARD'], []));
  assert.deepEqual(read(['Dispatch standing: BUILDER LOW ;REVIEWER LOW']), grants(['LOW'], ['LOW']));
});

test('20 G-3: the Dispatch standing line: every declined form, with its reason', () => {
  guard('parseStandingLine');
  const reason = value => helper.parseStandingLine([`Dispatch standing:${value}`]);
  const table = [
    ['', 'empty-value'], ['   ', 'empty-value'],
    [' BUILDER LOW;', 'empty-entry'], [' BUILDER LOW; ; REVIEWER LOW', 'empty-entry'],
    [' BUILDER', 'missing-tiers'], [' BUILDER LOW; none', 'missing-tiers'], [' none; BUILDER LOW', 'missing-tiers'], [' BUILDER:LOW', 'missing-tiers'], [' BUILDER\tLOW', 'missing-tiers'],
    [' builder LOW', 'unknown-role'], [' ORCHESTRATOR LOW', 'unknown-role'], [' BUILDER: LOW', 'unknown-role'], [' all LOW', 'unknown-role'], [' ask LOW', 'unknown-role'],
    [' BUILDER LOW; BUILDER STANDARD', 'duplicate-role'],
    [' BUILDER LOW,', 'empty-tier'], [' BUILDER LOW,,STANDARD', 'empty-tier'],
    [' BUILDER HIGH', 'high-tier'], [' BUILDER LOW, HIGH', 'high-tier'],
    [' BUILDER low', 'unknown-tier'], [' BUILDER all', 'unknown-tier'], [' BUILDER LOW STANDARD', 'unknown-tier'], [' BUILDER LOW and STANDARD', 'unknown-tier'], [' BUILDER yes', 'unknown-tier'],
    [' BUILDER LOW, LOW', 'duplicate-tier'],
    // The order: the first check that fails gives the reason.
    [' BUILDER HIGH; BUILDER LOW', 'high-tier'], [' x LOW,', 'unknown-role'], [' BUILDER x,', 'unknown-tier'], [' BUILDER LOW, LOW, HIGH', 'duplicate-tier'],
  ];
  for (const [value, expected] of table) assert.deepEqual(reason(value), { reason: expected }, JSON.stringify(value));
  for (const line of [' Dispatch standing: BUILDER LOW', 'dispatch standing: none', 'Dispatch standing : none', 'Dispatch  standing: none', 'Dispatch standing BUILDER LOW']) {
    assert.deepEqual(helper.parseStandingLine([line]), { reason: 'not-read-form' }, JSON.stringify(line));
  }
  assert.deepEqual(helper.parseStandingLine(['Dispatch standing: BUILDER LOW', 'Dispatch standing: REVIEWER LOW']), { reason: 'duplicate-line' });
  assert.deepEqual(helper.parseStandingLine(['Dispatch standing: BUILDER LOW', ' Dispatch standing: BUILDER LOW']), { reason: 'not-read-form' }, 'a near form beside a good line');
});

test('20 G-1: only a first-column line above CURRENT STATE is read; a near form declines; prose does not; Dispatch: standing stays unknown-base', async t => {
  guard('parseStandingLine');
  assert.deepEqual(helper.parseStandingLine(['Dispatch standing is described below']), { grants: { BUILDER: [], REVIEWER: [] }, present: false }, 'prose');
  assert.deepEqual(parseDispatchLine(['Dispatch: standing']), { reason: 'unknown-base' });
  const answer = async options => (await offerIn(world(t, options))).stdout;
  assert.equal(await answer({ configExtra: [STANDING] }), answerText({ first: 'dispatch: standing claude', standing: 'standing: start 1 of 6 in S4\n' }), 'above the state line');
  assert.equal(await answer({ afterState: [STANDING] }), ASK('claude'), 'below the state line: not read');
  assert.equal(await answer({ afterState: [STANDING, 'CURRENT STATE (second)'] }), ASK('claude'), 'below the first state line and above a second one: the first one cuts');
  assert.equal(await answer({ configExtra: [STANDING, 'Dispatch standing is described below'] }),
    answerText({ first: 'dispatch: standing claude', standing: 'standing: start 1 of 6 in S4\n' }), 'prose beside the line');
  assert.equal(await answer({ configExtra: [STANDING, ' Dispatch standing: BUILDER LOW'] }),
    answerText({ first: 'dispatch: ask claude', standing: 'standing: no line-declined\n', notes: 'dispatch: note Dispatch standing: not used (not-read-form)\n' }), 'a near form');
  assert.equal(await answer({ configDispatch: 'Dispatch: standing' }), 'dispatch: manual declined-line:unknown-base\n', 'Dispatch: standing is a Dispatch: line, declined there');
});

test('20 G-4: offer: every row of the combination table, for BUILDER and REVIEWER and for LOW, STANDARD and HIGH', async t => {
  const LISTED = { BUILDER: 'Dispatch standing: BUILDER LOW; REVIEWER LOW', REVIEWER: 'Dispatch standing: BUILDER LOW; REVIEWER LOW' };
  const OTHER = { BUILDER: 'Dispatch standing: REVIEWER LOW', REVIEWER: 'Dispatch standing: BUILDER LOW' };
  for (const role of ['BUILDER', 'REVIEWER']) {
    for (const tier of ['LOW', 'STANDARD', 'HIGH']) {
      const ask = (standing, notes = '') => answerText({ first: 'dispatch: ask claude', role, standing, notes });
      const noEffect = reason => `dispatch: note Dispatch standing: no effect for ${role} (${reason})\n`;
      const rows = [
        [{ configDispatch: 'Notify: off', configExtra: [STANDING] }, answerText({ first: 'dispatch: manual no-line', notes: noEffect('no-line') })],
        [{ configDispatch: 'Dispatch: manual', configExtra: [STANDING] }, answerText({ first: 'dispatch: manual role-manual', notes: noEffect('role-manual') })],
        [{ configDispatch: 'Dispatch: none', configExtra: [STANDING] }, answerText({ first: 'dispatch: manual role-manual', notes: noEffect('role-manual') })],
        [{ configDispatch: `Dispatch: ask; ${role}: manual`, configExtra: [STANDING] }, answerText({ first: 'dispatch: manual role-manual', notes: noEffect('role-manual') })],
        [{ configDispatch: 'Dispatch: standing', configExtra: [STANDING] },
          answerText({ first: 'dispatch: manual declined-line:unknown-base', notes: noEffect('declined-line:unknown-base') })],
        [{ configExtra: [] }, ask('')],
        [{ configExtra: ['Dispatch standing: none'] }, ask('')],
        [{ configExtra: ['Dispatch standing: BUILDER HIGH'] }, ask('standing: no line-declined\n', 'dispatch: note Dispatch standing: not used (high-tier)\n')],
        [{ configExtra: [OTHER[role]] }, ask('standing: no role-not-listed\n')],
        [{ configExtra: [LISTED[role]] }, tier === 'LOW' ? answerText({ first: 'dispatch: standing claude', role, standing: 'standing: start 1 of 6 in S4\n' })
          : ask(`standing: no ${tier === 'HIGH' ? 'tier-high' : 'tier-not-listed'}\n`)],
        [{ configExtra: [STANDING] }, tier === 'HIGH' ? ask('standing: no tier-high\n')
          : role === 'BUILDER' || tier === 'LOW' ? answerText({ first: 'dispatch: standing claude', role, standing: 'standing: start 1 of 6 in S4\n' }) : ask('standing: no tier-not-listed\n')],
      ];
      for (const [options, expected] of rows) {
        const result = await offerIn(world(t, { role, ...options }), { tier });
        assert.deepEqual([result.code, result.stdout], [0, expected], `${role} ${tier} ${JSON.stringify(options)}`);
      }
    }
  }
  const container = world(t, { role: 'REVIEWER', configExtra: [STANDING], configReviewerDispatch: 'Reviewer dispatch: container' });
  assert.equal((await offerIn(container)).stdout, 'dispatch: manual container-removed\ndispatch: note Dispatch standing: no effect for REVIEWER (container-removed)\n');
  assert.equal((await offerIn(world(t, { configExtra: [STANDING] }), { model: 'GPT-6.2 Sol' })).stdout, 'dispatch: manual codex-builder\n', 'a codex builder stays manual');
});

test('20 K-5: offer: the exact answer for standing and for ask: the offered line is second, the standing line is after source and not-enforced, no standing line without a Dispatch standing line; a manual answer has no offered line and no standing line', async t => {
  const owner = ['Dispatch models: Alpha 1: claude claude-alpha-1', 'Dispatch tools: claude ^2'];
  const w = world(t, { role: 'REVIEWER', model: 'Alpha 1', configExtra: [STANDING, ...owner] });
  assert.equal((await offerIn(w)).stdout, answerText({ first: 'dispatch: standing claude', role: 'REVIEWER', offered: 'claude 2.1.325 claude-alpha-1 high',
    source: 'source: tool-version=built-in model=owner-line\n', standing: 'standing: start 1 of 6 in S4\n', notes: 'dispatch: note Dispatch tools: not used (bad-version)\n' }));
  const asked = world(t, { role: 'REVIEWER', model: 'Alpha 1', configExtra: owner });
  assert.equal((await offerIn(asked)).stdout, answerText({ first: 'dispatch: ask claude', role: 'REVIEWER', offered: 'claude 2.1.325 claude-alpha-1 high',
    source: 'source: tool-version=built-in model=owner-line\n', notes: 'dispatch: note Dispatch tools: not used (bad-version)\n' }), 'no standing line without the line');
  assert.equal((await offerIn(world(t, { configExtra: ['Dispatch standing: REVIEWER LOW'] }))).stdout, answerText({ first: 'dispatch: ask claude', standing: 'standing: no role-not-listed\n' }));
  const manual = (await offerIn(world(t, { configExtra: [STANDING], without: ['claude'] }))).stdout;
  assert.equal(manual, 'dispatch: manual tool-not-found\n', 'a manual answer: one line, no offered line, no standing line');
  assert.equal((await w.offer('REVIEWER')).stdout.split('\n')[1], 'offered: claude 2.1.325 claude-alpha-1 high', 'through the command line: the offered line is second');
});

test('20 K-6: offer: a declined standing line is noted in every answer; an entry for a manual role is noted', async t => {
  const declined = ['Dispatch standing: BUILDER all'];
  const note = 'dispatch: note Dispatch standing: not used (unknown-tier)\n';
  const answer = async (options, flags = {}, envExtra = {}) => (await offerIn(world(t, options), flags, {}, envExtra)).stdout;
  assert.equal(await answer({ configExtra: declined }), answerText({ first: 'dispatch: ask claude', standing: 'standing: no line-declined\n', notes: note }));
  assert.equal(await answer({ configExtra: declined, configDispatch: 'Notify: off' }), `dispatch: manual no-line\n${note}`);
  assert.equal(await answer({ configExtra: declined, configDispatch: 'Dispatch: manual' }), `dispatch: manual role-manual\n${note}`);
  assert.equal(await answer({ configExtra: declined, without: ['claude'] }), `dispatch: manual tool-not-found\n${note}`);
  assert.equal(await answer({ configExtra: declined }, { model: 'Nope' }),
    `dispatch: manual model-not-eligible: "Nope" is not built in; add the PROJECT line "Dispatch models: Nope: <tool> <id>"\n${note}`);
  assert.equal(await answer({ configExtra: declined }, {}, { STUB_VERSION: '2.1.326 (Claude Code)' }),
    `dispatch: manual version-differs: found "2.1.326 (Claude Code)"; add the PROJECT line "Dispatch tools: claude 2.1.326"\n${note}`);
  assert.equal(await answer({ configExtra: [STANDING], configDispatch: 'Dispatch: manual' }), 'dispatch: manual role-manual\ndispatch: note Dispatch standing: no effect for BUILDER (role-manual)\n');
  assert.equal(await answer({ configExtra: ['Dispatch standing: REVIEWER LOW'], configDispatch: 'Dispatch: manual' }), 'dispatch: manual role-manual\n', 'no entry for the role: no note');
  assert.equal(await answer({ configExtra: [STANDING], configDispatch: 'Dispatch: ask' }, { model: 'Nope' }),
    'dispatch: manual model-not-eligible: "Nope" is not built in; add the PROJECT line "Dispatch models: Nope: <tool> <id>"\n', 'a manual answer of another reason: no note');
});

test('20: usage. offer: a missing --tag or --tier, a tag of the other role, a fourth tier, two of the three ticket flags, a ticket flag with --role BUILDER, a named tag of another stage, of another project part, with the builder letter, with a character outside TAG_CHARACTERS, or equal to --tag. run: a missing --basis or --offered, a third basis word, --basis twice, an offered value with two spaces, with a four-part version or with five tokens', async t => {
  const w = standingWorld(t, { role: 'REVIEWER' });
  const before = snapshot(w.mailbox);
  const base = ['offer', '--config', w.config, '--role', 'REVIEWER', '--model', w.model, '--effort', 'high'];
  const R = 'demo-S4-R-CODE-r40';
  const offers = [[...base, '--tier', 'LOW'], [...base, '--tag', w.tag], [...base, '--tag', TAGS.BUILDER, '--tier', 'LOW'], [...base, '--tag', w.tag, '--tier', 'MEDIUM'],
    [...base, '--tag', w.tag, '--tier', 'LOW', '--fallback-of', R, '--retry-of', R],
    ['offer', '--config', w.config, '--role', 'BUILDER', '--model', w.model, '--effort', 'high', '--tag', TAGS.BUILDER, '--tier', 'LOW', '--fallback-of', R],
    ...['demo-S5-R-CODE-r40', 'other-S4-R-CODE-r40', 'demo-S4-B-BUILD-r40', 'demo-S4-R-CODE-r40!', w.tag].map(named => [...base, '--tag', w.tag, '--tier', 'LOW', '--follow-up-of', named])];
  const good = ['run', '--config', w.config, '--ticket', w.ticket, '--tag', w.tag, '--model', w.model, '--effort', 'high', ...w.forbid.flatMap(p => ['--forbid', p])];
  const offered = w.offeredValue();
  const runs = [[...good, '--offered', offered], [...good, '--basis', 'standing'], [...good, '--basis', 'always', '--offered', offered],
    [...good, '--basis', 'standing', '--basis', 'asked', '--offered', offered], [...good, '--basis', 'asked', '--offered', offered, '--offered', offered],
    [...good, '--basis', 'asked', '--offered', offered.replace(' ', '  ')], [...good, '--basis', 'asked', '--offered', offered.replace('2.1.325', '2.1.325.1')],
    [...good, '--basis', 'asked', '--offered', `${offered} extra`]];
  for (const args of [...offers, ...runs]) {
    const result = await cli(args, w.env());
    assert.equal(result.code, 2, JSON.stringify(args));
    assert.ok(result.stdout.startsWith('usage: dispatch.mjs offer --config <path> --role BUILDER|REVIEWER --model "<name>" --effort <word> --tag <tag> --tier LOW|STANDARD|HIGH'), JSON.stringify(args));
  }
  assert.equal(w.calls().length, 0, 'nothing ran, not even --version');
  assert.deepEqual(snapshot(w.mailbox), before);
});

test('20 AB-1: the offered value is the tool, the three-part number, the model id and the effort, for a built-in pair and an owner-named pair', async t => {
  for (const [role, tool] of PAIRS) {
    const owner = OWNER_MODEL[tool];
    const builtIn = await world(t, { role, tool }).offer(role);
    assert.equal(builtIn.stdout.split('\n')[1], `offered: ${BUILT_OFFERED[tool]}`, `${role} ${tool}: built in`);
    const named = await world(t, { role, tool, model: owner.name, configExtra: [`Dispatch tools: ${tool} ${OWNER_VERSION[tool]}`, `Dispatch models: ${owner.line}`] })
      .offer(role, { STUB_VERSION: FOUND[tool] });
    assert.equal(named.stdout.split('\n')[1], `offered: ${tool} ${OWNER_VERSION[tool]} ${owner.id} high`, `${role} ${tool}: owner-named`);
    const standing = await offerIn(standingWorld(t, { role, tool }));
    assert.equal(standing.stdout.split('\n')[1], `offered: ${BUILT_OFFERED[tool]}`, `${role} ${tool}: a standing answer`);
  }
});

test('20 AB-3: run refuses offer-changed when the version, the model id, the effort or the tool of --offered differs, for asked and for standing; no byte of the mailbox changes and the tool never runs', async t => {
  const cases = [
    ['the version', { configExtra: ['Dispatch tools: claude 2.1.332'] }, w => w.offeredValue(), { STUB_VERSION: FOUND.claude }, () => {}],
    ['the model id', { model: 'Alpha 1', configExtra: ['Dispatch models: Alpha 1: claude claude-alpha-1'] }, w => w.offeredValue(), {},
      w => writeFileSync(w.config, readFileSync(w.config, 'utf8').replace('claude claude-alpha-1', 'claude claude-alpha-2'))],
    ['the effort', {}, w => w.offeredValue().replace(/ high$/, ' low'), {}, () => {}],
    ['the tool', {}, w => w.offeredValue().replace(/^claude /, 'codex '), {}, () => {}],
  ];
  for (const [label, options, value, envExtra, change] of cases) {
    const asked = world(t, options);
    asked.offered = value(asked);
    change(asked);
    const before = snapshot(asked.mailbox);
    const result = await asked.run([], envExtra);
    assert.deepEqual([result.code, result.stdout], [3, 'dispatch: refused: offer-changed\n'], `asked: ${label}`);
    assert.deepEqual(snapshot(asked.mailbox), before, `asked: ${label}`);
    assert.equal(asked.runs().length, 0);
    const standing = standingWorld(t, { ...options, configExtra: [STANDING, ...(options.configExtra ?? [])] });
    const offered = value(standing);
    change(standing);
    await refusedIn(standing, { offered, envExtra }, 'offer-changed', `standing: ${label}`);
  }
  for (const [role, tool] of PAIRS) {
    const asked = world(t, { role, tool });
    asked.offered = (await asked.offer(role)).stdout.split('\n')[1].slice('offered: '.length);
    await asked.start();
    await asked.ended();
    const standing = standingWorld(t, { role, tool });
    const offered = (await offerIn(standing)).stdout.split('\n')[1].slice('offered: '.length);
    const result = await inProcess(standing, 'standing', { offered });
    assert.deepEqual([result.code, result.stdout], [0, `dispatch: started ${standing.tag}\nstanding: start 1 of 6 in S4\n`], `${role} ${tool}: the offered value starts`);
    await standing.ended();
  }
});

test('20 AB-3: the order round offer-changed, for each basis', async t => {
  const other = 'claude 2.1.399 claude-sonnet-5-5 high';
  // Asked, through the command line.
  let w = world(t);
  w.offered = other;
  assert.match((await w.run([], { STUB_VERSION: '2.1.326 (Claude Code)' })).stdout, /^dispatch: refused: version-differs: /, 'a version that differs comes first');
  w = world(t, { model: 'Claude Sonnet 5' });
  w.offered = other;
  assert.match((await w.run()).stdout, /^dispatch: refused: model-not-eligible: /, 'an unknown model comes first');
  w = world(t);
  w.offered = other;
  rmSync(path.join(w.skills, 'acoder-builder'), { recursive: true });
  assert.equal((await w.run()).stdout, 'dispatch: refused: offer-changed\n', 'offer-changed before role-text-missing');
  w = world(t);
  rmSync(path.join(w.skills, 'acoder-builder'), { recursive: true });
  assert.equal((await w.run()).stdout, 'dispatch: refused: role-text-missing\n');
  // Standing, in this process, with one temporary root that holds none of the paths.
  const roots = w2 => ({ temporaryRoots: [path.join(w2.root, 'elsewhere')] });
  w = standingWorld(t);
  await refusedIn(w, { offered: other, envExtra: { STUB_VERSION: '2.1.326 (Claude Code)' }, options: roots(w) },
    'version-differs: found "2.1.326 (Claude Code)"; add the PROJECT line "Dispatch tools: claude 2.1.326"', 'standing: version');
  w = standingWorld(t, { model: 'Claude Sonnet 5' });
  await refusedIn(w, { offered: other, options: roots(w) }, 'model-not-eligible: "Claude Sonnet 5" is not built in; add the PROJECT line "Dispatch models: Claude Sonnet 5: <tool> <id>"', 'standing: model');
  w = standingWorld(t);
  rmSync(path.join(w.skills, 'acoder-builder'), { recursive: true });
  await refusedIn(w, { offered: other, options: roots(w) }, 'offer-changed', 'standing: offer-changed before role-text-missing');
  w = standingWorld(t);
  rmSync(path.join(w.skills, 'acoder-builder'), { recursive: true });
  await refusedIn(w, { options: roots(w) }, 'role-text-missing', 'standing: a role text missing from a folder outside the roots is not control-temporary');
});

test('20 R-1, R-2: the header: process <tool> standing starts a standing run; --basis standing with the asked header is basis-mismatch; --basis asked with the standing header starts; two spaces, another word, a second Dispatch line are no-dispatch-line', async t => {
  let w = standingWorld(t);
  assert.deepEqual(Object.values(await inProcess(w)), [0, `dispatch: started ${w.tag}\nstanding: start 1 of 6 in S4\n`]);
  await w.ended();
  w = standingWorld(t, { dispatchLine: 'Dispatch: process claude' });
  await refusedIn(w, {}, 'basis-mismatch', 'the asked header');
  w = standingWorld(t);
  const asked = await w.run();
  assert.deepEqual([asked.code, asked.stdout], [0, `dispatch: started ${w.tag}\n`], 'asked with the standing header');
  assert.equal((await w.ended()).start_basis, 'asked');
  for (const dispatchLine of ['Dispatch: process claude  standing', 'Dispatch: process claude always', 'Dispatch: process claude standing x', 'Dispatch: process standing']) {
    await refusedIn(standingWorld(t, { dispatchLine }), {}, 'no-dispatch-line', dispatchLine);
  }
  await refusedIn(standingWorld(t, { headerExtra: ['Dispatch: process claude standing'] }), {}, 'no-dispatch-line', 'a second Dispatch line');
});

test('20 R-3: a standing run is refused, byte for byte unchanged, for: a declined line, no line, a role not listed, a tier not listed, HIGH, no tier in the header, two tiers in the header, two provider lines, a provider line that is no tag, --skills-dir, a stage folder of another name', async t => {
  await refusedIn(standingWorld(t, { configExtra: ['Dispatch standing: BUILDER HIGH'] }), {}, 'standing-refused: line-declined', 'a declined line');
  await refusedIn(standingWorld(t, { configExtra: [] }), {}, 'standing-refused: no-standing-line', 'no line');
  await refusedIn(standingWorld(t, { configExtra: ['Dispatch standing: none'] }), {}, 'standing-refused: no-standing-line', 'none');
  await refusedIn(standingWorld(t, { configExtra: ['Dispatch standing: REVIEWER LOW'] }), {}, 'standing-refused: role-not-listed', 'a role not listed');
  await refusedIn(standingWorld(t, { tier: 'STANDARD', configExtra: ['Dispatch standing: BUILDER LOW'] }), {}, 'standing-refused: tier-not-listed', 'a tier not listed');
  await refusedIn(standingWorld(t, { tier: 'HIGH' }), {}, 'standing-refused: tier-high', 'HIGH');
  // tier-unreadable.
  const b = standingWorld(t);
  const DISPATCH = 'Dispatch: process claude standing';
  const PLAN = `Planned model and effort: ${b.model}, effort high.`;
  for (const [label, lines] of [
    ['no Stage / round line', [DISPATCH, PLAN, 'Tier: LOW']],
    ['two Stage / round lines', ['Stage / round: S4 / r1      Tier: LOW      Run type: DIRECTED', 'Stage / round: S4 / r2', DISPATCH, PLAN]],
    ['Tier: high beside Tier: LOW', ['Stage / round: S4 / r1      Tier: LOW      Run type: DIRECTED', 'Notes: Tier: high', DISPATCH, PLAN]],
    ['Tier :HIGH in another header line', ['Stage / round: S4 / r1      Tier: LOW      Run type: DIRECTED', 'Previous Tier :HIGH', DISPATCH, PLAN]],
    ['the value LOW or STANDARD', ['Stage / round: S4 / r1      Tier: LOW or STANDARD      Run type: DIRECTED', DISPATCH, PLAN]],
    ['no Tier:', ['Stage / round: S4 / r1      Run type: DIRECTED', DISPATCH, PLAN]],
    ['an empty value', ['Stage / round: S4 / r1      Tier:      Run type: DIRECTED', DISPATCH, PLAN]],
    ['a tier in other letters', ['Stage / round: S4 / r1      Tier: low      Run type: DIRECTED', DISPATCH, PLAN]],
    ['the word tier in lower case', ['Stage / round: S4 / r1      tier: LOW      Run type: DIRECTED', DISPATCH, PLAN]],
    ['the word tier in capitals', ['Stage / round: S4 / r1      TIER: LOW      Run type: DIRECTED', DISPATCH, PLAN]],
  ]) {
    writeFileSync(b.ticket, builderHeader(b.tag, lines));
    await refusedIn(b, {}, 'standing-refused: tier-unreadable', label);
  }
  // header-lines.
  await refusedIn(standingWorld(t, { headerExtra: ['Fallback of: demo-S4-R-CODE-r1'] }), {}, 'standing-refused: header-lines', 'a provider line on a BUILDER ticket');
  for (const [label, extra] of [['another stage', ['Fallback of: demo-S5-R-CODE-r1']], ['another project part', ['Follow-up of: other-S4-R-CODE-r1']],
    ['the builder letter', ['Retry of: demo-S4-B-BUILD-r1']], ['the ticket\'s own tag', [`Fallback of: ${TAGS.REVIEWER}`]], ['a text with a space', ['Fallback of: demo-S4-R-CODE-r1 x']],
    ['two provider lines', ['Fallback of: demo-S4-R-CODE-r1', 'Follow-up of: demo-S4-R-CODE-r2']]]) {
    await refusedIn(standingWorld(t, { role: 'REVIEWER', headerExtra: extra }), {}, 'standing-refused: header-lines', label);
  }
  // plan-mismatch, and the delimiters the reader takes (F7 of r23): the writer's full stop, a space, the end of the line.
  for (const [label, plan] of [['no planned line', null], ['another model name', 'Planned model and effort: Claude Sonnet 4, effort high.'],
    ['another effort', 'Planned model and effort: Claude Sonnet 5.5, effort low.'], ['a name that only begins with the model name', 'Planned model and effort: Claude Sonnet 5.5-mini, effort high.'],
    ['an effort that only begins with the word', 'Planned model and effort: Claude Sonnet 5.5, effort highx.'], ['a comma after the effort', 'Planned model and effort: Claude Sonnet 5.5, effort high, later']]) {
    await refusedIn(standingWorld(t, { plan }), {}, 'standing-refused: plan-mismatch', label);
  }
  await refusedIn(standingWorld(t, { headerExtra: ['Planned model and effort: Claude Sonnet 5.5, effort high.'] }), {}, 'standing-refused: plan-mismatch', 'two planned lines');
  for (const plan of ['Planned model and effort: Claude Sonnet 5.5, effort high', 'Planned model and effort: Claude Sonnet 5.5, effort high (from the model plan)',
    'Planned model and effort:   Claude Sonnet 5.5, effort high.']) {
    const ok = standingWorld(t, { plan });
    assert.equal((await inProcess(ok)).stdout, `dispatch: started ${ok.tag}\nstanding: start 1 of 6 in S4\n`, plan);
    await ok.ended();
  }
  await refusedIn(standingWorld(t), { extra: ['--skills-dir', b.skills] }, 'standing-refused: skills-dir-flag', '--skills-dir');
  // stage-mismatch.
  const s = standingWorld(t);
  const elsewhere = addTicket(s, 'demo-S4-B-BUILD-r60', { folder: s.other, ledger: false });
  await refusedIn(s, { tag: 'demo-S4-B-BUILD-r60', ticket: elsewhere }, 'standing-refused: stage-mismatch', 'a stage folder of another name');
  const otherLetters = addTicket(s, 'demo-s4-B-BUILD-r62', { ledger: false });
  await refusedIn(s, { tag: 'demo-s4-B-BUILD-r62', ticket: otherLetters }, 'standing-refused: stage-mismatch', 'the stage of the tag in other letters than the folder');
  mkdirSync(path.join(s.mailbox, 'Checkouts'), { recursive: true });
  for (const [folder, tag] of [[s.orchestrator, 'demo-orchestrator-B-BUILD-r1'], [s.checkouts, 'demo-checkouts-B-BUILD-r1'], [path.join(s.mailbox, 'Checkouts'), 'demo-Checkouts-B-BUILD-r1']]) {
    const ticket = addTicket(s, tag, { folder, ledger: false });
    await refusedIn(s, { tag, ticket }, 'standing-refused: stage-mismatch', `${path.basename(folder)} ${tag}`);
  }
});

test('20 R-3: the order of the standing reasons', async t => {
  const noTier = { tier: undefined };
  const providerOnBuilder = ['Fallback of: demo-S4-R-CODE-r1'];
  const inS3 = w => ({ tag: 'demo-S4-B-BUILD-r61', ticket: addTicket(w, 'demo-S4-B-BUILD-r61', { folder: w.other, ledger: false }) });
  const configLink = w => { const link = path.join(w.root, 'config-link.md'); symlinkSync(w.config, link); return link; };
  const configInRepository = w => { const copy = path.join(w.repo, 'project-config.md'); writeFileSync(copy, readFileSync(w.config)); return copy; };
  const skillsInStage = w => { const dir = path.join(w.other, 'skills'); mkdirSync(path.join(dir, 'acoder-builder', 'references'), { recursive: true }); writeFileSync(path.join(dir, 'acoder-builder', 'references', 'role.md'), 'ROLE\n'); return dir; };
  const pairs = [
    ['S1 with S4', { ...noTier, configExtra: ['Dispatch standing: BUILDER HIGH'] }, () => ({}), 'line-declined'],
    ['S2 with S4', { ...noTier, configExtra: [] }, () => ({}), 'no-standing-line'],
    ['S3 with S4', { ...noTier, configExtra: ['Dispatch standing: REVIEWER LOW'] }, () => ({}), 'role-not-listed'],
    ['S4 with S7', { ...noTier, headerExtra: providerOnBuilder }, () => ({}), 'tier-unreadable'],
    ['S5 with S6', { tier: 'HIGH', configExtra: ['Dispatch standing: BUILDER LOW'] }, () => ({}), 'tier-high'],
    ['S5 with S7', { tier: 'HIGH', headerExtra: providerOnBuilder }, () => ({}), 'tier-high'],
    ['S6 with S7', { tier: 'STANDARD', configExtra: ['Dispatch standing: BUILDER LOW'], headerExtra: providerOnBuilder }, () => ({}), 'tier-not-listed'],
    ['S7 with S7a', { plan: null, headerExtra: providerOnBuilder }, () => ({}), 'header-lines'],
    ['S7a with S9', { plan: null }, w => ({ extra: ['--skills-dir', w.skills] }), 'plan-mismatch'],
    ['S9 with S10', {}, w => ({ ...inS3(w), extra: ['--skills-dir', w.skills] }), 'skills-dir-flag'],
    ['S10 with S11', {}, w => ({ ...inS3(w), config: configLink(w) }), 'stage-mismatch'],
    ['S11 with S12', {}, w => ({ config: configLink(w), options: { temporaryRoots: [w.root] } }), 'control-not-clean'],
    ['S12 with control-in-repository', {}, w => ({ config: configInRepository(w), options: { temporaryRoots: [w.mailbox] } }), 'control-temporary'],
    ['control-in-repository with control-in-stage', {}, w => ({ config: configInRepository(w), options: { skillsDir: skillsInStage(w) } }), 'control-in-repository'],
  ];
  for (const [label, options, call, reason] of pairs) {
    const w = standingWorld(t, options);
    await refusedIn(w, call(w), `standing-refused: ${reason}`, label);
  }
  // Across the steps of run.
  await refusedIn(standingWorld(t, { dispatchLine: 'Dispatch: process claude', configExtra: ['Dispatch standing: BUILDER HIGH'] }), {}, 'basis-mismatch', '5a before 5b');
  await refusedIn(standingWorld(t, { configExtra: ['Dispatch standing: REVIEWER LOW'], plan: 'Planned model and effort: Claude Sonnet 5, effort high.' }), { model: 'Claude Sonnet 5' },
    'standing-refused: role-not-listed', '5b before 6');
  const unnamed = ['Fallback of: demo-S4-R-CODE-r90'];
  await refusedIn(standingWorld(t, { role: 'REVIEWER', headerExtra: unnamed, ledgerState: 'active' }), {}, 'not-pending', '7 before 11');
  let w = standingWorld(t, { role: 'REVIEWER', headerExtra: unnamed });
  rmSync(path.join(w.skills, 'acoder-reviewer'), { recursive: true });
  await refusedIn(w, {}, 'role-text-missing', '10 before 11');
  w = standingWorld(t, { role: 'REVIEWER', headerExtra: unnamed });
  await refusedIn(w, { offered: 'claude 2.1.325 claude-sonnet-5-5 low' }, 'offer-changed', '9 before 11: S15');
  w = standingWorld(t, { role: 'REVIEWER' });
  for (let i = 1; i <= 6; i += 1) await launch(w, `demo-S4-B-BUILD-r${i}`);
  await refusedIn(w, { offered: 'claude 2.1.325 claude-sonnet-5-5 low' }, 'offer-changed', '9 before 11: a full count');
  await refusedIn(w, {}, 'standing-refused: cap-reached', 'the full count itself');
  // offer, in this process.
  const offerAnswer = async (options, flags = {}, offerOptions = {}) => (await offerIn(world(t, { configExtra: [STANDING], ...options }), flags, offerOptions)).stdout;
  assert.equal(await offerAnswer({ configDispatch: 'Dispatch: ask; BUILDER: manual' }), 'dispatch: manual role-manual\ndispatch: note Dispatch standing: no effect for BUILDER (role-manual)\n');
  assert.equal(await offerAnswer({ role: 'REVIEWER', configReviewerDispatch: 'Reviewer dispatch: container' }),
    'dispatch: manual container-removed\ndispatch: note Dispatch standing: no effect for REVIEWER (container-removed)\n');
  assert.equal(await offerAnswer({ configExtra: ['Dispatch standing: REVIEWER LOW'] }, { tier: 'HIGH' }), answerText({ first: 'dispatch: ask claude', standing: 'standing: no role-not-listed\n' }), 'S3 before S5');
  const linked = world(t, { configExtra: ['Dispatch standing: BUILDER LOW'] });
  renameSync(linked.orchestrator, `${linked.orchestrator}-real`);
  symlinkSync(`${linked.orchestrator}-real`, linked.orchestrator);
  assert.equal((await offerIn(linked, { tier: 'STANDARD' })).stdout, answerText({ first: 'dispatch: ask claude', standing: 'standing: no tier-not-listed\n' }), 'S6 before S11');
  const inside = world(t, { role: 'REVIEWER', configExtra: [STANDING] });
  assert.equal((await offerIn(inside, { config: configInRepository(inside), extra: ['--fallback-of', 'demo-S4-R-CODE-r90'] })).stdout,
    answerText({ first: 'dispatch: ask claude', role: 'REVIEWER', standing: 'standing: no control-in-repository\n' }), 'S13 before S15');
});

test('20 G-4 and step 7: a standing run is refused config-not-ask when Dispatch gives the role manual, and container-removed for a container reviewer, before any standing reason; a ledger entry at revision 1, a ledger with two entries of the tag (the first pending), and a pending entry of the other role, is not-pending for both bases', async t => {
  await refusedIn(standingWorld(t, { configDispatch: 'Dispatch: manual' }), {}, 'config-not-ask', 'manual');
  await refusedIn(standingWorld(t, { configDispatch: 'Dispatch: manual', configExtra: ['Dispatch standing: BUILDER HIGH'], tier: 'HIGH' }), {}, 'config-not-ask', 'manual, with a declined line');
  await refusedIn(standingWorld(t, { role: 'REVIEWER', configReviewerDispatch: 'Reviewer dispatch: container', tier: 'HIGH' }), {}, 'container-removed', 'container');
  const ledgers = [
    ['revision 1', w => { const book = JSON.parse(readFileSync(w.ledger, 'utf8')); book.tickets[0].revision = 1; writeFileSync(w.ledger, JSON.stringify(book)); }],
    ['two entries of the tag', w => { const book = JSON.parse(readFileSync(w.ledger, 'utf8')); book.tickets.push({ ...book.tickets[0], state: 'superseded' }); writeFileSync(w.ledger, JSON.stringify(book)); }],
    ['an entry of the other role', w => { const book = JSON.parse(readFileSync(w.ledger, 'utf8')); book.tickets[0].role = 'REVIEWER'; writeFileSync(w.ledger, JSON.stringify(book)); }],
    ['a revision that is a text', w => { const book = JSON.parse(readFileSync(w.ledger, 'utf8')); book.tickets[0].revision = '0'; writeFileSync(w.ledger, JSON.stringify(book)); }],
  ];
  for (const [label, change] of ledgers) {
    const standing = standingWorld(t);
    change(standing);
    await refusedIn(standing, {}, 'not-pending', `standing: ${label}`);
    const asked = world(t);
    change(asked);
    const before = snapshot(asked.mailbox);
    assert.deepEqual(Object.values(await asked.run()).slice(0, 2), [3, 'dispatch: refused: not-pending\n'], `asked: ${label}`);
    assert.deepEqual(snapshot(asked.mailbox), before);
    assert.equal(asked.runs().length, 0);
  }
  const one = standingWorld(t);
  assert.equal((await inProcess(one)).stdout, `dispatch: started ${one.tag}\nstanding: start 1 of 6 in S4\n`, 'one pending entry at revision 0 starts');
  await one.ended();
});

test('20 CF-1: through the command line a standing run in a world under the temporary folder is refused control-temporary and offer answers ask with standing: no control-temporary; an asked run in the same world starts', async t => {
  const w = standingWorld(t);
  // The source of the refusal: the world lies under the TMPDIR that each call passes (7.1 of the stage B sheet).
  const tmpdir = os.tmpdir();
  assert.ok(w.root.startsWith(realpathSync(tmpdir)), 'the world lies under the TMPDIR given to the child');
  const before = snapshot(w.mailbox);
  const args = ['run', '--config', w.config, '--ticket', w.ticket, '--tag', w.tag, '--model', w.model, '--effort', w.effort, '--basis', 'standing', '--offered', w.offeredValue()];
  const refused = await cli(args, w.env({ TMPDIR: tmpdir }));
  assert.deepEqual([refused.code, refused.stdout], [3, 'dispatch: refused: standing-refused: control-temporary\n']);
  assert.deepEqual(snapshot(w.mailbox), before);
  assert.equal(w.runs().length, 0);
  assert.equal((await w.offer('BUILDER', { TMPDIR: tmpdir })).stdout, `${ASK('claude')}standing: no control-temporary\n`);
  const asked = await w.run([], { TMPDIR: tmpdir });
  assert.deepEqual([asked.code, asked.stdout], [0, `dispatch: started ${w.tag}\n`]);
  await w.ended();
});

test('20 CF-1: each of the five paths under an injected temporary root is control-temporary: the mailbox, the configuration file and the repository as given; the helper\'s own file and the role text file as given and through a link whose target is under the root', async t => {
  const temporary = (w, roots, extra = {}) => refusedIn(w, { options: { temporaryRoots: roots }, ...extra }, 'standing-refused: control-temporary', JSON.stringify(roots));
  let w = standingWorld(t);
  await temporary(w, [w.mailbox]);
  await temporary(w, [w.cfg]);
  await temporary(w, [path.dirname(HELPER)]);
  const helperLink = path.join(w.root, 'helper-folder-link');
  symlinkSync(path.dirname(HELPER), helperLink);
  await temporary(w, [helperLink], {});
  await temporary(w, [w.skills]);
  // The role text through a link: the skills folder given is a link whose target lies under the root.
  const real = path.join(w.root, 'real-skills');
  cpSkills(w.skills, real);
  const link = path.join(w.root, 'skills-link');
  symlinkSync(real, link);
  await temporary(w, [real], { options: { temporaryRoots: [real], skillsDir: link } });
  // The repository: the mailbox, the configuration and the skills lie outside the root, only the repository under it; for a claude builder and a codex reviewer.
  for (const options of [{}, { role: 'REVIEWER', tool: 'codex' }]) {
    w = standingWorld(t, options);
    await temporary(w, [w.repo]);
    assert.equal((await offerIn(w, {}, { temporaryRoots: [w.repo] })).stdout,
      answerText({ first: `dispatch: ask ${w.tool}`, role: w.role, tool: w.tool, standing: 'standing: no control-temporary\n' }), `${w.role} ${w.tool}: offer`);
    const asked = await w.run();
    assert.deepEqual([asked.code, asked.stdout], [0, `dispatch: started ${w.tag}\n`], `${w.role} ${w.tool}: an asked run starts`);
    await w.ended();
  }
  // A link in the configuration path or in the mailbox path never reaches CF-1.
  w = standingWorld(t);
  const cfgLink = path.join(w.root, 'cfg-link');
  symlinkSync(w.cfg, cfgLink);
  for (const roots of [[], [w.cfg]]) {
    await refusedIn(w, { config: path.join(cfgLink, 'project-config.md'), options: { temporaryRoots: roots } }, 'standing-refused: control-not-clean', `config through a link ${roots}`);
  }
  const mailboxLink = path.join(w.root, 'mailbox-link');
  symlinkSync(w.mailbox, mailboxLink);
  for (const roots of [[], [w.mailbox]]) {
    await refusedIn(w, { ticket: path.join(mailboxLink, 'S4', `ticket-${w.tag}.md`), options: { temporaryRoots: roots } }, 'path-not-clean', `mailbox through a link ${roots}`);
  }
  // TMPDIR alone, with no other root.
  w = standingWorld(t);
  await refusedIn(w, { envExtra: { TMPDIR: w.cfg } }, 'standing-refused: control-temporary', 'TMPDIR holds the configuration');
  assert.equal((await inProcess(w, 'standing', { envExtra: { TMPDIR: w.home } })).stdout, `dispatch: started ${w.tag}\nstanding: start 1 of 6 in S4\n`, 'TMPDIR elsewhere');
  await w.ended();
});
function cpSkills(from, to) {
  for (const name of ['acoder-builder', 'acoder-reviewer']) {
    mkdirSync(path.join(to, name, 'references'), { recursive: true });
    writeFileSync(path.join(to, name, 'references', 'role.md'), readFileSync(path.join(from, name, 'references', 'role.md')));
  }
}

test('20 CF-2, CF-3: a configuration inside the repository, a repository inside the mailbox, a configuration inside a stage folder are refused; a configuration directly in the mailbox folder or in orchestrator starts; a skills folder that is a link into the repository is control-in-repository, and one that is a link into a stage folder is control-in-stage', async t => {
  const copyConfig = (w, folder, change = text => text) => { const file = path.join(folder, 'project-config.md'); writeFileSync(file, change(readFileSync(w.config, 'utf8'))); return file; };
  let w = standingWorld(t);
  await refusedIn(w, { config: copyConfig(w, w.repo) }, 'standing-refused: control-in-repository', 'a configuration inside the repository');
  const inner = path.join(w.mailbox, 'repo');
  mkdirSync(inner);
  await refusedIn(w, { config: copyConfig(w, w.cfg, text => text.replace(`Repository: ${w.repo}`, `Repository: ${inner}`)) }, 'standing-refused: control-in-repository',
    'a repository inside the mailbox');
  w = standingWorld(t);
  await refusedIn(w, { config: copyConfig(w, w.other) }, 'standing-refused: control-in-stage', 'a configuration inside a stage folder');
  for (const folder of ['mailbox', 'orchestrator']) {
    w = standingWorld(t);
    const config = copyConfig(w, w[folder]);
    assert.equal((await inProcess(w, 'standing', { config })).stdout, `dispatch: started ${w.tag}\nstanding: start 1 of 6 in S4\n`, `a configuration directly in ${folder}`);
    await w.ended();
  }
  for (const [where, reason] of [['repo', 'control-in-repository'], ['other', 'control-in-stage']]) {
    w = standingWorld(t);
    cpSkills(w.skills, path.join(w[where], 'skills'));
    const link = path.join(w.root, 'skills-link');
    symlinkSync(path.join(w[where], 'skills'), link);
    await refusedIn(w, { options: { skillsDir: link } }, `standing-refused: ${reason}`, `a skills folder that is a link into ${where}`);
  }
});

test('20 S11: a configuration that is a link, or reached through a link, is control-not-clean; so is an orchestrator folder that is a link to a stage folder, and a ledger that is a link, for offer and for run', async t => {
  const notClean = async (w, call, label) => {
    await refusedIn(w, call, 'standing-refused: control-not-clean', `run: ${label}`);
    assert.equal((await offerIn(w, { config: call.config })).stdout, answerText({ first: 'dispatch: ask claude', standing: 'standing: no control-not-clean\n' }), `offer: ${label}`);
  };
  let w = standingWorld(t);
  const fileLink = path.join(w.root, 'config-link.md');
  symlinkSync(w.config, fileLink);
  await notClean(w, { config: fileLink }, 'a configuration that is a link');
  const folderLink = path.join(w.root, 'cfg-link');
  symlinkSync(w.cfg, folderLink);
  await notClean(w, { config: path.join(folderLink, 'project-config.md') }, 'a configuration reached through a link');
  w = standingWorld(t);
  writeFileSync(path.join(w.other, 'tickets.json'), readFileSync(w.ledger));
  rmSync(w.orchestrator, { recursive: true });
  symlinkSync(w.other, w.orchestrator);
  await notClean(w, {}, 'an orchestrator folder that is a link to a stage folder');
  w = standingWorld(t);
  renameSync(w.ledger, path.join(w.root, 'ledger.json'));
  symlinkSync(path.join(w.root, 'ledger.json'), w.ledger);
  await notClean(w, {}, 'a ledger that is a link');
  // F14 of r23: a configuration that is no file is unreadable first; a missing orchestrator folder passes in offer only; any other kind of entry does not.
  w = standingWorld(t);
  const folder = path.join(w.root, 'config-folder.md');
  mkdirSync(folder);
  assert.equal((await offerIn(w, { config: folder })).stdout, 'dispatch: manual config-unreadable\n');
  await refusedIn(w, { config: folder }, 'config-unreadable', 'a configuration that is a folder');
  w = standingWorld(t);
  rmSync(w.orchestrator, { recursive: true });
  assert.equal((await offerIn(w)).stdout, answerText({ first: 'dispatch: standing claude', standing: 'standing: start 1 of 6 in S4\n' }), 'offer: no orchestrator folder yet');
  await refusedIn(w, {}, 'standing-refused: control-not-clean', 'run: no orchestrator folder');
  writeFileSync(w.orchestrator, 'a file\n');
  assert.equal((await offerIn(w)).stdout, answerText({ first: 'dispatch: ask claude', standing: 'standing: no control-not-clean\n' }), 'offer: an orchestrator that is a file');
  w = standingWorld(t);
  rmSync(w.ledger);
  assert.equal((await offerIn(w)).stdout, answerText({ first: 'dispatch: standing claude', standing: 'standing: start 1 of 6 in S4\n' }), 'offer: no ledger yet');
  mkdirSync(w.ledger);
  assert.equal((await offerIn(w)).stdout, answerText({ first: 'dispatch: ask claude', standing: 'standing: no control-not-clean\n' }), 'offer: a ledger that is a folder');
});

test('20 CF-1: the command-line entry passes no options to offer and run, and the default roots hold the eight entries', async t => {
  guard('TEMPORARY_ROOTS');
  const source = readFileSync(HELPER, 'utf8');
  const entry = source.slice(source.indexOf('// ---- Command-line entry'));
  assert.match(entry, /await handler\(rest, env\)/);
  assert.doesNotMatch(entry, /temporaryRoots|skillsDir/);
  assert.deepEqual(helper.TEMPORARY_ROOTS, ['/tmp', '/private/tmp', '/var/tmp', '/private/var/tmp', '/var/folders', '/private/var/folders', '/dev/shm', os.tmpdir()]);
  // The default in behavior: no temporaryRoots and no TMPDIR, a world under os.tmpdir(), the eighth entry.
  const w = standingWorld(t);
  const env = w.env();
  assert.equal(env.TMPDIR, undefined);
  const before = snapshot(w.mailbox);
  const run = await helper.run(['--config', w.config, '--ticket', w.ticket, '--tag', w.tag, '--model', w.model, '--effort', w.effort, '--basis', 'standing', '--offered', w.offeredValue()],
    env, { skillsDir: w.skills });
  assert.deepEqual([run?.exitCode, run?.stdout], [3, 'dispatch: refused: standing-refused: control-temporary\n']);
  const offered = await helper.offer(['--config', w.config, '--role', 'BUILDER', '--model', w.model, '--effort', w.effort, '--tag', w.tag, '--tier', 'LOW'], env, { skillsDir: w.skills });
  assert.equal(offered?.stdout, `${ASK('claude')}standing: no control-temporary\n`);
  assert.deepEqual(snapshot(w.mailbox), before);
});

test('20 decision 4: six standing runs of one stage start with n 1 to 6; the seventh is cap-reached and offer says ask; a run in another stage starts with n 1; asked starts are not counted', async t => {
  guard('STANDING_CAP', 'sameStage');
  assert.equal(helper.STANDING_CAP, 6);
  assert.equal(helper.sameStage('s4', 'S4'), true, 'two names equal in lower case are one stage, on every platform');
  assert.equal(helper.sameStage('S4', 'S5'), false);
  let w = standingWorld(t);
  await w.start();
  await w.ended();
  for (let n = 1; n <= 6; n += 1) {
    const tag = `demo-S4-B-BUILD-r${n}`;
    addTicket(w, tag);
    const result = await inProcess(w, 'standing', { tag });
    assert.deepEqual([result.code, result.stdout], [0, `dispatch: started ${tag}\nstanding: start ${n} of 6 in S4\n`], tag);
    await endedAt(w.stage, tag);
  }
  addTicket(w, 'demo-S4-B-BUILD-r7');
  await refusedIn(w, { tag: 'demo-S4-B-BUILD-r7' }, 'standing-refused: cap-reached', 'the seventh');
  assert.equal((await offerIn(w)).stdout, answerText({ first: 'dispatch: ask claude', standing: 'standing: no cap-reached\n' }));
  const s5 = path.join(w.mailbox, 'S5');
  mkdirSync(s5);
  const ticket = addTicket(w, 'demo-S5-B-BUILD-r1', { folder: s5 });
  assert.equal((await inProcess(w, 'standing', { tag: 'demo-S5-B-BUILD-r1', ticket })).stdout, 'dispatch: started demo-S5-B-BUILD-r1\nstanding: start 1 of 6 in S5\n');
  await endedAt(s5, 'demo-S5-B-BUILD-r1');
  assert.equal((await offerIn(w, { tag: 'demo-S7-B-BUILD-r1' })).stdout, answerText({ first: 'dispatch: standing claude', standing: 'standing: start 1 of 6 in S7\n' }), 'a stage with no folder');
  // The fixed rule of K-4, each from a stage with five standing records.
  w = standingWorld(t);
  for (let n = 1; n <= 5; n += 1) await launch(w, `demo-S4-B-BUILD-r${n}`);
  addTicket(w, 'demo-S4-B-BUILD-r6');
  for (const [label, make] of [['a record that is not JSON', file => writeFileSync(file, '{not json')], ['a record of v0.3.1', file => writeFileSync(file, JSON.stringify({ format: 'acoder-dispatch/1', state: 'ended', exit_code: 0 }))],
    ['another start_basis', file => writeFileSync(file, JSON.stringify({ start_basis: 'Standing' }))], ['a folder', file => mkdirSync(file)]]) {
    const file = recordAt(w.stage, 'demo-S4-R-CODE-r70');
    make(file);
    await refusedIn(w, { tag: 'demo-S4-B-BUILD-r6' }, 'standing-refused: cap-reached', label);
    rmSync(file, { recursive: true });
  }
  const failed = await inProcess(w, 'standing', { tag: 'demo-S4-B-BUILD-r6', options: { spawnSupervisor: () => { throw Object.assign(new Error('x'), { code: 'EAGAIN' }); } } });
  assert.deepEqual([failed.code, failed.stdout], [3, 'dispatch: refused: could-not-start-supervisor\n']);
  addTicket(w, 'demo-S4-B-BUILD-r7');
  await refusedIn(w, { tag: 'demo-S4-B-BUILD-r7' }, 'standing-refused: cap-reached', 'a standing record of could-not-start-supervisor counts');
  w = standingWorld(t);
  for (let n = 1; n <= 5; n += 1) await launch(w, `demo-S4-B-BUILD-r${n}`);
  addTicket(w, 'demo-S4-B-BUILD-r6', { dispatchLine: 'Dispatch: process claude' });
  assert.equal((await inProcess(w, 'asked', { tag: 'demo-S4-B-BUILD-r6' })).stdout, 'dispatch: started demo-S4-B-BUILD-r6\n', 'an asked start answers one line');
  assert.equal((await endedAt(w.stage, 'demo-S4-B-BUILD-r6')).start_basis, 'asked');
  addTicket(w, 'demo-S4-B-BUILD-r7');
  assert.equal((await inProcess(w, 'standing', { tag: 'demo-S4-B-BUILD-r7' })).stdout, 'dispatch: started demo-S4-B-BUILD-r7\nstanding: start 6 of 6 in S4\n', 'a record that says asked does not count');
  await endedAt(w.stage, 'demo-S4-B-BUILD-r7');
  // Six records in a folder s4: the same stage as S4. Where the file system holds S4 and s4 as one folder, the six lie in S4 under tags that spell s4.
  w = standingWorld(t);
  const lower = path.join(w.mailbox, 's4');
  const oneFolder = existsSync(lower);
  if (!oneFolder) mkdirSync(lower);
  for (let n = 1; n <= 6; n += 1) seedRecord(oneFolder ? w.stage : lower, `demo-s4-B-BUILD-r${n}`, { start_basis: 'standing', state: 'ended', exit_code: 0, signal: null });
  await refusedIn(w, {}, 'standing-refused: cap-reached', `six records in s4 (one folder here: ${oneFolder})`);
  // A listing that fails gives the cap (F8 of r23).
  if (process.getuid?.() !== 0) {
    for (const folder of ['stage', 'mailbox']) {
      w = standingWorld(t);
      chmodSync(w[folder], 0o300);
      try {
        await refusedIn(w, {}, 'standing-refused: cap-reached', `a ${folder} folder that cannot be listed`);
        assert.equal((await offerIn(w)).stdout, answerText({ first: 'dispatch: ask claude', standing: 'standing: no cap-reached\n' }), `offer: a ${folder} folder that cannot be listed`);
      } finally { chmodSync(w[folder], 0o755); }
    }
  }
});

const R = n => `demo-S4-R-CODE-r${n}`;
const linkTo = (line, n) => [`${line} ${R(n)}`];

test('20 decision 3: a Fallback of, a Follow-up of and a Retry of ticket each start as a standing run when the named ticket is a launched standing start with the required link, and each is original-not-standing when the named tag has no record or an asked record; the same six for offer with its three flags; no answer and no refusal holds the id retry', async t => {
  guard('STANDING_REASONS');
  assert.ok(!helper.STANDING_REASONS.some(id => id.includes('retry')), 'no reason id says retry');
  // The chain: a first ticket, its fallback, a follow-up of the fallback, the retry of the follow-up; two builder starts fill the count so the retry is the 6th.
  let w = standingWorld(t, { role: 'REVIEWER' });
  await launch(w, w.tag);
  const offerFor = (flag, named, tag = R(40)) => offerIn(w, { tag, extra: [flag, named] }).then(result => result.stdout);
  const standingAnswer = n => answerText({ first: 'dispatch: standing claude', role: 'REVIEWER', standing: `standing: start ${n} of 6 in S4\n` });
  assert.equal(await offerFor('--fallback-of', w.tag), standingAnswer(2));
  await launch(w, 'demo-S4-B-BUILD-r50');
  let record = await launch(w, R(29), { header: linkTo('Fallback of:', 28) });
  assert.equal(record.standing?.n, 3);
  assert.equal(await offerFor('--follow-up-of', R(29)), standingAnswer(4));
  assert.equal((await launch(w, R(30), { header: linkTo('Follow-up of:', 29) })).standing?.n, 4);
  await launch(w, 'demo-S4-B-BUILD-r51');
  assert.equal(await offerFor('--retry-of', R(30)), standingAnswer(6));
  addTicket(w, R(31), { header: linkTo('Retry of:', 30) });
  assert.equal((await inProcess(w, 'standing', { tag: R(31) })).stdout, `dispatch: started ${R(31)}\nstanding: start 6 of 6 in S4\n`, 'with five counted records the retry is n 6');
  await endedAt(w.stage, R(31));
  addTicket(w, R(32), { header: linkTo('Retry of:', 30) });
  await refusedIn(w, { tag: R(32) }, 'standing-refused: cap-reached', 'the same cap: with six it is cap-reached');
  assert.equal(await offerFor('--retry-of', R(30)), answerText({ first: 'dispatch: ask claude', role: 'REVIEWER', standing: 'standing: no cap-reached\n' }));
  // original-not-standing: no record, an asked record (each named ticket with the link its successor requires).
  w = standingWorld(t, { role: 'REVIEWER' });
  addTicket(w, R(61), { dispatchLine: 'Dispatch: process claude' });
  addTicket(w, R(62), { dispatchLine: 'Dispatch: process claude', header: linkTo('Fallback of:', 61) });
  addTicket(w, R(63), { dispatchLine: 'Dispatch: process claude', header: linkTo('Follow-up of:', 62) });
  for (const n of [61, 62, 63]) {
    assert.equal((await inProcess(w, 'asked', { tag: R(n) })).stdout, `dispatch: started ${R(n)}\n`);
    await endedAt(w.stage, R(n));
  }
  const notStanding = answerText({ first: 'dispatch: ask claude', role: 'REVIEWER', standing: 'standing: no original-not-standing\n' });
  let next = 70;
  for (const [line, flag, asked] of [['Fallback of:', '--fallback-of', 61], ['Follow-up of:', '--follow-up-of', 62], ['Retry of:', '--retry-of', 63]]) {
    for (const named of [90, asked]) {
      addTicket(w, R(next), { header: linkTo(line, named) });
      await refusedIn(w, { tag: R(next) }, 'standing-refused: original-not-standing', `${line} ${R(named)}`);
      assert.equal(await offerIn(w, { tag: R(next), extra: [flag, R(named)] }).then(result => result.stdout), notStanding, `offer ${flag} ${R(named)}`);
      next += 1;
    }
  }
  addTicket(w, R(80), { tier: 'STANDARD', header: linkTo('Retry of:', 63) });
  await refusedIn(w, { tag: R(80) }, 'standing-refused: tier-not-listed', 'a STANDARD retry under a line that lists REVIEWER LOW: the same tiers');
  // original-not-standing for a standing record that never ran, a standing run refused before its record and then asked, a record of v0.3.1, a record that is not JSON,
  // three records whose fields do not agree (F6 of r23) and a record that is a link (F15 of r23). Each named ticket is a first ticket, so only S15 can refuse.
  w = standingWorld(t, { role: 'REVIEWER' });
  addTicket(w, R(64));
  const failed = await inProcess(w, 'standing', { tag: R(64), options: { spawnSupervisor: () => { throw Object.assign(new Error('x'), { code: 'EAGAIN' }); } } });
  assert.equal(failed.stdout, 'dispatch: refused: could-not-start-supervisor\n');
  addTicket(w, R(65));
  assert.equal((await inProcess(w, 'standing', { tag: R(65), offered: 'claude 2.1.325 claude-sonnet-5-5 low' })).stdout, 'dispatch: refused: offer-changed\n');
  assert.equal((await inProcess(w, 'asked', { tag: R(65) })).stdout, `dispatch: started ${R(65)}\n`);
  await endedAt(w.stage, R(65));
  for (const [n, content] of [[66, { format: 'acoder-dispatch/1', state: 'ended', exit_code: 0, signal: null }], [67, '{not json'],
    [68, { start_basis: 'standing', state: 'running', exit_code: 0, signal: null }], [69, { start_basis: 'standing', state: 'ended', exit_code: 0, signal: 'SIGTERM' }],
    [76, { start_basis: 'standing', state: 'ended', exit_code: '0', signal: null }]]) {
    addTicket(w, R(n));
    seedRecord(w.stage, R(n), content);
  }
  addTicket(w, R(77));
  symlinkSync(recordAt(w.stage, R(65)), recordAt(w.stage, R(77)));
  next = 81;
  for (const named of [64, 65, 66, 67, 68, 69, 76, 77]) {
    addTicket(w, R(next), { header: linkTo('Fallback of:', named) });
    await refusedIn(w, { tag: R(next) }, 'standing-refused: original-not-standing', `the fallback of ${R(named)}`);
    next += 1;
  }
  // A standing start that a signal ended ran: its fallback starts (F6 of r23).
  w = standingWorld(t, { role: 'REVIEWER' });
  const go = path.join(w.root, 'never');
  assert.equal((await inProcess(w, 'standing', { envExtra: { STUB_GO: go, STUB_STARTED: path.join(w.root, 'started') } })).code, 0);
  const running = await waitFor(() => { try { const r = w.readRecord(); return r.state === 'running' ? r : null; } catch { return null; } }, 'running');
  process.kill(running.supervisor_pid, 'SIGTERM');
  assert.deepEqual([(await w.ended()).exit_code, w.readRecord().signal], [null, 'SIGTERM']);
  assert.equal((await launch(w, R(29), { header: linkTo('Fallback of:', 28) })).standing?.n, 2, 'the fallback of a start that a signal ended');
});

test('20 DoD-4: the record of a standing start and of an asked start: start_basis, offered and standing, every field typed and exact (n, cap 6, the stage of the tag, the tier of the header); standing is null for asked; the three fields are unchanged in the ended record', async t => {
  for (const [label, envExtra] of [['exit 0 with a marker', w => ({ STUB_WRITE: JSON.stringify(w.reports(w.stage)) })], ['a non-zero exit', () => ({ STUB_EXIT: '5' })]]) {
    for (const tier of ['LOW', 'STANDARD']) {
      const w = standingWorld(t, { tier });
      const go = path.join(w.root, 'go');
      assert.equal((await inProcess(w, 'standing', { envExtra: { ...envExtra(w), STUB_GO: go } })).code, 0);
      const first = w.readRecord();
      const fields = { start_basis: 'standing', offered: 'claude 2.1.325 claude-sonnet-5-5 high', standing: { n: 1, cap: 6, stage: 'S4', tier } };
      assert.deepEqual({ start_basis: first.start_basis, offered: first.offered, standing: first.standing }, fields, `${label} ${tier}: at the start`);
      assert.ok(Number.isInteger(first.standing?.n) && typeof first.offered === 'string', 'typed');
      assert.deepEqual(Object.keys(first).slice(Object.keys(first).indexOf('owner_lines') + 1, Object.keys(first).indexOf('owner_lines') + 4), ['start_basis', 'offered', 'standing'], 'after owner_lines');
      writeFileSync(go, 'go');
      const ended = await w.ended();
      assert.deepEqual({ start_basis: ended.start_basis, offered: ended.offered, standing: ended.standing }, fields, `${label} ${tier}: in the ended record`);
      assert.equal(ended.end_marker_found, label === 'exit 0 with a marker');
    }
    const asked = world(t);
    await asked.start(envExtra(asked));
    const record = await asked.ended();
    assert.deepEqual({ start_basis: record.start_basis, offered: record.offered, standing: record.standing }, { start_basis: 'asked', offered: 'claude 2.1.325 claude-sonnet-5-5 high', standing: null }, `${label}: asked`);
    // An asked start of a ticket whose header has the standing form: the basis is the one of --basis, never the header's.
    const askedStanding = standingWorld(t);
    await askedStanding.start(envExtra(askedStanding));
    const kept = await askedStanding.ended();
    assert.deepEqual({ start_basis: kept.start_basis, offered: kept.offered, standing: kept.standing }, { start_basis: 'asked', offered: 'claude 2.1.325 claude-sonnet-5-5 high', standing: null },
      `${label}: asked with the standing header`);
  }
});

test('20: a standing process gets the same vector, settings, prompt, working directory and environment as an asked one of the same pair, for the three pairs', async t => {
  const gather = async (w, start) => {
    await start();
    const record = await w.ended();
    const [call] = w.runs();
    const settingsText = textOf(path.join(w.scratch, `dispatch-settings-${w.tag}.json`));
    const neutral = value => JSON.stringify(value).replaceAll(w.root, '<root>').replace(/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/g, '<session-id>').replace(/[0-9a-f]{64}/g, '<sha256>');
    return {
      args: neutral(call.args), stdin: call.stdin, stdinKind: call.stdinKind, cwd: neutral(call.cwd), env: [...call.env].sort(), settings: settingsText === null ? null : neutral(settingsText),
      record: neutral({ argv: record.argv, cwd: record.cwd, forbid: record.forbid, report_dir: record.report_dir, report_copy: record.report_copy, prompt_source: record.prompt_source, settings: record.settings.map(entry => entry.sha256) }),
      tool: call.name, roleTextHash: record.prompt_source.role_text_sha256,
    };
  };
  for (const [role, tool] of PAIRS) {
    const a = world(t, { role, tool });
    const asked = await gather(a, () => a.start());
    const s = standingWorld(t, { role, tool });
    const standing = await gather(s, async () => assert.equal((await inProcess(s)).code, 0));
    assert.deepEqual(standing, asked, `${role} ${tool}`);
    assert.ok(!standing.env.includes('ACODER_PUSHOVER_TOKEN') && !standing.env.includes('ACODER_PUSHOVER_USER'));
  }
  const s = standingWorld(t, { role: 'REVIEWER', tool: 'codex' });
  await refusedIn(s, { forbid: [s.stage, s.orchestrator] }, 'forbid-missing-required', 'a standing codex reviewer whose list lacks a required folder');
  const a = world(t, { role: 'REVIEWER', tool: 'codex' });
  a.forbid = [a.stage, a.orchestrator];
  assert.equal((await a.run()).stdout, 'dispatch: refused: forbid-missing-required\n', 'the asked one');
  assert.ok((await offerIn(s)).stdout.includes(`not-enforced: ${NOT_ENFORCED.codex}\n`), 'the standing answer names what is not enforced');
  assert.ok((await a.offer('REVIEWER')).stdout.includes(`not-enforced: ${NOT_ENFORCED.codex}\n`), 'the ask answer names it');
});

test('20: every new output line and record field is built from declared inputs; none holds an environment variable or its value', async t => {
  const canaries = { CANARY_MODEL_ID: 'gpt-canary-7', CANARY_EFFORT: 'canaryeffort' };
  const clean = text => { for (const word of [...Object.keys(canaries), ...Object.values(canaries), 'ACODER_PUSHOVER', 'token-value', 'user-value']) assert.ok(!text.includes(word), `${word} in ${text}`); };
  const w = standingWorld(t, { role: 'REVIEWER' });
  const standingOffer = (await offerIn(w, {}, {}, canaries)).stdout;
  assert.equal(standingOffer, answerText({ first: 'dispatch: standing claude', role: 'REVIEWER', standing: 'standing: start 1 of 6 in S4\n' }));
  const askOffer = (await offerIn(world(t, { role: 'REVIEWER' }), {}, {}, canaries)).stdout;
  assert.equal(askOffer, answerText({ first: 'dispatch: ask claude', role: 'REVIEWER' }));
  const outputs = [standingOffer, askOffer];
  const started = await inProcess(w, 'standing', { envExtra: canaries });
  assert.equal(started.stdout, `dispatch: started ${w.tag}\nstanding: start 1 of 6 in S4\n`);
  const record = await w.ended();
  assert.deepEqual({ start_basis: record.start_basis, offered: record.offered, standing: record.standing },
    { start_basis: 'standing', offered: `claude 2.1.325 ${MODEL_ID.claude} high`, standing: { n: 1, cap: 6, stage: 'S4', tier: 'LOW' } });
  const asked = world(t, { role: 'REVIEWER' });
  const askedStart = await asked.run([], canaries);
  assert.equal(askedStart.stdout, `dispatch: started ${asked.tag}\n`);
  const askedRecord = await asked.ended();
  for (const text of [JSON.stringify(record), JSON.stringify(askedRecord)]) clean(text);
  outputs.push(started.stdout, askedStart.stdout);
  for (const [world2, call, reason] of [[standingWorld(t), { offered: 'claude 2.1.325 claude-sonnet-5-5 low', envExtra: canaries }, 'offer-changed'],
    [standingWorld(t, { dispatchLine: 'Dispatch: process claude' }), { envExtra: canaries }, 'basis-mismatch'],
    [standingWorld(t, { tier: 'HIGH' }), { envExtra: canaries }, 'standing-refused: tier-high']]) {
    const result = await inProcess(world2, 'standing', call);
    assert.equal(result.stdout, `dispatch: refused: ${reason}\n`);
    outputs.push(result.stdout);
  }
  const usage = await offerIn(w, { tag: R(40), extra: ['--fallback-of', canaries.CANARY_MODEL_ID] }, {}, canaries);
  assert.equal(usage.code, 2);
  outputs.push(usage.stdout);
  const lined = standingWorld(t, { role: 'REVIEWER', headerExtra: [`Fallback of: ${canaries.CANARY_MODEL_ID}`] });
  await refusedIn(lined, { envExtra: canaries }, 'standing-refused: header-lines', 'a Fallback of: line that holds a canary');
  assert.ok(!existsSync(lined.record), 'no record');
  for (const text of outputs) clean(text);
});

test('20 S15a: the chain: a fallback of a fallback, of a follow-up and of a retry, a follow-up of a first ticket, of a follow-up and of a retry, a retry of a first ticket, of a fallback and of a retry are each chain-not-allowed, for run and for offer; a named ticket with an invalid header is chain-not-allowed for a fallback, a follow-up and a retry alike; a valid first ticket and a valid single link pass; original-not-standing comes before chain-not-allowed and cap-reached after it', async t => {
  const w = standingWorld(t, { role: 'REVIEWER' });
  await launch(w, w.tag);
  await launch(w, R(29), { header: linkTo('Fallback of:', 28) });
  await launch(w, R(30), { header: linkTo('Follow-up of:', 29) });
  await launch(w, R(31), { header: linkTo('Retry of:', 30) });
  const chain = answerText({ first: 'dispatch: ask claude', role: 'REVIEWER', standing: 'standing: no chain-not-allowed\n' });
  const FLAG = { 'Fallback of:': '--fallback-of', 'Follow-up of:': '--follow-up-of', 'Retry of:': '--retry-of' };
  let next = 40;
  const refusedChain = async (line, named, label) => {
    addTicket(w, R(next), { header: [`${line} ${named}`] });
    await refusedIn(w, { tag: R(next) }, 'standing-refused: chain-not-allowed', label);
    assert.equal((await offerIn(w, { tag: R(next), extra: [FLAG[line], named] })).stdout, chain, `offer: ${label}`);
    next += 1;
  };
  for (const [line, named] of [['Fallback of:', 29], ['Fallback of:', 30], ['Fallback of:', 31], ['Follow-up of:', 28], ['Follow-up of:', 30], ['Follow-up of:', 31],
    ['Retry of:', 28], ['Retry of:', 29], ['Retry of:', 31]]) {
    await refusedChain(line, R(named), `${line} ${R(named)}`);
  }
  // A named ticket whose header is invalid: each time the file of the first ticket, which has a launched standing record.
  const first = w.ticket;
  const good = readFileSync(first, 'utf8');
  const elsewhere = path.join(w.root, 'elsewhere.md');
  writeFileSync(elsewhere, good);
  for (const [label, make] of [['its file is gone', () => rmSync(first)], ['its first line names another tag', () => writeFileSync(first, good.replace(`TICKET ${w.tag}`, `TICKET ${R(99)}`))],
    ['its second line is To: BUILDER', () => writeFileSync(first, good.replace('To: REVIEWER', 'To: BUILDER'))],
    ['two provider lines', () => writeFileSync(first, good.replace('Notify: off', `Fallback of: ${R(1)}\nFallback of: ${R(2)}\nNotify: off`))],
    ['a provider line whose rest is no tag', () => writeFileSync(first, good.replace('Notify: off', 'Fallback of: not a tag\nNotify: off'))],
    ['a provider line with a tag of another stage', () => writeFileSync(first, good.replace('Notify: off', 'Fallback of: demo-S5-R-CODE-r1\nNotify: off'))],
    ['its file is a link to a valid copy', () => symlinkSync(elsewhere, first)]]) {
    rmSync(first, { force: true });
    if (label !== 'its file is gone') make();
    for (const line of ['Fallback of:', 'Follow-up of:', 'Retry of:']) await refusedChain(line, w.tag, `${line} a ticket whose ${label}`);
  }
  rmSync(first, { force: true });
  writeFileSync(first, good);
  // A named ticket written with CRLF line endings is read by the same reader as the ticket itself (F6 of r23).
  const crlf = standingWorld(t, { role: 'REVIEWER' });
  await launch(crlf, crlf.tag);
  writeFileSync(crlf.ticket, readFileSync(crlf.ticket, 'utf8').replaceAll('\n', '\r\n'));
  assert.equal((await launch(crlf, R(29), { header: linkTo('Fallback of:', 28) })).standing?.n, 2, 'the fallback of a CRLF first ticket');
  // The order: original-not-standing, then chain-not-allowed, then cap-reached; three worlds with two faults each.
  const x = standingWorld(t, { role: 'REVIEWER' });
  addTicket(x, R(41), { header: linkTo('Follow-up of:', 90) });
  await refusedIn(x, { tag: R(41) }, 'standing-refused: original-not-standing', 'S15 with S15a: no record, no ticket');
  const y = standingWorld(t, { role: 'REVIEWER' });
  await launch(y, y.tag);
  addTicket(y, R(61), { dispatchLine: 'Dispatch: process claude' });
  assert.equal((await inProcess(y, 'asked', { tag: R(61) })).code, 0);
  await endedAt(y.stage, R(61));
  for (let n = 1; n <= 5; n += 1) await launch(y, `demo-S4-B-BUILD-r${n}`);
  addTicket(y, R(42), { header: linkTo('Retry of:', 28) });
  await refusedIn(y, { tag: R(42) }, 'standing-refused: chain-not-allowed', 'S15a with S16');
  addTicket(y, R(43), { header: linkTo('Fallback of:', 61) });
  await refusedIn(y, { tag: R(43) }, 'standing-refused: original-not-standing', 'S15 with S16');
});

test('r25 F1: offer and run refuse a fallback whose parent record names another ticket or no ticket; the record of the parent itself passes', async t => {
  const w = standingWorld(t, { role: 'REVIEWER' });
  const parent = w.tag;
  const successor = R(29);
  const record = await launch(w, parent);
  addTicket(w, successor, { header: [`Fallback of: ${parent}`] });
  const ask = answerText({ first: 'dispatch: ask claude', role: 'REVIEWER', standing: 'standing: no original-not-standing\n' });
  const { tag: _, ...untagged } = record;
  for (const [label, content] of [['the record names another ticket', { ...record, tag: R(1) }], ['the record names no ticket', JSON.stringify(untagged)],
    ['the tag of the record in other letters', { ...record, tag: parent.toLowerCase() }]]) {
    seedRecord(w.stage, parent, content);
    assert.equal((await offerIn(w, { tag: successor, extra: ['--fallback-of', parent] })).stdout, ask, `offer: ${label}`);
    await refusedIn(w, { tag: successor }, 'standing-refused: original-not-standing', `run: ${label}`);
  }
  seedRecord(w.stage, parent, record);
  assert.equal((await offerIn(w, { tag: successor, extra: ['--fallback-of', parent] })).stdout,
    answerText({ first: 'dispatch: standing claude', role: 'REVIEWER', standing: 'standing: start 2 of 6 in S4\n' }), 'offer: the record of the parent');
  assert.equal((await inProcess(w, 'standing', { tag: successor })).stdout, `dispatch: started ${successor}\nstanding: start 2 of 6 in S4\n`, 'run: the record of the parent');
  await endedAt(w.stage, successor);
});

test('r25 F2: offer and run decline a configuration that is a named pipe with config-unreadable, without waiting for a writer', { skip: process.platform === 'win32' && 'mkfifo is POSIX' }, t => {
  const w = standingWorld(t);
  const fifo = path.join(w.cfg, 'project.fifo');
  assert.equal(spawnSync('mkfifo', [fifo], { timeout: 3000 }).status, 0, 'mkfifo');
  const common = ['--config', fifo, '--model', w.model, '--effort', w.effort, '--tag', w.tag];
  const before = snapshot(w.mailbox);
  for (const [command, flags, status, stdout] of [
    ['offer', ['--role', 'BUILDER', '--tier', 'LOW'], 0, 'dispatch: manual config-unreadable\n'],
    ['run', ['--ticket', w.ticket, '--basis', 'standing', '--offered', w.offeredValue()], 3, 'dispatch: refused: config-unreadable\n'],
    ['run', ['--ticket', w.ticket, '--basis', 'asked', '--offered', w.offeredValue()], 3, 'dispatch: refused: config-unreadable\n'],
  ]) {
    const result = spawnSync(process.execPath, [HELPER, command, ...common, ...flags], { encoding: 'utf8', env: w.env(), timeout: 5000 });
    assert.deepEqual([result.error?.code, result.signal, result.status, result.stdout], [undefined, null, status, stdout], `${command} ${flags.join(' ')}`);
  }
  assert.deepEqual(snapshot(w.mailbox), before, 'the mailbox is unchanged');
  assert.equal(w.runs().length, 0, 'the tool never ran');
});

test('r30 F1: run refuses a ticket or a ledger that is a named pipe, ticket-unreadable or not-pending, without waiting for a writer', { skip: process.platform === 'win32' && 'mkfifo is POSIX' }, t => {
  const pipeAt = file => { rmSync(file); assert.equal(spawnSync('mkfifo', [file], { timeout: 3000 }).status, 0, `mkfifo ${file}`); };
  const runCli = (w, basis) => spawnSync(process.execPath, [HELPER, 'run', '--config', w.config, '--ticket', w.ticket, '--tag', w.tag, '--model', w.model, '--effort', w.effort,
    '--basis', basis, '--offered', w.offeredValue()], { encoding: 'utf8', env: w.env(), timeout: 5000 });
  for (const [label, pick, rows] of [
    ['the ticket', w => w.ticket, [['asked', 'dispatch: refused: ticket-unreadable\n'], ['standing', 'dispatch: refused: ticket-unreadable\n']]],
    ['the ledger', w => w.ledger, [['asked', 'dispatch: refused: not-pending\n'], ['standing', 'dispatch: refused: standing-refused: control-not-clean\n']]],
  ]) {
    const w = standingWorld(t);
    pipeAt(pick(w));
    const before = readdirSync(w.stage).sort();
    for (const [basis, stdout] of rows) {
      const result = runCli(w, basis);
      assert.deepEqual([result.error?.code, result.signal, result.status, result.stdout], [undefined, null, 3, stdout], `${label} is a named pipe, --basis ${basis}`);
    }
    assert.deepEqual(readdirSync(w.stage).sort(), before, `${label}: no record, log or other file is made`);
    assert.equal(w.runs().length, 0, `${label}: the tool never ran`);
  }
});

test('r30 F2: stage-blocked: a standing start is refused, and offer says ask, while the ledger holds a blocked or rework entry of the stage that nothing supersedes; the order chain-not-allowed, stage-blocked, cap-reached; an asked start is not touched', async t => {
  guard('STANDING_REASONS');
  assert.deepEqual(helper.STANDING_REASONS.slice(-3), ['chain-not-allowed', 'stage-blocked', 'cap-reached'], 'stage-blocked is tested after chain-not-allowed and before cap-reached');
  assert.equal(helper.STANDING_REASONS.length, 18, 'eighteen standing reason ids');
  const book = w => JSON.parse(readFileSync(w.ledger, 'utf8'));
  const store = (w, value) => writeFileSync(w.ledger, JSON.stringify(value, null, 1));
  const push = (w, ...entries) => { const value = book(w); value.tickets.push(...entries); store(w, value); };
  const setEntry = (w, tag, fields) => { const value = book(w); Object.assign(value.tickets.find(entry => entry.tag === tag), fields); store(w, value); };
  const held = (tag, state, extra = {}) => ({ tag, role: roleOfTag(tag), state, revision: 0, report: null, superseded_by: null, reason: 'process exited 1 without end marker', ...extra });
  const askBlocked = (role = 'BUILDER') => answerText({ first: 'dispatch: ask claude', role, standing: 'standing: no stage-blocked\n' });
  for (const state of ['blocked', 'rework']) {
    for (const tag of ['demo-S4-B-BUILD-r20', 'demo-S4-R-CODE-r20', 'demo-s4-B-BUILD-r21']) {
      const w = standingWorld(t);
      push(w, held(tag, state));
      await refusedIn(w, {}, 'standing-refused: stage-blocked', `${tag} ${state}`);
      assert.equal((await offerIn(w)).stdout, askBlocked(), `offer: ${tag} ${state}`);
      const missing = held(tag, state);
      delete missing.superseded_by;
      store(w, { ...book(w), tickets: [...book(w).tickets.filter(entry => entry.tag !== tag), missing] });
      await refusedIn(w, {}, 'standing-refused: stage-blocked', `${tag} ${state}, no superseded_by field`);
    }
  }
  // Nothing holds: an entry that a ticket supersedes, an entry of another stage or of no tag, and the other states.
  const free = standingWorld(t);
  push(free, held('demo-S4-B-BUILD-r20', 'blocked', { superseded_by: 'demo-S4-B-BUILD-r21' }), held('demo-S3-B-BUILD-r2', 'blocked'), held('demo-S4-R-CODE-r9', 'rework', { superseded_by: 'demo-S4-R-CODE-r10' }),
    { state: 'blocked', superseded_by: null }, held('not a tag', 'blocked'), ...['active', 'completed', 'cancelled', 'superseded', 'pending'].map((state, i) => held(`demo-S4-B-BUILD-r${70 + i}`, state)));
  assert.equal((await offerIn(free)).stdout, answerText({ first: 'dispatch: standing claude', standing: 'standing: start 1 of 6 in S4\n' }), 'offer: nothing holds');
  await launch(free, free.tag);
  // An asked start is not touched.
  const asked = standingWorld(t, { dispatchLine: 'Dispatch: process claude' });
  push(asked, held('demo-S4-B-BUILD-r20', 'blocked'));
  assert.equal((await inProcess(asked, 'asked')).stdout, `dispatch: started ${asked.tag}\n`, 'asked');
  await endedAt(asked.stage, asked.tag);
  // In offer: a ledger that does not exist yet passes; one that cannot be read holds it.
  const noLedger = standingWorld(t);
  rmSync(noLedger.ledger);
  assert.equal((await offerIn(noLedger)).stdout, answerText({ first: 'dispatch: standing claude', standing: 'standing: start 1 of 6 in S4\n' }), 'offer: no ledger yet');
  for (const [label, text] of [['not JSON', '{'], ['no list', '{"tickets":{}}'], ['an array', '[]']]) {
    writeFileSync(noLedger.ledger, text);
    assert.equal((await offerIn(noLedger)).stdout, askBlocked(), `offer: a ledger that is ${label}`);
  }
  // The chain: in offer the entry that --fallback-of or --retry-of names does not hold it (its successor supersedes it when it is written); the one that
  // --follow-up-of names and every other entry do; in run nothing is exempt.
  const w = standingWorld(t, { role: 'REVIEWER' });
  await launch(w, w.tag);
  await launch(w, R(29), { header: linkTo('Fallback of:', 28) });
  await launch(w, R(30), { header: linkTo('Follow-up of:', 29) });
  const offerFor = (flag, named, tag = R(40)) => offerIn(w, { tag, extra: [flag, named] }).then(result => result.stdout);
  const standingAnswer = n => answerText({ first: 'dispatch: standing claude', role: 'REVIEWER', standing: `standing: start ${n} of 6 in S4\n` });
  setEntry(w, w.tag, { state: 'blocked', reason: 'provider filter' });
  assert.equal(await offerFor('--fallback-of', w.tag), standingAnswer(4), 'offer: the fallback of the blocked entry it names');
  assert.equal(await offerFor('--follow-up-of', R(29)), askBlocked('REVIEWER'), 'offer: another entry still holds it');
  assert.equal(await offerFor('--follow-up-of', w.tag), answerText({ first: 'dispatch: ask claude', role: 'REVIEWER', standing: 'standing: no chain-not-allowed\n' }), 'chain-not-allowed comes first');
  setEntry(w, w.tag, { superseded_by: R(29) });
  setEntry(w, R(29), { state: 'blocked' });
  assert.equal(await offerFor('--follow-up-of', R(29)), askBlocked('REVIEWER'), 'offer: --follow-up-of exempts nothing');
  setEntry(w, R(29), { state: 'completed' });
  setEntry(w, R(30), { state: 'blocked', reason: 'provider filter' });
  assert.equal(await offerFor('--retry-of', R(30)), standingAnswer(4), 'offer: the retry of the blocked entry it names');
  addTicket(w, R(31), { header: linkTo('Retry of:', 30) });
  await refusedIn(w, { tag: R(31) }, 'standing-refused: stage-blocked', 'run: the named entry not yet superseded');
  setEntry(w, R(30), { superseded_by: R(31) });
  assert.equal((await inProcess(w, 'standing', { tag: R(31) })).stdout, `dispatch: started ${R(31)}\nstanding: start 4 of 6 in S4\n`, 'run: superseded by the retry, it starts');
  await endedAt(w.stage, R(31));
  // stage-blocked comes before cap-reached.
  for (let n = 1; n <= 2; n += 1) await launch(w, `demo-S4-B-BUILD-r${n}`);
  addTicket(w, 'demo-S4-B-BUILD-r3');
  await refusedIn(w, { tag: 'demo-S4-B-BUILD-r3' }, 'standing-refused: cap-reached', 'a full count');
  push(w, held('demo-S4-B-BUILD-r9', 'rework'));
  await refusedIn(w, { tag: 'demo-S4-B-BUILD-r3' }, 'standing-refused: stage-blocked', 'a full count and a rework entry');
  assert.equal((await offerIn(w, { role: 'BUILDER', tag: 'demo-S4-B-BUILD-r3' })).stdout, askBlocked(), 'offer: a full count and a rework entry');
});

// v0.4.5, S3-C3: the two exclusion classes of a claude reviewer stand in step 4 of PROCESS DISPATCH, legacy files included. This pins what the helper did at v0.4.4 with
// one `--forbid` for each path of the classes: a mailbox that still holds the records of the removed container path (`run-<tag>*`, `launch-<tag>.md`), for a tag of the
// stage that another attempt replaced, and a `Container limits:` line left in the configuration. Both bases start, and the settings deny every one of the paths.
test('v0.4.5 S3-C3: an asked and a standing start of a claude reviewer accept one --forbid for each path of the two classes, legacy records included, and deny every one', async t => {
  const old = 'demo-S4-R-CODE-r20';
  const limits = 'Container limits: 30 minutes, 150 calls, 20000000 tokens';
  for (const [basis, make] of [['asked', options => world(t, { configExtra: [limits], ...options })],
    ['standing', options => standingWorld(t, { configExtra: ['Dispatch standing: REVIEWER LOW', limits], ...options })]]) {
    const w = make({ role: 'REVIEWER', tool: 'claude' });
    const file = (folder, name) => {
      writeFileSync(path.join(folder, name), `FORBIDDEN ${name}\n`);
      return path.join(folder, name);
    };
    const folder = (...parts) => {
      mkdirSync(path.join(...parts), { recursive: true });
      writeFileSync(path.join(...parts, 'note.txt'), 'FORBIDDEN\n');
      return path.join(...parts);
    };
    const attempts = [`run-${old}.json`, `run-${old}.started.json`, `run-${old}.log`, `run-${old}.notstarted-1a2b.json`, `run-${old}.crashed.json`,
      `launch-${old}.md`, `dispatch-${old}.json`, `dispatch-${old}.log`].map(name => file(w.stage, name));
    attempts.push(folder(w.stage, `scratch-${old}`), folder(w.mailbox, `review-${old}`));
    const builderMaterial = [w.builderReport, w.builderScratch, file(w.stage, `ticket-${BUILDER_TAG}.md`), file(w.stage, `dispatch-${BUILDER_TAG}.json`),
      file(w.stage, `dispatch-${BUILDER_TAG}.log`), file(w.other, 'sheet-demo-S3-B-PREPARE-r4.md'), path.join(w.other, 'report-demo-S3-B-BUILD-r5.md')];
    // The legacy names of the role text, as the glob it gives: every such file of the stage folder is in the list.
    const legacy = readdirSync(w.stage).filter(name => name.startsWith(`run-${old}`) || name === `launch-${old}.md`).map(name => path.join(w.stage, name));
    assert.equal(legacy.length, 6, `${basis}: the legacy records, the started record included`);
    for (const record of legacy) assert.ok(attempts.includes(record), `${basis}: ${record}`);
    const forbid = [...builderMaterial, ...attempts];
    w.forbid = forbid;
    if (basis === 'asked') await w.start();
    else assert.equal((await inProcess(w)).code, 0, 'standing: the start');
    await w.ended();
    assert.equal(w.readRecord().start_basis, basis);
    const settings = readSettings(w);
    assert.deepEqual(settings.permissions.deny, [`Edit(${abs(w.repo)}/**)`, 'NotebookEdit', 'WebFetch', 'WebSearch',
      ...forbid.flatMap(p => [`Read(${abs(p)})`, `Read(${abs(p)}/**)`, `Edit(${abs(p)})`, `Edit(${abs(p)}/**)`])], basis);
    assert.deepEqual(settings.sandbox.filesystem.denyRead, forbid, basis);
  }
});

// ---- v0.4.5 S4 (#68, D9): one limit of 41 for every tag that comes in ----
// A tag of exactly `length` characters in the run's form: the round number takes the padding.
const tagOfLength = (length, letter = 'R', mode = 'CODE') => {
  const head = `demo-S4-${letter}-${mode}-r1`;
  return head + '0'.repeat(length - head.length);
};
const USAGE_EXIT = 2;
const HELPER_SOURCES = ['dispatch.mjs', 'notify.mjs', 'usage-reading.mjs'];
const helperSource = name => readFileSync(new URL(`../skills/acoder-orchestrator/scripts/${name}`, import.meta.url), 'utf8');

test('v0.4.5 S4 (#68): the three helpers hold one input pattern of 41 characters; the pattern of 100 is the ledger reading of dispatch alone', () => {
  for (const name of HELPER_SOURCES) assert.equal(helperSource(name).split('const TAG_CHARACTERS = /^[A-Za-z0-9._-]{1,41}$/;').length - 1, 1, name);
  for (const name of HELPER_SOURCES) assert.equal(helperSource(name).split('{1,100}').length - 1, name === 'dispatch.mjs' ? 1 : 0, `${name}: patterns of 100`);
  const source = helperSource('dispatch.mjs');
  assert.ok(source.includes('const LEDGER_TAG_CHARACTERS = /^[A-Za-z0-9._-]{1,100}$/;'), 'the ledger pattern has its own name');
  assert.equal(source.split('LEDGER_TAG_CHARACTERS').length - 1, 2, 'its definition and one use');
});

test('v0.4.5 S4 (#68): offer takes a tag of 41 characters and refuses 42 as a usage error, for --tag and for each named tag', async t => {
  for (const [role, letter, mode] of [['BUILDER', 'B', 'BUILD'], ['REVIEWER', 'R', 'CODE']]) {
    const w = world(t, { role });
    const accepted = await offerIn(w, { tag: tagOfLength(41, letter, mode) });
    assert.deepEqual([accepted.code, accepted.stdout.split('\n')[0]], [0, 'dispatch: ask claude'], `${role}: 41`);
    const before = snapshot(w.mailbox);
    const calls = w.calls().length;
    const refused = await offerIn(w, { tag: tagOfLength(42, letter, mode) });
    assert.equal(refused.code, USAGE_EXIT, `${role}: 42`);
    assert.deepEqual(snapshot(w.mailbox), before, `${role}: 42 changes nothing`);
    assert.equal(w.calls().length, calls, `${role}: 42 runs nothing`);
  }
  const w = world(t, { role: 'REVIEWER' });
  for (const flag of ['--fallback-of', '--follow-up-of', '--retry-of']) {
    const accepted = await offerIn(w, { extra: [flag, tagOfLength(41)] });
    assert.deepEqual([accepted.code, accepted.stdout.split('\n')[0]], [0, 'dispatch: ask claude'], `${flag}: 41`);
    const before = snapshot(w.mailbox);
    const calls = w.calls().length;
    assert.equal((await offerIn(w, { extra: [flag, tagOfLength(42)] })).code, USAGE_EXIT, `${flag}: 42`);
    assert.deepEqual(snapshot(w.mailbox), before, `${flag}: 42 changes nothing`);
    assert.equal(w.calls().length, calls, `${flag}: 42 runs nothing`);
  }
});

test('v0.4.5 S4 (#68): run starts a tag of 41 characters, asked and standing, and refuses 42 as a usage error', async t => {
  for (const basis of ['asked', 'standing']) {
    const tag = tagOfLength(41, 'B', 'BUILD');
    const w = standingWorld(t, { tag });
    assert.equal(tag.length, 41);
    assert.equal((await inProcess(w, basis)).code, 0, `${basis}: 41`);
    await w.ended();
    const over = standingWorld(t, { tag: tagOfLength(42, 'B', 'BUILD') });
    const before = snapshot(over.mailbox);
    assert.equal((await inProcess(over, basis)).code, USAGE_EXIT, `${basis}: 42`);
    assert.deepEqual(snapshot(over.mailbox), before, `${basis}: 42 changes nothing`);
    assert.equal(over.calls().length, 0, `${basis}: 42 runs nothing`);
  }
});

test('v0.4.5 S4 (#68): a header line that names a tag of 42 characters or more starts nothing, for an asked and a standing run, an asked retry over a standing header included', async t => {
  for (const line of ['Fallback of:', 'Follow-up of:', 'Retry of:']) {
    for (const length of [42, 100, 101]) {
      const headerExtra = [`${line} ${tagOfLength(length)}`];
      const label = `${line} ${length}`;
      await refusedIn(world(t, { role: 'REVIEWER', headerExtra }), { basis: 'asked' }, 'ticket-header', `asked: ${label}`);
      await refusedIn(standingWorld(t, { role: 'REVIEWER', headerExtra }), { basis: 'asked' }, 'ticket-header', `asked over a standing header: ${label}`);
      await refusedIn(standingWorld(t, { role: 'REVIEWER', headerExtra }), {}, 'standing-refused: header-lines', `standing: ${label}`);
    }
    // 41 is a link: the standing run reads it and asks for the record of the named start, and the asked run starts.
    const headerExtra = [`${line} ${tagOfLength(41)}`];
    await refusedIn(standingWorld(t, { role: 'REVIEWER', headerExtra }), {}, 'standing-refused: original-not-standing', `standing: ${line} 41`);
    const asked = standingWorld(t, { role: 'REVIEWER', headerExtra });
    assert.equal((await inProcess(asked, 'asked')).code, 0, `asked: ${line} 41`);
    await asked.ended();
  }
});

test('v0.4.5 S4 (#68): a long named tag in any of two provider lines refuses an asked start too', async t => {
  const long = `Retry of: ${tagOfLength(42)}`;
  const short = `Fallback of: ${tagOfLength(41)}`;
  for (const [label, headerExtra] of [['both long', [long, long.replace('Retry', 'Fallback')]], ['the first long', [long, short]], ['the second long', [short, long]]]) {
    await refusedIn(world(t, { role: 'REVIEWER', headerExtra }), { basis: 'asked' }, 'ticket-header', `asked: ${label}`);
    await refusedIn(standingWorld(t, { role: 'REVIEWER', headerExtra }), { basis: 'asked' }, 'ticket-header', `asked over a standing header: ${label}`);
    await refusedIn(standingWorld(t, { role: 'REVIEWER', headerExtra }), {}, 'standing-refused: header-lines', `standing: ${label}`);
  }
});

test('v0.4.5 S4 (#68): an asked run over another malformed link, or on a builder ticket, starts as before', async t => {
  const long = tagOfLength(42);
  for (const [label, options] of [
    ['another stage', { role: 'REVIEWER', headerExtra: [`Retry of: ${long.replace('-S4-', '-S5-')}`] }],
    ['another project part', { role: 'REVIEWER', headerExtra: [`Retry of: other-${long}`] }],
    ['two short provider lines', { role: 'REVIEWER', headerExtra: [`Retry of: ${tagOfLength(41)}`, `Fallback of: ${tagOfLength(41)}`] }],
    ['two provider lines, the long one of another stage', { role: 'REVIEWER', headerExtra: [`Retry of: ${tagOfLength(41)}`, `Fallback of: ${long.replace('-S4-', '-S5-')}`] }],
    ['a builder ticket', { headerExtra: [`Retry of: ${long}`] }],
  ]) {
    const w = world(t, options);
    assert.equal((await inProcess(w, 'asked')).code, 0, label);
    await w.ended();
  }
});

test('v0.4.5 S4 (#68): a saved blocked or rework entry of 42 or 100 characters still stops a standing start of its stage', async t => {
  for (const role of ['BUILDER', 'REVIEWER']) {
    for (const state of ['blocked', 'rework']) {
      for (const length of [42, 100]) {
        const label = `${role} ${state} ${length}`;
        const w = standingWorld(t, { role });
        const book = JSON.parse(readFileSync(w.ledger, 'utf8'));
        book.tickets.push({ tag: tagOfLength(length, 'B', 'BUILD'), role: 'BUILDER', state, revision: 0, superseded_by: null });
        writeFileSync(w.ledger, JSON.stringify(book, null, 1));
        const before = snapshot(w.mailbox);
        assert.equal((await offerIn(w)).stdout, answerText({ first: 'dispatch: ask claude', role, standing: 'standing: no stage-blocked\n' }), `offer: ${label}`);
        assert.deepEqual(snapshot(w.mailbox), before, `offer: ${label} changes nothing`);
        await refusedIn(w, {}, 'standing-refused: stage-blocked', `run: ${label}`);
        assert.equal(w.runs().length, 0, `${label}: no process`);
        assert.equal(existsSync(w.record), false, `${label}: no dispatch record`);
      }
    }
  }
});

// ---- v0.4.5 S4 (D1, D2): a saved setting or a ticket of the removed container path is refused, as v0.4.4 refused it ----
// The closed table of the sheet: each cell, with the mailbox bytes before and after.
test('v0.4.5 S4: `Reviewer dispatch: container` with `ask`: offer says manual container-removed, with the standing note, and run refuses a reviewer', async t => {
  const w = world(t, { role: 'REVIEWER', configReviewerDispatch: 'Reviewer dispatch: container', configExtra: [STANDING] });
  const before = snapshot(w.mailbox);
  assert.equal((await offerIn(w)).stdout, 'dispatch: manual container-removed\ndispatch: note Dispatch standing: no effect for REVIEWER (container-removed)\n');
  assert.deepEqual(snapshot(w.mailbox), before, 'offer changes nothing');
  await refusedIn(w, { basis: 'asked' }, 'container-removed', 'run');
});

test('v0.4.5 S4: `Reviewer dispatch: container` without `ask` answers as v0.4.4: the offer reason of the Dispatch line, and config-not-ask at run', async t => {
  for (const [configDispatch, reason] of [['Notify: off', 'no-line'], ['Dispatch: manual', 'role-manual'], ['Dispatch: yes', 'declined-line:unknown-base']]) {
    const w = world(t, { role: 'REVIEWER', configReviewerDispatch: 'Reviewer dispatch: container', configDispatch });
    const before = snapshot(w.mailbox);
    assert.equal((await offerIn(w)).stdout, `dispatch: manual ${reason}\n`, configDispatch);
    assert.deepEqual(snapshot(w.mailbox), before, `offer changes nothing: ${configDispatch}`);
    await refusedIn(w, { basis: 'asked' }, 'config-not-ask', configDispatch);
  }
});

test('v0.4.5 S4: a ticket header with `Dispatch: container` is refused container-removed for a reviewer, after the configuration checks', async t => {
  for (const dispatchLine of ['Dispatch: container', 'Dispatch: container  ']) {
    for (const basis of ['asked', 'standing']) {
      await refusedIn(standingWorld(t, { role: 'REVIEWER', dispatchLine }), { basis }, 'container-removed', `${basis}: ${JSON.stringify(dispatchLine)}`);
    }
  }
  await refusedIn(world(t, { role: 'REVIEWER', dispatchLine: 'Dispatch: container', headerExtra: ['Dispatch: process claude'] }), { basis: 'asked' }, 'container-removed', 'with a process line too');
  // The configuration comes first, as before.
  await refusedIn(world(t, { role: 'REVIEWER', dispatchLine: 'Dispatch: container', configDispatch: 'Dispatch: manual' }), { basis: 'asked' }, 'config-not-ask', 'manual configuration');
  await refusedIn(world(t, { role: 'REVIEWER', dispatchLine: 'Dispatch: container', configReviewerDispatch: 'Reviewer dispatch: container' }), { basis: 'asked' }, 'container-removed', 'both selectors');
  // Every other header without a `Dispatch: process` line is refused as before, and so is a builder ticket with the old line.
  // A helper that lets one of these lines through throws; that is reported as a failed assertion, so that a mutation run can judge it.
  const stillNoLine = (w, label) => assert.doesNotReject(refusedIn(w, { basis: 'asked' }, 'no-dispatch-line', label), label);
  for (const dispatchLine of [null, 'Dispatch: containers', 'Dispatch: container standing', 'Dispatch: Container', ' Dispatch: container']) {
    await stillNoLine(world(t, { role: 'REVIEWER', dispatchLine }), String(dispatchLine));
  }
  await stillNoLine(world(t, { dispatchLine: 'Dispatch: container' }), 'a builder ticket');
});

test('v0.4.5 S4: `manual`, no line and `Container limits: none` give no extra line, and `Container limits:` with values is not read by the helper', async t => {
  for (const [label, options] of [
    ['manual', { configReviewerDispatch: 'Reviewer dispatch: manual' }],
    ['no line', { configReviewerDispatch: 'Notify: off' }],
    ['limits none', { configExtra: ['Container limits: none'] }],
    ['limits with values', { configExtra: ['Container limits: 30 minutes, 150 calls, 20000000 tokens'] }],
  ]) {
    const w = world(t, { role: 'REVIEWER', ...options });
    const before = snapshot(w.mailbox);
    assert.equal((await offerIn(w)).stdout, answerText({ first: 'dispatch: ask claude', role: 'REVIEWER' }), `offer: ${label}`);
    assert.deepEqual(snapshot(w.mailbox), before, `offer changes nothing: ${label}`);
    assert.equal((await inProcess(w, 'asked')).code, 0, `run: ${label}`);
    await w.ended();
  }
});
