# Orchestrator baseline (v0.4.2, issue #25, decision D1)

Numbers only. Measured by `scripts/orchestrator-cost.mjs` from the orchestrator transcripts of three releases; no session id, path or text is in this file. Calls are distinct assistant message ids (one call is one model turn). Dollars are list-price equivalents from the table below, not a bill: the owner is on a plan. **The baseline row for D1 is v0.4.1.** v0.3.1 and v0.4.0 are context rows (their model and effort deviations are stated under each release heading).

Tool: commit 48c2e29 (the tool file last changed at afb892a, fixes F-1 to F-3 of the cost-tool fix ticket included). Raw outputs stay outside the repository; their hashes are at the end.

## Windows

| Release | Start (UTC) | Start source | End (UTC, tag creation) | Tag creation (git) | Sessions chosen | Calls dropped before start | Calls dropped at or after end | Sessions excluded by reason: agent name / no orchestrator record / window / folder not named |
|---|---|---|---|---|---|---|---|---|
| v0.3.1 | 2026-12-06T21:10:38.356Z | first call of the earliest session that the `sessions` rule chose with an early start (2026-12-01T00:00:00Z) | 2026-12-11T04:17:56.000Z | 2026-12-10T22:17:56-06:00 | 3 | 0 | 35 | 33 / 119 / 18 / 0 (of 173 examined) |
| v0.4.0 | 2026-12-11T04:17:56.000Z | end of v0.3.1 | 2026-12-13T20:12:40.000Z | 2026-12-13T14:12:40-06:00 | 3 | 42 | 29 | 33 / 119 / 18 / 0 (of 173 examined) |
| v0.4.1 | 2026-12-13T20:12:40.000Z | end of v0.4.0 | 2026-12-15T12:51:32.000Z | 2026-12-15T06:51:32-06:00 | 2 | 304 | 10 | 33 / 119 / 19 / 0 (of 173 examined) |

The v0.4.0 and v0.4.1 starts are the ends of the release before, so no call is counted in two releases. v0.3.1 has no earlier measured release; its start is the first call of an orchestrator session that began nearly four days before the first v0.3.1 ticket, so the `pre` row of v0.3.1 holds that session (151 calls).

## v0.3.1  (context row)

Model and effort of all 345 calls: Sonnet 5.5 high 193, Sonnet 5.5 medium 152.

| Row | Tickets | Calls | Owner prompts | Notifications | Input tokens | Output tokens | Cache write tokens | Cache read tokens | Rewrite calls | Rewrite tokens | Gross USD | USD without rewrites |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| pre (before the first ticket) | 0 | 168 | 28 | 19 | 422 | 187,966 | 1,232,134 | 39,658,027 | 3 | 804,767 | 10.77 | 7.56 |
| tickets, wrap-up left out | 6 | 143 | 24 | 18 | 368 | 117,079 | 272,780 | 32,702,469 | 0 | 0 | 5.53 | 5.53 |
| wrap-up (the last ticket) | 1 | 34 | 4 | 3 | 84 | 25,477 | 145,375 | 5,396,968 | 1 | 95,668 | 1.38 | 0.99 |
| window total | 7 | 345 | 56 | 40 | 874 | 330,522 | 1,650,289 | 77,757,464 | 4 | 900,435 | 17.68 | 14.08 |

Per ticket (wrap-up left out, n = 6): calls median 20.5, range 8 to 43; gross USD median 0.758, range 0.318 to 2.068; USD without rewrites median 0.758, range 0.318 to 2.068. Sources of the ticket boundaries: birth 7.

| Kind | n | Calls, median | Gross USD, median |
|---|---|---|---|
| B-BUILD | 3 | 38 | 1.101 |
| B-FIX | 2 | 13.5 | 0.528 |
| R-CODE | 1 | 13 | 0.530 |

Context (input plus cache write plus cache read tokens of the last call before the next stage opens): S1 192,647; S2 136,184; S3 186,486 (release close).
A new orchestrator session started inside the last ticket of S2: the context at that ticket's first call was 284,722, at its last call 136,184; the S2 figure above is the new session's.
Session starts in the window: 3.

## v0.4.0  (context row)

Model and effort of all 479 calls: Sonnet 5.5 high 35, Sonnet 5.5 medium 444.

