// Tests of the notify helper (S3, #38: C3.1 to C3.10 as amended by A1 to A11). Every send goes to a stub server on 127.0.0.1
// passed as the endpoint; the token and the user key are generated at run time, so no fixed secret is in the repository. The
// environment of every call is an object of the test's own, never `process.env`, and the command-line runs get an environment
// built from scratch, so the owner's real variables can never reach a send.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ACTIONS, ENDPOINT, REASONS, SEND_LIMIT_MS, errorLabel, parseNotifyLine, run } from '../skills/acoder-builder/scripts/notify.mjs';

const HELPER = fileURLToPath(new URL('../skills/acoder-builder/scripts/notify.mjs', import.meta.url));
const TOKEN_NAME = 'ACODER_PUSHOVER_TOKEN';
const USER_NAME = 'ACODER_PUSHOVER_USER';
const USAGE = 'usage: notify.mjs --role ORCHESTRATOR|BUILDER|REVIEWER --action <id> (--ticket <path> | --config <path>)\n';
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
// A4 and Q5: the closed action table, with the roles that may use each id, its event class and its fixed phrase.
const EXPECTED_ACTIONS = {
  decision: { phrase: 'decision needed', roles: ['ORCHESTRATOR'], event: 'needs-owner' },
  dispatch: { phrase: 'dispatch a ticket', roles: ['ORCHESTRATOR'], event: 'needs-owner' },
  'stage-closed': { phrase: 'stage closed', roles: ['ORCHESTRATOR'], event: 'needs-owner' },
  'run-complete': { phrase: 'run complete', roles: ['ORCHESTRATOR'], event: 'needs-owner' },
  answer: { phrase: 'answer a question', roles: ['ORCHESTRATOR'], event: 'needs-owner' },
  'process-ended': { phrase: 'process ended without report', roles: ['ORCHESTRATOR'], event: 'needs-owner' },
  'model-gate': { phrase: 'model gate stop', roles: WORKERS, event: 'needs-owner' },
  blocked: { phrase: 'blocked', roles: WORKERS, event: 'needs-owner' },
  sheet: { phrase: 'plan sheet ready', roles: WORKERS, event: 'needs-owner' },
  'no-progress': { phrase: 'no progress', roles: WORKERS, event: 'needs-owner' },
  'past-estimate': { phrase: 'past estimate', roles: WORKERS, event: 'needs-owner' },
  'report-ready': { phrase: 'report ready', roles: WORKERS, event: 'done' },
};
const EXPECTED_REASONS = ['duplicate-line', 'empty-value', 'unknown-base', 'overrides-after-off', 'empty-part', 'missing-setting',
  'unknown-role', 'unknown-setting', 'duplicate-role'];

// ---- Fixtures: a temporary mailbox with tickets and saved configurations, and a temporary home for the command line ----

let MAILBOX;
let HOME;
let counter = 0;
before(async () => {
  MAILBOX = await mkdtemp(path.join(os.tmpdir(), 'acoder-notify-mailbox-'));
  HOME = await mkdtemp(path.join(os.tmpdir(), 'acoder-notify-home-'));
});
after(async () => {
  await rm(MAILBOX, { recursive: true, force: true });
  await rm(HOME, { recursive: true, force: true });
});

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
    assert.equal(leaks([JSON.stringify(result), ...printed, ...await contents(MAILBOX), ...messages]), 0,
      'a secret value reached the result, a printed line, a mailbox file or the message');
    return { result, reads: recorded.reads, requests: server.requests, printed };
  } finally {
    await server.close();
  }
}
const worker = (role, action, ticketPath) => ['--role', role, '--action', action, '--ticket', ticketPath];
const orchestrator = (action, configPath, role = 'ORCHESTRATOR') => ['--role', role, '--action', action, '--config', configPath];

// ---- Constants and the module's shape (C3.4, A6) --------------------------------------------------------------------

test('the endpoint is the constant Pushover URL and the send limit is 10 s', () => {
  assert.equal(ENDPOINT, 'https://api.pushover.net/1/messages.json');
  assert.equal(SEND_LIMIT_MS, 10000);
});

test('the action table is the closed table of A4 with the fixed phrases of Q5', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(ACTIONS ?? null)), EXPECTED_ACTIONS);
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

// ---- C3.3: the message and the whole request (A6) -------------------------------------------------------------------

const requestOf = request => {
  const form = new URLSearchParams(request.body);
  return { method: request.method, url: request.url, type: request.headers['content-type'], keys: [...form.keys()].sort(), form: Object.fromEntries(form) };
};

