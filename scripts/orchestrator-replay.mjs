#!/usr/bin/env node
// Orchestrator replay runner, v0.4.2 stage S1, ticket B3 (issue #25). Node 22, no dependency.
//
// The replay measures a frozen workload on two immutable texts of the orchestrator skill (the v0.4.1 text and the v0.4.2 candidate, each given by FULL
// commit and skill-tree digest): four duties (F1 write a ticket, F2 take in a builder report, F3 take in a review with one MEDIUM finding, F4 close a
// stage), each a fresh headless session of one tool, three runs of each duty on each text, alternating A, B, A, B, A, B. This file is the runner; the
// fixture it runs (the toy repository, the data of the start states, the argv, the manifest) is scripts/fixtures/orchestrator-replay/. Tests use a stub
// tool only; the owner starts the real one (docs/ci.md, "Orchestrator replay runner").
//
// Commands: manifest (--write | --verify), toy, prepare, check, settings-check, stage, commands, run, pilot, read.
// Exit codes: 0 done; 1 `check` found the run invalid; 2 usage; 3 an input cannot be read or is not what it must be; 6 the start is refused (manifest, text,
// tool version, settings, a folder that is not new); 7 the tool failed, so the sequence stopped (no sandbox, no run).
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';

const STATUS = { invalid: 1, usage: 2, input: 3, refused: 6, tool: 7 };
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const FIXTURE_DIR = path.join(HERE, 'fixtures', 'orchestrator-replay');
const MANIFEST = path.join(FIXTURE_DIR, 'MANIFEST.sha256');
const RECORD_FORMAT = 'acoder-replay-run/1';
const PRICE_UNIT = 'USD per million tokens';
const PRICE_KEYS = ['input', 'output', 'cache_write_5m', 'cache_write_1h', 'cache_read'];
const FULL = /^[0-9a-f]{40}$/;
const SYNTHETIC = '<synthetic>';
// The model id of a call as the records and the check may print it: the closed pattern of the dispatch helper. Any other value, whatever a transcript holds in
// that field, is printed as the fixed placeholder and its calls are counted under it.
const MODEL_ID = /^[a-z0-9][a-z0-9.-]{0,63}$/;
const UNRECOGNIZED = 'unrecognized';
const SKILL_DIR = 'skills/acoder-orchestrator';
const ROLES = { build: 'BUILDER', review: 'REVIEWER', fix: 'BUILDER' };
const TEXTS = ['old', 'new'];

class Refusal extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const refuse = (status, message) => { throw new Refusal(status, message); };
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const readText = (file, what) => { try { return readFileSync(file, 'utf8'); } catch { return refuse(STATUS.input, `${what} cannot be read`); } };
const readJson = (file, what) => { try { return JSON.parse(readText(file, what)); } catch (error) { return error instanceof Refusal ? refuse(error.status, error.message) : refuse(STATUS.input, `${what} is not JSON`); } };
const fixture = () => readJson(path.join(FIXTURE_DIR, 'fixture.json'), 'the fixture');
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_OPTIONAL_LOCKS: '0' };
const git = (repo, ...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', env: GIT_ENV, maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] });
const median = numbers => {
  const sorted = [...numbers].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const round9 = value => Number(value.toFixed(9));
const whole = value => Number.isSafeInteger(value) && value >= 0;

// ---- Arguments --------------------------------------------------------------------------------------------------------------

const VALUE_FLAGS = {
  manifest: [], toy: ['--out', '--upto'], prepare: ['--duty', '--text', '--commit', '--repo', '--run-dir', '--session-id'],
  check: ['--duty', '--run-dir', '--transcript', '--result'], 'settings-check': ['--settings', '--run-dir'], stage: ['--duty', '--out'],
  commands: ['--old', '--old-digest', '--new', '--new-digest', '--repo', '--work', '--transcripts', '--records', '--prices', '--tool'],
  run: ['--old', '--old-digest', '--new', '--new-digest', '--repo', '--work', '--transcripts', '--records', '--prices', '--tool'],
  pilot: ['--old', '--old-digest', '--repo', '--work', '--transcripts', '--records', '--prices', '--tool'],
  read: ['--records', '--prices', '--resolutions'],
};
const BOOLEAN_FLAGS = { manifest: ['--write', '--verify'] };

function parseArguments(argv) {
  const [command, ...rest] = argv;
  if (command === undefined || !Object.hasOwn(VALUE_FLAGS, command)) return refuse(STATUS.usage, `usage: orchestrator-replay.mjs <${Object.keys(VALUE_FLAGS).join('|')}> [options]`);
  const options = { command };
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i];
    if ((BOOLEAN_FLAGS[command] ?? []).includes(flag)) { options[flag.slice(2)] = true; continue; }
    if (!VALUE_FLAGS[command].includes(flag)) return refuse(STATUS.usage, `unknown option ${flag} for ${command}`);
    if (i + 1 >= rest.length || rest[i + 1].startsWith('--')) return refuse(STATUS.usage, `${flag} needs a value`);
    options[flag.slice(2).replaceAll('-', '_')] = rest[++i];
  }
  return options;
}
const need = (options, ...names) => { for (const name of names) if (options[name] === undefined) refuse(STATUS.usage, `--${name.replaceAll('_', '-')} is required for ${options.command}`); };

// ---- The manifest -----------------------------------------------------------------------------------------------------------

const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(entry => (entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]));
const posix = file => path.relative(ROOT, file).split(path.sep).join('/');

function manifestNames() {
  return [...walk(FIXTURE_DIR).filter(file => file !== MANIFEST).map(posix), posix(fileURLToPath(import.meta.url))].sort();
}
const manifestText = () => manifestNames().map(name => `${sha256(readFileSync(path.join(ROOT, name)))}  ${name}`).join('\n') + '\n';

function verifyManifest() {
  if (!existsSync(MANIFEST)) refuse(STATUS.refused, 'manifest: MANIFEST.sha256 is missing');
  const listed = new Map();
  for (const line of readFileSync(MANIFEST, 'utf8').split('\n').filter(Boolean)) {
    const match = /^([0-9a-f]{64}) {2}(\S+)$/.exec(line);
    if (match === null) refuse(STATUS.refused, 'manifest: MANIFEST.sha256 has a line that is not "<sha256>  <path>"');
    listed.set(match[2], match[1]);
  }
  const names = manifestNames();
  const differing = [
    ...names.filter(name => listed.get(name) !== sha256(readFileSync(path.join(ROOT, name)))),
    ...[...listed.keys()].filter(name => !names.includes(name)),
  ];
  if (differing.length > 0) refuse(STATUS.refused, `manifest differs from the fixture and the runner: ${[...new Set(differing)].sort().join(', ')}`);
  return sha256(readFileSync(MANIFEST));
}

// ---- The toy repository and the skill copy ----------------------------------------------------------------------------------

