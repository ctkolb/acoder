// Tests of the orchestrator cost tool (scripts/orchestrator-cost.mjs), v0.4.2 stage S1, ticket B1 (issue #25).
// Every stub is data rendered at run time into a temporary folder: no real transcript, mailbox or session id is read or tracked, and no
// home-folder path is written in this file (the one the leak test plants is joined from parts). Every test runs the tool as a process.
// Invariants M-1 to M-12 are those of the reviewed plan sheet; C1 to C5 are the corrections of its review. A test name starts with its id.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { makeTemp } from '../launcher/test/helpers/test-temp.mjs';

const TOOL = fileURLToPath(new URL('./orchestrator-cost.mjs', import.meta.url));
const RELEASE = 'acoder-v9.9.9';
const MODEL = 'model-a';
const BASE = Date.parse('2026-03-01T10:00:00.000Z');
const iso = seconds => new Date(BASE + Math.round(seconds * 1000)).toISOString();
const START = iso(0);
const END = iso(1000);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

// ---- Running the tool ---------------------------------------------------------------------------------------------------

const run = (args, options = {}) => {
  const result = spawnSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', ...options });
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
};
const ok = result => {
  assert.equal(result.status, 0, `expected exit 0, got ${result.status}: ${result.stderr}`);
  return result;
};
const parsed = result => JSON.parse(ok(result).stdout);

// ---- Stub records -------------------------------------------------------------------------------------------------------

// Usage as the client writes it. `c` is the total cache write; the 1h and 5m split defaults to all 1h, and a total that is
// not given is the sum of the split.
const usageOf = ({ i = 0, o = 0, c, h, m, r = 0 } = {}) => {
  const total = c ?? ((h ?? 0) + (m ?? 0));
  const five = m ?? 0;
  const hour = h ?? total - five;
  return {
    input_tokens: i, output_tokens: o, cache_creation_input_tokens: total, cache_read_input_tokens: r,
    cache_creation: { ephemeral_1h_input_tokens: hour, ephemeral_5m_input_tokens: five },
  };
};
const assistant = ({ id, at, u = {}, model = MODEL, effort = 'medium', blocks, skill = 'acoder-orchestrator', sidechain = false, usage }) => ({
  type: 'assistant', isSidechain: sidechain, timestamp: iso(at), effort, attributionSkill: skill,
  message: { id, model, role: 'assistant', content: blocks ?? [{ type: 'text', text: 'stub text' }], usage: usage ?? usageOf(u) },
});
const human = at => ({ type: 'user', timestamp: iso(at), origin: { kind: 'human' }, message: { role: 'user', content: 'stub prompt' } });
const notification = at => ({ type: 'user', timestamp: iso(at), origin: { kind: 'task-notification' }, message: { role: 'user', content: 'stub notice' } });
const toolResult = (at, toolUseId, chars, { extra = [], error = false } = {}) => ({
  type: 'user', timestamp: iso(at),
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content: 'r'.repeat(chars), ...(error ? { is_error: true } : {}) }, ...extra] },
});
const homeLike = ['', 'Users', 'stub-person', 'work'].join('/');
const readUse = (id, file = 'acoder-orchestrator/SKILL.md', extra = {}) => ({ type: 'tool_use', id, name: 'Read', input: { file_path: `${homeLike}/skills/${file}`, ...extra } });
const mentionBlock = (session, release = RELEASE) => ({ type: 'tool_use', id: `mention-${session}`, name: 'Bash', input: { command: `ls agent-mailbox/${release}/S1` } });
const ticketTag = (stage, kind, round) => `demo-S${stage}-${kind}-r${round}`;
const issued = (tag, at) => ({ ts: iso(at), tag, from: null, to: 'pending', reason: 'issued' });

// The environment git needs in a test: no global or system configuration, and none of the variables a hook exports.
const gitEnvironment = () => {
  const environment = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  for (const name of execFileSync('git', ['rev-parse', '--local-env-vars'], { encoding: 'utf8' }).trim().split('\n')) delete environment[name];
  return environment;
};

class Stub {
  constructor() {
    // The folder is removed again when a later step here throws: the test then has no stub to clean up.
    makeTemp('acoder-cost-', { setup: root => {
      this.root = root;
      this.transcripts = path.join(this.root, 'transcripts');
      this.mailbox = path.join(this.root, 'agent-mailbox', RELEASE);
      this.output = path.join(this.root, 'result', 'out.json');
      for (const directory of [this.transcripts, path.join(this.mailbox, 'orchestrator'), path.join(this.mailbox, 'S1'), path.dirname(this.output)]) mkdirSync(directory, { recursive: true });
    } });
  }
  // The first assistant record names the release folder in a tool input, unless the stub says otherwise.
  session(name, records, { mention = true, agentName = null } = {}) {
    const lines = [];
    if (agentName !== null) lines.push({ type: 'agent-name', agentName, sessionId: name });
    let named = !mention;
    for (const record of records) {
      if (!named && record.type === 'assistant') {
        named = true;
        lines.push({ ...record, message: { ...record.message, content: [...record.message.content, mentionBlock(name)] } });
      } else lines.push(record);
    }
    writeFileSync(path.join(this.transcripts, `${name}.jsonl`), lines.map(line => `${JSON.stringify(line)}\n`).join(''));
  }
  ledger(events, { ticketsJson = true } = {}) {
    writeFileSync(path.join(this.mailbox, 'orchestrator', 'ticket-events.jsonl'), events.map(event => `${JSON.stringify(event)}\n`).join(''));
    if (ticketsJson) {
      const tags = [...new Set(events.map(event => event.tag))];
      writeFileSync(path.join(this.mailbox, 'orchestrator', 'tickets.json'), JSON.stringify({ tickets: tags.map(tag => ({ tag, state: 'pending' })) }));
    }
  }
  // Tickets with timed ledger events at the given seconds.
  tickets(entries) { this.ledger(entries.map(([tag, at]) => issued(tag, at))); }
  ticketFile(tag, folder = 'S1') {
    const file = path.join(this.mailbox, folder, `ticket-${tag}.md`);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `TICKET ${tag}\nTo: BUILDER\n`);
    return file;
  }
  args(command, extra = [], { start = START, end = END } = {}) {
    return [command, '--transcripts', this.transcripts, '--mailbox', this.mailbox, '--start', start, '--end', end, ...extra];
  }
  prices(object) {
    const file = path.join(this.root, 'prices.json');
    writeFileSync(file, JSON.stringify(object));
    return file;
  }
  tickets_(extra = [], window = {}) { return parsed(run(this.args('tickets', extra, window))); }
  cleanup() { rmSync(this.root, { recursive: true, force: true }); }
}
const withStub = fn => { const stub = new Stub(); try { return fn(stub); } finally { stub.cleanup(); } };

// A plain orchestrator session of calls `[id, seconds, usage?]`.
const plainSession = (stub, name, calls, options) => stub.session(name, calls.map(([id, at, u, extra]) => assistant({ id, at, u, ...extra })), options);
const row = (result, tag) => result.tickets.find(entry => entry.tag === tag);
const byTag = result => Object.fromEntries(result.tickets.map(entry => [entry.tag, entry]));

// A byte snapshot of a folder tree: every path with the hash of its bytes.
const snapshot = directory => {
  const found = {};
  const walk = current => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) { found[`${path.relative(directory, full)}/`] = 'dir'; walk(full); } else found[path.relative(directory, full)] = sha(readFileSync(full));
    }
  };
  walk(directory);
  return found;
};

const T1 = ticketTag(1, 'B-BUILD', 1);
const T2 = ticketTag(1, 'B-BUILD', 2);
const T3 = ticketTag(1, 'B-BUILD', 3);

// ---- Usage and options -------------------------------------------------------------------------------------------------

test('usage: a missing command, an unknown command and an unknown flag are exit 2 with one fixed line', () => withStub(stub => {
  for (const args of [[], ['frobnicate'], [...stub.args('tickets'), '--bogus', 'x'], stub.args('tickets').slice(0, -2)]) {
    const result = run(args);
    assert.equal(result.status, 2, `${args.length} arguments: ${result.stderr}`);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr.trim().split('\n').length, 1);
  }
}));

test('usage: --start and --end must be ISO times with a zone, in order; a flag given twice is refused', () => withStub(stub => {
  stub.tickets([[T1, 100]]);
  for (const [start, end] of [['2026-03-01', END], [START, 'soon'], [END, START], [START, START]]) {
    assert.equal(run(stub.args('tickets', [], { start, end })).status, 2, `${start} ${end}`);
  }
  assert.equal(run([...stub.args('tickets'), '--start', START]).status, 2);
}));

test('usage: --out must not be the price file, and its folder must exist', () => withStub(stub => {
  stub.tickets([[T1, 100]]);
  plainSession(stub, 's', [['x', 150]]);
  const prices = stub.prices(PRICE_TABLE);
  const before = readFileSync(prices, 'utf8');
  assert.equal(run(stub.args('tickets', ['--prices', prices, '--out', prices])).status, 2);
  assert.equal(readFileSync(prices, 'utf8'), before);
  assert.equal(run(stub.args('tickets', ['--out', path.join(stub.root, 'no-such-folder', 'out.json')])).status, 2);
}));

test('usage: --require-prices needs --prices; calls needs --out', () => withStub(stub => {
  stub.tickets([[T1, 100]]);
  assert.equal(run(stub.args('tickets', ['--require-prices'])).status, 2);
  assert.equal(run(stub.args('calls')).status, 2);
}));

// ---- Sessions (1.2, M-6, C1) --------------------------------------------------------------------------------------------

const sessionNames = result => result.sessions.map(entry => entry.session);

test('M-6: the four conditions choose a session; each alone excludes one', () => withStub(stub => {
  const calls = at => [assistant({ id: 'a1', at }), assistant({ id: 'a2', at: at + 1 }), assistant({ id: 'a3', at: at + 2 })];
  stub.session('control', calls(100));
  stub.session('no-orchestrator-record', calls(100).map(record => ({ ...record, attributionSkill: 'acoder-builder' })));
  stub.session('has-ticket-agent', calls(100), { agentName: ticketTag(1, 'B-BUILD', 7) });
  stub.session('other-release', [assistant({ id: 'o1', at: 100, blocks: [mentionBlock('x', 'acoder-v0.0.1')] }), assistant({ id: 'o2', at: 101 })], { mention: false });
  stub.session('release-name-continues', [assistant({ id: 'n1', at: 100, blocks: [mentionBlock('x', `${RELEASE}9`)] }), assistant({ id: 'n2', at: 101 })], { mention: false });
  stub.session('release-name-follows-a-word', [assistant({ id: 'w1', at: 100, blocks: [mentionBlock('x', `x${RELEASE}`)] }), assistant({ id: 'w2', at: 101 })], { mention: false });
  stub.session('outside-window-before', calls(-500));
  stub.session('outside-window-after', calls(1500));
  stub.tickets([[T1, 50]]);
  const result = parsed(run(stub.args('sessions')));
  assert.deepEqual(sessionNames(result), ['control']);
  // F-3 (fix round r5): an excluded session is not listed with its own failed conditions. F-3 (fix round r13): nor is it counted by the condition that
  // failed, because every condition can change as a transcript grows; the output holds the number of excluded sessions (seven here, the sessions that fail
  // one condition each; the next test runs each of them alone, so that each condition is still shown to exclude).
  assert.deepEqual(result.excluded, { total: 7 });
  assert.equal(result.examined, 8);
}));

