import assert from 'node:assert/strict';
import fs from 'node:fs';
import nodeTest from 'node:test';
import { adapters } from '../adapters/index.mjs';
import { parseReviewRun } from '../lib/args.mjs';
import { loadDefaults, resolveSettings } from '../lib/config.mjs';
import { runReview } from '../lib/run.mjs';
import { providers } from '../providers/index.mjs';
import { SKIP } from './helpers/container-env.mjs';
import { assertStagingGone, containerDeps, withContainerEnv } from './helpers/container-run.mjs';
import { mustAsync } from './helpers/fixtures.mjs';
import * as stub from './helpers/stub-adapter.mjs';

// G11: every test has a finite time limit of its own and is registered from this file; skipped with the reason without a runtime or
// ACODER_TEST_IMAGE (S4-AC17). Each container test asserts on the record and files its own run produced.
const t = (name, fn, timeout = 240000) => nodeTest(name, { timeout, skip: SKIP }, fn);
const USAGE = 18;

// L1 (D-19, D-20, definition-of-done statement 3, launcher part): a run launched with --budget-minutes and --budget-calls omitted takes the
// defaults (30 minutes, 150 calls), is stopped by the token limit that was given (2000 tokens, reached after about 112 answers, below the 150 calls),
// keeps the partial report the reviewer wrote at the start, and the run record names exactly the omitted budgets in limits.defaulted.
t('l1-budget-defaults: omitted minutes and calls take the defaults; a token limit stops a reviewer that wrote a partial report; the record names the defaults', async () => {
  await withContainerEnv({ scenario: 'partial-then-loop', set: { '--budget-tokens': '2000' } }, async context => {
    const { fx } = context;
    const argv = context.argv().filter((arg, index, all) => !['--budget-minutes', '--budget-calls'].includes(arg) && !['--budget-minutes', '--budget-calls'].includes(all[index - 1]));
    const parsed = parseReviewRun(argv);
    assert.deepEqual([parsed.budgetMinutes, parsed.budgetCalls, parsed.budgetTokens], [30, 150, 2000]);
    const settings = resolveSettings({ options: parsed, owner: {}, defaults: loadDefaults(), adapters: { ...adapters, stub }, providers });
    assert.deepEqual([settings.limits.wall_seconds, settings.limits.calls, settings.limits.tokens], [1800, 150, 2000]);
    const env = { PATH: process.env.PATH, HOME: process.env.HOME, ACODER_MODEL_API_KEY: fx.key };
    const result = await mustAsync(() => runReview({ options: parsed, settings, env }, containerDeps({}, context)));
    const record = JSON.parse(fs.readFileSync(result.record, 'utf8'));
    assert.ok(record.agent_started === true, 'the agent ran');
    assert.deepEqual([record.exit_reason, record.budget_kind, result.exit_code], ['budget', 'tokens', 3], JSON.stringify(record.conditions));
    assert.equal(record.format, 'acoder-run-record/3');
    assert.deepEqual(record.limits, { wall_seconds: 1800, calls: 150, tokens: 2000, scratch_max_bytes: 4294967296, defaulted: ['minutes', 'calls'] });
    assert.ok(record.usage.tokens.total >= 2000 && record.usage.tokens.total <= 2000 + USAGE * record.provider.max_in_flight, `the token limit stopped the run (${record.usage.tokens.total})`);
    assert.ok(record.usage.calls_forwarded < 150, 'the calls default was not what stopped it');
    assert.equal(record.reports.json.exists, true);
    assert.deepEqual([record.reports.json.parses, record.reports.json.session_matches], [true, true]);
    const report = JSON.parse(fs.readFileSync(fx.writable.reportJson, 'utf8'));
    assert.deepEqual([report.status, report.session], ['incomplete', fx.tag]);
    assert.notEqual(fs.readFileSync(fx.writable.reportJson, 'utf8'), `{"session":"${fx.tag}","status":"incomplete"}\n`, 'the partial report is the reviewer\'s, not the untouched seed (L2, A6)');
    assert.ok(!record.conditions.includes('report_missing'), 'a partial report is not a missing report (L2, A6)');
    assertStagingGone({ fx, record });
  });
});
