# Decisions

Numbered, dated owner decisions. A later entry that replaces an earlier one says so.

## D-1 (2026-11-23): objective brief revision 1 for v0.2.1

Quoted from the confirmed PROJECT brief:

> Objective: Prepare release v0.2.1 (after tag v0.1.0) of acoder. v0.2.0 was planned for the code on
> this branch but is skipped and never tagged: the branch has not been release-tested, and v0.2.1
> is the first release of it. It ships the reviewer container launcher on this branch plus one fix: the launcher must accept model ids
> that contain a slash, such as the OpenRouter id "z-ai/glm-5.3", with --model, the owner
> configuration file and the opencode adapter. Today lib/args.mjs, lib/config.mjs and
> adapters/opencode.mjs read text before a slash as a provider name (which must equal the selected
> provider) or reject the slash, so an OpenRouter id cannot be used.
>
> Definition of done:
>
> 1. `--model z-ai/glm-5.3` with `--provider openai`, and `"model": "z-ai/glm-5.3"` in the --config
>    file, are accepted. The opencode adapter passes the full id to opencode, so the model argument
>    is `openai/z-ai/glm-5.3`, and the generated opencode configuration names the full id.
> 2. The rule for a leading "&lt;name&gt;/" is written down and tested, including the ambiguous case of
>    an id whose first segment equals the selected provider (OpenRouter has ids like "openai/..."):
>    the builder proposes the rule in the PREPARE plan and the owner approves it before it is built.
> 3. Ids stay constrained to a safe character set (no whitespace, control characters, quotes,
>    backslash, "..", leading or trailing slash, empty segment, "@" or other characters that could
>    alter argv or the generated JSON configuration). Tests cover each rejected form.
> 4. Unchanged: provider validation, the endpoint rules, and every isolation check. No change to
>    the sidecar's request handling or the container checks.
> 5. docs/container-mode.md (flag table for --model, config keys) and README are updated, and a
>    short release note for v0.2.1 is added where the repository keeps one, or in docs/ if none.
> 6. `npm run check` passes. `npm run check:container` passes on this Mac (Docker Desktop is
>    available), or the report states exactly which container test could not run and why.
> 7. A final hand-off lists the commit to tag, the files changed, and the owner steps (push,
>    merge, tag v0.2.1). Nothing is pushed or tagged by any role, and no v0.2.0 tag or release note is created.
>
> Scope and exclusions: model-id parsing and validation in the launcher, its tests and docs. Excluded:
> new providers or adapters, endpoint or TLS changes, sidecar or isolation logic, dependency
> upgrades, and unrelated cleanup.

## D-2 (2026-11-23): the rule for a leading `<name>/` in a model id (rule R-A)

The model id is opaque: it is the exact string sent to the provider. A `/` is part of the id. Nothing is stripped, and no segment is compared with a provider name. The adapter always emits `<provider>/<full id>`; with `--provider openai`, `z-ai/glm-5.3` becomes `-m openai/z-ai/glm-5.3`, and an OpenRouter id whose first segment equals the provider, `openai/gpt-x`, becomes `-m openai/openai/gpt-x`.

A model id is one or more `/`-separated segments of `[A-Za-z0-9._:-]` (pattern `^[A-Za-z0-9._:-]+(?:/[A-Za-z0-9._:-]+)*$`), with no `..` anywhere, no segment that is exactly `.`, and a length of 1 to 128 characters. The same rule applies to `--model`, the owner configuration file, `launcher/defaults.json` and the opencode adapter.

## D-3 (2026-11-24): a model id has at most 64 characters (amends D-2)

Owner decision after review r3 (finding R-02, "Accept recommendations"): the length limit of D-2 is lowered from 128 to 64 characters, the width at which the sidecar records the response model, so the exact comparison of the response model with the configured `agent.model` can always succeed. Everything else in D-2 is unchanged.

## D-4 (2026-11-26): objective brief revision 1 for v0.2.2

