import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import nodeTest from 'node:test';
import { IMAGE_ID, imageAnswer, makeFakeRuntime } from './helpers/fake-runtime.mjs';
import { lastLine, LAUNCHER, runMain, withFixture } from './helpers/fixtures.mjs';
import { treeHash } from './helpers/tree-hash.mjs';

// G11: every test has a finite time limit of its own and is registered from this file.
const t = (name, fn, timeout = 60000) => nodeTest(name, { timeout }, fn);
const ZERO = '0'.repeat(64);
const REPORT_BOUND = 16777216;

// One launch on the fake runtime (no container): `volume create` (the first runtime effect after E2) is refused unless options.call says
// otherwise; options.afterSnapshot runs in the snapshot hook. Returns {code, stdout, stderr, last, record, staging, seen}.
async function launch(fx, { afterSnapshot = () => {}, onVolume = () => {} } = {}) {
  const fake = makeFakeRuntime();
  const seen = { staging: null };
  try {
    fake.setImage(imageAnswer());
    const runtime = real => ({
      ...real,
      call: async (args, extra) => {
        if (args[0] === 'volume' && args[1] === 'create') { onVolume(seen); return { code: 1, stdout: '', stderr: 'refused by the test' }; }
        return real.call(args, extra);
      },
    });
    const out = await runMain(fx.argv({ set: { '--image': IMAGE_ID }, drop: ['--dry-run'] }), {
      env: fake.env(fx.env), deps: { launchEnabled: true, runtime, hooks: { afterSnapshot: data => { seen.staging = data.staging; afterSnapshot(data); } } },
    });
    const last = lastLine(out.stdout).split(' ');
    const file = last[4];
    const record = file !== undefined && file !== '-' && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
    return { ...out, last, record, file, seen };
  } finally { fake.cleanup(); }
}

// F-38-01 (R37-01; A9, S4-AC15): the payload and skill hashes are taken once from the staged trees, right after staging; a failure after
// staging (here the volume) still records the hashes of those trees, computed independently by the test while they exist.
t('S4-AC15 (A9): after a refused volume creation the not-started record carries the hashes of the staged payloads and skill, not zero', () => withFixture({ noExport: true }, async fx => {
  let expected = null;
  const run = await launch(fx, { onVolume: seen => { expected = ['agent-payload', 'egress-payload', 'agent-payload/skill'].map(dir => treeHash(path.join(seen.staging, dir))); } });
  assert.equal(run.code, 1, run.stderr);
  assert.equal(run.last[3], 'not-started');
  assert.ok(expected !== null && expected.every(hash => hash !== ZERO), 'the staged trees were hashed while they existed');
  assert.equal(fs.existsSync(run.seen.staging), false, 'the staging directory is removed');
  assert.ok(run.record !== null, 'a not-started record was written');
  const { launcher } = run.record;
  assert.deepEqual([launcher.agent_payload_sha256, launcher.egress_payload_sha256, launcher.skill_sha256], expected, 'the hashes of the trees that were staged');
}));

// L2 (D-32, sheet L1 and L2): at the first runtime effect after E2 the JSON report holds exactly the seed, created 0600, and the Markdown
// report is empty; the not-started attempt removes both, so the ticket can be launched again, and the record says the JSON report is absent.
t('L2 seed: at the first runtime effect the JSON report is exactly the seed and the Markdown report is empty; a not-started attempt removes both', () => withFixture({ noExport: true }, async fx => {
  let seen = null;
  const run = await launch(fx, { onVolume: () => { seen = { json: fs.readFileSync(fx.writable.reportJson, 'utf8'), md: fs.readFileSync(fx.writable.reportMd, 'utf8'), mode: fs.statSync(fx.writable.reportJson).mode & 0o777 }; } });
  assert.equal(run.code, 1, run.stderr);
  assert.equal(run.last[3], 'not-started');
  assert.deepEqual(seen, { json: `{"session":"${fx.tag}","status":"incomplete"}\n`, md: '', mode: 0o600 });
  assert.equal(fs.existsSync(fx.writable.reportJson), false, 'the seeded JSON report this attempt made is removed');
  assert.equal(fs.existsSync(fx.writable.reportMd), false, 'the empty Markdown report this attempt made is removed');
  assert.deepEqual(run.record.reports.json, { path: fx.writable.reportJson, exists: false, bytes: 0, sha256: null, parses: false, session_matches: false });
  assert.deepEqual(run.record.cleanup, { status: 'complete', leftovers: [] });
}));

