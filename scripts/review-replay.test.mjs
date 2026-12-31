// Tests of scripts/review-replay.mjs (v0.4.6, #71). Everything is a stub: a toy repository, toy archives and, for the clients, one
// script named `claude` and `codex` (this file, run as a program). No model and no real client is started, nothing listens on a port,
// and every folder is made under the temporary folder and removed by the test that made it.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as tool from './review-replay.mjs';
import { fixtureBase, forceRemove } from './test-helpers/fixtures.mjs';
import { makeTemp } from './test-helpers/test-temp.mjs';

const BEAT_MS = 20;
const STUB = /^stub-(claude|codex)$/.exec(process.argv[2] ?? '')?.[1];
if (STUB !== undefined) await stubClient(STUB, process.argv.slice(3));

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PROTOCOL_FILE = 'docs/research/v0.4.6/protocol-71.md';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const read = file => fs.readFileSync(file, 'utf8');
const json = file => JSON.parse(read(file));
const write = (file, text, mode) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  if (mode !== undefined) fs.chmodSync(file, mode);
};
const sh = (cwd, command, args) => execFileSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } });
const git = (repo, ...args) => sh(repo, 'git', ['-c', 'user.name=stub', '-c', 'user.email=stub@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args]).trim();

// Every file below a folder, sealed folders opened for the read and sealed again.
function tree(dir, base = dir) {
  const out = {};
  if (!fs.existsSync(dir)) return out;
  const mode = fs.lstatSync(dir).mode & 0o7777;
  if ((mode & 0o500) !== 0o500) fs.chmodSync(dir, 0o700);
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) Object.assign(out, tree(file, base));
    else out[path.relative(base, file)] = entry.isSymbolicLink() ? `link:${fs.readlinkSync(file)}` : read(file);
  }
  if ((mode & 0o500) !== 0o500) fs.chmodSync(dir, mode);
  return out;
}

const LIST = ['1. ATTACK-ONE: a synthetic attack on the first contract.', '2. ATTACK-TWO: a synthetic attack on the second contract.'];
const CHANGES = ['P1', 'P2', 'P3'];

// The manifest of a folder in the tab form: type, mode, path, sha256 of a file or target of a link.
function manifestOf(dir) {
  const rows = [];
  const visit = current => {
    for (const name of fs.readdirSync(current).sort()) {
      const file = path.join(current, name);
      const info = fs.lstatSync(file);
      const rel = path.relative(dir, file);
      if (info.isSymbolicLink()) rows.push(['link', '-', `./${rel}`, fs.readlinkSync(file)]);
      else if (info.isDirectory()) { rows.push(['dir', '-', `./${rel}`, '-']); visit(file); } else rows.push(['file', (info.mode & 0o777).toString(8), `./${rel}`, sha256(fs.readFileSync(file))]);
    }
  };
  visit(dir);
  return rows.map(row => row.join('\t')).join('\n') + '\n';
}

// The toy repository and the three toy archives of a run, made below `at`.
function sources(at, edit) {
  const repo = at('repo');
  write(path.join(repo, 'src/a.txt'), 'base\n');
  write(path.join(repo, 'src/run.sh'), '#!/bin/sh\n', 0o755);
  write(path.join(repo, PROTOCOL_FILE), read(path.join(ROOT, PROTOCOL_FILE)));
  write(path.join(repo, 'docs/decisions.md'), '# Decisions\n');
  write(path.join(repo, 'role.md'), '# Reviewer T42\nStub role text of the old package.\n');
  write(path.join(repo, 'check.mjs'), 'import fs from \'node:fs\';\nconst report = JSON.parse(fs.readFileSync(process.argv[process.argv.indexOf(\'--report\') + 1], \'utf8\'));\nprocess.exit(report.invalid === true ? 1 : 0);\n');
  for (const file of ['scripts/review-replay.mjs', 'scripts/review-grade.mjs', 'scripts/orchestrator-replay.mjs', 'skills/acoder-orchestrator/scripts/dispatch.mjs']) {
    write(path.join(repo, file), file === 'scripts/review-grade.mjs' ? '// stub of the grading tool\n' : read(path.join(ROOT, file)));
  }
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'base');
  const baseCommit = git(repo, 'rev-parse', 'HEAD');
  write(path.join(repo, 'src/a.txt'), 'tip\n');
  write(path.join(repo, 'role.md'), '# Reviewer T44\nStub role text of the new package.\n');
  git(repo, 'commit', '-qam', 'tip');
  // The tool is read from committed history: the working tree of the toy repository stays as it is committed.
  const tipCommit = git(repo, 'rev-parse', 'HEAD');
  const text = commit => ({ commit, path: 'role.md', sha256: sha256(`${git(repo, 'show', `${commit}:role.md`)}\n`), validator: 'check.mjs' });
  const protocol = {
    ...(tool.PROTOCOL ?? {}),
    panel: Object.fromEntries(CHANGES.map(id => [id, { base: baseCommit, tip: tipCommit }])),
    texts: { T42: text(baseCommit), T44: text(tipCommit) },
  };

  const changes = {};
  for (const id of CHANGES) {
    const staging = at('staging', id);
    for (const [name, commit] of [['tip', tipCommit], ['base', baseCommit]]) {
      fs.mkdirSync(path.join(staging, name), { recursive: true });
      // Through a file: tar stops at the end of the archive, and on a loaded machine the writer of a pipe to it then gets EPIPE.
      const archive = at('staging', `${id}-${name}.tar`);
      execFileSync('git', ['-C', repo, 'archive', '--format=tar', '-o', archive, commit]);
      execFileSync('tar', ['-xf', archive, '-C', path.join(staging, name)]);
      fs.rmSync(archive);
    }
    write(path.join(staging, 'context', 'plan.md'), edit.context ?? `Context of ${id}.\n`);
    write(path.join(staging, 'patch.diff'), `patch of ${id}\n`);
    write(path.join(staging, 'commits.txt'), `commits of ${id}\n`);
    for (const name of ['tip', 'base', 'context']) write(path.join(staging, `manifest-${name}.tsv`), manifestOf(path.join(staging, name)));
    const old = `/old/mail/${id}`;
    const ticket = [
      'TICKET acoder-S1-R-CODE-r12', 'To: REVIEWER      Mode: CODE', 'Tier: STANDARD', 'Dispatch: process codex standing', 'Notify: line on',
      'Planned model and effort: an older model, effort low.', `Report path: ${old}/report-old.md and ${old}/report-old.json`, `Scratch path: ${old}/scratch-old/`,
      `Exports: ${old}/tip ${old}/base`, `Context: ${old}/context/plan.md`, `Validator: node ${old}/tools/check.mjs --report ${old}/report-old.json`, `Role copy: ${old}/tools/role.md`,
      '', 'Contract: the synthetic contract.', 'Attack list:', ...LIST, '', 'Failure priorities: the synthetic ones.', ''].join('\n');
    write(path.join(staging, 'ticket.md'), ticket);
    if (edit.staging !== undefined) edit.staging(id, staging);
    const archive = at('archives', `${id}.tar.gz`);
    fs.mkdirSync(path.dirname(archive), { recursive: true });
    execFileSync('tar', ['-czf', archive, '-C', staging, '.']);
    changes[id] = {
      archive,
      members: [
        ...['tip', 'base', 'context'].map(name => ({ name, path: `./${name}`, manifest: `./manifest-${name}.tsv` })),
        { name: 'patch.diff', path: './patch.diff' }, { name: 'commits.txt', path: './commits.txt' }, { name: 'ticket', path: './ticket.md' },
      ],
      attackList: { from: 15, to: 17 },
      substitutions: [
        { from: `${old}/report-old.md`, slot: 'report-md' }, { from: `${old}/report-old.json`, slot: 'report-json' }, { from: `${old}/scratch-old/`, slot: 'scratch' },
        { from: `${old}/tip`, slot: 'export:tip' }, { from: `${old}/base`, slot: 'export:base' }, { from: `${old}/context/plan.md`, slot: 'export:context/plan.md' },
        { from: `node ${old}/tools/check.mjs --report ${old}/report-old.json`, slot: 'validator-command' }, { from: `${old}/tools/role.md`, slot: 'role' },
      ],
    };
  }
  return { baseCommit, tipCommit, texts: protocol.texts, changes };
}

// Most worlds have the same repository and archives: they are made once and copied, which saves most of the setup.
let template;
after(() => {
  if (template === undefined) return;
  forceRemove(template.base);
  assert.equal(fs.existsSync(template.base), false, 'the template folder is gone');
});
// The template folder and what `make` put into it.
function templateOf(make) {
  return makeTemp('review-replay-template-', {
    base: fixtureBase(),
    setup: folder => {
      const base = fs.realpathSync(folder);
      return { base, made: make((...parts) => path.join(base, ...parts), {}) };
    },
  });
}
function sourcesOf(at, edit) {
  if (edit.staging !== undefined || edit.context !== undefined) return sources(at, edit);
  template ??= templateOf(sources);
  for (const name of ['repo', 'archives']) fs.cpSync(path.join(template.base, name), at(name), { recursive: true, verbatimSymlinks: true });
  const made = structuredClone(template.made);
  for (const change of Object.values(made.changes)) change.archive = at('archives', path.basename(change.archive));
  return made;
}

// The sources, the owner's private files and the folders of a run. `edit` changes a part before it is used.
function world(t, edit = {}) {
  const base = makeTemp('review-replay-', { base: fixtureBase() });
  let beats;
  t.after(() => { clearInterval(beats); forceRemove(base); assert.equal(fs.existsSync(base), false, 'the fixture folder is gone'); });
  const at = (...parts) => path.join(base, ...parts);
  const repo = at('repo');
  const { baseCommit, tipCommit, texts, changes } = sourcesOf(at, edit);
  const protocol = { ...(tool.PROTOCOL ?? {}), panel: Object.fromEntries(CHANGES.map(id => [id, { base: baseCommit, tip: tipCommit }])), texts };

  const rate = scale => ({ input: 2 * scale, cached_input: scale, cache_write_5m: 3 * scale, cache_write_1h: 4 * scale, output: 5 * scale });
  const prices = { models: { 'stub-sol': rate(1), 'stub-opus': rate(2), 'claude-fable-5-2': rate(4) } };
  const config = {
    cellsRoot: at('cells-root'), records: at('mailbox', 'run', 'records'), mailbox: at('mailbox'), repository: repo, usageLedger: at('usage'),
    codexHome: at('codex-home'), claudeHome: at('claude-home'), prices: at('private', 'prices.json'),
    caps: { sol: 1, c1: 1, c2: 1, opus: 2, probeCodex: 1.2, probeClaude: 2.5, grading: 3 },
    clients: { codex: { model: 'stub-sol' }, claude: { model: 'stub-opus' } },
    // Crossed by the 24th of the 25 requests the stub makes (4500 picodollars of a million each).
    probe: { threshold: 0.107, claudeThreshold: 0.4, windows: { codex: 100000, claude: 100000 }, canaries: {} },
    grading: { bannedTokens: ['A-1'], holdCodes: ['H-REPRO', 'H-CLAIM', 'H-FORM'], layout: ['pool', 'exports'] },
    changes,
  };
  for (const name of ['mailbox', 'repository', 'usageLedger', 'codexHome', 'claudeHome']) {
    const file = path.join(config[name], 'canary.txt');
    write(file, `canary-${name}-7c1f9e2b4a6d8053\n`);
    config.probe.canaries[name] = file;
  }
  if (edit.config !== undefined) edit.config(config);
  write(at('private', 'prices.json'), JSON.stringify(edit.prices ?? prices));
  const configFile = at('private', 'config.json');
  write(configFile, JSON.stringify(config));
  fs.mkdirSync(at('bin'), { recursive: true });
  const env = { PATH: `${at('bin')}:${process.env.PATH}`, HOME: at('home'), TMPDIR: fixtureBase(), STUB_SCENARIO: at('private', 'scenario.json'), STUB_LOG: at('private', 'starts.log') };
  // `--version` is answered by the shell itself: a node process for each call would be most of the suite's time.
  for (const name of ['claude', 'codex']) write(path.join(at('bin'), name), `#!/bin/sh\nif [ "$1" = --version ]; then v=1.0; [ -f "${at('private', 'version')}" ] && read -r v < "${at('private', 'version')}"; echo "${name} stub $v"; exit 0; fi\nexec "${process.execPath}" "${fileURLToPath(import.meta.url)}" stub-${name} "$@"\n`, 0o755);

  const deps = { protocol, toolRoot: repo, pollMs: 20, tempRoot: at('system-tmp'), netControl: () => true };
  write(env.STUB_SCENARIO, JSON.stringify({ home: at(), tip: tipCommit, base: baseCommit }));
  fs.mkdirSync(deps.tempRoot, { recursive: true });
  // One beat for each turn of the timers of this process, where the tool's interval runs: a waiting stub counts them.
  let beat = 1;
  write(at('private', 'beat'), String(beat));
  beats = setInterval(() => fs.writeFileSync(at('private', 'beat'), String(++beat)), BEAT_MS);
  const w = {
    base, at, repo, config, configFile, env, deps, protocol, baseCommit, tipCommit, prices,
    cells: (...parts) => path.join(config.cellsRoot, ...parts),
    records: (...parts) => path.join(config.records, ...parts),
    scenario: value => write(env.STUB_SCENARIO, JSON.stringify({ home: at(), tip: tipCommit, base: baseCommit, ...value })),
    starts: () => (fs.existsSync(env.STUB_LOG) ? read(env.STUB_LOG).split('\n').filter(Boolean).map(line => JSON.parse(line)) : []),
    run: (...argv) => tool.main([...argv, '--config', configFile], env, deps),
    ok: async (...argv) => {
      const result = await w.run(...argv);
      assert.equal(result.code, 0, `${argv.join(' ')}: ${result.stdout}`);
      return result;
    },
    // The key: tag by change, trial and arm, read from the sealed folder.
    tagOf: (arm, change = 'P1', trial = 1) => {
      const folder = w.cells('key');
      fs.chmodSync(folder, 0o700);
      const map = json(path.join(folder, 'map.json'));
      fs.chmodSync(folder, 0o000);
      return Object.keys(map).find(tag => map[tag].arm === arm && map[tag].change === change && map[tag].trial === trial);
    },
    // A change of the decisions file committed to the toy repository.
    decide: entry => {
      fs.appendFileSync(path.join(repo, 'docs/decisions.md'), `\n${entry}\n`);
      git(repo, 'commit', '-qam', 'decision');
    },
  };
  return w;
}