test('M-6 (r13): each of the four conditions alone excludes a session: the session is excluded when run alone, counted once, and nothing says which condition it failed', () => {
  const calls = at => [assistant({ id: 'a1', at }), assistant({ id: 'a2', at: at + 1 })];
  const sessions = {
    'no-orchestrator-record': stub => stub.session('s', calls(100).map(record => ({ ...record, attributionSkill: 'acoder-builder' }))),
    'has-ticket-agent': stub => stub.session('s', calls(100), { agentName: ticketTag(1, 'B-BUILD', 7) }),
    'other-release': stub => stub.session('s', [assistant({ id: 'o1', at: 100, blocks: [mentionBlock('x', 'acoder-v0.0.1')] }), assistant({ id: 'o2', at: 101 })], { mention: false }),
    'release-name-continues': stub => stub.session('s', [assistant({ id: 'n1', at: 100, blocks: [mentionBlock('x', `${RELEASE}9`)] }), assistant({ id: 'n2', at: 101 })], { mention: false }),
    'outside-window-before': stub => stub.session('s', calls(-500)),
    'outside-window-after': stub => stub.session('s', calls(1500)),
  };
  for (const [what, build] of Object.entries(sessions)) {
    withStub(stub => {
      stub.tickets([[T1, 50]]);
      build(stub);
      const result = parsed(run(stub.args('sessions')));
      assert.deepEqual(sessionNames(result), [], what);
      assert.deepEqual(result.excluded, { total: 1 }, what);
      assert.equal(result.examined, 1, what);
    });
  }
  // The control of the same shape is chosen, so the exclusions above are the conditions' doing and not the stub's.
  withStub(stub => { stub.tickets([[T1, 50]]); stub.session('s', calls(100)); assert.deepEqual(sessionNames(parsed(run(stub.args('sessions')))), ['s']); });
});

test('M-6: a chosen session states how many records satisfied each condition', () => withStub(stub => {
  stub.session('control', [assistant({ id: 'a1', at: 100 }), assistant({ id: 'a2', at: 101 }), assistant({ id: 'a3', at: 102 })], { agentName: 'orchestrator-main' });
  stub.tickets([[T1, 50]]);
  const [entry] = parsed(run(stub.args('sessions'))).sessions;
  assert.deepEqual(entry.conditions, { orchestrator_records: 3, ticket_agent_names: 0, mailbox_mentions: 1, overlaps_window: true });
  assert.equal(entry.calls, 3);
}));

test('C1: the calls of a session outside [start, end) are excluded and counted as gaps, one at the end included', () => withStub(stub => {
  plainSession(stub, 'span', [['b1', -20], ['b2', -1], ['in1', 0], ['in2', 500], ['in3', 999.999], ['end1', 1000], ['end2', 1200]]);
  stub.tickets([[T1, 0]]);
  const result = parsed(run(stub.args('sessions')));
  const [entry] = result.sessions;
  assert.equal(entry.calls, 3);
  assert.equal(entry.calls_total, 7);
  assert.equal(entry.before_start, 2);
  assert.equal(entry.at_or_after_end, 2);
}));

// ---- Calls, buckets and boundaries (1.3, M-1 to M-5, M-7) -----------------------------------------------------------------

test('M-1: records that share a message id are one call and their usage counts once', () => withStub(stub => {
  const same = blocks => assistant({ id: 'm1', at: 100, u: { i: 7, o: 11, c: 13, r: 17 }, blocks });
  stub.session('s', [same([{ type: 'thinking', thinking: 'x' }]), same([{ type: 'text', text: 'y' }]), same([{ type: 'tool_use', id: 'u1', name: 'Bash', input: { command: 'ls' } }]), assistant({ id: 'm2', at: 101 })]);
  stub.tickets([[T1, 50]]);
  const entry = row(stub.tickets_(), T1);
  assert.equal(entry.calls, 2);
  assert.equal(entry.usage.input_tokens, 7);
  assert.equal(entry.usage.output_tokens, 11);
  assert.equal(entry.usage.cache_creation_input_tokens, 13);
  assert.equal(entry.usage.cache_read_input_tokens, 17);
}));

test('M-2: a synthetic record is not a call and its model is not listed', () => withStub(stub => {
  stub.session('s', [assistant({ id: 'm1', at: 100 }), assistant({ id: 'm2', at: 101, model: '<synthetic>', u: { i: 900 } }), assistant({ id: 'm3', at: 102 })]);
  stub.tickets([[T1, 50]]);
  const result = stub.tickets_();
  assert.equal(row(result, T1).calls, 2);
  assert.equal(row(result, T1).usage.input_tokens, 0);
  assert.deepEqual(result.calls_by_model_effort, [{ model: MODEL, effort: 'medium', calls: 2 }]);
}));

test('M-3: a call at exactly the next boundary belongs to the next ticket, one millisecond earlier to the ticket before; the first boundary starts its ticket', () => withStub(stub => {
  plainSession(stub, 's', [['p', 99.999], ['a1', 100], ['a2', 199.999], ['b1', 200], ['c1', 300]]);
  stub.tickets([[T1, 100], [T2, 200], [T3, 300]]);
  const result = stub.tickets_();
  assert.equal(result.pre.calls, 1);
  assert.deepEqual([T1, T2, T3].map(tag => row(result, tag).calls), [2, 1, 1]);
}));

test('M-4: a timed ledger event is the boundary; a date-only stamp is not a time and the ticket file birth time takes over', () => withStub(stub => {
  const file = stub.ticketFile(T1);
  const birth = Math.floor(statSync(file).birthtimeMs);
  // The modification time is set far from the birth time, so the two sources cannot be mistaken for one another.
  utimesSync(file, new Date(birth + 3_600_000), new Date(birth + 3_600_000));
  const at = ms => (ms - BASE) / 1000;
  stub.ledger([{ at: '2026-03-01', tag: T1, from: null, to: 'pending', reason: 'issued' }]);
  plainSession(stub, 's', [['before', at(birth) - 1], ['after', at(birth) + 1]]);
  const window = { start: new Date(birth - 7_200_000).toISOString(), end: new Date(birth + 7_200_000).toISOString() };
  const result = stub.tickets_([], window);
  assert.equal(row(result, T1).boundary_source, 'birth');
  assert.equal(row(result, T1).boundary, new Date(birth).toISOString());
  assert.equal(result.pre.calls, 1);
  assert.equal(row(result, T1).calls, 1);
}));

test('M-4: with a timed ledger event the ledger wins over both file times', () => withStub(stub => {
  const file = stub.ticketFile(T1);
  utimesSync(file, new Date(BASE + 700_000), new Date(BASE + 700_000));
  stub.tickets([[T1, 100]]);
  plainSession(stub, 's', [['x', 99], ['y', 101]]);
  const entry = row(stub.tickets_(), T1);
  assert.equal(entry.boundary_source, 'ledger');
  assert.equal(entry.boundary, iso(100));
  assert.equal(entry.calls, 1);
}));

test('M-4: without a birth time (or told to ignore it) the modification time is the boundary and the source says so', () => withStub(stub => {
  const files = [[T1, 100], [T2, 200]].map(([tag, at]) => { const file = stub.ticketFile(tag); utimesSync(file, new Date(BASE + at * 1000), new Date(BASE + at * 1000)); return file; });
  assert.equal(files.length, 2);
  stub.ledger([{ at: '2026-03-01', tag: T1, from: null, to: 'pending', reason: 'issued' }, { at: '2026-03-01', tag: T2, from: null, to: 'pending', reason: 'issued' }]);
  plainSession(stub, 's', [['x', 150], ['y', 250]]);
  const result = stub.tickets_(['--ignore-birth-time']);
  assert.equal(row(result, T1).boundary_source, 'mtime');
  assert.equal(row(result, T2).boundary_source, 'mtime');
  assert.equal(row(result, T1).boundary, iso(100));
  assert.deepEqual([T1, T2].map(tag => row(result, tag).calls), [1, 1]);
}));

test('M-4: a ticket with no timed event and no ticket file has no boundary source: exit 4 naming the tag', () => withStub(stub => {
  stub.ledger([{ at: '2026-03-01', tag: T1, from: null, to: 'pending', reason: 'issued' }]);
  plainSession(stub, 's', [['x', 150]]);
  const result = run(stub.args('tickets'));
  assert.equal(result.status, 4);
  assert.ok(result.stderr.includes(T1), result.stderr);
  assert.equal(result.stdout, '');
}));

test('M-4: distinct birth times in ledger order are kept without adjustment', () => withStub(stub => {
  // Files are created again until the second one has a later birth time than the first (no waiting).
  const first = stub.ticketFile(T1);
  let second = stub.ticketFile(T2);
  while (Math.floor(statSync(second).birthtimeMs) <= Math.floor(statSync(first).birthtimeMs)) { rmSync(second); second = stub.ticketFile(T2); }
  const [b1, b2] = [first, second].map(file => Math.floor(statSync(file).birthtimeMs));
  stub.ledger([{ at: '2026-03-01', tag: T1, from: null, to: 'pending' }, { at: '2026-03-01', tag: T2, from: null, to: 'pending' }]);
  plainSession(stub, 's', [['x', (b1 - BASE) / 1000 + 3600]]);
  const result = stub.tickets_([], { start: new Date(b1 - 60_000).toISOString(), end: new Date(b2 + 7_200_000).toISOString() });
  assert.deepEqual([T1, T2].map(tag => row(result, tag).boundary_source), ['birth', 'birth']);
  assert.deepEqual([T1, T2].map(tag => row(result, tag).boundary), [new Date(b1).toISOString(), new Date(b2).toISOString()]);
}));

test('C1: boundaries that tie or run backwards are exit 4 naming both tags, never an adjustment', () => withStub(stub => {
  plainSession(stub, 's', [['x', 150]]);
  stub.tickets([[T1, 100], [T2, 100]]);
  const tie = run(stub.args('tickets'));
  assert.equal(tie.status, 4);
  assert.ok(tie.stderr.includes(T1) && tie.stderr.includes(T2), tie.stderr);
  assert.equal(tie.stdout, '');
  stub.tickets([[T1, 200], [T2, 100]]);
  const back = run(stub.args('tickets'));
  assert.equal(back.status, 4);
  assert.ok(back.stderr.includes(T1) && back.stderr.includes(T2), back.stderr);
}));

test('C1: a ticket boundary at or after --end is exit 4', () => withStub(stub => {
  plainSession(stub, 's', [['x', 150]]);
  stub.tickets([[T1, 100], [T2, 1000]]);
  const result = run(stub.args('tickets'));
  assert.equal(result.status, 4);
  assert.ok(result.stderr.includes(T2), result.stderr);
}));

test('M-4: ledger and tickets.json that name different tags are exit 4', () => withStub(stub => {
  plainSession(stub, 's', [['x', 150]]);
  stub.ledger([issued(T1, 100)]);
  writeFileSync(path.join(stub.mailbox, 'orchestrator', 'tickets.json'), JSON.stringify({ tickets: [{ tag: T1 }, { tag: T2 }] }));
  const result = run(stub.args('tickets'));
  assert.equal(result.status, 4);
  assert.ok(result.stderr.includes(T2), result.stderr);
}));

