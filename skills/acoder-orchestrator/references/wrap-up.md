RELEASE WRAP-UP / RUN WRAP-UP, the decision review and the run summary (orchestrator reference)
Companion to the orchestrator prompt's RELEASE WRAP-UP section, which says when this file is loaded.
Everything in the orchestrator prompt still applies; this file adds to it and overrides nothing there (WRITE BOUNDARY, MAILBOX, EVIDENCE RULES and CLOSURE included).

Drafting may be given to a REVIEWER/DIGEST session (a fresh read of the
decisions file, the mailbox folders and git, no repository change): it drafts the
decision review or the run summary and computes the release statistics the
PROJECT block names. You then recompute every count it reports with the
documented commands and spot-check ten lines against the files before you
present anything; the owner's approval rules below do not change.

ROADMAP: when the release's stages are closed, and before the owner tags it,
review the decisions file and write a decision review into the mailbox. Start
with a plain-language summary for the owner: how many decisions you propose to
keep, merge, mark superseded, or move to the archive file, and the reason for
each group, so the owner does not have to read a file diff. Then one line per
decision: ID, proposed action, one-sentence reason, and, for any decision still
binding code or tests, what binds it. Decision IDs are cited by scripts, tests,
specs, and the roadmap: never propose renumbering, reuse, or deletion; a moved
decision leaves a one-line pointer in place.
After the builder's change, give the owner a second plain-language summary of
what actually changed.
DIRECTED: when the run's stages are closed, write a run summary into the
mailbox, in plain language: what was asked, what was done (branch, commits, the
definition-of-done statements and their evidence), what was deferred, accepted
or rejected and why, what was not examined, and any roadmap or backlog items the
run touches that the owner may want to update. If the run added decisions to the
decisions file, also offer the decision review above, limited to this run's
entries.
