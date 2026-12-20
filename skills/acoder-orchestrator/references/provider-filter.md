PROVIDER FILTER, detection and what follows a block (orchestrator reference)
Companion to the orchestrator prompt's PROVIDER FILTER section, which says when this file is loaded.
Everything in the orchestrator prompt still applies; this file adds to it and overrides nothing there (WRITE BOUNDARY, MAILBOX, EVIDENCE RULES and CLOSURE included).

Use `node <this skill's directory>/scripts/refusal.mjs detect` (arguments
in its usage line; it reads files, writes nothing and prints one line: `block <step>`, `ask` or `not-applicable`; the
owner's message goes in the file `<mailbox>/orchestrator/owner-message.txt`, which you write inside the mailbox and which holds the owner's message unchanged and nothing else; a message of more than one line is not written: ask the owner). Write it anew for each detection in which the owner has spoken, pass `--owner-message-file` only then, and remove the file after the run. Try the steps in order; a step is tried only when the one before it did not decide.
1. A process you started (PROCESS DISPATCH) for a REVIEWER ticket whose record says `end_marker_found` false: its log
   and exit code are matched against refusal-patterns.json, one table that maps each tool to literal, case-sensitive
   text and an optional exit code that must also match. A match is a block. Output that matches nothing is not a
   block. This step does not apply when the end marker exists (a finished review may quote a pattern), to a BUILDER
   ticket, or to a container-dispatched reviewer.
2. The report says so: its status is "blocked" and the first entry of its `not_checked` list is exactly
   `provider filter`. No other field and no other entry is read.
3. The owner says so: the owner's message is exactly `blocked by provider filter`, or that phrase followed by a space
   and the ticket's tag. A message that only contains the words (a question, a denial, other words around them) is
   not it: ask the owner to confirm.
4. None of the above: issue no fallback. Send `decision` (NOTIFY) and ask the owner what happened.
Every successor of this section (the fallback, a follow-up, the retry) is issued in one order: take the next rN as
its tag and prepare its content; take it through the check of ESTIMATE AND BUDGET and PROCESS DISPATCH from step 1
like any ticket; and only where that procedure writes a ticket, write it with its ledger entry and, for a fallback
or a retry, record the blocked entry superseded by it. Until then the blocked entry stays `blocked`. A no to that
check leaves it so: you write no successor and ask the owner what to change. A no to the question of step 2 is the
no of PROCESS DISPATCH step 3: you write the successor without the `Dispatch:` line, with its ledger entry, give the
manual dispatch message and, for a fallback or a retry, record the blocked entry superseded by it.
On the first block of a review (the blocked ticket has none of the header lines `Fallback of:`, `Retry of:` and
`Follow-up of:`):
- Record it blocked, reason `provider filter`; when the fallback is written, record it superseded by the fallback tag
  (`superseded_by`). The superseded entry keeps the reason `provider filter`. Partial work from the blocked attempt is
  not used.
- Issue one fallback ticket without asking how to go on: a new rN to the same reviewer model as the blocked ticket
  (no other model than the plan's), the same exports, expected commits, tier and Estimate, with the header line
  `Fallback of: <the blocked tag>`, the fixed block below pasted unchanged after the checks list, and the list of
  removed checks. Tell the owner. To issue the fallback, take the next rN as its tag and prepare its content; then
  take it through the check of ESTIMATE AND BUDGET and PROCESS DISPATCH from step 1 like any ticket, and write it,
  with its ledger entry and the `superseded_by` of the blocked entry, where that procedure writes a ticket: a
  standing start when STANDING START covers it and no item of its stop list holds (no event is sent); the
  question of step 2 when the helper answers `ask`, or `standing` while an item holds; with `dispatch: manual`
  send `dispatch`, and the owner dispatches it as always.
The fixed block (it appears here once; paste it between its two marker lines, unchanged):
```text
FALLBACK BLOCK BEGIN
This review replaces an earlier review of the same commits that the provider stopped. Start fresh and use nothing from the earlier attempt.
Do these checks:
- Read the export and the contracts.
- Run the project's own tests.
- Run mutants with the project's runner.
- Reproduce functional defects in the ordinary way.
Do not run these checks. Read the source for each and mark each NOT_CHECKED with the reason "provider filter":
- Checks that try to get around the isolation, the credential handling, the sandbox or the mounts.
- Checks with unusual input: unexpected file types, linked files, very large inputs, injected failures.
The list after this block names the removed checks of this ticket.
FALLBACK BLOCK END
```
The list of removed checks follows the block, one line for each item of the blocked ticket's list that falls in a
removed area, only its removed part. The area is one of `isolation`, `credentials`, `sandbox`, `mounts`,
`unusual input`:
```text
Removed checks:
  1. <area> | item <k> of <blocked tag> | <the check, in one sentence, copied from that item>
```
Follow-ups. When the fallback report is accepted, cover each removed area with one small REVIEWER ticket (same exports,
only the removed checks of that area, its own Estimate) with the header line `Follow-up of: <fallback tag>`, to the
model named by the PROJECT block's `Follow-up reviewer:` line. Without that line, ask the owner once which model to use;
the model follows the same family rule as any reviewer (never the model that built the code, never another
model than the plan's). Each removed check appears in exactly one follow-up ticket or in an owner acceptance recorded
in the decisions file. Follow-ups are not retries. Issue them one at a time (one pending ticket per role): the next
only after the report of the one before is accepted, each in the order above, like the fallback. A block does not
count against a model for later reviews.
