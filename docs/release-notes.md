# Release notes

Newest first.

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