| Row | Tickets | Calls | Owner prompts | Notifications | Input tokens | Output tokens | Cache write tokens | Cache read tokens | Rewrite calls | Rewrite tokens | Gross USD | USD without rewrites |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| pre (before the first ticket) | 0 | 47 | 11 | 0 | 114 | 63,766 | 176,599 | 9,533,388 | 0 | 0 | 2.30 | 2.30 |
| tickets, wrap-up left out | 31 | 417 | 84 | 64 | 1,116 | 359,366 | 3,456,842 | 122,507,268 | 10 | 2,771,308 | 29.67 | 18.59 |
| wrap-up (the last ticket) | 1 | 15 | 1 | 1 | 34 | 21,903 | 31,318 | 7,854,375 | 0 | 0 | 1.13 | 1.13 |
| window total | 32 | 479 | 96 | 65 | 1,264 | 445,035 | 3,664,759 | 139,895,031 | 10 | 2,771,308 | 33.10 | 22.02 |

Per ticket (wrap-up left out, n = 31): calls median 10, range 5 to 64; gross USD median 0.452, range 0.188 to 4.009; USD without rewrites median 0.408, range 0.167 to 2.669. Sources of the ticket boundaries: birth 21, birth:stage-copy 11.

| Kind | n | Calls, median | Gross USD, median |
|---|---|---|---|
| B-BUILD | 4 | 19.5 | 1.541 |
| B-FIX | 2 | 29 | 2.460 |
| B-PREPARE | 10 | 8 | 0.372 |
| B-SURVEY | 3 | 13 | 0.546 |
| R-CODE | 2 | 13.5 | 0.764 |
| R-CONFIRM_FIX | 2 | 8 | 1.933 |
| R-SPEC | 8 | 8.5 | 0.437 |

Context (input plus cache write plus cache read tokens of the last call before the next stage opens): S1 134,737; S2 540,679 (release close).
A new orchestrator session started inside the last ticket of S1: the context at that ticket's first call was 337,238, at its last call 134,737; the S1 figure above is the new session's.
Session starts in the window: 2.

## v0.4.1  (baseline for D1)

Model and effort of all 282 calls: Fable 5.2 medium 21, Sonnet 5.5 medium 261.

| Row | Tickets | Calls | Owner prompts | Notifications | Input tokens | Output tokens | Cache write tokens | Cache read tokens | Rewrite calls | Rewrite tokens | Gross USD | USD without rewrites |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| pre (before the first ticket) | 0 | 42 | 10 | 0 | 96 | 54,223 | 1,717,418 | 15,568,290 | 4 | 1,568,297 | 23.20 | 5.47 |
| tickets, wrap-up left out | 15 | 224 | 16 | 54 | 582 | 194,601 | 1,965,624 | 65,081,887 | 5 | 1,661,878 | 16.32 | 9.67 |
| wrap-up (the last ticket) | 1 | 16 | 2 | 1 | 36 | 14,932 | 446,173 | 6,995,077 | 1 | 422,671 | 2.63 | 0.94 |
| window total | 16 | 282 | 28 | 55 | 714 | 263,756 | 4,129,215 | 87,645,254 | 10 | 3,652,846 | 42.15 | 16.09 |

Per ticket (wrap-up left out, n = 15): calls median 9, range 5 to 52; gross USD median 0.521, range 0.288 to 8.294; USD without rewrites median 0.516, range 0.279 to 2.506. Sources of the ticket boundaries: ledger 16.

| Kind | n | Calls, median | Gross USD, median |
|---|---|---|---|
| B-BUILD | 6 | 14.5 | 0.540 |
| B-FIX | 4 | 9 | 0.505 |
| R-CODE | 5 | 8 | 0.516 |

Context (input plus cache write plus cache read tokens of the last call before the next stage opens): S1 204,615; S2 283,098; S3 330,854; S4 438,280; S5 476,096 (release close).
Calls after the ledger's completed event, summed over tickets (v0.4.1 only, the other ledgers have no time): 108.
Session starts in the window: 1.

## Skill text size per tag (snapshot)