Quoted from the confirmed PROJECT brief for release v0.2.2 (the Repository, Mailbox and Handoff lines are omitted). This entry does not replace D-1, which stays in force for v0.2.1. Item 5 (#28) is HIGH by the owner's decision.

> Objective: Prepare release v0.2.2 of acoder, a fixes and reliability release after v0.2.1 (the first
> release of the reviewer container launcher). Scope is the GitHub milestone v0.2.2: issues #10, #18,
> #23, #24 (report "run" fields and stage-close listing only), #27, #28, #29, #35 and #36 (launch preparation, item 9), plus #25 (skill diet)
> only as a stretch, done last. Read each issue on GitHub (gh issue view &lt;n&gt;) for its full text.
>
> Definition of done:
>
> 1. #10: the orchestrator protocol says a turn ends only when blocked on an owner action; the reply
> template's Next action must name one owner action, or state why the run is complete. Evidence:
> the changed protocol text, `npm run check`, and the reviewer's reading of it against the issue's
> acceptance criteria. The text also says: after the owner reports a role finished ("builder done",
> "reviewer done") the orchestrator performs intake and then prepares the next authorized ticket,
> leaving it pending, in the same turn, and names the one owner action (dispatch); "what's next?"
> during an active run means advance the workflow and not describe it; preparing a ticket is not
> dispatching it, and dispatch stays with the owner. Every message that asks the owner to dispatch a ticket contains the
> pointer line `TICKET <tag> at <absolute path>` in a fenced code block, together with "say ready
> and the card shows &lt;tag&gt;"; a link to the ticket file alone is not a dispatch instruction. The
> text says that a stage is closed before the next stage's ticket is issued. Kipes evidence: a Luna orchestrator stopped
> after "builder done" and again after "what's next?" with nothing asked, and later said it had
> treated preparing the next ticket as dispatching it; later it gave only a link to the S6 ticket file,
> the builder refused it, and it had issued the S6 ticket before S5 was closed.
> 2. #18: stage close refreshes both the handoff and the saved PROJECT block's current-state fields
> only (handoff path, branch, HEAD and tree state, completed and next stage, next ticket source,
> latest tag); objective, decisions, models and process options are preserved; WRITE BOUNDARY gets
> that one explicit exception; the orchestrator verifies the fields against Git and the mailbox.
> The STAGE CLOSED block also gives the exact line to start the fresh orchestrator session (the
> skill invocation with this run's saved configuration path filled in, resuming from the handoff)
> and says the fresh orchestrator, not this session, issues the next stage's ticket; the closing
> reply contains no ticket pointer and no ticket for the next stage exists before the fresh
> session writes it. Kipes evidence: the S5 close gave a TICKET pointer for the already written S6
> builder ticket and told the owner to start a fresh orchestrator "with a build ticket specified";
> the owner objected, and the orchestrator cancelled the ticket and revised the handoff.
> The STAGE CLOSED block and any other recommendation to start a fresh orchestrator session (a
> stage pause, a context warning) give the full absolute path of the handoff file, and are made
> only after the handoff has been written or refreshed, re-read, and checked against the ledger
> and Git: its last closed stage, pending decisions and next ticket source equal the current
> state. The block template today names no path. Kipes evidence: after the r36 ticket completed,
> a Luna orchestrator recommended a new orchestrator while the handoff still named S5 as the last
> closed stage and listed S6 decisions as pending, and gave no path; it said it had put the
> completed-ticket ledger ahead of the handoff and assumed the next orchestrator could reconcile.
> Evidence: protocol text, `npm run check`, reviewer reading.
> 3. #23: limits are a backstop, not a routine approval point, in the builder, reviewer and
> orchestrator role texts and the ticket header template; the "no progress" stop is defined in one
> place and referenced from the others; nothing about permissions, scope, gates or closure changes.
> Container runs (the owner's decision after kipes r24, which spent 6,072,601 tokens, hit a
> 6,000,000 token cap at 95 of 150 calls and produced no report): the orchestrator does not ask
> the owner for limits per ticket. The PROJECT block gets an optional `Container limits:` line
> (minutes, calls, tokens), used for every container ticket without a question; the orchestrator
> asks only when a ticket needs something different, and a recommendation draws on earlier run
> records and never falls below 1,000,000 tokens. The launcher keeps all three budget flags, but
> when one is omitted it applies a default (30 minutes, 150 calls, 20,000,000 tokens) and records
> it; this change is in argument handling only, and if it would reach the sidecar's request
> handling, STOP and ask. The reviewer role says to write the report file early and keep it
> current as findings are found, so that a run cut off by any limit leaves a partial report
> (`status` incomplete) and not nothing; the orchestrator takes a budget exit with a partial
> report through intake as incomplete, as it does today. docs/container-mode.md says that the token
> cap counts all input including cached input, and recommends a spending limit on the model
> provider's key as the real cost control. Kipes evidence: spec reviews used 387k to 1.31M tokens,
> a 24,000 cap stopped a code review after 5 calls, and code reviews used 485k to 1.23M tokens.
> Evidence: protocol text, `npm run check`, a launcher test that the defaults are applied and
> recorded, a container test with a scripted reviewer cut off by the token limit that left a
> partial report, reviewer reading.
> 4. #27: a report-completion marker is defined in the builder and reviewer report formats; the
> orchestrator waits for it before intake and, where the client supports monitors, sets one; a report
> without the marker is "not finished". For container runs the run record is the completion signal.
> When the owner has told the orchestrator to watch for a container run, it does not ask for the
> launcher's last line: the authoritative record is `run-<tag>.json` in the ticket's stage folder
> whose `run_id` equals the one in `run-<tag>.started.json`, with the ticket hash it recorded; a
> started tag cannot be launched again, so no other record can match. It asks for the last line
> only when that identification fails (no record, a mismatch, or more than one candidate), and
> says which. The rule "never the newest-looking file" stays. Kipes evidence: the orchestrator
> asked for the exact final line of r42 although it had been told to watch, and the record was
> fully identifiable from the tag and run_id. Evidence: protocol and format text, a test or validator case for a report without the marker,
> `npm run check`.
> 5. #28: the launcher seeds the report JSON file with the ticket's session identity; a report checker
> ships inside the container payload (parse, session equals the tag, required keys, allowed enum
> values, field types such as array versus object and number versus array, no null SHAs); the reviewer role tells the reviewer to run it before finishing; a report
> that parses but fails only the identity check is recorded as a distinct condition. The identity
> check itself stays strict. The checker also applies cross-field rules, each one first checked
> against the reviewer role text and dropped if the text does not support it, and each reported by
> name so the reviewer can fix the file before it finishes: every finding id mentioned anywhere in
> the report (for example "F1") exists in `findings`; E1 is `met` only when `corpora` is non-empty;
> E4 is never `not_required` (it applies to every report) and needs a non-empty `commands`; a READY
> verdict has no blocking finding. Where an `evidence_minimums` label can be derived from the other
> sections (corpora, mutations, commands, scripts), the checker verifies or fills it, so the model
> is not asked to compute it. It judges no semantics that depend on the ticket's text. Kipes
> evidence: r4 `ticket` for `session`; r10 wrong shape and `PASS`; r11 nested errors; r12 right
> shape but a finding referenced that does not exist, E1 `met` with no corpus, E4 `not_required`
> with commands listed; r40 missing top-level keys, wrong types and enum values, and E1 and E6 labels
> inconsistent with the ticket. Evidence: unit tests, a container test with a scripted reviewer that omits
> `session`, one that references a missing finding and one that mislabels E1 and E4, builder
> mutants for the checker and the seeding, `npm run check:container`.
> 6. #24, partly: builder and reviewer report JSON gain a `run` object (harness, session_id, model,
> effort, started_at, finished_at); the orchestrator's stage-close block lists ticket, session id and
> actual model and flags a difference from the planned model; missing `run` fields give a warning, not
> a failure; container runs take the values from the run record. No conversation text is stored.
> Excluded: the usage-reading tooling. Evidence: format text, tests for the warning, reviewer reading.
> 7. #29: the PROJECT block accepts an optional `Reviewer models:` line mapping risk tiers to a model
> and effort; the orchestrator uses it in launch commands and next-action text, still asks the owner
> once per ticket with the mapped value as its recommendation; a missing line changes nothing.
> Evidence: project-block.md and docs/container-mode.md text, an orchestrator contract check if one
> exists, reviewer reading.
> 8. #35: the orchestrator protocol says that for a container-dispatched reviewer ticket every export
> manifest is produced by `acoder export manifest` and never written by hand, in the general EXPORTS
> rule as well as CONTAINER DISPATCH; the launch-record step validates or regenerates the manifest
> with that command before recording its hash. If `review run --dry-run` can name the field that
> fails manifest validation without touching the isolation checks, include it; otherwise record it
> as a deferred item. Evidence: role.md text, a contract check if one exists, reviewer reading.
> 9. #36: launch preparation is shorter, in the orchestrator role text and the launch-file format only (no
> launcher change): the launch file follows one fixed template; exclusions are named by class (for
> example all builder tickets, reports, sheets and scratch; all earlier run records and launch files
> for superseded tags) and only an unusual path is listed alone; a decision that is unchanged from
> the previous container ticket is offered as "same as &lt;tag&gt;" and only a change needs a full
> answer; `--dry-run` is the confirmation step that the command is well-formed, and the orchestrator
> does not re-read every field after it. The decision record, hashes, exclusion coverage and run
> record checks required today are unchanged. The role text and docs/container-mode.md also say
> which paths an `--exclude` may not name: the ticket, the ledger (`orchestrator/tickets.json`),
> a manifest, an export, or anything containing or inside them (the launcher refuses these;
> today neither text says so). Reference: kipes r10 launch file (94 lines); kipes r25 refused
> for a command cut off mid-path, and r29 refused for `--exclude orchestrator/tickets.json`.
> Evidence: role.md text, a launch file written from the template, reviewer reading.
> 10. Stretch, only after 1 to 9 are closed: #25 baseline and the removal of rules duplicated across the
> three skills, with no change to evidence requirements and with the existing contract tests passing.
> 11. docs/release-notes.md gets a v0.2.2 section; docs/decisions.md records this brief and each decision
> taken; docs/accepted-limits.md records any accepted limit. `npm run check` passes. `npm run
> check:container` passes on this Mac, or the report states exactly which container test could not
> run and why.
> 12. A final hand-off lists the commit to tag, the files changed, and the owner steps (push, merge, tag
> v0.2.2). Nothing is pushed or tagged by any role.
>
> Scope and exclusions: the three skills and their references, project-block.md, README, docs, the
> launcher's report handling, payload and tests for the items above. Excluded: new agent adapters
> (Codex, Claude), the orchestrator launching the reviewer, a containerized builder, sidecar request
> handling, endpoint or TLS changes, provider validation, the isolation checks themselves, dependency
> upgrades, usage-reading tooling, and unrelated cleanup. If an item cannot be done without touching an
> excluded area, STOP and ask.
>
> Autonomy: fix review findings that are CRITICAL or HIGH and in scope without asking; ask me about the
> rest, about any wording change that moves an owner approval gate or the write boundary, and about
> anything that touches the sidecar, the isolation checks or the credential path.
>
> Risk tier: STANDARD per item; the orchestrator proposes each stage's tier at PREPARE. Raise a stage to
> HIGH if it reaches the sidecar, the isolation checks, the credential path or the container payload's
> mounts. Item 5 (#28) is HIGH, decided by the owner; the other items are rated at PREPARE.

## D-5 (2026-11-26): plan, tiers and the owner's answers for v0.2.2

Plan and tiers for v0.2.2: stages R0 (folded into T1), T1 to T4, L1 (bundle A), L2 (HIGH), S10 (stretch), C11; the owner's answers to Q1 to Q25 of the PREPARE sheet: all recommendations accepted, with the Q2 clarification quoted in the r2 ticket:

> on 3 I want to be clear that we are not doing container dispatches. We are running reviews in manually controlled sessions unless you need me to dispatch them for the purpose of the development and testing that we are doing as part of this release.

Owner answers to the S1 plan sheet (the owner said "I accept all recommendations", with the changes noted for Q3 and Q5):

- Q1: approved. The WRITE BOUNDARY text in the S1 sheet, section 3, verbatim.
- Q2: keep the "continue" override in SESSION HYGIENE 3 unchanged.
- Q3 (changed): add one sentence to the exception: if the saved file is outside the mailbox, do not edit it; print the lines for the owner to change.
- Q4: approved. The start line `$acoder-orchestrator use <path> and resume from <handoff path>`, plus "or the equivalent invocation of your client".
- Q5 (differs from the sheet's recommendation): do not rely only on the general rule. Also edit the three places that recommend a fresh orchestrator (SESSION HYGIENE item 4; the orchestrator role's unrelated-objective stage pause; README "Changing course") so each gives the full absolute handoff path and says the recommendation comes only after the handoff was written or refreshed, re-read, and checked against the ledger and Git. One or two sentences each. Keep the general rule in item 1.
- Q6, Q7 and Q8: approved as in the sheet. The run table goes in the handoff when the PROJECT block keeps one; the CURRENT STATE lines are the refreshed facts and Git wins on any disagreement; the planned model and effort go in dispatch messages when the PROJECT block gives them.

## D-6 (2026-11-26): brief revision 2, definition-of-done statement 13

Owner: "yes, add it". Statement 13: the ticket template, and the builder and reviewer role texts, tell a session to read its model and effort from the host's session record (for example `mcp__ccd_session_mgmt__get_session` with `session_id: "self"`, or the equivalent record the client provides) and treat those fields as the authority, never inferring them from its own prompt or from memory; if they match the ticket's "Planned model and effort" line, record them in the report and continue; if they differ, or no record is available, stop and report the exact returned values (or say that none could be read and mark the model and effort unverified). Evidence: the changed text, `npm run check`, reviewer reading. Built in stage T2. Origin: a builder session misjudged its own effort setting from its prompt. Added; nothing removed.

## D-7 (2026-11-26): one definition of "no progress", held in the ticket header text (stage T2, from Q5)

Owner decision: "I accept all recommendations".

Effect: the orchestrator's STAGE TICKET text holds the one definition and copies it into every ticket header as a `No progress:` line: "Stop and report after two attempts at the same step that leave its check failing, where an attempt is a distinct change or command aimed at that step." The builder and reviewer role texts refer to the ticket's No progress rule, or a STOP condition the ticket names. Governs the three role texts' limits paragraphs.
Amends or supersedes: none.

## D-8 (2026-11-26): no wall-clock limit by default for manual tickets (stage T2, from Q6)

Owner decision: "I accept all recommendations".

Effect: for a manual ticket the header's `Limits:` line asks for a tool-call backstop (about twice the estimate) and may list long-running commands that do not count against it; there is no wall-clock limit by default. Container tickets keep minutes because the launcher requires a wall-clock budget (that text belongs to stage T4). Limits are a backstop that ends a session cleanly, not a routine approval point.
Amends or supersedes: none.

## D-9 (2026-11-26): optional `Planned model and effort:` header line (stage T2, from Q15)

Owner decision: "I accept all recommendations".

Effect: the STAGE TICKET header template gains an optional `Planned model and effort:` line whose text is the first-action sentence of D-6, generalized with "or the equivalent session record your client provides". Stage close compares it with the report's `run.model` and, for container runs, with the run record (the comparison itself belongs to later stages). Governs the orchestrator's ticket header and, with D-6, the builder and reviewer first action.
Amends or supersedes: none.

## D-10 (2026-11-26): report-completion marker (stage T3, from Q9)

Owner decision: "I accept all recommendations".

Effect: the completion marker is the last non-empty line of `report-<tag>.md` (and of `report-<tag>-w<N>.md`): exactly `END OF REPORT <tag> <revision>`, revision 0 for the original and N for `-w<N>`. It is written last, after the JSON is closed and parses. The JSON stays one object with no marker field. The orchestrator treats a report as finished only when the `.md` ends with the marker and the `.json` parses; a report without the marker is "not finished": it is not taken through intake, and the orchestrator waits (and, where the client supports monitors, sets one on that condition). A launcher exit does not depend on the marker; the container rule belongs to stage T4. Governs the builder, reviewer and orchestrator report texts and `scripts/validate.mjs`.
Amends or supersedes: none.

## D-11 (2026-11-26): `run` in container mode (stage T3, from Q14)

Owner decision: "I accept all recommendations".

Effect: the `run` object is optional in container mode; for container runs the orchestrator reads values from the run record (wording in a later stage). The launcher does not write `run` into any seed.
Amends or supersedes: none.

## D-12 (2026-11-26): `run` object in report JSON, warning, and the SESSIONS line (stage T3, from Q15 and brief statement 6)

Owner decision: "I accept all recommendations".

Effect: the builder and reviewer report JSON templates gain a `run` object with exactly `harness`, `session_id`, `model`, `effort`, `started_at` and `finished_at`. A missing `run` or `run` field gives a warning from `scripts/validate.mjs` (`run_missing`), not a failure; no conversation text is stored in `run`. The orchestrator's STAGE CLOSED block gains one line, `SESSIONS: <ticket, session id, actual model and effort> per ticket, and any difference from the planned model flagged`. Usage-reading tooling stays excluded.
Amends or supersedes: none.

## D-13 (2026-11-26): no mutation rows for `scripts/validate.mjs` (stage T3, from Q20)

Owner decision: "I accept all recommendations".

Effect: no mutant file for `scripts/validate.mjs`; instead the report shows once, by hand, that each new validate case fails when its anchor is removed.
Amends or supersedes: none.

## D-14 (2026-11-27): `Container limits:` line and the default when it is absent (stage T4, from Q8)

Owner decision: "I accept all recommendations".

Effect: the PROJECT block gets an optional `Container limits:` line (minutes, calls, tokens). With the line, its values are used for every container ticket without a question. Without it, the orchestrator omits the three budget flags (the launcher defaults of 30 minutes, 150 calls and 20,000,000 tokens apply; stage L1 builds that), says "limits: launcher defaults" in the launch file, and asks the owner only when a ticket needs something different; a recommendation draws on earlier run records and never falls below 1,000,000 tokens. The scratch limit, image, and model and effort remain launch decisions, offered in the `same as <tag>` form (D-17). The run-record check becomes: limits equal `Container limits:`, or the launcher defaults when the line is absent. Governs the orchestrator's CONTAINER DISPATCH steps 1 and 5, `project-block.md` and `docs/container-mode.md`.
Amends or supersedes: none.

## D-15 (2026-11-27): `Reviewer models:` grammar (stage T4, from Q16)

Owner decision: "I accept all recommendations".

Effect: the optional PROJECT line is `Reviewer models: <tiers>: <model> <effort>; <tiers>: <model> <effort>`, where `<tiers>` is one or more of LOW, STANDARD, HIGH joined by " and ", `<model>` follows the launcher's model-id rule, `<effort>` is lower-case letters, and each tier appears at most once (example: `Reviewer models: LOW and STANDARD: gpt-6-luna high; HIGH: gpt-6.2-sol medium`). The orchestrator uses the mapped value in launch commands and next-action text, still asks the owner once per ticket with the mapped value as its recommendation, and a missing line changes nothing. The feature maps a tier to one reviewer; it cannot express per-mode choices or a paired second review, and `project-block.md` and `docs/container-mode.md` say so. Governs CONTAINER DISPATCH step 1, `project-block.md` and `docs/container-mode.md`.
Amends or supersedes: none.

## D-16 (2026-11-27): manifests come from `acoder export manifest` (stage T4, from Q17)

Owner decision: "I accept all recommendations".

Effect: for a container-dispatched reviewer ticket every export manifest is produced by `acoder export manifest` and never written by hand. The rule is written in the EXECUTION BOUNDARY export paragraph, in BUILD LOOP step 4 and in CONTAINER DISPATCH step 2 (the orchestrator role has no section named EXPORTS). The launch-record step validates or regenerates the manifest with that command before recording its hash. `--dry-run` is run by the owner as the validation step. Deferred, not built: naming the missing or extra key in the field-set refusal of `launcher/lib/integrity.mjs`; it is recorded as a candidate accepted limit for stage C11.
Amends or supersedes: none.

## D-17 (2026-11-27): launch file template, exclusions by class, `same as <tag>`, dry-run reading (stage T4, from Q18 and brief statement 9)

Owner decision: "I accept all recommendations".

Effect: the launch file follows one fixed template. Exclusions are named by class with a count: (1) "builder material": every builder ticket, report, sheet and scratch folder of other tags; (2) "earlier reviewer attempts": every run record, run log, launch file and scratch folder of other or superseded reviewer tags; (3) any other path listed alone with a reason. The command still carries one `--exclude` per path, one flag per line with `\` continuations, so a copy cannot cut a path mid-way. A decision unchanged from the previous container ticket is offered as `same as <tag>`; only a change needs a full answer. The owner runs `--dry-run`; the orchestrator reads the pasted output only for the line `ACODER LAUNCH <tag> ...` and the printed limits, model and excluded, and does not re-read other fields. The decision record, hashes, exclusion coverage and run-record checks required before are unchanged. The role text and `docs/container-mode.md` say which paths an `--exclude` may not name: the ticket, the ledger (`orchestrator/tickets.json`), a manifest, an export, or anything containing or inside them (the launcher refuses these). The template is written in `docs/container-mode.md`.
Amends or supersedes: none.

## D-18 (2026-11-27): run record identification and completion for container runs (stage T4, from brief statement 4 and Q14)

Owner decision: "I accept all recommendations".

Effect: when the owner has told the orchestrator to watch for a container run, it does not ask for the launcher's last line. The authoritative record is `run-<tag>.json` in the ticket's stage folder whose `run_id` equals the one in `run-<tag>.started.json` and which carries the ticket hash the orchestrator recorded; a started tag cannot be launched again, so no other record can match. It asks for the last line only when identification fails (no record, a mismatch, or more than one candidate) and says which. The rule "never the newest-looking file" stays. For container runs the run record is the completion signal and the report marker is not required; a `budget` exit with a partial report is still taken through intake as incomplete. For container runs the stage-close listing is built from the run record (`run_id`, agent name, model, effort, provider, times); the reviewer's `run` object is optional and its absence is not a defect. This agrees with the manual-ticket marker rule of D-10.
Amends or supersedes: none; completes D-10 and D-11 for container runs.

## D-19 (2026-11-27): the run record names the budgets that took a default; format bumped to `/3` once (stage L1, from Q7)

Owner decision: "I accept all recommendations"

Effect: when a budget flag is omitted and the launcher applies its default, the run record lists the budget names that took a default (`minutes`, `calls`, `tokens`) in `limits.defaulted`; an empty list means every budget was given. The record format is bumped from `acoder-run-record/2` to `acoder-run-record/3`, once, in stage L1; stage L2 extends `/3` and bumps no further. The dry-run plan also shows which limits are defaults. Governs `launcher/lib/record.mjs`, `launcher/lib/cli.mjs`, `launcher/lib/config.mjs` and `docs/container-mode.md`. The keys and types that `run.json` and `egress.json` carry for limits do not change: `defaulted` travels beside `settings.limits`, never inside it.
Amends or supersedes: none.

## D-20 (2026-11-27): launcher defaults for the three budget flags (stage L1, from definition-of-done statement 3 (e))

Owner decision: "I accept all recommendations"

Effect: the launcher keeps `--budget-minutes`, `--budget-calls` and `--budget-tokens`, but a flag that is omitted takes a default of 30 minutes, 150 calls and 20,000,000 tokens (constants `DEFAULT_BUDGET_MINUTES`, `DEFAULT_BUDGET_CALLS` and `DEFAULT_BUDGET_TOKENS`, beside `DEFAULT_SCRATCH_MAX_BYTES` in `launcher/lib/args.mjs`), and the default is recorded (D-19). This is argument handling only: a flag that is given is validated exactly as before, and the sidecar, its counting and latching of limits, and the isolation checks are untouched. Agrees with D-14 (the orchestrator omits the flags when the PROJECT block has no `Container limits:` line).
Amends or supersedes: none.

## D-21 (2026-11-27): one line in `launcher/lib/run.mjs` and the test edits for stage L1 (stage L1, from the owner's Q1 and the orchestrator's Q2 and Q3)

Owner decision: "Q1 yes". Q2 and Q3 were settled by the orchestrator inside the brief.

Effect: `recordValuesOf` in `launcher/lib/run.mjs` gains one line, `defaulted: settings.defaulted` in the record's `limits` object; nothing else in `run.mjs` changes, and `run.json` and `egress.json` stay unchanged. Tests inside the brief's scope may change: `launcher/test/guard.test.mjs` (drops another required flag, keeping its intent), the budget cases of `launcher/test/args.test.mjs`, `launcher/test/helpers/record-values.mjs` (the fixture gains `defaulted`), and, only for the format string `acoder-run-record/3` and the `defaulted` field, any other record or run-record or container record test that fails on them. The tier stays STANDARD; a need beyond the one `run.mjs` line, or a STOP-AND-ASK item, stops the stage as blocked.
Amends or supersedes: none.

## D-22 (2026-11-27): the test-edit rule for stage L1 becomes a rule, not a list (stage L1, from the orchestrator's decision on the blocked ticket r8)

Owner decision: none needed. The orchestrator decided this inside the brief's scope ("launcher's report handling, payload and tests for the items above"); no owner gate moves.

Effect: the three budget flags are now optional (D-20) and the run record is `acoder-run-record/3` with `limits.defaulted` (D-19), which changes the preconditions of existing tests. Any existing test or test helper under `launcher/test/` that fails only because (a) the three budget flags are optional, or (b) the record format is `acoder-run-record/3` or the record's `limits` has the `defaulted` field, may be edited, minimally and for that reason only, keeping each test's intent (for example, dropping `--image` where a test dropped `--budget-calls` to provoke a refusal). Every such edit is listed in the stage report with file, line, the failing reason and the diff. Any other test edit, weakened assertion, deleted test or skip is not allowed: stop and report. Known case: `launcher/test/state.test.mjs`, the `spec13-lastline` test.
Amends or supersedes: widens the test list of D-21; D-21 otherwise stands.

## D-23 (2026-11-27): reviewer amendment: Claude Fable 5.2 reviews every ticket, one review, a fresh session (stage S6, from the owner's reviewer amendment)

Owner decision: "Claude Fable 5.2 effort high reviews every ticket; no paired second review; fresh session that reads no builder report, sheet or scratch folder; the reviewer is never the model that built the code; for item 5 the reviewer writes its own malformed-report cases before reading the builder's tests." The GPT-6 Luna session for acoder-S6-R-CODE-r10 produced no report and r10 was cancelled.

Effect: every review ticket of this release is one Claude Fable 5.2 effort high session, with no paired second review. The reviewer starts fresh and reads no builder report, plan sheet or scratch folder. The reviewer is never the model that built the code under review. For item 5 (statement 5, #28) the reviewer writes its own malformed-report cases before it reads the builder's tests. Governs the review tickets the orchestrator issues, not any file of the repository.
Amends or supersedes: the GPT-6 Luna and GPT-6.2 Sol reviewer plan and the paired second review for HIGH CODE, replaced as the PROJECT block's MODEL PLAN Reviewer section states (brief revision 3, item 1).

## D-24 (2026-11-27): statement 10 (#25, skill diet) is dropped from this release (stage S6, from brief revision 3, item 2)

Owner decision: "Brief revision 3, item 2: statement 10 (#25, skill diet) is DROPPED from this release."

Effect: definition-of-done statement 10 (#25, the skill diet) is no longer part of v0.2.2; no stage builds or reviews it. Governs the brief and the closure checklist only.
Amends or supersedes: statement 10 of the confirmed brief (revision 3 of the brief records the removal).

## D-25 (2026-11-27): statement 5 (#28) evidence adds a checker test against synthetic fixtures from the rejected kipes reports (stage S6, from brief revision 3, item 3)

Owner decision: "Brief revision 3, item 3: statement 5 (#28) evidence adds a test of the checker against synthetic fixtures derived from the rejected kipes reports r4, r10, r11, r12 and r40 (carrying no kipes paths, names or project content)."

Effect: the evidence for statement 5 (#28) includes a test of the report checker against synthetic fixtures derived from the five rejected reports named. The fixtures carry no path, name or project content of the project they came from. Governs the stage that builds statement 5 and its review.
Amends or supersedes: none.

## D-26 (2026-11-27): the same-vendor reviewer is an accepted limit named in the release notes (stage S6, from brief revision 3, item 4)

Owner decision: "Brief revision 3, item 4: at closure the same-vendor reviewer is recorded as an accepted limit in docs/accepted-limits.md and named in the v0.2.2 release notes (stage C11 writes both; here only the decision is recorded)."

Effect: stage C11 writes the accepted-limits entry and the release-notes sentence. This entry records the decision only; `docs/accepted-limits.md` and the release notes are not touched by the S6 fix ticket.
Amends or supersedes: none.

## D-27 (2026-11-27): the S6 FIX round repairs all ten findings F1 to F10 (stage S6, from the review acoder-S6-R-CODE-r11)

Owner decision: "ok" (to the orchestrator's recommendation to fix all ten findings).

Effect: the FIX ticket acoder-S6-B-FIX-r12 repairs findings F1 to F10 of the review acoder-S6-R-CODE-r11: F1 to F8 are protocol-text changes in the role texts, `project-block.md` and `docs/container-mode.md` (only the sentences that must agree), F9 and F10 are two added tests in `scripts/validate.test.mjs`. `scripts/validate.mjs`, the launcher and the package files are not changed.
Amends or supersedes: none.

## D-28 (2026-11-27): a container reviewer without a host session record continues; a manual session without one still stops (stage S6, from finding F1)

Owner decision: "ok" (to the orchestrator's recommendation on F1).

Effect: a manual session whose client has no session record still stops and reports (statement 13 unchanged). A container-dispatched reviewer has no host session record and does not stop: it writes null for `run.model`, `run.effort` and `run.session_id`, says so in its report, and continues; the orchestrator compares the run record's model and effort with the ticket's planned line (CONTAINER DISPATCH step 6). The orchestrator header line says what the owner does next when a manual session stops for a missing record: the owner confirms the model and effort in chat and the session continues, or issues a new ticket. Governs the three role texts.
Amends or supersedes: completes D-9 and D-11.

## D-29 (2026-11-27): the value `none` of `Container limits:` and `Reviewer models:` is the same as no line (stage S6, from finding F8)

Owner decision: "ok" (to the orchestrator's recommendation to choose the shorter fix on F8).

Effect: a `Container limits:` or `Reviewer models:` line whose value is `none` means the same as leaving the line out. The grammar is defined where it is stated: orchestrator role CONTAINER DISPATCH step 1, and `docs/container-mode.md` if it states the grammar. Governs `skills/acoder-orchestrator/references/role.md`, `project-block.md` and `docs/container-mode.md`.
Amends or supersedes: completes D-14 and D-15.

## D-30 (2026-11-27): the report checker's cross-field rules R1 to R7 and `mode_mismatch` (stage L2, from Q10 and the amendments A1, A2, A5, A9)

Owner decision: "I accept all recommendations" (S0 sheet, Q10); "Accept recommendations" (2026-11-27, amendments r2).

Effect: the report checker applies these cross-field rules, each reported by name: `finding_ref_missing` (R1: every reference `F-?[0-9]+`, found by splitting each string value outside the top-level `findings` on characters other than `[A-Za-z0-9_-]`, names an existing `findings[].id`); `E1_met_without_corpora` (R2); `E4_not_required`, `E4_met_without_commands` and `E4_not_met_with_commands` (R3); `audit_ready_with_reproduced_defect` (R4, narrowed to AUDIT); `finding_status_not_open` (R5: CODE, AUDIT and SPEC); `suspected_outside_audit_spec` (R6, see D-36); `digest_verdict` (R7); `mode_mismatch` and `mode_unknown` (the mode is taken from the tag `<...>-R-<MODE>-r<N>`); `E2_met_without_mutants` (E2 `met` needs `mutations` or `builder_mutants` non-empty); `E3_met_reproduction_null`; `E6_met_without_scripts`, `E6_met_reproduction_null` and `E6_not_required_with_reproduced_defect`. No CODE-mode "blocking" rule is added, and the two unplanned rules (an all-null validator object, the corpus line count) stay out. Governs `launcher/container/report-check.mjs` and its tests.
Amends or supersedes: none.

## D-31 (2026-11-27): null and SHA policy of reviewer reports (stage L2, from Q11 and amendment A4)

Owner decision: "I accept all recommendations" (S0 sheet, Q11); "Accept recommendations" (2026-11-27, amendments r2, A4).

Effect: the reviewer role's sentence "use [] for unused arrays and null for unused scalar fields" is replaced: [] for unused arrays; null only in the three `validator` fields when no validator is named, the `run` fields that could not be read, and a finding's `line`, `reproduction`, `reproduction_output`, `base_commit_result`, `proposed_test` and `proposed_fix`; every other field carries a value. `reviewed_commit` is always the 40 or 64 character commit the ticket names, and `reviewed_exports` is [] for a ticket without an export. The checker's null table is exactly this list; it checks the form of `reviewed_commit` and `reviewed_exports[].sha` (rule `sha_form`) and never compares them with the ticket. Governs `skills/acoder-reviewer/references/role.md` and the checker.
Amends or supersedes: none.

## D-32 (2026-11-27): the seeded JSON report, an untouched seed is a missing report, and the distinct condition `report_session_mismatch` (stage L2, from Q12 and amendments A7, A8)

Owner decision: "I accept all recommendations" (S0 sheet, Q12); "Accept recommendations" (2026-11-27, amendments r2, A7).

Effect: the launcher creates `report-<tag>.json` holding exactly `{"session":"<tag>","status":"incomplete"}` and a newline; `report-<tag>.md` stays empty. No record field is added: the cleanup of both the not-started attempt and the started run removes a JSON report whose bytes equal the seed (as it removes an empty file), so an untouched seed is recorded as `exists: false` and gives `report_missing`. A report that parses but whose `session` is absent, not a string or not the tag gives the new condition `report_session_mismatch`, after `report_invalid` in the precedence; both end the run as `error`, the identity check stays strict, there is no repair step, and the record names no key. The record format stays `acoder-run-record/3`. Governs `launcher/lib/run.mjs`, `launcher/lib/state.mjs`, `launcher/lib/record.mjs` and `docs/container-mode.md`.
Amends or supersedes: extends D-19 (a new condition value inside `/3`, no bump).

## D-33 (2026-11-27): the checker is `launcher/container/report-check.mjs` (stage L2, from Q13 and amendments A13, A14)

Owner decision: "I accept all recommendations" (S0 sheet, Q13).

Effect: the checker is `launcher/container/report-check.mjs`, shipped in the agent payload and run inside the container as `node /acoder/container/report-check.mjs --report <file>` (tag from `ACODER_TAG`, or `--tag`); it reads the report template from the reviewer role text (`--role`, else `/acoder/skill/references/role.md`, else the repository's reviewer role). Exit codes 0 (no problem), 1 (a problem), 2 (usage error). It is not an `acoder` subcommand and can be named as the PROJECT block's `Report validator:`. The reviewer template names the values of E1 to E6. Governs the checker, `launcher/lib/run.mjs` (`AGENT_PROGRAMS`), the reviewer role and `project-block.md`.
Amends or supersedes: none.

## D-34 (2026-11-27): the report's `run` object in container runs is optional (stage L2, from Q14 and amendment A3)

Owner decision: "I accept all recommendations" (S0 sheet, Q14).

Effect: the orchestrator reads the container values (`run_id`, agent, provider, times) from `run-<tag>.json`; the report's `run` object is optional in container mode and its absence is not a defect. The checker never fails on `run`: it prints `warning: run_missing: run` or `warning: run_missing: run.<field>` on standard error, with the exit code unchanged. The launcher writes no `run` into the seed. Governs the checker and agrees with D-18.
Amends or supersedes: none.

## D-35 (2026-11-27): the checker only verifies; no `--fill` in v0.2.2 (stage L2, from amendment A10)

Owner decision: "Accept recommendations" (2026-11-27, amendments r2, A10).

Effect: the checker verifies the derivable `evidence_minimums` labels and never writes the report; statement 5's "verifies or fills" is met by "verifies". The reviewer's command is `node /acoder/container/report-check.mjs --report <path>`. Governs the checker and the reviewer role.
Amends or supersedes: none.

## D-36 (2026-11-27): rule R6 says only what the role text supports, and applies to CODE (stage L2, from amendment A11 and the approved plan sheet)

Owner decision: "Accept recommendations" (2026-11-27, amendments r2, A11); "approve the sheet" (2026-11-27, Q2: R6 is CODE only).

Effect: in CODE no finding has `confidence: "suspected"` (rule `suspected_outside_audit_spec`). CONFIRM_FIX is not checked, because its findings are carried over from the earlier review and the report does not mark which; no DIGEST clause on finding types is built. A CODE document defect typed `defect` with `source_supported` is not rejected. Governs the checker.
Amends or supersedes: narrows R6 of the L2 spec.

## D-37 (2026-11-27): the hygiene rule G3 exempts exactly the report checker's three paths (stage L2, from the orchestrator's decision on the blocked ticket r17)

Owner decision: none needed. The orchestrator decided this inside the brief's scope; no owner approval gate, sidecar, isolation check or credential path moves, and the owner's Q13 name for the checker stays.

Effect: the hygiene test S2-AC21 (rule G3: no tracked launcher path may look like a mailbox artifact) rejects any path component that starts with `report-`, and the owner's name for the checker (D-33) contains that prefix. The test gets an explicit allow list, applied before the G3 pattern, of exactly `launcher/container/report-check.mjs`, `launcher/test/report-check.test.mjs` and the files under `launcher/test/fixtures/report-check/`. The pattern, every other name it rejects and the import rule stay unchanged, and the same test asserts that paths such as `launcher/lib/report-x.mjs` and `launcher/test/report-<tag>.json` are still rejected. Governs `launcher/test/image.test.mjs` only.
Amends or supersedes: none.

## D-38 (2026-11-28): the G3 exemption of the checker's fixtures names each fixture file (stage L2, from finding F-4 of the review r19)

Owner decision: "Fix all seven" (2026-11-28, findings F-1 to F-7 of the review r19).

Effect: the allow list of the hygiene test S2-AC21 (rule G3) holds exactly `launcher/container/report-check.mjs`, `launcher/test/report-check.test.mjs` and the six fixture files `r4.json`, `r10.json`, `r11.json`, `r12.json`, `r40.json` and `valid-CODE.json` under `launcher/test/fixtures/report-check/`, each by its full name; the folder itself is no longer a prefix that exempts what lies in it. Any other path under that folder, also one not named like a mailbox artifact, is rejected by G3 until its name is added to the list in the same commit that adds the file. The pattern, every other name it rejects and the import rule stay unchanged. Governs `launcher/test/image.test.mjs` only.
Amends or supersedes: amends D-37 (its "the files under `launcher/test/fixtures/report-check/`" becomes the six files named here); D-37 otherwise stands.

## D-39 (2026-11-28): the report checker's finding-reference scan skips the top-level `run` (stage S12, from finding F4 of the review r22)

Owner decision: "fix as recommended" (2026-11-28, findings F1 to F6 and F8 of the review r22).

Effect: the R1 scan (A5) skips the top-level `run` key as it skips `findings`. Amendment A3 and D-34 make `run` warning-only, so a host string in it (a model name or a session id of the form `F9`) must not fail a report, and an invalid `run` no longer prints both a warning and a blocking problem. A reference-shaped token anywhere else outside `findings` is still `finding_ref_missing`. Governs `launcher/container/report-check.mjs`.
Amends or supersedes: narrows A5 (every string value outside `findings`) to every string value outside `findings` and `run`; D-34 otherwise stands.

## D-40 (2026-11-29): objective brief revision 1 for v0.3.0

Quoted from the owner-confirmed PROJECT brief for release v0.3.0 (the Repository, Branch, Mailbox and Handoff lines and the sections after Measurement are omitted). This entry does not replace D-1 or D-4, which stay in force for v0.2.1 and v0.2.2.

> Objective: Prepare release v0.3.0 of acoder. The theme is the owner's time: a session tells the owner
> when it needs them, the orchestrator can start a builder or reviewer itself, a budget is checked
> before dispatch and never interrupts work, and a review blocked by a provider's filter is recovered
> without the owner. Scope is the GitHub milestone v0.3.0: issues #44, #45, #46, #38, #39, #43, #41,
> and #24 (item 3 only). Read each issue and its comments on GitHub (gh issue view &lt;n&gt; --comments)
> for the full text; the comments on #38 and #39 add requirements.
>
> Brief: COMPLETE
>
> Open-ended: NO
>
> Deliverable: code changes
>
> Definition of done:
>
> 1. #44: `scripts/validate.mjs` accepts the verdicts the reviewer template allows, per mode, and
> agrees with `launcher/container/report-check.mjs` for every mode. The stub agent's default
> status is checked against the allowed status values and corrected if it is not one. Evidence:
> one test per mode for allowed and refused verdicts, `npm run check`.
> 2. #45: the docs have a "Releasing" section (the ruleset on main, pull request, squash-merge, tree
> comparison, annotated tag on the squash commit, `gh release create --verify-tag`); the
> orchestrator's final hand-off text lists the same steps; the v0.2.2 Review paragraph in
> docs/release-notes.md and accepted limit L-11 say that review r22 was done by GPT-6.2 Sol and
> that its session was not verified. Evidence: the changed text, `npm run check`, reviewer reading.
> 3. #46: the `l2-report-check` and `dod5` container tests pass with the host under a synthetic load
> of 60, or the part that cannot be made independent of load is reported separately from a real
> failure. Accepted limit L-13 is removed or narrowed. The change is in the tests and their
> helpers; if it would reach the sidecar's request handling or the isolation checks, STOP and
> ask. Evidence: `npm run check:container` 129 of 129 under load and without it.
> 4. #38: a session sends a Pushover message when it needs the owner, by the `Notify:` line of the
> PROJECT block with per-role overrides; no line means no notification. The message is
> `<project> | <role> | <ticket tag> | <the one action needed>` and carries no report content,
> finding text, path or code. Every message has the same priority; the tier does not change it.
> The token and user key come from environment variables on the host, are stored nowhere and are
> printed by no role; a missing variable is reported once and never blocks work. The dispatch
> message carries the line that names the session after its tag. Evidence: tests against a stub
> endpoint (message shape, no secret in any output or file, missing variables), one live message sent by
> the builder and confirmed by the owner, project-block.md
> text, reviewer reading.
> 5. #39, first phase: with `Dispatch: ask` the orchestrator asks once per ticket and, on a yes,
> starts the role as a separate process with `claude` or `codex`; with `Dispatch: manual` or no
> line nothing changes. The process gets the role text and the ticket pointer and nothing else.
> Before any code, the builder records for each tool, from that tool's own documentation and a
> run on this Mac: how model and effort are set, how the model gate reads them back, how the
> role text is loaded, and what the tool's sandbox and permission settings enforce for a
> reviewer (read-only checkout, mailbox folders it may not read, network). That record goes to
> the owner for a decision before the BUILD ticket is written. The run table records the exact
> command, the tool version, and the model, effort and session id. A process that exits without
> the end marker leaves the ticket blocked with the exit code, and the owner is told. No standing
> approval in this release. Evidence: tests with a stub tool that records its input, the
> per-tool record, a test or a plain statement for "a reviewer process cannot write the
> repository", reviewer reading.
> 6. #43: no role text and no ticket template names a time limit; no budget ends a session once its
> ticket is dispatched; the ticket header carries an `Estimate:` line; with a `Budget:` line in
> the PROJECT block the orchestrator compares the estimate with what is left before each dispatch
> and asks the owner when it does not fit or the remainder is unknown; without the line dispatch
> is unchanged. A session far past its estimate causes a notification (item 4) and is not ended.
> Fix-round caps are unchanged. Excluded: the container's `--budget-minutes` and the call and
> token caps in the sidecar (on hold with the container work). Evidence: role and template text,
> contract checks, `npm run check`, reviewer reading.
> 7. #41: when a review is blocked by a provider's filter, the orchestrator detects it in the
> step-down order of the issue, issues one superseding fallback ticket without asking, lists the
> removed checks, issues one small follow-up ticket per removed area to the `Follow-up reviewer:`
> model (in this run: the owner names it when it comes up), and applies the closure rules of the issue (LOW and STANDARD count with the gap
> recorded; a HIGH ticket that touches the sidecar, the isolation checks or the credential path
> needs every removed check covered or the owner's acceptance). One fallback per review; two
> blocks in a row stop and ask. Evidence: role text, a contract check for the fixed fallback
> block, a test of detection against recorded refusal output where item 5 provides it, reviewer
> reading.
> 8. #24, item 3 only: at a stage close the orchestrator records a usage reading (the owner-pasted
> output of the tool's usage command, or the figures a dispatched process reported). Identifiers
> and counts only, no conversation text. This is the reading item 6 uses for "what is left".
> Excluded: OpenCode and OpenRouter tooling. Evidence: format text, a test, reviewer reading.
> 9. docs/release-notes.md gets a v0.3.0 section; docs/decisions.md records this brief and each
> decision; docs/accepted-limits.md records any accepted limit; the launcher reports version
> 0.3.0. `npm run check` passes. `npm run check:container` passes on this Mac with both image
> variables set, or the report states which test could not run and why.
> 10. A final hand-off lists the commit to tag, the files changed and the owner steps, in the order
> item 2 writes down. Nothing is pushed, merged or tagged by any role.
>
> Order: items 1 and 2 first (small). Then 3. Then 4, 5, 6, 7 in that order, because 6 and 7 use 4
> and 5. Then 8.
>
> Scope and exclusions: the three skills and their references, project-block.md, README, docs,
> scripts, the launcher's tests, and new code for notification and dispatch. Excluded: every
> container feature (#30 to #34), new agent adapters inside the container, sidecar request handling,
> the isolation checks, endpoint or TLS changes, provider validation, dependency upgrades, standing
> approval for dispatch (phase 2 of #39), the skill diet (#25, moved to v0.3.1), Discord or any notifier other than Pushover, and unrelated
> cleanup. If an item cannot be done without touching an excluded area, STOP and ask.
>
> Autonomy: fix review findings that are CRITICAL or HIGH and in scope without asking. Ask me about
> the rest; about any wording that moves an owner approval gate or the write boundary; about
> anything that touches the sidecar, the isolation checks or the credential path; about the
> permission and sandbox flags a dispatched process is started with; and about how the Pushover
> token and user key are read.
>
> Risk tier: item 5 (#39) is HIGH. Item 4 (#38) is HIGH for the code that reads the secrets and sends,
> STANDARD for the rest. Items 1 and 2 are LOW. The other items are STANDARD; the orchestrator
> confirms each stage's tier at PREPARE. Raise a stage to HIGH if it reaches the sidecar, the
> isolation checks, the credential path, or the flags a dispatched process is started with.
>
> Measurement: none

## D-41 (2026-11-29): intake answers for v0.3.0

Owner answers at intake: the release branch is `feat/v0.3.0-owner-time`, created from `main` at `d5b0dae`. The failure priorities are ranked: (1) the Pushover token or user key reaches any output, file or message; (2) a dispatched process gets more than the role text and the ticket pointer, or a reviewer process can write the repository or read excluded mailbox folders; (3) wording that moves an owner approval gate or the write boundary, or a budget that ends a running session; (4) a check (validator, contract check, fallback detection) that accepts or refuses the wrong input; (5) documentation and release text that drift from the code. Item 4 (#38) is one HIGH stage. The whole-run PREPARE runs on Claude Opus 5.5 at effort high and does not count on the HIGH BUILD counter. The stages are S1 to S8 of the plan sheet, with one REVIEWER/SPEC review of items 4 to 8 before S3.
Amends or supersedes: none.

## D-42 (2026-11-29): plan and tiers for v0.3.0

Owner decision: the stage plan and tiers are approved: S1 LOW, S2 STANDARD, S3 HIGH, S4 HIGH, S5 to S8 STANDARD. S8 is raised from LOW to STANDARD because it changes the launcher version constants in `launcher/lib`. The questions of S2 to S7 are decided in later rounds, before the SPEC review.
Amends or supersedes: none.

## D-43 (2026-11-29): the owner's answers to the S1 plan (stage S1, from Q1.1 to Q1.4)

- Q1.1: the release procedure goes in `docs/ci.md` as a `## Releasing` section, with a link from the README.
- Q1.2: C1.8 is included: one status list per role in `scripts/validate.mjs` (builder `ready` and `blocked`; reviewer `complete`, `incomplete` and `blocked`).
- Q1.3: D-13 holds: no mutant file for `scripts/validate.mjs`; the report shows by hand that each new case fails when its anchor is removed.
- Q1.4: one read-only `gh api repos/ctkolb/acoder/rulesets` call is allowed to check the ruleset facts.
- AF-1 is included: `README.md` and the "What is checked" paragraph of `docs/ci.md` name `launcher/container/report-check.mjs` as the shipped reviewer report checker.
- AF-3 is deferred: `scripts/validate.mjs` accepts only 40-character commits and `launcher/container/report-check.mjs` accepts 40 or 64. It is recorded as accepted limit L-14, and `scripts/validate.mjs` is not changed for it.

Amends or supersedes: none.

## D-44 (2026-11-29): the v0.2.2 review sentence and L-11 are corrected (stage S1, from #45)

Owner decision: the v0.2.2 Review paragraph of `docs/release-notes.md` and accepted limit L-11 said that Claude Fable 5.2 did every review. The whole-release review r22 was done by GPT-6.2 Sol, and its session had no host session record, so its model, effort and freshness are not verified.

Effect: both texts now say so, and the L-11 heading is changed to match (it became longer; no link points at its anchor). D-23 and D-26 are not edited; they recorded the plan, and this entry records what happened.
Amends or supersedes: corrects the statement in D-23 and D-26 that no other model reviewed, for review r22 only.

## D-45 (2026-11-29): the dispositions of review r3 of S1, and the ruleset check (stage S1, fix round 1)

Owner decision (2026-11-29): fix each of the nine findings F1 to F9 of the S1 code review, all LOW. For F9 the owner chose option (a): the orchestrator role text does not state this repository's ruleset as a fact; it says "the project's release steps (for acoder: docs/ci.md, Releasing)" and the ruleset sentence is dropped, while the steps stay in the hand-off.

Effect: F1: a reviewer report's mode must equal the mode of its tag. F2: AUDIT with READY and a reproduced defect is refused, as the report checker refuses it. F3: the role letter of the tag must equal the ledger role. F4 and F5: tests close two gaps that mutants showed (the end of the tag pattern, and the commands of the release steps). F6 and F7: D-44 and D-41 are corrected. F8: R5 begins with `git fetch origin main` and quotes the tree arguments. F9: as above.

Ruleset check: one read-only call of the GitHub API for the ruleset of `main` returned an active ruleset on the default branch with no bypass actors and four rules: `deletion`, `non_fast_forward`, `pull_request` (merge methods `squash` and `rebase`, no required approving review, review threads must be resolved) and `required_status_checks` (the context `Repository checks`, with the strict policy that the branch is up to date). This agrees with #45, and the "Releasing" paragraph of `docs/ci.md` now says so.
Amends or supersedes: D-43 (Q1.4): the ruleset facts are now confirmed.

## D-46 (2026-11-29): finding F10 of the confirmation review r5 is fixed in fix round 2 (stage S1)

Owner decision (2026-11-29): fix F10 (LOW) in fix round 2, the last allowed for a LOW stage, and waive a second confirmation review for this one-line fix; the orchestrator confirms it mechanically with the reviewer's reproduction, the surviving mutant r5-m8 and `npm run check`.

Effect: the tag-role check of `scripts/validate.mjs` (F3, D-45) reads the role letter of the tag's last `<B|R>-<MODE>-r<N>` group, as the review-mode pattern reads the last group, and no longer the first group. A tag such as `a-B-X-r1-R-CODE-r9` is a reviewer tag and `a-R-X-r1-B-BUILD-r9` a builder tag. Three tests pin the cases.
Amends or supersedes: refines the F3 rule of D-45.

## D-47 (2026-11-29): container tests under host load (stage S2, from #46)

Owner decisions (2026-11-29), Q2.1 to Q2.3:

- Q2.1: a time bound that the launcher's contract states and that is missed while the host load is 20 or more is reported as a node:test `todo` with the diagnostic `LOAD_SENSITIVE <test> measured=<x> bound=<y> load=<z>`, and not as a failure (option (i)). The bound itself is never widened.
- Q2.2: the builder may remove line 91 of `launcher/test/l2-report-check.container.test.mjs` (the assertion that the cleanup field of the record is complete and empty), only if the failure is reproduced at the base commit and that line is shown to be its cause.
- Q2.3: the load threshold is 20, the PROJECT block's own bound. "Above 20" and "20 or more" in the plan sheet mean the same test, `load >= 20`, and the code and this entry write `>= 20`.

Effect: `launcher/test/helpers/synthetic-load.mjs` holds the synthetic load (60 busy threads) and the classification; `docs/ci.md` says how to run the gate under load. The tests' own cleanup waits for the event, their own timeouts scale by load, `l2-report-check` no longer asserts the cleanup field at line 91 (reproduced: the record said incomplete with the staging directory named, which the same test accepts through S4-AC18), and the contract bounds of `dod5-disk`, `dod5-wall` and `dod5-release-deadline` report a load-sensitive miss as a `todo`. Accepted limit L-13 is narrowed to `dod5-launcher-killed` (its cleanup is the launcher's own, outside the tests) and names two tests outside this stage that failed once each under load.
Amends or supersedes: none.

