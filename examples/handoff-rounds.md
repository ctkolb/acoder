# Synthetic handoff fragment: a used plan-review round and fix rounds

Everything here is invented: the stage, tags, findings, words and dates. The imagined stage S2 is
STANDARD, and no ticket or report of it is shipped. Only the `Fix rounds` line has a fixed form (the
orchestrator's fix rounds reference); the other lines show what a handoff keeps, in no required form.

## Plan review of S2

Sheet: S2 plan sheet, revision 1.
Round: demo-S2-R-SPEC-r5 and demo-S2-R-SPEC-r6, two reviewers that did not read each other. Both
reports are accepted.
Classes:

- demo-S2-R-SPEC-r5 F-01: R, in the BUILD ticket with a named check.
- demo-S2-R-SPEC-r6 F-01: P; the owner's answer: "Accept it and add it to the contract."

The accepted P changed the contract, which no round had read, so the BUILD ticket waited. Sheet now:
revision 2.
Another round, in the owner's words: "One more plan review of the S2 sheet."; used by
demo-S2-R-SPEC-r7.
Report of demo-S2-R-SPEC-r7: accepted, no finding.

## Fix rounds

Fix rounds S2: 2 | demo-S2-B-FIX-r11: round 1; demo-S2-B-FIX-r13: not taken up; demo-S2-B-FIX-r14: round 2 | owner decision before round 3: "One more fix round for demo-S2-R-CONFIRM_FIX-r15 F-02.", 2026-01-15, for demo-S2-R-CONFIRM_FIX-r15 F-02, unused

## Open findings

- demo-S2-R-CONFIRM_FIX-r15 F-02 (MEDIUM): open after round 2; the owner decided one more fix round.
- demo-S2-R-CODE-r9 F-03 (LOW): deferred, rule 5, authorized by the PROJECT line `Low findings: defer`.
- Advisory item (demo-S2-R-CODE-r9): name the parsing helper after what it returns. Listed once, not
  ticketed.
- Suspected concern (demo-S2-R-CODE-r9): a very large input may be slow; a timing run with such an input
  would confirm it. CRITICAL or HIGH if true: no, so it is listed and not ticketed.
