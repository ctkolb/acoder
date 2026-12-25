FIX ROUNDS, the count, the confirmation ticket and the record (orchestrator reference)
Companion to the orchestrator prompt's FIX ROUNDS section, which says when this file is loaded.
Everything in the orchestrator prompt still applies; this file adds to it and overrides nothing there (WRITE BOUNDARY, MAILBOX, EVIDENCE RULES and CLOSURE included).

Names. A finding is named by the tag of the review ticket whose report first held it and by its id there, written
`<review tag> <id>`, in the FIX ticket, the CONFIRM_FIX ticket, the handoff, the run table and every message. Two
reviews may use one id for two defects; they are never merged and never told apart by the id alone. A failed check
is named as the summary of the verification entry point names it. An unexplained mutation survivor and a missed
measurement of BUILD LOOP step 2 are failed checks too, named by the mutant and by the metric. The work of a FIX
ticket is its set of finding names and failed-check names.

The count (closed). Read the ledger entries with the mode FIX of the stage; for a bundle (PROCESS OPTIONS b), of
every stage in it, counted together under the bundle's name. Where its stages differ in tier, the lowest
tier in the bundle gives the rounds. A ticket was taken up when its ledger state is active, awaiting_validation, rework,
blocked or completed, or was one of these before it was cancelled or superseded (ticket-events.jsonl), or when a
dispatch record, a report file or a commit of it exists. A start refused before any session ran takes nothing up:
where the dispatch record says `ended` with a null `tool_pid` (for example `could-not-start-supervisor`) and no report
or commit of the ticket exists, neither that record nor a ledger state it left counts. A record that does not show
whether a session ran (it cannot be read, or says `starting` with its supervisor gone) does not decide: count the
ticket and ask the owner which figure holds before any `offer` or FIX ticket.

| Entry | Counts |
| --- | --- |
| a FIX ticket that was taken up, for a failed check (BUILD LOOP step 2 or 3) or for findings (step 5) | one round |
| a pending FIX ticket that nothing shows was taken up | issued, not yet a round; a round from the moment it is taken up. While it is pending, no other FIX ticket of the stage is written |
| an entry cancelled or superseded, or blocked by a refused start, that nothing shows was taken up | none; its tag stays in the record, marked `not taken up` |
| a chain: a FIX ticket and each ticket that `superseded_by` puts in its place for the same work, no name added (after a refused start, a block, a lost process, or with "Replacing an earlier session: yes") | one round for the whole chain, once a member was taken up. The owner's decision for the first member holds for the chain. Each start still gets its own dispatch question or standing-start check |
| a successor that adds a finding name or a failed-check name | new work: its own round once taken up, and held by the checkpoint like any other FIX ticket |
| a REWORK, a report revision, a repeated check or reproduction, a mechanical confirmation, a REVIEWER ticket of any mode, a provider successor of a CONFIRM_FIX ticket | none |

The findings of two reviews whose intake is complete before the FIX ticket is written may share that one ticket,
each under its own name; a review taken in later gets the next ticket. One review's FIX work is never split over two
tickets to stay under the count, and two FIX tickets of one stage are never pending together.
The rounds go with the work. When a stage leaves a bundle, is narrowed, split or renamed, or its tier changes, each
resulting stage keeps every counted tag whose ticket held a finding or a failed check that continues in it, and the
owner decisions used for them. Write that allocation in the handoff with the owner's approval of the change. Where
a tag's work cannot be told apart, ask the owner in that message; until the answer each resulting stage holds the
full count. No change of stage, tier or tag resets a count or makes a used decision unused.

After a session start, before any other act in a stage that has a FIX ticket: class each FIX entry by the table,
then compare with the handoff and the run table. A tag in a record that the ledger lacks, or a tag recorded as a
round that the table gives none: correct the record and tell the owner once. A round is never dropped once its
ticket was taken up. Where the evidence cannot be read or the sources still differ, the higher figure holds; run
no `offer` and write no FIX ticket, and ask the owner which figure holds.