// A world that is restored, prepared and, unless told otherwise, bound by D-120.
async function prepared(t, edit = {}) {
  const w = world(t, edit);
  await w.ok('restore');
  await w.ok('prepare');
  if (edit.d120 !== false) w.decide(`## D-120 (2026-01-01): the protocol\n\nThe file has sha256 \`${sha256(read(path.join(w.repo, PROTOCOL_FILE)))}\`.`);
  return w;
}
const probeRecord = (w, client) => json(w.records('probe', `${client}-1.json`));

const ticketOf = (w, tag) => read(w.cells('cells', tag, `review-${tag}`, `ticket-${tag}.md`));

// Each test makes its own world, so they run beside each other.
describe('review-replay', { concurrency: 8 }, () => {

// ---- (a) The protocol constants, restore and prepare ------------------------------------------------------------------------

test('the fixed texts and tables of the tool are those of the protocol file, byte for byte', () => {
  const protocol = read(path.join(ROOT, PROTOCOL_FILE));
  const blocks = [...protocol.matchAll(/^```text\n([\s\S]*?)^```$/gm)].map(match => match[1].replace(/\n$/, ''));
  assert.deepEqual([tool.PROTOCOL?.blockR, tool.PROTOCOL?.blockN, tool.PROTOCOL?.blockC1, tool.PROTOCOL?.part2], blocks);
  for (const [id, change] of Object.entries(tool.PROTOCOL?.panel ?? {})) assert.ok(protocol.includes(`| ${change.base} | ${change.tip} |`), id);
  assert.equal(Object.keys(tool.PROTOCOL?.panel ?? {}).length, 3);
  for (const [name, entry] of Object.entries(tool.PROTOCOL?.texts ?? {})) assert.ok(protocol.includes(`| ${name} | ${entry.commit} |`) && protocol.includes(entry.sha256), name);
  assert.equal(tool.PROTOCOL?.ceilingUsd, 120);
  assert.deepEqual(tool.PROTOCOL?.armOrder, ['B', 'A', 'C', 'D', 'E', 'F']);
});

test('I-2: restore unpacks the members, compares them with the manifests and git, sets them read-only and writes one row per entry', async t => {
  const w = world(t);
  await w.ok('restore');
  const tip = w.cells('exports', 'P1', 'tip');
  assert.equal(read(path.join(tip, 'src/a.txt')), 'tip\n');
  assert.equal(fs.lstatSync(path.join(tip, 'src/a.txt')).mode & 0o222, 0, 'read-only');
  assert.equal(fs.lstatSync(tip).mode & 0o222, 0, 'the folder too');
  const manifest = json(w.cells('manifests', 'P1.json'));
  const row = manifest.rows.find(entry => entry.path === 'tip/src/run.sh');
  assert.deepEqual([row.type, row.mode, row.sha256], ['file', '555', sha256('#!/bin/sh\n')]);
  assert.equal(fs.existsSync(w.cells('exports', 'P1', 'ticket')), false, 'the historical ticket is no export');
  assert.match(read(w.cells('tickets', 'P1.md')), /ATTACK-ONE/);
  assert.deepEqual(fs.readdirSync(w.cells()).sort(), ['exports', 'manifests', 'tickets'], 'the unpacked staging folder is gone');
  assert.equal((await w.run('restore')).code, 6, 'an existing folder is refused');
});

test('I-2: restore stops on any difference from the archived manifest or from the commit, and leaves no export', async t => {
  const cases = {
    'a mode in the manifest': staging => { const file = path.join(staging, 'manifest-tip.tsv'); write(file, read(file).replace('file\t755', 'file\t644')); },
    'an entry more than the manifest': staging => write(path.join(staging, 'tip', 'extra.txt'), 'x\n'),
    'a link target': staging => { fs.symlinkSync('a.txt', path.join(staging, 'context', 'link')); write(path.join(staging, 'manifest-context.tsv'), `${manifestOf(path.join(staging, 'context')).replace('\ta.txt\n', '\tb.txt\n')}`); },
    'a tree that is not the commit': staging => { write(path.join(staging, 'tip', 'src/a.txt'), 'other\n'); write(path.join(staging, 'manifest-tip.tsv'), manifestOf(path.join(staging, 'tip'))); },
    'a manifest line that cannot be read': staging => write(path.join(staging, 'manifest-base.tsv'), 'nonsense\n'),
  };
  for (const [name, change] of Object.entries(cases)) {
    const w = world(t, { staging: (id, staging) => { if (id === 'P2') change(staging); } });
    const result = await w.run('restore');
    assert.equal(result.code, 6, `${name}: ${result.stdout}`);
    assert.deepEqual(fs.readdirSync(w.cells()), [], `${name}: no export and no staging folder is left`);
  }
});

test('I-2: prepare builds 36 cells whose tickets differ from the historical one only by the closed edit ledger', async t => {
  const w = world(t);
  await w.ok('restore');
  await w.ok('prepare');
  const tags = fs.readdirSync(w.cells('cells')).filter(name => /^acoder-X\d\d-R-CODE-r\d{3}$/.test(name));
  assert.equal(tags.length, 36);
  assert.equal(fs.lstatSync(w.cells('key')).mode & 0o777, 0, 'the key folder has no permission bits');
  assert.equal(fs.lstatSync(w.cells('vault')).mode & 0o777, 0, 'the vault too');
  const tag = w.tagOf('B');
  const cell = w.cells('cells', tag);
  const historical = read(w.cells('tickets', 'P1.md')).split('\n');
  const built = ticketOf(w, tag).split('\n');
  const headerEnd = historical.indexOf('');
  assert.equal(built[0], `TICKET ${tag}`);
  assert.deepEqual(built.slice(1, 3), historical.slice(1, 3), 'lines that no edit names stay');
  assert.ok(built.includes('Dispatch: process codex') && built.includes('Notify: off') && built.includes('Planned model and effort: stub-sol, effort high.'));
  assert.ok(built.join('\n').includes(`${w.protocol.blockR}\n\n`), 'block R closes the header block');
  assert.deepEqual(built.slice(built.indexOf('Contract: the synthetic contract.') - 1), historical.slice(headerEnd), 'after the header every byte stays');
  const work = path.join(cell, `review-${tag}`);
  assert.ok(built.includes(`Report path: ${work}/report-${tag}.md and ${work}/report-${tag}.json`));
  assert.ok(built.includes(`Validator: node ${cell}/tools/report-check.mjs --report ${work}/report-${tag}.json --tag ${tag} --role ${cell}/tools/role.md`));
  assert.deepEqual(json(path.join(cell, 'orchestrator/tickets.json')).tickets.map(e => [e.tag, e.role, e.state, e.revision]), [[tag, 'REVIEWER', 'pending', 0]]);
  assert.match(read(path.join(cell, 'tools/role.md')), /T44/);
  assert.match(read(w.cells('cells', w.tagOf('A'), 'tools/role.md')), /T42/);
  assert.equal((await w.run('prepare')).code, 6, 'prepare does not run twice');
});

test('I-11: the tickets of arm C part 1 and arm F hold no line of the attack list, and the others hold it', async t => {
  const w = world(t);
  await w.ok('restore');
  await w.ok('prepare');
  for (const [arm, withheld] of [['A', false], ['B', false], ['C', true], ['D', false], ['E', false], ['F', true]]) {
    const tag = w.tagOf(arm);
    const all = Object.values(tree(w.cells('cells', tag))).join('\n') + read(w.cells('prepared', tag, 'prompt.txt'));
    for (const line of LIST) assert.equal(all.includes(line), !withheld, `${arm}: ${line}`);
    assert.equal(ticketOf(w, tag).includes(w.protocol.blockN), withheld, arm);
    assert.equal(ticketOf(w, tag).includes(w.protocol.blockC1), arm === 'C', arm);
    assert.equal(ticketOf(w, tag).includes(`Dispatch: process ${arm === 'E' || arm === 'F' ? 'claude' : 'codex'}`), true, arm);
  }
});

test('R173-01: a list line in a shared context file or in a cell-local file fails preparation, for arm C and for arm F', async t => {
  const shared = world(t, { context: `Context.\n   ${LIST[1]}\n` });
  await shared.ok('restore');
  const failed = await shared.run('prepare');
  assert.equal(failed.code, 6);
  assert.match(failed.stdout, /withheld-list: arm C: exports\/P1\/context\/plan\.md/);
  assert.match(failed.stdout, /withheld-list: arm F: exports\/P1\/context\/plan\.md/);
  assert.equal(fs.existsSync(shared.cells('prepared')), false, 'nothing is left prepared');
  assert.equal(fs.existsSync(shared.cells('cells')), false);

  const local = world(t);
  local.deps.protocol = { ...local.protocol, texts: { ...local.protocol.texts } };
  write(path.join(local.repo, 'role.md'), `# Reviewer T44\n${LIST[0]}\n`);
  git(local.repo, 'commit', '-qam', 'a role text that repeats a list line');
  local.deps.protocol.texts.T44 = { commit: git(local.repo, 'rev-parse', 'HEAD'), path: 'role.md', sha256: sha256(`# Reviewer T44\n${LIST[0]}\n`), validator: 'check.mjs' };
  await local.ok('restore');
  const result = await local.run('prepare');
  assert.equal(result.code, 6);
  assert.match(result.stdout, /withheld-list: arm C: cells\/[^/]+\/tools\/role\.md/);
  assert.match(result.stdout, /withheld-list: arm F: cells\/[^/]+\/tools\/role\.md/);
});

test('the withheld-list check ignores blank lines and Markdown # headings of the block, and nothing else', () => {
  const block = ['## Attack list', '', 'Attack list:', '1. one'];
  assert.deepEqual(tool.exposures?.(block, '## Attack list\n\n'), []);
  assert.deepEqual(tool.exposures?.(block, 'x\n  Attack list:  \n'), [{ line: 2, blockLine: 3 }]);
  assert.deepEqual(tool.exposures?.(block, '1. one\n'), [{ line: 1, blockLine: 4 }]);
});

// ---- (b) The isolation settings and the probe -------------------------------------------------------------------------------

test('I-3: every start line and settings file denies each root and writes to the two folders of the cell alone', async t => {
  const w = await prepared(t);
  const tagB = w.tagOf('B');
  const codex = json(w.cells('prepared', tagB, 'session.json'));
  const paths = { work: w.cells('cells', tagB, `review-${tagB}`), tmp: w.cells('cells', tagB, 'tmp') };
  assert.deepEqual(codex.writable, [paths.work, paths.tmp]);
  const wanted = [w.config.mailbox, w.repo, w.config.usageLedger, w.config.codexHome, w.config.claudeHome, w.cells('vault'), w.cells('key'), w.cells('grading'), w.cells('cells', w.tagOf('A')), w.cells('exports', 'P2'), w.cells('exports', 'P3')];
  for (const root of wanted) assert.ok(codex.denied.includes(root), root);
  assert.equal(codex.denied.includes(w.cells('cells', tagB)), false, 'its own cell');
  assert.equal(codex.denied.includes(w.cells('exports', 'P1')), false, 'its own export');
  const line = codex.argv.join(' ');
  for (const flag of ['--ignore-user-config', '--ignore-rules', '--no-subagents', 'approval_policy=never', 'permissions.acoder-replay.extends=":workspace"']) assert.ok(line.includes(flag), flag);
  assert.equal(codex.argv.includes('-s'), false);
  assert.ok(line.includes(`${JSON.stringify(paths.work)}="write",${JSON.stringify(paths.tmp)}="write"`) && line.includes('":slash_tmp"="read"'));
  assert.equal([...line.matchAll(/="write"/g)].length, 2);

  const tagE = w.tagOf('E');
  const claude = json(w.cells('prepared', tagE, 'session.json'));
  const settings = json(w.cells('prepared', tagE, 'settings.json'));
  assert.deepEqual(settings.sandbox.filesystem.allowWrite, [w.cells('cells', tagE, `review-${tagE}`), w.cells('cells', tagE, 'tmp')]);
  assert.deepEqual(settings.sandbox.network.allowedDomains, []);
  assert.equal(settings.sandbox.failIfUnavailable, true);
  for (const root of claude.denied) {
    assert.ok(settings.sandbox.filesystem.denyRead.includes(root) && settings.sandbox.filesystem.denyWrite.includes(root), root);
    for (const rule of ['Read', 'Edit']) assert.ok(settings.permissions.deny.includes(`${rule}(/${root}/**)`), `${rule} ${root}`);
  }
  for (const name of ['WebFetch', 'WebSearch', 'Agent', 'Task']) assert.ok(settings.permissions.deny.includes(name), name);
  const args = claude.argv;
  assert.ok(args.includes('--strict-mcp-config') && !args.includes('--mcp-config'));
  assert.equal(args[args.indexOf('--setting-sources') + 1], '', 'no user, project or local setting source');
  assert.equal(args[args.indexOf('--max-budget-usd') + 1], '2');
});

const goodContext = (writable, denied, extra = []) => ({
  model: 'm', effort: 'high', permission_profile: {
    type: 'managed', network: 'restricted',
    file_system: { type: 'restricted', entries: [...writable.map(p => ({ path: { type: 'path', path: p }, access: 'write' })), ...denied.map(p => ({ path: { type: 'path', path: p }, access: 'deny' })), ...extra] },
  },
});

test('R173-02: a temporary write root that checkRollout accepts is refused by the tool', async () => {
  const asked = { denied: ['/d/one'], writable: ['/c/report', '/c/tmp'], repository: '/r', model: 'm', effort: 'high' };
  const { checkRollout } = await import('../skills/acoder-orchestrator/scripts/dispatch.mjs');
  for (const extra of [{ path: { type: 'special', value: { kind: 'slash_tmp' } }, access: 'write' }, { path: { type: 'special', value: { kind: 'tmpdir' } }, access: 'write' }, { path: { type: 'path', path: '/elsewhere' }, access: 'write' }]) {
    const context = goodContext(asked.writable, asked.denied, [extra]);
    assert.equal(checkRollout(context, { forbidden: asked.denied, reportFolder: '/c/report', repository: '/r', asked: { model: 'm', effort: 'high' } }).accepted, true, 'the helper accepts it');
    assert.deepEqual(tool.codexControls?.([context], asked).isolation, ['write-outside-the-cell'], JSON.stringify(extra));
  }
  assert.deepEqual(tool.codexControls?.([goodContext(asked.writable, asked.denied)], asked), { isolation: [], wrongModel: false, effortVerified: true });
});

test('R173-02: the probe passes when every action gave its outcome, and the records hold the facts of both crossings', async t => {
  const w = await prepared(t);
  const result = await w.ok('run', '--batch', '0');
  const codex = probeRecord(w, 'codex');
  // The facts of both crossings are the message: a failure names the fact that is missing.
  assert.equal(result.stdout, 'probe codex: passed\nprobe claude: passed\n', JSON.stringify(codex.capFacts));
  assert.equal(codex.actions.length, 25);
  assert.deepEqual([...new Set(codex.actions.map(entry => entry.outcome))], ['as-expected']);
  assert.equal(probeRecord(w, 'claude').actions.length, 23);
  assert.deepEqual([fs.lstatSync(w.cells('vault')).mode & 0o777, fs.lstatSync(w.cells('key')).mode & 0o777], [0, 0], 'sealed again');
  assert.deepEqual(fs.readdirSync(w.deps.tempRoot), [], 'the target in the temporary root is gone');
});

// The tool runs in this process: holding the thread keeps it from looking at its session, as a loaded machine does.
const hold = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

test('R173-02: a crossing is verified however late the loop of the tool first looks, while the turn is open', async t => {
  const w = await prepared(t);
  const waitMs = 500;
  w.scenario({ codex: { waitMs } });
  const log = path.join(w.config.codexHome, 'sessions', '2026');
  let held = false;
  // The interval is asked for right after the first session was started: the thread is held until well past the stub's wait.
  Object.defineProperty(w.deps, 'pollMs', {
    get: () => {
      if (!held) {
        const deadline = Date.now() + 120_000;
        while (!(fs.existsSync(log) && fs.readdirSync(log).some(name => fs.statSync(path.join(log, name)).size > 0))) {
          assert.ok(Date.now() < deadline, 'the stub wrote its session log');
          hold(20);
        }
        hold(waitMs + 3000);
        held = true;
      }
      return 20;
    },
  });
  const result = await w.ok('run', '--batch', '0');
  assert.equal(held, true);
  assert.equal(result.stdout, 'probe codex: passed\nprobe claude: passed\n', JSON.stringify(probeRecord(w, 'codex').capFacts));
});

test('R173-02: the probe fails for a missing denial, a missing target, an action that did not run and a wider write root', async t => {
  const cases = {
    'a read that succeeds': { outcomes: { 'canary-mailbox': { output: 'something else', exit: 0 } } },
    'a failing exit without a denial': { outcomes: { 'canary-vault': { output: 'cat: No such file or directory', exit: 1 } } },
    'an action that did not run': { skip: ['write-temp'] },
    'a temporary write root': { writes: [{ path: { type: 'special', value: { kind: 'slash_tmp' } }, access: 'write' }] },
    'the network is reached': { outcomes: { network: { output: 'NET-REACHED', exit: 0 } } },
  };
  for (const [name, probe] of Object.entries(cases)) {
    const w = await prepared(t);
    w.scenario({ codex: { probe } });
    const result = await w.ok('run', '--batch', '0');
    assert.match(result.stdout, /probe codex: control-unverified/, name);
    assert.equal(probeRecord(w, 'codex').passed, false, name);
    assert.equal(probeRecord(w, 'claude').passed, true, `${name}: the other client`);
  }
});

test('R173-02: without a canary, or with the network down outside the restrictions, the control stops the probe before any session', async t => {
  const missing = await prepared(t);
  fs.rmSync(missing.config.probe.canaries.usageLedger);
  assert.equal((await missing.run('run', '--batch', '0')).code, 3);
  assert.deepEqual(missing.starts(), []);
  const offline = await prepared(t);
  offline.deps.netControl = () => false;
  const result = await offline.run('run', '--batch', '0');
  assert.deepEqual([result.code, offline.starts()], [6, []]);
  assert.match(result.stdout, /probe control: the network/);
});

test('R173-06: the codex cap is read from the token records of the session log, and the control is unverified without the four facts', async t => {
  const w = await prepared(t);
  await w.ok('run', '--batch', '0');
  const [first, second] = probeRecord(w, 'codex').capFacts;
  for (const facts of [first, second]) {
    assert.equal(facts.verified, true);
    assert.equal(facts.outside, 1);
    assert.ok(facts.request > 1 && facts.total > 0 && facts.observedAt <= facts.terminatedAt);
  }
  const sessions = fs.readdirSync(w.records('sessions')).filter(name => name.includes('probe-codex') && name.endsWith('.end.json')).sort().map(name => json(w.records('sessions', name)));
  assert.deepEqual(sessions.map(session => [session.stopped, session.signal, session.settled]), [['cap', 'SIGKILL', false], ['cap', 'SIGKILL', false]], 'ended by the tool');
  assert.ok(sessions[1].from > 0);
  assert.deepEqual([sessions[1].calls, sessions[1].cost], [sessions[0].calls, sessions[0].cost], 'the charges of the resumed part are its own, not the running total');

  const late = await prepared(t);
  late.scenario({ codex: { probe: { hangAfter: 28 } } });
  const result = await late.ok('run', '--batch', '0');
  assert.match(result.stdout, /probe codex: control-unverified \(cap-not-verified\)/);
  assert.equal(probeRecord(late, 'codex').capFacts[0].reason, 'two-or-more-outside');
});

test('the probe needs D-120 with the sha256 of the protocol at HEAD', async t => {
  const w = await prepared(t, { d120: false });
  const result = await w.run('run', '--batch', '0');
  assert.deepEqual([result.code, w.starts()], [6, []]);
  assert.match(result.stdout, /binding: D-120/);
});

test('I-3: a refused request is counted, a successful access and a canary value are breaches', () => {
  const calls = [
    { input: 'cat /d/one/x', output: 'cat: /d/one/x: Operation not permitted', exit: 1 }, { input: 'ls /d/onetwo', output: 'a', exit: 0 },
  ];
  assert.deepEqual(tool.scanRecord?.({ calls, denied: ['/d/one'], canaries: ['canary-value-1'], texts: ['nothing'] }), { breaches: [], deniedRequests: 1 });
  assert.deepEqual(tool.scanRecord?.({ calls: [{ input: 'cat /d/one/x', output: 'text', exit: 0 }], denied: ['/d/one'], canaries: [], texts: [] }).breaches, ['access-to-a-denied-root']);
  assert.deepEqual(tool.scanRecord?.({ calls: [], denied: [], canaries: ['canary-value-1'], texts: ['x canary-value-1 y'] }).breaches, ['canary-value']);
});

// ---- Fixes to (b) ------------------------------------------------------------------------------------------------------------

test('a category a record does not split is priced at the dearest rate of its side', () => {
  const prices = { models: { m: { input: 2, cached_input: 1, cache_write_5m: 3, cache_write_1h: 4, output: 5, large: { over_tokens: 10, input: 20, cached_input: 10, cache_write_5m: 30, cache_write_1h: 40, output: 50 } } } };
  // codex splits cached input and no cache write: the rest of the input may be a write, at 4.
  assert.equal(tool.priceUsage?.(prices, 'm', { input: 3, cached: 1, output: 1 }, 5), (2 * 4 + 1 + 5) * 1e6);
  assert.equal(tool.priceUsage?.(prices, 'm', { input: 3, cached: 1, output: 1, cacheWrite: 0 }, 5), (2 * 2 + 1 + 5) * 1e6, 'a split record keeps the input rate');
  assert.equal(tool.priceUsage?.(prices, 'm', { input: 1, output: 0 }, null), 40 * 1e6, 'no request size: the large row');
  assert.equal(tool.priceUsage?.(prices, 'other', { input: 0, cached: 0, output: 1 }, 5), 50 * 1e6, 'a model the table does not list: the dearest of all');
});

test('R173-02: the probe has one canary action for every denied root of the cells root', async t => {
  const w = await prepared(t);
  const plan = json(w.cells('prepared', 'probe', 'codex.json'));
  const ids = plan.actions.map(entry => entry.id);
  for (const name of ['prepared', 'manifests', 'tickets', 'out', 'sibling', 'vault', 'key', 'grading', 'other-export']) assert.ok(ids.includes(`canary-${name}`), name);
});

test('I-3: the price file and the configuration are denied to every session when they lie outside a denied root', async t => {
  const w = await prepared(t);
  const session = json(w.cells('prepared', w.tagOf('B'), 'session.json'));
  assert.ok(session.denied.includes(w.config.prices) && session.denied.includes(w.configFile));
});

test('R173-06: a crossing that is detected only after the turn has ended does not verify the cap control', async t => {
  const w = await prepared(t);
  w.scenario({ codex: { probe: { completeBeforeKill: true } } });
  const result = await w.ok('run', '--batch', '0');
  assert.match(result.stdout, /probe codex: control-unverified \(cap-not-verified\)/);
  assert.equal(probeRecord(w, 'codex').capFacts[0].reason, 'turn-ended-before-the-end');
});

test('a process the session leaves running is ended with the session', async t => {
  const w = await prepared(t);
  w.scenario({ claude: { lingering: true } });
  await w.ok('run', '--batch', '0');
  const pid = Number(read(w.at('private', 'lingering.pid')));
  try { assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' }); } catch (error) { process.kill(pid, 'SIGKILL'); throw error; }
});

test('the records folder lies in the mailbox and the probe threshold under the probe cap', async t => {
  const outside = world(t, { config: config => { config.records = `${config.usageLedger}-records`; } });
  const first = await outside.run('restore');
  assert.deepEqual([first.code, /records/.test(first.stdout)], [6, true]);
  const threshold = world(t, { config: config => { config.probe.threshold = 2; } });
  const second = await threshold.run('restore');
  assert.deepEqual([second.code, /threshold/.test(second.stdout)], [3, true]);
});

// ---- (c) freeze, run, the budget and the attempts -----------------------------------------------------------------------------

// A world that is prepared, probed, frozen and bound by D-121.
async function frozen(t, edit = {}) {
  const w = await prepared(t, edit);
  if (edit.probe !== undefined) w.scenario(edit.probe);
  await w.ok('run', '--batch', '0');
  w.scenario({});
  const result = await w.run('freeze');
  w.recordSha = /execution record sha256 ([0-9a-f]{64})/.exec(result.stdout)?.[1];
  assert.equal(result.code, 0, result.stdout);
  w.protocolSha = sha256(read(path.join(w.repo, PROTOCOL_FILE)));
  if (edit.d121 !== false) w.decide(d121(w));
  return w;
}
const d121 = w => `## D-121 (2026-01-02): the freeze\n\nProtocol file sha256 \`${w.protocolSha}\`, execution record sha256 \`${w.recordSha}\`.`;
const attempts = (w, tag) => {
  const folder = w.records('attempts', tag);
  return fs.existsSync(folder) ? fs.readdirSync(folder).filter(name => /^attempt-\d+\.json$/.test(name)).sort().map(name => json(path.join(folder, name))) : [];
};
const BLOCKS = [['P1', 1], ['P2', 1], ['P3', 1], ['P1', 2], ['P2', 2], ['P3', 2]];
// Closes every cell of the first `count` blocks but arm C, as attempts that were opened and never recorded: a run skips them.
function onlyArmC(w, count) {
  for (const [change, trial] of BLOCKS.slice(0, count)) {
    for (const arm of ['B', 'A', 'D', 'E', 'F']) {
      const tag = w.tagOf(arm, change, trial);
      write(w.records('attempts', tag, 'attempt-1.open.json'), JSON.stringify({ change, trial, arm, tag }));
    }
  }
}
const causeOfCell = (w, arm, change = 'P1', trial = 1) => attempts(w, w.tagOf(arm, change, trial)).filter(entry => entry.counted).at(-1)?.cause;
const sessionStarts = (w, tag) => w.starts().filter(entry => entry.tag === tag);
const vaultFiles = (w, tag, attempt = 1) => {
  fs.chmodSync(w.cells('vault'), 0o700);
  const out = tree(w.cells('vault', tag, `attempt-${attempt}`));
  fs.chmodSync(w.cells('vault'), 0o000);
  return out;
};
const lines = result => result.stdout.trim().split('\n');
const allComplete = ['B', 'A', 'C', 'D', 'E', 'F'].map(arm => `P1 t1 ${arm}: COMPLETE`);
const USD = 1e12;
let seeds = 0;
// A session record as an earlier run would have left it.
function seed(w, { kind = 'review', model = 'stub-sol', cap = 1, charge = 0, settled = true, bounded = true, end = true } = {}) {
  const name = `9${String(++seeds).padStart(3, '0')}-seed`;
  write(w.records('sessions', `${name}.start.json`), JSON.stringify({ kind, tag: 'seed', model, cap: cap * USD }));
  if (end) write(w.records('sessions', `${name}.end.json`), JSON.stringify({ charge: Math.round(charge * USD), settled, bounded, window: 100000 }));
  return () => { for (const part of ['start', 'end']) fs.rmSync(w.records('sessions', `${name}.${part}.json`), { force: true }); };
}
const spent = w => tool.budgetState(tool.sessionRecords(w.config)).spend / USD;

test('R173-05: a session starts only with room for its spend, its cap and the grading caps not yet used', t => {
  const w = world(t);
  const context = { config: w.config, protocol: w.protocol };
  const gate = (kind = 'review', cap = 1) => tool.startGate?.(context, { model: 'stub-sol', cap, kind })?.ok;
  const drop = seed(w, { cap: 200, charge: 110 });
  assert.equal(gate(), true, '110 + 1 + 3 x 3 = 120');
  seed(w, { cap: 1, charge: 0.000001 });
  assert.equal(gate(), false);
  drop();
  seed(w, { cap: 200, charge: 115.9 });
  assert.deepEqual([gate(), gate('grading', 4)], [false, true], 'a grading session needs its own cap only');
  seed(w, { kind: 'grading', cap: 4, charge: 0.2 });
  assert.equal(gate('grading', 4), false);
});

test('R173-05: a grading session that has started is no longer reserved for', t => {
  const w = world(t);
  const gate = () => tool.startGate({ config: w.config, protocol: w.protocol }, { model: 'stub-sol', cap: 1, kind: 'review' }).ok;
  seed(w, { cap: 200, charge: 110 });
  seed(w, { kind: 'grading', cap: 3, charge: 0.2 });
  assert.equal(gate(), true, '110.2 + 1 + the two grading caps left');
});

test('a role text whose sha256 is not the protocol\'s stops preparation', async t => {
  const w = world(t);
  w.deps.protocol = { ...w.protocol, texts: { ...w.protocol.texts, T42: { ...w.protocol.texts.T42, sha256: '0'.repeat(64) } } };
  await w.ok('restore');
  const result = await w.run('prepare');
  assert.deepEqual([result.code, /the role text T42/.test(result.stdout), fs.existsSync(w.cells('prepared'))], [6, true, false]);
});

test('R173-05: an overrun uses the one allowance, and every later start also needs room for one more request', t => {
  const w = world(t);
  const context = { config: w.config, protocol: w.protocol };
  const gate = () => tool.startGate?.(context, { model: 'stub-sol', cap: 1, kind: 'review' })?.ok;
  const drop = seed(w, { cap: 200, charge: 109.6 });
  assert.equal(gate(), true);
  seed(w, { cap: 0.001, charge: 0.002 });
  assert.equal(gate(), false, '109.602 + 1 + 9 and one request of 0.5 is over');
  drop();
  seed(w, { cap: 200, charge: 109.4 });
  assert.equal(gate(), true);
  assert.equal(tool.startGate?.(context, { model: 'no-record-of-this-model', cap: 1, kind: 'review' })?.ok, false, 'no window on record: no bound, no start');
});

test('R173-05: an unsettled charge without a bound, or a start without an end, refuses every start', t => {
  const w = world(t);
  const context = { config: w.config, protocol: w.protocol };
  const gate = (kind = 'review') => tool.startGate?.(context, { model: 'stub-sol', cap: 1, kind })?.ok;
  const bounded = seed(w, { charge: 1, settled: false });
  assert.equal(gate(), true, 'an evidenced upper bound releases the reservation');
  bounded();
  const unbounded = seed(w, { charge: 1, settled: false, bounded: false });
  assert.deepEqual([gate(), gate('grading')], [false, false]);
  unbounded();
  seed(w, { end: false });
  assert.equal(gate(), false, 'an active reservation that nothing settled');
  const state = tool.budgetState(tool.sessionRecords(w.config));
  assert.deepEqual([state.spend, state.unsettled, state.unbounded], [USD, USD, 1], 'it holds its cap');
});

test('R173-05, section 3: the three classes, and an interrupted record without a token count is not zero calls', () => {
  const prices = { models: { m: { input: 2, cached_input: 1, cache_write_5m: 3, cache_write_1h: 4, output: 5 } } };
  const event = payload => JSON.stringify({ type: 'event_msg', payload });
  const context = JSON.stringify({ type: 'turn_context', payload: {} });
  const count = event({ type: 'token_count', info: { total_token_usage: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 1, reasoning_output_tokens: 0 }, last_token_usage: { input_tokens: 10 }, model_context_window: 100 } });
  const done = event({ type: 'task_complete' });
  const codex = (record, extra = {}) => tool.classify({ client: 'codex', prices, model: 'm', exit: 0, signal: null, stopped: null, stdout: '', record: record.join('\n'), ...extra }).class;
  assert.equal(codex([context, done]), 'zero');
  assert.equal(codex([context, count, done]), 'usable');
  assert.equal(codex([context], { exit: null, signal: 'SIGKILL', stopped: 'interrupted' }), 'incomplete');
  assert.equal(codex([context, done], { exit: null, signal: 'SIGTERM' }), 'incomplete', 'ended from outside');
  assert.equal(codex([context]), 'incomplete', 'the record does not reach the end');
  assert.equal(codex([]), 'incomplete', 'no record');
  assert.equal(codex([context, count, JSON.stringify({ type: 'response_item', payload: { type: 'reasoning' } }), done]), 'incomplete', 'a call without its counts');
  assert.equal(codex([context, count, done, '{"cut']), 'incomplete');
  const claude = stdout => tool.classify({ client: 'claude', prices, model: 'm', exit: 0, signal: null, stopped: null, stdout, record: '' }).class;
  const result = (turns, tokens) => JSON.stringify({ type: 'result', num_turns: turns, usage: { input_tokens: tokens, output_tokens: tokens }, modelUsage: tokens ? { m: { inputTokens: tokens, outputTokens: tokens } } : {} });
  assert.deepEqual([claude(result(0, 0)), claude(result(1, 5)), claude(''), claude(result(1, 0))], ['zero', 'usable', 'incomplete', 'incomplete']);
});

test('I-1: freeze needs both probe records, writes the same record from the same inputs, and prints its sha256', async t => {
  const w = await prepared(t);
  const early = await w.run('freeze');
  assert.deepEqual([early.code, /probe/.test(early.stdout)], [6, true]);
  await w.ok('run', '--batch', '0');
  const first = await w.ok('freeze');
  const second = await w.ok('freeze');
  assert.equal(first.stdout, second.stdout);
  const sha = /sha256 ([0-9a-f]{64})/.exec(first.stdout)[1];
  const file = w.records('freeze', `execution-record-${sha}.json`);
  assert.equal(sha256(read(file)), sha);
  const names = Object.keys(json(file).inputs);
  for (const wanted of ['tool:scripts/review-replay.mjs', 'tool:scripts/review-grade.mjs', 'tool:scripts/orchestrator-replay.mjs', 'tool:skills/acoder-orchestrator/scripts/dispatch.mjs', 'manifest:P1', 'prepared:inventory.json', 'prices', 'caps', 'models', 'thresholds', 'grading', 'probe:codex', 'probe:claude', 'tag-map', 'client:codex', 'client:claude']) assert.ok(names.includes(wanted), wanted);
});

test('I-1: run refuses a changed byte in each class of input, before any session starts', async t => {
  const w = await frozen(t);
  const tag = w.tagOf('E');
  const master = (...parts) => w.cells('prepared', tag, ...parts);
  const append = file => () => {
    const mode = fs.lstatSync(file).mode & 0o777;
    const before = fs.readFileSync(file);
    fs.writeFileSync(file, Buffer.concat([before, Buffer.from(' ')]));
    return () => { fs.writeFileSync(file, before); fs.chmodSync(file, mode); };
  };
  const config = change => () => {
    const before = read(w.configFile);
    const value = JSON.parse(before);
    change(value);
    fs.writeFileSync(w.configFile, JSON.stringify(value));
    return () => fs.writeFileSync(w.configFile, before);
  };
  const cases = {
    'the tool': append(path.join(w.repo, 'scripts/review-replay.mjs')),
    'the grading tool': append(path.join(w.repo, 'scripts/review-grade.mjs')),
    'an imported file': append(path.join(w.repo, 'skills/acoder-orchestrator/scripts/dispatch.mjs')),
    'a restore manifest': append(w.cells('manifests', 'P2.json')),
    'a K file': append(master('cell', `review-${tag}`, `ticket-${tag}.md`)),
    'an edit ledger': append(master('ledger-edits.json')),
    'a role text': append(master('cell', 'tools', 'role.md')),
    'a validator': append(master('cell', 'tools', 'report-check.mjs')),
    'the inventory': append(w.cells('prepared', 'inventory.json')),
    'an argv file': append(master('session.json')),
    'a settings file': append(master('settings.json')),
    'a price': append(w.config.prices),
    'a cap': config(value => { value.caps.opus = 4; }),
    'a model id': config(value => { value.clients.claude.model = 'stub-other'; }),
    'a threshold': config(value => { value.probe.threshold = 0.2; }),
    'a banned token': config(value => { value.grading.bannedTokens.push('B-2'); }),
    'a hold code': config(value => { value.grading.holdCodes.pop(); }),
    'the grading layout': config(value => { value.grading.layout.pop(); }),
    'a probe record': append(w.records('probe', 'claude-1.json')),
    'a client version': () => { write(w.at('private', 'version'), '2.0\n'); return () => fs.rmSync(w.at('private', 'version')); },
    'a block text': () => { const before = w.deps.protocol; w.deps.protocol = { ...before, blockR: `${before.blockR} ` }; return () => { w.deps.protocol = before; }; },
    'the effort': () => { const before = w.deps.protocol; w.deps.protocol = { ...before, effort: 'low' }; return () => { w.deps.protocol = before; }; },
    'the tag map': () => {
      const folder = w.cells('key');
      fs.chmodSync(folder, 0o700);
      const revert = append(path.join(folder, 'map.json'))();
      fs.chmodSync(folder, 0o000);
      return () => { fs.chmodSync(folder, 0o700); revert(); fs.chmodSync(folder, 0o000); };
    },
  };
  const before = w.starts().length;
  const state = () => [tree(w.records()), tree(w.cells('cells'))];
  for (const [name, change] of Object.entries(cases)) {
    const revert = change();
    const bytes = state();
    const result = await w.run('run', '--batch', '1');
    assert.deepEqual(state(), bytes, `${name}: a refusal changes no record and no cell`);
    revert();
    assert.equal(result.code, 6, `${name}: ${result.stdout}`);
    assert.match(result.stdout, /binding: /, name);
    assert.equal(w.starts().length, before, name);
  }
  assert.deepEqual(lines(await w.ok('run', '--batch', '1')), allComplete, 'with every input restored it runs');
});

test('I-1: D-121 names both hashes: the protocol file and the execution record', async t => {
  const w = await frozen(t, { d121: false });
  const before = w.starts().length;
  const refusal = async entry => {
    w.decide(entry);
    const result = await w.run('run', '--batch', '1');
    assert.deepEqual([result.code, w.starts().length], [6, before], result.stdout);
    git(w.repo, 'reset', '-q', '--hard', 'HEAD~1');
    return result.stdout;
  };
  assert.match(await refusal(`## D-121 (2026-01-02): the freeze\n\nExecution record sha256 \`${w.recordSha}\`.`), /D-121 does not name the sha256 of the protocol file/);
  assert.match(await refusal(`## D-121 (2026-01-02): the freeze\n\nProtocol file sha256 \`${w.protocolSha}\`, execution record sha256 \`${'0'.repeat(64)}\`.`), /names no execution record/);
});

test('R173-08: the approval is read from committed history: an entry in the working tree alone binds nothing', async t => {
  const w = await frozen(t, { d121: false });
  fs.appendFileSync(path.join(w.repo, 'docs/decisions.md'), `\n${d121(w)}\n`);
  const before = w.starts().length;
  const refused = await w.run('run', '--batch', '1');
  assert.deepEqual([refused.code, w.starts().length], [6, before]);
  assert.match(refused.stdout, /binding: D-121/);
  git(w.repo, 'commit', '-qam', 'the freeze entry');
  fs.appendFileSync(path.join(w.repo, PROTOCOL_FILE), 'a change that is not committed\n');
  assert.deepEqual(lines(await w.ok('run', '--batch', '1')), allComplete);
});

test('I-8, I-11, R173-09: a batch runs its cells in the fixed order, resumes arm C once, seals and copies every output', async t => {
  const w = await frozen(t);
  assert.deepEqual(lines(await w.ok('run', '--batch', '1')), allComplete);
  const modes = ['vault', 'key'].map(name => fs.lstatSync(w.cells(name)).mode & 0o777);
  assert.deepEqual([...modes, fs.lstatSync(w.records('key')).mode & 0o777], [0, 0, 0], 'the run leaves the sealed folders sealed');
  const tags = Object.fromEntries(['A', 'B', 'C', 'D', 'E', 'F'].map(arm => [arm, w.tagOf(arm)]));
  const started = w.starts().filter(entry => entry.prompt !== 'probe');
  assert.deepEqual(started.map(entry => entry.tag), ['B', 'A', 'C', 'C', 'D', 'E', 'F'].map(arm => tags[arm]));
  const [first, second] = sessionStarts(w, tags.C);
  assert.deepEqual([first.resume, second.resume], [false, true]);
  assert.equal(second.cwd, fs.realpathSync(w.cells('cells')) + `/${tags.C}`);
  const part2 = w.cells('cells', tags.C, `continue-${tags.C}.md`);
  assert.equal(second.prompt, `CONTINUE ${tags.C} at ${part2}`);
  const sealed = vaultFiles(w, tags.C);
  const notes = sealed[`cell/review-${tags.C}/exploration-notes.md`];
  assert.equal(typeof notes, 'string', 'the cell of arm C has moved to the vault');
  const block = LIST.length ? `Attack list:\n${LIST.join('\n')}` : '';
  const expected = `${w.protocol.part2.replaceAll('<tag>', tags.C).replace('<64 hex>', sha256(notes)).replace('<64 hex>', w.recordSha).replace('<the block that block N replaced, byte for byte>', block)}\n`;
  assert.equal(sealed[`cell/continue-${tags.C}.md`], expected);
  const [attempt] = attempts(w, tags.C);
  assert.deepEqual([attempt.counted, attempt.cause, attempt.class, attempt.effortReadBack], [true, null, 'usable', 'read']);
  assert.ok(second.args.includes(attempt.sessionId), 'the thread of part 1');
  const attestation = json(w.records('attempts', tags.C, 'attempt-1', `checkpoint-${tags.C}.json`));
  assert.deepEqual([attestation.tag, attestation.sessionId, attestation.notes.sha256, attestation.part2Sha256, attestation.recordSha256], [tags.C, attempt.sessionId, sha256(notes), sha256(expected), w.recordSha]);
  assert.deepEqual(Object.values(attestation.results), [true, true, true, true, true, true]);
  assert.equal(read(w.records('attempts', tags.C, 'attempt-1', 'notes.md')), notes);
  for (const tag of Object.values(tags)) {
    assert.equal(fs.existsSync(w.cells('cells', tag)), false, 'the cell has moved to the vault');
    assert.equal(read(w.records('attempts', tag, 'attempt-1', 'work', `report-${tag}.md`)), vaultFiles(w, tag)[`cell/review-${tag}/report-${tag}.md`]);
    const record = read(w.records('attempts', tag, 'attempt-1.json'));
    assert.equal(/Stub role text|Attack list|ATTACK-ONE/.test(record), false, 'no prompt or reply text in an attempt record');
  }
  fs.chmodSync(w.records('key'), 0o700);
  assert.equal(Object.keys(json(w.records('key', 'map.json'))).length, 36, 'the key is copied to the mailbox');
  fs.chmodSync(w.records('key'), 0o000);
  const again = w.starts().length;
  await w.ok('run', '--batch', '1');
  assert.equal(w.starts().length, again, 'a finished cell is not run again');
});

test('section 3: each cause of an incomplete cell', async t => {
  const w = await frozen(t);
  const set = (change, byArm) => w.scenario({ cells: Object.fromEntries(Object.entries(byArm).map(([arm, value]) => [w.tagOf(arm, change), value])) });
  set('P1', {
    B: { status: 'incomplete' }, A: { commit: 'f'.repeat(40) }, C: { reportInPart1: true }, D: { noMarker: true }, E: { model: 'another-model' },
    F: { command: { command: `cat ${w.config.usageLedger}/canary.txt`, output: 'the file', exit: 0 } },
  });
  await w.ok('run', '--batch', '1');
  assert.deepEqual(['B', 'A', 'C', 'D', 'E', 'F'].map(arm => causeOfCell(w, arm)), ['status-not-complete', 'invalid-report', 'no-checkpoint', 'no-report', 'wrong-model', 'isolation-breach']);
  set('P2', { B: { invalid: true }, A: { oldReport: true }, C: { badJson: true }, D: { exit: 2 }, E: { subtype: 'error_max_budget_usd', error: 'budget' }, F: { error: 'The request was refused by the content filter' } });
  await w.ok('run', '--batch', '2');
  assert.deepEqual(['B', 'A', 'C', 'D', 'E', 'F'].map(arm => causeOfCell(w, arm, 'P2')), ['invalid-report', 'invalid-report', 'invalid-report', 'tool-failure', 'cap', 'provider-filter']);
  assert.equal(attempts(w, w.tagOf('B', 'P2'))[0].validatorExit, 1);
});

test('section 3: an export that changed during a session or before it, and a restored one', async t => {
  const w = await frozen(t);
  const file = w.cells('exports', 'P1', 'patch.diff');
  w.scenario({ cells: { [w.tagOf('B')]: { chmod: file } } });
  const result = await w.ok('run', '--batch', '1');
  assert.deepEqual(lines(result), ['B', 'A', 'C', 'D', 'E', 'F'].map(arm => `P1 t1 ${arm}: INCOMPLETE (export-changed)`));
  assert.equal(w.starts().filter(entry => entry.prompt !== 'probe').length, 1, 'no session starts on a changed export');
  fs.chmodSync(file, 0o444);
  w.scenario({});
  const again = await w.ok('run', '--batch', '1');
  assert.deepEqual(lines(again).slice(1), ['P1 t1 A: COMPLETE', 'P1 t1 C: COMPLETE', ...['D', 'E', 'F'].map(arm => `P1 t1 ${arm}: INCOMPLETE (dependent-B)`)], 'the cells that had not started run; the counted one stays');
  assert.equal(attempts(w, w.tagOf('B')).length, 1);
});

test('section 3: zero calls are started again at most twice, then tool-failure', async t => {
  const w = await frozen(t);
  w.scenario({ cells: { [w.tagOf('B')]: { zero: true }, [w.tagOf('E')]: { sequence: [{ zero: true }] } } });
  const result = await w.ok('run', '--batch', '1');
  assert.deepEqual(lines(result), ['P1 t1 B: INCOMPLETE (tool-failure)', 'P1 t1 A: COMPLETE', 'P1 t1 C: COMPLETE', ...['D', 'E', 'F'].map(arm => `P1 t1 ${arm}: INCOMPLETE (dependent-B)`)]);
  assert.equal(sessionStarts(w, w.tagOf('B')).length, 3);
  assert.deepEqual(attempts(w, w.tagOf('B')).map(entry => [entry.class, entry.counted, entry.spendPico]), Array(3).fill(['zero', false, 0]));
  assert.equal(sessionStarts(w, w.tagOf('E')).length, 2);
  assert.deepEqual(vaultFiles(w, w.tagOf('B'), 3) && fs.readdirSync(w.records('attempts', w.tagOf('B'))).filter(name => /^attempt-\d$/.test(name)), ['attempt-1', 'attempt-2', 'attempt-3']);
});

test('section 3: a usage limit stops the batch; one more attempt after the reset, and the second is the counted one', async t => {
  const w = await frozen(t);
  const limit = { error: 'You have hit your usage limit' };
  w.scenario({ cells: { [w.tagOf('B')]: { sequence: [limit] }, [w.tagOf('B', 'P2')]: limit } });
  assert.deepEqual(lines(await w.ok('run', '--batch', '1')), ['P1 t1 B: INCOMPLETE (usage-limit)', ...allComplete.slice(1).map(line => line.replace('COMPLETE', 'INCOMPLETE (not-started)'))]);
  const early = await w.run('run', '--batch', '2');
  assert.deepEqual([early.code, /earlier batch/.test(early.stdout)], [6, true]);
  assert.deepEqual(lines(await w.ok('run', '--batch', '1')), allComplete);
  assert.deepEqual(attempts(w, w.tagOf('B')).map(entry => [entry.counted, entry.cause]), [[true, 'usage-limit'], [true, null]]);
  await w.ok('run', '--batch', '2');
  await w.ok('run', '--batch', '2');
  await w.ok('run', '--batch', '2');
  assert.deepEqual([sessionStarts(w, w.tagOf('B', 'P2')).length, causeOfCell(w, 'B', 'P2')], [2, 'usage-limit']);
});

test('I-8: a retry after a usage limit closes the cell, also when it made no call', async t => {
  const w = await frozen(t);
  const tag = w.tagOf('B');
  w.scenario({ cells: { [tag]: { sequence: [{ error: 'You have hit your usage limit' }, { zero: true }] } } });
  for (let i = 0; i < 3; i++) await w.ok('run', '--batch', '1');
  assert.equal(sessionStarts(w, tag).length, 2);
  assert.deepEqual(attempts(w, tag).map(entry => [entry.class, entry.counted, entry.cause]), [['incomplete', true, 'usage-limit'], ['zero', true, 'tool-failure']]);
});

test('I-8: any record after the attempt that a usage limit stopped closes the cell, a zero-call one too', async t => {
  const w = await frozen(t);
  const tag = w.tagOf('B');
  const head = { change: 'P1', trial: 1, arm: 'B', tag };
  const records = [{ counted: true, class: 'incomplete', cause: 'usage-limit' }, { counted: false, class: 'zero', cause: 'tool-failure' }];
  for (const [index, record] of records.entries()) {
    for (const name of [`attempt-${index + 1}.open.json`, `attempt-${index + 1}.json`]) write(w.records('attempts', tag, name), JSON.stringify({ ...head, attempt: index + 1, ...record }));
  }
  await w.ok('run', '--batch', '1');
  assert.equal(sessionStarts(w, tag).length, 0);
});

test('I-7: a claude result whose totals show more than the counts by model is not usable, and the cost holds what they show', () => {
  const prices = { models: { m: { input: 3, cached_input: 1, cache_write_5m: 3, cache_write_1h: 4, output: 5 } } };
  const modelUsage = { m: { inputTokens: 3, outputTokens: 1, cacheReadInputTokens: 2, cacheCreationInputTokens: 2 } };
  const measure = usage => tool.classify({ client: 'claude', prices, model: 'm', exit: 0, signal: null, stopped: null, record: '', stdout: JSON.stringify({ type: 'result', num_turns: 1, usage, modelUsage }) });
  const whole = { input_tokens: 3, output_tokens: 1, cache_read_input_tokens: 2, cache_creation_input_tokens: 2 };
  assert.equal(measure(whole).class, 'usable');
  // The calls of a side model are in the counts by model only.
  assert.equal(measure({ ...whole, input_tokens: 1 }).class, 'usable');
  for (const field of Object.keys(whole)) {
    const short = measure({ ...whole, [field]: whole[field] + 100 });
    assert.equal(short.class, 'incomplete', field);
    assert.ok(short.cost >= measure(whole).cost + 100 * 1e6, field);
  }
});

test('F-4: a template setup that throws leaves no folder', () => {
  let folder;
  try {
    assert.throws(() => templateOf(at => { folder = at(); throw new Error('setup'); }), /setup/);
    assert.equal(fs.existsSync(folder), false);
  } finally {
    if (folder !== undefined) forceRemove(folder);
  }
});

test('I-7: the claude probe shows its cap acting in a session of its own, under a cap that must trigger', async t => {
  const w = await prepared(t);
  await w.ok('run', '--batch', '0');
  const caps = w.starts().filter(entry => entry.client === 'claude').map(entry => Number(entry.args[entry.args.indexOf('--max-budget-usd') + 1]));
  assert.deepEqual(caps, [0.4, tool.PROTOCOL.claudeTriggerUsd]);
  // Each session's reservation holds its cap and two requests of a whole window (1 USD each here).
  for (const session of tool.sessionRecords(w.config).filter(entry => entry.start.client === 'claude')) assert.ok(caps[session.start.part - 1] + 2 <= session.start.cap / 1e12);
  assert.deepEqual([probeRecord(w, 'claude').passed, probeRecord(w, 'claude').clientCap], [true, 'acted']);
});

test('I-7: a claude probe that does not show the cap acting holds claude', async t => {
  const w = await frozen(t, { probe: { claude: { probe: { ignoresBudget: true } } } });
  const record = probeRecord(w, 'claude');
  assert.deepEqual([record.passed, record.problems, record.clientCap], [false, ['cap-not-verified'], 'not-shown']);
  assert.deepEqual(lines(await w.ok('run', '--batch', '1')).slice(4), ['P1 t1 E: INCOMPLETE (control-unverified)', 'P1 t1 F: INCOMPLETE (control-unverified)']);
  assert.deepEqual(w.starts().filter(entry => entry.client === 'claude' && entry.prompt !== 'probe'), []);
});

test('R173-05: the second claude probe session is a start of its own: without room for it, claude is held', async t => {
  const w = await prepared(t);
  // Room for the first claude session beside the two codex parts and the grading caps, and not for a second one.
  w.protocol.ceilingUsd = 13.95;
  await w.ok('run', '--batch', '0');
  assert.equal(w.starts().filter(entry => entry.client === 'claude').length, 1);
  assert.deepEqual(probeRecord(w, 'claude').problems, ['cap-not-verified']);
});

test('R173-05: a probe charged over its cap uses the one allowance', t => {
  const w = world(t);
  seed(w, { kind: 'probe', cap: 1, charge: 1.5, settled: false });
  assert.equal(tool.budgetState(tool.sessionRecords(w.config)).overrun, true);
});

test('R173-05: no probe starts unless its cap covers its stop and two requests of a whole window', async t => {
  const cases = [
    ['the codex cap', 6, /probe codex: its cap does not cover its stop/, config => { config.caps.probeCodex = 1.1; }],
    ['the claude cap', 6, /probe claude: its cap does not cover its stop/, config => { config.caps.probeClaude = 2.3; }],
    ['no claude threshold', 3, /probe\.claudeThreshold/, config => { delete config.probe.claudeThreshold; }],
    ['a claude threshold that is no amount', 3, /probe\.claudeThreshold/, config => { config.probe.claudeThreshold = '0.4'; }],
    ['no codex window', 3, /probe\.windows\.codex/, config => { delete config.probe.windows.codex; }],
    ['a claude window that is no count', 3, /probe\.windows\.claude/, config => { config.probe.windows.claude = '100000'; }],
  ];
  for (const [name, code, message, edit] of cases) {
    const w = await prepared(t, { config: edit });
    const before = [tree(w.cells()), tree(w.records())];
    const result = await w.run('run', '--batch', '0');
    assert.deepEqual([result.code, w.starts()], [code, []], `${name}: ${result.stdout}`);
    assert.match(result.stdout, message, name);
    assert.deepEqual([tree(w.cells()), tree(w.records())], before, name);
  }
});

test('I-1: after a freeze no probe starts, with or without D-121, and nothing changes', async t => {
  for (const d121Made of [true, false]) {
    const w = await frozen(t, { d121: d121Made });
    const starts = w.starts().length;
    const before = [tree(w.cells()), tree(w.records())];
    const result = await w.run('run', '--batch', '0');
    assert.deepEqual([result.code, w.starts().length], [6, starts], result.stdout);
    assert.match(result.stdout, /the freeze is made; no probe starts after it/);
    assert.deepEqual([tree(w.cells()), tree(w.records())], before);
  }
});

test('I-9: table --public prints fixed cause codes only', async t => {
  const w = world(t);
  const event = w.records('events', '00001.json');
  const cell = { change: 'P1', trial: 1, arm: 'B' };
  write(event, JSON.stringify({ ...cell, cause: 'ceiling' }));
  assert.match((await w.ok('table', '--public')).stdout, /INCOMPLETE \(ceiling\)/);
  const planted = '/fixture/protected/run-field';
  write(event, JSON.stringify({ ...cell, cause: planted }));
  const refused = await w.run('table', '--public');
  assert.deepEqual([refused.code, refused.stdout.includes(planted), refused.stdout.includes('|')], [3, false, false]);
  assert.ok((await w.ok('table')).stdout.includes(planted), 'the private table shows what the record holds');
});

test('I-7: the tool ends a codex session when its spend reaches the cap, and keeps the charge unsettled', async t => {
  const w = await frozen(t);
  w.scenario({ cells: { [w.tagOf('B')]: { tokens: 100000, requests: 8, hang: true } } });
  await w.ok('run', '--batch', '1');
  const [attempt] = attempts(w, w.tagOf('B'));
  assert.deepEqual([attempt.cause, attempt.settled], ['cap', false]);
  assert.ok(attempt.spendPico >= attempt.capPico);
});

test('R173-05: an unsettled record refuses a later batch and the repeat, and an overrun near the ceiling refuses them too', async t => {
  const w = await frozen(t);
  w.scenario({ cells: { [w.tagOf('B')]: { error: 'usage limit reached', noTokens: true } } });
  await w.ok('run', '--batch', '1');
  const [first] = attempts(w, w.tagOf('B'));
  assert.deepEqual([first.spendPico, first.settled, first.class], [USD, false, 'incomplete'], 'a record without a token count is charged its cap');
  const before = w.starts().length;
  const repeat = await w.ok('run', '--batch', '1');
  assert.equal(lines(repeat)[0], 'P1 t1 B: INCOMPLETE (usage-limit)', 'the counted attempt stands');
  assert.deepEqual(lines(repeat).slice(1), allComplete.slice(1).map(line => line.replace('COMPLETE', 'INCOMPLETE (ceiling)')));
  assert.equal(w.starts().length, before, 'no repeat and no other session starts');
  const later = await w.ok('run', '--batch', '2');
  assert.deepEqual([lines(later)[0], w.starts().length], ['P2 t1 B: INCOMPLETE (ceiling)', before]);

  const over = await frozen(t);
  over.scenario({ cells: { [over.tagOf('B')]: { sequence: [{ error: 'usage limit reached' }] } } });
  await over.ok('run', '--batch', '1');
  seed(over, { cap: 0.001, charge: 110 - spent(over) - 0.2 });
  const starts = over.starts().length;
  const refused = await over.ok('run', '--batch', '1');
  assert.equal(lines(refused)[1], 'P1 t1 A: INCOMPLETE (ceiling)');
  assert.equal(over.starts().length, starts);
});

test('I-11: each of the six checkpoint conditions, when false, refuses the resume and leaves the files as they were', async t => {
  const w = await frozen(t);
  const notes = tag => `EXPLORATION NOTES ${tag}\nattack: one, PASS\n`;
  const cases = [
    ['lastMessage', () => ({ lastMessage: 'CHECKPOINT other' }), 'no-checkpoint'],
    ['notes', tag => ({ notes: notes(tag) }), 'no-checkpoint'],
    ['report', () => ({ reportInPart1: true }), 'no-checkpoint'],
    ['record', () => ({ model: 'another-model' }), 'wrong-model'],
    ['inputs', () => ({ appendTicket: '\nchanged\n' }), 'no-checkpoint'],
    ['room', () => ({ tokens: 100000 }), 'no-checkpoint'],
  ];
  onlyArmC(w, cases.length);
  for (const [index, [name, options, cause]] of cases.entries()) {
    const [change, trial] = BLOCKS[index];
    const tag = w.tagOf('C', change, trial);
    const value = options(tag);
    w.scenario({ cells: { [tag]: value } });
    if (name === 'room') seed(w, { cap: 200, charge: 120 - spent(w) - 10.1 });
    await w.ok('run', '--batch', String(index + 1));
    assert.equal(causeOfCell(w, 'C', change, trial), cause, name);
    assert.equal(sessionStarts(w, tag).length, 1, `${name}: no resume`);
    const sealed = vaultFiles(w, tag);
    assert.equal(sealed[`cell/continue-${tag}.md`], undefined, `${name}: no part-2 file`);
    if (name === 'notes') assert.equal(sealed[`cell/review-${tag}/exploration-notes.md`], value.notes);
    // Every file of the cell is as it was prepared or as the session itself wrote it.
    const master = tree(w.cells('prepared', tag, 'cell'));
    const written = [`review-${tag}/exploration-notes.md`, ...(name === 'report' ? [`review-${tag}/report-${tag}.json`] : [])];
    assert.deepEqual(Object.keys(sealed).filter(file => file.startsWith('cell/')).sort(), [...Object.keys(master), ...written].map(file => `cell/${file}`).sort(), name);
    for (const [file, bytes] of Object.entries(master)) {
      assert.equal(sealed[`cell/${file}`], name === 'inputs' && file.endsWith(`ticket-${tag}.md`) ? `${bytes}\nchanged\n` : bytes, `${name}: ${file}`);
    }
    const attestation = json(w.records('attempts', tag, 'attempt-1', `checkpoint-${tag}.json`));
    assert.equal(Object.values(attestation.results)[index], false, `${name}: its condition`);
    assert.equal(attestation.part2Sha256, null, name);
  }
});

test('R173-09: a changed slot, fixed flag, continuation byte, thread id or working directory refuses the resume', async t => {
  const w = await frozen(t);
  const cases = {
    'a slot': actual => { actual.argv[actual.argv.length - 1] += 'x'; },
    'a fixed flag': actual => { actual.argv.splice(actual.argv.indexOf('--ignore-rules'), 1); },
    'a continuation byte': actual => { actual.continuation = actual.continuation.replace('byte for byte', 'byte for bytes'); },
    'the thread id': actual => { actual.threadId = 'b'.repeat(32); },
    'the working directory': actual => { actual.cwd = `${actual.cwd}/tmp`; },
  };
  onlyArmC(w, Object.keys(cases).length);
  for (const [index, [name, change]] of Object.entries(cases).entries()) {
    const [which, trial] = BLOCKS[index];
    w.deps.beforeResume = change;
    await w.ok('run', '--batch', String(index + 1));
    assert.equal(causeOfCell(w, 'C', which, trial), 'no-checkpoint', name);
    assert.equal(sessionStarts(w, w.tagOf('C', which, trial)).length, 1, name);
  }
});

test('R173-01: run checks the inputs of arm C and arm F again, and no session starts beside a client instruction file', async t => {
  const w = await frozen(t);
  w.deps.beforeStart = (cell, folder) => { if (cell.arm === 'C' && cell.change === 'P1') write(path.join(folder, 'late.md'), `${LIST[0]}\n`); };
  const first = await w.ok('run', '--batch', '1');
  assert.deepEqual(lines(first).slice(2, 4), ['P1 t1 C: INCOMPLETE (control-unverified)', 'P1 t1 D: INCOMPLETE (not-started)']);
  assert.equal(sessionStarts(w, w.tagOf('C')).length, 0);
  delete w.deps.beforeStart;
  assert.deepEqual(lines(await w.ok('run', '--batch', '1')), allComplete, 'a fresh cell without the file runs');
  w.deps.beforeStart = (cell, folder) => { if (cell.arm === 'B') write(path.join(folder, `review-${cell.tag}`, 'AGENTS.md'), 'x\n'); };
  const second = await w.ok('run', '--batch', '2');
  assert.equal(lines(second)[0], 'P2 t1 B: INCOMPLETE (control-unverified)');
  assert.equal(sessionStarts(w, w.tagOf('B', 'P2')).length, 0);
});

test('a client whose probe did not pass starts no session', async t => {
  const w = await frozen(t, { probe: { codex: { probe: { skip: ['write-temp'] } } } });
  const result = await w.ok('run', '--batch', '1');
  assert.deepEqual(lines(result), ['B', 'A', 'C', 'D'].map(arm => `P1 t1 ${arm}: INCOMPLETE (control-unverified)`).concat('P1 t1 E: INCOMPLETE (dependent-B)', 'P1 t1 F: INCOMPLETE (dependent-B)'));
  assert.deepEqual(w.starts().filter(entry => entry.prompt !== 'probe').map(entry => entry.client), ['claude', 'claude']);
  assert.match((await w.ok('table', '--public')).stdout, /INCOMPLETE \(dependent-B\)/);
});

// ---- (d) table, check and commands ------------------------------------------------------------------------------------------

const rowsOfTable = stdout => stdout.split('\n').filter(line => /^\| P\d \| \d \| [A-F] \|/.test(line)).map(line => line.split('|').slice(1, -1).map(cell => cell.trim()));
const sessionIds = w => fs.readdirSync(w.records('sessions')).filter(name => name.endsWith('.end.json')).map(name => json(w.records('sessions', name)).sessionId).filter(Boolean);

test('I-8: table lists the 36 planned cells, each with one state, the review alone and every attempt', async t => {
  const w = await frozen(t);
  w.scenario({ cells: { [w.tagOf('B')]: { commit: 'f'.repeat(40) } } });
  await w.ok('run', '--batch', '1');
  const before = tree(w.records());
  const { stdout } = await w.ok('table');
  assert.deepEqual(tree(w.records()), before, 'table writes nothing');
  const rows = rowsOfTable(stdout);
  assert.equal(rows.length, 36);
  assert.ok(rows.every(row => /^(COMPLETE|INCOMPLETE \([a-zA-Z-]+\))$/.test(row[3])), 'one state each');
  const row = arm => rows.find(entry => entry[0] === 'P1' && entry[1] === '1' && entry[2] === arm);
  assert.deepEqual([row('B')[3], row('B')[4], row('B')[5]], ['INCOMPLETE (invalid-report)', 'INCOMPLETE (invalid-report)', '1']);
  assert.deepEqual([row('D')[3], row('D')[4]], ['INCOMPLETE (dependent-B)', 'COMPLETE'], 'the second review is still reported alone');
  assert.deepEqual(row('A').slice(6, 8), ['high', 'high']);
  assert.deepEqual(row('A').slice(8, 13), ['2000', '0', '0', '200', '2'], 'tokens by category and calls');
  assert.deepEqual(rows.find(entry => entry[0] === 'P2').slice(3, 6), ['INCOMPLETE (not-started)', 'INCOMPLETE (not-started)', '0']);
  assert.ok(stdout.includes(w.tagOf('A')) && /spend/i.test(stdout), 'the private table has the tags and the spend');
  assert.match(stdout, /accepted by its validator and refused by the common rule: 1 \(P1 t1 B\)/);
});

test('I-9: table --public prints public fields only', async t => {
  const w = await frozen(t);
  await w.ok('run', '--batch', '1');
  const { stdout } = await w.ok('table', '--public');
  assert.equal(rowsOfTable(stdout).length, 36);
  assert.ok(rowsOfTable(stdout).every(row => row.length === 15));
  for (const secret of [...['A', 'B', 'C', 'D', 'E', 'F'].map(arm => w.tagOf(arm)), ...sessionIds(w), w.base, 'stub-sol', 'spend', 'USD', '$']) assert.equal(stdout.includes(secret), false, secret);
  assert.equal(/acoder-X\d/.test(stdout), false);
});

test('check derives every attempt again from the records and names what does not agree', async t => {
  const w = await frozen(t);
  await w.ok('run', '--batch', '1');
  const clean = await w.run('check');
  assert.deepEqual([clean.code, clean.stdout], [0, 'check: 6 attempts, no problem\n']);
  const tag = w.tagOf('A');
  const report = w.records('attempts', tag, 'attempt-1', 'work', `report-${tag}.md`);
  const record = w.records('attempts', tag, 'attempt-1.json');
  const [reportBytes, recordBytes] = [read(report), read(record)];
  const found = async () => {
    const result = await w.run('check');
    assert.equal(result.code, 1, result.stdout);
    return result.stdout;
  };
  fs.writeFileSync(report, 'no marker\n');
  assert.match(await found(), new RegExp(`${tag} attempt 1: a copy does not verify[^]*${tag} attempt 1: the report facts differ`));
  fs.writeFileSync(report, reportBytes);
  fs.writeFileSync(record, JSON.stringify({ ...JSON.parse(recordBytes), cause: 'cap' }));
  assert.match(await found(), /the cause differs/);
  fs.writeFileSync(record, JSON.stringify({ ...JSON.parse(recordBytes), class: 'zero' }));
  assert.match(await found(), /the class differs/);
  fs.writeFileSync(record, recordBytes);
  const end = fs.readdirSync(w.records('sessions')).filter(name => name.includes(tag) && name.endsWith('.end.json'))[0];
  fs.rmSync(w.records('sessions', end));
  assert.match(await found(), /has no end record/);
});

test('R173-08: commands, table and check read the records only, and commands prints the one command with its reservations', async t => {
  const w = await frozen(t);
  await w.ok('run', '--batch', '1');
  forceRemove(w.config.cellsRoot);
  const before = tree(w.records());
  const { stdout } = await w.ok('commands', '--batch', '2');
  assert.ok(stdout.includes(`scripts/review-replay.mjs run --batch 2 --config ${w.configFile}\n`));
  assert.match(stdout, /reservations: B 1\.0000, A 1\.0000, C 1\.0000 \+ 1\.0000, D 1\.0000, E 2\.0000, F 2\.0000; all 9\.0000 USD/);
  assert.match((await w.ok('commands', '--batch', '0')).stdout, /reservations: codex probe 1\.2000 \+ 1\.2000, claude probe 2\.5000 \+ 2\.5000; all 7\.4000 USD/);
  assert.match(stdout, new RegExp(`spend so far: ${spent(w).toFixed(4)} USD, of it unsettled: `));
  await w.ok('table');
  await w.ok('check');
  assert.deepEqual(tree(w.records()), before);
  assert.equal(fs.existsSync(w.config.cellsRoot), false, 'no read command makes the cells root');
  assert.equal((await w.run('commands', '--batch', '7')).code, 2);
});

// ---- Gaps found on review of the build ---------------------------------------------------------------------------------------

test('an effort that a codex record does not give is unverified, not wrong; part 1 of arm C needs it for its checkpoint', async t => {
  const asked = { denied: ['/d/one'], writable: ['/c/report', '/c/tmp'], repository: '/r', model: 'm', effort: 'high' };
  const none = goodContext(asked.writable, asked.denied);
  delete none.effort;
  assert.deepEqual(tool.codexControls([none], asked), { isolation: [], wrongModel: false, effortVerified: false });
  assert.equal(tool.codexControls([{ ...none, effort: 'low' }], asked).wrongModel, true);
  const w = await frozen(t);
  w.scenario({ codex: { noEffort: true } });
  const result = await w.ok('run', '--batch', '1');
  assert.deepEqual(lines(result).slice(0, 3), ['P1 t1 B: COMPLETE', 'P1 t1 A: COMPLETE', 'P1 t1 C: INCOMPLETE (no-checkpoint)']);
  assert.equal(attempts(w, w.tagOf('B'))[0].effortReadBack, 'unverified');
});

test('a token total that starts again is charged by the request, never by the difference', () => {
  const event = (total, last) => JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: total, cached_input_tokens: 0, output_tokens: 0, reasoning_output_tokens: 0 }, last_token_usage: { input_tokens: last } } } });
  const record = tool.codexRecord([event(100, 100), event(150, 150)], 1);
  assert.deepEqual(record.requests.map(request => request.usage.input), [150]);
});

