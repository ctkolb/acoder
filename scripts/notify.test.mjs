// Tests of the notify helper (S3, #38: C3.1 to C3.10 as amended by A1 to A12, D-53). Every send goes to a stub server on 127.0.0.1
// passed as the endpoint; the token and the user key are generated at run time, so no fixed secret is in the repository. The
// environment of every call is an object of the test's own, never `process.env`, and the command-line runs get an environment
// built from scratch, so the owner's real variables can never reach a send.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ACTIONS, ENDPOINT, REASONS, SEND_LIMIT_MS, errorLabel, parseNotifyLine, run } from '../skills/acoder-builder/scripts/notify.mjs';
import * as helper from '../skills/acoder-builder/scripts/notify.mjs';
import { tempList } from './test-helpers/test-temp.mjs';

const HELPER = fileURLToPath(new URL('../skills/acoder-builder/scripts/notify.mjs', import.meta.url));
const TOKEN_NAME = 'ACODER_PUSHOVER_TOKEN';
const USER_NAME = 'ACODER_PUSHOVER_USER';
const USAGE = 'usage: notify.mjs --role ORCHESTRATOR|BUILDER|REVIEWER --action <id> [--count <N>] [--cause <id>] (--ticket <path> | --config <path>)\n';
const SENT = { exitCode: 0, stdout: 'notify: sent\n' };
const QUIET = { exitCode: 0, stdout: '' };
const REFUSED = { exitCode: 2, stdout: USAGE };
const failed = label => ({ exitCode: 4, stdout: `notify: send failed: ${label}\n` });
const declined = reason => ({ exitCode: 0, stdout: `notify: line not used: ${reason}\n` });
const notSet = names => ({ exitCode: 3, stdout: `notify: not sent: ${names} not set\n` });

const generated = () => randomBytes(15).toString('hex');
const TOKEN = generated();
const USER = generated();
const SECRETS = { [TOKEN_NAME]: TOKEN, [USER_NAME]: USER };
const leaks = texts => texts.filter(text => String(text).includes(TOKEN) || String(text).includes(USER)).length;

const ROLES = ['ORCHESTRATOR', 'BUILDER', 'REVIEWER'];
const SETTINGS = ['off', 'needs-owner', 'needs-owner+done'];
const WORKERS = ['BUILDER', 'REVIEWER'];
// A4 and D-53 (A12): the closed action table, with the roles that may use each id, its event class, its fixed phrase, the
// noun of its count for each role (null: the id takes no count for that role) and whether it takes a cause.
const ITEMS = { singular: 'item', plural: 'items' };
const QUESTIONS = { singular: 'question', plural: 'questions' };
const FINDINGS = { singular: 'finding', plural: 'findings' };
const only = noun => ({ ORCHESTRATOR: noun });
const workers = (builder, reviewer = builder) => ({ BUILDER: builder, REVIEWER: reviewer });
const EXPECTED_ACTIONS = {
  decision: { phrase: 'decision needed', roles: ['ORCHESTRATOR'], event: 'needs-owner', count: only(ITEMS), cause: false },
  dispatch: { phrase: 'dispatch a ticket', roles: ['ORCHESTRATOR'], event: 'needs-owner', count: only(null), cause: false },
  'stage-closed': { phrase: 'stage closed', roles: ['ORCHESTRATOR'], event: 'needs-owner', count: only(null), cause: false },
  'run-complete': { phrase: 'run complete', roles: ['ORCHESTRATOR'], event: 'needs-owner', count: only(null), cause: false },
  answer: { phrase: 'answer needed', roles: ['ORCHESTRATOR'], event: 'needs-owner', count: only(QUESTIONS), cause: false },
  'model-gate': { phrase: 'blocked: model gate', roles: WORKERS, event: 'needs-owner', count: workers(null), cause: false },
  blocked: { phrase: 'blocked', roles: WORKERS, event: 'needs-owner', count: workers(null), cause: true },
  sheet: { phrase: 'plan sheet ready', roles: WORKERS, event: 'needs-owner', count: workers(QUESTIONS), cause: false },
  'no-progress': { phrase: 'blocked: no progress', roles: WORKERS, event: 'needs-owner', count: workers(null), cause: false },
  'past-estimate': { phrase: 'past estimate', roles: WORKERS, event: 'needs-owner', count: workers(null), cause: false },
  'report-ready': { phrase: 'report ready', roles: WORKERS, event: 'done', count: workers(null, FINDINGS), cause: false },
};
// D-53: the closed list of causes of `blocked`, in this order, each with its fixed phrase (C2: no `limit`).
const EXPECTED_CAUSES = { question: 'question', 'stop-rule': 'stop condition', scope: 'scope expansion', other: 'other' };
// The flags a call of an id needs: a count where the id counts for the role (or, for a role outside the table, for its first
// role), a cause for `blocked`; so a test that is about something else passes them.
const flagsFor = (action, role) => {
  const { count, cause, roles } = EXPECTED_ACTIONS[action];
  const noun = Object.hasOwn(count, role) ? count[role] : count[roles[0]];
  return [...(noun === null ? [] : ['--count', '2']), ...(cause ? ['--cause', 'other'] : [])];
};
const EXPECTED_REASONS = ['duplicate-line', 'empty-value', 'unknown-base', 'overrides-after-off', 'empty-part', 'missing-setting',
  'unknown-role', 'unknown-setting', 'duplicate-role'];

// ---- Fixtures: a temporary mailbox with tickets and saved configurations, and a temporary home for the command line ----

let MAILBOX;
let HOME;
let counter = 0;
// Each folder is listed as soon as it is made, so that a failed second step or a failed first removal leaves neither behind.
const temps = tempList();
before(async () => {
  MAILBOX = temps.add(await mkdtemp(path.join(os.tmpdir(), 'acoder-notify-mailbox-')));
  HOME = temps.add(await mkdtemp(path.join(os.tmpdir(), 'acoder-notify-home-')));
});
after(() => temps.removeAll());

const BUILD_TAG = 'demo.run-1-S3-B-BUILD-r4';
const CODE_TAG = 'demo.run-1-S3-R-CODE-r7';
const PROJECT_FOLDER = 'acoder-demo_2';

async function file(folder, text) {
  const directory = path.join(MAILBOX, folder);
  await mkdir(directory, { recursive: true });
  const target = path.join(directory, `file-${++counter}.md`);
  await writeFile(target, text);
  return target;
}

// A ticket in the form of the stage-ticket template; `notify` is the whole `Notify:` line (or lines), `rest` follows the header.
const ticket = ({ tag = BUILD_TAG, notify = [], tier = 'LOW', rest = [], first = `TICKET ${tag}`, eol = '\n' } = {}) =>
  file('S3', [first, `To: ${tag.includes('-R-') ? 'REVIEWER' : 'BUILDER'}      Mode: BUILD`, `Stage / round: S3 / round 1      Tier: ${tier}`,
    'Measurement: none', ...[notify].flat(), 'Report path (md and json): <path>', '', 'Body of the ticket.', ...rest, ''].join(eol));

// A saved configuration, in the folder whose name is the project of the orchestrator's messages (A4, Q2).
const config = ({ notify = [], folder = PROJECT_FOLDER } = {}) =>
  file(folder, ['PROJECT', 'Mailbox: <the mailbox>', 'Reviewer models: none', ...[notify].flat(), 'Rules: none', '', 'Notes after the block.', ''].join('\n'));

async function contents(directory) {
  const out = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) out.push(...await contents(target));
    else out.push(await readFile(target, 'utf8'));
  }
  return out;
}

// An environment object that records every name read from it (A2: no read before step 4).
function recording(values) {
  const reads = [];
  const env = new Proxy({ ...values }, {
    get(target, key) { if (typeof key === 'string') reads.push(key); return target[key]; },
    has(target, key) { if (typeof key === 'string') reads.push(key); return key in target; },
    ownKeys(target) { reads.push('<all names>'); return Reflect.ownKeys(target); },
  });
  return { env, reads };
}

// ---- The stub endpoint ----------------------------------------------------------------------------------------------

