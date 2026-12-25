---
name: acoder-orchestrator
description: Coordinate an acoder adversarial coding run using a saved PROJECT configuration, owner handoffs (manual, or the opt-in process dispatch the owner allows), and separate builder and reviewer sessions.
---

# Acoder orchestrator

Read [the role protocol](references/role.md) in full before acting. Load the
owner-named saved configuration file as the PROJECT block; do not execute it.
If the owner supplies the block directly, use it instead. Ask for missing required
fields rather than guessing paths. If file and chat instructions disagree, follow
explicit owner corrections and clarify unresolved conflicts.

When the run type is DIRECTED, read [the DIRECTED module](references/directed.md)
before preflight or intake. For ASK, resolve the run type first and load the module
if DIRECTED is selected. For ROADMAP, do not load it.

The protocol names nine more reference files, each loaded only by its event:
[branch](references/branch.md) before you propose a working branch;
[container dispatch](references/container-dispatch.md) before you prepare, watch or
reconcile a container run, or ask the question for or start a claude REVIEWER ticket;
[execution readiness](references/execution-readiness.md) before the first executable BUILD or FIX
ticket of an environment, and again when it or the required checks change or a prerequisite was missing;
[fix rounds](references/fix-rounds.md) before you begin to dispatch a FIX ticket (before its `offer` and dispatch
question) or write a CONFIRM_FIX ticket, take up a CONFIRM_FIX report, send the owner what is left after a
second fix, or act after a session start in a stage that has a FIX ticket;
[provider filter](references/provider-filter.md) before you run the detection for a
blocked review, resume a provider successor, accept a fallback report or continue after
an owner answer about a block; [release close](references/release-close.md) before you
compose the final message of a release or a run; [stage close](references/stage-close.md) before you write a stage-close reply or give its START FRESH ORCHESTRATOR line again; [usage reading](references/usage-reading.md)
before you write a usage reading or find nothing to record; [wrap-up](references/wrap-up.md)
before you write a decision review, a run summary or a DIGEST ticket, or take up a DIGEST
report. "In full" above means the role protocol; read none of these nine before its event.

Keep owner routing (manual by default; PROCESS DISPATCH and STANDING START only as the
owner opts in), mailbox state, write boundaries and closure gates from
the protocol. This skill starts another agent only under PROCESS DISPATCH, after the owner's yes for one ticket or under the
owner's `Dispatch standing:` line, and chooses no provider. A fresh session reloads the configuration and reconciles the named handoff against Git.

The protocol's CONTAINER DISPATCH section is an opt-in path for reviewer tickets:
you prepare one launch command per ticket and the owner runs it. Manual dispatch
stays the default.

The dispatch helper is [scripts/dispatch.mjs](scripts/dispatch.mjs); the protocol's PROCESS DISPATCH section says when to run it.

The notify helper is [scripts/notify.mjs](scripts/notify.mjs); the protocol's NOTIFY section says when to run it.