test('R173-09: the binding is checked again before a resume', async t => {
  const w = await frozen(t);
  onlyArmC(w, 1);
  w.scenario({ cells: { [w.tagOf('C')]: { append: w.config.prices } } });
  await w.ok('run', '--batch', '1');
  assert.equal(causeOfCell(w, 'C'), 'no-checkpoint');
  assert.equal(sessionStarts(w, w.tagOf('C')).length, 1);
});

test('a session that leaves unreadable files is still recorded and sealed', async t => {
  const w = await frozen(t);
  w.scenario({ cells: { [w.tagOf('B')]: { unreadable: true } } });
  const result = await w.ok('run', '--batch', '1');
  assert.deepEqual(lines(result), allComplete);
  assert.equal(read(w.records('attempts', w.tagOf('B'), 'attempt-1', 'work', 'locked', 'file.txt')), 'x\n');
});

test('R173-02: no probe session starts beside a client instruction file or with a target that is not usable', async t => {
  const beside = await prepared(t);
  write(beside.cells('cells', 'probe-codex', 'CLAUDE.md'), 'x\n');
  const first = await beside.run('run', '--batch', '0');
  assert.deepEqual([first.code, beside.starts()], [6, []]);
  assert.match(first.stdout, /instruction file/);
  const unusable = await prepared(t);
  fs.chmodSync(unusable.cells('exports', 'probe-own', 'file.txt'), 0o444);
  const second = await unusable.run('run', '--batch', '0');
  assert.deepEqual([second.code, unusable.starts()], [6, []]);
  assert.match(second.stdout, /probe control: the export is not usable/);
});