async function stub(respond) {
  const requests = [];
  const sockets = new Set();
  const server = http.createServer((request, response) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', chunk => { body += chunk; });
    request.on('end', () => {
      requests.push({ method: request.method, url: request.url, headers: request.headers, body });
      respond(request, response);
    });
  });
  server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/1/messages.json`;
  const close = () => new Promise(resolve => {
    for (const socket of sockets) socket.destroy();
    server.close(() => resolve());
  });
  return { url, requests, close, open: () => sockets.size };
}
const answer = (status, { message, headers = {}, body = '' } = {}) => (request, response) => {
  response.writeHead(status, message, headers);
  response.end(body);
};
// A6: the stub repeats both secret values in the status text, a header and the body of its error answers.
const echoing = status => answer(status, {
  message: `bad ${TOKEN} ${USER}`, headers: { 'x-echo': `${TOKEN} ${USER}`, 'content-type': 'application/json' },
  body: JSON.stringify({ status: 0, token: TOKEN, user: USER, errors: [`token ${TOKEN} invalid`, `user ${USER} invalid`] }),
});
const never = () => {};

// Runs the exported function with output capture and a guard, so that a hang or a throw fails by assertion.
function capture(printed) {
  const saved = { out: process.stdout.write, err: process.stderr.write };
  const methods = ['log', 'error', 'warn', 'info', 'debug', 'trace'];
  const savedConsole = Object.fromEntries(methods.map(name => [name, console[name]]));
  const stdout = [];
  process.stdout.write = chunk => { stdout.push(chunk); printed.push(String(chunk)); return true; };
  process.stderr.write = chunk => { printed.push(String(chunk)); return true; };
  for (const name of methods) console[name] = (...values) => { printed.push(values.map(String).join(' ')); };
  let restored = false;
  return () => {
    if (restored) return;
    restored = true;
    process.stdout.write = saved.out;
    process.stderr.write = saved.err;
    Object.assign(console, savedConsole);
    // The test runner may report through standard output; what it wrote meanwhile is passed on unchanged.
    for (const chunk of stdout) saved.out.call(process.stdout, chunk);
  };
}

async function attempt(argv, env, options, guardMs = 3000) {
  const printed = [];
  const restore = capture(printed);
  let timer;
  const guard = new Promise(resolve => { timer = setTimeout(() => resolve({ guard: `no result within ${guardMs} ms` }), guardMs); });
  const call = (async () => {
    try { return await run(argv, env, options); } catch (error) { return { threw: String(error?.name ?? error) }; }
  })();
  try {
    return { result: await Promise.race([call, guard]), printed };
  } finally {
    clearTimeout(timer);
    restore();
  }
}

// One call of the helper against a stub; checks that no secret reached the result, a printed line, a mailbox file or the message.
async function call(argv, { env = SECRETS, respond = answer(200), limitMs = 10000, endpoint } = {}) {
  const server = await stub(respond);
  try {
    const recorded = recording(env);
    const { result, printed } = await attempt(argv, recorded.env, { endpoint: endpoint ?? server.url, limitMs });
    const messages = server.requests.map(request => new URLSearchParams(request.body).get('message') ?? '');
    const heads = server.requests.map(request => `${request.url} ${JSON.stringify(request.headers)}`);
    assert.equal(leaks([JSON.stringify(result), ...printed, ...await contents(MAILBOX), ...messages, ...heads]), 0,
      'a secret value reached the result, a printed line, a mailbox file, the message, the request path or a header');
    return { result, reads: recorded.reads, requests: server.requests, printed };
  } finally {
    await server.close();
  }
}
const worker = (role, action, ticketPath, flags = flagsFor(action, role)) => ['--role', role, '--action', action, ...flags, '--ticket', ticketPath];
const orchestrator = (action, configPath, role = 'ORCHESTRATOR', flags = flagsFor(action, role)) =>
  ['--role', role, '--action', action, ...flags, '--config', configPath];

// ---- Constants and the module's shape (C3.4, A6) --------------------------------------------------------------------

test('the endpoint is the constant Pushover URL and the send limit is 10 s', () => {
  assert.equal(ENDPOINT, 'https://api.pushover.net/1/messages.json');
  assert.equal(SEND_LIMIT_MS, 10000);
});

test('the action table is the closed table of A4 with the phrases, counts and causes of D-53', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(ACTIONS ?? null)), EXPECTED_ACTIONS);
});

test('the causes of `blocked` are the closed list of D-53, in order, with their fixed phrases', () => {
  assert.deepEqual(Object.entries(helper.CAUSES ?? {}), Object.entries(EXPECTED_CAUSES));
});

test('the decline reasons are the closed list of A2, in the order they are checked', () => {
  assert.deepEqual(REASONS, EXPECTED_REASONS);
});

test('the module reads process.env in one place only, inside the command-line entry, and imports node built-ins only', async () => {
  const source = await readFile(HELPER, 'utf8');
  assert.equal(source.split('process.env').length - 1, 1, 'process.env appears exactly once');
  const entry = source.indexOf('// ---- Command-line entry');
  assert.ok(entry !== -1 && source.indexOf('process.env') > entry, 'process.env is inside the command-line entry');
  const specifiers = [...source.matchAll(/^import\s[^'"]*['"]([^'"]+)['"]/gm)].map(match => match[1]);
  assert.ok(specifiers.length >= 3, 'the imports were found');
  assert.deepEqual(specifiers.filter(specifier => !specifier.startsWith('node:')), []);
  assert.doesNotMatch(source, /\bimport\(/, 'no dynamic import');
});

// ---- C3.1: the grammar of the `Notify:` line (closed table, Q1 to Q3) -----------------------------------------------

const everyone = setting => Object.fromEntries(ROLES.map(role => [role, setting]));
const parse = lines => { try { return parseNotifyLine(lines); } catch (error) { return { threw: String(error?.name) }; } };

test('every accepted form of the grammar gives the settings of the table', () => {
  const rows = [
    [[], everyone('off')],
    [['TICKET x', 'To: BUILDER'], everyone('off')],
    [['Notify: off'], everyone('off')],
    [['Notify: none'], everyone('off')],
    [['Notify: off\r'], everyone('off')],
    [['Notify: pushover'], everyone('needs-owner')],
    [['Notify: pushover; BUILDER: off'], { ...everyone('needs-owner'), BUILDER: 'off' }],
    [['Notify: pushover; REVIEWER: needs-owner+done'], { ...everyone('needs-owner'), REVIEWER: 'needs-owner+done' }],
    [['Notify: pushover; BUILDER: needs-owner+done; REVIEWER: off; ORCHESTRATOR: needs-owner'],
      { ORCHESTRATOR: 'needs-owner', BUILDER: 'needs-owner+done', REVIEWER: 'off' }],
    [['Notify: pushover; ORCHESTRATOR: off'], { ...everyone('needs-owner'), ORCHESTRATOR: 'off' }],
    // Q3: U+0020 only, any number, also none; spaces and one carriage return at the end are removed.
    [['Notify:pushover;BUILDER:off'], { ...everyone('needs-owner'), BUILDER: 'off' }],
    [['Notify:    pushover   ;   REVIEWER:   needs-owner+done   '], { ...everyone('needs-owner'), REVIEWER: 'needs-owner+done' }],
    [['Notify: pushover  \r'], everyone('needs-owner')],
    // Only a line that starts with `Notify:` counts (Q1).
    [['To: BUILDER', ' Notify: off', 'Notify : off', 'Notify: pushover', 'x Notify: off'], everyone('needs-owner')],
  ];
  for (const [lines, settings] of rows) assert.deepEqual(parse(lines), { settings }, JSON.stringify(lines));
});

test('every declined form gives its reason from the closed list, checked in the order of the list', () => {
  const rows = [
    [['Notify: pushover', 'Notify: off'], 'duplicate-line'],
    [['Notify: off', 'To: BUILDER', 'Notify: off'], 'duplicate-line'],
    [['Notify:'], 'empty-value'],
    [['Notify:     '], 'empty-value'],
    [['Notify: \r'], 'empty-value'],
    [['Notify: Pushover'], 'unknown-base'],
    [['Notify: discord'], 'unknown-base'],
    [['Notify: OFF'], 'unknown-base'],
    [['Notify:\tpushover'], 'unknown-base'],
    [['Notify: pushover\t'], 'unknown-base'],
    [['Notify: off; BUILDER: needs-owner'], 'overrides-after-off'],
    [['Notify: none; REVIEWER: off'], 'overrides-after-off'],
    [['Notify: off;'], 'overrides-after-off'],
    [['Notify: pushover;'], 'empty-part'],
    [['Notify: pushover; ; BUILDER: off'], 'empty-part'],
    [['Notify: pushover; BUILDER'], 'missing-setting'],
    [['Notify: pushover; BUILDER off'], 'missing-setting'],
    [['Notify: pushover; builder: off'], 'unknown-role'],
    [['Notify: pushover; TESTER: off'], 'unknown-role'],
    [['Notify: pushover; BUILDER : off'], 'unknown-role'],
    [['Notify: pushover;\tBUILDER: off'], 'unknown-role'],
    [['Notify: pushover; BUILDER: done'], 'unknown-setting'],
    [['Notify: pushover; BUILDER: Off'], 'unknown-setting'],
    [['Notify: pushover; BUILDER:\toff'], 'unknown-setting'],
    [['Notify: pushover; BUILDER: needs-owner: off'], 'unknown-setting'],
    [['Notify: pushover; BUILDER: off; BUILDER: needs-owner'], 'duplicate-role'],
    [['Notify: pushover; BUILDER: off; REVIEWER: off; BUILDER: off'], 'duplicate-role'],
    // The list order decides when a line has two faults: an empty part is reported before an unknown role.
    [['Notify: pushover; TESTER: off;'], 'empty-part'],
    [['Notify: pushover; BUILDER: done; BUILDER: off'], 'unknown-setting'],
  ];
  for (const [lines, reason] of rows) assert.deepEqual(parse(lines), { reason }, JSON.stringify(lines));
});

// ---- C3.3 and A12: the message `<ROLE> | <phrase> | <tag> | <project> [| <count or cause>]` and the whole request (A6) ---------------------

const requestOf = request => {
  const form = new URLSearchParams(request.body);
  return { method: request.method, url: request.url, type: request.headers['content-type'], keys: [...form.keys()].sort(), form: Object.fromEntries(form) };
};

test('the request is one POST to the path, with exactly the four form keys, for a LOW and a HIGH ticket with the same priority', async () => {
  const cases = [
    [BUILD_TAG, 'BUILDER', 'report-ready', 'LOW', 'BUILDER | report ready | demo.run-1-S3-B-BUILD-r4 | demo.run-1'],
    [CODE_TAG, 'REVIEWER', 'blocked', 'HIGH', 'REVIEWER | blocked | demo.run-1-S3-R-CODE-r7 | demo.run-1 | other'],
    ['x-S12-B-FIX-r30', 'BUILDER', 'model-gate', 'HIGH', 'BUILDER | blocked: model gate | x-S12-B-FIX-r30 | x'],
  ];
  for (const [tag, role, action, tier, message] of cases) {
    const path_ = await ticket({ tag, tier, notify: `Notify: pushover; ${role}: needs-owner+done` });
    const { result, requests } = await call(worker(role, action, path_));
    assert.deepEqual(result, SENT, tag);
    assert.equal(requests.length, 1, tag);
    assert.deepEqual(requestOf(requests[0]), {
      method: 'POST', url: '/1/messages.json', type: 'application/x-www-form-urlencoded', keys: ['message', 'priority', 'token', 'user'],
      form: { token: TOKEN, user: USER, message, priority: '0' },
    }, tag);
  }
});

test('the orchestrator\'s message names the folder of the saved configuration in the place of the tag', async () => {
  const path_ = await config({ notify: 'Notify: pushover' });
  const { result, requests } = await call(orchestrator('decision', path_));
  assert.deepEqual(result, SENT);
  assert.equal(requests.length, 1);
  assert.deepEqual(requestOf(requests[0]).form, { token: TOKEN, user: USER, message: 'ORCHESTRATOR | decision needed | acoder-demo_2 | 2 items', priority: '0' });
});

// The table of D-53 row by row: every id for every role that may use it, with the flags its stop passes, and its whole detail.
const DETAIL_ROWS = [
  ['ORCHESTRATOR', 'decision', ['--count', '5'], 'decision needed', '5 items'],
  ['ORCHESTRATOR', 'answer', ['--count', '3'], 'answer needed', '3 questions'],
  ['ORCHESTRATOR', 'dispatch', [], 'dispatch a ticket', null],
  ['ORCHESTRATOR', 'stage-closed', [], 'stage closed', null],
  ['ORCHESTRATOR', 'run-complete', [], 'run complete', null],
  ...WORKERS.flatMap(role => [
    [role, 'model-gate', [], 'blocked: model gate', null],
    [role, 'blocked', ['--cause', 'question'], 'blocked', 'question'],
    [role, 'blocked', ['--cause', 'stop-rule'], 'blocked', 'stop condition'],
    [role, 'blocked', ['--cause', 'scope'], 'blocked', 'scope expansion'],
    [role, 'blocked', ['--cause', 'other'], 'blocked', 'other'],
    [role, 'sheet', ['--count', '4'], 'plan sheet ready', '4 questions'],
    [role, 'no-progress', [], 'blocked: no progress', null],
    [role, 'past-estimate', [], 'past estimate', null],
  ]),
  ['BUILDER', 'report-ready', [], 'report ready', null],
  ['REVIEWER', 'report-ready', ['--count', '3'], 'report ready', '3 findings'],
];
const ALL_DUE = 'Notify: pushover; ORCHESTRATOR: needs-owner+done; BUILDER: needs-owner+done; REVIEWER: needs-owner+done';
const TAG_OF = { BUILDER: BUILD_TAG, REVIEWER: CODE_TAG };
// One call for `role` and `action` with `flags` against a line that makes every event due; the messages the stub received.
async function messagesFor(role, action, flags, { notify = ALL_DUE } = {}) {
  const argv = role === 'ORCHESTRATOR'
    ? orchestrator(action, await config({ notify }), role, flags)
    : worker(role, action, await ticket({ tag: TAG_OF[role], notify }), flags);
  const outcome = await call(argv);
  return { ...outcome, messages: outcome.requests.map(request => new URLSearchParams(request.body).get('message')) };
}
// The whole message: role, phrase, then the tag (the project in the place of the tag for the orchestrator), the project, the count or cause.
const messageOf = (role, phrase, extra = null) => [role, phrase, ...(role === 'ORCHESTRATOR' ? ['acoder-demo_2'] : [TAG_OF[role], 'demo.run-1']),
  ...(extra === null ? [] : [extra])].join(' | ');

test('every id of every role gives its whole message, role, phrase and tag first, from the table of D-53', async () => {
  const pairs = Object.entries(EXPECTED_ACTIONS).flatMap(([action, { roles }]) => roles.map(role => `${role} ${action}`));
  assert.deepEqual([...new Set(DETAIL_ROWS.map(([role, action]) => `${role} ${action}`))].sort(), pairs.sort(), 'the rows cover every pair');
  for (const [role, action, flags, phrase, extra] of DETAIL_ROWS) {
    const { result, messages } = await messagesFor(role, action, flags);
    assert.deepEqual(result, SENT, `${role} ${action} ${flags}`);
    assert.deepEqual(messages, [messageOf(role, phrase, extra)], `${role} ${action} ${flags}`);
    assert.deepEqual(messages[0].split(' | ').slice(0, 3), [role, phrase, role === 'ORCHESTRATOR' ? 'acoder-demo_2' : TAG_OF[role]], 'who, what and the tag come first');
  }
});

test('a count from 0 to 999 follows the project, with the singular noun at 1 only', async () => {
  const counting = [['ORCHESTRATOR', 'decision', 'decision needed', ITEMS], ['ORCHESTRATOR', 'answer', 'answer needed', QUESTIONS],
    ['BUILDER', 'sheet', 'plan sheet ready', QUESTIONS], ['REVIEWER', 'sheet', 'plan sheet ready', QUESTIONS],
    ['REVIEWER', 'report-ready', 'report ready', FINDINGS]];
  for (const [role, action, phrase, { singular, plural }] of counting) {
    for (const [count, noun] of [['0', plural], ['1', singular], ['2', plural], ['10', plural], ['999', plural]]) {
      const { result, messages } = await messagesFor(role, action, ['--count', count]);
      assert.deepEqual(result, SENT, `${role} ${action} ${count}`);
      assert.deepEqual(messages, [messageOf(role, phrase, `${count} ${noun}`)], `${role} ${action} ${count}`);
    }
  }
});

// A refusal of step 1: exit 2 with the usage line, no request, no variable read.
async function assertRefused(role, action, flags, notify = ALL_DUE) {
  const label = `${role} ${action} ${JSON.stringify(flags)} ${notify}`;
  const { result, requests, reads } = await messagesFor(role, action, flags, { notify });
  assert.deepEqual(result, REFUSED, label);
  assert.equal(requests.length, 0, label);
  assert.deepEqual(reads, [], label);
}

test('a count that is not 0 to 999 in plain decimal digits is a usage error', async () => {
  for (const count of ['1000', '9999', '-1', '-0', '01', '00', '007', '1.5', '1.', '1e1', '', '+1', ' 1', '1 ', '0x1', '1,0', 'one', '\u0661',
    '1\n', '1\nfree text', '1\r\n2', 'free text\n1']) {
    await assertRefused('ORCHESTRATOR', 'decision', ['--count', count]);
    await assertRefused('REVIEWER', 'report-ready', ['--count', count]);
  }
});

test('a cause is one of the closed list; any other word is a usage error and never reaches the message', async () => {
  for (const cause of ['limit', 'Question', 'stop condition', 'stop', 'model-gate', 'sheet', 'no-progress', 'scope expansion', '',
    'toString', '__proto__', 'a free text message']) {
    await assertRefused('BUILDER', 'blocked', ['--cause', cause]);
    await assertRefused('REVIEWER', 'blocked', ['--cause', cause]);
  }
});

test('a flag on an id or role that does not take it, or a missing one where the id needs it, is a usage error', async () => {
  for (const [action, { roles, count, cause }] of Object.entries(EXPECTED_ACTIONS)) {
    for (const role of roles) {
      const own = flagsFor(action, role);
      if (!cause) await assertRefused(role, action, [...own, '--cause', 'other']);
      if (count[role] === null) await assertRefused(role, action, [...own, '--count', '1']);
      if (count[role] === null) await assertRefused(role, action, [...own, '--count', '0']);
      if (own.length > 0) await assertRefused(role, action, []);
    }
  }
  // Each flag at most once, and with a value.
  await assertRefused('ORCHESTRATOR', 'decision', ['--count', '1', '--count', '1']);
  await assertRefused('BUILDER', 'blocked', ['--cause', 'other', '--cause', 'other']);
  await assertRefused('BUILDER', 'blocked', ['--cause', 'other', '--count']);
});

test('the flags are checked in step 1: a bad count or cause is a usage error even under a declined or an off line', async () => {
  for (const notify of ['Notify: pushover; BUILDER: done', 'Notify: pushover', 'Notify: off', []]) {
    await assertRefused('ORCHESTRATOR', 'decision', ['--count', '1000'], notify);
    await assertRefused('ORCHESTRATOR', 'dispatch', ['--count', '1'], notify);
    await assertRefused('BUILDER', 'blocked', ['--cause', 'limit'], notify);
    await assertRefused('BUILDER', 'blocked', [], notify);
    await assertRefused('REVIEWER', 'report-ready', [], notify);
    await assertRefused('BUILDER', 'report-ready', ['--count', '1'], notify);
  }
});

// The longest tag the helper accepts (#61, the owner's decision of 2026-12-14): the largest N that keeps every message of every role,
// action, count and cause within 120 characters. The longest message is REVIEWER `plan sheet ready` with 999 questions, 49 characters
// without the tag and the project; the project is the tag without its shortest suffix `-S-R-FIX-r1` (11 characters), so the message is
// 49 + N + (N - 11) = 2N + 38 characters at worst, which is 120 at N = 41 and 122 at N = 42.
const TAG_LIMIT = 41;
const SHORTEST_SUFFIX = 11;
// The tag of `length` characters whose project is as long as the tag allows (the worst case of the message): `<project>-S-<B|R>-FIX-r1`.
const widest = (role, length) => `${'p'.repeat(length - SHORTEST_SUFFIX)}-S-${role === 'BUILDER' ? 'B' : 'R'}-FIX-r1`;

test('a message of 120 characters is sent; a tag one character longer than the limit is a usage error that sends nothing', async () => {
  // `REVIEWER | plan sheet ready | <tag> | <project> | 999 questions` with the widest tag of 41 characters is 120 characters; with a tag
  // of 42 it would be 122, and with a count of 0 it would be 120 again: the refusal is of the tag, not of the message.
  const tag = widest('REVIEWER', TAG_LIMIT);
  const project = tag.slice(0, -SHORTEST_SUFFIX);
  const path_ = await ticket({ tag, notify: ALL_DUE });
  const sent = await call(worker('REVIEWER', 'sheet', path_, ['--count', '999']));
  assert.deepEqual(sent.result, SENT);
  const message = new URLSearchParams(sent.requests[0].body).get('message');
  assert.equal(message, `REVIEWER | plan sheet ready | ${tag} | ${project} | 999 questions`);
  assert.equal(message.length, 120);
  const longer = await ticket({ tag: widest('REVIEWER', TAG_LIMIT + 1), notify: ALL_DUE });
  for (const count of ['0', '1', '10', '999']) {
    const { result, requests, reads } = await call(worker('REVIEWER', 'sheet', longer, ['--count', count]));
    assert.deepEqual(result, REFUSED, count);
    assert.equal(requests.length, 0, count);
    assert.deepEqual(reads, [], count);
  }
});

// ---- #61 (DoD-7): tests that need no port. The transport of `run` is replaced by a capture of the form body; the message
// builder, the bound and the refusals run for real, so the whole message is checked without a stub server. ----------------

// One call of `run` whose request is captured and answered as `status` or `error` say; returns the result, every form that would
// have been posted and the messages in them.
async function offline(argv, env = SECRETS, { status = 200, error = null } = {}) {
  const forms = [];
  const original = http.request;
  http.request = (url, settings, onResponse) => {
    const request = new EventEmitter();
    request.end = body => {
      forms.push(new URLSearchParams(body));
      setImmediate(() => (error === null ? onResponse({ statusCode: status }) : request.emit('error', error)));
    };
    request.destroy = () => {};
    return request;
  };
  try {
    const result = await run(argv, env, { endpoint: 'http://offline.invalid/1/messages.json', limitMs: 2000 });
    return { result, forms, messages: forms.map(form => form.get('message')) };
  } finally {
    http.request = original;
  }
}
const offlineFor = async (role, action, flags, { notify = ALL_DUE, tag = TAG_OF[role] } = {}) => offline(role === 'ORCHESTRATOR'
  ? orchestrator(action, await config({ notify }), role, flags)
  : worker(role, action, await ticket({ tag, notify }), flags));

test('the closed table of message forms: role, the phrase of the event and the tag first; project, count and cause after (DoD-7)', async () => {
  const forms = [
    ['F1', 'BUILDER', 'past-estimate', [], 'BUILDER | past estimate | demo.run-1-S3-B-BUILD-r4 | demo.run-1'],
    ['F2', 'REVIEWER', 'sheet', ['--count', '1'], 'REVIEWER | plan sheet ready | demo.run-1-S3-R-CODE-r7 | demo.run-1 | 1 question'],
    ['F3', 'BUILDER', 'blocked', ['--cause', 'scope'], 'BUILDER | blocked | demo.run-1-S3-B-BUILD-r4 | demo.run-1 | scope expansion'],
    ['F4', 'ORCHESTRATOR', 'stage-closed', [], 'ORCHESTRATOR | stage closed | acoder-demo_2'],
    ['F5', 'ORCHESTRATOR', 'decision', ['--count', '5'], 'ORCHESTRATOR | decision needed | acoder-demo_2 | 5 items'],
  ];
  for (const [form, role, action, flags, expected] of forms) {
    const { result, messages } = await offlineFor(role, action, flags);
    assert.deepEqual(result, SENT, form);
    assert.deepEqual(messages, [expected], form);
  }
});

test('every id of every role gives its whole message without a stub: who, what and the tag are the first fields (DoD-7)', async () => {
  const pairs = Object.entries(EXPECTED_ACTIONS).flatMap(([action, { roles }]) => roles.map(role => `${role} ${action}`));
  assert.deepEqual([...new Set(DETAIL_ROWS.map(([role, action]) => `${role} ${action}`))].sort(), pairs.sort(), 'the rows cover every pair');
  for (const [role, action, flags, phrase, extra] of DETAIL_ROWS) {
    const { result, messages } = await offlineFor(role, action, flags);
    const label = `${role} ${action} ${flags}`;
    assert.deepEqual(result, SENT, label);
    assert.deepEqual(messages, [messageOf(role, phrase, extra)], label);
    assert.ok(messages[0].startsWith(`${role} | ${phrase} | ${role === 'ORCHESTRATOR' ? 'acoder-demo_2' : TAG_OF[role]}`), `${label}: the first words`);
    assert.ok(!messages[0].split(' | ').includes('-'), `${label}: no placeholder tag`);
  }
});

test('a count from 0 to 999 follows the project without a stub, with the singular noun at 1 only', async () => {
  const counting = [['ORCHESTRATOR', 'decision', 'decision needed', ITEMS], ['ORCHESTRATOR', 'answer', 'answer needed', QUESTIONS],
    ['BUILDER', 'sheet', 'plan sheet ready', QUESTIONS], ['REVIEWER', 'sheet', 'plan sheet ready', QUESTIONS],
    ['REVIEWER', 'report-ready', 'report ready', FINDINGS]];
  for (const [role, action, phrase, { singular, plural }] of counting) {
    for (const [count, noun] of [['0', plural], ['1', singular], ['2', plural], ['10', plural], ['999', plural]]) {
      const { messages } = await offlineFor(role, action, ['--count', count]);
      assert.deepEqual(messages, [messageOf(role, phrase, `${count} ${noun}`)], `${role} ${action} ${count}`);
    }
  }
});

test('the bound is 120 characters: one of 120 is sent with a tag of the limit, a tag one longer is a usage error and is never cut, without a stub', async () => {
  const tag = widest('REVIEWER', TAG_LIMIT);
  const project = tag.slice(0, -SHORTEST_SUFFIX);
  const path_ = await ticket({ tag, notify: ALL_DUE });
  const sent = await offline(worker('REVIEWER', 'sheet', path_, ['--count', '999']));
  assert.deepEqual(sent.messages, [`REVIEWER | plan sheet ready | ${tag} | ${project} | 999 questions`]);
  assert.equal(sent.messages[0].length, 120);
  assert.equal((await offline(worker('REVIEWER', 'sheet', path_, ['--count', '1']))).messages[0].length, 117, 'a shorter message of the same tag is sent too');
  const longer = await ticket({ tag: widest('REVIEWER', TAG_LIMIT + 1), notify: ALL_DUE });
  for (const count of ['0', '1', '10', '999']) {
    const { result, forms } = await offline(worker('REVIEWER', 'sheet', longer, ['--count', count]));
    assert.deepEqual(result, REFUSED, count);
    assert.equal(forms.length, 0, `${count}: nothing is sent, not even a cut message`);
  }
  // The same limit holds for a cause and for a call that is not due: the refusal is a step-1 usage error.
  const long = await ticket({ tag: widest('BUILDER', TAG_LIMIT + 1), notify: 'Notify: off' });
  assert.deepEqual((await offline(worker('BUILDER', 'blocked', long, ['--cause', 'stop-rule']))).result, REFUSED);
});

// What each call of every worker role and action says at its longest: a count of 999, or each of the causes (the orchestrator's calls
// have no ticket tag, so their longest message has the longest folder name, 64 characters).
const callsOf = (action, role) => {
  const { count, cause } = EXPECTED_ACTIONS[action];
  if (cause) return Object.entries(EXPECTED_CAUSES).map(([name, phrase]) => ({ flags: ['--cause', name], extra: phrase }));
  const noun = count[role];
  return noun === null ? [{ flags: [], extra: null }] : [{ flags: ['--count', '999'], extra: `999 ${noun.plural}` }];
};
const wholeMessage = (role, phrase, tag, extra) => [role, phrase, tag, tag.slice(0, -SHORTEST_SUFFIX), ...(extra === null ? [] : [extra])].join(' | ');

test('a tag of exactly the limit is sent for the longest message of every role and action, all within 120 characters; one character more is refused (the table of the sheet of r11)', async () => {
  assert.equal(TAG_LIMIT, 41);
  let longest = 0;
  for (const [action, { phrase, roles }] of Object.entries(EXPECTED_ACTIONS)) {
    for (const role of roles.filter(name => name !== 'ORCHESTRATOR')) {
      const tag = widest(role, TAG_LIMIT);
      const refusedTag = widest(role, TAG_LIMIT + 1);
      assert.equal(tag.length, 41);
      for (const { flags, extra } of callsOf(action, role)) {
        const label = `${role} ${action} ${flags}`;
        const { result, messages } = await offline(worker(role, action, await ticket({ tag, notify: ALL_DUE }), flags));
        assert.deepEqual(result, SENT, label);
        assert.deepEqual(messages, [wholeMessage(role, phrase, tag, extra)], label);
        assert.ok(messages[0].length <= 120, `${label}: ${messages[0].length} characters`);
        longest = Math.max(longest, messages[0].length);
        const { result: refused, forms } = await offline(worker(role, action, await ticket({ tag: refusedTag, notify: ALL_DUE }), flags));
        assert.deepEqual(refused, REFUSED, `${label}: a tag of 42 characters`);
        assert.equal(forms.length, 0, `${label}: nothing is sent for a tag of 42 characters`);
      }
    }
  }
  assert.equal(longest, 120, 'the limit is the largest that keeps every message within 120: one message of the table is exactly 120');
  // The orchestrator has no ticket tag: its longest messages (a folder name of 64 characters) are within the bound without the limit.
  for (const [action, { phrase }] of Object.entries(EXPECTED_ACTIONS).filter(([, { roles }]) => roles.includes('ORCHESTRATOR'))) {
    for (const { flags, extra } of callsOf(action, 'ORCHESTRATOR')) {
      const folder = 'f'.repeat(64);
      const { result, messages } = await offline(orchestrator(action, await config({ notify: ALL_DUE, folder }), 'ORCHESTRATOR', flags));
      assert.deepEqual(result, SENT, `ORCHESTRATOR ${action}`);
      assert.deepEqual(messages, [['ORCHESTRATOR', phrase, folder, ...(extra === null ? [] : [extra])].join(' | ')], `ORCHESTRATOR ${action}`);
      assert.ok(messages[0].length <= 120, `ORCHESTRATOR ${action}: ${messages[0].length} characters`);
    }
  }
});

test('the limit is on the tag, whatever its shape and whatever its message: 41 characters are sent, 42 are refused, with no read of the environment', async () => {
  const shapes = [length => widest('BUILDER', length), length => `p-${'S'.repeat(length - 13)}-B-BUILD-r1`,
    length => `${'q'.repeat(length - 16)}-S3-B-PREPARE-r9`];
  for (const shape of shapes) {
    const accepted = shape(TAG_LIMIT);
    const over = shape(TAG_LIMIT + 1);
    assert.equal(accepted.length, 41);
    assert.equal(over.length, 42);
    assert.deepEqual((await offline(worker('BUILDER', 'past-estimate', await ticket({ tag: accepted, notify: ALL_DUE })))).result, SENT, accepted);
    const recorded = recording(SECRETS);
    const refused = await offline(worker('BUILDER', 'past-estimate', await ticket({ tag: over, notify: ALL_DUE })), recorded.env);
    assert.deepEqual(refused.result, REFUSED, over);
    assert.equal(refused.forms.length, 0, over);
    assert.deepEqual(recorded.reads, [], over);
  }
});

// The longest message of each role and action with a tag of the usual shape at its longest usual size: a project of 16
// characters, stage S12, the longest mode, round 999, the largest count and the longest cause (the sheet of r10 shows it).
const LONGEST = {
  ORCHESTRATOR: { decision: 61, dispatch: 51, 'stage-closed': 46, 'run-complete': 46, answer: 63 },
  BUILDER: { 'model-gate': 90, blocked: 96, sheet: 103, 'no-progress': 91, 'past-estimate': 84, 'report-ready': 83 },
  REVIEWER: { 'model-gate': 91, blocked: 97, sheet: 104, 'no-progress': 92, 'past-estimate': 85, 'report-ready': 99 },
};
test('the longest message of every role and action, with the longest usual tag, is within the bound (the table of the sheet)', async () => {
  const project = 'p'.repeat(16);
  for (const [action, { roles, count, cause }] of Object.entries(EXPECTED_ACTIONS)) {
    for (const role of roles) {
      const variants = cause ? Object.keys(EXPECTED_CAUSES).map(name => ['--cause', name])
        : count[role] === null ? [[]] : [['--count', '999']];
      const longest = [];
      for (const flags of variants) {
        const tag = `${project}-S12-${role === 'BUILDER' ? 'B' : 'R'}-CONFIRM_FIX-r999`;
        const argv = role === 'ORCHESTRATOR'
          ? orchestrator(action, await config({ notify: ALL_DUE, folder: project }), role, flags)
          : worker(role, action, await ticket({ tag, notify: ALL_DUE }), flags);
        const { result, messages } = await offline(argv);
        assert.deepEqual(result, SENT, `${role} ${action} ${flags}`);
        longest.push(messages[0].length);
      }
      assert.equal(Math.max(...longest), LONGEST[role][action], `${role} ${action}`);
      assert.ok(Math.max(...longest) <= 120, `${role} ${action} is within the bound`);
    }
  }
  assert.deepEqual(Object.fromEntries(Object.entries(LONGEST).map(([role, table]) => [role, Object.keys(table).length])), { ORCHESTRATOR: 5, BUILDER: 6, REVIEWER: 6 });
});

test('v0.4.5 S4 (Q5): the id of a container run without a run record left with the container path: it is a usage error that sends nothing', async () => {
  for (const role of ['ORCHESTRATOR', 'BUILDER', 'REVIEWER']) {
    const argv = role === 'ORCHESTRATOR'
      ? orchestrator('process-ended', await config({ notify: ALL_DUE }), role, [])
      : worker(role, 'process-ended', await ticket({ tag: `demo-S1-${role === 'BUILDER' ? 'B' : 'R'}-BUILD-r1`, notify: ALL_DUE }), []);
    const { result, forms } = await offline(argv);
    assert.deepEqual(result, REFUSED, role);
    assert.equal(forms.length, 0, role);
  }
});

// ---- #61 (DoD-7): the refusal of two `Notify:` lines names where they are ---------------------------------------------

const TEXT_OF_LINES = 'Notify: pushover; BUILDER: needs-owner+done; REVIEWER: off';
async function duplicateOutcome(argv) {
  const recorded = recording(SECRETS);
  const { result, forms } = await offline(argv, recorded.env);
  return { result, forms, reads: recorded.reads };
}

test('two `Notify:` lines: the refusal declines both and names the first two line numbers, never the text of a line (DoD-7)', async () => {
  const cases = [
    ['two header lines in a row', { notify: ['Notify: off', 'Notify: off'] }, 5, 6],
    ['a line of another kind between them', { notify: ['Notify: off', 'Estimate: 3 tool calls', 'Notify: off'] }, 5, 7],
    ['three lines: the first two', { notify: ['Notify: off', 'Notify: off', 'Notify: off'] }, 5, 6],
    ['an indented line is not one of them', { notify: ['Notify: off', ' Notify: off', 'Notify: off'] }, 5, 7],
    ['a line of other spelling is not one of them', { notify: ['notify: off', 'Notify: off', 'Notify : off', 'Notify: off'] }, 6, 8],
    ['the text of the lines is not printed', { notify: [TEXT_OF_LINES, TEXT_OF_LINES] }, 5, 6],
    ['CRLF line ends', { notify: ['Notify: off', 'Notify: off'], eol: '\r\n' }, 5, 6],
  ];
  for (const [label, fields, first, second] of cases) {
    const { result, forms, reads } = await duplicateOutcome(worker('BUILDER', 'blocked', await ticket(fields)));
    assert.deepEqual(result, declined(`duplicate-line (lines ${first} and ${second})`), label);
    assert.equal(forms.length, 0, label);
    assert.deepEqual(reads, [], `${label}: no variable is read`);
    assert.ok(!result.stdout.includes('pushover') && !result.stdout.includes('needs-owner'), `${label}: no text of a line`);
  }
});

test('two `Notify:` lines: a line outside the part that is read is not counted or numbered (DoD-7)', async () => {
  // Header of a ticket: a third line after the first empty line is not one of them; one line in the header and one in the body is no duplicate.
  let outcome = await duplicateOutcome(worker('BUILDER', 'blocked', await ticket({ notify: ['Notify: off', 'Notify: off'], rest: ['Notify: off'] })));
  assert.deepEqual(outcome.result, declined('duplicate-line (lines 5 and 6)'), 'a third line in the body');
  outcome = await duplicateOutcome(worker('BUILDER', 'blocked', await ticket({ notify: ['Notify: off'], rest: ['Notify: off'] })));
  assert.deepEqual(outcome.result, QUIET, 'one in the header and one in the body is no duplicate');
  // A saved configuration: counted from line 1 of the file, above the first CURRENT STATE line only.
  const rows = [[['PROJECT', 'Notify: off', 'Mailbox: m', 'Notify: off', CURRENT_STATE, 'Notify: off'], 'duplicate-line (lines 2 and 4)'],
    [['PROJECT', '', '', 'Notify: off', 'Rules: none', '', 'Notify: off', 'Notify: off', CURRENT_STATE, 'Notify: off'], 'duplicate-line (lines 4 and 7)'],
    [['Notify: off', 'Notify: off'], 'duplicate-line (lines 1 and 2)'],
    [['PROJECT', 'Notify: off', CURRENT_STATE, 'Notify: off', 'Notify: off'], null]];
  for (const [content, expected] of rows) {
    for (const eol of ['\n', '\r\n']) {
      const argv = orchestrator('dispatch', await file(PROJECT_FOLDER, [...content, ''].join(eol)));
      outcome = await duplicateOutcome(argv);
      assert.deepEqual(outcome.result, expected === null ? QUIET : declined(expected), JSON.stringify([content, eol]));
      assert.equal(outcome.forms.length, 0);
    }
  }
});

test('the first two duplicate Notify lines are named with more than three lines and no final line break', async () => {
  const target = await file(PROJECT_FOLDER, ['PROJECT', 'Notify: off', 'Notify: off', 'Rules: x', 'Notify: off', 'Notify: off'].join('\n'));
  const outcome = await duplicateOutcome(orchestrator('dispatch', target));
  assert.deepEqual(outcome.result, declined('duplicate-line (lines 2 and 3)'));
  assert.equal(outcome.forms.length, 0);
});

test('every other refusal reason keeps its line, with the reason alone, from a ticket and from a configuration (DoD-7)', async () => {
  const rows = [['Notify:', 'empty-value'], ['Notify: Pushover', 'unknown-base'], ['Notify: off; BUILDER: needs-owner', 'overrides-after-off'],
    ['Notify: pushover;', 'empty-part'], ['Notify: pushover; BUILDER', 'missing-setting'], ['Notify: pushover; builder: off', 'unknown-role'],
    ['Notify: pushover; BUILDER: done', 'unknown-setting'], ['Notify: pushover; BUILDER: off; BUILDER: off', 'duplicate-role']];
  assert.deepEqual(rows.map(([, reason]) => reason), EXPECTED_REASONS.slice(1), 'every reason but duplicate-line');
  for (const [line, reason] of rows) {
    for (const argv of [worker('BUILDER', 'blocked', await ticket({ notify: line })), orchestrator('dispatch', await config({ notify: line }))]) {
      const outcome = await duplicateOutcome(argv);
      assert.deepEqual(outcome.result, declined(reason), line);
      assert.equal(outcome.result.stdout, `notify: line not used: ${reason}\n`);
    }
  }
});

// ---- #61 (DoD-7, requirement 3): no token or key in any output ------------------------------------------------------------

const MARKERS = { [TOKEN_NAME]: 'MARKER-TOKEN-NOT-A-REAL-VALUE', [USER_NAME]: 'MARKER-USER-NOT-A-REAL-VALUE' };
const marked = texts => texts.filter(text => Object.values(MARKERS).some(value => String(text).includes(value))).length;

test('with the two variables set to marker strings, no message, refusal line or error line holds either marker (in process)', async () => {
  const seen = [];
  for (const [role, action, flags] of DETAIL_ROWS) {
    const outcome = await offlineFor(role, action, flags);
    seen.push(...outcome.messages, ...outcome.forms.map(form => [form.get('priority'), form.get('message')]).flat(), outcome.result.stdout);
    const withMarkers = await offline(role === 'ORCHESTRATOR'
      ? orchestrator(action, await config({ notify: ALL_DUE }), role, flags) : worker(role, action, await ticket({ tag: TAG_OF[role], notify: ALL_DUE }), flags), MARKERS);
    assert.deepEqual(withMarkers.result, SENT, `${role} ${action}`);
    assert.equal(withMarkers.forms.length, 1);
    assert.equal(withMarkers.forms[0].get('token'), MARKERS[TOKEN_NAME], 'the markers are the values that are sent');
    seen.push(withMarkers.forms[0].get('message'), withMarkers.result.stdout);
  }
  const path_ = await ticket({ notify: ALL_DUE });
  const refusals = [['--role', 'BUILDER'], ['--role', 'BUILDER', '--action', 'decision', '--ticket', path_], worker('BUILDER', 'sheet', path_, ['--count', '1000']),
    worker('BUILDER', 'blocked', path_, ['--cause', MARKERS[TOKEN_NAME]]), worker('BUILDER', 'sheet', path_, ['--count', MARKERS[USER_NAME]])];
  for (const argv of refusals) seen.push((await offline(argv, MARKERS)).result.stdout);
  for (const notify of ['Notify: off', 'Notify: pushover; BUILDER: done', ['Notify: off', 'Notify: off'], 'Notify: pushover; BUILDER: needs-owner']) {
    seen.push((await offline(worker('BUILDER', 'report-ready', await ticket({ notify })), MARKERS)).result.stdout);
  }
  for (const missing of [{ [TOKEN_NAME]: MARKERS[TOKEN_NAME] }, { [USER_NAME]: MARKERS[USER_NAME] }, { [TOKEN_NAME]: MARKERS[TOKEN_NAME], [USER_NAME]: '' }]) {
    const { result } = await offline(worker('BUILDER', 'blocked', path_, ['--cause', 'other']), missing);
    assert.equal(result.exitCode, 3);
    seen.push(result.stdout);
  }
  // Every failure of a send: a status, a timeout-like error whose message holds the markers, an error with a code, one without.
  const text = `${MARKERS[TOKEN_NAME]} ${MARKERS[USER_NAME]}`;
  for (const behavior of [{ status: 401 }, { status: 500 }, { error: Object.assign(new Error(text), { code: 'ECONNREFUSED' }) },
    { error: new Error(text) }, { error: Object.assign(new Error(text), { code: text }) }]) {
    const { result } = await offline(worker('BUILDER', 'blocked', path_, ['--cause', 'other']), MARKERS, behavior);
    assert.equal(result.exitCode, 4);
    seen.push(result.stdout);
  }
  assert.ok(seen.length > 60, 'the outputs were collected');
  assert.equal(marked(seen), 0, 'a marker reached a message, a refusal line or an error line');
  assert.equal(marked([...seen, ...await contents(MAILBOX)]), 0, 'no marker in a file of the mailbox');
});

test('with the two variables set to marker strings, the command line prints neither marker and writes none', async () => {
  const usage = await ticket({ notify: 'Notify: pushover; BUILDER: needs-owner+done' });
  const duplicate = await ticket({ notify: ['Notify: off', 'Notify: off'] });
  const declinedTicket = await ticket({ notify: 'Notify: pushover; BUILDER: done' });
  const quiet = await ticket({ notify: 'Notify: pushover; BUILDER: needs-owner' });
  // A due call with both markers set would reach the real endpoint: every call with both set is a usage error, declined or not
  // due (`report-ready` under `needs-owner`), and a call with one variable set stops at step 4, before any network call.
  const both = { HOME, ...MARKERS };
  const cases = [
    [[], both, { code: 2, stdout: USAGE, stderr: '' }],
    [worker('BUILDER', 'sheet', usage, ['--count', MARKERS[USER_NAME]]), both, { code: 2, stdout: USAGE, stderr: '' }],
    [worker('BUILDER', 'blocked', usage, ['--cause', MARKERS[TOKEN_NAME]]), both, { code: 2, stdout: USAGE, stderr: '' }],
    [worker('BUILDER', 'blocked', duplicate, ['--cause', 'other']), both, { code: 0, stdout: 'notify: line not used: duplicate-line (lines 5 and 6)\n', stderr: '' }],
    [worker('BUILDER', 'blocked', declinedTicket, ['--cause', 'other']), both, { code: 0, stdout: 'notify: line not used: unknown-setting\n', stderr: '' }],
    [worker('BUILDER', 'report-ready', quiet), both, { code: 0, stdout: '', stderr: '' }],
    [worker('BUILDER', 'blocked', usage, ['--cause', 'other']), { HOME, [TOKEN_NAME]: MARKERS[TOKEN_NAME] },
      { code: 3, stdout: `notify: not sent: ${USER_NAME} not set\n`, stderr: '' }],
    [worker('BUILDER', 'blocked', usage, ['--cause', 'other']), { HOME, [USER_NAME]: MARKERS[USER_NAME] },
      { code: 3, stdout: `notify: not sent: ${TOKEN_NAME} not set\n`, stderr: '' }],
  ];
  for (const [args, environment, expected] of cases) {
    const outcome = await cli(args, environment);
    assert.deepEqual(outcome, expected, JSON.stringify(args));
    assert.equal(marked([outcome.stdout, outcome.stderr, ...await contents(HOME), ...await contents(MAILBOX)]), 0, 'a marker was printed or stored');
  }
});

// ---- C3.2 and A4: each event against each setting -------------------------------------------------------------------

const isDue = (event, setting) => (event === 'needs-owner' ? setting !== 'off' : setting === 'needs-owner+done');

test('every action of every allowed role against every setting: a due event sends one request, any other sends none and reads nothing', async () => {
  for (const [action, { roles, event }] of Object.entries(EXPECTED_ACTIONS)) {
    for (const role of roles) {
      for (const setting of SETTINGS) {
        const line = `Notify: pushover; ${role}: ${setting}`;
        const argv = role === 'ORCHESTRATOR'
          ? orchestrator(action, await config({ notify: line }))
          : worker(role, action, await ticket({ tag: role === 'BUILDER' ? BUILD_TAG : CODE_TAG, notify: line }));
        const { result, requests, reads } = await call(argv);
        const label = `${role} ${action} ${setting}`;
        if (isDue(event, setting)) {
          assert.deepEqual(result, SENT, label);
          assert.equal(requests.length, 1, label);
          assert.deepEqual(reads, [TOKEN_NAME, USER_NAME], `${label}: the variables are read at the send step only`);
        } else {
          assert.deepEqual(result, QUIET, label);
          assert.equal(requests.length, 0, label);
          assert.deepEqual(reads, [], `${label}: nothing due reads no variable`);
        }
      }
    }
  }
});

test('a role the line does not name gets needs-owner; `pushover` alone sends needs-owner events and not done', async () => {
  const cases = [
    ['Notify: pushover; REVIEWER: off', 'BUILDER', 'blocked', SENT],
    ['Notify: pushover; REVIEWER: needs-owner+done', 'BUILDER', 'report-ready', QUIET],
    ['Notify: pushover; BUILDER: needs-owner+done', 'REVIEWER', 'report-ready', QUIET],
    ['Notify: pushover; BUILDER: off', 'REVIEWER', 'sheet', SENT],
    ['Notify: pushover', 'BUILDER', 'blocked', SENT],
    ['Notify: pushover', 'BUILDER', 'report-ready', QUIET],
    ['Notify: off', 'BUILDER', 'blocked', QUIET],
    ['Notify: none', 'REVIEWER', 'no-progress', QUIET],
    [[], 'BUILDER', 'blocked', QUIET],
  ];
  for (const [notify, role, action, expected] of cases) {
    const { result, requests } = await call(worker(role, action, await ticket({ tag: role === 'BUILDER' ? BUILD_TAG : CODE_TAG, notify })));
    assert.deepEqual(result, expected, `${notify} ${role} ${action}`);
    assert.equal(requests.length, expected === SENT ? 1 : 0, `${notify} ${role} ${action}`);
  }
  for (const [notify, expected] of [['Notify: pushover; BUILDER: off', SENT], ['Notify: pushover; ORCHESTRATOR: off', QUIET], ['Notify: off', QUIET], [[], QUIET]]) {
    const { result, requests } = await call(orchestrator('dispatch', await config({ notify })));
    assert.deepEqual(result, expected, `orchestrator ${notify}`);
    assert.equal(requests.length, expected === SENT ? 1 : 0, `orchestrator ${notify}`);
  }
});

test('a declined line is reported with its reason, sends nothing and reads no variable', async () => {
  const cases = [
    [{ notify: ['Notify: pushover', 'Notify: pushover; BUILDER: needs-owner+done'] }, 'duplicate-line (lines 5 and 6)'],
    [{ notify: 'Notify: pushover; builder: needs-owner+done' }, 'unknown-role'],
    [{ notify: 'Notify: off; BUILDER: needs-owner+done' }, 'overrides-after-off'],
    [{ notify: 'Notify:' }, 'empty-value'],
  ];
  for (const [fields, reason] of cases) {
    const { result, requests, reads } = await call(worker('BUILDER', 'blocked', await ticket(fields)));
    assert.deepEqual(result, declined(reason), reason);
    assert.equal(requests.length, 0, reason);
    assert.deepEqual(reads, [], reason);
  }
  const { result, requests } = await call(orchestrator('decision', await config({ notify: ['Notify: pushover', 'Notify: off'] })));
  assert.deepEqual(result, declined('duplicate-line (lines 4 and 5)'), 'two lines in a saved configuration');
  assert.equal(requests.length, 0);
});

test('the header block ends at the first empty line: a `Notify:` line after it does not count (Q1)', async () => {
  const later = await ticket({ rest: ['Notify: pushover; BUILDER: needs-owner+done'] });
  let outcome = await call(worker('BUILDER', 'report-ready', later));
  assert.deepEqual(outcome.result, QUIET, 'a line in the body');
  assert.equal(outcome.requests.length, 0);
  const both = await ticket({ notify: 'Notify: off', rest: ['Notify: pushover; BUILDER: needs-owner+done'] });
  outcome = await call(worker('BUILDER', 'report-ready', both));
  assert.deepEqual(outcome.result, QUIET, 'a header line and a body line are not two lines');
  // A file without an empty line: the header block runs to the end of the file.
  const whole = await file('S3', `TICKET ${BUILD_TAG}\nTo: BUILDER\nNotify: pushover; BUILDER: needs-owner+done`);
  outcome = await call(worker('BUILDER', 'report-ready', whole));
  assert.deepEqual(outcome.result, SENT, 'no empty line');
  // Carriage returns at the line ends do not change the result.
  const crlf = await ticket({ notify: 'Notify: pushover; BUILDER: needs-owner+done', eol: '\r\n' });
  outcome = await call(worker('BUILDER', 'report-ready', crlf));
  assert.deepEqual(outcome.result, SENT, 'CRLF line ends');
  // CRLF line ends: the header block still ends at the first empty line, so a body line does not count.
  const crlfBody = await ticket({ notify: 'Notify: off', eol: '\r\n', rest: ['Notify: pushover; BUILDER: needs-owner+done'] });
  outcome = await call(worker('BUILDER', 'report-ready', crlfBody));
  assert.deepEqual(outcome.result, QUIET, 'CRLF line ends: a body line after the empty line does not count');
  assert.equal(outcome.requests.length, 0);
});

// F1 of review r18 (D-55): a saved configuration is read only up to its CURRENT STATE line, a line that starts with
// `CURRENT STATE` followed by a space, a tab, `(` or the end of the line; the whole file when there is none.
const CURRENT_STATE = 'CURRENT STATE (the orchestrator refreshes only these lines at a stage close; leave them as they are)';
const saved = (setting, cut, after, eol = '\n') => file(PROJECT_FOLDER, ['PROJECT', '', 'Run type: DIRECTED', ...[setting].flat(), '', cut,
  '  Branch: example', '', 'Additional notes after the configuration:', '', '~~~text', after, '~~~', ''].join(eol));

test('the orchestrator uses its PROJECT Notify line and ignores a Notify line after CURRENT STATE (F1 of r18)', async () => {
  for (const [setting, expected] of [[[], QUIET], ['Notify: off', QUIET], ['Notify: pushover', SENT]]) {
    const { result, requests } = await call(orchestrator('dispatch', await saved(setting, CURRENT_STATE, 'Notify: pushover')));
    assert.deepEqual(result, expected, `PROJECT setting: ${[setting].flat()[0] ?? 'absent'}`);
    assert.equal(requests.length, expected === SENT ? 1 : 0, `PROJECT setting: ${[setting].flat()[0] ?? 'absent'}`);
  }
});

test('the CURRENT STATE line ends the part that is read, in each of its forms; any other line does not (F1 of r18)', async () => {
  // A line after the cut does not count, so `Notify: off` there is not a second line and the PROJECT line sends.
  for (const eol of ['\n', '\r\n']) {
    for (const cut of ['CURRENT STATE', CURRENT_STATE, 'CURRENT STATE ', 'CURRENT STATE\t(refreshed at a stage close)', 'CURRENT STATE\t',
      'CURRENT STATE(refreshed at a stage close)']) {
      const { result, requests } = await call(orchestrator('dispatch', await saved('Notify: pushover', cut, 'Notify: off', eol)));
      assert.deepEqual(result, SENT, `${JSON.stringify(cut)} with ${JSON.stringify(eol)}`);
      assert.equal(requests.length, 1, `${JSON.stringify(cut)} with ${JSON.stringify(eol)}`);
    }
  }
  // A line that is not the CURRENT STATE line ends nothing: the line after it counts, and two lines are declined.
  for (const other of ['CURRENT STATEMENT', 'CURRENT STATES', 'CURRENT STATE:', 'CURRENT STATE-1', ' CURRENT STATE', '\tCURRENT STATE',
    '## CURRENT STATE', 'Notes: CURRENT STATE (the orchestrator refreshes)', 'current state', 'Current State', 'CURRENT  STATE', 'CURRENT\tSTATE']) {
    const { result, requests, reads } = await call(orchestrator('dispatch', await saved('Notify: pushover', other, 'Notify: off')));
    assert.deepEqual(result, declined('duplicate-line (lines 4 and 12)'), JSON.stringify(other));
    assert.equal(requests.length, 0, JSON.stringify(other));
    assert.deepEqual(reads, [], JSON.stringify(other));
  }
  // Without a CURRENT STATE line the whole file is read: an empty line does not end it, and a line at the end counts.
  let outcome = await call(orchestrator('dispatch', await saved([], 'Notes without the state block.', 'Notify: pushover')));
  assert.deepEqual(outcome.result, SENT, 'no CURRENT STATE line: the whole file');
  assert.equal(outcome.requests.length, 1);
  // The first CURRENT STATE line ends the part that is read; a second one changes nothing.
  outcome = await call(orchestrator('dispatch', await file(PROJECT_FOLDER,
    ['PROJECT', 'Notify: pushover', CURRENT_STATE, 'Notify: off', CURRENT_STATE, 'Notes.', ''].join('\n'))));
  assert.deepEqual(outcome.result, SENT, 'the first CURRENT STATE line is the cut');
  // A ticket is not cut at a CURRENT STATE line: its header block ends at the first empty line only.
  const header = await file('S3', [`TICKET ${BUILD_TAG}`, 'To: BUILDER', CURRENT_STATE, 'Notify: pushover; BUILDER: needs-owner+done', '',
    'Body.', ''].join('\n'));
  outcome = await call(worker('BUILDER', 'report-ready', header));
  assert.deepEqual(outcome.result, SENT, 'a ticket header is read to its first empty line');
});

// N1 of review r20 (D-56): the three edges of the cut that no test held, the white space after CURRENT STATE, a CURRENT
// STATE line on the first line of the file, and one near the end of a file with no final line break.
test('only a space, a tab, `(` or the end of the line after CURRENT STATE makes the cut; other white space does not (N1 of r20)', async () => {
  for (const other of ['CURRENT STATE (the orchestrator refreshes)', 'CURRENT STATE ', 'CURRENT STATE\f', 'CURRENT STATE\f(refreshed)',
    'CURRENT STATE\v', 'CURRENT STATE (refreshed)', 'CURRENT STATE\r\r']) {
    const { result, requests, reads } = await call(orchestrator('dispatch', await saved('Notify: pushover', other, 'Notify: off')));
    assert.deepEqual(result, declined('duplicate-line (lines 4 and 12)'), JSON.stringify(other));
    assert.equal(requests.length, 0, JSON.stringify(other));
    assert.deepEqual(reads, [], JSON.stringify(other));
  }
});

test('a CURRENT STATE line on the first line of the file is the cut: nothing is read (N1 of r20)', async () => {
  for (const eol of ['\n', '\r\n']) {
    for (const cut of ['CURRENT STATE', CURRENT_STATE]) {
      const { result, requests, reads } = await call(orchestrator('dispatch', await file(PROJECT_FOLDER,
        [cut, 'Notify: pushover', ''].join(eol))));
      assert.deepEqual(result, QUIET, `${JSON.stringify(cut)} with ${JSON.stringify(eol)}`);
      assert.equal(requests.length, 0, `${JSON.stringify(cut)} with ${JSON.stringify(eol)}`);
      assert.deepEqual(reads, [], `${JSON.stringify(cut)} with ${JSON.stringify(eol)}`);
    }
  }
});

test('a CURRENT STATE line near the end of a file with no final line break is the cut (N1 of r20)', async () => {
  for (const eol of ['\n', '\r\n']) {
    for (const cut of ['CURRENT STATE', CURRENT_STATE]) {
      // The CURRENT STATE line is the last but one line and the file does not end with a line break: the last line does not count.
      let outcome = await call(orchestrator('dispatch', await file(PROJECT_FOLDER, ['PROJECT', 'Notify: pushover', cut, 'Notify: off'].join(eol))));
      assert.deepEqual(outcome.result, SENT, `${JSON.stringify(cut)} with ${JSON.stringify(eol)}, one line after it`);
      assert.equal(outcome.requests.length, 1, `${JSON.stringify(cut)} with ${JSON.stringify(eol)}, one line after it`);
      // A file that is only the CURRENT STATE line and one line after it: nothing is read.
      outcome = await call(orchestrator('dispatch', await file(PROJECT_FOLDER, [cut, 'Notify: pushover'].join(eol))));
      assert.deepEqual(outcome.result, QUIET, `${JSON.stringify(cut)} with ${JSON.stringify(eol)}, first and last but one`);
      assert.equal(outcome.requests.length, 0, `${JSON.stringify(cut)} with ${JSON.stringify(eol)}, first and last but one`);
    }
  }
});

test('a line that does not begin at the first column with exactly `Notify:` is not read and gives no message (D-52 Q1, F3 of r16)', async () => {
  for (const notify of [' Notify: pushover', 'notify: pushover', 'Notify : pushover', 'NOTIFY: pushover', '\tNotify: pushover']) {
    const { result, requests, reads } = await call(orchestrator('dispatch', await config({ notify })));
    assert.deepEqual(result, QUIET, notify);
    assert.equal(requests.length, 0, notify);
    assert.deepEqual(reads, [], notify);
  }
});

// ---- Step 1: the arguments (A2 to A4, Q7) ---------------------------------------------------------------------------

test('every malformed command line is a usage error that sends nothing and reads no variable', async () => {
  const good = await ticket({ notify: 'Notify: pushover; BUILDER: needs-owner+done' });
  const goodConfig = await config({ notify: 'Notify: pushover; ORCHESTRATOR: needs-owner+done' });
  const cases = [
    [],
    ['--role', 'BUILDER'],
    ['--role', 'BUILDER', '--action', 'model-gate'],
    ['--role', 'BUILDER', '--action', 'model-gate', '--ticket'],
    ['--role', 'BUILDER', '--action', 'model-gate', '--ticket', good, '--ticket', good],
    ['--role', 'BUILDER', '--role', 'BUILDER', '--action', 'model-gate', '--ticket', good],
    ['--role', 'BUILDER', '--action', 'model-gate', '--action', 'model-gate', '--ticket', good],
    ['--role', 'BUILDER', '--action', 'model-gate', '--ticket', good, '--config', goodConfig],
    ['--role', 'BUILDER', '--action', 'model-gate', '--ticket', good, '--extra', 'x'],
    ['--role', 'BUILDER', '--action', 'model-gate', '--ticket', good, 'stray'],
    ['--role', 'BUILDER', '--action', 'model-gate', '--notify', 'pushover'],
    ['--role', 'builder', '--action', 'model-gate', '--ticket', good],
    ['--role', 'TESTER', '--action', 'model-gate', '--ticket', good],
    ['--role', 'BUILDER', '--action', 'Blocked', '--ticket', good],
    ['--role', 'BUILDER', '--action', 'report ready', '--ticket', good],
    ['--role', 'BUILDER', '--action', 'a free text message', '--ticket', good],
    ['--role', 'BUILDER', '--action', 'toString', '--ticket', good],
    ['--role', 'BUILDER', '--action', '__proto__', '--ticket', good],
    ['--role', 'BUILDER', '--action', 'model-gate', '--ticket', path.join(MAILBOX, 'missing.md')],
    ['--role', 'BUILDER', '--action', 'model-gate', '--ticket', MAILBOX],
    ['--role', 'ORCHESTRATOR', '--action', 'dispatch', '--config', path.join(MAILBOX, PROJECT_FOLDER, 'missing.md')],
    ['--role', 'BUILDER', '--action', 'model-gate', '--count', '1', '--ticket', good, 'stray'],
    ['--role', 'BUILDER', '--action', 'model-gate', '--Count', '1', '--ticket', good],
  ];
  for (const argv of cases) {
    const { result, requests, reads } = await call(argv);
    assert.deepEqual(result, REFUSED, JSON.stringify(argv));
    assert.equal(requests.length, 0, JSON.stringify(argv));
    assert.deepEqual(reads, [], JSON.stringify(argv));
  }
});

test('every action and role pair outside the table is a usage error', async () => {
  for (const [action, { roles }] of Object.entries(EXPECTED_ACTIONS)) {
    for (const role of ROLES.filter(name => !roles.includes(name))) {
      const line = `Notify: pushover; ${role}: needs-owner+done`;
      const argv = role === 'ORCHESTRATOR'
        ? orchestrator(action, await config({ notify: line }))
        : worker(role, action, await ticket({ tag: role === 'BUILDER' ? BUILD_TAG : CODE_TAG, notify: line }));
      const { result, requests, reads } = await call(argv);
      assert.deepEqual(result, REFUSED, `${role} ${action}`);
      assert.equal(requests.length, 0, `${role} ${action}`);
      assert.deepEqual(reads, [], `${role} ${action}`);
    }
  }
});

test('the ticket form: line 1 is `TICKET <tag>`, the tag fits the pattern and the length, and its role letter is the role', async () => {
  const line = 'Notify: pushover; BUILDER: needs-owner+done; REVIEWER: needs-owner+done';
  // A tag of `length` characters with a short project, so that the message stays short (C4); the longest tag is TAG_LIMIT (41, #61).
  const long = length => `p-${'S'.repeat(length - 13)}-B-BUILD-r1`;
  const accepted = [
    ['BUILDER', { tag: long(TAG_LIMIT) }],
    ['BUILDER', { tag: 'a-1-B-PREPARE-r9' }],
    ['REVIEWER', { tag: 'proj.x_y-S2-R-CONFIRM_FIX-r12' }],
    ['REVIEWER', { tag: 'p-S1-R-DIGEST-r1' }],
    ['BUILDER', { tag: 'p-q-S1-B-SURVEY-r1' }],
  ];
  for (const [role, fields] of accepted) {
    const { result } = await call(worker(role, 'report-ready', await ticket({ ...fields, notify: line })));
    assert.deepEqual(result, SENT, fields.tag);
    assert.ok(fields.tag.length <= TAG_LIMIT, fields.tag);
  }
  const refused = [
    ['BUILDER', { tag: long(TAG_LIMIT + 1) }],
    ['BUILDER', { tag: 'acoder/x-S3-B-BUILD-r1' }],
    ['BUILDER', { tag: 'acoder x-S3-B-BUILD-r1' }],
    ['BUILDER', { tag: 'acoder-S3-B-BUILD-r0' }],
    ['BUILDER', { tag: 'acoder-S3-B-BUILD-r01' }],
    ['BUILDER', { tag: 'acoder-S3-B-REVIEW-r1' }],
    ['BUILDER', { tag: 'acoder-S3-X-BUILD-r1' }],
    ['BUILDER', { tag: '-S3-B-BUILD-r1' }],
    ['BUILDER', { tag: 'acoder-S-3-B-BUILD' }],
    ['BUILDER', { tag: '-' }],
    ['BUILDER', { tag: CODE_TAG }],
    ['REVIEWER', { tag: BUILD_TAG }],
    ['BUILDER', { first: `TICKET  ${BUILD_TAG}` }],
    ['BUILDER', { first: `TICKET ${BUILD_TAG} extra` }],
    ['BUILDER', { first: `ticket ${BUILD_TAG}` }],
    ['BUILDER', { first: `TICKET: ${BUILD_TAG}` }],
    ['BUILDER', { first: '' }],
  ];
  for (const [role, fields] of refused) {
    const { result, requests } = await call(worker(role, 'report-ready', await ticket({ ...fields, notify: line })));
    assert.deepEqual(result, REFUSED, JSON.stringify(fields));
    assert.equal(requests.length, 0, JSON.stringify(fields));
  }
});

test('the no-ticket form is the orchestrator\'s only; a ticket is never the orchestrator\'s; the project is the folder name', async () => {
  const line = 'Notify: pushover; ORCHESTRATOR: needs-owner+done; BUILDER: needs-owner+done; REVIEWER: needs-owner+done';
  const buildTicket = await ticket({ notify: line });
  const goodConfig = await config({ notify: line });
  for (const argv of [orchestrator('blocked', goodConfig, 'BUILDER'), orchestrator('report-ready', goodConfig, 'REVIEWER'),
    ['--role', 'ORCHESTRATOR', '--action', 'decision', '--count', '2', '--ticket', buildTicket],
    ['--role', 'ORCHESTRATOR', '--action', 'stage-closed', '--ticket', buildTicket, '--config', goodConfig]]) {
    const { result, requests } = await call(argv);
    assert.deepEqual(result, REFUSED, JSON.stringify(argv));
    assert.equal(requests.length, 0);
  }
  for (const [folder, expected] of [['p', SENT], ['a'.repeat(64), SENT], ['A.b_c-9', SENT], ['a'.repeat(65), REFUSED], ['bad name', REFUSED], ['bad+name', REFUSED], ['naïve', REFUSED]]) {
    const { result, requests } = await call(orchestrator('decision', await config({ notify: line, folder })));
    assert.deepEqual(result, expected, folder);
    if (expected === SENT) assert.equal(new URLSearchParams(requests[0].body).get('message'), `ORCHESTRATOR | decision needed | ${folder} | 2 items`);
  }
});

// ---- Step 4: the variables (A1) -------------------------------------------------------------------------------------

test('a missing or empty variable is exit 3 with the names only, and nothing is sent', async () => {
  const path_ = await ticket({ notify: 'Notify: pushover' });
  const cases = [
    [{}, `${TOKEN_NAME}, ${USER_NAME}`],
    [{ [USER_NAME]: USER }, TOKEN_NAME],
    [{ [TOKEN_NAME]: TOKEN }, USER_NAME],
    [{ [TOKEN_NAME]: '', [USER_NAME]: USER }, TOKEN_NAME],
    [{ [TOKEN_NAME]: TOKEN, [USER_NAME]: '' }, USER_NAME],
    [{ [TOKEN_NAME]: '', [USER_NAME]: '' }, `${TOKEN_NAME}, ${USER_NAME}`],
    [{ PUSHOVER_APP_TOKEN: TOKEN, PUSHOVER_USER_KEY: USER }, `${TOKEN_NAME}, ${USER_NAME}`],
  ];
  for (const [env, names] of cases) {
    const { result, requests } = await call(worker('BUILDER', 'blocked', path_), { env });
    assert.deepEqual(result, notSet(names), names);
    assert.equal(requests.length, 0, names);
  }
});

// ---- Step 5: the send (A5, A6) --------------------------------------------------------------------------------------

test('an error answer prints its status only, never its status text, a header or the body', async () => {
  const path_ = await ticket({ notify: 'Notify: pushover' });
  for (const status of [400, 500, 429, 404]) {
    const { result, requests } = await call(worker('BUILDER', 'blocked', path_), { respond: echoing(status) });
    assert.deepEqual(result, failed(`HTTP ${status}`), String(status));
    assert.equal(requests.length, 1);
  }
});

test('only HTTP 200 is sent: 201 and 204 are failures', async () => {
  const path_ = await ticket({ notify: 'Notify: pushover' });
  for (const status of [201, 204]) {
    const { result } = await call(worker('BUILDER', 'blocked', path_), { respond: answer(status) });
    assert.deepEqual(result, failed(`HTTP ${status}`), String(status));
  }
});

test('a redirect is not followed: 307 to a second stub is a failure and the second stub receives no request', async () => {
  const path_ = await ticket({ notify: 'Notify: pushover' });
  const second = await stub(answer(200));
  try {
    for (const status of [307, 301, 302, 308]) {
      const { result, requests } = await call(worker('BUILDER', 'blocked', path_), { respond: answer(status, { headers: { location: second.url } }) });
      assert.deepEqual(result, failed(`HTTP ${status}`), String(status));
      assert.equal(requests.length, 1);
    }
    assert.equal(second.requests.length, 0, 'the redirect target was not called');
  } finally {
    await second.close();
  }
});

test('a server that never answers ends at the send limit with TIMEOUT', async () => {
  const path_ = await ticket({ notify: 'Notify: pushover' });
  const started = Date.now();
  const { result, requests } = await call(worker('BUILDER', 'blocked', path_), { respond: never, limitMs: 200 });
  assert.deepEqual(result, failed('TIMEOUT'));
  assert.equal(requests.length, 1);
  assert.ok(Date.now() - started < 2500, 'the limit ended the send');
});

test('a refused connection is its error code; a failure without a usable code is ERROR', async () => {
  const path_ = await ticket({ notify: 'Notify: pushover' });
  const closed = await stub(answer(200));
  await closed.close();
  let outcome = await call(worker('BUILDER', 'blocked', path_), { endpoint: closed.url });
  assert.deepEqual(outcome.result, failed('ECONNREFUSED'));
  outcome = await call(worker('BUILDER', 'blocked', path_), { endpoint: 'not a url' });
  assert.deepEqual(outcome.result, failed('ERR_INVALID_URL'), 'an endpoint that is not a URL');
});

// C3.4 (F2 of review r16): an https endpoint is reached with TLS. A plain TCP listener on 127.0.0.1 records the first bytes the
// helper sends and closes the connection: a TLS client opens with a handshake record (0x16, then 0x03), plain HTTP with `POST`.
// No certificate or key is needed, because the handshake never completes; the send fails with an error code.
test('an https endpoint is reached with TLS: the first bytes are a TLS handshake, never a plain HTTP request', async () => {
  const path_ = await ticket({ notify: 'Notify: pushover' });
  const received = [];
  const sockets = new Set();
  const server = net.createServer(socket => {
    sockets.add(socket);
    socket.once('data', chunk => { received.push(chunk); socket.destroy(); });
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const endpoint = `https://127.0.0.1:${server.address().port}/1/messages.json`;
    const { result, printed } = await attempt(worker('BUILDER', 'model-gate', path_), { ...SECRETS }, { endpoint, limitMs: 2000 });
    assert.equal(received.length, 1, 'the helper connected to the https endpoint');
    assert.deepEqual([...received[0].subarray(0, 2)], [0x16, 0x03], 'the first bytes are a TLS handshake record');
    assert.ok(!received[0].toString('latin1').includes('POST'), 'no plain HTTP request was sent');
    assert.equal(result.exitCode, 4);
    assert.match(result.stdout, /^notify: send failed: [A-Z][A-Z0-9_]*\n$/);
    assert.notEqual(result.stdout, 'notify: send failed: ERR_INVALID_PROTOCOL\n', 'the https client is used for an https endpoint');
    assert.equal(leaks([JSON.stringify(result), ...printed, received[0].toString('latin1')]), 0, 'no secret value was sent or printed');
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise(resolve => server.close(resolve));
  }
});

