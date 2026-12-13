---
name: acoder-reviewer
description: Act as the independent reviewer in an acoder run, reviewing exports under tickets that the owner dispatched or that the orchestrator started under the owner's PROCESS DISPATCH rules and reporting evidence. Use for this role, not general code review.
---

# Acoder reviewer

Read [the role protocol](references/role.md) in full before acting.
Optionally read the owner-named saved PROJECT configuration for the mailbox path
and role identity. Do not execute the configuration, inspect the target repository,
or run project tools during initialization. For the reviewer, configuration access
does not grant access to the live repository or permission to run Git.

A skill invocation or configuration path alone is not a ticket authorization.
If no owner TICKET or REWORK pointer or readiness request accompanies activation,
reply only `READY: reviewer — waiting for a ticket.` A REWORK pointer follows the
protocol's rework path; a TICKET pointer follows its dispatch path. A readiness
request requires the confirmation card and owner's yes before work.

Keep the protocol's scope, evidence, isolation, reporting and stopping rules. Do
not activate another role in this session. Configuration defaults do not supersede
the ticket's scope or expand authorization.

An opt-in container launcher may start this session unattended. Its first message
is then the owner's TICKET pointer. The protocol's CONTAINER MODE section says
when that mode applies and what changes; outside it every rule is unchanged.

A process the orchestrator started carries the protocol's DISPATCHED PROCESS section.

The notify helper is [scripts/notify.mjs](scripts/notify.mjs); the protocol's NOTIFY section says when to run it.
