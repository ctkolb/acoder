// The stub agent's default report status must be one of the status values the reviewer report template allows (#44, C1.3).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { reportTemplate } from '../container/report-check.mjs';

const read = relative => readFile(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
// The one place where the stub writes a report when the step gives none: writeReports' default `json`.
const DEFAULT_STATUS = /json = `\$\{JSON\.stringify\(\{ session: tag, status: '([^']*)' \}\)\}\\n`/g;

test('the template allows exactly complete, incomplete and blocked', async () => {
  assert.equal(reportTemplate(await read('../../skills/acoder-reviewer/references/role.md')).status, 'complete|incomplete|blocked');
});

test('the stub agent writes one default report status, and it is an allowed one', async () => {
  const allowed = reportTemplate(await read('../../skills/acoder-reviewer/references/role.md')).status.split('|');
  const found = [...(await read('./helpers/stub-agent.mjs')).matchAll(DEFAULT_STATUS)];
  assert.equal(found.length, 1, 'the default status literal must be found exactly once');
  assert.ok(allowed.includes(found[0][1]), `the stub's default status "${found[0][1]}" is not one of ${allowed.join(', ')}`);
});