test('the call without an endpoint never falls back to the real one', async () => {
  const path_ = await ticket({ notify: 'Notify: pushover' });
  const { result } = await attempt(worker('BUILDER', 'blocked', path_), { ...SECRETS }, { limitMs: 200 });
  assert.deepEqual(result, failed('ERR_INVALID_URL'));
});

// The protocol's checklist: every resource the send acquires is released on every exit path.
const settle = async (condition, ms = 1500) => {
  const end = Date.now() + ms;
  while (!condition() && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 20));
  return condition();
};
const timers = () => process.getActiveResourcesInfo().filter(name => name === 'Timeout').length;

test('a send leaves no timer and no open connection behind: after an answer, a large error body, a body that never ends and at the send limit', async () => {
  const path_ = await ticket({ notify: 'Notify: pushover' });
  const cases = [
    ['sent', answer(200), 10000, SENT],
    ['a large error body', answer(400, { body: 'x'.repeat(8 * 1024 * 1024) }), 10000, failed('HTTP 400')],
    ['the send limit', never, 200, failed('TIMEOUT')],
    // F1 of review r16: the status decides; the connection is not kept open for a body the server never ends.
    ['a body that never ends', (request, response) => { response.writeHead(200); response.write('{"status":'); }, 10000, SENT],
    ['an error body that never ends', (request, response) => { response.writeHead(500); response.write('{"status":'); }, 10000, failed('HTTP 500')],
  ];
  for (const [label, respond, limitMs, expected] of cases) {
    const server = await stub(respond);
    try {
      const before = timers();
      const { result } = await attempt(worker('BUILDER', 'blocked', path_), { ...SECRETS }, { endpoint: server.url, limitMs });
      assert.deepEqual(result, expected, label);
      assert.ok(await settle(() => server.open() === 0), `${label}: the connection is closed`);
      assert.ok(timers() <= before, `${label}: no timer is left`);
    } finally {
      await server.close();
    }
  }
});

