# Owner interventions: what needed the owner, and how often (#73, v0.4.6)

Observation only. It changes no permission, no automatic start and no gate. The dispositions are suggestions for the triage of #56.

## Answer

- Counted by replies, from v0.4.0 on, except v0.4.1, the most frequent cause is the yes to start a session: 36 in v0.4.4 and 29 in v0.4.5.
- Counted by decisions, plan answers lead in v0.4.4: 68 decisions in 4 replies. In v0.4.0 review findings lead (43).
- HIGH work always asks, and most tickets in v0.4.4 (30 of 44) and v0.4.5 (29 of 40) were HIGH.
- LOW and STANDARD work still asks too: after a stage has used its 6 standing starts, and for the replacement of a stopped ticket. In v0.4.2 that was most of its 47 yeses.
- Hand starts of role sessions have nearly gone: 7 in v0.3.1, 5 in v0.4.0, 1 in v0.4.3, none in v0.4.1, v0.4.2, v0.4.4 and v0.4.5.
- One reply has answered up to 19 numbered points at once, all as recommended. That supports asking in fewer, fuller messages, not asking less about risk.
- A usage limit or a provider block is a stop, not an owner act, and is counted apart: 6 in v0.4.2, the most in one release.
- The owner has not said which interruptions cost most. Frequency is not cost, so this report cannot rank them.

## Counting rule

- One event is one owner act or decision with proof: a ledger event, a handoff line or a decisions entry.
- It is keyed by release, stage, ticket or boundary, and class. Several sources for one key count once.
- A recorded reply gives as many events as the decisions it records: its numbered points, finding ids or listed items (the largest holds 19). An unnumbered choice or approval counts one. So does "all" where no record gives the number, which makes such a count a floor.
- "Replies and acts" counts a recorded reply or act once for each ticket, boundary or class it answers, however many decisions it holds. So one reply that answers two kinds of thing, such as a change and a start, counts twice, and a total counts these cause occurrences, not separate replies. The records do not always show which answers came in one reply, so the number of separate replies is unknown.
- A usage limit or a provider block is a machine stop, not an event. An owner act that follows it, such as the yes for a replacement or an instruction to wait, counts.
- Push, merge, tag and install are the owner's by rule in every release. Records of them are uneven, so they are not counted.
- No proof means unknown, not counted.
- One reader classed and counted each event. Read small differences as noise.

## Columns

Never add the columns together: the releases differ in size, tier and record keeping.

| Column | Sample |
|---|---|
| v0.3.1, v0.4.0, v0.4.1, v0.4.2, v0.4.3 | pre-policy |
| v0.4.4 | transition: the run that wrote the policy; a post-policy sample in the issue's words |
| v0.4.5 | post-policy |

In the tables: `n/r` not recorded, `-` does not apply (removed, or nothing of that kind). v0.2.1 and v0.2.2 were not examined.

## Causes and frequency

Events, by the counting rule (decisions count one each):

| Cause | v0.3.1 | v0.4.0 | v0.4.1 | v0.4.2 | v0.4.3 | v0.4.4 | v0.4.5 |
|---|---|---|---|---|---|---|---|
| Yes to start a role session | 0 | 27 | 3 | 47 | 3 | 36 | 29 |
| Start a role session by hand | 7 | 5 | 0 | 0 | 1 | 0 | 0 |
| Start an orchestrator session | n/r | n/r | n/r | n/r | 1 | n/r | n/r |
| Run or approve a pilot or measurement | 0 | 1 | 0 | 10 | 0 | 0 | 0 |
| Confirm the brief and run setup | 1 | 2 | 1 | 5 | 1 | 1 | 6 |
| Answer a plan: questions, departures, choice of sheet | 8 | 13 | 0 | 17 | 1 | 68 | 22 |
| Decide on review findings | 7 | 43 | 0 | 28 | 0 | 13 | 2 |
| Choose a direction: scope, design, more rounds, park | 0 | 10 | 1 | 25 | 2 | 2 | 4 |
| Answer a blocked or incomplete report | 1 | 0 | 4 | 6 | 0 | 0 | 6 |
| Approve record text or a gate result | 1 | 3 | 1 | 7 | 1 | 0 | 1 |
| Told the run to wait for a usage window | 0 | 0 | 0 | 1 | 0 | 0 | 0 |
| A tool limit needed the owner | 1 | 0 | 0 | 0 | 0 | 1 | 4 |
| Housekeeping approval (branch, clean, pack, delete) | 0 | 0 | 0 | 4 | 0 | 0 | 3 |
| Paste a usage reading | 1 | n/r | - | - | - | - | - |
| All counted | 27 | 104 | 10 | 150 | 10 | 121 | 77 |

