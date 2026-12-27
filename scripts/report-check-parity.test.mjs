import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

// v0.4.5 stage S1: the validator and its six fixtures exist twice until launcher/ is removed, because the launcher still ships its copy.
// The stage that removes launcher/ deletes this test with the old copies.
const ROOT = path.join(import.meta.dirname, '..');
const bytes = rel => fs.readFileSync(path.join(ROOT, rel));
const lines = rel => bytes(rel).toString('utf8').split('\n');
const OLD_ROLE_LINE = "  for (const candidate of [ROLE_IN_CONTAINER, path.resolve(here, '..', '..', 'skills', 'acoder-reviewer', 'references', 'role.md')]) if (fs.existsSync(candidate)) return candidate;";
const NEW_ROLE_LINE = OLD_ROLE_LINE.replace("'..', '..', 'skills'", "'..', 'skills'");

test('parity: the two validator files differ in the one role-path line only', () => {
  const old = lines('launcher/container/report-check.mjs');
  const moved = lines('scripts/report-check.mjs');
  assert.equal(moved.length, old.length);
  const differ = old.flatMap((line, index) => (line === moved[index] ? [] : [[line, moved[index]]]));
  assert.deepEqual(differ, [[OLD_ROLE_LINE, NEW_ROLE_LINE]]);
});

test('parity: the two fixture folders hold the same six files, byte for byte', () => {
  const names = ['r10.json', 'r11.json', 'r12.json', 'r4.json', 'r40.json', 'valid-CODE.json'];
  for (const folder of ['launcher/test/fixtures/report-check', 'scripts/fixtures/report-check']) assert.deepEqual(fs.readdirSync(path.join(ROOT, folder)).sort(), names, folder);
  for (const name of names) assert.ok(bytes(`scripts/fixtures/report-check/${name}`).equals(bytes(`launcher/test/fixtures/report-check/${name}`)), name);
});
