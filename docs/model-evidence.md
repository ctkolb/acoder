# Model evidence

The data behind the [Model Recommendations](../README.md#model-recommendations), cut by role, by model and by tier, with the sample size of every cell. The README gives the advice; this page shows how much weight each piece of it can bear.

Data as of 2027-01-01.

## Where the numbers come from

| Source | What it is | Size |
|---|---|---|
| **The replay** | One HIGH-tier ticket, rebuilt and re-reviewed many times from the same frozen base and ticket. Each review is scored against a list of known defects from black-box probes, by a judge model that does not know which reviewer it is scoring. | 73 reviews, 9 builds, 1 ticket |
| **Release records** | Every session log, ticket and report of real acoder runs: which model and effort actually ran (from the session logs, not the sessions' own claims), what each review found, the FIX rounds, and the token use. | 31 finished runs since 2026-11-24, across six projects (acoder itself plus five others), about 1,270 tickets; three of them, B5, acoder v0.4.7 and F2, had closed their last stage and were not yet tagged when they were counted |

How to read the two:

- **Replay numbers are controlled but narrow.** Every reviewer saw the same code, so differences are real for that ticket, but it is one ticket.
- **Release numbers are broad but uncontrolled.** Different code, tiers and tickets, and every severity is the reviewing model's own call. The fair comparisons there are the **paired** ones, where two reviewers looked at the same export.
- **Cost is list-price equivalent.** Claude Code and Codex ran on subscriptions, so dollars are tokens times list price. On a subscription the real limit is quota. On 2026-12-22 every Claude figure on this page was recomputed with the current list prices for cached input, which are lower than the ones used before; Claude costs fell by about a third and the Codex figures did not move. The replay's build costs were rescaled, not recomputed.
- **A new version is a new model.** Results belong to the version that ran: GPT-6.2 Sol, GPT-6 Astra, Sonnet 5.5. GPT-6.3 Astra has only the release data shown below. Sonnet 5.6 and Opus 5.6 have release data only from E3 on, and their rows say so.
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
| Sol high and GPT-6.3 Astra medium, started side by side on the same first export | 1 bundled export (STANDARD, acoder v0.4.3) | Each reported 1 MEDIUM the other did not. Astra's was reproduced; Sol's was a documentation gap with nothing to run. Sol's first attempt was stopped by the provider's filter | One export |
| Sol high and GPT-6.3 Astra medium on the same plan sheet (SPEC) | 2 rounds of one HIGH-tier plan | They shared 7 and then 6 findings. Sol alone reported 13 and 11, Astra alone 5 and 1 | One plan |
| Sol high and Opus 5.6 high, started side by side on the same first export | 4 exports (3 HIGH, 1 STANDARD, acoder v0.4.4) | Findings of MEDIUM or higher: Sol 12, Opus 5. Both rated 1 that high; Opus reported 3 of Sol's as LOW; Sol did not report 4 of Opus's 5, of which the orchestrator reproduced 3 (one a regression). A Sol review cost about $0.60, an Opus review about $2.70 | Four exports, one release; severities are each reviewer's own |
| Sol high and Opus 5.6 high on the same first export, Opus not seeing Sol's report | 4 exports (all HIGH, B5) | Findings of MEDIUM or higher: Sol 4, Opus 4, none shared; one LOW was shared. Opus marked all of its findings reproduced. A Sol review cost about $1.00, an Opus review about $3.70 | Four exports, a second release and project |
| Sol high, Opus 5.6 high and Fable 5.2 medium, each on both builds of one paired stage | 2 builds of one sheet (STANDARD, B5) | The Codex usage limit stopped Sol's first two reviews. Opus reported 4 and 3 MEDIUMs. Fable reported only LOWs (5 and 3) at about $10 a review. Sol's reruns reported 3 MEDIUMs on one build, and 2 HIGH and 1 MEDIUM on the other; both HIGH findings were defects Opus had reported as MEDIUM | One stage |
| Sol high and Opus 5.6 high on the same first export | 6 exports (all HIGH; 3 in acoder v0.4.5, 3 in E4) | Findings of MEDIUM or higher: Sol 6, Opus 2, none shared. On two of the six the provider's filter stopped Sol's review and a narrower Sol fallback stood in, one of them incomplete. A Sol review cost about $0.90 to $1.00, an Opus review about $3.30 to $3.50 | Six exports, two more releases |
| Sol high, Opus 5.6 high and a second fresh Sol high session, each alone on the same first export | 1 export (HIGH, acoder v0.4.5) | Sol: 1 LOW. Opus: 1 LOW that neither Sol session reported. Second Sol: 1 MEDIUM and 2 LOW; the MEDIUM was the first Sol's LOW, now reproduced, and the two LOWs were new. The second Sol review cost about $1.40, the Opus review about $3.50 | One export |
| Sol high and Opus 5.6 high on the same first export | 3 exports (all HIGH, B6) | Findings of MEDIUM or higher: Sol 5, Opus 5, none shared; Opus had at least one on each export. No HIGH from either. The Codex usage limit stopped Sol's first attempt on one export and a second one replaced it. A Sol review cost about $1.40, an Opus review about $4.20 | Three exports, one more release |
| Sol high, Opus 5.6 high and a second fresh Sol high session, each alone on the same first export, a second time | 1 export (HIGH, B6; one of the three above) | Sol: 1 MEDIUM and 2 LOW. Opus: 2 MEDIUM. Second Sol: 1 LOW, the same defect as one of Opus's MEDIUMs, which the first Sol had missed. All were reproduced. The second Sol review cost about $1.40, the Opus review about $4.70 | One export |
| A second fresh Sol high session, added afterwards on exports that already had a Sol high and an Opus 5.6 high review (original ticket and prompt, on the frozen export) | 15 exports in 4 releases (acoder v0.4.4 and v0.4.5, B5, E4), run twice; 12 finished each time, 3 stopped by the provider's filter | Exports with a confirmed finding of MEDIUM or higher that the first Sol review had missed: second Sol 5, Opus 7 in the first trial; 4 and 7 in the second. Over all 15 exports the two second Sol reviews together had such a finding on 6, Opus on 9. Neither found any of the 13 that Opus had. A second Sol review cost about $1 | Two runs per export; nearly all of the second Sol's exports are from one release |
| Sol plus Luna, against Sol alone (replay) | 2 | Luna added nothing | Small |
| Sol plus Sol, against Sol alone (replay) | 4 | The second Sol added 0.3 to 2 known defects | Small |

So a second review from another model adds something even after Sol, but the only measured case of Fable after Sol is one stage. Fable after Opus is two stages. Opus 5.6 beside Sol is seventeen exports in five releases and three projects: Sol reported 27 findings of MEDIUM or higher and Opus 16, one of them shared, with an Opus review at about three to four times the cost of a Sol one. On eleven of the seventeen exports Opus reported a MEDIUM that Sol had not. No review by Opus 5.6 has rated a finding HIGH. A second Sol review adds something too, but less often and not the same things: two trials on 15 older exports gave it a new finding of MEDIUM or higher on 5 and then 4 of 12, against 7 for Opus each time, at about a third of the cost.

How to read that comparison:

- The rule was written before the runs: a second Sol counts as an equal second reviewer if it adds on at least as many exports as Opus minus two. The first trial reached that number exactly and the second missed it by one, so the result is a lead.
- The count depends on judgment. Findings on text that can be read two ways were left out, two in the first trial and four in the second, three of the six rated HIGH. With them it would be six both times, and the second trial would have repeated the first.
- The overlap does not depend on it. None of Opus's 13 additions was found by either second Sol review, so replacing Opus by a second Sol would trade one set of findings for another.
- The filter stopped three of 15 reviews in each trial. One export was stopped every time Sol read it; the others varied.

### CODE reviews in releases, by model

Severities are the reviewers' own. Different reviewers saw different code, so these rows describe each model's typical output, not a ranking.

| Reviewer | CODE reviews (n) | Findings per review | HIGH or CRITICAL per review | MEDIUM per review | Share reproduced | List cost per review |
|---|---|---|---|---|---|---|
| GPT-6 Luna, high | 94 | 1.7 | 0.23 | 0.6 | 56% | about $0.15 to $0.20 |
| GPT-6.2 Sol, high | 140 | 4.0 | 0.32 | 1.7 | 54% | about $0.50 to $1.50 |
| Claude Fable 5.2 (high and medium) | 29 | 5.7 | 0.03 | 1.0 | 65% | about $7 at medium (29 reviews, $3 to $11); $8 to $14 at high |
| Opus 5.5, high (follow-up reviews, one release) | 6 | 8.7 | 0.17 | 3.3 | not counted | about $6 to $7 |
| GLM-5.3, high | 18 | 2.6 | 0 | 0.3 | 34% | about 10 times Luna |
| Opus 5.6, high (second and follow-up reviews, eight releases) | 27 | 3.7 | 0 | 0.9 | 75% | about $2 to $5 |
| GPT-6.3 Astra, medium (three releases) | 4 | 2.0 | 0 | 0.5 | 62% | about $1 to $2.50 |

Fable reports many LOWs. In releases where both reviewed and Sol's review ran to completion, the MEDIUM and HIGH defects came from Sol. The table counts CODE review tickets, each a full review of a build, in finished releases up to 2027-01-01. Each review is given to the model its own session log names. Confirmations of fixes are separate tickets and are not in it. Fable's one HIGH came in a second review after Opus. The Sol row is GPT-6.2 only; six reviews by GPT-6.1 Sol are left out. A review that ended NOT_READY without a finding is still counted (11 of Luna's, 10 of Sol's, 1 of Astra's), and so are three Sol reviews that the provider's filter stopped after they had written findings (two, seven and four). Two Sol reviews that the Codex usage limit stopped before they wrote any finding are left out.

**GPT-6.3 Astra as a code reviewer** (medium effort, one release, acoder v0.4.2): after the provider's filter stopped Sol twice on one fix confirmation, Astra did three confirmation rounds on that stage. Each round found new HIGH defects (3, 3 and 2), on code that had already been through four Sol rounds; Astra marked nearly all of its findings reproduced, and the orchestrator reproduced the HIGH findings of the last two rounds itself. On the release's HIGH stage, where Sol's review stopped incomplete with 1 MEDIUM, Astra's review after the fix found 1 more MEDIUM. A review cost about $1.70 and moved the five-hour Codex window by 9 or 10 points. This is a lead, not a comparison: Sol and Astra never finished a review of the same export, and the code changed between rounds.

**GPT-6 Luna as the only reviewer** (one release, LOW and STANDARD tiers, housekeeping changes): 5 reviews found 1 LOW, at about $0.11 a review. Two of the five could not finish because the reviewer's sandbox lacked what the tests needed. There is no ground truth for that code, so this is a cost figure and not a recall one.

**GPT-6.2 Sol as the only reviewer of a small LOW-tier run** (D4, two stages of a game, built by Sonnet 5.6 high from the brief with no reviewed plan sheet): three CODE reviews, all NOT_READY, found 4 MEDIUMs and 6 LOWs, 7 of the 10 reproduced, at about $0.70 a review. Each build needed one FIX round, and the one confirmation of fixes came back READY. One review ended incomplete on a single check. The owner's desktop playtests reported no defect in the reviewed code, but the phone check was not done before the release, and in D3 the defect that got past the review showed only on a phone. No second reviewer read this code, so this is a cost and an outcome, not a recall figure.

The next release of the same game (D5, same models, tier and number of stages) gave the same picture. Two CODE reviews, both NOT_READY, found 4 MEDIUMs and 5 LOWs, 6 of the 9 reproduced, at about $0.75 a review. The one confirmation of fixes found a new LOW that a fix had introduced. One stage needed one FIX round and the other two. This time the owner's playtests covered a computer and a phone. They found no fault in how the code behaved. They did send back one menu layout, which had been built as the approved brief described it. The builder reported four more LOW input faults that the reviews had not listed, and the owner accepted them.

**GPT-6.2 Sol as the only reviewer of one STANDARD stage** (E5, shell scripts that keep test runs apart from a live service, their tests and upgrade instructions; Sonnet 5.6 high builder, no planner): two CODE reviews, both NOT_READY, found 1 HIGH, 6 MEDIUMs and 5 LOWs, 5 of the 12 reproduced, at about $1.30 a review. The Codex usage limit stopped the first after its findings were written. The owner settled its HIGH with a documented restriction instead of code. The second was a full review after the first FIX round, and two of its four findings were earlier ones that the round had not closed. The stage used both FIX rounds it was allowed. No second reviewer read this code.

**A small run where every confirmation found something new** (F1, the first acoder release of a small local web tool, two stages planned as LOW; Sonnet 5.6 high builder, Sol the only reviewer, no planner): two CODE reviews, both NOT_READY, found 2 HIGHs, 9 MEDIUMs and 9 LOWs, 16 of the 20 reproduced, at about $0.85 a review. The owner rejected one of the MEDIUMs and kept the behavior behind another. Five confirmations of fixes followed, at about $0.65 each. They confirmed every fix they checked, and still all five came back NOT_READY, with 7 new MEDIUMs and 7 new LOWs, 13 of the 14 reproduced. Some of these were older defects that the first review had not listed. Two of the MEDIUMs came in with the fix of a LOW. The first stage used the two FIX rounds that LOW allows. The owner raised the second stage to STANDARD to get a third. Both stages closed with findings that the owner accepted as documented limits, not with a READY review. The FIX rounds cost as much as the builds. The owner's check of the finished pages, on a computer and a phone, found nothing wrong. No second reviewer read this code, so the run does not show how much another reviewer would have found.

**GPT-6.2 Sol as the only reviewer of research tools and reports** (acoder v0.4.6: a written protocol, two command-line tools tested with stand-ins only, and three reports; Sonnet 5.6 high builder, one reviewed plan sheet): three CODE reviews, all NOT_READY, found 4 HIGHs, 8 MEDIUMs and 5 LOWs, 8 of the 17 reproduced, at about $0.65 a review. The bundle of the two tools drew more than half of them. Six confirmations of fixes followed, at about $0.45 each. The provider's filter stopped one. Four came back NOT_READY, with 2 new MEDIUMs, 3 new LOWs and one HIGH still open, and the last came back READY. Small findings were put off in this run unless they broke the approved definition of done. The three review rounds needed 2, 3 and 2 FIX rounds, two of them before the first review. The tools were never used with a real model, and no second reviewer read them, so nothing here shows what Sol missed.

**GPT-6.2 Sol as the only reviewer of a small helper program and its role text** (acoder v0.4.7: a program that records what a run is waiting for, its tests, and the instructions that call it; Sonnet 5.6 high as planner and builder, one reviewed plan sheet): two CODE reviews, both NOT_READY, found 3 MEDIUMs and 4 LOWs, 2 of the 7 reproduced, at about $0.65 a review. There was no HIGH. Three confirmations of fixes followed, at about $0.40 each, and none of them reported a new finding. Two came back READY. The third had reported every fix as good, but it ended incomplete on a rule about its own workspace and was repeated with a narrower ticket. The first review round needed two FIX rounds, the second of them for a test the orchestrator's own checks had shown to be unstable, and the other round needed one. All four LOWs were fixed, because each broke an item of the approved definition of done. No second reviewer read this code, so nothing here shows what Sol missed.

**A stopped review that held the run's worst defects** (F2, a background service for the tool of F1, two stages planned as STANDARD, the second raised to HIGH late; Sonnet 5.6 high builder): the provider's filter stopped Sol's first review on both stages. On each, a narrower Sol review of the same export and Opus 5.6 follow-ups on the checks left out replaced it: one follow-up on the first stage, three on the second. The first stopped review had already written 7 findings, 6 of them reproduced, among them the only 2 HIGHs of the run. Neither the narrower review nor the follow-up reported those two. The owner had them added to the FIX ticket as suspected, the builder reproduced both, and Sol confirmed both fixes. One reproduced MEDIUM of the same stopped review was in no later ticket or decision. The second stopped review left 4 MEDIUMs: three matched findings of the reviews that replaced it, and the fourth was also reproduced and fixed. So read the findings of a stopped review before setting it aside. The two complete Sol reviews found 2 MEDIUMs and 7 LOWs, and the five Opus reviews 2 MEDIUMs and 12 LOWs, at about $0.95 and $3.05 a review; the scopes differed, so this is not a paired comparison. One MEDIUM, in a check script, took three FIX rounds. After every review was READY, the owner's run against the real operating-system service found a restart that failed, which no session had been able to test.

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
| Plan 15 (one stage), reviewed by GPT-6.3 Astra, medium | Claude Fable 5.2, medium | STANDARD | 1 | 0 (6 MEDIUM) | READY_WITH_CHANGES, the first verdict short of NOT_READY; built with one FIX round |
| Plan 16 (one stage), each round reviewed by Astra 6.3 medium and Sol high side by side | Claude Fable 5.2, medium | HIGH | 2 | Astra 4, 1; Sol 4, 3 | Not accepted; a third sheet was built unreviewed, by two builders, and neither build drew a MEDIUM |
| Plan 17 (one stage), reviewed by GPT-6.3 Astra, medium | Claude Fable 5.2, medium | STANDARD | 2 | 4, 4 | Not accepted; a third sheet was built, two contradictions in it blocked two builds, and two FIX rounds followed |
| Plans 18 and 19 (acoder v0.4.3, the same stage from the same ticket) | 18: Claude Fable 5.2, medium, reviewed by Astra 6.3 medium. 19: GPT-6.3 Astra, medium, reviewed by Fable 5.2 medium | STANDARD | 1 each | 18: 7. 19: 0 (3 MEDIUM) | 18 NOT_READY, 19 READY_WITH_CHANGES; the owner chose 19, and its build needed one FIX round |
| Plans 20 to 23 (acoder v0.4.4, four stages). 20 to 22 reviewed by Sol high and Astra 6.3 medium side by side; 23 by Opus 5.6 high, after the Codex usage limit stopped Sol | Claude Fable 5.2, medium | 20 to 22 HIGH, 23 STANDARD | 1 each | 20: Sol 3, Astra 3. 21: Sol 5, Astra 4. 22: Sol 5, Astra 5. 23: 0 (3 MEDIUM) | 20 to 22 NOT_READY from both reviewers; 23 READY_WITH_CHANGES. Each sheet was revised once and built without a second review, with 2, 1, 1 and 2 FIX rounds |
| Plans 24 and 25 (B5, one stage from the same brief), each draft reviewed by Astra 6.3 medium and Sol high | 24: Claude Fable 5.2, medium. 25: Claude Opus 5.6, high | HIGH | 1 for 24; 2 for 25 | HIGH or CRITICAL. 24: Astra 10, Sol 13. 25: Astra 9, Sol 17; then Astra 4 | All NOT_READY; the owner took 25 with one sentence of 24. A third sheet was built unreviewed, with one FIX round |
| Plans 26 to 30 (B5, five stages), reviewed by Astra 6.3 medium; 29 by Opus 5.6 high, after the Codex usage limit stopped Astra | Claude Fable 5.2, medium | 26 and 27 HIGH, 28 to 30 STANDARD | 2 each | HIGH or CRITICAL. 26: 6, 3. 27: 1, 0. 28: 3, 0. 29: 1, 0. 30: 0, 0 (11 and 10 MEDIUM) | 26 and 30 NOT_READY twice; 27 and 28 READY_WITH_CHANGES on the second sheet, 29 on both. Each was built after the second round |
| Plan 31 (acoder v0.4.5, one sheet for the whole run), each round reviewed by Sol high and Astra 6.3 medium side by side | Claude Fable 5.2, medium | HIGH | 2 | Sol 7, 6; Astra 9, 1 | NOT_READY from both reviewers in both rounds; the owner accepted the sheet with the open findings carried into the builds, which needed 1, 1, 1, 1 and 3 FIX rounds |
| Plans 32 to 37 (E4, six stages), reviewed by Sol high; on 33 to 35 Astra 6.3 medium read the same sheet | Claude Fable 5.2, medium | 33 to 35 HIGH, the others STANDARD | 1 each | Sol 2; 1; 7; 3; 0 (8 MEDIUM); 2. Astra on 33 to 35: 0 (6 MEDIUM), 0 (3 MEDIUM), 6 | All NOT_READY. Astra ended two of its three reviews early by its own choice, with no adversarial or security checks. Each sheet was revised once and built without a second review, with 1, 2, 2, 2, 1 and 1 FIX rounds |
| Plan 38 (acoder v0.4.6, one sheet for the whole run), reviewed by Sol high | Claude Fable 5.2, medium | STANDARD | 2 | 13, 5 | NOT_READY twice; the owner approved the second sheet with the open findings carried into the builds, which needed 2, 3 and 2 FIX rounds in three bundles |
| Plan 39 (acoder v0.4.7, one sheet for the whole run), reviewed by Sol high | Claude Sonnet 5.6, high | STANDARD | 2 | 5, 4 | NOT_READY twice; the owner then narrowed the plan, which removed several open findings, and approved it with the rest carried into the builds, which needed 2 and 1 FIX rounds in two bundles |
| Plans 40 and 41 (F2, two stages), each written by the stage's builder and reviewed by Sol high | Claude Sonnet 5.6, high | STANDARD | 1 each | 8, 6 | Both NOT_READY. The owner answered the open points; the builds followed without a second review. The first needed 1 FIX round, the second 6, one of them before its first review and one after the owner's own check |
| Plans 42 and 43 (B6, one stage from the same brief), each draft reviewed by its own Sol high session | 42: Claude Fable 5.2, medium. 43: Claude Sonnet 5.6, high | HIGH | 1 for 42; 3 for 43 | HIGH or CRITICAL. 42: 11. 43: 8, 4, 3 | All NOT_READY; the owner took 43 with one check from 42, and built after the third round, with one FIX round |
| Plans 44 to 47 (B6, four stages), reviewed by Sol high | Claude Sonnet 5.6, high | 45 and 46 HIGH, 44 and 47 STANDARD | 1 for 44 and 47; 2 for 45 and 46 | HIGH or CRITICAL. 44: 6. 45: 6, 2. 46: 6, 6. 47: 3 | All NOT_READY. Built with the open findings carried into the builds, with 1, 1, 1 and 3 FIX rounds |

What the series show:

- **No plan was ever returned READY.** That is 47 plans, with 60 Sol reviews, 33 Astra 6.3 reviews, 1 Fable review and 3 Opus 5.6 reviews. Six drew a READY_WITH_CHANGES: plan 15 from Astra, plan 19, Astra's own sheet, from Fable, plan 23, a STANDARD documents stage, from Opus 5.6, plans 27 and 28 from Astra on their second sheets, and plan 29 from Opus 5.6. In plans 1 to 3 the HIGH count fell over the first two rounds and then settled at 3 to 4. In plans 4 to 8, smaller STANDARD stages, it reached 0 in three to five rounds while MEDIUMs kept the verdict at NOT_READY.
- **Astra 6.3 as a plan reviewer has six plans read beside Sol.** Its 28 reviews cost about $0.90 to $2.40 each at medium. On the first of those plans, Sol reported about twice as many findings and the two agreed on six or seven a round. On the other three (plans 20 to 22) the totals were close: Sol 10, 11 and 9 findings, Astra 7, 8 and 12; the overlap was not counted. On plan 24 nearly every finding was reported by both; on plan 25 Sol had nine findings of its own and Astra three. Nothing shows which of the unshared findings were right.
- **Building from an unaccepted plan worked out.** Plan 3's build drew 1 HIGH and 3 MEDIUM findings in its code review. Two FIX rounds cleared them. The seven builds from plans 4 to 8 drew no HIGH finding in Sol's code reviews, a MEDIUM in 5 of 7, and 1.4 FIX rounds per build.
- **Planners have three same-brief pairs.** Plans 18 and 19 came from the same ticket. Astra's sheet drew no HIGH finding from Fable; Fable's sheet drew seven from Astra. Each reviewer judged the other's sheet, so the two reviews are not on one scale, and it is one stage. Astra's sheet cost about $1.50 and Fable's about $4.50. Plans 24 and 25 are the second pair: Fable 5.2 medium and Opus 5.6 high, each draft read by both Astra and Sol. All four reviews were NOT_READY, with 9 to 17 HIGH or CRITICAL findings each, and the owner took the Opus draft with one sentence of Fable's. The drafts cost about $6 and $5. Plans 42 and 43 are the third: Fable 5.2 medium and Sonnet 5.6 high, each draft read by a separate Sol session. Both were NOT_READY, with 11 and 8 HIGH or CRITICAL findings, and seven topics came up in both reviews. The owner took Sonnet's draft with one check from Fable's. The drafts cost about $4.80 and $2.20. In none of the three pairs was Fable's sheet the one chosen.
- **Fable planning is not cheap.** Plan 1 cost about $19 over three sheets, more than all the builds of that release. Plan 3 cost about $45 over seven sheets, more than its Opus build and fixes (about $35). In the release of plans 4 to 8, Fable's 19 sheets cost about 2.4 times the Sonnet builds and fixes they planned. A sheet cost about $7 at the median (45 sheets, $2 to $42). Five sheet runs in two releases stopped at the Claude 5-hour usage limit and had to be resumed. In the release of plans 15 to 17, eight Fable sheets cost about $46, a third of the release and more than all its builds and fixes. In B5, eleven Fable sheets cost about $62, a fifth of the release. In E4, thirteen Fable sheets cost about $75, two fifths of the release and about two and a half times its builds and fixes. In acoder v0.4.5 one sheet covered the whole run and planning fell to under a fifth of the cost. acoder v0.4.6 did the same, and its two versions of the sheet and their reviews came to about an eighth. acoder v0.4.7 also used one sheet, this time by Sonnet 5.6 high. Its two versions cost about $1.30 each, against about $4 each for Fable's in v0.4.6. Planning and its reviews were about a sixth of that smaller release. The two sheets planned different work, so this compares cost and not quality. In F2 the builder wrote its own sheet for each stage: three versions at about $1.10 each, and with Sol's reviews about 7% of the release. In B6, with a sheet per stage again, eleven Sonnet 5.6 sheets cost about $25, or $2.25 each, and planning with its reviews was a bit under a quarter of the release. In B5, the release before it in the same project, Fable's sheets cost about $5.70 each.
- **Fable medium as a SPEC reviewer** (one sheet, written by Opus) found 1 HIGH and 22 MEDIUMs.

## Builders

### Known defects per build (the replay)

| Builder | Builds (n) | Known defects left per build | Further defects confirmed later | List cost per build |
|---|---|---|---|---|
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

**GPT-6.3 Astra against Sonnet 5.6 on the same sheet** (medium against high effort, one STANDARD stage, B5): both builds passed the gates and produced the same output pages. A panel of Sol, Opus 5.6 and Fable 5.2 reviewed each build. The behaviour defects of MEDIUM or higher that the orchestrator then ran reproduced on both builds, with one exception found only in Astra's: they came from the sheet's design, not from either builder. Sonnet's build needed one FIX round and Astra's two, and Astra's build and fixes cost about 2.6 times Sonnet's. The owner chose Astra's build, whose final self-check refused more malformed pages. This is one stage: it shows no difference in defects and a difference in cost.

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
**Sonnet 5.6 against Opus 5.6 on the same HIGH brief** (one stage, both at high effort, from the same reviewed plan sheet): four reviewers read each build (Sol, Astra 6.3, Opus 5.6 and Fable 5.2). No review found a MEDIUM or worse on either build, and neither needed a FIX round. The reviews listed 8 LOWs on Sonnet's build and 7 on Opus's, none reproduced. Sonnet used 172 tool calls and about $5.50; Opus used 93 and about $9.40. That is no difference shown, on one stage.

## The pipeline against a single session

Two releases have been done both ways, one run per arm each. Both times the single session cost less and its code was not worse by the checks made.

### A small release with no HIGH stage

One release (acoder v0.4.3, a small fix with three STANDARD stages and no HIGH stage) was done twice from the same base and the same issue: once by the pipeline, and once by a single Claude Fable 5.2 session at high effort that planned, built, asked for one Sol review and fixed what it found. The single session ran after the pipeline and could not see its branch. One run per arm.

| | Pipeline | Single session |
|---|---|---|
| Sessions | 16 (14 tickets) | 2 |
| List cost | about $33 | about $24 |
| Time from first to last log entry | about 12 hours, with an idle night | about 1.5 hours |
| Owner messages after the start | 11 | 0 |
| Existing tests removed or weakened | none | none |
| Full check at the final commit | passes, nothing left behind | passes, nothing left behind |

Both final commits then got the same blind review request. Opus 5.6 at high finished on both. Sol at high reported five findings on the pipeline's commit before the provider's filter stopped it, and was stopped twice on the single session's commit before reporting anything. Every reported finding was rerun on both commits and on the base.

| Defects of MEDIUM or higher present at the final commit | Pipeline | Single session |
|---|---|---|
| Present in both (1 HIGH from Sol, and 4 MEDIUM: two inherited from the base, two that both arms list as limits or handle only in part) | 5 | 5 |
| Present in this arm only | 4 | 1 (its script could not be run on the pipeline's design) |

- **Nothing here favours the pipeline,** on a release with no HIGH stage. The single session's branch had fewer defects of MEDIUM or higher, cost about a quarter less and needed far less of the owner.
- **It is one small release.** The single session's commit has no Sol review, and Sol found the only HIGH, which is in both. The pipeline's plan came from Astra and its builds from Sonnet 5.6, so this does not compare two models either.
- **The single session's own outside review mattered.** Sol found a HIGH in its first version (a cleanup that could remove a folder it had not made), which the session then fixed.
- **The blind reviews found defects that each arm's own reviews had not,** in both arms: four MEDIUMs and the HIGH in the released code, and three MEDIUMs in the single session's.

### A release with three HIGH stages

E4, a release that adds a first write path to a service, was done again from the same base by one Claude Fable 5.2 builder (two sessions, handed over when the first ran out of context; high effort for the build, medium for the fixes) with two outside reviews by Opus 5.6 at high. It ran after the pipeline's release, from a brief that held the owner's decisions but not the pipeline's plan, findings or code.

| | Pipeline (E4) | Single session |
|---|---|---|
| Sessions | 78 (74 tickets) | 4 |
| List cost | about $186 | about $60 |
| Time from first to last log entry | about 3 days and 8 hours | about 30 hours, 26 of them idle |
| Owner messages after the start | 64 | 12 |
| Existing tests weakened | none | none |
| Full check at the final commit | passes | passes, with two tests skipped that need another operating system |

The reviewers' reproductions of MEDIUM or higher from either arm were rerun on the other arm where they fit its design. Then both final commits got the same blind review request, each in a fresh Opus 5.6 session at high that was not told there were two. Sol was not asked, because the provider's filter had stopped it on this code.

| Code defects of MEDIUM or higher present at the final commit | Pipeline (E4) | Single session |
|---|---|---|
| Present in both (inherited from the base) | 1 | 1 |
| Present in this arm only | 3 | 3 (one inherited, which the pipeline had repaired) |
| Of these, found only by the blind review | 1 | 2 |

- **No HIGH in either, and the same number of MEDIUMs.** The single session cost about a third as much.
- **The outside review was essential again.** The single session's first build deleted lines from the owner's own file (HIGH). Its first Opus review found that and the session fixed it.
- **The arms fail in different places.** The pipeline's code writes and lists files more carefully; the single session's keeps a better record of what it has already handled.
- **It is still a lead.** One run per arm, one model on the blind review, and severities are the reviewer's own. The builders and the reviewers differ between the arms, so this does not compare two models.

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
| E3 (Fable planner; Sonnet 5.6 builder and orchestrator) | 50 | Sol; Astra 6.3 and Sol on plans; a four-model panel on one paired stage | 54% | 16% | 30% | $2.70 |
| acoder v0.4.3 (two planners on one stage; Sonnet 5.6 builder and orchestrator) | 14 | Sol and Astra 6.3 side by side; Opus 5.6 follow-up | 41% | 24% | 35% | $2.35 |
| acoder v0.4.4 (Fable planner; Sonnet 5.6 builder and orchestrator) | 44 | Sol and Opus 5.6 side by side on every first export; Sol and Astra 6.3 on plans | 51% | 23% | 26% | $2.10 |
| B5 (Fable planner, one stage planned twice; Sonnet 5.6 builder and orchestrator, one stage built twice) | 122 | Sol; Opus 5.6 second reviews on HIGH stages; Astra 6.3 on plans; a three-model panel on the paired stage | 51% | 20% | 29% | $2.65 |
| B6 (Sonnet 5.6 planner, a sheet per stage, one stage also planned by Fable; Sonnet 5.6 builder and orchestrator; planning the project block counted with the orchestrator) | 62 | Sol; Opus 5.6 second reviews on HIGH stages and a second Sol on one; Sol on plans | 47% | 32% | 21% | $2.70 |
| acoder v0.4.5 (one Fable sheet for the whole run; Sonnet 5.6 builder and orchestrator) | 40 | Sol; Opus 5.6 second reviews on HIGH stages; Sol and Astra 6.3 on the plan | 34% | 35% | 31% | $2.10 |
| E4 (Fable planner, a sheet per stage; Sonnet 5.6 builder and orchestrator) | 74 | Sol; Opus 5.6 second reviews on HIGH stages; Fable follow-ups after filter stops; Astra 6.3 beside Sol on HIGH plans | 56% | 19% | 25% | $2.50 |
| D4 (no planner; Sonnet 5.6 builder and orchestrator; drafting the project block counted with the orchestrator) | 11 | Sol only | 48% | 40% | 13% | $1.80 |
| D5 (as D4) | 10 | Sol only | 46% | 42% | 12% | $1.65 |
| E5 (no planner; Sonnet 5.6 builder and orchestrator) | 8 | Sol only | 43% | 38% | 19% | $2.15 |
| F1 (no planner; Sonnet 5.6 builder and orchestrator; planning the project block counted with the orchestrator) | 17 | Sol only | 49% | 35% | 16% | $1.85 |
| F2 (as F1, with a reviewed builder's sheet per stage) | 33 | Sol; Opus 5.6 follow-ups after filter stops and one second review | 31% | 31% | 38% | $1.85 |
| acoder v0.4.6 (one Fable sheet for the whole run; Sonnet 5.6 builder and orchestrator) | 31 | Sol only | 56% | 35% | 9% | $2.05 |
| acoder v0.4.7 (one Sonnet 5.6 sheet for the whole run; Sonnet 5.6 builder and orchestrator; planning the project block counted with the orchestrator) | 15 | Sol only | 39% | 44% | 16% | $1.45 |

- **With Sol or Luna reviewing,** reviews took 1% to 19% of the spend.
- **With Opus 5.6 beside Sol on every first export** (acoder v0.4.4), reviews took about a quarter of it: Opus's five reviews cost about twice Sol's thirteen. Fable's eight plan sheets were the largest single cost there, about a third of the release.
- **With Fable reviewing,** reviews took a third to three fifths of it.
- **A paired stage costs more to review than to build.** In B5 the eight panel reviews of the two builds cost about $32, against about $20 for the two builds and their fixes. Fable's two reviews were two thirds of the panel's cost and reported only LOWs.
- **A LOW-tier documentation stage looped under Sol alone.** In E4 the last stage, documents only, drew 7 MEDIUMs and 10 LOWs from Sol's first review, and each of four confirmations came back NOT_READY with open or new findings, none of them with a reproduction. It took five FIX rounds, and the owner waived the last confirmation. That run used the skills from before the v0.4.4 review policy.
- **When Sol's filter stops reviews,** the Claude reviews that replace them cost far more: in E2, eight Opus follow-up reviews and two Fable second reviews were about a third of the release, and Sol's 18 sessions about 6%. In F2, four Opus 5.6 follow-ups were about a fifth of the release, and Sol's 14 sessions about 14%.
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

The Sol counts above run to 2026-12-22. The next release, acoder v0.4.2, added two filter stops in 15 Sol tickets, both on the same confirmation of fixes to malformed-input handling in a measurement tool. Whether that is security-style code is a judgment call, so it is not added to either column. One more Sol review there stopped at the Codex usage limit. acoder v0.4.3, whose code removes temporary folders and stops processes, added one filter stop in 3 Sol tickets. acoder v0.4.4, which changed role texts and their tests, had no filter stop in 13 finished Sol tickets; three more Sol tickets were stopped at once by the Codex usage limit. The blind review request on that same code was then run four times with Sol, and the filter stopped all four, two of them before any finding was written. B5, whose code is not security-style, had three filter events in 33 Sol tickets: one confirmation blocked, one that left a finding unchecked, and one review stopped after its report was written. The Codex usage limit stopped four more of its Sol tickets and one Astra plan review. acoder v0.4.5 had one filter stop in 13 Sol tickets, on the review of a helper that packs and restores folders; the narrower fallback ended incomplete and Opus 5.6 took over as that stage's reviewer. E4, which added a write path and its boundary checks, had two filter stops in 23 Sol tickets and a third review that finished only with six checks left out; two Fable 5.2 medium follow-up reviews covered those, at about $4 each. D4 and D5, a game, had no filter or usage-limit stop in 8 Sol tickets; one of the 8 stopped before reading any code because its ticket listed a file that did not exist, and it is not counted as a review. E5 had no filter stop in 3 Sol tickets. The Codex usage limit stopped one of its reviews, and the Claude 5-hour limit stopped one of its FIX builders. F1, whose code checks request origins and leaves private files unread, had no filter or usage-limit stop in 7 Sol tickets. acoder v0.4.6, whose tools start and stop other programs and seal records, had one filter stop in 12 Sol tickets, on a confirmation of fixes; the narrower fallback finished with two checks left out, one of which the orchestrator then reran itself. The Claude 5-hour limit stopped one of its Sonnet builds, and one plan review ended before reading the sheet because of a mistake in its ticket's file list. acoder v0.4.7, whose helper reads the process list and writes files, had no filter or usage-limit stop in 7 Sol tickets. F2, which installs and restarts a background service and writes its log, had two filter stops in 15 Sol tickets, on the first review of each stage; its two plan reviews and its confirmations were not stopped. The Codex usage limit stopped two of its confirmations, one before it began. The second Sol reviews of 15 older exports, run twice on 2027-01-01, had three filter stops in each round: on E4, B5 and acoder v0.4.5. One E4 export was stopped both times, as its first Sol review had been. B6, whose code is not security-style, had no filter stop in 26 Sol tickets. The Codex usage limit stopped three of them, two plan reviews and one code review, and each was issued again.

Plain defect-report wording in the review ticket ("checks", "defects", not "attack" or "exploit") and progress notes written as the review goes reduce what a filter stop costs. They did not prevent the stops: the five most recent came with that wording in place. In that release three narrower fallback reviews finished with checks left out, and Opus 5.5 high follow-up reviews covered the rest (six CODE reviews with 1 HIGH and 20 MEDIUM findings, and two fix confirmations).

## Not measured yet

- **Two planners on the same brief, read by one reviewer, more than once per pair of models.** Two of the three pairs had the same reviewers on both sheets, each pair with a different rival to Fable 5.2, and one stage each.
- **Luna at LOW tier against another reviewer.** Every Luna pairing so far is HIGH tier, plus one STANDARD pair. The one release with Luna alone has no second review to compare with.
- **Sol as a builder,** beyond three release stages and two replay builds. The replay no longer suggests an advantage.
- **GPT-6 Astra in any role** beyond two replay reviews. One of those reviews, at high effort, used most of a five-hour Codex window.
- **GPT-6.3 Astra against anything, beyond single cases.** It has 17 plan reviews, 7 code reviews, one plan sheet and thirteen builder tickets, all at medium. Sol read the same plan beside it four times and the same export once, and Fable wrote a sheet from the same ticket once. At medium a plan review or a small build moved the five-hour Codex window by about 1 to 12 points and a large build by about 20.
- **Sonnet 5.6 as a planner against Fable 5.2 beyond one brief.** One stage of B6 is the only pair. Its other reviewed sheets (acoder v0.4.7, F2 and the rest of B6) had nothing beside them.
- **Sonnet 5.6 and Opus 5.6 against the 5.5 versions,** and against each other beyond one HIGH stage.
- **The pipeline against a single session, repeated on one release.** There are two comparisons, on two releases, with one run per arm each, and the single session was Claude Fable 5.2 both times.
- **A reviewer for security-style code that the filter does not stop,** at Sol's recall. Opus and Fable are the stand-ins used so far, and their replay recall is a fifth to a half of Sol's.
- **A second review by the same model against one by another model, on more projects.** There are two runs on each of 15 exports, and the second Sol's additions come almost only from one release. acoder v0.4.6 also wrote a protocol and tools to compare whole review designs on frozen changes, and the owner parked those replays before any ran.
- **An Opus orchestrator,** beyond one small release.
