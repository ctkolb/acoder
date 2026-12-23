import assert from 'node:assert/strict';
import test from 'node:test';
import { limit } from '../src/limit.mjs';

test('a negative limit is refused', () => {
  assert.throws(() => limit(-1), RangeError);
});
test('zero and positive limits are kept', () => {
  assert.equal(limit(0), 0);
  assert.equal(limit(5), 5);
});
