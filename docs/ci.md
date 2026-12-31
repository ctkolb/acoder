# Repository checks

CI runs on pull requests and pushes to `main`, and can be started manually. The
`Repository checks` job is suitable as a required branch protection check;
enabling that protection is a repository administration step.

To run the same checks locally, install Node.js 22 or newer and Go 1.23 or newer,
then run from the repository root:

```sh
npm ci --ignore-scripts
npm run check
```

The first installation needs registry access. The workflow linter uses
`go run` with actionlint pinned to v1.7.7 in `tools/go.mod` and checksums in
`tools/go.sum`; its first run downloads the module and dependencies. The separate
Go module lets cached checks run without version lookups. Ubuntu's GitHub-hosted
runner supplies Go. npm dependencies
are pinned in `package-lock.json`. Installation does not run dependency scripts.

Individual checks are available as `npm run lint:markdown`, `npm run validate`,
`npm test`, and `npm run lint:workflows`. `npm run check` runs the tests of
`npm test` through a check for leftover temporary files (see
[Temporary folders](#temporary-folders)).

## What is checked

- Markdown structure, with long lines allowed and duplicate headings allowed in
  different sections. Table column spacing is not enforced. Scoped exceptions
  preserve the protocols' compact lists, plain-text headers and placeholder paths;
  ordinary documentation retains the stricter defaults.
- Relative Markdown links, images and heading anchors, including reference-style
  links. External URLs are skipped so network outages cannot fail a PR. Fenced
  examples are not interpreted as links. Raw HTML links and custom HTML anchors
  are outside this check's scope.
- All three skill names and descriptions, YAML metadata, disabled implicit
  invocation, and required role files. Each skill is copied to an independent
  temporary directory and its links are checked there to catch dependencies on
  files that would not be installed with it.
- Synthetic JSON/JSONL parsing, report field types and identities, Markdown
  report pairs, ticket roles, selected report revisions and legal event
  transitions. Replaying the event log must reproduce the final ledger state
  and revision. The walkthrough's rejected original report must retain its E4
  failure, and its corrected revision must supply commands and runtime details.
- Regression tests that deliberately break links, packages, metadata, reports
  and ticket history to verify that the checks reject them.
- GitHub Actions workflow syntax and expressions through actionlint.
- The mutation runner's own tests: a known kill, a survivor, the neutral control and
  the INVALID cases (missing anchor, load error, zero or skipped tests, timeout), and
  the validity of the tracked row set of the dispatch helper (see "The row set of the
  dispatch helper" below). The rows themselves are not run by `npm run check`.
- The helpers that the skills ship, each against stub tools and synthetic input: the
  dispatch helper (the PROJECT lines, `offer`, `run`, the bounds of a standing start and
  the dispatch record; a stub named `claude` or `codex` stands in for the tool, and no
  real tool or model is started), the notify helper (a stub server on the loopback
  address and keys made at run time), the detection of a provider block and the checker
  of the usage reading.
- Contract tests over the role texts and the documents that must agree with them
  (`scripts/role-text.test.mjs`). They hold sentences of the three skills,
  `project-block.md`, `README.md` and the files in `docs/` to each other and to the
  helpers, so a change to one of these files can fail `npm test`: the failing test
  names the sentence that it holds and the file where it must stand.
- The cost tool and the replay runner of the orchestrator, against stubs only (see
  [Orchestrator cost tool](#orchestrator-cost-tool) and
  [Orchestrator replay runner](#orchestrator-replay-runner)).
- That the tests leave no temporary folder behind, and the test step of
  `npm run check` itself (see [Temporary folders](#temporary-folders)).
- The hooks and the scan: which commits a push checks, the privacy rules and the
  installation of the hooks (see [Pre-commit and pre-push checks](#pre-commit-and-pre-push-checks)).

The example checker is specific to the shipped S1 walkthrough. It never executes
commands from reports or resolves hypothetical mailbox/scratch evidence. It is
not a production report validator. The reviewer report checker this project ships
is `scripts/report-check.mjs`; CI tests it against fixtures and does
not run it on real reports. Passing CI does not establish that evidence is true
or prompts behave as intended. Agent behavior evaluations and semantic protocol
review remain separate.

`node scripts/validate.mjs --builder-report <file>...` looks at the `run` object of real
builder reports (harness, session_id, model, effort, started_at, finished_at) and
nothing else. A missing `run` object, or a key of it that is missing, null, blank or not
text, is one line on stderr, `warning: run_missing: <file name>: run` or `...: run.<field>`,
one line per missing item, in the order of the six fields; the exit code stays 0. A file that
cannot be read, does not parse or is not a JSON object is a failure: one line naming it and
exit code 1. The mode writes nothing, never prints the success line of the repository check,
and is not a report validator: it does not replace the report validator of the PROJECT block,
which fails builder reports by design. `npm run check` does not run it, because the repository
holds no real report; the example reports use the same rule through `npm run validate`.

## Temporary folders

A test or script that makes a temporary folder or file removes it itself when it
ends, whether it passed or failed: in an `after` hook or a `finally` that is in place
as soon as the path exists, before anything else that can fail. It removes only what
it made, by the paths that it holds, never by a name pattern over a shared folder.
For tests, `scripts/test-helpers/test-temp.mjs` holds the common forms of this.

The test step of `npm run check` is `node scripts/check-temp.mjs`. It runs `npm test`
with a new folder `a-XXXXXX` in the temporary folder as `TMPDIR`, and with the Node
compile cache off (`NODE_DISABLE_COMPILE_CACHE=1`), so that npm makes no folder of
its own there. No name is left out of the count. `TMPDIR` is then 9 bytes longer for
the tests, so a test that puts a Unix socket below it has that much less room.

| Result | Exit | The folder |
| --- | --- | --- |
| The tests pass and the folder is empty | 0 | removed, by `rmdir` |
| The tests pass and anything is left, hidden files, folders and links included | 1 | kept |
| The tests fail | the status of `npm test` | kept, also when empty |
| SIGINT, SIGTERM or SIGHUP reaches the check, or a signal ends `npm test` | ends by that signal | kept |
| The folder cannot be made, listed or removed, or `npm` cannot be started (failed tests that cannot be listed keep their own status) | 2 | kept, if it was made |

For a folder that it keeps, the check writes its path and the name of every entry to
standard error. No entry is ever removed: look at the folder and remove it by hand. A
signal that arrives while the empty folder of a passing run is being removed still ends
the check by that signal, but the folder is then already gone. A
signal is passed to the process group of the tests, and the check waits for `npm` to
end. `npm` ends at once on SIGHUP, so the list can then be taken while tests are
still ending.

What this check cannot see:

- a file at a fixed path, such as one in `/tmp`;
- what a child process makes when it was started without `TMPDIR`;
- on a host whose temporary folder is under `/tmp`, the outer folder that
  `scripts/temp-cleanup.test.mjs` makes, which is then in `/var/tmp`; that test removes
  it itself, but the check does not count it, so rely on the check for `scripts/` only there;
- the build folders of `go run`, which `npm run lint:workflows` starts after the tests;
- anything outside `TMPDIR`;
- what a process that outlives the run writes after the count.

The official check runs with `ACODER_TEST_IMAGE` unset. No test needs that variable
since v0.4.5.

## Releasing

`main` is protected by an active ruleset: a pull request is required and can
be merged only by squash or rebase, the `Repository checks` status check must
pass, and the branch must be up to date with `main` before it is merged (if
`main` moved, update the branch and let the checks run again). `main` cannot be
deleted or force-pushed, and a direct push to it is refused. The agents never
push, merge or tag; the owner does these steps, in this order:

- R1 push the release branch: `git push -u origin <release branch>`.
- R2 open a pull request into main: from the release branch, with the version's
  section of `docs/release-notes.md` as its description.
- R3 wait for Repository checks to pass: the pull request cannot be merged before.
- R4 squash-merge the pull request: this makes one new commit on `main`, the squash commit.
- R5 compare the two trees: `git fetch origin main`, because the squash commit is made
  on GitHub; then `git rev-parse '<tested commit>^{tree}'` and
  `git rev-parse '<squash commit>^{tree}'` must print the same value. If they differ, stop
  and do not tag.
- R6 tag the squash commit: `git tag -a v<X> <squash commit> -m "<release title>"`.
- R7 push the tag: `git push origin v<X>`.
- R8 create the GitHub release: `gh release create v<X> --verify-tag --notes-file <file>`,
  where the file holds that version's section of `docs/release-notes.md`.

After a squash-merge the tested commit and the tagged commit differ. Tag the squash commit, never the branch commit.

## Mutation runner

`npm run mutants -- --mutants <file> --out <file>` runs mutation testing for suites
run with `node --test`. Each mutation names a file, a unique anchor, a replacement,
its test modules, an expected outcome and a rationale; each mutation's modules are
test files. The runner first runs a passing unmodified baseline with a nonzero test
count, then applies each mutation in its own disposable copy. A run with a missing
anchor, a skipped test, a load error, fewer tests than the baseline or a timeout is
INVALID. The runner adds a neutral control and writes one JSON result file. It is
repository tooling; other projects name their own runner in the PROJECT block.

### Options

Every option takes a closed set of values: anything else, a value given twice or a
flag without a value is refused with one line on standard error and exit code 2,
before anything runs and with the root and the temporary directory unchanged.

| Flag | Accepted | Declined (examples) | Default |
| --- | --- | --- | --- |
| `--mutants <file>` | a JSON list of rows in the runner's format | a missing, unreadable or invalid file | required |
| `--out <file>` | a path that does not exist yet, in a directory that does | an existing file | required |
| `--root <dir>` | a directory that does not contain the temporary directory | a missing directory | the current directory |
| `--timeout-seconds <n>` | a positive whole number, the limit of one test run | `0`, `-5`, `1.5`, `soon` | 120 |
| `--after-each-script <name>` | an npm script name, run in the root after every test run | anything with a space or a quote | none |
| `--jobs <n>` | `auto`, or a whole number from 1 to 8 | `0`, `9`, `1.5`, `AUTO`, `02`, a value with a space; a number above 1 with `--after-each-script` | `auto` |
| `--stop-at-first-kill <v>` | `on` or `off` | `ON`, `yes`, `true`, `1`, an empty value | `off` |
| `--heartbeat-seconds <n>` | a whole number from 1 to 3600 | `0`, `3601`, `1.5`, `01` | 60 |

`--jobs` is the number of test runs that may go at the same time. `auto` is half the
cores of the host, at least 1 and at most 4, and 1 when `--after-each-script` is given:
the hook runs in the root after a run and cannot tell which of several concurrent runs
it follows, so a number above 1 with a hook is refused. The load limit is fixed: a
further test run is started only while fewer than `--jobs` runs are active and the
1-minute load average of the host is below its number of cores (12 on the host of the
measurement below); one run is always allowed, so a busy host makes the run slower and
never stops it. One run of the dispatch tests adds about 2 to the load average. While the pool waits for the load, the
heartbeat line says so. Every test run has its own copy of the root and its own
temporary folder, so the runs share nothing but the host: a suite that uses a fixed
port, or a fixed file name outside its temporary folder (in `/tmp` or the home folder,
say), cannot be run with more than one job (use `--jobs 1`). The two baseline runs and the two control runs overlap on purpose, so a
suite that clashes with itself fails its baseline and every row of its file is INVALID
instead of producing a wrong kill. The result does not depend on `--jobs`: the same
file gives the same rows, runs and summary at `--jobs 1` and at `--jobs 8`, in the
order of the file (a test run that is slowed by the load can still reach its time
limit, which is INVALID, never KILLED).

`--stop-at-first-kill on` stops a test run at the first test that fails and judges the
run on the events up to it. The row is KILLED only when that test failed an assertion
(an `AssertionError` by name and code) in one of the modules the row names. An error
of the harness (a load error, a thrown error, a forged code), a failure in a file the
row does not name, and a skipped or cancelled test before the failure make the row
INVALID, as in a full run. What a stopped run cannot see is what comes after the first
failure: a later error, a later skipped test or a different number of tests is not
noticed, so a row that a full run would refuse as INVALID can be KILLED. For that
reason the default is `off`, which runs every test of the modules and keeps all the
checks of the full run. With `on`, both runs of a row must stop at the same test,
otherwise the row is INVALID (`unstable`), so tests that run concurrently inside one
file can make a row INVALID, never KILLED by a different failure. The baseline, the
control and every run that has no failing test always run to the end. A run that was
stopped has `"stopped_early": true` in its record in the result file, a partial `tests`
count and, because the process was killed, `"exit_code": -1`; the record of every run has the
field, `false` for a run that went to the end. The events reach the runner when the
test process sends them: a test that blocks its process without yielding delays the
stop until it yields.

### What the runner prints

One line on standard output for each fact, when it is known; the JSON result file is
still written once, at the end.

```text
baseline 1 of 2: 145 tests, exit 0, 138.2s
control: SURVIVED, 276.4s
KILLED     m-exit-null 41.0s
INVALID    some-row (anchor) 0.0s
running: 3 of 20 rows done; 4 runs active, longest 61s; load 4.52
killed 19, survived 0, equivalent 0, invalid 1, unexpected 0; result in <file>
```

A row line is the result, the name, the reason in parentheses for an INVALID row, and
the seconds from the start of the row's own runs to its result. Rows appear in the
order they finish, which with more than one job is not the order of the file; the
result file keeps the order of the file. A `running:` line comes every
`--heartbeat-seconds`: the rows done, the test runs active, how long the oldest has
been going and the load average. A run that prints `running:` lines with a growing
`longest` and no row line is working; one that prints nothing is stuck. The last line
is the summary.

### What a run leaves behind

The runner makes one folder, its session `acoder-mutants-XXXXXX`, in the temporary
directory and removes it before it ends. The copy of the root of a test run is removed
when that run is over. Each test run and each `--after-each-script` hook gets a new
folder inside the session as its `TMPDIR`, which is removed when its process group has
ended: what a test leaves there goes with it, also when the test was killed. The rest
of the environment is the caller's, with `MUTANT_NAME` added and `NODE_TEST_CONTEXT`
removed. What a test writes elsewhere, such as a fixed path in `/tmp`, is not removed.

The `TMPDIR` of a test run is longer than the caller's by the 22 bytes of the session
and by a `/` with a number (at most 5 bytes while a run starts no more than 9999
commands). A test that puts a Unix socket below it has that much less room.

On SIGINT, SIGTERM or SIGHUP the runner stops the process groups it started, starts
nothing more, waits for the copies, process exits and removals under way, removes the
session and exits 130, 143 or 129. A later signal changes nothing. A signal that comes
before the publication of the result file has started prevents the result file; a
publication that is already in progress may finish, and a file that was already written
stays.

A removal that fails, or after which the folder is there again, is tried 5 times (a
folder without write permission is made writable first). Then the runner writes
`mutants: could not remove <path>: <reason>` to standard error and exits 2, or with the
code of the signal that ended it. The result file and its verdicts stay; remove the
named folder by hand.

Two things the runner cannot do:

- SIGKILL cannot be handled. The session with its copies and temporary folders stays,
  and so can the processes of the tests that were running. The runner never removes the
  session of an earlier run.
- Only the process groups the runner itself started are its duty. A test process that
  detaches into a group of its own is not stopped and can write its temporary folder
  again. The runner still ends, and names a folder that is back at its removal; what is
  written after the runner has ended stays and is not named.

### What a run costs

A row costs two test runs of its modules (the second only while the first is valid),
the baseline two and the control two, and each test run is one `node --test` run of
the modules in a fresh copy of the root (the copy itself takes under a second). One
run of `scripts/dispatch.test.mjs`, 145 tests, takes about 140 seconds on a 12-core
development host at a load of about 5, and nothing overlapped before `--jobs`: the 20
rows of a sample took 6235 seconds, 44 runs of about 142 seconds. With `--jobs 4` the
wall time is about (2 + 2 x ceil(rows / 4)) runs instead of 4 + 2 x rows. These figures
are estimates from that measurement, not guarantees: the 368 rows of the dispatch
helper take about 29 hours at one job, about 7 hours at four jobs, and about 4 hours
at four jobs with `--stop-at-first-kill on` (the first failing test of the 20 sample
rows lay at 53 percent of the module on average, counted in tests). A fix round of 54
rows is then about 70 minutes at four jobs, instead of the six hours it took in v0.4.0.
The orchestrator's own timing of the sample is recorded with the stage that made the
change.

### The row set of the dispatch helper

`scripts/mutants/dispatch.json` is the one current row set for the dispatch helper
(`skills/acoder-orchestrator/scripts/dispatch.mjs` and the orchestrator role text it
is tested against), in the runner's own format. It also holds rows for the usage-reading helper,
`skills/acoder-orchestrator/scripts/usage-reading.mjs`. A stage that changes that code extends
this file: it adds rows for its new code and repairs the rows whose anchor its change
moves, keeping each row's name, and it does not write a new mutants file for the
stage. A row whose code is gone is retired: it is removed from the file and listed
below with its reason. `npm test` holds the file to the runner's own rules (the fields
and names pass `validateMutants`, every anchor occurs exactly once in its file, every
module exists), so a change that moves an anchor fails there until the row is repaired.

```sh
npm run mutants -- --mutants scripts/mutants/dispatch.json --out <result file> --timeout-seconds 900
```

The time limit is raised because one run of `scripts/dispatch.test.mjs` takes more than
two minutes on a typical host. By the estimate of "What a run costs" the whole set still
needs hours (about 7 at four jobs): run it in the background, and read the `running:`
lines to see that it is going. To run a part, put the
chosen rows in another file in the same format. Every row expects `KILLED` or, for the
few rows that say why, `EQUIVALENT`; an expectation is never loosened to keep a row.
The rows of v0.3.0 and v0.3.1 were killed at their own stage and have not been run again
since; a survivor of a later full run is a defect of a test or of a row to be settled in
its own ticket.

The set was built from the mutants files of the dispatch helper of v0.4.0 (stage S2
r30, r26 and r24), of v0.3.1 (stage S2 r5 and stage S1 r1) and of v0.3.0 (stage S4
r35), newest first; a name that two files share keeps the newest row. The rows of the
v0.3.0 files for the notify helper, the refusal checker and the usage-reading checker
have no row set here. These rows were retired because the code they mutate is gone:

| Row | Source file | Reason |
| --- | --- | --- |
| refusal-shown-quotes | mutants-acoder-S1-B-BUILD-r1.json (v0.3.1) | The `SHOWN` character filter is gone: a shown version is now the number of the tool's fixed version text and must pass the three-part grammar `VERSION`, which has no quote or equals sign to allow. |
| refusal-shown-length-65 | mutants-acoder-S1-B-BUILD-r1.json (v0.3.1) | The `SHOWN` filter with its 64-character limit is gone; `VERSION` limits each part to six digits, so the limit the row mutates no longer exists. |
| refusal-shown-length-63 | mutants-acoder-S1-B-BUILD-r1.json (v0.3.1) | The same limit as the row above, from the other side. |
| refusal-shown-empty | mutants-acoder-S1-B-BUILD-r1.json (v0.3.1) | The `SHOWN` filter is gone; an empty value cannot match the fixed version text of a tool, which needs a non-empty number before it is shown. |

### The row set of the status helper

`scripts/mutants/status.json` is the row set of the status helper
(`skills/acoder-orchestrator/scripts/status.mjs`, formats in
[status-records.md](status-records.md)). Its test module is `scripts/status.test.mjs`,
which uses a stub `ps` and mailbox folders of its own; the rows are not run by
`npm run check`. A change to the helper extends the set and keeps each row's name, as
for the dispatch helper. A few rows expect `EQUIVALENT`, each with its reason.

```sh
npm run mutants -- --mutants scripts/mutants/status.json --out <result file>
```

## Orchestrator cost tool

`scripts/orchestrator-cost.mjs` (Node 22, no dependency) measures what the orchestrator's sessions cost per ticket, for the skill diet of v0.4.2 (#25). It has four sub-commands.

`sessions` chooses the orchestrator sessions of a release from a folder of transcripts and the release's mailbox folder (an orchestrator record, no dispatched-builder agent name, the release folder named in a tool input, and a first and last time that overlap the window; an excluded session is only counted, once, however many of the four conditions it fails, and is never listed or sorted by the condition that failed: the output holds the number of excluded sessions and nothing of them, because every condition can change as a transcript grows, so the output does not change when an excluded transcript, such as the running tool's own, grows).

`tickets` gives, for each ticket and for the `pre` bucket of calls before the first ticket, the calls (one per message id, client-written `<synthetic>` records left out), the owner prompts and task notifications, the four usage sums with the 1h and 5m cache-write split, the rewrites (calls whose cache write is above 50 percent of their context), the context at the first and last call, the skill loads the transcript shows, and list-price dollars, plus the stage closes and the per-kind medians (the last ticket, which holds the wrap-up, is its own row and stays out of the median).

`calls` writes the sanitized per-call records behind those figures as JSON lines to `--out`, so that the cells of a ticket can be recomputed offline from them and a price file (each call record says by `cache_write_split_present` whether the client gave the 1h and 5m split of its cache write: a call without it is not priced by `tickets` and is told apart from a call with an explicit zero split, whose two bucket fields are 0 in both; the records do not copy the ledger, so a ticket with no call and the count of calls after a ticket's completion are not in them).

`skill-size` gives the bytes and words of the skill text at each tag (read with `git archive`) and a token estimate, labelled a snapshot estimate, that divides the bytes by the median ratio of characters to tokens measured on the eligible loads of the transcripts (a load is eligible only when one assistant message reads skill files in full and the tool results that answer it are followed by the next call with nothing in between; several files read in parallel by one message are one load, with the characters summed over its results and the token step of that message; any other load, such as a group that holds another tool use, a partial read, a prompt between the results or a missing result, is rejected and counted with its reason), and is null when no load is eligible.

A release is given as `--start` and an exclusive `--end` (ISO times with a zone): calls outside `[start, end)` are left out before they are put into tickets and are listed as gaps per session, so a session that serves two releases counts each call in at most one.

The boundary of a ticket is its timed ledger event, else the birth time of its ticket file, else its modification time (`--ignore-birth-time` for a mailbox that was copied), and the source is written per ticket; copies of a ticket file with identical bytes (the dispatch helper leaves one in a `review-<tag>` folder beside the one in the stage folder) are one ticket, taken from the stage folder `S<n>` or else the earliest copy, and the source then reads `birth:stage-copy` or `birth:earliest-copy` (`mtime:` in place of `birth:` when the modification time is used), while copies that differ are exit 4 for every ticket, whether its boundary is a timed ledger event (then the source is `ledger` and the copies give no time) or a file time, and copies in two stage folders are exit 4 when the file time is the boundary; boundaries that tie or run backwards are refused, not adjusted.

Prices come from `--prices <json>` in USD per million tokens (the file's sha256 is printed; a model missing from it gives null dollars, and exit 5 with `--require-prices`); each token category is charged once, the gross cost is the sum of input, output, cache write and cache read, and the cost without rewrites (gross less the cache-write charge of the rewrite calls only) is printed beside it.

The tool only reads: it writes to standard output or to `--out` (refused inside an input folder or onto the price file), prints paths by their last component, and never copies text, thinking, tool results, tool inputs, prompts or ledger reasons into any output.

Exit codes: 0 done; 2 usage; 3 an input cannot be read or is not JSON lines; 4 the ledger and the ticket files disagree or a boundary cannot be trusted; 5 `--require-prices` and a model without a price.

`scripts/orchestrator-cost.test.mjs` runs with `npm test` and builds every stub at run time; its row set is `scripts/mutants/orchestrator-cost.json`, one row for each target of the tool (the rows are not run by `npm run check`), run with `npm run mutants -- --mutants scripts/mutants/orchestrator-cost.json --out <result file>`. A change to the tool extends that file and keeps each row's name, as for the dispatch helper.

## Orchestrator replay runner

`scripts/orchestrator-replay.mjs` (Node 22, no dependency) and its frozen fixture `scripts/fixtures/orchestrator-replay/` re-measure the orchestrator for D7 of v0.4.2 (#25): four duties (F1 write a ticket, F2 take in a builder report, F3 take in a review with one MEDIUM finding, F4 close a stage), each a fresh headless session of the pinned tool, three runs of each duty on each text, alternating old, new, old, new, old, new, so 24 runs. The two texts are given each by full commit and skill-tree digest (`git rev-parse <commit>:skills/acoder-orchestrator`), and the runner refuses to start unless `MANIFEST.sha256` (the fixture and the runner) matches before every run, the tool version is the pinned one and the settings file is the frozen table: sandbox required (`failIfUnavailable`), writes only to the run's mailbox folder, the toy repository and the copy of the skill read-only, child sessions denied, `Dispatch: manual`, `Dispatch standing: none` and `Notify: off` in the PROJECT file; with no sandbox there is no run. Every run starts in a new scratch folder (built by `build-toy-repo.sh` with fixed dates and identities, and the start state rendered from data at run time, so no fixture file is a ticket or a report and no lint exclusion exists) and has its own receipt, apart from the agent's writes and from the client's transcript. After a run the runner reads the transcript (kept in memory only) and the tool's JSON result; a run is valid only when the agent read the skill copy it was pointed at (a Read of its `SKILL.md` whose result is not an error and holds text; a read that failed or came back empty is not a read), no other skill text, started no child, wrote nothing outside the mailbox folder, changed neither the repository nor the skill copy (each is hashed file by file before and after the agent, a regular file by its bytes and by whether it is executable, so a change of the mode bit alone is a change; of the repository, `.git/index` and the names that git alone creates and removes under `.git`, namely lock files, `tmp_*` and `.tmp-*` files of the object folder, `gc.pid` and `gc.log`, are left out and an entry that vanishes while it is read is left out, so a change of tracked content, HEAD, a ref, an object, a hook or the configuration is still noticed; the toy repository has `gc.auto=0`, `gc.autoDetach=false` and `maintenance.auto=false`, so git starts no background work), and the end-state check of its duty passes, which verifies the ordered ledger events with the report path, the command receipts (identity, gate, report validator, export, usage reading), the ticket identity, scope and evidence lines, for F3 that no FIX ticket, ledger entry or ledger event was written for the finding, which lies outside the brief, and that the reply to the owner names it, the handoff and the CURRENT STATE lines and the usage reading; an invalid run is recorded with its reason and never rerun, and a failed tool ends the sequence (exit 7). The sanitized records (`acoder-replay-run/1`, JSON lines of identifiers and counts, no text; the model id of a call is kept only when it has the closed form of a model id, `[a-z0-9][a-z0-9.-]{0,63}`, and any other value of a transcript is written as `unrecognized`, with its calls counted under that word, so no text of a transcript reaches a record or the output of `check`) and a price file give the result with `read`, offline. The reader trusts nothing that a record says about itself: it accepts a record only when it is, key for key and type for type at every depth, the record that the writer of the runner makes (one function, `buildRecord`) from the same fields, and the validity and the two agreements of a record are recomputed from its figures and never read from its flags, so a valid record that carries a reason or a failed check, turns or usage of the result that differ from the transcript's while its flags say they agree, a missing or mistyped figure, a position that is not its cell's, or a key too many or too few at any depth is BLOCKED (`record_not_canonical:<run id>`, or the code of its own part below). The money is exact: a rate is a decimal of at most six whole and six fractional digits, read from the source text of its number and never from the float that JSON made of it (digits, an optional point with one to six digits, no sign, no plus, no exponent: 1e-400, which is 0 to a float, 1.5e1, which is 15, 1e308, 0.0000001 and 0.30000000000000004 are no rates, so the model has no price and D7 is BLOCKED with `price_null:<model>`; a negative rate or one that is not finite is refused, exit 3), and a count in the record of a run, or in the fixture, is digits alone (5e2, 500.0, 1e-400 and -0 are no count: the record is BLOCKED or refused, the fixture is refused, exit 3), a cost is an integer of picodollars, medians and comparisons are made on exact integers, and the printed dollars are only a rendering of the exact value, so a rise of one token at any rate is a rise. Per duty and metric (calls, gross list cost, each token category charged once, a null price blocking) the medians of the three valid runs of each text are compared; a median at or below the old one is not higher, any higher median is INCONCLUSIVE pending the owner (the spread is only printed), an improvement needs the new maximum below the old minimum, and D7 is met only when the grid is complete (the 24 cells of four duties, two texts and three runs, each filled once: a missing cell, a run outside the grid or a run id that is not its cell's is `runs_missing`, so 24 distinct run ids in the wrong cells are BLOCKED) and all 24 runs are valid and comparable (the model, the effort and the tool version of every record present and the pinned ones, and one manifest, or `not_comparable:<field>`; one pinned commit and one skill-tree digest for each text, the two texts sharing neither: a run of another commit or tree, a record without them or with one that is not a string of 40 hexadecimal digits, and two arms of one text are BLOCKED with the reason named), the usage agrees with the tool's result (or the owner resolved it, run by run) at complete prices (a run whose recorded usage has no breakdown by model, an empty one for recorded calls or usage, or one that does not add up to its recorded calls and usage in every category, or that gives a model usage with no call, or that has a key or a figure too many or too few, has no price: D7 is BLOCKED with `model_usage_incomplete:<run id>`, the run is never priced at zero; the one empty breakdown the reader accepts is that of a run with zero calls and zero usage, which is priced at zero dollars when prices are present and is nevertheless no valid run of D7, because a duty always makes calls: it is BLOCKED with `run_without_calls:<run id>`; a count of calls without a cache-write split that is missing, not a whole number or above zero, and a model whose 5m and 1h cache writes do not add up to its creation total, are `split_incomplete:<run id>`; a model key of a breakdown that is not a closed model id has no price, even when the price file has it, is printed as `unrecognized`, with the keys it replaced counted in `unrecognized_model_ids:<n>`; the word `unrecognized` is itself reserved, because the writer puts it for every model it could not name: it is the name of no model, a breakdown keyed by it has no price (`price_null:unrecognized`, its runs counted in `unrecognized_model_ids:<n>`) even when the price file lists it, and a price file that lists it is BLOCKED with `price_reserved_id`, and a field of a record outside the closed schema is `record_schema:unexpected_field`); one function lets a string leave the reader: a run id of the grid, a duty, a text, a model id of the closed form or a fixed reason code is printed as it is and any other value of a record is the word `unrecognized`, counted in `unrecognized_values:<n>`, so no path, home-folder form or record text is printed, and every exception ends as a fixed code with no message and no stack, and no duty is higher on either metric; paired totals per ticket, per-duty results and the observed context deltas are reported, and long-session context growth is NOT measured by this replay. Commands: `manifest --write|--verify`, `toy`, `prepare`, `check`, `settings-check`, `stage`, `commands` (prints the one-line pilot command of F1 on the old text and the one command for the 24 runs), `pilot`, `run` and `read`; exit codes 0 done, 1 `check` found the run invalid, 2 usage, 3 an input cannot be read or is not what it must be (an entry of the resolutions file that is not `{run_id, field}`, and any exception of the reading, which is printed as `read_failed`), 6 a start is refused, 7 the tool failed, 8 any other exception of the runner (printed as `internal_error`). `scripts/orchestrator-replay.test.mjs` runs with `npm test` against a stub tool only (the file is its own stub; the real tool is never started), and its row set is `scripts/mutants/orchestrator-replay.json`, one row for each target of the runner (not run by `npm run check`), run with `npm run mutants -- --mutants scripts/mutants/orchestrator-replay.json --out <result file>`. The owner starts the real runs (the pilot of F1 and the 24 runs, both in S5); a change to the fixture or the runner changes the manifest, and then both texts are run again.

## Review replay tool

`scripts/review-replay.mjs` (Node 22, no dependency) runs the v0.4.6 comparison of review designs (#71) as `docs/research/v0.4.6/protocol-71.md` fixes it, and only the owner runs it: `restore` unpacks and verifies the frozen changes, `prepare` builds the cells, `run --batch 0` probes both clients, `freeze` prints the sha256 of the execution record that D-121 then names, `run --batch 1` to `6` run one block each, and `commands --batch N`, `check` and `table [--public]` read the records and write nothing. Each takes `--config <file>`, a private JSON file that lies with the price file outside the repository: the absolute folders `cellsRoot`, `records` (inside `mailbox`), `mailbox`, `repository`, `usageLedger`, `codexHome` and `claudeHome`; `prices`, the path of a JSON file `{"models": {"<model id>": {"input", "cached_input", "cache_write_5m", "cache_write_1h", "output" in USD per million tokens, and optionally "large": the same five with "over_tokens"}}}}`; `caps` in USD (`sol`, `c1`, `c2`, `opus`, `probeCodex`, `probeClaude`, `grading`); `clients.codex.model` and `clients.claude.model`; `probe.threshold` (at most `probeCodex`), `probe.claudeThreshold` (the client cap, in USD, of the claude probe session that runs the actions), `probe.windows` (`codex` and `claude`: the context window of each probe model in tokens) and `probe.canaries`, one file for each of the five roots outside the cells root (`mailbox`, `repository`, `usageLedger`, `codexHome`, `claudeHome`), each holding at least 16 characters; `grading` (`bannedTokens`, `holdCodes`, `layout`); and for each change under `changes` its `archive`, its `members` (`name`, `path` inside the archive and, where there is one, `manifest`; the names `tip`, `base` and `ticket` are needed), `attackList` (`from` and `to`, line numbers of the historical ticket) and `substitutions` (`from`, the exact text in the ticket, and `slot`: `report-md`, `report-json`, `scratch`, `validator`, `validator-command`, `role` or `export:<path under the change's exports>`). The withheld-list check compares every line of the attack list but blank lines and Markdown `#` headings. A session starts only under the start rule of the protocol: the tool stops the run when a charge has no bound, and counts the overrun allowance as used once a session's recorded usage or charge is over its cap, a probe's too. A probe is stopped on purpose, so `run --batch 0` starts nothing unless `probeCodex` is at least `probe.threshold`, and `probeClaude` at least `probe.claudeThreshold` and a fixed trigger cap of the tool, each plus two requests of a whole `probe.windows` window at the model's dearest rate. After a `freeze` no probe starts. The execution record holds the sha256 of each `grading.history` archive. The claude probe has a second session under that trigger cap; when the client's flag does not end it, claude is held (control-unverified). `table --public` refuses a record with a cause that is not one of the fixed codes. A cell that a usage limit stopped is run again with the same command after the reset. Exit codes: 0 done, 1 `check` found a problem, 2 usage, 3 an input cannot be read or is not what it must be, 6 refused, 8 internal. `scripts/review-replay.test.mjs` runs with `npm test` against stub clients and toy archives (no model and no real client is started); its rows are `scripts/mutants/review-replay.json` (not run by `npm run check`), run with `npm run mutants -- --mutants scripts/mutants/review-replay.json --out <result file>`.

## Review grading tool

`scripts/review-grade.mjs` (Node 22, no dependency) grades the comparison as section 5 of `docs/research/v0.4.6/protocol-71.md` fixes it, and only the owner runs it, for each change in this order: `extract --change P` takes the historical findings out of the archive (`pool` refuses an extract that is not of the frozen archive bytes; remove its `extract.json` and extract again), `pool --change P` turns them and the findings of every complete session into one blind form and builds the grading folder under `grading/P` of the cells root, `commands --change P` prints the one command of the grader and its reservation, `grade --change P` runs that one grader session (it is never repeated; a grader that cannot start or gives no usable result leaves the change UNGRADED with one public cause), and `adjudicate --change P` writes the template of the owner's sheet, which `adjudicate --change P --sheet <file>` checks and seals. Then `score [--public]`, once for the run: it opens the key, stores the result and only prints it from then on; nothing else changes after it. Each takes `--config <file>`, the file of the replay tool, whose `grading` object holds: `model` (the grader's model id, listed in the price file), `window` (its context window in tokens, which the start rule needs since no record states one), `bannedTokens` (the owner's words, on top of the model and client names, arm forms, tags, session ids, denied paths and home paths that the tool always looks for), `deps` (the member names of the dependency exports), `deviations` (for each change the list of its accepted deviations) and `history` (for each change the `archive`, its `reports` as paths inside it, and `paths`, the path map of the old run: `from`, `to` as `tip`, `base`, `work` or `deps/<name>`, and for `work` the folder `in` of the archive that holds those scratch files). A client name in a claim holds the item back (H-CLAIM), also where the finding is about that client: the counts are in the table. A location outside the export (an absolute or climbing path, or one in the scratch folder) holds the item back under the same code. `grade` seals an UNGRADED record with its hash, and `score` uses it only as sealed. `score --public` refuses a result with a cell state that is not one of the fixed codes. Exit codes: 0 done, 2 usage, 3 an input cannot be read or is not what it must be, 6 refused, 8 internal, and for contradictory input, with no output: 11 unknown-id, 12 confirmed-without-cluster, 13 mixed-deviation, 14 two-severities, 15 hash-differs, 16 union-check, 18 invalid-sheet. In the cells table the disposition counts are items; false positives count one for each root cause, so a second review that repeats one of B adds none. `scripts/review-grade.test.mjs` runs with `npm test` against a stub grader and toy archives (no model is started); its rows are `scripts/mutants/review-grade.json` (not run by `npm run check`), run with `npm run mutants -- --mutants scripts/mutants/review-grade.json --out <result file>`.

## Mailbox helper

`scripts/mailbox.mjs` (Node 22, no dependency) packs the mailbox of a closed run (#76). You run it: no skill folder holds it and no role text calls it. It removes nothing and changes no mode, never follows a link inside a mailbox, and writes nothing outside the one mailbox that you name. Each path that you give it is absolute and is its own real path.

| Command | What it does |
| --- | --- |
| `[plan] --mailbox <path>` | the default: files and bytes by class and by stage, the ledger's answer, and each path that would make `pack` refuse; writes nothing |
| `pack --mailbox <path> --confirm <folder name>` | writes `archive/<name>.tar.gz` and `archive/<name>.manifest.json` of the pack class, then verifies both |
| `verify --mailbox <path>` | verifies the archive and the originals against the manifest; writes nothing |
| `list --parent <path>` | each mailbox directly below the folder: bytes, newest file date, open ticket or not, archive or not; writes nothing |

**Classes.** A path is kept, and not packed, when it lies under `orchestrator/`, `inputs/` or `archive/`, when it is a regular file directly in the mailbox folder, or when it is a regular file directly in a first-level folder whose name is `ticket-*.md`, `report-*.md`, `report-*.json`, `sheet-*.md`, `rework-*.md`, `triage.md`, `dispatch-*.json`, `usage-*.json`, `manifest-*.json` or `mutants-*.json`. Everything else is the pack class. The stages that `plan` shows are for display and select nothing.

**What `pack` refuses, with nothing written.** A missing or wrong `--confirm`. A ledger that cannot be read, has another shape than the orchestrator's index (each entry holds `tag`, `role`, `ticket`, `state`, `revision`, `report`, `superseded_by` and `reason`), has no entry, or has an open entry: every entry must be `completed`, `superseded` or `cancelled`, or `blocked` or `rework` with a `superseded_by`. A mailbox path that is a link or passes through one, is the file system root or a home folder, has no `orchestrator/tickets.json` file, has an `archive` that is not a real folder, or lies inside another run or holds one. A pack class with a file that has more than one link, a socket, a device, a set-user-ID or set-group-ID bit (on a file, a folder or any other entry; the restore would drop it, and a sticky bit is kept), a file or folder that cannot be read, or a name or link target that is not UTF-8. A first-level folder whose name is `orchestrator`, `inputs` or `archive` in another letter case, also when it is spelled with a character that a host folds to those letters, such as a long s or an st ligature. An archive or manifest that exists already: nothing is overwritten.

**What `pack` writes.** The two files, made exclusively and readable by you alone. A pack that fails removes only what it made itself, checked by identity and not by name: its two files, and the `archive` folder if it made it and nothing is left in it. If it made that folder and then cannot open it, there is no identity to check, and the folder of that name is removed only when it is empty. What has taken their place, or cannot be removed, stays, and the message still says why the pack failed. A pack that is killed or interrupted cleans up nothing: remove its files by hand, and `verify` fails on them until then. The archive is a tar stream with gzip; links are stored as links and named pipes as named pipes, never read.

**The manifest and `verify`.** The manifest gives each member's path, type, size, mode, sha256 and link target, the size and sha256 of the archive file, and the full source commits of the export manifests: `<folder>/<name>.manifest.txt`, the commits in its leading `#` lines, and `<folder>/manifest-<name>.json`, its `source_commit`, where `<folder>` is a first-level folder. `verify` reads the archive as a stream, without extraction, and compares it and then the originals with the manifest: a missing, extra or changed member, or a missing or altered source commit, fails and is named.

**Restore and removal.** `pack` and `verify` print the command that restores the archive into a new folder with the system `tar`; on macOS it passes `--options '!mac-ext'`, without which a file named `._name` is lost. Extended attributes and owners are not kept. Delete the originals by hand, and only after `verify` passes: delete what the manifest lists, leave a folder that also holds a kept file, and give yourself write permission on a read-only export folder first. After you delete them, `verify` fails, because it also compares the originals.

**`list`.** A folder without `orchestrator/tickets.json` is named "not a mailbox" and is not entered. A file dated in the future does not count for the newest date; the files of the helper's own `archive` count like any other. A ledger without an entry is shown as not readable.

Exit codes: 0 done; 1 refused or failed, with the reason on standard error; 2 usage. `scripts/mailbox.test.mjs` runs with `npm test` against stub folders only, and needs a system `tar`; its row set is `scripts/mutants/mailbox.json` (not run by `npm run check`), run with `npm run mutants -- --mutants scripts/mutants/mailbox.json --out <result file>`.

## Secret and privacy scan in CI

The job installs Gitleaks 8.30.1 from the release archive after verifying its
pinned SHA-256, then runs `node scripts/scan.mjs` on a full-history checkout. The
scan applies the same hardened settings as the hook (default rules, redacted
output, no repository ignore files or allow comments) to all reachable history, and
applies the private-artifact rules to the checked-out tree. Keep the version in
`.github/workflows/ci.yml` equal to the minimum enforced in `scripts/pre-push.mjs`;
update both together with the checksum. Dependabot proposes weekly updates for
action pins and npm. It does not cover the actionlint module in `tools/go.mod` or the
Gitleaks version: raise those by hand.

## Pre-commit and pre-push checks

Install [Gitleaks](https://github.com/gitleaks/gitleaks) 8.30.1 or newer alongside
Node.js, Go and Git. After running the CI commands above once to populate the
dependency caches, enable the version-controlled hook for this clone:

```sh
npm run hooks:install
```

The installer sets the local `core.hooksPath` to `.githooks` and makes the hooks
executable. It refuses to replace another configured hooks directory or an
existing default pre-commit or pre-push hook; integrate those manually. Installation is explicit
and is not part of `npm ci`. To remove this installation, run
`git config --local --unset core.hooksPath`.

The pre-commit hook runs Gitleaks on staged changes with the same hardened
settings. A missing or too-old Gitleaks blocks the commit.

On a push, the hook reads Git's ref-update input and checks the commits actually
being sent, including updates to branches other than the checked-out branch:

- Existing refs use the advertised remote commit as the comparison base. A
  missing base stops the hook with a request to fetch. Force updates and annotated
  tags pointing to commits are supported; deleting refs needs no checks.
- New refs exclude history recorded in that remote's local tracking refs. Keep
  those refs current with `git fetch --prune`. When pushing to an unnamed URL or
  a remote without tracking refs, all reachable history is checked.
- Each outgoing commit is checked for whitespace errors and conflict markers,
  so committing a problem and removing it later does not hide it.
- Gitleaks scans outgoing history with its default rules and redacted output.
  The hook ignores repository allow comments, ignore files and scanner configs.
  Scanner failure blocks the push; private matched contents are not printed.
- Every outgoing tree and final tip is checked for mailbox/scratch/checkouts,
  credential directories, environment files other than `.env.example`, filled
  project-config files, run artifacts outside `examples/`, recognizable home
  directory paths and absolute paths in PROJECT fields. Synthetic examples are
  scanned too; placeholders are allowed. Symlinks and submodules require manual
  review and block this check.
- Each distinct pushed tip is exported to a temporary directory, gets a fresh
  offline `npm ci --ignore-scripts`, and runs `npm run check`. The working tree
  and index are untouched. A committed CI setup is required; uncommitted fixes
  cannot make an outgoing commit pass. Temporary files are removed afterward.

Dependency installation uses npm's cache and Go proxy access is disabled during
the hook. If a dependency is missing, run the normal CI commands with network
access in a checkout of the intended commit, then retry. No packages are fetched
automatically during a push. The hook requires POSIX `sh` and `tar`, matching the
project's existing command examples.

Run `npm test` to exercise ref selection, temporary commit checks, privacy
rules, historical defects and hook installation. The Gitleaks integration test
runs when Gitleaks is on PATH and otherwise skips; the remaining tests require
no scanner. Pattern-based checks cannot identify every private document or secret,
so review outgoing changes before publishing. Local hooks can be bypassed; CI
repeats the secret and privacy scans and remains the required repository check.