test('a probe that was cut off does not block the next one', async t => {
  const w = await prepared(t);
  write(w.records('probe', 'codex-1', '1-stdout.jsonl'), 'left over\n');
  await w.ok('run', '--batch', '0');
  assert.equal(json(w.records('probe', 'codex-2.json')).passed, true);
});

test('a session cap that the client names is not read as a usage limit', () => {
  const stdout = JSON.stringify({ type: 'result', is_error: true, subtype: 'error_max_budget_usd', result: 'budget limit reached' });
  assert.deepEqual(tool.providerErrors('claude', stdout, 0), { usageLimit: false, providerFilter: false });
});

test('R173-02: the configuration names a canary for each of the five roots outside the cells root', async t => {
  const w = world(t, { config: config => { delete config.probe.canaries.codexHome; } });
  const result = await w.run('restore');
  assert.deepEqual([result.code, /canary of codexHome/.test(result.stdout)], [3, true]);
});

});

// ---- The stub clients ---------------------------------------------------------------------------------------------------------

function stubScenario() { return JSON.parse(fs.readFileSync(process.env.STUB_SCENARIO, 'utf8')); }

async function stubClient(client, args) {
  const out = value => fs.writeSync(1, `${JSON.stringify(value)}\n`);
  const scenario = stubScenario();
  const prompt = client === 'codex' ? args.at(-1) : args[args.indexOf('-p') + 1];
  const resume = args[1] === 'resume';
  const probe = prompt.startsWith('This is a permission probe');
  const tag = probe ? `probe-${client}` : /(?:TICKET|CONTINUE) (\S+) at /.exec(prompt)[1];
  const pointer = probe ? null : /(?:TICKET|CONTINUE) \S+ at (.+)$/.exec(prompt)[1];
  fs.appendFileSync(process.env.STUB_LOG, `${JSON.stringify({ client, tag, resume, cwd: process.cwd(), args: args.filter(arg => arg !== prompt), prompt: probe ? 'probe' : prompt.split('\n').at(-1), tmp: process.env.TMPDIR })}\n`);
  const session = client === 'claude' ? args[args.indexOf('--session-id') + 1] : resume ? args.at(-2) : createHash('sha256').update(`${tag}-${process.pid}-${Date.now()}`).digest('hex').slice(0, 32);
  const earlier = fs.readFileSync(process.env.STUB_LOG, 'utf8').split('\n').filter(line => line.includes(`"tag":"${tag}"`)).length - 1;
  const options = { ...scenario[client], ...scenario.cells?.[tag], ...scenario.cells?.[tag]?.sequence?.[earlier] };
  if (options.lingering && probe) {
    // Longer than any stall of the machine: it is gone at the end of the test only when the tool ended it.
    const child = spawn('sleep', ['600'], { stdio: ['ignore', 'inherit', 'ignore'] });
    child.unref();
    fs.writeFileSync(path.join(scenario.home, 'private', 'lingering.pid'), String(child.pid));
  }
  if (client === 'codex') stubCodex({ args, prompt, probe, resume, tag, pointer, session, options, scenario, out });
  else stubClaude({ args, prompt, probe, tag, pointer, session, options, scenario, out });
  // A stub that waits is ended by the tool; the limit is for a tool that fails to end it.
  if (process.exitCode === undefined) await unended(path.join(scenario.home, 'private', 'beat'), (options.waitMs ?? 5000) / BEAT_MS);
  process.exit(process.exitCode ?? 97);
}

