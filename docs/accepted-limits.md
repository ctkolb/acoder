# Accepted limits

Known consequences the owner has accepted.

How to read the entries. Most describe what the code does or cannot do, and stand until a later release changes that code. Some record how one release was reviewed or measured, and nothing in the code is open for them: L-11, L-12, L-27, L-28, L-29, L-32, L-33, L-34 and L-36. L-23 records a definition of done that was not met; L-21 and L-22 bind only if a codex builder is built later. An entry is never removed or renumbered; a later note is added under it with its date.

One known limit has no entry here, by the owner's decision (D-89): the notify helper refuses a ticket tag longer than 41 characters (D-88), while the dispatch helper and the usage-reading checker accept up to 100. It is listed under "Known limit" in the v0.4.1 section of [release-notes.md](release-notes.md).

Ended in v0.4.5 (#68, D-117): the three helpers use 41; a saved ledger entry of up to 100 characters is still read for the standing stop list.

## L-1: a provider-prefixed id keeps its prefix (rule R-A, D-2)

On the unreleased branch before v0.2.1, `--model openai/gpt-x` with `--provider openai` was stripped to `gpt-x`. Under rule R-A it is the id `openai/gpt-x` and is sent as given, so against api.openai.com it fails upstream ("model not found"). Write `gpt-x` instead. The prefix form was never released (tag v0.1.0 holds no launcher).

Retired 2026-12-28 (D-118): the container functionality was removed in v0.4.5; the tag v0.4.4 holds the last version with the container.

## L-2: a model id has at most 64 characters (D-3)

Longer ids are refused by `--model`, the owner configuration file, `launcher/defaults.json` and the opencode adapter. The sidecar records each response model at 64 characters, so with this limit the exact comparison of the response model with the configured `agent.model` can always succeed; a longer id could never be shown to agree. (Until D-3 the limit was 128.)

Note 2026-12-28 (D-118): `--model`, the owner configuration file of the launcher, `launcher/defaults.json`, the opencode adapter and the sidecar ended with the container path in v0.4.5. The 64-character model-id rule stays for the `Reviewer models:` line and for the usage reading.

## L-3: a manifest with the wrong field set is refused without naming the key (v0.2.2, D-16)

`acoder review run --dry-run` and a real launch refuse an export manifest whose field set is wrong with a message that lists the required names but does not say which key is missing or extra. The orchestrator avoids the cause by producing every manifest with `acoder export manifest`. Naming the key is a small launcher change left for a later release.

Retired 2026-12-28 (D-118): the container functionality was removed in v0.4.5; the tag v0.4.4 holds the last version with the container.

## L-4: a report that fails only the identity check ends the run as `error` (v0.2.2, D-32)

When the report parses but its `session` is missing, not a string or not the tag, the run ends as `error` with the condition `report_session_mismatch`. There is no repair step, so the work needs a rerun. The identity check stays strict on purpose, and the bounded repair step of #28 is not part of v0.2.2.

Retired 2026-12-28 (D-118): the container functionality was removed in v0.4.5; the tag v0.4.4 holds the last version with the container.

## L-5: the finding-reference rule matches only the closed id pattern (v0.2.2, D-30)

The checker rule `finding_ref_missing` recognizes a reference only when it matches `F-?[0-9]+`. A finding id of another form, mentioned in the report, is not checked. The rule was kept closed so it cannot reject ordinary text.

## L-6: a label that disagrees with the ticket's required sizes is never caught (v0.2.2)

The checker verifies an `evidence_minimums` label only against the other sections of the report. It judges nothing that depends on the ticket's text, so a label that disagrees with the sizes the ticket requires is not caught by the checker. The orchestrator's reading at intake is the only other check.

## L-7: the run record names no key on `report_session_mismatch` (v0.2.2, D-32)

The record gives the condition but not which key was wrong or absent. A record field was left out so the format stays `acoder-run-record/3` and gains no new field.

Retired 2026-12-28 (D-118): the container functionality was removed in v0.4.5; the tag v0.4.4 holds the last version with the container.

## L-8: a failed removal of the untouched seed in a started run is not caught (v0.2.2)

At the end of a started run the launcher removes a JSON report that still holds the seed. If that removal fails, the cleanup is recorded as incomplete with the leftover, but the seed stays on disk and parses with the right session. The run can then end as `done` with an empty-looking report. No extra check was added, because the record already shows the incomplete cleanup.

Retired 2026-12-28 (D-118): the container functionality was removed in v0.4.5; the tag v0.4.4 holds the last version with the container.

## L-9: a partial seed write is not cleaned up (v0.2.2)

If the seed write stops part way, the file is neither empty nor the seed. The not-started cleanup keeps it and does not name it as a leftover, so the next launch of the tag is refused until the owner removes the file by hand. The case was not reproduced (a 47-byte write to a new file is not split in practice), and a fix would remove an own report whose bytes are a prefix of the seed, which went past the scope of the change.

Retired 2026-12-28 (D-118): the container functionality was removed in v0.4.5; the tag v0.4.4 holds the last version with the container.

## L-10: checker problem lines have no length bound (v0.2.2)

The checker prints one line for each problem. For a deeply nested report the line holding the key path can be very long (about 25 MB at the 16 MiB report bound). It is still one line and nothing grows beyond the size of the input, so no bound was added.

## L-11: every review in v0.2.2 except r22 was done by a model of the builders' vendor; the session of r22 was not verified (v0.2.2, D-23, D-26)

Claude Fable 5.2 reviewed every ticket except the whole-release review r22, and the builders were Claude models too, so the rule "a reviewer of a different family from the builder" was not met for those reviews. The owner accepted this for the run. The review r22 was done by GPT-6.2 Sol. Its session had no host session record, so its model, effort and freshness are not verified. Independence rests on other rules: a fresh review session given only the read-only export, the ticket and the issues; no builder report, plan sheet or scratch folder; a reviewer that never built the code under review; and, for #28, the reviewer's own malformed-report cases written before it read the builder's tests. One reviewer reviewed each ticket, with no paired second review.

## L-12: the L2 SPEC review shared a session with an earlier review (v0.2.2)

The SPEC review r13 (stage L2) ran in the same session as the bundle A code review r11, not in a fresh one. The reviewer therefore carried the context of the earlier review. The r13 verdict (NOT_READY, 1 HIGH, 10 MEDIUM, 5 LOW) was applied as amendments, and the L2 code was later reviewed in a fresh session (r19).

## L-13: some container tests can fail under heavy host load (v0.2.2, narrowed in v0.3.0, D-47)

In v0.2.2 two groups of container tests, `l2-report-check` and the `dod5` timing tests, failed when the host was busy (a load average of about 30 to 100). In v0.3.0 the whole gate was run three times under the synthetic load of `launcher/test/helpers/synthetic-load.mjs` (60 busy threads; the host load was 134 to 194 during those runs). On the tests of the v0.2.2 line 70 of 129 failed, 69 of them in the tests' own cleanup, which gave Docker Desktop 30 s to release a mount point of the snapshot. The cleanup now waits for the removal to succeed (a backstop of 200 s), the tests' own timeouts are four times as long at a load of 20 or more (read when the test is registered, in the eight files that call `loadScaled`: `l2-report-check` and seven `dod5` files; the others keep their fixed limits), and one assertion of `l2-report-check` that contradicted the tolerance of S4-AC18 is removed. The 200 s is the backstop of the cleanup alone: a test's own limit covers its body and its cleanup together, so a test whose body ran more than 40 s of a 240 s limit is cut by its own timeout first, which is still a failure. After that the last of three loaded gates passed 128 of 129.

What remains is one test. `dod5-launcher-killed` runs `acoder review cleanup`, a launcher command that retries the removal of the staging directory for 60 s (`CLEANUP_STAGING_ATTEMPTS`, 120 attempts of 500 ms, in `launcher/lib/run.mjs`). In all three loaded gates Docker Desktop held the mount longer, the command exited 1 naming the staging directory as a leftover and wrote its crashed record, so a second run is refused. The test passes on a quiet host and when its file runs alone at a load of 60 or more. Fixing it needs a change to the launcher; the owner accepted this limit for v0.3.0 and the launcher is not changed (D-48). A later release can lengthen the staging retry or let the command be rerun after a kept staging directory. A failure of this test under heavy load is reported and not fixed.

Two tests outside `l2-report-check` and the `dod5` files each failed once in the three loaded gates and passed in the other two: `dod3-network` (its own 240 s timeout) and `r5-readback` ("a tree of 200001 entries", the scan stopped at 193977 entries). They were not changed.

The time bounds that the launcher's contract states (`dod5-disk` 2000 ms, `dod5-wall` 5000 + 2000 ms and 4000 + 2000 ms, `dod5-release-deadline` 200 ms) are not widened. None of them was missed in any run; if one is missed while the host load is 20 or more, node reports it as a `todo` with the diagnostic `LOAD_SENSITIVE`, and below 20 it fails (for `dod5-release-deadline` only the side that load can cause, a RELEASE written late, can be a `todo`; a deadline more than 200 ms later than release plus wall_seconds fails at any load, D-49) (docs/ci.md, "Container tests under host load").

Retired 2026-12-28 (D-118): the container functionality was removed in v0.4.5; the tag v0.4.4 holds the last version with the container.

## L-14: the example validator accepts only 40-character commits (v0.3.0, D-43)

`scripts/validate.mjs` requires a 40-character hexadecimal commit in a report (`base_commit` and `head_commit` of a builder report, `reviewed_commit` of a reviewer report; the `/^[a-f\d]{40}$/` test in `checkExamples`, line 176 when this entry was written, line 165 at the v0.2.2 tag), and `launcher/container/report-check.mjs` also accepts 64 characters (its `SHA` pattern, line 16). A report from a SHA-256 repository would be refused by the first and accepted by the second. The validator only checks the synthetic walkthrough in `examples/`, so no real report is affected. The owner deferred the change (LOW); it is not made in v0.3.0.

Note 2026-12-28 (D-118): the report checker is now `scripts/report-check.mjs`; the rest of the entry holds.

## L-15: a launcher test can pass the host's Pushover values to a child process (v0.3.0, D-55)

Two tests of the launcher, `launcher/test/synthetic-load.test.mjs` and `launcher/test/dod12-skip.test.mjs`, build the environment of a child process from a copy of the host's environment. If `ACODER_PUSHOVER_TOKEN` and `ACODER_PUSHOVER_USER` are set in the shell that runs `npm test`, the two values are in that child's environment. The review (r18) observed the reads, showed that neither value appears in the selected tests' output, and found the same on the base commit; the notification tests themselves use generated values and a fresh environment. The owner accepted it for v0.3.0. A later release can give these children explicit variables. Until then, run the tests with the two variables unset, as the container gate instructions say.

Retired 2026-12-28 (D-118): the container functionality was removed in v0.4.5; the tag v0.4.4 holds the last version with the container.

## L-16: three small gaps in the dispatch helper's start handling and its tests (v0.3.0, D-65)

The dispatch helper (`skills/acoder-orchestrator/scripts/dispatch.mjs`) has three known gaps that the owner accepted in v0.3.0 after the confirmation review r36. First, if the ticket's stage folder cannot be written at the moment the supervisor fails to start, the helper throws before it writes the terminal record: it prints no refusal line and does not exit with code 3, and the record still says `starting` (the failure is visible as the missing output and the state). Second, an error event of the supervisor start whose value is null is read as a successful start; the real process start always gives an Error object, so only a stub tool reaches it. Third, three tests are missing: a mailbox folder that cannot be listed, the pattern of the error code that goes into the record, and a value that is not text read from the rollout; three mutants of those lines survive the tests. None of the three can start a process that the owner did not allow, write outside the mailbox, or send a secret; the first leaves a record in the state `starting`, which the owner sees when no output arrives. Revisit if a later release changes the helper's start or end handling.

Reviewed for v0.4.0 (D-84): the release adds checks before a start and fields in the dispatch record; the code of the three gaps is unchanged and the gaps stand as written.

## L-17: no past-estimate notification from a dispatched process or a container reviewer (v0.3.0, D-66)

A manual builder or reviewer session sends one `past-estimate` notification when its own tool calls reach twice the tool calls of its ticket's `Estimate:` line. A process started by the orchestrator (`Dispatch: process`) and a container reviewer send none: the orchestrator removes the two notification variables from a dispatched process (D-51 F1), a container reviewer never runs the helper, and the orchestrator cannot count the tool calls of a running process. With no budget that ends a session, such a process runs until it ends or the owner stops it; the orchestrator's `process-ended` and `blocked` events still report its end. The owner accepted this in v0.3.0. Revisit if dispatch is ever used without the owner present, or if the helper learns to read a running process's counts.

Added 2026-12-12 (D-84): a standing start (`Dispatch standing:`) is a dispatch without the owner's yes for that ticket. The above still holds for it: such a process has no timer and sends no `past-estimate`; it runs until it ends or the owner stops it. What bounds standing starts is the count of 6 in one stage and the one-line message for each start. At the end of a dispatched process, standing or asked, the orchestrator sends that role's `report-ready` or `blocked` event; `process-ended` is sent only for a container run that left no run record (NOTIFY). The owner accepted this for v0.4.0.

Note 2026-12-28 (D-118): the container reviewer and the `process-ended` event ended with the container path in v0.4.5. What the entry says of a manual session and of a dispatched process stands.

## L-18: the usage reading is not in the exclusion classes of a dispatched reviewer (v0.3.0, D-68)

The orchestrator writes `<mailbox>/<stage>/usage-<stage>.json` at a stage close: identifiers and counts, with no text, name or amount. The two exclusion classes of CONTAINER DISPATCH step 3 d ("builder material" and "earlier reviewer attempts"), from which the forbid list of a process-dispatched claude reviewer is built, do not name it, and the owner's rule for this release leaves the container sections unchanged. A process-dispatched claude reviewer whose working folder is the stage folder can therefore read the file; a manual reviewer is not given it, and a codex reviewer is kept out by the folder-level deny. The file holds no secret and no conversation text, so the exposure is counts only. The owner accepted this in v0.3.0. Revisit when the exclusion classes are next changed: add a class `usage readings`.

Note 2026-12-28 (D-118): CONTAINER DISPATCH ended with the container path in v0.4.5. Its two exclusion classes, with every name, now stand in PROCESS DISPATCH step 4 of the orchestrator text. The limit stands as written and no class is added.

## L-19: a codex review that ends early may be taken as a provider block (v0.3.0, D-69)

Step 1 of PROVIDER FILTER reads the log of a dispatched reviewer process for a pattern of `refusal-patterns.json`, and applies only when the end marker is missing (F4 of review r11). A dispatched codex review of this repository can print the file name or the text of a pattern while it reads the repository, and a log of such a review that then ends early for another cause (a crash, a stopped session) holds a pattern without a provider filter having stopped it; the orchestrator would take it as a block and issue a narrower fallback ticket without asking. The same log of a claude process does not match, because the quotes of a logged file are escaped. The cost is one unnecessary narrower review, which the owner dispatches and can decline, and one fallback per review at most. The owner accepted this in v0.3.0. Revisit if a recorded form of a codex refusal in a dispatched process's standard output shows a pattern that the repository text does not contain.

Added 2026-12-12 (D-84): with a `Dispatch standing:` line the fallback of such a review can be a standing start, when the review was itself a standing start and nothing else failed (STANDING START, item 3; L-26). The owner then does not dispatch it and cannot decline it before it starts: the one-line message names it, and the count of 6 and the chain rule bound it.

## L-20: a newer claude or codex that the owner names has not been started by any test (v0.3.1, D-77)

The tests of the dispatch helper start stub tools only. No test has started a real `claude` or `codex` of a version that an owner names in a `Dispatch tools:` line, so it is not known whether such a version accepts the flags and the settings that the helper builds. That code is unchanged in v0.3.1: the flags, the settings files and the reviewer's isolation are the same for every accepted pair, except the model id, and the helper checks a version only by comparing the text the tool prints. The owner accepts this. The owner's first dispatch with a new version exercises it. Revisit when a test can start a real tool of a newer version.

## L-21: `/tmp` and `$TMPDIR` are writable by a codex builder (v0.4.0, D-82)

Under the permission profile of the codex builder (D-81) the rollout lists `/tmp` and `$TMPDIR` as writable entries, as it does under the plain `workspace-write` sandbox. A codex builder can therefore write files outside the repository, in those two places. The survey showed a refused write for one outside path only (a scratch folder), not for `/tmp`, the owner's home or another repository, and did not test whether an explicit deny entry would remove the two. The owner accepted this on 2026-12-11 and the role text and the `offer` line say it is not enforced. Revisit if a later codex release lets a profile remove the temporary folders.

Added 2026-12-11 (D-83): this limit describes the codex builder profile of D-81 and applies only if a codex builder is built later. In v0.4.0 no codex builder is offered (L-23), so it binds nothing in this release; the role text and the `offer` line do not carry it.

## L-22: the `.git` folder is writable as a whole by a codex builder, and the claude builder is the same (v0.4.0, D-82)

The profile gives the codex builder one write entry for the repository's `.git` folder, so it can write objects, refs and the index, and also hooks and `config`. A hook that the builder writes there would run the next time the owner commits in that repository outside the sandbox; the survey did not test that. A narrower entry was not tried. The claude builder's settings also allow writes to the repository including `.git`, so this is parity as far as those settings show. The owner accepted this on 2026-12-11 and the role text and the `offer` line say it is not enforced. The owner can look at `.git/hooks` and `.git/config` after a builder ticket before committing outside the sandbox. Revisit if a narrower write entry for `.git` is shown to work.

Added 2026-12-11 (D-83): this limit describes the codex builder profile of D-81 and applies only if a codex builder is built later. In v0.4.0 no codex builder is offered (L-23), so the codex part binds nothing in this release. The sentence about the claude builder stays true as written.

## L-23: DoD-2 of v0.4.0 is not met: no codex builder is offered (v0.4.0, D-83)

The dispatch helper does not offer or start a codex builder in this release. The codex builder setting that the survey found (D-81, a permission profile with a writable `.git` folder) is recorded but not built: no flags, no tests against a stub tool, no mutation rows and no "not enforced" wording were added for it. A codex process is dispatched only as a reviewer, as in v0.3.1. The plan for the builder was reviewed three times and not accepted (tickets r5, r7 and r9 of stage S1), and the owner parked it on 2026-12-11 (D-83). Issue #48 stays open. Revisit when the owner takes up issue #48 again, after stage S2 has settled what the orchestrator trusts in its control files and what a yes binds.

## L-24: an asked start is not refused when a control file lies in a temporary folder (v0.4.0, D-84)

A process that the orchestrator starts may write the temporary folders of its tool. What it can then write depends on what lies there: with the mailbox in a temporary folder, the ledger, the tickets and the dispatch records; with the saved configuration there, the configuration and so every `Dispatch` line; with the installed skill there, the dispatch helper and the role texts; with the repository there, the repository, also for a reviewer. A standing start is refused in each of the four cases (`control-temporary`). An asked start is not: it is started as in v0.3.1, and the owner's yes for each ticket is the gate.

## L-25: a claude process can write the files of its ticket's stage folder (v0.4.0, D-84)

The stage folder is the report folder of a claude builder and a claude reviewer, so such a process can write the tickets, the dispatch records, the dispatch logs, the settings files and the reports of that stage. The helper and the orchestrator read these files as they are, as in v0.3.1: before it starts the tool, the supervisor compares the prompt with the hash in the record and nothing else. Reports are checked at intake as before. L-26 says what this means for a standing start.

## L-26: a standing start trusts the files of the stage folder, the ledger and the saved configuration (v0.4.0, D-84)

The orchestrator and the dispatch helper trust the files that a dispatched process of the same stage can write (the dispatch records, the dispatch logs, the reports, the tickets and the settings files) and the ledger and the saved configuration, for a standing start as L-25 says for an asked start. From these files come: the count of the standing starts of a stage (the dispatch records of the stage folder); whether a fallback, a follow-up or a retry names a ticket that was itself a standing start (that ticket's record and header); the tier and the planned model and effort of a ticket (its header); the evidence of a provider block (the record, the log and the report of the blocked process, see also L-19); and the figures of the check of ESTIMATE AND BUDGET (the usage readings, which the orchestrator writes at a stage close with the tokens of the logs and the tool calls of the reports, and, for a ticket without a figure there, the count of its report or its own Estimate). The count is read with no lock, so two starts at the same moment can both read 5 and both start as the 6th. A hostile or buggy process in one stage can therefore get extra standing starts for the roles of the owner's line and the tiers that the ticket headers show, or a fallback or retry in a chain the owner would not choose. What the helper checks before it writes a dispatch record holds against such a process where it comes from the saved configuration, the helper's own tables and the orchestrator's command line: a role or a tier that the line does not list, and a model, a tool or a tool version outside the built-in ones and the owner's lines, are not started on a standing basis. The tier and the planned model and effort are read from the ticket file as `run` reads it: a process of the same stage that rewrites that header first can change the tier the helper sees, also a HIGH tier into LOW, and the helper cannot tell; a HIGH tier is refused only as that header shows it. What is started after that check is what the dispatch record and, for claude, the settings file say when the supervisor and the tool read them. Both lie in the stage folder, as in v0.3.1 (L-25), and this window is not closed: between the helper's write and that read, another process of the same stage that runs at that moment can replace either file, and with it the tool path, the command line (so the model and the sandbox) or the settings (so what the tool may write, run or reach) of the process that is started. The owner accepted this for v0.4.0 (D-84).

## L-27: the second independent review of stage B is by the same vendor as its builder (v0.4.0, D-85)

The second independent review of the riskiest boundary of stage B (ticket r29, Claude Fable 5.2) is by the same vendor as the builder of that stage (Claude Opus 5.5).

## L-28: the second independent review of stage B is by a model of the family that wrote its plan sheet (v0.4.0, D-85)

On stage B the second independent review was by a model of the family that wrote the plan sheet it built from: Claude Fable 5.2 wrote the plan sheet of ticket r22. The independent check there is the reviews by GPT-6.2 Sol, a different vendor: the five contract reviews, the code review and the confirmation.

## L-29: the BUILD of stage B started before a contract review had accepted its plan sheet (v0.4.0, D-85)

The BUILD of stage B started before a contract review had accepted the plan sheet, by the owner's decision of 2026-12-12 (D-84). The code review, its confirmation and the second review cover the final behavior.

## L-30: the container gate did not give 129 of 129 on the release host (v0.4.0, D-85)

The container gate (`npm run check:container`) did not give 129 of 129 on the release host: 126 to 128 of 129 at its default concurrency, on the v0.3.1 tag as well. The launcher files are the same as in v0.3.1, and each failing test passes when run alone. The owner accepted this for the closure of v0.4.0 on 2026-12-13. It is a candidate for the container items of v0.5.0.

Retired 2026-12-28 (D-118): the container functionality was removed in v0.4.5; the tag v0.4.4 holds the last version with the container.

## L-31: the token estimate of the skill text is null on the real data (v0.4.2, D-91)

No load of the skill text is eligible under the approved rule, so the token estimate is null on the real data. D1's skill size is given as bytes and words exactly. Reviewed for v0.4.2 (D-91).

## L-32: the v0.3.1 context row of the baseline holds an early orchestrator session in its "pre" bucket (v0.4.2, D-91)

The v0.3.1 context row of the baseline holds an early orchestrator session of 151 calls in its "pre" bucket, because the window of v0.3.1 starts at its first call. v0.3.1 is a context row, not the baseline.

## L-33: the last two fixes of the replay reader were not confirmed by a second review (v0.4.2, D-91)

The last two fixes of the replay reader (reading numbers from their source text, and the reserved placeholder for unknown models) were checked by the orchestrator's own gates and the reviewer's saved tests, and not by a second review (owner decision of 2026-12-19). The reader is used only in S5, where the orchestrator recomputes D7 from the raw per-run records as well.

## L-34: the first code review of S2 was incomplete (v0.4.2, D-92)

The first code review of S2 was incomplete: its own mutation rows were INVALID by the neutral-control trap of the runner, the tip suite was interrupted, the base suite was not run, and the red commits and an independent byte reconstruction were not checked. The owner accepted it as the first review (2026-12-20); the orchestrator reran the gate, the builder's mutation file and the tracked rows at the closing commit, and the second review (complete) covered the final behavior, but no second reviewer repeated the first review's unchecked items.

## L-35: the turn budget count is approximate and a line can repeat after compaction (v0.4.2, D-94)

The count of the turn budget is the model's own and approximate; after an in-place compaction a ticket's line can appear a second time; the line is information only and moves no gate. Reviewed for v0.4.2 (D-94).

## L-36: the replay of S5 blocks D7, and its runner has known leniencies and unreviewed last fixes (v0.4.2, D-95)

(1) D7 is BLOCKED and not met (one invalid cell, F3-new-2, and the cost of F4 inconclusive) and is accepted as it stands, with its figures as information; no second sequence; the five runs re-evaluated by the corrected checks are disclosed in the docs. (2) Leniencies of the end-state checks of the replay runner, not reported again (owner decisions of 2026-12-21 and 2026-12-22): a ledger event of F2 and F3 with a revision of 1, null or the string "0" is accepted; a nested parenthetical of a ticket label is refused though the template has none, and an allowed-files label with a parenthetical counts as stating the forbidden scope; a tree receipt accepts a diff between two commits, a report read accepts a .bak sibling, and a failed read counts; "Open findings: F-1 (accepted limits not yet recorded: none)" passes; a pilot record mixed into a records file would fill a cell, and a second --duty without a value exits 2 and not 6; the chronology predicates through before accept conflicting to and state events while the membership checks refuse them; the tip SHA match of the export checks is loose. (3) The last fixes of the runner (r61, r62, r63) and the last docs fix (r68) had no independent review, by the owner's decision: they were confirmed by the gate, the whole mutants files rerun by the orchestrator and the real runs. (4) The fixture's note on the tickets still says that F3 writes the FIX ticket, though the F3 end-state now asks for no FIX ticket (the finding is outside the brief); the note is not edited because it is part of the manifest.

## L-37: a killed or interrupted run can leave temporary folders (v0.4.3, D-96)

(1) A mutation runner that is killed with SIGKILL leaves its session folder. (2) A test run that is killed or interrupted leaves the folders of the tests that were running, because Node runs no teardown hook then. (3) A process that detaches from the process groups of the runner or of the gate check may keep writing. (4) A gate check that is killed with SIGKILL leaves its folder and may leave the test run alive. (5) A signal that arrives while the gate check removes its empty folder ends the check by that signal, but the folder is already gone; a signal that arrives in the last moment before the gate check exits is not acted on (read from the code, not tested). Nothing looks for the folders of an earlier run; remove them by hand.

## L-38: the route of a finding and the `Low findings:` line are enforced by text only (v0.4.4, D-103)

No helper reads a finding's severity, its disposition or the `Low findings:` line. The DISPOSITION rules, the reading of that line and the CLOSURE conditions hold only as far as the orchestrator follows its role text: nothing refuses a start, a FIX ticket or a stage close that breaks them. The tests pin the words and walk the cases against them; they do not run a model, and no trial of the new policy on a model was made. The record in the handoff, with the rule and the owner's authorizing words, is what an owner can check.

## L-39: the plan-review cap is enforced by text only (v0.4.4, D-107)

No helper knows a sheet, a review round or the owner's words. The PLAN REVIEW section and BOOTSTRAP step 4 hold only as far as the orchestrator follows its role text: nothing refuses a second SPEC ticket for a sheet, a BUILD ticket while the round is open, a P has no answer or the sheet holds a contract that no round has read, or a Plan-first BUILD ticket without its STOP condition. At LOW and STANDARD, a SPEC ticket for a second round under a `Dispatch standing:` line is held back only by item 1 of the standing-start stop list, which is text. The tests pin the words and walk the cases against them; they do not run a model, and no trial of the cap on a model was made. The round and the owner's words that the handoff keeps are what an owner can check.

## L-40: the count of fix rounds and the decision before a third are enforced by text only (v0.4.4, D-110)

No helper has a check that is specific to fix rounds: none counts FIX tickets, reads the handoff line, knows whether a ticket was taken up or knows the owner's words. The helper's general checks still apply to a FIX ticket as to any other. Nothing refuses a third FIX ticket, a ticket that splits one review, a count that a new session wrote lower, or a round lost when a stage is renamed. At LOW and STANDARD a FIX ticket under a `Dispatch standing:` line is held back only by item 1 of the standing-start stop list. The ledger, where each FIX ticket is an entry, and the dispatch records are what an owner can check the handoff line against.

## L-41: a status record exists only when the model runs the command (v0.4.7, D-122)

A record exists only when the model runs the command. No helper, hook or timer writes a run status record. `status.mjs` records a wait, a plan or a stage close only when the orchestrator runs it as its role text says. A call that the model leaves out, or that the client refuses, leaves no record, and nothing notices: a reader can then see an older state, such as a run that looks busy while it waits for you. The notify call does not depend on it. The tests pin the words; they do not run a model.

## L-42: the title rule cannot detect private text (v0.4.7, D-125)

A stage title is the only text of a record that is not from a closed list. The helper checks its characters, its length and the length of each word. It cannot tell whether a title is private: a name or a confidential project word that fits the rule is recorded, in files with mode 0644. That a title is a short public label, never copied from your words or a question, is enforced by the role text only.

## L-43: a mailbox folder moved or swapped during a call is not covered (v0.4.7, D-126)

The mailbox is checked at the start of each call of `status.mjs`: its real path, that it is in no git work tree, and its files. A folder that is moved or swapped for a link while the call runs is not detected, so that call can write outside the folder that was checked.
