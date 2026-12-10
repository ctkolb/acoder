# Release notes

Newest first.

## v0.3.1

A small release after v0.3.0: the owner can name tool versions and models for process dispatch in the PROJECT block, so a tool update no longer sends every ticket back to manual dispatch until a new release.

- #51: two optional PROJECT-block lines add to the dispatch helper's closed tables. `Dispatch tools: <tool> <x.y.z>[; <tool> <x.y.z>]` adds an exact version of `claude` or `codex` that the helper accepts besides the one it was recorded with, and `Dispatch models: <name>: <tool> <id>[; <name>: <tool> <id>]` adds a model name with its tool and id. Both are read only at the first column, with the exact spelling, above the CURRENT STATE line, and both have a closed grammar: no range, no `latest`, no prefix, no leading zero, each tool and each name at most once, and a built-in name is declined. They only add: a line that is not used is said once with its reason id and the built-in values stay in force. A version or a model that is not accepted is manual (`offer`) or refused (`run`) with the PROJECT line to add, and nothing starts; the refusal quotes the version found only when the tool printed exactly the version text of its kind (`<x.y.z> (Claude Code)` or `codex-cli <x.y.z>`) with a valid number, and otherwise says that the version is not shown. Only one final line ending of the text a tool prints is removed before it is compared, so padding makes it a different version. An accepted pair is started with the same flags, settings and prompt as a built-in one, and with the same isolation for a reviewer, except the model id. The dispatch record has the new fields `tool_version_source` and `model_source` (`built-in` or `owner-line`) and `owner_lines`, and `offer` prints a `source:` line when a value comes from an owner line. The role text, [project-block.md](../project-block.md) and the README describe both lines, the refusals and the record, and tests tie the reason ids, the line names and the record fields to the text. No approval gate, no write boundary and no one-ticket rule moves.

