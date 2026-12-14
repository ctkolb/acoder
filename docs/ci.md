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
`npm test`, and `npm run lint:workflows`. `npm run check:container` is a separate
command for the container tests (see below).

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
- The container launcher's unit tests: arguments, path, home and mailbox rules, the
  input copy, manifest checks, the request forwarder's admission and counting, the
  run record, key redaction and the agent and provider interfaces. These need no
  container runtime.

The example checker is specific to the shipped S1 walkthrough. It never executes
commands from reports or resolves hypothetical mailbox/scratch evidence. It is
not a production report validator. The reviewer report checker this project ships
is `launcher/container/report-check.mjs`; CI tests it against fixtures and does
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

## Container tests

The launcher's isolation, network, mailbox, budget and credential tests start
containers. They run only when a container runtime answers and `ACODER_TEST_IMAGE`
names a digest-pinned image that is already on the host; tests of the agent program
also need `ACODER_TEST_AGENT_IMAGE`. Nothing pulls or builds an image. The tests use
synthetic fixtures in a temporary directory, a local stub endpoint and networks
without outside access.

In `npm run check` a container test that cannot run is reported as skipped, with
the reason; it never counts as passed. `npm run check:container` requires them: it
prints `NOT_CHECKED` with the reason and fails when the runtime or the image is
missing. CI does not run the container tests, because the hosted runner would need an
image pull; Linux and Podman are therefore not covered by this project's tests.
Run the gate with `ACODER_PUSHOVER_TOKEN` and `ACODER_PUSHOVER_USER` unset in that
shell: two launcher tests copy the host environment into a child process (accepted limit L-15).

### Container tests under host load

Run the gate on a quiet host: the 1-minute load average (`uptime`) below 20. To check
that it also holds on a busy host, start a synthetic load in a second terminal, wait
until its samples show 60 or more (the 1-minute average needs a few minutes to rise),
and run the gate in the first terminal:

```sh
node launcher/test/helpers/synthetic-load.mjs          # 60 busy worker threads; a sample every 5 s
npm run check:container
```

`--workers N` changes the number of workers. Stop the load with Ctrl-C (SIGINT) or
SIGTERM; the workers are threads of that one process, so none is left behind
(`pgrep -fl synthetic-load` prints nothing). The program is not part of any npm script.

A few container tests check a time bound that the launcher's contract states, and
that bound is never widened. When such a bound is missed while the load, read at the
start of the test or when the bound is checked, is 20 or more, node reports it as a
`todo` with the diagnostic `LOAD_SENSITIVE <test> measured=<x> bound=<y> load=<z>`: the
node summary counts it separately from pass, fail and skip, it does not fail the run,
and every other assertion of the same test still fails the test. A `todo` adds one test to
node's count, so a gate run that reports one has a `tests` line one higher than 129. Below a
load of 20 the same miss fails the test. At a load of 20 or more, read when the test is
registered, the tests' own timeouts are four times as long in the eight files that call
`loadScaled` (`l2-report-check` and seven `dod5` files); the others keep their fixed limits. node also lists a `todo` that failed among the failing tests
of its output; the summary line `fail` is the count that decides the exit code.

## Mutation runner

`npm run mutants -- --mutants <file> --out <file>` runs mutation testing for suites
run with `node --test`. Each mutation names a file, a unique anchor, a replacement,
its test modules, an expected outcome and a rationale; each mutation's modules are
test files. The runner first runs a passing unmodified baseline with a nonzero test
count, then applies each mutation in its own disposable copy. A run with a missing
anchor, a skipped test, a load error, fewer tests than the baseline or a timeout is
INVALID. The runner adds a neutral control and writes one JSON result file. It is
repository tooling; other projects name their own runner in the PROJECT block.

### The row set of the dispatch helper

`scripts/mutants/dispatch.json` is the one current row set for the dispatch helper
(`skills/acoder-orchestrator/scripts/dispatch.mjs` and the orchestrator role text it
is tested against), in the runner's own format. A stage that changes that code extends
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
two minutes on a typical host, and the runner runs every row twice after a baseline and
a control, so the whole set takes hours: run it in the background. To run a part, put the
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

## Secret and privacy scan in CI

The job installs Gitleaks 8.30.1 from the release archive after verifying its
pinned SHA-256, then runs `node scripts/scan.mjs` on a full-history checkout. The
scan applies the same hardened settings as the hook (default rules, redacted
output, no repository ignore files or allow comments) to all reachable history, and
applies the private-artifact rules to the checked-out tree. Keep the version in
`.github/workflows/ci.yml` equal to the minimum enforced in `scripts/pre-push.mjs`;
update both together with the checksum. Dependabot proposes weekly updates for
action pins, npm and the actionlint module.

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