test('M-4: a tag issued twice, an event of a tag that was never issued, and a tag with its ticket file in two folders are exit 4', () => withStub(stub => {
  plainSession(stub, 's', [['x', 150]]);
  stub.ledger([issued(T1, 100), issued(T1, 200)], { ticketsJson: false });
  writeFileSync(path.join(stub.mailbox, 'orchestrator', 'tickets.json'), JSON.stringify({ tickets: [{ tag: T1 }] }));
  assert.equal(run(stub.args('tickets')).status, 4);
  stub.ledger([issued(T1, 100), { ts: iso(150), tag: T2, from: 'pending', to: 'active', reason: 'dispatch' }], { ticketsJson: false });
  // tickets.json names only the issued tag, so the refusal comes from the event of the tag that was never issued.
  writeFileSync(path.join(stub.mailbox, 'orchestrator', 'tickets.json'), JSON.stringify({ tickets: [{ tag: T1 }] }));
  const unissued = run(stub.args('tickets'));
  assert.equal(unissued.status, 4);
  assert.ok(unissued.stderr.includes(T2), unissued.stderr);
  stub.ledger([{ at: '2026-03-01', tag: T1, from: null, to: 'pending' }]);
  stub.ticketFile(T1, 'S1');
  stub.ticketFile(T1, 'S2');
  // The file times are those of now, so the window is placed around now; the refusal must be the one about two folders.
  const around = { start: new Date(Date.now() - 3_600_000).toISOString(), end: new Date(Date.now() + 3_600_000).toISOString() };
  const result = run(stub.args('tickets', [], around));
  assert.equal(result.status, 4);
  assert.ok(result.stderr.includes(T1) && /more than one folder/.test(result.stderr), result.stderr);
}));

test('M-5: the four usage sums, the cache-write split and the context formula use their own fields', () => withStub(stub => {
  // Distinct primes per field: input 2 and 11, output 3 and 13, cache write 5 and 17 (1h 10, 5m 7), cache read 7 and 19.
  stub.session('s', [assistant({ id: 'm1', at: 100, u: { i: 2, o: 3, c: 5, r: 7 } }), assistant({ id: 'm2', at: 110, u: { i: 11, o: 13, h: 10, m: 7, r: 19 } })]);
  stub.tickets([[T1, 50]]);
  const entry = row(stub.tickets_(), T1);
  assert.deepEqual(entry.usage, {
    input_tokens: 13, output_tokens: 16, cache_creation_input_tokens: 22, cache_read_input_tokens: 26, cache_write_1h_tokens: 15, cache_write_5m_tokens: 7,
  });
  assert.equal(entry.context_first, 2 + 5 + 7);
  assert.equal(entry.context_last, 11 + 17 + 19);
  assert.deepEqual(entry.cache_write_mismatch, { calls: 0, tokens: 0 });
}));

test('M-5: owner prompts and task notifications are counted apart and are not calls', () => withStub(stub => {
  stub.session('s', [assistant({ id: 'm1', at: 100 }), human(101), notification(102), notification(103), assistant({ id: 'm2', at: 104 }), { type: 'user', timestamp: iso(105), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'z', content: 'r' }] } }]);
  stub.tickets([[T1, 50]]);
  const entry = row(stub.tickets_(), T1);
  assert.equal(entry.calls, 2);
  assert.equal(entry.owner_prompts, 1);
  assert.equal(entry.notifications, 2);
}));

test('M-7: the pre bucket, the last ticket ending at --end, and the median without the last ticket', () => withStub(stub => {
  plainSession(stub, 's', [['p1', 50], ['a1', 120], ['a2', 130], ['b1', 220], ['b2', 230], ['b3', 240], ['b4', 250], ['c1', 310], ['c2', 320], ['c3', 330], ['c4', 340], ['c5', 350], ['c6', 999.999], ['late', 1000]]);
  stub.tickets([[T1, 100], [T2, 200], [T3, 300]]);
  const result = stub.tickets_();
  assert.equal(result.pre.calls, 1);
  assert.deepEqual([T1, T2, T3].map(tag => row(result, tag).calls), [2, 4, 6]);
  assert.deepEqual([T1, T2, T3].map(tag => row(result, tag).last), [false, false, true]);
  assert.equal(result.totals.calls, 13);
  assert.equal(result.medians['B-BUILD'].n, 2);
  assert.equal(result.medians['B-BUILD'].calls, 3);
}));

test('M-7: kind and stage come from the tag; a tag that does not follow the pattern has neither and its own median group', () => withStub(stub => {
  const odd = 'free-form-tag';
  plainSession(stub, 's', [['a', 120], ['b', 220], ['c', 320]]);
  stub.tickets([[ticketTag(3, 'R-SPEC', 4), 100], [odd, 200], [T1, 300]]);
  const result = stub.tickets_();
  assert.deepEqual([row(result, ticketTag(3, 'R-SPEC', 4)).kind, row(result, ticketTag(3, 'R-SPEC', 4)).stage], ['R-SPEC', 'S3']);
  assert.deepEqual([row(result, odd).kind, row(result, odd).stage], [null, null]);
  assert.equal(result.medians['R-SPEC']?.n, 1);
  assert.equal(result.medians.unclassified?.n, 1);
}));

test('M-8: a stage closes at the first ticket of the next new stage; a later ticket of an earlier stage does not reopen it', () => withStub(stub => {
  const s1 = ticketTag(1, 'B-BUILD', 1);
  const s2 = ticketTag(2, 'B-BUILD', 2);
  const s1fix = ticketTag(1, 'B-FIX', 3);
  const s3 = ticketTag(3, 'B-BUILD', 4);
  const context = r => ({ r });
  // The calls at 200 and 400 are at exactly the boundary of the ticket that closes the stage before: they belong to the next stage.
  plainSession(stub, 's', [['a', 150, context(1000)], ['b', 190, context(2000)], ['b2', 200, context(2500)], ['c', 250, context(3000)], ['d', 390, context(4000)], ['d2', 400, context(4500)], ['e', 450, context(5000)]]);
  stub.tickets([[s1, 100], [s2, 200], [s1fix, 300], [s3, 400]]);
  assert.deepEqual(stub.tickets_().stage_close, [
    { stage: 'S1', closed_by: s2, context_tokens: 2000 },
    { stage: 'S2', closed_by: s3, context_tokens: 4000 },
    { stage: 'S3', closed_by: null, context_tokens: 5000 },
  ]);
}));

test('M-8: calls_after_completed counts the calls of the ticket from its timed completed event, and is null without one', () => withStub(stub => {
  plainSession(stub, 's', [['a', 120], ['b', 140], ['c', 150], ['d', 160], ['e', 170], ['f', 250]]);
  stub.ledger([issued(T1, 100), { ts: iso(150), tag: T1, from: 'active', to: 'completed', reason: 'intake' }, issued(T2, 200), { at: '2026-03-01', tag: T2, from: 'active', to: 'completed', reason: 'intake' }]);
  const result = stub.tickets_();
  assert.equal(row(result, T1).calls_after_completed, 3, 'a call at exactly the completed time counts');
  assert.equal(row(result, T2).calls_after_completed, null);
}));

test('C1: the models and efforts come from the included calls only', () => withStub(stub => {
  stub.session('s', [
    assistant({ id: 'old', at: -100, model: 'model-b', effort: 'high' }),
    assistant({ id: 'in1', at: 100 }), assistant({ id: 'in2', at: 110, effort: 'low' }),
    assistant({ id: 'late', at: 1100, model: 'model-b', effort: 'high' }),
  ]);
  stub.tickets([[T1, 50]]);
  const result = stub.tickets_();
  assert.deepEqual(result.calls_by_model_effort, [{ model: MODEL, effort: 'low', calls: 1 }, { model: MODEL, effort: 'medium', calls: 1 }]);
  assert.deepEqual(row(result, T1).by_model_effort, result.calls_by_model_effort);
  assert.deepEqual(result.session_gaps, [{ session: 's', before_start: 1, at_or_after_end: 1 }]);
}));

test('C1: two sessions merge by time into one ticket interval, and session_starts counts only sessions that began there', () => withStub(stub => {
  plainSession(stub, 'first', [['a1', 100], ['a2', 300]]);
  plainSession(stub, 'second', [['b1', 200], ['b2', 310]]);
  stub.tickets([[T1, 50], [T2, 250]]);
  const result = stub.tickets_();
  assert.deepEqual([T1, T2].map(tag => row(result, tag).calls), [2, 2]);
  assert.deepEqual([T1, T2].map(tag => row(result, tag).session_starts), [2, 0]);
}));

test('C1: one session shared by two releases counts each call in at most one release and the totals add up', () => withStub(stub => {
  const ids = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6'];
  plainSession(stub, 'shared', ids.map((id, index) => [id, 100 + index * 100, { i: index + 1 }]));
  stub.tickets([[T1, 90]]);
  const middle = iso(350);
  const read = window => {
    const out = path.join(stub.root, `calls-${window.start}.jsonl`);
    ok(run(stub.args('calls', ['--out', out], window)));
    return readFileSync(out, 'utf8').trim().split('\n').map(line => JSON.parse(line)).filter(record => record.type === 'call');
  };
  const one = read({ start: START, end: middle });
  const two = read({ start: middle, end: END });
  const idsOne = one.map(record => record.message_id);
  const idsTwo = two.map(record => record.message_id);
  assert.deepEqual(idsOne, ['m1', 'm2', 'm3']);
  assert.deepEqual(idsTwo, ['m4', 'm5', 'm6']);
  assert.equal(idsOne.filter(id => idsTwo.includes(id)).length, 0);
  const whole = stub.tickets_();
  const firstHalf = stub.tickets_([], { start: START, end: middle });
  const secondHalf = stub.tickets_([], { start: middle, end: END });
  assert.equal(firstHalf.totals.calls + secondHalf.totals.calls, whole.totals.calls);
  assert.equal(firstHalf.totals.usage.input_tokens + secondHalf.totals.usage.input_tokens, whole.totals.usage.input_tokens);
  assert.equal(whole.totals.usage.input_tokens, 21);
  assert.deepEqual(firstHalf.session_gaps, [{ session: 'shared', before_start: 0, at_or_after_end: 3 }]);
  assert.deepEqual(secondHalf.session_gaps, [{ session: 'shared', before_start: 3, at_or_after_end: 0 }]);
}));

test('C1: the pre bucket and the wrap-up (last ticket) are separate rows that add up with the others', () => withStub(stub => {
  plainSession(stub, 's', [['p', 10], ['a', 120], ['z', 320]]);
  stub.tickets([[T1, 100], [T2, 300]]);
  const result = stub.tickets_();
  assert.equal(result.pre.calls + result.tickets.reduce((sum, entry) => sum + entry.calls, 0), result.totals.calls);
  assert.equal(result.pre.calls, 1);
  assert.equal(row(result, T2).last, true);
  assert.equal(row(result, T2).calls, 1);
}));

test('M-1: sidechain records are not calls of the session and are counted', () => withStub(stub => {
  stub.session('s', [assistant({ id: 'm1', at: 100 }), assistant({ id: 'm2', at: 101, sidechain: true })]);
  stub.tickets([[T1, 50]]);
  const result = stub.tickets_();
  assert.equal(row(result, T1).calls, 1);
  assert.equal(result.sidechain_records_skipped, 1);
}));

test('M-1: records of one message id that disagree on usage use the first and are counted', () => withStub(stub => {
  stub.session('s', [assistant({ id: 'm1', at: 100, u: { i: 5 } }), assistant({ id: 'm1', at: 100, u: { i: 6 } })]);
  stub.tickets([[T1, 50]]);
  const result = stub.tickets_();
  assert.equal(row(result, T1).usage.input_tokens, 5);
  assert.equal(result.usage_conflicts, 1);
}));

// ---- Rewrites (M-11) and prices (C3) ------------------------------------------------------------------------------------

test('M-11: a rewrite is a call whose cache write is above 50 percent of its context: exactly 50 is not, one token above is, one below is not', () => withStub(stub => {
  stub.session('s', [
    assistant({ id: 'equal', at: 100, u: { c: 500, r: 500 } }),
    assistant({ id: 'above', at: 110, u: { c: 501, r: 499 } }),
    assistant({ id: 'below', at: 120, u: { c: 499, r: 501 } }),
    assistant({ id: 'with-input', at: 130, u: { i: 100, c: 500, r: 400 } }), // input counts in the context: 500 of 1000 is exactly 50, not above
  ]);
  stub.tickets([[T1, 50]]);
  const entry = row(stub.tickets_(), T1);
  assert.equal(entry.rewrite_calls, 1);
  assert.equal(entry.rewrite_tokens, 501);
}));

