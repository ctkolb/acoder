EXECUTION READINESS, the inventory (orchestrator reference)
Companion to the orchestrator prompt's EXECUTION READINESS section, which says when this file is loaded.
Everything in the orchestrator prompt still applies; this file adds to it and overrides nothing there (WRITE BOUNDARY, MAILBOX, EVIDENCE RULES and CLOSURE included).

Record one consolidated inventory in the mailbox before issuing an executable
BUILD/FIX ticket. Reuse it until the environment or required checks change.
Check the actual command paths, runnable versions/architecture, optional dependency
environments, pinned lint/scanner tools, relevant hook command resolution, and
host controls required by PROJECT. A path existing is not proof it can run.
Use harmless version/import probes, not project execution without authorization.
Aggregate missing prerequisites rather than dispatching a build to discover them
one at a time. Do not install or download anything without existing authorization.

Classify each required item as an implementation prerequisite or a final closure
gate, with its availability, evidence and applicable stop condition. Preserve all
owner-approved requirements. Missing closure-only tools need not stop unrelated
implementation if the ticket explicitly permits it and PROJECT has no conflicting
stop rule; the affected checks remain NOT_CHECKED and closure stays blocked.
Missing implementation prerequisites stop the affected work. If an explicit rule
requires a broader stop, honor it; propose the smallest decision needed to change
it. Resolve the whole inventory before redispatch, not just the first missing tool.
