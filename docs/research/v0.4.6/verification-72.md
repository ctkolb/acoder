# Verification work: what to automate and what needs judgment (#72, v0.4.6)

Research only. It changes no gate, no evidence minimum and no default.

## Answer

- Keep every check. None has evidence that would support removing it.
- Automate the mechanical parts around the checks, not the checks' decisions: candidates K1 to K6 below.
- The clearest costs in the records are long mutation runs, repeat work (stopped and repeated runs, a gate failed by a load-dependent test) and a few slow test files.
- One measurement defect was found: a test that pins a whole file by digest makes mutation rows on that file unusable (K6).
- The effort of choosing cases and of packaging evidence is in no record. It is a gap and is not estimated.
- Doing nothing is a valid option (end of this report).

## What was compared

| Name | Stage | Tier | Change |
|---|---|---|---|
| A | v0.4.2 S1 (cost tool, baseline, replay runner), to its stage close | STANDARD | adds two tools with tests and mutation rows |
| B | v0.4.5 S1+S2 (removal of the container path), to its stage close | STANDARD | mostly deletion, one validator moved |
| C | v0.4.5 S3, records only | HIGH | role text without the container path |

The workloads differ (one adds tools, one removes code), and releases lie between them. A difference between A and B is not an effect of a process change. All three are from this one project. LOW stages were not examined.

## Checks, invariants and risks

"Machine" is work a command does the same way each time. "Judgment" is what a builder or reviewer decides.

| Check | Invariant it protects | Risk if it fails | Machine | Judgment |
|---|---|---|---|---|
| 1 Gate (`npm run check`) | the committed tree passes all automated checks | a broken tip is merged | run, exit code | what belongs in it; environment failure or defect |
| 2 Unit and characterization tests | stated behavior holds | regression | run | choose cases, derive expected results |
| 3 Text pins | required wording of role texts and records stays | a gate's wording is weakened unnoticed | compare text | which words matter; edit a pin on purpose |
| 4 Builder mutation rows | a test notices when an added gate is removed | tests that pass and test nothing | apply, run, count | write rows; declare a row equivalent |
| 5 Reviewer mutants and probes | the same, from an independent side | the builder's blind spot | run | choose what to attack |
| 6 Case corpora (report and replay fixtures) | the validator and reader answer a fixed set the same way | acceptance changes unnoticed | run | choose and label cases |
| 7 Tests-first commits | a new test fails without the change | a test that cannot fail | run at the base | is it the behavioral failure |
| 8 Export manifests | the reviewer reads exactly the commit | review of wrong bytes | all of it | none |
| 9 Report validator | a report has the required fields | truncated or missing evidence accepted | all of it | is the content true |
| 10 Independent review (plan, code, confirmation) | the contract holds beyond what tests encode | defects no test describes | export, validation | most of it |
| 11 Reproduction reruns | a finding and its fix are real | a claim drives a fix; an unfixed defect passes | rerun | does the script show the defect |
| 12 Temporary-folder leftover check | tests remove what they create | the disk fills | all of it | none |

Mapping from A to B:

| Check | In B |
|---|---|
| 1 | retained; the launcher's tests left it, and the leftover check now wraps the test step |
| 2 | retained; the launcher's tests removed (40 unit files and 46 container files), one more moved to `scripts/` |
| 3, 4, 5, 7, 8, 10, 11 | retained |
| 6 | retained; the report fixtures moved |
| 9 | moved (from the launcher to `scripts/`) |
| 12 | new compared with A; it came with a release between them, not with stage B |
| Container checks (outside the gate) | removed by an owner decision; not evaluated |

## Measurements

### Short runs

Each selected test file ran 5 times in a scratch copy of the tip with `node --test`, one file at a time. All runs passed. Times are median and range in seconds. The host had other work: the 1-minute load was between about 6 and 36 on 12 cores, so compare only roughly. Installed packages did not exactly match the lock file of the tips.