test('the request is one POST to the path, with exactly the four form keys, for a LOW and a HIGH ticket with the same priority', async () => {
  const cases = [
    [BUILD_TAG, 'BUILDER', 'report-ready', 'LOW', 'demo.run-1 | BUILDER | demo.run-1-S3-B-BUILD-r4 | report ready'],
    [CODE_TAG, 'REVIEWER', 'blocked', 'HIGH', 'demo.run-1 | REVIEWER | demo.run-1-S3-R-CODE-r7 | blocked'],
    ['x-S12-B-FIX-r30', 'BUILDER', 'model-gate', 'HIGH', 'x | BUILDER | x-S12-B-FIX-r30 | model gate stop'],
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

test('the orchestrator\'s message names the folder of the saved configuration and the tag `-`', async () => {
  const path_ = await config({ notify: 'Notify: pushover' });
  const { result, requests } = await call(orchestrator('decision', path_));
  assert.deepEqual(result, SENT);
  assert.equal(requests.length, 1);
  assert.deepEqual(requestOf(requests[0]).form, { token: TOKEN, user: USER, message: 'acoder-demo_2 | ORCHESTRATOR | - | decision needed', priority: '0' });
});

test('every fixed phrase reaches the message for its id', async () => {
  for (const [action, { phrase, roles }] of Object.entries(EXPECTED_ACTIONS)) {
    const role = roles[0];
    const argv = role === 'ORCHESTRATOR'
      ? orchestrator(action, await config({ notify: 'Notify: pushover; ORCHESTRATOR: needs-owner+done' }))
      : worker(role, action, await ticket({ notify: 'Notify: pushover; BUILDER: needs-owner+done' }));
    const { result, requests } = await call(argv);
    assert.deepEqual(result, SENT, action);
    const expected = role === 'ORCHESTRATOR' ? `acoder-demo_2 | ORCHESTRATOR | - | ${phrase}` : `demo.run-1 | BUILDER | ${BUILD_TAG} | ${phrase}`;
    assert.deepEqual(requests.map(request => new URLSearchParams(request.body).get('message')), [expected], action);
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
    [{ notify: ['Notify: pushover', 'Notify: pushover; BUILDER: needs-owner+done'] }, 'duplicate-line'],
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
  assert.deepEqual(result, declined('duplicate-line'), 'two lines in a saved configuration');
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
});

// ---- Step 1: the arguments (A2 to A4, Q7) ---------------------------------------------------------------------------

test('every malformed command line is a usage error that sends nothing and reads no variable', async () => {
  const good = await ticket({ notify: 'Notify: pushover; BUILDER: needs-owner+done' });
  const goodConfig = await config({ notify: 'Notify: pushover; ORCHESTRATOR: needs-owner+done' });
  const cases = [
    [],
    ['--role', 'BUILDER'],
    ['--role', 'BUILDER', '--action', 'blocked'],
    ['--role', 'BUILDER', '--action', 'blocked', '--ticket'],
    ['--role', 'BUILDER', '--action', 'blocked', '--ticket', good, '--ticket', good],
    ['--role', 'BUILDER', '--role', 'BUILDER', '--action', 'blocked', '--ticket', good],
    ['--role', 'BUILDER', '--action', 'blocked', '--action', 'blocked', '--ticket', good],
    ['--role', 'BUILDER', '--action', 'blocked', '--ticket', good, '--config', goodConfig],
    ['--role', 'BUILDER', '--action', 'blocked', '--ticket', good, '--extra', 'x'],
    ['--role', 'BUILDER', '--action', 'blocked', '--ticket', good, 'stray'],
    ['--role', 'BUILDER', '--action', 'blocked', '--notify', 'pushover'],
    ['--role', 'builder', '--action', 'blocked', '--ticket', good],
    ['--role', 'TESTER', '--action', 'blocked', '--ticket', good],
    ['--role', 'BUILDER', '--action', 'Blocked', '--ticket', good],
    ['--role', 'BUILDER', '--action', 'report ready', '--ticket', good],
    ['--role', 'BUILDER', '--action', 'a free text message', '--ticket', good],
    ['--role', 'BUILDER', '--action', 'toString', '--ticket', good],
    ['--role', 'BUILDER', '--action', '__proto__', '--ticket', good],
    ['--role', 'BUILDER', '--action', 'blocked', '--ticket', path.join(MAILBOX, 'missing.md')],
    ['--role', 'BUILDER', '--action', 'blocked', '--ticket', MAILBOX],
    ['--role', 'ORCHESTRATOR', '--action', 'decision', '--config', path.join(MAILBOX, PROJECT_FOLDER, 'missing.md')],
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
  const long = tag => `${'x'.repeat(100 - tag.length)}${tag}`;
  const accepted = [
    ['BUILDER', { tag: long('-S3-B-BUILD-r1') }],
    ['BUILDER', { tag: 'a-1-B-PREPARE-r9' }],
    ['REVIEWER', { tag: 'proj.x_y-S2-R-CONFIRM_FIX-r12' }],
    ['REVIEWER', { tag: 'p-S1-R-DIGEST-r1' }],
    ['BUILDER', { tag: 'p-q-S1-B-SURVEY-r1' }],
  ];
  for (const [role, fields] of accepted) {
    const { result } = await call(worker(role, 'report-ready', await ticket({ ...fields, notify: line })));
    assert.deepEqual(result, SENT, fields.tag);
  }
  const refused = [
    ['BUILDER', { tag: `x${long('-S3-B-BUILD-r1')}` }],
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
    ['--role', 'ORCHESTRATOR', '--action', 'decision', '--ticket', buildTicket]]) {
    const { result, requests } = await call(argv);
    assert.deepEqual(result, REFUSED, JSON.stringify(argv));
    assert.equal(requests.length, 0);
  }
  for (const [folder, expected] of [['p', SENT], ['a'.repeat(64), SENT], ['A.b_c-9', SENT], ['a'.repeat(65), REFUSED], ['bad name', REFUSED], ['bad+name', REFUSED], ['naïve', REFUSED]]) {
    const { result, requests } = await call(orchestrator('decision', await config({ notify: line, folder })));
    assert.deepEqual(result, expected, folder);
    if (expected === SENT) assert.equal(new URLSearchParams(requests[0].body).get('message'), `${folder} | ORCHESTRATOR | - | decision needed`);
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

test('a send leaves no timer and no open connection behind: after an answer, after a large error body and at the send limit', async () => {
  const path_ = await ticket({ notify: 'Notify: pushover' });
  const cases = [
    ['sent', answer(200), 10000, SENT],
    ['a large error body', answer(400, { body: 'x'.repeat(8 * 1024 * 1024) }), 10000, failed('HTTP 400')],
    ['the send limit', never, 200, failed('TIMEOUT')],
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
