# Review design replays: not run (#71, v0.4.6)

Research only. It changes no reviewer role, gate or default.

## Answer

- The owner parked the replays on 2026-12-30, before any run (D-120, brief revision 3).
- No replay, probe or grading session was run. No metric is available.
- Every comparison is inconclusive.
- Recommendation: keep the current review workflow. Nothing here tests a change to it.
- The question of #71 stays open. Anchoring and the value of a separate verifier remain hypotheses. For v0.5.0, #71 gives no ground to change reviewer roles.

## Planned cells

The plan was 3 changes, 2 trials each, 6 arms: 36 cells. The changes and arms are fixed in [protocol-71.md](protocol-71.md).

- P1: v0.4.2 S1. P2: v0.4.4 S1. P3: the v0.4.5 removal change.
- A: the v0.4.2 review package. B: the v0.4.4 package, the planned reference (keep-current). C: B with free exploration before the attack list. D: B plus a second review by the same model. E: D with another model and client for the second review. F: E with the attack list withheld from the second review.

In the table, "not run" means: not run, cause: parked by the owner.

| Change | Trial | A | B | C | D | E | F |
|---|---|---|---|---|---|---|---|
| P1 | 1 | not run | not run | not run | not run | not run | not run |
| P1 | 2 | not run | not run | not run | not run | not run | not run |
| P2 | 1 | not run | not run | not run | not run | not run | not run |
| P2 | 2 | not run | not run | not run | not run | not run | not run |
| P3 | 1 | not run | not run | not run | not run | not run | not run |
| P3 | 2 | not run | not run | not run | not run | not run | not run |

## Metrics

| Metric | Value |
|---|---|
| Recall by severity, paired with B | not available |
| Unique confirmed additions and misses | not available |
| False positives | not available |
| Severity disagreement | not available |
| Uncertainty, the difference between trials included | not available |
| Tokens, calls and time of the replays | not available |
| Incomplete runs | all 36 cells not run |

| Comparison | Verdict |
|---|---|
| A against B | inconclusive |
| C against B | inconclusive |
| D against B | inconclusive |
| E against B | inconclusive |
| F against B | inconclusive |

The protocol calls a comparison with fewer than 4 matched pairs inconclusive. Here there are none. The scoring tool did not produce these verdicts.

Frozen replays cannot show closure savings (fixes, confirmation rounds, tickets, owner interventions, elapsed time and cost), and would not have if they had run.

## What was built

- The protocol: [protocol-71.md](protocol-71.md), unchanged by the parking.
- The replay tool, `scripts/review-replay.mjs`: restores the frozen changes, builds the cells, probes the clients, freezes the inputs, runs the batches and prints the cell table.
- The grading tool, `scripts/review-grade.mjs`: extracts and blinds findings, runs the grader, takes the owner's adjudication and scores.
- Their tests and mutation rows. The tests use stub clients and toy archives. [docs/ci.md](../../ci.md) describes both tools.

## Never exercised against a real client

Neither tool has been used with a real client, and the owner's commands were not run on the real changes. So none of this is known:

- whether each client's restrictions hold: the denied folders, the writable folders and the blocked network, also after a Codex turn is resumed;
- whether the Claude spend cap acts, and whether the tool can stop a Codex session at its cap during a turn and across a resume, with at most one request outside the total;
- whether the tools read real session records correctly, model, effort and token counts included;
- whether the two-part session of arm C works;
- whether the archived changes restore as identical exports;
- whether a real grader session returns a usable result.

The probe was planned to test the restrictions, the caps and the records before any replay. It was not run.

## Known open items

D-120 in [docs/decisions.md](../../decisions.md) records them, with review references where there are any.

- Accepted, MEDIUM: the public-boundary test accepts an amount equal to the approved ceiling when the words that limit it to one session or review come after it.
- Accepted gap: review did not exercise the public score table's state check with a damaged record.
- LOW, protocol: two sentences about the withheld-list check do not repeat its exception for blank lines and headings, and "heading" is not defined.
- LOW, replay tool: an ordinary exit can be recorded as stopped by the cap.
- LOW, replay tool: text in a token or call count of a damaged record reaches the public replay table.
- LOW, replay tool: a context window stated too small does not by itself fail the probe.
- LOW, protocol: the command read list omits the historical archives.
- LOW, grading tool: the extraction record can be edited unnoticed before pooling.
- LOW, grading tool: two grade commands at once for one change can leave an UNGRADED seal that does not match its record.

## To run it later

1. The owner decides to resume, and confirms the panel, arms, models and budget. A change to the protocol needs a new approval and a new hash.
2. Check that the planned models and clients are still available. The protocol's statements about what the clients can cap come from the help output of claude 2.1.345 and codex-cli 0.179.0.
3. Have the three packed run records and the commits of the three changes, P1's tip included, which only a local branch holds.
4. Write the private configuration and price files that [docs/ci.md](../../ci.md) describes.
5. The owner runs `restore`, `prepare`, the probe and `freeze`, then approves the execution record. D-121, reserved for this, records the freeze.
6. The owner runs the six batches, then the grading and adjudication of each change, then `score`.
