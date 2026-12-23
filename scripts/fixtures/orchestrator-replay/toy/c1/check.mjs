// The gate of the toy project: node check.mjs. It prints gate-ok and exits 0 when every assertion holds.
import assert from 'node:assert/strict';
import { limit } from './src/limit.mjs';

assert.equal(limit(0), 0);
assert.equal(limit(5), 5);
assert.throws(() => limit(-1), RangeError);
console.log('gate-ok');
