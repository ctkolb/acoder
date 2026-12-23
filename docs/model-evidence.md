# Model evidence

The data behind the [Model Recommendations](../README.md#model-recommendations), cut by role, by model and by tier, with the sample size of every cell. The README gives the advice; this page shows how much weight each piece of it can bear.

Data as of 2026-12-23.

## Where the numbers come from

| Source | What it is | Size |
|---|---|---|
| **The replay** | One HIGH-tier ticket, rebuilt and re-reviewed many times from the same frozen base and ticket. Each review is scored against a list of known defects from black-box probes, by a judge model that does not know which reviewer it is scoring. | 73 reviews, 9 builds, 1 ticket |
| **Release records** | Every session log, ticket and report of real acoder runs: which model and effort actually ran (from the session logs, not the sessions' own claims), what each review found, the FIX rounds, and the token use. | 17 finished releases since 2026-11-24, across five projects (acoder itself plus four others), about 750 tickets |

How to read the two:

- **Replay numbers are controlled but narrow.** Every reviewer saw the same code, so differences are real for that ticket, but it is one ticket.
- **Release numbers are broad but uncontrolled.** Different code, tiers and tickets, and every severity is the reviewing model's own call. The fair comparisons there are the **paired** ones, where two reviewers looked at the same export.
- **Cost is list-price equivalent.** Claude Code and Codex ran on subscriptions, so dollars are tokens times list price. On a subscription the real limit is quota. On 2026-12-22 every Claude figure on this page was recomputed with the current list prices for cached input, which are lower than the ones used before; Claude costs fell by about a third and the Codex figures did not move. The replay's build costs were rescaled, not recomputed.
- **A new version is a new model.** Results belong to the version that ran: GPT-6.2 Sol, GPT-6 Astra, Sonnet 5.5. GPT-6.3 Astra has only the release data shown below, and Sonnet 5.6 and Opus 5.6 have none yet.
- **Small samples are marked.** A cell with n under 5 is a lead, not a result.

## Reviewers

### Recall on known defects (the replay)

Known new defects found per review, out of 10 to 11.

| Reviewer and effort | Reviews (n) | Found per review |
|---|---|---|
| GPT-6.2 Sol, high | 6 | about 7 |
| GPT-6 Astra, high | 2 | 5 |
| GPT-6.2 Sol, medium | 4 | 4 to 5 |
| Claude Fable 5.2, high | 4 | 3.5 |
| Claude Fable 5.2, medium | 4 | 3.25 |
| Opus 5.5, high | 4 | 1.3 to 2.7 |
| Sonnet 5.5, high | 4 | 1.3 |
| GPT-6 Luna, high | 6 | 0.3 to 0.7 |
| GLM-5.3 and DeepSeek V4.1 Flash, high | 6 | 0 to 0.3 |

**The plan-made defect.** The plan introduced one defect into both original builds. Sol high and Astra caught it in 6 of 6 completed reviews, and Claude reviewers in 0 of 20.

### Paired reviews on the same export (releases)

| Comparison | Pairs (n) | Result | Strength |
|---|---|---|---|
| Sol high against Luna high, HIGH tier | 24 | Sol found more, or was stricter, in all 24 | Sign test p < 0.0001 |
| Sol high against Luna high, STANDARD tier | 1 | Sol found a MEDIUM that Luna missed | One pair |
| Sol high after Fable 5.2 had passed the code | 6 stages (4 HIGH, 2 LOW) | Sol found a MEDIUM or worse in all 6, including 1 HIGH | p ≈ 0.03, three projects |
| Fable 5.2 medium after Sol's review and fixes | 1 stage (HIGH) | Fable found a new MEDIUM (a decision issue, reproduced) and 4 LOWs | One stage |
| Fable 5.2 medium after Opus 5.5 high follow-up reviews (Sol's own reviews there were cut short by the provider's filter) | 2 stages (HIGH, security boundary) | Fable found defects neither had reported on both: 9 LOWs on one, 1 HIGH and 7 more on the other | Two stages, one release; Fable also wrote the plan |
| Sol plus Luna, against Sol alone (replay) | 2 | Luna added nothing | Small |
| Sol plus Sol, against Sol alone (replay) | 4 | The second Sol added 0.3 to 2 known defects | Small |

So a second review from another model adds something even after Sol, but the only measured case of Fable after Sol is one stage. Fable after Opus is two stages.

### CODE reviews in releases, by model

Severities are the reviewers' own. Different reviewers saw different code, so these rows describe each model's typical output, not a ranking.

| Reviewer | CODE reviews (n) | Findings per review | HIGH or CRITICAL per review | MEDIUM per review | Share reproduced | List cost per review |
|---|---|---|---|---|---|---|
| GPT-6 Luna, high | 87 | 1.7 | 0.24 | 0.6 | 56% | about $0.15 to $0.20 |
| GPT-6.2 Sol, high | 53 | 4.7 | 0.47 | 2.0 | 62% | about $0.80 to $1.50 |
| Claude Fable 5.2 (high and medium) | 14 | 7.1 | 0 | 1.5 | 63% | about $7 at medium (27 reviews, $3 to $11); $8 to $14 at high |
| Opus 5.5, high (follow-up reviews, one release) | 6 | 8.7 | 0.17 | 3.3 | not counted | about $6 to $7 |
| GLM-5.3, high | 18 | 2.6 | 0 | 0.3 | 34% | about 10 times Luna |

Fable reports many LOWs. In releases where both reviewed and Sol's review ran to completion, the MEDIUM and HIGH defects came from Sol. The Fable row has not been recounted since 2026-12-13; six later Fable reviews found 1 HIGH, 7 MEDIUM and 29 LOW.

**GPT-6.3 Astra as a code reviewer** (medium effort, one release, acoder v0.4.2): after the provider's filter stopped Sol twice on one fix confirmation, Astra did three confirmation rounds on that stage. Each round found new HIGH defects (3, 3 and 2), on code that had already been through four Sol rounds; Astra marked nearly all of its findings reproduced, and the orchestrator reproduced the HIGH findings of the last two rounds itself. On the release's HIGH stage, where Sol's review stopped incomplete with 1 MEDIUM, Astra's review after the fix found 1 more MEDIUM. A review cost about $1.70 and moved the five-hour Codex window by 9 or 10 points. This is a lead, not a comparison: Sol and Astra never finished a review of the same export, and the code changed between rounds.

**GPT-6 Luna as the only reviewer** (one release, LOW and STANDARD tiers, housekeeping changes): 5 reviews found 1 LOW, at about $0.11 a review. Two of the five could not finish because the reviewer's sandbox lacked what the tests needed. There is no ground truth for that code, so this is a cost figure and not a recall one.

## Plans and plan reviews

Plan sheets for HIGH or design-heavy work went through repeated SPEC reviews, by Sol high unless the row says otherwise. Each number is the HIGH findings in that round.

| Plan | Planner | Tier | Rounds | HIGH findings per round | Outcome |
|---|---|---|---|---|---|
| Plan 1 | Claude Fable 5.2, medium | LOW (a game feature) | 3 | 17, 13, 4 | Not accepted; the owner went ahead |
| Plan 2 | Claude Sonnet 5.5, high | HIGH | 3 | 4, 3, 3 | Not accepted; the stage was parked |
| Plan 3 | Claude Fable 5.2, medium | HIGH | 5 | 10, 6, 6, 4, 4 | Not accepted; the owner narrowed the design after round 3 and built after round 5, with the open findings as required corrections |
| Plans 4 to 8 (one release, five stages) | Claude Fable 5.2, medium | STANDARD | 3 to 5 each | 3, 2, 2, 1, 0; 1, 0, 0; 1, 0, 1, 0; 4, 3, 0; 3, 1, 0 | None accepted: HIGH findings reached 0 in every series, but 2 to 14 MEDIUMs stayed open; all five were built |
| Plan 9 (a whole-run plan), reviewed by GPT-6.3 Astra, medium | Claude Fable 5.2, medium | STANDARD, with two HIGH stages | 2 | 12, 11 | Not accepted; the owner settled the open findings by decision |
| Plan 10, reviewed by GPT-6.3 Astra, medium | Claude Fable 5.2, medium | STANDARD | 2 | 2, 2 | Not accepted; open findings carried into the build, which then needed four FIX rounds |
| Plans 11 to 14 (acoder v0.4.2, four stages), reviewed by GPT-6.3 Astra, medium | Claude Fable 5.2, medium | STANDARD, one HIGH | 1 each | 6; 7; 1; 5 | None accepted; each was built after one round, with 5, 2, 1 and about 7 FIX rounds |

What the series show:

- **No plan was ever accepted, by Sol or by Astra 6.3.** That is 14 plans, with 29 Sol reviews and 8 Astra reviews. In plans 1 to 3 the HIGH count fell over the first two rounds and then settled at 3 to 4. In plans 4 to 8, smaller STANDARD stages, it reached 0 in three to five rounds while MEDIUMs kept the verdict at NOT_READY.
- **Astra 6.3 as a plan reviewer is not calibrated.** Its eight reviews cost about $1.20 to $1.40 each at medium. No second reviewer read the same sheets, so nothing shows what it missed or over-called.
- **Building from an unaccepted plan worked out.** Plan 3's build drew 1 HIGH and 3 MEDIUM findings in its code review. Two FIX rounds cleared them. The seven builds from plans 4 to 8 drew no HIGH finding in Sol's code reviews, a MEDIUM in 5 of 7, and 1.4 FIX rounds per build.
- **Planners are not compared yet.** Plan 2 is the only plan from another model, and it covered different work. No test has given the same brief to two planners.
- **Fable planning is not cheap.** Plan 1 cost about $19 over three sheets, more than all the builds of that release. Plan 3 cost about $45 over seven sheets, more than its Opus build and fixes (about $35). In the release of plans 4 to 8, Fable's 19 sheets cost about 2.4 times the Sonnet builds and fixes they planned. A sheet cost about $7 at the median (45 sheets, $2 to $42). Five sheet runs in two releases stopped at the Claude 5-hour usage limit and had to be resumed.
- **Fable medium as a SPEC reviewer** (one sheet, written by Opus) found 1 HIGH and 22 MEDIUMs.

## Builders

### Known defects per build (the replay)

| Builder | Builds (n) | Known defects left per build | Further defects confirmed later | List cost per build |
|---|---|---|---|
| Opus 5.5, high | 3 | 5, 8, 8 | not checked | about $4 |
| Sonnet 5.5, high | 3 | 5, 7, 8 | not checked | about $2 |
| GPT-6.2 Sol, high | 2 | 1, 3 | 7, 4 | not comparable (Codex) |

One defect was in every build, and it came from a gap in the spec.

**The known list favoured the Sol builds.** It was drawn from the two original Claude builds, so a build from another vendor could only lose points for making the same mistakes. Four Claude reviews of the Sol builds reported 25 findings outside the list. Rerunning their reproductions on the base, the two original builds and both Sol builds confirmed 7 and 4 distinct defects in the Sol builds, including a silent write to the wrong file in each. With those, the Sol builds stand at about 8 and 7, level with the Claude builds. The Claude builds were not searched the same way, so this shows no difference between the builders; it does not show Sol behind. One of the confirmed defects is also in both original Claude builds and was not on the list.

The same applies to reviewer recall above: it counts only defects on the known list. The Claude reviewers found 4 to 8 valid defects per review on Sol-built code, more than their 1 to 3 on Claude-built code, so recall against a list built from one vendor's builds understates a reviewer on another vendor's code.

### FIX rounds per HIGH BUILD (releases)

| Builder | HIGH BUILDs (n) | FIX rounds per build | Median | Mean |
|---|---|---|---|---|
| Opus 5.5, high | 8 | 2, 1, 1, 1, 7, 2, 3, 2 | 2 | 2.4 |
| Sonnet 5.5, high | 10 | 0, 1, 2, 1, 4, 3, 4, 4, 5, 2 | 2.5 | 2.6 |

The two are indistinguishable (rank test p ≈ 0.6). With 8 to 10 builds a side, only a large gap would show, and ticket difficulty varies more than the builders do: the 7-round build was the hardest ticket of its release, and Sonnet's last two builds (4 and 5 rounds) were security-boundary stages reviewed by three models, which finds more to fix.

**Cost:** an Opus HIGH build session cost about 2 to 2.4 times a Sonnet one in the releases that had both. The replay gives the same ratio.

**Sol as a release builder:** 2 LOW-tier stages, against 1 built by Sonnet in the same release. Reviewers found 1 MEDIUM in Sol's stage and 1 HIGH in Sonnet's. That is too few builds to read. Codex usage limits paused the Sol builder twice.

**GPT-6.3 Astra as a release builder** (medium effort, one release, three LOW-tier stages, 13 builder tickets): each stage needed one FIX round after a Fable 5.2 medium review, which found 1 MEDIUM and 12 LOWs in four reviews and no HIGH. One defect that only showed on a real phone got past both the builder and the reviewer. The builder cost about $1.25 a ticket at list price, less than the reviews of its work. There was no second builder on the same brief and no reviewer from a third vendor, so this says the model can do the work, not how it compares.

## Orchestrators

| Orchestrator | Releases (n) | Tickets | List cost per ticket | Tickets blocked by a plan gap |
|---|---|---|---|---|
| Sonnet 5.5, medium throughout | 3 | 24 to 133 | about $0.60 to $0.85 | 0 in 32; in 24, none, but 3 blocks from gaps in the orchestrator's own tickets; not recorded in the third |
| Sonnet 5.5, with a later session at high | 4 | 7 to 95 | about $0.95 to $1.25 | 7 in 95; 0 in 54; 0 in 7; not recorded in the fourth |
| Opus 5.5, medium | 1 | 19 | about $1.80 | 0 in 19 |

Three later releases with Sonnet 5.5 at medium throughout (17, 66 and 84 tickets) cost about $0.70 to $1.05 per ticket. A fourth (acoder v0.4.2, 70 tickets) cost about $1.25, but its longest orchestrator session also did unrelated housekeeping for the owner, so that figure is an upper bound. That release set out to cut orchestrator cost per ticket by shrinking the skill text; its own replay measured 6.8% more turns per ticket afterwards and an inconclusive cost change.

The Opus release had no plan-gap blocks, but it was a single, small release, so this is not a measured advantage. Two lessons are firmer:

- **The model drifts unless someone checks it.** In three releases planned with an Opus orchestrator, only the first session ran on Opus. Every later session started on the app's default, Sonnet.
- **So does effort.** In at least four releases, a later session ran at high effort while the plan said medium. That roughly doubles the orchestrator's cost per ticket.

Have the orchestrator state its model and effort at the start of each session, and check the session logs.

The orchestrator's measured calls, tokens and list cost per ticket for v0.3.1, v0.4.0 and v0.4.1 (the v0.4.2 baseline) are in [orchestrator-baseline.md](orchestrator-baseline.md).

## Where the money goes

Role shares of each finished release's list-price cost. Plan sheets count as builder work.

| Release | Tickets | Reviewer setup | Builders | Orchestrator | Reviewers | Cost per ticket |
|---|---|---|---|---|---|---|
| B1 | 32 | Luna, Sol on HIGH | 85% | 12% | 3% | $3.80 |
| B2 (Opus orchestrator) | 19 | Luna, Sol on HIGH | 43% | 52% | 4% | $3.40 |
| C1 | 133 | Luna, then Sol | 68% | 22% | 9% | $2.60 |
| B3 | 95 | Luna, Sol on HIGH | 55% | 38% | 6% | $2.80 |
| B4 | 25 | Luna, Sol second review on one stage | 39% | 55% | 6% | $1.80 |
| acoder v0.3.1 | 7 | Sol | 51% | 40% | 9% | $3.00 |
| acoder v0.4.0 (Fable planner) | 32 | Sol, Fable second review | 66% | 21% | 13% | $4.10 |
| acoder v0.4.1 (planning counted with the orchestrator) | 16 | Luna only | 29% | 70% | 1% | $2.80 |
| C2 (Fable planner) | 84 | Sol | 67% | 24% | 9% | $4.40 |
| acoder v0.2.2 | 23 | Fable high | 41% | 22% | 37% | $3.80 |
| D1 | 5 | Fable high | 33% | 10% | 57% | $4.80 |
| E1 | 41 | Fable high, then medium; Sol second review | 23% | 30% | 48% | $4.80 |
| acoder v0.3.0 | 54 | Fable medium; Sol second review | 41% | 27% | 32% | $4.50 |
| D2 (Fable planner) | 24 | Fable medium and Sol | 49% | 19% | 32% | $3.30 |
| D3 (GPT-6.3 Astra builder) | 17 | Fable medium | 33% | 21% | 46% | $3.20 |
| E2 (Fable planner, Astra 6.3 plan reviews) | 66 | Sol; Opus high follow-ups; Fable second review | 36% | 23% | 41% | $3.50 |
| acoder v0.4.2 (Fable planner; 4% went to its own replay measurement) | 70 | Sol; Astra 6.3 follow-ups | 42% | 44% | 11% | $2.90 |

- **With Sol or Luna reviewing,** reviews took 1% to 13% of the spend.
- **With Fable reviewing,** reviews took a third to three fifths of it.
- **When Sol's filter stops reviews,** the Claude reviews that replace them cost far more: in E2, eight Opus follow-up reviews and two Fable second reviews were about a third of the release, and Sol's 18 sessions about 6%.
- **Builders are otherwise the largest cost,** and the orchestrator grows when sessions run at high effort or handle many blocked tickets.

## Availability

| Event | Count | Where |
|---|---|---|
| Sol review stopped by the provider's filter | 14 of 44 tickets on security-style code (input handling, credentials, sandbox, mounts and dispatch rules) | 0 of 63 tickets on other code |
| GPT-6.3 Astra review stopped by the provider's filter | 1 of 1 on the same security-style code, tried after two Sol stops | 0 of 8 plan reviews and 0 of 4 code reviews |
| Sol stopped by the Codex usage limit | 2 reviews, 2 builder pauses | Long runs, or several projects sharing one plan |
| Fable stopped by the Claude 5-hour usage limit | 5 plan-sheet runs | Long planning runs |
| Sonnet builder stopped by the Claude 5-hour usage limit | 5 builds | Long builds, or several projects sharing one plan |
| Luna runs rejected as incomplete by the report validator | 3 of 9 | One release |

The Sol counts above run to 2026-12-22. The next release, acoder v0.4.2, added two filter stops in 15 Sol tickets, both on the same confirmation of fixes to malformed-input handling in a measurement tool. Whether that is security-style code is a judgment call, so it is not added to either column. One more Sol review there stopped at the Codex usage limit.

Plain defect-report wording in the review ticket ("checks", "defects", not "attack" or "exploit") and progress notes written as the review goes reduce what a filter stop costs. They did not prevent the stops: the five most recent came with that wording in place. In that release three narrower fallback reviews finished with checks left out, and Opus 5.5 high follow-up reviews covered the rest (six CODE reviews with 1 HIGH and 20 MEDIUM findings, and two fix confirmations).

## Not measured yet

- **Two planners on the same brief,** which is the only fair planner comparison.
- **Luna at LOW tier against another reviewer.** Every Luna pairing so far is HIGH tier, plus one STANDARD pair. The one release with Luna alone has no second review to compare with.
- **Sol as a builder,** beyond three release stages and two replay builds. The replay no longer suggests an advantage.
- **GPT-6 Astra in any role** beyond two replay reviews. One of those reviews, at high effort, used most of a five-hour Codex window.
- **GPT-6.3 Astra against anything.** It has eight plan reviews, four code reviews and thirteen builder tickets, all at medium, with no other model finishing the same sheet, export or brief. At medium a plan review or a small build moved the five-hour Codex window by about 1 to 12 points and a large build by about 20.
- **Sonnet 5.6 and Opus 5.6** in any role.
- **A reviewer for security-style code that the filter does not stop,** at Sol's recall. Opus and Fable are the stand-ins used so far, and their replay recall is a fifth to a half of Sol's.
- **An Opus orchestrator,** beyond one small release.