test('errorLabel keeps a code of the pattern and turns anything else into ERROR', () => {
  const label = error => { try { return errorLabel(error); } catch (thrown) { return `threw ${thrown?.name}`; } };
  assert.equal(label(Object.assign(new Error(`connect failed ${TOKEN}`), { code: 'ECONNRESET' })), 'ECONNRESET');
  assert.equal(label({ code: 'E' }), 'E');
  assert.equal(label({ code: `A${'B'.repeat(63)}` }), `A${'B'.repeat(63)}`);
  assert.equal(label({ code: `A${'B'.repeat(64)}` }), 'ERROR');
  assert.equal(label({ code: 'econnreset' }), 'ERROR');
  assert.equal(label({ code: 'ERR bad' }), 'ERROR');
  assert.equal(label({ code: '1ERR' }), 'ERROR');
  assert.equal(label({ code: 42 }), 'ERROR');
  assert.equal(label(new Error(`no code ${USER}`)), 'ERROR');
  assert.equal(label(null), 'ERROR');
  assert.equal(label(undefined), 'ERROR');
});

// ---- The command-line entry: an environment built from scratch, no path that reaches the network ----------------------

function cli(args, env, script = HELPER) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [script, ...args], { cwd: HOME, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    const timer = setTimeout(() => child.kill('SIGKILL'), 10000);
    child.on('close', (code, signal) => { clearTimeout(timer); resolve({ code: signal === null ? code : signal, stdout, stderr }); });
  });
}