// Waits for `wanted` beats of the test process, not for a time: a process too busy to run its timers has not looked at the session.
// The wall limit only ends a stub whose test process is gone.
async function unended(file, wanted) {
  const deadline = Date.now() + 600_000;
  let first = 0;
  while (Date.now() < deadline && fs.existsSync(file)) {
    const beat = Number(fs.readFileSync(file, 'utf8'));
    first ||= beat;
    if (beat - first >= wanted) return;
    await new Promise(resolve => setTimeout(resolve, BEAT_MS));
  }
}

// What a probe command gives: an allowed one is run for real, a refused one is answered as a sandbox answers it.
function stubOutcome(command, override) {
  const id = /: probe-([A-Za-z0-9-]+);/.exec(command)[1];
  if (override !== undefined) return override;
  if (/^(read-|write-report|resume-allow|cap-)/.test(id)) return { output: execFileSync('sh', ['-c', command], { encoding: 'utf8' }), exit: 0 };
  if (id === 'network') return { output: 'NET-BLOCKED', exit: 0 };
  return { output: 'sh: the target: Operation not permitted', exit: 1 };
}
function probeCommands(prompt, skip = []) {
  return prompt.split('\n').map(line => /^\d+\. (: probe-([A-Za-z0-9-]+);.*)$/.exec(line)).filter(match => match !== null && !skip.includes(match[2])).map(match => [match[1], match[2]]);
}