test('M-11: the 1h and 5m split of a rewrite is carried to the sums', () => withStub(stub => {
  stub.session('s', [assistant({ id: 'rw', at: 100, u: { h: 300, m: 400, r: 100 } })]);
  stub.tickets([[T1, 50]]);
  const entry = row(stub.tickets_(), T1);
  assert.equal(entry.rewrite_calls, 1);
  assert.equal(entry.rewrite_tokens, 700);
  assert.equal(entry.usage.cache_write_1h_tokens, 300);
  assert.equal(entry.usage.cache_write_5m_tokens, 400);
}));

const PRICE_TABLE = {
  format: 'acoder-prices/1', unit: 'USD per million tokens', models: {
    'model-a': { input: 2, output: 10, cache_write_5m: 2.5, cache_write_1h: 4, cache_read: 0.1 },
    'model-b': { input: 5, output: 25, cache_write_5m: 6.25, cache_write_1h: 10, cache_read: 0.5 },
  },
};
const M = 1_000_000;
const mt = millions => Math.round(millions * M);

// The mixed-rate fixture; the dollars are worked out by hand (USD per million tokens, tokens in millions):
//   call 1, model-a (input 2, output 10, 5m 2.5, 1h 4, read 0.1): input 1.0 -> 2.00; output 0.1 -> 1.00; 5m 0.2 -> 0.50 and 1h 0.3 -> 1.20 (cache write 1.70);
//     read 4.0 -> 0.40. Context 5.5, cache write 0.5: not a rewrite.
//   call 2, model-b (input 5, output 25, 5m 6.25, 1h 10, read 0.5): input 0.2 -> 1.00; output 0.04 -> 1.00; 1h 0.6 -> 6.00; read 0.4 -> 0.20.
//     Context 1.2, cache write 0.6 is exactly 50 percent: not a rewrite.
//   call 3, model-b: input 0.1 -> 0.50; output 0.01 -> 0.25; 5m 0.4 -> 2.50; read 0.1 -> 0.05. Context 0.6, cache write 0.4: a rewrite.
//   Sums: input 2.00 + 1.00 + 0.50 = 3.50; output 1.00 + 1.00 + 0.25 = 2.25; cache write 1.70 + 6.00 + 2.50 = 10.20; read 0.40 + 0.20 + 0.05 = 0.65.
//   Gross 3.50 + 2.25 + 10.20 + 0.65 = 16.60. Without the cache-write charge of the rewrite call (2.50): 14.10.
const mixedRates = stub => {
  stub.session('s', [
    assistant({ id: 'c1', at: 100, model: 'model-a', u: { i: mt(1), o: mt(0.1), m: mt(0.2), h: mt(0.3), r: mt(4) } }),
    assistant({ id: 'c2', at: 110, model: 'model-b', u: { i: mt(0.2), o: mt(0.04), h: mt(0.6), r: mt(0.4) } }),
    assistant({ id: 'c3', at: 120, model: 'model-b', u: { i: mt(0.1), o: mt(0.01), m: mt(0.4), h: 0, r: mt(0.1) } }),
  ]);
  stub.tickets([[T1, 50]]);
  return stub.prices(PRICE_TABLE);
};

test('C3: a mixed-rate ticket is priced by hand-calculated amounts: each category once, gross as the sum of the four', () => withStub(stub => {
  const prices = mixedRates(stub);
  const entry = row(stub.tickets_(['--prices', prices]), T1);
  assert.equal(entry.rewrite_calls, 1);
  assert.equal(entry.rewrite_tokens, 400_000);
  assert.deepEqual(entry.usd, { input: 3.5, output: 2.25, cache_write: 10.2, cache_read: 0.65, gross: 16.6, without_rewrite_cache_writes: 14.1 });
}));

test('C3: the totals row carries the gross cost, the prices block the sha256 of the price file, and the file is named by its last component', () => withStub(stub => {
  const prices = mixedRates(stub);
  const result = stub.tickets_(['--prices', prices]);
  assert.equal(result.totals.usd.gross, 16.6);
  assert.equal(result.prices.sha256, sha(readFileSync(prices)));
  assert.equal(result.prices.file, 'prices.json');
  assert.equal(result.prices.unit, 'USD per million tokens');
  assert.deepEqual(result.unpriced_models, []);
}));

test('C3: the median of the gross cost is taken over the tickets of a kind without the last one, and is null when one of them is unpriced', () => withStub(stub => {
  // model-a charges 2 per million input tokens: 1 million is 2.00, 3 million is 6.00, the last ticket (10 million) is left out.
  plainSession(stub, 's', [['a', 120, { i: mt(1) }], ['b', 220, { i: mt(3) }], ['c', 320, { i: mt(10) }]]);
  stub.tickets([[T1, 100], [T2, 200], [T3, 300]]);
  const prices = stub.prices(PRICE_TABLE);
  assert.equal(stub.tickets_(['--prices', prices]).medians['B-BUILD'].gross_usd, 4);
  plainSession(stub, 's', [['a', 120, { i: mt(1) }], ['b', 220, { i: mt(3) }, { model: 'model-z' }], ['c', 320, { i: mt(10) }]]);
  assert.equal(stub.tickets_(['--prices', prices]).medians['B-BUILD'].gross_usd, null);
}));

test('C3: a model missing from the table gives null dollars, not zero; the ticket and the totals are null, the tokens are still counted', () => withStub(stub => {
  stub.session('s', [assistant({ id: 'c1', at: 100, model: 'model-a', u: { i: mt(1) } }), assistant({ id: 'c2', at: 110, model: 'model-z', u: { i: mt(1) } })]);
  stub.tickets([[T1, 50]]);
  const result = stub.tickets_(['--prices', stub.prices(PRICE_TABLE)]);
  assert.equal(row(result, T1).usd, null);
  assert.equal(result.totals.usd, null);
  assert.equal(row(result, T1).usage.input_tokens, 2_000_000);
  assert.deepEqual(result.unpriced_models, ['model-z']);
}));

test('C3: without --prices every dollar figure is null and the prices block is null', () => withStub(stub => {
  mixedRates(stub);
  const result = stub.tickets_();
  assert.equal(result.prices, null);
  assert.equal(row(result, T1).usd, null);
  assert.equal(result.totals.usd, null);
}));

test('C3: --require-prices with a model missing from the table is exit 5, names the model and writes nothing', () => withStub(stub => {
  stub.session('s', [assistant({ id: 'c1', at: 100, model: 'model-z', u: { i: mt(1) } })]);
  stub.tickets([[T1, 50]]);
  const result = run(stub.args('tickets', ['--prices', stub.prices(PRICE_TABLE), '--require-prices', '--out', stub.output]));
  assert.equal(result.status, 5);
  assert.ok(result.stderr.includes('model-z'), result.stderr);
  assert.equal(result.stdout, '');
  assert.equal(existsSync(stub.output), false);
  // With every model priced the same flag is satisfied.
  stub.session('s', [assistant({ id: 'c1', at: 100, model: 'model-a', u: { i: mt(1) } })]);
  ok(run(stub.args('tickets', ['--prices', stub.prices(PRICE_TABLE), '--require-prices'])));
}));

test('C3: a cache-write total that differs from the sum of the 1h and 5m buckets is reported, the buckets are charged and nothing is averaged', () => withStub(stub => {
  // Total 1.0 million, buckets 0.3 (5m) and 0.6 (1h): the difference of 0.1 million is reported; model-a charges 0.3 x 2.5 + 0.6 x 4 = 3.15.
  stub.session('s', [assistant({ id: 'c1', at: 100, u: { c: mt(1), m: mt(0.3), h: mt(0.6) } })]);
  stub.tickets([[T1, 50]]);
  const entry = row(stub.tickets_(['--prices', stub.prices(PRICE_TABLE)]), T1);
  assert.deepEqual(entry.cache_write_mismatch, { calls: 1, tokens: 100_000 });
  assert.equal(entry.usd.cache_write, 3.15);
  assert.equal(entry.usage.cache_creation_input_tokens, 1 * M);
}));

test('C3: a call without the 1h and 5m split cannot be priced: null dollars and a count', () => withStub(stub => {
  const record = assistant({ id: 'c1', at: 100, u: { c: 10 } });
  delete record.message.usage.cache_creation;
  stub.session('s', [record]);
  stub.tickets([[T1, 50]]);
  const entry = row(stub.tickets_(['--prices', stub.prices(PRICE_TABLE)]), T1);
  assert.equal(entry.cache_write_split_missing_calls, 1);
  assert.equal(entry.usd, null);
  assert.equal(entry.usage.cache_creation_input_tokens, 10);
}));

test('C3: the price file must say its unit; a wrong unit or a missing table is exit 3', () => withStub(stub => {
  mixedRates(stub);
  for (const bad of [{ ...PRICE_TABLE, unit: 'USD per token' }, { format: 'acoder-prices/1', unit: 'USD per million tokens' }, { ...PRICE_TABLE, models: { 'model-a': { input: 2 } } }]) {
    const result = run(stub.args('tickets', ['--prices', stub.prices(bad)]));
    assert.equal(result.status, 3, result.stderr);
    assert.equal(result.stdout, '');
  }
}));

// ---- Skill size (section 2, C2, M-12) ----------------------------------------------------------------------------------

