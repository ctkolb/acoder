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