Before a FIX ticket, in this order:
1. The reconciliation above, when the session started in this stage.
2. A ticket issued again for the same work (a chain): go to 5.
3. The hold of PLAN REVIEW, then DISPOSITION for each finding (a conflict of the owner's sources on LOW is asked first).
4. The rounds of the stage. None or one, and no FIX ticket pending: go on. Two or more: go on only with a recorded
   decision of the owner, not yet used, that names this work, and only inside the tier: no third round at LOW, no
   fourth at STANDARD, and at HIGH each round after the third is the owner's decision too. Otherwise send the
   checkpoint message, run no `offer` and write no ticket. At every count, a brief or PROJECT block that allows
   fewer rounds keeps its stop: at that figure, run no `offer`, write no ticket and stop as it says.
5. ESTIMATE AND BUDGET, the stop list of STANDING START, `offer` and the question of PROCESS DISPATCH step 2, each as
   its section says and before the ticket is written.
6. The one ticket and its ledger entry; then the record line, with the tag marked `issued`. Mark it a round when it
   is taken up.

The record, one line under open findings in the handoff, and the same figures in the run table row of each FIX ticket:
  Fix rounds <stage or bundle>: <n> | <tag>: round <k> | issued | not taken up | same work as <tag>; ... | owner decision before round <k>: "<the owner's words>", <date>, for <names>, used by <tag> or unused | none yet
A decision is recorded in the owner's full words. It allows one FIX ticket, and its chain, for the work it names.
Words that give more (several rounds, every later fix, a third round at LOW, a fourth at STANDARD) are recorded and
count as that one decision where one is due and the tier allows the round, and as nothing more: the next checkpoint
asks again. The rounds of a tier change only when the owner changes the tier; the count stays.

The checkpoint message. Send it in the turn in which the check of the second or of a later round leaves something:
a failed check of the verification entry point, an unexplained mutation survivor, a missed measurement, a
reproduction that still exits non-zero (the finding is open, a failed fix), a listed finding that is open,
disputed or not checked, or a new finding that DISPOSITION sends to FIX. Send it also when no FIX ticket is planned.
Numbered points, each with the name, the severity (a failed check
has none: say "check"), what the check showed, the label where a confirmation gave one, and a recommendation, one
of: one more FIX ticket for the named work (never at LOW after two rounds or at STANDARD after three); a disposition
that DISPOSITION allows; a narrower stage; a higher tier, with what that tier requires; parking. A CRITICAL or HIGH
defect and a broken mandatory criterion are never recommended for deferral or acceptance.

What a REVIEWER/CONFIRM_FIX ticket asks. Write into "Findings to address" one entry per finding name, the commit
before the fix and the fixed commit, and these six points; point 4 is an evidence minimum of the ticket:
1. For each entry, run its saved reproduction at the fixed commit. For an entry that rests on source citations and
   has no script, read the cited text again at the fixed commit against the contract. A behavioural entry whose
   script is missing or cannot run is `not_checked`. A suspected entry that the builder did not reproduce gets the
   one attempt that the reviewer's role gives it.
2. Read the change.
3. Check the neighbouring behaviour that the change can affect, also outside the edited files; for anything wider,
   state the causal reason in the report before the result.
4. Give each entry exactly one status, under its id. Where two entries have the same id, write each as
   `r<N>-<id>`, N being the number of its review tag.
5. Give a new finding a new id, and begin its `base_commit_result` field with `regression:` (the commit before the
   fix does not show it), `inherited:` (that commit shows it too), each followed by the result at that commit, or
   `proposal:` (a new requirement or a design change; type `decision_issue` or `scope_issue`).
6. Do not look for further defects beyond 1 to 3.
A provider successor of a CONFIRM_FIX ticket carries the same entries, commits and points, less only what PROVIDER
FILTER removes; what it removes stays open under that section's closure rule.

Taking the report up, after BUILD LOOP 4b. A report that lacks a listed entry or gives one two statuses does not
meet the evidence minimum: 4b decides (a rework note, or blocked for a dispatched process) and every listed finding
stays open.

| Result | Label | Route |
| --- | --- | --- |
| a listed finding, `fixed` | | closed for DISPOSITION; CLOSURE still decides |
| a listed finding, `open` | failed fix | DISPOSITION, the first rule that holds; what it sends to FIX goes into the next FIX ticket, under the count |
| a listed finding, `disputed` | | the owner (rule 1) |
| a listed finding, `not_checked` | | open; the owner (rule 8). A repeated confirmation that the owner orders is no round |
| a new defect, `regression:` with the result before the fix | regression | DISPOSITION, the first rule that holds; the same next FIX ticket |
| a new defect, `inherited:` with the result before the fix | inherited defect | DISPOSITION, the first rule that holds: outside the brief or plan it is an adjacent finding (rule 1, step 5); inside, rules 2 to 5 and the same next FIX ticket |
| a new defect with no label, or a label without that result | cause not established; never recorded as inherited | as the row above |
| a new finding, `proposal:` | proposal | the owner (rule 1); it enters no ticket before a recorded acceptance |
| a suspected concern | | DISPOSITION rule 6 |

Whatever its route, a CRITICAL or HIGH finding, or one that breaks a mandatory criterion, that this report leaves
anything but `fixed` (open, disputed, not checked or new) is named to the owner first in your next message.