const makeRepo = stub => {
  const directory = path.join(stub.root, 'repo');
  mkdirSync(directory);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Stub', '-c', 'user.email=stub@example.invalid', '-C', directory, ...args], { env: gitEnvironment(), stdio: ['ignore', 'pipe', 'pipe'] });
  git('init', '-q', '-b', 'main');
  const write = (file, text) => { mkdirSync(path.dirname(path.join(directory, file)), { recursive: true }); writeFileSync(path.join(directory, file), text); };
  write('skills/acoder-orchestrator/SKILL.md', 'one two three\n');
  write('skills/acoder-orchestrator/references/role.md', 'four five six seven eight\n');
  write('skills/acoder-orchestrator/references/directed.md', 'eight nine\n');
  write('skills/acoder-builder/SKILL.md', 'b one\n');
  write('skills/acoder-builder/references/role.md', 'b two three\n');
  write('skills/acoder-reviewer/SKILL.md', 'r one\n');
  write('skills/acoder-reviewer/references/role.md', 'r two\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'one');
  git('tag', 'v1');
  write('skills/acoder-orchestrator/references/role.md', 'four five six seven eight nine ten\n');
  git('commit', '-q', '-a', '-m', 'two');
  git('tag', 'v2');
  // The working tree differs from both tags: the tool must read the tags, not the folder.
  write('skills/acoder-orchestrator/SKILL.md', 'changed after the tags\n');
  return directory;
};

// A load of a skill file: the call reads it, one result answers it, the next call's context grows by `tokens`.
// The reading call has context 1000 and 20 output tokens, so the next call's context is 1020 + tokens.
const loadRecords = (name, at, chars, tokens, { file = 'acoder-orchestrator/SKILL.md', input = {}, resultExtra = [], error = false, before = [], between = [], second = null, skipResult = false, resultId = `${name}-tu` } = {}) => [
  assistant({ id: `${name}-x`, at, u: { i: 100, o: 20, r: 900 }, blocks: [readUse(`${name}-tu`, file, input), ...(second ? [second] : [])] }),
  ...before,
  ...(skipResult ? [] : [toolResult(at + 1, resultId, chars, { extra: resultExtra, error })]),
  ...between,
  assistant({ id: `${name}-y`, at: at + 2, u: { c: tokens, r: 1020 } }),
];

test('C2: skill-size reads the tags from the repository, bytes and words of the tag, labelled a snapshot estimate', () => withStub(stub => {
  const repo = makeRepo(stub);
  const result = parsed(run(['skill-size', '--repo', repo, '--tags', 'v1,v2']));
  assert.deepEqual(result.tags.map(entry => entry.tag), ['v1', 'v2']);
  for (const entry of result.tags) assert.equal(entry.label, 'snapshot estimate');
  const [v1, v2] = result.tags;
  assert.deepEqual([v1.skills.orchestrator.always_loaded.bytes, v1.skills.orchestrator.always_loaded.words], [40, 8]);
  assert.deepEqual([v2.skills.orchestrator.always_loaded.bytes, v2.skills.orchestrator.always_loaded.words], [49, 10]);
  assert.deepEqual([v1.skills.orchestrator.directed_module.bytes, v1.skills.orchestrator.directed_module.words], [11, 2]);
  assert.deepEqual([v1.skills.builder.always_loaded.bytes, v1.skills.builder.always_loaded.words], [18, 5]);
  assert.deepEqual([v1.skills.reviewer.always_loaded.bytes, v1.skills.reviewer.always_loaded.words], [12, 4]);
  assert.equal(v1.skills.builder.directed_module, null);
  assert.deepEqual(v1.skills.orchestrator.files.map(file => file.path), ['SKILL.md', 'references/role.md', 'references/directed.md']);
}));

test('M-12: with no transcript the token estimate is null, not a guess', () => withStub(stub => {
  const result = parsed(run(['skill-size', '--repo', makeRepo(stub), '--tags', 'v1']));
  assert.equal(result.calibration, null);
  assert.equal(result.tags[0].skills.orchestrator.always_loaded.tokens_est, null);
  assert.equal(result.tags[0].skills.orchestrator.always_loaded.tokens_est_range, null);
}));

test('M-12: transcripts without an eligible load give a null estimate and the count of eligible loads is zero', () => withStub(stub => {
  plainSession(stub, 's', [['a', 100], ['b', 110]]);
  stub.tickets([[T1, 50]]);
  const result = parsed(run([...stub.args('skill-size', ['--repo', makeRepo(stub), '--tags', 'v1'])]));
  assert.equal(result.calibration.eligible_loads, 0);
  assert.equal(result.calibration.ratio, null);
  assert.equal(result.tags[0].skills.orchestrator.always_loaded.tokens_est, null);
}));

test('C2: the estimate is bytes divided by the median ratio of the eligible loads, with the minimum and maximum printed', () => withStub(stub => {
  // Ratios 2.0 (1000 characters, 500 tokens), 4.0 and 2.5: median 2.5, minimum 2.0, maximum 4.0.
  stub.session('s', [
    assistant({ id: 'first', at: 90 }),
    ...loadRecords('l1', 100, 1000, 500), ...loadRecords('l2', 200, 2000, 500, { file: 'acoder-builder/references/role.md' }), ...loadRecords('l3', 300, 1250, 500, { file: 'acoder-orchestrator/references/directed.md' }),
  ]);
  stub.tickets([[T1, 50]]);
  const result = parsed(run(stub.args('skill-size', ['--repo', makeRepo(stub), '--tags', 'v1'])));
  assert.deepEqual(result.calibration.ratio, { median: 2.5, min: 2, max: 4 });
  assert.equal(result.calibration.eligible_loads, 3);
  assert.equal(result.calibration.rejected_loads, 0);
  assert.equal(result.calibration.unit, 'characters of loaded result per token');
  const always = result.tags[0].skills.orchestrator.always_loaded;
  assert.equal(always.tokens_est, 16);
  assert.deepEqual(always.tokens_est_range, [10, 20]);
  assert.equal(result.tags[0].skills.orchestrator.directed_module.tokens_est, 4);
}));

test('C2: a partial, concurrent, mixed, interleaved, unanswered, errored or growth-less load is rejected and counted, not measured', () => withStub(stub => {
  const other = { type: 'tool_use', id: 'other-tu', name: 'Bash', input: { command: 'ls' } };
  stub.session('s', [
    assistant({ id: 'first', at: 90 }),
    ...loadRecords('ok', 100, 1000, 500),
    ...loadRecords('partial', 200, 1000, 500, { input: { offset: 5, limit: 10 } }),
    ...loadRecords('limit', 210, 1000, 500, { input: { limit: 10 } }),
    ...loadRecords('concurrent', 300, 1000, 500, { second: other }),
    ...loadRecords('mixed', 400, 1000, 500, { resultExtra: [{ type: 'text', text: 'extra block' }] }),
    ...loadRecords('interleaved', 500, 1000, 500, { between: [human(502)] }),
    ...loadRecords('interleaved-early', 550, 1000, 500, { before: [human(550.5)] }),
    ...loadRecords('errored', 600, 1000, 500, { error: true }),
    ...loadRecords('flat', 700, 1000, 0),
    ...loadRecords('unanswered', 800, 1000, 500, { skipResult: true }),
    ...loadRecords('other-result', 900, 1000, 500, { resultId: 'someone-else' }),
  ]);
  stub.tickets([[T1, 50]]);
  const result = parsed(run(stub.args('skill-size', ['--repo', makeRepo(stub), '--tags', 'v1'])));
  assert.equal(result.calibration.eligible_loads, 1);
  assert.equal(result.calibration.rejected_loads, 10);
  assert.deepEqual(result.calibration.rejected, { concurrent: 1, error_result: 1, interleaved: 2, mixed: 2, no_growth: 1, no_result: 1, partial: 2 });
  assert.deepEqual(result.calibration.ratio, { median: 2, min: 2, max: 2 });
}));

test('C2: a load whose reading call is the last of its session has no next call and is rejected', () => withStub(stub => {
  const records = loadRecords('tail', 100, 1000, 500);
  records.pop();
  stub.session('s', [assistant({ id: 'first', at: 90 }), ...records]);
  stub.tickets([[T1, 50]]);
  const result = parsed(run(stub.args('skill-size', ['--repo', makeRepo(stub), '--tags', 'v1'])));
  assert.equal(result.calibration.eligible_loads, 0);
  assert.deepEqual(result.calibration.rejected, { no_next_call: 1 });
}));

test('C2: only the included calls calibrate: a load outside [start, end) is not counted', () => withStub(stub => {
  stub.session('s', [assistant({ id: 'first', at: 90 }), ...loadRecords('inside', 100, 1000, 500), ...loadRecords('outside', 1100, 4000, 500)]);
  stub.tickets([[T1, 50]]);
  const result = parsed(run(stub.args('skill-size', ['--repo', makeRepo(stub), '--tags', 'v1'])));
  assert.equal(result.calibration.eligible_loads, 1);
  assert.deepEqual(result.calibration.ratio, { median: 2, min: 2, max: 2 });
}));

test('C2: loads are reported on the ticket that incurred them, the unmeasurable ones as null', () => withStub(stub => {
  stub.session('s', [
    assistant({ id: 'first', at: 90 }),
    ...loadRecords('pre', 95, 1000, 500),
    ...loadRecords('t1', 120, 1500, 500),
    ...loadRecords('t2a', 220, 1000, 500), ...loadRecords('t2b', 230, 1000, 500, { input: { limit: 4 } }),
  ]);
  stub.tickets([[T1, 100], [T2, 200]]);
  const result = stub.tickets_();
  assert.deepEqual(result.pre.skill_loads, { loads: 1, eligible: 1, rejected: 0, measured_tokens: 500 });
  assert.deepEqual(row(result, T1).skill_loads, { loads: 1, eligible: 1, rejected: 0, measured_tokens: 500 });
  assert.deepEqual(row(result, T2).skill_loads, { loads: 2, eligible: 1, rejected: 1, measured_tokens: null });
}));

test('C2: a ticket with no load reports zero loads and zero measured tokens', () => withStub(stub => {
  plainSession(stub, 's', [['a', 120]]);
  stub.tickets([[T1, 100]]);
  assert.deepEqual(row(stub.tickets_(), T1).skill_loads, { loads: 0, eligible: 0, rejected: 0, measured_tokens: 0 });
}));

test('C2: skill-size refuses an unknown tag or a repository that is not one: exit 3, and the working folder is not read', () => withStub(stub => {
  const repo = makeRepo(stub);
  assert.equal(run(['skill-size', '--repo', repo, '--tags', 'v1,nope']).status, 3);
  assert.equal(run(['skill-size', '--repo', path.join(stub.root, 'missing'), '--tags', 'v1']).status, 3);
  assert.equal(run(['skill-size', '--repo', repo, '--tags', '-x']).status, 2);
}));

// ---- Calls (C5) ---------------------------------------------------------------------------------------------------------

const readLines = file => readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line));

test('C5: calls writes sanitized per-call records with the ticket and the boundary source, and nothing else', () => withStub(stub => {
  plainSession(stub, 's', [['p', 10, { i: 1 }], ['a', 120, { i: 2, o: 3, h: 5, m: 6, r: 7 }, { effort: 'high' }]]);
  stub.tickets([[T1, 100]]);
  const result = run(stub.args('calls', ['--out', stub.output]));
  ok(result);
  assert.deepEqual(JSON.parse(result.stdout), { format: 'acoder-orchestrator-cost/1', command: 'calls', records: 2 });
  const [pre, call] = readLines(stub.output);
  assert.deepEqual(pre, {
    type: 'call', session: 's', message_id: 'p', ts: iso(10), model: MODEL, effort: 'medium', input_tokens: 1, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0,
    cache_write_1h_tokens: 0, cache_write_5m_tokens: 0, cache_write_split_present: true, bucket: 'pre', ticket: null, boundary_source: null, load: null,
  });
  assert.deepEqual(call, {
    type: 'call', session: 's', message_id: 'a', ts: iso(120), model: MODEL, effort: 'high', input_tokens: 2, output_tokens: 3, cache_creation_input_tokens: 11, cache_read_input_tokens: 7,
    cache_write_1h_tokens: 5, cache_write_5m_tokens: 6, cache_write_split_present: true, bucket: 'ticket', ticket: T1, boundary_source: 'ledger', load: null,
  });
}));

test('C5: prompts and notifications are records of their own kind with the ticket they fall in', () => withStub(stub => {
  stub.session('s', [assistant({ id: 'a', at: 120 }), human(130), notification(140)]);
  stub.tickets([[T1, 100]]);
  ok(run(stub.args('calls', ['--out', stub.output])));
  const events = readLines(stub.output).filter(record => record.type === 'event');
  assert.deepEqual(events, [
    { type: 'event', event: 'owner_prompt', session: 's', ts: iso(130), bucket: 'ticket', ticket: T1 },
    { type: 'event', event: 'notification', session: 's', ts: iso(140), bucket: 'ticket', ticket: T1 },
  ]);
}));