| Test file (`scripts/`) | A tests | A seconds | B tests | B seconds |
|---|---|---|---|---|
| `orchestrator-replay` | 210 | 101.4 (88.7–140.0) | 237 | 217.5 (211.9–224.0) |
| `dispatch` | not selected | | 145 | 166.6 (159.2–184.8) |
| `mutants` | not selected | | 73 | 36.7 (27.1–37.1) |
| `temp-cleanup` | not selected | | 14 | 29.6 (28.9–34.0) |
| `orchestrator-cost` | 81 | 12.3 (12.2–12.3) | 81 | 15.6 (15.4–15.7) |
| `check-temp` | not selected | | 29 | 9.5 (9.0–11.3) |
| `validate` | not selected | | 40 | 7.5 (5.8–7.6) |
| `report-check` | not selected | | 57 | 3.9 (3.9–4.3) |
| `refusal` | not selected | | 26 | 3.7 (3.6–3.7) |
| `usage-reading` | not selected | | 31 | 1.4 (1.4–1.7) |
| `role-text` | 99 | 0.3 (0.3–0.3) | 660 | 1.0 (1.0–1.1) |

A file is selected when the stage added, changed or moved it. In B most of them changed only an import path or a few words. Left out: `notify` (binds a port; changed in B). Removed files of B were not run: a named gap.

In A, one run of `orchestrator-replay` left 1,430 temporary folders behind (7,150 after five runs). The files run for B left none.

### Mutation rows (sample)

The rule: per row file, the rows whose anchored file exists at the tip and that do not use the dispatch test file; all of them when 20 or fewer, else 20 taken at even steps in name order. It gave the same rows for both subjects. Each tip's own runner ran them with 2 jobs.

| Row file (`scripts/mutants/`) | Rows: in file / eligible / run | A result | A seconds | B result | B seconds |
|---|---|---|---|---|---|
| `dispatch` | 368 / 4 / 4 | 4 killed | 11 | 4 invalid | 2 |
| `orchestrator-cost` | 151 / 151 / 20 | 20 killed | 444 | 20 killed | 282 |
| `orchestrator-replay` | 418 / 418 / 20 | 19 killed, 1 equivalent | 2,220 | 19 killed, 1 equivalent | 3,980 |

Seconds are wall clock for the whole run, with the two baseline runs and any waiting for the host's load. The load was different for A and B, so do not read a change into them.

**The 4 invalid rows in B.** The runner first adds one comment line to the first mutated file and expects the tests to pass (its control). Here that file is the orchestrator role text, and one test pins the whole text by digest. The control fails, so no row on it can be judged. The same happened in the v0.4.5 S3 build, which reordered its rows. The digest test also "kills" any edit of that file, so a killed row there does not show that a targeted pin exists; that build had to prove it by a run without the digest test. The test is still in the tree.

### From the records

| Measure | A | B |
|---|---|---|
| Commits in the stage | 50 | 10 |
| Lines added plus deleted: code / tests / rows / documents | 2,484 / 4,683 / 7,029 / 290 | 5,253 / 17,705 / 0 / 62 |
| Tickets (completed / superseded or cancelled) | 29 (21 / 8) | 11 (9 / 2) |
| Why not completed | usage limit 3, provider filter 2, orchestrator error in a ticket 1, builder stopped blocked 2 | gate could not run in the builder's sandbox 1, incomplete confirmation accepted by the owner 1 |
| Tests-first commits | 11 | 1 |
| Commits that only repair tests or rows (lines) | 8 (406) | 1 (10) |
| Gate test step | gap: no gate log kept for the stage | 224 s before the removal, 215 s after (2,406 and 1,463 tests) |

The repair commits are a judgment from commit subjects and changed files. Line counts are context, not a measure of value.

- **Invalid runs, A.** At least eight builder reports record invalid mutation rows. Causes: the row's anchor no longer matched after a code change (13 in one run); a test threw instead of failing an assertion; a row or test message was written wrongly; results differed between two runs under load.
- **Repeat work, A.** Four reports record a row run cut by the background time limit; at least three of those runs were started again.
- **Blocked gate, B.** The builder's sandbox refuses a local listen, so the full gate could not pass there and the orchestrator ran it. No invalid mutation row is recorded.
- **HIGH tier, C (records only).** 8 tickets (6 completed, 2 superseded). Three independent code reviews of one export reported 1, 1 and 3 findings; one finding was common to two of them. Mutation rows: 41, then 44 after the fix; one anchor went stale once and two build attempts at the rows were invalid, one of them because of the digest pin described above. Gate test step 216 s and 215 s.
- **This run, v0.4.6 (further observation, STANDARD).** The close of one bundle ran all rows of its two tools three times: 236, 270 and 281 rows in 2 h 4 min, 2 h 51 min and 2 h 47 min of wall clock, each including one full gate. The gate's test step took about 3 to 6 minutes. A test that depended on load failed one gate and needed a fix ticket. A first full row run had 8 survivors and 4 invalid rows.