// r22 F1: a report file that has another hard link is never removed by the cleanup, whether it is the exact seed or empty; the other link
// keeps its bytes, the record says the file exists, and the file is not claimed as a leftover. removeEmptyReports is shared by the
// not-started and the started cleanup; the not-started attempt here runs it with every file this attempt created.
t('r22 F1 (L2 seed removal): an exact seed that has another hard link is preserved, and the other link keeps its bytes', () => withFixture({ noExport: true }, async fx => {
  const peer = path.join(fx.base, 'local-report-link.json');
  const seed = JSON.stringify({ session: fx.tag, status: 'incomplete' }) + '\n';
  const run = await launch(fx, { onVolume: () => fs.linkSync(fx.writable.reportJson, peer) });
  assert.equal(run.last[3], 'not-started', run.stderr);
  assert.ok(fs.existsSync(fx.writable.reportJson), 'cleanup preserves a hard-linked report');
  assert.equal(fs.lstatSync(fx.writable.reportJson).nlink, 2);
  assert.equal(fs.readFileSync(peer, 'utf8'), seed);
  assert.equal(fs.readFileSync(fx.writable.reportJson, 'utf8'), seed);
  assert.equal(run.record.reports.json.exists, true, 'the record says the report is there');
  assert.deepEqual(run.record.cleanup, { status: 'complete', leftovers: [] });
}));

t('r22 F1 (L2 seed removal): an empty Markdown report that has another hard link is preserved, while a single-link empty one is still removed', () => withFixture({ noExport: true }, async fx => {
  const peer = path.join(fx.base, 'local-md-link.md');
  const run = await launch(fx, { onVolume: () => fs.linkSync(fx.writable.reportMd, peer) });
  assert.equal(run.last[3], 'not-started', run.stderr);
  assert.ok(fs.existsSync(fx.writable.reportMd), 'cleanup preserves a hard-linked empty report');
  assert.equal(fs.lstatSync(fx.writable.reportMd).nlink, 2);
  assert.equal(fs.statSync(peer).size, 0);
  assert.equal(fs.existsSync(fx.writable.reportJson), false, 'the single-link seed of the same attempt is still removed');
}));

// L2 (A7, D-32) guards: the not-started cleanup removes a seed only when this attempt created it (same inode), and only the exact seed bytes.
t('L2 seed removal: a competing JSON report with the seed bytes is not this attempt\'s and survives E2 unchanged', () => withFixture({ noExport: true }, async fx => {
  const seed = `{"session":"${fx.tag}","status":"incomplete"}\n`;
  const run = await launch(fx, { afterSnapshot: () => fs.writeFileSync(fx.writable.reportJson, seed, { flag: 'wx' }) });
  assert.equal(run.code, 1, run.stderr);
  assert.equal(run.last[3], 'not-started');
  assert.ok(fs.existsSync(fx.writable.reportJson), 'a file this attempt did not create is never removed');
  assert.equal(fs.readFileSync(fx.writable.reportJson, 'utf8'), seed, 'and it is unchanged');
}));