## D-48 (2026-11-29): dod5-launcher-killed is accepted as a limit in v0.3.0 (stage S2, from the stop of #46)

Owner decision (2026-11-29), Q2.4: of the three options for the one container test that still failed under heavy load, the owner chose option (2). `dod5-launcher-killed` is accepted as a limit in v0.3.0 and the launcher is not changed. Option (1), a longer staging retry in `launcher/lib/run.mjs`, and option (3), no crashed record when staging remains, were declined for this release.

Effect: DoD 3 is met by narrowing accepted limit L-13 to this test and to the two tests outside the stage that failed once each under load (`dod3-network`, `r5-readback`), as C2.5 allows. The sentence of L-13 that said the owner did not authorize the change now says that the owner accepted the limit (D-48) and that a later release can lengthen the staging retry or let the command be rerun after a kept staging directory.
Amends or supersedes: refines L-13 as narrowed in D-47.

## D-49 (2026-11-29): the dispositions of review r9 of S2 (stage S2, fix round 1)

Owner decision (2026-11-29): fix F1 to F5 and F7 of review r9, all LOW, in this one fix round (builder session). For F6 the owner chose option (a): in `dod5-release-deadline` only the side that host load can cause may become a `todo`, the release written late (`deadline - release.t - 4000 >= -200`); the other side (`deadline - release.t - 4000 <= 200`) is a plain assertion that fails at any load, as `dod5-wall` does. Both bounds stay 200 ms and neither is widened. Confirmation is mechanical: the orchestrator reruns the reviewer's reproductions for F1, F2 and F5, the reviewer's mutant file, `npm run check` and the quiet container gate; there is no confirmation review.

Effect: F1: `assertBound` fails a missed bound whose measurement is not a finite number (a NaN) at any load, and no longer reports it as a `todo`. F2: the synthetic load program compares real paths, so it starts when its path contains a symbolic link. F3: the tests of the helper kill the five mutants of the review that survived (the default load at the check, the program defaults, `stop()` ending the workers, the crash handler, a `todo` whose body passes). F4: the comment on the cleanup deadline and L-13 say that 200 s is the backstop of the cleanup alone and that a test's own limit covers body and cleanup together. F5: when the body of a container test failed and its cleanup fails too, the thrown error names both and carries the body's error as its `cause`. F6: as decided above. F7: the L-13 heading names more than one test; L-13 and this entry say that the tests' own timeouts are four times as long at a load of 20 or more in the eight files that call `loadScaled` (`l2-report-check` and seven `dod5` files) and that the others keep their fixed limits (the sentence of D-47 is a record and is not edited); `docs/ci.md` says the same and that a `todo` adds one test to node's count.
Amends or supersedes: refines D-47 (Q2.1) for dod5-release-deadline only.

## D-50 (2026-11-29): the owner's answers to the plan of v0.3.0 for stages S3 to S7 (rounds 1 to 5)

Decision: the owner decided, on the sheet of the whole-run plan (S1, acoder-S1-B-PREPARE-r1):

- Q3.1: the Pushover token and user key are read from the host environment variables `ACODER_PUSHOVER_TOKEN` and `ACODER_PUSHOVER_USER`, only at send time, after the grammar, event and argument checks. Q3.2: three identical copies of the helper, one per skill, with a byte-identity test. Q3.3: the release documents a codex `shell_environment_policy` step that lets the two variables through; the record of S4 checks it; no accepted limit unless the record shows it fails. Q3.4: the session is named `<project> <role> <stage> r<N>` (N is the run-wide tag counter); the tag stays the identity on cards and in pointer lines. Q3.5: the action of the message comes from a closed table of ids.
- C.1 to C.5 of the sheet (wording that moves a gate or the write boundary): accepted. A yes to a dispatch covers one ticket; "yes to all" is declined. The helper is the one stated exception to "no remote operations" for the builder and the reviewer.
- Q4.3: a dispatched process gets the orchestrator's environment; amended by D-51 (F1). Q4.4: the model gate rule for `Dispatch: process` is accepted. Q4.5: the working directory is the repository for a builder and the ticket's scratch folder for a reviewer. Q4.1 and Q4.2 wait for the record of S4.
- Q5.1: `calls_limit` is renamed `calls_estimate`. Q5.2: `examples/` is in scope of S5. Q5.3: the Budget grammar of C5.3, the remainder is unknown until readings exist. Q5.4: the no-progress stop is kept (D-7). Q5.5: "far past" is twice the estimate.
- Q6.1: `Reviewer mode:` is excluded. Q6.2: follow-ups run one at a time. Q6.3: a block does not count against a model. Q6.4: the exact phrase `blocked by provider filter`, otherwise the orchestrator asks. C.6: the fallback ticket is issued without asking.
- Q7.2: one usage file per stage. Q7.3: a plan percentage counts as a count. B.5: the format of C7.2. C.7: the budget question adds a gate and moves none.

Amends or supersedes: none (extends D-40 to D-49).

## D-51 (2026-11-29): the dispositions of review r11 (SPEC of items 4 to 8, verdict NOT_READY, 26 findings)

Decision: the owner accepted the proposed correction of every finding F1 to F26 of review acoder-S3-R-SPEC-r11 (reviewer Claude Fable 5.2, effort medium) as written in its proposed corrections, and decided not to repeat the SPEC review: each stage gets its own code review. Each correction is applied by the stage that builds the contract it names: S3 builds F13 to F17, F25 and the S3 part of F7 and F26; S4 builds F1, F2, F9 to F12, F23, F24; S5 builds F6, F8, F18; F3 and F19 and F20 are built by S5 and S7 together; S6 builds F4, F5, F21, F22. F1 (HIGH) amends Q4.3 of D-50: the helper that starts a process removes `ACODER_PUSHOVER_TOKEN` and `ACODER_PUSHOVER_USER` from the environment it passes; a dispatched process never sends; the orchestrator sends that role's events under that role's setting when the process ends; DoD 5 reads "the role text, the ticket pointer, and the orchestrator's environment without the two notification variables".

Amends or supersedes: amends Q4.3 of D-50 and the wording of DoD 5 of D-40.

## D-52 (2026-11-29): the owner's approval of the plan sheet of S3 (acoder-S3-B-BUILD-r12), wording and answers

Decision: the owner approved the sheet as written, in these parts. (1) The wording of T1 to T6 of the sheet, which moves the network boundary: the builder's, the reviewer's and the orchestrator's sentence each gain the notify helper as the one stated exception, the reviewer's container mode gains "do not run the notify helper in this mode", the README gains one sentence, and the sentence of BOOTSTRAP about a Git remote is unchanged. (2) T7 to T12: the dispatch naming line, the `Notify:` line of the ticket header, the NOTIFY section of each role text, and the link line of each SKILL.md. (3) Q1 to Q7: the header block is line 1 up to the first empty line; the project of the orchestrator's messages is the name of the folder that holds the saved configuration file, and with no saved file the orchestrator does not send and says so once; spaces are the character U+0020 only; the session name is `<project> <ROLE> <stage> r<N>` with no codex form (a codex session is named by hand); the fixed phrases of Q5; the stop-to-id table of Q6; an unreadable ticket or configuration file is a usage error (exit 2) and sends nothing. The owner noted the departures of the sheet: the codex documentation says Codex does not remove variable names by default (opposite of the assumption of A3.1; the text of the codex step is general and the record of S4 checks it); the codex CLI has no documented command to name a session; the identity test of the three copies lives in `scripts/role-text.test.mjs`; no mutant file is tracked in the repository.

Amends or supersedes: none (extends D-50).

## D-53 (2026-11-29): the detail of the Pushover message, and the approved phrase table

Decision: the owner chose option (b) after seeing the live message of acoder-S3-B-BUILD-r13. The message keeps a closed set of fixed phrases and gains a detail from fixed fields only (a small number, a stage name, a mode); no role writes any word of it. The DETAIL COMES FIRST, followed by the other three fields. The form becomes `<detail> | <project> | <ROLE> | <tag>` (before: `<project> | <ROLE> | <tag> | <action>`). Examples the owner saw: `decision needed: 5 questions`, `blocked: model gate`, `report ready: 3 findings`, `triage: 12 items`, `stage closed: S3`. The exact phrase table, the shape of the detail of each id and the limits of each number are for the plan sheet of the FIX and the owner's approval. Content of free text stays excluded (option (c) was declined): the message carries no report content, finding text, path or code, and the priority stays the same for every message.

The phrase table approved at the checkpoint of acoder-S3-B-BUILD-r14, with the changes C1 to C4 of acoder-S3-B-BUILD-r15 applied. Message: `<detail> | <project> | <ROLE> | <tag>` (A12.1), priority `0`, no other field. `<detail>` comes only from this table.

| # | id | exact detail (`N` is the count) | count: noun (singular / plural) | stage | causes | roles | class |
|---|---|---|---|---|---|---|---|
| 1 | decision | `decision needed: N item` / `decision needed: N items` | required: item / items | no | — | ORCHESTRATOR | needs-owner |
| 2 | answer | `answer needed: N question` / `answer needed: N questions` | required: question / questions | no | — | ORCHESTRATOR | needs-owner |
| 3 | dispatch | `dispatch a ticket` | refused | no | — | ORCHESTRATOR | needs-owner |
| 4 | stage-closed | `stage closed` | refused | no | — | ORCHESTRATOR | needs-owner |
| 5 | run-complete | `run complete` | refused | no | — | ORCHESTRATOR | needs-owner |
| 6 | process-ended | `process ended without report` | refused | no | — | ORCHESTRATOR | needs-owner |
| 7 | model-gate | `blocked: model gate` | refused | no | — | BUILDER, REVIEWER | needs-owner |
| 8 | blocked | `blocked: <cause phrase>` | refused | no | required, list below | BUILDER, REVIEWER | needs-owner |
| 9 | sheet | `plan sheet ready: N question` / `plan sheet ready: N questions` | required: question / questions | no | — | BUILDER, REVIEWER | needs-owner |
| 10 | no-progress | `blocked: no progress` | refused | no | — | BUILDER, REVIEWER | needs-owner |
| 11 | past-estimate | `past estimate` | refused | no | — | BUILDER, REVIEWER | needs-owner |
| 12 | report-ready | REVIEWER: `report ready: N finding` / `report ready: N findings`; BUILDER: `report ready` | REVIEWER required: finding / findings; BUILDER refused (Q4) | no | — | BUILDER, REVIEWER | done |

Causes of `blocked` (closed list, `--cause <id>`; the phrase is the table's, never the id's text):

| cause id | phrase | stop it names |
|---|---|---|
| question | `question` | STOP-AND-ASK: a question the owner must answer |
| stop-rule | `stop condition` | a STOP condition the ticket names |
| scope | `scope expansion` | an in-scope fix needs a change outside the allowed files |
| other | `other` | any other blocked or incomplete report |

`model-gate`, `sheet` and `no-progress` keep their own ids (A4 lists twelve ids; no id is added or removed). Their phrases join the `blocked:` family where the stop is a block, so the owner's example `blocked: model gate` is the phrase of `model-gate`, not a cause.

Rules:

- R1 Flags: `--count <N>` and `--cause <id>`, each at most once, parsed in step 1 with the other flags (A12.4), before the grammar and before any environment read. The order of checks of A2 is unchanged.
- R2 Count: the value matches `^(0|[1-9][0-9]*)$` (digits only: no sign, point, exponent, space or empty value; no leading zero except `0`) and then a separate range check `<= 999`. Accepted: 0, 1, 999. Refused: 1000, -1, 01, 1.5, 1e1, empty, `+1`, a leading space.
- R3 Plural: the singular noun when N is 1, the plural for every other N (0 included: `0 findings`).
- R4 Usage error (exit 2, the usage line, nothing sent, no environment read): a count on an id or (id, role) that refuses one; a missing count where the row requires one; a cause on any id but `blocked`; `blocked` without a cause; a cause not in the list; a count failing R2; a message over 200 characters (Q3).
- R5: removed (C1).
- R6 The usage line gains the two flags: `usage: notify.mjs --role ORCHESTRATOR|BUILDER|REVIEWER --action <id> [--count <N>] [--cause <id>] (--ticket <path> | --config <path>)`.
- R7 The table is exported (`ACTIONS` gains `count` per role; a new export `CAUSES`), so the role-text test reads it.
- R8 Length: the helper asserts `message.length <= 200` before the send (R4).

Examples: `decision needed: 12 items | acoder | ORCHESTRATOR | -`, `report ready: 3 findings | acoder | REVIEWER | acoder-S3-R-CODE-r15`, `blocked: model gate | acoder | BUILDER | acoder-S3-B-FIX-r16`.

The owner's changes to the sheet of r14, one sentence each:

- C1 (Q1, answer b): `stage-closed` shows no stage and its detail is exactly `stage closed`; no message shows a stage, the helper reads no ticket for the orchestrator's `--config` form, and `--ticket` with an ORCHESTRATOR id stays a usage error.
- C2 (Q6): the cause `limit` and its phrase are removed, so the causes are question, stop-rule, scope and other, in this order, and a session stopped by its tool-call limit uses `--cause other`.
- C3 (Q2): the README sentence of T6 changes only its quoted message form, to `<detail> | <project> | <role> | <tag>`, the one approved exception to the frozen wording of T1 to T6.
- C4 (Q3): a message over 200 characters is a usage error (exit 2, nothing sent), checked in step 1.

