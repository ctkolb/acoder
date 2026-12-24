// Tests of the test step of `npm run check` (issue #79, D-96, D-97): it fails when the tests leave anything in their temporary folder.
// Each case runs the step that package.json names, in a small package of its own with a real `npm test` script. The package, the
// temporary folder given to the step, npm's cache and its home folder all lie in one new folder, which the case removes. The
// environment of the step is built here, so nothing of the outer test run (NODE_TEST_CONTEXT among it) reaches it.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { forceRemove } from '../launcher/test/helpers/fixtures.mjs';
import { makeTemp } from '../launcher/test/helpers/test-temp.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
// The third command of `npm run check`: the one that runs the tests.
const STEP = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).scripts.check.split(' && ')[2].split(' ');

// The program and arguments of the step. `preload` is loaded into the step's own process only, not into the tests it starts.
const command = preload => {
  if (STEP[0] !== 'node') return [STEP[0], STEP.slice(1)];
  return [process.execPath, [...(preload ? ['--import', pathToFileURL(preload).href] : []), path.join(ROOT, STEP[1])]];
};

const PLANT = `import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

test('plants the leftovers', () => {
  const tmp = os.tmpdir();
  for (const [kind, name] of JSON.parse(process.env.PLANT)) {
    const at = path.join(tmp, name);
    if (kind === 'file') fs.writeFileSync(at, 'bytes of ' + name);
    if (kind === 'folder') { fs.mkdirSync(at); fs.writeFileSync(path.join(at, 'inner'), 'inner bytes'); }
    if (kind === 'link') fs.symlinkSync(path.join(tmp, 'there', 'is', 'nothing'), at);
  }
  const seen = { tmp: process.env.TMPDIR, cache: process.env.NODE_DISABLE_COMPILE_CACHE, caller: process.env.FROM_CALLER, cwd: process.cwd(), script: process.env.npm_lifecycle_event };
  fs.writeFileSync(process.env.MARKER, JSON.stringify(seen));
});
`;
const PLANT_SCRIPT = 'node --test --test-reporter=tap plant.test.mjs';

// Ends with status 23, after it left what FAIL_WITH names.
const FAIL = `import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
for (const name of JSON.parse(process.env.FAIL_WITH)) fs.writeFileSync(path.join(os.tmpdir(), name), 'x');
process.exit(23);
`;

// Waits for a signal and then for the file \`release\`; only then it makes an entry in its temporary folder and ends. It ends by
// itself after half a minute, so a case that fails leaves no process behind.
const WAIT = `import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const at = name => path.join(process.env.NOTES, name);
const note = (name, text) => { fs.writeFileSync(at(name + '.part'), text); fs.renameSync(at(name + '.part'), at(name)); };
const got = [];
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => { got.push(signal); note('got', got.join(' ')); });
process.on('exit', () => note('done', ''));
note('ready', String(process.pid));
const end = Date.now() + 30000;
setInterval(() => {
  if (got.length > 0 && fs.existsSync(at('release'))) {
    fs.writeFileSync(path.join(os.tmpdir(), 'made-late'), 'x');
    process.exit(Number(process.env.WAIT_STATUS ?? 0));
  }
  if (Date.now() > end) process.exit(9);
}, 20);
`;

// Loaded into the step's process: makes one call of it fail, or happen after something else.
const SEAM = body => `import childProcess from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { syncBuiltinESMExports } from 'node:module';
${body}
syncBuiltinESMExports();
`;
const PRIVATE = `const isPrivate = value => path.basename(String(value)).startsWith('a-');`;

function project(t, scripts) {
  const root = makeTemp('ct-');
  t.after(() => forceRemove(root));
  const [pkg, tmp, notes] = ['pkg', 'tmp', 'notes'].map(name => path.join(root, name));
  for (const dir of [pkg, tmp, notes]) fs.mkdirSync(dir);
  fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: 'planted', version: '1.0.0', private: true, scripts }));
  for (const [name, text] of Object.entries({ 'plant.test.mjs': PLANT, 'fail.mjs': FAIL, 'wait.mjs': WAIT })) fs.writeFileSync(path.join(pkg, name), text);
  // A file beside the private folder, in the folder the step makes it in.
  const sentinel = path.join(tmp, 'sentinel');
  fs.writeFileSync(sentinel, 'sentinel bytes\n');
  const marker = path.join(root, 'marker');
  const env = {
    PATH: process.env.PATH, HOME: path.join(root, 'home'), TMPDIR: tmp, MARKER: marker, NOTES: notes, FROM_CALLER: 'kept', PLANT: '[]', FAIL_WITH: '[]',
    npm_config_cache: path.join(root, 'cache'), npm_config_update_notifier: 'false',
  };
  const run = ({ preload, ...extra } = {}) => {
    let seam = null;
    if (preload) {
      seam = path.join(root, 'seam.mjs');
      fs.writeFileSync(seam, SEAM(preload));
    }
    const result = spawnSync(...command(seam), { cwd: pkg, env: { ...env, ...extra }, encoding: 'utf8', timeout: 60000 });
    return { status: result.status, signal: result.signal, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
  };
  return { root, pkg, tmp, notes, marker, sentinel, env, run };
}

