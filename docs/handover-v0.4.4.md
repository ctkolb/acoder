# Hand-over note of v0.4.4 for #71 to #73

This note records what v0.4.4 decided and how its own run went, in counts. It holds no session text. The decisions are in [decisions.md](decisions.md), and the limits in [accepted-limits.md](accepted-limits.md).

## Policy shipped

Materiality and disposition (#69): a reviewer recommends a severity, and the orchestrator routes each finding by its DISPOSITION rules. A reproduced LOW may be deferred only with the owner's authorization, a LOW never waives a mandatory criterion, advisory items are listed and not ticketed, and a verdict closes nothing. Decisions D-102, D-104 and D-105.

Plan-review cap (#63): one plan-review round per sheet. A correction that an approved obligation settles goes into the BUILD ticket with a check; everything else is the owner's decision, and only the owner authorizes another round. Decisions D-106 and D-108.

Confirmation and fix count (#70): fix rounds are counted for each stage, the owner decides before a third, and the confirmation of a fix is bounded. Decisions D-109 and D-111.

## Decisions

- D-100 the objective brief of v0.4.4 (intake).
- D-101 the branch and base (record).
- D-102 the plan of S1 (answers to a plan sheet).
- D-103 which gates the dispatch helper enforces (record).
- D-104 the first code reviews of S1 (answers to a code review).
- D-105 one step of the build loop (answer to a fix round, from its confirmation).
- D-106 the plan of S2 and brief revision 2 (answers to a plan sheet).
- D-107 the helper reading of the plan-review cap (record).
- D-108 the hold that covers a FIX ticket (answers to a code review).
- D-109 the plan of S3 (answers to a plan sheet).
- D-110 the helper reading of the fix-round rule (record).
- D-111 the first fix round of S3 (answers to a fix round).
- D-112 the plan of S4 (answers to a plan sheet).
- D-113 the dispositions of the S4 reviews (record).

## Rounds

Counts of S4 go up to its second fix round; one more confirmation of S4 follows. A finding reported by two reviewers is counted once for each.

| Count | S1 | S2 | S3 | S4 |
| --- | --- | --- | --- | --- |
| Sheet revisions | 1 | 1 | 1 | 1 |
| Plan-review rounds | 1, two reviewers | 1, two reviewers | 1, two reviewers | 1, one reviewer |
| Plan-review findings | 6 HIGH, 11 MEDIUM | 9 HIGH, 9 MEDIUM, 1 LOW | 10 HIGH, 10 MEDIUM, 1 LOW | 3 MEDIUM, 14 LOW |
| Classes of those findings | not in the records read | 19 R | 19 R, 2 P | 13 R, 4 P |
| Code reviews | 2 | 2 | 2 | 2 |
| Fix rounds | 2 | 1 | 1 | 2 |
| Confirmations with a report | 2 | 1 | 1 | 1 |
| Code-review findings | 1 HIGH, 5 MEDIUM, 7 LOW | 4 MEDIUM, 5 LOW | 3 MEDIUM, 5 LOW | 4 MEDIUM, 9 LOW |

Routes of the code-review findings:

- S1: the confirmation listed 7 findings, 6 fixed in the first fix round and 1 in the second. Of the other entries, 1 LOW was deferred and 1 needed no change (D-104); some entries are one defect reported by both reviewers, and the records read give no route for each of the rest. To the owner: the two open-state defects (D-104) and the fix that failed (D-105).
- S2: 6 fixed, 2 deferred (LOW), 1 rejected. To the owner: 1, then fixed (D-108).
- S3: 8 fixed, 0 deferred, 0 rejected. To the owner: the findings of both code reviews, before the fix (D-111).
- S4: the confirmation found all 12 listed finding ids fixed; 1 deferred (LOW, `acoder-S4-R-CODE-r123` F-05, D-113), 0 rejected. One defect was reported by both reviewers. The confirmation also found 1 new LOW, which went into the second fix round.

The plan-review findings were answered in the revised sheets. The proposals of S3 (2) and of S4 (4), and one part of another finding of S4, went to the owner.

## Exceptions and disputed grades

- S1: one defect was graded HIGH by one reviewer and MEDIUM by the other; the owner had it treated as HIGH (D-104).
- S1: the first code review ended incomplete; the checks it left out were covered in the confirmation, with no new review (D-104).
- S2: the owner raised the size ceiling of the always-read text in a revision of the brief (D-106).
- S2: one finding was rejected because it went against an accepted point (D-108).
- S3: one defect was graded MEDIUM by one reviewer and LOW by another.
- S1 and S4: a usage limit stopped a review ticket, one confirmation and one plan review; neither was a provider block. The review was issued again.
- Interventions of the owner: the answers to the four plan sheets, the decisions on the code reviews of S1 to S3, and the revision of the brief.
- Deferred findings that mattered later: none recorded.

## Where the new rules would have changed a route

The run was orchestrated with the installed v0.4.3 skills under its own working rules (D-100), which are close to the new ones. Each line below is an estimate of what the v0.4.3 text alone would have done.

- Estimate: the two LOW findings deferred in S2 would likely have gone into a fix round.
- Estimate: the plan sheets of S1 to S3, each NOT_READY after its round, would likely have had a second round.
- Estimate: no third fix round came up in any stage, so the new decision before it would have changed no route.

## Open questions

- The deferred LOW findings of the code reviews: 1 of S1, 2 of S2 and none of S3, as the routes above count them. S4 has 1 more, as its route counts it. They can be overturned.
- Also left open, none of them a deferred finding of a code review: 1 builder note and 1 advisory item of S1, with further unconfirmed items, and 5 of the 6 builder notes of S3 that S4 did not close.
- The route of a finding, the plan-review cap and the count of fix rounds are enforced by text only (L-38, L-39, L-40).
- No trial of the policy on a model was made.
- What #71 to #73 may want to measure: the rounds of each stage against the ledger, the findings by route, how often a deferred LOW matters later, how often the owner orders a further plan-review round, and how often the count in a handoff differs from the ledger.