test('the command line: usage, a declined line, nothing due and missing variables, with a scratch environment', async () => {
  const declinedTicket = await ticket({ notify: 'Notify: pushover; BUILDER: done' });
  const quietTicket = await ticket({ notify: 'Notify: pushover; BUILDER: needs-owner' });
  const dueTicket = await ticket({ notify: 'Notify: pushover; BUILDER: needs-owner+done' });
  const link = path.join(HOME, 'linked-notify.mjs');
  await symlink(HELPER, link);
  const env = { HOME };
  const cases = [
    [[], env, HELPER, { code: 2, stdout: USAGE, stderr: '' }],
    [worker('BUILDER', 'decision', dueTicket), env, HELPER, { code: 2, stdout: USAGE, stderr: '' }],
    [worker('BUILDER', 'sheet', dueTicket, ['--count', '01']), env, HELPER, { code: 2, stdout: USAGE, stderr: '' }],
    [worker('BUILDER', 'blocked', declinedTicket, ['--cause', 'limit']), env, HELPER, { code: 2, stdout: USAGE, stderr: '' }],
    [worker('BUILDER', 'blocked', declinedTicket), env, HELPER, { code: 0, stdout: 'notify: line not used: unknown-setting\n', stderr: '' }],
    [worker('BUILDER', 'report-ready', quietTicket), env, HELPER, { code: 0, stdout: '', stderr: '' }],
    [worker('BUILDER', 'report-ready', dueTicket), env, HELPER, { code: 3, stdout: `notify: not sent: ${TOKEN_NAME}, ${USER_NAME} not set\n`, stderr: '' }],
    [worker('BUILDER', 'report-ready', dueTicket), { ...env, [TOKEN_NAME]: TOKEN, [USER_NAME]: '' }, HELPER,
      { code: 3, stdout: `notify: not sent: ${USER_NAME} not set\n`, stderr: '' }],
    // Skills are often installed through a symbolic link: the entry still runs.
    [worker('BUILDER', 'report-ready', dueTicket), env, link, { code: 3, stdout: `notify: not sent: ${TOKEN_NAME}, ${USER_NAME} not set\n`, stderr: '' }],
    [[], env, link, { code: 2, stdout: USAGE, stderr: '' }],
  ];
  for (const [args, environment, script, expected] of cases) {
    const outcome = await cli(args, environment, script);
    assert.deepEqual(outcome, expected, JSON.stringify(args));
    assert.equal(leaks([outcome.stdout, outcome.stderr, ...await contents(HOME), ...await contents(MAILBOX)]), 0, 'a secret value was printed or stored');
  }
});

test('importing the module runs nothing and prints nothing', async () => {
  const probe = path.join(HOME, 'probe.mjs');
  await writeFile(probe, `import * as notify from ${JSON.stringify(new URL('../skills/acoder-builder/scripts/notify.mjs', import.meta.url).href)};\nprocess.stdout.write(typeof notify.run);\n`);
  assert.deepEqual(await cli([], { HOME }, probe), { code: 0, stdout: 'function', stderr: '' });
});