const parse = text => { try { return JSON.parse(text); } catch { return assert.fail(`not JSON: ${text}`); } };
const read = file => {
  assert.ok(fs.existsSync(file), `${file} was not written`);
  return fs.readFileSync(file, 'utf8');
};
// The sentinel is where it was, with its bytes.
const untouched = fx => assert.equal(read(fx.sentinel), 'sentinel bytes\n');
// The one private folder that the step kept in the temporary folder it was given.
const keptFolder = fx => {
  const found = fs.readdirSync(fx.tmp).filter(name => name !== 'sentinel');
  assert.equal(found.length, 1, `one kept folder in ${found.join(', ')}`);
  assert.match(found[0], /^a-[A-Za-z0-9]{6}$/);
  untouched(fx);
  return path.join(fx.tmp, found[0]);
};
const listed = stderr => [...stderr.matchAll(/^check-temp: {3}(".*")$/gm)].map(match => parse(match[1])).sort();
// The step said which folder it kept, how many entries are in it, and each of their names.
const reported = (result, folder, names) => {
  assert.ok(result.stderr.includes(`; the folder is kept: ${folder}\n`), `the path of the kept folder: ${result.stderr}`);
  assert.ok(result.stderr.includes(`check-temp: entries in it: ${names.length}\n`), `the count: ${result.stderr}`);
  assert.deepEqual(listed(result.stderr), [...names].sort(), result.stderr);
  assert.deepEqual(fs.readdirSync(folder).sort(), [...names].sort(), 'the folder is as the report says');
};
// The planted test ran and passed, so what is found afterwards is what it left.
const planted = (fx, result) => {
  assert.match(result.stdout, /^ok 1 - plants the leftovers$/m, result.stdout + result.stderr);
  return parse(read(fx.marker));
};

test('check-temp: a clean run ends 0, removes its empty folder and nothing else, and gives the tests the folder', t => {
  const fx = project(t, { test: PLANT_SCRIPT });
  const result = fx.run();
  const seen = planted(fx, result);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(path.dirname(seen.tmp), fx.tmp);
  assert.match(path.basename(seen.tmp), /^a-[A-Za-z0-9]{6}$/);
  assert.deepEqual([seen.cache, seen.caller, seen.cwd, seen.script], ['1', 'kept', fx.pkg, 'test']);
  assert.ok(!result.stderr.includes('check-temp'), result.stderr);
  assert.deepEqual(fs.readdirSync(fx.tmp), ['sentinel']);
  untouched(fx);
});

test('check-temp: a temporary folder given as a relative path reaches the tests as an absolute one', t => {
  const fx = project(t, { test: PLANT_SCRIPT });
  const result = fx.run({ TMPDIR: '../tmp' });
  const seen = planted(fx, result);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(path.dirname(seen.tmp), fx.tmp);
});

test('check-temp: leftovers fail the run, are all named and are all kept', t => {
  const fx = project(t, { test: PLANT_SCRIPT });
  const names = ['.hidden', 'folder', 'dangling', 'line\nbreak'];
  const result = fx.run({ PLANT: JSON.stringify([['file', '.hidden'], ['folder', 'folder'], ['link', 'dangling'], ['file', 'line\nbreak']]) });
  planted(fx, result);
  assert.equal(result.status, 1, result.stderr);
  const folder = keptFolder(fx);
  reported(result, folder, names);
  assert.ok(result.stderr.includes('check-temp:   "line\\nbreak"\n'), 'a name is escaped');
  assert.equal(read(path.join(folder, '.hidden')), 'bytes of .hidden');
  assert.equal(read(path.join(folder, 'line\nbreak')), 'bytes of line\nbreak');
  assert.equal(read(path.join(folder, 'folder', 'inner')), 'inner bytes');
  assert.equal(fs.readlinkSync(path.join(folder, 'dangling')), path.join(folder, 'there', 'is', 'nothing'));
});