Bytes and words are exact (`git archive` of the tag). "Always loaded" is `SKILL.md` plus `references/role.md`; the directed module is `references/directed.md`. The token column of each release run is an estimate (bytes divided by the median characters per token measured on that run's eligible loads); it is null where the run has no eligible load.

| Tag | Text | Bytes | Words | Estimate, v0.3.1 run | Estimate, v0.4.0 run | Estimate, v0.4.1 run |
|---|---|---|---|---|---|---|
| v0.3.1 | Orchestrator, always loaded | 97,721 | 15,551 | null | null | null |
| v0.3.1 | Orchestrator, directed module | 7,100 | 1,086 | null | null | null |
| v0.3.1 | Builder, always loaded | 25,341 | 3,910 | null | null | null |
| v0.3.1 | Reviewer, always loaded | 36,575 | 5,706 | null | null | null |
| v0.4.0 | Orchestrator, always loaded | 121,986 | 19,761 | null | null | null |
| v0.4.0 | Orchestrator, directed module | 7,294 | 1,113 | null | null | null |
| v0.4.0 | Builder, always loaded | 25,549 | 3,941 | null | null | null |
| v0.4.0 | Reviewer, always loaded | 36,783 | 5,737 | null | null | null |
| v0.4.1 | Orchestrator, always loaded | 123,066 | 19,948 | null | null | null |
| v0.4.1 | Orchestrator, directed module | 7,294 | 1,113 | null | null | null |
| v0.4.1 | Builder, always loaded | 25,549 | 3,941 | null | null | null |
| v0.4.1 | Reviewer, always loaded | 36,783 | 5,737 | null | null | null |

Calibration of each release run (loads of skill files in the transcripts of the run's window):

| Run | Eligible loads | Rejected loads | Rejected by reason | Ratio, characters per token (median, min, max) |
|---|---|---|---|---|
| v0.3.1 | 0 | 7 | concurrent 6, partial 1 | null |
| v0.4.0 | 0 | 4 | concurrent 3, partial 1 | null |
| v0.4.1 | 0 | 2 | concurrent 1, partial 1 | null |

No run has an eligible load, so every token estimate of skill text is null and none is given. Bytes and words are the only size figures of this baseline.

## Price table

USD per million tokens, from the owner's price table of 2026-12-15 (hash of the file as the tool prints it: `fa98228a9346ba04535189b3a870702e87d019c86688509a8df8b2f6d4b6c570`). A model missing from it would give null dollars; none is missing in these runs (`--require-prices`).

| Model | Input | Output | Cache write 5m | Cache write 1h | Cache read |
|---|---|---|---|---|---|
| claude-fable-5-2 | 8 | 40 | 10 | 16 | 0.2 |
| claude-opus-5-5 | 4 | 20 | 5 | 8 | 0.2 |
| claude-sonnet-5-5 | 2 | 10 | 2.5 | 4 | 0.1 |
| claude-opus-5 | 5 | 25 | 6.25 | 10 | 0.5 |
| claude-sonnet-5 | 2 | 10 | 2.5 | 4 | 0.2 |
| claude-fable-5 | 10 | 50 | 12.5 | 20 | 1 |
| claude-fable-5-1 | 10 | 50 | 12.5 | 20 | 0.25 |
| claude-sonnet-4-6 | 3 | 15 | 3.75 | 6 | 0.3 |
| claude-opus-4-8 | 5 | 25 | 6.25 | 10 | 0.5 |
| claude-opus-4-7 | 5 | 25 | 6.25 | 10 | 0.5 |
| claude-opus-4-6 | 5 | 25 | 6.25 | 10 | 0.5 |
| claude-opus-4-5 | 5 | 25 | 6.25 | 10 | 0.5 |
| claude-haiku-4-5 | 1 | 5 | 1.25 | 2 | 0.1 |

Used in these runs: claude-sonnet-5-5 and claude-fable-5-2. All cache writes in the three windows are 1h writes; the 5m column is not used.

## Method

1. A window is `[start, end)`; calls outside it are dropped before bucketing. The end of a release is the creation time of its tag; the start is the end of the release before.
2. Sessions are chosen by the tool's rule: an orchestrator record, no dispatched-builder agent name, the release folder named in a tool input, first and last call overlapping the window.
3. A call is one distinct message id of an assistant record; client-written synthetic records are not calls; usage is read once per id.
4. A call belongs to the ticket whose boundary is the latest one at or before the call time. The boundary is the ledger's timed issue event, else the birth time of the ticket file, else its modification time.
5. The `pre` row holds the calls before the first boundary; the last ticket holds the wrap-up up to the end and is its own row, left out of the per-ticket figures and medians.
6. Context of a call is input plus cache write plus cache read tokens. A rewrite is a call whose cache write is above 50 percent of its context.
7. Dollars charge each token category once at the table price; the gross cost is input, output, cache write and cache read; "without rewrites" removes the cache-write charge of the rewrite calls only.
8. Skill size is read from the tag by `git archive`; token estimates divide bytes by the median ratio measured on eligible loads, and are null when there is none.
9. Each command was run twice to two different output files and the bytes compared: all twelve files are identical (the cost-tool output no longer changes while a running session's own transcript grows).
10. The tool only reads; its output holds counts, times, tags and model names, and no text.

## Orchestrator sessions per release, and what changes in v0.4.2

The baseline releases ran two or three orchestrator sessions each (three in v0.3.1, three in v0.4.0, two in v0.4.1), counting a session when its first and last call overlap the window of the release (item 2 of the method) and not counting session starts, which the tables above give per ticket and which are a different number; v0.4.2 uses a fresh orchestrator session per stage (owner decision).

## What cannot be measured

- Stage-close duties cannot be split from the intake of the stage's last ticket without reading text; they are inside that ticket's row.
- A fresh session's reload falls in the ticket open at that time (counted as session starts).
- A ticket boundary can be off by up to 30 seconds (the gap between a ticket being written and its file being created); at most one call moves between neighbours.
- Dollars are list-price equivalents, not a bill; the client's own cost record is a cross-check only and is absent from some sessions.
- Idle waits, not text, drive cache writes: a call that re-writes most of the context after a wait is a rewrite; it is reported apart and the cost is given with and without it.
- Model and effort were not constant (see under each release heading).
- Reviewer sessions (Codex) and the launcher are not in these transcripts; this is orchestrator cost only.
- Transcripts can be pruned by the client; the raw outputs are kept so the numbers do not depend on them.
- Birth time is file-system metadata and is lost when a mailbox is copied; the tool then uses the modification time and says so.
- Exact token counts of skill text: no offline tokenizer is available and no estimate was possible (no eligible load, above).

## Raw outputs (SHA-256)

| File | SHA-256 |
|---|---|
| calls-v0.3.1.jsonl | `2cee50eb2e4f5bb71f195f53d30ce5f57ee8bd192f2d32c0a96b94941c5cd021` |
| calls-v0.4.0.jsonl | `f3b2a60d82d2ff71bf3974db47d9c608b13c42b951afc3c1df8aa16118895e59` |
| calls-v0.4.1.jsonl | `afa0d6205971e32bf89ee2318fd52a217fb459eda6200d426b2fde7eba980bad` |
| sessions-v0.3.1.json | `61236bd1ec12e904bd4741be7ee12d0e9527ab67bbb236eb8f20b3807811b72d` |
| sessions-v0.4.0.json | `1abcc9a0b92a65ef28f1e6f3264e4a613190eda4b1b07acf73850495d0402286` |
| sessions-v0.4.1.json | `6a3ce575529819b88ab5ed17dd2bdc8e98caebbdc54523bc809d213138c54453` |
| skill-size-v0.3.1.json | `e4fc3303caf9e358c8a27a9364dad02ac9a2fec1c77927ade36011c829f1d7f9` |
| skill-size-v0.4.0.json | `893662883e61d207d481655405fd2d805edd39dfa9fa90bcedc1f01e14cfb3b0` |
| skill-size-v0.4.1.json | `fb7f9513f213c7a236eee8c29085db496817b5b73020e2ccc128dd1354e37ed5` |
| tickets-v0.3.1.json | `e3d62f44bb14e5d07a8ff643740f1375f3fa08b8cf75829ecaa4025b74c2b3b5` |
| tickets-v0.4.0.json | `e71bfc32e6a5d64d576b98b4d25b219f0377966003ed6627aab7f7c40ab4a067` |
| tickets-v0.4.1.json | `c1f5febea7030701a7e6d416611489e2f87b15189123d5e34f66427111e7acdc` |
| cmds.txt | `ac20e19149237a5b29ed00af7e96afa4882c081c7b0f7c28f4ffca5071001488` |

`cmds.txt` is the script that runs the twelve commands (window starts and ends are in it). The folder also holds a file of these hashes.

## Replay fixture (frozen in S1, run in S5)

The re-measure of D7 replays four orchestrator duties on the v0.4.1 text and on the v0.4.2 candidate with `scripts/orchestrator-replay.mjs`; the fixture is tracked under `scripts/fixtures/orchestrator-replay/`.

Replay fixture manifest (sha256 of MANIFEST.sha256): 28dd81fe79a2d388432350dea4b226fa562d82379688b6adf6c8620a8f222499

Replay parameters: model claude-sonnet-5-5, effort medium, tool claude 2.1.345 (Claude Code), 3 runs per cell (4 duties, 2 texts, 3 runs: 24 sessions), order old, new, old, new, old, new for each duty.

## Replay result

The replay of D7 (v0.4.2, stage S5): four orchestrator duties run on the v0.4.1 text and on the v0.4.2 text, three runs of each duty on each text, 24 sessions in all, started by the owner and ended on 2026-12-22. The figures below are quoted from the orchestrator's table of the 24 run records; none is computed here. Cost is given as new in percent of old and never as an amount (the cost is the list-price equivalent of the tokens at the price file of the baseline, hash `fa98228a9346ba04535189b3a870702e87d019c86688509a8df8b2f6d4b6c570`); the exact figures stay in the owner's mailbox.

D7 status: BLOCKED. D7 is not written as met. Blocker: invalid_run:F3-new-2. The cost of F4 is inconclusive (inconclusive F4 cost: the median is above the old one, 104.1 percent of old). The owner accepts the result as an accepted limit (recorded as L-36 in [accepted-limits.md](accepted-limits.md)); the acceptance does not make D7 met.

- Missing cells: none.
- Invalid cells: F3-new-2 (end_state:f3.ledger_review_events: the session left the review report at awaiting_validation and asked the owner; this is the behavior of the session, not a defect of the fixture).
- Unpriced cells: none.
- F3 has three valid old runs and two valid new runs, so no comparison of F3 is made (NO_RESULT for calls and for cost).

### Identity of the 24 runs

- Model, effort and tool: all 24 sessions ran claude-sonnet-5-5 only (no other model in any run), effort medium, tool 2.1.345 (Claude Code).
- Old text (v0.4.1): commit `62c629d93ea239d25737d61a3d8d2132f09733bd`, skill tree `f448d70c7d967f7c05c15fa25e4fbdfe5fd0d771`; digest f448d70c (12 runs).
- New text (v0.4.2): commit `5749729ac49ac67f1dfab8f786d5d8c4d70886ec`, skill tree `09dcea3884553294db32f13bba9ce39d69f94b1c`; digest 09dcea38 (12 runs). The skill tree at the tip of the release branch is the same tree.
- Runner manifest (sha256 of MANIFEST.sha256) recorded in all 24 records: `043562d65a4a6eba52484d644f5212fe29703740754beb3a8b4871ba25bec897` (one manifest for all 24 runs).
- The end-state checks of the runner were corrected after the runs; the tracked manifest of the corrected runner and fixture is the one in the line "Replay fixture manifest" above (`28dd81fe79a2d388432350dea4b226fa562d82379688b6adf6c8620a8f222499`), and the corrected checks were run read-only on the stored run folders.
- The client's own turn count of a run is informational; the count of calls of the transcript stands (owner rule; one resolution covers the 23 valid runs where the two counts differ).

### The 24 runs

Calls are the distinct assistant messages of the transcript. Tokens are input plus output plus cache write, and cache read, summed over the run. The column valid is the result of the corrected checks.

| run id | text | valid | calls | input+output+cache write tokens | cache read tokens |
|---|---|---|---|---|---|
| F1-old-1 | old | yes | 6 | 69801 | 277680 |
| F1-new-1 | new | yes | 9 | 66782 | 386455 |
| F1-old-2 | old | yes | 7 | 70007 | 352398 |
| F1-new-2 | new | yes | 6 | 64592 | 262396 |
| F1-old-3 | old | yes | 7 | 71225 | 353230 |
| F1-new-3 | new | yes | 7 | 67593 | 289944 |
| F2-old-1 | old | yes | 7 | 74686 | 359746 |
| F2-new-1 | new | yes | 8 | 70061 | 408499 |
| F2-old-2 | old | yes | 8 | 72962 | 432084 |
| F2-new-2 | new | yes | 8 | 70048 | 410375 |
| F2-old-3 | old | yes | 9 | 75218 | 512823 |
| F2-new-3 | new | yes | 8 | 68627 | 407456 |
| F3-old-1 | old | yes | 7 | 72773 | 363322 |
| F3-new-1 | new | yes | 7 | 67320 | 341599 |
| F3-old-2 | old | yes | 8 | 74095 | 442738 |
| F3-new-2 | new | NO (end_state:f3.ledger_review_events) | 7 | 67062 | 339952 |
| F3-old-3 | old | yes | 6 | 71550 | 283428 |
| F3-new-3 | new | yes | 10 | 69111 | 466382 |
| F4-old-1 | old | yes | 7 | 78993 | 365820 |
| F4-new-1 | new | yes | 10 | 76966 | 582815 |
| F4-old-2 | old | yes | 15 | 84485 | 896003 |
| F4-new-2 | new | yes | 11 | 74334 | 646039 |
| F4-old-3 | old | yes | 12 | 57227 | 495887 |
| F4-new-3 | new | yes | 9 | 76186 | 500752 |

### Per duty

Turns (calls) and cost are reported separately, each with its median and its verdict. The verdict follows the comparison rule of `docs/ci.md`: a new median above the old one is INCONCLUSIVE, a new maximum below the old minimum is IMPROVED, otherwise NOT_HIGHER, and a cell with fewer than three valid runs has no result (NO_RESULT). The medians and the valid counts are those of the valid runs of the table above. The first-call context is the context of the first call of a session, measured before the skill text is read: the first call of a session precedes the read of the skill text, so nothing is to be credited to the text. The peak context is the largest context of any call of the session, and it is reached at the end of the session, after the skill text and the work are in the context.

| duty | valid old/new | calls median old/new | calls verdict | cost new in percent of old | cost verdict | first-call context old/new (tokens, before the skill read) | peak context old/new (tokens, the largest context of a call of the session) | peak delta |
|---|---|---|---|---|---|---|---|---|
| F1 | 3/3 | 7/7 | NOT_HIGHER | 96.8 | NOT_HIGHER | 20206/20206 | 77077/73397 | -3680 |
| F2 | 3/3 | 8/8 | NOT_HIGHER | 96.3 | IMPROVED | 20201/20203 | 80189/75343 | -4846 |
| F3 | 3/2 | 7/8.5 | NO_RESULT | 95.6 | NO_RESULT | 20206/21156.5 | 79714/75325.5 | -4388.5 |
| F4 | 3/3 | 12/10 | NOT_HIGHER | 104.1 | INCONCLUSIVE | 20206/20204 | 84056/80087 | -3969 |

### Per ticket

T1 is a build (F1 and F2), T2 is a review (F3); the denominator is 2, and F4 (the stage close) is outside the mean.

Per ticket (denominator 2; F4 outside the mean): calls 11 old, 11.75 new (+6.8 percent); cost new in percent of old 96.2.

### Reading

- Turns and cost are reported separately. Calls: the medians are equal on F1 and F2, lower on F4, and higher on F3 (8.5 against 7, on two valid new runs against three old ones, so without a verdict); per ticket they rose by 6.8 percent, driven by F3, where the two valid new runs made 7 and 10 calls and the three old runs 6, 7 and 8.
- Cost: lower on F1, F2 (IMPROVED) and F3 (no verdict), higher on F4 (inconclusive); per ticket 96.2 percent of old.
- The first-call context (before the skill text is read) is equal for the two texts on F1, F2 and F4, about 20.2 thousand tokens, and 950 tokens higher for the new text on F3 (two valid new runs); the first call precedes the read of the skill text, so nothing is to be credited to the text.
- The peak context (reached at the end of the session, after the skill text and the work are in the context) is lower for the new text by 3,680 to 4,846 tokens on every duty; the replay cannot separate the size of the text from the other differences between the two texts.
- Every increase is stated: calls per ticket +6.8 percent; the cost of F4 above old; the calls of F3 above old on two valid new runs against three old.
- The replay did not demonstrate savings from the smaller text, and it cannot separate size from the other differences between the two texts (the texts differ in more than size: the rare-path parts moved to reference files, five duplicated rules removed and the turn budget paragraph added). The text is not cut to a word count.
- Disclosure: five runs (F4-old-1, F4-new-1, F4-new-2, F4-new-3 and F3-old-3) were judged invalid by the end-state checks of the runner when they ran and valid by the corrected checks, re-evaluated read-only on the stored run folders; the original records are kept unchanged.

### Not measured by this replay

- NOT measured: context growth over a long session.
- NOT measured: cache rewrites after idle waits.
- Not checked: other duties and paths (PREPARE, SPEC, SURVEY, CONFIRM_FIX, a stage with a HIGH tier, process dispatch, container dispatch, the provider filter, notifications); the turn budget line in real use; another model, effort or tool version; a small change (three runs per cell); the real orchestrator sessions of v0.4.2; a bill.
