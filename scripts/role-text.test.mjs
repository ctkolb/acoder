// Contract tests over the role texts and the docs they must agree with. Later stages extend this file.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const read = relative => readFile(fileURLToPath(new URL(`../${relative}`, import.meta.url)), 'utf8');
const squash = text => text.replace(/\s+/g, ' ');

// #45 (C1.4, C1.5): the release steps in docs/ci.md and the orchestrator's final hand-off are the same list, in the same order.
const STEP = /^\s*- (R[1-8]) ([^:\n]+):/gm;
const SENTENCE = 'After a squash-merge the tested commit and the tagged commit differ. Tag the squash commit, never the branch commit.';
const section = (text, start, end) => {
  const from = text.indexOf(start);
  if (from === -1) return '';
  const to = text.indexOf(end, from + start.length);
  return text.slice(from, to === -1 ? undefined : to);
};
const steps = text => [...text.matchAll(STEP)].map(match => `${match[1]} ${match[2].trim()}`);
const releasing = async () => section(await read('docs/ci.md'), '\n## Releasing', '\n## ');
const handoff = async () => section(await read('skills/acoder-orchestrator/references/role.md'), 'FINAL HAND-OFF', '\nOUTPUT\n');

test('docs/ci.md has a Releasing section with steps R1 to R8 in order', async () => {
  const found = steps(await releasing());
  assert.equal(found.length, 8, 'the Releasing section must list eight steps');
  assert.deepEqual(found.map(step => step.split(' ')[0]), ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8']);
});

test('the orchestrator\'s final hand-off lists the same steps, in the same order, as the docs', async () => {
  assert.deepEqual(steps(await handoff()), steps(await releasing()));
  assert.equal(steps(await handoff()).length, 8);
});

test('the final hand-off gives the tested commit, then the files changed, then the steps', async () => {
  const text = squash(await handoff());
  const at = ['the tested commit', 'the files changed', 'R1 '].map(phrase => text.indexOf(phrase));
  assert.ok(at.every(index => index !== -1), `a part of the hand-off is missing: ${at}`);
  assert.deepEqual([...at].sort((a, b) => a - b), at, 'the order is tested commit, files changed, steps');
});

test('the docs and the hand-off both say that the tested and the tagged commit differ after a squash', async () => {
  assert.ok(squash(await releasing()).includes(SENTENCE), 'docs/ci.md');
  assert.ok(squash(await handoff()).includes(SENTENCE), 'the orchestrator role text');
});

// Review r3 of S1: the commands of each step are the same in both places (F5), R5 fetches the squash commit and quotes its arguments (F8),
// and the role text does not state the ruleset of this repository as a fact (F9).
const stepBodies = text => {
  const marks = [...text.matchAll(/^\s*- (R[1-8]) /gm)];
  return new Map(marks.map((mark, index) => [mark[1], text.slice(mark.index, marks[index + 1]?.index)]));
};
const commandsIn = body => [...body.replace(/`/g, '').replace(/\s+/g, ' ').matchAll(/\b(?:git|gh) [^.;,]*?(?= and | must |\.(?: |$)|;|,|$)/g)].map(match => match[0].trim());
const commandsByStep = async text => new Map([...stepBodies(text)].map(([id, body]) => [id, commandsIn(body)]));

test('every step has the same git and gh commands in docs/ci.md and in the final hand-off', async () => {
  const docs = await commandsByStep(await releasing());
  const role = await commandsByStep(await handoff());
  assert.ok([...docs.values()].flat().length >= 6, 'the commands of the docs were found');
  for (const id of ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8']) assert.deepEqual(role.get(id), docs.get(id), `${id}: the commands differ`);
});

test('R5 fetches the squash commit first and quotes the tree arguments, in both places', async () => {
  const wanted = ['git fetch origin main', "git rev-parse '<tested commit>^{tree}'", "git rev-parse '<squash commit>^{tree}'"];
  assert.deepEqual((await commandsByStep(await releasing())).get('R5'), wanted, 'docs/ci.md');
  assert.deepEqual((await commandsByStep(await handoff())).get('R5'), wanted, 'the orchestrator role text');
});

test('the final hand-off does not state the ruleset of this repository; it points to the project\'s release steps', async () => {
  const text = squash(await handoff());
  assert.doesNotMatch(text, /ruleset/i);
  assert.ok(text.includes("the project's release steps (for acoder: docs/ci.md, Releasing)"));
});

// S3 (#38; C3.9 and departure 7 of the plan sheet): each skill holds the notify helper, and the three copies are byte-identical.
// The test lives here, not in scripts/notify.test.mjs, so a mutant of one copy is judged by the helper's own tests alone.
const HELPER_COPIES = ['acoder-orchestrator', 'acoder-builder', 'acoder-reviewer'].map(name => `skills/${name}/scripts/notify.mjs`);

test('the three skills hold byte-identical copies of the notify helper', async () => {
  const copies = await Promise.all(HELPER_COPIES.map(relative => readFile(fileURLToPath(new URL(`../${relative}`, import.meta.url)))));
  assert.ok(copies[0].length > 1000, 'the builder copy is the helper, not a skeleton');
  for (const [index, copy] of copies.entries()) assert.ok(copy.equals(copies[1]), `${HELPER_COPIES[index]} differs from the builder copy`);
});