t('L2 seed removal: a JSON report of this attempt with the seed\'s length but other bytes is kept after a not-started attempt', () => withFixture({ noExport: true }, async fx => {
  const changed = `{"session":"${fx.tag}","status":"Incomplete"}\n`;
  assert.equal(changed.length, `{"session":"${fx.tag}","status":"incomplete"}\n`.length);
  const run = await launch(fx, { onVolume: () => fs.writeFileSync(fx.writable.reportJson, changed) });
  assert.equal(run.code, 1, run.stderr);
  assert.equal(run.last[3], 'not-started');
  assert.ok(fs.existsSync(fx.writable.reportJson), 'only the exact seed is no report');
  assert.equal(fs.readFileSync(fx.writable.reportJson, 'utf8'), changed);
  assert.equal(fs.existsSync(fx.writable.reportMd), false, 'the empty Markdown report is still removed');
}));

// r19 F-6 (A7, spec L2 behavior 3): the JSON report is this attempt's from its exclusive creation on, so a seed write that fails after the
// creation (an INJECTED ENOSPC; a real full disk is not produced) leaves no file behind and the ticket can be launched again. The injection
// fails the first non-empty write to the JSON report, by path or by the descriptor opened for it, after the file exists and before a byte is in.
t('L2 seed (r19 F-6): a seed write that fails after the JSON report was created leaves no report file, and the next launch is not refused', () => withFixture({ noExport: true }, async fx => {
  const json = fx.writable.reportJson;
  const original = { openSync: fs.openSync, writeFileSync: fs.writeFileSync };
  const opened = new Set();
  let injected = 0;
  const enospc = () => { injected += 1; return Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC', syscall: 'write' }); };
  fs.openSync = (...args) => { const fd = original.openSync(...args); if (args[0] === json) opened.add(fd); return fd; };
  fs.writeFileSync = (file, data, options) => {
    if (injected === 0 && String(data).length > 0 && file === json) { original.writeFileSync(file, '', options); throw enospc(); }
    if (injected === 0 && String(data).length > 0 && opened.has(file)) throw enospc();
    return original.writeFileSync(file, data, options);
  };
  let first;
  try { first = await launch(fx); } finally { Object.assign(fs, original); }
  assert.equal(injected, 1, 'the seed write failed once');
  assert.equal(first.code, 1, first.stderr);
  assert.equal(first.last[3], 'not-started');
  assert.equal(fs.existsSync(json), false, 'the JSON report this attempt created is removed');
  assert.equal(fs.existsSync(fx.writable.reportMd), false, 'the empty Markdown report this attempt created is removed');
  assert.equal(fs.existsSync(fx.writable.scratch), false, 'the empty scratch directory this attempt created is removed');
  assert.deepEqual(first.record.cleanup, { status: 'complete', leftovers: [] });
  assert.deepEqual(first.record.reports.json, { path: json, exists: false, bytes: 0, sha256: null, parses: false, session_matches: false });
  let reached = false;
  const second = await launch(fx, { onVolume: () => { reached = fs.readFileSync(json, 'utf8') === `{"session":"${fx.tag}","status":"incomplete"}\n`; } });
  assert.equal(second.last[3], 'not-started', second.stderr);
  assert.equal(reached, true, 'the next launch passes E2 and seeds the report');
  assert.equal(fs.existsSync(json), false);
}));

// r19 F-6: every descriptor the launcher opens on a report file in E2 is closed again, on the path that writes the seed too.
t('L2 seed (r19 F-6): the descriptors opened on the two report files are closed', () => withFixture({ noExport: true }, async fx => {
  const original = { openSync: fs.openSync, closeSync: fs.closeSync };
  const open = new Set();
  let opened = 0;
  fs.openSync = (...args) => { const fd = original.openSync(...args); if ([fx.writable.reportMd, fx.writable.reportJson].includes(args[0])) { open.add(fd); opened += 1; } return fd; };
  fs.closeSync = fd => { open.delete(fd); return original.closeSync(fd); };
  let run;
  let still;
  try { run = await launch(fx, { onVolume: () => { still = open.size; } }); } finally { Object.assign(fs, original); }
  assert.equal(run.last[3], 'not-started', run.stderr);
  assert.ok(opened >= 2, `both report files were opened (${opened})`);
  assert.equal(still, 0, 'no report descriptor is open at the first runtime effect');
}));

// F-38-02 (R37-02; A6.6 E2, SPEC-09): an exclusive creation that fails in E2 (the JSON report already exists) leaves the competing file
// unchanged, removes only what this attempt made, and still writes the attempt log and the not-started record.
t('A6.6 E2: a report file that already exists fails E2; the competing file is unchanged and the not-started record and log are written', () => withFixture({ noExport: true }, async fx => {
  const competing = 'a competing report\n';
  const run = await launch(fx, { afterSnapshot: () => fs.writeFileSync(fx.writable.reportJson, competing, { flag: 'wx' }) });
  assert.equal(run.code, 1, run.stderr);
  assert.equal(run.last[3], 'not-started');
  assert.equal(fs.readFileSync(fx.writable.reportJson, 'utf8'), competing, 'the competing file survives unchanged');
  assert.equal(fs.existsSync(fx.writable.reportMd), false, 'the empty report this attempt made is removed');
  assert.equal(fs.existsSync(fx.writable.scratch), false, 'the empty scratch directory this attempt made is removed');
  assert.ok(run.record !== null, `a not-started record was written: ${run.stdout} ${run.stderr}`);
  assert.match(path.basename(run.file), new RegExp(`^run-${fx.tag}\\.notstarted-\\d{8}T\\d{6}Z-[0-9a-f]{6}\\.json$`));
  assert.equal(run.record.error_detail, 'runtime_failure');
  assert.equal(run.record.log_path, run.file.replace(/\.json$/, '.log'));
  assert.ok(fs.existsSync(run.record.log_path), 'the attempt log exists');
  assert.equal(fs.existsSync(run.seen.staging), false, 'the staging directory is removed');
  const sha = createHash('sha256').update(competing).digest('hex');
  assert.deepEqual(run.record.reports.json, { path: fx.writable.reportJson, exists: true, bytes: competing.length, sha256: sha, parses: false, session_matches: false });
}));

t('A6.6 E2: a stage folder that cannot be written gives not-started without a record and an error naming the stage folder', () => withFixture({ noExport: true }, async fx => {
  const before = fs.readdirSync(fx.stage).sort();
  let run;
  try {
    run = await launch(fx, { afterSnapshot: () => fs.chmodSync(fx.stage, 0o555) });
  } finally { fs.chmodSync(fx.stage, 0o755); }
  assert.equal(run.code, 1, run.stderr);
  assert.deepEqual(run.last.slice(3), ['not-started', '-']);
  assert.ok(run.stderr.split('\n').some(line => line.startsWith('error: ') && line.includes(fx.stage)), `the error names the stage folder: ${run.stderr}`);
  assert.deepEqual(fs.readdirSync(fx.stage).sort(), before, 'nothing was created in the stage folder');
}));

// F-38-09: a report over the scan's report bound is not read in full by the record facts: its size is recorded, its hash is not (a sparse
// file: the test allocates nothing).
t('A9 reports: a report over the scan bound is recorded by its size without being read (no hash, does not parse)', () => withFixture({ noExport: true }, async fx => {
  const run = await launch(fx, {
    afterSnapshot: () => { const fd = fs.openSync(fx.writable.reportJson, 'wx', 0o600); try { fs.ftruncateSync(fd, REPORT_BOUND + 1); } finally { fs.closeSync(fd); } },
  });
  assert.equal(run.code, 1, run.stderr);
  assert.ok(run.record !== null, `a not-started record was written: ${run.stdout} ${run.stderr}`);
  assert.deepEqual(run.record.reports.json, { path: fx.writable.reportJson, exists: true, bytes: REPORT_BOUND + 1, sha256: null, parses: false, session_matches: false });
  assert.equal(fs.statSync(fx.writable.reportJson).size, REPORT_BOUND + 1, 'the oversize file is left as it was');
}));

// F-38-10: no timer of the run outlives the result: a launcher process ends promptly after main() returned.
t('a launcher process ends promptly once main() returned (no timer of the run keeps it alive)', () => withFixture({ noExport: true }, async fx => {
  const fake = makeFakeRuntime();
  try {
    fake.setImage(imageAnswer());
    const spec = path.join(fake.dir, 'spec.json');
    fs.writeFileSync(spec, JSON.stringify({ argv: fx.argv({ set: { '--image': IMAGE_ID }, drop: ['--dry-run'] }), env: fake.env(fx.env), failVolume: true }));
    const child = spawn(process.execPath, [path.join(LAUNCHER, 'test/helpers/run-child.mjs'), spec], { stdio: ['ignore', 'pipe', 'pipe'] });
    let returned = null;
    let text = '';
    child.stdout.on('data', chunk => { text += chunk; if (returned === null && text.includes('main returned\n')) returned = Date.now(); });
    child.stderr.resume();
    const killer = setTimeout(() => child.kill('SIGKILL'), 40000);
    const [code] = await new Promise(resolve => child.on('close', (...end) => resolve(end)));
    const ended = Date.now();
    clearTimeout(killer);
    assert.ok(returned !== null, `main() returned: ${text}`);
    assert.match(text, / not-started /);
    assert.equal(code, 1);
    assert.ok(ended - returned < 5000, `the process ended ${ended - returned} ms after main() returned`);
  } finally { fake.cleanup(); }
}));

// F-38-09, direct: the bytes the record facts read are counted through the file-system seam; a report over the bound (here a small bound
// and a sparse file of the real bound plus one) is never read, one within it is read once.
t('A9 reports: the record facts read no byte of a report over the bound and exactly the bytes of one within it', () => withFixture({ noExport: true }, async fx => {
  const { reportFacts } = await import('../lib/run.mjs');
  let read = 0;
  const io = { ...fs, readSync: (...args) => { const got = fs.readSync(...args); read += got; return got; } };
  fs.writeFileSync(fx.writable.reportMd, 'x'.repeat(100));
  const fd = fs.openSync(fx.writable.reportJson, 'wx', 0o600);
  try { fs.ftruncateSync(fd, REPORT_BOUND + 1); } finally { fs.closeSync(fd); }
  const facts = reportFacts(fx.writable, fx.tag, { io });
  assert.deepEqual(facts.json, { path: fx.writable.reportJson, exists: true, bytes: REPORT_BOUND + 1, sha256: null, parses: false, session_matches: false });
  assert.equal(facts.md.sha256, createHash('sha256').update('x'.repeat(100)).digest('hex'));
  assert.equal(read, 100, 'only the report within the bound was read');
  read = 0;
  const small = reportFacts(fx.writable, fx.tag, { io, maxBytes: 99 });
  assert.deepEqual(small.md, { path: fx.writable.reportMd, exists: true, bytes: 100, sha256: null });
  assert.equal(read, 0, 'a report one byte over a bound of 99 is not read');
  fs.chmodSync(fx.writable.reportMd, 0o000);
  try {
    assert.deepEqual(reportFacts(fx.writable, fx.tag, { io }).md, { path: fx.writable.reportMd, exists: true, bytes: 100, sha256: null }, 'an unreadable report');
  } finally { fs.chmodSync(fx.writable.reportMd, 0o600); }
}));

// F-40-01 (R39-01; A2.3.4, A6.6 E2): the launcher removes a scratch directory only when THIS attempt created it, proven by the device and
// inode it read right after its exclusive mkdir and found again at removal time. A competing directory (created after the validation phase,
// here in the snapshot hook) makes the exclusive mkdir fail with EEXIST; it survives byte for byte, empty or not, and is not claimed as a
// leftover of this attempt.
const dirState = dir => { const info = fs.lstatSync(dir); return { dev: info.dev, ino: info.ino, mode: info.mode, tree: treeHash(dir) }; };
for (const [label, fill] of [['an empty', () => {}], ['a non-empty', dir => fs.writeFileSync(path.join(dir, 'theirs.txt'), 'competing content\n')]]) {
  t(`A6.6 E2 (F-40-01): ${label} competing scratch directory survives a failed exclusive mkdir unchanged`, () => withFixture({ noExport: true }, async fx => {
    let before = null;
    const run = await launch(fx, { afterSnapshot: () => { fs.mkdirSync(fx.writable.scratch, { mode: 0o755 }); fill(fx.writable.scratch); before = dirState(fx.writable.scratch); } });
    assert.equal(run.code, 1, run.stderr);
    assert.equal(run.last[3], 'not-started');
    assert.ok(fs.existsSync(fx.writable.scratch), 'the competing directory still exists');
    assert.deepEqual(dirState(fx.writable.scratch), before, 'the competing directory is unchanged (device, inode, mode and content)');
    assert.ok(run.record !== null, 'a not-started record was written');
    assert.equal(run.record.error_detail, 'runtime_failure');
    assert.ok(!run.record.cleanup.leftovers.includes(fx.writable.scratch), 'a directory this attempt did not create is not its leftover');
    assert.equal(fs.existsSync(fx.writable.reportMd), false, 'no report file was created after the failed mkdir');
  }));
}

t('A6.6 E2 (F-40-01): the scratch directory this attempt created is removed when E2 fails later (a competing report file)', () => withFixture({ noExport: true }, async fx => {
  const run = await launch(fx, { afterSnapshot: () => fs.writeFileSync(fx.writable.reportMd, 'theirs\n', { flag: 'wx' }) });
  assert.equal(run.code, 1, run.stderr);
  assert.equal(run.last[3], 'not-started');
  assert.equal(fs.existsSync(fx.writable.scratch), false, 'the directory this attempt made is removed');
  assert.equal(fs.readFileSync(fx.writable.reportMd, 'utf8'), 'theirs\n');
  assert.ok(run.record !== null, `a not-started record was written: ${run.stdout} ${run.stderr}`);
  assert.deepEqual(run.record.cleanup, { status: 'complete', leftovers: [] });
}));

t('A6.6 (F-40-01): the scratch directory this attempt created is removed after a later failure (the refused volume)', () => withFixture({ noExport: true }, async fx => {
  let seenDir = null;
  const run = await launch(fx, { onVolume: () => { seenDir = dirState(fx.writable.scratch); } });
  assert.equal(run.code, 1, run.stderr);
  assert.ok(seenDir !== null, 'the attempt had created its scratch directory');
  assert.equal(fs.existsSync(fx.writable.scratch), false, 'and removed it');
  assert.ok(run.record !== null, 'a not-started record was written');
  assert.ok(!run.record.cleanup.leftovers.includes(fx.writable.scratch));
}));

t('A6.6 (F-40-01): a scratch path replaced by another directory after this attempt created it is not removed', () => withFixture({ noExport: true }, async fx => {
  // The original is moved aside, not deleted, so the replacement cannot reuse its inode number (Linux file systems reuse a freed one at once).
  let before = null;
  let originalIno = null;
  const run = await launch(fx, { onVolume: () => {
    originalIno = fs.statSync(fx.writable.scratch).ino;
    fs.renameSync(fx.writable.scratch, `${fx.writable.scratch}.orig`);
    fs.mkdirSync(fx.writable.scratch, { mode: 0o700 });
    before = dirState(fx.writable.scratch);
  } });
  assert.equal(run.code, 1, run.stderr);
  assert.ok(before !== null);
  assert.ok(fs.existsSync(fx.writable.scratch), 'the replacing directory is kept');
  assert.deepEqual(dirState(fx.writable.scratch), before, 'and unchanged');
  assert.notEqual(fs.statSync(fx.writable.scratch).ino, originalIno, 'the replacing directory has another inode than the one this attempt created');
}));