The same causes counted by replies and acts. A cause that is not listed has the same figures as above.

| Cause (replies and acts) | v0.3.1 | v0.4.0 | v0.4.1 | v0.4.2 | v0.4.3 | v0.4.4 | v0.4.5 |
|---|---|---|---|---|---|---|---|
| Confirm the brief and run setup | 1 | 2 | 1 | 3 | 1 | 1 | 2 |
| Answer a plan: questions, departures, choice of sheet | 2 | 7 | 0 | 4 | 1 | 4 | 3 |
| Decide on review findings | 2 | 4 | 0 | 3 | 0 | 4 | 1 |
| Choose a direction: scope, design, more rounds, park | 0 | 10 | 1 | 11 | 2 | 2 | 4 |
| Answer a blocked or incomplete report | 1 | 0 | 4 | 4 | 0 | 0 | 3 |
| Approve record text or a gate result | 1 | 2 | 1 | 5 | 1 | 0 | 1 |
| All cause occurrences | 16 | 58 | 10 | 92 | 10 | 48 | 50 |

## Machine stops

From the ledgers. These are in none of the other tables.

| Machine stop | v0.3.1 | v0.4.0 | v0.4.1 | v0.4.2 | v0.4.3 | v0.4.4 | v0.4.5 |
|---|---|---|---|---|---|---|---|
| Usage limit | 0 | 2 | 0 | 4 | 0 | 3 | 0 |
| Provider block | 0 | 1 | 0 | 2 | 1 | 0 | 1 |

A usage stop: suggested "Bound", which is a change to an owner gate (see the implications). A provider block is a gate on the reviewer model: keep its fallback rules.

## Safeguards and suggested dispositions

