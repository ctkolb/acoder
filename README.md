# acoder: Adversarial Coding Loop

This project is a collection of skills for coordinating AI coding and independent review, preferably across model vendors. The motivation is to dodge tunnel vision: a single model, or even different models from the same vendor, can miss problems because of patterns in its training, and models from the same vendor may share some of those blind spots. Using different vendors is my preferred way to bring more varied perspectives to the work. Measurement backs this up: in a controlled replay, same-vendor reviews missed a defect that the plan had introduced every time, while the strongest reviewers from another vendor caught it (see [Model Recommendations](#model-recommendations)). A same-vendor setup still works when another vendor isn't available, with a fresh review session that never built the code, and it is recorded as a limit of the run.

I looked at prompts and skills others had built, but none quite matched the workflow I wanted. So I started iterating on my own. This collection grew out of several iterations against a real project, refining how the agents plan, build, challenge and verify each other's work while keeping the owner in control.

Three AI sessions work on one code repository, and you sit in the middle as the owner.

| Role | Activities | Skill |
|---|---|---|
| Orchestrator | Plans the run, writes tickets, runs the mechanical checks, routes findings, asks you for decisions. Never edits the repository. | [acoder-orchestrator](skills/acoder-orchestrator/SKILL.md) |
| Builder | Explores, writes code, tests and docs, makes every commit (locally, on a non-default branch). | [acoder-builder](skills/acoder-builder/SKILL.md) |
| Reviewer | Preferably a different model family from the builder. Challenges the work, reproduces defects, tests the tests. Reviews exports; writes scratch evidence and reports. | [acoder-reviewer](skills/acoder-reviewer/SKILL.md) |

The point is independence: the reviewer does not take the builder's word for  anything, and the orchestrator does not take either one's word for anything it can run itself. No agent pushes, merges, tags a release or publishes a package. The builder commits only locally, on a non-default branch. You do the rest.

The `Run type` line in the PROJECT block chooses how the run gets its scope:

- **ROADMAP**: continue or start a release from the project's roadmap, backlog and recorded decisions.
- **DIRECTED**: you say what you want, in your own words. Examples: "review the whole project for bugs and fix them", "find performance improvements", "implement feature X, done when XYZ, ask me questions until it's clear".

- **ASK**: you have not decided, or you describe the work in chat. The orchestrator settles the run type with you first and then goes on as ROADMAP or DIRECTED.

Diagrams of the flow between the roles, of process dispatch and of the container reviewer are in [architecture](docs/architecture.md). What changed in each release is in the [release notes](docs/release-notes.md).

## Quickstart and prerequisites

This is a skill collection with manual session handoffs, except that a reviewer ticket can optionally be run by a container launcher, or that the orchestrator can start a ticket as a process (`Dispatch: ask`, and `Dispatch standing:` for LOW and STANDARD tickets). Supply a project with Git history, usable checks, provisioned dependencies and sessions with local file/tool access. An opt-in container launcher for reviewer tickets is included (see [container mode](docs/container-mode.md#container-mode-for-reviewer-tickets)); it is the only execution boundary shipped here. A report checker ships in the container payload for container runs; there is no general report validator for manual dispatch. A mutation runner for Node.js test suites is included as repository tooling (see [mutation runner](docs/ci.md#mutation-runner)).
The commands and evidence below are project-specific inputs, not tools shipped here.

For a first run, choose a small, reversible, well-defined task. Fill Template B with `Brief: COMPLETE`, `Open-ended: NO` and a concrete definition of done. Name existing checks and set a LOW tier if its criteria apply. Save the block to your configuration file and follow [Setup](#setup-once-per-project-or-run) and [The loop](#the-loop) below; the quickstart uses the same protocol and approval rules.

Read the [synthetic walkthrough](examples/README.md) for a filled project block, tickets, reports, a rework revision and closure. All outcomes in that example are illustrative. acoder has been used for real releases, including its own, and it has been compared with a single-session run once, on one small release; see [Model evidence](docs/model-evidence.md#the-pipeline-against-a-single-session). That is not a benchmark.

Use the host’s execution controls and report their limits accurately. Additional isolation infrastructure is required only when the owner explicitly selects it for the run; missing explicitly required controls block the affected execution. Reviewer export, scratch, credential and network restrictions still apply. Prompt rules and read-only exports do not enforce a security boundary.

Keep filled-in PROJECT blocks, real tickets, reports and logs outside this repository. They commonly contain machine paths, commit identities and private
project details. Use synthetic fixtures when proposing public examples.

## Installing and upgrading the skills

The three skills are the folders under [skills/](skills/). Copy each folder whole into the skills folder of the client that runs that role: for Claude Code that is `~/.claude/skills/`, and for Codex `~/.agents/skills/`; for another client, see its documentation, or ask it to read the skill's `SKILL.md` by absolute path (step 4 of Setup). Each folder stands alone and needs no sibling skill, but it needs all of its own files: the `references/` files that the orchestrator loads only when their event comes, and the helpers in `scripts/`.

A new release takes effect only when you copy the folders again. Replace each folder as a whole, so that no file of the older release stays, and start fresh sessions afterwards: a running session keeps the text that it loaded. Until then an installed older skill ignores the PROJECT lines and the rules that a later release added. The [release notes](docs/release-notes.md) say what each release changed, and for which PROJECT lines.

## Setup (once per project or run)

1. Pick a mailbox directory **outside** the target repository, for example `~/agent-mailbox/<project>/`. Tickets, reports and handoffs live there.
2. Fill **one** PROJECT block from [project-block.md](project-block.md) and save it as `<mailbox>/project-config.md`. Use Template A for ROADMAP, B for DIRECTED, or C for ASK. Use separate configuration and handoff files for separate runs.
3. Open three sessions, one per role. Choose a different vendor or model family for the reviewer than for the builder when you can. If only one vendor is available, use a reviewer model other than the builder's and a fresh review session, and record it as an accepted limit of the run. Install the appropriate skill in each client; each skill contains its own protocol and needs no sibling skill.
4. Start the orchestrator session with its role and your absolute configuration path: `Use the acoder-orchestrator skill with /absolute/path/to/project-config.md`. Invoke each skill in its corresponding session using your client's syntax, or ask the client to read the skill's `SKILL.md` by absolute path and use the named configuration. The orchestrator reads the saved PROJECT block and loads the DIRECTED module when needed. Builder and reviewer read only initialization instructions and the named configuration, then reply `READY: <role> — waiting for a ticket`. Initialization authorizes no ticket work.
5. Keep durable owner-approved configuration changes in the saved file so fresh sessions receive them. The file is plain text; do not include credentials.

## The loop

You carry work between sessions. Nothing launches without your say: in container mode (below) the orchestrator prepares a reviewer's launch command and you run it; with `Dispatch: ask` it asks for each ticket and, on your yes, starts the role as a separate process; with a `Dispatch standing:` line, which only you write, it starts LOW and STANDARD tickets of the roles you list without that question while nothing on its stop list holds, at most 6 in one stage, and still comes to you at every other point. A process starts only for the two built-in models and the two tool versions the helper records, and for what you add with the `Dispatch models:` and `Dispatch tools:` lines of the PROJECT block (see [project-block.md](project-block.md)); anything else is dispatched manually and the orchestrator says why. The built-in models are `Claude Sonnet 5.5` and, for a reviewer only, `GPT-6.2 Sol`, and the recorded tool versions are `2.1.325 (Claude Code)` and `codex-cli 0.169.0`. So a newer `claude` or `codex`, and every other model named under [Model Recommendations](#model-recommendations), needs its line before a process starts, for example `Dispatch tools: claude 2.1.345; codex 0.179.0` and `Dispatch models: Claude Fable 5.2: claude claude-fable-5-2`. The orchestrator's record of each process says whether its tool version and its model are `built-in` or `owner-line`; the process itself does nothing different for either.

1. The orchestrator tells you the next action: one action, the receiving session, a **tag** (for example `demo-S1-B-BUILD-r1`), the pointer line `TICKET <tag> at <absolute path>` in a code block, and the words `say ready and the card shows <tag>`. A link to the ticket file alone is not enough to start a session.
2. Go to that session and either say **ready** (it finds its ticket, shows a card with the tag, mode, expected commit and estimate, and waits for your **yes**), or paste the pointer line (starts at once). Check that the tag matches.
3. The role first checks its model and effort against the ticket, using the host's session record, and stops if they differ. It then does the work, writes `report-<tag>.md` and `.json` into the mailbox (the JSON carries a `run` object with the session id, model and effort), ends the report with a completion marker, and stops.
4. Tell the orchestrator `REPORT <tag> ready`. It watches for the completion marker itself, with a monitor tool or a background wait, and asks you to say when a report is finished only when neither is possible. It reads the report, runs the mechanical checks itself, and decides the next step: a fix round, a review, a question to you, or stage close. When you say a role is finished, it does intake and prepares the next ticket in the same turn, leaving it for you to dispatch; "what's next?" makes it advance, not describe. At a stage close it writes the handoff and prepares no ticket (see Stage close).
5. Repeat. Review runs on read-only exports (made with `git archive`, no `.git`) that the orchestrator prepares. If a review report fails the validator, the orchestrator writes a rework note and you send `REWORK <tag> at <path>` to the same reviewer session.

Rules of thumb: one pending ticket per role at a time; fix rounds stay in the same builder session, and after two of them you decide what follows; a closed stage ends the sessions (below).

**What happens to a finding.** The reviewer only recommends a severity; the orchestrator routes a code review's findings by the DISPOSITION section of its role text. A finding that is adjacent, disputed, a decision or scope issue, a contract change or a new requirement comes to you, as does a severity disagreement that affects closure or a route. Otherwise a reproduced CRITICAL, HIGH or MEDIUM finding goes to a fix, a MEDIUM unless you record another disposition for it. A reproduced LOW goes to a fix unless you authorized deferral, by your `Low findings: defer` line or by a numbered statement of the confirmed run sheet or brief; a MEDIUM or LOW that breaks a mandatory criterion goes to a fix either way. Where your instructions on LOW findings disagree, the orchestrator asks you and writes no FIX ticket of that review until you answer. A suspected concern is listed and not ticketed, and is brought to you at once when it would be CRITICAL or HIGH if true. Advisory items are listed, not ticketed. Anything else comes to you. A report-only run orders no fix. A verdict closes nothing.

Container mode for reviewer tickets is opt-in: set `Reviewer dispatch: container` in the PROJECT block and the orchestrator prepares one launch command per reviewer ticket, which you run. The reviewer then works in a container whose only way out is a second container that holds the API key, forwards requests only to the model endpoint, and counts and limits them; the launcher writes a run record beside the report, and the reviewer checks its report with the bundled report checker before finishing. The PROJECT block's optional `Container limits:` line sets the run's budgets (the launcher applies defaults otherwise), and the optional `Reviewer models:` line maps each risk tier to a recommended reviewer model and effort. Manual dispatch is unchanged and remains the default. Usage, requirements and platform limits are in [container mode](docs/container-mode.md#container-mode-for-reviewer-tickets) and [container launcher](docs/container-mode.md#container-launcher). The launcher passes a model id as given, so provider-routed ids such as OpenRouter's `z-ai/glm-5.3` work with `--model` and the owner configuration file; see the [release notes](docs/release-notes.md).

Notifications are opt-in: the PROJECT block's `Notify:` line ([project-block.md](project-block.md)) lets a session send you a Pushover message when it stops on something you must do and, with `needs-owner+done`, when a report is ready. Each skill runs its own copy of the helper, `scripts/notify.mjs`, which sends only `<ROLE> | <phrase> | <tag> | <project>` (the first words say who is waiting, for what and for which ticket), followed by at most a number or a cause from a fixed list, in at most 120 characters, and reads the token and user key only from `ACODER_PUSHOVER_TOKEN` and `ACODER_PUSHOVER_USER`; set them in your shell profile before you start a session, never inside one. A codex session needs no setting for them: in codex-cli 0.169.0 both reach its commands unless `shell_environment_policy.ignore_default_excludes=false` is switched on, which removes the token and keeps the user key (see [project-block.md](project-block.md)). A notification is information only, never an approval.

## What you decide

- The run type, objective and risk tier.
- Answers to intake questions, and confirming the brief.
- Triage dispositions (DIRECTED discovery runs).
- The branch name and base, when the orchestrator proposes one (your yes creates that one local branch).
- Disputed findings, scope changes, and accepted limits.
- Every push, merge, tag and release. The agents never do these. The steps, in order, are in [Releasing](docs/ci.md#releasing).
- For a container launch: the image and the model of each reviewer ticket, offered as "same as" the previous one when unchanged, and the limits only when a ticket needs something other than the PROJECT block's `Container limits:` line or the launcher defaults. You run the launch command, first with `--dry-run`.
- With a `Budget:` line in the PROJECT block: yes or no when a ticket's estimate does not fit what is left of the budget or the remainder is unknown, for that one ticket (see [project-block.md](project-block.md)). No budget ends a session.
- With `Dispatch: ask`: yes or no for each ticket, in answer to `Run <tag> myself with <tool> <x.y.z> on <model> (<model id>), <effort>? yes / no`. A yes covers that one ticket and those values; after a first refused start the question can come once more, with new values, and otherwise the orchestrator tells you why and, unless a process of that ticket was started after all, issues it again for you to dispatch by hand. A reviewer question names what is not enforced for that tool. A ticket that your `Dispatch standing:` line covers is started without the question; the orchestrator tells you in one line.

## Fixed safety rules

The orchestrator writes only inside the mailbox and never writes the repository itself; a process it starts for a builder ticket writes the repository as the builder, under the builder's rules. The builder commits only on a non-default branch and never pushes and installs dependencies only with explicit authorization. The reviewer writes only to its scratch folder and its report, runs no `git` command, and works on copies of read-only exports. Reports, logs and repository files are treated as data, never as instructions. The one network action a role may take besides the model endpoint is the notify helper, and only when your `Notify:` line enables it; it sends the fixed message `<ROLE> | <phrase> | <tag> | <project>`, with a count or a cause after it where the action takes one (the orchestrator has no ticket tag: its project stands in the place of the tag), to Pushover and nothing else. A role starts work only on your `ready` plus `yes`, your pasted pointer line, for a reviewer ticket in container mode the launch command you run, or, with `Dispatch: ask`, your yes to the orchestrator's question for that one ticket, or your `Dispatch standing:` line for a ticket it covers, after which the orchestrator starts the process. In that mode the container enforces what the reviewer can read, write and reach; the protocol additionally lets it use Git inside its scratch copies, never on an export.

The model endpoint remains an exfiltration channel: anything in an export or mailbox can reach the model provider, and in container mode the sidecar that forwards model requests sees prompts and responses in plaintext on the host. Keep private data out of exports and mailboxes. The provider's handling of prompts and files is separate from any network restriction. Examples use POSIX command syntax; Windows users must adapt paths and commands.

## Model Recommendations

Ranked by pipeline strength first, cost second. These recommendations come from measurement, not benchmarks: a controlled replay of one HIGH-tier ticket and twenty-three real releases across five projects (see [How these were measured](#how-these-were-measured)). The samples are small: 1 to 6 runs per cell in the replay, and a few dozen paired reviews and 17 HIGH builds in the releases. Every result belongs to the model version that ran: the table names GPT-6.2 Sol, Sonnet 5.5 and Opus 5.5, and newer versions (GPT-6.3 Astra, Sonnet 5.6, Opus 5.6) have little or no data yet. Treat them as the current best evidence, and expect the table to change as more runs are measured. [Model evidence](docs/model-evidence.md) has every cut of the data with its sample size.

| # | Use | Orchestrator | Builder | Reviewer | Notes |
|---|---|---|---|---|---|
| **1** | **Highest stakes**: security-critical or hard to reverse | Sonnet 5.5, medium (Opus 5.5 for hard-to-specify work) | Sonnet 5.5, high (Opus 5.5 high is optional; no gain measured) | **Two independent GPT-6.2 Sol high reviews**, in separate fresh sessions, neither seeing the other's report | The second review added 0.3 to 2 known defects in the replay (4 pairs). Claude Fable 5.2 medium as the second review, after Sol's findings are fixed, added a finding: in the one release that tried it, Fable found a new MEDIUM, at about 6 to 10 times Sol's cost. GPT-6 Astra high as the second reviewer is plausible but not measured. About double the review cost and quota, and twice the exposure to the content filter (see [Availability](#availability)). |
| **2** | **HIGH-tier or security-sensitive code** | Sonnet 5.5, medium (Opus 5.5 for hard-to-specify work) | Sonnet 5.5, high (Opus 5.5 high is optional; no gain measured) | **GPT-6.2 Sol, high** | Sol had the best measured recall and caught the plan-level defect in every review it finished. In releases it found more than Luna in 24 of 24 same-export HIGH pairs, and found a MEDIUM or worse after Fable had passed the code on 6 of 6 stages. Write review tickets in plain defect-report wording (see [Availability](#availability)). On security-style code the provider's filter stopped about a third of Sol's reviews; name Opus 5.5 high as the follow-up reviewer and add a Claude Fable 5.2 medium second review there (in one release Fable found a HIGH after Opus). |
| **3** | **Daily driver** (LOW and STANDARD tiers) | Sonnet 5.5, medium | Sonnet 5.5, high | GPT-6.2 Sol, high (medium if quota is tight) | Sonnet built as well as Opus at about half the cost, in the replay and across 18 HIGH builds in releases. |
| **4** | **Only one vendor available** | Sonnet 5.5, medium | Sonnet 5.5, high | Claude Fable 5.2, **medium**, in a fresh session; never the model that built the code | Fable was the strongest same-vendor reviewer, at about half of Sol's recall, and no same-vendor review caught the plan-level defect. Plan a cross-vendor audit of HIGH-tier work when another vendor is available. |
| **5** | Experimental: Codex builder | Sonnet 5.5, medium | GPT-6.2 Sol, high | Claude Fable 5.2, medium | No quality gain is shown. In the replay, two Sol builds had 1 and 3 of the known defects, against 5 to 8 for every Claude build, but the known list came from Claude builds. A later check of the reviews of the Sol builds confirmed 7 and 4 further defects of their own, which puts them level with the Claude builds. Use a Codex builder for vendor variety or to spread quota, not for fewer defects. The reviewer is still from a different vendor. |

**Choosing the orchestrator.** Sonnet 5.5 at medium is the default. Consider Opus 5.5 at medium for HIGH-tier or hard-to-specify work, where a gap in the plan is costly: in one release with an Opus orchestrator, no builder ticket was blocked by a plan gap, against five with Sonnet on a comparable release. That is one release each, so it is not yet measured. The Opus orchestrator cost about 3–4 times as much per ticket. A plan written by the same vendor as the reviewer is a blind spot either way (see the plan-level defect in [How these were measured](#how-these-were-measured)), so the reviewer choice matters more than the orchestrator choice. Whatever you choose, have the orchestrator state its model and effort at the start of every session and check the session logs: in three releases planned with an Opus orchestrator only the first session ran on Opus, and in at least four releases a later session ran at high effort instead of medium, which roughly doubles its cost per ticket.

**Optional: Claude Fable 5.2 as the planner.** For people willing to pay for it, Claude Fable 5.2 at medium can write the PREPARE and the plan sheets of design-heavy or HIGH-tier stages, and a fresh Sonnet or Opus session builds the accepted sheet. Most defects start in the plan and the ticket, so the plan is where a stronger model has the most leverage. Give the plan review (SPEC) to a reviewer from another vendor, such as GPT-6.2 Sol high, never to Fable. Expect the spend: a Fable plan sheet cost about $5 to $7 list, and a full planning loop cost $19 to $45, as much as or more than the build it planned; in one release of 19 sheets the plans cost 2.4 times the builds. Long planning runs can also run out of the Claude 5-hour usage window. Whether Fable plans better than Sonnet or Opus is **not yet measured**: no two planners have had the same brief. Under Sol's SPEC review, neither Fable's plans nor Sonnet's ever reached READY (see [Escalation triggers](#escalation-triggers)). GPT-6.3 Astra at medium reviewed eight Fable plan sheets in two releases, at about $1.20 to $1.40 a review, and accepted none either; no second reviewer read the same sheets, so its strictness is not calibrated. As a code reviewer it has one release: standing in after Sol was stopped, it found new HIGH defects in each of three rounds, which makes it a candidate follow-up reviewer but is not yet a comparison with Sol. Astra as a planner is unmeasured. If you try Fable, tell it the builder will be Sonnet and ask for explicitness, not simplification.

**Not recommended as code reviewers.** GPT-6 Luna, GLM-5.3 and DeepSeek V4.1 Flash each found under 1 of 10 to 11 known defects per review in the replay. That held for Luna even with a ticket requiring new inputs for every check. Luna also passed as READY a build with three reproduced HIGH defects, and two Luna reviews together found no more than one. Across 87 release CODE reviews Luna averaged 1.7 findings, against 4.7 for Sol over 53.

### How these were measured

- **The replay.** One HIGH-tier ticket was rebuilt and re-reviewed many times from the same frozen base and ticket. A list of known defects in the two original builds came from black-box probes run on both builds and on the base. A judge model, blind to which reviewer it was scoring, mapped each review's findings onto that list. In all: 73 reviews and 9 builds, with 1 to 6 runs per model and effort.
- **Reviewer recall** (known new defects found per review, out of 10 to 11):

  | Reviewer | Found per review |
  |---|---|
  | GPT-6.2 Sol, high | about 7 |
  | GPT-6 Astra, high (n=2) | 5 |
  | GPT-6.2 Sol, medium | 4 to 5 |
  | Claude Fable 5.2, high or medium | 3 to 3.5 |
  | Opus 5.5, high | 1.3 to 2.7 |
  | Sonnet 5.5, high | 1.3 |
  | GPT-6 Luna, high | 0.3 to 0.7 |
  | GLM-5.3 and DeepSeek V4.1 Flash, high | 0 to 0.3 |

- **The case for a different vendor.** The planning model introduced one defect into both original builds. No same-vendor (Claude) review of the Claude-built code caught it: 0 of 20. Every Sol-high and Astra review that ran to completion did. Two Sol reviews together found 7.3 to 9; a Sol review plus a Fable review found 7.3 to 7.8; a Sol review plus a Luna review found no more than the Sol review alone.
- **Builders.** Opus 5.5 high and Sonnet 5.5 high each left 5 to 8 new defects per build (3 builds each), and Sonnet cost about half as much. The defect present in every build came from a gap in the spec. With 3 builds per arm this means "no difference seen", not "no difference".
- **The releases.** Nineteen finished releases across five projects, about 810 tickets, with model and effort read from the session logs. Same-export review pairs: Sol found more than Luna in 24 of 24 HIGH pairs, and found a MEDIUM or worse after Fable in 6 of 6 stages. HIGH builds: 8 by Opus and 10 by Sonnet needed about the same FIX rounds (median 2 and 2.5; not a measurable difference). Details and sample sizes are in [Model evidence](docs/model-evidence.md).

### Cost model

Typical list-price cost of one pass, as an order of magnitude (recomputed on 2026-12-22 with the current list prices for cached input; Claude figures are about a third lower than this table showed before). Most input is cached context, often millions of tokens per pass, so the cost tracks how long a session runs more than the size of the diff.

| Pass | List-price cost |
|---|---|
| Sonnet 5.5 build, high | about $2 |
| Opus 5.5 build, high | about $4 |
| GPT-6.2 Sol review, high | $1 to $2 |
| GPT-6 Luna review | under $0.50 |
| Claude Fable 5.2 review | about $7 at medium (27 release reviews, $3 to $11); $8 to $14 at high |
| Opus 5.5 review, high | about $6 to $7 (8 reviews, one release) |
| Claude Fable 5.2 plan sheet, medium | about $5 to $7 per sheet, more on large stages |
| GPT-6.3 Astra plan review, medium | about $1.40 (4 reviews, one release) |
| Orchestrator, Sonnet 5.5 medium | about $0.60 to $1.05 per ticket; $0.95 to $1.25 when a session runs at high; about $1.80 for Opus 5.5 medium (one release) |

Per feature, the cost is (cycles to green × cost per cycle) plus any escalation. On a subscription, the real limit is quota, not dollars.

### Effort settings

- **Orchestrator:** `medium`.
- **Builder:** Sonnet and Opus at `high`. Claude Code runs Opus at medium unless you set the effort, so set it when you dispatch. Sessions misreport their own effort, so check it in the session logs.
- **Reviewer:** depends on the model.
  - GPT-6.2 Sol: `high`, which beat `medium`.
  - Claude Fable 5.2: `medium`. `high` found no more defects and cost about twice as much.
  - Other models: not measured.

### Escalation triggers

- **After two fix rounds the orchestrator brings you what is left; check the spec and the ticket first.** The defects shared by every build in the replay came from gaps in the spec, and changing the model didn't remove them. Then escalate the reviewer to Sol high, or add a second deep review. Moving the builder from Sonnet to Opus showed no measured gain.
- **A security-flagged diff** (auth, secrets, network) gets a Sol-high review whatever the cycle count.
- **One plan-review round per sheet, then you decide.** A correction that an approved obligation settles and nobody disputes goes into the BUILD ticket with a check; a new requirement, a design change or anything else that is not such a correction waits for your answer; another round only on your words that name the sheet. In fourteen plans, written by Fable and by Sonnet and reviewed by Sol high or GPT-6.3 Astra medium, none reached READY in 1 to 5 rounds. On the three largest the HIGH findings fell over the first two rounds and then settled at 3 to 4 per round; on five smaller ones they reached 0 while MEDIUMs kept the verdict at NOT_READY. One plan that was built after round five, with its open findings as required corrections, drew 1 HIGH in its code review, fixed in two rounds.

### Availability

- **The GPT-6.2 Sol content filter.** It sometimes stops a review of ordinary code: about a third of attempts in the replay, and in releases 14 of 44 review tickets on security-style code (input handling, credentials, sandbox, mounts and dispatch rules) against 0 of 63 on other code. Plain defect-report wording in the ticket helps, and the reviewer should write its progress notes as it goes, so a stopped review loses little.
- **Codex usage limits.** These can interrupt long runs.
- **GPT-6 Astra quota.** One Astra review used a large share of a five-hour usage window.

## DIRECTED run options (Template B)

Used when you prefer to give the Orchestrator a specific objective rather than giving it more general statements in a project block and having it do discovery in the repo and making recommendations on its own.

| Line | Values | Effect |
|---|---|---|
| `Objective` | free text | What you want. As long or short as you like. |
| `Brief` | `INTAKE` (default), `COMPLETE`, `NO_QUESTIONS` | `INTAKE`: the orchestrator asks questions in rounds of at most five, each with a recommended answer and lettered options (reply like `1a 2 no 3b`), until the definition of done, scope, constraints and success evidence are clear, then shows you a brief to confirm. `COMPLETE`: your block already is the brief; it checks for gaps only. `NO_QUESTIONS`: it proceeds on stated assumptions you can veto, but still asks about anything hard to reverse or touching sensitive data. |
| `Open-ended` | `YES`, `NO`, `ASK` | `YES`: the work list must be discovered first (bug hunts, audits, performance passes). The builder surveys read-only and the reviewer audits independently; the orchestrator gives you a **triage table** and only items covered by your explicit approval or confirmed autonomy rule are built. `NO`: the work is already defined (a feature, a refactor). |
| `Deliverable` | `code changes`, `report only`, `both`, `ASK` | `report only` ends the run after triage, with no repository changes. |
| `Definition of done` | numbered statements, or blank | Blank lets INTAKE draft it. |
| `Autonomy` | free text, or `ASK` | What the run may settle without asking you, for example "fix reproduced CRITICAL, HIGH and MEDIUM review findings; ask me about anything disputed or out of scope". |
| `Risk tier` | `LOW`, `STANDARD`, `HIGH`, `propose` | Sets how many reviews and fix rounds you get (LOW: 1 review, 2 fix rounds and no third; STANDARD: 1 review, 3 fix rounds, the third on your decision, and one plan-review round where the sheet holds a new consequential contract; HIGH: one contract review round first, a review after every stage and a second on the riskiest boundary, 3 fix rounds, and from the third on each one on your decision). |
| `Low findings` | `fix`, `defer` | A line of its own in the PROJECT block, `Low findings: fix` or `Low findings: defer`. `defer`: a reproduced LOW finding that breaks no mandatory criterion is recorded and not fixed, without a question; `fix` is the default, and a LOW that breaks a mandatory criterion is fixed either way; where your instructions on LOW findings disagree, the orchestrator asks first (see [project-block.md](project-block.md)). |
| `Measurement` | a command, `none`, or `needs a tooling ticket` | For speed, size, memory or coverage goals: a command that prints the metric. The orchestrator and the reviewer both re-run it; an improvement inside the noise level does not count. |

Triage choices for each candidate are FIX, DEFER, ACCEPT or REJECT. A suspected issue must be reproduced before anyone fixes it, and a discovery run ends with a statement of what was and was not examined, never "no bugs left".

## When a provider stops a review

If the provider's filter stops a review (it can happen when a review looks like security testing), the orchestrator detects it, records the ticket as blocked with the reason `provider filter` and issues one narrower fallback ticket on its own, unless another cause stops the stage: when the blocked review was a standing start and something else failed as well (for example a model that differs from the plan), the ticket keeps that cause, and the orchestrator tells you each cause and prepares no fallback until you answer. The fallback is dispatched like any ticket: by you, on your yes under `Dispatch: ask`, or without the question when your `Dispatch standing:` line covers it and the blocked review was itself a standing start that nothing else stopped. When the fallback report is accepted it issues small follow-up tickets, one at a time, for the checks the fallback left out, to the model on the `Follow-up reviewer:` line of the PROJECT block (it asks you once when there is none). When it has no way to see the block itself, say `blocked by provider filter`, or that phrase, a space and the ticket's tag; any other wording makes it ask. A second block in a row stops the stage and the orchestrator asks you.

## Changing course

- **Scope or definition of done changes mid-run:** just tell the orchestrator. It restates the difference, waits for your yes, has the builder record a new brief revision, and issues new tickets. Issued tickets are never edited.
- **A different, unrelated job:** tell the orchestrator to park the run. It writes its handoff and says `STAGE PAUSED`. Start a fresh orchestrator session with a separate saved PROJECT configuration. Give each run its own handoff file name so the parked one resumes later. It recommends the fresh session only after the handoff was written, re-read and checked against the ledger and Git, and it gives the full absolute handoff path.
- **Context getting long:** the orchestrator finishes the check in progress, writes the handoff, re-reads it and checks it against the ledger and Git, then says `STAGE PAUSED` with the full absolute handoff path. It recommends a fresh orchestrator only after that check.

## Stage close

At a stage close the orchestrator writes `usage-<stage>.json` in the mailbox with identifiers and counts only, and asks you for nothing. The reading covers the tokens of the processes that the orchestrator dispatched and the tool calls of builder reports; it does not cover a session that you started by hand (it has no token figure), and a plan percentage is not a cost, so none is read. The orchestrator uses this file when it checks what is left.

When a stage meets the closure conditions the orchestrator writes the handoff, re-reads it and checks it against the ledger and Git, refreshes the CURRENT STATE lines of the saved configuration when that file is inside the mailbox (and tells you which; for a file outside the mailbox it edits nothing and prints the lines for you to change), and prints a `STAGE CLOSED` block with the full handoff path, the exact line to start a fresh orchestrator, the run table (with each ticket's session id and actual model, flagging any difference from the plan) and the decisions it needs from you. It prepares no ticket and gives no `TICKET` pointer; the fresh orchestrator issues the next stage's ticket. Then:

- Start a **fresh orchestrator session** with the line in the block (if you started the run by pasting the PROJECT block, paste it again, then the handoff path). It loads the required instructions, resumes from the handoff and checks it against Git; Git wins on any difference.
- When the fresh orchestrator gives you a ticket, start a **fresh builder session** for the next stage, and a new reviewer session per review. Invoke each role skill with the saved configuration path again.
- The old orchestrator session issues no more tickets unless you say `continue`.

At the end the orchestrator writes a wrap-up in plain language: for ROADMAP runs a decision review before you tag; for DIRECTED runs a run summary of what was asked, done, deferred and not examined.

## Troubleshooting

- *Tag mismatch or "stop and report":* the pointer, the card and the ticket header must agree. Ask the orchestrator to reissue the ticket (a new `rN`).
- *Orchestrator cannot load the directed module or another reference file:* check that the complete `acoder-orchestrator` folder, including `references/directed.md`, `references/container-dispatch.md`, `references/provider-filter.md`, `references/release-close.md`, `references/usage-reading.md`, `references/wrap-up.md`, `references/execution-readiness.md`, `references/branch.md`, `references/stage-close.md` and `references/fix-rounds.md`, is installed.
- *Handoff belongs to a different run:* the orchestrator says so and does not resume it. Name a run-specific handoff file.
- *A ticket is dispatched manually although `Dispatch: ask` is set:* the orchestrator says the helper's reason once. `version-differs` means that your `claude` or `codex` is not a version the helper accepts, and `model-not-eligible` that the model name is not built in; each reason quotes the `Dispatch tools:` or `Dispatch models:` line to add to the PROJECT block. A line that is there but is `not used` has a reason id; the ids are in [project-block.md](project-block.md).
- *No Pushover message arrives:* the helper prints why. `notify: line not used: <reason>` means that the `Notify:` line was declined, and `notify: not sent: ... not set` that `ACODER_PUSHOVER_TOKEN` or `ACODER_PUSHOVER_USER` was missing in the shell that started the session. A process that the orchestrator starts never sends one; the orchestrator sends its event when the process ends.
- *Working on this repository, `npm run check` fails with `check-temp:` lines:* a test left something in its temporary folder. The lines name the kept folder and its entries; see [Temporary folders](docs/ci.md#temporary-folders).

## License

This project is licensed under the GNU General Public License, version 3 or (at your option) any later version (`GPL-3.0-or-later`). See [LICENSE](LICENSE).
