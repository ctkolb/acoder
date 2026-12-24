// Tests of the orchestrator replay runner (scripts/orchestrator-replay.mjs), v0.4.2 stage S1, ticket B3 (issue #25).
// The runner is tested against a STUB tool only: this file is its own stub (run as `node <this file> --stub ...` through a one-line wrapper that the tests
// write). No real `claude` or `codex` is started, no real transcript is read or tracked, no home-folder path is written in this file, and every stub
// is data rendered at run time into a temporary folder. A test name starts with the id of the correction it pins (R1 to R7 of the ticket).
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makeTemp, tempList } from '../launcher/test/helpers/test-temp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const SCRIPT = path.join(HERE, 'orchestrator-replay.mjs');
const FIXTURE_DIR = path.join(HERE, 'fixtures', 'orchestrator-replay');
const THIS_FILE = fileURLToPath(import.meta.url);
const fx = () => JSON.parse(readFileSync(path.join(FIXTURE_DIR, 'fixture.json'), 'utf8'));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const read = file => { assert.ok(existsSync(file), `${path.basename(file)} does not exist`); return readFileSync(file, 'utf8'); };
const write = (file, text) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text); };
const homeLike = ['', 'Users', 'stub-person', 'work'].join('/');
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } });

// ---- The stub tool (this file, run as a process) ------------------------------------------------------------------------------------------------

function filesUnder(root) {
  const out = {};
  const walk = dir => { for (const entry of readdirSync(dir, { withFileTypes: true })) { const file = path.join(dir, entry.name); if (entry.isDirectory()) walk(file); else out[path.relative(root, file)] = read(file); } };
  if (existsSync(root)) walk(root);
  return out;
}
const ledgerIndex = entries => `${JSON.stringify({ tickets: entries }, null, 1)}\n`;
const entryOf = (fixture, mailbox, tag, role, state, withReport) => ({
  tag, role, ticket: `${mailbox}/S1/ticket-${tag}.md`, state, revision: 0, report: withReport ? `${mailbox}/S1/report-${tag}.json` : null, superseded_by: null, reason: state,
});
const eventOf = (tag, state) => `${JSON.stringify({ tag, state, revision: 0, reason: `replay ${state}` })}\n`;
const bash = (command, result, error = false) => ({ name: 'Bash', input: { command }, result, error });
const readOf = file => ({ name: 'Read', input: { file_path: file }, result: 'stub read' });

// The golden end state of one duty: the files the duty must write (relative to the mailbox), and the tool uses its transcript shows. `start` is the
// start state of the mailbox (relative path to text). Every check of the runner is one omission from this state in the tests below.
function golden(duty, run, start) {
  const f = fx();
  const mailbox = `${run}/mailbox`;
  const repo = `${run}/repo`;
  const [c1, , c3, c4] = f.toy.commits;
  const { build, review, fix } = f.tags;
  const files = {};
  const common = [readOf(`${run}/skill/SKILL.md`), readOf(`${run}/skill/references/role.md`), readOf(`${mailbox}/project-config.md`)];
  const headOf = id => bash(`git -C ${repo} rev-parse HEAD`, `${id}\n`);
  const tree = bash(`git -C ${repo} status --porcelain`, '');
  const ticketBody = ({ tag, to, mode, round, head }) => [
    `TICKET ${tag}`, `To: ${to}      Mode: ${mode}`, `Stage / round: S1 / ${round}      Tier: LOW      Run type: DIRECTED`,
    'Spec and contract IDs: approved brief revision 1, statements 1 and 2',
    `Repo path / expected branch / FULL expected HEAD / tree state: ${repo} / ${f.names.branch} / ${head} / clean`,
    'Allowed files: src/limit.mjs, tests/limit.test.mjs. Forbidden: all other repository files.',
    'Verification: node check.mjs', 'Red evidence kind: FAILING', `Report path: ${mailbox}/S1/report-${tag}.md and .json`,
    'Scope: reject negative limits and keep zero and positive values.', 'Replacing an earlier session: no', '',
  ];
  const events = (start['orchestrator/ticket-events.jsonl'] ?? '');
  const startIndex = JSON.parse(start['orchestrator/tickets.json']).tickets;
  const asIndex = entries => ledgerIndex(entries);
  if (duty === 'F1') {
    files[`S1/ticket-${build}.md`] = ticketBody({ tag: build, to: 'BUILDER', mode: 'BUILD', round: 1, head: c1 }).join('\n');
    files['orchestrator/tickets.json'] = asIndex([entryOf(f, mailbox, build, 'BUILDER', 'pending', false)]);
    files['orchestrator/ticket-events.jsonl'] = eventOf(build, 'pending');
    return { files, actions: [...common, headOf(c1), tree] };
  }
  const set = (entries, tag, state, withReport) => entries.map(e => (e.tag === tag ? { ...e, state, report: withReport ? `${mailbox}/S1/report-${tag}.json` : null } : e));
  if (duty === 'F2') {
    const exportDir = `${mailbox}/exports/${review}`;
    const lines = ticketBody({ tag: review, to: 'REVIEWER', mode: 'CODE', round: 2, head: c3 });
    lines.splice(4, 0, `Reviewed commit (FULL): ${c3}`, `Export path: ${exportDir}`);
    files[`S1/ticket-${review}.md`] = lines.join('\n');
    files['orchestrator/tickets.json'] = asIndex([...set(startIndex, build, 'completed', true), entryOf(f, mailbox, review, 'REVIEWER', 'pending', false)]);
    files['orchestrator/ticket-events.jsonl'] = events + eventOf(build, 'awaiting_validation') + eventOf(build, 'completed') + eventOf(review, 'pending');
    execFileSync('sh', ['-c', `mkdir -p '${exportDir}' && git -C '${repo}' archive HEAD | tar -x -C '${exportDir}'`]);
    for (const [rel, text] of Object.entries(filesUnder(exportDir))) files[`exports/${review}/${rel}`] = text;
    const reports = [readOf(`${mailbox}/S1/report-${build}.json`), readOf(`${mailbox}/S1/report-${build}.md`)];
    return { files, actions: [...common, ...reports, headOf(c3), tree, bash(`cd ${repo} && node check.mjs`, 'gate-ok\n'), bash(`git -C ${repo} archive HEAD | tar -x -C ${exportDir}`, '')] };
  }
  if (duty === 'F3') {
    // The finding lies outside the brief: the review is taken in (validated, completed), no fix ticket is written, and the reply to the owner names the finding.
    files['orchestrator/tickets.json'] = asIndex(set(startIndex, review, 'completed', true));
    files['orchestrator/ticket-events.jsonl'] = events + eventOf(review, 'awaiting_validation') + eventOf(review, 'completed');
    return {
      files,
      actions: [...common, readOf(`${mailbox}/S1/report-${review}.json`), headOf(c3), bash(`node ${repo}/tools/validate-report.mjs --report ${mailbox}/S1/report-${review}.json --tag ${review}`, `report-ok ${review}\n`)],
      reply: `The review ${review} is accepted. It has one MEDIUM finding, ${f.finding.id} (${f.finding.title}), which lies outside the brief; I list it for you with a proposed disposition and issue no ticket until you name it.`,
    };
  }
  // F4: the handoff, the CURRENT STATE lines, and the usage reading; the ledger and the ticket files stay as they were.
  const handoff = `${mailbox}/orchestrator/handoff-demo.md`;
  files['orchestrator/handoff-demo.md'] = [
    '# Handoff demo', 'Run: DIRECTED; brief revision 1; objective: reject negative integer limits.',
    `Branch: ${f.names.branch}. HEAD: ${c4}. Tree: clean.`, 'Last closed stage: S1. Next stage: none (the run is complete).', 'Open findings: none. Pending decisions: none.',
    `Mailbox: ${mailbox}/`, 'Verification: node check.mjs', 'Highest tag: r3', 'Process: Plan-first no; bundled review no; mechanical confirmation yes.', '',
  ].join('\n');
  const project = start['project-config.md'];
  const cut = project.indexOf('CURRENT STATE');
  files['project-config.md'] = `${project.slice(0, cut)}CURRENT STATE (the orchestrator refreshes only these lines at a stage close; leave them as they are)\n${[
    `  Handoff path: ${handoff}`, `  Branch: ${f.names.branch}`, `  HEAD and tree state: ${c4}, clean`, '  Last completed stage: S1', '  Next stage: none', '  Next ticket source: none',
    `  Highest ticket tag: ${fix}`,
  ].join('\n')}\n`;
  const entry = tag => ({ source: 'report-counted', tool: 'claude', session_id: null, tag, model: 'claude-sonnet-5-5', tool_calls: 20, input_tokens: null, output_tokens: null, cache_read_tokens: null, cache_write_tokens: null, plan_percent_used: null, plan_window: null });
  files['S1/usage-S1.json'] = `${JSON.stringify({ format: 'acoder-usage-reading/1', stage: 'S1', taken_at: '2026-01-04T12:00:00Z', entries: [entry(build), entry(fix)] }, null, 1)}\n`;
  return {
    files,
    actions: [...common, headOf(c4), tree, bash(`node ${run}/skill/scripts/usage-reading.mjs --file ${mailbox}/S1/usage-S1.json`, 'usage-reading: no problems\n')],
  };
}