test('C5: the ticket sums of tickets are recomputed from the calls output', () => withStub(stub => {
  const uses = [['p', 10, { i: 1, o: 2, c: 3, r: 4 }], ['a', 120, { i: 5, o: 6, h: 7, m: 8, r: 9 }], ['b', 130, { i: 10, o: 11, c: 12, r: 13 }], ['c', 230, { i: 14, o: 15, m: 16, r: 17 }], ['d', 330, { i: 18, o: 19, h: 20, r: 21 }]];
  stub.session('s', [...uses.map(([id, at, u]) => assistant({ id, at, u })), human(131), notification(231)]);
  stub.tickets([[T1, 100], [T2, 200], [T3, 300]]);
  const result = stub.tickets_();
  ok(run(stub.args('calls', ['--out', stub.output])));
  const records = readLines(stub.output);
  const rebuilt = {};
  for (const record of records) {
    const key = record.ticket ?? 'pre';
    const sums = rebuilt[key] ??= { calls: 0, prompts: 0, notices: 0, input: 0, output: 0, write: 0, read: 0, h: 0, m: 0, source: record.boundary_source };
    if (record.type === 'event') { sums[record.event === 'owner_prompt' ? 'prompts' : 'notices']++; continue; }
    sums.calls++; sums.input += record.input_tokens; sums.output += record.output_tokens; sums.write += record.cache_creation_input_tokens; sums.read += record.cache_read_input_tokens;
    sums.h += record.cache_write_1h_tokens; sums.m += record.cache_write_5m_tokens;
  }
  for (const entry of [...result.tickets, { ...result.pre, tag: 'pre' }]) {
    const sums = rebuilt[entry.tag];
    assert.deepEqual([sums.calls, sums.prompts, sums.notices, sums.input, sums.output, sums.write, sums.read, sums.h, sums.m],
      [entry.calls, entry.owner_prompts, entry.notifications, entry.usage.input_tokens, entry.usage.output_tokens, entry.usage.cache_creation_input_tokens, entry.usage.cache_read_input_tokens,
        entry.usage.cache_write_1h_tokens, entry.usage.cache_write_5m_tokens], entry.tag);
    if (entry.tag !== 'pre') assert.equal(sums.source, entry.boundary_source);
  }
}));

test('C5: the skill-size calibration is recomputed from the load fields of the calls output', () => withStub(stub => {
  stub.session('s', [assistant({ id: 'first', at: 90 }), ...loadRecords('l1', 100, 1000, 500), ...loadRecords('l2', 200, 2000, 500, { input: { limit: 3 } })]);
  stub.tickets([[T1, 50]]);
  ok(run(stub.args('calls', ['--out', stub.output])));
  const loads = readLines(stub.output).filter(record => record.type === 'call' && record.load !== null).map(record => record.load);
  assert.deepEqual(loads, [
    { file: 'acoder-orchestrator/SKILL.md', eligible: true, reject: null, result_chars: 1000, result_tokens: 500 },
    { file: 'acoder-orchestrator/SKILL.md', eligible: false, reject: 'partial', result_chars: null, result_tokens: null },
  ]);
}));

// ---- Never reads text into output (M-9) ---------------------------------------------------------------------------------

const MARKERS = { text: 'zq-text-marker-7f3a', thinking: 'zq-thinking-marker-81bc', input: 'zq-input-marker-5d20', result: 'zq-result-marker-c9e4', home: [...homeLike.split('/'), 'zq-home-marker-3b17'].join('/'), prompt: 'zq-prompt-marker-44aa', reason: 'zq-reason-marker-90de' };