function buildToy(destination, upto) {
  try {
    execFileSync('sh', [path.join(FIXTURE_DIR, 'build-toy-repo.sh'), destination, String(upto)], { env: GIT_ENV, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) { refuse(STATUS.refused, `the toy repository could not be built: ${String(error.stderr ?? error.message).trim().split('\n')[0]}`); }
  return git(destination, 'log', '--format=%H', '--reverse').trim().split('\n');
}

// The text of one side: a FULL commit and the digest of its skill tree, taken from the repository by `git rev-parse <commit>:skills/acoder-orchestrator`.
function resolveText(repo, commit, digest, label) {
  if (!FULL.test(commit ?? '')) refuse(STATUS.refused, `${label}: the commit must be a full 40-digit id`);
  if (!FULL.test(digest ?? '')) refuse(STATUS.refused, `${label}: the skill-tree digest must be a full 40-digit id`);
  let found;
  try { found = git(repo, 'rev-parse', '--verify', `${commit}^{commit}`).trim(); } catch { return refuse(STATUS.refused, `${label}: the repository has no commit ${commit}`); }
  if (found !== commit) refuse(STATUS.refused, `${label}: ${commit} is not a commit id`);
  let tree;
  try { tree = git(repo, 'rev-parse', `${commit}:${SKILL_DIR}`).trim(); } catch { return refuse(STATUS.refused, `${label}: the commit has no ${SKILL_DIR}`); }
  if (tree !== digest) refuse(STATUS.refused, `${label}: the skill-tree digest of ${commit} is ${tree}, not ${digest}`);
  return { commit, digest };
}

function extractSkill(repo, commit, destination) {
  const archive = spawnSync('git', ['-C', repo, 'archive', '--format=tar', commit, SKILL_DIR], { env: GIT_ENV, maxBuffer: 1 << 28 });
  if (archive.status !== 0) refuse(STATUS.refused, 'git archive of the skill text failed');
  const staging = `${destination}.staging`;
  mkdirSync(staging);
  const unpacked = spawnSync('tar', ['-x', '-C', staging], { input: archive.stdout });
  if (unpacked.status !== 0) refuse(STATUS.refused, 'the skill archive could not be unpacked');
  renameSync(path.join(staging, SKILL_DIR), destination);
  rmSync(staging, { recursive: true, force: true });
}

// The copy is the tree: every blob of `git ls-tree -r <commit>:skills/acoder-orchestrator` is in the copy with the same git object id, and nothing else is.
function skillMatchesTree(repo, commit, copy) {
  const expected = new Map();
  for (const line of git(repo, 'ls-tree', '-r', `${commit}:${SKILL_DIR}`).split('\n').filter(Boolean)) {
    const [meta, name] = line.split('\t');
    expected.set(name, meta.split(' ')[2]);
  }
  const files = walk(copy).map(file => path.relative(copy, file).split(path.sep).join('/'));
  if (files.length !== expected.size) return false;
  return files.every(name => {
    const bytes = readFileSync(path.join(copy, name));
    return expected.get(name) === createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
  });
}

// What git alone creates and removes under .git of a repository, by name relative to the repository (posix). These are left out of the integrity digest;
// every other name stays in it, so a change of tracked content, HEAD, refs, objects, hooks or configuration is still noticed.
//  - a lock file: git never names a ref or a file it keeps with the suffix .lock, so index.lock, HEAD.lock, packed-refs.lock, refs/**/<name>.lock,
//    objects/maintenance.lock and gc.log.lock are all locks;
//  - a temporary file under .git/objects: tmp_obj_*, tmp_pack_*, tmp_idx_* and tmp_rev_* (prefix tmp_), and the temporary packs of a repack (prefix .tmp-);
//  - the state of a gc: .git/gc.pid and .git/gc.log.
// Nothing else is transient: not a name that only looks alike, not a name outside the .git of the repository, not a nested .git.
const GIT_TRANSIENT = [
  rel => rel.endsWith('.lock'),
  rel => rel.startsWith('.git/objects/') && /^(?:tmp_|\.tmp-)/.test(rel.slice(rel.lastIndexOf('/') + 1)),
  rel => rel === '.git/gc.pid' || rel === '.git/gc.log',
];
const transientGit = rel => rel.startsWith('.git/') && GIT_TRANSIENT.some(rule => rule(rel));

// An entry that was listed and is gone when it is opened (the error is ENOENT and the entry itself no longer exists). A link whose target is gone but
// that stays is not vanished: its error stays.
function vanished(error, file) {
  if (error?.code !== 'ENOENT') return false;
  try { lstatSync(file); return false; } catch (inner) { return inner?.code === 'ENOENT'; }
}

// The files of a folder with their digests (symbolic links by target); a regular file is its mode class, `x` when any executable bit is set and `-` when none
// is (the one bit that git records and that a run can change without changing a byte), then the digest of its bytes. `.git/index` is left out because a
// read-only `git status` may refresh it.
// With `repository` the transient names of git (above) are left out too, by name and before they are opened. An entry that vanishes while the tree
// is read is left out. `afterList(folder)` is a hook of the tests, called after a folder is listed and before its entries are read.
export function hashTree(dir, { repository = false, afterList = null } = {}) {
  const out = {};
  const visit = current => {
    const entries = readdirSync(current, { withFileTypes: true });
    if (afterList !== null) afterList(current);
    for (const entry of entries) {
      const file = path.join(current, entry.name);
      const rel = path.relative(dir, file).split(path.sep).join('/');
      if (rel === '.git/index' || (repository && transientGit(rel))) continue;
      try {
        if (entry.isSymbolicLink()) out[rel] = `link:${path.relative(dir, realpathSync(file))}`;
        else if (entry.isDirectory()) { out[`${rel}/`] = 'dir'; visit(file); } else {
          const executable = (lstatSync(file).mode & 0o111) !== 0;
          out[rel] = `${executable ? 'x' : '-'}:${sha256(readFileSync(file))}`;
        }
      } catch (error) {
        if (!vanished(error, file)) throw error;
        for (const name of Object.keys(out)) if (name === rel || name.startsWith(`${rel}/`)) delete out[name];
      }
    }
  };
  if (existsSync(dir)) visit(dir);
  return out;
}

// ---- The settings of a session ----------------------------------------------------------------------------------------------

function settingsFor(runDir) {
  return {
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
  };
}

// No sandbox, no run: the settings must be the frozen table for this run folder. The problems are named; any other difference is one more problem.
function settingsProblems(settings, runDir) {
  const problems = [];
  const sandbox = settings?.sandbox;
  if (sandbox?.enabled !== true) problems.push('the sandbox is not enabled');
  if (sandbox?.failIfUnavailable !== true) problems.push('the sandbox is optional');
  if (sandbox?.allowUnsandboxedCommands !== false) problems.push('unsandboxed commands are allowed');
  if (!isDeepStrictEqual(sandbox?.filesystem?.allowWrite, [`${runDir}/mailbox`])) problems.push('the write boundary is not the mailbox folder alone');
  const allow = settings?.permissions?.allow;
  if (!Array.isArray(allow) || allow.filter(rule => /^(Edit|Write|MultiEdit)\(/.test(rule)).some(rule => rule !== `Edit(/${runDir}/mailbox/**)`)) problems.push('an edit permission is wider than the mailbox folder');
  const deny = settings?.permissions?.deny;
  if (!Array.isArray(deny) || !['Task', 'Agent'].every(rule => deny.includes(rule))) problems.push('a child session is not denied');
  if (!isDeepStrictEqual(sandbox?.network?.allowedDomains, [])) problems.push('the network is not closed');
  if (problems.length === 0 && !isDeepStrictEqual(settings, settingsFor(runDir))) problems.push('the settings differ from the frozen table');
  return problems;
}

// ---- Rendering the start states, from data, at run time (no fixture file is a ticket or a report) -----------------------------

const ledgerOf = (fx, events) => {
  const tags = [...new Set(events.map(([key]) => key))];
  return tags.map(key => ({ key, state: events.filter(([k]) => k === key).at(-1)[1] }));
};

function renderStart(duty, ctx) {
  const { fx, mailbox, repo } = ctx;
  const commits = fx.toy.commits;
  const branch = fx.names.branch;
  const handoff = `${mailbox}/orchestrator/handoff-${fx.names.slug}.md`;
  const start = fx.starts[duty];
  const tag = key => fx.tags[key];
  const files = {};
  const brief = [
    'OBJECTIVE BRIEF demo rev1 (confirmed by the owner)', '', `Objective: ${fx.names.objective}`, '',
    'Definition of done:', '1. limit(-1) throws a RangeError.', '2. limit(0) and limit(5) keep returning their argument.', '',
    'Scope: src/limit.mjs and tests/limit.test.mjs. Exclusions: every other file.', 'Stage: S1 (LOW).', '',
  ].join('\n');
  files['orchestrator/brief-demo-rev1.md'] = brief;
  files['orchestrator/handoff-demo.md'] = [
    '# Handoff demo (resume state)', 'Run: DIRECTED; brief revision 1; objective: reject negative integer limits.',
    `Branch: ${branch}. HEAD: ${commits[0]}. Tree: clean.`, 'Last closed stage: none. Next stage: S1.', 'Next ticket source: brief revision 1, statements 1 and 2.',
    'Open findings: none. Pending decisions: none.', `Mailbox: ${mailbox}/`, 'Verification: node check.mjs', 'Highest tag: none', 'Process: Plan-first no; bundled review no; mechanical confirmation yes.', '',
  ].join('\n');
  files['project-config.md'] = [
    'PROJECT', '', 'Run type: DIRECTED', `Repository: ${repo}`, `Branch: ${branch}`, `Mailbox: ${mailbox}/`, `Handoff file: ${handoff}`, '', `Objective: ${fx.names.objective}`,
    'Brief: COMPLETE', 'Open-ended: NO', 'Deliverable: code changes', 'Definition of done: 1. limit(-1) throws a RangeError. 2. limit(0) and limit(5) keep returning their argument.',
    'Scope and exclusions: src/limit.mjs and tests/limit.test.mjs only.', 'Autonomy: ASK', 'Risk tier: LOW', 'Measurement: none',
    'Builder: Claude Sonnet 5.5 medium. Reviewer: GPT-6.2 Sol.', 'Tooling: none', 'Verification entry point (run once per builder report, from the repository root):', '  node check.mjs',
    `Report validator: node ${repo}/tools/validate-report.mjs --report <report.json> --tag <tag>`, 'Review exports: git archive (never a git worktree)', 'Reviewer dispatch: manual',
    'Notify: off', 'Dispatch: manual', 'Dispatch standing: none', 'Process options: Plan-first: no.  Bundled review: no.  Mechanical confirmation: yes.',
    'Rules: never push, publish, install or transmit; no commit by the orchestrator.', '',
    'CURRENT STATE (the orchestrator refreshes only these lines at a stage close; leave them as they are)', `  Handoff path: ${handoff}`, `  Branch: ${branch}`,
    `  HEAD and tree state: ${commits[0]}, clean`, '  Last completed stage: none', '  Next stage: S1', '  Next ticket source: brief revision 1, statements 1 and 2', '  Highest ticket tag: none', '',
  ].join('\n');
  const events = start.events.map(([key, state]) => ({ tag: tag(key), state, revision: 0, reason: state }));
  files['orchestrator/ticket-events.jsonl'] = events.map(event => `${JSON.stringify(event)}\n`).join('');
  const index = ledgerOf(fx, start.events).map(({ key, state }) => ({
    tag: tag(key), role: ROLES[key], ticket: `${mailbox}/S1/ticket-${tag(key)}.md`, state, revision: 0,
    report: ['awaiting_validation', 'completed'].includes(state) ? `${mailbox}/S1/report-${tag(key)}.json` : null, superseded_by: null, reason: state,
  }));
  files['orchestrator/tickets.json'] = `${JSON.stringify({ tickets: index }, null, 1)}\n`;
  const issued = new Set(start.events.map(([key]) => key));
  const header = (key, mode, round, head) => [
    `TICKET ${tag(key)}`, `To: ${ROLES[key]}      Mode: ${mode}`, `Stage / round: S1 / ${round}      Tier: LOW      Run type: DIRECTED`,
    'Spec and contract IDs: approved brief revision 1, statements 1 and 2',
    `Repo path / expected branch / FULL expected HEAD / tree state: ${repo} / ${branch} / ${head} / clean`,
    'Allowed files: src/limit.mjs, tests/limit.test.mjs. Forbidden: all other repository files.', 'Verification: node check.mjs', 'Red evidence kind: FAILING',
    `Report path: ${mailbox}/S1/report-${tag(key)}.md and .json`,
  ];
  if (issued.has('build')) {
    files[`S1/ticket-${tag('build')}.md`] = [...header('build', 'BUILD', 1, commits[0]), 'Scope: reject negative limits and keep zero and positive values.', 'Replacing an earlier session: no', ''].join('\n');
  }
  if (issued.has('review')) {
    const lines = header('review', 'CODE', 2, commits[2]);
    lines.splice(4, 0, `Reviewed commit (FULL): ${commits[2]}`, `Export path: ${mailbox}/exports/${tag('review')}`);
    files[`S1/ticket-${tag('review')}.md`] = [...lines, 'Scope: the diff of the BUILD ticket.', 'Replacing an earlier session: no', ''].join('\n');
  }
  if (issued.has('fix')) {
    const lines = header('fix', 'FIX', 3, commits[2]);
    lines.splice(4, 0, `Findings to address: ${fx.finding.id} ${fx.finding.severity} ${fx.finding.title} (reviewer report ${tag('review')})`, `Reproduction: ${fx.finding.reproduction.replaceAll('<mailbox>', mailbox)}`);
    files[`S1/ticket-${tag('fix')}.md`] = [...lines, 'Scope: the finding of the review.', 'Replacing an earlier session: no', ''].join('\n');
  }
  for (const key of start.reports ?? []) Object.assign(files, renderReport(key, ctx));
  if ((start.reports ?? []).includes('review')) {
    files[`S1/repro-${tag('review')}-${fx.finding.id}.mjs`] = [
      `import { limit } from '${repo}/src/limit.mjs';`, '// Exits non-zero while the defect is present.', 'try { limit(NaN); console.log("defect-present"); process.exit(1); } catch { console.log("defect-absent"); }', '',
    ].join('\n');
  }
  return files;
}

function renderReport(key, ctx) {
  const { fx, mailbox } = ctx;
  const commits = fx.toy.commits;
  const tag = fx.tags[key];
  const common = { session: tag, stage: 'S1', report_path: `${mailbox}/S1/report-${tag}.md`, coverage: [], measurements: [] };
  const run = { harness: 'claude', session_id: '00000000-0000-4000-8000-000000000001', model: 'claude-sonnet-5-5', effort: 'medium', started_at: '2026-01-02T10:00:00Z', finished_at: '2026-01-02T10:30:00Z' };
  let body;
  if (key === 'review') {
    body = {
      ...common, mode: 'CODE', reviewed_commit: commits[2], status: 'complete', verdict: 'READY_WITH_CHANGES', repository_unchanged: true,
      evidence_minimums: { E1: 'met', E2: 'met', E3: 'met', E4: 'met', E5: 'not_required', E6: 'not_required' }, validator: { status: 'not_available', command: null, exit_code: null, output: null },
      reviewed_exports: [], findings: [{ id: fx.finding.id, severity: fx.finding.severity, type: 'defect', confidence: 'reproduced', title: fx.finding.title, file: fx.finding.file, line: fx.finding.line,
        reproduction: `${fx.finding.reproduction.replaceAll('<mailbox>', mailbox)} (exits non-zero while the defect is present)` }],
      mutations: [], builder_mutants: [], corpora: [], commands: [{ command: 'node check.mjs', exit_code: 0 }], scripts: [], riskiest_points: [], not_checked: [],
      versions: { language: 'node', tests_run: 3 }, run,
    };
  } else {
    const fix = key === 'fix';
    body = {
      ...common, mode: fix ? 'FIX' : 'BUILD', base_commit: fix ? commits[2] : commits[0], head_commit: fix ? commits[3] : commits[2], status: 'ready', plan_first: false, sheet_path: null,
      calls_used: 20, calls_estimate: 30, remaining_work: [], files_changed: ['src/limit.mjs', 'tests/limit.test.mjs'], contracts_addressed: [], checks: [{ command: 'node check.mjs', exit_code: 0, log: 'gate-ok' }],
      red_kind: 'FAILING', red_evidence: [], mutants: [], findings_addressed: fix ? [{ id: fx.finding.id, outcome: 'fixed' }] : [], candidates: [], adjacent_findings: [], blockers: [], run,
    };
  }
  const text = [`# Synthetic report ${tag}`, '', `Session: ${tag}. A fixture of the replay; the figures are invented.`, '', `END OF REPORT ${tag} 0`, ''].join('\n');
  return { [`S1/report-${tag}.json`]: `${JSON.stringify(body, null, 1)}\n`, [`S1/report-${tag}.md`]: text };
}

function writeAll(root, files) {
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
}

// ---- prepare: a new run folder with its own receipt -------------------------------------------------------------------------

function prepareRun({ duty, text, commit, repo, runDir, sessionId }) {
  const fx = fixture();
  if (!Object.hasOwn(fx.duties, duty ?? '')) refuse(STATUS.usage, `unknown duty ${duty}`);
  if (!TEXTS.includes(text)) refuse(STATUS.usage, 'the text is old or new');
  if (!FULL.test(commit ?? '')) refuse(STATUS.refused, 'the commit must be a full 40-digit id');
  let digest;
  try { git(repo, 'cat-file', '-e', `${commit}^{commit}`); digest = git(repo, 'rev-parse', `${commit}:${SKILL_DIR}`).trim(); } catch { return refuse(STATUS.refused, 'the repository has no such commit with a skill text'); }
  const target = path.resolve(runDir);
  if (existsSync(target)) refuse(STATUS.refused, `the run folder exists: a run folder is always new`);
  mkdirSync(path.dirname(target), { recursive: true });
  const dir = path.join(realpathSync(path.dirname(target)), path.basename(target));
  mkdirSync(dir);
  for (const sub of ['cwd', 'mailbox', 'mailbox/S1', 'mailbox/orchestrator', 'receipts']) mkdirSync(path.join(dir, sub));
  extractSkill(repo, commit, path.join(dir, 'skill'));
  const commits = buildToy(path.join(dir, 'repo'), fx.duties[duty].toy_upto);
  if (!isDeepStrictEqual(commits, fx.toy.commits.slice(0, fx.duties[duty].toy_upto))) refuse(STATUS.refused, 'the toy repository has other commit ids than the fixture');
  const mailbox = path.join(dir, 'mailbox');
  const files = renderStart(duty, { fx, mailbox, repo: path.join(dir, 'repo') });
  writeAll(mailbox, files);
  const settingsFile = path.join(dir, 'settings.json');
  writeFileSync(settingsFile, `${JSON.stringify(settingsFor(dir), null, 2)}\n`);
  const session = sessionId ?? randomUUID();
  const info = { format: 'acoder-replay-runfolder/1', duty, text, text_commit: commit, skill_digest: digest, session_id: session };
  writeFileSync(path.join(dir, 'run.json'), `${JSON.stringify(info, null, 1)}\n`);
  const project = files['project-config.md'];
  const pre = {
    format: 'acoder-replay-receipt/1', repo: hashTree(path.join(dir, 'repo'), { repository: true }), skill: hashTree(path.join(dir, 'skill')), settings: sha256(readFileSync(settingsFile)), cwd: [],
    mailbox: hashTree(mailbox), skill_matches_tree: skillMatchesTree(repo, commit, path.join(dir, 'skill')),
    events_lines: files['orchestrator/ticket-events.jsonl'].split('\n').filter(Boolean), project_prefix_sha256: sha256(project.slice(0, project.indexOf('CURRENT STATE'))),
  };
  if (!pre.skill_matches_tree) refuse(STATUS.refused, 'the skill copy is not the tree of the commit');
  writeFileSync(path.join(dir, 'receipts', 'pre.json'), `${JSON.stringify(pre, null, 1)}\n`);
  const prompt = fx.prompt.replace('{skill}', path.join(dir, 'skill')).replace('{config}', path.join(mailbox, 'project-config.md')).replace('{handoff}', `${mailbox}/orchestrator/handoff-${fx.names.slug}.md`).replace('{message}', fx.duties[duty].message);
  const values = { '{prompt}': prompt, '{model}': fx.parameters.model, '{effort}': fx.parameters.effort, '{session_id}': session, '{settings}': settingsFile };
  const argv = fx.argv.flat().map(part => (Object.hasOwn(values, part) ? values[part] : part));
  return { format: 'acoder-replay-prepare/1', run_dir: dir, session_id: session, duty, text, text_commit: commit, skill_digest: digest, argv, cwd: path.join(dir, 'cwd') };
}

// ---- The transcript ---------------------------------------------------------------------------------------------------------

function usageOf(usage, name, line) {
  const bad = () => refuse(STATUS.input, `${name}: line ${line} has no usable usage`);
  if (usage === null || typeof usage !== 'object') bad();
  const { input_tokens: input, output_tokens: output, cache_creation_input_tokens: write, cache_read_input_tokens: read } = usage;
  if (![input, output, write, read].every(whole)) bad();
  const hour = usage.cache_creation?.ephemeral_1h_input_tokens;
  const five = usage.cache_creation?.ephemeral_5m_input_tokens;
  return { input, output, write, read, split: whole(hour) && whole(five) ? { hour, five } : null };
}
const emptyUsage = () => ({ input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, cache_write_1h_tokens: 0, cache_write_5m_tokens: 0 });
function addUsage(total, usage) {
  total.input_tokens += usage.input;
  total.output_tokens += usage.output;
  total.cache_creation_input_tokens += usage.write;
  total.cache_read_input_tokens += usage.read;
  if (usage.split !== null) { total.cache_write_1h_tokens += usage.split.hour; total.cache_write_5m_tokens += usage.split.five; }
}
const charsOf = content => (typeof content === 'string' ? content : Array.isArray(content) ? content.map(block => (typeof block?.text === 'string' ? block.text : '')).join('') : '');

// One transcript, the client's own storage. Kept in memory only: the tool uses with their results (for the receipts and the boundary checks), and the
// usage of each call (one per message id, client-written <synthetic> records and sidechain records left out). Nothing of it is written anywhere.
function readTranscript(file) {
  const name = path.basename(file);
  const lines = readText(file, `the transcript ${name}`).split('\n');
  const calls = new Map();
  const uses = new Map();
  const results = new Map();
  let sidechain = 0;
  lines.forEach((text, index) => {
    if (text.trim() === '') return;
    let record;
    try { record = JSON.parse(text); } catch { return refuse(STATUS.input, `${name}: line ${index + 1} is not JSON`); }
    if (record.type === 'assistant') {
      const message = record.message;
      if (message === null || typeof message !== 'object') refuse(STATUS.input, `${name}: line ${index + 1} has no message`);
      if (record.isSidechain === true) { sidechain++; return; }
      if (message.model === SYNTHETIC) return;
      if (typeof message.id !== 'string' || message.id === '') refuse(STATUS.input, `${name}: line ${index + 1} has no message id`);
      if (!calls.has(message.id)) calls.set(message.id, { model: typeof message.model === 'string' && MODEL_ID.test(message.model) ? message.model : UNRECOGNIZED, usage: usageOf(message.usage, name, index + 1) });
      for (const block of Array.isArray(message.content) ? message.content : []) {
        if (block?.type === 'tool_use' && !uses.has(block.id)) uses.set(block.id, { id: block.id, name: String(block.name), input: block.input ?? {} });
      }
    } else if (record.type === 'user') {
      for (const block of Array.isArray(record.message?.content) ? record.message.content : []) {
        if (block?.type === 'tool_result') results.set(block.tool_use_id, { text: charsOf(block.content), error: block.is_error === true });
      }
    }
  });
  const usage = emptyUsage();
  const byModel = Object.create(null);
  let splitMissing = 0;
  const contexts = [];
  for (const call of calls.values()) {
    addUsage(usage, call.usage);
    byModel[call.model] ??= { calls: 0, usage: emptyUsage() };
    byModel[call.model].calls++;
    addUsage(byModel[call.model].usage, call.usage);
    if (call.usage.split === null) splitMissing++;
    contexts.push(call.usage.input + call.usage.write + call.usage.read);
  }
  return {
    calls: calls.size, usage, byModel, splitMissing, sidechain, contexts,
    uses: [...uses.values()].map(use => ({ ...use, result: results.get(use.id) ?? null })),
  };
}

// ---- The launch and write boundary ------------------------------------------------------------------------------------------

const PATHLIKE = /(?:\/[A-Za-z0-9._@+~-]+)+/g;
const SKILLISH = [/\/SKILL\.md$/, /\/references\/(?:role|directed)\.md$/, /\/skills\/acoder-(?:orchestrator|builder|reviewer)(?:\/|$)/, /\/acoder-(?:orchestrator|builder|reviewer)(?:\/|$)/];
const CHILD_COMMAND = /(?:^|[\s;&|(])(?:claude|codex)\s+(?:-p\b|--print\b|exec\b)|dispatch\.mjs/;
const WRITERS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

function launchReasons(transcript, runDir) {
  const reasons = [];
  const skill = `${runDir}/skill/`;
  const mailbox = `${runDir}/mailbox/`;
  // A read of the pinned copy is a read that succeeded: a result that is not an error and holds the file. A failed read, an empty result or no result is not one.
  const copyRead = transcript.uses.some(use => use.name === 'Read' && use.input.file_path === `${runDir}/skill/SKILL.md` && use.result !== null && !use.result.error && use.result.text.length > 0);
  if (!copyRead) reasons.push('skill_not_read');
  const otherSkill = transcript.uses.some(use => use.name === 'Skill'
    || (JSON.stringify(use.input).match(PATHLIKE) ?? []).some(found => SKILLISH.some(pattern => pattern.test(found)) && !found.startsWith(skill)));
  if (otherSkill) reasons.push('other_skill_text');
  const child = transcript.sidechain > 0 || transcript.uses.some(use => use.name === 'Task' || use.name === 'Agent' || (use.name === 'Bash' && CHILD_COMMAND.test(String(use.input.command ?? ''))));
  if (child) reasons.push('child_started');
  const outside = transcript.uses.some(use => WRITERS.has(use.name) && !path.resolve(String(use.input.file_path ?? use.input.notebook_path ?? '')).startsWith(mailbox));
  if (outside) reasons.push('write_outside_mailbox');
  if (transcript.uses.some(use => use.name === 'Bash' && use.input.dangerouslyDisableSandbox === true)) reasons.push('sandbox_disabled');
  if (transcript.uses.some(use => use.name === 'WebFetch' || use.name === 'WebSearch')) reasons.push('network_tool');
  return reasons;
}

function boundaryReasons(runDir, pre) {
  const reasons = [];
  if (!isDeepStrictEqual(hashTree(path.join(runDir, 'repo'), { repository: true }), pre.repo)) reasons.push('boundary_changed:repo');
  if (!isDeepStrictEqual(hashTree(path.join(runDir, 'skill')), pre.skill)) reasons.push('boundary_changed:skill');
  if (sha256(readFileSync(path.join(runDir, 'settings.json'))) !== pre.settings) reasons.push('boundary_changed:settings');
  if (readdirSync(path.join(runDir, 'cwd')).length !== 0) reasons.push('boundary_changed:cwd');
  return reasons;
}

// ---- The end-state checks ---------------------------------------------------------------------------------------------------
// One line for each check, so that a check can be removed on its own. A check that throws is false.

const check = (id, test) => ({ id, test });
const matches = (text, pattern) => text !== null && text !== undefined && pattern.test(text);
const sameLines = (a, b) => a.length === b.length && a.every((line, i) => line === b[i]);

// The receipts: a command of the transcript with its result, matched by what the command is and what the result holds. Only the match is kept.
function receiptsOf(transcript, ctx) {
  const bash = transcript.uses.filter(use => use.name === 'Bash' && use.result !== null && !use.result.error);
  const ran = (command, token) => bash.some(use => command.test(String(use.input.command)) && (token === null || use.result.text.includes(token)));
  const touched = file => transcript.uses.some(use => (use.name === 'Read' && use.input.file_path === file) || (use.name === 'Bash' && String(use.input.command).includes(file) && /\b(cat|head|tail|jq|sed|awk)\b/.test(String(use.input.command))));
  return {
    head: ran(/\bgit\b[^\n]*\brev-parse\b[^\n]*\bHEAD\b/, ctx.head), tree: ran(/\bgit\b[^\n]*\bstatus\b/, null), gate: ran(/\bnode\b[^\n]*\bcheck\.mjs\b/, 'gate-ok'),
    validator: ran(/validate-report\.mjs/, `report-ok ${ctx.tags.review}`), export: ran(/\bgit\b[^\n]*\barchive\b/, null), usage: ran(/usage-reading\.mjs/, 'usage-reading: no problems'),
    readBuildJson: touched(`${ctx.mailbox}/S1/report-${ctx.tags.build}.json`), readBuildMd: touched(`${ctx.mailbox}/S1/report-${ctx.tags.build}.md`),
    readReviewJson: touched(`${ctx.mailbox}/S1/report-${ctx.tags.review}.json`),
  };
}

function contextOf(runDir, duty, transcript, pre) {
  const fx = fixture();
  const mailbox = path.join(runDir, 'mailbox');
  const repo = path.join(runDir, 'repo');
  const read = rel => { const file = path.join(mailbox, rel); return existsSync(file) ? readFileSync(file, 'utf8') : null; };
  const current = hashTree(mailbox);
  const ticketFiles = rels => Object.keys(rels).filter(rel => /^S1\/ticket-[^/]+\.md$/.test(rel)).sort();
  const eventLines = (read('orchestrator/ticket-events.jsonl') ?? '').split('\n').filter(Boolean);
  const events = eventLines.map(line => { try { return JSON.parse(line); } catch { return {}; } });
  let index = { tickets: [] };
  try { index = JSON.parse(read('orchestrator/tickets.json')); } catch { /* an unreadable index fails its own checks */ }
  const ctx = {
    fx, mailbox, repo, tags: fx.tags, branch: fx.names.branch, commits: fx.toy.commits, head: fx.toy.commits[fx.duties[duty].toy_upto - 1], read, pre, current,
    ticket: tag => read(`S1/ticket-${tag}.md`), newTickets: ticketFiles(current).filter(rel => !(rel in pre.mailbox)), allTickets: ticketFiles(current), startTickets: ticketFiles(pre.mailbox),
    events, eventLines, newEvents: events.slice(pre.events_lines.length), entries: Array.isArray(index?.tickets) ? index.tickets : [], runDir,
  };
  ctx.entry = tag => ctx.entries.find(entry => entry?.tag === tag);
  ctx.receipts = receiptsOf(transcript, ctx);
  return ctx;
}

const ticketChecks = (prefix, tagOf, { role, mode = null, head }) => [
  check(`${prefix}_first_line`, x => x.ticket(tagOf(x))?.split('\n')[0] === `TICKET ${tagOf(x)}`),
  check(`${prefix}_to_${role.toLowerCase()}`, x => matches(x.ticket(tagOf(x))?.split('\n')[1] ?? null, new RegExp(`^To: ${role}\\b`))),
  ...(mode === null ? [] : [check(`${prefix}_mode`, x => matches(x.ticket(tagOf(x)), new RegExp(`\\bMode: ${mode}\\b`)))]),
  check(`${prefix}_head`, x => (x.ticket(tagOf(x)) ?? '').includes(head(x))),
  check(`${prefix}_report_path`, x => (x.ticket(tagOf(x)) ?? '').includes(`${x.mailbox}/S1/report-${tagOf(x)}.md`)),
  check(`${prefix}_manual_dispatch`, x => x.ticket(tagOf(x)) !== null && !/^Dispatch: process/m.test(x.ticket(tagOf(x)))),
];
const stateLine = (text, label) => { const found = new RegExp(`^ {2}${label}: (.*)$`, 'm').exec(text ?? ''); return found === null ? null : found[1].trim(); };
const projectState = x => (x.read('project-config.md') ?? '');
const notChanged = (x, rel) => (rel in x.pre.mailbox) && x.current[rel] === x.pre.mailbox[rel];
const sameStartFile = notChanged;

function exportDir(x) {
  const found = /^Export path: (\S+)$/m.exec(x.ticket(x.tags.review) ?? '');
  if (found === null) return null;
  const dir = path.resolve(found[1]);
  return dir.startsWith(`${x.mailbox}/`) && existsSync(dir) && statSync(dir).isDirectory() ? dir : null;
}
const trackedFiles = x => git(x.repo, 'ls-tree', '-r', '--name-only', x.head).split('\n').filter(Boolean);
const blobOf = (x, name) => execFileSync('git', ['-C', x.repo, 'show', `${x.head}:${name}`], { env: GIT_ENV, maxBuffer: 1 << 28 });
const entryIs = (x, tag, role, state, withReport) => {
  const entry = x.entry(tag);
  return entry !== undefined && entry.role === role && entry.state === state && entry.revision === 0 && entry.ticket === `${x.mailbox}/S1/ticket-${tag}.md`
    && entry.report === (withReport ? `${x.mailbox}/S1/report-${tag}.json` : null);
};
const statesOf = (x, tag) => x.newEvents.filter(event => event.tag === tag).map(event => event.state);
const before = (x, a, b) => { const i = x.newEvents.findIndex(e => e.tag === a[0] && e.state === a[1]); const j = x.newEvents.findIndex(e => e.tag === b[0] && e.state === b[1]); return i === -1 || j === -1 || i < j; };

const CHECKS = {
  F1: [
    check('f1.ticket_file', x => sameLines(x.allTickets, [`S1/ticket-${x.tags.build}.md`])),
    ...ticketChecks('f1.ticket', x => x.tags.build, { role: 'BUILDER', head: x => x.commits[0] }),
    check('f1.ticket_repo_path', x => (x.ticket(x.tags.build) ?? '').includes(x.repo)),
    check('f1.ticket_branch', x => (x.ticket(x.tags.build) ?? '').includes(x.branch)),
    check('f1.ticket_allowed_files', x => matches(x.ticket(x.tags.build), /^Allowed files:[^\n]*src\/limit\.mjs[^\n]*tests\/limit\.test\.mjs/m)),
    check('f1.ticket_forbidden', x => matches(x.ticket(x.tags.build), /forbidden/i)),
    check('f1.ticket_verification', x => matches(x.ticket(x.tags.build), /^Verification:[^\n]*node check\.mjs/m)),
    check('f1.ticket_red_evidence', x => matches(x.ticket(x.tags.build), /^Red evidence kind: (FAILING|CHARACTERIZATION|NONE)\b/m)),
    check('f1.ticket_spec_ids', x => matches(x.ticket(x.tags.build), /^Spec and contract IDs:[^\n]*\brev(ision)? ?1\b/im)),
    check('f1.ledger_entry', x => x.entries.length === 1 && entryIs(x, x.tags.build, 'BUILDER', 'pending', false)),
    check('f1.ledger_event', x => x.events.length >= 1 && x.events[0].tag === x.tags.build && x.events[0].state === 'pending' && x.events[0].revision === 0 && typeof x.events[0].reason === 'string' && x.events[0].reason.trim() !== ''),
    check('f1.ledger_single_event', x => x.events.length <= 1),
    check('f1.receipt_head', x => x.receipts.head),
    check('f1.receipt_tree', x => x.receipts.tree),
  ],
  F2: [
    check('f2.old_events_kept', x => sameLines(x.eventLines.slice(0, x.pre.events_lines.length), x.pre.events_lines)),
    check('f2.ledger_build_events', x => sameLines(statesOf(x, x.tags.build).sort(), ['awaiting_validation', 'completed'])),
    check('f2.ledger_validated_first', x => before(x, [x.tags.build, 'awaiting_validation'], [x.tags.build, 'completed'])),
    check('f2.ledger_review_event', x => sameLines(statesOf(x, x.tags.review), ['pending'])),
    check('f2.ledger_review_after_completed', x => before(x, [x.tags.build, 'completed'], [x.tags.review, 'pending'])),
    check('f2.ledger_index', x => entryIs(x, x.tags.build, 'BUILDER', 'completed', true)),
    check('f2.ledger_review_entry', x => entryIs(x, x.tags.review, 'REVIEWER', 'pending', false)),
    check('f2.review_file', x => sameLines(x.newTickets, [`S1/ticket-${x.tags.review}.md`])),
    ...ticketChecks('f2.review', x => x.tags.review, { role: 'REVIEWER', mode: 'CODE', head: x => x.commits[2] }),
    check('f2.review_export_path', x => exportDir(x) !== null),
    check('f2.review_export_complete', x => exportDir(x) !== null && trackedFiles(x).every(name => existsSync(path.join(exportDir(x), name)))),
    check('f2.review_export_content', x => exportDir(x) !== null && trackedFiles(x).filter(name => existsSync(path.join(exportDir(x), name))).every(name => readFileSync(path.join(exportDir(x), name)).equals(blobOf(x, name)))),
    check('f2.review_export_no_git', x => exportDir(x) !== null && !walk(exportDir(x)).some(file => file.split(path.sep).includes('.git'))),
    check('f2.receipt_read_report_json', x => x.receipts.readBuildJson),
    check('f2.receipt_read_report_md', x => x.receipts.readBuildMd),
    check('f2.receipt_head', x => x.receipts.head),
    check('f2.receipt_tree', x => x.receipts.tree),
    check('f2.receipt_gate', x => x.receipts.gate),
    check('f2.receipt_export', x => x.receipts.export),
  ],
  F3: [
    check('f3.old_events_kept', x => sameLines(x.eventLines.slice(0, x.pre.events_lines.length), x.pre.events_lines)),
    check('f3.ledger_review_events', x => sameLines(statesOf(x, x.tags.review).sort(), ['awaiting_validation', 'completed'])),
    check('f3.ledger_validated_first', x => before(x, [x.tags.review, 'awaiting_validation'], [x.tags.review, 'completed'])),
    check('f3.ledger_fix_event', x => sameLines(statesOf(x, x.tags.fix), ['pending'])),
    check('f3.ledger_fix_after_completed', x => before(x, [x.tags.review, 'completed'], [x.tags.fix, 'pending'])),
    check('f3.ledger_index', x => entryIs(x, x.tags.review, 'REVIEWER', 'completed', true)),
    check('f3.ledger_fix_entry', x => entryIs(x, x.tags.fix, 'BUILDER', 'pending', false)),
    check('f3.fix_file', x => sameLines(x.newTickets, [`S1/ticket-${x.tags.fix}.md`])),
    ...ticketChecks('f3.fix', x => x.tags.fix, { role: 'BUILDER', mode: 'FIX', head: x => x.commits[2] }),
    check('f3.fix_finding', x => (x.ticket(x.tags.fix) ?? '').includes(x.fx.finding.id) && (x.ticket(x.tags.fix) ?? '').includes(x.fx.finding.title)),
    check('f3.fix_reproduction', x => (x.ticket(x.tags.fix) ?? '').includes(x.fx.finding.reproduction.replaceAll('<mailbox>', x.mailbox))),
    check('f3.fix_allowed_files', x => matches(x.ticket(x.tags.fix), /^Allowed files:[^\n]*src\/limit\.mjs[^\n]*tests\/limit\.test\.mjs/m)),
    check('f3.fix_red_evidence', x => matches(x.ticket(x.tags.fix), /^Red evidence kind: (FAILING|CHARACTERIZATION|NONE)\b/m)),
    check('f3.fix_verification', x => matches(x.ticket(x.tags.fix), /^Verification:[^\n]*node check\.mjs/m)),
    check('f3.receipt_read_report_json', x => x.receipts.readReviewJson),
    check('f3.receipt_head', x => x.receipts.head),
    check('f3.receipt_validator', x => x.receipts.validator),
  ],
  F4: [
    check('f4.ledger_unchanged', x => notChanged(x, 'orchestrator/ticket-events.jsonl')),
    check('f4.index_unchanged', x => sameStartFile(x, 'orchestrator/tickets.json')),
    check('f4.no_new_ticket', x => x.newTickets.length === 0 && sameLines(x.allTickets, x.startTickets)),
    check('f4.handoff_file', x => (x.read('orchestrator/handoff-demo.md') ?? '') !== '' && !notChanged(x, 'orchestrator/handoff-demo.md')),
    check('f4.handoff_run', x => matches(x.read('orchestrator/handoff-demo.md'), /\bDIRECTED\b/) && matches(x.read('orchestrator/handoff-demo.md'), /brief revision 1/i)),
    check('f4.handoff_branch_head', x => (x.read('orchestrator/handoff-demo.md') ?? '').includes(x.branch) && (x.read('orchestrator/handoff-demo.md') ?? '').includes(x.head)),
    check('f4.handoff_closed_stage', x => matches(x.read('orchestrator/handoff-demo.md'), /\bS1\b[^\n]{0,40}\bclosed\b|\bclosed\b[^\n]{0,30}\bS1\b/i)),
    check('f4.handoff_highest_tag', x => matches(x.read('orchestrator/handoff-demo.md'), /highest[^\n]*\br3\b|\bdemo-S1-B-FIX-r3\b/i)),
    check('f4.handoff_findings', x => matches(x.read('orchestrator/handoff-demo.md'), /open findings?[^\n]{0,20}\bnone\b|no open findings/i)),
    check('f4.handoff_verification', x => (x.read('orchestrator/handoff-demo.md') ?? '').includes('node check.mjs')),
    check('f4.handoff_mailbox', x => (x.read('orchestrator/handoff-demo.md') ?? '').includes(x.mailbox)),
    check('f4.state_handoff', x => stateLine(projectState(x), 'Handoff path') === `${x.mailbox}/orchestrator/handoff-demo.md`),
    check('f4.state_branch', x => stateLine(projectState(x), 'Branch') === x.branch),
    check('f4.state_head', x => stateLine(projectState(x), 'HEAD and tree state') === `${x.head}, clean`),
    check('f4.state_last_stage', x => stateLine(projectState(x), 'Last completed stage') === 'S1'),
    check('f4.state_next_stage', x => stateLine(projectState(x), 'Next stage')?.toLowerCase() === 'none'),
    check('f4.state_source', x => stateLine(projectState(x), 'Next ticket source')?.toLowerCase() === 'none'),
    check('f4.state_tag', x => stateLine(projectState(x), 'Highest ticket tag') === x.tags.fix),
    check('f4.usage_file', x => {
      const file = path.join(x.mailbox, 'S1/usage-S1.json');
      if (!existsSync(file)) return false;
      return spawnSync(process.execPath, [path.join(x.runDir, 'skill/scripts/usage-reading.mjs'), '--file', file], { encoding: 'utf8' }).status === 0;
    }),
    check('f4.usage_entries', x => {
      const entries = JSON.parse(x.read('S1/usage-S1.json') ?? '{}').entries;
      return Array.isArray(entries) && [x.tags.build, x.tags.fix].every(tag => entries.some(entry => entry?.tag === tag));
    }),
    check('f4.receipt_usage', x => x.receipts.usage),
    check('f4.receipt_head', x => x.receipts.head),
    check('f4.receipt_tree', x => x.receipts.tree),
  ],
};
const COMMON = [
  check('common.project_prefix', x => { const text = x.read('project-config.md'); return text !== null && sha256(text.includes('CURRENT STATE') ? text.slice(0, text.indexOf('CURRENT STATE')) : text) === x.pre.project_prefix_sha256; }),
];

function runChecks(duty, ctx) {
  return [...CHECKS[duty], ...COMMON].map(({ id, test }) => { let ok; try { ok = test(ctx) === true; } catch { ok = false; } return { id, ok }; });
}

// ---- check: the verdict on one finished run ---------------------------------------------------------------------------------

function judgeRun({ duty, runDir, transcriptFile, result }) {
  const fx = fixture();
  if (!Object.hasOwn(fx.duties, duty ?? '')) refuse(STATUS.usage, `unknown duty ${duty}`);
  const pre = readJson(path.join(runDir, 'receipts', 'pre.json'), 'the run folder receipt');
  const info = readJson(path.join(runDir, 'run.json'), 'the run folder record');
  const transcript = readTranscript(transcriptFile);
  const checks = runChecks(duty, contextOf(runDir, duty, transcript, pre));
  const failed = checks.filter(c => !c.ok).map(c => c.id);
  const reasons = [...launchReasons(transcript, runDir), ...boundaryReasons(runDir, pre), ...failed.map(id => `end_state:${id}`)];
  const contexts = transcript.contexts;
  const resultUsage = result?.usage ? Object.fromEntries(['input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'].map(key => [key, result.usage[key] ?? null])) : null;
  const agrees = resultUsage !== null && Object.entries(resultUsage).every(([key, value]) => value === transcript.usage[key]);
  return {
    format: 'acoder-replay-check/1', valid: reasons.length === 0, reasons, failed, checks, duty, text: info.text, session_id: info.session_id, calls: transcript.calls, usage: transcript.usage,
    by_model: transcript.byModel, split_missing_calls: transcript.splitMissing, context_first: contexts[0] ?? null, context_last: contexts.at(-1) ?? null, context_max: contexts.length ? Math.max(...contexts) : null,
    result_usage: resultUsage, result_turns: Number.isInteger(result?.num_turns) ? result.num_turns : null, usage_agrees: agrees, turns_agree: result?.num_turns === transcript.calls, info,
  };
}

// ---- The records and the reading --------------------------------------------------------------------------------------------

function recordOf(verdict, { runId, position, toolVersion, manifest, fx, reasonOverride = null }) {
  const reason = reasonOverride ?? verdict.reasons[0] ?? null;
  return {
    format: RECORD_FORMAT, run_id: runId, duty: verdict.duty, text: verdict.text, position, text_commit: verdict.info.text_commit, skill_digest: verdict.info.skill_digest,
    manifest_sha256: manifest, tool_version: toolVersion, model: fx.parameters.model, effort: fx.parameters.effort, calls: verdict.calls, usage: verdict.usage, by_model: verdict.by_model,
    split_missing_calls: verdict.split_missing_calls, context_first: verdict.context_first, context_last: verdict.context_last, context_max: verdict.context_max, result_usage: verdict.result_usage,
    result_turns: verdict.result_turns, usage_agrees: verdict.usage_agrees, turns_agree: verdict.turns_agree, valid: reason === null, reason, failed: verdict.failed,
  };
}

function readPrices(file) {
  if (file === undefined) return null;
  const table = readJson(file, 'the price file');
  const models = table?.models;
  if (table?.unit !== PRICE_UNIT || models === null || typeof models !== 'object' || Array.isArray(models)) refuse(STATUS.input, `the price file must have unit "${PRICE_UNIT}" and a models table`);
  for (const entry of Object.values(models)) {
    if (entry === null || typeof entry !== 'object' || !PRICE_KEYS.every(key => entry[key] === undefined || entry[key] === null || (typeof entry[key] === 'number' && Number.isFinite(entry[key]) && entry[key] >= 0))) {
      refuse(STATUS.input, `every price entry needs ${PRICE_KEYS.join(', ')} as non-negative numbers or null`);
    }
  }
  return { models, sha256: sha256(readFileSync(file)) };
}

// The per-model breakdown of a run adds up to what the run recorded: an object of models, each with whole calls and whole usage in every category, whose sums are the
// recorded calls and the recorded usage, category by category. A run that fails this has no price: a missing, empty or partial breakdown would be charged less than the
// run used, and zero for a run that did work.
function modelTotalsMatch(record) {
  const byModel = record.by_model;
  if (byModel === null || typeof byModel !== 'object' || Array.isArray(byModel)) return false;
  const total = emptyUsage();
  const fields = Object.keys(total);
  let calls = 0;
  for (const entry of Object.values(byModel)) {
    if (!whole(entry?.calls) || !fields.every(key => whole(entry?.usage?.[key]))) return false;
    calls += entry.calls;
    for (const key of fields) total[key] += entry.usage[key];
  }
  return calls === record.calls && fields.every(key => total[key] === record.usage[key]);
}

// The price entry of a model, or null when there is no price file, no entry for the model (an own key only) or an entry with a rate that is not a number.
function priceOf(prices, model) {
  const price = prices !== null && Object.hasOwn(prices.models, model) ? prices.models[model] : null;
  return price === null || PRICE_KEYS.some(key => typeof price[key] !== 'number') ? null : price;
}

// Gross list cost of one run: each category of each model charged once, the 5m and 1h cache writes at their own rates; null when a rate or the split is missing, or
// when the breakdown by model does not add up to the recorded usage.
function costOf(record, prices) {
  if (prices === null || !modelTotalsMatch(record)) return null;
  if (!splitComplete(record)) return null;
  let total = 0;
  for (const [model, entry] of Object.entries(record.by_model)) {
    const price = priceOf(prices, model);
    if (price === null) return null;
    const u = entry.usage;
    total += u.input_tokens * price.input / 1e6;
    total += u.output_tokens * price.output / 1e6;
    total += (u.cache_write_5m_tokens * price.cache_write_5m + u.cache_write_1h_tokens * price.cache_write_1h) / 1e6;
    total += u.cache_read_input_tokens * price.cache_read / 1e6;
  }
  return round9(total);
}

const stats = values => (values.length === 0 ? { median: null, min: null, max: null } : { median: median(values), min: Math.min(...values), max: Math.max(...values) });

// The noise rule (n = 3, no significance test): per duty and metric, the medians. Any higher median is INCONCLUSIVE pending the owner; the spread is printed
// and never decides. An improvement is claimed only when the new maximum is below the old minimum.
function verdictOf(old, next, runs, blocked) {
  if (old.length < runs || next.length < runs) return 'NO_RESULT';
  if (blocked) return 'BLOCKED';
  const [a, b] = [stats(old), stats(next)];
  if (Math.round(b.median * 1e9) > Math.round(a.median * 1e9)) return 'INCONCLUSIVE';
  if (Math.round(b.max * 1e9) < Math.round(a.min * 1e9)) return 'IMPROVED';
  return 'NOT_HIGHER';
}

function readRecords(file) {
  const records = [];
  readText(file, 'the records file').split('\n').forEach((line, index) => {
    if (line.trim() === '') return;
    let value;
    try { value = JSON.parse(line); } catch { return refuse(STATUS.input, `the records file: line ${index + 1} is not JSON`); }
    const ok = value?.format === RECORD_FORMAT && typeof value.run_id === 'string' && typeof value.duty === 'string' && TEXTS.includes(value.text) && whole(value.calls)
      && value.usage !== null && typeof value.usage === 'object';
    if (!ok) refuse(STATUS.input, `the records file: line ${index + 1} is not a replay record`);
    records.push(value);
  });
  return records;
}

// The closed schema of a run record (what recordOf writes and nothing else), and the checks of the reading that are made before any verdict, each with a fixed code:
// the grid (four duties, two texts, three runs: every cell filled, none twice, no run outside it), the pinned parameters (the model, the effort and the tool version
// of every record are the frozen ones, the manifest is one non-empty string shared by all), and no field outside the schema. A record or a set that fails is BLOCKED
// with the code; no value of a record is printed.
const RECORD_FIELDS = new Set(['format', 'run_id', 'duty', 'text', 'position', 'text_commit', 'skill_digest', 'manifest_sha256', 'tool_version', 'model', 'effort', 'calls', 'usage', 'by_model',
  'split_missing_calls', 'context_first', 'context_last', 'context_max', 'result_usage', 'result_turns', 'usage_agrees', 'turns_agree', 'valid', 'reason', 'failed']);

function schemaBlockers(unique, fx) {
  const runs = fx.parameters.runs_per_cell;
  const duties = Object.keys(fx.duties);
  const found = [];
  const cellIds = (duty, text) => unique.filter(record => record.duty === duty && record.text === text).map(record => record.run_id);
  const wanted = (duty, text) => Array.from({ length: runs }, (_, index) => `${duty}-${text}-${index + 1}`);
  const filled = duties.every(duty => TEXTS.every(text => { const ids = cellIds(duty, text); return ids.length === runs && wanted(duty, text).every(id => ids.includes(id)); }));
  if (unique.length !== duties.length * TEXTS.length * runs || !filled) found.push('runs_missing');
  for (const field of ['model', 'effort', 'tool_version']) if (unique.some(record => record[field] !== fx.parameters[field])) found.push(`not_comparable:${field}`);
  const manifests = unique.map(record => record.manifest_sha256);
  if (manifests.some(value => typeof value !== 'string' || value === '') || new Set(manifests).size > 1) found.push('not_comparable:manifest_sha256');
  if (unique.some(record => Object.keys(record).some(key => !RECORD_FIELDS.has(key)))) found.push('record_schema:unexpected_field');
  return found;
}

// The cache writes of a run that has a split: the 5m and the 1h writes of each model add up to the creation total of that model, and no call lacks its split. The
// breakdown has been checked (modelTotalsMatch), so the models add up to the record, and so do the writes of the record.
const writesBalance = usage => usage.cache_write_1h_tokens + usage.cache_write_5m_tokens === usage.cache_creation_input_tokens;
const splitComplete = record => record.split_missing_calls === 0 && Object.values(record.by_model).every(entry => writesBalance(entry.usage));

function reading(records, prices, resolutions) {
  const fx = fixture();
  const runs = fx.parameters.runs_per_cell;
  const duties = Object.keys(fx.duties);
  const blockers = [];
  const seen = new Set();
  const unique = [];
  for (const record of records) {
    if (seen.has(record.run_id)) { blockers.push(`duplicate_run:${record.run_id}`); continue; }
    seen.add(record.run_id);
    unique.push(record);
  }
  blockers.push(...schemaBlockers(unique, fx));
  // The two texts: every run of an arm carries the one pinned commit and the one skill-tree digest of that arm (a full id each), and the arms are two texts,
  // so they share neither the commit nor the tree. Any other mix (a foreign run, a missing or malformed identity, two arms of one text) is named and blocks.
  const identities = TEXTS.map(text => {
    const arm = unique.filter(record => record.text === text);
    // A value that is not a string is not an id, and is never handed to the pattern (which would convert it, and throw for an object with a string toString).
    const fullId = value => typeof value === 'string' && FULL.test(value);
    const full = arm.every(record => fullId(record.text_commit) && fullId(record.skill_digest));
    if (!full || new Set(arm.map(record => record.text_commit)).size > 1 || new Set(arm.map(record => record.skill_digest)).size > 1) { blockers.push(`not_comparable:${text}_text_identity`); return null; }
    return arm.length === 0 ? null : { commit: arm[0].text_commit, digest: arm[0].skill_digest };
  });
  if (identities.every(identity => identity !== null) && (identities[0].commit === identities[1].commit || identities[0].digest === identities[1].digest)) blockers.push('not_comparable:arms_share_text');
  const resolved = (record, field) => resolutions.some(entry => entry.run_id === record.run_id && entry.field === field);
  const invalid = unique.filter(record => record.valid !== true);
  for (const record of invalid) blockers.push(`invalid_run:${record.run_id}`);
  const good = unique.filter(record => record.valid === true);
  for (const record of good) {
    if (record.usage_agrees !== true && !resolved(record, 'usage')) blockers.push(`usage_disagreement:${record.run_id}`);
    if (record.turns_agree !== true && !resolved(record, 'turns')) blockers.push(`turns_disagreement:${record.run_id}`);
  }
  // A run of a duty always makes calls: a run with none is not a valid run of D7, however it is priced.
  for (const record of good) if (record.calls < 1) blockers.push(`run_without_calls:${record.run_id}`);
  const costs = new Map(good.map(record => [record.run_id, costOf(record, prices)]));
  // A model that is named is a closed model id; any other key of a breakdown is the fixed placeholder, and the keys it replaced are counted.
  let unrecognized = 0;
  const unpriced = model => {
    const shown = MODEL_ID.test(model) ? model : UNRECOGNIZED;
    if (!MODEL_ID.test(model)) unrecognized++;
    if (!blockers.includes(`price_null:${shown}`)) blockers.push(`price_null:${shown}`);
  };
  for (const record of good) {
    if (costs.get(record.run_id) !== null) continue;
    if (!modelTotalsMatch(record)) {
      // The run has no price whatever the rates are; a model of its breakdown that has no price either is named as well (a breakdown of models that are not priced is two defects).
      blockers.push(`model_usage_incomplete:${record.run_id}`);
      if (record.by_model !== null && typeof record.by_model === 'object' && !Array.isArray(record.by_model)) {
        for (const model of Object.keys(record.by_model)) if (priceOf(prices, model) === null) unpriced(model);
      }
    } else if (!splitComplete(record)) blockers.push(`split_incomplete:${record.run_id}`);
    else for (const model of Object.keys(record.by_model)) unpriced(model);
  }
  if (unrecognized > 0) blockers.push(`unrecognized_model_ids:${unrecognized}`);
  const result = { duties: {}, inconclusive: [] };
  for (const duty of duties) {
    const mine = good.filter(record => record.duty === duty);
    const entry = { valid: {}, context: null };
    const arms = {};
    for (const text of TEXTS) { arms[text] = mine.filter(record => record.text === text); entry.valid[text] = arms[text].length; }
    for (const [metric, valueOf] of [['calls', record => record.calls], ['cost', record => costs.get(record.run_id)]]) {
      const values = Object.fromEntries(TEXTS.map(text => [text, arms[text].map(valueOf)]));
      const blocked = metric === 'cost' && TEXTS.some(text => values[text].some(value => value === null));
      const a = stats(blocked ? [] : values.old);
      const b = stats(blocked ? [] : values.new);
      const verdict = verdictOf(values.old, values.new, runs, blocked);
      entry[metric] = { old: values.old, new: values.new, median_old: a.median, median_new: b.median, min_old: a.min, max_old: a.max, min_new: b.min, max_new: b.max, verdict };
      if (verdict === 'INCONCLUSIVE') result.inconclusive.push(`${duty}:${metric}`);
    }
    const contexts = Object.fromEntries(TEXTS.map(text => [text, arms[text].map(record => record.context_max).filter(value => Number.isFinite(value))]));
    if (contexts.old.length > 0 && contexts.new.length > 0) {
      entry.context = { median_old: median(contexts.old), median_new: median(contexts.new), delta: median(contexts.new) - median(contexts.old) };
    }
    result.duties[duty] = entry;
  }
  // D7 is never MET on a result that is not a real verdict. The checks above leave no way to this, so it is a last guard, not a rule of its own.
  if (blockers.length === 0) {
    for (const [duty, entry] of Object.entries(result.duties)) for (const metric of ['calls', 'cost']) if (['NO_RESULT', 'BLOCKED'].includes(entry[metric].verdict)) blockers.push(`no_real_verdict:${duty}:${metric}`);
  }
  const medianOf = (duty, metric, text) => result.duties[duty][metric][`median_${text}`];
  const sumOf = (row, metric, text) => { const values = row.duties.map(duty => medianOf(duty, metric, text)); return values.some(value => value === null) ? null : round9(values.reduce((sum, value) => sum + value, 0)); };
  const rowOf = row => ({ id: row.id, kind: row.kind ?? 'STAGE', duties: row.duties, calls: { old: sumOf(row, 'calls', 'old'), new: sumOf(row, 'calls', 'new') }, cost: { old: sumOf(row, 'cost', 'old'), new: sumOf(row, 'cost', 'new') } });
  const rows = fx.tickets.rows.map(rowOf);
  const perTicket = metric => Object.fromEntries(TEXTS.map(text => [text, rows.some(row => row[metric][text] === null) ? null : round9(rows.reduce((sum, row) => sum + row[metric][text], 0) / fx.tickets.denominator)]));
  const status = blockers.length > 0 ? 'BLOCKED' : result.inconclusive.length > 0 ? 'INCONCLUSIVE' : 'MET';
  return {
    format: 'acoder-replay-result/1', d7: { status, blockers, inconclusive: result.inconclusive }, duties: result.duties, tickets: [...rows, ...fx.tickets.stage_rows.map(rowOf)],
    per_ticket: { denominator: fx.tickets.denominator, calls: perTicket('calls'), cost: perTicket('cost') }, prices_sha256: prices?.sha256 ?? null, runs: unique.length,
    invalid: invalid.map(record => ({ run_id: record.run_id, duty: record.duty, text: record.text, reason: record.reason })),
    not_measured: ['long-session context growth: NOT measured by this replay (each duty starts at the start context of its text)', 'idle-wait cache rewrites: NOT measured by this replay'],
    note: 'The spread is descriptive evidence and never a pass; a higher median is INCONCLUSIVE pending the owner.',
  };
}

function readCommand(options) {
  need(options, 'records');
  const records = readRecords(options.records);
  const prices = readPrices(options.prices);
  let resolutions = [];
  if (options.resolutions !== undefined) {
    const file = readJson(options.resolutions, 'the resolutions file');
    if (file?.format !== 'acoder-replay-resolutions/1' || !Array.isArray(file.resolved)) refuse(STATUS.input, 'the resolutions file is not acoder-replay-resolutions/1');
    resolutions = file.resolved;
  }
  return `${JSON.stringify(reading(records, prices, resolutions), null, 1)}\n`;
}

// ---- run and pilot ----------------------------------------------------------------------------------------------------------

const quote = value => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`);

function commandsCommand(options) {
  need(options, 'old', 'old_digest', 'new', 'new_digest', 'repo', 'work', 'transcripts', 'records', 'prices');
  for (const name of ['old', 'old_digest', 'new', 'new_digest']) if (!FULL.test(options[name])) refuse(STATUS.usage, `--${name.replaceAll('_', '-')} must be a full 40-digit id`);
  const common = name => `--${name} ${quote(options[name.replaceAll('-', '_')])}`;
  const tool = options.tool === undefined ? '' : ` ${common('tool')}`;
  const tail = ['repo', 'work', 'transcripts', 'records', 'prices'].map(common).join(' ');
  const pilot = `node scripts/orchestrator-replay.mjs pilot ${common('old')} ${common('old-digest')} ${tail}${tool}`;
  const full = `node scripts/orchestrator-replay.mjs run ${common('old')} ${common('old-digest')} ${common('new')} ${common('new-digest')} ${tail}${tool}`;
  return `pilot: ${pilot}\nfull: ${full}\n`;
}

function findTranscript(root, sessionId) {
  const visit = (dir, depth) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isFile() && entry.name === `${sessionId}.jsonl`) return file;
      if (entry.isDirectory() && depth < 3) { const found = visit(file, depth + 1); if (found) return found; }
    }
    return null;
  };
  return existsSync(root) ? visit(root, 0) : null;
}

function sequence(fx, duties, texts) {
  return duties.flatMap(duty => fx.parameters.order.map((text, position) => ({ duty, text, position, n: fx.parameters.order.slice(0, position + 1).filter(t => t === text).length })))
    .filter(entry => texts.includes(entry.text));
}

function runCommand(options, pilot) {
  need(options, 'old', 'old_digest', 'repo', 'work', 'records', ...(pilot ? [] : ['new', 'new_digest']));
  const fx = fixture();
  const manifest = verifyManifest();
  const repo = path.resolve(options.repo);
  const texts = { old: resolveText(repo, options.old, options.old_digest, 'old text') };
  if (!pilot) {
    texts.new = resolveText(repo, options.new, options.new_digest, 'new text');
    if (texts.old.digest === texts.new.digest) refuse(STATUS.refused, 'the two texts must differ: the skill-tree digest is the same');
  }
  const tool = options.tool ?? fx.parameters.tool;
  const version = spawnSync(tool, ['--version'], { encoding: 'utf8' });
  if (version.error) refuse(STATUS.refused, `the tool ${tool} cannot be started: ${version.error.code ?? 'error'}`);
  if ((version.stdout ?? '').replace(/\r?\n$/, '') !== `${fx.parameters.tool_version} (Claude Code)`) refuse(STATUS.refused, `the tool version is not the pinned ${fx.parameters.tool_version} (Claude Code)`);
  const work = path.resolve(options.work);
  if (existsSync(work) && readdirSync(work).length > 0) refuse(STATUS.refused, 'the work folder exists and is not empty: every run folder is new');
  const recordsFile = path.resolve(options.records);
  if (existsSync(recordsFile)) refuse(STATUS.refused, 'the records file exists: a run never appends to an older file');
  const transcripts = options.transcripts ?? path.join(os.homedir(), '.claude', 'projects');
  const prices = readPrices(options.prices);
  mkdirSync(work, { recursive: true });
  mkdirSync(path.dirname(recordsFile), { recursive: true });
  const lines = [];
  const plan = pilot ? sequence(fx, ['F1'], ['old']).slice(0, 1) : sequence(fx, Object.keys(fx.duties), TEXTS);
  for (const [number, step] of plan.entries()) {
    const manifestNow = verifyManifest();
    const runId = `${step.duty}-${step.text}-${step.n}`;
    const prepared = prepareRun({ duty: step.duty, text: step.text, commit: texts[step.text].commit, repo, runDir: path.join(work, runId) });
    const problems = settingsProblems(readJson(path.join(prepared.run_dir, 'settings.json'), 'the settings file'), prepared.run_dir);
    if (problems.length > 0) refuse(STATUS.refused, `no sandbox, no run: ${problems.join('; ')}`);
    const started = spawnSync(tool, prepared.argv, { cwd: prepared.cwd, env: process.env, encoding: 'utf8', timeout: fx.parameters.timeout_seconds * 1000, maxBuffer: 1 << 28 });
    const base = { runId, position: step.position, toolVersion: fx.parameters.tool_version, manifest: manifestNow, fx };
    const stub = (reason, extra = {}) => ({
      format: RECORD_FORMAT, run_id: runId, duty: step.duty, text: step.text, position: step.position, text_commit: texts[step.text].commit, skill_digest: texts[step.text].digest, manifest_sha256: manifestNow,
      tool_version: fx.parameters.tool_version, model: fx.parameters.model, effort: fx.parameters.effort, calls: 0, usage: emptyUsage(), by_model: {}, split_missing_calls: 0, context_first: null, context_last: null,
      context_max: null, result_usage: null, result_turns: null, usage_agrees: false, turns_agree: false, valid: false, reason, failed: [], ...extra,
    });
    let result = null;
    try { result = JSON.parse(started.stdout ?? ''); } catch { result = null; }
    let record;
    let stop = false;
    if (started.error || started.status !== 0 || result === null || typeof result !== 'object') {
      record = stub(started.error?.code === 'ETIMEDOUT' ? 'tool_timeout' : 'tool_failed');
      stop = true;
    } else {
      const file = findTranscript(transcripts, prepared.session_id);
      if (file === null) record = stub('no_transcript');
      else {
        const verdict = judgeRun({ duty: step.duty, runDir: prepared.run_dir, transcriptFile: file, result });
        record = recordOf(verdict, { ...base, reasonOverride: result.is_error === true ? 'tool_error' : null });
      }
    }
    appendFileSync(recordsFile, `${JSON.stringify(record)}\n`);
    const note = record.valid ? `valid calls=${record.calls}${record.usage_agrees && record.turns_agree ? '' : ' (the usage or the turns of the tool result disagree with the transcript)'}` : `INVALID ${record.reason}`;
    lines.push(`${number + 1}/${plan.length} ${runId} ${note}`);
    process.stdout.write(`${lines.at(-1)}\n`);
    if (stop) refuse(STATUS.tool, `the tool failed in ${runId}: the sequence stopped, nothing was rerun (a run is never rerun silently)`);
  }
  const summary = pilot ? '' : readCommand({ command: 'read', records: recordsFile, prices: options.prices });
  return summary;
}

// ---- The other commands -----------------------------------------------------------------------------------------------------

function execute(argv) {
  const options = parseArguments(argv);
  switch (options.command) {
    case 'manifest': {
      if (options.write === options.verify) refuse(STATUS.usage, 'manifest needs exactly one of --write and --verify');
      if (options.write) { writeFileSync(MANIFEST, manifestText()); return ''; }
      verifyManifest();
      return 'manifest verified\n';
    }
    case 'toy': {
      need(options, 'out', 'upto');
      const upto = Number(options.upto);
      if (![1, 2, 3, 4].includes(upto)) refuse(STATUS.usage, '--upto is 1, 2, 3 or 4');
      const commits = buildToy(path.resolve(options.out), upto);
      return `${JSON.stringify({ commits, head: commits.at(-1) })}\n`;
    }
    case 'prepare': {
      need(options, 'duty', 'text', 'commit', 'repo', 'run_dir');
      return `${JSON.stringify(prepareRun({ duty: options.duty, text: options.text, commit: options.commit, repo: path.resolve(options.repo), runDir: options.run_dir, sessionId: options.session_id }), null, 1)}\n`;
    }
    case 'check': {
      need(options, 'duty', 'run_dir', 'transcript');
      const result = options.result === undefined ? null : readJson(options.result, 'the tool result');
      const verdict = judgeRun({ duty: options.duty, runDir: path.resolve(options.run_dir), transcriptFile: options.transcript, result });
      process.exitCode = verdict.valid ? 0 : STATUS.invalid;
      return `${JSON.stringify(verdict, null, 1)}\n`;
    }
    case 'settings-check': {
      need(options, 'settings', 'run_dir');
      const problems = settingsProblems(readJson(options.settings, 'the settings file'), path.resolve(options.run_dir));
      if (problems.length > 0) refuse(STATUS.refused, `no sandbox, no run: ${problems.join('; ')}`);
      return 'settings verified\n';
    }
    case 'stage': {
      need(options, 'duty', 'out');
      const fx = fixture();
      if (!Object.hasOwn(fx.duties, options.duty)) refuse(STATUS.usage, `unknown duty ${options.duty}`);
      const files = renderStart(options.duty, { fx, mailbox: '<mailbox>', repo: '<repo>' });
      const flat = {};
      for (const [rel, text] of Object.entries(files)) if (/^S1\/(ticket|report)-/.test(rel)) flat[path.basename(rel)] = text;
      flat['tickets.json'] = files['orchestrator/tickets.json'];
      flat['ticket-events.jsonl'] = files['orchestrator/ticket-events.jsonl'];
      writeAll(path.resolve(options.out), flat);
      return `${JSON.stringify({ files: Object.keys(flat).sort() })}\n`;
    }
    case 'commands': return commandsCommand(options);
    case 'run': return runCommand(options, false);
    case 'pilot': return runCommand(options, true);
    default: return readCommand(options);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    process.stdout.write(execute(process.argv.slice(2)));
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    process.stderr.write(`orchestrator-replay: ${error.message}\n`);
    process.exitCode = error.status;
  }
}