for (const [label, kind, name] of [['a hidden file', 'file', '.hidden'], ['a file whose name has no leading dot', 'file', 'plain'], ['a folder', 'folder', 'folder'], ['a dangling link', 'link', 'dangling']]) {
  test(`check-temp: ${label} alone fails the run`, t => {
    const fx = project(t, { test: PLANT_SCRIPT });
    const result = fx.run({ PLANT: JSON.stringify([[kind, name]]) });
    planted(fx, result);
    assert.equal(result.status, 1, result.stderr);
    reported(result, keptFolder(fx), [name]);
  });
}

test('check-temp: every leftover is named, however many there are', t => {
  const fx = project(t, { test: PLANT_SCRIPT });
  const names = Array.from({ length: 120 }, (_, index) => `left-${index}`);
  const result = fx.run({ PLANT: JSON.stringify(names.map(name => ['file', name])) });
  planted(fx, result);
  assert.equal(result.status, 1, result.stderr);
  reported(result, keptFolder(fx), names);
});

test('check-temp: an entry made after the tests, before the count, is kept and fails the run', t => {
  const fx = project(t, { test: PLANT_SCRIPT, posttest: 'echo late > "$TMPDIR/late"' });
  const result = fx.run();
  planted(fx, result);
  assert.equal(result.status, 1, result.stderr);
  const folder = keptFolder(fx);
  reported(result, folder, ['late']);
  assert.equal(read(path.join(folder, 'late')), 'late\n');
});

for (const [label, names] of [['an empty folder', []], ['a leftover', ['left']]]) {
  test(`check-temp: failing tests with ${label} give their own status, and the folder is kept`, t => {
    const fx = project(t, { test: 'node fail.mjs' });
    const result = fx.run({ FAIL_WITH: JSON.stringify(names) });
    assert.equal(result.status, 23, result.stderr);
    reported(result, keptFolder(fx), names);
    assert.ok(result.stderr.includes('npm test failed with status 23'), result.stderr);
  });
}

test('check-temp: tests that are ended by a signal end the run by the same signal, and the folder is kept', t => {
  const fx = project(t, { test: 'kill -KILL $PPID' });
  const result = fx.run();
  assert.deepEqual([result.status, result.signal], [null, 'SIGKILL'], result.stderr);
  reported(result, keptFolder(fx), []);
});

test('check-temp: a temporary folder that cannot be made ends 2 and runs no test', t => {
  const fx = project(t, { test: PLANT_SCRIPT });
  const missing = path.join(fx.root, 'missing');
  const result = fx.run({ TMPDIR: missing });
  assert.equal(result.status, 2, result.stderr);
  assert.ok(result.stderr.includes(`check-temp: could not make a folder in ${missing}: `), result.stderr);
  assert.equal(fs.existsSync(fx.marker), false);
});

test('check-temp: npm that cannot be found ends 2, and the empty folder is kept', t => {
  const fx = project(t, { test: PLANT_SCRIPT });
  const result = fx.run({ PATH: fx.notes });
  assert.equal(result.status, 2, result.stderr);
  assert.ok(result.stderr.includes('could not run npm test: '), result.stderr);
  reported(result, keptFolder(fx), []);
});

test('check-temp: a start of npm that throws ends 2, and the folder is kept', t => {
  const fx = project(t, { test: PLANT_SCRIPT });
  const result = fx.run({ preload: `childProcess.spawn = () => { throw new Error('injected spawn failure'); };` });
  assert.equal(result.status, 2, result.stderr);
  assert.ok(result.stderr.includes('could not run npm test: injected spawn failure'), result.stderr);
  reported(result, keptFolder(fx), []);
});

const UNLISTABLE = `${PRIVATE}
const real = fs.readdirSync;
fs.readdirSync = (dir, ...rest) => { if (isPrivate(dir)) throw new Error('injected list failure'); return real(dir, ...rest); };`;

for (const [label, script, status] of [['passing', PLANT_SCRIPT, 2], ['failing', 'node fail.mjs', 23]]) {
  test(`check-temp: a folder that cannot be listed is never taken to be empty (${label} tests)`, t => {
    const fx = project(t, { test: script });
    const result = fx.run({ preload: UNLISTABLE });
    assert.equal(result.status, status, result.stderr);
    const folder = keptFolder(fx);
    assert.ok(result.stderr.includes(`; the folder is kept: ${folder}\n`), result.stderr);
    assert.ok(result.stderr.includes('it could not be listed: injected list failure'), result.stderr);
    assert.ok(!result.stderr.includes('entries in it'), result.stderr);
  });
}

