# Model evidence

The data behind the [Model Recommendations](../README.md#model-recommendations), cut by role, by model and by tier, with the sample size of every cell. The README gives the advice; this page shows how much weight each piece of it can bear.

Data as of 2026-12-13.

## Where the numbers come from

| Source | What it is | Size |
|---|---|---|
| **The replay** | One HIGH-tier ticket, rebuilt and re-reviewed many times from the same frozen base and ticket. Each review is scored against a list of known defects from black-box probes, by a judge model that does not know which reviewer it is scoring. | 73 reviews, 9 builds, 1 ticket |
| **Release records** | Every session log, ticket and report of real acoder runs: which model and effort actually ran (from the session logs, not the sessions' own claims), what each review found, the FIX rounds, and the token use. | 12 finished releases since 2026-11-24, across five projects (acoder itself plus four others), about 500 tickets |

How to read the two:

- **Replay numbers are controlled but narrow.** Every reviewer saw the same code, so differences are real for that ticket, but it is one ticket.
- **Release numbers are broad but uncontrolled.** Different code, tiers and tickets, and every severity is the reviewing model's own call. The fair comparisons there are the **paired** ones, where two reviewers looked at the same export.
- **Cost is list-price equivalent.** Claude Code and Codex ran on subscriptions, so dollars are tokens times list price. On a subscription the real limit is quota.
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
| Sol plus Luna, against Sol alone (replay) | 2 | Luna added nothing | Small |
| Sol plus Sol, against Sol alone (replay) | 4 | The second Sol added 0.3 to 2 known defects | Small |

So a second review from another model adds something even after Sol, but the only measured case of Fable after Sol is one stage.

### CODE reviews in releases, by model

Severities are the reviewers' own. Different reviewers saw different code, so these rows describe each model's typical output, not a ranking.

| Reviewer | CODE reviews (n) | Findings per review | HIGH or CRITICAL per review | MEDIUM per review | Share reproduced | List cost per review |
|---|---|---|---|---|---|---|
| GPT-6 Luna, high | 87 | 1.7 | 0.24 | 0.6 | 56% | about $0.15 to $0.20 |
| GPT-6.2 Sol, high | 53 | 4.7 | 0.47 | 2.0 | 62% | about $0.80 to $1.50 |
| Claude Fable 5.2 (high and medium) | 14 | 7.1 | 0 | 1.5 | 63% | about $10 at medium (21 reviews, $9.90 to $14.80); $12 to $17 at high |
| GLM-5.3, high | 18 | 2.6 | 0 | 0.3 | 34% | about 10 times Luna |

Fable reports many LOWs. In releases where both reviewed, the MEDIUM and HIGH defects came from Sol.

## Plans and plan reviews

Three plan sheets for HIGH or design-heavy work went through repeated Sol high SPEC reviews. Each number is the HIGH findings in that round.

| Plan | Planner | Tier | Rounds | HIGH findings per round | Outcome |
|---|---|---|---|---|---|
| Plan 1 | Claude Fable 5.2, medium | LOW (a game feature) | 3 | 17, 13, 4 | Not accepted; the owner went ahead |
| Plan 2 | Claude Sonnet 5.5, high | HIGH | 3 | 4, 3, 3 | Not accepted; the stage was parked |
| Plan 3 | Claude Fable 5.2, medium | HIGH | 5 | 10, 6, 6, 4, 4 | Not accepted; the owner narrowed the design after round 3 and built after round 5, with the open findings as required corrections |

What the series show:

- **No plan converged under Sol.** The HIGH count fell over the first two rounds and then settled at 3 to 4.
- **Building from an unaccepted plan worked out.** Plan 3's build drew 1 HIGH and 3 MEDIUM findings in its code review. Two FIX rounds cleared them.
- **Planners are not compared yet.** Plan 2 is the only plan from another model, and it covered different work. No test has given the same brief to two planners.
- **Fable planning is not cheap.** Plan 1 cost about $25 over three sheets, more than all the builds of that release. Plan 3 cost about $55 over seven sheets, more than its Opus build and fixes (about $51). Two of plan 3's sheet runs stopped at the Claude 5-hour usage limit and had to be resumed.
- **Fable medium as a SPEC reviewer** (one sheet, written by Opus) found 1 HIGH and 22 MEDIUMs.

## Builders

### Known defects per build (the replay)

| Builder | Builds (n) | Known defects left per build | List cost per build |
|---|---|---|---|
| Opus 5.5, high | 3 | 5, 8, 8 | about $6 |
| Sonnet 5.5, high | 3 | 5, 7, 8 | about $3 |
| GPT-6.2 Sol, high | 2 | 1, 3 | not comparable (Codex) |

One defect was in every build, and it came from a gap in the spec.

### FIX rounds per HIGH BUILD (releases)

| Builder | HIGH BUILDs (n) | FIX rounds per build | Median | Mean |
|---|---|---|---|---|
| Opus 5.5, high | 8 | 2, 1, 1, 1, 7, 2, 3, 2 | 2 | 2.4 |
| Sonnet 5.5, high | 7 | 0, 1, 2, 1, 4, 3, 4 | 2 | 2.1 |

The two are indistinguishable (exact rank test p = 1.0). With 7 or 8 builds a side, only a large gap would show, and ticket difficulty varies more than the builders do: the 7-round build was the hardest ticket of its release.

**Cost:** an Opus HIGH build session cost about 2 to 2.4 times a Sonnet one in the releases that had both. The replay gives the same ratio.

**Sol as a release builder:** 2 LOW-tier stages, against 1 built by Sonnet in the same release. Reviewers found 1 MEDIUM in Sol's stage and 1 HIGH in Sonnet's. That is too few builds to read. Codex usage limits paused the Sol builder twice.

## Orchestrators

| Orchestrator | Releases (n) | Tickets | List cost per ticket | Tickets blocked by a plan gap |
|---|---|---|---|---|
| Sonnet 5.5, medium throughout | 3 | 24 to 133 | about $0.60 to $1.25 | 0 in 32; in 24, none, but 3 blocks from gaps in the orchestrator's own tickets; not recorded in the third |
| Sonnet 5.5, with a later session at high | 4 | 7 to 95 | about $1.40 to $1.90 | 7 in 95; 0 in 54; 0 in 7; not recorded in the fourth |
| Opus 5.5, medium | 1 | 19 | about $2.80 | 0 in 19 |

The Opus release had no plan-gap blocks, but it was a single, small release, so this is not a measured advantage. Two lessons are firmer:

- **The model drifts unless someone checks it.** In three releases planned with an Opus orchestrator, only the first session ran on Opus. Every later session started on the app's default, Sonnet.
- **So does effort.** In at least four releases, a later session ran at high effort while the plan said medium. That roughly doubles the orchestrator's cost per ticket.

Have the orchestrator state its model and effort at the start of each session, and check the session logs.

## Where the money goes

Role shares of each finished release's list-price cost. Plan sheets count as builder work.

| Release | Tickets | Reviewer setup | Builders | Orchestrator | Reviewers | Cost per ticket |
|---|---|---|---|---|---|---|
| B1 | 32 | Luna, Sol on HIGH | 87% | 11% | 2% | $5.60 |
| B2 (Opus orchestrator) | 19 | Luna, Sol on HIGH | 43% | 55% | 3% | $5.10 |
| C1 | 133 | Luna, then Sol | 71% | 23% | 6% | $3.90 |
| B3 | 95 | Luna, Sol on HIGH | 56% | 40% | 4% | $4.20 |
| B4 | 25 | Luna, Sol second review on one stage | 39% | 56% | 5% | $2.60 |
| acoder v0.3.1 | 7 | Sol | 52% | 42% | 6% | $4.50 |
| acoder v0.4.0 (Fable planner) | 32 | Sol, Fable second review | 65% | 22% | 13% | $5.60 |
| acoder v0.2.2 | 23 | Fable high | 40% | 20% | 40% | $5.70 |
| D1 | 5 | Fable high | 30% | 9% | 61% | $7.80 |
| E1 | 41 | Fable high, then medium; Sol second review | 22% | 29% | 49% | $7.10 |
| acoder v0.3.0 | 54 | Fable medium; Sol second review | 37% | 29% | 34% | $6.70 |
| D2 (Fable planner) | 24 | Fable medium and Sol | 45% | 22% | 33% | $4.50 |

- **With Sol or Luna reviewing,** reviews took 2% to 13% of the spend.
- **With Fable reviewing,** reviews took a third to three fifths of it.
- **Builders are otherwise the largest cost,** and the orchestrator grows when sessions run at high effort or handle many blocked tickets.

## Availability

| Event | Count | Where |
|---|---|---|
| Sol review stopped by the provider's filter | 9 of 34 tickets on security-style code (input handling, credentials, sandbox and dispatch rules) | 0 of 21 tickets on other code |
| Sol stopped by the Codex usage limit | 2 reviews, 2 builder pauses | Long runs, or several projects sharing one plan |
| Fable stopped by the Claude 5-hour usage limit | 2 plan-sheet runs | Long planning runs |
| Luna runs rejected as incomplete by the report validator | 3 of 9 | One release |

Plain defect-report wording in the review ticket ("checks", "defects", not "attack" or "exploit") and progress notes written as the review goes reduce what a filter stop costs.

## Not measured yet

- **Two planners on the same brief,** which is the only fair planner comparison.
- **Luna at LOW tier.** Every Luna pairing so far is HIGH tier, plus one STANDARD pair.
- **Sol as a builder,** beyond three release stages and two replay builds.
- **Astra in any role** beyond two replay reviews. One Astra review used most of a five-hour Codex window.
- **An Opus orchestrator,** beyond one small release.