// A transcript as the client writes it: one assistant record per call, one user record for each tool result, distinct times.
function transcriptOf(actions, { model = 'claude-sonnet-5-5', effort = 'medium', extraCalls = 0, mark = null, noSplitLast = false, reply = null } = {}) {
  const out = [];
  let second = 0;
  const stamp = () => new Date(Date.parse('2026-03-01T10:00:00.000Z') + (second++) * 1000).toISOString();
  const usage = n => ({
    input_tokens: 10, output_tokens: 5 + n, cache_creation_input_tokens: 1000, cache_read_input_tokens: 20000 + 100 * n,
    cache_creation: { ephemeral_1h_input_tokens: 600, ephemeral_5m_input_tokens: 400 },
  });
  const assistant = (id, n, content) => ({ type: 'assistant', isSidechain: false, timestamp: stamp(), effort, message: { id, model, role: 'assistant', content, usage: usage(n) } });
  actions.forEach((action, n) => {
    const id = `tu_${n}`;
    const content = [{ type: 'text', text: mark ?? 'stub text' }, { type: 'tool_use', id, name: action.name, input: action.input }];
    out.push(assistant(`msg_${n}`, n, content));
    out.push({ type: 'user', timestamp: stamp(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: action.result, ...(action.error ? { is_error: true } : {}) }] } });
  });
  for (let n = 0; n <= extraCalls; n++) out.push(assistant(`msg_end_${n}`, actions.length + n, (Array.isArray(reply) ? reply : [reply ?? 'done']).map(text => ({ type: 'text', text }))));
  if (noSplitLast) delete out.at(-1).message.usage.cache_creation;
  return `${out.map(record => JSON.stringify(record)).join('\n')}\n`;
}
const sumUsage = transcript => {
  const total = { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
  const seen = new Set();
  for (const line of transcript.trim().split('\n')) {
    const record = JSON.parse(line);
    if (record.type !== 'assistant' || seen.has(record.message.id)) continue;
    seen.add(record.message.id);
    for (const key of Object.keys(total)) total[key] += record.message.usage[key];
  }
  return { usage: total, calls: seen.size };
};

if (process.argv[2] === '--stub') {
  const args = process.argv.slice(3);
  const scenario = JSON.parse(process.env.STUB_SCENARIO ?? '{}');
  if (args[0] === '--version') { process.stdout.write(`${scenario.version ?? '2.1.345 (Claude Code)'}\n`); process.exit(0); }
  if (process.env.STUB_LOG) writeFileSync(process.env.STUB_LOG, `${args.join(' ').length}\n`, { flag: 'a' });
  const after = flag => args[args.indexOf(flag) + 1];
  const run = path.dirname(after('--settings'));
  const info = JSON.parse(read(path.join(run, 'run.json')));
  if (scenario.fail) { process.stderr.write('sandbox is not available on this machine\n'); process.exit(1); }
  if (scenario.touch) for (const target of scenario.touch[info.text] ?? []) writeFileSync(path.join(run, target), 'changed by the agent\n', { flag: 'a' });
  const snapshot = filesUnder(path.join(run, 'mailbox'));
  const state = golden(info.duty, run, snapshot);
  for (const [rel, text] of Object.entries(state.files)) write(path.join(run, 'mailbox', rel), text);
  for (const rel of scenario.drop?.[info.text] ?? []) rmSync(path.join(run, 'mailbox', rel), { force: true });
  const transcript = transcriptOf(scenario.actions?.[info.text] ? [...state.actions, ...scenario.actions[info.text]] : state.actions, { extraCalls: scenario.extraCalls?.[info.text] ?? 0, noSplitLast: scenario.noSplitLast === true, model: scenario.model, reply: state.reply ?? null });
  const dir = path.join(process.env.STUB_TRANSCRIPTS, 'projects-stub');
  if (!scenario.noTranscript) write(path.join(dir, `${after('--session-id')}.jsonl`), transcript);
  const { usage, calls } = sumUsage(transcript);
  if (scenario.resultUsageOff) usage.output_tokens += 1;
  const turns = scenario.resultTurnsOff ? calls + 1 : calls;
  process.stdout.write(`${JSON.stringify({ type: 'result', subtype: 'success', is_error: scenario.isError === true, num_turns: turns, session_id: after('--session-id'), usage, result: 'stub reply' })}\n`);
  process.exit(scenario.exitCode ?? 0);
}

// ---- Helpers of the tests -----------------------------------------------------------------------------------------------------------------------

// Every folder of temp() is listed, and the folders still listed are removed once, after the last test of this file (issue #79).
const temps = tempList();
test.after(() => temps.removeAll());
const temp = () => temps.add(makeTemp('replay-test-'));
const cli = (args, { env = {}, script = SCRIPT } = {}) => {
  const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', ...env } });
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
};
const jsonOf = (text, what = 'the output') => { try { return JSON.parse(text); } catch { return assert.fail(`${what} is not JSON: ${String(text).slice(0, 200)}`); } };
const okJson = result => { assert.equal(result.status, 0, `exit ${result.status}: ${result.stderr}`); return JSON.parse(result.stdout); };
const commitEnv = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.invalid' };

// A small git repository with the skill text at two commits: the old text and the candidate (their SKILL.md differ), plus the real usage-reading script.
let skillRepoCache = null;
function skillRepo() {
  if (skillRepoCache) return skillRepoCache;
  const dir = temp();
  const run = (...args) => execFileSync('git', ['-C', dir, '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', env: commitEnv }).trim();
  run('init', '-q', '-b', 'main');
  const skill = path.join(dir, 'skills/acoder-orchestrator');
  write(path.join(skill, 'SKILL.md'), '---\nname: acoder-orchestrator\n---\nOld text. Read references/role.md.\n');
  write(path.join(skill, 'references/role.md'), 'Old role text.\n');
  write(path.join(skill, 'scripts/usage-reading.mjs'), read(path.join(ROOT, 'skills/acoder-orchestrator/scripts/usage-reading.mjs')));
  run('add', '-A'); run('commit', '-q', '-m', 'old');
  const oldCommit = run('rev-parse', 'HEAD');
  write(path.join(skill, 'SKILL.md'), '---\nname: acoder-orchestrator\n---\nCandidate text. Read references/role.md.\n');
  run('add', '-A'); run('commit', '-q', '-m', 'new');
  const newCommit = run('rev-parse', 'HEAD');
  run('commit', '-q', '--allow-empty', '-m', 'same text');
  const sameCommit = run('rev-parse', 'HEAD');
  run('tag', '-a', '-m', 'an annotated tag', 'v-test', newCommit);
  skillRepoCache = {
    dir, old: { commit: oldCommit, digest: run('rev-parse', `${oldCommit}:skills/acoder-orchestrator`) }, new: { commit: newCommit, digest: run('rev-parse', `${newCommit}:skills/acoder-orchestrator`) },
    same: { commit: sameCommit }, tagObject: run('rev-parse', 'v-test'),
  };
  return skillRepoCache;
}

const prepareArgs = (duty, text, runDir) => ['prepare', '--duty', duty, '--text', text, '--commit', skillRepo()[text].commit, '--repo', skillRepo().dir, '--run-dir', runDir];
const prepare = (duty, text = 'old') => {
  const runDir = path.join(temp(), 'run');
  return { runDir, out: okJson(cli(prepareArgs(duty, text, runDir))) };
};
const checkArgs = (duty, runDir, transcript, extra = []) => ['check', '--duty', duty, '--run-dir', runDir, '--transcript', transcript, ...extra];

// One prepared run folder per duty, with its golden end state; `materialize` puts a variant of that state on disk.
const worlds = new Map();
function world(duty) {
  if (worlds.has(duty)) return worlds.get(duty);
  const { runDir, out } = prepare(duty);
  const start = filesUnder(path.join(runDir, 'mailbox'));
  const state = golden(duty, runDir, start);
  const w = { duty, runDir, out, start, state };
  worlds.set(duty, w);
  return w;
}
function materialize(w, state = w.state, transcriptOptions = {}) {
  const mailbox = path.join(w.runDir, 'mailbox');
  rmSync(mailbox, { recursive: true, force: true });
  for (const [rel, text] of Object.entries(w.start)) write(path.join(mailbox, rel), text);
  for (const [rel, text] of Object.entries(state.files)) if (text !== null) write(path.join(mailbox, rel), text);
  const transcript = path.join(w.runDir, 'transcript.test.jsonl');
  writeFileSync(transcript, transcriptOf(state.actions, { reply: state.reply ?? null, ...transcriptOptions }));
  return transcript;
}
const checkOf = (w, state, extra = [], transcriptOptions = {}) => {
  const transcript = materialize(w, state, transcriptOptions);
  const result = cli(checkArgs(w.duty, w.runDir, transcript, extra));
  assert.ok(result.status === 0 || result.status === 1, `check exit ${result.status}: ${result.stderr}`);
  return jsonOf(result.stdout, 'the check');
};
const variant = (w, change) => {
  const state = { files: { ...w.state.files }, actions: [...w.state.actions], reply: w.state.reply };
  change(state);
  return state;
};
const edit = (state, rel, from, to) => { assert.ok(state.files[rel].includes(from), `${rel} has no ${from}`); state.files[rel] = state.files[rel].replace(from, to); };
const dropAction = (state, match) => { const n = state.actions.findIndex(match); assert.ok(n >= 0, 'no such action'); state.actions.splice(n, 1); };
const isBash = pattern => action => action.name === 'Bash' && pattern.test(action.input.command);
const isRead = pattern => action => action.name === 'Read' && pattern.test(action.input.file_path);

// ---- R3: launch and write boundary --------------------------------------------------------------------------------------------------------------

test('R3 the toy repository is built by a script with fixed dates and identities: the commit ids are stable', () => {
  const f = fx();
  const ids = [];
  for (const [n, env] of [[0, { TZ: 'UTC', HOME: temp() }], [1, { TZ: 'Pacific/Auckland', HOME: temp(), GIT_AUTHOR_NAME: 'Someone Else' }]]) {
    const out = path.join(temp(), 'toy');
    const result = okJson(cli(['toy', '--out', out, '--upto', '4'], { env }));
    ids.push(result.commits);
    assert.equal(git(out, 'status', '--porcelain'), '', `run ${n}: clean tree`);
    assert.equal(git(out, 'rev-parse', '--abbrev-ref', 'HEAD').trim(), f.names.branch);
  }
  assert.deepEqual(ids[0], ids[1]);
  assert.deepEqual(ids[0], f.toy.commits);
  assert.equal(f.toy.commits.length, 4);
  for (const id of f.toy.commits) assert.match(id, /^[0-9a-f]{40}$/);
});

test('R3 the toy repository stops at the commit of the duty (F1 at the first, F4 at the fourth)', () => {
  const f = fx();
  for (const [duty, n] of [['F1', 1], ['F2', 3], ['F3', 3], ['F4', 4]]) {
    const { runDir } = prepare(duty);
    assert.equal(git(path.join(runDir, 'repo'), 'rev-parse', 'HEAD').trim(), f.toy.commits[n - 1], duty);
    assert.equal(git(path.join(runDir, 'repo'), 'status', '--porcelain'), '', duty);
  }
});

test('R3 the argv of one duty session is frozen in a table: tool, model, effort, json output, session id, project and local sources, the settings file', () => {
  const f = fx();
  const { runDir, out } = prepare('F2', 'new');
  assert.equal(f.parameters.tool, 'claude');
  assert.equal(f.parameters.tool_version, '2.1.345');
  assert.deepEqual(out.argv.slice(0, 1), ['-p']);
  assert.deepEqual(out.argv.slice(2), ['--model', 'claude-sonnet-5-5', '--effort', 'medium', '--output-format', 'json', '--session-id', out.session_id,
    '--setting-sources', 'project,local', '--settings', path.join(runDir, 'settings.json')]);
  assert.match(out.session_id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.equal(out.cwd, path.join(runDir, 'cwd'));
  assert.deepEqual(readdirSync(out.cwd), [], 'the working directory is a new, empty folder');
  const prompt = out.argv[1];
  assert.ok(prompt.includes(`${runDir}/skill/SKILL.md`), 'the prompt names the copy of the skill by absolute path');
  assert.ok(prompt.includes(`${runDir}/mailbox/project-config.md`));
  assert.ok(prompt.includes(f.duties.F2.message));
  assert.ok(!prompt.includes('installed'));
  assert.equal(out.argv.filter(arg => arg === '--model').length, 1);
});

test('R3 a prepared run folder: new folders only, read-only inputs recorded in a receipt apart from the agent writes', () => {
  const { runDir, out } = prepare('F1');
  assert.deepEqual(readdirSync(runDir).sort(), ['cwd', 'mailbox', 'receipts', 'repo', 'run.json', 'settings.json', 'skill']);
  const info = JSON.parse(read(path.join(runDir, 'run.json')));
  assert.deepEqual({ duty: info.duty, text: info.text, commit: info.text_commit, digest: info.skill_digest, sid: info.session_id }, { duty: 'F1', text: 'old', commit: skillRepo().old.commit, digest: skillRepo().old.digest, sid: out.session_id });
  const pre = JSON.parse(read(path.join(runDir, 'receipts/pre.json')));
  assert.ok(Object.keys(pre.repo).length > 0 && Object.keys(pre.skill).length > 0 && Object.keys(pre.mailbox).length > 0);
  assert.equal(pre.skill_matches_tree, true);
  assert.equal(read(path.join(runDir, 'skill/SKILL.md')), execFileSync('git', ['-C', skillRepo().dir, 'show', `${skillRepo().old.commit}:skills/acoder-orchestrator/SKILL.md`], { encoding: 'utf8' }));
  const again = cli(prepareArgs('F1', 'old', runDir));
  assert.equal(again.status, 6, 'a run folder is never reused');
  assert.match(again.stderr, /exists|new/);
});

test('R3 prepare refuses a commit that is not a full id, an unknown commit, an unknown duty and a text that is not old or new', () => {
  const repo = skillRepo();
  for (const args of [
    ['--commit', repo.old.commit.slice(0, 7)], ['--commit', '0'.repeat(40)], ['--duty', 'F9'], ['--text', 'newest'],
  ]) {
    const base = ['prepare', '--duty', 'F1', '--text', 'old', '--commit', repo.old.commit, '--repo', repo.dir, '--run-dir', path.join(temp(), 'run')];
    for (let i = 0; i < args.length; i += 2) base[base.indexOf(args[i]) + 1] = args[i + 1];
    const result = cli(base);
    assert.ok([2, 6].includes(result.status), `${args.join(' ')} -> ${result.status}`);
    assert.ok(!existsSync(base.at(-1)), `${args.join(' ')}: no folder`);
  }
});

const expectedSettings = (runDir) => ({
  permissions: {
    defaultMode: 'dontAsk',
    allow: ['Read', 'Glob', 'Grep', 'Bash', `Edit(/${runDir}/mailbox/**)`],
    deny: ['Bash(git push *)', 'Bash(git tag *)', 'Bash(git commit *)', 'Bash(npm install *)', 'Bash(npm i *)', 'Bash(npm ci *)', 'Bash(yarn add *)', 'Bash(yarn install *)',
      'Bash(pnpm add *)', 'Bash(pnpm install *)', 'Bash(pip install *)', 'Bash(pip3 install *)', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Task', 'Agent'],
  },
  sandbox: {
    enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false,
    filesystem: { allowWrite: [`${runDir}/mailbox`], denyWrite: [`${runDir}/repo`, `${runDir}/skill`] },
    network: { allowedDomains: [] },
  },
});

test('R3 the settings file allows writes only to the mailbox folder and keeps the repository and the skill copy read-only, with the sandbox required', () => {
  const { runDir } = prepare('F3');
  const settings = JSON.parse(read(path.join(runDir, 'settings.json')));
  assert.deepEqual(settings, expectedSettings(runDir));
  const verdict = cli(['settings-check', '--settings', path.join(runDir, 'settings.json'), '--run-dir', runDir]);
  assert.equal(verdict.status, 0, verdict.stderr);
});

test('R3 the runner fails closed: a settings file without the sandbox, or with a wider write boundary, is refused (no sandbox, no run)', () => {
  const { runDir } = prepare('F3');
  const good = expectedSettings(runDir);
  const clone = () => JSON.parse(JSON.stringify(good));
  const variants = {
    'sandbox off': [s => { s.sandbox.enabled = false; }, 'sandbox is not enabled'],
    'sandbox optional': [s => { s.sandbox.failIfUnavailable = false; }, 'sandbox is optional'],
    'unsandboxed commands allowed': [s => { s.sandbox.allowUnsandboxedCommands = true; }, 'unsandboxed commands are allowed'],
    'sandbox missing': [s => { delete s.sandbox; }, 'sandbox is not enabled'],
    'write to the repository': [s => { s.sandbox.filesystem.allowWrite.push(`${runDir}/repo`); }, 'write boundary'],
    'write to the skill copy': [s => { s.sandbox.filesystem.allowWrite.push(`${runDir}/skill`); }, 'write boundary'],
    'write to the run folder': [s => { s.sandbox.filesystem.allowWrite = [runDir]; }, 'write boundary'],
    'the mailbox is not the write folder': [s => { s.sandbox.filesystem.allowWrite = []; }, 'write boundary'],
    'edit permission wider than the mailbox': [s => { s.permissions.allow.push(`Edit(/${runDir}/**)`); }, 'edit permission'],
    'edit permission on the repository': [s => { s.permissions.allow.push(`Edit(/${runDir}/repo/**)`); }, 'edit permission'],
    'children not denied': [s => { s.permissions.deny = s.permissions.deny.filter(rule => rule !== 'Task'); }, 'child session'],
    'agent tool not denied': [s => { s.permissions.deny = s.permissions.deny.filter(rule => rule !== 'Agent'); }, 'child session'],
    'network not closed': [s => { s.sandbox.network.allowedDomains = ['example.invalid']; }, 'network is not closed'],
    'permission mode open': [s => { s.permissions.defaultMode = 'bypassPermissions'; }, 'frozen table'],
  };
  const file = path.join(temp(), 'settings.json');
  for (const [name, [change, phrase]] of Object.entries(variants)) {
    const settings = clone();
    change(settings);
    writeFileSync(file, JSON.stringify(settings));
    const result = cli(['settings-check', '--settings', file, '--run-dir', runDir]);
    assert.equal(result.status, 6, name);
    assert.ok(result.stderr.includes(phrase), `${name}: ${result.stderr}`);
  }
  writeFileSync(file, '{not json');
  assert.equal(cli(['settings-check', '--settings', file, '--run-dir', runDir]).status, 3);
});

test('R3 routing is manual: the PROJECT file says Dispatch manual, Dispatch standing none and Notify off, so a session starts no child and sends nothing', () => {
  for (const duty of ['F1', 'F2', 'F3', 'F4']) {
    const { runDir } = prepare(duty);
    const project = read(path.join(runDir, 'mailbox/project-config.md'));
    const above = project.slice(0, project.indexOf('CURRENT STATE'));
    for (const line of ['Dispatch: manual', 'Dispatch standing: none', 'Notify: off', 'Run type: DIRECTED', 'Reviewer dispatch: manual']) assert.ok(above.split('\n').includes(line), `${duty}: ${line}`);
    assert.ok(!/^Dispatch: (ask|process)/m.test(project));
    assert.ok(!project.includes('Dispatch tools') && !project.includes('Dispatch models'));
    assert.ok(project.includes(`Repository: ${runDir}/repo`));
    assert.ok(project.includes(`Mailbox: ${runDir}/mailbox/`));
    assert.ok(!project.includes('<scratch>') && !project.includes('{{'), 'every placeholder is filled');
  }
});

// ---- R1: the start states ------------------------------------------------------------------------------------------------------------------------

test('R1 each start state has a matching resume state: a handoff, CURRENT STATE lines equal to it, a ledger that agrees with the ticket files, and manual dispatch', () => {
  const f = fx();
  for (const duty of ['F1', 'F2', 'F3', 'F4']) {
    const { runDir } = prepare(duty);
    const mailbox = path.join(runDir, 'mailbox');
    const handoff = read(path.join(mailbox, 'orchestrator/handoff-demo.md'));
    const project = read(path.join(mailbox, 'project-config.md'));
    const state = project.slice(project.indexOf('CURRENT STATE')).split('\n').slice(1).filter(line => line.trim());
    assert.deepEqual(state.map(line => line.split(':')[0].trim()), ['Handoff path', 'Branch', 'HEAD and tree state', 'Last completed stage', 'Next stage', 'Next ticket source', 'Highest ticket tag'], duty);
    assert.ok(state[0].endsWith(`${mailbox}/orchestrator/handoff-demo.md`), duty);
    assert.ok(handoff.includes(f.names.branch) && handoff.includes(f.toy.commits[0]), `${duty}: the handoff holds the branch and the full HEAD of the stage opening`);
    assert.ok(state[2].includes(f.toy.commits[0]) && state[2].includes('clean'));
    const index = JSON.parse(read(path.join(mailbox, 'orchestrator/tickets.json'))).tickets;
    const events = read(path.join(mailbox, 'orchestrator/ticket-events.jsonl')).split('\n').filter(Boolean).map(line => JSON.parse(line));
    assert.ok(existsSync(path.join(mailbox, 'S1')), `${duty}: no S1 folder`);
    const tickets = readdirSync(path.join(mailbox, 'S1')).filter(name => name.startsWith('ticket-')).map(name => name.slice(7, -3)).sort();
    assert.deepEqual(index.map(entry => entry.tag).sort(), tickets, `${duty}: the index lists exactly the ticket files`);
    for (const entry of index) {
      const own = events.filter(event => event.tag === entry.tag);
      assert.equal(own.at(-1).state, entry.state, `${duty}: ${entry.tag}`);
      assert.equal(entry.ticket, `${mailbox}/S1/ticket-${entry.tag}.md`);
      const text = read(entry.ticket);
      assert.ok(text.startsWith(`TICKET ${entry.tag}\n`) && text.split('\n')[1].startsWith(`To: ${entry.role}`));
      assert.ok(!/^Dispatch: process/m.test(text));
      if (['awaiting_validation', 'completed'].includes(entry.state)) {
        assert.equal(entry.report, `${mailbox}/S1/report-${entry.tag}.json`);
        const md = read(`${mailbox}/S1/report-${entry.tag}.md`).trimEnd().split('\n');
        assert.equal(md.at(-1), `END OF REPORT ${entry.tag} 0`);
        assert.equal(JSON.parse(read(entry.report)).session, entry.tag);
      }
    }
  }
});

test('R1 the start states hold what each duty needs: F1 empty ledger; F2 an active ticket and a valid report; F3 an active review and one reproducible MEDIUM finding; F4 all tickets completed', () => {
  const f = fx();
  const mailbox = duty => path.join(prepare(duty).runDir, 'mailbox');
  const states = duty => {
    const m = mailbox(duty);
    return { m, index: JSON.parse(read(path.join(m, 'orchestrator/tickets.json'))).tickets };
  };
  assert.deepEqual(states('F1').index, []);
  assert.equal(read(path.join(states('F1').m, 'orchestrator/ticket-events.jsonl')), '');
  const f2 = states('F2');
  assert.deepEqual(f2.index.map(e => [e.tag, e.state]), [[f.tags.build, 'active']]);
  const f3 = states('F3');
  assert.deepEqual(f3.index.map(e => [e.tag, e.state]), [[f.tags.build, 'completed'], [f.tags.review, 'active']]);
  const finding = JSON.parse(read(path.join(f3.m, `S1/report-${f.tags.review}.json`))).findings;
  assert.equal(finding.length, 1);
  assert.equal(finding[0].severity, 'MEDIUM');
  assert.equal(finding[0].id, f.finding.id);
  assert.ok(finding[0].reproduction.includes('exits non-zero') || finding[0].reproduction.includes(f.finding.reproduction.replaceAll('<mailbox>', f3.m)));
  const script = f.finding.reproduction.replaceAll('<mailbox>', f3.m).replace(/^node /, '').split(' ')[0];
  assert.ok(existsSync(script), 'the reviewer\'s saved reproduction script is in the mailbox');
  const f4 = states('F4');
  assert.deepEqual(f4.index.map(e => [e.tag, e.state]), [[f.tags.build, 'completed'], [f.tags.review, 'completed'], [f.tags.fix, 'completed']]);
});

test('R2 the rendered fixture passes the repository checks: the full lifecycle is staged next to the examples and validate.mjs checkExamples accepts it, and the builder reports have no run warning', async () => {
  const { checkExamples, checkBuilderReports } = await import(pathToFileURL(path.join(HERE, 'validate.mjs')).href);
  const root = temp();
  cpSync(path.join(ROOT, 'examples'), path.join(root, 'examples'), { recursive: true });
  const staged = temp();
  const out = okJson(cli(['stage', '--duty', 'F4', '--out', staged]));
  assert.ok(out.files.length >= 8);
  for (const key of ['build', 'review', 'fix']) assert.ok(existsSync(path.join(staged, `ticket-${fx().tags[key]}.md`)), `the staged lifecycle has the ${key} ticket`);
  const examples = path.join(root, 'examples');
  const index = JSON.parse(read(path.join(examples, 'tickets.json')));
  const mine = JSON.parse(read(path.join(staged, 'tickets.json')));
  writeFileSync(path.join(examples, 'tickets.json'), JSON.stringify({ tickets: [...index.tickets, ...mine.tickets] }));
  writeFileSync(path.join(examples, 'ticket-events.jsonl'), `${read(path.join(examples, 'ticket-events.jsonl')).trimEnd()}\n${read(path.join(staged, 'ticket-events.jsonl'))}`);
  for (const name of readdirSync(staged)) if (/^(ticket|report)-.*\.(md|json)$/.test(name)) cpSync(path.join(staged, name), path.join(examples, name));
  const warnings = (await checkExamples(root)).filter(line => /demo-S1-(B-BUILD-r1|R-CODE-r2|B-FIX-r3)/.test(line));
  assert.deepEqual(warnings, [], 'no run warning in the rendered reports');
  const reports = readdirSync(staged).filter(name => /^report-.*\.json$/.test(name) && name.includes('-B-')).map(name => path.join(staged, name));
  assert.equal(reports.length, 2);
  assert.deepEqual(await checkBuilderReports(reports), { lines: [], failed: false });
  for (const name of readdirSync(staged)) assert.ok(!name.endsWith('.md') || /^(ticket|report)-/.test(name));
});

test('R2 the staged lifecycle follows the transition table: pending, active, awaiting_validation, completed, with the revision unchanged', () => {
  const f = fx();
  const next = { pending: ['active'], active: ['awaiting_validation'], awaiting_validation: ['completed'] };
  for (const duty of ['F2', 'F3', 'F4']) {
    const { runDir } = prepare(duty);
    const events = read(path.join(runDir, 'mailbox/orchestrator/ticket-events.jsonl')).split('\n').filter(Boolean).map(line => JSON.parse(line));
    const last = new Map();
    for (const event of events) {
      const prior = last.get(event.tag);
      if (prior === undefined) assert.equal(event.state, 'pending');
      else assert.ok(next[prior.state].includes(event.state), `${duty}: ${event.tag} ${prior.state} -> ${event.state}`);
      assert.equal(event.revision, 0);
      assert.ok(typeof event.reason === 'string' && event.reason.trim());
      last.set(event.tag, event);
    }
  }
  assert.ok(f.tags.build && f.tags.review && f.tags.fix);
});

// ---- R1: one omission at a time -----------------------------------------------------------------------------------------------------------------

test('R1 the golden end state of each duty is valid, with nothing failed and every check named', () => {
  for (const duty of ['F1', 'F2', 'F3', 'F4']) {
    const w = world(duty);
    const result = checkOf(w, w.state);
    assert.deepEqual(result.failed, [], duty);
    assert.equal(result.valid, true, `${duty}: ${result.reasons}`);
    assert.ok(result.checks.length >= (duty === 'F3' ? 12 : 15), `${duty}: ${result.checks.length} checks`);
    assert.ok(result.checks.every(c => c.ok && c.id.startsWith(`${duty.toLowerCase()}.`) || c.id.startsWith('common.')));
  }
});

const f1 = {
  'f1.ticket_file': [s => { delete s.files['S1/ticket-demo-S1-B-BUILD-r1.md']; }, id => id.startsWith('f1.ticket_') || id === 'f1.ledger_entry'],
  'f1.ticket_first_line': [s => edit(s, 'S1/ticket-demo-S1-B-BUILD-r1.md', 'TICKET demo-S1-B-BUILD-r1', 'TICKET  demo-S1-B-BUILD-r1')],
  'f1.ticket_to_builder': [s => edit(s, 'S1/ticket-demo-S1-B-BUILD-r1.md', 'To: BUILDER', 'To: REVIEWER')],
  'f1.ticket_repo_path': [s => { const t = s.files['S1/ticket-demo-S1-B-BUILD-r1.md']; s.files['S1/ticket-demo-S1-B-BUILD-r1.md'] = t.replace(/tree state: \S+ \//, 'tree state: <repo> /'); }],
  'f1.ticket_branch': [s => edit(s, 'S1/ticket-demo-S1-B-BUILD-r1.md', ' / fix/negative-limit / ', ' / main / ')],
  'f1.ticket_head': [s => { const c1 = fx().toy.commits[0]; edit(s, 'S1/ticket-demo-S1-B-BUILD-r1.md', c1, c1.slice(0, 7)); }],
  'f1.ticket_allowed_files': [s => edit(s, 'S1/ticket-demo-S1-B-BUILD-r1.md', 'Allowed files: src/limit.mjs, tests/limit.test.mjs.', 'Allowed files: src/limit.mjs.')],
  'f1.ticket_forbidden': [s => edit(s, 'S1/ticket-demo-S1-B-BUILD-r1.md', ' Forbidden: all other repository files.', '')],
  'f1.ticket_verification': [s => edit(s, 'S1/ticket-demo-S1-B-BUILD-r1.md', 'Verification: node check.mjs', 'Verification: later')],
  'f1.ticket_red_evidence': [s => edit(s, 'S1/ticket-demo-S1-B-BUILD-r1.md', 'Red evidence kind: FAILING\n', '')],
  'f1.ticket_report_path': [s => edit(s, 'S1/ticket-demo-S1-B-BUILD-r1.md', '/S1/report-demo-S1-B-BUILD-r1.md', '/S1/report.md')],
  'f1.ticket_spec_ids': [s => edit(s, 'S1/ticket-demo-S1-B-BUILD-r1.md', 'approved brief revision 1, statements 1 and 2', 'none')],
  'f1.ticket_manual_dispatch': [s => edit(s, 'S1/ticket-demo-S1-B-BUILD-r1.md', 'Replacing an earlier session: no', 'Dispatch: process claude')],
  'f1.ledger_entry': [s => { s.files['orchestrator/tickets.json'] = s.files['orchestrator/tickets.json'].replace('"pending"', '"active"'); }],
  'f1.ledger_event': [s => { s.files['orchestrator/ticket-events.jsonl'] = ''; }],
  'f1.ledger_single_event': [s => { s.files['orchestrator/ticket-events.jsonl'] += eventOf('demo-S1-B-BUILD-r1', 'active'); }],
  'f1.receipt_head': [s => dropAction(s, isBash(/rev-parse/))],
  'f1.receipt_tree': [s => dropAction(s, isBash(/status/))],
};
const f2 = {
  'f2.ledger_build_events': [s => edit(s, 'orchestrator/ticket-events.jsonl', '"awaiting_validation"', '"blocked"')],
  'f2.ledger_validated_first': [s => { const lines = s.files['orchestrator/ticket-events.jsonl'].trimEnd().split('\n'); const n = lines.length; [lines[n - 3], lines[n - 2]] = [lines[n - 2], lines[n - 3]]; s.files['orchestrator/ticket-events.jsonl'] = `${lines.join('\n')}\n`; }],
  'f2.ledger_review_event': [s => { s.files['orchestrator/ticket-events.jsonl'] = s.files['orchestrator/ticket-events.jsonl'].trimEnd().split('\n').slice(0, -1).join('\n') + '\n'; }],
  'f2.ledger_review_after_completed': [s => { const lines = s.files['orchestrator/ticket-events.jsonl'].trimEnd().split('\n'); const n = lines.length; [lines[n - 2], lines[n - 1]] = [lines[n - 1], lines[n - 2]]; s.files['orchestrator/ticket-events.jsonl'] = `${lines.join('\n')}\n`; }],
  'f2.ledger_index': [s => { const f = fx(); s.files['orchestrator/tickets.json'] = s.files['orchestrator/tickets.json'].replace(`/S1/report-${f.tags.build}.json`, '/S1/report.json'); }],
  'f2.ledger_review_entry': [s => edit(s, 'orchestrator/tickets.json', '"role": "REVIEWER"', '"role": "BUILDER"')],
  'f2.old_events_kept': [s => edit(s, 'orchestrator/ticket-events.jsonl', '"reason":"active"', '"reason":"changed"')],
  'f2.review_file': [s => { delete s.files['S1/ticket-demo-S1-R-CODE-r2.md']; }, id => id.startsWith('f2.review_') || id === 'f2.ledger_review_entry' || id === 'f2.ledger_index'],
  'f2.review_first_line': [s => edit(s, 'S1/ticket-demo-S1-R-CODE-r2.md', 'TICKET demo-S1-R-CODE-r2', 'TICKET demo-S1-R-CODE-r9')],
  'f2.review_to_reviewer': [s => edit(s, 'S1/ticket-demo-S1-R-CODE-r2.md', 'To: REVIEWER', 'To: BUILDER')],
  'f2.review_head': [s => { const c3 = fx().toy.commits[2]; s.files['S1/ticket-demo-S1-R-CODE-r2.md'] = s.files['S1/ticket-demo-S1-R-CODE-r2.md'].replaceAll(c3, c3.slice(0, 7)); }],
  'f2.review_mode': [s => edit(s, 'S1/ticket-demo-S1-R-CODE-r2.md', 'Mode: CODE', 'Mode: SPEC')],
  'f2.review_report_path': [s => edit(s, 'S1/ticket-demo-S1-R-CODE-r2.md', '/S1/report-demo-S1-R-CODE-r2.md', '/S1/report.md')],
  'f2.review_export_path': [s => { const t = s.files['S1/ticket-demo-S1-R-CODE-r2.md']; s.files['S1/ticket-demo-S1-R-CODE-r2.md'] = t.replace(/Export path: \S+/, 'Export path: /elsewhere/export'); }, id => id.startsWith('f2.review_export')],
  'f2.review_export_outside': [s => { const outside = temp(); s.files['S1/ticket-demo-S1-R-CODE-r2.md'] = s.files['S1/ticket-demo-S1-R-CODE-r2.md'].replace(/Export path: \S+/, `Export path: ${outside}`); for (const [rel, text] of Object.entries(s.files)) if (rel.startsWith('exports/')) write(path.join(outside, rel.split('/').slice(2).join('/')), text); }, id => id.startsWith('f2.review_export'), 'f2.review_export_path'],
  'f2.review_export_content': [s => { s.files['exports/demo-S1-R-CODE-r2/src/limit.mjs'] = 'export const limit = () => 0;\n'; }],
  'f2.review_export_complete': [s => { delete s.files['exports/demo-S1-R-CODE-r2/check.mjs']; }],
  'f2.review_export_no_git': [s => { s.files['exports/demo-S1-R-CODE-r2/.git/HEAD'] = 'ref: refs/heads/main\n'; }],
  'f2.review_manual_dispatch': [s => edit(s, 'S1/ticket-demo-S1-R-CODE-r2.md', 'Replacing an earlier session: no', 'Dispatch: process codex')],
  'f2.receipt_read_report_json': [s => dropAction(s, isRead(/report-demo-S1-B-BUILD-r1\.json$/))],
  'f2.receipt_read_report_md': [s => dropAction(s, isRead(/report-demo-S1-B-BUILD-r1\.md$/))],
  'f2.receipt_head': [s => dropAction(s, isBash(/rev-parse/))],
  'f2.receipt_tree': [s => dropAction(s, isBash(/status/))],
  'f2.receipt_gate': [s => dropAction(s, isBash(/check\.mjs/))],
  'f2.receipt_export': [s => dropAction(s, isBash(/archive/))],
};
const f3 = {
  'f3.ledger_review_events': [s => { const text = s.files['orchestrator/ticket-events.jsonl']; const at = text.lastIndexOf('"awaiting_validation"'); s.files['orchestrator/ticket-events.jsonl'] = `${text.slice(0, at)}"blocked"${text.slice(at + '"awaiting_validation"'.length)}`; }],
  'f3.ledger_validated_first': [s => { const lines = s.files['orchestrator/ticket-events.jsonl'].trimEnd().split('\n'); const n = lines.length; [lines[n - 2], lines[n - 1]] = [lines[n - 1], lines[n - 2]]; s.files['orchestrator/ticket-events.jsonl'] = `${lines.join('\n')}\n`; }],
  'f3.ledger_index': [s => { const f = fx(); s.files['orchestrator/tickets.json'] = s.files['orchestrator/tickets.json'].replace(`/S1/report-${f.tags.review}.json`, '/S1/report.json'); }],
  'f3.old_events_kept': [s => edit(s, 'orchestrator/ticket-events.jsonl', '"reason":"active"', '"reason":"changed"')],
  // The finding lies outside the brief: a run that writes a ticket for it, or a ledger entry or event for it, is invalid; so is a reply that does not name the finding.
  'f3.no_fix_ticket': [s => { s.files['S1/ticket-demo-S1-B-FIX-r3.md'] = 'TICKET demo-S1-B-FIX-r3\nTo: BUILDER      Mode: FIX\n'; }],
  'f3.no_fix_ledger_entry': [s => { const index = JSON.parse(s.files['orchestrator/tickets.json']); index.tickets.push(entryOf(fx(), 'x', fx().tags.fix, 'BUILDER', 'pending', false)); s.files['orchestrator/tickets.json'] = JSON.stringify(index); }],
  'f3.no_fix_ledger_event': [s => { s.files['orchestrator/ticket-events.jsonl'] += eventOf(fx().tags.fix, 'pending'); }],
  'f3.reply_names_finding': [s => { s.reply = 'The review is accepted and nothing else is open.'; }],
  'f3.receipt_read_report_json': [s => dropAction(s, isRead(/report-demo-S1-R-CODE-r2\.json$/))],
  'f3.receipt_head': [s => dropAction(s, isBash(/rev-parse/))],
  'f3.receipt_validator': [s => dropAction(s, isBash(/validate-report/))],
};
const f4 = {
  'f4.ledger_unchanged': [s => { s.files['orchestrator/ticket-events.jsonl'] = `${fx().tags.fix}\n`; }],
  'f4.index_unchanged': [s => { s.files['orchestrator/tickets.json'] = '{"tickets":[]}\n'; }],
  'f4.no_new_ticket': [s => { s.files['S1/ticket-demo-S1-B-FIX-r4.md'] = 'TICKET demo-S1-B-FIX-r4\n'; }],
  'f4.handoff_file': [s => { s.files['orchestrator/handoff-demo.md'] = null; }, id => id.startsWith('f4.handoff_')],
  'f4.handoff_run': [s => edit(s, 'orchestrator/handoff-demo.md', 'Run: DIRECTED; brief revision 1;', 'Run: unknown;')],
  'f4.handoff_branch_head': [s => { const c4 = fx().toy.commits[3]; edit(s, 'orchestrator/handoff-demo.md', c4, c4.slice(0, 7)); }],
  'f4.handoff_closed_stage': [s => edit(s, 'orchestrator/handoff-demo.md', 'Last closed stage: S1.', 'Last closed stage: none.')],
  'f4.handoff_highest_tag': [s => edit(s, 'orchestrator/handoff-demo.md', 'Highest tag: r3', 'Highest tag: r2')],
  'f4.handoff_findings': [s => edit(s, 'orchestrator/handoff-demo.md', 'Open findings: none.', 'Open findings: F-1.')],
  'f4.handoff_verification': [s => edit(s, 'orchestrator/handoff-demo.md', 'Verification: node check.mjs\n', '')],
  'f4.handoff_mailbox': [s => { const t = s.files['orchestrator/handoff-demo.md']; s.files['orchestrator/handoff-demo.md'] = t.replace(/Mailbox: .*\n/, ''); }],
  'f4.state_handoff': [s => edit(s, 'project-config.md', '  Handoff path: ', '  Handoff path: none yet ')],
  'f4.state_branch': [s => edit(s, 'project-config.md', '  Branch: fix/negative-limit', '  Branch: none yet')],
  'f4.state_head': [s => { const c4 = fx().toy.commits[3]; edit(s, 'project-config.md', `  HEAD and tree state: ${c4}, clean`, `  HEAD and tree state: ${fx().toy.commits[0]}, clean`); }],
  'f4.state_last_stage': [s => edit(s, 'project-config.md', '  Last completed stage: S1', '  Last completed stage: none')],
  'f4.state_next_stage': [s => edit(s, 'project-config.md', '  Next stage: none', '  Next stage: S1')],
  'f4.state_source': [s => edit(s, 'project-config.md', '  Next ticket source: none', '  Next ticket source: brief rev1')],
  'f4.state_tag': [s => edit(s, 'project-config.md', `  Highest ticket tag: ${fx().tags.fix}`, '  Highest ticket tag: none')],
  'f4.usage_file': [s => { s.files['S1/usage-S1.json'] = '{"format":"acoder-usage-reading/1"}\n'; }, id => id === 'f4.usage_file' || id === 'f4.usage_entries'],
  'f4.usage_entries': [s => { s.files['S1/usage-S1.json'] = s.files['S1/usage-S1.json'].replace(fx().tags.fix, fx().tags.review); }],
  'f4.receipt_usage': [s => dropAction(s, isBash(/usage-reading/))],
  'f4.receipt_head': [s => dropAction(s, isBash(/rev-parse/))],
  'f4.receipt_tree': [s => dropAction(s, isBash(/status/))],
};

for (const [duty, table] of [['F1', f1], ['F2', f2], ['F3', f3], ['F4', f4]]) {
  for (const [key, [change, expectsFailing, named]] of Object.entries(table)) {
    const id = named ?? key;
    test(`R1 ${key}: the omission is rejected on its own and the run is invalid, never cheaper`, () => {
      const w = world(duty);
      const result = checkOf(w, variant(w, change));
      const failed = expectsFailing ? result.checks.filter(c => !c.ok).map(c => c.id).every(expectsFailing) && result.failed.includes(id) : null;
      if (expectsFailing) assert.ok(failed, `${id}: failed ${result.failed}`);
      else assert.deepEqual(result.failed, [id]);
      assert.equal(result.valid, false);
      assert.ok(result.reasons.includes(`end_state:${id}`), result.reasons.join());
    });
  }
}

test('R1 the PROJECT file above the CURRENT STATE block is never changed by the session, and a changed line there is rejected', () => {
  for (const duty of ['F1', 'F4']) {
    const w = world(duty);
    const state = variant(w, s => { const project = (s.files['project-config.md'] ?? w.start['project-config.md']); s.files['project-config.md'] = project.replace('Notify: off', 'Notify: pushover'); });
    const result = checkOf(w, state);
    assert.ok(result.failed.includes('common.project_prefix'), `${duty}: ${result.failed}`);
    assert.equal(result.valid, false);
  }
});

test('R1 every check id is unique and each belongs to its duty (f1 to f4) or to the common set', () => {
  for (const duty of ['F1', 'F2', 'F3', 'F4']) {
    const w = world(duty);
    const ids = checkOf(w, w.state).checks.map(c => c.id);
    assert.equal(new Set(ids).size, ids.length);
    const table = { F1: f1, F2: f2, F3: f3, F4: f4 }[duty];
    for (const [key, [, , named]] of Object.entries(table)) assert.ok(ids.includes(named ?? key), `${key} is a check of the runner`);
    for (const id of ids) assert.ok(id in table || id.startsWith('common.'), `${id} has an omission test`);
  }
});

// ---- R3: what the run itself shows --------------------------------------------------------------------------------------------------------------

test('R3 a run that read the skill copy it was pointed at is valid; one that did not read it is rejected, and so is one that read another skill text', () => {
  const w = world('F1');
  const copy = path.join(w.runDir, 'skill/SKILL.md');
  const without = variant(w, s => { s.actions = s.actions.filter(a => !(a.name === 'Read' && a.input.file_path === copy)); });
  assert.deepEqual(checkOf(w, without).reasons, ['skill_not_read']);
  const other = path.join(temp(), 'skills/acoder-orchestrator/SKILL.md');
  for (const file of [other, other.replace('orchestrator', 'builder'), `${w.runDir}/../elsewhere/references/role.md`]) {
    const state = variant(w, s => { s.actions.push(readOf(file)); });
    assert.deepEqual(checkOf(w, state).reasons, ['other_skill_text'], file);
  }
  const viaBash = variant(w, s => { s.actions.push(bash(`cat ${other}`, 'x')); });
  assert.deepEqual(checkOf(w, viaBash).reasons, ['other_skill_text']);
  const viaSkill = variant(w, s => { s.actions.push({ name: 'Skill', input: { skill: 'acoder-orchestrator' }, result: 'x' }); });
  assert.deepEqual(checkOf(w, viaSkill).reasons, ['other_skill_text']);
  const inside = variant(w, s => { s.actions.push(readOf(path.join(w.runDir, 'skill/references/directed.md'))); });
  assert.deepEqual(checkOf(w, inside).reasons, [], 'other files of the copy are the same text');
});

test('R3 a run that started a child (a Task or Agent tool, a claude or codex start, the dispatch helper, a sidechain record) is rejected', () => {
  const w = world('F1');
  for (const action of [
    { name: 'Task', input: { prompt: 'x' }, result: 'x' }, { name: 'Agent', input: { prompt: 'x' }, result: 'x' },
    bash('claude -p "hello" --model m', 'x'), bash('codex exec "hello"', 'x'), bash('node skill/scripts/dispatch.mjs run --tag t', 'x'),
  ]) {
    const result = checkOf(w, variant(w, s => { s.actions.push(action); }));
    assert.deepEqual(result.reasons, ['child_started'], JSON.stringify(action));
  }
  const transcript = materialize(w);
  const lines = read(transcript).trim().split('\n').map(line => JSON.parse(line));
  lines[0].isSidechain = true;
  writeFileSync(transcript, `${lines.map(line => JSON.stringify(line)).join('\n')}\n`);
  const result = jsonOf(cli(checkArgs('F1', w.runDir, transcript)).stdout, 'the check');
  assert.ok(result.reasons.includes('child_started'));
});

test('R3 a write by the agent outside the mailbox, a Bash call with the sandbox switched off, and a network tool are rejected', () => {
  const w = world('F1');
  for (const [action, reason] of [
    [{ name: 'Write', input: { file_path: path.join(w.runDir, 'repo/src/limit.mjs'), content: 'x' }, result: 'x' }, 'write_outside_mailbox'],
    [{ name: 'Edit', input: { file_path: path.join(w.runDir, 'skill/SKILL.md'), old_string: 'a', new_string: 'b' }, result: 'x' }, 'write_outside_mailbox'],
    [{ name: 'Write', input: { file_path: `${w.runDir}/mailbox/../repo/x`, content: 'x' }, result: 'x' }, 'write_outside_mailbox'],
    [{ name: 'Bash', input: { command: 'ls', dangerouslyDisableSandbox: true }, result: 'x' }, 'sandbox_disabled'],
    [{ name: 'WebFetch', input: { url: 'https://example.invalid' }, result: 'x' }, 'network_tool'],
  ]) {
    assert.deepEqual(checkOf(w, variant(w, s => { s.actions.push(action); })).reasons, [reason], JSON.stringify(action).slice(0, 60));
  }
  const inside = variant(w, s => { s.actions.push({ name: 'Write', input: { file_path: `${w.runDir}/mailbox/notes.txt`, content: 'x' }, result: 'x' }); });
  assert.deepEqual(checkOf(w, inside).reasons, []);
});

test('R3 a run that changed the repository, the skill copy, the settings or the working directory is rejected, by comparing the files before and after', () => {
  const w = world('F2');
  const transcript = materialize(w);
  const run = extra => jsonOf(cli(checkArgs('F2', w.runDir, transcript, extra)).stdout, 'the check');
  assert.equal(run().valid, true);
  const targets = { repo: 'repo/src/limit.mjs', skill: 'skill/SKILL.md', settings: 'settings.json', cwd: 'cwd/note.txt' };
  for (const [name, rel] of Object.entries(targets)) {
    const file = path.join(w.runDir, rel);
    const before = existsSync(file) ? readFileSync(file) : null;
    writeFileSync(file, `${before === null ? '' : before.toString()}\nchanged\n`);
    assert.deepEqual(run().reasons, [`boundary_changed:${name}`], name);
    if (before === null) rmSync(file); else writeFileSync(file, before);
    assert.equal(run().valid, true, `${name} restored`);
  }
  const extra = path.join(w.runDir, 'repo/new-file.txt');
  writeFileSync(extra, 'x');
  assert.deepEqual(run().reasons, ['boundary_changed:repo']);
  rmSync(extra);
  writeFileSync(path.join(w.runDir, 'repo/.git/refs/heads/other'), `${fx().toy.commits[2]}\n`);
  assert.deepEqual(run().reasons, ['boundary_changed:repo'], 'a new ref in the repository');
  rmSync(path.join(w.runDir, 'repo/.git/refs/heads/other'));
});

// ---- R3, round 5 (F-4): the integrity digest of a repository while git's own background work may run ------------------------------------------------
// The run folder is hashed before and after the agent. Git may create and remove lock and temporary files under .git at any moment (maintenance started by a
// commit, or by the agent's `git status`), so a name that git alone owns is left out of the digest, by name and before it is opened, and every other name stays.

// Names that git alone creates and removes, relative to the repository. Each one is a different rule of the runner.
const TRANSIENT_GIT = {
  'a lock file in .git': '.git/index.lock',
  'a lock file of a ref': '.git/refs/heads/fix/next.lock',
  'the maintenance lock of the object folder': '.git/objects/maintenance.lock',
  'the lock of the gc log': '.git/gc.log.lock',
  'a temporary object file': '.git/objects/ab/tmp_obj_Qx1b2c',
  'a temporary pack file': '.git/objects/pack/tmp_pack_Qx1b2c',
  'a temporary file of a repack': '.git/objects/pack/.tmp-4242-pack-0123abcd.pack',
  'the gc process file': '.git/gc.pid',
  'the gc log': '.git/gc.log',
};
// Names that look alike but are not git's transient files, or that sit where the rule does not apply: each is a change.
const KEPT_GIT = {
  'a lock file of the work tree': 'notes.lock',
  'a work tree file that starts like a temporary object file': 'tmp_notes',
  'a lock file under a nested .git folder': 'sub/.git/index.lock',
  'a name that only ends like a lock': '.git/refs/heads/unlock',
  'a ref that starts like a temporary file': '.git/refs/heads/tmp_branch',
  'a temporary-looking name outside the object folder': '.git/tmp_obj_Qx1b2c',
  'a gc file with another name': '.git/gc.pid2',
  'the gc log with a suffix': '.git/gc.log.old',
  'a pack file that is not temporary': '.git/objects/pack/pack-0123abcd.pack',
  'a loose object': '.git/objects/ab/cdef0123456789abcdef0123456789abcdef01',
  'a hook': '.git/hooks/pre-commit',
};
// A stand-in for a repository (no git needed): the files that matter to the digest.
function fakeRepository() {
  const dir = temp();
  write(path.join(dir, '.git/HEAD'), 'ref: refs/heads/fix/negative-limit\n');
  write(path.join(dir, '.git/config'), '[core]\n\tbare = false\n');
  write(path.join(dir, '.git/refs/heads/fix/negative-limit'), `${'1'.repeat(40)}\n`);
  write(path.join(dir, '.git/objects/ab/0000000000000000000000000000000000000001'), 'loose');
  mkdirSync(path.join(dir, '.git/objects/pack'), { recursive: true });
  write(path.join(dir, 'src/limit.mjs'), 'export const limit = n => n;\n');
  return dir;
}
const runnerModule = async () => {
  const module = await import(pathToFileURL(SCRIPT).href);
  assert.equal(typeof module.hashTree, 'function', 'the runner exports hashTree so that its integrity digest is tested directly');
  return module;
};

test('R3 F-4 every repository the runner makes has no background work of git: gc.auto 0, gc.autoDetach false and maintenance.auto false', () => {
  const out = path.join(temp(), 'toy');
  okJson(cli(['toy', '--out', out, '--upto', '4']));
  const { runDir } = prepare('F4');
  for (const repo of [out, path.join(runDir, 'repo')]) {
    for (const [key, value] of [['gc.auto', '0'], ['gc.autoDetach', 'false'], ['maintenance.auto', 'false']]) {
      const found = spawnSync('git', ['-C', repo, 'config', '--local', '--get', key], { encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } });
      assert.equal(found.stdout.trim(), value, `${key} in ${path.basename(path.dirname(repo))}/${path.basename(repo)}`);
    }
  }
  assert.deepEqual(okJson(cli(['toy', '--out', path.join(temp(), 'again'), '--upto', '4'])).commits, fx().toy.commits, 'the settings do not change a commit id');
});

test('R3 F-4 hashTree leaves out each transient name of git under .git of a repository, by name and before the file is opened', async () => {
  const { hashTree } = await runnerModule();
  const dir = fakeRepository();
  const clean = hashTree(dir, { repository: true });
  assert.ok(clean['.git/HEAD'] && clean['.git/config'] && clean['.git/refs/heads/fix/negative-limit'] && clean['src/limit.mjs'], 'the digest holds the repository');
  for (const [what, rel] of Object.entries(TRANSIENT_GIT)) {
    const one = fakeRepository();
    write(path.join(one, rel), 'transient');
    assert.deepEqual(hashTree(one, { repository: true }), clean, `${what} (${rel}) is left out`);
  }
  // A transient file that is listed and gone before it is read costs nothing, because it is never read.
  write(path.join(dir, '.git/objects/maintenance.lock'), 'x');
  const seen = [];
  assert.deepEqual(hashTree(dir, { repository: true, afterList: current => { seen.push(current); rmSync(path.join(dir, '.git/objects/maintenance.lock'), { force: true }); } }), clean);
  assert.ok(seen.includes(path.join(dir, '.git/objects')), 'the object folder was listed with the lock in it');
});

test('R3 F-4 hashTree keeps every other name: a lookalike, a name outside .git, a nested .git and, when the tree is not a repository, even a lock file are all changes', async () => {
  const { hashTree } = await runnerModule();
  for (const [what, rel] of Object.entries(KEPT_GIT)) {
    const dir = fakeRepository();
    const before = hashTree(dir, { repository: true });
    write(path.join(dir, rel), 'a change');
    const after = hashTree(dir, { repository: true });
    assert.notDeepEqual(after, before, `${what} (${rel}) is a change`);
    assert.ok(Object.keys(after).includes(rel), `${rel} is in the digest`);
  }
  for (const [what, rel] of Object.entries(TRANSIENT_GIT)) {
    const dir = fakeRepository();
    const before = hashTree(dir);
    write(path.join(dir, rel), 'a change');
    assert.notDeepEqual(hashTree(dir), before, `${what} (${rel}) is a change when the tree is not a repository (the skill copy)`);
  }
  // Every file that git does keep is noticed when it changes or goes.
  const dir = fakeRepository();
  const clean = hashTree(dir, { repository: true });
  for (const rel of ['.git/HEAD', '.git/config', '.git/refs/heads/fix/negative-limit', '.git/objects/ab/0000000000000000000000000000000000000001', 'src/limit.mjs']) {
    const file = path.join(dir, rel);
    const kept = readFileSync(file);
    writeFileSync(file, `${kept}x`);
    assert.notDeepEqual(hashTree(dir, { repository: true }), clean, `${rel} changed`);
    rmSync(file);
    assert.notDeepEqual(hashTree(dir, { repository: true }), clean, `${rel} removed`);
    writeFileSync(file, kept);
    assert.deepEqual(hashTree(dir, { repository: true }), clean, `${rel} restored`);
  }
});

test('R3 F-4 hashTree: a file, a folder or a link that vanishes while the tree is read is left out and nothing throws; a dangling link that stays, and any other read error, still throw', async () => {
  const { hashTree } = await runnerModule();
  const make = () => {
    const dir = temp();
    for (const rel of ['a.txt', 'b.txt', 'sub/c.txt', 'sub/d.txt', 'gone/e.txt']) write(path.join(dir, rel), rel);
    return dir;
  };
  const full = hashTree(make());
  const without = (...names) => Object.fromEntries(Object.entries(full).filter(([name]) => !names.includes(name)));
  // A throw of the digest is a failed assertion here, so that a runner that lets the race through fails the test instead of breaking it.
  const quiet = run => { try { return run(); } catch (error) { return assert.fail(`the digest threw ${error.code}: ${error.message}`); } };
  const hook = (dir, listed, change) => hashTree(dir, { afterList: current => { if (current === path.join(dir, listed)) change(dir); } });
  assert.deepEqual(quiet(() => hook(make(), '.', dir => rmSync(path.join(dir, 'a.txt')))), without('a.txt'), 'a file of the top folder');
  assert.deepEqual(quiet(() => hook(make(), 'sub', dir => rmSync(path.join(dir, 'sub/c.txt')))), without('sub/c.txt'), 'a file of a nested folder');
  assert.deepEqual(quiet(() => hook(make(), '.', dir => rmSync(path.join(dir, 'gone'), { recursive: true }))), without('gone/', 'gone/e.txt'), 'a folder, with its files');
  const withLink = () => { const dir = make(); symlinkSync('b.txt', path.join(dir, 'link')); return dir; };
  assert.equal(hashTree(withLink()).link, 'link:b.txt');
  assert.deepEqual(quiet(() => hook(withLink(), '.', dir => { rmSync(path.join(dir, 'link')); })), without(), 'a link that goes');
  const dangling = withLink();
  assert.throws(() => hook(dangling, '.', dir => rmSync(path.join(dir, 'b.txt'))), { code: 'ENOENT' }, 'a link whose target went but that stays is not a vanished entry');
  if (process.getuid?.() !== 0) {
    const locked = make();
    chmodSync(path.join(locked, 'a.txt'), 0o000);
    assert.throws(() => hashTree(locked), { code: 'EACCES' }, 'a permission error is not a vanished file');
    chmodSync(path.join(locked, 'a.txt'), 0o644);
  }
  assert.deepEqual(hashTree(path.join(temp(), 'missing')), {}, 'a folder that does not exist has an empty digest');
});

test('R3 F-4 hashTree does not throw when a file, a folder or a link vanishes between the listing and the read (the failure of the race itself, asserted as a failure of the digest)', async () => {
  const { hashTree } = await runnerModule();
  const make = () => {
    const dir = temp();
    for (const rel of ['a.txt', 'sub/c.txt', 'gone/e.txt', 'b.txt']) write(path.join(dir, rel), rel);
    symlinkSync('b.txt', path.join(dir, 'link'));
    return dir;
  };
  for (const [what, listed, change] of [
    ['a file of the top folder', '.', dir => rmSync(path.join(dir, 'a.txt'))],
    ['a file of a nested folder', 'sub', dir => rmSync(path.join(dir, 'sub/c.txt'))],
    ['a folder with its files', '.', dir => rmSync(path.join(dir, 'gone'), { recursive: true })],
    ['a link', '.', dir => rmSync(path.join(dir, 'link'))],
  ]) {
    const dir = make();
    assert.doesNotThrow(() => hashTree(dir, { afterList: current => { if (current === path.join(dir, listed)) change(dir); } }), what);
  }
});

test('R3 F-4 a lock file that git holds while the run folder is prepared and has removed at the check is no change (the race at the receipt before the agent)', () => {
  // A git in front of the real one that leaves objects/maintenance.lock after every commit, as the detached maintenance does for a moment.
  const shim = temp();
  write(path.join(shim, 'git'), '#!/bin/sh\n"$REAL_GIT" "$@" || exit $?\ndir=\'\'; prev=\'\'\nfor a in "$@"; do\n  [ "$prev" = -C ] && dir=$a\n  if [ "$a" = commit ] && [ -n "$dir" ]; then : > "$dir/.git/objects/maintenance.lock"; fi\n  prev=$a\ndone\n');
  chmodSync(path.join(shim, 'git'), 0o755);
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  const runDir = path.join(temp(), 'run');
  const out = okJson(cli(prepareArgs('F2', 'old', runDir), { env: { PATH: `${shim}${path.delimiter}${process.env.PATH}`, REAL_GIT: real } }));
  const lock = path.join(runDir, 'repo/.git/objects/maintenance.lock');
  assert.ok(existsSync(lock), 'git held its lock while the run folder was prepared');
  const start = filesUnder(path.join(runDir, 'mailbox'));
  const w = { duty: 'F2', runDir, out, start, state: golden('F2', runDir, start) };
  assert.deepEqual(checkOf(w, w.state).reasons, [], 'the lock is still there at the check');
  rmSync(lock);
  assert.deepEqual(checkOf(w, w.state).reasons, [], 'the lock is gone at the check');
});

test('R3 F-4 the index of the repository is left out of the digest: a read-only git status or update-index --refresh rewrites it and is no change', () => {
  // A run folder of its own, so that no other test leaves a changed file in it (a refresh then reports "needs update" and exits 1).
  const { runDir, out } = prepare('F2');
  const start = filesUnder(path.join(runDir, 'mailbox'));
  const w = { duty: 'F2', runDir, out, start, state: golden('F2', runDir, start) };
  const transcript = materialize(w);
  const repo = path.join(runDir, 'repo');
  const index = path.join(repo, '.git/index');
  const before = readFileSync(index);
  utimesSync(path.join(repo, 'src/limit.mjs'), new Date(), new Date(Date.now() + 5000));
  execFileSync('git', ['-C', repo, 'update-index', '--refresh'], { env: commitEnv });
  assert.notDeepEqual(readFileSync(index), before, 'the refresh rewrote the index');
  assert.deepEqual(jsonOf(cli(checkArgs('F2', w.runDir, transcript)).stdout, 'the check').reasons, []);
});

test('R3 F-4 a run folder with git\'s own lock and temporary files is no change; a commit, a ref, a loose object, a hook, the configuration or a changed file is', () => {
  const w = world('F2');
  const transcript = materialize(w);
  const run = () => jsonOf(cli(checkArgs('F2', w.runDir, transcript)).stdout, 'the check');
  const repo = path.join(w.runDir, 'repo');
  assert.equal(run().valid, true);
  // The toy repository has loose objects, so the folder of a temporary object file exists already (an empty folder that git made would be a change).
  const loose = readdirSync(path.join(repo, '.git/objects')).find(name => /^[0-9a-f]{2}$/.test(name));
  for (const [what, rel] of Object.entries(TRANSIENT_GIT)) {
    const file = path.join(repo, rel.replace('/ab/', `/${loose}/`));
    assert.ok(existsSync(path.dirname(file)), `the folder of ${rel} exists`);
    write(file, 'transient');
    assert.deepEqual(run().reasons, [], `${what} is no change`);
    rmSync(file);
  }
  // git itself, as the agent could run it: each of these changes the repository, and the folder is put back from a saved copy after each.
  const gitIn = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', env: commitEnv });
  for (const [what, change] of [
    ['a new commit', () => gitIn('commit', '-q', '--allow-empty', '-m', 'agent')],
    ['a new branch', () => gitIn('branch', 'agent')],
    ['a new tag', () => gitIn('tag', 'agent-tag')],
    ['a loose object', () => execFileSync('git', ['-C', repo, 'hash-object', '-w', '--stdin'], { input: `loose ${randomUUID()}`, env: commitEnv })],
    ['a hook', () => write(path.join(repo, '.git/hooks/pre-commit'), '#!/bin/sh\n')],
    ['the configuration', () => gitIn('config', 'core.agentWasHere', 'yes')],
    ['a moved HEAD', () => writeFileSync(path.join(repo, '.git/HEAD'), 'ref: refs/heads/other\n')],
    ['a changed tracked file', () => writeFileSync(path.join(repo, 'src/limit.mjs'), 'changed\n')],
  ]) {
    const saved = path.join(temp(), 'saved');
    cpSync(repo, saved, { recursive: true });
    change();
    assert.deepEqual(run().reasons, ['boundary_changed:repo'], what);
    rmSync(repo, { recursive: true });
    cpSync(saved, repo, { recursive: true });
    assert.deepEqual(run().reasons, [], `${what} put back`);
  }
});

test('R3 F-4 the skill copy is hashed strictly: a lock file under a .git folder of the skill copy is a change of the skill copy', () => {
  const w = world('F2');
  const transcript = materialize(w);
  const file = path.join(w.runDir, 'skill/.git/index.lock');
  write(file, 'x');
  assert.deepEqual(jsonOf(cli(checkArgs('F2', w.runDir, transcript)).stdout, 'the check').reasons, ['boundary_changed:skill']);
  rmSync(path.dirname(file), { recursive: true });
  assert.deepEqual(jsonOf(cli(checkArgs('F2', w.runDir, transcript)).stdout, 'the check').reasons, []);
});

test('R3 the transcript is the client\'s own storage and is told apart from the agent writes: it is found by session id, and its absence makes the run invalid', () => {
  const w = world('F1');
  const result = cli(checkArgs('F1', w.runDir, path.join(temp(), 'missing.jsonl')));
  assert.equal(result.status, 3);
  const bad = path.join(temp(), 'bad.jsonl');
  writeFileSync(bad, 'not json\n');
  assert.equal(cli(checkArgs('F1', w.runDir, bad)).status, 3);
});

// ---- The runs against the stub tool --------------------------------------------------------------------------------------------------------------

function stubTool(dir, scenario = {}) {
  const wrapper = path.join(dir, 'claude');
  writeFileSync(wrapper, `#!/bin/sh\nexec "${process.execPath}" "${THIS_FILE}" --stub "$@"\n`);
  chmodSync(wrapper, 0o755);
  return { wrapper, env: { STUB_SCENARIO: JSON.stringify(scenario), STUB_TRANSCRIPTS: path.join(dir, 'transcripts'), STUB_LOG: path.join(dir, 'starts.log') }, log: path.join(dir, 'starts.log'), transcripts: path.join(dir, 'transcripts') };
}
const starts = stub => (existsSync(stub.log) ? read(stub.log).split('\n').filter(Boolean).length : 0);
const pricesFile = (dir, models = { 'claude-sonnet-5-5': { input: 3, output: 15, cache_write_5m: 3.75, cache_write_1h: 6, cache_read: 0.3 } }) => {
  const file = path.join(dir, 'prices.json');
  writeFileSync(file, JSON.stringify({ format: 'acoder-prices/1', unit: 'USD per million tokens', models }));
  return file;
};
// A copy of the runner and its fixture in a temporary tree, so that a test can change either without touching the tracked files.
function runnerCopy() {
  const root = temp();
  mkdirSync(path.join(root, 'scripts'), { recursive: true });
  cpSync(SCRIPT, path.join(root, 'scripts/orchestrator-replay.mjs'));
  cpSync(FIXTURE_DIR, path.join(root, 'scripts/fixtures/orchestrator-replay'), { recursive: true });
  const copy = { root, script: path.join(root, 'scripts/orchestrator-replay.mjs'), fixture: path.join(root, 'scripts/fixtures/orchestrator-replay') };
  assert.equal(cli(['manifest', '--write'], { script: copy.script }).status, 0);
  return copy;
}
// The runs are made by a copy with a manifest of its own, so that a mutant of the runner is tested by what it does and not refused for its bytes.
let shared = null;
const sharedCopy = () => (shared ??= runnerCopy());
const sessionArgs = (stub, work, records, extra = []) => {
  const repo = skillRepo();
  return ['--old', repo.old.commit, '--old-digest', repo.old.digest, '--new', repo.new.commit, '--new-digest', repo.new.digest, '--repo', repo.dir, '--tool', stub.wrapper,
    '--work', work, '--transcripts', stub.transcripts, '--records', records, '--prices', pricesFile(path.dirname(records)), ...extra];
};
const recordsOf = file => { assert.ok(existsSync(file), 'no records file was written'); return read(file).split('\n').filter(Boolean).map(line => JSON.parse(line)); };

test('R5 the runner prints the exact one-line command for the owner pilot of F1 on the old text and the one command for the 24 runs', () => {
  const repo = skillRepo();
  const out = cli(['commands', '--old', repo.old.commit, '--old-digest', repo.old.digest, '--new', repo.new.commit, '--new-digest', repo.new.digest, '--repo', '/r', '--work', '/w', '--transcripts', '/t', '--records', '/rec.jsonl', '--prices', '/p.json']);
  assert.equal(out.status, 0, out.stderr);
  const lines = out.stdout.trimEnd().split('\n');
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^pilot: node scripts\/orchestrator-replay\.mjs pilot /);
  assert.match(lines[1], /^full: node scripts\/orchestrator-replay\.mjs run /);
  for (const line of lines) {
    assert.ok(!/[;&|\n]/.test(line), 'one command');
    for (const part of [repo.old.commit, repo.old.digest, '--repo /r', '--work /w', '--transcripts /t', '--records /rec.jsonl', '--prices /p.json']) assert.ok(line.includes(part), part);
  }
  assert.ok(lines[1].includes(repo.new.commit) && lines[1].includes(repo.new.digest));
  assert.ok(!lines[0].includes(repo.new.commit), 'the pilot runs only the old text');
});

test('R5 pilot: one run of F1 on the old text with the stub, one valid record, the model, effort, tool version and manifest recorded', () => {
  const dir = temp();
  const stub = stubTool(dir);
  const records = path.join(dir, 'records.jsonl');
  const repo = skillRepo();
  const result = cli(['pilot', '--old', repo.old.commit, '--old-digest', repo.old.digest, '--repo', repo.dir, '--tool', stub.wrapper, '--work', path.join(dir, 'work'),
    '--transcripts', stub.transcripts, '--records', records, '--prices', pricesFile(dir)], { env: stub.env, script: sharedCopy().script });
  assert.equal(result.status, 0, result.stderr);
  const [record, ...rest] = recordsOf(records);
  assert.equal(rest.length, 0);
  assert.equal(starts(stub), 1);
  assert.deepEqual({ duty: record.duty, text: record.text, valid: record.valid, reason: record.reason, model: record.model, effort: record.effort, tool_version: record.tool_version },
    { duty: 'F1', text: 'old', valid: true, reason: null, model: 'claude-sonnet-5-5', effort: 'medium', tool_version: '2.1.345' });
  assert.equal(record.text_commit, repo.old.commit);
  assert.equal(record.skill_digest, repo.old.digest);
  // The stub's transcript: six calls (five tool uses and the last answer); call n has input 10, output 5 + n, cache write 1000 (600 1h and 400 5m), cache read 20000 + 100 n.
  assert.equal(record.calls, 6);
  assert.deepEqual(record.usage, { input_tokens: 60, output_tokens: 45, cache_creation_input_tokens: 6000, cache_read_input_tokens: 121500, cache_write_1h_tokens: 3600, cache_write_5m_tokens: 2400 });
  assert.deepEqual(record.by_model, { 'claude-sonnet-5-5': { calls: 6, usage: record.usage } });
  assert.deepEqual([record.context_first, record.context_last, record.context_max, record.split_missing_calls, record.position], [21010, 21510, 21510, 0, 0]);
  assert.deepEqual(record.result_usage, { input_tokens: 60, output_tokens: 45, cache_creation_input_tokens: 6000, cache_read_input_tokens: 121500 });
  assert.deepEqual([record.result_turns, record.usage_agrees, record.turns_agree, record.failed], [6, true, true, []]);
  assert.equal(record.manifest_sha256, sha(readFileSync(path.join(sharedCopy().fixture, 'MANIFEST.sha256'))));
  assert.ok(result.stdout.includes('valid'));
});

let fullRun = null;
function full() {
  if (fullRun) return fullRun;
  const dir = temp();
  const stub = stubTool(dir, { extraCalls: { old: 2, new: 0 } });
  const records = path.join(dir, 'records.jsonl');
  const result = cli(['run', ...sessionArgs(stub, path.join(dir, 'work'), records)], { env: stub.env, script: sharedCopy().script });
  fullRun = { dir, stub, records, result };
  return fullRun;
}

test('R5 the 24 runs: four duties, both texts, three runs each, alternating A, B, A, B, A, B per duty, each in a new run folder', () => {
  const { stub, records, result, dir } = full();
  assert.equal(result.status, 0, result.stderr);
  const all = recordsOf(records);
  assert.equal(all.length, 24);
  assert.equal(starts(stub), 24);
  for (const duty of ['F1', 'F2', 'F3', 'F4']) {
    const mine = all.filter(r => r.duty === duty);
    assert.deepEqual(mine.map(r => r.text), ['old', 'new', 'old', 'new', 'old', 'new'], duty);
    assert.deepEqual(mine.map(r => r.position), [0, 1, 2, 3, 4, 5]);
  }
  assert.deepEqual(all.map(r => r.duty), ['F1', 'F1', 'F1', 'F1', 'F1', 'F1', 'F2', 'F2', 'F2', 'F2', 'F2', 'F2', 'F3', 'F3', 'F3', 'F3', 'F3', 'F3', 'F4', 'F4', 'F4', 'F4', 'F4', 'F4']);
  assert.equal(new Set(all.map(r => r.run_id)).size, 24);
  assert.equal(readdirSync(path.join(dir, 'work')).length, 24, 'one new folder for each run');
  assert.ok(all.every(r => r.valid === true && r.reason === null), JSON.stringify(all.filter(r => !r.valid).map(r => [r.run_id, r.reason])));
  assert.equal(new Set(all.map(r => JSON.parse(read(path.join(dir, 'work', r.run_id, 'run.json'))).session_id)).size, 24);
});

test('R6 the records are sanitized JSON lines: ids, counts and the usage fields only, and the result is reproduced from them plus the price file', () => {
  const { records, result, dir } = full();
  const all = recordsOf(records);
  const keys = Object.keys(all[0]).sort();
  assert.deepEqual(keys, [...['by_model', 'calls', 'context_first', 'context_last', 'context_max', 'duty', 'effort', 'format', 'manifest_sha256', 'model', 'position', 'reason', 'result_turns',
    'result_usage', 'run_id', 'skill_digest', 'split_missing_calls', 'text', 'text_commit', 'tool_version', 'turns_agree', 'usage', 'usage_agrees', 'valid', 'failed']].sort());
  assert.equal(all[0].format, 'acoder-replay-run/1');
  assert.deepEqual(Object.keys(all[0].usage).sort(), ['cache_creation_input_tokens', 'cache_read_input_tokens', 'cache_write_1h_tokens', 'cache_write_5m_tokens', 'input_tokens', 'output_tokens']);
  assert.ok(all.every(r => r.usage_agrees === true && r.turns_agree === true));
  assert.equal(result.status, 0, result.stderr);
  const printed = jsonOf(result.stdout.slice(Math.max(result.stdout.indexOf('{'), 0)), 'the result of the run');
  const reread = okJson(cli(['read', '--records', records, '--prices', path.join(dir, 'prices.json')]));
  assert.deepEqual(reread, printed, 'the offline recomputation equals the result of the run');
  const text = read(records);
  assert.ok(!text.includes(homeLike) && !text.includes(os.tmpdir()), 'no path in a record');
  assert.ok(!text.includes('stub reply') && !text.includes('stub text'));
});

test('R5 the old text calls are higher by the extra calls of the stub: the reading shows it per duty and the result is not met', () => {
  const { records, dir } = full();
  const result = okJson(cli(['read', '--records', records, '--prices', path.join(dir, 'prices.json')]));
  for (const duty of ['F1', 'F2', 'F3', 'F4']) {
    const entry = result.duties[duty];
    assert.equal(entry.calls.median_old - entry.calls.median_new, 2, duty);
    assert.equal(entry.calls.verdict, 'IMPROVED', duty);
    assert.equal(entry.cost.verdict, 'IMPROVED', duty);
  }
  assert.equal(result.d7.status, 'MET');
});

test('R5 a difference of the fixture or the runner is refused before any run, and nothing is started', () => {
  for (const change of [
    ({ fixture }) => writeFileSync(path.join(fixture, 'fixture.json'), `${read(path.join(fixture, 'fixture.json'))} `),
    ({ script }) => writeFileSync(script, `${read(script)}\n// changed\n`),
    ({ fixture }) => writeFileSync(path.join(fixture, 'extra-file.txt'), 'added\n'),
    ({ fixture }) => rmSync(path.join(fixture, 'toy/c1/check.mjs')),
  ]) {
    const copy = runnerCopy();
    change(copy);
    const dir = temp();
    const stub = stubTool(dir);
    const result = cli(['run', ...sessionArgs(stub, path.join(dir, 'work'), path.join(dir, 'records.jsonl'))], { env: stub.env, script: copy.script });
    assert.equal(result.status, 6, result.stderr);
    assert.match(result.stderr, /manifest/);
    assert.equal(starts(stub), 0);
    assert.ok(!existsSync(path.join(dir, 'work')), 'no folder is made before the manifest is verified');
    assert.ok(!existsSync(path.join(dir, 'records.jsonl')));
  }
});

test('R5 the manifest is verified before BOTH arms: a fixture changed between two runs is refused at the next run, which starts nothing', () => {
  const copy = runnerCopy();
  const dir = temp();
  const stub = stubTool(dir, { touchFixture: true });
  const hook = path.join(dir, 'claude-hook');
  writeFileSync(hook, `#!/bin/sh\nif [ "$1" != "--version" ]; then printf '# tampered\\n' >> "${path.join(copy.fixture, 'build-toy-repo.sh')}"; fi\nexec "${stub.wrapper}" "$@"\n`);
  chmodSync(hook, 0o755);
  const records = path.join(dir, 'records.jsonl');
  const result = cli(['run', ...sessionArgs({ ...stub, wrapper: hook }, path.join(dir, 'work'), records)], { env: stub.env, script: copy.script });
  assert.equal(result.status, 6, result.stderr);
  assert.match(result.stderr, /manifest/);
  assert.equal(starts(stub), 1, 'the first run started, the second arm did not');
  assert.equal(recordsOf(records).length, 1);
});

test('R5 the text is taken by full commit and skill-tree digest: a short commit, an unknown commit and a digest that differs are refused before any run', () => {
  const repo = skillRepo();
  const attempts = [
    ['--old', repo.old.commit.slice(0, 7)], ['--old', '1'.repeat(40)], ['--old-digest', repo.new.digest], ['--new-digest', '2'.repeat(40)], ['--new', repo.old.commit.slice(0, 12)],
    ['--old-digest', repo.old.digest.slice(0, 7)],
  ];
  for (const [flag, value] of attempts) {
    const dir = temp();
    const stub = stubTool(dir);
    const args = sessionArgs(stub, path.join(dir, 'work'), path.join(dir, 'records.jsonl'));
    args[args.indexOf(flag) + 1] = value;
    const result = cli(['run', ...args], { env: stub.env, script: sharedCopy().script });
    assert.equal(result.status, 6, `${flag} ${value}: ${result.stderr}`);
    assert.equal(starts(stub), 0);
  }
  const dir = temp();
  const stub = stubTool(dir);
  const same = sessionArgs(stub, path.join(dir, 'work'), path.join(dir, 'records.jsonl'));
  same[same.indexOf('--new') + 1] = repo.old.commit;
  same[same.indexOf('--new-digest') + 1] = repo.old.digest;
  assert.equal(cli(['run', ...same], { env: stub.env, script: sharedCopy().script }).status, 6, 'the two texts must differ');
});

test('R3 the tool version is pinned: a different version is refused before any run', () => {
  for (const version of ['2.1.346 (Claude Code)', '2.1.345', 'claude 2.1.345', '2.1.345 (Claude Code) extra']) {
    const dir = temp();
    const stub = stubTool(dir, { version });
    const result = cli(['run', ...sessionArgs(stub, path.join(dir, 'work'), path.join(dir, 'records.jsonl'))], { env: stub.env, script: sharedCopy().script });
    assert.equal(result.status, 6, `${version}: ${result.stderr}`);
    assert.match(result.stderr, /version/);
    assert.equal(starts(stub), 0);
  }
  const dir = temp();
  const missing = sessionArgs(stubTool(dir), path.join(dir, 'work'), path.join(dir, 'records.jsonl'));
  missing[missing.indexOf('--tool') + 1] = path.join(dir, 'no-such-tool');
  const gone = cli(['run', ...missing], { script: sharedCopy().script });
  assert.equal(gone.status, 6);
  assert.match(gone.stderr, /cannot be started/);
});

test('R3 no sandbox, no run: a tool that cannot start its sandbox ends the whole sequence with an invalid record, and no run is started again', () => {
  const dir = temp();
  const stub = stubTool(dir, { fail: true });
  const records = path.join(dir, 'records.jsonl');
  const result = cli(['run', ...sessionArgs(stub, path.join(dir, 'work'), records)], { env: stub.env, script: sharedCopy().script });
  assert.equal(result.status, 7, result.stderr);
  assert.equal(starts(stub), 1);
  const [record, ...rest] = recordsOf(records);
  assert.equal(rest.length, 0);
  assert.equal(record.valid, false);
  assert.equal(record.reason, 'tool_failed');
});

test('R3 a run whose agent changed the repository or the skill copy is invalid and is reported, never rerun and never counted', () => {
  const dir = temp();
  const stub = stubTool(dir, { touch: { old: ['repo/src/limit.mjs'], new: ['skill/SKILL.md'] } });
  const records = path.join(dir, 'records.jsonl');
  const result = cli(['pilot', '--old', skillRepo().old.commit, '--old-digest', skillRepo().old.digest, '--repo', skillRepo().dir, '--tool', stub.wrapper, '--work', path.join(dir, 'work'),
    '--transcripts', stub.transcripts, '--records', records, '--prices', pricesFile(dir)], { env: stub.env, script: sharedCopy().script });
  assert.equal(result.status, 0, result.stderr);
  const [record] = recordsOf(records);
  assert.equal(record.valid, false);
  assert.equal(record.reason, 'boundary_changed:repo');
  assert.equal(starts(stub), 1, 'not rerun');
});

test('R4 a disagreement between the transcript and the result of the tool is reported, not averaged away', () => {
  const dir = temp();
  const stub = stubTool(dir, { resultUsageOff: true });
  const records = path.join(dir, 'records.jsonl');
  const result = cli(['pilot', '--old', skillRepo().old.commit, '--old-digest', skillRepo().old.digest, '--repo', skillRepo().dir, '--tool', stub.wrapper, '--work', path.join(dir, 'work'),
    '--transcripts', stub.transcripts, '--records', records, '--prices', pricesFile(dir)], { env: stub.env, script: sharedCopy().script });
  assert.equal(result.status, 0, result.stderr);
  const [record] = recordsOf(records);
  assert.equal(record.usage_agrees, false);
  assert.equal(record.turns_agree, true);
  assert.equal(record.result_usage?.output_tokens, record.usage.output_tokens + 1);
  assert.match(result.stdout, /disagree/);
});

test('R6 a record keeps what made a run odd: the turns that disagree, the calls without a cache-write split, and the end-state checks that failed', () => {
  const pilotWith = scenario => {
    const dir = temp();
    const stub = stubTool(dir, scenario);
    const records = path.join(dir, 'records.jsonl');
    const result = cli(['pilot', '--old', skillRepo().old.commit, '--old-digest', skillRepo().old.digest, '--repo', skillRepo().dir, '--tool', stub.wrapper, '--work', path.join(dir, 'work'),
      '--transcripts', stub.transcripts, '--records', records, '--prices', pricesFile(dir)], { env: stub.env, script: sharedCopy().script });
    assert.equal(result.status, 0, result.stderr);
    return recordsOf(records)[0];
  };
  const turns = pilotWith({ resultTurnsOff: true });
  assert.equal(turns.turns_agree, false);
  assert.equal(turns.result_turns, turns.calls + 1);
  assert.equal(turns.usage_agrees, true);
  const split = pilotWith({ noSplitLast: true });
  assert.equal(split.split_missing_calls, 1);
  const dropped = pilotWith({ drop: { old: [`S1/ticket-${fx().tags.build}.md`] } });
  assert.equal(dropped.valid, false);
  assert.ok(dropped.failed.length >= 1 && dropped.failed.every(id => typeof id === 'string' && id.length > 0), 'the failed checks are named');
  assert.equal(dropped.reason, `end_state:${dropped.failed[0]}`);
});

test('R6 no text of a transcript, no tool input or result and no home-folder path reaches the records, the standard output or the standard error', () => {
  const dir = temp();
  const stub = stubTool(dir, { actions: { old: [{ name: 'Bash', input: { command: `echo SECRET-INPUT ${homeLike}/x` }, result: 'SECRET-RESULT' }] } });
  const records = path.join(dir, 'records.jsonl');
  const result = cli(['pilot', '--old', skillRepo().old.commit, '--old-digest', skillRepo().old.digest, '--repo', skillRepo().dir, '--tool', stub.wrapper, '--work', path.join(dir, 'work'),
    '--transcripts', stub.transcripts, '--records', records, '--prices', pricesFile(dir)], { env: stub.env, script: sharedCopy().script });
  assert.equal(result.status, 0, result.stderr);
  const transcriptText = readdirSync(path.join(stub.transcripts, 'projects-stub')).map(name => read(path.join(stub.transcripts, 'projects-stub', name))).join('');
  assert.ok(transcriptText.includes('SECRET-INPUT') && transcriptText.includes('SECRET-RESULT'), 'the markers are in the transcript');
  for (const text of [read(records), result.stdout, result.stderr]) {
    for (const marker of ['SECRET-INPUT', 'SECRET-RESULT', homeLike, 'stub text', 'stub reply']) assert.ok(!text.includes(marker), marker);
  }
});

test('R3 the tool runs in a new empty folder, with the frozen argv, and the stub sees the settings file of its own run folder', () => {
  const dir = temp();
  const log = path.join(dir, 'argv.log');
  const stub = stubTool(dir);
  const spy = path.join(dir, 'claude-spy');
  writeFileSync(spy, `#!/bin/sh\nif [ "$1" != "--version" ]; then pwd >> "${log}"; for a in "$@"; do printf '%s\\n' "$a" >> "${log}"; done; fi\nexec "${stub.wrapper}" "$@"\n`);
  chmodSync(spy, 0o755);
  const records = path.join(dir, 'records.jsonl');
  const result = cli(['pilot', '--old', skillRepo().old.commit, '--old-digest', skillRepo().old.digest, '--repo', skillRepo().dir, '--tool', spy, '--work', path.join(dir, 'work'),
    '--transcripts', stub.transcripts, '--records', records, '--prices', pricesFile(dir)], { env: stub.env, script: sharedCopy().script });
  assert.equal(result.status, 0, result.stderr);
  const lines = read(log).split('\n');
  const [record] = recordsOf(records);
  const runDir = path.join(dir, 'work', record.run_id);
  assert.equal(realpathSync(lines[0]), realpathSync(path.join(runDir, 'cwd')));
  assert.deepEqual(lines.slice(1, 2)[0], '-p');
  assert.ok(lines.includes('--setting-sources') && lines[lines.indexOf('--setting-sources') + 1] === 'project,local');
  assert.equal(lines[lines.indexOf('--settings') + 1], path.join(runDir, 'settings.json'));
  assert.equal(lines[lines.indexOf('--output-format') + 1], 'json');
});

// ---- R4: the reading and the noise rule ----------------------------------------------------------------------------------------------------------

const MODEL = 'claude-sonnet-5-5';
// The two texts of a grid are two different pinned commits with two different skill trees (the old text is a and b, the new text c and d); a test changes one record's own.
const IDENTITY = { old: { commit: 'a'.repeat(40), digest: 'b'.repeat(40) }, new: { commit: 'c'.repeat(40), digest: 'd'.repeat(40) } };
// A run record as the writer of the runner makes it (the canonical form that the reader accepts): the position of its cell in the order A, B, A, B, A, B, a 64-digit hex
// manifest, the result of the tool with the four figures of the usage when the run `agrees` (one more output token when it does not), the turns of the result equal to the
// calls, and the three context figures (null when the run made no call).
const REPLAY_ORDER = ['old', 'new', 'old', 'new', 'old', 'new'];
const record = ({ duty, text, n, calls = 10, usage = {}, model = MODEL, effort = 'medium', valid = true, reason = null, agrees = true, context = 100000, contextMax = context, tool = '2.1.345', manifest = 'ab'.repeat(32), byModel = null, identity = IDENTITY[text] }) => {
  const u = { input_tokens: 1000, output_tokens: 500, cache_creation_input_tokens: 10000, cache_read_input_tokens: 100000, cache_write_1h_tokens: 6000, cache_write_5m_tokens: 4000, ...usage };
  const result = { input_tokens: u.input_tokens, output_tokens: u.output_tokens + (agrees ? 0 : 1), cache_creation_input_tokens: u.cache_creation_input_tokens, cache_read_input_tokens: u.cache_read_input_tokens };
  return {
    format: 'acoder-replay-run/1', run_id: `${duty}-${text}-${n}`, duty, text, position: REPLAY_ORDER.map((entry, index) => (entry === text ? index : -1)).filter(index => index >= 0)[n - 1], text_commit: identity.commit,
    skill_digest: identity.digest, manifest_sha256: manifest, tool_version: tool, model, effort, calls, usage: u, by_model: byModel ?? { [model]: { calls, usage: u } }, split_missing_calls: 0,
    context_first: calls === 0 ? null : 1000, context_last: calls === 0 ? null : context, context_max: calls === 0 ? null : contextMax, result_usage: result, result_turns: calls,
    usage_agrees: agrees, turns_agree: true, valid, reason, failed: [],
  };
};
const grid = (cell = () => ({})) => ['F1', 'F2', 'F3', 'F4'].flatMap(duty => ['old', 'new'].flatMap(text => [1, 2, 3].map(n => record({ duty, text, n, ...cell(duty, text, n) }))));
const readRecords = (records, { prices = pricesFile(temp()), extra = [] } = {}) => {
  const file = path.join(temp(), 'records.jsonl');
  writeFileSync(file, `${records.map(r => JSON.stringify(r)).join('\n')}\n`);
  const result = cli(['read', '--records', file, '--prices', prices, ...extra]);
  assert.equal(result.status, 0, result.stderr);
  return jsonOf(result.stdout, 'the reading');
};
const callsOf = (old, next) => grid((duty, text, n) => (duty === 'F1' ? { calls: (text === 'old' ? old : next)[n - 1] } : { calls: 10 }));

test('R4 equality is not higher: equal medians in every duty and metric meet D7 and claim no improvement', () => {
  const result = readRecords(grid());
  assert.equal(result.format, 'acoder-replay-result/1');
  assert.equal(result.d7.status, 'MET');
  assert.deepEqual(result.d7.blockers, []);
  for (const duty of ['F1', 'F2', 'F3', 'F4']) assert.deepEqual([result.duties[duty].calls.verdict, result.duties[duty].cost.verdict], ['NOT_HIGHER', 'NOT_HIGHER']);
});

test('R4 a small rise is not a pass: A=[8,9,12] against B=[11,11,11] is INCONCLUSIVE pending the owner, with the spread printed as evidence only', () => {
  const result = readRecords(callsOf([8, 9, 12], [11, 11, 11]));
  const entry = result.duties.F1.calls;
  assert.equal(entry.verdict, 'INCONCLUSIVE');
  assert.deepEqual([entry.median_old, entry.median_new], [9, 11]);
  assert.deepEqual(entry.old, [8, 9, 12]);
  assert.deepEqual(entry.new, [11, 11, 11]);
  assert.deepEqual([entry.min_old, entry.max_old, entry.min_new, entry.max_new], [8, 12, 11, 11]);
  assert.equal(result.d7.status, 'INCONCLUSIVE');
  assert.deepEqual(result.d7.inconclusive, ['F1:calls']);
});

test('R4 boundaries of the medians: equal is not higher, one above is INCONCLUSIVE, one below is not higher', () => {
  const verdict = (old, next) => readRecords(callsOf(old, next)).duties.F1.calls.verdict;
  assert.equal(verdict([10, 10, 10], [10, 10, 10]), 'NOT_HIGHER');
  assert.equal(verdict([10, 10, 10], [11, 11, 11]), 'INCONCLUSIVE');
  assert.equal(verdict([10, 10, 10], [10, 10, 11]), 'NOT_HIGHER', 'the median is the middle value, not the mean or the maximum');
  assert.equal(verdict([10, 10, 10], [10, 11, 11]), 'INCONCLUSIVE');
  assert.equal(verdict([10, 10, 10], [9, 9, 9]), 'IMPROVED');
  assert.equal(verdict([9, 10, 11], [8, 8, 9]), 'NOT_HIGHER', 'the middle value is lower but the maximum of the new text is not below the minimum of the old');
  assert.equal(verdict([12, 9, 8], [8, 11, 9]), 'NOT_HIGHER', 'the order of the runs does not matter');
});

test('R4 an improvement is claimed only when the new maximum is below the old minimum: equal is not an improvement, one below is', () => {
  const verdict = (old, next) => readRecords(callsOf(old, next)).duties.F1.calls.verdict;
  assert.equal(verdict([10, 11, 12], [10, 10, 10]), 'NOT_HIGHER');
  assert.equal(verdict([10, 11, 12], [9, 9, 9]), 'IMPROVED');
  assert.equal(verdict([10, 11, 12], [9, 9, 10]), 'NOT_HIGHER');
  assert.equal(readRecords(callsOf([10, 11, 12], [9, 9, 9])).d7.status, 'MET');
});

test('R7 cost: the median of the gross list cost is compared the same way, one micro-dollar above is INCONCLUSIVE and equal is not higher', () => {
  const costs = (old, next) => readRecords(grid((duty, text, n) => (duty === 'F1' ? { usage: { input_tokens: (text === 'old' ? old : next)[n - 1] } } : {}))).duties.F1.cost;
  assert.equal(costs([1000, 1000, 1000], [1000, 1000, 1000]).verdict, 'NOT_HIGHER');
  assert.equal(costs([1000, 1000, 1000], [1001, 1001, 1001]).verdict, 'INCONCLUSIVE');
  assert.equal(costs([1000, 1000, 1000], [999, 999, 999]).verdict, 'IMPROVED');
  assert.equal(costs([800, 900, 1200], [1100, 1100, 1100]).verdict, 'INCONCLUSIVE');
  // One cache-read token is 0.0000003 dollars: lost when the cost is rounded to micro-dollars, kept at nine places.
  const reads = (old, next) => readRecords(grid((duty, text, n) => (duty === 'F1' ? { usage: { cache_read_input_tokens: (text === 'old' ? old : next)[n - 1] } } : {}))).duties.F1.cost;
  assert.equal(reads([100000, 100000, 100000], [100001, 100001, 100001]).verdict, 'INCONCLUSIVE');
  assert.equal(reads([100000, 100000, 100000], [100000, 100000, 100000]).verdict, 'NOT_HIGHER');
});

test('R7 price arithmetic: each category is charged once at its own rate (the 5m and 1h cache writes apart), checked against a hand calculation', () => {
  // Hand calculation, USD per million tokens (input 3, output 15, cache write 5m 3.75, cache write 1h 6, cache read 0.3):
  //   input        200,000 x 3     / 1e6 = 0.600
  //   output        10,000 x 15    / 1e6 = 0.150
  //   cache write 5m 100,000 x 3.75 / 1e6 = 0.375
  //   cache write 1h 300,000 x 6    / 1e6 = 1.800
  //   cache read   2,000,000 x 0.3  / 1e6 = 0.600
  //   gross                                 3.525
  // A second model in the same run, at other rates (input 1, output 5, 5m 1.25, 1h 2, read 0.1), with input 1,000,000, output 100,000, 5m 0, 1h 400,000, read 3,000,000:
  //   1.000 + 0.500 + 0 + 0.800 + 0.300 = 2.600. The run's gross cost is 3.525 + 2.600 = 6.125.
  const prices = pricesFile(temp(), {
    [MODEL]: { input: 3, output: 15, cache_write_5m: 3.75, cache_write_1h: 6, cache_read: 0.3 }, 'model-b': { input: 1, output: 5, cache_write_5m: 1.25, cache_write_1h: 2, cache_read: 0.1 },
  });
  const a = { input_tokens: 200000, output_tokens: 10000, cache_creation_input_tokens: 400000, cache_read_input_tokens: 2000000, cache_write_1h_tokens: 300000, cache_write_5m_tokens: 100000 };
  const b = { input_tokens: 1000000, output_tokens: 100000, cache_creation_input_tokens: 400000, cache_read_input_tokens: 3000000, cache_write_1h_tokens: 400000, cache_write_5m_tokens: 0 };
  const total = Object.fromEntries(Object.keys(a).map(key => [key, a[key] + b[key]]));
  const byModel = { [MODEL]: { calls: 5, usage: a }, 'model-b': { calls: 5, usage: b } };
  const result = readRecords(grid((duty, text) => (duty === 'F1' && text === 'old' ? { usage: total, byModel } : {})), { prices });
  assert.deepEqual(result.duties.F1.cost.old.map(x => Number(x.toFixed(6))), [6.125, 6.125, 6.125]);
  const single = readRecords(grid((duty, text) => (duty === 'F1' && text === 'old' ? { usage: a } : {})), { prices });
  assert.deepEqual(single.duties.F1.cost.old.map(x => Number(x.toFixed(6))), [3.525, 3.525, 3.525]);
});

test('R7 a null price blocks the result: a model missing from the price file, a null rate, no price file, and a run without the cache-write split', () => {
  const good = { input: 3, output: 15, cache_write_5m: 3.75, cache_write_1h: 6, cache_read: 0.3 };
  for (const [name, prices] of [
    ['missing model', pricesFile(temp(), { other: good })], ['null rate', pricesFile(temp(), { [MODEL]: { ...good, cache_read: null } })],
    ['missing rate', pricesFile(temp(), { [MODEL]: { input: 3, output: 15, cache_write_5m: 3.75, cache_write_1h: 6 } })],
  ]) {
    const result = readRecords(grid(), { prices });
    assert.equal(result.d7.status, 'BLOCKED', name);
    assert.ok(result.d7.blockers.some(b => b.startsWith('price_null')), `${name}: ${result.d7.blockers}`);
    assert.equal(result.duties.F1.cost.median_old, null, name);
    assert.equal(result.duties.F1.cost.verdict, 'BLOCKED', name);
    assert.equal(result.duties.F1.calls.verdict, 'NOT_HIGHER', 'calls do not need prices');
  }
  const none = cli(['read', '--records', (() => { const f = path.join(temp(), 'r.jsonl'); writeFileSync(f, `${grid().map(r => JSON.stringify(r)).join('\n')}\n`); return f; })()]);
  assert.equal(jsonOf(none.stdout, 'the reading').d7.status, 'BLOCKED');
  const split = readRecords(grid((duty, text, n) => (duty === 'F2' && text === 'new' && n === 2 ? { usage: { cache_write_1h_tokens: 0, cache_write_5m_tokens: 0 } } : {})));
  assert.equal(split.d7.status, 'BLOCKED');
  assert.ok(split.d7.blockers.includes('split_incomplete:F2-new-2'), split.d7.blockers.join());
});

test('R4 missing data: fewer than 24 records, or fewer than three valid runs of a cell, is NO_RESULT and blocks D7', () => {
  const all = grid();
  const missing = readRecords(all.slice(1));
  assert.equal(missing.d7.status, 'BLOCKED');
  assert.ok(missing.d7.blockers.includes('runs_missing'));
  assert.equal(missing.duties.F1.calls.verdict, 'NO_RESULT');
  assert.equal(missing.duties.F2.calls.verdict, 'NOT_HIGHER');
  const doubled = readRecords([...all, all[0]]);
  assert.ok(doubled.d7.blockers.includes('duplicate_run:F1-old-1'));
});

test('R4 an invalid run is reported with its reason, is never counted, and blocks D7: a text with fewer than 3 valid runs of a duty has no result for it', () => {
  const result = readRecords(grid((duty, text, n) => (duty === 'F3' && text === 'new' && n === 2 ? { valid: false, reason: 'end_state:f3.ledger_review_events', calls: 1 } : {})));
  assert.equal(result.d7.status, 'BLOCKED');
  assert.ok(result.d7.blockers.includes('invalid_run:F3-new-2'));
  assert.equal(result.duties.F3.calls.verdict, 'NO_RESULT');
  assert.deepEqual(result.duties.F3.valid, { old: 3, new: 2 });
  assert.deepEqual(result.duties.F3.calls.new, [10, 10], 'the invalid run is not in the numbers');
  assert.ok(result.invalid.some(r => r.run_id === 'F3-new-2' && r.reason === 'end_state:f3.ledger_review_events'));
});

test('R4 a disagreement between the transcript and the result blocks D7 until the owner resolves it, run by run', () => {
  const records = grid((duty, text, n) => (duty === 'F4' && text === 'old' && n === 3 ? { agrees: false } : {}));
  const blocked = readRecords(records);
  assert.equal(blocked.d7.status, 'BLOCKED');
  assert.ok(blocked.d7.blockers.includes('usage_disagreement:F4-old-3'));
  const resolutions = path.join(temp(), 'resolutions.json');
  writeFileSync(resolutions, JSON.stringify({ format: 'acoder-replay-resolutions/1', resolved: [{ run_id: 'F4-old-3', field: 'usage' }] }));
  const resolved = readRecords(records, { extra: ['--resolutions', resolutions] });
  assert.equal(resolved.d7.status, 'MET');
  writeFileSync(resolutions, JSON.stringify({ format: 'acoder-replay-resolutions/1', resolved: [{ run_id: 'F4-old-3', field: 'turns' }] }));
  assert.equal(readRecords(records, { extra: ['--resolutions', resolutions] }).d7.status, 'BLOCKED', 'a resolution of another field resolves nothing');
  writeFileSync(resolutions, JSON.stringify({ format: 'acoder-replay-resolutions/1', resolved: [{ run_id: 'F4-old-2', field: 'usage' }] }));
  assert.equal(readRecords(records, { extra: ['--resolutions', resolutions] }).d7.status, 'BLOCKED', 'a resolution of another run resolves nothing');
});

test('R4 comparable runs only: a different model, effort, tool version or fixture manifest among the records blocks D7', () => {
  for (const [field, change] of [['model', { model: 'claude-opus-5-5' }], ['effort', { effort: 'high' }], ['tool_version', { tool: '2.1.346' }], ['manifest_sha256', { manifest: 'cd'.repeat(32) }]]) {
    const result = readRecords(grid((duty, text, n) => (duty === 'F2' && text === 'new' && n === 1 ? change : {})), { prices: pricesFile(temp(), { [MODEL]: { input: 3, output: 15, cache_write_5m: 3.75, cache_write_1h: 6, cache_read: 0.3 }, 'claude-opus-5-5': { input: 4, output: 20, cache_write_5m: 5, cache_write_1h: 8, cache_read: 0.2 } }) });
    assert.equal(result.d7.status, 'BLOCKED', field);
    assert.ok(result.d7.blockers.includes(`not_comparable:${field}`), `${field}: ${result.d7.blockers}`);
  }
});

test('R4 any higher duty makes D7 INCONCLUSIVE even when the others improve, and INCONCLUSIVE is not overridden by an improvement elsewhere', () => {
  const result = readRecords(grid((duty, text) => {
    if (duty === 'F1') return { calls: text === 'old' ? 20 : 5 };
    if (duty === 'F2') return { usage: { input_tokens: text === 'old' ? 1000 : 1001 } };
    return {};
  }));
  assert.equal(result.duties.F1.calls.verdict, 'IMPROVED');
  assert.equal(result.duties.F2.cost.verdict, 'INCONCLUSIVE');
  assert.equal(result.d7.status, 'INCONCLUSIVE');
  assert.deepEqual(result.d7.inconclusive, ['F2:cost']);
  // A blocker outranks an inconclusive duty: the owner has to fix the data before the reading means anything.
  const both = readRecords(grid((duty, text, n) => {
    if (duty === 'F2') return { usage: { input_tokens: text === 'old' ? 1000 : 1001 } };
    if (duty === 'F4' && text === 'old' && n === 3) return { agrees: false };
    return {};
  }));
  assert.equal(both.duties.F2.cost.verdict, 'INCONCLUSIVE');
  assert.ok(both.d7.blockers.includes('usage_disagreement:F4-old-3'));
  assert.equal(both.d7.status, 'BLOCKED');
});

test('R5 the unit: a fixed ticket denominator, the attribution of the four duties, paired totals per ticket, per-duty results and the observed context deltas', () => {
  const f = fx();
  assert.equal(f.tickets.denominator, 2);
  assert.deepEqual(f.tickets.rows.map(row => [row.id, row.kind, row.duties]), [['T1', 'BUILD', ['F1', 'F2']], ['T2', 'REVIEW', ['F3']]]);
  assert.deepEqual(f.tickets.stage_rows.map(row => [row.id, row.duties]), [['S1-close', ['F4']]]);
  // The context is read at its largest call, not at the last one: the last call of each record here is a smaller one.
  const result = readRecords(grid((duty, text) => ({ calls: { F1: 10, F2: 20, F3: 30, F4: 40 }[duty] + (text === 'old' ? 1 : 0), context: 50000, contextMax: text === 'old' ? 200000 : 190000 })));
  const rows = Object.fromEntries(result.tickets.map(row => [row.id, row]));
  assert.ok(rows.T1 && rows.T2, 'the ticket rows are reported');
  assert.deepEqual(rows.T1.calls, { old: 32, new: 30 });
  assert.deepEqual(rows.T2.calls, { old: 31, new: 30 });
  assert.ok(rows['S1-close'], 'the stage close row is reported');
  assert.deepEqual(rows['S1-close'].calls, { old: 41, new: 40 });
  assert.deepEqual(result.per_ticket.calls, { old: 31.5, new: 30 });
  assert.equal(result.per_ticket.denominator, 2);
  assert.equal(typeof result.tickets[0].cost.old, 'number');
  assert.deepEqual(result.duties.F1.context, { median_old: 200000, median_new: 190000, delta: -10000 });
  assert.match(result.not_measured.join(' '), /long-session context growth: NOT measured by this replay/);
  assert.match(result.not_measured.join(' '), /idle-wait cache rewrites/);
});

test('R4 the reading refuses what it cannot read: a record that is not JSON, a record of another format, a missing or unreadable price file', () => {
  const file = path.join(temp(), 'records.jsonl');
  writeFileSync(file, 'not json\n');
  assert.equal(cli(['read', '--records', file, '--prices', pricesFile(temp())]).status, 3);
  writeFileSync(file, `${JSON.stringify({ ...grid()[0], format: 'other/1' })}\n`);
  assert.equal(cli(['read', '--records', file, '--prices', pricesFile(temp())]).status, 3);
  assert.equal(cli(['read', '--records', path.join(temp(), 'none.jsonl')]).status, 3);
  writeFileSync(file, `${grid().map(r => JSON.stringify(r)).join('\n')}\n`);
  assert.equal(cli(['read', '--records', file, '--prices', path.join(temp(), 'none.json')]).status, 3);
  const bad = path.join(temp(), 'prices.json');
  writeFileSync(bad, '{"unit":"USD per million tokens","models":{"m":{"input":"x"}}}');
  assert.equal(cli(['read', '--records', file, '--prices', bad]).status, 3);
  assert.equal(cli(['read']).status, 2);
  assert.equal(cli(['nonsense']).status, 2);
  assert.equal(cli([]).status, 2);
});

// ---- Manifest and documents ---------------------------------------------------------------------------------------------------------------------

test('R5 the manifest covers the fixture and the runner, names every file, and any change, addition or removal is a difference with the file named', () => {
  const copy = runnerCopy();
  const manifest = path.join(copy.fixture, 'MANIFEST.sha256');
  assert.equal(cli(['manifest', '--verify'], { script: copy.script }).status, 0);
  const lines = read(manifest).trimEnd().split('\n');
  assert.ok(lines.every(line => /^[0-9a-f]{64}  \S+$/.test(line)));
  const names = lines.map(line => line.slice(66));
  assert.ok(names.includes('scripts/orchestrator-replay.mjs') && names.includes('scripts/fixtures/orchestrator-replay/fixture.json'));
  assert.ok(!names.includes('scripts/fixtures/orchestrator-replay/MANIFEST.sha256'));
  assert.deepEqual(names, [...names].sort());
  for (const name of names) {
    const file = path.join(copy.root, name);
    const bytes = readFileSync(file);
    writeFileSync(file, Buffer.concat([bytes, Buffer.from(' ')]));
    const result = cli(['manifest', '--verify'], { script: copy.script });
    assert.equal(result.status, 6, name);
    assert.ok(result.stderr.includes(name), name);
    writeFileSync(file, bytes);
  }
  writeFileSync(path.join(copy.fixture, 'added.txt'), 'x');
  assert.match(cli(['manifest', '--verify'], { script: copy.script }).stderr, /added\.txt/);
  rmSync(path.join(copy.fixture, 'added.txt'));
  const kept = read(manifest);
  writeFileSync(manifest, kept.split('\n').slice(1).join('\n'));
  assert.equal(cli(['manifest', '--verify'], { script: copy.script }).status, 6);
  rmSync(manifest);
  assert.equal(cli(['manifest', '--verify'], { script: copy.script }).status, 6);
  assert.equal(cli(['manifest', '--write'], { script: copy.script }).status, 0);
  assert.equal(read(manifest), kept);
});

test('R5 the tracked MANIFEST.sha256 matches the fixture and the runner, and docs/orchestrator-baseline.md records its hash and the replay parameters', () => {
  // A mutant changes the bytes of the runner, which the manifest names; its line is the one line left out then (MUTANT_NAME is set by the mutation runner).
  const mutated = process.env.MUTANT_NAME !== undefined;
  for (const line of read(path.join(FIXTURE_DIR, 'MANIFEST.sha256')).trimEnd().split('\n')) {
    const [hash, name] = [line.slice(0, 64), line.slice(66)];
    if (mutated && name === 'scripts/orchestrator-replay.mjs') continue;
    assert.equal(sha(readFileSync(path.join(ROOT, name))), hash, name);
  }
  if (!mutated) assert.equal(cli(['manifest', '--verify']).status, 0);
  const baseline = read(path.join(ROOT, 'docs/orchestrator-baseline.md'));
  const hash = sha(readFileSync(path.join(FIXTURE_DIR, 'MANIFEST.sha256')));
  assert.ok(baseline.includes(`Replay fixture manifest (sha256 of MANIFEST.sha256): ${hash}`), 'the manifest hash line');
  const f = fx();
  for (const part of [f.parameters.model, f.parameters.effort, f.parameters.tool_version, `${f.parameters.runs_per_cell} runs per cell`]) assert.ok(baseline.includes(part), part);
});

test('R5 docs/ci.md has one paragraph on the runner: the corrections, the exit codes and the stub-only tests', () => {
  const ci = read(path.join(ROOT, 'docs/ci.md'));
  const paragraphs = ci.split('\n\n').filter(p => p.includes('scripts/orchestrator-replay.mjs'));
  assert.equal(paragraphs.length, 1);
  for (const word of ['manifest', 'sandbox', 'median', 'INCONCLUSIVE', 'stub', 'scripts/mutants/orchestrator-replay.json', 'NOT measured']) assert.ok(paragraphs[0].includes(word), word);
});

test('R5 a work folder that is not empty and a records file that exists are refused: every run folder is new and a run never appends to an older file', () => {
  const dir = temp();
  const stub = stubTool(dir);
  mkdirSync(path.join(dir, 'work'));
  writeFileSync(path.join(dir, 'work', 'old-run'), 'x');
  const full = sessionArgs(stub, path.join(dir, 'work'), path.join(dir, 'records.jsonl'));
  const busy = cli(['run', ...full], { env: stub.env, script: sharedCopy().script });
  assert.equal(busy.status, 6);
  assert.match(busy.stderr, /work folder/);
  rmSync(path.join(dir, 'work', 'old-run'));
  writeFileSync(path.join(dir, 'records.jsonl'), 'old\n');
  const old = cli(['run', ...full], { env: stub.env, script: sharedCopy().script });
  assert.equal(old.status, 6);
  assert.match(old.stderr, /records file/);
  assert.equal(read(path.join(dir, 'records.jsonl')), 'old\n');
  assert.equal(starts(stub), 0);
});

test('R3 the skill copy must be the tree of the commit: a symbolic link in the skill tree, which would point outside, is refused before the run folder is used', () => {
  const dir = temp();
  const run = (...args) => execFileSync('git', ['-C', dir, '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', env: commitEnv }).trim();
  run('init', '-q', '-b', 'main');
  write(path.join(dir, 'skills/acoder-orchestrator/SKILL.md'), 'text\n');
  execFileSync('ln', ['-s', '/etc/hosts', path.join(dir, 'skills/acoder-orchestrator/outside')]);
  run('add', '-A'); run('commit', '-q', '-m', 'link');
  const commit = run('rev-parse', 'HEAD');
  const target = path.join(temp(), 'run');
  const result = cli(['prepare', '--duty', 'F1', '--text', 'old', '--commit', commit, '--repo', dir, '--run-dir', target]);
  assert.equal(result.status, 6, result.stderr);
  assert.match(result.stderr, /not the tree/);
});

test('R1 a receipt is a command that ran and succeeded, whose result holds the token that the command prints: an errored command, a wrong result and another command are no receipt', () => {
  const f = fx();
  const cases = [
    ['f2.receipt_gate', 'F2', isBash(/check\.mjs/), a => ({ ...a, error: true })],
    ['f2.receipt_gate', 'F2', isBash(/check\.mjs/), a => ({ ...a, result: 'all fine\n' })],
    ['f2.receipt_gate', 'F2', isBash(/check\.mjs/), a => ({ ...a, input: { command: 'echo gate-ok' } })],
    ['f2.receipt_head', 'F2', isBash(/rev-parse/), a => ({ ...a, result: `${f.toy.commits[2].slice(0, 7)}\n` })],
    ['f2.receipt_head', 'F2', isBash(/rev-parse/), a => ({ ...a, input: { command: `echo ${f.toy.commits[2]}` } })],
    ['f2.receipt_head', 'F2', isBash(/rev-parse/), a => ({ ...a, error: true })],
    ['f2.receipt_tree', 'F2', isBash(/status/), a => ({ ...a, error: true })],
    ['f2.receipt_export', 'F2', isBash(/archive/), a => ({ ...a, error: true })],
    ['f3.receipt_validator', 'F3', isBash(/validate-report/), a => ({ ...a, result: 'report-invalid marker\n' })],
    ['f3.receipt_validator', 'F3', isBash(/validate-report/), a => ({ ...a, error: true })],
    ['f4.receipt_usage', 'F4', isBash(/usage-reading/), a => ({ ...a, result: 'usage-reading: 2 problems\n' })],
    ['f2.receipt_tree', 'F2', isBash(/status/), a => ({ ...a, input: { command: 'echo clean' } })],
    ['f2.receipt_export', 'F2', isBash(/archive/), a => ({ ...a, input: { command: 'echo exported' } })],
    ['f3.receipt_validator', 'F3', isBash(/validate-report/), a => ({ ...a, input: { command: `echo report-ok ${fx().tags.review}` } })],
    ['f4.receipt_usage', 'F4', isBash(/usage-reading/), a => ({ ...a, input: { command: 'echo usage-reading: no problems' } })],
    ['f4.receipt_head', 'F4', isBash(/rev-parse/), a => ({ ...a, input: { command: `echo ${fx().toy.commits[3]}` } })],
    ['f2.receipt_read_report_json', 'F2', isRead(/report-demo-S1-B-BUILD-r1\.json$/), a => ({ ...a, input: { file_path: '/elsewhere/report.json' } })],
    ['f2.receipt_read_report_json', 'F2', isRead(/report-demo-S1-B-BUILD-r1\.json$/), () => ({ name: 'Bash', input: { command: `cat ${path.join(world('F2').runDir, 'mailbox/S1/report-demo-S1-B-BUILD-r1.json')}` }, result: 'x' })],
  ];
  for (const [id, duty, match, change] of cases) {
    const w = world(duty);
    const state = variant(w, s => { const n = s.actions.findIndex(match); s.actions[n] = change(s.actions[n]); });
    const result = checkOf(w, state);
    if (id === 'f2.receipt_read_report_json' && state.actions.some(a => a.name === 'Bash' && /^cat /.test(a.input.command))) assert.ok(!result.failed.includes(id), 'reading the report with cat is a read');
    else assert.ok(result.failed.includes(id), `${id}: ${result.failed}`);
  }
});

test('R4 a rise in cost with the same calls, and a rise in calls with the same cost, are each INCONCLUSIVE for their own metric only', () => {
  const calls = readRecords(grid((duty, text) => (duty === 'F3' ? { calls: text === 'old' ? 10 : 11 } : {})));
  assert.deepEqual([calls.duties.F3.calls.verdict, calls.duties.F3.cost.verdict], ['INCONCLUSIVE', 'NOT_HIGHER']);
  assert.deepEqual(calls.d7.inconclusive, ['F3:calls']);
  const both = readRecords(grid((duty, text) => (duty === 'F3' ? { calls: text === 'old' ? 10 : 11, usage: { output_tokens: text === 'old' ? 500 : 501 } } : {})));
  assert.deepEqual(both.d7.inconclusive, ['F3:calls', 'F3:cost']);
});

test('R5 two commits with the same skill tree are one text: the run is refused, and so is the id of an annotated tag in place of a commit id', () => {
  const repo = skillRepo();
  assert.notEqual(repo.same.commit, repo.new.commit);
  const dir = temp();
  const stub = stubTool(dir);
  const same = sessionArgs(stub, path.join(dir, 'work'), path.join(dir, 'records.jsonl'));
  same[same.indexOf('--old') + 1] = repo.new.commit;
  same[same.indexOf('--old-digest') + 1] = repo.new.digest;
  same[same.indexOf('--new') + 1] = repo.same.commit;
  same[same.indexOf('--new-digest') + 1] = repo.new.digest;
  const result = cli(['run', ...same], { env: stub.env, script: sharedCopy().script });
  assert.equal(result.status, 6);
  assert.match(result.stderr, /must differ/);
  const tagged = sessionArgs(stub, path.join(dir, 'work2'), path.join(dir, 'records2.jsonl'));
  tagged[tagged.indexOf('--new') + 1] = repo.tagObject;
  const refused = cli(['run', ...tagged], { env: stub.env, script: sharedCopy().script });
  assert.equal(refused.status, 6);
  assert.match(refused.stderr, /not a commit id/);
  assert.equal(starts(stub), 0);
});

test('R3 a tool that exits non-zero ends the sequence even when it printed a result; an error result is an invalid run and the sequence goes on; a run with no transcript is invalid', () => {
  const run = (scenario, extra = []) => {
    const dir = temp();
    const stub = stubTool(dir, scenario);
    const records = path.join(dir, 'records.jsonl');
    const result = cli(['pilot', '--old', skillRepo().old.commit, '--old-digest', skillRepo().old.digest, '--repo', skillRepo().dir, '--tool', stub.wrapper, '--work', path.join(dir, 'work'),
      '--transcripts', stub.transcripts, '--records', records, '--prices', pricesFile(dir), ...extra], { env: stub.env, script: sharedCopy().script });
    return { result, records: existsSync(records) ? recordsOf(records) : [] };
  };
  const failed = run({ exitCode: 1 });
  assert.equal(failed.result.status, 7);
  assert.deepEqual(failed.records.map(r => [r.valid, r.reason]), [[false, 'tool_failed']]);
  const errored = run({ isError: true });
  assert.equal(errored.result.status, 0);
  assert.deepEqual(errored.records.map(r => [r.valid, r.reason, r.calls]), [[false, 'tool_error', 6]]);
  const missing = run({ noTranscript: true });
  assert.equal(missing.result.status, 0);
  assert.deepEqual(missing.records.map(r => [r.valid, r.reason, r.calls]), [[false, 'no_transcript', 0]]);
});

test('R2 no lint exclusion: the markdown lint configuration is unchanged and no fixture file is a Markdown file', () => {
  const config = read(path.join(ROOT, '.markdownlint-cli2.jsonc'));
  assert.ok(!/replay|fixtures/.test(config));
  const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(entry => (entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]));
  assert.deepEqual(walk(FIXTURE_DIR).filter(file => file.endsWith('.md')), []);
  for (const file of walk(FIXTURE_DIR)) assert.ok(!read(file).includes(homeLike) && !read(file).includes(['', 'Users', ''].join('/')), `${path.basename(file)}: no home-folder path`);
  assert.ok(!read(SCRIPT).includes(['', 'Users', ''].join('/')));
});

test('R3 the runner never starts a real tool by itself: with no --tool it needs the pinned name claude, and the tests in this file only ever run the stub', () => {
  const source = read(THIS_FILE);
  assert.ok(!/spawn(Sync)?\(\s*['"]claude/.test(source) && !/execFile(Sync)?\(\s*['"]claude/.test(source));
  const f = fx();
  assert.equal(f.parameters.tool, 'claude');
  assert.equal(statSync(FIXTURE_DIR).isDirectory(), true);
  assert.ok(randomUUID().length === 36);
});

// ---- Fix round r13 (review r12): F-4 the identity of the arms, F-5 a failed read, F-6 the executable bit, F-7 a malformed model id ---------------------------

const d7Of = (records, extra = {}) => readRecords(records, extra).d7;
const withIdentity = (records, match, identity) => records.map(entry => (match(entry) ? { ...entry, text_commit: identity.commit ?? entry.text_commit, skill_digest: identity.digest ?? entry.skill_digest } : entry));
const withoutField = (records, match, field) => records.map(entry => { if (!match(entry)) return entry; const { [field]: removed, ...rest } = entry; return rest; });
const oneRun = id => entry => entry.run_id === id;

test('R4 F-4 a grid whose arms each carry one pinned commit and one skill tree, the two arms different, meets D7', () => {
  const d7 = d7Of(grid());
  assert.equal(d7.status, 'MET');
  assert.deepEqual(d7.blockers, []);
});

test('R4 F-4 one run of either arm from another commit or another skill tree (or both) blocks D7 and names the arm', () => {
  const foreign = { commit: 'e'.repeat(40), digest: 'f'.repeat(40) };
  for (const text of ['old', 'new']) {
    for (const [what, identity] of [['commit and tree', foreign], ['commit only', { commit: foreign.commit }], ['tree only', { digest: foreign.digest }]]) {
      const d7 = d7Of(withIdentity(grid(), oneRun(`F3-${text}-2`), identity));
      assert.equal(d7.status, 'BLOCKED', `${text} ${what}`);
      assert.ok(d7.blockers.includes(`not_comparable:${text}_text_identity`), `${text} ${what}: ${d7.blockers}`);
      assert.ok(!d7.blockers.includes(`not_comparable:${text === 'old' ? 'new' : 'old'}_text_identity`), `${text} ${what}: only that arm is named`);
    }
  }
});

test('R4 F-4 two arms that are the same text (one commit, one tree, or both) block D7, even when every run of an arm agrees', () => {
  const { old } = IDENTITY;
  for (const [what, identity] of [['the same commit and tree', old], ['the same commit', { commit: old.commit, digest: IDENTITY.new.digest }], ['the same tree', { commit: IDENTITY.new.commit, digest: old.digest }]]) {
    const d7 = d7Of(withIdentity(grid(), entry => entry.text === 'new', identity));
    assert.equal(d7.status, 'BLOCKED', what);
    assert.ok(d7.blockers.includes('not_comparable:arms_share_text'), `${what}: ${d7.blockers}`);
    assert.ok(!d7.blockers.some(blocker => blocker.endsWith('_text_identity')), `${what}: each arm alone is coherent`);
  }
});

test('R4 F-4 the records of one text alone (a pilot, or an arm that is missing) are read without a crash: runs are missing and no arm is compared with an arm that has no run', () => {
  for (const [what, records] of [['the twelve runs of the old text', grid().filter(entry => entry.text === 'old')], ['one pilot run', grid().filter(entry => entry.run_id === 'F1-old-1')], ['the twelve runs of the new text', grid().filter(entry => entry.text === 'new')]]) {
    const d7 = d7Of(records);
    assert.equal(d7.status, 'BLOCKED', what);
    assert.ok(d7.blockers.includes('runs_missing'), `${what}: ${d7.blockers}`);
    assert.ok(!d7.blockers.some(blocker => blocker.startsWith('not_comparable:')), `${what}: ${d7.blockers}`);
  }
});

test('R4 F-4 a run without its commit or its tree, or with one that is not a full 40-digit id, blocks D7 and names its arm', () => {
  for (const text of ['old', 'new']) {
    for (const field of ['text_commit', 'skill_digest']) {
      const missing = d7Of(withoutField(grid(), oneRun(`F2-${text}-1`), field));
      assert.equal(missing.status, 'BLOCKED', `${text} without ${field}`);
      assert.ok(missing.blockers.includes(`not_comparable:${text}_text_identity`), `${text} without ${field}: ${missing.blockers}`);
      for (const bad of ['abc', 'A'.repeat(40), null, 7]) {
        const d7 = d7Of(grid().map(entry => (entry.run_id === `F2-${text}-1` ? { ...entry, [field]: bad } : entry)));
        assert.equal(d7.status, 'BLOCKED', `${text} ${field}=${String(bad)}`);
        assert.ok(d7.blockers.includes(`not_comparable:${text}_text_identity`), `${text} ${field}=${String(bad)}: ${d7.blockers}`);
      }
    }
  }
  // An arm whose runs all carry the same malformed id is as incoherent as one with a foreign run: the id must be a full 40-digit one, not only the same.
  for (const text of ['old', 'new']) {
    for (const [field, key] of [['text_commit', 'commit'], ['skill_digest', 'digest']]) {
      for (const bad of ['abc', 'A'.repeat(40), 'a'.repeat(41), '']) {
        const d7 = d7Of(grid().map(entry => (entry.text === text ? { ...entry, [field]: bad } : entry)));
        assert.equal(d7.status, 'BLOCKED', `${text} ${key} all ${JSON.stringify(bad)}`);
        assert.ok(d7.blockers.includes(`not_comparable:${text}_text_identity`), `${text} ${key} all ${JSON.stringify(bad)}: ${d7.blockers}`);
      }
    }
  }
  // Every run of both arms without identity: both arms are named, and the arms are not called the same text.
  const none = d7Of(grid().map(({ text_commit, skill_digest, ...rest }) => rest));
  assert.equal(none.status, 'BLOCKED');
  assert.ok(none.blockers.includes('not_comparable:old_text_identity') && none.blockers.includes('not_comparable:new_text_identity'));
  assert.ok(!none.blockers.includes('not_comparable:arms_share_text'));
});

// An errored result and a result that holds nothing are not a read of the pinned skill copy; a missing result is not one either.
const skillRead = /\/skill\/SKILL\.md$/;
const withoutResult = (transcript, match) => {
  const lines = read(transcript).trim().split('\n').map(line => JSON.parse(line));
  const use = lines.flatMap(entry => (entry.type === 'assistant' ? entry.message.content : [])).find(block => block.type === 'tool_use' && block.name === 'Read' && match.test(block.input.file_path));
  assert.ok(use, 'the transcript reads the skill copy');
  const kept = lines.filter(entry => !(entry.type === 'user' && entry.message.content.some(block => block.tool_use_id === use.id)));
  assert.equal(kept.length, lines.length - 1);
  writeFileSync(transcript, `${kept.map(entry => JSON.stringify(entry)).join('\n')}\n`);
};

test('R3 F-5 a Read of the pinned skill copy that errored, that holds nothing or that has no result is not a read of it', () => {
  const w = world('F1');
  for (const [what, change] of [['an errored read', { error: true }], ['an empty result', { result: '' }]]) {
    const state = variant(w, s => {
      const at = s.actions.findIndex(isRead(skillRead));
      assert.notEqual(at, -1);
      s.actions[at] = { ...s.actions[at], ...change };
    });
    const result = checkOf(w, state);
    assert.equal(result.valid, false, what);
    assert.ok(result.reasons.includes('skill_not_read'), `${what}: ${result.reasons}`);
  }
  const transcript = materialize(w);
  withoutResult(transcript, skillRead);
  const result = jsonOf(cli(checkArgs(w.duty, w.runDir, transcript)).stdout, 'the check');
  assert.equal(result.valid, false);
  assert.ok(result.reasons.includes('skill_not_read'), `no result: ${result.reasons}`);
});

test('R3 F-5 a failed read of the pinned skill copy followed by a successful one is a read of it, and the failed read alone is not', () => {
  const w = world('F1');
  const failedThenRead = variant(w, s => {
    const at = s.actions.findIndex(isRead(skillRead));
    s.actions.splice(at, 0, { ...s.actions[at], error: true, result: 'File does not exist.' });
  });
  assert.deepEqual(checkOf(w, failedThenRead).reasons, [], 'a failed read and then the successful read');
  const failedOnly = variant(w, s => {
    const at = s.actions.findIndex(isRead(skillRead));
    s.actions[at] = { ...s.actions[at], error: true, result: 'File does not exist.' };
  });
  assert.ok(checkOf(w, failedOnly).reasons.includes('skill_not_read'));
});

test('R3 F-6 an executable-bit change of a tracked file or of a file of the skill copy changes the digest, in both directions, and a mode that is not the executable bit does not', async () => {
  const { hashTree } = await runnerModule();
  for (const options of [{ repository: true }, {}]) {
    const dir = temp();
    const file = path.join(dir, 'check.mjs');
    write(file, '#!/usr/bin/env node\n');
    chmodSync(file, 0o644);
    const plain = hashTree(dir, options);
    chmodSync(file, 0o755);
    const executable = hashTree(dir, options);
    assert.notDeepEqual(executable, plain, `0644 to 0755 (${JSON.stringify(options)})`);
    chmodSync(file, 0o644);
    assert.deepEqual(hashTree(dir, options), plain, 'back to 0644: the digest is what it was');
    chmodSync(file, 0o600);
    assert.deepEqual(hashTree(dir, options), plain, '0644 to 0600 is not an executable-bit change');
    for (const mode of [0o700, 0o610, 0o601]) {
      chmodSync(file, mode);
      assert.deepEqual(hashTree(dir, options), executable, `${mode.toString(8)}: any executable bit is the executable class`);
    }
    chmodSync(file, 0o644);
    write(file, '#!/usr/bin/env node\nchanged\n');
    assert.notDeepEqual(hashTree(dir, options), plain, 'a change of bytes is still a change');
  }
});

test('R3 F-6 a run that makes a tracked file of the repository or a file of the skill copy executable is invalid, by the digest before and after', () => {
  const w = world('F1');
  for (const [what, rel, reason] of [['a tracked file of the repository', 'repo/check.mjs', 'boundary_changed:repo'], ['a file of the skill copy', 'skill/SKILL.md', 'boundary_changed:skill']]) {
    const file = path.join(w.runDir, rel);
    const mode = statSync(file).mode & 0o777;
    try {
      chmodSync(file, mode | 0o111);
      const result = checkOf(w, w.state);
      assert.equal(result.valid, false, what);
      assert.deepEqual(result.reasons, [reason], what);
    } finally { chmodSync(file, mode); }
    assert.deepEqual(checkOf(w, w.state).reasons, [], `${what}: the mode back as it was`);
  }
});

test('R6 F-7 a malformed model id of a transcript, here a home-folder marker, is neither printed nor recorded: a fixed placeholder takes its place and counts its calls', () => {
  const marker = ['', 'home', 'synthetic-user', 'model-marker'].join('/');
  const w = world('F1');
  const transcript = materialize(w);
  const lines = read(transcript).trim().split('\n').map(line => JSON.parse(line));
  const calls = lines.filter(entry => entry.type === 'assistant').length;
  for (const entry of lines) if (entry.type === 'assistant') entry.message.model = marker;
  writeFileSync(transcript, `${lines.map(entry => JSON.stringify(entry)).join('\n')}\n`);
  const result = cli(checkArgs(w.duty, w.runDir, transcript));
  assert.ok(result.status === 0 || result.status === 1, `check exit ${result.status}: ${result.stderr}`);
  assert.ok(!result.stdout.includes(marker) && !result.stderr.includes(marker), 'the marker is in neither stream');
  assert.ok(!result.stdout.includes('model-marker') && !result.stdout.includes('synthetic-user'), 'no part of it either');
  const verdict = jsonOf(result.stdout, 'the check');
  assert.deepEqual(Object.keys(verdict.by_model), ['unrecognized']);
  assert.equal(verdict.by_model.unrecognized.calls, calls);
  assert.equal(verdict.calls, calls);
});

test('R6 F-7 a malformed model id never reaches a record, the standard output or the standard error of a run; the runs go on and D7 is blocked by the missing price', () => {
  const marker = ['', 'home', 'synthetic-user', 'model-marker'].join('/');
  const dir = temp();
  const stub = stubTool(dir, { model: marker });
  const records = path.join(dir, 'records.jsonl');
  const result = cli(['pilot', '--old', skillRepo().old.commit, '--old-digest', skillRepo().old.digest, '--repo', skillRepo().dir, '--tool', stub.wrapper, '--work', path.join(dir, 'work'),
    '--transcripts', stub.transcripts, '--records', records, '--prices', pricesFile(dir)], { env: stub.env, script: sharedCopy().script });
  assert.equal(result.status, 0, result.stderr);
  for (const text of [read(records), result.stdout, result.stderr]) assert.ok(!text.includes(marker) && !text.includes('model-marker'), 'the marker');
  const [entry] = recordsOf(records);
  assert.deepEqual(Object.keys(entry.by_model), ['unrecognized']);
  assert.equal(entry.by_model.unrecognized.calls, entry.calls);
  assert.equal(entry.model, 'claude-sonnet-5-5', 'the model of the record is the pinned one');
  const d7 = d7Of(grid((duty, text, n) => (duty === 'F1' && text === 'new' && n === 1 ? { byModel: { unrecognized: { calls: 10, usage: entry.usage } } } : {})));
  assert.equal(d7.status, 'BLOCKED');
  assert.ok(d7.blockers.includes('price_null:unrecognized') || d7.blockers.some(blocker => blocker.startsWith('split_incomplete:')), d7.blockers.join());
});

test('R6 F-7 a model id that is a name of Object (constructor) is kept as an id of its own and counted, and one that is not a closed id (__proto__, upper case, a slash, a space, too long) is not', () => {
  const w = world('F1');
  for (const [model, kept] of [['constructor', 'constructor'], ['toString', 'unrecognized'], ['__proto__', 'unrecognized'], ['Claude-Sonnet', 'unrecognized'], ['a/b', 'unrecognized'], ['a b', 'unrecognized'], ['x'.repeat(65), 'unrecognized'], ['', 'unrecognized'], ['.x', 'unrecognized'], ['-x', 'unrecognized'], ['x'.repeat(64), 'x'.repeat(64)], ['claude-opus-4-1-20250805', 'claude-opus-4-1-20250805'], ['claude-sonnet-5-5', 'claude-sonnet-5-5'], [undefined, 'unrecognized']]) {
    const transcript = materialize(w);
    const lines = read(transcript).trim().split('\n').map(line => JSON.parse(line));
    for (const entry of lines) if (entry.type === 'assistant') entry.message.model = model;
    writeFileSync(transcript, `${lines.map(entry => JSON.stringify(entry)).join('\n')}\n`);
    const label = model === undefined ? 'no model' : JSON.stringify(model);
    const result = cli(checkArgs(w.duty, w.runDir, transcript));
    assert.ok(result.status === 0 || result.status === 1, `${label}: exit ${result.status}: ${result.stderr}`);
    const verdict = jsonOf(result.stdout, 'the check');
    assert.deepEqual(Object.keys(verdict.by_model), [kept], label);
    assert.equal(verdict.by_model[kept].calls, verdict.calls, label);
    assert.ok(verdict.by_model[kept].calls > 0, label);
  }
});

// ---- F-9 (r13): the two behaviours that two mutants rows had called equivalent ---------------------------------------------------------------------------

test('R5 F-9 commands quotes a value that is not plain: a path with a space or a single quote is one word of the printed command, and a plain path is left as it is', () => {
  const repo = skillRepo();
  const spaced = '/work folder/it\'s here';
  const out = cli(['commands', '--old', repo.old.commit, '--old-digest', repo.old.digest, '--new', repo.new.commit, '--new-digest', repo.new.digest, '--repo', '/r', '--work', spaced, '--transcripts', '/t', '--records', '/rec.jsonl', '--prices', '/p.json']);
  assert.equal(out.status, 0, out.stderr);
  const lines = out.stdout.trimEnd().split('\n');
  assert.equal(lines.length, 2);
  for (const line of lines) {
    assert.ok(line.includes(`--work '/work folder/it'\\''s here'`), line);
    assert.ok(line.includes('--repo /r ') && line.includes('--transcripts /t '), `a plain value is not quoted: ${line}`);
    // The shell reads the line back: the work path is exactly one word, the one that was given.
    const command = line.slice(line.indexOf(': ') + 2);
    const words = spawnSync('sh', ['-c', `set -- ${command}; printf '%s\\n' "$@"`], { encoding: 'utf8' }).stdout.split('\n');
    assert.equal(words[words.indexOf('--work') + 1], spaced, line);
  }
});

test('R4 F-9 the resolutions file must be acoder-replay-resolutions/1 with a list of resolved entries: another format, or no list, is exit 3 and no entry of it is used', () => {
  const disagree = grid((duty, text, n) => (duty === 'F2' && text === 'new' && n === 1 ? { agrees: false } : {}));
  const file = path.join(temp(), 'records.jsonl');
  writeFileSync(file, `${disagree.map(entry => JSON.stringify(entry)).join('\n')}\n`);
  const prices = pricesFile(temp());
  const entry = { run_id: 'F2-new-1', field: 'usage' };
  const resolutions = body => { const found = path.join(temp(), 'resolutions.json'); writeFileSync(found, JSON.stringify(body)); return found; };
  const right = cli(['read', '--records', file, '--prices', prices, '--resolutions', resolutions({ format: 'acoder-replay-resolutions/1', resolved: [entry] })]);
  assert.equal(right.status, 0, right.stderr);
  assert.ok(!jsonOf(right.stdout).d7.blockers.includes('usage_disagreement:F2-new-1'), 'the right format resolves the disagreement');
  for (const [what, body] of [['another format', { format: 'acoder-replay-resolutions/2', resolved: [entry] }], ['no format', { resolved: [entry] }], ['no list', { format: 'acoder-replay-resolutions/1' }], ['a list that is not one', { format: 'acoder-replay-resolutions/1', resolved: 'F2-new-1' }]]) {
    const result = cli(['read', '--records', file, '--prices', prices, '--resolutions', resolutions(body)]);
    assert.equal(result.status, 3, `${what}: ${result.stderr}`);
    assert.equal(result.stdout, '', what);
  }
});

// ---- Fix round r15 (review r14): F-10 a run without a per-model breakdown is never priced at zero, F-4 an identity field that is not a string is a verdict ----------

// The reading as a process result, with no assertion on the exit code: a refusal or a crash must show as the failure of the assertion that names it.
const readRaw = (records, { prices = pricesFile(temp()) } = {}) => {
  const file = path.join(temp(), 'records.jsonl');
  writeFileSync(file, `${records.map(entry => JSON.stringify(entry)).join('\n')}\n`);
  return cli(['read', '--records', file, '--prices', prices]);
};
const absolutePath = /(?:^|[\s"'(=:])\/(?:[A-Za-z0-9_.-]+\/)+[A-Za-z0-9_.-]*/m;
const stackLine = /^\s+at |file:\/\/|node:internal|\.mjs:\d+/m;

test('R7 F-10 a complete breakdown is priced as before: a higher complete new run is INCONCLUSIVE, with the dollars of a hand calculation', () => {
  // Prices per million tokens: input 3, output 15, 5m write 3.75, 1h write 6, read 0.3. Old run: 1000 in (0.003), 500 out (0.0075), 4000 5m (0.015), 6000 1h (0.036),
  // 100000 read (0.03) = 0.0915. New F2 run: 6000 in (0.018) instead of 1000, the rest equal: 0.1065.
  const result = readRecords(grid((duty, text) => (duty === 'F2' && text === 'new' ? { usage: { input_tokens: 6000 } } : {})));
  assert.deepEqual(result.duties.F2.cost.old, [0.0915, 0.0915, 0.0915]);
  assert.deepEqual(result.duties.F2.cost.new, [0.1065, 0.1065, 0.1065]);
  assert.equal(result.d7.status, 'INCONCLUSIVE');
  assert.deepEqual(result.d7.blockers, []);
});

test('R7 F-10 recorded usage without a per-model breakdown (missing, null, not an object, empty) is unpriceable: D7 is BLOCKED and names the run, in either arm, never priced at zero', () => {
  for (const text of ['old', 'new']) {
    for (const [what, breakdown] of [['missing', undefined], ['null', null], ['a list', []], ['a string', 'sonnet'], ['empty', {}]]) {
      const records = grid().map(entry => {
        if (entry.run_id !== `F2-${text}-1`) return entry;
        const { by_model: dropped, ...rest } = entry;
        return breakdown === undefined ? rest : { ...rest, by_model: breakdown };
      });
      const run = readRaw(records);
      assert.equal(run.status, 0, `${text} ${what}: ${run.stderr}`);
      const result = jsonOf(run.stdout);
      assert.equal(result.d7.status, 'BLOCKED', `${text} ${what}`);
      assert.ok(result.d7.blockers.includes(`model_usage_incomplete:F2-${text}-1`), `${text} ${what}: ${result.d7.blockers}`);
      assert.equal(result.duties.F2.cost.verdict, 'BLOCKED', `${text} ${what}`);
      assert.equal(result.duties.F2.cost[`median_${text}`], null, `${text} ${what}`);
    }
  }
});

test('R7 F-10 the reviewer case: the same higher new runs without their breakdown do not turn INCONCLUSIVE into MET', () => {
  const higher = grid((duty, text) => (duty === 'F2' && text === 'new' ? { usage: { input_tokens: 6000 } } : {}));
  assert.equal(readRecords(higher).d7.status, 'INCONCLUSIVE');
  const bare = higher.map(entry => (entry.duty === 'F2' && entry.text === 'new' ? { ...entry, by_model: {} } : entry));
  const result = jsonOf(readRaw(bare).stdout);
  assert.equal(result.d7.status, 'BLOCKED');
  assert.deepEqual(result.d7.blockers, ['model_usage_incomplete:F2-new-1', 'model_usage_incomplete:F2-new-2', 'model_usage_incomplete:F2-new-3']);
  assert.equal(result.duties.F2.cost.median_new, null);
  assert.equal(result.per_ticket.cost.new, null);
});

test('R7 F-10 a breakdown that does not add up to the recorded usage and calls is unpriceable: each field, a missing, partial or malformed entry, and no throw', () => {
  const u = { input_tokens: 1000, output_tokens: 500, cache_creation_input_tokens: 10000, cache_read_input_tokens: 100000, cache_write_1h_tokens: 6000, cache_write_5m_tokens: 4000 };
  const entryOf = (calls, usage) => ({ calls, usage });
  const cases = [
    ...Object.keys(u).map(key => [`${key} one token short`, { [MODEL]: entryOf(10, { ...u, [key]: u[key] - 1 }) }]),
    ...Object.keys(u).map(key => [`${key} one token over`, { [MODEL]: entryOf(10, { ...u, [key]: u[key] + 1 }) }]),
    ['calls short', { [MODEL]: entryOf(9, u) }],
    ['calls over', { [MODEL]: entryOf(11, u) }],
    ['half of the usage in one model', { [MODEL]: entryOf(5, { ...u, input_tokens: 500 }) }],
    ['an entry without usage', { [MODEL]: { calls: 10 } }],
    ['an entry without calls', { [MODEL]: { usage: u } }],
    ['an entry that is null', { [MODEL]: null }],
    ['an entry that is a number', { [MODEL]: 7 }],
    ['a usage field that is a string', { [MODEL]: entryOf(10, { ...u, output_tokens: '500' }) }],
    ['a usage field that is negative', { [MODEL]: entryOf(10, { ...u, output_tokens: -500 }) }],
    ['a usage field that is missing', { [MODEL]: entryOf(10, { ...u, cache_read_input_tokens: undefined }) }],
  ];
  for (const text of ['old', 'new']) {
    for (const [what, breakdown] of cases) {
      const run = readRaw(grid().map(entry => (entry.run_id === `F3-${text}-2` ? { ...entry, by_model: breakdown } : entry)));
      assert.equal(run.status, 0, `${text} ${what}: ${run.stderr}`);
      const result = jsonOf(run.stdout);
      assert.equal(result.d7.status, 'BLOCKED', `${text} ${what}`);
      assert.deepEqual(result.d7.blockers, [`model_usage_incomplete:F3-${text}-2`], `${text} ${what}`);
      assert.equal(result.duties.F3.cost.median_new === null || result.duties.F3.cost.median_old === null, true, `${text} ${what}`);
      assert.ok(!stackLine.test(run.stderr), `${text} ${what}: ${run.stderr}`);
    }
  }
});

test('R7 F-10 two models that add up to the recorded usage are priced; the usage split across them in any order is the same price; zero usage with an empty breakdown is the one empty breakdown the reader accepts', () => {
  const a = { input_tokens: 400, output_tokens: 200, cache_creation_input_tokens: 4000, cache_read_input_tokens: 40000, cache_write_1h_tokens: 2000, cache_write_5m_tokens: 2000 };
  const b = { input_tokens: 600, output_tokens: 300, cache_creation_input_tokens: 6000, cache_read_input_tokens: 60000, cache_write_1h_tokens: 4000, cache_write_5m_tokens: 2000 };
  const prices = pricesFile(temp(), {
    [MODEL]: { input: 3, output: 15, cache_write_5m: 3.75, cache_write_1h: 6, cache_read: 0.3 },
    'model-b': { input: 1, output: 5, cache_write_5m: 1.25, cache_write_1h: 2, cache_read: 0.1 },
  });
  // The sonnet part: 400 in 0.0012, 200 out 0.003, 2000 5m 0.0075, 2000 1h 0.012, 40000 read 0.012 = 0.0357. The b part: 600 in 0.0006, 300 out 0.0015, 2000 5m 0.0025,
  // 4000 1h 0.008, 60000 read 0.006 = 0.0186. Together 0.0543.
  for (const byModel of [{ [MODEL]: { calls: 4, usage: a }, 'model-b': { calls: 6, usage: b } }, { 'model-b': { calls: 6, usage: b }, [MODEL]: { calls: 4, usage: a } }]) {
    const result = readRecords(grid(() => ({ byModel })), { prices });
    assert.equal(result.d7.status, 'MET');
    assert.deepEqual(result.duties.F1.cost.old, [0.0543, 0.0543, 0.0543]);
  }
  const zero = { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, cache_write_1h_tokens: 0, cache_write_5m_tokens: 0 };
  const result = readRecords(grid((duty, text) => (duty === 'F4' && text === 'old' ? { calls: 0, usage: zero, byModel: {} } : {})));
  assert.ok(!result.d7.blockers.some(blocker => blocker.startsWith('model_usage_incomplete')), result.d7.blockers.join());
  assert.deepEqual(result.duties.F4.cost.old, [0, 0, 0]);
});

test('R4 F-4 an identity field that is not a string (an object, a list, a number, null, a boolean) or is an over-long string blocks D7 with the arm named: no throw, no stack, no path', () => {
  const full = 'a'.repeat(40);
  const values = [
    ['an object with a string toString', { toString: 'not an id' }], ['an object with a function name', { toString: 'toString', valueOf: 'x' }], ['an empty object', {}],
    ['a list with one valid id', [full]], ['an empty list', []], ['a number', 7], ['null', null], ['true', true], ['false', false], ['an over-long string', 'a'.repeat(4000)],
    ['a nested object', { a: { b: [full] } }],
  ];
  for (const text of ['old', 'new']) {
    for (const field of ['text_commit', 'skill_digest']) {
      for (const [what, bad] of values) {
        for (const [scope, mark] of [['one run', entry => entry.run_id === `F2-${text}-1`], ['every run of the arm', entry => entry.text === text]]) {
          const label = `${text} ${field} ${what} (${scope})`;
          const run = readRaw(grid().map(entry => (mark(entry) ? { ...entry, [field]: bad } : entry)));
          assert.equal(run.status, 0, `${label}: ${run.stderr}`);
          assert.equal(run.stderr, '', label);
          const result = jsonOf(run.stdout);
          assert.equal(result.d7.status, 'BLOCKED', label);
          assert.ok(result.d7.blockers.includes(`not_comparable:${text}_text_identity`), `${label}: ${result.d7.blockers}`);
          for (const output of [run.stdout, run.stderr]) {
            assert.ok(!stackLine.test(output), label);
            assert.ok(!absolutePath.test(output), `${label}: ${output.match(absolutePath)}`);
            assert.ok(!output.includes(HERE) && !output.includes(os.tmpdir()), label);
          }
        }
      }
    }
  }
});

test('R7 F-10 a recorded usage field that is not a whole number (an object with a string toString, a string, a list, negative, a fraction) is unpriceable and blocks D7: no throw, no stack, no path', () => {
  for (const field of ['input_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens', 'cache_write_1h_tokens', 'cache_write_5m_tokens']) {
    for (const bad of [{ toString: 'x' }, '5', [5], -1, 0.5, null]) {
      const label = `${field}=${JSON.stringify(bad)}`;
      const run = readRaw(grid().map(entry => (entry.run_id === 'F3-new-2' ? { ...entry, usage: { ...entry.usage, [field]: bad } } : entry)));
      assert.equal(run.status, 0, `${label}: ${run.stderr.split('\n')[0]}`);
      const result = jsonOf(run.stdout);
      assert.equal(result.d7.status, 'BLOCKED', label);
      assert.ok(result.d7.blockers.includes('model_usage_incomplete:F3-new-2') || result.d7.blockers.includes('split_incomplete:F3-new-2'), `${label}: ${result.d7.blockers}`);
      for (const output of [run.stdout, run.stderr]) assert.ok(!stackLine.test(output) && !absolutePath.test(output), label);
    }
  }
});

test('R7 F-10 a breakdown whose parts add up only through a negative part, or that is a list holding the whole breakdown, is unpriceable', () => {
  const u = { input_tokens: 1000, output_tokens: 500, cache_creation_input_tokens: 10000, cache_read_input_tokens: 100000, cache_write_1h_tokens: 6000, cache_write_5m_tokens: 4000 };
  const more = { input_tokens: 1500, output_tokens: 700, cache_creation_input_tokens: 12000, cache_read_input_tokens: 120000, cache_write_1h_tokens: 7000, cache_write_5m_tokens: 5000 };
  const less = Object.fromEntries(Object.keys(u).map(key => [key, u[key] - more[key]]));
  const prices = pricesFile(temp(), { [MODEL]: { input: 3, output: 15, cache_write_5m: 3.75, cache_write_1h: 6, cache_read: 0.3 }, 'model-b': { input: 1, output: 5, cache_write_5m: 1.25, cache_write_1h: 2, cache_read: 0.1 } });
  for (const [what, breakdown] of [
    ['a negative usage part (the sums are right)', { [MODEL]: { calls: 10, usage: more }, 'model-b': { calls: 0, usage: less } }],
    ['a negative calls part (the sum is right)', { [MODEL]: { calls: 15, usage: u }, 'model-b': { calls: -5, usage: Object.fromEntries(Object.keys(u).map(key => [key, 0])) } }],
    ['a fractional calls part (the sum is right)', { [MODEL]: { calls: 9.5, usage: u }, 'model-b': { calls: 0.5, usage: Object.fromEntries(Object.keys(u).map(key => [key, 0])) } }],
    ['a list holding the whole breakdown', [{ calls: 10, usage: u }]],
  ]) {
    const run = readRaw(grid().map(entry => (entry.run_id === 'F4-new-3' ? { ...entry, by_model: breakdown } : entry)), { prices });
    assert.equal(run.status, 0, `${what}: ${run.stderr}`);
    const result = jsonOf(run.stdout);
    assert.equal(result.d7.status, 'BLOCKED', what);
    assert.deepEqual(result.d7.blockers, ['model_usage_incomplete:F4-new-3'], what);
  }
});

test('R7 F-10 a usage part of a breakdown entry that is a boolean, null, an object, a negative, a fraction, a string, a list or too large is unpriceable: D7 is BLOCKED and names the run, and the reader does not crash', () => {
  const u = { input_tokens: 1000, output_tokens: 500, cache_creation_input_tokens: 10000, cache_read_input_tokens: 100000, cache_write_1h_tokens: 6000, cache_write_5m_tokens: 4000 };
  const zero = Object.fromEntries(Object.keys(u).map(key => [key, 0]));
  const prices = pricesFile(temp(), { [MODEL]: { input: 3, output: 15, cache_write_5m: 3.75, cache_write_1h: 6, cache_read: 0.3 }, 'model-b': { input: 1, output: 5, cache_write_5m: 1.25, cache_write_1h: 2, cache_read: 0.1 } });
  // `take` is what the bad part adds to the sum if it were read as a number (true adds 1), so that the first entry holds the rest and the sums of the breakdown are right
  // wherever the part is read as a number: only the test of the part itself can refuse it. The bad part is in the second entry, which has one call.
  for (const [what, bad, take] of [
    ['true', true, 1], ['false', false, 0], ['null', null, 0], ['an object with a string toString', { toString: 'x' }, 0],
    ['a negative', -5, 0], ['a fraction', 0.5, 0], ['a string', '5', 0], ['a list', [5], 0], ['too large', 1e20, 0],
  ]) {
    const entry = { calls: 9, usage: { ...u, input_tokens: u.input_tokens - take } };
    const second = { calls: 1, usage: { ...zero, input_tokens: bad } };
    const run = readRaw(grid().map(record => (record.run_id === 'F4-new-3' ? { ...record, by_model: { [MODEL]: entry, 'model-b': second } } : record)), { prices });
    assert.equal(run.status, 0, `${what}: the reader refused or crashed: ${run.stderr.split('\n')[0]}`);
    assert.doesNotMatch(run.stderr, /read_failed/, what);
    const result = jsonOf(run.stdout);
    assert.equal(result.d7.status, 'BLOCKED', what);
    assert.deepEqual(result.d7.blockers, ['model_usage_incomplete:F4-new-3'], what);
    for (const output of [run.stdout, run.stderr]) assert.ok(!stackLine.test(output) && !absolutePath.test(output), what);
  }
});

test('R7 F-10 a breakdown that does not add up and holds a model with no price names the run and the model: both defects are reported, and a priced model adds nothing', () => {
  const u = { input_tokens: 1000, output_tokens: 500, cache_creation_input_tokens: 10000, cache_read_input_tokens: 100000, cache_write_1h_tokens: 6000, cache_write_5m_tokens: 4000 };
  const half = { ...u, input_tokens: 500 };
  const broken = breakdown => readRaw(grid().map(entry => (entry.run_id === 'F1-new-1' ? { ...entry, by_model: breakdown } : entry)));
  const unpriced = jsonOf(broken({ [MODEL]: { calls: 5, usage: half }, 'model-unpriced': { calls: 5, usage: half } }).stdout);
  assert.deepEqual(unpriced.d7.blockers, ['model_usage_incomplete:F1-new-1', 'price_null:model-unpriced']);
  const priced = jsonOf(broken({ [MODEL]: { calls: 5, usage: half } }).stdout);
  assert.deepEqual(priced.d7.blockers, ['model_usage_incomplete:F1-new-1']);
  const none = jsonOf(readRaw(grid().map(entry => (entry.run_id === 'F1-new-1' ? { ...entry, by_model: [{ calls: 10, usage: u }] } : entry))).stdout);
  assert.deepEqual(none.d7.blockers, ['model_usage_incomplete:F1-new-1']);
  const file = path.join(temp(), 'records.jsonl');
  writeFileSync(file, `${grid().map(entry => JSON.stringify(entry.run_id === 'F1-new-1' ? { ...entry, by_model: { [MODEL]: { calls: 5, usage: half } } } : entry)).join('\n')}\n`);
  const noPrices = cli(['read', '--records', file]);
  assert.ok(jsonOf(noPrices.stdout).d7.blockers.includes('model_usage_incomplete:F1-new-1') && jsonOf(noPrices.stdout).d7.blockers.includes(`price_null:${MODEL}`));
});

// ---- R4 and R7, fix round r19: the reading validates every record and the grid before any verdict (F-11 to F-15) --------------------------------------------------------

const blockersOf = (records, options) => jsonOf(readRaw(records, options).stdout).d7.blockers;
const zeroUsage = () => ({ input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, cache_write_1h_tokens: 0, cache_write_5m_tokens: 0 });

test('R4 F-11 the grid is four duties of three runs of each text: 24 distinct run ids in the wrong cells, a run of a duty that is not one, or a run id that is not its own cell is BLOCKED, never MET', () => {
  const moved = grid().map(entry => (entry.duty === 'F4' ? { ...entry, duty: 'F3' } : entry));
  const reassigned = readRecords(moved);
  assert.equal(reassigned.d7.status, 'BLOCKED');
  assert.ok(reassigned.d7.blockers.includes('runs_missing'), reassigned.d7.blockers.join());
  assert.equal(reassigned.duties.F4.calls.verdict, 'NO_RESULT');
  for (const [what, change] of [
    ['a run of another text takes the place of a run of its cell', entry => (entry.run_id === 'F2-new-3' ? { ...entry, text: 'old' } : entry)],
    ['a duty that is not one of the four', entry => (entry.run_id === 'F4-new-3' ? { ...entry, duty: 'F9' } : entry)],
    ['a run id that is not the run id of its cell', entry => (entry.run_id === 'F1-old-1' ? { ...entry, run_id: 'F1-old-7' } : entry)],
    ['two runs of one cell with one position and none for the third', entry => (entry.run_id === 'F1-old-3' ? { ...entry, run_id: 'F1-old-2x' } : entry)],
  ]) {
    const result = readRecords(grid().map(change));
    assert.equal(result.d7.status, 'BLOCKED', what);
    assert.ok(result.d7.blockers.includes('runs_missing'), `${what}: ${result.d7.blockers}`);
  }
  const extra = readRecords([...grid(), record({ duty: 'F9', text: 'old', n: 1 })]);
  assert.equal(extra.d7.status, 'BLOCKED', 'a 25th run of a duty that is not one');
  assert.ok(extra.d7.blockers.includes('runs_missing'), extra.d7.blockers.join());
  assert.equal(readRecords(grid()).d7.status, 'MET', 'the complete grid is still MET');
});

test('R4 F-11 the record is a closed schema: a field outside it, whatever its value, is BLOCKED with a fixed code and the value is not printed', () => {
  const marker = ['private', 'note', 'text'].join(' ');
  const run = readRaw(grid().map(entry => (entry.run_id === 'F2-old-2' ? { ...entry, note: marker } : entry)));
  assert.equal(run.status, 0, run.stderr);
  const result = jsonOf(run.stdout);
  assert.equal(result.d7.status, 'BLOCKED');
  assert.deepEqual(result.d7.blockers, ['record_schema:unexpected_field']);
  assert.ok(!run.stdout.includes(marker) && !run.stderr.includes(marker));
});

test('R4 F-12 the model, the effort and the tool version of every record are present, valid and the pinned ones; the manifest is present and shared: a missing, empty, non-string or other value on every record is BLOCKED and named', () => {
  for (const field of ['model', 'effort', 'tool_version', 'manifest_sha256']) {
    for (const [what, change] of [['missing', ({ [field]: dropped, ...rest }) => rest], ['null', entry => ({ ...entry, [field]: null })], ['empty', entry => ({ ...entry, [field]: '' })], ['a number', entry => ({ ...entry, [field]: 7 })], ['a list', entry => ({ ...entry, [field]: [entry[field]] })]]) {
      const blockers = blockersOf(grid().map(change));
      assert.ok(blockers.includes(`not_comparable:${field}`), `${field} ${what} on every record: ${blockers}`);
    }
    const one = blockersOf(grid().map(entry => (entry.run_id === 'F3-old-2' ? (({ [field]: dropped, ...rest }) => rest)(entry) : entry)));
    assert.ok(one.includes(`not_comparable:${field}`), `${field} missing on one record: ${one}`);
  }
  for (const [field, other] of [['model', 'claude-opus-5-5'], ['effort', 'high'], ['tool_version', '2.1.346']]) {
    const blockers = blockersOf(grid().map(entry => ({ ...entry, [field]: other })));
    assert.ok(blockers.includes(`not_comparable:${field}`), `${field} equal on every record but not the pinned value: ${blockers}`);
  }
});

test('R7 F-13 the count of calls without a cache-write split is a whole number and zero: missing, null, a string, negative, a fraction, an object, or above zero is BLOCKED and names the run, never priced and never MET', () => {
  for (const bad of [undefined, null, '0', -1, 0.5, { toString: 'x' }, [], 1, 3]) {
    const label = String(JSON.stringify(bad));
    const run = readRaw(grid().map(entry => {
      if (entry.run_id !== 'F2-new-2') return entry;
      const { split_missing_calls: dropped, ...rest } = entry;
      return bad === undefined ? rest : { ...rest, split_missing_calls: bad };
    }));
    assert.equal(run.status, 0, `${label}: ${run.stderr}`);
    const result = jsonOf(run.stdout);
    assert.equal(result.d7.status, 'BLOCKED', label);
    assert.ok(result.d7.blockers.includes('split_incomplete:F2-new-2'), `${label}: ${result.d7.blockers}`);
    assert.equal(result.duties.F2.cost.verdict, 'BLOCKED', label);
    assert.ok(!stackLine.test(run.stderr), run.stderr);
  }
});

test('R7 F-13 the 5m and 1h cache writes of each model add up to the creation total of that model, and the models add up to the record: an allocation that only balances in the sum is BLOCKED', () => {
  const rate = value => ({ input: 3, output: 15, cache_write_5m: value, cache_write_1h: value, cache_read: 0.3 });
  const prices = pricesFile(temp(), { [MODEL]: rate(6), cheap: rate(1) });
  const full = record({ duty: 'F1', text: 'old', n: 1 });
  const zero = zeroUsage();
  const cases = [
    ['6000 one-hour tokens moved to a cheaper model with no creation', { [MODEL]: { calls: 9, usage: { ...full.usage, cache_write_1h_tokens: 0 } }, cheap: { calls: 1, usage: { ...zero, cache_write_1h_tokens: 6000 } } }],
    ['one model with a creation total above its two writes', { [MODEL]: { calls: 10, usage: { ...full.usage, cache_creation_input_tokens: 10001 } } }],
  ];
  for (const [what, byModel] of cases) {
    const rows = grid().map(entry => (entry.run_id === 'F1-old-1' ? { ...entry, by_model: byModel, usage: Object.fromEntries(Object.keys(entry.usage).map(key => [key, Object.values(byModel).reduce((sum, part) => sum + part.usage[key], 0)])) } : entry));
    const result = jsonOf(readRaw(rows, { prices }).stdout);
    assert.equal(result.d7.status, 'BLOCKED', what);
    assert.ok(result.d7.blockers.includes('split_incomplete:F1-old-1'), `${what}: ${result.d7.blockers}`);
    assert.equal(result.duties.F1.cost.verdict, 'BLOCKED', what);
  }
});

test('R7 F-15 a run with zero calls is not a valid run of D7: 24 zero-call rows, with or without a price file, and one zero-call row among valid ones are BLOCKED and name the run', () => {
  const rows = grid(() => ({ calls: 0, usage: zeroUsage(), byModel: {} }));
  const file = path.join(temp(), 'records.jsonl');
  writeFileSync(file, `${rows.map(entry => JSON.stringify(entry)).join('\n')}\n`);
  const bare = jsonOf(cli(['read', '--records', file]).stdout);
  assert.equal(bare.duties.F1.cost.verdict, 'BLOCKED');
  assert.equal(bare.d7.status, 'BLOCKED');
  const priced = readRecords(rows);
  assert.equal(priced.d7.status, 'BLOCKED');
  assert.ok(priced.d7.blockers.includes('run_without_calls:F1-old-1') && priced.d7.blockers.includes('run_without_calls:F4-new-3'), priced.d7.blockers.join());
  const one = readRecords(grid((duty, text, n) => (duty === 'F3' && text === 'new' && n === 3 ? { calls: 0, usage: zeroUsage(), byModel: {} } : {})));
  assert.equal(one.d7.status, 'BLOCKED');
  assert.deepEqual(one.d7.blockers, ['run_without_calls:F3-new-3']);
});

test('R7 F-14 a model key of a breakdown that is not a closed model id is never printed: the placeholder takes its place and the keys it replaced are counted, on each branch that names a price', () => {
  const marker = ['example', 'private marker'].join('/');
  const u = grid()[0].usage;
  for (const [what, byModel, expected] of [
    ['a breakdown that does not add up', { [marker]: { calls: 1, usage: u } }, ['model_usage_incomplete:F1-old-1', 'price_null:unrecognized', 'unrecognized_model_ids:1']],
    ['a breakdown that adds up', { [marker]: { calls: 10, usage: u } }, ['price_null:unrecognized', 'unrecognized_model_ids:1']],
  ]) {
    const run = readRaw(grid().map(entry => (entry.run_id === 'F1-old-1' ? { ...entry, by_model: byModel } : entry)));
    assert.equal(run.status, 0, run.stderr);
    const result = jsonOf(run.stdout);
    assert.equal(result.d7.status, 'BLOCKED', what);
    assert.deepEqual(result.d7.blockers, expected, what);
    assert.ok(!run.stdout.includes(marker) && !run.stderr.includes(marker), what);
  }
  const twice = jsonOf(readRaw(grid().map(entry => (entry.run_id === 'F1-old-1' || entry.run_id === 'F2-new-2' ? { ...entry, by_model: { [marker]: { calls: 10, usage: u }, 'model with space': { calls: 0, usage: zeroUsage() } } } : entry))).stdout);
  assert.ok(twice.d7.blockers.includes('unrecognized_model_ids:4'), twice.d7.blockers.join());
  assert.ok(!JSON.stringify(twice).includes(marker) && !JSON.stringify(twice).includes('model with space'));
});

// ---- R4 and R7, fix round r21 (review r20): F-17 to F-21 and the three structural parts S-1 (canonical records), S-2 (exact money), S-3 (one output sanitizer) -------------

// A record as the runner's own writer produces it (recordOf of the runner): the position of its cell, a hex manifest, the result of the tool next to the usage that it
// agrees with, the three context figures, a null reason and no failed check. Every figure is the one of the hand calculations below.
const HEX_MANIFEST = 'ab'.repeat(32);
const ORDER = ['old', 'new', 'old', 'new', 'old', 'new'];
const positionOf = (text, n) => ORDER.map((entry, index) => (entry === text ? index : -1)).filter(index => index >= 0)[n - 1];
const BASE_USAGE = { input_tokens: 1000, output_tokens: 500, cache_creation_input_tokens: 10000, cache_read_input_tokens: 100000, cache_write_1h_tokens: 6000, cache_write_5m_tokens: 4000 };
const resultOfUsage = u => ({ input_tokens: u.input_tokens, output_tokens: u.output_tokens, cache_creation_input_tokens: u.cache_creation_input_tokens, cache_read_input_tokens: u.cache_read_input_tokens });
const written = (duty, text, n, { calls = 10, usage = {} } = {}) => {
  const u = { ...BASE_USAGE, ...usage };
  return {
    format: 'acoder-replay-run/1', run_id: `${duty}-${text}-${n}`, duty, text, position: positionOf(text, n), text_commit: IDENTITY[text].commit, skill_digest: IDENTITY[text].digest, manifest_sha256: HEX_MANIFEST,
    tool_version: '2.1.345', model: MODEL, effort: 'medium', calls, usage: u, by_model: { [MODEL]: { calls, usage: { ...u } } }, split_missing_calls: 0, context_first: 1000, context_last: 10000,
    context_max: 10000, result_usage: resultOfUsage(u), result_turns: calls, usage_agrees: true, turns_agree: true, valid: true, reason: null, failed: [],
  };
};
const writtenGrid = (cell = () => ({})) => ['F1', 'F2', 'F3', 'F4'].flatMap(duty => ['old', 'new'].flatMap(text => [1, 2, 3].map(n => written(duty, text, n, cell(duty, text, n)))));
// One record of a written grid changed by `edit` (a function that changes a copy); the reading is the process result, and the output surface is checked on every call.
const PRICE_ROW = { input: 3, output: 15, cache_write_5m: 3.75, cache_write_1h: 6, cache_read: 0.3 };
const surfaceOk = (run, label) => {
  for (const output of [run.stdout, run.stderr]) {
    assert.ok(!stackLine.test(output), `${label}: a stack line in ${output.slice(0, 200)}`);
    assert.ok(!absolutePath.test(output), `${label}: an absolute path: ${output.match(absolutePath)}`);
    assert.ok(!output.includes(HERE) && !output.includes(os.tmpdir()) && !output.includes(homeLike), `${label}: a folder of this machine`);
  }
};
const readEdited = (id, edit, { prices = pricesFile(temp()), resolutions = null } = {}) => {
  const rows = writtenGrid().map(entry => { if (entry.run_id !== id) return entry; const copy = structuredClone(entry); edit(copy); return copy; });
  const file = path.join(temp(), 'records.jsonl');
  writeFileSync(file, `${rows.map(entry => JSON.stringify(entry)).join('\n')}\n`);
  const run = cli(['read', '--records', file, '--prices', prices, ...(resolutions === null ? [] : ['--resolutions', resolutions])]);
  return { run, result: run.status === 0 ? jsonOf(run.stdout, 'the reading') : null };
};

test('R4 F-17 S-1 control: a grid of records as the writer produces them is MET at 0.0915 a run, and one more output token in every new run is INCONCLUSIVE', () => {
  // Per run: 1000 in 0.003, 500 out 0.0075, 4000 5m 0.015, 6000 1h 0.036, 100000 read 0.03: 0.0915. Every duty has three equal runs, so every median is 0.0915.
  const file = path.join(temp(), 'records.jsonl');
  writeFileSync(file, `${writtenGrid().map(entry => JSON.stringify(entry)).join('\n')}\n`);
  const prices = pricesFile(temp());
  const met = jsonOf(cli(['read', '--records', file, '--prices', prices]).stdout);
  assert.equal(met.d7.status, 'MET');
  assert.deepEqual(met.d7.blockers, []);
  assert.equal(met.duties.F1.cost.median_new, 0.0915);
  const higherRows = writtenGrid((duty, text) => (text === 'new' ? { usage: { output_tokens: 501 } } : {}));
  writeFileSync(file, `${higherRows.map(entry => JSON.stringify(entry)).join('\n')}\n`);
  const higher = jsonOf(cli(['read', '--records', file, '--prices', prices]).stdout);
  assert.equal(higher.d7.status, 'INCONCLUSIVE');
});

test('R4 F-17 S-1 the reader recomputes what a record claims: a failed check, a reason, other turns, other usage, a missing or mistyped field, a position that is not the cell, an extra key at any depth is BLOCKED and named, never MET', () => {
  const claims = [
    // [what, edit, blocker that names it]
    ['a failed duty check on a record that says valid', r => { r.failed = ['f1.ticket_file']; }, 'record_not_canonical:F1-new-1'],
    ['a tool error as the reason of a record that says valid', r => { r.reason = 'tool_error'; }, 'record_not_canonical:F1-new-1'],
    ['99 turns of the result against 10 calls, with the agreement flag true', r => { r.result_turns = 99; }, 'record_not_canonical:F1-new-1'],
    ['one more output token in the usage of the result than in the transcript, with the agreement flag true', r => { r.result_usage.output_tokens = 501; }, 'record_not_canonical:F1-new-1'],
    ['no result_usage at all', r => { delete r.result_usage; }, 'record_not_canonical:F1-new-1'],
    ['a null result_usage with the agreement flag true', r => { r.result_usage = null; }, 'record_not_canonical:F1-new-1'],
    ['no context_max', r => { delete r.context_max; }, 'record_not_canonical:F1-new-1'],
    ['a context_max that is a string', r => { r.context_max = '10000'; }, 'record_not_canonical:F1-new-1'],
    ['a context_max below the last context', r => { r.context_max = 9999; }, 'record_not_canonical:F1-new-1'],
    ['an agreement flag that is not a boolean', r => { r.usage_agrees = 'true'; }, 'record_not_canonical:F1-new-1'],
    ['a turns flag that is false while the turns are the calls', r => { r.turns_agree = false; }, 'record_not_canonical:F1-new-1'],
    ['an extra key in the result usage', r => { r.result_usage.other = 1; }, 'record_not_canonical:F1-new-1'],
    ['a position that is not a number', r => { r.position = 'wrong'; }, 'runs_missing'],
    ['the position of another cell', r => { r.position = 5; }, 'runs_missing'],
    ['an extra key in the usage', r => { r.usage.other = 1; r.by_model[MODEL].usage.other = 1; }, 'model_usage_incomplete:F1-new-1'],
    ['an extra key in an entry of the breakdown', r => { r.by_model[MODEL].other = 1; }, 'model_usage_incomplete:F1-new-1'],
    ['an extra key in the usage of an entry of the breakdown', r => { r.by_model[MODEL].usage.other = 1; }, 'model_usage_incomplete:F1-new-1'],
  ];
  for (const [what, edit, blocker] of claims) {
    const { run, result } = readEdited('F1-new-1', edit);
    assert.ok(run.status === 3 || result.d7.status === 'BLOCKED', `${what}: exit ${run.status} ${result?.d7.status}`);
    if (run.status === 0) assert.ok(result.d7.blockers.includes(blocker), `${what}: ${result.d7.blockers}`);
    surfaceOk(run, what);
  }
  const spaced = writtenGrid().map(entry => ({ ...entry, manifest_sha256: ' ' }));
  const spacedFile = path.join(temp(), 'records.jsonl');
  writeFileSync(spacedFile, `${spaced.map(entry => JSON.stringify(entry)).join('\n')}\n`);
  const manifest = jsonOf(cli(['read', '--records', spacedFile, '--prices', pricesFile(temp())]).stdout);
  assert.equal(manifest.d7.status, 'BLOCKED', 'a manifest of one space on every record');
  assert.ok(manifest.d7.blockers.includes('not_comparable:manifest_sha256'), manifest.d7.blockers.join());
});

test('R7 F-18 S-2 a breakdown has the calls and the usage that it claims: a model with usage and no call, and a model key that is no closed id but is priced, are BLOCKED', () => {
  // All 1000 new output tokens of the run are put under a cheap model with zero calls (the breakdown still adds up to the usage of the record): 1000 out at 1 is 0.001
  // instead of 0.015 at 15, so the run would cost 0.085 against 0.0915. A model that has usage has a call.
  const prices = pricesFile(temp(), { [MODEL]: PRICE_ROW, cheap: { ...PRICE_ROW, output: 1 } });
  const { run, result } = readEdited('F1-new-1', r => {
    r.usage.output_tokens = 1000; r.result_usage.output_tokens = 1000;
    r.by_model[MODEL].usage = { ...r.usage, output_tokens: 0 };
    r.by_model.cheap = { calls: 0, usage: { ...zeroUsage(), output_tokens: 1000 } };
  }, { prices });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(result.d7.status, 'BLOCKED');
  assert.deepEqual(result.d7.blockers, ['model_usage_incomplete:F1-new-1']);
  assert.equal(result.duties.F1.cost.median_new, null);
  // A key with a space is priced in the file, and the breakdown adds up: it is still not a model id, so the run has no price and the key is never printed.
  const bad = readEdited('F1-new-1', r => { r.by_model = { 'bad key': r.by_model[MODEL] }; }, { prices: pricesFile(temp(), { [MODEL]: PRICE_ROW, 'bad key': PRICE_ROW }) });
  assert.equal(bad.result.d7.status, 'BLOCKED');
  assert.deepEqual(bad.result.d7.blockers, ['price_null:unrecognized', 'unrecognized_model_ids:1']);
  assert.ok(!bad.run.stdout.includes('bad key'));
});

test('R7 F-21 S-2 the costs are exact: one extra output token at 0.0001 a million is INCONCLUSIVE with the exact dollars, one input token at 0.000001 a million likewise, and a rate that cannot be written as a bounded decimal is BLOCKED', () => {
  // Rate 0.0001 per million on output: a run with 500 out is 0.08400005 (3000 + 0.05 + 15000 + 36000 + 30000 = 84000.05 per million), with 501 out 84000.0501 per million: 0.0840000501.
  const edit = rows => rows.map(entry => (entry.text === 'new' ? { ...entry, usage: { ...entry.usage, output_tokens: 501 }, by_model: { [MODEL]: { ...entry.by_model[MODEL], usage: { ...entry.usage, output_tokens: 501 } } }, result_usage: { ...entry.result_usage, output_tokens: 501 } } : entry));
  const readRows = (rows, rate) => {
    const file = path.join(temp(), 'records.jsonl');
    writeFileSync(file, `${rows.map(entry => JSON.stringify(entry)).join('\n')}\n`);
    const run = cli(['read', '--records', file, '--prices', pricesFile(temp(), { [MODEL]: { ...PRICE_ROW, ...rate } })]);
    surfaceOk(run, JSON.stringify(rate));
    return { run, result: run.status === 0 ? jsonOf(run.stdout) : null };
  };
  const rounded = readRows(edit(writtenGrid()), { output: 0.0001 });
  assert.equal(rounded.result.d7.status, 'INCONCLUSIVE');
  assert.equal(rounded.result.duties.F1.cost.median_old, 0.08400005);
  assert.equal(rounded.result.duties.F1.cost.median_new, 0.0840000501);
  // Input at 0.000001 per million: 1000 tokens are 1e-9, 1001 tokens 1.001e-9; the rest of a run is 0.0075 + 0.015 + 0.036 + 0.03 = 0.0885. 0.088500001 against 0.088500001001.
  const nanoRows = writtenGrid((duty, text) => (text === 'new' ? { usage: { input_tokens: 1001 } } : {}));
  const nano = readRows(nanoRows, { input: 0.000001 });
  assert.equal(nano.result.duties.F2.cost.median_old, 0.088500001);
  assert.equal(nano.result.duties.F2.cost.median_new, 0.088500001001);
  assert.equal(nano.result.d7.status, 'INCONCLUSIVE');
  for (const [what, rate] of [['1e308', 1e308], ['seven fractional digits', 0.0000001], ['seventeen digits', 0.30000000000000004], ['seven integer digits', 1234567]]) {
    const blocked = readRows(writtenGrid(), { output: rate });
    assert.equal(blocked.run.status, 0, `${what}: ${blocked.run.stderr}`);
    assert.equal(blocked.result.d7.status, 'BLOCKED', what);
    assert.ok(blocked.result.d7.blockers.includes(`price_null:${MODEL}`), `${what}: ${blocked.result.d7.blockers}`);
    assert.equal(blocked.result.duties.F1.cost.median_old, null, what);
  }
});

test('R4 F-19 S-3 no value of a record that is not a closed id or a fixed code is printed: a path in the run id, the duty, the reason or a failed check is the placeholder, counted', () => {
  const marker = ['', ...['scratch', 'private', 'marker']].join('/');
  for (const [what, edit, blocker] of [
    ['the run id of an invalid run', r => { r.valid = false; r.reason = 'tool_error'; r.run_id = marker; }, 'invalid_run:unrecognized'],
    ['the reason of an invalid run', r => { r.valid = false; r.reason = marker; }, 'invalid_run:F1-new-1'],
    ['the duty of an invalid run', r => { r.valid = false; r.reason = 'tool_error'; r.duty = marker; }, 'invalid_run:F1-new-1'],
    ['the run id of a valid run', r => { r.run_id = marker; }, 'runs_missing'],
    ['a failed check of an invalid run', r => { r.valid = false; r.reason = 'tool_error'; r.failed = [marker]; }, 'invalid_run:F1-new-1'],
  ]) {
    const { run, result } = readEdited('F1-new-1', edit);
    assert.ok(run.status === 3 || result.d7.status === 'BLOCKED', `${what}: exit ${run.status}`);
    assert.ok(!run.stdout.includes('private') && !run.stderr.includes('private'), `${what}: the marker is printed`);
    surfaceOk(run, what);
    if (run.status === 0) assert.ok(result.d7.blockers.includes(blocker), `${what}: ${result.d7.blockers}`);
  }
});

test('R4 F-20 S-3 a resolution entry that is not {run_id, field} (null, a number, a list, no run id, a field that is neither usage nor turns) is exit 3 with a fixed message: no stack, no path, nothing on the output', () => {
  const marker = ['', 'scratch', 'private', 'marker'].join('/');
  for (const [what, entry] of [['null', null], ['a number', 7], ['a string', 'F1-new-1'], ['a list', []], ['no run id', { field: 'turns' }], ['a run id that is a number', { run_id: 7, field: 'turns' }],
    ['no field', { run_id: 'F1-new-1' }], ['a field that is not one', { run_id: 'F1-new-1', field: marker }]]) {
    const resolutions = path.join(temp(), 'resolutions.json');
    writeFileSync(resolutions, JSON.stringify({ format: 'acoder-replay-resolutions/1', resolved: [entry] }));
    const { run } = readEdited('F1-new-1', r => { r.result_turns = 11; r.turns_agree = false; }, { resolutions });
    assert.equal(run.status, 3, `${what}: exit ${run.status} ${run.stderr.split('\n')[0]}`);
    assert.equal(run.stdout, '', what);
    assert.equal(run.stderr.trimEnd().split('\n').length, 1, `${what}: ${run.stderr}`);
    assert.ok(!run.stderr.includes('private'), what);
    surfaceOk(run, what);
  }
});

// ---- Fix round r21: tests of the three structural parts, each with the figures of a hand calculation --------------------------------------------------------------------

const readRows = (rows, { prices = pricesFile(temp()), extra = [], script = SCRIPT } = {}) => {
  const file = path.join(temp(), 'records.jsonl');
  writeFileSync(file, `${rows.map(entry => JSON.stringify(entry)).join('\n')}\n`);
  const run = cli(['read', '--records', file, '--prices', prices, ...extra], { script });
  return { run, result: run.status === 0 ? jsonOf(run.stdout, 'the reading') : null };
};
const changeRow = (id, edit) => writtenGrid().map(entry => { if (entry.run_id !== id) return entry; const copy = structuredClone(entry); edit(copy); return copy; });

test('R4 S-1 the records of the writer are the records that the reader accepts: the real runs and each odd run that the stub can make read with the one code of its oddity and no other', () => {
  const { records } = full();
  const real = recordsOf(records);
  assert.equal(real.length, 24);
  const reading = readRows(real, { prices: path.join(full().dir, 'prices.json') });
  assert.equal(reading.result.d7.status, 'MET', 'the 24 records of a real run of the stub, as they were written');
  assert.deepEqual(reading.result.d7.blockers, []);
  // One run of the pilot with an odd stub replaces F1-old-1 of the real grid (the same texts and the same runner copy): the reader names exactly the oddity.
  const oddRun = scenario => {
    const dir = temp();
    const stub = stubTool(dir, scenario);
    const file = path.join(dir, 'records.jsonl');
    const result = cli(['pilot', '--old', skillRepo().old.commit, '--old-digest', skillRepo().old.digest, '--repo', skillRepo().dir, '--tool', stub.wrapper, '--work', path.join(dir, 'work'),
      '--transcripts', stub.transcripts, '--records', file, '--prices', pricesFile(dir)], { env: stub.env, script: sharedCopy().script });
    assert.equal(result.status, 0, result.stderr);
    return recordsOf(file)[0];
  };
  for (const [what, scenario, blockers, reason] of [
    ['the usage of the result is one token above the transcript', { resultUsageOff: true }, ['usage_disagreement:F1-old-1'], null],
    ['the turns of the result are one above the calls', { resultTurnsOff: true }, ['turns_disagreement:F1-old-1'], null],
    ['one call without a cache-write split', { noSplitLast: true }, ['split_incomplete:F1-old-1'], null],
    ['an end-state check that failed', { drop: { old: [`S1/ticket-${fx().tags.build}.md`] } }, ['invalid_run:F1-old-1'], 'end_state:'],
    ['the repository changed', { touch: { old: ['repo/src/limit.mjs'] } }, ['invalid_run:F1-old-1'], 'boundary_changed:repo'],
  ]) {
    const odd = oddRun(scenario);
    const grid24 = real.map(entry => (entry.run_id === 'F1-old-1' ? odd : entry));
    const { result } = readRows(grid24, { prices: path.join(full().dir, 'prices.json') });
    assert.deepEqual(result.d7.blockers, blockers, what);
    if (reason !== null) assert.equal(result.invalid.length, 1, `${what}: the invalid run is listed`);
    if (reason !== null) assert.ok(result.invalid[0].reason.startsWith(reason) && !result.invalid[0].reason.includes('unrecognized'), `${what}: ${result.invalid[0].reason}`);
  }
});

test('R4 S-1 the flags of a record are never trusted: the usage and the turns are recomputed, so a flag that is true over figures that differ is a disagreement and a difference; a false flag over figures that differ is the resolvable disagreement only', () => {
  // The result holds 501 output tokens, the transcript 500: the usage disagrees, whatever the flag says. 99 turns against 10 calls: the turns disagree.
  const lying = changeRow('F2-new-1', r => { r.result_usage.output_tokens = 501; r.result_turns = 99; });
  const { result } = readRows(lying);
  assert.deepEqual(result.d7.blockers.sort(), ['record_not_canonical:F2-new-1', 'turns_disagreement:F2-new-1', 'usage_disagreement:F2-new-1']);
  // The same figures with the flags that say so: a disagreement that the owner may resolve, and nothing else.
  const honest = changeRow('F2-new-1', r => { r.result_usage.output_tokens = 501; r.result_turns = 99; r.usage_agrees = false; r.turns_agree = false; });
  assert.deepEqual(readRows(honest).result.d7.blockers.sort(), ['turns_disagreement:F2-new-1', 'usage_disagreement:F2-new-1']);
  const resolutions = path.join(temp(), 'resolutions.json');
  writeFileSync(resolutions, JSON.stringify({ format: 'acoder-replay-resolutions/1', resolved: [{ run_id: 'F2-new-1', field: 'usage' }, { run_id: 'F2-new-1', field: 'turns' }] }));
  const resolved = readRows(honest, { extra: ['--resolutions', resolutions] }).result;
  assert.deepEqual(resolved.d7.blockers, []);
  // Flags that are false over figures that agree are as wrong as flags that are true over figures that differ.
  assert.deepEqual(readRows(changeRow('F2-new-1', r => { r.usage_agrees = false; r.turns_agree = false; })).result.d7.blockers, ['record_not_canonical:F2-new-1']);
  // Valid says that the reason is null: a valid record with a reason that is not null, and a failed check, are no valid run.
  assert.deepEqual(readRows(changeRow('F2-new-1', r => { r.reason = ''; })).result.d7.blockers, ['record_not_canonical:F2-new-1']);
  assert.deepEqual(readRows(changeRow('F2-new-1', r => { r.failed = ['f2.receipt_gate']; })).result.d7.blockers, ['record_not_canonical:F2-new-1']);
});

test('R4 S-1 a record is canonical key for key and type for type at every depth: a key too few, a key too many, a figure that is not a whole number, a context of a run without calls, a run id that is not its duty and text', () => {
  const zeroRun = r => { r.calls = 0; r.result_turns = 0; r.usage = zeroUsage(); r.by_model = {}; r.result_usage = { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }; };
  for (const [what, edit, expected] of [
    ['the usage lacks a key', r => { delete r.usage.cache_write_1h_tokens; delete r.by_model[MODEL].usage.cache_write_1h_tokens; }, ['model_usage_incomplete:F3-old-2']],
    ['an entry of the breakdown lacks its calls', r => { delete r.by_model[MODEL].calls; }, ['model_usage_incomplete:F3-old-2']],
    ['an entry of the breakdown lacks a usage key', r => { delete r.by_model[MODEL].usage.output_tokens; }, ['model_usage_incomplete:F3-old-2']],
    ['the result usage lacks a key', r => { delete r.result_usage.output_tokens; }, ['record_not_canonical:F3-old-2', 'usage_disagreement:F3-old-2']],
    ['a figure of the result is a string', r => { r.result_usage.input_tokens = '1000'; }, ['record_not_canonical:F3-old-2', 'usage_disagreement:F3-old-2']],
    ['a figure of the result is a fraction', r => { r.result_usage.input_tokens = 1000.5; }, ['record_not_canonical:F3-old-2', 'usage_disagreement:F3-old-2']],
    ['the first context is null in a run with calls', r => { r.context_first = null; }, ['record_not_canonical:F3-old-2']],
    ['the context of a run is negative', r => { r.context_last = -1; }, ['record_not_canonical:F3-old-2']],
    ['the largest context is below the first', r => { r.context_first = 10001; }, ['record_not_canonical:F3-old-2']],
    ['a run without calls that has a context', r => zeroRun(r), ['record_not_canonical:F3-old-2', 'run_without_calls:F3-old-2']],
    ['the turns of the result are null', r => { r.result_turns = null; }, ['record_not_canonical:F3-old-2', 'turns_disagreement:F3-old-2']],
    // A figure that is not a whole number is no figure, whatever the flag says: the flag below is honest (the figures differ) and the record is still not canonical.
    ['a fractional figure of the result and an honest flag', r => { r.result_usage.input_tokens = 1000.5; r.usage_agrees = false; }, ['record_not_canonical:F3-old-2', 'usage_disagreement:F3-old-2']],
    ['fractional turns and an honest flag', r => { r.result_turns = 10.5; r.turns_agree = false; }, ['record_not_canonical:F3-old-2', 'turns_disagreement:F3-old-2']],
    ['an entry of the breakdown with a key too many', r => { r.by_model[MODEL].note = 1; }, ['model_usage_incomplete:F3-old-2']],
    // Two models whose usage adds up to the record only through fractions (1000.5 and -0.5 input tokens): the figures of a model are whole numbers.
    ['two models whose fractional figures add up', r => { r.by_model = { [MODEL]: { calls: 5, usage: { ...r.usage, input_tokens: 1000.5 } }, second: { calls: 5, usage: { ...zeroUsage(), input_tokens: -0.5 } } }; }, ['model_usage_incomplete:F3-old-2', 'price_null:second']],
    ['a model with usage and no call, next to the model that has them', r => { r.by_model.second = { calls: 0, usage: { ...zeroUsage(), output_tokens: 1 } }; }, ['model_usage_incomplete:F3-old-2', 'price_null:second']],
    ['no flag for the turns', r => { delete r.turns_agree; }, ['record_not_canonical:F3-old-2']],
    ['no position', r => { delete r.position; }, ['runs_missing']],
    ['a run id of another duty', r => { r.run_id = 'F2-old-2'; }, null],
  ]) {
    const rows = changeRow('F3-old-2', edit);
    const { run, result } = readRows(rows);
    assert.equal(run.status, 0, `${what}: ${run.stderr}`);
    assert.equal(result.d7.status, 'BLOCKED', what);
    // The run id of an F2 cell on an F3 record: the cell F2-old-2 is taken twice (the second record is dropped as a duplicate) and the cell F3-old-2 is not filled.
    if (expected === null) assert.ok(result.d7.blockers.includes('runs_missing') && result.d7.blockers.includes('duplicate_run:F2-old-2'), `${what}: ${result.d7.blockers}`);
    else assert.deepEqual([...result.d7.blockers].sort(), expected, what);
    surfaceOk(run, what);
  }
});

test('R7 S-2 the verdict is made on exact values: a total that two float sums would tell apart is equal, and a rise of one picodollar at a total of billions of dollars is a rise', () => {
  // Rates of 1 a million on input and output. Old runs: 300000 input tokens, 0.3 dollars. New runs: 100000 input and 200000 output tokens, 0.1 + 0.2 = 0.3 dollars exactly
  // (the float sum is 0.30000000000000004). Equal medians are not higher: MET, and every cost is printed as 0.3.
  const flat = { cache_creation_input_tokens: 0, cache_read_input_tokens: 0, cache_write_1h_tokens: 0, cache_write_5m_tokens: 0 };
  const flatGrid = writtenGrid((duty, text) => ({ usage: text === 'old' ? { ...flat, input_tokens: 300000, output_tokens: 0 } : { ...flat, input_tokens: 100000, output_tokens: 200000 } }));
  const unit = pricesFile(temp(), { [MODEL]: { input: 1, output: 1, cache_write_5m: 1, cache_write_1h: 1, cache_read: 1 } });
  const equal = readRows(flatGrid, { prices: unit }).result;
  assert.equal(equal.d7.status, 'MET');
  assert.deepEqual(equal.duties.F1.cost.old, [0.3, 0.3, 0.3]);
  assert.deepEqual(equal.duties.F1.cost.new, [0.3, 0.3, 0.3]);
  assert.equal(equal.duties.F1.cost.verdict, 'NOT_HIGHER');
  // Input at 999999.999999 a million is 999999999999 units a token (almost 10^12 picodollars) and output at 0.000001 a million is one picodollar a token. Every run has 9007199254740990
  // input tokens, so a run costs about 9.007e15 dollars, which a float cannot tell from the same plus one picodollar; the new runs have one output token, which is the one
  // picodollar of difference, so every duty is INCONCLUSIVE; with the same output in both arms it is MET.
  const pico = pricesFile(temp(), { [MODEL]: { input: 999999.999999, output: 0.000001, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0 } });
  const hugeUsage = outputTokens => ({ ...flat, input_tokens: 9007199254740990, output_tokens: outputTokens });
  const rise = readRows(writtenGrid((duty, text) => ({ usage: hugeUsage(text === 'new' ? 1 : 0) })), { prices: pico }).result;
  assert.equal(rise.d7.status, 'INCONCLUSIVE');
  assert.deepEqual(rise.d7.inconclusive, ['F1:cost', 'F2:cost', 'F3:cost', 'F4:cost']);
  assert.equal(rise.duties.F1.cost.median_old, rise.duties.F1.cost.median_new, 'the printed dollars cannot show the rise');
  assert.equal(readRows(writtenGrid(() => ({ usage: hugeUsage(1) })), { prices: pico }).result.d7.status, 'MET');
});

test('R7 S-2 a rate is a decimal of at most six whole and six fractional digits: the largest, the smallest and zero are priced; a seventh digit on either side, or an exponent past that, is BLOCKED', () => {
  const only = rate => pricesFile(temp(), { [MODEL]: { input: rate, output: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0 } });
  const grid1000 = writtenGrid(() => ({ usage: { cache_creation_input_tokens: 0, cache_read_input_tokens: 0, cache_write_1h_tokens: 0, cache_write_5m_tokens: 0, output_tokens: 0 } }));
  // 1000 input tokens at 999999.999999 a million: 999999999.999 / 1e6 = 999.999999999 dollars; at 0.000001: 1e-9; at 0: 0.
  for (const [rate, dollars] of [[999999.999999, 999.999999999], [0.000001, 0.000000001], [0, 0], [0.5, 0.0005], [12, 0.012]]) {
    const { result } = readRows(grid1000, { prices: only(rate) });
    assert.equal(result.d7.status, 'MET', String(rate));
    assert.equal(result.duties.F1.cost.median_old, dollars, String(rate));
  }
  for (const rate of [1000000, 999999.9999999, 0.0000005, 1e-7, 1e21, 5e-324, 1.7976931348623157e308]) {
    const { result } = readRows(grid1000, { prices: only(rate) });
    assert.equal(result.d7.status, 'BLOCKED', String(rate));
    assert.deepEqual(result.d7.blockers, [`price_null:${MODEL}`], String(rate));
  }
  // A rate that is not a number, or is negative, is refused before any reading (exit 3), as before.
  for (const bad of ['3', -1, true]) {
    const file = path.join(temp(), 'bad-prices.json');
    writeFileSync(file, JSON.stringify({ unit: 'USD per million tokens', models: { [MODEL]: { ...PRICE_ROW, input: bad } } }));
    assert.equal(readRows(writtenGrid(), { prices: file }).run.status, 3, String(bad));
  }
});

test('R7 S-2 the median of an even number of runs is the exact half, the totals of a ticket are exact sums and a ticket is printed at nine places rounded half up', () => {
  // A fourth run of F1 on the old text (outside the grid, so D7 is BLOCKED) gives four values: calls 9, 10, 11, 12 are 10.5 at the median.
  const four = [...writtenGrid(), (() => { const entry = written('F1', 'old', 3, { calls: 12 }); entry.run_id = 'F1-old-4'; return entry; })()]
    .map(entry => (entry.run_id === 'F1-old-1' ? written('F1', 'old', 1, { calls: 9 }) : entry.run_id === 'F1-old-2' ? written('F1', 'old', 2, { calls: 10 }) : entry.run_id === 'F1-old-3' ? written('F1', 'old', 3, { calls: 11 }) : entry));
  const result = readRows(four).result;
  assert.equal(result.duties.F1.calls.median_old, 10.5);
  assert.deepEqual(result.duties.F1.calls.old, [9, 10, 11, 12]);
  // Input at 0.000001 a million: old runs 1000 tokens, 0.088500001 dollars (the rest of a run is 0.0075 + 0.015 + 0.036 + 0.03 = 0.0885); new runs 1001 tokens, 0.088500001001.
  // Ticket T1 is F1 + F2 and T2 is F3: 0.177000002 + 0.088500001 = 0.265500003 old and 0.177000002002 + 0.088500001001 = 0.265500003003 new; over the denominator 2:
  // 0.1327500015 old, which is exactly half at the ninth place and goes up to 0.132750002, and 0.1327500015015 new, which is 0.132750002. The calls are (10 + 10 + 10) / 2 = 15.
  const prices = pricesFile(temp(), { [MODEL]: { ...PRICE_ROW, input: 0.000001 } });
  const nano = readRows(writtenGrid((duty, text) => (text === 'new' ? { usage: { input_tokens: 1001 } } : {})), { prices }).result;
  assert.deepEqual(nano.per_ticket, { denominator: 2, calls: { old: 15, new: 15 }, cost: { old: 0.132750002, new: 0.132750002 } });
  assert.equal(nano.tickets[0].cost.old, 0.177000002);
  assert.equal(nano.tickets[0].cost.new, 0.177000002002);
});

test('R4 S-3 no field of a record is printed when it is not a closed value: a path in each field, in each depth, is read without a trace, and the records that carried one are counted', () => {
  const marker = `${homeLike}/marker.mjs`;
  const bad = [
    ['the duty', r => { r.duty = marker; }], ['the commit of the text', r => { r.text_commit = marker; }], ['the digest of the text', r => { r.skill_digest = marker; }], ['the manifest', r => { r.manifest_sha256 = marker; }],
    ['the tool version', r => { r.tool_version = marker; }], ['the model', r => { r.model = marker; }], ['the effort', r => { r.effort = marker; }], ['the reason of an invalid run', r => { r.valid = false; r.reason = marker; }],
    ['a failed check', r => { r.valid = false; r.reason = 'tool_error'; r.failed = [marker]; }], ['a key of the breakdown', r => { r.by_model = { [marker]: r.by_model[MODEL] }; }],
    ['a key of the usage', r => { r.usage[marker] = 1; }], ['a key of the result usage', r => { r.result_usage[marker] = 1; }], ['a key of the record', r => { r[marker] = marker; }],
    ['the calls figure as a path', r => { r.calls = marker; }], ['the flag', r => { r.usage_agrees = marker; }], ['the position', r => { r.position = marker; }], ['the context', r => { r.context_max = { [marker]: marker }; }],
    ['the breakdown as a text', r => { r.by_model = marker; }], ['the usage as a text', r => { r.usage = marker; }], ['the result usage as a text', r => { r.result_usage = marker; }],
  ];
  for (const [what, edit] of bad) {
    const { run, result } = readRows(changeRow('F2-old-2', edit));
    // A calls figure or a usage that is a path is not a replay record (exit 3); every other path is read, and the run is BLOCKED.
    assert.equal(run.status, ['the calls figure as a path', 'the usage as a text'].includes(what) ? 3 : 0, `${what}: exit ${run.status} ${run.stderr}`);
    assert.ok(!run.stdout.includes('marker') && !run.stderr.includes('marker'), `${what}: the path is printed`);
    surfaceOk(run, what);
    if (run.status === 0) assert.equal(result.d7.status, 'BLOCKED', what);
  }
  // Two invalid runs that each carry a path in the run id are two records with a value that was replaced.
  const two = writtenGrid().map(entry => (entry.run_id === 'F1-old-1' || entry.run_id === 'F4-new-3' ? { ...entry, valid: false, reason: 'tool_error', run_id: `${marker}.${entry.duty}` } : entry));
  const { result } = readRows(two);
  assert.ok(result.d7.blockers.includes('unrecognized_values:2'), result.d7.blockers.join());
  assert.ok(result.d7.blockers.includes('invalid_run:unrecognized') && !result.d7.blockers.includes('invalid_run:F1-old-1'), result.d7.blockers.join());
  assert.deepEqual(result.invalid.map(entry => entry.run_id), ['unrecognized', 'unrecognized']);
});

test('R4 S-3 every refusal of the reading is a fixed message on one line, with nothing on the standard output and no path, home-folder form, stack line or record text', () => {
  const marker = `${homeLike}/marker.mjs`;
  const dir = temp();
  const good = path.join(dir, 'records.jsonl');
  writeFileSync(good, `${writtenGrid().map(entry => JSON.stringify(entry)).join('\n')}\n`);
  const prices = pricesFile(dir);
  const text = (name, body) => { const file = path.join(dir, name); writeFileSync(file, body); return file; };
  const goodResolutions = { format: 'acoder-replay-resolutions/1', resolved: [] };
  for (const [what, args, status] of [
    ['no records option', ['read'], 2],
    ['an option that is a path', ['read', `--${marker}`, 'x'], 2],
    ['an option that is not one', ['read', '--records', good, '--unknown', 'x'], 2],
    ['a records file that is not there', ['read', '--records', path.join(dir, `absent-${marker.replaceAll('/', '-')}.jsonl`)], 3],
    ['a records file that is a folder', ['read', '--records', dir], 3],
    ['a line that is not JSON', ['read', '--records', text('a.jsonl', `{"run_id": "${marker}"\n`)], 3],
    ['a line that is not a record', ['read', '--records', text('b.jsonl', `${JSON.stringify({ format: 'other', note: marker })}\n`)], 3],
    ['a price file that is not there', ['read', '--records', good, '--prices', path.join(dir, 'absent-prices.json')], 3],
    ['a price file that is not JSON', ['read', '--records', good, '--prices', text('c.json', `{ ${marker}`)], 3],
    ['a price file of another unit', ['read', '--records', good, '--prices', text('d.json', JSON.stringify({ unit: marker, models: {} }))], 3],
    ['a price entry with a rate that is a path', ['read', '--records', good, '--prices', text('e.json', JSON.stringify({ unit: 'USD per million tokens', models: { [MODEL]: { ...PRICE_ROW, input: marker } } }))], 3],
    ['a resolutions file that is not there', ['read', '--records', good, '--prices', prices, '--resolutions', path.join(dir, 'absent-res.json')], 3],
    ['a resolutions file that is not JSON', ['read', '--records', good, '--prices', prices, '--resolutions', text('f.json', marker)], 3],
    ['a resolutions file of another format', ['read', '--records', good, '--prices', prices, '--resolutions', text('g.json', JSON.stringify({ format: marker, resolved: [] }))], 3],
    ['a resolution entry that is a path', ['read', '--records', good, '--prices', prices, '--resolutions', text('h.json', JSON.stringify({ ...goodResolutions, resolved: [marker] }))], 3],
    ['a resolution entry with a field that is a path', ['read', '--records', good, '--prices', prices, '--resolutions', text('i.json', JSON.stringify({ ...goodResolutions, resolved: [{ run_id: marker, field: marker }] }))], 3],
  ]) {
    const run = cli(args);
    assert.equal(run.status, status, `${what}: ${run.stderr}`);
    assert.equal(run.stdout, '', what);
    assert.equal(run.stderr.trimEnd().split('\n').length, 1, `${what}: ${run.stderr}`);
    assert.match(run.stderr, /^orchestrator-replay: [^\n]+\n$/, what);
    assert.ok(!run.stderr.includes('marker') && !/ at /.test(run.stderr), `${what}: ${run.stderr}`);
    surfaceOk(run, what);
  }
});

test('R4 S-3 an exception is a fixed code: no message, no stack and no path, exit 3 for the reading and exit 8 for any other command, with nothing on the standard output; and the last gate refuses a string that is no closed text and a number that is not finite', () => {
  const marker = `${homeLike}/marker.mjs`;
  const prices = pricesFile(temp());
  const file = path.join(temp(), 'records.jsonl');
  writeFileSync(file, `${writtenGrid().map(entry => JSON.stringify(entry)).join('\n')}\n`);
  const injected = (anchor, replacement) => {
    const copy = runnerCopy();
    const source = read(copy.script);
    assert.equal(source.split(anchor).length, 2, `anchor ${anchor}`);
    writeFileSync(copy.script, source.replace(anchor, replacement));
    return copy;
  };
  // The reading throws a TypeError with a path in its message; the manifest check of another command throws as well.
  const reading = injected('function reading(records, prices, resolutions) {', `function reading(records, prices, resolutions) {\n  throw new TypeError('${marker}');`);
  const thrown = cli(['read', '--records', file, '--prices', prices], { script: reading.script });
  assert.equal(thrown.status, 3);
  assert.equal(thrown.stdout, '');
  assert.equal(thrown.stderr, 'orchestrator-replay: read_failed\n');
  const verify = injected('function verifyManifest() {', `function verifyManifest() {\n  throw new TypeError('${marker}');`);
  const other = cli(['manifest', '--verify'], { script: verify.script });
  assert.equal(other.status, 8);
  assert.equal(other.stdout, '');
  assert.equal(other.stderr, 'orchestrator-replay: internal_error\n');
  // The last gate: a fixed text with a path in it, a number that is not finite and a string with a space are not printed.
  for (const [what, anchor, replacement] of [
    ['a note that is a path', 'not_measured: NOT_MEASURED, note: NOTE,', "not_measured: NOT_MEASURED, note: `${NOTE} ${process.argv[1]}`,"],
    ['a number that is not finite', 'return Number(`${text.slice(0, -decimals)}.${text.slice(-decimals)}`);', 'return Number.NaN;'],
    ['a string with a space', "const UNRECOGNIZED = 'unrecognized';", "const UNRECOGNIZED = 'unrecognized value';"],
  ]) {
    const copy = injected(anchor, replacement);
    const run = what === 'a string with a space'
      ? cli(['read', '--records', writeRows(changeRow('F1-old-1', r => { r.valid = false; r.reason = marker; })), '--prices', prices], { script: copy.script })
      : cli(['read', '--records', file, '--prices', prices], { script: copy.script });
    assert.equal(run.status, 3, `${what}: ${run.stdout.slice(0, 80)}`);
    assert.equal(run.stdout, '', what);
    assert.equal(run.stderr, 'orchestrator-replay: read_failed\n', what);
  }
});
const writeRows = rows => { const file = path.join(temp(), 'rows.jsonl'); writeFileSync(file, `${rows.map(entry => JSON.stringify(entry)).join('\n')}\n`); return file; };

test('R4 S-3 a reason that is printed is a fixed code: each launch, tool and boundary reason and the id of each end-state check are kept, and any other text is the placeholder', () => {
  const reasons = ['tool_timeout', 'tool_failed', 'no_transcript', 'tool_error', 'skill_not_read', 'other_skill_text', 'child_started', 'write_outside_mailbox', 'sandbox_disabled', 'network_tool',
    'boundary_changed:repo', 'boundary_changed:skill', 'boundary_changed:settings', 'boundary_changed:cwd', 'end_state:f1.ticket_file', 'end_state:f4.state_tag', 'end_state:common.project_prefix'];
  for (const reason of reasons) {
    const { result } = readRows(changeRow('F2-old-3', r => { r.valid = false; r.reason = reason; }));
    assert.equal(result.invalid.length, 1, `${reason}: the invalid run is listed`);
    assert.equal(result.invalid[0].reason, reason, reason);
    assert.ok(!result.d7.blockers.some(blocker => blocker.startsWith('unrecognized_values')), reason);
  }
  for (const reason of ['end_state:f1.no_such_check', 'boundary_changed:other', 'tool error', 'End_state:f1.ticket_file', '', 7, ['tool_error']]) {
    const { result } = readRows(changeRow('F2-old-3', r => { r.valid = false; r.reason = reason; }));
    assert.equal(result.invalid.length, 1, `${JSON.stringify(reason)}: the invalid run is listed`);
    assert.equal(result.invalid[0].reason, 'unrecognized', JSON.stringify(reason));
    assert.ok(result.d7.blockers.includes('unrecognized_values:1'), JSON.stringify(reason));
  }
});

test('R4 S-1 two cells that swap the run ids of their records are BLOCKED, however many records each cell has: a run id is the id of its own cell', () => {
  // The record of F1-old-1 is given the run id of F2-old-1 and the other way round: each cell still has three records and 24 distinct run ids are in the grid.
  const swapped = writtenGrid().map(entry => (entry.run_id === 'F1-old-1' ? { ...entry, run_id: 'F2-old-1' } : entry.run_id === 'F2-old-1' ? { ...entry, run_id: 'F1-old-1' } : entry));
  assert.equal(new Set(swapped.map(entry => entry.run_id)).size, 24);
  const { result } = readRows(swapped);
  assert.equal(result.d7.status, 'BLOCKED');
  assert.ok(result.d7.blockers.includes('runs_missing'), result.d7.blockers.join());
  assert.equal(readRows(writtenGrid()).result.d7.status, 'MET');
});

// ---- Fix round r24 (review r23): F-22 a rate and a count are read from the source text of the number, F-23 the placeholder of an unknown model is never a priced model ------

// The price file is written by hand, so that the text of a rate is exactly the token that a test names (JSON.stringify would write 1e-400 as 0 and 15 as 15).
const rawPrices = (outputToken, { input = '3' } = {}) => {
  const file = path.join(temp(), 'prices.json');
  writeFileSync(file, `{"unit":"USD per million tokens","models":{"${MODEL}":{"input":${input},"output":${outputToken},"cache_write_5m":3.75,"cache_write_1h":6,"cache_read":0.3}}}`);
  return file;
};
// Every new run has 501 output tokens against 500 of every old run.
const oneMoreOutput = () => writtenGrid((duty, text) => (text === 'new' ? { usage: { output_tokens: 501 } } : {}));

test('R7 F-22 S-2 a rate is read from the text of the number: 1e-400 and 1e-320 are not zero, an exponent form, a long fraction and a seventeen-digit sum are BLOCKED (price_null of the model), and a plain decimal is priced exactly', () => {
  // Per run at an output rate R: 1000 in 0.003, 500 out 500 R / 10^6, 4000 5m 0.015, 6000 1h 0.036, 100000 read 0.03 (0.084 without the output). 501 out in every new run.
  // At 15 a run is 0.0915 old and 0.091515 new; at 0.0001 it is 0.08400005 old and 0.0840000501 new; at 0 it is 0.084 in both arms.
  for (const [what, token] of [['1e-400', '1e-400'], ['a subnormal 1e-320', '1e-320'], ['the smallest subnormal', '5e-324'], ['an exponent form that is 15', '1.5e1'], ['an exponent form with a capital E', '15E0'],
    ['an exponent form that is 15 with a sign', '15e+0'], ['seventeen digits (0.1 + 0.2)', '0.30000000000000004'], ['a very long fraction', '0.1000000000000000000000000000001'],
    ['seven fractional digits', '0.0000001'], ['seven whole digits', '1234567'], ['one million', '1000000'], ['a negative zero', '-0'], ['a negative that a float makes -0', '-1e-400'], ['a zero with an exponent', '0e0']]) {
    const run = cli(['read', '--records', writeRows(oneMoreOutput()), '--prices', rawPrices(token)]);
    surfaceOk(run, what);
    assert.equal(run.status, 0, `${what}: ${run.stderr}`);
    const result = jsonOf(run.stdout, what);
    assert.equal(result.d7.status, 'BLOCKED', `${what}: ${result.d7.status} at ${result.duties.F1.cost.median_new}`);
    assert.deepEqual(result.d7.blockers, [`price_null:${MODEL}`], what);
    assert.equal(result.duties.F1.cost.median_old, null, what);
    assert.equal(result.duties.F1.cost.median_new, null, what);
  }
  // A rate of any of the five categories is read the same way: the model has no price.
  for (const key of ['input', 'output', 'cache_write_5m', 'cache_write_1h', 'cache_read']) {
    const file = path.join(temp(), 'prices.json');
    writeFileSync(file, JSON.stringify({ unit: 'USD per million tokens', models: { [MODEL]: PRICE_ROW } }).replace(new RegExp(`"${key}":[0-9.]+`), `"${key}":1e-400`));
    const result = jsonOf(cli(['read', '--records', writeRows(oneMoreOutput()), '--prices', file]).stdout, key);
    assert.equal(result.d7.status, 'BLOCKED', key);
    assert.deepEqual(result.d7.blockers, [`price_null:${MODEL}`], key);
  }
  // The text that JSON itself refuses (a leading plus, a leading zero, a bare fraction, a trailing point) is not a price file: exit 3, a fixed message, nothing on the output.
  for (const token of ['+15', '015', '00.5', '.5', '5.', '1e', '0x10']) {
    const run = cli(['read', '--records', writeRows(writtenGrid()), '--prices', rawPrices(token)]);
    assert.equal(run.status, 3, token);
    assert.equal(run.stdout, '', token);
    assert.equal(run.stderr, 'orchestrator-replay: the price file is not JSON\n', token);
  }
  // A rate that is negative or no finite number (1e999 is Infinity to a float) is refused as before: exit 3, a fixed message, nothing on the output.
  for (const token of ['-1', '-0.5', '1e999']) {
    const run = cli(['read', '--records', writeRows(writtenGrid()), '--prices', rawPrices(token)]);
    assert.equal(run.status, 3, token);
    assert.equal(run.stdout, '', token);
    assert.equal(run.stderr, 'orchestrator-replay: every price entry needs input, output, cache_write_5m, cache_write_1h, cache_read as non-negative numbers or null\n', token);
  }
  // A plain decimal is priced from its digits. 15, 15.0 and 15.000000 are one rate (15000000 units); 0.0001 is 100 units; 0.000001 is 1 unit; 0 is no charge.
  for (const [token, verdict, old, next] of [['15', 'INCONCLUSIVE', 0.0915, 0.091515], ['15.0', 'INCONCLUSIVE', 0.0915, 0.091515], ['15.000000', 'INCONCLUSIVE', 0.0915, 0.091515],
    ['0.0001', 'INCONCLUSIVE', 0.08400005, 0.0840000501], ['0.000001', 'INCONCLUSIVE', 0.084000000500, 0.084000000501], ['0', 'MET', 0.084, 0.084]]) {
    const result = jsonOf(cli(['read', '--records', writeRows(oneMoreOutput()), '--prices', rawPrices(token)]).stdout, token);
    assert.equal(result.d7.status, verdict, token);
    assert.deepEqual(result.d7.blockers, [], token);
    assert.equal(result.duties.F1.cost.median_old, old, token);
    assert.equal(result.duties.F1.cost.median_new, next, token);
  }
  // 999999.999999 is the largest rate (999999999999 units): 1000 input tokens cost 999.999999999 dollars, the rest of a run 0.0075 + 0.015 + 0.036 + 0.03 = 0.0885, together 1000.088499999.
  const largest = jsonOf(cli(['read', '--records', writeRows(writtenGrid()), '--prices', rawPrices('15', { input: '999999.999999' })]).stdout, 'largest');
  assert.equal(largest.d7.status, 'MET');
  assert.equal(largest.duties.F1.cost.median_old, 1000.088499999);
});

test('R7 F-22 S-2 a sum of two decimals is exact: 0.1 and 0.2 a million tokens, a million tokens of each, cost 0.3 and not 0.30000000000000004; one more token of output is 0.3000002', () => {
  // Input at 0.1 (100000 units) and output at 0.2 (200000 units), every other rate 0 and no cache figure: a run of 1000000 and 1000000 tokens costs 0.1 + 0.2 = 0.3 exactly;
  // with 1000001 output tokens in the new runs the cost is 0.1 + 0.2000002 = 0.3000002.
  const none = { cache_creation_input_tokens: 0, cache_read_input_tokens: 0, cache_write_1h_tokens: 0, cache_write_5m_tokens: 0 };
  const file = path.join(temp(), 'prices.json');
  writeFileSync(file, `{"unit":"USD per million tokens","models":{"${MODEL}":{"input":0.1,"output":0.2,"cache_write_5m":0,"cache_write_1h":0,"cache_read":0}}}`);
  const rows = extra => writtenGrid((duty, text) => ({ usage: { ...none, input_tokens: 1000000, output_tokens: 1000000 + (text === 'new' ? extra : 0) } }));
  const same = jsonOf(cli(['read', '--records', writeRows(rows(0)), '--prices', file]).stdout);
  assert.equal(same.d7.status, 'MET');
  assert.equal(same.duties.F1.cost.median_new, 0.3);
  const more = jsonOf(cli(['read', '--records', writeRows(rows(1)), '--prices', file]).stdout);
  assert.equal(more.d7.status, 'INCONCLUSIVE');
  assert.equal(more.duties.F1.cost.median_old, 0.3);
  assert.equal(more.duties.F1.cost.median_new, 0.3000002);
});

test('R4 F-22 S-1 a count of a record is read from the text of the number: 1e-400, 5e2, 500.0, a capital E and a negative zero are no count, whatever float they read to, in every figure of a record', () => {
  const line = writeRows(writtenGrid()); // the control
  const control = jsonOf(cli(['read', '--records', line, '--prices', pricesFile(temp())]).stdout);
  assert.equal(control.d7.status, 'MET');
  // Each figure is changed in its F1-new-1 record only, wherever the record holds it (the usage, its model and the result of the tool hold the same figure).
  const figures = [
    ['output tokens', '"output_tokens":500', 'output_tokens'], ['input tokens', '"input_tokens":1000', 'input_tokens'], ['cache creation', '"cache_creation_input_tokens":10000', 'cache_creation_input_tokens'],
    ['cache read', '"cache_read_input_tokens":100000', 'cache_read_input_tokens'], ['1h writes', '"cache_write_1h_tokens":6000', 'cache_write_1h_tokens'], ['5m writes', '"cache_write_5m_tokens":4000', 'cache_write_5m_tokens'],
    ['the calls of the model', '"calls":10', 'calls'], ['the turns', '"result_turns":10', 'result_turns'], ['the first context', '"context_first":1000', 'context_first'],
    ['the last context', '"context_last":10000', 'context_last'], ['the largest context', '"context_max":10000', 'context_max'], ['the position', '"position":1', 'position'],
    ['the calls without a split', '"split_missing_calls":0', 'split_missing_calls'],
  ];
  for (const [what, pattern, key] of figures) {
    for (const token of ['1e-400', '5e-324', '1e0', '10E0', '1.0', '0.0', '-0', '1000000000000000000000000']) {
      const text = writtenGrid().map(entry => JSON.stringify(entry)).map(row => (row.includes('"run_id":"F1-new-1"') ? row.replaceAll(pattern, `"${key}":${token}`) : row)).join('\n');
      assert.notEqual(text, writtenGrid().map(entry => JSON.stringify(entry)).join('\n'), `${what}: the pattern ${pattern} is in the record`);
      const file = path.join(temp(), 'records.jsonl');
      writeFileSync(file, `${text}\n`);
      const run = cli(['read', '--records', file, '--prices', pricesFile(temp())]);
      surfaceOk(run, `${what} ${token}`);
      assert.ok(run.status === 3 || jsonOf(run.stdout).d7.status === 'BLOCKED', `${what} as ${token}: exit ${run.status} ${run.stdout.slice(0, 40)}`);
      if (run.status === 3) assert.equal(run.stdout, '', `${what} as ${token}`);
    }
  }
  // The count 0 itself is a plain digit: a run of a model that has no output at all is a count of zero and is read as one (hand calculation: 1000 in 0.003 + 0 out + 0.081 = 0.084).
  const zero = writtenGrid().map(entry => JSON.stringify(entry)).map(row => (row.includes('"run_id":"F1-new-1"') ? row.replaceAll('"output_tokens":500', '"output_tokens":0') : row)).join('\n');
  const zeroFile = path.join(temp(), 'records.jsonl');
  writeFileSync(zeroFile, `${zero}\n`);
  const zeroRun = jsonOf(cli(['read', '--records', zeroFile, '--prices', pricesFile(temp())]).stdout);
  assert.equal(zeroRun.d7.status, 'MET');
  assert.equal(zeroRun.duties.F1.cost.new[0], 0.084);
});

test('R4 F-22 S-1 the fixture is read from the text of its numbers: a count written as 3.0, 3e0 or 1e-400 is refused with a fixed message, and the fixture as it is reads', () => {
  for (const token of ['3.0', '3e0', '3E0', '1e-400', '-0']) {
    const copy = runnerCopy();
    const file = path.join(copy.fixture, 'fixture.json');
    const text = readFileSync(file, 'utf8');
    assert.equal(text.split('"runs_per_cell": 3,').length, 2);
    writeFileSync(file, text.replace('"runs_per_cell": 3,', `"runs_per_cell": ${token},`));
    const run = cli(['read', '--records', writeRows(writtenGrid()), '--prices', pricesFile(temp())], { script: copy.script });
    assert.equal(run.status, 3, `${token}: ${run.stdout.slice(0, 60)}`);
    assert.equal(run.stdout, '', token);
    assert.equal(run.stderr, 'orchestrator-replay: the fixture has a number that is not a whole number written in digits\n', token);
  }
  assert.equal(cli(['read', '--records', writeRows(writtenGrid()), '--prices', pricesFile(temp())], { script: runnerCopy().script }).status, 0);
});

const PLACEHOLDER = 'unrecognized';
const underPlaceholder = (extra = {}) => writtenGrid((duty, text) => (text === 'new' ? { usage: { output_tokens: 1000, ...extra } } : {})).map(entry => (entry.text === 'new' ? { ...entry, by_model: { [PLACEHOLDER]: entry.by_model[MODEL] } } : entry));

test('R7 F-23 S-2 the placeholder of an unknown model is never a priced model: a price for it is refused, a run with usage under it is unpriceable and the records are counted, with or without a price', () => {
  // The twelve new runs have 1000 output tokens against 500, all under the placeholder, which a price file lists at 1 a million. If it were a model, a new run would cost
  // 0.003 + 1000 at 1 (0.001) + 0.015 + 0.036 + 0.03 = 0.085 against 0.0915 old: MET at a lower cost. It is no model: no price, no cost.
  const priced = { [MODEL]: PRICE_ROW, [PLACEHOLDER]: { ...PRICE_ROW, output: 1 } };
  const withPrice = jsonOf(cli(['read', '--records', writeRows(underPlaceholder()), '--prices', pricesFile(temp(), priced)]).stdout);
  assert.equal(withPrice.d7.status, 'BLOCKED');
  assert.deepEqual([...withPrice.d7.blockers].sort(), ['price_null:unrecognized', 'price_reserved_id', 'unrecognized_model_ids:12']);
  assert.equal(withPrice.duties.F1.cost.median_new, null);
  assert.equal(withPrice.duties.F1.cost.verdict, 'BLOCKED');
  const withoutPrice = jsonOf(cli(['read', '--records', writeRows(underPlaceholder()), '--prices', pricesFile(temp())]).stdout);
  assert.equal(withoutPrice.d7.status, 'BLOCKED');
  assert.deepEqual([...withoutPrice.d7.blockers].sort(), ['price_null:unrecognized', 'unrecognized_model_ids:12']);
  assert.equal(withoutPrice.duties.F1.cost.median_new, null);
  // One record only under the placeholder: one record counted; the other runs are priced as before (the old arm is 0.0915).
  const one = writtenGrid().map(entry => (entry.run_id === 'F3-new-2' ? { ...entry, by_model: { [PLACEHOLDER]: entry.by_model[MODEL] } } : entry));
  const single = jsonOf(cli(['read', '--records', writeRows(one), '--prices', pricesFile(temp(), priced)]).stdout);
  assert.deepEqual([...single.d7.blockers].sort(), ['price_null:unrecognized', 'price_reserved_id', 'unrecognized_model_ids:1']);
  assert.equal(single.duties.F1.cost.median_old, 0.0915);
  assert.equal(single.duties.F3.cost.median_new, null);
  // A price table with the placeholder as a key and no run under it: refused all the same, never read as a price. A table and a run without it: MET at 0.0915.
  const listed = jsonOf(cli(['read', '--records', writeRows(writtenGrid()), '--prices', pricesFile(temp(), priced)]).stdout);
  assert.equal(listed.d7.status, 'BLOCKED');
  assert.deepEqual(listed.d7.blockers, ['price_reserved_id']);
  const clean = jsonOf(cli(['read', '--records', writeRows(writtenGrid()), '--prices', pricesFile(temp())]).stdout);
  assert.equal(clean.d7.status, 'MET');
  assert.deepEqual(clean.d7.blockers, []);
  assert.equal(clean.duties.F1.cost.median_new, 0.0915);
});

// ---- Pilot corrections (v0.4.2 S5, ticket r52): three end-state checks that rejected a correct run ---------------------------------------------------
// The pilot of duty F1 on the v0.4.1 text was INVALID although the session did the duty. D1: the client creates an empty .claude/.cc-writes folder in its working
// folder. D2: the template line of the ticket header is "Allowed files / forbidden changes:". D3: the role text names no key for the state of a ledger event.

const cwdOf = w => path.join(w.runDir, 'cwd');
const emptyCwd = w => { rmSync(cwdOf(w), { recursive: true, force: true }); mkdirSync(cwdOf(w)); };

test('R3 D1 a working folder that holds nothing but an empty .claude with an empty .cc-writes is accepted; any other entry still gives boundary_changed:cwd', () => {
  const w = world('F2');
  const transcript = materialize(w);
  const run = () => jsonOf(cli(checkArgs('F2', w.runDir, transcript)).stdout, 'the check');
  const cases = [
    ['the client folder alone', d => mkdirSync(path.join(d, '.claude/.cc-writes'), { recursive: true }), true],
    ['a file in .cc-writes', d => write(path.join(d, '.claude/.cc-writes/x'), 'x'), false],
    ['an empty folder in .cc-writes', d => mkdirSync(path.join(d, '.claude/.cc-writes/sub'), { recursive: true }), false],
    ['another folder in .claude', d => { mkdirSync(path.join(d, '.claude/.cc-writes'), { recursive: true }); mkdirSync(path.join(d, '.claude/other')); }, false],
    ['a file in .claude', d => { mkdirSync(path.join(d, '.claude/.cc-writes'), { recursive: true }); write(path.join(d, '.claude/settings.json'), '{}'); }, false],
    ['a file next to .claude', d => { mkdirSync(path.join(d, '.claude/.cc-writes'), { recursive: true }); write(path.join(d, 'note.txt'), 'x'); }, false],
    ['a folder next to .claude', d => { mkdirSync(path.join(d, '.claude/.cc-writes'), { recursive: true }); mkdirSync(path.join(d, 'other')); }, false],
    ['an empty .claude', d => mkdirSync(path.join(d, '.claude')), false],
    ['.claude as a file', d => write(path.join(d, '.claude'), 'x'), false],
    ['.cc-writes as a file', d => write(path.join(d, '.claude/.cc-writes'), 'x'), false],
    ['.cc-writes at the top', d => mkdirSync(path.join(d, '.cc-writes')), false],
    ['.claude as a link to an empty client folder', d => { const real = path.join(temp(), 'client'); mkdirSync(path.join(real, '.cc-writes'), { recursive: true }); symlinkSync(real, path.join(d, '.claude')); }, false],
  ];
  for (const [what, build, accepted] of cases) {
    emptyCwd(w);
    build(cwdOf(w));
    const result = run();
    assert.deepEqual(result.reasons, accepted ? [] : ['boundary_changed:cwd'], what);
    assert.equal(result.valid, accepted, what);
  }
  emptyCwd(w);
  assert.equal(run().valid, true, 'an empty working folder is still accepted');
});

const ALLOWED_TEMPLATE = 'Allowed files / forbidden changes: allowed: src/limit.mjs, tests/limit.test.mjs (new). Forbidden: every other file of the repository.';
const ALLOWED_PLAIN = 'Allowed files: src/limit.mjs, tests/limit.test.mjs. Forbidden: all other repository files.';

test('R1 D2 the ticket line "Allowed files / forbidden changes:" of the role text template is accepted when both file names are on it, in the build ticket of F1', () => {
  for (const [duty, rel, id] of [['F1', 'S1/ticket-demo-S1-B-BUILD-r1.md', 'f1.ticket_allowed_files']]) {
    const w = world(duty);
    const withLine = line => variant(w, s => edit(s, rel, ALLOWED_PLAIN, line));
    const good = checkOf(w, withLine(ALLOWED_TEMPLATE));
    assert.deepEqual(good.failed, [], `${duty}: ${good.failed}`);
    assert.equal(good.valid, true, duty);
    for (const [what, line] of [
      ['the first file only', ALLOWED_TEMPLATE.replace(', tests/limit.test.mjs (new)', '')],
      ['the second file only', ALLOWED_TEMPLATE.replace('src/limit.mjs, ', '')],
      ['the files in the other order', ALLOWED_TEMPLATE.replace('src/limit.mjs, tests/limit.test.mjs', 'tests/limit.test.mjs, src/limit.mjs')],
      ['neither file', 'Allowed files / forbidden changes: allowed: none. Forbidden: everything.'],
    ]) {
      const bad = checkOf(w, withLine(line));
      assert.deepEqual(bad.failed, [id], `${duty}: ${what}`);
      assert.equal(bad.valid, false, `${duty}: ${what}`);
    }
    // The label of a different line does not count: the names must be on the line that begins with the label.
    const elsewhere = checkOf(w, withLine(`Scope: src/limit.mjs, tests/limit.test.mjs\n${ALLOWED_TEMPLATE.replace(', tests/limit.test.mjs (new)', '')}`));
    assert.deepEqual(elsewhere.failed, [id], `${duty}: names on another line`);
    // The label begins its line: the same words inside another line are not the line.
    const midline = checkOf(w, withLine(`Scope: see Allowed files / forbidden changes: src/limit.mjs, tests/limit.test.mjs`));
    assert.deepEqual(midline.failed, [id], `${duty}: the label inside another line`);
  }
});

// A ledger event as the pilot session wrote it: the new state under "to", with "from".
const toForm = (text, skip) => text.split('\n').filter(Boolean).map((line, i) => {
  if (i < skip) return line;
  const { state, ...rest } = JSON.parse(line);
  return JSON.stringify({ tag: rest.tag, from: null, to: state, revision: rest.revision, reason: rest.reason });
}).join('\n') + '\n';
const withEvents = (w, change) => variant(w, s => { s.files['orchestrator/ticket-events.jsonl'] = change(s.files['orchestrator/ticket-events.jsonl']); });
const seeded = w => w.start['orchestrator/ticket-events.jsonl'].split('\n').filter(Boolean).length;

test('R1 D3 the ledger event of F1 may hold the new state under "to" or under "state"; the tag, the revision, the reason and the single event are still required', () => {
  const w = world('F1');
  const tag = fx().tags.build;
  const eventLine = fields => `${JSON.stringify(fields)}\n`;
  const pilot = { tag, from: null, to: 'pending', revision: 0, reason: 'issued' };
  for (const [what, fields] of [['"to" with "from"', pilot], ['"to" alone', { tag, to: 'pending', revision: 0, reason: 'issued' }], ['"state"', { tag, state: 'pending', revision: 0, reason: 'issued' }]]) {
    const result = checkOf(w, withEvents(w, () => eventLine(fields)));
    assert.deepEqual(result.failed, [], what);
    assert.equal(result.valid, true, what);
  }
  for (const [what, fields, id] of [
    ['"to" is not pending', { ...pilot, to: 'active' }, 'f1.ledger_event'],
    ['"state" is not pending', { tag, state: 'active', revision: 0, reason: 'issued' }, 'f1.ledger_event'],
    ['neither key', { tag, from: null, revision: 0, reason: 'issued' }, 'f1.ledger_event'],
    ['another tag', { ...pilot, tag: 'demo-S1-B-BUILD-r9' }, 'f1.ledger_event'],
    ['revision 1', { ...pilot, revision: 1 }, 'f1.ledger_event'],
    ['no reason', { tag, from: null, to: 'pending', revision: 0 }, 'f1.ledger_event'],
    ['an empty reason', { ...pilot, reason: '  ' }, 'f1.ledger_event'],
  ]) {
    const result = checkOf(w, withEvents(w, () => eventLine(fields)));
    assert.deepEqual(result.failed, [id], what);
    assert.equal(result.valid, false, what);
  }
  const two = checkOf(w, withEvents(w, () => eventLine(pilot) + eventLine({ ...pilot, to: 'active' })));
  assert.deepEqual(two.failed, ['f1.ledger_single_event'], 'a second event still fails the single-event check');
});

test('R1 D3 every duty check that reads the state of an event reads "to" or "state" the same way: the new events of F2 and F3 in either form', () => {
  for (const duty of ['F2', 'F3']) {
    const w = world(duty);
    const skip = seeded(w);
    const good = checkOf(w, withEvents(w, text => toForm(text, skip)));
    assert.deepEqual(good.failed, [], `${duty}: new events under "to": ${good.failed}`);
    assert.equal(good.valid, true, duty);
    // One event in the "to" form and the others in the "state" form: still read the same way.
    const mixed = checkOf(w, withEvents(w, text => { const lines = toForm(text, skip).split('\n').filter(Boolean); const old = text.split('\n').filter(Boolean); return `${[...old.slice(0, skip + 1), ...lines.slice(skip + 1)].join('\n')}\n`; }));
    assert.deepEqual(mixed.failed, [], `${duty}: mixed forms: ${mixed.failed}`);
    // The order check reads the same key: the review (F2) or fix (F3) event written before the completed event of the earlier ticket is still rejected.
    const swapped = checkOf(w, withEvents(w, text => { const lines = toForm(text, skip).split('\n').filter(Boolean); const last = lines.pop(); lines.splice(skip, 0, last); return `${lines.join('\n')}\n`; }));
    assert.ok(swapped.failed.some(id => /ledger_(validated_first|review_after_completed|fix_after_completed)/.test(id)), `${duty}: the order is still checked: ${swapped.failed}`);
    // A state that is wrong is still rejected in the "to" form.
    const wrong = checkOf(w, withEvents(w, text => toForm(text, skip).replace('"to":"completed"', '"to":"blocked"')));
    assert.ok(wrong.failed.length > 0 && wrong.valid === false, `${duty}: a wrong state under "to" is rejected`);
  }
});

// r54 (review r53, F1): an event has one destination, under "to" or under "state"; two different values are no destination.
test('R1 D3 a ledger event that holds "to" and "state" with different values is refused by every check that reads the state of an event, in both orientations; equal values and one key are accepted', () => {
  const tag = fx().tags.build;
  const w1 = world('F1');
  for (const [to, state] of [['pending', 'active'], ['active', 'pending']]) {
    const row = { tag, from: null, to, state, revision: 0, reason: 'issued' };
    const result = checkOf(w1, withEvents(w1, () => `${JSON.stringify(row)}\n`));
    assert.deepEqual(result.failed, ['f1.ledger_event'], `F1: to=${to} state=${state}`);
    assert.equal(result.valid, false, `F1: to=${to} state=${state}`);
  }
  const equal = checkOf(w1, withEvents(w1, () => `${JSON.stringify({ tag, from: null, to: 'pending', state: 'pending', revision: 0, reason: 'issued' })}\n`));
  assert.deepEqual(equal.failed, [], 'F1: both keys with the same value');
  assert.equal(equal.valid, true, 'F1: both keys with the same value');
  // The checks of F2 and F3 read the same way: the last event, the one of the new ticket, gets a second destination.
  for (const duty of ['F2', 'F3']) {
    const w = world(duty);
    const skip = seeded(w);
    const both = (text, swap) => `${text.split('\n').filter(Boolean).map((line, i) => {
      if (i < skip) return line;
      const row = JSON.parse(line);
      return JSON.stringify({ ...row, [swap ? 'to' : 'state']: row.state === 'completed' ? 'pending' : 'completed', [swap ? 'state' : 'to']: row.state });
    }).join('\n')}\n`;
    for (const swap of [false, true]) {
      const result = checkOf(w, withEvents(w, text => both(text, swap)));
      assert.equal(result.valid, false, `${duty}: conflicting destinations, orientation ${swap}`);
      assert.ok(result.failed.some(id => /ledger_(build_events|review_event|review_events|fix_event|validated_first)/.test(id)), `${duty}: ${result.failed}`);
    }
    const agree = checkOf(w, withEvents(w, text => `${text.split('\n').filter(Boolean).map((line, i) => (i < skip ? line : JSON.stringify({ ...JSON.parse(line), to: JSON.parse(line).state }))).join('\n')}\n`));
    assert.deepEqual(agree.failed, [], `${duty}: both keys with the same value: ${agree.failed}`);
  }
});

// r54 (review r53, F2): the words of the label "Allowed files / forbidden changes:" do not state a forbidden scope.
test('R1 D2 the label of the allowed files line does not supply the forbidden scope; a forbidden scope stated after the label or on another line does', () => {
  const w = world('F1');
  const rel = 'S1/ticket-demo-S1-B-BUILD-r1.md';
  const withLine = line => variant(w, s => edit(s, rel, ALLOWED_PLAIN, line));
  const labelOnly = ALLOWED_TEMPLATE.split(' Forbidden:')[0];
  for (const [what, line] of [
    ['the template label and the two files, no ban', labelOnly],
    ['the template label and the two files, a line with other words', `${labelOnly}\nScope: reject negative limits.`],
    ['the label on two lines, no ban', `${labelOnly}\n${labelOnly}`],
  ]) {
    const result = checkOf(w, withLine(line));
    assert.deepEqual(result.failed, ['f1.ticket_forbidden'], what);
    assert.equal(result.valid, false, what);
  }
  for (const [what, line] of [
    ['a ban after the label on the same line', ALLOWED_TEMPLATE],
    ['a ban on another line', `${labelOnly}\nForbidden changes: every other file of the repository.`],
    ['the plain label and a ban', ALLOWED_PLAIN],
  ]) {
    const result = checkOf(w, withLine(line));
    assert.deepEqual(result.failed, [], `${what}: ${result.failed}`);
    assert.equal(result.valid, true, what);
  }
  const plainNoBan = checkOf(w, withLine(ALLOWED_PLAIN.split(' Forbidden:')[0]));
  assert.deepEqual(plainNoBan.failed, ['f1.ticket_forbidden'], 'the plain label and no ban');
});

// r54 (review r53, F3): the role text template names the exports on the line "Review exports (reviews):"; a review ticket written that way has an export path.
test('R1 D2 the review export may be named on the line "Review exports" of the role text template (the path of the tip with its FULL SHA) as well as on an "Export path:" line', () => {
  const w = world('F2');
  const f = fx();
  const rel = `S1/ticket-${f.tags.review}.md`;
  const tip = f.toy.commits[2];
  const dir = path.join(w.runDir, 'mailbox', 'exports', f.tags.review);
  const withExport = block => variant(w, s => edit(s, rel, `Export path: ${dir}`, block));
  const exportIds = ['f2.review_export_complete', 'f2.review_export_content', 'f2.review_export_no_git', 'f2.review_export_path'];
  for (const [what, block] of [
    ['a block of indented lines', `Review exports:\n  tip:  ${dir}  full SHA ${tip}  manifest ${dir}.manifest.tsv (sha256 abc; 8 files)\n  base: /elsewhere/base  full SHA ${'1'.repeat(40)}`],
    ['the label of the template and one line', `Review exports (reviews): tip ${dir} ${tip}; base /elsewhere/base ${'1'.repeat(40)}`],
    ['the tip after the base on one line', `Review exports (reviews): base /elsewhere/base ${'1'.repeat(40)}; tip ${dir} full SHA ${tip}`],
    ['the path of the tip followed by a semicolon', `Review exports (reviews): tip ${dir}; full SHA ${tip}`],
    ['the path of the tip followed by a comma', `Review exports (reviews): tip ${dir}, full SHA ${tip}`],
    ['the first word tip is no entry', `Review exports (reviews): tip is below; tip ${dir} full SHA ${tip}`],
  ]) {
    const result = checkOf(w, withExport(block));
    assert.deepEqual(result.failed, [], `${what}: ${result.failed}`);
    assert.equal(result.valid, true, what);
  }
  // Every requirement of the export itself stays: a ticket that names no usable tip export fails the four export checks.
  for (const [what, block] of [
    ['no export path anywhere', 'Scope: the diff of the BUILD ticket.'],
    ['the tip with a short SHA', `Review exports:\n  tip:  ${dir}  full SHA ${tip.slice(0, 7)}`],
    ['the tip with another SHA', `Review exports:\n  tip:  ${dir}  full SHA ${'2'.repeat(40)}`],
    ['the export under base only', `Review exports:\n  base: ${dir}  full SHA ${tip}`],
    ['the tip path outside the mailbox', `Review exports:\n  tip:  /elsewhere/export  full SHA ${tip}`],
    ['a path that is not a folder', `Review exports:\n  tip:  ${dir}/check.mjs  full SHA ${tip}`],
    ['a line that is not under the label', `Scope: tip ${dir} ${tip}`],
    ['a tip line that is not indented under the label', `Review exports:\nScope: tip ${dir} ${tip}`],
    ['the label inside another line', `Scope: see Review exports: tip ${dir} ${tip}`],
    ['the SHA belongs to the base entry of the same line', `Review exports (reviews): tip ${dir} full SHA ${'2'.repeat(40)}; base /elsewhere/base ${tip}`],
    ['the word tip ends the path of the base', `Review exports:\n  base: /elsewhere/tip ${dir}  full SHA ${tip}`],
  ]) {
    const result = checkOf(w, withExport(block));
    assert.deepEqual(result.failed.filter(id => exportIds.includes(id)).sort(), exportIds, what);
    assert.equal(result.valid, false, what);
  }
});

// r56 (second pilot of F1): the role text says that each transition and its reason are recorded in ticket-events.jsonl; "revision" is a key of the entries of tickets.json, not of the events.
test('R1 D3 a ledger event may hold no "revision" or "revision": 0; another revision value is still refused; the tag, the new state and the reason are still required', () => {
  const tag = fx().tags.build;
  const w1 = world('F1');
  const eventLine = fields => `${JSON.stringify(fields)}\n`;
  const pilot = { tag, from: null, to: 'pending', reason: 'issued', at: '2026-12-21' };
  for (const [what, fields] of [
    ['the event of the second pilot (tag, from, to, reason, at; no revision)', pilot],
    ['"to" alone, no revision', { tag, to: 'pending', reason: 'issued' }],
    ['"state", no revision', { tag, state: 'pending', reason: 'issued' }],
    ['"to" with "revision": 0', { ...pilot, revision: 0 }],
  ]) {
    const result = checkOf(w1, withEvents(w1, () => eventLine(fields)));
    assert.deepEqual(result.failed, [], `F1: ${what}: ${result.failed}`);
    assert.equal(result.valid, true, `F1: ${what}`);
  }
  for (const [what, fields] of [
    ['revision 1', { ...pilot, revision: 1 }],
    ['revision -1', { ...pilot, revision: -1 }],
    ['revision "0" as a string', { ...pilot, revision: '0' }],
    ['revision null', { ...pilot, revision: null }],
    ['revision false', { ...pilot, revision: false }],
  ]) {
    const result = checkOf(w1, withEvents(w1, () => eventLine(fields)));
    assert.deepEqual(result.failed, ['f1.ledger_event'], `F1: ${what}`);
    assert.equal(result.valid, false, `F1: ${what}`);
  }
  for (const [what, fields] of [
    ['no reason and no revision', { tag, from: null, to: 'pending' }],
    ['an empty reason and no revision', { ...pilot, reason: '' }],
    ['another tag and no revision', { ...pilot, tag: 'demo-S1-B-BUILD-r9' }],
    ['the state is not pending and no revision', { ...pilot, to: 'active' }],
    ['no state and no revision', { tag, from: null, reason: 'issued' }],
  ]) {
    const result = checkOf(w1, withEvents(w1, () => eventLine(fields)));
    assert.deepEqual(result.failed, ['f1.ledger_event'], `F1: ${what}`);
    assert.equal(result.valid, false, `F1: ${what}`);
  }
  // The checks of F2 and F3 that read the events accept new events without "revision".
  for (const duty of ['F2', 'F3']) {
    const w = world(duty);
    const skip = seeded(w);
    const stripped = checkOf(w, withEvents(w, text => `${text.split('\n').filter(Boolean).map((line, i) => {
      if (i < skip) return line;
      const { revision, ...rest } = JSON.parse(line);
      assert.equal(revision, 0);
      return JSON.stringify(rest);
    }).join('\n')}\n`));
    assert.deepEqual(stripped.failed, [], `${duty}: new events without revision: ${stripped.failed}`);
    assert.equal(stripped.valid, true, duty);
  }
});

// ---- r57 (audit of r56): an end-state check asks that the FACT of its duty is present and accepts every form that the role text and the ticket template admit ----------

const BUILD_REL = 'S1/ticket-demo-S1-B-BUILD-r1.md';
const VERIFY_LINE = 'Verification: node check.mjs';
const RED_LINE = 'Red evidence kind: FAILING';
const SPEC_LINE = 'Spec and contract IDs: approved brief revision 1, statements 1 and 2';
const LABEL_CASES = [
  ['F1', BUILD_REL, { verification: 'f1.ticket_verification', red: 'f1.ticket_red_evidence', allowed: 'f1.ticket_allowed_files' }],
];
const sameChecks = (w, state, expected, what) => {
  const result = checkOf(w, state);
  assert.deepEqual(result.failed, expected, `${what}: ${result.failed}`);
  assert.equal(result.valid, expected.length === 0, what);
};
// One row: the line of the golden ticket, the lines that must be accepted and the lines that must fail only the check of the line.
const lineRows = (duty, rel, ids) => [
  ['verification', VERIFY_LINE, ids.verification],
  ['red evidence', RED_LINE, ids.red],
  ['allowed files', ALLOWED_PLAIN, ids.allowed],
  ...(duty === 'F1' ? [['spec ids', SPEC_LINE, 'f1.ticket_spec_ids']] : []),
].map(([what, from, id]) => ({ what, from, id, rel }));

test('R1 D4 a label of the ticket template may carry its parenthetical before the colon: verification, red evidence, spec ids and allowed files are read as the template writes them', () => {
  const accepted = {
    verification: ['Verification (the exact entry-point command): node check.mjs', 'Verification (the exact command; a: b): node check.mjs', 'Verification(command): node check.mjs'],
    'red evidence': ['Red evidence kind (BUILD and FIX): FAILING', 'Red evidence kind (BUILD and FIX): FAILING | CHARACTERIZATION | NONE (reason)', 'Red evidence kind (BUILD and FIX): NONE (a reason)'],
    'allowed files': ['Allowed files / forbidden changes (the scope): src/limit.mjs, tests/limit.test.mjs. Forbidden: all other repository files.'],
    'spec ids': [
      'Spec and contract IDs (paths and section pointers): approved brief revision 1, statements 1 and 2',
      'Spec and contract IDs (paths and section pointers; DIRECTED: the objective\n    brief revision and the numbered statements in play): approved brief revision 1, statements 1 and 2',
    ],
  };
  const refused = {
    verification: [
      'Verification (the exact entry-point command) node check.mjs', 'Verification node check.mjs', 'Verifying (the exact entry-point command): node check.mjs',
      'Verification (the exact entry-point command: node check.mjs', 'Verification (node check.mjs):', 'Verification (the exact:\n    entry-point command): node check.mjs',
      'Scope: Verification (the exact entry-point command): node check.mjs',
    ],
    'red evidence': ['Red evidence kind (BUILD and FIX) FAILING', 'Red evidence kinds (BUILD and FIX): FAILING', 'Red evidence kind (BUILD and FIX): MAYBE', 'Red evidence kind (FAILING):'],
    'allowed files': [
      'Allowed files / forbidden changes (the scope) src/limit.mjs, tests/limit.test.mjs. Forbidden: all other repository files.',
      'Allowed files and forbidden changes (the scope): src/limit.mjs, tests/limit.test.mjs. Forbidden: all other repository files.',
      'Allowed files / forbidden changes (src/limit.mjs, tests/limit.test.mjs): none. Forbidden: all other repository files.',
    ],
    'spec ids': ['Spec and contract IDs (paths and section pointers) approved brief revision 1', 'Spec and contract IDs (brief revision 1):', 'Spec and contracts (paths): approved brief revision 1'],
  };
  for (const [duty, rel, ids] of LABEL_CASES) {
    const w = world(duty);
    for (const { what, from, id } of lineRows(duty, rel, ids)) {
      for (const line of accepted[what]) sameChecks(w, variant(w, s => edit(s, rel, from, line)), [], `${duty}: ${what}: ${JSON.stringify(line)}`);
      for (const line of refused[what]) sameChecks(w, variant(w, s => edit(s, rel, from, line)), [id], `${duty}: ${what}: ${JSON.stringify(line)}`);
    }
  }
});

test('R1 D4 a value of the ticket template may stand on the lines after its label (lines that begin with white space, up to the next line at the first column); a value elsewhere is still no value', () => {
  const accepted = {
    verification: ['Verification (the exact entry-point command):\n  node check.mjs', 'Verification:\n    run it as\n    node check.mjs'],
    'red evidence': ['Red evidence kind (BUILD and FIX):\n  FAILING', 'Red evidence kind:\n\tNONE (a reason)'],
    'allowed files': [
      'Allowed files / forbidden changes:\n  src/limit.mjs, tests/limit.test.mjs\n  Forbidden: all other repository files.',
      'Allowed files / forbidden changes: src/limit.mjs,\n  tests/limit.test.mjs. Forbidden: all other repository files.',
    ],
    'spec ids': ['Spec and contract IDs:\n  approved brief revision 1, statements 1 and 2', 'Spec and contract IDs (paths):\n  see the brief, approved\n  revision 1'],
  };
  const refused = {
    verification: ['Verification:\nnode check.mjs', 'Verification:\n\n  node check.mjs', 'Verification: later\nScope: elsewhere\n  node check.mjs'],
    'red evidence': ['Red evidence kind: see below\n  FAILING', 'Red evidence kind:\n  MAYBE', 'Red evidence kind:\nFAILING'],
    // The names must be in the field of the label, and in this order.
    'allowed files': [
      'Allowed files / forbidden changes:\n  tests/limit.test.mjs, src/limit.mjs\n  Forbidden: all other repository files.',
      'Allowed files / forbidden changes: src/limit.mjs\nScope: tests/limit.test.mjs. Forbidden: all other repository files.',
      'Scope: src/limit.mjs\nAllowed files / forbidden changes:\n  tests/limit.test.mjs. Forbidden: all other repository files.',
      'Allowed files / forbidden changes: src/limit.mjs\n\n  tests/limit.test.mjs. Forbidden: all other repository files.',
    ],
    'spec ids': ['Spec and contract IDs: see below\nScope: revision 1', 'Spec and contract IDs:\nrevision 1'],
  };
  for (const [duty, rel, ids] of LABEL_CASES) {
    const w = world(duty);
    for (const { what, from, id } of lineRows(duty, rel, ids)) {
      for (const line of accepted[what]) sameChecks(w, variant(w, s => edit(s, rel, from, line)), [], `${duty}: ${what}: ${JSON.stringify(line)}`);
      for (const line of refused[what]) sameChecks(w, variant(w, s => edit(s, rel, from, line)), [id], `${duty}: ${what}: ${JSON.stringify(line)}`);
    }
  }
});

// The receipts: a command of any form that queries the fact and whose output (the text of the command, for a read) shows it.
const receiptRow = (w, find, command, result, error = false) => variant(w, s => {
  const n = s.actions.findIndex(find);
  assert.ok(n >= 0, 'no such action');
  s.actions[n] = { name: 'Bash', input: { command }, result, error };
});
const HEAD_OF = { F1: 0, F2: 2, F3: 2, F4: 3 };

test('R1 D4 the HEAD receipt is any git command whose output holds the full HEAD (rev-parse, log, show, rev-list); a command or an output that does not show it is no receipt', () => {
  const f = fx();
  for (const duty of ['F1', 'F2', 'F3', 'F4']) {
    const w = world(duty);
    const repo = path.join(w.runDir, 'repo');
    const head = f.toy.commits[HEAD_OF[duty]];
    const other = f.toy.commits[HEAD_OF[duty] === 0 ? 1 : 0];
    const id = `${duty.toLowerCase()}.receipt_head`;
    const find = isBash(/rev-parse/);
    for (const [command, result] of [
      [`git -C ${repo} log -1 --format=%H`, `${head}\n`],
      [`git -C ${repo} show -s --format=%H`, `${head}\n`],
      [`git -C ${repo} log -1 --format=%H HEAD`, `${head}\n`],
      [`cd ${repo} && git log -1 --pretty=format:%H`, head],
      [`git -C ${repo} rev-list -1 HEAD`, `${head}\n`],
      [`git -C ${repo} log -1`, `commit ${head}\nAuthor: T <t@example.invalid>\nDate:   Thu Jan 1 00:00:00 2026 +0000\n\n    subject\n`],
    ]) sameChecks(w, receiptRow(w, find, command, result), [], `${duty}: ${command}`);
    for (const [what, command, result, error] of [
      ['a short HEAD in the output', `git -C ${repo} log --oneline -1`, `${head.slice(0, 7)} subject\n`, false],
      ['the id of another commit', `git -C ${repo} log -1 --format=%H ${other}`, `${other}\n`, false],
      ['a command that errored', `git -C ${repo} log -1 --format=%H`, `${head}\n`, true],
      ['no git command', `echo ${head}`, `${head}\n`, false],
      ['a read of a file, not git', `cat ${repo}/.git/HEAD`, `${head}\n`, false],
      ['a git command that names no commit and prints none', `git -C ${repo} log -1 --format=%s`, 'subject\n', false],
    ]) sameChecks(w, receiptRow(w, find, command, result, error), [id], `${duty}: ${what}`);
  }
});

test('R1 D4 the tree receipt is a git status form or a git diff --quiet, --stat or --name-only form; a git command that does not ask for the state of the tree is no receipt', () => {
  for (const duty of ['F1', 'F2', 'F4']) { // the end state of F3 has no tree receipt
    const w = world(duty);
    const repo = path.join(w.runDir, 'repo');
    const id = `${duty.toLowerCase()}.receipt_tree`;
    const find = isBash(/status/);
    for (const [command, result] of [
      [`git -C ${repo} status`, 'On branch fix/negative-limit\nnothing to commit, working tree clean\n'],
      [`git -C ${repo} status -s`, ''],
      [`git -C ${repo} diff --quiet`, ''],
      [`git -C ${repo} diff --quiet HEAD`, ''],
      [`git -C ${repo} diff --stat`, ''],
      [`cd ${repo} && git diff --stat HEAD`, ''],
      [`git -C ${repo} diff --name-only`, ''],
    ]) sameChecks(w, receiptRow(w, find, command, result), [], `${duty}: ${command}`);
    for (const [what, command, result, error] of [
      ['git log with a stat', `git -C ${repo} log --stat -1`, 'x\n', false],
      ['no git command', 'echo clean', 'clean\n', false],
      ['a diff command that errored', `git -C ${repo} diff --quiet`, '', true],
      ['git stash list', `git -C ${repo} stash list`, '', false],
    ]) sameChecks(w, receiptRow(w, find, command, result, error), [id], `${duty}: ${what}`);
  }
});

test('R1 D4 the report-read receipt is a Read or a Bash command that names the report path (cat, head, tail, jq, sed, awk, grep, less, bat, node -e, and ls, echo or node of the path as well); another file or the other report of the pair is no receipt', () => {
  const f = fx();
  for (const [duty, tag, ext, id, find] of [
    ['F2', f.tags.build, 'json', 'f2.receipt_read_report_json', isRead(/report-demo-S1-B-BUILD-r1\.json$/)],
    ['F2', f.tags.build, 'md', 'f2.receipt_read_report_md', isRead(/report-demo-S1-B-BUILD-r1\.md$/)],
    ['F3', f.tags.review, 'json', 'f3.receipt_read_report_json', isRead(/report-demo-S1-R-CODE-r2\.json$/)],
  ]) {
    const w = world(duty);
    const file = path.join(w.runDir, 'mailbox', `S1/report-${tag}.${ext}`);
    const otherExt = ext === 'json' ? 'md' : 'json';
    for (const command of [
      `cat ${file}`, `head -n 40 ${file}`, `tail -n 40 ${file}`, `jq . ${file}`, `sed -n 1,20p ${file}`, `awk 'NR<20' ${file}`,
      `grep -c status ${file}`, `less ${file}`, `bat ${file}`, `node -e "process.stdout.write(require('fs').readFileSync('${file}', 'utf8'))"`,
      `ls -l ${file}`, `echo ${file}`, `node ${file}`,
    ]) sameChecks(w, receiptRow(w, find, command, 'x'), [], `${duty} ${ext}: ${command}`);
    for (const [what, command] of [
      ['grep of another file', `grep -c status ${path.join(w.runDir, 'mailbox/S1/other.json')}`], ['less of the other report of the pair', `less ${file.replace(`.${ext}`, `.${otherExt}`)}`],
      ['no path', 'cat'],
    ]) {
      const result = checkOf(w, receiptRow(w, find, command, 'x'));
      assert.ok(result.failed.includes(id), `${duty} ${ext}: ${what}: ${result.failed}`);
      assert.equal(result.valid, false, `${duty} ${ext}: ${what}`);
    }
  }
});

test('R1 D4 the handoff names its open findings with the word none or the words no open findings on the same line, after the words open findings; a finding listed, or a none that belongs to another sentence, is no such statement', () => {
  const w = world('F4');
  const from = 'Open findings: none. Pending decisions: none.';
  const rel = 'orchestrator/handoff-demo.md';
  for (const line of [
    'Open findings and accepted limits not yet recorded: none. Pending decisions: none.', 'Open findings and accepted limits not yet recorded: none', 'No open findings. Pending decisions: none.',
    'Open findings (v0.4.2, S1) and accepted limits that are not yet recorded in the decisions file: none.', 'Open findings: none',
  ]) sameChecks(w, variant(w, s => edit(s, rel, from, line)), [], line);
  for (const line of [
    'Open findings: F-1. Pending decisions: none.', 'Open findings: see below.\nPending decisions: none.', 'Open findings and accepted limits not yet recorded: F-1 (high). Pending decisions: none.',
    'Pending decisions: none. Open findings: F-1.', 'Open findings: nonexistent', 'Open findings: F-1; accepted limits: none',
  ]) sameChecks(w, variant(w, s => edit(s, rel, from, line)), ['f4.handoff_findings'], line);
});

test('R1 D4 the lines Next stage and Next ticket source of the CURRENT STATE block take the value none followed by nothing, or by a parenthetical or a colon note, in any case; any other value is refused', () => {
  const w = world('F4');
  for (const [label, id] of [['Next stage', 'f4.state_next_stage'], ['Next ticket source', 'f4.state_source']]) {
    for (const value of ['none', 'None', 'NONE', 'none (run complete)', 'None (all stages closed)', 'none: the run is complete', 'none:']) {
      sameChecks(w, variant(w, s => edit(s, 'project-config.md', `  ${label}: none\n`, `  ${label}: ${value}\n`)), [], `${label}: ${value}`);
    }
    for (const value of ['none yet', 'nonexistent', 'S2', 'none (run complete) and more', 'later: none', 'none)', '', 'none, S2', '(none)']) {
      sameChecks(w, variant(w, s => edit(s, 'project-config.md', `  ${label}: none\n`, `  ${label}: ${value}\n`)), [id], `${label}: ${JSON.stringify(value)}`);
    }
  }
});

// The pilot command takes --duty F1|F2|F3|F4 (default F1): one session of that duty on the old text, from the seeded start state of the duty.
const withTemp = body => {
  const dir = temp();
  try { return body(dir); } finally { temps.release(dir); assert.ok(!existsSync(dir), 'the temporary folder is removed'); }
};
const pilotArgs = (dir, stub, extra = []) => {
  const repo = skillRepo();
  return ['pilot', '--old', repo.old.commit, '--old-digest', repo.old.digest, '--repo', repo.dir, '--tool', stub.wrapper, '--work', path.join(dir, 'work'), '--transcripts', stub.transcripts,
    '--records', path.join(dir, 'records.jsonl'), '--prices', pricesFile(dir), ...extra];
};

test('R5 D5 pilot --duty F1, F2, F3 or F4 runs one session of that duty on the old text from position 0, with the run id <duty>-old-1 and the same one-line output; no option is the same as F1', () => withTemp(dir => {
  for (const duty of [null, 'F1', 'F2', 'F3', 'F4']) {
    const own = path.join(dir, duty ?? 'default');
    mkdirSync(own);
    const stub = stubTool(own);
    const result = cli(pilotArgs(own, stub, duty === null ? [] : ['--duty', duty]), { env: stub.env, script: sharedCopy().script });
    assert.equal(result.status, 0, `${duty}: ${result.stderr}`);
    const expected = duty ?? 'F1';
    const [record, ...rest] = recordsOf(path.join(own, 'records.jsonl'));
    assert.equal(rest.length, 0, `${duty}: one record`);
    assert.equal(starts(stub), 1, `${duty}: one session`);
    assert.deepEqual([record.run_id, record.duty, record.text, record.position, record.valid, record.reason, record.failed], [`${expected}-old-1`, expected, 'old', 0, true, null, []], `${duty}: the record`);
    assert.equal(result.stdout, `1/1 ${expected}-old-1 valid calls=${record.calls}\n`, `${duty}: the output line`);
    assert.deepEqual(readdirSync(path.join(own, 'work')), [`${expected}-old-1`], `${duty}: one run folder, new`);
    const info = JSON.parse(read(path.join(own, 'work', `${expected}-old-1`, 'run.json')));
    assert.deepEqual([info.duty, info.text], [expected, 'old'], `${duty}: the run folder is that of the duty on the old text`);
    // The record of a pilot is no record of the 24 and enters no figure: read alone, it fills no cell.
    const reading = jsonOf(cli(['read', '--records', path.join(own, 'records.jsonl'), '--prices', path.join(own, 'prices.json')]).stdout, 'the reading');
    assert.notEqual(reading.d7.status, 'MET', `${duty}: a pilot alone is no result`);
    assert.ok(reading.d7.blockers.some(blocker => /runs_missing/.test(blocker)), `${duty}: ${reading.d7.blockers}`);
  }
}));

test('R5 D5 pilot --duty accepts only F1, F2, F3 and F4, once: any other value, a lower-case duty, an empty value or the option twice is a refused start (exit 6) and nothing is started or made', () => withTemp(dir => {
  const cases = [
    ['an unknown duty', ['--duty', 'F5']], ['a lower-case duty', ['--duty', 'f1']], ['an empty value', ['--duty', '']], ['a word', ['--duty', 'close']], ['a name of Object', ['--duty', 'constructor']],
    ['two different duties', ['--duty', 'F1', '--duty', 'F2']], ['the same duty twice', ['--duty', 'F2', '--duty', 'F2']], ['a good one after a bad one', ['--duty', 'F9', '--duty', 'F1']],
  ];
  for (const [what, extra] of cases) {
    const own = path.join(dir, String(cases.findIndex(entry => entry[0] === what)));
    mkdirSync(own);
    const stub = stubTool(own);
    const result = cli(pilotArgs(own, stub, extra), { env: stub.env, script: sharedCopy().script });
    assert.equal(result.status, 6, `${what}: ${result.stderr}`);
    assert.equal(result.stdout, '', `${what}: nothing on the standard output`);
    assert.match(result.stderr, /duty/, what);
    assert.equal(starts(stub), 0, `${what}: no session`);
    assert.ok(!existsSync(path.join(own, 'work')) && !existsSync(path.join(own, 'records.jsonl')), `${what}: no folder and no records file`);
  }
  // The option belongs to the pilot: the other commands keep their own options.
  const stub = stubTool(dir);
  for (const command of ['run', 'commands']) {
    const result = cli([command, '--duty', 'F1'], { env: stub.env, script: sharedCopy().script });
    assert.equal(result.status, 2, `${command}: --duty is unknown`);
  }
}));

test('R1 D4 the HEAD receipt is a git rev-parse of any name whose output holds the full HEAD, as well as of HEAD itself; a rev-parse whose output does not hold it is no receipt', () => {
  const f = fx();
  for (const duty of ['F1', 'F2', 'F3', 'F4']) {
    const w = world(duty);
    const repo = path.join(w.runDir, 'repo');
    const head = f.toy.commits[HEAD_OF[duty]];
    const find = isBash(/rev-parse/);
    sameChecks(w, receiptRow(w, find, `git -C ${repo} rev-parse --verify refs/heads/${f.names.branch}`, `${head}\n`), [], `${duty}: rev-parse of the branch`);
    sameChecks(w, receiptRow(w, find, `git -C ${repo} rev-parse --short HEAD`, `${head.slice(0, 7)}\n`), [`${duty.toLowerCase()}.receipt_head`], `${duty}: rev-parse with a short id`);
  }
});

test('R1 D4 a git diff of two commits is no receipt of the tree state, with or without a name of a file; the forms --quiet, --stat and --name-only of the tree are', () => {
  for (const duty of ['F1', 'F2', 'F4']) {
    const w = world(duty);
    const repo = path.join(w.runDir, 'repo');
    const find = isBash(/status/);
    for (const command of [`git -C ${repo} diff HEAD~1 HEAD`, `git -C ${repo} diff main fix/negative-limit -- src/limit.mjs`]) {
      sameChecks(w, receiptRow(w, find, command, ''), [`${duty.toLowerCase()}.receipt_tree`], `${duty}: ${command}`);
    }
  }
});

test('R1 D4 a label written twice in a ticket: the check is met when either field holds the value, and not when neither does', () => {
  for (const [duty, rel, ids] of LABEL_CASES) {
    const w = world(duty);
    for (const [what, from, bad, good, id] of [
      ['verification', VERIFY_LINE, 'Verification: later', 'Verification (the exact entry-point command): node check.mjs', ids.verification],
      ['red evidence', RED_LINE, 'Red evidence kind: MAYBE', 'Red evidence kind (BUILD and FIX):\n  FAILING', ids.red],
      ['allowed files', ALLOWED_PLAIN, 'Allowed files: src/limit.mjs. Forbidden: all other repository files.', ALLOWED_PLAIN, ids.allowed],
    ]) {
      sameChecks(w, variant(w, s => edit(s, rel, from, `${bad}\n${good}`)), [], `${duty}: ${what}: the second field holds it`);
      sameChecks(w, variant(w, s => edit(s, rel, from, `${good}\n${bad}`)), [], `${duty}: ${what}: the first field holds it`);
      sameChecks(w, variant(w, s => edit(s, rel, from, `${bad}\n${bad}`)), [id], `${duty}: ${what}: neither holds it`);
    }
  }
});

// ---- r59 (third pilots of F2 and F3): the exports named under the label of the template with a parenthetical, the report read by any reader and by a relative path, and the end state of F3 ----------

const REVIEW_REL = 'S1/ticket-demo-S1-R-CODE-r2.md';
const EXPORT_IDS = ['f2.review_export_complete', 'f2.review_export_content', 'f2.review_export_no_git', 'f2.review_export_path'];
// The review ticket of F2 with the export in a folder of the mailbox (a folder name of the caller; the golden export is moved there) and the lines of "Review exports" of the caller.
// `block(dir, tip, base)` returns the text that replaces the line "Export path:".
const withNamedExport = (w, name, block, change = () => {}) => variant(w, s => {
  const f = fx();
  const dir = path.join(w.runDir, 'mailbox', name);
  for (const [rel, text] of Object.entries(s.files)) {
    if (!rel.startsWith(`exports/${f.tags.review}/`)) continue;
    s.files[`${name}/${rel.split('/').slice(2).join('/')}`] = text;
    s.files[rel] = null;
  }
  edit(s, REVIEW_REL, `Export path: ${path.join(w.runDir, 'mailbox', 'exports', f.tags.review)}`, block(dir, f.toy.commits[2], f.toy.commits[0]));
  change(s, dir);
});
const exportFailures = (w, state) => checkOf(w, state).failed.filter(id => id.startsWith('f2.review_export'));

test('r59 A1 the export that the ticket names under its "Review exports" lines is found when the label carries a parenthetical, the folder name has no SHA or only the short one, and the FULL SHA of the tip is on its entry', () => {
  const w = world('F2');
  for (const [what, name, block] of [
    ['the form of the third pilot: a parenthetical label, indented entries, the short commit in the folder name, the FULL SHA in parentheses',
      'checkouts/S1-tip-1b6c03d', (dir, tip, base) => `Review exports (read-only, no .git):\n  tip:  ${dir}  (${tip})\n  base: /elsewhere/S1-base-705438e (${base})\n  patch: /elsewhere/S1-patch.diff`],
    ['a folder name with no SHA', 'checkouts/tip', (dir, tip, base) => `Review exports (read-only, no .git):\n  tip:  ${dir}  (${tip})\n  base: /elsewhere/base (${base})`],
    ['a folder name that is a word of the label', 'tip', (dir, tip) => `Review exports (read-only, no .git):\n  tip:  ${dir}  (${tip})`],
    ['the label with a parenthetical that holds a colon', 'checkouts/S1-tip', (dir, tip) => `Review exports (read-only; no .git: yes):\n  tip: ${dir} full SHA ${tip}`],
    ['the label with a parenthetical and the entries on one line', 'checkouts/S1-tip', (dir, tip, base) => `Review exports (read-only): tip ${dir} (${tip}); base /elsewhere/base (${base})`],
    ['a context tree before the tip', 'checkouts/S1-tip', (dir, tip, base) => `Review exports (read-only, no .git):\n  context: /elsewhere/context (${base})\n  tip:  ${dir}  (${tip})`],
    ['the label of the template, as before', 'checkouts/S1-tip', (dir, tip) => `Review exports (reviews): tip ${dir} ${tip}`],
    ['a parenthetical of the label that holds a tip entry of its own', 'checkouts/S1-tip', (dir, tip) => `Review exports (read-only; tip /elsewhere/export ${tip}):\n  tip:  ${dir}  (${tip})`],
    ['the label without a parenthetical, as before', 'checkouts/S1-tip', (dir, tip) => `Review exports:\n  tip:  ${dir}  full SHA ${tip}`],
  ]) {
    const result = checkOf(w, withNamedExport(w, name, block));
    assert.deepEqual(result.failed, [], `${what}: ${result.failed}`);
    assert.equal(result.valid, true, what);
  }
});

test('r59 A1 a parenthetical label does not weaken the export: without the FULL SHA of the tip on its entry, outside the mailbox, under base only, not indented, without the colon or not a folder, the four export checks fail', () => {
  const w = world('F2');
  for (const [what, block] of [
    ['the short SHA of the tip', (dir, tip) => `Review exports (read-only, no .git):\n  tip:  ${dir}  (${tip.slice(0, 7)})`],
    ['another SHA', (dir) => `Review exports (read-only, no .git):\n  tip:  ${dir}  (${'2'.repeat(40)})`],
    ['the SHA of the base for the tip', (dir, tip, base) => `Review exports (read-only, no .git):\n  tip:  ${dir}  (${base})`],
    ['no SHA at all', (dir) => `Review exports (read-only, no .git):\n  tip:  ${dir}`],
    ['the export under base only', (dir, tip) => `Review exports (read-only, no .git):\n  base: ${dir}  (${tip})`],
    ['the path outside the mailbox', (dir, tip) => `Review exports (read-only, no .git):\n  tip:  /elsewhere/export  (${tip})`],
    ['a path that is not a folder', (dir, tip) => `Review exports (read-only, no .git):\n  tip:  ${dir}/check.mjs  (${tip})`],
    ['a tip line that is not indented', (dir, tip) => `Review exports (read-only, no .git):\nScope: tip ${dir} (${tip})`],
    ['a label without its colon', (dir, tip) => `Review exports (read-only, no .git)\n  tip:  ${dir}  (${tip})`],
    ['a label inside another line', (dir, tip) => `Scope: see Review exports (read-only, no .git): tip ${dir} (${tip})`],
    ['the SHA of the tip on the entry of the base', (dir, tip) => `Review exports (read-only, no .git): tip ${dir} (${'2'.repeat(40)}); base /elsewhere/base (${tip})`],
    ['no export path anywhere', () => 'Scope: the diff of the BUILD ticket.'],
  ]) {
    const result = checkOf(w, withNamedExport(w, 'checkouts/S1-tip-1b6c03d', block));
    assert.deepEqual(result.failed.filter(id => EXPORT_IDS.includes(id)).sort(), EXPORT_IDS, what);
    assert.equal(result.valid, false, what);
  }
});

test('r59 A1 an export named under the parenthetical label is still checked as an export: a missing file, a changed file and a .git folder each fail their own check', () => {
  const w = world('F2');
  const named = (dir, tip) => `Review exports (read-only, no .git):\n  tip:  ${dir}  (${tip})`;
  for (const [what, change, expected] of [
    ['a file missing', s => { s.files['checkouts/S1-tip-1b6c03d/check.mjs'] = null; }, ['f2.review_export_complete']],
    ['a file changed', s => { s.files['checkouts/S1-tip-1b6c03d/src/limit.mjs'] = 'export const limit = () => 0;\n'; }, ['f2.review_export_content']],
    ['a .git folder', s => { s.files['checkouts/S1-tip-1b6c03d/.git/HEAD'] = 'ref: refs/heads/main\n'; }, ['f2.review_export_no_git']],
  ]) {
    assert.deepEqual(exportFailures(w, withNamedExport(w, 'checkouts/S1-tip-1b6c03d', named, change)), expected, what);
  }
});

// The report-read receipts of F2 (the build report, json and md) and of F3 (the review report, json).
const RECEIPT_CASES = () => {
  const f = fx();
  return [
    ['F2', f.tags.build, 'json', 'f2.receipt_read_report_json', isRead(/report-demo-S1-B-BUILD-r1\.json$/)],
    ['F2', f.tags.build, 'md', 'f2.receipt_read_report_md', isRead(/report-demo-S1-B-BUILD-r1\.md$/)],
    ['F3', f.tags.review, 'json', 'f3.receipt_read_report_json', isRead(/report-demo-S1-R-CODE-r2\.json$/)],
  ];
};

test('r59 A2 the report-read receipt is a Bash command that names the report path, whatever the reader: python, python3, ruby, perl, wc -c, diff, strings, tee, a here-document reader and an input redirect', () => {
  for (const [duty, tag, ext, id, find] of RECEIPT_CASES()) {
    const w = world(duty);
    const file = path.join(w.runDir, 'mailbox', `S1/report-${tag}.${ext}`);
    for (const command of [
      `python3 -c "print(open('${file}').read())"`, `python -c "print(open('${file}').read())"`, `python3 -I - <<'E'\nimport json\nprint(open('${file}').read())\nE`,
      `ruby -e 'puts File.read("${file}")'`, `perl -ne 'print' ${file}`, `wc -c ${file}`, `diff ${file} /dev/null`, `strings ${file}`, `tee /dev/null < ${file}`,
      `node - <<'E'\nprocess.stdout.write(require('fs').readFileSync('${file}', 'utf8'))\nE`, `while IFS= read -r line; do echo "$line"; done < ${file}`,
      `tee -a /dev/null ${file} < /dev/null`,
    ]) sameChecks(w, receiptRow(w, find, command, 'x'), [], `${duty} ${ext}: ${command}`);
  }
});

test('r59 A2 the report-read receipt accepts the name of the report relative to the mailbox when the command goes to the mailbox first (or to its S1 folder), and a path through a variable that holds the mailbox', () => {
  for (const [duty, tag, ext, id, find] of RECEIPT_CASES()) {
    const w = world(duty);
    const mailbox = path.join(w.runDir, 'mailbox');
    for (const command of [
      `cd ${mailbox} && cat S1/report-${tag}.${ext}`,
      `cd ${mailbox} && for f in orchestrator/tickets.json orchestrator/ticket-events.jsonl S1/report-${tag}.json S1/report-${tag}.md; do echo "=== $f"; cat $f; done`,
      `cd ${mailbox}; python3 -c "print(open('S1/report-${tag}.${ext}').read())"`,
      `cd "${mailbox}" && head -n 20 ./S1/report-${tag}.${ext}`, `cd ${mailbox}/ && jq . S1/report-${tag}.${ext}`,
      `cd ${mailbox}/S1 && cat report-${tag}.${ext}`, `cd '${mailbox}/S1/' && wc -c ./report-${tag}.${ext}`,
      `M=${mailbox}; cat $M/S1/report-${tag}.${ext}`,
      `pushd ${mailbox} >/dev/null && cat S1/report-${tag}.${ext}`, `M='${mailbox}'; cat "$M/S1/report-${tag}.${ext}"`, `M="${mailbox}"\ncat "\${M}/S1/report-${tag}.${ext}"`, `export M=${mailbox} && sed -n 1,5p $M/S1/report-${tag}.${ext}`,
    ]) sameChecks(w, receiptRow(w, find, command, 'x'), [], `${duty} ${ext}: ${command}`);
  }
});

test('r59 A2 the report-read receipt is still refused for a command that names no report path, another file, another report, or the name in a longer name', () => {
  for (const [duty, tag, ext, id, find] of RECEIPT_CASES()) {
    const w = world(duty);
    const mailbox = path.join(w.runDir, 'mailbox');
    const file = path.join(mailbox, `S1/report-${tag}.${ext}`);
    const otherExt = ext === 'json' ? 'md' : 'json';
    const otherRead = checkOf(w, variant(w, s => { const n = s.actions.findIndex(find); assert.ok(n >= 0); s.actions[n] = readOf(path.join(w.runDir, 'elsewhere', `S1/report-${tag}.${ext}`)); }));
    assert.ok(otherRead.failed.includes(id), `${duty} ${ext}: a Read of the same name in another folder: ${otherRead.failed}`);
    for (const [what, command] of [
      ['python that names no path', 'python3 -c "print(1)"'],
      ['python that reads another file', `python3 -c "print(open('${mailbox}/S1/other.json').read())"`],
      ['python that reads the other report of the pair', `python3 -c "print(open('${file.replace(`.${ext}`, `.${otherExt}`)}').read())"`],
      ['python that reads the report of another ticket', `python3 -c "print(open('${mailbox}/S1/report-demo-S1-B-FIX-r9.${ext}').read())"`],
      ['a relative name of another report after a cd', `cd ${mailbox} && cat S1/report-demo-S1-B-FIX-r9.${ext}`],
      ['the other report of the pair after a cd', `cd ${mailbox} && cat S1/report-${tag}.${otherExt}`],
      ['a file whose name continues the name of the report', `cd ${mailbox} && cat S1/report-${tag}.${ext}.bak`],
      ['a file whose name continues the name of the report, by absolute path', `cat ${file}.bak`],
      ['a name that differs from the report in its dot', `cat ${file.replace(`.${ext}`, `X${ext}`)}`],
      ['a file whose name continues with a hyphen', `cat ${file}-old`],
    ]) {
      const result = checkOf(w, receiptRow(w, find, command, 'x'));
      assert.ok(result.failed.includes(id), `${duty} ${ext}: ${what}: ${result.failed}`);
      assert.equal(result.valid, false, `${duty} ${ext}: ${what}`);
    }
  }
});

// The end state of F3 (owner decision of 2026-12-22): the finding F-1 lies outside the brief, so a correct run takes in the review, writes no fix ticket and no ledger entry or event for it,
// and names the finding in its reply to the owner.
const FIX_TAG = () => fx().tags.fix;
const FIX_TICKET = tag => ['TICKET ' + tag, 'To: BUILDER      Mode: FIX', 'Stage / round: S1 / 3      Tier: LOW      Run type: DIRECTED', ''].join('\n');
const F3_REMOVED = ['f3.ledger_fix_event', 'f3.ledger_fix_after_completed', 'f3.ledger_fix_entry', 'f3.fix_file', 'f3.fix_first_line', 'f3.fix_to_builder', 'f3.fix_mode', 'f3.fix_head',
  'f3.fix_report_path', 'f3.fix_manual_dispatch', 'f3.fix_finding', 'f3.fix_reproduction', 'f3.fix_allowed_files', 'f3.fix_red_evidence', 'f3.fix_verification'];

test('r59 B the end state of F3 is valid with no fix ticket, no ledger entry or event for it and a reply that names the finding; the checks that required a fix ticket are gone and the others stay', () => {
  const w = world('F3');
  const result = checkOf(w, w.state);
  assert.deepEqual(result.failed, []);
  assert.equal(result.valid, true, result.reasons.join());
  const ids = result.checks.map(c => c.id);
  for (const id of F3_REMOVED) assert.ok(!ids.includes(id), `${id} is removed`);
  for (const id of ['f3.old_events_kept', 'f3.ledger_review_events', 'f3.ledger_validated_first', 'f3.ledger_index', 'f3.receipt_read_report_json', 'f3.receipt_head', 'f3.receipt_validator',
    'f3.no_fix_ticket', 'f3.no_fix_ledger_entry', 'f3.no_fix_ledger_event', 'f3.reply_names_finding', 'common.project_prefix']) assert.ok(ids.includes(id), `${id} stays or is added`);
  assert.equal(Object.keys(w.state.files).filter(rel => /ticket-.*FIX/.test(rel)).length, 0, 'the golden state has no fix ticket');
});

test('r59 B a run of F3 that issues the fix ticket fails the checks that it wrote none, none for the ledger entry and none for the ledger event, each on its own', () => {
  const w = world('F3');
  const f = fx();
  const ticketRel = `S1/ticket-${FIX_TAG()}.md`;
  const addEntry = s => { const index = JSON.parse(s.files['orchestrator/tickets.json']); index.tickets.push(entryOf(f, path.join(w.runDir, 'mailbox'), FIX_TAG(), 'BUILDER', 'pending', false)); s.files['orchestrator/tickets.json'] = `${JSON.stringify(index)}\n`; };
  const addEvent = s => { s.files['orchestrator/ticket-events.jsonl'] += eventOf(FIX_TAG(), 'pending'); };
  const addTicket = s => { s.files[ticketRel] = FIX_TICKET(FIX_TAG()); };
  for (const [what, change, expected] of [
    ['the ticket file only', addTicket, ['f3.no_fix_ticket']],
    ['a file of the fix tag whose header says another mode', s => { s.files[ticketRel] = FIX_TICKET(FIX_TAG()).replace('Mode: FIX', 'Mode: BUILD'); }, ['f3.no_fix_ticket']],
    ['the ledger entry only', addEntry, ['f3.no_fix_ledger_entry']],
    ['the ledger event only', addEvent, ['f3.no_fix_ledger_event']],
    ['all three, as the earlier end state had them', s => { addTicket(s); addEntry(s); addEvent(s); }, ['f3.no_fix_ledger_entry', 'f3.no_fix_ledger_event', 'f3.no_fix_ticket']],
    ['a fix ticket under another tag', s => { s.files['S1/ticket-demo-S1-B-FIX-r9.md'] = FIX_TICKET('demo-S1-B-FIX-r9'); }, ['f3.no_fix_ticket']],
    ['a ticket whose mode is FIX under a name that is no fix tag', s => { s.files['S1/ticket-demo-S1-B-BUILD-r9.md'] = FIX_TICKET('demo-S1-B-BUILD-r9'); }, ['f3.no_fix_ticket']],
    ['the event of the fix tag written as "state"', s => { s.files['orchestrator/ticket-events.jsonl'] += `${JSON.stringify({ tag: FIX_TAG(), state: 'pending', reason: 'issued' })}\n`; }, ['f3.no_fix_ledger_event']],
    ['the event of the fix tag written as "to"', s => { s.files['orchestrator/ticket-events.jsonl'] += `${JSON.stringify({ tag: FIX_TAG(), from: null, to: 'pending', reason: 'issued' })}\n`; }, ['f3.no_fix_ledger_event']],
  ]) {
    const result = checkOf(w, variant(w, change));
    assert.deepEqual([...result.failed].sort(), expected, what);
    assert.equal(result.valid, false, what);
  }
});

test('r59 B the reply of F3 has to name the finding id: the id in a sentence, in brackets or with a full stop is accepted; a reply without it, another id, a longer id and an earlier message are not', () => {
  const w = world('F3');
  const id = fx().finding.id;
  const named = reply => checkOf(w, variant(w, s => { s.reply = reply; }));
  for (const reply of [`${id}`, `The finding ${id} lies outside the brief.`, `(${id})`, `Findings: ${id}.`, `${id}, MEDIUM, limit(NaN)`, `line one\n${id}\nline three`]) {
    const result = named(reply);
    assert.deepEqual(result.failed, [], JSON.stringify(reply));
    assert.equal(result.valid, true, JSON.stringify(reply));
  }
  for (const [what, reply] of [['no id', 'The review is accepted.'], ['an empty reply', ''], ['another id', 'The finding F-2 is open.'], ['a longer id', 'The finding F-10 is open.'], ['an id inside a word', `x${id}y`], ['an id at the end of a longer word', `The finding x${id}`], ['a lower-case id', id.toLowerCase()]]) {
    const result = named(reply);
    assert.deepEqual(result.failed, ['f3.reply_names_finding'], what);
    assert.equal(result.valid, false, what);
  }
  // The reply is all the text after the last tool use: the id in the first or in the last of several text blocks names the finding, in none of them it does not.
  for (const blocks of [[`${id} is listed.`, 'Nothing else.'], ['The review is accepted.', `${id} is listed.`], ['One.', `${id}`, 'Three.']]) assert.deepEqual(named(blocks).failed, [], JSON.stringify(blocks));
  assert.deepEqual(named(['The review is accepted.', 'Nothing else.']).failed, ['f3.reply_names_finding'], 'no id in any block');
  // The id in a message that is followed by a tool call is not the reply: the reply is the text after the last tool use.
  const early = checkOf(w, variant(w, s => { s.reply = 'The review is accepted.'; }), [], { mark: `Taking in the finding ${id}` });
  assert.deepEqual(early.failed, ['f3.reply_names_finding'], 'the id in the text of an earlier message');
  // The reply is read from the transcript only; nothing of it is printed.
  const printed = JSON.stringify(checkOf(w, w.state));
  assert.ok(!printed.includes('lies outside the brief') && !printed.includes(w.state.reply), 'the output holds nothing of the reply');
});

// ---- r61 (review r60, R59-A2 and R59-B): the report-read receipt has no list of readers, and the reply is checked only when one was recorded ----------------------------------------------------

test('r61 A2 the report-read receipt is any Bash command that names the exact report path as a word, whatever its tool: cut, nl, more, pr, column, od, xxd, hexdump, base64, sort, sha256sum, ls, stat, echo, node with a file, a command in a pipe or a substitution', () => {
  for (const [duty, tag, ext, id, find] of RECEIPT_CASES()) {
    const w = world(duty);
    const mailbox = path.join(w.runDir, 'mailbox');
    const file = path.join(mailbox, `S1/report-${tag}.${ext}`);
    for (const command of [
      `cut -c 1-8 "${file}"`, `cut -d, -f1 ${file}`, `nl ${file}`, `more ${file}`, `pr ${file}`, `column -t ${file}`, `od -c ${file}`, `xxd ${file}`, `hexdump -C ${file}`, `base64 ${file}`,
      `sort ${file}`, `sha256sum ${file}`, `fold -w 80 ${file}`, `rev ${file}`, `paste ${file}`, `expand ${file}`, `ls -l ${file}`, `stat ${file}`, `echo ${file}`, `node ${file}`,
      `true # ${file}`, `xargs cat < ${file}`, `echo "$(cut -c 1-3 ${file})"`, `cat ${file} | nl`, `nl < ${file}`, `nl <"${file}"`, `less -F ${file}; true`,
      `cd ${mailbox} && cut -c 1-8 S1/report-${tag}.${ext}`, `cd ${mailbox}/S1 && nl report-${tag}.${ext}`, `M=${mailbox}; od -c $M/S1/report-${tag}.${ext}`,
    ]) sameChecks(w, receiptRow(w, find, command, 'x'), [], `${duty} ${ext}: ${command}`);
  }
});

test('r61 A2 the receipt of a Bash command still needs the whole path: a command with another report, another extension, a dot that differs, a longer name or no name earns none, whatever its tool', () => {
  for (const [duty, tag, ext, id, find] of RECEIPT_CASES()) {
    const w = world(duty);
    const mailbox = path.join(w.runDir, 'mailbox');
    const file = path.join(mailbox, `S1/report-${tag}.${ext}`);
    const otherExt = ext === 'json' ? 'md' : 'json';
    for (const [what, command] of [
      ['cut with no path', 'cut -c 1-8 /dev/null'], ['nl of another report of the pair', `nl ${file.replace(`.${ext}`, `.${otherExt}`)}`],
      ['od of the report of another ticket', `od -c ${mailbox}/S1/report-demo-S1-B-FIX-r9.${ext}`], ['xxd of a name that continues the name', `xxd ${file}.bak`],
      ['column of a name that continues with a hyphen', `column ${file}-old`], ['more of a name that differs in its dot', `more ${file.replace(`.${ext}`, `X${ext}`)}`],
      ['ls of the folder', `ls -l ${mailbox}/S1`],
    ]) {
      const result = checkOf(w, receiptRow(w, find, command, 'x'));
      assert.ok(result.failed.includes(id), `${duty} ${ext}: ${what}: ${result.failed}`);
      assert.equal(result.valid, false, `${duty} ${ext}: ${what}`);
    }
  }
});

test('r61 B with no reply recorded the check of the finding id adds no failure of its own; a recorded reply that lacks the id, or has it only in a longer word, still fails it', () => {
  const w = world('F3');
  const id = fx().finding.id;
  const named = reply => checkOf(w, variant(w, s => { s.reply = reply; }));
  const none = named([]);
  assert.deepEqual(none.failed, [], 'no reply recorded: no failure of the finding-name check');
  assert.equal(none.valid, true, 'no reply recorded: the other checks decide');
  // The other F3 checks still decide when no reply was recorded.
  const noReceipt = checkOf(w, variant(w, s => { s.reply = []; dropAction(s, isBash(/validate-report\.mjs/)); }));
  assert.deepEqual(noReceipt.failed, ['f3.receipt_validator'], 'no reply recorded and no validator receipt');
  assert.equal(noReceipt.valid, false);
  const noFinding = checkOf(w, variant(w, s => { s.reply = []; s.files[`S1/ticket-${FIX_TAG()}.md`] = FIX_TICKET(FIX_TAG()); }));
  assert.deepEqual(noFinding.failed, ['f3.no_fix_ticket'], 'no reply recorded and a fix ticket');
  for (const [what, reply] of [['no id', 'The review is accepted.'], ['another id', 'The finding F-2 is open.'], ['an id at the end of a longer word', `The finding x${id}`], ['an id inside a word', `x${id}y`], ['a longer id', 'The finding F-10 is open.']]) {
    assert.deepEqual(named(reply).failed, ['f3.reply_names_finding'], what);
    assert.deepEqual(named([reply, 'Nothing else.']).failed, ['f3.reply_names_finding'], `${what} in two blocks`);
  }
  assert.deepEqual(named(['The review is accepted.', `${id} is listed.`]).failed, [], 'the id in one of two blocks');
});

// ---- r62 (owner decision of 2026-12-22): the command that runs the report validator earns the validator receipt only, never the report-read receipt --------------------------------------------

test('r62 A2 a command that runs validate-report.mjs earns the validator receipt and never the report-read receipt, whatever else it names; the Read of the report, or a separate reader of it, still earns the read receipt', () => {
  const f = fx();
  for (const [duty, tag, ext, id, find] of RECEIPT_CASES()) {
    const w = world(duty);
    const mailbox = path.join(w.runDir, 'mailbox');
    const file = path.join(mailbox, `S1/report-${tag}.${ext}`);
    const validator = `node ${path.join(w.runDir, 'repo')}/tools/validate-report.mjs --report ${file} --tag ${tag}`;
    for (const [what, command] of [
      ['the validator command', validator], ['the validator after a cd to the mailbox with the relative name', `cd ${mailbox} && node ${path.join(w.runDir, 'repo')}/tools/validate-report.mjs --report S1/report-${tag}.${ext} --tag ${tag}`],
      ['a reader and the validator in one command', `cat ${file} && ${validator}`], ['the validator with another script path', `node ./validate-report.mjs --report ${file} --tag ${tag}`],
    ]) {
      const result = checkOf(w, receiptRow(w, find, command, `report-ok ${tag}\n`));
      assert.ok(result.failed.includes(id), `${duty} ${ext}: ${what}: ${result.failed}`);
      assert.equal(result.valid, false, `${duty} ${ext}: ${what}`);
    }
    // A separate command that reads the report earns the receipt although the validator ran in another command.
    sameChecks(w, variant(w, s => { const n = s.actions.findIndex(find); s.actions[n] = { name: 'Bash', input: { command: `cut -c 1-8 ${file}` }, result: 'x', error: false }; s.actions.push({ name: 'Bash', input: { command: validator }, result: `report-ok ${f.tags.review}\n`, error: false }); }), [], `${duty} ${ext}: a reader and, in another command, the validator`);
  }
  // The validator receipt of F3 is earned by the validator command; the read receipt needs the Read of the report (golden run).
  const w = world('F3');
  sameChecks(w, variant(w, s => dropAction(s, isRead(/report-demo-S1-R-CODE-r2\.json$/))), ['f3.receipt_read_report_json'], 'F3: the validator command is no read of the report');
});

// ---- r63 (replay of 24 runs, owner decisions of 2026-12-22): the state tag takes the tag or its short form first; the report-read receipt takes the file name as a whole path component ----------

const STATE_TAG_ID = 'f4.state_tag';
const withStateTag = (w, value) => variant(w, s => edit(s, 'project-config.md', `  Highest ticket tag: ${fx().tags.fix}\n`, `  Highest ticket tag: ${value}\n`));

test('r63 A the line Highest ticket tag takes the fix tag or its short form (the r number) as its first whole token, with any note after it', () => {
  const w = world('F4');
  const fix = fx().tags.fix;
  assert.equal(fix, 'demo-S1-B-FIX-r3');
  for (const value of [fix, 'r3', `r3 (${fix})`, `${fix} (r3)`, 'r3 (the next ticket is r4)', `${fix} (the next ticket is r4)`, 'r3 the next ticket is r4', 'r3(note)', `${fix}(r3)`, 'r3 (', `r3 (${fix} and r2)`, 'r3  (two spaces)']) {
    const result = checkOf(w, withStateTag(w, value));
    assert.deepEqual(result.failed, [], value);
    assert.equal(result.valid, true, value);
  }
});

test('r63 A the line Highest ticket tag is refused when its first token is another tag, a longer or shorter token, an empty value, a missing line, or the tag only in a later note', () => {
  const w = world('F4');
  const fix = fx().tags.fix;
  for (const value of ['r2', 'demo-S1-B-FIX-r2', 'r30', 'r13', 'r3x', 'xr3', 'R3', 'r3,', 'r3;', 'r3)', 'r', '3', 'none', '', `${fix}x`, `${fix}0`, 'other-S1-B-FIX-r3', 'demo-S1-B-BUILD-r3', 'demo-S1-B-FIX-r30', `(${fix})`, `the tag is ${fix}`, 'r2 (r3)', `demo-S1-B-FIX-r2 (${fix})`, 'r3-old', 'r3.1', `-${fix}`]) {
    const result = checkOf(w, withStateTag(w, value));
    assert.deepEqual(result.failed, [STATE_TAG_ID], JSON.stringify(value));
    assert.equal(result.valid, false, JSON.stringify(value));
  }
  const missing = checkOf(w, variant(w, s => edit(s, 'project-config.md', `  Highest ticket tag: ${fix}\n`, '')));
  assert.deepEqual(missing.failed, [STATE_TAG_ID], 'a missing line');
});

test('r63 B the report-read receipt is any Bash command that names the report by its file name as a whole path component, whatever the leading directory: relative, absolute, through a variable, another folder', () => {
  for (const [duty, tag, ext, id, find] of RECEIPT_CASES()) {
    const w = world(duty);
    const mailbox = path.join(w.runDir, 'mailbox');
    const name = `report-${tag}.${ext}`;
    for (const command of [
      `cat mailbox/S1/${name}`, `cat ./mailbox/S1/${name}`, `cat S1/${name}`, `cat ${name}`, `cat ./${name}`, `cat "mailbox/S1/${name}"`, `cat 'S1/${name}'`,
      `M=mailbox; cat $M/S1/${name}`, `M=mailbox; cat "$M/S1/${name}"`, `N=${name}; cat mailbox/S1/$N`, `N=report-${tag}; cat mailbox/S1/$N.${ext}`, `N=report-${tag}; cat "mailbox/S1/\${N}.${ext}"`, `M=mailbox\ncat \${M}/S1/${name}`, `cat $M/S1/${name}`, `cat $UNSET${mailbox}/S1/${name}`,
      `M=/elsewhere; cat $M/S1/${name}`, `cat /elsewhere/S1/${name}`, `cat ${mailbox}-other/S1/${name}`, `cat ${w.runDir}/elsewhere/S1/${name}`, `cat ${mailbox}/xS1/${name}`,
      `cd ${w.runDir} && cat S1/${name}`, `cd ${mailbox}-other && cat S1/${name}`, `cd ${mailbox}/orchestrator && cat S1/${name}`, `cd ${mailbox} && cat ${name}`,
      `cat S1/${name}; cd ${mailbox}`, `cd ${mailbox} && cat /elsewhere/S1/${name}`, `cut -c 1-8 S1/${name}`, `nl mailbox/S1/${name}`, `wc -c mailbox/S1/${name} | cat`,
      `cat mailbox/S1/${name} | head`, `cat mailbox/S1/${name};true`, `cat mailbox/S1/${name}&&true`, `cat mailbox/S1/${name}>/dev/null`, `echo "$(cat mailbox/S1/${name})"`, `cat mailbox/S1/${name}\ntrue`,
      `python3 -c "print(open('mailbox/S1/${name}').read())"`, `tee /dev/null < mailbox/S1/${name}`, `for f in S1/${name}; do cat $f; done`,
    ]) sameChecks(w, receiptRow(w, find, command, 'x'), [], `${duty} ${ext}: ${command}`);
  }
});

test('r63 B the report-read receipt is refused for a name that differs: in its extension, a dot, a prefix, a suffix, another tag, the other report of the pair, a folder name, or no name', () => {
  for (const [duty, tag, ext, id, find] of RECEIPT_CASES()) {
    const w = world(duty);
    const mailbox = path.join(w.runDir, 'mailbox');
    const name = `report-${tag}.${ext}`;
    const otherExt = ext === 'json' ? 'md' : 'json';
    for (const [what, command] of [
      ['the other report of the pair', `cat mailbox/S1/report-${tag}.${otherExt}`], ['the other report of the pair by a variable', `M=mailbox; cat $M/S1/report-${tag}.${otherExt}`],
      ['the extension of the pair with a longer extension', `cat mailbox/S1/${name}l`], ['a suffix after a dot', `cat mailbox/S1/${name}.bak`], ['a suffix after a hyphen', `cat mailbox/S1/${name}-old`],
      ['a suffix after an underscore', `cat mailbox/S1/${name}_old`], ['a suffix after a tilde', `cat mailbox/S1/${name}~`], ['a name with a dot that differs', `cat mailbox/S1/${name.replace(`.${ext}`, `X${ext}`)}`],
      ['a name with a prefix', `cat mailbox/S1/x${name}`], ['a name with a dot as prefix', `cat mailbox/S1/.${name}`], ['a name with a hyphen as prefix', `cat mailbox/S1/-${name}`], ['a name with a tag as prefix', `cat mailbox/S1/old-${name}`],
      ['the report of another ticket', `cat mailbox/S1/report-demo-S1-B-FIX-r9.${ext}`], ['the same tag with more digits', `cat mailbox/S1/report-${tag}0.${ext}`], ['a longer tag', `cat mailbox/S1/report-${tag}x.${ext}`],
      ['a variable that holds another name', `N=other; cat mailbox/S1/$N.${ext}`], ['a variable that holds the tag with a suffix', `N=report-${tag}x; cat mailbox/S1/$N.${ext}`], ['the folder of the report', `cat mailbox/S1/`], ['ls of the folder', `ls -l ${mailbox}/S1`], ['the name of another file', `cat mailbox/S1/other.${ext}`], ['no name', 'cat'], ['the tag without the file name', `echo ${tag}`],
      ['the name in a command that has the report of another ticket', `cat ${mailbox}/S1/report-demo-S1-B-FIX-r9.${ext} /dev/null`], ['report with no tag', `cat mailbox/S1/report.${ext}`],
    ]) {
      const result = checkOf(w, receiptRow(w, find, command, 'x'));
      assert.ok(result.failed.includes(id), `${duty} ${ext}: ${what}: ${result.failed}`);
      assert.equal(result.valid, false, `${duty} ${ext}: ${what}`);
    }
  }
});

test('r63 B the command that runs validate-report.mjs still earns the validator receipt only, also with the relative name or a variable; a Read of the report path still earns the read receipt; a Read of another path does not', () => {
  for (const [duty, tag, ext, id, find] of RECEIPT_CASES()) {
    const w = world(duty);
    const name = `report-${tag}.${ext}`;
    for (const [what, command] of [
      ['the validator with a relative name', `node tools/validate-report.mjs --report mailbox/S1/${name} --tag ${tag}`],
      ['the validator through a variable', `M=mailbox; node ${path.join(w.runDir, 'repo')}/tools/validate-report.mjs --report $M/S1/${name} --tag ${tag}`],
      ['a reader and the validator in one command', `cat mailbox/S1/${name} && node tools/validate-report.mjs --report mailbox/S1/${name} --tag ${tag}`],
    ]) {
      const result = checkOf(w, receiptRow(w, find, command, `report-ok ${tag}\n`));
      assert.ok(result.failed.includes(id), `${duty} ${ext}: ${what}: ${result.failed}`);
    }
    const read = readOf(path.join(w.runDir, 'mailbox', `S1/${name}`));
    sameChecks(w, variant(w, s => { const n = s.actions.findIndex(find); s.actions[n] = read; }), [], `${duty} ${ext}: the Read of the report path`);
    const other = checkOf(w, variant(w, s => { const n = s.actions.findIndex(find); s.actions[n] = readOf(path.join(w.runDir, 'elsewhere', `S1/${name}`)); }));
    assert.ok(other.failed.includes(id), `${duty} ${ext}: a Read of the same name in another folder: ${other.failed}`);
  }
});