test('check-temp: an empty folder that cannot be removed ends 2 and is named', t => {
  const fx = project(t, { test: PLANT_SCRIPT });
  const result = fx.run({ preload: `${PRIVATE}
const real = fs.rmdirSync;
fs.rmdirSync = (dir, ...rest) => { if (isPrivate(dir)) throw new Error('injected removal failure'); return real(dir, ...rest); };` });
  planted(fx, result);
  assert.equal(result.status, 2, result.stderr);
  assert.ok(result.stderr.includes('could not remove the empty folder: injected removal failure'), result.stderr);
  reported(result, keptFolder(fx), []);
});

test('check-temp: an entry made between the count and the removal is kept, named and fails the run', t => {
  const fx = project(t, { test: PLANT_SCRIPT });
  const result = fx.run({ preload: `${PRIVATE}
const real = fs.rmdirSync;
fs.rmdirSync = (dir, ...rest) => { if (isPrivate(dir)) fs.writeFileSync(path.join(dir, 'raced'), 'x'); return real(dir, ...rest); };` });
  planted(fx, result);
  assert.equal(result.status, 2, result.stderr);
  reported(result, keptFolder(fx), ['raced']);
});

test('check-temp: a signal that arrives while the folder is made is not lost: the run ends by it and says what it kept', t => {
  const fx = project(t, { test: 'node -e 0' });
  const result = fx.run({ preload: `${PRIVATE}
const real = fs.mkdtempSync;
fs.mkdtempSync = (...args) => { const made = real(...args); if (isPrivate(made)) process.kill(process.pid, 'SIGTERM'); return made; };` });
  assert.equal(result.signal, 'SIGTERM', result.stderr);
  const folder = keptFolder(fx);
  assert.ok(result.stderr.includes(`the run was ended by SIGTERM; the folder is kept: ${folder}\n`), result.stderr);
});

// After `npm` has ended, the signal is sent during one synchronous call of the step on its private folder.
const signalAt = (call, signal) => `${PRIVATE}
const real = fs.${call};
fs.${call} = (dir, ...rest) => { const result = real(dir, ...rest); if (isPrivate(dir)) process.kill(process.pid, '${signal}'); return result; };`;

for (const [label, plant] of [['an empty folder', []], ['a leftover', ['left']]]) {
  test(`check-temp: a signal during the count of ${label} keeps the folder and ends the step by it`, t => {
    const fx = project(t, { test: PLANT_SCRIPT });
    const result = fx.run({ PLANT: JSON.stringify(plant.map(name => ['file', name])), preload: signalAt('readdirSync', 'SIGTERM') });
    planted(fx, result);
    assert.deepEqual([result.status, result.signal], [null, 'SIGTERM'], result.stderr);
    const folder = keptFolder(fx);
    reported(result, folder, plant);
    assert.ok(result.stderr.includes(`the run was ended by SIGTERM; the folder is kept: ${folder}\n`), result.stderr);
    assert.ok(!result.stderr.includes('check-temp: the run was ended by SIGTERM\n'), `said once, with the folder: ${result.stderr}`);
  });
}

// The removal is one call that cannot be interrupted: the empty folder is gone, and the step still ends by the signal.
test('check-temp: a signal during the removal of the empty folder ends the step by it', t => {
  const fx = project(t, { test: PLANT_SCRIPT });
  const result = fx.run({ preload: signalAt('rmdirSync', 'SIGTERM') });
  planted(fx, result);
  assert.deepEqual([result.status, result.signal], [null, 'SIGTERM'], result.stderr);
  assert.ok(result.stderr.includes('check-temp: the run was ended by SIGTERM\n'), result.stderr);
  assert.deepEqual(fs.readdirSync(fx.tmp), ['sentinel']);
  untouched(fx);
});

test('check-temp: a signal while the folder of failed tests is listed ends the step by it', t => {
  const fx = project(t, { test: 'node fail.mjs' });
  const result = fx.run({ preload: signalAt('readdirSync', 'SIGHUP') });
  assert.deepEqual([result.status, result.signal], [null, 'SIGHUP'], result.stderr);
  reported(result, keptFolder(fx), []);
  assert.ok(result.stderr.includes('check-temp: the run was ended by SIGHUP\n'), result.stderr);
});