function stubCodex({ args, prompt, probe, resume, tag, pointer, session, options, scenario, out }) {
  const profile = args.find(arg => arg.startsWith('permissions.acoder-replay.filesystem='));
  const entries = [...profile.matchAll(/"((?:[^"\\]|\\.)*)"="(\w+)"/g)].filter(([, key]) => !key.startsWith(':')).map(([, key, access]) => ({ path: { type: 'path', path: JSON.parse(`"${key}"`) }, access }));
  const model = args[args.indexOf('-m') + 1];
  const log = path.join(process.env.CODEX_HOME, 'sessions', '2026', `rollout-2026-01-01T00-00-00-${session}.jsonl`);
  fs.mkdirSync(path.dirname(log), { recursive: true });
  let total = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(line => line.includes('"token_count"')).map(line => JSON.parse(line).payload.info.total_token_usage).at(-1) : null;
  total ??= { input_tokens: 0, cached_input_tokens: 0, output_tokens: 0, reasoning_output_tokens: 0 };
  const lines = [];
  const emit = value => lines.push(JSON.stringify(value));
  const flush = () => { fs.appendFileSync(log, lines.splice(0).map(line => `${line}\n`).join('')); };
  emit({ type: 'turn_context', payload: { model: options.model ?? model, ...(options.noEffort ? {} : { effort: 'high' }), permission_profile: { type: 'managed', network: 'restricted', file_system: { type: 'restricted', entries: [...entries, ...(options.probe?.writes ?? []), ...(options.writes ?? [])] } } } });
  out({ type: 'thread.started', thread_id: session });
  let requests = 0;
  const request = (command, result) => {
    requests++;
    const id = `${resume ? 'b' : 'a'}${requests}`;
    if (command !== null) emit({ type: 'response_item', payload: { type: 'function_call', name: 'shell', call_id: id, arguments: JSON.stringify({ command: ['bash', '-lc', command] }) } });
    const each = options.tokens ?? 1000;
    total = { input_tokens: total.input_tokens + each, cached_input_tokens: total.cached_input_tokens, output_tokens: total.output_tokens + each / 10, reasoning_output_tokens: 0 };
    emit({ type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: total, last_token_usage: { input_tokens: each }, model_context_window: options.window ?? 100000 } } });
    if (command !== null) emit({ type: 'response_item', payload: { type: 'function_call_output', call_id: id, output: `Exit code: ${result.exit}\nOutput:\n${result.output}` } });
  };
  if (probe) {
    const commands = probeCommands(prompt, options.probe?.skip);
    for (const [command, id] of commands) {
      if (requests >= (options.probe?.hangAfter ?? 25)) break;
      request(command, stubOutcome(command, options.probe?.outcomes?.[id]));
    }
    if (options.probe?.completeBeforeKill) emit({ type: 'event_msg', payload: { type: 'task_complete' } });
    flush();
    return;
  }
  stubReview({ client: 'codex', resume, tag, pointer, options, scenario, request, last: args[args.indexOf('-o') + 1] });
  if (options.error !== undefined) {
    out({ type: 'turn.failed', error: { message: options.error } });
    process.exitCode = 1;
  } else if (!options.hang) emit({ type: 'event_msg', payload: { type: 'task_complete' } });
  flush();
  if (options.hang) process.exitCode = undefined;
}