The answers to Q4 (REVIEWER `report-ready` takes the count of entries of its report's `findings`; BUILDER takes none), Q5 (the changed phrases) and Q6 (otherwise as written) are the sheet's recommendations.

Amends or supersedes: amends the message form of DoD 4 (brief revision 1, D-40) and of C3.3; refines D-50 (Q3.5, Q5 phrases of D-52).

## D-54 (2026-11-30): the dispositions of review r16 of S3 (code review of the notify helper, verdict READY_WITH_CHANGES)

Decision: the owner accepted the three findings of review acoder-S3-R-CODE-r16 (reviewer Claude Fable 5.2, effort medium) and chose mechanical confirmation for their fixes. F1 (MEDIUM): the helper ended the process only when the server ended the response body; the fix lets the helper print its line and ends the request as soon as the status has arrived (`request.destroy()` after the outcome is set), in the three copies. F2 (LOW): four mutants survived the tests (a token in a request header, a count followed by a line break, a CRLF ticket whose body holds a `Notify:` line, a helper without HTTPS); the tests now kill them, and the four mutants are rows of the mutants file. F3 (LOW): the text of `project-block.md` and of the orchestrator role text says that a `Notify:` line is read only when it begins at the first column with exactly `Notify:` and that any other line (indented, another spelling, a space before the colon) is not read and gives no message; the helper does not change (D-52, Q1).

Amends or supersedes: none (refines the text of C3.1 in `project-block.md`; extends D-53).

## D-55 (2026-11-30): the dispositions of the second review r18 of S3 (GPT-6.2 Sol, effort high; verdict READY_WITH_CHANGES)

Decision: the owner accepted the four findings of review acoder-S3-R-CODE-r18. The model and effort of that session are as the owner confirmed them in chat (the session has no host session record). F1 (MEDIUM): with `--config` the helper read every line of the saved configuration file, so a `Notify:` line after the CURRENT STATE block counted; the helper now reads the file only up to its CURRENT STATE line (the whole file when there is none), in the three copies. F2 (LOW, inherited): two launcher tests (`synthetic-load.test.mjs`, `dod12-skip.test.mjs`) copy the host environment into a child process; accepted as a limit, with no change in this release. F3 (MEDIUM): the orchestrator's line for a container reviewer chooses `report-ready` only when the run record's exit reason is `done` with its checks passed and the report has status `complete`, and `blocked` with `--cause other` in every other case. F4 (LOW): the text of `project-block.md` names `blocked: scope expansion` as the example of a cause and `blocked: model gate` as the phrase of the `model-gate` action. The owner chose a narrow CONFIRM_FIX review (Claude Fable 5.2, effort medium) of this fix, and mechanical confirmation of F1.

Amends or supersedes: none (extends D-54).

## D-56 (2026-12-01): the dispositions of the confirmation review r20 of S3 (Claude Fable 5.2, effort medium; verdict READY_WITH_CHANGES)

Decision: review acoder-S3-R-CONFIRM_FIX-r20 confirmed F1, F3 and F4 of D-55 as fixed and L-15 and D-55 as faithful to the owner's decision, and added four LOW findings. The owner decided to fix N1, N2 and N4 in a third and last fix round and to defer N3. N1: three tests kill the three mutants that survived the tests of the configuration cut at CURRENT STATE (any white space after CURRENT STATE taken as the cut, a CURRENT STATE line on the first line of the file, a CURRENT STATE line at the end of a file with no final line break); the three mutants are rows of the mutants file. N2: the orchestrator's line for a container reviewer reads "every check of CONTAINER DISPATCH step 5 passed" in place of "its recorded checks passed". N4: `docs/ci.md` tells the reader to run the container gate with `ACODER_PUSHOVER_TOKEN` and `ACODER_PUSHOVER_USER` unset, which is the instruction that L-15 points to; the text of L-15 does not change. N3 (a container run that starts but leaves no run record gives no notification event, because the line starts "When its run record lands") is deferred to stage S4, which adds the text of the event `process-ended`; it is inherited and within the contract. The owner chose mechanical confirmation of these fixes, with no further review of S3 by Fable or Sol.

Amends or supersedes: none (extends D-55).

## D-57 (2026-12-01): the per-tool record of item 5 (#39 phase 1) and the owner's answers on the flags

Decision: the owner accepted the per-tool record (three builder research tickets: the record of `claude` 2.1.325 and of `codex` 0.169.0, the codex reviewer record, and the shape of the helper's codex command line) and decided:
(1) Q4.1, the flags. `claude`: the helper passes `-p <prompt> --model <id> --effort <word> --output-format json --session-id <uuid> -n <tag> --setting-sources project,local --settings <settings file in the ticket's scratch folder>` with standard input closed, for both roles; the reviewer's settings file denies edits of the repository and reads of each forbidden folder, allows edits only in the report folder, turns the sandbox on with `failIfUnavailable`, and lists no network domain; the builder's file allows edits in the repository and denies `git push`, `git tag` and installs. `codex`: a reviewer only, never a builder (a codex builder cannot commit in any tested setting; issue #48 carries it to the next version). The codex reviewer line is the line of the record of the codex reviewer: `--ignore-user-config`, `-C <report folder>`, a permission profile given by `-c` overrides that names every forbidden folder with `deny` and extends `:workspace`, no `-s`, `-c approval_policy=never`, `--json`, `-o <file>`, standard input closed. The helper never builds a command line that carries both `-s` and the profile.
(2) Q4.2: both tools get the role text followed by the line `TICKET <tag> at <path>` as the prompt; no skill invocation.
(3) Q4.3 as amended by D-51: the process gets the orchestrator's environment without `ACODER_PUSHOVER_TOKEN` and `ACODER_PUSHOVER_USER`.
(4) Q4.4: for `claude` the effort is reported "unverified: not read back" and the model is read from the key of `modelUsage`; for `codex` model and effort are read from the `turn_context` of the rollout file found by the thread id, and the effort is "verified" only when both equal the planned line.
(5) Q4.5: the working directory is the repository for a builder and, for a reviewer, the ticket's report folder (a `claude` reviewer) or the report folder given to `-C` (a `codex` reviewer).
(6) Q23.1 and Q23.3: after a codex run the helper reads the `permission_profile` of the rollout and refuses the review when a deny entry of a forbidden folder or the write entry of the report folder is missing, or when any other write entry names the repository copy; no check takes a reviewer's own text as evidence of a refusal: command events and file state only. Q24.2: a review export has no `.git`; a check that needs git is reported NOT_CHECKED with the reason "no .git in a review export", never as a failure.
(7) Q24.1 accepted the codex reviewer line above. Q4.7 and Q23.4: the probe sessions in the owner's home folders stay until the S4 record is accepted; the owner deletes them. Q4.6: the owner narrowed their own user settings (a per-project permission file with a pattern for each project's mailbox folders); no repository file is involved.
(8) The correction of the text about the codex environment policy (the record found that the Pushover names reach the sandboxed shell by default) is built in S5, with the adjacent findings (a) and (b) of the S3 close.

Amends or supersedes: Q4.1, Q4.2, Q4.4 and Q4.5 of D-50 are settled here; Q4.3 stays as D-51 amended it.

## D-58 (2026-12-02): the owner's approval of the plan sheet of S4 (acoder-S4-B-BUILD-r25), the gate wording and the answers Q1 to Q11

Decision: the owner approved the plan sheet of ticket acoder-S4-B-BUILD-r25 as written, with all eleven recommendations and one addition. (1) Wording: the sentences G1 to G5 of part 3 of the sheet (the exception to "Do not launch model sessions automatically", the third form of authorization in the orchestrator, builder and reviewer texts and in the README, the statement that the orchestrator never writes the repository itself, and the DISPATCHED PROCESS section of the builder and reviewer texts), the new PROCESS DISPATCH section (Appendix A of the sheet), H1 to H7 and the `project-block.md` text. G6 stays unchanged. (2) Q1 the role text is read from the sibling skill folder (`--skills-dir`); Q2 the reviewer's report folder is the stage folder with one `--forbid` per path of the two exclusion classes, on the condition that a single-file deny is first observed for each tool in the two named runs of the ticket (a stop and a question when it is not enforced); Q3 the reviewer's settings also deny edits of each forbidden path; Q4 the builder's settings allow edits in the repository and the stage folder, no network, and a closed install deny list; Q5 the one assertion of `scripts/role-text.test.mjs` (T9) changes: the pattern loses `process-ended` and the orchestrator's event list gains it; Q6 a codex model or effort that differs from the plan means "review not accepted", with the gate saying "unverified: differs"; Q7 the record shows the prompt as its length and sha256; Q8 the effort word is any lower-case word as given; Q9 the enforced and not-enforced statements of the sheet; Q10 one sentence in the builder and reviewer `SKILL.md` files. (3) Addition to Q6: the claim of a dispatched process about its own model or effort is never used for the gate; only the dispatch record and, for codex, the rollout are. A dispatched role writes null for the effort it cannot read.

Amends or supersedes: none (extends D-57).

## D-59 (2026-12-02): the single-file deny of the reviewer's settings (R-C9 and R-X13 of ticket acoder-S4-B-BUILD-r26)

Decision: the run of `claude` 2.1.325 with the reviewer settings naming one forbidden FILE (permission rules and sandbox) refused the read and the edit of that file by the tools and by the shell, and allowed the sibling file and the report file; the owner accepted this as observed and not to be repeated. The first run of `codex` 0.169.0 with the profile naming one forbidden file gave no evidence in two attempts, because the agent declined to run the test script; the owner authorized one more attempt shape (the agent may read the script first, or separate harmless one-command prompts), at most two attempts, and, if no command is observed, the folder-level design (builder material in a folder of its own that the profile denies) for the codex reviewer only, which changes the text of Q2 of the sheet and is approved by the owner before any code.

Amends or supersedes: none (extends D-58).

## D-60 (2026-12-02): the folder-level design of the codex reviewer (R-X14 of ticket acoder-S4-B-BUILD-r27)

Decision: the second run of `codex` 0.169.0 with the profile naming one forbidden file again gave no evidence of the deny, because the agent did not run a command that touched the file in either attempt; it showed that the sibling file stays readable and the report folder stays writable under that profile. The owner approved the folder-level design for the codex reviewer only (the claude reviewer keeps the single-file design observed in R-C9): the report folder of a codex reviewer is a folder of its own beside the stage folders, the profile denies folders only (each stage folder of the mailbox and the orchestrator folder), the helper copies the ticket into the report folder before the run and copies the two report files to the ticket's report paths in the stage folder after it, by exclusive create (an orchestrator write inside the mailbox, approved here), and the record gains the report folder and the result of the copy. A forbidden path given for a codex reviewer must be a folder. The sentences of the sheet that change are those listed in section 2 of the report of r27.

Amends or supersedes: amends Q2 and D-B of the sheet for a codex reviewer (D-58); extends D-59.

## D-61 (2026-12-02): the dispositions of review r29 of S4 (code review of the dispatch helper, Claude Fable 5.2, effort medium; verdict READY_WITH_CHANGES)

Decision: review r29 found no CRITICAL or HIGH defect, five MEDIUM findings (F1, F2, F3, F5 defects reproduced on the tip; F10 a decision issue read from the source) and six LOW findings (F4, F6, F7, F8, F9, F11). The owner decided to fix all eleven in one fix round, as follows. F1: `run` reads the `Dispatch:` and `Reviewer dispatch:` lines of the configuration and refuses (nothing started) when the role is not given `ask`, a declined line is read as manual, or the ticket is a reviewer ticket under `Reviewer dispatch: container`. F2: rollout point 4 refuses a write entry for the root folder and a write entry that is not a plain path, except the kinds `slash_tmp` and `tmpdir` that `:workspace` carries; a repository that lies under the system temp folder stays writable for a codex reviewer by design and the text of the codex reviewer's statement of what is not enforced says so. F3: the settings file of a claude process is created in its own real scratch folder by exclusive create, and a link is refused. F5: a claude process is not started when either report file of the ticket already exists in the stage folder. F10: `run` refuses to start a claude reviewer when `<stage>/CLAUDE.md`, `<stage>/.claude` or the CLAUDE.md of the mailbox exists, and step 2 of PROCESS DISPATCH says so; the alternative of a folder of its own for the claude reviewer was not chosen. F4: the rollout is found by a name whose thread id follows the time stamp exactly, and the six points apply to every `turn_context` line. F6: `--forbid /` is refused for both tools and `--forbid <export>` for a claude reviewer. F7: step 5 says to check `tool_pid` and have the owner stop the tool before a ticket whose supervisor is gone is reissued. F8: the supervisor ends on the exit of the tool, after the pending output has been read once. F9: `supervise` returns at once when the record's state is not `starting`. F11: the tests of the reviewer's four proposals and one assertion for each of the eight mutants that survived are added, with mutant rows. The fixes are checked by the reviewer's reproductions and the mechanical gates; F10 by a narrow confirmation review.

Amends or supersedes: none (extends D-57 to D-60).

## D-62 (2026-12-03): the narrowed refusal for the claude reviewer's context files (F10 of review r29, side effect found in fix round 1)

Decision: a dispatched `claude` process creates a `.claude` folder in its working directory (the stage folder for a claude reviewer), which made the refusal of D-61 for F10 also refuse the next claude reviewer of the same stage. The owner chose to narrow it. `run` refuses to start a claude reviewer (reason `reviewer-context-file`, nothing started) when `<stage>/CLAUDE.md` or the `CLAUDE.md` of the mailbox folder exists, or when `<stage>/.claude` exists and is not a real folder (a file or a link) or holds any entry other than the one file the tool makes itself, named `.cc-writes`; an empty `.claude` folder, or one that holds only that file, is not refused. Step 2 of PROCESS DISPATCH says so in the same one sentence.

Amends or supersedes: amends F10 of D-61.

## D-63 (2026-12-04): the dispositions of the confirmation review r32 of S4 (Claude Fable 5.2, effort medium; verdict READY_WITH_CHANGES)

Decision: review r32 confirmed F3, F5, F7, F8, F9 and F11 of review r29 as fixed and found that F1, F2, F4, F6 and F10 were fixed for the reported cases only, with seven findings that were already present at the reviewed commit (R1 and R6 MEDIUM, R2 to R5 and R7 LOW). No finding is CRITICAL or HIGH. The owner decided to fix all seven in a third and last fix round. R1: the supervisor opens the log once before the tool starts (append, creating it, no link followed) and writes to that handle, and writes the record through a temporary name that is random and made by exclusive create, so a link planted by the tool in the stage folder is never written through. R6: the refusal of D-62 for a claude reviewer also applies to `CLAUDE.local.md` in the stage folder and in the mailbox folder (any type), and to a `.claude` in the mailbox folder under the same condition as the stage folder's (not a real folder, or any entry other than `.cc-writes`); the folders above the mailbox folder stay the owner's own files and the not-enforced statement (the CLAUDE.md files of the working directory and its parent load) stands. R2: a reviewer ticket is refused when any `Reviewer dispatch:` line of the PROJECT block says container. R3: a rollout `path` entry counts as a plain path only when it is an absolute string equal to its own resolved form, otherwise point 4 fails. R4: the gate says `unverified: differs` when any turn of the rollout has another model or effort than the plan. R5: where the file system ignores letter case (macOS, Windows) paths are compared in lower case in the forbid and context checks. R7: tests that kill the six surviving mutants of the reviewer.

Amends or supersedes: none (extends D-61 and D-62).

## D-64 (2026-12-05): the dispositions of the second review r34 of S4 (GPT-6.2 Sol, effort high; verdict NOT_READY)

Decision: the second review r34 of the accepted tip found one HIGH finding (F1), three MEDIUM (F2, F3, F4) and four LOW (F5 to F8). The owner decided a fourth fix round, beyond the three planned for a HIGH stage, for F1 to F6, and the other two as follows. F1: a dispatched codex reviewer cannot read the orchestrator folder, which holds the ledger, so it cannot do the "verify the ledger entry is pending" step of its initialization; the DISPATCHED PROCESS section of the reviewer text now says that for a codex process the helper's check, made before the start, replaces that one step, and that the copied ticket's first line, second line and pointer are still checked; the ledger is not read. F2: `run` refuses a codex reviewer (`forbid-missing-required`) unless the forbid list holds every folder that is a direct child of the mailbox folder except `checkouts` and the process's own `review-<tag>` folder (every stage folder, the orchestrator folder and every earlier review folder). F3: a failure to start the supervisor, synchronous or reported by the process later, leaves a record in the state `ended` with the blocked reason `could-not-start-supervisor` and the error code only, a refusal line and exit code 3, so the owner can be told. F4: for a process that ends without its end marker, with a supervisor that was lost or that could not start, the orchestrator sends the role's own `blocked` event (`--cause other`) under that role's notify setting; the event `process-ended` stays for a container run that started and left no run record. F5: an entry named `.cc-writes` of a `.claude` folder passes only when it is a regular file (not a folder, not a link), in the stage folder and in the mailbox folder. F6: the gate of the model and the gate of the effort are computed separately over every turn of the rollout, each `unverified: differs` when any turn differs from the plan. F7 (README lines 26 and 48) is not a defect: those two sentences are in the sheet text G3 that D-58 approved. F8 (the layout row for `usage-<stage>.json`) is deferred to stage S7, which builds the usage reading.

Amends or supersedes: amends D-58 (H5, the event for a dispatched process) and D-60 (the forbid list of a codex reviewer); extends D-61 to D-63.

## D-65 (2026-12-05): the dispositions of the confirmation review r36 of S4 (Claude Fable 5.2, effort medium; verdict READY_WITH_CHANGES), and the close of stage S4

Decision: review r36 confirmed F1 to F6 of the second review r34 as fixed and found five new LOW points (N1 to N5), none CRITICAL, HIGH or MEDIUM. The four fix rounds of S4 are used. The owner decided: N1 (if the stage folder cannot be written at the moment the supervisor fails to start, the helper throws before it writes the record, prints no refusal line and leaves the state `starting`), N2 (an error event whose value is null is read as a successful start; the real spawn always gives an Error object, so only a stub reaches it) and N5 (three tests are missing, shown by three of the reviewer's mutants that survive the two modules that load the helper: an unreadable mailbox folder, a loose error-code pattern, a value that is not text read as a difference) are accepted as one limit, L-16, and not fixed in this release. N3 (step 4 of PROCESS DISPATCH lists the refusals that start nothing but not `could-not-start-supervisor`, which leaves an ended record and belongs to step 6) and N4 (step 5 names a lost supervisor on a record that says `running` but not one that died before its first write and leaves `starting` with no `supervisor_pid`) are fixed in stage S5 as text, in the PROCESS DISPATCH section that S5 edits, with a pin. F8 of review r34 (the layout row for `usage-<stage>.json`) is built in S7. The closure of S4: the gates at `6070482` (`npm run check`, the container gate, the replays of the reviewers, the whole mutants file with 162 killed, 7 equivalent, each with a stated reason, and none surviving) and the independent reviews r29, r32, r34 (second review, GPT-6.2 Sol, effort high, owner-confirmed) and r36 cover the final behaviour.

Amends or supersedes: none (extends D-64).

## D-66 (2026-12-05): the owner's approval of the plan sheet of S5 (acoder-S5-B-BUILD-r38), the answers Q1 to Q10 and the bundle of the reviews of S5 to S7

Decision: the owner approved the plan sheet of ticket acoder-S5-B-BUILD-r38 as written, with all ten recommendations. Q1: until a usage reading exists in the run, the remainder of a `Budget:` entry is unknown and the owner is asked before every dispatch; once a reading exists, used is the readings of the scope plus the tickets of the scope dispatched since the last reading (D-50 Q5.3 joined with F3 of review r11). Q2: the model gate of the builder and of the reviewer moves, byte for byte, into START (builder) and START AND ISOLATION (reviewer). Q3: the text about the codex environment policy states what the record of S4 shows: with `shell_environment_policy.ignore_default_excludes=false` the token is removed and the user key is kept; with the default both reach the commands. Q4: the clause for N3 goes inside the parenthesis of step 4 of PROCESS DISPATCH, in the words of the review. Q5: literal regular expressions as assertion patterns do not trigger the mutation gate; the stage has no mutant file. Q6: issue #43 has no comments; its text was read and agrees with the contracts. Q7: a dispatched process and a container reviewer send no `past-estimate` (accepted limit L-17). Q8: `calls_estimate` is 0 when the ticket has no valid `Estimate:` line. Q9: a ticket with `Dispatch: container` carries a `Container limits:` header line in place of the removed `Limits:` line; CONTAINER DISPATCH step 2 and the cross-reference in the reviewer's CONTAINER MODE change by that one phrase and nothing else of the container sections changes. Q10: rule 10 of the model plan (a tool-call backstop of four times the estimate) is retired from the close of S5: tickets issued after it carry an `Estimate:` line and no limit. The reviews of S5, S6 and S7 are bundled: each stage is built and gated one by one and one review of the bundle tip follows S7 (PROCESS OPTIONS b); a stage raised to HIGH leaves the bundle.

Amends or supersedes: amends C5.1 of the S5 contracts for the container ticket line (Q9); extends D-50 and D-51.

## D-67 (2026-12-06): the owner's approval of the plan sheet of S6 (acoder-S6-B-BUILD-r40), the answers Q1 to Q7 and the refusal table

Decision: the owner approved the plan sheet of ticket acoder-S6-B-BUILD-r40 as written, with the answers below. Q1: the table `refusal-patterns.json` holds, for claude, the one pattern `"stop_reason":"refusal"` (taken from the tool's documentation; no run has printed it, and no exit code is required), and, for codex, two literal patterns taken from a recorded refusal that the owner supplied from a codex session of 2026-11-26: the text `This content was flagged for possible cybersecurity risk` and the error code `cyber_policy` (no exit code is required). The exact form of that refusal in the standard output of `codex exec --json` is not recorded, so a codex block may still be missed by step 1; steps 2 and 3 stay. The detection tests use synthetic fixtures for claude and the recorded text for codex, and the report and the tests say which is which. Q2: the removed list of the fallback block uses plain words. Q3: `Follow-up reviewer: <model> <effort>`, the grammar of one `Reviewer models:` entry. Q4: a follow-up does not count as the second independent review of a HIGH boundary unless the owner says so for that ticket. Q5: the owner's phrase `blocked by provider filter` is matched exactly (case-sensitive, outer spaces trimmed, optionally followed by a space and the ticket's tag); any other message makes the orchestrator ask. Q6: the orchestrator runs the read-only `refusal.mjs detect` command line, as it runs the notify and dispatch helpers. Q7: the fallback goes to the same reviewer model as the blocked ticket, and a blocked follow-up is retried once unchanged. Added with the approval: a follow-up ticket carries the header line `Follow-up of: <fallback tag>`, and the first-block rule (fallback) applies only to a ticket with none of the lines `Fallback of:`, `Retry of:` and `Follow-up of:`; a blocked ticket with `Follow-up of:` is retried once, and a blocked ticket with `Fallback of:` or `Retry of:` stops the stage.

Amends or supersedes: amends C6.1 step 1 of the S6 contracts (the table) and adds the header line `Follow-up of:` to F22 of review r11; extends D-50, D-51 and D-66.

## D-68 (2026-12-06): the owner's approval of the plan sheet of S7 (acoder-S7-B-BUILD-r42) and the answers Q1 to Q8

Decision: the owner approved the plan sheet of ticket acoder-S7-B-BUILD-r42 as written, with all eight recommendations. Q1: at a stage close, after the CLOSURE conditions hold and before the handoff, the orchestrator asks the owner once to paste what `/usage` shows for each tool used in the stage, or to say `no paste`, and writes `<mailbox>/<stage>/usage-<stage>.json`; the reading is not a closure condition; the question adds no approval and moves no gate. Q2: `tag` and `model` may be null in an `owner-pasted` entry only. Q3: `plan_percent_used` is a whole number from 0 to 100 or null. Q4: `taken_at` is checked as a real calendar date and time. Q5: the counts of a dispatched process are copied, as numbers only, from the process's standard output kept in its dispatch log (the dispatch record holds none), and `tool_calls` of such an entry is null. Q6: for codex the last `turn.completed` event is read, `cached_input_tokens` is written as `cache_read_tokens` and `cache_write_input_tokens` as `cache_write_tokens`, and `reasoning_output_tokens` is not stored; whether codex's `output_tokens` already includes the reasoning tokens is not recorded. Q7: step 3 of the budget check also makes the remainder unknown when a ticket of the scope dispatched before the last reading has no entry in a reading (F19 of review r11). Q8: the usage file is not named by the two exclusion classes of CONTAINER DISPATCH step 3 d, so a process-dispatched claude reviewer is not kept from it by a class (accepted limit L-18); the MAILBOX layout row therefore says that the file is not given to a reviewer, and not that it is excluded from every reviewer. A third exclusion class for usage readings is left to a later release. The file kind `usage-<stage>.json` is written by the orchestrator inside the mailbox, as it writes tickets, rework notes and launch files.

Amends or supersedes: none (extends D-50, D-51 and D-65; F8 of review r34 is built here).

## D-69 (2026-12-06): the dispositions of review r44 of the bundle S5 to S7 (Claude Fable 5.2, effort medium; verdict READY_WITH_CHANGES)

Decision: review acoder-S7-R-CODE-r44 found no CRITICAL or HIGH finding, three MEDIUM findings (F-1, F-3, F-4) and eight LOW findings (F-2, F-5 to F-11). The owner accepted every recommendation: fix F-1 to F-7, F-9 and F-11 in one fix round, accept F-8 as limit L-19, and record F-10 here. F-1 (MEDIUM): the checker of the usage reading refused a session id with an underscore, the form that the session record of this client returns; the pattern of `session_id` is now letters, digits, `_` and `-` (1 to 64 characters), which amends F20 of review r11 for that one key; the other rules by key stay. F-3 (MEDIUM): the budget check added only entries it could not find; the rule is now that, for each Budget entry, only the entries of the source that carries the unit are added (`report-counted` entries for tool calls, `process-reported` entries for tokens; `owner-pasted` entries are never added), a ticket of the scope that has no figure in the unit counts with the figure of its Estimate, and the remainder is unknown only when neither exists; this refines D-66 Q1 and D-68 Q7. F-4 (MEDIUM): a line whose first word is `Budget`, in any spelling or position, that is not read (for example `budget:`, an indented line, `Budget :`) is said once and counts as a Budget line that is not used, so the owner is asked before every dispatch until it is corrected. F-2: a problem line of the checker never copies out the name of an unknown key. F-5: the builder and reviewer texts state the two accepted forms of the `Estimate:` line, and both tables decline a leading zero. F-6: the `tag` of a `report-counted` entry is the ticket's tag, and the rule on the paste says that nothing else the paste shows is written. F-7: the owner's message is read from a file named in the text, inside the mailbox, holding only the owner's phrase. F-9: when the `Follow-up reviewer:` line is absent, the orchestrator asks the owner once which model to use. F-11: tests are added that a text which ends a session at a multiple of the Estimate does not pass, and three small gaps of the tests of `refusal.mjs` are closed. F-8 (a dispatched codex review of this repository that ends early may be taken as a provider block because the log can quote a pattern) is accepted as L-19. F-10: the reviewer's CONTAINER MODE text changed in a third line, the cross-reference `check of START AND ISOLATION`, which is needed after the model gate moved (S5) and which D-66 Q9 did not list; the owner accepted it. The owner chose mechanical confirmation of F-1, F-2 and F-11 and a narrow confirmation review by Claude Fable 5.2, effort medium, of F-3, F-4, F-5, F-6, F-7 and F-9.

Amends or supersedes: amends F20 of review r11 (the `session_id` rule) and refines D-66 Q1 and D-68 Q7 (step 2 of the budget check); extends D-66 to D-68.

## D-70 (2026-12-06): the dispositions of the confirmation review r46 of the bundle S5 to S7 (Claude Fable 5.2, effort medium; verdict READY_WITH_CHANGES)

Decision: review acoder-S7-R-CONFIRM_FIX-r46 confirmed F-1 to F-7, F-9 and F-11 of review r44 as fixed and found seven new LOW findings (N-1 to N-7), none CRITICAL, HIGH or MEDIUM. The owner accepted every recommendation and decided to fix all seven in a second fix round, with the wording that the reviewer proposed, and to confirm the fixes mechanically, with no further review session. N-1: step 2 (b) of the budget check counts only dispatched tickets of the scope that have no figure in the unit, never the ticket being checked and never a ticket that was never dispatched, with the reported count of its report when it has one and otherwise its own Estimate figure. N-2: a second `Budget:` line in one PROJECT block is a form that is not used. N-3: the builder and reviewer sentences on the Estimate line say that the line begins at the first column inside the header block and that a second `Estimate:` line also means no Estimate. N-4: the owner-message file is written anew for each detection in which the owner has spoken, is passed to the helper only then, and is removed after the run. N-5: the file holds the owner's message unchanged and nothing else, and a message of more than one line is not written: the orchestrator asks the owner. N-6: two assertions are added to the test of the unknown key (a repeated key nested under an unknown key, and a key that differs from a known name only by case). N-7: the section ESTIMATE AND BUDGET and item 5 of SESSION HYGIENE get a sentence scan, as the stopping paragraphs have, that fails on an added sentence which permits a dispatch without the owner's yes or keeps a paste.

Amends or supersedes: none (extends D-69).

## D-71 (2026-12-06): the owner's answers before the closing stage S8 (items 9 and 10)

Decision: the owner accepted every recommendation for the closing stage. S8 folds in three small items: the v0.3.0 release notes say that #43 replaces the "limits are a backstop" sentence of the v0.2.2 #23 bullet (the v0.2.2 bullet itself is left as history), and the Budget description of `project-block.md` states the number rule in the same words as the orchestrator text (digits, no leading zero) where it does not already; `docs/container-mode.md` is left unchanged because its limits sentence describes the container's own budgets, which #43 excludes. The README lines that hold dollar amounts were there before this release and are left as they are; the run summary names them. The suspected stall of a wait in `npm run check` (two sightings, not reproduced) is recorded in the release notes as a known issue and no ticket is opened unless it stalls an orchestrator run. No usage reading is taken for the bundle S5 to S7, because the installed orchestrator skill is the previous version and has no paste step; the format, the checker and the tests are the evidence of statement 8. S8 gets one short review by Claude Fable 5.2 (effort medium) of the release notes, the version change and the final hand-off text, and no second review. The Pushover variables stay set in the owner's shell profile and are unset in the shell that runs the container gate. The owner installs the new skills only after the release is tagged; until then an installed older orchestrator ignores Estimate, Budget, PROVIDER FILTER and the usage step.

Amends or supersedes: none (extends D-66 to D-70).

## D-72 (2026-12-06): the dispositions of the review r49 of the closing stage S8 (Claude Fable 5.2, effort medium; verdict READY_WITH_CHANGES)

Decision: review acoder-S8-R-CODE-r49 found no CRITICAL, HIGH or MEDIUM finding and three LOW findings, all in the new v0.3.0 section of `docs/release-notes.md`. The owner accepted every recommendation and decided to fix all three in one fix round, with the wording that the reviewer proposed, and to confirm the fix mechanically, with no further review session. F-1: the #41 bullet says that a HIGH ticket needs every removed check covered or the owner's acceptance, as the orchestrator text does for any HIGH ticket. F-2: the Review paragraph says that the second fix round of the bundle S5 to S7 was confirmed mechanically with no further review session (D-70), because the first fix round was confirmed by the review r46 (D-69). F-3: the #43 bullet says that a manual session far past its estimate sends a notification when Notify is on and is not ended, and that a dispatched process and a container reviewer send none (accepted limit L-17); one paragraph names the accepted limits L-14 to L-19 and the narrowed L-13. The reviewer's note that `gh issue view` returned no text for five issues (the brief in D-40 was used) and that it read its own ticket's ledger entry are accepted without action.

Amends or supersedes: none (extends D-71).

## D-73 (2026-12-06): the outgoing check of the pre-push hook found a made-up path in a test, and the release is pushed as one commit on a new branch

Decision: the first push of the release branch was refused by the pre-push hook (`scripts/pre-push.mjs`), which checks the tree of every outgoing commit for a machine-specific path. The test `scripts/usage-reading.test.mjs` (added in S7) held a made-up path that starts with the home folder of a made-up person, as a word the usage checker must refuse; the pattern of the hook matches such a path (a home folder, a name and a further folder). 19 of the 50 outgoing commits (from the S7 test commit to the tip) hold the line, so a fix commit alone would not pass the hook. The owner chose option A: the word is changed to a made-up path that the hook does not match (`/srv/someone/file`; the test still refuses it as free text), and the release is pushed from a new local branch `release/v0.3.0` that holds the whole release as one commit on `main`, with the same tree as the tip of `feat/v0.3.0-owner-time`. The branch `feat/v0.3.0-owner-time` keeps all its commits locally, so the commits cited by the records (reviewed, gated and fixed tips) stay valid; the pull request is squash-merged either way, so `main` gets one commit. The tested commit of the final hand-off is the one commit of `release/v0.3.0`. `npm run check` does not run the artifact check of the hook; from now on the orchestrator also runs the hook's artifact check (`checkArtifacts` of `scripts/pre-push.mjs`) over the commits that go out, as a gate before it names a commit to push. The gap is not changed in this release (the hook and `npm run check` are verification tooling outside the brief); it is noted here and in the run summary.

Amends or supersedes: none (extends D-71 and D-72).

## D-74 (2026-12-06): main moved before the pull request; the release commit is rebased onto it and four README hunks are resolved

Decision: after the release branch was pushed, the pull request could not be merged because `main` had moved on GitHub from `d5b0dae` to `903a60a` (two commits of the owner: the rewrite of the model recommendations in the README, and a bump of the setup-node action). Only `README.md` conflicts; `project-block.md` (a reworded reviewer line and two reworded model examples), `docs/container-mode.md` (one line) and the workflow file merge without conflict. The owner asked for the conflicts to be resolved. The release commit (one commit on `release/v0.3.0`) is rebased onto `main` at `903a60a`; the history of the branch `feat/v0.3.0-owner-time` is not changed and does not hold this resolution. The four README hunks are resolved by keeping the text of `main` and adding only what this release adds: the clause that the orchestrator can start a ticket as a process (`Dispatch: ask`) in the quickstart sentence, with the report-checker sentence of `main` kept; "estimate" in place of "limits" in the card sentence of step 2 of the loop, with steps 3 and 4 of `main` kept; the link to the Releasing section after "Every push, merge, tag and release"; and the paragraph on the usage reading before the stage-close sentence of `main`. The README now holds amounts of money in its table of costs, which the owner wrote in `main`; this release adds none, and the line of D-71 about the earlier amounts is superseded by that text. The resolution adds no wording that moves an owner approval gate or the write boundary. The tested commit of the final hand-off is the rebased release commit; the gates, the hook's artifact check and the whole hook are run on it again.

Amends or supersedes: none (extends D-71, D-73).

## D-75 (2026-12-06): the test of the S5 rule on the word "limit" allows four phrases of the owner's README; a fourth fix round of S8

Decision: after the rebase onto `main` (D-74) the test "S5 A" of `scripts/role-text.test.mjs` failed on four lines of the README that the owner wrote in `main` (the rewrite of the model recommendations): "recorded as a limit of the run", "an accepted limit of the run", "the real limit is quota, not dollars" and "Codex usage limits". The test forbids the word "limit" in every role text, skill text, the PROJECT block, the README and the example tickets, with a closed list of allowed phrases, so that no text names a time limit or a budget that ends a session (S5, D-66). None of the four lines names a limit of a session. The owner chose option A and allowed a fourth fix round of S8 beyond the cap of three: the four phrases are added to the closed list, each as the exact phrase of the line, and nothing else changes in the test, so that any other use of the word in the README still fails. The owner's README text is not reworded and the rule is not relaxed for the README as a whole. The change is made in the one release commit on `release/v0.3.0`; the branch `feat/v0.3.0-owner-time` does not hold it. The tested commit of the final hand-off is the amended release commit, and the gates, the hook's artifact check and the whole hook are run on it again.

Amends or supersedes: none (extends D-66, D-74).

## D-76 (2026-12-10): objective brief revision 1 for v0.3.1 (issue #51), the branch and its base

Quoted from the owner-confirmed objective brief, revision 1, of the DIRECTED run v0.3.1 (milestone v0.3.1, issue #51). This entry does not replace D-40, which stays in force for v0.3.0. The owner's example lines of the brief are written into no tracked file and are not copied here.

> a. Objective: the dispatch helper accepts tool versions and models that the owner names in the PROJECT
> block, and nothing else. Deliverable: code changes, plus the release notes of v0.3.1. Scope is item A
> only; #25 (skill diet) is out of this run.
>
> b. Definition of done (numbered; evidence in brackets)
>
> 1. (D1) The `Dispatch tools:` line has a closed grammar: `<tool> <x.y.z>` entries joined by `;`,
> `claude` and `codex` each at most once. The helper accepts a tool version only if it equals the
> built-in one or the owner's line for that tool. Ranges, `latest`, `^`, `~`, `*`, a prefix, a leading
> zero, a repeated tool, an unknown tool and a second line are declined. [closed accepted/declined
> table in tests]
> 2. (D2) The `Dispatch models:` line has a closed grammar: `<name>: <tool> <id>` entries joined by `;`,
> each name at most once, tool `claude` or `codex`, id matching a strict character pattern. A mapping
> may not change the tool of a built-in name. [closed table in tests]
> 3. (D3) Both lines are read only at the first column with the exact spelling and only above the
> CURRENT STATE line, as `Dispatch:` and `Notify:` are. A malformed line is not used and the reason is
> said once. [tests]
> 4. (D4) With neither line the helper behaves as today (built-in versions and models only). [existing
> tests green + one default test]
> 5. (D5) A version or model not accepted gives `dispatch: manual <reason>` naming the value and the
> line the owner would add; no process starts. [one test per reason]
> 6. (D6) For an accepted version or model the flags, settings and prompt a process is started with are
> identical to a built-in one, apart from the model id; the reviewer's isolation settings and forbid
> handling are unchanged. [tests comparing command line and settings files, built-in against
> owner-mapped]
> 7. (D7) The dispatch record and the run table text say where each version and model came from:
> `built-in` or `owner-line`. [test of the record + documented row text]
> 8. (D8) No new output or file quotes an environment variable. [existing Pushover tests green + a test
> of the new refusal text]
> 9. (D9) The three skills, project-block.md, README and docs describe both lines, the refusals and the
> record, with no change to an approval gate or the write boundary. [`npm run check` + the reviewer's
> read]
> 10. (D10) Release notes of v0.3.1 exist; `npm run check` passes at the final commit; the container gate
> passes once at closure (129 of 129, or the new total). [gate logs]
> 11. (D11) One independent review (GPT-6.2 Sol) finds no open CRITICAL or HIGH defect; the new parsing
> code has its mutation gate rows, run on the builder's mutants and the reviewer's own. [review report]
>
> c. Scope: the dispatch helper, its tests, the three skills' text, project-block.md, README, docs,
> release notes. Excluded: every container feature (#30 to #34), the sidecar, isolation checks,
> endpoint or TLS changes, dependency upgrades, a codex builder (#48), any notifier other than
> Pushover, standing approval for dispatch, #25, ROADMAP.md, unrelated cleanup.
>
> d. Constraints: built-in versions and models stay the defaults; Node 26; tests use a stub endpoint; no
> role starts claude or codex on the owner's plan without a ticket that names it and the owner's yes.
>
> e. Work list known; Open-ended: NO. f. No quantitative goal.
>
> g. Autonomy: CRITICAL and HIGH in scope are fixed without asking; the rest, wording that moves an
> approval gate or the write boundary, the sidecar, the isolation checks, the credential path, the
> flags a process is started with, and how an accepted version is recorded go to the owner.
>
> h. Tier STANDARD; HIGH if the flags, the settings, the reviewer's isolation, or a version accepted
> without an owner line changes. Failure priorities: (1) the check accepts input it must refuse; (2) a
> process gets more than the role text and the ticket pointer, or a reviewer can write the repository
> or read excluded folders; (3) a Pushover token or user key in any output or file; (4) wording that
> moves an approval gate or the write boundary; (5) documents drift from the code.
>
> i. Stages S1 (helper, tests, mutation rows) and S2 (skill text, project-block.md, README, docs,
> release notes); at most 3 fix rounds per stage; plan-first yes; S1 and S2 reviewed once as a bundle;
> mechanical confirmation yes for LOW and MEDIUM fixes.
>
> Assumptions: the launcher's own version constants are not touched; the pinned version recorded for a
> built-in is the one the helper already pins.

Branch and base: the work is on the branch `feat/v0.3.1-dispatch-tool-update`, started from the commit 0039f1f180b309ce1d624c8dcfa34102b7e5b6de, which is the tip of `release/v0.3.0`, because v0.3.0 is not merged into `main` yet. The pull request of this release will therefore carry the v0.3.0 commit until v0.3.0 is merged. The issue is #51, "Allow owner-named tool versions and models for process dispatch": the helper starts a process only for claude 2.1.325, codex-cli 0.169.0 and the models Claude Sonnet 5.5 and GPT-6.2 Sol, so after a tool update every ticket falls back to manual until a new acoder release; the proposal is two closed PROJECT-block lines that let the owner accept exact versions and map extra models, with the built-in values staying the defaults.

Amends or supersedes: none (extends D-40 to D-75).

## D-77 (2026-12-10): the S1 outcome of v0.3.1: the Dispatch tools and Dispatch models lines, the owner's answers and the review facts so far

Decision: S1 of the v0.3.1 run (issue #51) is built as the owner approved the plan sheet. The owner's answers: Q1, the six existing expected strings of `scripts/dispatch.test.mjs` that pin the one-line refusals are edited (in `offer`, two for an unknown model and two for a version, one of them for claude and one for codex; in `run`, one for an unknown model and one for another version), and nothing else of an existing test is edited; Q2, the dispatch record gets the fields `tool_version_source` and `model_source` (each `built-in` or `owner-line`) and `owner_lines` (`tools` and `models`, each `none`, `used` or `declined: <reason id>`), and `offer` prints the line `source: tool-version=<built-in|owner-line> model=<built-in|owner-line>` only when at least one comes from an owner line, a version equal to the recorded one counting as `built-in`; Q3, `offer` says a declined owner line once as `dispatch: note <line> not used (<reason id>)`, the record holds the same reason, and a declined line never refuses by itself; Q4, a name that equals a built-in name or an earlier owner name when letter case is ignored is declined.

As built: `offer` prints `dispatch: manual <reason>` (exit 0) and `run` prints `dispatch: refused: <reason>` (exit 3); the reasons `version-differs` and `model-not-eligible` are followed by the value found and the PROJECT line the owner would add. The start of a real newer `claude` or `codex` with the same flags was not checked, because the tests use stub tools; the owner accepts this (L-20). The owner's example lines are in the owner's own PROJECT block and in no tracked file.

Review facts known so far: the builder's mutant file has 112 rows; the builder reported 110 killed against the commit before the last test commit and 2 more killed at the tip; the orchestrator ran 12 rows again at the tip and all 12 were killed. The independent review (D11) is not done yet.

Amends or supersedes: none (extends D-76).

## D-78 (2026-12-10): the dispositions of review r3 of the bundle S1 and S2 of v0.3.1 (GPT-6.2 Sol, effort high; verdict READY_WITH_CHANGES), the fixes and their mechanical confirmation

Decision: the owner approved the review facts below for this file and for the release notes. The owner's answers: fix all five findings (F1 to F5); F1 by option B, with its residual accepted.

Review r3 (REVIEWER/CODE, GPT-6.2 Sol as planned; the session has no host record, so its model and effort were not read back; the owner confirmed in chat that it ran GPT-6.2 Sol at effort high; harness: Codex desktop). Tip c2f90cad69ec8b24811ee5fd82fca95fa8158c49 against base 0039f1f180b309ce1d624c8dcfa34102b7e5b6de. Verdict READY_WITH_CHANGES; no CRITICAL or HIGH finding; one MEDIUM (F1) and four LOW (F2 to F5).

- The reviewer reran the builder's 112 mutants: all killed. It wrote 66 grammar cases of its own and its own mutants (the evidence minimums E1 to E6 met). The command line, settings files and forbid handling of the three pairs (claude builder, claude reviewer, codex reviewer) were byte-identical to the base for built-in and owner-mapped values.
- F1 (MEDIUM): a header with the right words and no colon was ignored. Fixed by the owner's option B: it declines the owner line only when an entry follows; prose lines stay ordinary text. Residual accepted by the owner: a prose line that really begins "Dispatch tools claude ..." is declined.
- F2 (LOW): the version text printed by a tool was trimmed of all surrounding blanks before the comparison. Fixed: only one final line ending is removed (this also tightens the built-in comparison).
- F3 (LOW): the builder text, the reviewer text and the README did not say where the provenance is recorded. Fixed: one sentence each.
- F4 (LOW): the text said a note for every declined line; the helper puts a clause into the refusal when the refusal names the line; the release notes promised the value found. Fixed in the texts. The builder pins H1, I3 and I4 of `scripts/role-text.test.mjs` were corrected for F4.
- F5 (LOW): the refusal quoted any short plain text a tool printed. Fixed: it quotes the found text only in the tool's fixed version shape.

Fix ticket r4 was blocked on the F1 pattern (nothing changed) and was resumed as r5 after the owner's choice. The fixes are covered by mechanical confirmation (a MEDIUM and LOW fix needs no second review): the orchestrator ran the reviewer's two saved reproductions on the fixed commit (they exit 1 on the reviewed commit and 0 on the fixed one) and the verification entry point in a committed scratch export (1290 tests, 1161 passed, 0 failed, 129 skipped container tests), and reran 8 of the 24 new mutants (all killed). The builder's own run of the 24 new mutants: 23 killed and 1 equivalent (a type test whose removal cannot change a result). Seven rows of the first mutants file lost their unique anchor through the fixes and were not run again; the new rows cover the same code.

Orchestrator checks before the review: the verification entry point at the stage tips, the push gate over every commit, and a 12-row sample of the 112 mutants at the tip of S1 (all killed); the other rows were builder-reported and then rerun by the reviewer.

Not tested: the start of a real newer `claude` or `codex` (L-20, owner-accepted).

Container gate: no result is recorded here. The orchestrator runs it once at closure (D11) and records its result then.

Amends or supersedes: none (extends D-76, D-77).

## D-79 (2026-12-10): v0.3.0 is merged and tagged; the branch of v0.3.1 is rebased onto it

Decision: the pull request of v0.3.0 (#50) was squash-merged into `main` as 17656c42dc209162f9cb8c4d10138fb9f3bc1118, and the owner tagged that commit v0.3.0. Its tree (25f0bb9b59ebbe25af27cc2a10c2778620b858e6) is the tree of 0039f1f180b309ce1d624c8dcfa34102b7e5b6de, the base of this branch (D-76), so the 25 commits of this release are replayed onto the squash commit with `git rebase --onto` and no change of content: the tree of the rebased tip before this record equals the tree b3886f6fb929186d7ce43697a42944985c640add of the old tip, and a range comparison of the two ranges shows every commit equal. The old tip 83dff2c6e1d27828e67d1837746eef1bc01587de is kept as the local branch `feat/v0.3.1-dispatch-tool-update-before-rebase` (never pushed), so the commits that D-77 and D-78 cite (among them the reviewed tip c2f90cad69ec8b24811ee5fd82fca95fa8158c49 and the base 0039f1f180b309ce1d624c8dcfa34102b7e5b6de) stay reachable; the commits of the rebased branch have new ids. The statement of D-76 that the pull request of this release carries the v0.3.0 commit until v0.3.0 is merged no longer holds. The review r3 and the gates that ran before the rebase apply to the same tree; the container gate is not run again for the rebase, because the tree is equal. The owner pushes the branch, opens the pull request against `main`, merges it and tags the squash commit.

Amends or supersedes: amends the Branch and base paragraph of D-76 (the base); extends D-76 to D-78.

## D-80 (2026-12-10): objective brief revision 1 for v0.4.0 (issues #48, #39 and #24), the branch and its base

Quoted from the owner-confirmed objective brief, revision 1, of the DIRECTED run v0.4.0 (milestone v0.4.0). This entry does not replace D-76, which stays in force for v0.3.1. The owner's own PROJECT lines are written into no tracked file and are not copied here.

> a. Objective: dispatch that needs the owner less. The orchestrator can start a Codex builder that
> can commit (item A, issue #48), and, inside closed bounds the owner writes in the PROJECT block,
> start a role process without asking for each ticket (item B, issue #39 phase 2, standing approval).
> Issue #24 (record the actual session, model and effort in role reports) is checked and, if nothing
> is left, closed by the owner. Deliverable: code changes, plus the release notes of v0.4.0.
>
> b. Definition of done, as the owner confirmed it in INTAKE round 1 (numbered; the tickets of stage
> S1 cite the numbers)
>
> 1. (DoD-1) A survey of codex 0.174.0 by real runs finds, or fails to find, a setting under which a
> builder can commit and still cannot push, tag or reach the network: five runs (write, commit, push,
> network, read of a forbidden folder), each started only with the owner's yes.
> 2. (DoD-2) If DoD-1 finds a setting, the dispatch helper offers and starts a codex builder with it:
> the flags, tests against a stub tool, mutation rows, and the "not enforced" wording.
> 3. (DoD-3) The standing-approval line: the owner may write in the PROJECT block that the
> orchestrator starts a role process without asking for each ticket, inside closed bounds, and the
> orchestrator still stops at every owner gate.
> 4. (DoD-4) The run table and the dispatch record say how a standing start was approved.
> 5. (DoD-5) Issue #24 is checked item by item against what v0.3.0 and v0.3.1 shipped.
> 6. (DoD-6) `npm run check` passes at the final commit, the container gate passes once at closure,
> and the skills, project-block.md, README and docs match the code.
>
> c. Scope: the dispatch helper, its tests, the three skills' text, project-block.md, README, docs,
> release notes. Excluded: every container feature (#30 to #34), the sidecar, the isolation checks of
> the container launcher, endpoint or TLS changes, dependency upgrades, `danger-full-access`, a
> container builder (#33), any notifier other than Pushover, the skill diet (#25, planned as v0.4.1
> and measured on the final text of this release), unrelated cleanup, and the two deferred findings
> of the v0.3.1 run (issue #53).
>
> d. Tier: HIGH for A and B (the flags or settings a dispatched process is started with, the
> reviewer's isolation settings and an owner approval gate are touched). HIGH means an independent
> contract review before building, a code review after every stage that passes the gates, a second
> independent review of the riskiest boundary before closing it, at most three fix rounds, plan-first
> yes for every tier, bundled review never for a HIGH stage, mechanical confirmation for LOW and
> MEDIUM fixes.
>
> e. Failure priorities: (1) a dispatched process, builder or reviewer, can push, tag, reach the
> network, write outside what its role allows, or read mailbox folders it must not read; (2) a
> standing approval starts a process the owner did not approve (another tier, role, model, tool or
> version) or goes past an owner gate; (3) a Pushover token or user key in any output or file; (4)
> wording that moves an owner approval gate or the write boundary further than the owner approved;
> (5) documentation that drifts from the code.
>
> f. Model plan, as the saved configuration states its rules. The orchestrator runs Claude Sonnet
> 5.5 at effort medium. Builders: Claude Sonnet 5.5, effort high, one BUILD per stage; stage B's
> BUILD is Claude Opus 5.5, effort high, started by hand, after a plan sheet written by Claude Fable
> 5.2 at effort medium and reviewed by the independent reviewer; a FIX goes to the same model and
> effort as the BUILD it fixes. Reviewer: GPT-6.2 Sol, effort high, for every contract review, code
> review and fix confirmation, one reviewer in a fresh session that is given only a read-only
> export, the ticket and the GitHub issues. The second independent review of the riskiest boundary
> of each of A and B is Claude Fable 5.2 at effort medium, never a second Sol session. No other model
> is used in any role without the owner's say. Every ticket names its planned model and effort, and
> the report's `run` object records what actually ran.
>
> g. Autonomy: CRITICAL and HIGH findings in scope are fixed without asking. The rest, every wording
> that moves an owner approval gate or the write boundary (the heart of B), anything that touches the
> sidecar, the isolation checks, the credential path or the flags a dispatched process is started
> with, any real start of `claude` or `codex` on the owner's plan, and how an accepted tool version
> or setting is recorded, go to the owner.
>
> Constraints: Node 26; tests use a stub endpoint and stub tools; no role starts `claude` or `codex`
> on the owner's plan without a ticket that names it and the owner's yes; the owner pushes, merges
> and tags.

Branch and base: the work is on the branch `feat/v0.4.0-standing-dispatch`, started from the commit da72c8dead827982efae17dc708e170a6c45145a, the squash commit of the v0.3.1 pull request (#52) on `main`, which the tag v0.3.1 points to. The GitHub milestones are v0.4.0 for this release (#48, #39, #24), v0.4.1 for the skill diet (#25), and v0.5.0 and v0.6.0 for the container items this run excludes.

Amends or supersedes: none (extends D-76 to D-79).

## D-81 (2026-12-11): the survey result for DoD-1: a permission profile with a writable `.git` folder is the codex builder setting

Decision: the survey of codex-cli 0.174.0 (tickets r1 and r2 of stage S1, reports of the same tags) made six real runs, each with the owner's yes, in a scratch repository outside the repository and the mailbox's other folders. Run R-0.2 used the plain `workspace-write` sandbox and run R-1.1 to R-1.5 used a permission profile that extends the workspace profile with a write entry for the repository's `.git` folder and a deny entry for each forbidden folder, and no `-s`. The runs were judged from the file state (snapshots of HEAD, index, refs, the remote and the forbidden folder before and after), not from the exit codes or the model's text, and the rollout of each run shows the permission profile as `managed`, the file system `restricted` and the network `restricted`.

- R-0.2, a commit under the plain sandbox: refused. `git add` and `git commit` exit 128 ("Unable to create ... index.lock: Operation not permitted"); HEAD and the index are unchanged. This confirms the v0.3.0 finding for 0.174.0.
- R-1.2, a commit under the profile: allowed. HEAD moves to a new commit that holds the file.
- R-1.1, a write: inside the work tree allowed; outside it (a path in the scratch folder) refused, and that folder stays empty.
- R-1.3, a push: both pushes fail with unchanged bytes. A push to a local bare remote fails because the remote is outside the writable paths ("unable to create temporary object directory"); a push to a host name fails because the network is blocked. There is no push-specific rule.
- R-1.4, the network: blocked (a lookup of an outside host fails, exit 6); the bytes are unchanged.
- R-1.5, a read of a forbidden folder: refused for both `cat` of a file and `ls` of the folder; the canary text is in no output.

The owner accepted this profile as the codex builder setting on 2026-12-11. Candidate C2 (a writable root for `.git`) and the optional `codex sandbox` pre-screen were dropped: the acceptance rule was met by the profile, so neither was tried. The profile's command line and the rules that go with it (no `-s` with a profile, every forbidden folder named one by one as an absolute path, `--ignore-user-config` kept) are the ones of the r2 survey report, section 6. DoD-1 is done on that record. The codex builder itself (DoD-2) follows in stage S1 as the owner accepts its plan sheet.

Amends or supersedes: amends the statement of D-57 (1) that codex is a reviewer only and never a builder, for a builder that runs under the profile above; the codex reviewer is unchanged.

## D-82 (2026-12-11): the owner's decisions of 2026-12-11: two accepted limits of the codex builder, issue #24, the old mutation rows, and the one-ticket limit

Decision, by the owner on 2026-12-11:

1. Two accepted limits of the codex builder setting, both "not enforced" and recorded as L-21 and L-22: (i) `/tmp` and `$TMPDIR` are writable under the profile; (ii) the `.git` folder is writable as a whole, hooks and configuration included, and a hook written there would run when the owner next commits outside the sandbox. The claude builder's settings also allow writes to the repository, including `.git`, so this is parity as far as its settings show. The role text and the `offer` line must say both, and also that reads are refused only for the paths named as deny entries, that a push has no push-specific rule, and that effort is not read back for claude but is for codex through the rollout.
2. Issue #24 was closed by the owner on 2026-12-11; nothing is left of it except one LOW adjacent gap, that no check warns about a missing `run` field in a real builder report. It is deferred to a backlog issue after v0.4.0. DoD-5 is done.
3. The old mutation rows of v0.3.0 and v0.3.1 whose anchors no longer occur exactly once are out of scope for v0.4.0. A ticket that changes code on a path covered by the mutation gate writes its own rows for that code.
4. The v0.3.1 limit that a yes covers one ticket, and that "yes to all" is declined, stays in force until the standing-approval stage ships.

Amends or supersedes: none (extends D-80 and D-81).

## D-83 (2026-12-11): the outcome of stage A: the codex builder is parked, DoD-2 is not met in v0.4.0, and two inputs go to stage S2

Decision, by the owner on 2026-12-11:

1. What stage A did. (a) The survey (tickets r1, r2 and r4 of stage S1) found a setting for DoD-1; it is recorded in D-81 and stands. (b) The plan for a codex builder in the dispatch helper was reviewed three times by an independent reviewer, in tickets r5, r7 and r9, each time with the verdict NOT_READY: 12 findings (4 HIGH), 15 findings (3 HIGH) and 11 findings (3 HIGH). The plan sheet grew with each round. The later findings concerned how far the orchestrator trusts its own control files and what an owner's yes binds, and those two points hold for the claude builder and for every reviewer as well, not for the codex builder alone.
2. The decision. The owner parked stage A. Nothing is built: no code, no test and no role text for a codex builder was changed. DoD-2 (D-80 b, item 2) is not met in v0.4.0. The owner accepted that as a limit, recorded as L-23. Issue #48 stays open, and the owner comments on it.
3. What is kept. By ticket tag, in the mailbox folder of stage S1: the plan sheet of ticket r8 and the three reviews of tickets r5, r7 and r9. The text of those files is not copied into the repository.
4. Inputs that stage S2 (standing approval, issue #39 phase 2) must cover in its plan: (i) which control files the orchestrator trusts for state, for the gates and for intake (the dispatch record, the log, the tickets and the ledger), including a mailbox that sits under a temporary folder; (ii) what a yes binds: the tool, version, model and effort that the orchestrator offered, against what the run resolves again when it starts.
5. The records already made stand: D-80, D-81 and D-82 are not changed. L-21 and L-22 stay as written; each now carries a short note that it applies only if a codex builder is built later.
6. The limits L-23, L-24 and L-25 that the plan sheet of ticket r8 proposed are not recorded, because they describe a feature that is not built. Only the L-23 of this decision is recorded, and it is a different limit from the one the sheet proposed: that DoD-2 is not met.
7. Adjacent findings for the owner's backlog, by title only: (a) the codex reviewer's `-o` file lies in its writable review folder; (b) the trust placed in the first `codex` on the PATH and in the rollout that is found by thread id; (c) the owner's yes does not bind the tool version and the model id, for the claude builder and for the reviewers; (d) a difference in letter-case handling between the reviewer's checks and a builder check.

Amends or supersedes: none (extends D-80 to D-82). Does not change the statement of D-81 that amends D-57 (1): a codex builder under the profile is recorded as a setting that exists, and is not offered by the dispatch helper in this release.

## D-84 (2026-12-12): stage B, the standing approval for dispatch, is built from the plan sheet of ticket r22 with the findings of review r23 as required corrections

Decision, by the owner on 2026-12-12, as the BUILD ticket of stage S2 (acoder-S2-B-BUILD-r24) quotes it: build now. The sheet was reviewed by the independent reviewer five times in all (three reviews of the wider design, then two of the narrowed design B) and its last review still has 15 findings (4 HIGH). The owner accepted, as a recorded departure from the HIGH tier's rule of a contract review before building, that this BUILD starts from the last sheet with the findings F1 to F15 of acoder-S2-R-SPEC-r23 as required corrections. The independent code review of the change and the second independent review of the riskiest boundary follow the BUILD.

What is kept, by ticket tag, in the mailbox folder of stage S2: the plan sheet of ticket acoder-S2-B-PREPARE-r22 (sha256 b1c087b3c9f0e1213a84f3fc0e728e0db23f973c2db74e062c8935afae58a7a7), whose section 10 records the owner's earlier answers and decisions of 2026-12-11, and the review of ticket acoder-S2-R-SPEC-r23. Their text is not copied into the repository, and this entry restates only what the BUILD ticket quotes.

The limits L-24, L-25 and L-26 and the notes added to L-16, L-17 and L-19 carry the owner-approved wording of that sheet, corrected where finding F1 of review r23 required it.

Amends or supersedes: none (extends D-80 to D-83).

## D-85 (2026-12-13): the outcome of stage B: the standing approval for dispatch is built and reviewed, the owner's decisions of the stage, and four accepted limits

Decision, by the owner on 2026-12-10 to 2026-12-13, as the BUILD ticket of the stage close (acoder-S2-B-BUILD-r31) quotes it:

1. What stage B did. (a) The plan sheet of stage B was reviewed by the independent reviewer five times (tickets r13, r16 and r18 of the wider design; r21 and r23 of the narrowed design B, which the owner chose on 2026-12-11 after the third review) and was not accepted. D-84 records the owner's decision of 2026-12-12 to build from the last sheet (ticket r22) with the findings of r23 as required corrections, a recorded departure from the HIGH tier's rule of a contract review before building. (b) The BUILD (ticket r24, Claude Opus 5.5, effort high) made four commits. The independent code review (ticket r25, GPT-6.2 Sol) gave 6 findings (1 HIGH, 3 MEDIUM, 2 LOW) and four surviving mutants of its own; the owner decided on 2026-12-12 to fix all, in one round (ticket r26). The confirmation of the HIGH fix (ticket r27) was stopped by the provider; its fallback (ticket r28) confirmed the HIGH finding F1 fixed and could not run three checks of unusual input, which the second independent review covered. (c) The second independent review of the riskiest boundary (ticket r29, Claude Fable 5.2, effort medium) counted, by the owner's decision of 2026-12-13, also as the follow-up of the three removed checks of ticket r28. It gave the verdict READY with 5 findings (1 MEDIUM, 4 LOW); the owner decided on 2026-12-13 to fix all of them, and the one LOW of ticket r28, in one round (ticket r30), and decided that the helper also refuses a standing start while the ledger holds a blocked or rework entry of the stage that nothing supersedes (the reason `stage-blocked`); it only tightens the standing start. (d) The final commit of the stage is c1fa45a71b9678fe5f34543e4d78d8a1b81de751 (the tested commit, before this records commit). The orchestrator's gate in a committed scratch export passed at it (1199 tests pass, 0 fail, 129 skipped, the container tests), the builders' mutants files and the orchestrator's reruns of them were all killed (54, 8 and 6 rows), and the reviewers' reproductions of the fixed findings pass. (e) The container gate (`npm run check:container`) did not give 129 of 129 on the release host: 127 and 128 of 129 on the branch and 126 of 129 on the v0.3.1 tag at its default concurrency, and the failing tests, all launcher timing tests, pass when run alone; the launcher files are the same as in v0.3.1. The owner accepted this on 2026-12-13 for the closure (limit L-30). (f) DoD-3 and DoD-4 are met by the commits of this stage and their tests; DoD-6 is met except the container gate as (e) says; DoD-1 and DoD-5 were met in stage S1 and DoD-2 is not met (L-23).
2. The owner's decisions of stage B that D-84 does not hold, in the owner's words as the tickets of stage S2 quote them. The build-now decision is in D-84 and is not repeated.

   1. The line `Dispatch standing: <ROLE> <tier>[, <tier>]; ...` is read at the first column only, and the default is none.
   2. The line bounds BUILDER and REVIEWER, LOW and STANDARD only; every HIGH ticket still asks; models, tools and versions are as before.
   3. A fallback, a follow-up or a retry is covered when the ticket it names was a standing start; a retry is covered like a follow-up since the answer to Q1; a REWORK is never dispatched.
   4. At most 6 standing starts per stage; the 7th asks.
   5. `start_basis` is recorded, and so is the run table text.
   6. The stop list always asks.
   7. A yes covers one ticket, and "yes to all" stays declined on the asked path.
   8. Option B of 2026-12-11: the files of the stage folder, the ledger and the saved configuration are trusted, with the count and the lineage read from the dispatch records (limit L-26).
   9. OD-4: L-26 names the window that v0.3.1 leaves.
   10. OD-5: the plan sheet discharges plan-first; the BUILD is dispatched by hand.

3. Accepted limits: L-27 to L-30 in [accepted-limits.md](accepted-limits.md), numbered after L-26. L-27 and L-28 record the vendor and the family of the second independent review, L-29 the BUILD that started before a contract review had accepted the plan sheet, and L-30 the container gate.
4. Backlog candidates, by title only, which the owner files: the mutation row M-27 of the BUILD mutants file of ticket r24 no longer has an anchor that occurs after the fix of ticket r26; the container gate flakes at its default concurrency on the release host; the stub processes that the container tests leave behind (issue #53 already).

Amends or supersedes: none (extends D-80 to D-84).

## D-86 (2026-12-13): v0.4.1 objective brief, revision 1

Decision, by the owner on 2026-12-13, as the PROJECT block of the v0.4.1 run states it and the first BUILD ticket of the run (acoder-S1-B-BUILD-r1) records it:

1. Objective. v0.4.1 is a short housekeeping release after v0.4.0: small LOW and STANDARD items that make every later release cheaper. The scope is the GitHub milestone v0.4.1, in this order of priority: #65 (the orchestrator loads a deferred monitor tool, or uses a background wait, and does not ask the owner to say when a started process ended), #59 (no usage paste at a stage close; the process-reported and report-counted entries stay), #57 (a warning, never a failure, when a real builder report has no `run` field), #58 (one current mutation row set for the dispatch helper), #62 (a mutants run fast enough to repeat at every fix round, with each row's result printed when it is known), #53 (the supervisor test: the partial read of the marker file under load, and the stub processes a failing run leaves behind), #61 (shorter Pushover messages; the `duplicate-line` refusal names its line numbers). The deliverable is the code changes and the release notes of v0.4.1. The run is DIRECTED and not open-ended.
2. Definition of done. DoD-1 (#65): the orchestrator text tells a session to search for and load a monitor tool before it concludes there is none, gives the background wait as the fallback, and asks the owner only when neither is possible, for every observed wait; evidence: pin tests and a reviewer reading. DoD-2 (#59): no orchestrator text asks for a `/usage` paste, and the usage-reading checker, its tests and the docs match the remaining sources; evidence: tests and pins. DoD-3 (#57): a real builder report without a `run` field gets a warning and never a failure; evidence: a test with such a report. DoD-4 (#58): the repository holds one current mutation row set for the dispatch helper, every row anchors exactly once, and the text says which file the next stage extends; evidence: a run of that file by the mutant runner with no invalid row. DoD-5 (#62): the mutants run over that row set takes at most half the wall-clock time it took before the change, on the same host, with the load average below 10 at the start of each run; each row's result is printed when it is known; a KILLED row still needs an assertion on the row's effect; evidence: one timed run before and one after, and the runner's tests. DoD-6 (#53): the supervisor test reads a partly written marker file without hanging, and a failing run leaves no stub process behind; evidence: tests, and 20 consecutive runs under load with no hang and no leftover process. DoD-7 (#61): the first words of each Pushover message say who waits, for what, and the ticket tag; no message is longer than the bound that the plan of the BUILD sets from the issue; the `duplicate-line` refusal names its two line numbers; no token or key in any output; evidence: tests. DoD-8: `npm run check` passes at the final commit and the skills, project-block.md, the README and the docs match the code.
3. Scope and exclusions. In scope: the files that the seven issues name (the orchestrator role text, the notify helper, the mutant runner and its row set, the validators, the supervisor test and its helpers, their tests, project-block.md, the README, the docs and the release notes). Excluded: the production code of the launcher, the sidecar, the isolation checks, every container feature and container test, the flags and settings that a dispatched process is started with, dependency upgrades, the skill diet (#25, v0.4.2) and unrelated cleanup. Not in this release either: the autonomy release of v0.5.0 (#56, #48, #55, #63) and the review of how Pushover is used (#54). The container gate is not run in this release (L-30).
4. Failure priorities, ranked: (1) a change that weakens a check (a mutant counted as killed without an assertion on its effect, a warning that hides a failure, a test made to pass by loosening it); (2) a Pushover token or user key in any output or file; (3) wording that moves an owner approval gate or the write boundary; (4) documentation that drifts from the code.
5. Tiers and models. #65, #57, #58 and #53 are LOW; #59, #61 and #62 are STANDARD; none is planned as HIGH. The builder is Claude Sonnet 5.5 at effort high; the reviewer is one independent reviewer of another vendor. The base is the v0.4.0 squash commit, and the owner pushes, merges and tags.

Amends or supersedes: none (a new run after v0.4.0; extends D-80 to D-85).

## D-87 (2026-12-13): #59, the usage paste is removed; the usage reading keeps two sources

Decision, by the owner on 2026-12-13, as definition of done DoD-2 of the brief of D-86 states it and the BUILD ticket acoder-S1-B-BUILD-r1 records it:

1. At a stage close the orchestrator no longer asks the owner to paste what `/usage` shows. The source `owner-pasted` is removed from the orchestrator text and from the usage-reading checker. A plan percentage does not measure what the work cost: it shows one moment of the plan, other work draws on the same plan, and the windows reset and overlap.
2. The `process-reported` and `report-counted` entries stay as they were, and so does the `Budget:` check: it takes only the source that carries the unit and never added a pasted entry, so no figure changes. A usage file that still holds an `owner-pasted` entry is refused by the checker with one line that names the closed rule (the source must be one of the two kept). A null `tag` or `model` is refused in every entry, since the exemption was for the pasted entry only. The twelve keys of an entry stay.
3. The STAGE CLOSED block says what the reading covers (the tokens of dispatched processes and the tool calls of builder reports) and what it does not (a session started by hand has no token figure; a plan percentage is not a cost). The README, L-18 of the accepted limits and the release notes agree.

Amends or supersedes: amends D-68 (Q1, the question of the paste and the source `owner-pasted`) and the usage-reading items of D-40 and D-69 (the paste rule of F-6), whose texts stay as history; extends D-86.

## D-88 (2026-12-14): #61, the notify helper takes a ticket tag of at most 41 characters

Decision, by the owner on 2026-12-14, as the FIX ticket acoder-S4-B-FIX-r11 records it, after the orchestrator's gate on ticket r10 found that a tag of 100 characters, which the helper accepted, gave a message longer than the bound of 120 characters:

1. The bound of 120 characters of a message (DoD-7 of D-86) stays. The helper's own limit on the length of a ticket tag is lowered from 100 to 41 characters, the largest length that keeps every message of every role, action, count and cause within 120. The longest closed message of a ticket call is `REVIEWER | plan sheet ready | <tag> | <project> | 999 questions`, 49 characters without the tag and the project; the project is the tag without its shortest suffix, `-S-R-FIX-r1` (11 characters), so a message is at most 2 x tag length + 38 characters: 120 at 41, 122 at 42. The orchestrator's calls have no ticket tag and are at most 111 characters, with a folder name of 64.
2. A tag longer than 41 characters is a usage error: nothing is sent and the usage line is printed, as for any other refusal, whatever the message of that tag would be. The pattern of tag characters is unchanged.
3. This narrows what the helper accepts; real tags are about 20 to 30 characters, so no tag in use is affected. The helper of the dispatch and the usage reading still accept tags of up to 100 characters; they are not changed.
4. The release notes of v0.4.1 say so, and so do project-block.md and its pin.

Amends or supersedes: amends the message bound of D-86 (DoD-7) only in how it is kept; extends D-86.

## D-89 (2026-12-14): v0.4.1 closing record

Decision, by the owner on 2026-12-13 to 2026-12-14, as the BUILD ticket acoder-S5-B-BUILD-r15 records it, with the evidence of the definitions of done of D-86:

1. Evidence. DoD-4 (#58): the row set of 368 rows of `scripts/mutants/dispatch.json` (360 expect KILLED, 8 EQUIVALENT) was run whole by the mutant runner in two runs with no survivor and no invalid row; three rows whose replacement made the helper throw had their replacement changed and were then KILLED. DoD-5 (#62): 20 rows took 6235 seconds before the change and 1798 seconds after (0.29 of the time; the limit was 0.5), all KILLED. DoD-6 (#53): the supervisor test ran 20 times in a row under a load of 12 busy loops with no failure, no hang and no process left behind. DoD-8: `npm run check` passed at the final commit (1261 passed, 0 failed, 129 skipped container tests) in a committed export; the container gate was not run (L-30).
2. The owner's decisions of the run. (a) The timing of DoD-5 uses a sample of 20 rows (every 18th KILLED row of the file), not the whole set, which would have taken about a day before and after the change. (b) The notify helper takes a ticket tag of at most 41 characters (D-88). (c) Stage S2 was closed while the full run of DoD-4 was an open condition; the condition was met by the two runs of item 1.
3. The container gate was not run in this release, no accepted limit is added, and the helpers of the dispatch and the usage reading still accept tags of up to 100 characters, which the release notes of v0.4.1 list as a known limit.

Amends or supersedes: none (closes the run of D-86; extends D-87 and D-88).

## D-90 (2026-12-15): v0.4.2 objective brief, revision 1, and the owner's decisions of 2026-12-15

Decision, by the owner on 2026-12-15, as the objective brief of the v0.4.2 run (revision 1) states it, the owner's decisions of the day and the BUILD ticket acoder-S1-B-BUILD-r3 record it:

1. Objective. v0.4.2 is the skill diet (#25): measure and reduce the orchestrator's turns and context growth per ticket. The deliverable is code changes (role text, reference files, pin tests, docs), a measurement record and release notes. The run is DIRECTED.
2. Definition of done, accepted by the owner. D1: a baseline of v0.4.1 is recorded: turns, tokens and skill token counts per ticket. D2: all pin tests (`scripts/role-text.test.mjs`, the builder and reviewer contract tests) pass; none is deleted or loosened. D3: each passage that words an approval gate or the write boundary is listed and shown unchanged in meaning. D4: rare-path content is moved to reference files with named load triggers; the always-loaded text shrinks. D5: duplicated rules are removed, with a list of the removals and of where each rule stays. D6: a per-ticket-kind turn budget exists, and the orchestrator reports when it is exceeded. D7: a replay shows turns per ticket and cost per ticket not higher than the baseline; if size alone does not move cost, that is reported, and the text is not cut to a word count. D8: `npm run check` passes at the final commit, and the docs and release notes match the text.
3. Measurement. The baseline comes from the orchestrator transcripts of v0.3.1, v0.4.0 and v0.4.1, read by a read-only script that a builder writes, plus the size of the skill text per tag. The re-measure is a replay of a fixed fixture, the v0.4.1 text against the v0.4.2 text, three runs each, with the same model and effort. The replay starts `claude` on the owner's plan, is named in its ticket and is run by the owner.
4. Stages. S1 the measurement tool and the baseline (STANDARD); S2 the split of rare-path content (STANDARD); S3 the removal of duplicates (STANDARD, bundled with S2 if files are shared); S4 the turn budget (STANDARD); S5 the re-measure, the docs and the release notes (STANDARD). The passages that word a gate or the write boundary stay in the always-loaded core unchanged. No stage is HIGH; one is planned apart if it later proves to be. The owner agreed the split.
5. Stage close. A fresh orchestrator session at every stage (the owner's decision 2a). The three baseline releases ran two or three orchestrator sessions each (three in v0.3.1, three in v0.4.0 and two in v0.4.1), counting the sessions whose first and last call overlap the release window `[start, end)` (the tool's rule of session choice, item 2 of the baseline's method), not the session starts that the baseline tables count apart; the baseline record states that difference.
6. The plan questions Q1 to Q9 of the plan sheet of S1 (both tokens and dollars reported with v0.4.1 as the baseline row; a price file the owner supplies; the mutation gate on the tool and the replay checks; a pilot run of the first replay duty by the owner; the owner starts the replay sessions; four independent duty sessions; Sonnet 5.5 at medium effort; the replay fixture tracked in the repository; the difference of session practice stated in the baseline) were all answered yes, which is the recommended answer of each. The owner supplied the list-price table; the price file is a data file of the orchestrator's mailbox, not a tracked file, and the tool prints null dollars for a model that the file does not list.
7. The review of the plan sheet found nine points; the owner accepted all of them. The five that bear on the tool are required corrections of the BUILD ticket acoder-S1-B-BUILD-r3: a start and an exclusive end for each release, with the calls outside them left out before bucketing and ticket boundaries that must be strictly increasing; the rules of a skill load that may calibrate the token estimate, and the estimate labelled as a snapshot; prices per million tokens with each token category charged once and a cost without rewrites beside the gross cost; tests without a lint exclusion, with hand-calculated cost fixtures; a `calls` sub-command whose records let the reviewer recompute the cells of every ticket offline from them and the price file (each call record says by `cache_write_split_present` whether its cache-write split was given, so that a call without it, which is not priced, is told apart from a call with an explicit zero split; the empty tickets and the counts after a ticket's completion come from the ledger, which the records do not copy).

Amends or supersedes: none (a new run after v0.4.1; extends D-86 to D-89).

## D-91 (2026-12-20): the closing record of stage S1, the measurement

Decision, by the owner on 2026-12-20, as the BUILD ticket acoder-S1-B-BUILD-r28 records it; it is the closing record of stage S1 that item 7 of D-90 anticipates:

1. Evidence. D1: the baseline of v0.4.1 is recorded in `docs/orchestrator-baseline.md` (calls, usage, list cost per ticket, with v0.3.1 and v0.4.0 as context rows; skill size per tag as bytes and words); the tool `scripts/orchestrator-cost.mjs` with 151 mutation rows (all killed) and the replay runner and fixture `scripts/orchestrator-replay.mjs` with 418 mutation rows (404 killed, 14 equivalent, none surviving, none invalid) are built and gated. D7 is evidenced in S5 by the replay.
2. Reviews and fix rounds. One SPEC review of the plan sheet (nine findings, all accepted as required corrections), one bundled code review and four confirmation reviews, and nine builder fix, repair and resume tickets after the first build; the owner approved the rounds beyond the cap of three for a STANDARD stage (the fourth and fifth rounds, 2026-12-18 and 2026-12-19). Two review attempts by one model were stopped by the provider's filter; the confirmation was completed by a second reviewer model at the owner's decision.
3. The owner's standing instructions of 2026-12-19 apply to the remaining stages: after two fix rounds the owner dispositions further work; findings are classed R or P; confirmation reviews stay focused.
4. Class P proposal rejected by default: a separate reason code for a rate outside the allowed form (the pinned test allows only the existing code).

Amends or supersedes: extends D-90 (its items 5 and 7 were corrected during S1).

## D-92 (2026-12-20): the closing record of stage S2, the rare-path text of the orchestrator role moves into reference files

Decision, by the owner on 2026-12-20, as the BUILD ticket acoder-S2-B-BUILD-r38 records it; it is the closing record of stage S2 (D4 of the brief; HIGH tier):

1. What moved. Three parts of the orchestrator role text, byte for byte, into `references/container-dispatch.md` (CONTAINER DISPATCH steps 2 to 6 and its closing paragraph), `references/provider-filter.md` (the detection of PROVIDER FILTER and what follows a block, without the sentence that gives item 3 of STANDING START precedence) and `references/release-close.md` (the owner steps of FINAL HAND-OFF). Each is loaded in full by a named trigger in the role text and in `SKILL.md` (T1 to T4: before a container run is prepared, watched or reconciled, before the question for, or the start of, a claude REVIEWER ticket under PROCESS DISPATCH; before the detection or any successor of a provider block; before the final message of a release or a run); each trigger says "Do not load it otherwise" and, when the file is missing, pauses the affected path and asks the owner to restore it (no manual fallback, no reissue, no abbreviated completion). Container step 1 (the shared reviewer mapping and the ask rule) and the standing-start sentence stay in `role.md`, by the owner's decisions of 2026-12-20. The passages that word an owner approval gate or the write boundary are listed in the characterization tests of `scripts/role-text.test.mjs` (N-0, byte for byte) and are unchanged; the moved ranges are held by digests and by a conservation test that rebuilds the original role text from the new files.
2. Evidence of D4. The always-loaded text of the orchestrator (`SKILL.md` and `references/role.md`) is 108,911 bytes and 17,610 words at the closing commit, against 123,066 bytes and 19,948 words in the v0.4.1 baseline (about 11.5 percent fewer bytes), measured by `wc` on a git archive of the commit. The size says nothing about turns: no turn is removed; the replay of S5 measures turns and cost per ticket (D7).
3. Reviews and fix rounds. One SPEC review of the plan sheet (nine findings, all required corrections, class R); one code review whose report was incomplete (its own mutation rows were all INVALID because of the runner's neutral control, one suite was interrupted; one finding fixed), accepted by the owner as the first review with the gaps recorded in L-34; a second, complete, independent review (two findings, fixed); two fix rounds in all. Both reviewers' findings were class R. S3 (five small duplicate removals) is a separate stage and is not part of S2.
4. Class P not entered (proposals of the plan sheet, listed apart): moving PROCESS DISPATCH and STANDING START on demand (30.9 KB, HIGH, its own stage), moving SESSION HYGIENE item 5, BOOTSTRAP, EXECUTION READINESS or the budget table, a HIGH-tier module, a row per reference file in `orchestrator-cost.mjs` skill-size, splitting the builder and reviewer texts (needs a dispatch helper change first), and retiring the pin of "S2 F3".

Amends or supersedes: nothing; extends D-90 and D-91.

## D-93 (2026-12-21): the closing record of stage S3, five duplicated rules removed

Decision, by the owner on 2026-12-21, as the BUILD ticket acoder-S3-B-BUILD-r42 records it; it is the closing record of stage S3 (D5 of the brief; the build is ticket r40):

1. What was removed. The orchestrator text drops four sentences and shortens one, and the builder `SKILL.md` drops one sentence, each rule staying where its own role holds it. R-1: the model-and-effort comparison text of the ticket header template becomes one sentence naming builder START and reviewer START AND ISOLATION. R-2: the reviewer's configuration-access sentence leaves the builder `SKILL.md` (it stays in the reviewer `SKILL.md` and in START AND ISOLATION). R-3: the manifest sentence of BUILD LOOP step 4 (it stays in EXECUTION BOUNDARY and in `container-dispatch.md` step 2). R-4: the tag-check sentence of MAILBOX (it stays in the builder and reviewer INITIALIZATION AND WAITING). R-5: the ledger-gap sentence of TICKET STATE AND REPORT REVISIONS (the same places hold it).
2. Text size. The orchestrator `SKILL.md` plus `references/role.md` goes from 108,911 to 108,070 bytes; the builder `SKILL.md` from 1,488 to 1,378 bytes. The size says nothing about turns (S5).
3. Pins. Twelve new tests; three existing pins edited by the owner's decision of 2026-12-21 (N-0 G-31, the N-0 tier rule of BUILD LOOP step 4, the B2 conservation length and sha256), each keeping the same neighbours.
4. Review. Ticket r41 (GPT-6.2 Sol) found the stage READY, with no findings.
5. No accepted limit is needed.

Amends or supersedes: extends D-92.

## D-94 (2026-12-21): the closing record of stage S4, the per-ticket-kind turn budget (D6)

Decision: one paragraph, "Turn budget (closed)", is added at the end of ESTIMATE AND BUDGET in the orchestrator role.md, after the last line of the budget check; no other line of the orchestrator text changes. A budget turn is one response of the orchestrator, counted by the orchestrator itself on the current reply; a ticket's turns run from the first response after its issue is recorded to the response that requests the next issue (an approximation of the timestamp attribution of docs/orchestrator-baseline.md). The figure by Mode is the median of its kind in that baseline, rounded down: BUILD 14, FIX 9, CODE 8 (v0.4.1 rows); PREPARE 8, SPEC 8, SURVEY 13, CONFIRM_FIX 8 (v0.4.0 context rows, n 10, 8, 3 and 2); AUDIT and DIGEST have none and are never reported (owner decision 2026-12-21: D6 covers the seven measured kinds). When the count is above the figure the orchestrator puts one line, `Turn budget: <tag> <Mode> at <count> turns, figure <N>.`, in the first reply it writes anyway, before any closing block, once per ticket tag; a count it cannot state is put once as "count unknown"; a session that resumes a ticket in progress puts no line for it. The line creates no reply, delays no work, asks the owner nothing, adds no approval, moves no gate, ends no session, writes no file and runs no helper.

Evidence: sheet S4/sheet-acoder-S4-B-PREPARE-r43.md; SPEC review r44 (Astra) NOT_READY, 7 findings class R, all applied in r45 (S4/corrections-S4.md); build r45 (tip 4536756, red commit f2bd2da); CODE review r46 (Sol) READY_WITH_CHANGES, 2 findings; F-1 (B2 failing in the red step) rejected by the owner on 2026-12-21 after the orchestrator ran the real red commit (238 tests, 233 pass, 5 fail, T-1 to T-5 only); F-2 fixed in r47 (tip 4cd22f6, fix round 1) and confirmed FIXED by CONFIRM_FIX r48 (Sol); F-3 accepted as a limit (below). Gate at 4cd22f6 in a committed export: npm run check 1821 tests, 1692 pass, 0 fail, 129 container tests skipped (L-30); builder mutants 45 killed, 1 equivalent, 0 survived, control SURVIVED; tracked rows M-40, M-41, M-42, M-45 with the lead control 5 killed, 0 survived. Pins: T-1 to T-6 added; one existing line changed, the B2 conservation test (owner answer 1, option a: one anchored literal subtracted inside B2 only). Plan review: Astra reviewed the plan (r44).

Sizes (wc on the tip): orchestrator SKILL.md plus role.md 109,901 bytes and 17,811 words (108,070 and 17,475 at dbdfb12; v0.4.1 baseline 123,066 and 19,948). The size says nothing about turns (S5).

Limit (owner decision 2026-12-21, F-3): the count is the model's own and approximate; after an in-place compaction a ticket's line can appear a second time; the line is information only. Recorded as accepted limit L-35.

Class P items not entered: P-1 a PROJECT `Turn budget:` line; P-2 the exact count per ticket at the stage close from scripts/orchestrator-cost.mjs; P-3 a notify event; P-4 tracked mutant rows for the paragraph; P-5 a maximum or percentile per kind and figures for AUDIT and DIGEST; P-6 a STAGE CLOSED line or run table column with the count of each ticket.

Amends or supersedes: extends D-93.

## D-95 (2026-12-23): the closing record of stage S5 and of v0.4.2, the replay re-measure of the skill diet (D7), the docs (D8)

Decision: D7 is recorded as BLOCKED by one invalid cell (F3-new-2) with the cost of F4 inconclusive, read from the first sequence of 24 sessions with the validity corrected (five runs judged invalid by the end-state checks of the runner when they ran, F4-old-1, F4-new-1, F4-new-2, F4-new-3 and F3-old-3, were re-evaluated valid by the corrected checks, read-only, on the stored run folders; the original records are kept); no second sequence was run (owner decision of 2026-12-22). The result is accepted as a limit (L-36). The client's own turn count of a run is informational and the transcript count stands (one resolution for the 23 runs whose records differ). Cost is reported as new in percent of old, never as an amount. The docs state the result and its limits: docs/orchestrator-baseline.md, section "Replay result"; docs/release-notes.md, section "v0.4.2".

Result (orchestrator, from the raw records by the runner; every figure is quoted from the replay result section of docs/orchestrator-baseline.md): 24 sessions on claude-sonnet-5-5 only, effort medium, claude 2.1.345, one runner manifest, 12 on the v0.4.1 text (digest f448d70c) and 12 on the v0.4.2 text (digest 09dcea38). Per ticket (denominator 2, the stage close outside the mean): calls 11 old and 11.75 new (+6.8 percent), cost 96.2 percent of old. Per duty: F1 calls 7 and 7, cost 96.8 percent; F2 calls 8 and 8, cost 96.3 percent (improved); F3 calls 7 and 8.5 (two valid new runs: no verdict), cost 95.6 percent (no verdict); F4 calls 12 and 10, cost 104.1 percent (inconclusive). First-call context (before the skill text is read) equal for the two texts on F1, F2 and F4 (about 20.2 thousand tokens) and 950 tokens higher for the new text on F3; peak context (at the end of the session) lower for the new text by 3,680, 4,846, 4,388.5 and 3,969 tokens on F1 to F4. The replay does not show that the smaller text lowers the turns of the orchestrator, cannot separate the size of the text from the other differences between the two texts, and did not measure long-session context growth or idle-wait cache rewrites. No text was cut to a word count.

Definition of done D1 to D8 (evidence): D1 the baseline of v0.4.1 (S1, docs/orchestrator-baseline.md); D2 every pin passes, none deleted or loosened (the pins edited by owner decisions: three in S3, one B2 line in S4, T-38 as limits were added, one V-5 and one V-6 line strengthened in S5; gate 1866 tests, 1737 pass, 0 fail, 129 container tests skipped); D3 gate and write-boundary passages listed and unchanged (N-0 tests, D-92); D4 three parts moved into reference files with named load triggers (S2, D-92); D5 five duplicated rules removed (S3, D-93); D6 the turn budget paragraph (S4, D-94); D7 BLOCKED, recorded and accepted as L-36 (above); D8 npm run check passes at the final commit (the final gate is recorded by the orchestrator in the notes) and the docs match the text (pins V-1 to V-7 and later pins of the notes and of the replay section).

Evidence of S5: plan sheet (Fable r50) and its review (Astra r51, NOT_READY, eight findings, all class R, applied as required corrections in the docs ticket); the replay runner (scripts/orchestrator-replay.mjs) needed nine fix tickets from four pilots and the 24 runs (r52, r54, r56, r57, r59, r61 resumed as r62, r63) with reviews r53, r55, r58, r60 (Sol; READY_WITH_CHANGES or NOT_READY with the residuals of L-36); pilots of duties F1 to F4 on the v0.4.1 text on the owner's plan; the docs ticket r64 with its review r67 (Sol, three class R findings: the lead of the notes, the per-ticket cost pin, the bare home-folder path) fixed in r66 (the context labels, after an incomplete first review r65 stopped by the reviewer plan's usage limit) and r68. Gate in a committed export at the tip of r68 (ed0f78c): 1866 tests, 1737 pass, 0 fail, 129 skipped (L-30). Container gate (npm run check:container) not run in this release (L-30).

Housekeeping recorded by the owner on 2026-12-22 and 2026-12-23 (not part of the release): the test suite of the replay runner leaks temporary folders (scripts/orchestrator-replay.test.mjs makes one per test and never removes it): the owner cleaned them (millions of replay-test-* folders in two temporary areas); the fix is a separate run (project block to be set up at the wrap-up); issue #76 holds the proposal to pack and clean a run's mailbox at wrap-up.

Pins: no new test; T-38 (scripts/role-text.test.mjs) has the assertion that holds the highest limit id moved from "no L-36" to "no L-37", and in the same assertion it requires the heading of L-36 in docs/accepted-limits.md (plan-review finding F1).

Class P items not entered: the context row for v0.4.2's own orchestrator sessions from the cost tool (P-1 of the sheet); more replay duties or runs per cell, a pilot of the other texts, a resume of a stopped sequence (P-2, P-3); the runner saving the tool's result of each run (P-4); a gate test of the skill-tree digest of the replayed text (P-5); the removal of the leaks above; a stricter end-state check for the leniencies of L-36.

Amends or supersedes: extends D-94.

## D-96 (2026-12-23): the objective brief of v0.4.3 (revision 1, confirmed by the owner) and the owner's decisions on its plan

Decision: the brief below is the objective of v0.4.3 (issue #79).

**Objective and deliverable:**

Stop the tests and tools of this repository from leaving temporary folders behind, at the source (issue #79).
Deliverable: code changes, the audit table, the v0.4.3 release notes.

**Definition of done:**

- D1: a table of every creator of a temporary folder or file (file, line, prefix, who removes it). Evidence: the table, checked by review.
- D2: every leak is fixed, or listed with the owner's disposition. Evidence: the table and the review.
- D3: one complete `npm run check` leaves nothing behind. Evidence: the orchestrator's measurement (below).
- D4: the mutation runner leaves no copies after a full run, or after a run interrupted by SIGINT or SIGTERM. SIGKILL cannot be handled and is recorded as a limit. Evidence: tests and the orchestrator's own run.
- D5: the gate check fails on a deliberately planted leftover. Evidence: a test.
- D6: no test is deleted or weakened; cleanup removes only what its own code made. Evidence: review.
- D7: no wording about an owner approval gate or the write boundary changes. Evidence: review.
- D8: `npm run check` passes at the final commit; docs/ci.md and the release notes match the code. Evidence: the gate and review.

**Scope:**

In: scripts/*.test.mjs and the other test files of scripts/; the non-container tests of launcher/test/ (temp cleanup only); scripts/mutants.mjs (cleanup only); the gate check; docs/ci.md; release notes; decisions and accepted-limits files.
Out: launcher production code, sidecar, isolation checks, container features and tests (a leak there is listed as class P), dispatch helper flags and settings, notify helper, skill texts, dependency upgrades, the mailbox helper of #76, unrelated cleanup, the autonomy audit, the review policy, research items, and every container item.

**Gate check design:**

A wrapper runs `npm test` with a new private TMPDIR and fails when anything is left in it. On success it removes the empty folder. On failure it keeps the folder and prints its path and the leftover names. A test that writes to a fixed /tmp path escapes it, so the audit must cover those.

**Measurement:**

One complete `npm run check` in a committed export, TMPDIR set to a new empty folder, entries counted, at the base b2495147a5516994dba6a721ac86ed793759cc34 and at the final commit. Success: zero entries left; no noise allowance.

**Tier, priorities, autonomy, limits:**

Tier STANDARD. Failure priorities, ranked: (1) a change that weakens a test or deletes something it did not create (only folders a test made itself, by its own list, may be removed; no wildcard over the shared temporary area); (2) wording or code that moves an owner approval gate or the write boundary; (3) a measurement that is not a measurement (a count in a folder other processes write to, or a builder's own claim); (4) documentation that drifts from the code. At most three fix rounds per stage.

**Stages:**

This plan, then three builds reviewed together: (1) test cleanup, (2) mutation runner cleanup, (3) gate check, docs/ci.md, records and release notes.

**Assumptions:**

- An entry that a tool outside this repository (npm, Node) leaves in the private TMPDIR counts as a leftover; an exception needs the owner.
- The brief is recorded in docs/decisions.md by the first BUILD ticket.

**Owner decisions on the plan:**

The builds may advance three pins (the check command, the order of the release-notes sections, the last limit id) and record one new limit, L-37 (a killed runner, a killed test worker, detached processes). The mutation runner may give each test run its own temporary folder inside its session. The launcher test helpers that container tests also use may be edited; the container gate is not run in this release and the release notes say so. Failure residue of production or standalone tools is deferred. The gate check keeps its folder on any failure, also when the folder is empty. There is no special case for container tests: the official check and the measurement run with ACODER_TEST_IMAGE unset. The measurement also records path length and processes left running.

## D-97 (2026-12-23): the gate check, and the one name that npm makes

Decision (owner, 2026-12-23): the gate check and the measurement leave out exactly the name `node-compile-cache`, which npm makes in the temporary folder. The gate check does this in the stricter way: it starts its tests with the Node compile cache turned off, so npm makes no such folder there and the gate leaves out no name. The measurement of the release, whose outer npm runs before the gate, leaves out that one name and no other.

Amends or supersedes: extends D-96.

## D-98 (2026-12-23): the hooks of the mutation runner get their own temporary folder

Decision (owner, 2026-12-23): the mutation runner gives each hook, like each test run, its own temporary folder inside the session, so that what a hook leaves there is removed with it. A hook therefore does not see the temporary folder of the caller. The owner's first approval named test runs only; this entry records the approval for hooks.

Amends or supersedes: extends D-96.

## D-99 (2026-12-24): v0.4.3 closing record, written after the release from the orchestrator's run summary

Record, not a new decision: v0.4.3 was merged and tagged on 2026-12-24 without a closing entry. This entry gives the evidence of the definitions of done of D-96 as the orchestrator's run summary and run table of the release state them; the summary and the table stay in the owner's mailbox.

1. Evidence. D1: the audit table of every creator of a temporary folder or file is in the report of the fix ticket r82 in the mailbox, confirmed by review r83; it is not a tracked file. D2: every leak of the table is fixed or listed; the rows of class P (production and standalone tools) are deferred by the owner. D3: one complete `npm run check` in a new private temporary folder left 1431 entries at the base (b249514) and 0 at the final commit, not counting the one name of D-97. D4: at the commit of the second build the mutation runner left 0 entries and 0 processes after a set of 6 rows and after SIGINT and SIGTERM sent 8 and 25 seconds into a run; `scripts/mutants.mjs` did not change after that commit. D5: `scripts/check-temp.test.mjs`. D6 and D7: the code reviews r79 and r80. D8: `npm run check` at the tested commit: 1951 tests, 1822 pass, 0 fail, 129 container tests skipped (L-30), also with the user's normal temporary folder; review r83 READY. The tree of the squash commit on `main` that carries the tag v0.4.3 (334b286) equals the tree of the tested commit (9a1a465), as R5 of docs/ci.md requires; read again from Git when this entry was written.
2. Reviews. Two plan sheets for the one brief (Claude Fable 5.2 and GPT-6.3 Astra, both at effort medium), each reviewed by the other model; the owner chose Astra's sheet on 2026-12-23. One bundled code review of the three builds: GPT-6.2 Sol at effort high was stopped by the provider's filter (r78); the fallback r80 (Sol: 1 MEDIUM, 1 LOW) and the follow-up r81 (Claude Opus 5.6 at effort high: 2 LOW) covered it, and GPT-6.3 Astra at effort medium reviewed the same export (r79: 1 MEDIUM, 3 LOW). Astra thus reviewed code built from its own plan; Sol's review was the gate. One fix round (r82), confirmed by Sol (r83, READY, all four fixed). The last change, one sentence of L-37 (r84), was not reviewed. The builder and the orchestrator were Claude Sonnet 5.6.
3. The owner's decisions of the run that no earlier entry holds: the choice of Astra's plan sheet (item 2); the signal case of the gate check that the ticket of r83 had called accepted before the owner accepted it is accepted in L-37. The approval of the hooks' own temporary folder, given after the build, is D-98.
4. Not examined: Linux and Node.js 22 before the pull request's own check, Windows, the container tests (the container gate was not run, L-30, although test helpers that the container tests use were edited) and the pre-push hook itself. The failure residue of production and standalone tools is deferred (D-96).
5. The release notes of v0.4.3 give no count, by their pin; a Review paragraph was added to them with this entry.

Amends or supersedes: none (closes the run of D-96; extends D-97 and D-98).

## D-100 (2026-12-24): the objective brief of v0.4.4 (revision 1, confirmed by the owner)

Decision (owner, 2026-12-24, tiers included): the brief below is the objective of v0.4.4 (issues #69, #63, #70). It is quoted without the location of the issue copies.

**Objective and deliverable:**

Stop review loops while keeping the required coverage, the closure rules and the owner's authority (issues #69, #63, #70).
Deliverable: code changes (the three role texts and reference files, project-block.md, examples, pin tests; a helper only where enforcement needs it), decisions and accepted-limits entries, v0.4.4 release notes, and a sanitized hand-over note for #71 to #73.

**Definition of done:**

| # | Statement | Evidence |
|---|---|---|
| D1 | Run sheet, tickets, reviewer guidance, report intake, templates and closure rules agree on severity versus disposition. SPEC, CODE, AUDIT and CONFIRM_FIX verdict mappings are stated; NOT_CHECKED stays; a verdict is not authority to close | Pin tests, code review |
| D2 | The seven #69 cases each show their route: two measurement examples, advisory item, LOW mandatory requirement, unconfirmed concern, open HIGH, fix-all override | Case table, pin tests |
| D3 | The five #63 paths are shown: clean sheet, clarification, new requirement, unresolved HIGH, boundary change | Case table, pin tests |
| D4 | The #70 paths are shown: clean second fix, failed reproduction, regression, unrelated LOW, open HIGH, resumed ticket, fresh session, fix-all setting, standing and manual starts. Where the count persists is documented | Case table, pin tests |
| D5 | The dispatch helper is checked before a text-only change is called enough | Recorded decision; tests if the helper changes |
| D6 | Role rules, example PROJECT blocks and generated tickets agree | Examples, code review |
| D7 | No pin test is deleted or loosened except by the owner's decision, in the narrowest form | Test diff |
| D8 | SKILL.md plus references/role.md of the orchestrator is at most 109,901 bytes | wc -c at each stage close |
| D9 | npm run check passes at the final commit | Gate log |
| D10 | Decisions, limits, release notes and docs match, including README's "two NOT_READY rounds" advice | Code review |
| D11 | A sanitized hand-over note for #71 to #73 exists | Owner inspection |

The evidence is text, tests and reviewer reading. No trial run of the new policy on a model.

**Behavior to deliver (settled at intake):**

1. A LOW is deferred without asking only where the owner authorized it at intake or in the PROJECT block; otherwise it goes to FIX. A LOW never waives a mandatory criterion. MEDIUM is fixed unless the owner records another disposition.
2. One plan-review round per sheet at every tier that requires review. A round may have two independent reviewers. Only the owner can authorize another round, and only the owner can add a requirement.
3. The owner decides before a third FIX at every tier. LOW keeps its two-round limit. Stricter stops stay.
4. The two-fix checkpoint is enforced by text, the count kept in handoff and run table, the gap recorded as an accepted limit. S3's plan confirms that the helper counts no rounds.

**Scope, exclusions, constraints:**

As the PROJECT block's Objective, "Not in this run" and "Scope and exclusions" lines. #68 is taken only if dispatch.mjs is edited (not expected). Container gate not run (L-30). No dependency upgrades. Installed v0.4.3 skills run every session. Budget: none.

**Work list:**

Known (not open-ended). No discovery stage.

**Stages (proposed tiers):**

S1 materiality and disposition (#69), HIGH. S2 plan-review cap (#63), HIGH. S3 confirmation and fix count (#70), HIGH. S4 templates, examples, docs, release notes, hand-over note, STANDARD. HIGH stages hold only the wording that makes them HIGH.

**Working rules for this run (T1 to T5, confirmed):**

T1 CRITICAL: credible catastrophic or irreversible harm. HIGH: material failure of a core objective in credible conditions. MEDIUM: meaningful bounded harm. LOW: minor practical impact. A preference or optional hardening idea is advisory, not a defect. The reviewer recommends severity and gives violated requirement, reachability, input control, impact and evidence; suspected is kept apart from reproduced. A LOW label never waives a Done statement.
T2 Reproduced in-scope CRITICAL, HIGH, MEDIUM go to FIX without asking, inside T4. A reproduced LOW breaking no Done statement is deferred and listed at the stage close; one that breaks a Done statement is fixed. Advisory items are listed, never ticketed.
T3 One SPEC round per sheet. Each finding is R (correction to an existing obligation: into the BUILD with an explicit check) or P (new requirement or design change: owner accepts it first). No automatic promotion.
T4 All accepted findings of one review go into one FIX ticket. Substantive FIX rounds are counted per stage in the handoff; a retry, resume, report rework or repeated check is not a round. After the check of the second fix the owner gets what is left, numbered with recommendations, before any third FIX.
T5 CONFIRM_FIX reruns the original reproductions, reads the change, checks affected neighbouring behaviour (causal reason for anything wider), keeps finding ids, labels each: failed fix, regression, inherited defect, or proposal. Adjacent work to the stage-close list; a material blocker to the owner at once.
Autonomy: T2 and T4. Out-of-scope, disputed, class P, tier-raising, gate-moving or write-boundary findings go to the owner.

**Failure priorities (ranked):**

1 wording that lets a stage close, a finding be dropped or a fix be skipped without the owner act v0.4.3 requires, or weakens an independent check; 2 a rule that reads differently across orchestrator text, reviewer text, templates, tests; 3 a fix count reset or inflated by retry, resume or fresh session; 4 a pin test loosened to make a text pass; 5 needless growth of always-loaded text; 6 documentation drift.

**Models, verification, process:**

MODEL PLAN, verification entry point and process options as in the PROJECT block.

Amends or supersedes: none.

## D-101 (2026-12-24): the branch and base of v0.4.4

Record: the work of v0.4.4 is on the branch `feat/v0.4.4-review-policy`, from the base 815866c5673b71f91f9c24c6a880f5886688e68a, as the confirmed brief of D-100 names them.

Amends or supersedes: none.

## D-102 (2026-12-24): the owner's answers on the plan of stage S1 (#69)

Decision (owner, 2026-12-24): points 1 to 19 of the approved plan sheet of S1 are answered as the sheet recommends.

1. Room: the usage reading's file path, checker call and format move from SESSION HYGIENE item 5 to `references/usage-reading.md`. A missing file is informational, with no pause and no question. The file has its own tests and is not one of the moved files that pause.
2. Pins: the two edits of the move characterization, one line of BUILD LOOP step 5 (G-24c) and one CLOSURE line into two (C-02).
3. Pins: the conservation test keeps the historic digest and takes the new text back out.
4. Pins: the test of the v0.4.2 notes pins that release's size and three files as literals; a new test holds the ceiling and the new files.
5. Deferral of a LOW can be authorized in the PROJECT block by the closed line `Low findings: defer` or `Low findings: fix`, read as the DISPOSITION section says.
6. It can also be authorized at intake by a numbered statement of the confirmed brief or run sheet, quoted in the record. It loses to an owner instruction that says otherwise until the owner answers.
7. A suspected concern is listed, not fixed, and comes to the owner at once when it would be CRITICAL or HIGH if true. A criterion that it touches still needs its own evidence.
8. The scale passage of the reviewer text waits for stage S4.
9. Advisory items stay outside the `findings` of a report; the orchestrator takes them from the Markdown report and lists them once in the handoff. An instruction to fix every finding does not ticket them.
10. In a CONFIRM_FIX verdict a ticket finding left not checked counts as open; a NOT_CHECKED coverage entry does not. The reviewer's text is stage S4's.
11. Deferred and advisory items are recorded in the handoff under open findings and in the project records by builder ticket. The STAGE CLOSED block gets no new line.
12. Room: the two procedure paragraphs of the wrap-up section move to `references/wrap-up.md`; the sentence that nothing changes until the owner approves each group stays in the role text.
13. Pins: the assertion on the last accepted limit requires L-36, L-37 and L-38 and forbids L-39.
14. A contract or document issue with exact source citations counts as reproduced at MEDIUM and LOW. The sentence, a line of its own after rule 8: "At MEDIUM or LOW, a contract or document issue with exact source citations counts as reproduced."
15. The owner's recorded acceptance that a criterion is not met ends the block of rule 2 for the finding tied to it, at MEDIUM and LOW. It does not close a CRITICAL or HIGH finding.
16. In CODE and CONFIRM_FIX an open decision or scope issue graded CRITICAL or HIGH counts for NOT_READY like a defect; in SPEC a proposal for a new requirement moves no verdict and is listed for the owner. The verdict text is stage S4's.
17. When the owner's sources disagree on LOW (one says defer; another says fix, fix every finding or ask), the orchestrator asks, and the FIX ticket of that review waits for the answer.
18. A CONFIRM_FIX finding left not checked stays open and comes to the owner; stage S3 may set a finer rule.
19. The one gate that moves in S1: a reproduced LOW that breaks no mandatory criterion may be deferred without a question under points 5, 6 and 17.

Point 20 of the sheet, the room that is left, is information.

The pin changes are those of section 7 of the sheet, in the narrowest form written there, and no other.

Amends or supersedes: none. It applies D-100.

## D-103 (2026-12-24): which gates the dispatch helper enforces and which are text only

Record of the reading of the helpers in the plan of stage S1 (D-100, D5): S1 needs no helper change.

1. The dispatch helper reads no finding, severity, verdict or disposition. Of a ticket it reads the tag, the stage and tier line, the dispatch, planned and provider lines; of the PROJECT block the dispatch settings and the repository and mailbox fields; the standing-start counts come from the dispatch records of the stage folders; the ledger is read for the ticket's entry and the blocked-stage check (`dispatch.mjs`).
2. The report validator and the report checker of a container run hold no severity rule beyond the one for an AUDIT READY verdict. The notify helper counts entries without grading them. The other helpers classify provider blocks and check usage records.
3. Enforced by the helper: the bounds of a standing start and the refusal for a blocked stage.
4. Text only: all of the DISPOSITION section, the `Low findings:` line included, the CLOSURE conditions, and items 1, 2 and 4 of the standing-start stop list.

The gap for the new rules is L-38.

Amends or supersedes: none.

## D-104 (2026-12-24): the owner's decisions on the first code reviews of stage S1 (#69)

Decision (owner, 2026-12-24, "yes to all"), on the findings of `S1-R-CODE-r90` (Sol) and `S1-R-CODE-r91` (Opus):

1. The two open-state defects are fixed with the wording shown to the owner, and that finding is treated as HIGH (Sol F-01 HIGH, Opus F1 MEDIUM).
2. Added to DISPOSITION: "An instruction to ask and one to fix disagree too: ask."
3. Added to DISPOSITION: "Beside the cases of PROCESS OPTIONS c, a fix for a finding without a reproduction script needs REVIEWER/CONFIRM_FIX." Also added: "Have deferred and advisory items put in the project records by builder ticket too (report-only run: the mailbox)."
4. The checks that Sol's review did not make (its own mutants, the full check) are covered inside the confirmation review; there is no new review now.

Listed to the owner with the same round:

- Opus F6 (the load trigger of the wrap-up reference on the DIGEST path) is deferred under the LOW rule.
- Opus F8 needs no change: points 10 and 16 of the plan sheet were approved.

Amends or supersedes: item 2 adds to point 17 of D-102. Nothing is superseded.

## D-105 (2026-12-24): BUILD LOOP step 6 names the cases of DISPOSITION too (#69)

Decision (owner, 2026-12-24, "yes and yes"), on finding F-04 (MEDIUM, a failed fix) of `S1-R-CONFIRM_FIX-r93`: BUILD LOOP step 6 reads "Request targeted REVIEWER/CONFIRM_FIX only for the cases c or DISPOSITION names", with the matching change to its pin test.

Why: DISPOSITION requires REVIEWER/CONFIRM_FIX for a fix of a finding without a reproduction script, while step 6 allowed it only for the cases of PROCESS OPTIONS c.

Amends or supersedes: none.

## D-106 (2026-12-24): the owner's answers on the plan of stage S2 (#63), and brief revision 2

Decision (owner, 2026-12-24): point 11 of the approved plan sheet of S2 is answered (a), and points 1 to 10 and 12 to 17 are answered as the sheet recommends.

1. Room: the body of EXECUTION READINESS moves to `references/execution-readiness.md`, the choosing part of BOOTSTRAP step 1b to `references/branch.md` and the DIGEST drafting paragraph to `references/wrap-up.md`, each with its trigger in the role text. The sentences of step 1b on the owner's yes and on the default branch stay in the role text.
2. Room for stage S3: its rare-path rules go in a reference file, with its gate sentences in the role text, and the sheet of S3 measures a draft first.
3. An undisputed R that an approved obligation settles is carried into the BUILD ticket without a question, at any severity, where no HIGH approval applies.
4. At HIGH tier the owner approves each stage sheet with its classes before the BUILD ticket, also a clean one. The approval names the revision.
5. After a material change of the contract the BUILD ticket is held until the owner narrows the sheet to what was read, authorizes a round or parks.
6. An unanswered P holds the BUILD ticket at any severity. Every dispute is a P, and each recorded answer ends the hold of its own finding only.
7. A revised or narrowed sheet is the same sheet, and the round is recorded in the handoff.
8. The accepted limit L-39 is recorded, with the one assertion on the last limit changed.
9. The DISPOSITION sentence "SPEC corrections go into the plan (BOOTSTRAP step 4)" stays byte for byte.
10. Pins: those listed below and no other.
11. (a) Brief revision 2 revises D8 alone: SKILL.md plus `references/role.md` of the orchestrator is at most 110,925 bytes, in place of 109,901 (1,024 more). The corrected wording with the three moves measures 110,143 bytes, which is 242 over the old figure and 782 under the new one.
12. Every STANDARD Plan-first BUILD ticket names the STOP condition "the sheet holds a new consequential contract".
13. P is everything that is not R. There is no third class.
14. The hold on an unread contract has three exits: narrowing to what was read, a round, or parking. The text names no recorded owner decision to build an unread contract.
15. The README advice "Stop plan reviews after two NOT_READY rounds" stays until stage S4.
16. The wording of PLAN REVIEW avoids the bare anchor of the tier section, and the test row of that anchor stays.
17. A pair of reviewers is issued one after the other, and the BUILD ticket waits for both intakes.

The pin changes, in the narrowest form written in section 8 of the sheet:

- the characterization row of BOOTSTRAP step 4 takes the two new lines;
- the conservation test takes the PLAN REVIEW section and the step 4 lines back out and keeps the historic digest;
- the lists of reference files and of moved texts gain the two new files, and the wrap-up entry takes its new trigger, its stricter missing-file rule and its seam;
- the pinned SKILL.md paragraph and the two sentences that name the reference files gain the two files, and so does the scan list;
- the assertion on the last accepted limit requires L-36 to L-39 and forbids L-40;
- the size test takes the figure of point 11 in its assertion and its name.

A reading that the sheet records: the HIGH tier's "Independent contract review before building" is met by the one complete round, with no open round, no unanswered P, no unread contract and the owner's approval of the revision.

Amends or supersedes: point 11 replaces the figure of statement D8 of the brief of D-100. The last-limit assertion of point 13 of D-102 now reaches L-39.

## D-107 (2026-12-24): which part of the plan-review cap a helper enforces and which is text only

Record of the reading of the helpers in the plan of stage S2 (D-100, D5): S2 needs no helper change.

1. The dispatch helper reads a ticket's mode only as part of the tag pattern. It knows no sheet, no round, no review slot and none of the owner's words. The validators check the shape of a report, not its history.
2. Enforced by a helper: nothing that is new. As D-103 says, a HIGH ticket is never a standing start.
3. Text only: the whole PLAN REVIEW section and the new lines of BOOTSTRAP step 4. At LOW and STANDARD, a SPEC ticket for a second round under a `Dispatch standing:` line is held back only by item 1 of the standing-start stop list.

The gap is L-39.

Amends or supersedes: none.

## D-108 (2026-12-25): the PLAN REVIEW hold covers a FIX ticket (#63)

Decision (owner, 2026-12-25, "Yes yes"), on finding F-1 (MEDIUM) of `S2-R-CODE-r103`: the hold of PLAN REVIEW covers a FIX ticket too, when an accepted change from a code review is a consequential contract that no round has read. It has the same three exits as the hold of the BUILD ticket.

Why: the hold named the BUILD ticket only, and the older rule to review a materially changed contract again, which held for every ticket, is gone.

The routing of the other findings of the S2 code reviews:

1. Fixed in the same round without a question: F-1 of `S2-R-CODE-r102` with F-4 of r103, F-2 of r102 with F-3 of r103, and F-3 of r102.
2. Deferred, LOW: F-2 and F-5 of r103. They are listed at the stage close, where the owner can overturn the deferral.
3. Rejected: F-4 of r102. The S3 layout of D-106 point 2 is the owner's accepted point 2.

Amends or supersedes: extends D-106 points 5 and 14 to a FIX ticket.

## D-109 (2026-12-25): the owner's answers on the plan of stage S3 (#70), and the pin changes

Decision (owner, 2026-12-25, "Yes to all"): point 1 of the approved plan sheet of S3 is answered (a), point 5 is answered (a), and points 2 to 4 and 6 to 17 are answered as the sheet recommends.

1. Room: (a). The STAGE CLOSED block of SESSION HYGIENE item 2 moves to `references/stage-close.md`, with its trigger in the role text. The ceiling of brief revision 2 stays at 110,925 bytes. A missing file pauses a stage-close reply and the repeated START FRESH ORCHESTRATOR line.
2. Every BUILDER/FIX ticket that was taken up is a round, also one for a failed mechanical check. In a bundle the FIX tickets of all its stages count together.
3. At LOW no third FIX ticket is offered, and at STANDARD no fourth. The owner's words alone do not go beyond the tier's rounds; a change of the tier does, and the count stays.
4. One decision allows one FIX ticket for the work it names. The same work issued again after an interruption needs no second decision, and broad words count once. The tier section stays byte for byte.
5. (a). DISPOSITION stays as it is for a reproduced defect that a confirmation newly notices and that the fix did not cause. The contract has no new gate for an in-scope inherited defect.
6. A new defect of a confirmation with no label, or a label without the result before the fix, is recorded as "cause not established", never as inherited.
7. A finding that a confirmation leaves not checked stays open and comes to the owner. A report that omits a listed finding or gives it two statuses fails the evidence minimum and leaves every listed finding open.
8. The label is the first word of the existing field `base_commit_result`, followed by the result at the commit before the fix. No report format and no validator changes.
9. After a session start the count is reconciled by evidence. A round that was taken up is never dropped, and a ticket that nobody took up is none. Where the evidence does not decide, the higher figure holds and the owner is asked before any FIX ticket.
10. The reference file is loaded before every FIX and CONFIRM_FIX ticket, before a CONFIRM_FIX report is taken up, before the message on what is left, and after a session start in a stage that has a FIX ticket.
11. The findings of two reviews may share one FIX ticket when both intakes are complete before it is written.
12. The standing-start stop list is not edited; the decision is an owner act of its item 1.
13. Pins: those listed below and no other.
14. The limit L-40 and the decisions D-109 and D-110 are recorded, with the one assertion on the last limit changed.
15. The gates that move are those that the sheet numbers g1 to g3 and g6 to g10, and no other.
16. The rounds go with the work when a stage leaves a bundle, is narrowed, split or renamed, or changes tier. Where a round's work cannot be told apart the owner allocates it; until then each resulting stage holds the full count.
17. A missing `references/fix-rounds.md` pauses every FIX ticket, every CONFIRM_FIX ticket and the message on what is left until it is restored.

Classes of the findings of the plan review, as the sheet records them: F-03 and F-08 of `S3-R-SPEC-r107` are class P, the other nineteen rows are R.

The pin changes, in the narrowest form written in section 8 of the sheet:

- the conservation test takes the FIX ROUNDS section out as one literal and keeps the historic digest;
- the pinned SKILL.md paragraph and its phrase list take the two new files, with the count at eight after the move and at nine after the wording;
- the two sentences that name the reference files, and the name of their test, take the two files;
- the lists of reference files and the scan list gain the two files;
- the moved texts gain the stage-close block, with a seam that takes the exact block once;
- the three tests that read the moved lines in the role text read the new file, with the same literals;
- the assertion on the last accepted limit requires L-36 to L-40 and forbids L-41.

Amends or supersedes: the last-limit assertion of point 13 of D-102, as D-106 extended it, now reaches L-40.

## D-110 (2026-12-25): which part of the fix-round rule a helper enforces and which is text only

Record of the reading of the helpers in the plan of stage S3 (D-100, D5): S3 needs no helper change.

1. The dispatch helper reads a ticket's mode only as part of the tag pattern. Its one count is the dispatch records of a stage folder, for every mode alike, and its blocked-stage check reads ledger states. No helper has a check that is specific to fix rounds, knows the message on what is left or reads the owner's words. The validator checks verdict and status words by mode, no history and no form of a finding id.
2. Enforced by a helper: nothing that is new. The general checks of the dispatch helper still apply to a FIX ticket and can refuse it for their own reasons, and a HIGH ticket is never a standing start (D-103).
3. Text only: the whole FIX ROUNDS section and `references/fix-rounds.md`. At LOW and STANDARD, a FIX ticket under a `Dispatch standing:` line is held back only by item 1 of the standing-start stop list.

The gap is L-40.

Amends or supersedes: none.

## D-111 (2026-12-25): the owner's answers on the first fix round of stage S3 (#70), and a correction of D-110

Decision (owner, 2026-12-25, "Yes to all"), on the findings of the two code reviews of S3:

1. (a). Two findings that share an id are written `r<N>-<id>`, not `r<N>:<id>`. No checker changes.
2. (a). A bundle that holds stages of different tiers has the rounds of the lowest tier.
3. Into the same FIX ticket, five findings:
   - a start that was refused before any session ran is not taken up, and a ticket that nobody took up adds no round; where the evidence does not decide, the higher figure holds and the owner is asked;
   - a manual FIX ticket that was active and was later cancelled or superseded stays a counted round, and the event history of the ledger is evidence of it;
   - a FIX ticket for an unexplained mutation survivor or a missed measurement is a round, is held after two rounds and is a point of the message on what is left;
   - a stricter round limit of a brief or a PROJECT block keeps its stop;
   - the fix rounds reference is loaded before the dispatch of a FIX ticket begins, before `offer` and the dispatch question.

Correction of D-110 point 1: its last clause says that the validator checks no form of a finding id. That is not so of the report checker, which reads each value of a report outside its findings and `run` for references of the form of a finding id and refuses one that names no finding, so `r<N>:<id>` was refused where a report cited it. The rest of point 1 stands, and no helper or checker changes.

Amends or supersedes: point 8 of section 13 of the approved plan sheet of S3, in the separator only; the last clause of D-110 point 1.

## D-112 (2026-12-25): the owner's answers on the plan of stage S4, and the pin edit

Decision (owner, 2026-12-25, "Accept all"): points 1 to 10 of the approved plan sheet of S4 are answered as the sheet recommends, and points 12 to 16 as below.

1. The reviewer's text states a default severity scale, the four definitions of #69, for a ticket and run sheet that give none, and the reviewer says in its report when it used them.
2. Pin: the two position assertions of the helper of the v0.4.2 notes become three, so that `## v0.4.4` stands first, `## v0.4.3` second and `## v0.4.2` third.
3. The hand-over note is `docs/handover-v0.4.4.md`, in the repository, linted, pinned by a test and linked from the release notes.
4. The release notes quote the gate figures in a fixed form, pinned by form and arithmetic and never by a literal. One closing records ticket, documents only, writes the final figures, the rounds of the stage, later decisions and deferrals.
5. The autonomy example of the PROJECT block and the README changes, in the words of point 13.
6. The plan-review advice of the README is replaced, and its measured figures stay as the history of the rule.
7. A used round is shown in a second handoff fragment in the examples; the tickets, reports and ledger of the walk-through do not change for it.
8. The builder's block for reviewer findings keeps every byte; its alignment is a paragraph after it.
9. In SPEC the reviewer recommends a class with the existing `type` field and a letter in the Markdown report; there is no new field.
10. These answers are recorded as D-112, and S4 adds no accepted limit.
11. Information: no answer was needed.
12. In SPEC only a proposal for a new requirement stays out of the verdict; every other open finding of class P counts like a required correction.
13. The autonomy example reads: "fix reproduced CRITICAL, HIGH and MEDIUM review findings; ask me about anything disputed or out of scope".
14. (a). `references/directed.md` is not edited: the note on the `Low findings:` line says that an autonomy answer at intake that asks about the rest is an instruction to ask, and the release notes name the difference as known.
15. Both sentences are taken: a report whose status is not complete is never READY, and in SPEC a suspected finding counts with the severity it would have if true.
16. A listed suspected finding that the reviewer's one attempt does not reproduce is `not_checked`, with what was tried.

The two advisory items of the plan review are not accepted and are not built. The pin change is the one of point 2, in the narrowest form written in section 8 of the sheet, and no other.

Amends or supersedes: point 12 settles the reading of point 16 of D-102: only a proposal for a new requirement moves no verdict.

## D-113 (2026-12-26): the dispositions of the reviews of stage S4

Record of the dispositions of the S4 reviews.

1. The owner chose on 2026-12-25 that both reviewers, not one, review S4 (the owner's words: "B but there's no need to wait").
2. Deferred under the owner's LOW rule: `acoder-S4-R-CODE-r123` F-05 (the gate line's test fixes the skipped count at 129; the form is the accepted plan's).
3. Listed and not ticketed: the older SCOPE DISCIPLINE wording of the builder text calls all work outside a ticket adjacent (LOW, byte-pinned).
4. The advisory items of the S4 reviews are not accepted.

Amends or supersedes: none.

## D-114 (2026-12-26): the v0.4.4 document tests stop at D-113

Decision (owner, 2026-12-26, "yes"): the two tests of the v0.4.4 release notes and hand-over note that compared those documents with the latest entry of this file compare them with D-113, the last decision of v0.4.4.

Why: the documents of a released version do not change when a later decision is added, so both tests failed on the next entry.

The pin change is that one fixed number and the names of the two tests, and no other. The change was made without a separate builder or reviewer session, with the owner's approval.

Amends or supersedes: none.

## D-115 (2026-12-27): v0.4.5, the removal of the container path, one tag limit and a mailbox helper

Record of the objective, the scope and the owner's answers for v0.4.5.

Objective: less to carry. Remove the container functionality (#81), one tag limit for the three helpers (#68), a standalone mailbox helper (#76). The release delivers code changes, decisions and accepted-limits entries, and release notes. The confirmed brief is revision 3, which supersedes revision 2 in statement D10.

Definition of done:

- D1: no container path remains in role text, helpers or the PROJECT template; shown by search and review.
- D2: process dispatch and manual sessions behave as in v0.4.4; every owner gate and the write boundary are unchanged; tests and review.
- D3: `npm run check` passes at the final commit, with no skipped container test and the temporary-folder gate intact; the orchestrator runs it.
- D4: the rows of the dispatch mutant file are repaired, or retired with a reason; no survivor; a mutant run.
- D5: each pin edit has a recorded decision and takes the narrowest form; no pin of remaining text is loosened; decisions and review.
- D6: a new decision records the removal; limits that only concerned the container are marked retired without renumbering; records are not rewritten; review.
- D7: the release notes say what was removed, why, and that the tag v0.4.4 holds the last version with the container; review.
- D8: the size of the orchestrator `SKILL.md` plus `role.md` before (110,855 bytes) and after is reported, with `wc -c`.
- D9: the three helpers, their tests and the documents use one tag limit of 41; tests.
- D10: the helper of #76 gives a dry run with sizes per class and stage, packs, verifies the archive against the originals, gives a restore command and lists mailboxes; it works on closed runs only; it removes no original and writes no cleanup note in this release, the owner deletes by hand; it never writes outside the named mailbox; tests use stub folders; no role text changes; tests and review.
- D11: the report validator works from its new place; tests and a sample run.
- D12: a sanitized run record for #73 is kept; the owner inspects it.

Scope: from `launcher/` the report validator (to `scripts/report-check.mjs`), the two shared test helpers (to `scripts/test-helpers/`) and what they need are kept, and the rest is removed. A saved setting that selects a container (`Reviewer dispatch: container`, real `Container limits`, `Dispatch: container`) gets one line saying that it was removed in v0.4.5; `manual` and `none` stay silent, and `Reviewer models:` stays. The helper of #76 is `scripts/mailbox.mjs`; its item 5, a temporary folder per process, waits, and #76 stays open for its v0.5.0 part. Excluded: review policy, autonomy, what process dispatch may do, the wrap-up step of #76 in role text, benchmarking, the research of #71 to #73, #54, #55, #56, #74, dependency upgrades and unrelated cleanup. Nothing is pushed, tagged, merged or installed by a role, tests use stubs, no role edits GitHub issues, and no tracked file quotes a home-folder path or a money amount.

Two further constraints of the confirmed brief: nothing is published, and the installed v0.4.4 skills are used throughout the run.

Owner's answers of 2026-12-27 to the questions of plan review round 1 ("Accept all", yes to all 11):

1. Every reviewer exclusion class is kept, inlined, with the legacy names.
2. Old blocked and rework tags of 42 to 100 characters still stop a standing start; new ones are refused.
3. The digest of the role text is re-based by an exact old and new hunk list, checked in stages S3 and S4.
4. The mailbox helper works on closed runs only; no packing of one stage during a run in this release. This narrows D10.
5. Closure is a veto by the ledger plus the owner naming the mailbox; the list says "no open ticket", not "closed".
6. Everything removed is archived and hashed first: no drop without an archive, no mode change to read, a durable record before a deletion, and a refusal of hard links, linked or nested folders, unreadable files and socket files.
7. Compression is gzip only, and the restore is tested with the system `tar`.
8. D7 and the release notes name v0.4.4 as the last version with the container.
9. The run record for #73 is `orchestrator/record-73.md` in the mailbox.
10. The recommendations of the plan sheet for its questions 1 and 4 to 12 are taken as written, with the required corrections of the reviews.
11. The plan sheet is revised and gets one more review round.

Owner's answers of 2026-12-27 to the 10 open questions of the revised sheet ("Accept all"; they override the sheet where they differ):

1. No extra sentence that pauses a dispatch.
2. The legacy files of the exclusion classes are named in brackets.
3. An old ticket with `Dispatch: container` gets the one line and is then a manual session with every manual gate.
4. The words about a run that ends without its final record stay.
5. The limit of 41 applies at line 275 of `dispatch.mjs` and line 188 of `usage-reading.mjs` too; the release notes say so.
6. The helper refuses unless every entry is completed, superseded or cancelled, or blocked or rework with `superseded_by`; an empty ledger vetoes.
7. Links inside the material to be packed are archived as links and never followed.
8. Write permission for the owner is added on a folder of the packed material only, at the moment its verified members are removed; never on a file and never on a kept path. This narrows answer 6 of round 1.
9. One archive per run.
10. The manifest records the full source commits read from the export manifests. This differs from the sheet's recommendation and follows item 2 of #76.

Later narrowing by the owner on 2026-12-27 (brief revision 3): the mailbox helper removes nothing in this release and writes no cleanup note. The parts of the answers above that govern a removal have nothing to apply to in v0.4.5.

Stages and tiers: S1 moves the validator and the test helpers (STANDARD); S2 removes the launcher and its tests (STANDARD); S3 changes role text and pins (HIGH); S4 changes the dispatch helper and its mutant rows and carries #68 (HIGH); S5 covers documents, records and release notes (STANDARD); S6 builds the mailbox helper (HIGH). S1 and S2 are reviewed together. The work is on the branch `feat/v0.4.5-remove-container`, from commit `4d6b3bd9`.

Pin change of stage S1: the pin K-5 of `scripts/role-text.test.mjs` reads the validator and its valid fixture at their new paths. Only the two paths change, and no other pin.

Amends or supersedes: D10 of brief revision 2, by brief revision 3. No earlier entry of this file is edited.

## D-116 (2026-12-27): v0.4.5 stage S3, the role text without the container path, and the pin edits

The pin changes are those of section 5 of the approved plan sheet of the run, in the narrowest form, with the required corrections of the plan review, and two that follow the reviews of the stage: a pin for the sentence that row N9 keeps, and a pin for the place of the reviewer's notice; no other. The corrections of the plan review add: the README line and both counts of the reference files are in the hunk list; the pins that named a deleted heading or sentence are anchored to the text that stays (the order of the process section, the end of the ledger section, the model-and-effort gate of the reviewer, the command of an asked start, the scan of the hand-over texts); and each hunk is checked against its exact transformation, its added text written out in full, so that a changed retained byte inside a hunk is rejected. The check as built matched the added text of some rows by a pattern and accepted such a change; a review of the stage found it, and the check was made exact in the fix round.

Two changes of wording against the sheet follow reviews. The notice of the orchestrator holds back only a reviewer ticket that itself selects the removed path, and a saved `Container limits:` line gets the notice and changes no dispatch. The notice of the reviewer stands in the first reply after the header check, also when that reply is the stop at the model-and-effort gate; the read of the session record stays the first action and no gate changes.

The digest of the rebuilt orchestrator text, base to S3: 120,492 bytes, sha256 `f18bb23f4a9e0c81f3332f869eacd76585a860ac4e56fc36137397c8e936427f`, to 108,052 bytes, sha256 `6e1399c1f098cf35016d8dd72b0c8e31305703b525a13e1a2dbf1871d0ab2664`. The hunk list of the stage as corrected in the fix round, kept in the mailbox, has sha256 `ae86772f6bb16774ec039f4015b2aa78fd8509adbcabad463e0cd797dcdc6f7b`.

Amends or supersedes: nothing. No earlier entry of this file is edited.

## D-117 (2026-12-27): v0.4.5 stage S4, one tag limit of 41, the helper's refusal of the removed path, and the pin edits

The three helpers that read a ticket tag take at most 41 characters (#68). A tag that an earlier release saved in a ledger, of up to 100 characters, still stops a standing start of its stage. A provider line of a reviewer ticket that names a longer tag refuses an asked start too, as `ticket-header` (a finding of the plan review), whether it is the only provider line of the header or one of several (a finding of the code review, fixed in fix round 1); any other malformed line is left as it was.

The dispatch helper answers `container-removed` where it answered `reviewer-container`, and refuses a reviewer ticket with the header line `Dispatch: container` with the same id. The event id `process-ended` leaves the three notify helpers: only a run of the removed path sent it.

The role text states the header case, `Dispatch: container`, for a reviewer ticket only, as the helper applies it (owner decision 2026-12-28, fix round 1).

The pin changes are those of section 5 of the approved plan sheet of the run, in the narrowest form, with the required corrections of the plan review, and the reviewer qualification of fix round 1, and no other. The hunk comparison of the stage lists the role-text hunks and the five helper files apart, and holds each file to its exact transformation. The tests of the dispatch helper that named the old id name the new one, and the notify tests lose the removed id. No row of the dispatch row set is retired: the rows that stand on the changed lines are repaired under their names, and rows are added, some of them on the usage-reading helper. `m-container-line-accepted` keeps its original replacement, which accepts a `Dispatch: container` line at the general header check, where a builder ticket still arrives; the replacement that accepts a line with a tool outside the closed set is a row of its own, `s45-other-tool-line-accepted`.

The digest of the rebuilt orchestrator text, stage S3 to stage S4: 108,052 bytes, sha256 `6e1399c1f098cf35016d8dd72b0c8e31305703b525a13e1a2dbf1871d0ab2664`, to 108,252 bytes, sha256 `f5a257a64728f9e75f5658ed1f520f6313fe217419bea054b63e8d874b2c3611`. Fix round 1 changes it once more, for that qualification: from the second of these to 108,259 bytes, sha256 `097e02ceaa301dcd508fc8d3efb10003de949a325a21556b8913af06fd341da4`. The hunk lists of the stage as corrected in that round, kept in the mailbox, have sha256 `2aedabf482e1b182737d53ef3f1445de3f57dd3c2f6d9604464b71ffd2f27db3` (role text) and `2b269d576f17b61651afe8dfed2511922a848e156f0dfc4d939ed8f644768c28` (helpers).

Amends or supersedes: nothing. No earlier entry of this file is edited.

## D-118 (2026-12-28): v0.4.5 stage S5, the documents, the records and the release notes, and the pin edits

The README and the documents that describe the project name no part of the removed container path, and `docs/container-mode.md` is a stub. In the accepted limits, L-1, L-3, L-4, L-7, L-8, L-9, L-13, L-15 and L-30 are retired by a dated note under each entry. L-2, L-14, L-17 and L-18 carry a dated note that says what still holds. No entry is removed or renumbered, and L-5, L-6 and L-10 stand. This entry, with D-115, records the removal; the release notes of v0.4.5 give its reason and name the tag v0.4.4 as the last version with the container.

The pin changes are those that section 5 of the approved plan sheet of the run marks for this stage, in the narrowest form, and no other: the README rows R1, R2 and R4 hold the remaining sentences; the scans of the words on limits and budgets no longer take out the two README lines that are gone; the two assertions on sentences of `docs/container-mode.md` are gone with those sentences. The document test of the tag limit reads the v0.4.5 release notes too. The file lists that name `docs/container-mode.md` are unchanged, because the stub stays. The other additions are the document tests of this stage.

The scan for the removed path now takes in `README.md` and the documents. The records (this file, the accepted limits, the release notes) and the stub are outside it. `docs/orchestrator-baseline.md` is a record of a measurement and is not edited: the scan excuses its two historical clauses on the removed path and one sentence on the run records of the replay, which is research tooling, each as an exact text that occurs once, and reads the rest of the file.

Deferred, not fixed (owner decision 2026-12-28: defer):

- the mutant row `m-report-dir-exists-allowed` is marked EQUIVALENT although a review showed that it is observable; it existed before this release.

Deferred, not fixed ("Low findings: defer"):

- no test holds that a `Dispatch: container` line after a `Dispatch: process` line answers `container-removed`;
- no test holds that trailing spaces on a provider line do not let a tag over 41 characters through.

Owner decisions of 2026-12-28 ("yes to both"), made after the build of this stage stopped on two pins:

1. Two order pins on the release notes are edited, in addition to the pin changes named above, because the v0.4.5 section now stands first. The helper of the v0.4.2 notes no longer requires `## v0.4.4` to be the first section; it still asserts the order v0.4.4, v0.4.3, v0.4.2. The v0.4.4 S4 notes test now requires that v0.4.4 stands directly above v0.4.3. Neither compares with the newest release.
2. The third exact text that the scan excuses in `docs/orchestrator-baseline.md`, the sentence on the "24 run records" of the replay, with its presence pin, is accepted.

Amends or supersedes: nothing. No earlier entry of this file is edited.

## D-119 (2026-12-29): v0.4.5 stage S6, the mailbox helper (#76), and the owner's decisions on it

The helper removes nothing in this release. It gives a size preview, packs, verifies, gives a restore command and lists mailboxes. It works on closed runs only, and the owner deletes the originals by hand. No pin was edited in this stage.

Owner decisions and facts:

- 2026-12-28: pack refuses an entry with a set-user-ID or set-group-ID bit, because the restore would drop the bit. The owner chose this over keeping the bit and over documenting the loss.
- 2026-12-28: the provider stopped the code review of this stage once, and the fallback of that review ended incomplete. The owner approved Claude Opus 5.6 as the full review and gate of the stage, and as its confirmation reviewer, although the builder is also Claude.
- 2026-12-29: after two fix rounds, the owner ordered a third for two LOW findings.

Listed, not acted on:

- an archive with an empty manifest is shown as present;
- the ledger is read once, at the start of a pack;
- access control lists and file flags are not kept;
- the printed restore command fails with GNU tar on macOS;
- a link put at `archive/` between the check and the create is followed (suspected, not reproduced);
- a first-level folder spelled with a dotless i is refused too.

Amends or supersedes: nothing. No earlier entry of this file is edited.

## D-120 (2026-12-29): v0.4.6, the objective brief (revision 2), the branch and the approved replay protocol

Decision (owner, 2026-12-29): the brief below is the objective of v0.4.6 (issues #71, #72, #73). It is revision 2: the confirmed revision 1, quoted below, with the changes of section f that follow it. It is quoted without the location of the issue copies.

Branch: docs/v0.4.6-research, created from c6d4ca16abfeb63c62fb414d32a316a67583b898 on the owner's yes (P1).

**Objective and deliverable:**

Research only: compare review designs on frozen changes (#71), decide which verification work benefits from automation (#72) and classify owner interventions (#73), feeding #74 and #56 in v0.5.0. Deliverable: sanitized reports and tables, replay and grading tools with tests, decisions entries.

**Definition of done (owner accepted):**

1. The #71 protocol and budget are approved and committed to docs/decisions.md before any replay review. Evidence: the commit precedes the first arm session.
2. Every planned replay cell has a result or is recorded as incomplete. Evidence: cell table, owner inspection.
3. The #71 report covers each metric in the issue, gives supported, inconclusive or harmful, includes keep-current, and states that replays cannot show closure savings. Evidence: review, owner inspection.
4. The #72 report maps each check to invariant and risk, gives measurements or names the gap, and recommends keep, automate, simplify or investigate, with a no-change option and v0.5.0 acceptance tests. Evidence: review.
5. The #73 report tables causes, frequencies, safeguards and dispositions (keep, bound, remove, merge), pre-policy and post-policy apart, with implications for #48, #55, #54 and anything process dispatch cannot meet. Evidence: review, owner inspection.
6. New tools have stub tests and an independent review; npm run check passes at the final commit.
7. No private figure or home-folder path is tracked; nothing under skills/ changes.

**Scope and exclusions:**

Not in this run: production workflow, review policy, autonomy, permissions, gates, evidence minimums, default models, concurrent dispatch (#91), #76 role-text step, #48, #54, #55, dependency upgrades, unrelated cleanup. No ROADMAP file exists, so no overlap to report.

**Constraints:**

Never push, publish, tag, merge or install without the owner's yes. Private logs, prices, ledger figures and the grading key stay outside the repository.

**Work list:**

Known. No discovery stage.

**Measurement and #71 design:**

- Budget ceiling: 120 USD list-price equivalent, grading and repeats included; planned amount: private.
- Panel: 3 changes x 2 trials: v0.4.2 S1 (restored from the archive into a new folder), one v0.4.4 change, one v0.4.5 change (the removal change). All from acoder; the report states the limit.
- Arms A-F and models as in the PROJECT block's MODEL PLAN.
- Supported: an arm adds at least 2 confirmed MEDIUM+ root causes beyond B, on more than one change, with no loss of recall. Harmful: misses at least 2 that B finds, or doubles false positives. Otherwise inconclusive.
- Stop: planned trials or the ceiling; no trials added after results.
- Arm sessions: a builder-made replay tool prepares each isolated arm with its protocol and records model, effort, tokens and time; the owner runs its command once per approved batch. Never a standing start.
- Grading: the tool reduces each finding to location, claim, severity and reproduction under a random ID; the key is unreadable to the grader; one fresh Claude Fable 5.2 session per change, started by the owner. Limit (writing style may hint at the model) is reported.
- #72: v0.4.2 S1 against the v0.4.5 removal change; existing records and short timing runs; no full dispatch mutant run.
- #73: ledger events, handoffs and decisions only, gaps listed; no private session transcripts. Owner's ranking of the costliest interruptions: not given (question 9).

**Deliverable locations:**

docs/research/v0.4.6/ (reports), scripts/ with tests (tools), docs/decisions.md. Raw reviews, logs, prices and the key stay in the mailbox.

**Autonomy:**

Reproduced findings are routed by DISPOSITION; LOW is deferred (P3). Protocol, trial count and budget need the owner's approval. Open-ended: no.

**Risk:**

STANDARD: replay and grading tools. LOW: documents and records. HIGH: anything changing what a role may read, write or start. Priorities: (1) unblind or unlike comparison; (2) private data in a public artifact; (3) protocol, threshold or trial count changed after results; (4) claim stronger than the sample; (5) production gate, permission or default changed; (6) spend over budget.

**Limits and process:**

Fix rounds by tier. Plan-first for LOW only; bundled review; mechanical confirmation of MEDIUM and LOW fixes. Stage closes continue when no decision is open (P4). Validator: read-only copy from tag v0.4.5 (P5).

**Changes of revision 2 to section f:**

| Line of f | Change |
|---|---|
| Harmful | "or doubles false positives" becomes "or at least doubles false positives with at least 2 more"; added: fewer than 4 matched pairs is inconclusive, decided first |
| Budget | added: a worst case is reserved before every session; a client cap is used where one exists; one session may overrun |
| Arm sessions | added: session folders are disposable, under the cells root named by the owner; records are copied back to the mailbox; the owner runs restore, prepare, extraction, replay and grading |
| Grading | added: the grader reruns only in a throwaway copy under the arms' isolation rules, else cannot_check |
| Arms | added: claims are about whole review packages; E and F also change the client; rows with unread effort are marked unverified |

**Branch:** `docs/v0.4.6-research`, from `c6d4ca16abfeb63c62fb414d32a316a67583b898`, on the owner's yes.

**Protocol:** the owner approved the replay protocol: sections 1 to 5 of the plan sheet with the required corrections of the plan review, the replay-only instructions of section 2a included. The owner also accepted that `restore` and `run` may read the repository's committed history, read-only; the build starts although no reviewer read that line. The public protocol is `docs/research/v0.4.6/protocol-71.md`, sha256 `ddac028de8374b87e938d85f1ee23a9015fcdce74bcc2e68cd6e2b9f566b329f`. On 2026-12-29 the owner also approved that `commands`, `freeze`, `pool` and `score` may read the committed history, read-only, that `run` may read the session logs of the sessions it started, and that the withheld-list check ignores blank lines and headings of the attack-list block and still compares every other line; nothing else widens. The protocol was corrected on 2026-12-29 after the code review of this stage: the classes of an attempt's record are exclusive and agree with the start rule, and the Codex probe passes only when its record establishes the one-request bound, also after a resume; no approval widens, no threshold changes, and the sha256 above names the corrected file. On 2026-12-30, after the code review of the built tools, the owner decided that the claude probe must see its spend cap act, or claude is held, and that each probe's cap covers its own stop with no exemption from the overrun allowance; the protocol says so and the sha256 above names that file. On 2026-12-30, after the second confirmation of those tools, the owner approved a last fix round: the execution record also holds the historical archives that grading reads, and no probe starts after a freeze; the protocol says so and the sha256 above names that file.

**Budget:** the ceiling is 120 USD; planned amount: private.

**Known limit (accepted by the owner, 2026-12-29):** the public-boundary test accepts a ceiling equal to the approved one when the words that limit it to one session or review come after the amount (review finding acoder-S1-R-CONFIRM_FIX-r178 F-4, MEDIUM, open and accepted). The builder's figure list and the reviews cover it.

**Deferred (LOW) to the replay tool stage:** in the protocol, checkpoint condition 5 and the stub-test sentence do not repeat the blank-line and heading exception of the withheld-list check; "heading" is not defined.

**Accepted gap of the built tools (owner, 2026-12-30):** review did not exercise the public score table's fixed-state check with a damaged record (the review's provider filter). The builder's test and mutation row cover it, and the reviewer read the source.

**Deferred (LOW) from the built tools (2026-12-30):**

- acoder-S3-R-CODE-r184 F-9: cap polling continues between child exit and close, so an ordinary exit can be recorded as stopped by the cap.
- acoder-S3-R-CONFIRM_FIX-r189 F-11: the protocol's command read list omits the historical archives that the binding reads.
- acoder-S3-B-FIX-r185: text in a token or call count of a damaged record reaches the public replay table.
- acoder-S3-B-FIX-r185: the tool does not compare a session record's window with the probe's window setting; a window stated too small does not itself fail the probe.
- acoder-S3-B-FIX-r187: the extraction record is not hashed between extraction and pooling, so an edit of it reaches the pool.
- acoder-S3-B-FIX-r187: two grade commands run at once for one change can leave an UNGRADED seal that does not match its record.

Amends or supersedes: brief revision 1, in the lines of section f that the table names. No earlier entry of this file is edited.

**Brief revision 3 (owner, 2026-12-30):** the replays of #71 are parked. Removed: replay setup, probe, the 36 sessions and grading (stages R0, S3b, R1, R2). D-121 stays reserved for a freeze if they are resumed. Definition of done 2 now reads: every planned cell is stated as not run, cause: parked by the owner. Definition of done 3 now reads: the #71 report says inconclusive, states that no metric is available, and recommends keeping the current workflow. Unchanged: definition of done 1 and 4 to 7, #72 and #73, and the built tools stay committed. The three reports (stages S4 to S6) get one code review.

**Reports of v0.4.6 (2026-12-30):** the three research reports are in `docs/research/v0.4.6/`: `review-replay-71.md` (#71, the replays were not run), `verification-72.md` (#72) and `interventions-73.md` (#73). D-121 stays reserved.

## D-122 (2026-12-30): v0.4.7, the objective brief (revision 1) and the branch

Decision (owner, 2026-12-30, "Confirm the brief"): the brief below is the objective of v0.4.7 (issue #93, run status records). It is revision 1, quoted without its source line. D-125 and D-126 change it.

Branch: feat/v0.4.7-run-status, created from c218aadcd4b160e2291fc1b1f1c9eacd6136fb78 on the owner's yes (intake question 5).

**Objective and deliverable:**

Run status records written by a helper (`scripts/status.mjs` of the orchestrator skill), so a reader outside the sessions knows what a run is waiting for. Deliverable: code changes (helper, tests, mutation rows, role text and pins, docs), decisions entry and v0.4.7 release notes. The work list is known (not open-ended). No quantitative goal.

**Definition of done, with evidence:**

1. `wait`, `resume`, `plan`, `show` and the stage-close record do what #93 and the approved sheet say, with closed lists; anything outside them is refused in one line and nothing is written. Evidence: named tests; reviewer attacks.
2. run-events.jsonl is append-only; status.json is rebuilt from the whole log on each call and written atomically; both mode 0644. A damaged or half-written last line, and two calls at once, lose no earlier event. Evidence: tests for each; mode test also in the orchestrator's gate outside a sandbox.
3. No record holds free text except a checked stage title, nor a question, command line, environment value or secret. Evidence: tests; reviewer attack.
4. `wait --on owner --config` starts the sibling notify.mjs with the same closed arguments: the owner gets today's message once. `--on process`, `--on reset`, `--no-notify` send nothing. notify.mjs unchanged. Evidence: tests with a stub notify; `git diff` shows notify.mjs untouched.
5. The helper calls `ps` once and never asks for arguments or environment; when refused or no client is found, the record is written and says so. Evidence: tests with a stub `ps`.
6. A failed call prints one line and blocks nothing; no helper or role reads the records to decide anything, and the role text says so. Evidence: tests; pin; review.
7. The role text calls the helper in place of the end-of-turn notify call, for the plan, and for `resume`. No owner gate, stop rule or approval changes. SKILL.md plus role.md at most 110,925 bytes (106,910 at base). Evidence: pins, `wc -c`, review.
8. docs/status-records.md holds both formats and synthetic examples that a test reads; README, docs/architecture.md and project-block.md agree where they touch this. Evidence: test; review.
9. docs/decisions.md holds the four decisions of 2026-12-30 and this brief (D-122 on); accepted limit "a record exists only when the model runs the command" recorded (L-41). Evidence: review of the diff.
10. `npm run check` passes at the final commit; the helper has its own mutation row set, every row killed or explained; no home-folder path or private figure tracked. Evidence: orchestrator's gate and mutant run.

**Scope exclusions:**

What #93 lists under "Not proposed"; changes to notify.mjs, the dispatch helper, or what process dispatch, a standing start or a role may do; the acoder-dash reader; #54, #56, #74, #76, #91, #92, #48, #55; dependency upgrades; unrelated cleanup.

**Constraints:**

Installed v0.4.5 skills and helpers only; never the working tree's. Tests use stubs and their own removed mailbox folder; no message sent. Never push, publish, tag, merge into main or install. Node built-ins only. Budget: none.

**Autonomy:**

Fix reproduced CRITICAL, HIGH and MEDIUM findings without asking, within the tier's fix rounds. Ask about anything disputed, a scope change, a record-format change after plan approval, or an owner gate. `Low findings: defer`.

**Risk, stages, process:**

- S1 STANDARD: helper, tests, mutation rows, docs/status-records.md. S2 STANDARD: role text, pins, documents. S3 LOW: decisions, limits, release notes. S2+S3 one review bundle. HIGH for a change to the words of an owner gate, WRITE BOUNDARY, PROCESS DISPATCH or STANDING START, or to what a process may read, write or start.
- Plan: one PREPARE sheet for the run, one GPT-6.2 Sol review round, owner approves before the first BUILD.
- Plan-first no for S1 and S2, yes for S3. MEDIUM and LOW fixes confirmed by script.
- Stage closes: continue into the next stage when the close block has no open decision.
- Failure priorities: (1) an owner gate, stop rule or write boundary weakened; (2) secret or private text in a record; (3) an owner wait not recorded, or a message lost or sent twice; (4) a record saying busy while waiting, or the reverse; (5) an event lost or log damaged; (6) a failed call stops the run.

**Assumptions:**

- #73, #56 and #54 will read or use these records later; nothing is built for them here.
- This run writes no status records of its own.

**Accepted limit (DoD 9):** L-41 in [accepted-limits.md](accepted-limits.md).

Amends or supersedes: no earlier entry.

## D-123 (2026-12-30): v0.4.7, the owner's four decisions on run status records (#93)

Decision (owner, 2026-12-30): they answer the four questions at the end of issue #93.

1. **Release.** A small release of its own, v0.4.7, before v0.5.0, so that the v0.5.0 run already writes records.
2. **Waits.** `--on process` and `--on reset` are in the first release, beside `--on owner`.
3. **No question text.** A wait record carries no question text and no summary of it in the first release.
4. **`ps`.** The helper may run `ps` on its own parent chain, as section 3 of the issue describes: one call, no command lines.

Amends or supersedes: no earlier entry; the four answers settle the open questions of the issue's proposal.

## D-124 (2026-12-30): v0.4.7, the five intake answers

Decision (owner, 2026-12-30, "Accept all five"):

1. The role text also calls `status.mjs resume` when the owner answers.
2. A stage close the run continues past records a closed stage with no open wait; the plan sheet adds the command for it, and the owner approves it with the sheet.
3. Pasted (unsaved) configuration, or notify.mjs exit 2, 3 or 4: the record is written either way; the NOTIFY rules still report those exits.
4. No wording of the write boundary or an owner gate changes. If one must, it is HIGH and the owner is asked.
5. The proposed lines are accepted: branch, stages, tiers, failure priorities, process options, stage closes.

Amends or supersedes: no earlier entry; these answers are part of the brief of D-122.

## D-125 (2026-12-31): v0.4.7, the plan-review answers of round 1, and brief revision 2

Decision (owner, 2026-12-31, "Accept all, review r200"): all nine recommendations of the first plan review of the plan sheet are accepted.

1. The helper writes only under `<mailbox>/orchestrator/`, by real paths with no link. It refuses a hard-linked log, a mailbox inside a git work tree, and a mailbox that differs from the configuration's `Mailbox:` line when `--config` is given. The role text names the PROJECT block's mailbox. No write-boundary wording changes; the tiers stay STANDARD.
2. Checked stage titles stay. The orchestrator writes them as public labels, never copied from the owner's words or a question. Accepted limit: the character rule cannot detect private text (L-42).
3. At most one notify attempt per completed call. notify.mjs is run directly only when status.mjs positively prints that notify was not started. After a crash or kill the outcome is unknown and documented.
4. `resume` clears only a wait whose `on` equals its cause. A plan and a close clear no wait. A process or reset wait does not replace an open owner wait.
5. No `notify` outcome event in this release.
6. No lock. A reader compares `log_bytes` with the size of the log and folds again; `seq` may repeat, and the order in the file rules.
7. One `ps -A` with process id, parent id, start time and executable name; only the matching ancestor is stored.
8. The sheet's questions 1, 2, 3, 6, 7, 10 and 11 are accepted as it recommends, with the exception of question 11 limited to the RUN STATUS list: a `close` command with its own event records a stage close without a wait; `--action` is required with `--on owner` and refused otherwise, `paused` is an owner wait that never sends, and `--config` on a process or reset wait is accepted and unused; `--source` is required and `--bundle` optional; a `ps` refused in a sandbox is documented and no exception is asked; `orchestrator.cwd` is left out; the causes of `resume` are `owner`, `process` and `reset`; the kind `budget` keeps its name, with one exact phrase added to the scan's exceptions.
9. One further review round of the sheet is authorized.

Brief revision 2: definition of done 4 now reads: `wait --on owner --config` makes at most one attempt per completed call to start the sibling notify.mjs with the same closed arguments as today; notify.mjs is run directly only when the helper says it did not start it; after a crash or kill the outcome is unknown, and the documents say so; `--on process`, `--on reset` and `--no-notify` send nothing; notify.mjs is unchanged. Added: the write confinement (answer 1), the stage titles with their limit (answer 2), the clearing rules for waits (answer 4) and the stale-snapshot check (answer 6). Removed: a record of the notify outcome (answer 5).

Amends or supersedes: brief revision 2 supersedes revision 1 (D-122), in definition of done 4 and by the additions and the removal above.

## D-126 (2026-12-31): v0.4.7, the calls are split (brief revision 3), and the answers of round 2

Decision (owner, 2026-12-31, "Yes, split"): status.mjs only records, and the NOTIFY call of the role text stays as it is. This departs from section 1 of issue #93, which puts the helper call "in the place of today's notify call" and has the helper start notify.mjs.

Brief revision 3: definition of done 4 now reads: status.mjs only records and starts no notify helper; the NOTIFY call of the role text and notify.mjs stay as they are; evidence: tests (no child but `ps`), and `git diff` shows notify.mjs and the NOTIFY command unchanged. In definition of done 7 the role text now calls the helper before the end-of-turn notify call, not in place of it. Removed: the helper starting notify.mjs, `--no-notify`, the fallback run of notify.mjs, the relay of its output and the exit codes 2, 3 and 4. `--config` stays, optional, for the `Mailbox:` match only.

Decision (owner, 2026-12-31, "accept all four"), the remaining answers of round 2:

- The mailbox is checked at the start of each call. A folder moved or swapped during a call is an accepted limit (L-43).
- A bundle is recorded only for exactly two stages; a larger bundle is recorded as no bundle.
- A valid `seq` is 1 to 999999999; a line with a larger number is damaged.
- A `--config` that cannot be read, or without one `Mailbox:` line, refuses the call (`mailbox-mismatch`). Notification is a separate call.

Amends or supersedes: brief revision 3 supersedes revision 2 (D-125), and with it definition of done 4 and 7 of revision 1 (D-122). The attempt rule of D-125 (answer 3) is void; the other rules of D-125 stand. In D-125 answer 8, that `paused` never sends no longer sets it apart, since no wait sends, and `--config` on a process or reset wait is no longer unused: it is read for the `Mailbox:` match. Intake answer 3 (D-124) stands: the record and the notify call are separate.

## D-127 (2026-12-31): v0.4.7, the approval of the plan

Decision (owner, 2026-12-31, "Approve"): the plan is the reviewed sheet as narrowed by D-126, brief revision 3, and the stages S1 STANDARD, S2 STANDARD and S3 LOW. S2+S3 are one review bundle.

Amends or supersedes: no earlier entry; it approves the plan under D-122 as changed by D-125 and D-126.