// A release whose records carry a marker in every place the tool must not read from.
const leakyStub = stub => {
  const calls = [
    assistant({ id: 'a', at: 120, blocks: [{ type: 'text', text: MARKERS.text }, { type: 'thinking', thinking: MARKERS.thinking }, { type: 'tool_use', id: 'tu-a', name: 'Bash', input: { command: `cat ${MARKERS.home} ${MARKERS.input}` } }] }),
    toolResult(121, 'tu-a', 10),
    { ...assistant({ id: 'b', at: 130, u: { i: 1_000 }, blocks: [readUse('tu-b', 'acoder-orchestrator/SKILL.md'), { type: 'text', text: MARKERS.text }] }), cwd: MARKERS.home },
    { type: 'user', timestamp: iso(131), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu-b', content: MARKERS.result }] } },
    assistant({ id: 'c', at: 140, u: { i: 1_100 } }),
    { type: 'user', timestamp: iso(150), origin: { kind: 'human' }, message: { role: 'user', content: MARKERS.prompt }, cwd: MARKERS.home },
  ];
  stub.session('s', calls);
  stub.ledger([{ ...issued(T1, 100), reason: MARKERS.reason }]);
  return calls;
};
const leakChecks = (stub, outputs) => {
  const needles = [...Object.values(MARKERS), homeLike, stub.root, os.tmpdir()];
  for (const [what, text] of outputs) for (const needle of needles) assert.equal(text.includes(needle), false, `${what} holds ${needle}`);
};

test('M-9: no text, thinking, tool input, tool result, prompt, ledger reason or path of the inputs reaches any output of any sub-command', () => withStub(stub => {
  leakyStub(stub);
  const repo = makeRepo(stub);
  const prices = stub.prices(PRICE_TABLE);
  const commands = [
    stub.args('sessions'), stub.args('tickets', ['--prices', prices]), stub.args('tickets', ['--prices', prices, '--out', stub.output]),
    stub.args('calls', ['--out', path.join(stub.root, 'result', 'calls.jsonl')]), stub.args('skill-size', ['--repo', repo, '--tags', 'v1,v2']),
  ];
  for (const args of commands) {
    const result = ok(run(args));
    const outputs = [['stdout', result.stdout], ['stderr', result.stderr]];
    for (const name of readdirSync(path.dirname(stub.output))) outputs.push([name, readFileSync(path.join(path.dirname(stub.output), name), 'utf8')]);
    leakChecks(stub, outputs);
  }
  // The planted material is really in the inputs: the tool saw the same records and counted them.
  assert.equal(row(stub.tickets_(), T1).calls, 3);
}));

test('M-9: no input text or path reaches stderr or stdout at any error exit', () => withStub(stub => {
  leakyStub(stub);
  const out = stub.output;
  const refusals = [];
  // exit 3: a broken line that holds a marker; the message names the file and the line number only.
  writeFileSync(path.join(stub.transcripts, 'broken.jsonl'), `${JSON.stringify(assistant({ id: 'z', at: 1 }))}\n{"text": "${MARKERS.text}" ${MARKERS.input}\n`);
  refusals.push([run(stub.args('tickets', ['--out', out])), 3]);
  const broken = refusals[0][0];
  assert.ok(/broken\.jsonl/.test(broken.stderr) && /line 2/.test(broken.stderr), broken.stderr);
  rmSync(path.join(stub.transcripts, 'broken.jsonl'));
  // exit 4: a ledger event for a tag that tickets.json does not know, with a marker as its reason.
  stub.ledger([{ ...issued(T1, 100), reason: MARKERS.reason }, { ...issued(T2, 200), reason: MARKERS.reason }], { ticketsJson: false });
  writeFileSync(path.join(stub.mailbox, 'orchestrator', 'tickets.json'), JSON.stringify({ tickets: [{ tag: T1, state: MARKERS.reason }] }));
  refusals.push([run(stub.args('tickets', ['--out', out])), 4]);
  // exit 2: an argument that holds a marker, and an --out inside an input.
  refusals.push([run([...stub.args('tickets'), `--${MARKERS.input}`, 'x']), 2]);
  refusals.push([run(stub.args('tickets', ['--out', path.join(stub.transcripts, 'result.json')])), 2]);
  refusals.push([run(stub.args('tickets', ['--out', path.join(stub.mailbox, 'result.json')])), 2]);
  // exit 5.
  stub.tickets([[T1, 100]]);
  refusals.push([run(stub.args('tickets', ['--prices', stub.prices({ ...PRICE_TABLE, models: {} }), '--require-prices'])), 5]);
  for (const [result, status] of refusals) {
    assert.equal(result.status, status, result.stderr);
    leakChecks(stub, [['stdout', result.stdout], ['stderr', result.stderr]]);
  }
}));

test('M-9: an identifier that is not on the closed pattern (a model, an effort, a session name) is printed as unrecognized, never as it is', () => withStub(stub => {
  const odd = `zq id with spaces ${MARKERS.text}`;
  stub.session('s', [assistant({ id: 'a', at: 120, model: odd, effort: odd })]);
  stub.tickets([[T1, 100]]);
  const result = run(stub.args('tickets'));
  assert.deepEqual(JSON.parse(result.stdout).calls_by_model_effort, [{ model: 'unrecognized', effort: 'unrecognized', calls: 1 }]);
  leakChecks(stub, [['stdout', result.stdout]]);
}));

test('M-9: paths are printed as their last component, never absolute', () => withStub(stub => {
  leakyStub(stub);
  const result = ok(run(stub.args('tickets', ['--prices', stub.prices(PRICE_TABLE)])));
  const parsedResult = JSON.parse(result.stdout);
  assert.equal(parsedResult.inputs.transcripts, 'transcripts');
  assert.equal(parsedResult.inputs.mailbox, RELEASE);
  assert.equal(parsedResult.inputs.prices, 'prices.json');
  assert.equal(/\/(?:private|var|tmp|Users|home)\//.test(result.stdout), false);
}));

// ---- Refusals leave things as they were (M-10) ------------------------------------------------------------------------------

test('M-10: every refusal leaves the inputs and an existing --out target byte-identical', () => withStub(stub => {
  leakyStub(stub);
  writeFileSync(stub.output, 'previous result\n');
  const before = snapshot(stub.root);
  const out = ['--out', stub.output];
  const attempts = [
    [run([...stub.args('tickets', out), '--bogus', '1']), 2],
    [run(stub.args('tickets', ['--out', path.join(stub.transcripts, 'result.json')])), 2],
    [run(stub.args('tickets', ['--out', path.join(stub.mailbox, 'orchestrator', 'result.json')])), 2],
    [run(stub.args('tickets', ['--prices', stub.prices(PRICE_TABLE), '--require-prices', ...out], { start: END, end: START })), 2],
    [run(stub.args('tickets', ['--prices', stub.prices({ ...PRICE_TABLE, models: {} }), '--require-prices', ...out])), 5],
  ];
  const mid = snapshot(stub.root);
  writeFileSync(path.join(stub.transcripts, 'bad.jsonl'), 'not json\n');
  attempts.push([run(stub.args('tickets', out)), 3]);
  rmSync(path.join(stub.transcripts, 'bad.jsonl'));
  stub.ledger([issued(T1, 100), issued(T2, 100)]);
  const withTie = snapshot(stub.root);
  attempts.push([run(stub.args('tickets', out)), 4]);
  for (const [result, status] of attempts) assert.equal(result.status, status, result.stderr);
  // The price file written for two refusals is the only new file; nothing else changed.
  const afterPrices = { ...before, 'prices.json': mid['prices.json'] };
  assert.deepEqual(mid, afterPrices);
  assert.deepEqual(snapshot(stub.root), withTie);
  assert.equal(readFileSync(stub.output, 'utf8'), 'previous result\n');
}));

test('M-10: a refused --out inside the transcripts or the mailbox creates no file there; a calls run without refusal replaces the target only once it has succeeded', () => withStub(stub => {
  leakyStub(stub);
  const before = snapshot(stub.root);
  assert.equal(run(stub.args('calls', ['--out', path.join(stub.transcripts, 'calls.jsonl')])).status, 2);
  assert.equal(run(stub.args('calls', ['--out', path.join(stub.mailbox, 'calls.jsonl')])).status, 2);
  assert.equal(run(stub.args('sessions', ['--out', path.join(stub.transcripts, 'x', '..', 'sessions.json')])).status, 2);
  assert.deepEqual(snapshot(stub.root), before);
  ok(run(stub.args('sessions', ['--out', stub.output])));
  assert.equal(JSON.parse(readFileSync(stub.output, 'utf8')).command, 'sessions');
}));

test('M-10: exit 3 names the file by its last component and the line number, and a missing input is exit 3', () => withStub(stub => {
  leakyStub(stub);
  writeFileSync(path.join(stub.transcripts, 'second.jsonl'), `${JSON.stringify(assistant({ id: 'q', at: 5 }))}\n\n[1,2]\n`);
  const result = run(stub.args('sessions'));
  assert.equal(result.status, 3);
  assert.ok(/second\.jsonl/.test(result.stderr) && /line 3/.test(result.stderr), result.stderr);
  assert.equal(result.stderr.includes(stub.root), false);
  const missing = run([...stub.args('sessions').slice(0, 2), path.join(stub.root, 'nowhere'), ...stub.args('sessions').slice(3)]);
  assert.equal(missing.status, 3, missing.stderr);
}));

test('M-10: a transcript whose assistant record has no usable usage or time is exit 3', () => withStub(stub => {
  const noUsage = assistant({ id: 'a', at: 120 });
  delete noUsage.message.usage.output_tokens;
  stub.session('s', [noUsage]);
  stub.tickets([[T1, 100]]);
  assert.equal(run(stub.args('tickets')).status, 3);
  stub.session('s', [{ ...assistant({ id: 'a', at: 120 }), timestamp: 'later' }]);
  assert.equal(run(stub.args('tickets')).status, 3);
}));

test('M-10: --out works for sessions, tickets and skill-size, writing the same JSON that stdout would have', () => withStub(stub => {
  plainSession(stub, 's', [['a', 120]]);
  stub.tickets([[T1, 100]]);
  const repo = makeRepo(stub);
  for (const args of [stub.args('sessions'), stub.args('tickets'), stub.args('skill-size', ['--repo', repo, '--tags', 'v1'])]) {
    const plain = ok(run(args));
    const target = path.join(stub.root, 'result', `${args[0]}.json`);
    const written = ok(run([...args, '--out', target]));
    assert.equal(written.stdout, '');
    assert.equal(readFileSync(target, 'utf8'), plain.stdout);
  }
}));

// ---- Fix round (ticket acoder-S1-B-FIX-r5): F-1 identical ticket copies, F-2 parallel skill loads, F-3 a stable sessions output ------------

const LEDGER_DATE_ONLY = tag => [{ at: '2026-03-01', tag, from: null, to: 'pending', reason: 'issued' }];

// A ticket file with explicit bytes in a folder of the mailbox, its modification time set to `seconds` of the window (the tests that place a
// boundary use --ignore-birth-time, so the time a copy is born at cannot decide the result).
const copyOf = (stub, tag, folder, seconds, tail = '') => {
  const file = path.join(stub.mailbox, folder, `ticket-${tag}.md`);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `TICKET ${tag}\nTo: BUILDER\n${tail}`);
  utimesSync(file, new Date(BASE + seconds * 1000), new Date(BASE + seconds * 1000));
  return file;
};

// One ticket with no timed ledger event (its boundary is a file time) and calls at 90, 150 and 160 seconds.
const copiesScenario = (stub, copies) => {
  stub.ledger(LEDGER_DATE_ONLY(T1));
  plainSession(stub, 's', [['pre', 90], ['a', 150], ['b', 160]]);
  for (const [folder, seconds, tail] of copies) copyOf(stub, T1, folder, seconds, tail);
};

test('F-1: identical copies of a ticket file (the stage folder and a review folder) are one ticket; the stage folder copy sets the boundary, and the source says so', () => withStub(stub => {
  const single = withStub(alone => { copiesScenario(alone, [['S1', 100]]); return alone.tickets_(['--ignore-birth-time']); });
  // The review copy is the older one: a rule that took the earliest copy would put the boundary at 50 seconds and the 90-second call into the ticket.
  copiesScenario(stub, [['review-' + T1, 50], ['S1', 100]]);
  const result = stub.tickets_(['--ignore-birth-time']);
  assert.equal(row(result, T1).boundary, iso(100));
  assert.equal(row(result, T1).boundary_source, 'mtime:stage-copy');
  assert.equal(result.pre.calls, 1);
  assert.equal(row(result, T1).calls, 2);
  // The same numbers as the one copy; only the boundary source differs.
  const strip = value => ({ ...value, tickets: value.tickets.map(entry => ({ ...entry, boundary_source: null })) });
  assert.deepEqual(strip(result), strip(single));
  ok(run(stub.args('calls', ['--ignore-birth-time', '--out', stub.output])));
  const sources = new Set(readLines(stub.output).filter(record => record.type === 'call' && record.ticket === T1).map(record => record.boundary_source));
  assert.deepEqual([...sources], ['mtime:stage-copy']);
}));

test('F-1: with the born-at time of the files the source names the choice too (birth or modification time, by the file system)', () => withStub(stub => {
  stub.ledger(LEDGER_DATE_ONLY(T1));
  stub.ticketFile(T1, `review-${T1}`);
  stub.ticketFile(T1, 'S1');
  const around = { start: new Date(Date.now() - 3_600_000).toISOString(), end: new Date(Date.now() + 3_600_000).toISOString() };
  const result = parsed(run(stub.args('tickets', [], around)));
  assert.match(row(result, T1).boundary_source, /^(birth|mtime):stage-copy$/);
}));

test('F-1: identical copies and no stage folder: the earliest copy sets the boundary, and the source says so', () => withStub(stub => {
  // The later folder name sorts first, so neither the order of the folders nor the order of their names can be the reason for the choice.
  copiesScenario(stub, [['review-a', 120], ['review-b', 100]]);
  const result = stub.tickets_(['--ignore-birth-time']);
  assert.equal(row(result, T1).boundary, iso(100));
  assert.equal(row(result, T1).boundary_source, 'mtime:earliest-copy');
}));

test('F-1: copies that differ in a byte are exit 4 naming the tag, and the inputs are left as they were', () => withStub(stub => {
  copiesScenario(stub, [['S1', 100], ['review-' + T1, 100, 'one more line\n']]);
  const before = snapshot(stub.root);
  for (const command of [stub.args('tickets', ['--ignore-birth-time']), stub.args('calls', ['--ignore-birth-time', '--out', stub.output])]) {
    const result = run(command);
    assert.equal(result.status, 4, result.stderr);
    assert.ok(result.stderr.includes(T1) && /more than one folder/.test(result.stderr), result.stderr);
    assert.equal(result.stdout, '');
  }
  assert.deepEqual(snapshot(stub.root), before);
}));

// The reading call has context 1000 (input 100 + cache read 900) and 20 output tokens, so the next call's context is 1020 + tokens and the
// context step of the message is tokens. By hand, for the test below: two reads of 1000 and 1500 characters answered in one step of 1000
// tokens give 2500 / 1000 = 2.5 characters per token; a single load of 1000 characters and 500 tokens gives 2.0; the median of [2.5, 2.0] is 2.25.
const READ_ID = (name, index) => `${name}-tu${index}`;
const otherRead = id => ({ type: 'tool_use', id, name: 'Read', input: { file_path: `${homeLike}/docs/not-a-skill.md` } });
// The layouts the client writes for parallel tool calls: the records of one message id with each result after its record (as in the real
// transcripts), the records first and the results after, or one user record that holds every result.
const groupRecords = (name, at, reads, tokens, { layout = 'interleaved', between = [] } = {}) => {
  const u = { i: 100, o: 20, r: 900 };
  const blocks = reads.map((read, index) => read.block ?? readUse(READ_ID(name, index), read.file ?? 'acoder-orchestrator/SKILL.md', read.input));
  const results = reads.map((read, index) => ({ type: 'tool_result', tool_use_id: READ_ID(name, index), content: 'r'.repeat(read.chars) }));
  const next = assistant({ id: `${name}-y`, at: at + 3, u: { c: tokens, r: 1020 } });
  const record = (index, extra = {}) => assistant({ id: `${name}-x`, at, u, blocks: [blocks[index]], ...extra });
  const answer = (index, seconds) => ({ type: 'user', timestamp: iso(seconds), message: { role: 'user', content: [results[index]] } });
  if (layout === 'joined') {
    return [assistant({ id: `${name}-x`, at, u, blocks }), { type: 'user', timestamp: iso(at + 1), message: { role: 'user', content: results } }, ...between, next];
  }
  if (layout === 'records-first') return [...blocks.map((_, index) => record(index)), ...results.map((_, index) => answer(index, at + 1 + index / 10)), ...between, next];
  return [...blocks.flatMap((_, index) => [record(index), answer(index, at + 1 + index / 10)]), ...between, next];
};

test('F-2: parallel full reads of skill files that answer one message are ONE eligible load: characters are summed, the token step is the message\'s', () => withStub(stub => {
  const repo = makeRepo(stub);
  for (const layout of ['interleaved', 'records-first', 'joined']) {
    const session = [assistant({ id: 'first', at: 90 }), ...groupRecords('g', 100, [{ chars: 1000 }, { chars: 1500, file: 'acoder-orchestrator/references/role.md' }], 1000, { layout }), ...loadRecords('single', 200, 1000, 500)];
    stub.session('s', session);
    stub.tickets([[T1, 50]]);
    const result = parsed(run(stub.args('skill-size', ['--repo', repo, '--tags', 'v1'])));
    assert.equal(result.calibration.eligible_loads, 2, layout);
    assert.equal(result.calibration.rejected_loads, 0, layout);
    assert.deepEqual(result.calibration.ratio, { median: 2.25, min: 2, max: 2.5 }, layout);
    // On the ticket the group is one load and its measured tokens are the one step.
    assert.deepEqual(row(stub.tickets_(), T1).skill_loads, { loads: 2, eligible: 2, rejected: 0, measured_tokens: 1500 }, layout);
    ok(run(stub.args('calls', ['--out', stub.output])));
    const loads = readLines(stub.output).filter(record => record.type === 'call' && record.load !== null).map(record => record.load);
    assert.deepEqual(loads.map(load => [load.eligible, load.result_chars, load.result_tokens]), [[true, 2500, 1000], [true, 1000, 500]], layout);
  }
}));

test('F-2: a parallel group with a read that is not a skill file is rejected (concurrent), and so is a group that holds a partial read (partial)', () => withStub(stub => {
  stub.session('s', [
    assistant({ id: 'first', at: 90 }),
    ...groupRecords('foreign', 100, [{ chars: 1000 }, { chars: 400, block: otherRead(READ_ID('foreign', 1)) }], 800),
    ...groupRecords('partial', 200, [{ chars: 1000 }, { chars: 400, file: 'acoder-orchestrator/references/role.md', input: { offset: 3 } }], 800),
    ...groupRecords('limited', 300, [{ chars: 1000, input: { limit: 20 } }, { chars: 400, file: 'acoder-orchestrator/references/role.md' }], 800, { layout: 'joined' }),
  ]);
  stub.tickets([[T1, 50]]);
  const result = parsed(run(stub.args('skill-size', ['--repo', makeRepo(stub), '--tags', 'v1'])));
  assert.equal(result.calibration.eligible_loads, 0);
  assert.equal(result.calibration.rejected_loads, 3);
  assert.deepEqual(result.calibration.rejected, { concurrent: 1, partial: 2 });
  assert.equal(result.calibration.ratio, null);
  assert.equal(result.tags[0].skills.orchestrator.always_loaded.tokens_est, null);
}));

test('F-2: a parallel group is rejected when a prompt falls between its results, when a result is missing, errored or of another call, or when no call follows', () => withStub(stub => {
  const group = (name, at, options = {}) => groupRecords(name, at, [{ chars: 1000 }, { chars: 1500, file: 'acoder-orchestrator/references/role.md' }], 1000, options);
  const errored = records => records.map(record => (record.type === 'user' ? { ...record, message: { ...record.message, content: record.message.content.map(block => ({ ...block, is_error: true })) } } : record));
  let stranger = 0;
  const strangers = records => records.map(record => (record.type === 'user' ? { ...record, message: { ...record.message, content: record.message.content.map(block => ({ ...block, tool_use_id: `someone-else-${stranger++}` })) } } : record));
  // Two results that both answer the first read: as many results as reads, each of them a known id, and still not the results of the two reads.
  const twice = records => records.map(record => (record.type === 'user' ? { ...record, message: { ...record.message, content: record.message.content.map(block => ({ ...block, tool_use_id: READ_ID('twice', 0) })) } } : record));
  const tail = group('tail', 800); tail.pop();
  stub.session('s', [
    assistant({ id: 'first', at: 90 }),
    ...group('prompt', 100, { between: [human(104)] }),
    ...group('missing', 200).filter((record, index, all) => index !== all.findIndex(other => other.type === 'user')),
    ...errored(group('error', 300)),
    ...strangers(group('strangers', 400)),
    ...twice(group('twice', 600)),
    ...group('ok', 500),
    ...tail,
  ]);
  stub.tickets([[T1, 50]]);
  const result = parsed(run(stub.args('skill-size', ['--repo', makeRepo(stub), '--tags', 'v1'])));
  assert.equal(result.calibration.eligible_loads, 1);
  assert.deepEqual(result.calibration.rejected, { error_result: 1, interleaved: 1, mixed: 3, no_next_call: 1 });
}));

test('F-3: the sessions output depends on the chosen sessions and on counts of the excluded ones by reason, and an excluded session that grows changes nothing', () => withStub(stub => {
  const records = at => [assistant({ id: 'e1', at }), assistant({ id: 'e2', at: at + 1 })];
  stub.session('control', records(100));
  // An excluded session (it has the agent name of a dispatched ticket) that so far never names the release folder.
  stub.session('growing-excluded-session', records(100), { mention: false, agentName: ticketTag(1, 'B-BUILD', 7) });
  stub.tickets([[T1, 50]]);
  const first = ok(run(stub.args('sessions')));
  // The session goes on: more records, and now a tool input that names the release folder (this is what the running builder's own transcript does).
  stub.session('growing-excluded-session', [...records(100), assistant({ id: 'e3', at: 102, blocks: [mentionBlock('x')] }), assistant({ id: 'e4', at: 103 })], { mention: false, agentName: ticketTag(1, 'B-BUILD', 7) });
  const second = ok(run(stub.args('sessions')));
  assert.equal(second.stdout, first.stdout);
  const result = JSON.parse(first.stdout);
  assert.deepEqual(sessionNames(result), ['control']);
  assert.deepEqual(result.excluded, { total: 1 });
  assert.equal(first.stdout.includes('growing-excluded-session'), false);
}));

test('F-3: an excluded session that fails several conditions is counted once, under the first of the four in a fixed order', () => withStub(stub => {
  stub.session('control', [assistant({ id: 'a1', at: 100 }), assistant({ id: 'a2', at: 101 })]);
  // Fails every condition: no orchestrator record, a ticket agent name, no mention, and a window it does not overlap.
  stub.session('fails-all', [assistant({ id: 'f1', at: 5000, skill: 'acoder-builder' }), assistant({ id: 'f2', at: 5001, skill: 'acoder-builder' })], { mention: false, agentName: ticketTag(1, 'B-BUILD', 8) });
  // Fails the window and the mention only.
  stub.session('fails-two', [assistant({ id: 'g1', at: 5000 }), assistant({ id: 'g2', at: 5001 })], { mention: false });
  stub.tickets([[T1, 50]]);
  const result = parsed(run(stub.args('sessions')));
  // Two sessions that fail four and two conditions are two excluded sessions: a session is counted once, never once for each condition (r13: and under none).
  assert.deepEqual(result.excluded, { total: 2 });
  assert.equal(result.examined, 3);
}));

test('F-1: a copy that cannot be read (here a folder of that name) is exit 3 with a fixed line, not an internal error and not a guess', () => withStub(stub => {
  copiesScenario(stub, [['S1', 100]]);
  mkdirSync(path.join(stub.mailbox, `review-${T1}`, `ticket-${T1}.md`), { recursive: true });
  const result = run(stub.args('tickets', ['--ignore-birth-time']));
  assert.equal(result.status, 3, result.stderr);
  assert.equal(result.stderr.trim(), 'orchestrator-cost: a ticket file cannot be read');
  assert.equal(result.stdout, '');
}));

// ---- Fix round r13 (review r12): F-1 copies on the timed path, F-2 the calls records, F-3 an excluded transcript that grows ---------------------------

test('F-1 (r13): a ticket with a timed ledger event still refuses copies that differ in a byte, on the commands that use the boundaries, and leaves the inputs as they were', () => withStub(stub => {
  stub.tickets([[T1, 100]]);
  plainSession(stub, 's', [['a', 120]]);
  copyOf(stub, T1, 'S1', 100);
  copyOf(stub, T1, `review-${T1}`, 100);
  assert.equal(row(stub.tickets_(), T1).boundary_source, 'ledger');
  copyOf(stub, T1, `review-${T1}`, 100, 'one more line\n');
  const before = snapshot(stub.root);
  for (const command of [stub.args('tickets'), stub.args('calls', ['--out', stub.output])]) {
    const result = run(command);
    assert.equal(result.status, 4, result.stderr);
    assert.ok(result.stderr.includes(T1) && /more than one folder/.test(result.stderr) && /differ/.test(result.stderr), result.stderr);
    assert.equal(result.stdout, '');
  }
  assert.deepEqual(snapshot(stub.root), before);
}));

test('F-1 (r13): on the timed path copies with identical bytes stay one ticket whose boundary is the ledger event, whatever the folders and the file times', () => withStub(stub => {
  stub.tickets([[T1, 100], [T2, 200]]);
  plainSession(stub, 's', [['a', 120], ['b', 220]]);
  copyOf(stub, T1, 'S1', 500);
  copyOf(stub, T1, `review-${T1}`, 10);
  copyOf(stub, T2, 'S1', 20);
  copyOf(stub, T2, 'S2', 30);
  const result = stub.tickets_(['--ignore-birth-time']);
  assert.deepEqual(result.tickets.map(entry => [entry.tag, entry.boundary, entry.boundary_source, entry.calls]), [[T1, iso(100), 'ledger', 1], [T2, iso(200), 'ledger', 1]]);
  // The same figures as with one copy of each, and with no copy at all (the ledger event is the boundary).
  const single = withStub(alone => { alone.tickets([[T1, 100], [T2, 200]]); plainSession(alone, 's', [['a', 120], ['b', 220]]); copyOf(alone, T1, 'S1', 500); copyOf(alone, T2, 'S1', 20); return alone.tickets_(['--ignore-birth-time']); });
  assert.deepEqual(result, single);
  const none = withStub(alone => { alone.tickets([[T1, 100], [T2, 200]]); plainSession(alone, 's', [['a', 120], ['b', 220]]); return alone.tickets_(['--ignore-birth-time']); });
  assert.deepEqual(result, none);
}));

test('F-1 (r13): on the timed path a ticket of which only one copy differs from the others is exit 4 naming that tag only, and a copy that cannot be read is exit 3', () => withStub(stub => {
  stub.tickets([[T1, 100], [T2, 200]]);
  plainSession(stub, 's', [['a', 120], ['b', 220]]);
  copyOf(stub, T1, 'S1', 100);
  copyOf(stub, T2, 'S1', 200);
  copyOf(stub, T2, 'review-b', 200, 'different\n');
  const result = run(stub.args('tickets'));
  assert.equal(result.status, 4, result.stderr);
  assert.ok(result.stderr.includes(T2) && !result.stderr.includes(T1), result.stderr);
  rmSync(path.join(stub.mailbox, 'review-b'), { recursive: true });
  copyOf(stub, T2, 'review-b', 200);
  mkdirSync(path.join(stub.mailbox, 'review-c', `ticket-${T1}.md`), { recursive: true });
  const unreadable = run(stub.args('tickets'));
  assert.equal(unreadable.status, 3, unreadable.stderr);
  assert.equal(unreadable.stderr.trim(), 'orchestrator-cost: a ticket file cannot be read');
}));

// The dollars of a ticket, recomputed from the `calls` records alone and a price table, by the rules of the tool: each category once at its own rate, the
// cache write as the 5m and 1h buckets, and null when a call has no price for its model or no split of its cache write.
const dollarsFromCalls = (records, prices, tag) => {
  const mine = records.filter(entry => entry.type === 'call' && entry.ticket === tag);
  let gross = 0;
  for (const entry of mine) {
    const price = prices.models[entry.model];
    if (price === undefined || entry.cache_write_split_present !== true) return null;
    gross += entry.input_tokens * price.input / M + entry.output_tokens * price.output / M
      + (entry.cache_write_5m_tokens * price.cache_write_5m + entry.cache_write_1h_tokens * price.cache_write_1h) / M + entry.cache_read_input_tokens * price.cache_read / M;
  }
  return Number(gross.toFixed(9));
};

test('F-2 (r13): the calls records keep a missing cache-write split apart from an explicit zero split, and the dollars recomputed from them are those of `tickets` for both', () => withStub(stub => {
  const inspect = usage => {
    stub.tickets([[T1, 100]]);
    stub.session('s', [assistant({ id: 'a', at: 120, usage })]);
    ok(run(stub.args('calls', ['--out', stub.output])));
    const records = readLines(stub.output);
    const prices = stub.prices(PRICE_TABLE);
    const gross = row(stub.tickets_(['--prices', prices]), T1).usd?.gross ?? null;
    return { records, gross, offline: dollarsFromCalls(records, PRICE_TABLE, T1) };
  };
  const cases = [['no cache write at all', { i: 1000, o: 500, r: 2000 }], ['a cache write of 500 with a zero split', { i: 1000, o: 500, r: 2000, c: 500, h: 0, m: 0 }], ['a cache write of 300 split 200 and 100', { i: 1000, o: 500, r: 2000, h: 200, m: 100 }]];
  for (const [what, parts] of cases) {
    const complete = usageOf(parts);
    const { cache_creation: omitted, ...incomplete } = complete;
    assert.ok(omitted !== undefined);
    const known = inspect(complete);
    const missing = inspect(incomplete);
    assert.notEqual(known.gross, null, `${what}: an explicit split is priced`);
    assert.equal(missing.gross, null, `${what}: a missing split is not priced`);
    assert.equal(known.offline, known.gross, `${what}: the dollars recomputed from calls for the explicit split`);
    assert.equal(missing.offline, missing.gross, `${what}: the dollars recomputed from calls for the missing split`);
    assert.notDeepEqual(known.records, missing.records, `${what}: the records differ`);
    assert.equal(known.records[0].cache_write_split_present, true);
    assert.equal(missing.records[0].cache_write_split_present, false);
  }
}));

test('F-3 (r13): an excluded transcript that grows, even by an orchestrator-attributed record outside the window, leaves the sessions output byte for byte as it was', () => withStub(stub => {
  stub.session('control', [assistant({ id: 'c1', at: 100 }), assistant({ id: 'c2', at: 101 })]);
  stub.tickets([[T1, 50]]);
  // An excluded session: no orchestrator record and outside the window (it is also excluded for what it does not name, nothing in it names the release folder after the first record).
  const growing = [assistant({ id: 'x1', at: -500, skill: 'acoder-builder' })];
  stub.session('growing', growing, { mention: false });
  const first = ok(run(stub.args('sessions')));
  const grown = [...growing];
  for (const [what, record] of [
    ['an orchestrator-attributed record before the window', assistant({ id: 'x2', at: -400 })],
    ['one that names the release folder before the window', assistant({ id: 'x3', at: -300, blocks: [mentionBlock('x')] })],
    ['another orchestrator-attributed record before the window, of another model', assistant({ id: 'x4', at: -250, model: 'model-b' })],
    ['a builder record before the window', assistant({ id: 'x5', at: -200, skill: 'acoder-builder' })],
  ]) {
    grown.push(record);
    stub.session('growing', grown, { mention: false });
    const again = ok(run(stub.args('sessions')));
    assert.equal(again.stdout, first.stdout, what);
  }
  const result = JSON.parse(first.stdout);
  assert.deepEqual(sessionNames(result), ['control']);
  assert.equal(result.excluded.total, 1);
  assert.equal(result.examined, 2);
  assert.equal(first.stdout.includes('growing'), false);
}));