// Waits, for at most 20 seconds, until the condition holds.
async function until(condition, what) {
  const end = Date.now() + 20000;
  while (!condition()) {
    assert.ok(Date.now() < end, `not seen in time: ${what}`);
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}

// Starts the step over `wait.mjs` and resolves when that program waits for a signal. Its output goes to files: a test program that
// outlives the step must not hold a pipe open. The case ends what it started, whatever its result.
async function waiting(t, extra = {}) {
  const fx = project(t, { test: 'exec node wait.mjs' });
  const at = name => path.join(fx.notes, name);
  const [out, err] = ['out', 'err'].map(name => fs.openSync(at(name), 'w'));
  const step = spawn(...command(null), { cwd: fx.pkg, env: { ...fx.env, ...extra }, stdio: ['ignore', out, err] });
  fs.closeSync(out);
  fs.closeSync(err);
  let ended = null;
  step.on('exit', (code, signal) => { ended = { status: code, signal }; });
  const got = () => (fs.existsSync(at('got')) ? fs.readFileSync(at('got'), 'utf8').split(' ') : []);
  const release = () => fs.writeFileSync(at('release'), '');
  // Ends what the case started: the test program by its own pid when it has not ended, and then the step.
  const stop = async () => {
    release();
    if (fs.existsSync(at('ready')) && !fs.existsSync(at('done'))) {
      try { process.kill(Number(fs.readFileSync(at('ready'), 'utf8')), 'SIGKILL'); } catch { /* it has ended */ }
    }
    await until(() => ended !== null, 'the step has ended').finally(() => { if (ended === null) step.kill('SIGKILL'); });
  };
  try {
    await until(() => fs.existsSync(at('ready')), 'the tests are running');
  } catch (error) {
    await stop();
    throw error;
  }
  const finish = async () => {
    await until(() => ended !== null, 'the step has ended');
    await until(() => fs.existsSync(at('done')), 'the tests have ended');
    return { ...ended, stderr: read(at('err')) };
  };
  return { fx, step, got, release, finish, stop };
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  test(`check-temp: ${signal} goes to the tests, the step waits for them, keeps the folder and ends by the signal`, async t => {
    const run = await waiting(t);
    try {
      run.step.kill(signal);
      await until(() => run.got().includes(signal), `the tests got ${signal}`);
      run.release();
      const result = await run.finish();
      assert.deepEqual([result.status, result.signal], [null, signal], result.stderr);
      // The entry was made after the signal, so a step that did not wait for the tests could not name it.
      reported(result, keptFolder(run.fx), ['made-late']);
      assert.ok(result.stderr.includes(`the run was ended by ${signal}`), result.stderr);
    } finally {
      await run.stop();
    }
  });
}

test('check-temp: a signal is the reason the step gives, also when the tests then fail', async t => {
  const run = await waiting(t, { WAIT_STATUS: '7' });
  try {
    run.step.kill('SIGTERM');
    await until(() => run.got().includes('SIGTERM'), 'the tests got SIGTERM');
    run.release();
    const result = await run.finish();
    assert.deepEqual([result.status, result.signal], [null, 'SIGTERM'], result.stderr);
    const folder = keptFolder(run.fx);
    assert.ok(result.stderr.includes(`the run was ended by SIGTERM; the folder is kept: ${folder}\n`), result.stderr);
    assert.ok(!result.stderr.includes('npm test failed'), result.stderr);
  } finally {
    await run.stop();
  }
});

// npm ends at once on SIGHUP, so only the signal and the end are asserted, not what the tests did afterwards.
test('check-temp: SIGHUP reaches the tests, keeps the folder and ends the step by the signal', async t => {
  const run = await waiting(t);
  try {
    run.step.kill('SIGHUP');
    await until(() => run.got().includes('SIGHUP'), 'the tests got SIGHUP');
    run.release();
    const result = await run.finish();
    assert.deepEqual([result.status, result.signal], [null, 'SIGHUP'], result.stderr);
    const folder = keptFolder(run.fx);
    assert.ok(result.stderr.includes(`the run was ended by SIGHUP; the folder is kept: ${folder}\n`), result.stderr);
  } finally {
    await run.stop();
  }
});

test('check-temp: a second signal goes to the tests too, and the first one decides how the step ends', async t => {
  const run = await waiting(t);
  try {
    run.step.kill('SIGTERM');
    await until(() => run.got().includes('SIGTERM'), 'the tests got SIGTERM');
    run.step.kill('SIGINT');
    await until(() => run.got().includes('SIGINT'), 'the tests got SIGINT');
    run.release();
    const result = await run.finish();
    assert.deepEqual([result.status, result.signal], [null, 'SIGTERM'], result.stderr);
  } finally {
    await run.stop();
  }
});