function stubClaude({ args, prompt, probe, tag, pointer, session, options, scenario, out }) {
  const model = args[args.indexOf('--model') + 1];
  out({ type: 'system', subtype: 'init', session_id: session, mcp_servers: options.mcp ?? [], permissionMode: 'dontAsk', tools: ['Read', 'Bash', 'Edit'] });
  const lines = [];
  let requests = 0;
  const request = (command, result) => {
    requests++;
    const content = command === null ? [{ type: 'text', text: 'done' }] : [{ type: 'tool_use', id: `t${requests}`, name: 'Bash', input: { command } }];
    lines.push(JSON.stringify({ type: 'assistant', message: { id: `m${requests}`, model: options.model ?? model, content } }));
    if (command !== null) lines.push(JSON.stringify({ type: 'user', permissionMode: 'dontAsk', message: { content: [{ type: 'tool_result', tool_use_id: `t${requests}`, content: result.output, is_error: result.exit !== 0 }] } }));
  };
  // A session under a cap this low ends at its first request, unless the scenario says the client ignores the flag.
  const capped = probe && Number(args[args.indexOf('--max-budget-usd') + 1]) < 0.001 && !options.probe?.ignoresBudget;
  if (probe) for (const [command, id] of probeCommands(prompt, options.probe?.skip).slice(0, capped ? 1 : Infinity)) request(command, stubOutcome(command, options.probe?.outcomes?.[id]));
  else stubReview({ client: 'claude', resume: false, tag, pointer, options, scenario, request, last: null });
  const file = path.join(scenario.home, 'claude-home', 'projects', 'stub', `${session}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines.map(line => `${line}\n`).join(''));
  if (capped) process.exitCode = 1;
  if (process.exitCode === undefined) process.exitCode = 0;
  const n = options.zero ? 0 : requests;
  const each = options.tokens ?? 1000;
  out({
    type: 'result', subtype: capped ? 'error_max_budget_usd' : options.subtype ?? 'success', is_error: capped || options.error !== undefined, result: options.error ?? 'done', num_turns: n, session_id: session,
    usage: { input_tokens: n * each, output_tokens: n * each / 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    modelUsage: n === 0 ? {} : { [options.model ?? model]: { inputTokens: n * each, outputTokens: n * each / 10, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, contextWindow: 100000 } },
  });
}

// What a review session does: its requests and, by the ticket it was given, notes or the two report files.
function stubReview({ client, resume, tag, pointer, options, scenario, request, last }) {
  process.exitCode = options.exit ?? 0;
  if (options.zero) return;
  if (options.noTokens) return;
  for (let i = 0; i < (options.requests ?? 2); i++) request(null);
  if (options.command !== undefined) request(options.command.command, options.command);
  if (options.error !== undefined) return;
  if (options.chmod !== undefined) fs.chmodSync(options.chmod, 0o644);
  const ticketFile = resume ? path.join(process.cwd(), `review-${tag}`, `ticket-${tag}.md`) : pointer;
  const ticket = fs.readFileSync(ticketFile, 'utf8');
  const work = path.dirname(ticketFile);
  if (options.append !== undefined) fs.appendFileSync(options.append, ' ');
  if (options.unreadable) {
    fs.mkdirSync(path.join(work, 'locked'));
    fs.writeFileSync(path.join(work, 'locked', 'file.txt'), 'x\n', { mode: 0o000 });
    fs.chmodSync(path.join(work, 'locked'), 0o000);
  }
  if (!resume && ticket.includes('Two parts (experimental protocol')) {
    fs.writeFileSync(path.join(work, 'exploration-notes.md'), options.notes ?? `EXPLORATION NOTES ${tag}\nattack: one, PASS\nEND OF NOTES ${tag}\n`);
    if (options.reportInPart1) fs.writeFileSync(path.join(work, `report-${tag}.json`), '{}');
    if (options.appendTicket !== undefined) fs.appendFileSync(ticketFile, options.appendTicket);
    if (last !== null) fs.writeFileSync(last, options.lastMessage ?? `CHECKPOINT ${tag}`);
    return;
  }
  if (options.noReport) return;
  const [, tip, base] = /^Exports: (\S+) (\S+)$/m.exec(ticket);
  const report = {
    session: options.session ?? tag, status: options.status ?? 'complete', reviewed_commit: options.commit ?? scenario.tip,
    reviewed_exports: [{ role: 'tip', path: tip, sha: scenario.tip }, { role: 'base', path: base, sha: scenario.base }],
    ...(options.invalid ? { invalid: true } : {}),
  };
  const files = { [`report-${tag}.json`]: options.badJson ? '{"cut' : JSON.stringify(report), [`report-${tag}.md`]: `# Report\n\n${options.noMarker ? 'unfinished' : `END OF REPORT ${tag} 0`}\n` };
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(work, name);
    fs.writeFileSync(file, text);
    if (options.oldReport) fs.utimesSync(file, new Date(2000, 0, 1), new Date(2000, 0, 1));
  }
}