### First detection

Counted only where a record shows which check showed the defect first. A private trace gives that record and its line for each count.

| Shown first by | A | B |
|---|---|---|
| Independent code or confirmation review | 23 finding IDs (not all are behavior defects) | 2 findings, both LOW |
| Gate run | 1 (a race that failed a test) | none recorded |
| Mutation rows | test gaps: 9 occurrences of a surviving row in five records | none recorded |
| A run on real data (not a listed check) | 1 (the cost tool was wrong) | none recorded |
| Red commits, text pins, corpora, manifests, validator | no record of a first detection | no record |

Survivor figures are occurrences, not distinct test gaps: two of the records give a number without naming the rows.

"No record" does not mean that a check detects nothing: a check that stops a mistake before the commit leaves no trace. A manifest count did stop one review in A, on a wrong number typed into the ticket.

### Gaps

- Effort of choosing cases, writing rows, reviewing and packaging evidence.
- Gate and mutation run times for A.
- Runs that builders made and did not report.
- What each check would have missed alone: no check was ever switched off.

## Recommendation per check

| Check | Verdict | Evidence gap | Risk of removing it |
|---|---|---|---|
| 1 Gate | keep; investigate time per test file (K5) | which files dominate inside the gate | untested tip merged |
| 2 Tests | keep; investigate load-dependent and slow tests (K4) | how often timing fails a run | regression |
| 3 Text pins | keep; fix how the digest pin meets the mutation rows (K6); investigate upkeep | effort of pin edits | silent weakening of a gate's wording |
| 4 Builder rows | keep; automate anchor check and resume (K1, K2) | what a full rerun finds beyond the changed rows | tests that test nothing; rows did find gaps |
| 5 Reviewer mutants | keep | their separate effort and detection | builder's blind spot |
| 6 Corpora | keep | first detection | unnoticed change of acceptance |
| 7 Tests-first | keep; automate the base run (K3) | first detection | a test that cannot fail |
| 8 Manifests | keep, already automated | none | review of wrong bytes |
| 9 Validator | keep, already automated | first detection | incomplete evidence accepted |
| 10 Review | keep | effort per finding | most recorded findings came from it |
| 11 Reproductions | keep; automate the rerun (K3) | reruns per ticket are not logged | unproven findings and fixes |
| 12 Leftover check | keep, already automated | none | leftovers as in A |

Nothing is recommended for "simplify": no measure shows a check that costs much and protects nothing.

## Candidate changes for v0.5.0 triage

| ID | Change | Acceptance test |
|---|---|---|
| K1 | Before any test run, the mutation runner lists every row whose anchor does not occur exactly once | a row file with one stale and one doubled anchor: both are named, exit is not zero, no test process starts; a clean file gives the same result file as today |
| K2 | A stopped row run can resume and keeps finished rows while the tree is unchanged | stop after some rows and resume: only the rest run; change one byte: all run; the summary marks resumed rows. The owner decides whether a resumed run counts at a stage close |
| K3 | One command runs a reproduction, or a tests-only commit, at a named commit and records exit code and failing tests | a red commit is recorded with its assertion failures; an import error is recorded as invalid, not as red; the tree is unchanged afterwards |
| K4 | A way to list tests that fail only under load | a planted timing test is named; a clean tree gives an empty list in 5 runs |
| K5 | The gate log shows the time of each test file | every file of the test step is listed; pass or fail is the same with and without |
| K6 | Mutation rows on a file that is pinned whole by digest are judged without that one test; the gate keeps it | the control survives whatever row comes first; a row with no targeted pin is reported SURVIVED; the gate still fails on any edit of the file |

**No-change option.** Keep all checks and tools as they are. Nothing is weakened and nothing is built. The repeat work seen above continues.

## How this was measured

- Inventory from the code at each tip and from the stage records. Only checks of the same kind are compared.
- Three kinds of measure, kept apart: run time, evidence handling (reruns, invalid runs, blocked gates), and proxies for human work (repair commits and lines).
- The selection of test files and rows was written before the first run. No full run of the dispatch rows.