Not in this release: every container feature (#30 to #34), a codex builder (#48), the sidecar, the isolation checks, and #25 (the skill diet), which moved out of this release.

Known limit: no test has started a real `claude` or `codex` of a version that an owner names in a `Dispatch tools:` line (the tests use stub tools), so it is not known whether such a version accepts the flags and settings the helper builds; the owner's first dispatch with a new version exercises it.

Accepted limits: L-20 is new in this release; it is recorded in [accepted-limits.md](accepted-limits.md).

Review: pending

## v0.3.0

A release that saves owner time after v0.2.2: a message when a session needs the owner, an optional way to start a role as a separate process, estimates and an optional budget instead of time limits, and a fallback when a provider's filter blocks a review.

- #44: the report validator (`scripts/validate.mjs`) accepts the verdicts the reviewer template allows, per mode, and agrees with `launcher/container/report-check.mjs` for every mode. The stub agent's default status is checked against the allowed status values.
- #45: [Repository checks](ci.md) has a Releasing section (steps R1 to R8: push the release branch, open the pull request, wait for the checks, squash-merge, compare the two trees, tag the squash commit, push the tag, create the GitHub release). The orchestrator's final hand-off lists the same steps in the same order, and a test compares the two lists. The v0.2.2 Review paragraph and accepted limit L-11 say that review r22 was done by GPT-6.2 Sol and that its session was not verified.
- #46: the container tests `l2-report-check` and `dod5` under host load. The tests' own cleanup waits for the mount point to be released, their own timeouts scale with the load, one assertion of `l2-report-check` that contradicted the tolerance of its own acceptance criterion is removed, and a launcher time bound missed at a load of 20 or more is reported as a `todo` with the diagnostic `LOAD_SENSITIVE`. [Accepted limit L-13](accepted-limits.md) is narrowed to the one test `dod5-launcher-killed` and two tests that failed once each; the launcher is not changed.
- #38: a session sends a Pushover message when it needs the owner. The `Notify:` line of the ticket header and of the PROJECT block turns it on, with per-role overrides; no line means no message. The message has four fields and carries no report content, finding text, path or code. The token and the user key come from environment variables on the host and are stored and printed nowhere; a missing variable is reported once and never blocks work.
- #39, first phase: with `Dispatch: ask` the orchestrator starts a builder or reviewer as a separate `claude` or `codex` process, after one question to the owner per ticket. Manual dispatch stays the default, and standing approval is not in this release. A process that ends without the end marker leaves the ticket blocked with its exit code, and the owner is told.
- #43: no role text and no ticket template names a time limit, and no budget ends a session once its ticket is dispatched. The ticket header carries an `Estimate:` line. The PROJECT block takes an optional `Budget:` line; with it the orchestrator compares the estimate with what is left before each dispatch and asks the owner when it does not fit or the remainder is unknown, and without it dispatch is unchanged. A manual session far past its estimate sends a notification when Notify is on, and is not ended; a dispatched process and a container reviewer send none (accepted limit L-17). This replaces the sentence "limits are a backstop and not a routine approval point" of the v0.2.2 #23 bullet below, which stays as it is as the record of that release.
- #41: when a review is blocked by a provider's filter, the orchestrator detects it in a fixed order, issues one superseding fallback ticket, lists the removed checks, issues one small follow-up ticket per removed area, and applies closure rules (a LOW or STANDARD ticket may close with the gap recorded; a HIGH ticket needs every removed check covered or the owner's acceptance).
- #24, item 3 only: at a stage close the orchestrator records a usage reading, identifiers and counts only and no conversation text. It is the figure the budget check uses for what is left.
- The launcher reports version 0.3.0.

Not in this release: #25 (the skill diet), which moves to v0.3.1; phase 2 of #39 (standing approval); the container work (#30 to #34), including the container's `--budget-minutes` and the call and token caps of the sidecar; Discord and any notifier other than Pushover; OpenCode and OpenRouter tooling; and #48 (a codex builder that can commit), which is for the next version.

Known issue: a builder session stalled in a wait twice (28 minutes in one case, 12 in the other) while `npm run check` ran `launcher/test/supervisor.test.mjs`; it was not reproduced, and the orchestrator's own runs never stalled.

Accepted limits: L-14 to L-19 are new in this release and L-13 is narrowed; they are recorded in [accepted-limits.md](accepted-limits.md).

Install: the new skills take effect when the owner installs them from the skills folder after the release is tagged; until then an installed older orchestrator ignores Estimate, Budget, PROVIDER FILTER and the usage step.

Review: every review in this release except the two second reviews was done by Claude Fable 5.2 at effort medium, in a fresh session: the SPEC review r11 (items 4 to 8), the code reviews r3 (S1), r9 (S2), r16 (S3), r29 (S4) and r44 (the bundle S5 to S7), and the confirmation reviews r5, r20, r32, r36 and r46. The second reviews of the two HIGH stages were done by GPT-6.2 Sol at effort high: r18 (S3, #38) and r34 (S4, #39). Those two sessions had no host session record, so their model and effort were confirmed by the owner in chat and are not verified. No second review was skipped. The builders were Claude Opus 5.5 (the plan, and the builds and fixes of S3) and Claude Sonnet 5.5 (all other builds and fixes), and the orchestrator was Claude Opus 5.5; so the reviewers and builders come from the same vendor except for the two Sol reviews. The second fix round of the bundle S5 to S7 was confirmed mechanically by the orchestrator with no further review session (owner decision D-70). There is no whole-release review in v0.3.0.

## v0.2.2

A fixes and reliability release after v0.2.1.

- #10: an orchestrator turn ends only when it is blocked on an owner action; the next action names one owner action (or says why the run is complete), a manual dispatch message carries the `TICKET <tag> at <path>` line (a container dispatch carries the prepared launch command instead), the one other way a turn ends is a wait the orchestrator observes itself, and preparing a ticket is never dispatching it.
- #18: closing a stage refreshes the handoff and the current-state fields of the saved PROJECT block (and only those), the stage-close block gives the full handoff path and the line that starts a fresh orchestrator, and the fresh orchestrator, not the closing one, issues the next stage's ticket.
- #23: limits are a backstop and not a routine approval point, and "no progress" is defined in one place. The PROJECT block takes an optional `Container limits:` line. When a budget flag is omitted the launcher applies a default (30 minutes, 150 calls, 20,000,000 tokens) and records which budgets took one (run record format `acoder-run-record/3`). The reviewer writes its report early, so a run cut off by a limit leaves a partial report. [Container mode](container-mode.md) says the token cap counts cached input and recommends a spending limit on the provider's key.
- #24 (report `run` fields and stage-close listing only): builder and reviewer reports gain a `run` object (harness, session id, model, effort, start and finish), a missing field is a warning, and the stage-close block lists ticket, session id and actual model and flags a difference from the planned model. Sessions read their model and effort from the host's session record and stop when it differs from the ticket.
- #27: the builder and reviewer reports end with a completion marker, and the orchestrator waits for it before intake. For container runs the run record whose `run_id` matches the started file is the completion signal.
- #28: the launcher seeds the report JSON file with the ticket's session identity, and a report checker (`launcher/container/report-check.mjs`) ships in the container payload. The reviewer runs it before finishing. It checks the shape, the required keys, the allowed values, the SHAs and named cross-field rules; it only verifies and never writes the report. A report that parses but fails only the identity check ends the run as `error` with the new condition `report_session_mismatch`; an untouched seed counts as a missing report.
- #29: the PROJECT block takes an optional `Reviewer models:` line that maps risk tiers to a model and effort; the orchestrator uses it as its recommendation and still asks the owner once per ticket.
- #35: for a container-dispatched reviewer ticket every export manifest is produced by `acoder export manifest` and never written by hand.
- #36, launch preparation (item 9): one fixed launch file template, exclusions named by class, `same as <tag>` for an unchanged decision, `--dry-run` as the well-formedness check, and the paths an `--exclude` may not name are written down in the role text and [container mode](container-mode.md).
- The launcher reports version 0.2.2.

Not in this release: #25 (the skill diet). The owner dropped it from this release; the milestone issue stays open for a later release.

Review: every review in this release except the whole-release review r22 was done by Claude Fable 5.2, a model of the same vendor as the builders. The review r22 was done by GPT-6.2 Sol. Its session had no host session record, so its model, effort and freshness are not verified. The plan was a fresh session for each review, given only the read-only export, the ticket and the issues, and no builder report. One review, the L2 SPEC review (r13), ran in the same session as the earlier bundle A code review (r11). These facts are recorded as accepted limits; see [accepted limits](accepted-limits.md).

## v0.2.1

The first release of the reviewer container launcher (v0.2.0 was planned for this code and is skipped; it is never tagged).

- Container mode for reviewer tickets: `acoder review run` starts the reviewer in a container whose only way out is a second container that holds the API key, forwards requests only to the model endpoint, and counts and limits them. See [container mode](container-mode.md).
- Model ids that contain a slash are accepted with `--model`, the owner configuration file and the opencode adapter, for example the OpenRouter id `z-ai/glm-5.3`. The id is opaque: it is sent to the provider as given, and opencode receives `-m <provider>/<full id>` (`openai/z-ai/glm-5.3`).
- A model id is one or more `/`-separated segments of `[A-Za-z0-9._:-]`, with no `..`, no `.` segment and at most 64 characters. Whitespace, control characters, quotes, backslash, `@` and other characters that could alter the agent's arguments or its generated configuration are refused.
- Changed from the unreleased branch: a leading `<provider>/` is no longer compared with `--provider` or removed. `openai/gpt-x` now means the id `openai/gpt-x`; write `gpt-x` for the OpenAI API. See [accepted limits](accepted-limits.md).