| Cause | Ceremony or safety gate | Existing safeguard | Suggested |
|---|---|---|---|
| Yes to start a role session | Gate for HIGH and outside the bounds; ceremony inside them | Standing line (LOW and STANDARD, capped per stage) since v0.4.0; HIGH always asks; stop list | Bound |
| Start a role session by hand | Ceremony (a tool limit or a plan choice) | The dispatch helper answers `manual` and says why | Remove where process dispatch can do the work |
| Start an orchestrator session | Ceremony | Handoff file; a setting to continue after a stage close | Keep; merge with a stage-close reply where context allows |
| Run or approve a pilot or measurement | Gate (spends the owner's plan) | The command is printed; no role runs it | Keep |
| Confirm the brief and run setup | Gate | Intake; the brief is recorded in the decisions file | Keep |
| Answer a plan: questions, departures, choice of sheet | Gate for a new requirement or a HIGH sheet; ceremony for a clean one | One plan-review round; unasked corrections (class R) since v0.4.4; HIGH sheets are approved | Merge: one numbered list per stage |
| Decide on review findings | Gate for a disputed or new item and an accepted limit | v0.4.4 rules: reproduced findings are fixed, or a LOW deferred, without asking | Keep |
| Choose a direction: scope, design, more rounds, park | Gate | The owner owns scope; one plan review; a stop before a third fix | Keep |
| Answer a blocked or incomplete report | Gate for a contract conflict; ceremony for a sandbox limit | A blocked entry stops standing starts in its stage | Keep the gate; remove the sandbox causes |
| Approve record text or a gate result | Gate for an accepted limit or a gate result; ceremony for wording | Text is quoted into the ticket; pin tests | Merge with the stage close |
| Told the run to wait for a usage window | Neither (a resource choice) | Cut points; a stopped ticket's replacement is asked | Keep; the restart question is under the implications |
| A tool limit needed the owner | Ceremony | The helper refuses rather than guesses | Remove the causes |
| Housekeeping approval (branch, clean, pack, delete) | Gate for any deletion | No role deletes what it did not make | Keep |
| Paste a usage reading | Ceremony | Removed in v0.4.1 (D-87) | Remove (done) |
| Push, merge, tag, install | Gate | Roles cannot do them | Keep |

"Bound" means allow it inside closed limits. "Merge" means ask it together with another question.

## By class, place and stage

| Class | v0.3.1 | v0.4.0 | v0.4.1 | v0.4.2 | v0.4.3 | v0.4.4 | v0.4.5 |
|---|---|---|---|---|---|---|---|
| Decision | 17 | 71 | 5 | 85 | 5 | 84 | 38 |
| Routine acknowledgment | 2 | 28 | 3 | 54 | 3 | 36 | 33 |
| Usage interruption | 0 | 0 | 0 | 1 | 0 | 0 | 0 |
| Tool gap | 1 | 0 | 2 | 0 | 0 | 1 | 6 |
| Manual start | 7 | 5 | 0 | 10 | 2 | 0 | 0 |

| Place | v0.3.1 | v0.4.0 | v0.4.1 | v0.4.2 | v0.4.3 | v0.4.4 | v0.4.5 |
|---|---|---|---|---|---|---|---|
| Plan loop | 8 | 64 | 0 | 44 | 2 | 81 | 29 |
| Review and fix confirmation | 10 | 24 | 4 | 60 | 2 | 35 | 29 |
| Approval boundary | 5 | 15 | 4 | 33 | 5 | 4 | 16 |
| Stage close | 4 | 1 | 2 | 13 | 1 | 1 | 3 |

| Stage | v0.3.1 | v0.4.0 | v0.4.1 | v0.4.2 | v0.4.3 | v0.4.4 | v0.4.5 |
|---|---|---|---|---|---|---|---|
| Run level | 1 | 2 | 1 | 2 | 2 | 1 | 11 |
| S1 | 6 | 51 | 1 | 53 | 2 | 36 | 30 |
| S2 | 16 | 51 | 3 | 13 | 2 | 27 | 2 |
| S3 | 4 | 0 | 2 | 5 | 4 | 33 | 8 |
| S4 | 0 | 0 | 2 | 13 | 0 | 24 | 7 |
| S5 | 0 | 0 | 1 | 64 | 0 | 0 | 3 |
| S6 | 0 | 0 | 0 | 0 | 0 | 0 | 16 |

Stage numbers name different work in each release. "Run level" holds events tied to no stage.

## By ticket type

Each cell reads `tickets: yes / by hand / standing (+other events on those tickets)`. `N?` marks tickets with no recorded start, all of which were never run.

| Ticket type | v0.3.1 | v0.4.0 | v0.4.1 | v0.4.2 | v0.4.3 | v0.4.4 | v0.4.5 |
|---|---|---|---|---|---|---|---|
| Plan | - | 11: 11/0/0 (+13) | - | 4: 0/0/4 (+11) | 2: 0/1/1 (+0) | 8: 6/0/2 (+68) | 2: 2/0/0 (+10) |
| Plan review | - | 8: 8/0/0 (+32) | - | 4: 1/0/3 (+32) | 2: 0/0/2 (+1) | 8: 7/0/1 (+0) | 4: 4/0/0 (+12) |
| Build and records | 4: 0/4/0 (+9) | 3: 2/1/0 (+0) | 7: 0/0/7 (+3) | 17: 10/0/7 (+7) | 3: 1/0/2 (+0) | 4: 3/0/1 (+0) | 8: 4/0/4 (+4) |
| Code review | 1: 0/1/0 (+6) | 2: 2/0/0 (+17) | 5: 1/0/4 (+1) | 9: 6/0/3 (+4) | 4: 0/0/4 (+0) | 10: 7/0/1, 2? (+13) | 12: 9/0/2, 1? (+4) |
| Fix | 2: 0/2/0 (+1) | 3: 1/2/0 (+0) | 4: 2/0/2 (+0) | 26: 22/0/4 (+10) | 2: 1/0/1 (+0) | 6: 6/0/0 (+0) | 7: 5/0/2 (+1) |
| Fix confirmation | - | 2: 2/0/0 (+0) | - | 10: 8/0/2 (+9) | 1: 1/0/0 (+0) | 8: 7/0/1 (+1) | 7: 5/0/2 (+5) |
| Survey | - | 3: 1/2/0 (+1) | - | - | - | - | - |
| All tickets | 7: 0/7/0 | 32: 27/5/0 | 16: 3/0/13 | 70: 47/0/23 | 14: 3/1/10 | 44: 36/0/6, 2? | 40: 29/0/10, 1? |

## Why hand starts happened

v0.3.1 ran every ticket by hand. In v0.4.0 two runs needed the network and the other three were the Opus build and fixes, started by hand as the brief said. In v0.4.3 it was a Codex builder.

## Why LOW and STANDARD starts were still asked

Standing starts exist from v0.4.0 and were first used in v0.4.1.

| LOW and STANDARD tickets | v0.3.1 | v0.4.0 | v0.4.1 | v0.4.2 | v0.4.3 | v0.4.4 | v0.4.5 |
|---|---|---|---|---|---|---|---|
| Tickets | - | - | 16 | 63 | 14 | 14 | 11 |
| Asked | - | - | 3 | 40 | 3 | 6 | 1 |
| ... after the stage had used its standing starts | - | - | 0 | 35 | 2 | 3 | 0 |
| ... else a replacement of a stopped ticket | - | - | 3 | 2 | 1 | 1 | 1 |
| ... other, reason not classed | - | - | 0 | 3 | 0 | 2 | 0 |

## Standing starts in a HIGH stage

This is exposure, not an extra count: these yeses are already in the tables above.

| HIGH-tier tickets | v0.3.1 | v0.4.0 | v0.4.1 | v0.4.2 | v0.4.3 | v0.4.4 | v0.4.5 |
|---|---|---|---|---|---|---|---|
| Tickets | 0 | 32 | 0 | 7 | 0 | 30 | 29 |
| Needed a yes or a hand start | 0 | 32 | 0 | 7 | 0 | 30 | 28 |
| ... after the first of their stage | 0 | 30 | 0 | 6 | 0 | 27 | 24 |
| ... of these, fix confirmations and retries | 0 | 5 | 0 | 0 | 0 | 5 | 7 |

The narrow form under discussion (after the first yes of a HIGH stage, its fix confirmations and retries start inside a cap) would have reached the last row: 5 of 32 in v0.4.0, 5 of 30 in v0.4.4, 7 of 28 in v0.4.5. A wide form (every later ticket of the stage) would have reached the third row, and would include builds and fixes. Either one moves an approval gate, so it needs the owner's decision and its own tests.

## Implications

- **#56.** Candidates for the owner to weigh:
  - The yes inside a HIGH stage (above). Yeses to start are the largest group of replies in v0.4.4 and v0.4.5, and this moves an approval gate.
  - The cap of 6 standing starts per stage: 35 yeses came after it in v0.4.2, 3 in v0.4.4, 0 in v0.4.5.
  - Plan and finding questions, asked as one numbered message per stage.
  - An automatic restart of a session cut off by a usage limit. This changes a gate: today a blocked stage, a usage stop included, stops its standing starts until the owner answers, and the replacement is always asked. A restart removes that owner point, so it needs the owner's explicit approval and its own tests. Terms to approve or change:
    - Eligible: a LOW or STANDARD standing start, ended only by a recorded usage limit, after the recorded reset, inside the stage's cap, once per ticket.
    - Refused: HIGH; a ticket the owner was asked about or started by hand; a provider block; a ticket that is already a restart, fallback or retry.
    - Escalated to the owner: a second cause (a failed gate, a rollout not accepted, unexplained changes in the tree), a second usage stop, no recorded reset time, an unclear cause, a used-up cap.
    - In every case the partial work stays unreviewed.
  - Fixing tool causes, which needs no new authority.
- **#48 (Codex builder).** The records show one hand start for a Codex builder, in v0.4.3. None followed: v0.4.4's records say none was used because the helper does not start one. That is weak evidence either way, since a plan avoids what the helper cannot start.
- **#55 (start a Codex builder without a question).** It follows #48. Nothing here supports it on its own.
- **#54 (notifications).** The records show which events needed the owner, not which message was seen or how long work waited. A redesign should set apart "an answer is waiting" from information.

## What process dispatch could not do

From the records of these releases:

- Run a real tool session that needs the network (survey runs in v0.4.0, started by hand).
- Run tests that open a local port: the process sandbox refuses, so the orchestrator reruns the gate, and some reviews came back incomplete.
- Start a Codex builder: the dispatch helper does not (#48; the plain Codex sandbox cannot commit).
- Read back the effort of a Claude session.
- Finish past a usage limit or a provider block.
- Run measurements on the owner's plan: by rule the owner starts them.

The container decision is made (removed in v0.4.5). This list is recorded for #56 and does not reopen it.

## Gaps

- The owner gave no ranking of the costliest interruptions. **Question for the #56 triage: which three cost most?**
- No waiting time: the records show that an answer came, not how long work stood still.
- Interruptions outside these records are invisible: chat clarifications, permission prompts, reading time. No session transcript was consulted.
- v0.3.1: no dispatch records (all hand starts). The only release whose records note a usage paste.
- v0.4.0: the S1 run table is not in the handoff.
- v0.4.1 and v0.4.2: start types come from run tables, because the ledger seldom quotes the owner.
- v0.4.3: the ledger seldom quotes the owner, so some questions may be missing.
- v0.4.4: replies given at a stage close are not recorded.
- Orchestrator starts: only v0.4.3 has a record that the owner started one. Records of other releases show that sessions ran, not who started them, or show nothing, so those starts are unknown and not counted.
- A decision count depends on how a record lists what was decided.
- A low count can mean a thin record.
