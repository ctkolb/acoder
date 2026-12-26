PROJECT BLOCK TEMPLATES

Save one filled PROJECT block from the templates below as a Markdown file outside
the target repository, for example `<mailbox>/project-config.md`. Keep one file
per run when objectives differ. Save it inside the mailbox if you want the
orchestrator to refresh its CURRENT STATE lines for you; a file outside the mailbox
is never edited by it. This is plain text configuration, not executable code. Do
not save all three templates as one configuration.

Start the orchestrator with:
  $acoder-orchestrator use /absolute/path/to/project-config.md

The first line after PROJECT, "Run type", decides how the run gets its scope:
  ROADMAP    roadmap, backlog and recorded decisions
  DIRECTED   your Objective, sharpened by intake
  ASK        the orchestrator asks which type and objective

The orchestrator loads the DIRECTED module itself when needed. Its preflight
checks the saved block and asks for missing fields. A fresh session uses the same
configuration path and reconciles the named handoff against Git. Update the saved
configuration when you approve a durable change; chat corrections take precedence
in the current session. When the saved file is inside the mailbox, the CURRENT
STATE block is the one part of it the orchestrator refreshes itself, and only at a
stage close; every other line stays as you wrote it, and a saved file without the
block gets it appended once. When the saved file is outside the mailbox, the
orchestrator edits nothing in it and prints the CURRENT STATE lines for you to
change. Never save credentials in it.

Builder and reviewer can use the same configuration path to learn the mailbox,
but their tickets define scope and authorization. They do not load the other
roles. Clients without skills can read the Markdown entry points; text-only
clients need the full role instructions and PROJECT block pasted instead.

To switch work without finishing the current run: tell the orchestrator to park
it. It writes its handoff and says STAGE PAUSED. Start a fresh orchestrator
session with a new block. The parked run resumes later from its own handoff, so
give each run its own handoff file name.

Tooling and process settings (defaults shown):
  Low findings: optional; the line `Low findings: fix` or `Low findings: defer`, and no line is `fix`, the default.
    With `defer`, a reproduced LOW finding that breaks no mandatory criterion (a definition-of-done statement, an
    approved contract or a required check) is recorded and not fixed, without a question. A LOW that breaks a mandatory
    criterion is fixed either way, and the line does not touch MEDIUM, HIGH or CRITICAL findings. A numbered statement
    of the confirmed run sheet or brief authorizes deferral as the line does. The line counts only when it is the one
    line above the first `CURRENT STATE` line that begins, after any spaces or tabs, with `Low findings:`, and reads
    whole `Low findings: defer` or `Low findings: fix`; any other form, or two such lines, counts as `fix`, and the
    orchestrator says "Low findings line not used" once. `defer` beside an `Autonomy:` or `Rules:` instruction to ask
    about, or to fix, LOW findings or every finding is a disagreement; so is `fix`, or an instruction to fix, beside an
    instruction to ask about them. So is a numbered statement of the run sheet or brief that authorizes deferral,
    beside `Low findings: fix` or beside an instruction to fix or to ask about them. The orchestrator then asks and
    writes no FIX ticket of that review until you answer.
    An autonomy answer at intake that says to ask about the rest is such an instruction to ask: beside `defer` the
    orchestrator asks. An instruction to fix every finding is `fix` for LOW only: it tickets no advisory item and does
    not lift your decision before a third fix round.
  Severity scale: your own scale goes into the run sheet: write it into the block, for example on the `Rules:` line, so
    that the run sheet holds it. Where the ticket and the run sheet give none, or the reviewer cannot read it, the
    reviewer uses these four definitions and says in its report that it used them: CRITICAL, credible catastrophic or
    irreversible harm; HIGH, material failure of a core objective in credible operating conditions; MEDIUM, meaningful
    bounded harm; LOW, minor practical impact.
  Report validator: the command that checks a reviewer report against the evidence
    minimums. The reviewer runs it on its own report before finishing, and the
    orchestrator runs it again. "none" means reports are checked by hand and a
    tooling ticket should create one. `npm run validate` in this repository checks
    only the example reports that ship with the skills (the completion marker and a
    `run` warning); it is not a report validator for your project, so name your own
    command or "none". The container payload ships a checker for the reviewer's JSON
    report, `launcher/container/report-check.mjs`, which a container reviewer runs
    before it finishes. It checks the report against the reviewer role's REPORT
    template and named rules (keys, types, allowed values, null and SHA form,
    finding references, the E1 to E6 labels that other sections decide) and judges
    nothing that depends on the ticket. It can be named here as
    `node <acoder checkout>/launcher/container/report-check.mjs --report <file> --tag <tag>`.
  Review exports: how the orchestrator makes them. Default is `git archive` (never a
    git worktree); a project export tool that wraps it may be named here.
  Process options: Plan-first, Bundled review, Mechanical confirmation, each yes or
    no. Defaults: yes for LOW and STANDARD work; for HIGH work the first three are
    no unless you say otherwise. Rework (a rejected review report is fixed in the
    same reviewer session instead of a new ticket) is always on.
  Reviewer dispatch: manual (the default) or container. For container, also give
    "Container launcher: <command>", the model endpoint and the provider. The
    orchestrator then prepares one launch command per reviewer ticket and you run it.
  Dispatch: optional, `manual` (the default; also `none` or no line), `ask`, or
    `<base>; <ROLE>: <manual|ask>[; <ROLE>: <manual|ask>]...`, where base is `manual`
    or `ask`, and ROLE is BUILDER or REVIEWER (upper case, each at most once). With
    `ask` the orchestrator asks you for each ticket of that role that no `Dispatch standing:` line covers,
    before it writes the ticket: `Run <tag> myself with <tool> <x.y.z> on <model> (<model id>), <effort>? yes / no`.
    A yes covers that one ticket and the tool version, model id and effort that the question names. When the helper
    then refuses the start, the orchestrator tells you the reason. After a first refusal that a new look at the
    tool and the model can answer it asks once more, with the values that hold then. When the ledger no longer
    shows the ticket as pending, it reconciles the ledger; when a process of the ticket was started after all, it
    waits for its end or takes the end in; when only a dispatch log is left, or a dispatch record that cannot be
    read or is not the ticket's own (another tag or state, or not a regular file), it removes nothing, records the
    ticket blocked and asks you; in every other case it issues the ticket again for you to dispatch by hand. A
    standing start exists only through the `Dispatch standing:` line below. A line such as
    `standing`, `yes`, `always`, `auto`, `ask; ORCHESTRATOR: ask`, a repeated role or a
    lower-case role is declined: it counts as manual, and the orchestrator says
    "Dispatch line not used: <reason>" once. With `Reviewer dispatch: container` a
    reviewer ticket is never offered for process dispatch. A process is offered only
    for the model `Claude Sonnet 5.5` (run with `claude` `2.1.325 (Claude Code)`) and,
    for a reviewer only, `GPT-6.2 Sol` (run with `codex-cli 0.169.0`); any other model
    name, a tool that is not installed or a different tool version is manual, unless the `Dispatch models:` or
    `Dispatch tools:` entry below adds it. A
    reviewer process cannot write the repository or read the folders the helper lists
    as far as its tool enforces it, and the question names what is not enforced. A
    `Dispatch:` line is read only when it begins at the first column with exactly
    `Dispatch:`. A process the orchestrator starts never sends a notification; the
    orchestrator sends its event when the process ends.
  Dispatch standing: optional, `none` (the same as no line) or `<ROLE> <tier>[, <tier>][; <ROLE> <tier>[,
    <tier>]]`, where ROLE is BUILDER or REVIEWER (each at most once) and tier is LOW or STANDARD (each at most once
    for a role). For a ticket of a listed role and tier the orchestrator starts the process without the question
    above, unless one of the following holds. It works only for a role that `Dispatch:` gives `ask`, and never for a
    ticket that you, the objective brief or this block require to be dispatched by hand. A HIGH ticket is never
    started this way, and a line that names HIGH is not used. Everything else stays as for an asked start: the same
    models, tools and versions (built in, or on your `Dispatch models:` and `Dispatch tools:` lines), the same flags
    and settings; the model and the effort are those your model plan gives the ticket. At most 6 standing starts in
    one stage; the 7th is asked. The helper counts them from the dispatch records in the stage folder, and reads
    there and in the ticket headers whether a fallback, a follow-up or a retry names a standing start, and the
    ticket's tier. A process of that stage can write those files, and two starts at the same moment can both pass
    the count (docs/accepted-limits.md, L-26). The orchestrator still comes to you first for everything that comes
    before a ticket: an approval of a plan or a sheet, a tier, a triage, a stage close, the decision before a third fix
    round of a stage, a model your plan does not name, any question it has put to you. It asks the question above for a
    ticket that follows a disputed finding or one that raises a severity or the tier; while a blocked or failed process
    of the stage has no answer from you (it
    tells you what failed and asks how to go on, and the ticket issued in its place is not started this way); and
    when a ticket's estimate does not fit what is left or the remainder is unknown (ESTIMATE AND BUDGET in the
    orchestrator's text; that question is then put too, and it is put for a ticket that you dispatch by hand as
    before). One case after a blocked process needs no answer from you: a review that was itself a standing start,
    is not itself a fallback or a retry, and that the provider stopped, when nothing else failed (a codex run whose
    session record is not accepted, or was not found, counts as failed). Its fallback ticket, the follow-ups of that
    fallback and the one retry of a blocked follow-up may be standing starts, each only when the ticket it names was
    itself a standing start that ran, and inside the same tiers and the same count; one that names a ticket you were
    asked about is never started this way, and is asked or dispatched by hand as before; when a fallback or a retry
    is itself blocked, the stage stops and you are asked; a REWORK is never dispatched. A standing start is refused,
    and you are asked, when the saved configuration, the mailbox, the repository or the installed skill lies in a
    temporary folder, when the configuration, the mailbox or the skill lies inside the repository, when the
    repository lies inside the mailbox, or the configuration or the skill inside a stage folder; and, as
    `control-not-clean`, when the configuration is not a regular file at a clean path (absolute and resolved, with no
    link in it), its `Mailbox:` line names no clean folder or its `Repository:` line no folder, or the `orchestrator`
    folder of the mailbox or the ledger in it is not a real folder and a regular file (`offer` also takes them
    missing, before the first ticket). The line is read under the same rules as `Dispatch tools:`
    (first column, exactly `Dispatch standing:`, above the first CURRENT STATE line). A line in any other form is not
    used and grants nothing; the reason ids are `not-read-form`, `duplicate-line`, `empty-value`, `empty-entry`,
    `missing-tiers`, `unknown-role`, `duplicate-role`, `empty-tier`, `high-tier`, `unknown-tier`, `duplicate-tier`.
    When the helper answers `ask` although the line is there, its line `standing: no <reason id>` says why:
    `line-declined`, `role-not-listed`, `tier-high`, `tier-not-listed`, `control-not-clean`, `control-temporary`,
    `control-in-repository`, `control-in-stage`, `original-not-standing`, `chain-not-allowed`, `stage-blocked`, `cap-reached`. When it
    refuses a standing start at `run` (`standing-refused: <reason id>`), the reason is one of those or
    `no-standing-line`, `tier-unreadable`, `header-lines`, `plan-mismatch`, `skills-dir-flag`, `stage-mismatch`. The
    dispatch record says `start_basis: standing` or `asked`, and the run table row says "dispatched by the
    orchestrator, standing". `stage-blocked` is the helper's own check of a blocked or failed process: it holds while
    the ledger has an entry of the stage that is `blocked` or `rework` and that no ticket supersedes, and it is tested
    after `chain-not-allowed` and before `cap-reached`; in `offer` the entry that a fallback or a retry replaces does
    not count. When the line lists a role that `Dispatch:` leaves manual, or a reviewer under `Reviewer dispatch:
    container`, the `dispatch: manual` answer of `offer` ends with the line `dispatch: note Dispatch standing: no
    effect for <ROLE> (<reason>)`, and the orchestrator says once that the line does nothing for that role.
  Dispatch tools: optional, `none` (the same as no line) or `<tool> <x.y.z>[; <tool> <x.y.z>]`. It adds an exact
    version of `claude` or `codex` that the helper accepts besides the one it was recorded with; it never removes the
    recorded one. The tool is `claude` or `codex`, each at most once, then one space and the version: three numbers
    joined by `.`, each `0` or one to six digits with no leading zero. Spaces are allowed around `;` and after the
    colon. The helper removes one final line ending from the text that the tool prints for `--version` and compares the whole
    rest, a space or any other character before or after included, with `<x.y.z> (Claude Code)` for
    claude or `codex-cli <x.y.z>` for codex, so a range, `latest`, `^`, `~`, `*`, a prefix, a `v`, a suffix, an extra
    word, a leading zero and an upper-case tool name are all declined. The line is read only when it begins at the
    first column with exactly `Dispatch tools:` and lies above the first CURRENT STATE line (the cut that the
    `Notify:` line has). A line that is not used leaves the recorded version in force, and `offer` says so once: a `version-differs`
    refusal ends with `; the Dispatch tools: line was not used (<reason id>)` and no note follows; every other answer of `offer` has the
    line `dispatch: note Dispatch tools: not used (<reason id>)`. `run` prints no note and records the reason in `owner_lines`.
    The reason ids: `duplicate-line` (a second line),
    `not-read-form` (another line above CURRENT STATE has the same words in another form, for example indented, in
    other letters, `Dispatch tool:`, a space before the colon or two spaces between the words, even when a correct
    line is also there), `empty-value`, `empty-entry` (for example a trailing `;`), `bad-entry` (not
    `<tool> <version>` with one space), `unknown-tool`, `duplicate-tool`, `bad-version`. A version that is not accepted
    is manual in `offer`, and `run` refuses it. When the text the tool printed is exactly `<x.y.z> (Claude Code)` or
    `codex-cli <x.y.z>` with a valid number, the reason is `version-differs: found "<what the tool printed>"; add the PROJECT line
    "Dispatch tools: <tool> <x.y.z>"`; any other text (another shape, an invalid number, padding, an unstructured message, or
    nothing) is not quoted, and the reason is `version-differs: found a version that is not shown; add a
    "Dispatch tools: <tool> <x.y.z>" line with the exact three-part version`.
  Dispatch models: optional, `none` or `<name>: <tool> <id>[; <name>: <tool> <id>]`. It adds a model name that the
    helper may use, with its tool and id, besides the built-in names; it never removes one. The name is one or more
    words of letters, digits, `.` and `-`, joined by single spaces, at most 48 characters, with no space before the
    colon; the tool is `claude` or `codex`; the id is one to 64 characters of lower-case letters, digits, `.` and `-`,
    the first a letter or digit, and is separated from the tool by one space. Each name appears at most once. A
    built-in name is declined, also when the line repeats it identically, and so is a name that equals a built-in name
    or an earlier name of the line when letter case is ignored. Spaces are allowed around `;` and after the colon.
    The line is read under the same rules as `Dispatch tools:` (first column, exactly `Dispatch models:`, above the
    first CURRENT STATE line), and a line that is not used is said once: a `model-not-eligible` refusal ends with
    `; the Dispatch models: line was not used (<reason id>)` and no note follows; every other answer of `offer` has the line
    `dispatch: note Dispatch models: not used (<reason id>)`. The reason ids: `duplicate-line`, `not-read-form`,
    `empty-value`, `empty-entry`, `missing-colon`, `bad-name`, `bad-entry` (not `<tool> <id>` with one space),
    `unknown-tool`, `bad-id`, `built-in-name`, `duplicate-name`. A model name that is neither built in nor in the line
    is manual in `offer`, and `run` refuses it: `model-not-eligible: "<name>" is not built in; add the PROJECT line
    "Dispatch models: <name>: <tool> <id>"`, or, for a name that is not a valid name,
    `model-not-eligible: the model name is not shown; add a "Dispatch models: <name>: <tool> <id>" line with a valid name`;
    A codex
    builder is still not offered, and `run` refuses a model whose tool is not the tool of the ticket's
    `Dispatch: process` line (`tool-mismatch`). Neither line changes a flag, a setting, the prompt or a reviewer's
    isolation: a process for a version or a model that you add is started like one for a built-in pair, except the model
    id. The helper does not check that a newer tool accepts those flags, and no test has started a real tool of a version
    you add (L-20 in docs/accepted-limits.md); your first dispatch with a new version shows it. When a version or a model
    comes from an owner line, `offer` prints `source: tool-version=<built-in|owner-line> model=<built-in|owner-line>`
    after the `offered:` line of a `dispatch: ask <tool>` or `dispatch: standing <tool>` answer (a version that equals the recorded one counts as `built-in`, even when your line
    repeats it), the dispatch record holds `tool_version_source`, `model_source` and `owner_lines` (`none`, `used` or
    `declined: <reason id>` for `tools` and for `models`), and the orchestrator's run table row gives the same two sources.
  Container limits: optional, `<minutes> minutes, <calls> calls, <tokens> tokens`
    (positive whole numbers), for container dispatch only. With the line, the
    orchestrator uses these values for every container ticket without a question.
    Without it (or with the value `none`), it omits the three budget flags (the launcher applies its defaults:
    30 minutes, 150 calls, 20,000,000 tokens), says "limits: launcher defaults" in
    the launch file, and asks you only when a ticket needs something different; its
    recommendation draws on earlier run records and never falls below 1,000,000
    tokens. Limits are a backstop, not an approval point. The scratch limit, image
    and model and effort stay launch decisions, offered as "same as <tag>" when
    unchanged from the previous container ticket.
  Budget: optional, `<scope> <amount> <unit>[; <scope> <amount> <unit>]`, where scope is
    `project` or `stage`, amount is a positive whole number written in digits with no leading zero, and unit is
    `tokens` or `tool calls`; each scope and unit pair appears at most once, and `Budget: none`
    is the same as no line. With the line, the orchestrator compares each ticket's Estimate
    with what is left of the budget before every dispatch and asks you when it does not fit or
    the remainder is unknown; a yes covers that one ticket, and the budget ends no session.
    Without the line, dispatch is unchanged. A `Budget:` line is read only when it begins at
    the first column with exactly `Budget:`. A line whose first word is `Budget` in any
    spelling or position, but that is not read (for example `budget:`, an indented line,
    `Budget :`), is said once and counts as a Budget line that is not used (the owner is
    asked before every dispatch until it is corrected). A read line in any other form (for example `2,000,000 tokens`, a range, a repeated pair, a second `Budget:` line, a leading zero) is
    not used either: the orchestrator says "Budget line not used: <reason>" once and asks
    before every dispatch until it is corrected. Until a stage close has written a usage reading, the
    remainder is unknown, so every dispatch is asked.
  Reviewer models: optional, `<tiers>: <model> <effort>; <tiers>: <model> <effort>`,
    where `<tiers>` is one or more of LOW, STANDARD, HIGH joined by " and ",
    `<model>` follows the launcher's model-id rule, `<effort>` is lower-case
    letters, and each tier appears at most once. For example:
    `Reviewer models: LOW and STANDARD: gpt-6.2-sol medium; HIGH: gpt-6.2-sol high`.
    The orchestrator uses the mapped value in launch commands and next-action text
    and still asks you once per ticket, with the mapped value as its
    recommendation. A tier with no entry, or a missing line (or the value `none`), changes nothing. The
    line maps a tier to one reviewer: it cannot express a different choice per mode
    or a paired second review.
  Follow-up reviewer: optional, `<model> <effort>` (the grammar of one `Reviewer models:` entry). It names the model
    of the follow-up tickets of PROVIDER FILTER. Read only when the line begins at the first column with exactly
    `Follow-up reviewer:`. No line, or the value `none`: the orchestrator asks once. The model follows the same family
    rule as any reviewer.
  Notify: optional, `off` (the default; also `none` or no line), `pushover`, or
    `pushover; <ROLE>: <setting>[; <ROLE>: <setting>]...`, where ROLE is
    ORCHESTRATOR, BUILDER or REVIEWER (upper case, each at most once) and setting
    is `off`, `needs-owner` or `needs-owner+done`. `pushover` alone gives every
    role `needs-owner`, and a role the line does not name keeps `needs-owner`.
    Spaces are allowed around `;` and after `:`. With `needs-owner` a session sends
    you a Pushover message when it stops on something you must do: a decision, an
    approval or a triage, a question, a ticket to dispatch, a stage close or the
    end of the run (orchestrator); a model-gate, plan-sheet, no-progress or blocked
    stop (builder and reviewer). `needs-owner+done` also sends one when a builder
    or reviewer report is ready. Nothing is sent for ordinary progress. The message
    is exactly `<ROLE> | <phrase> | <tag> | <project>`, with `| <count>` or `| <cause>` after
    it where the action takes one, so its first words say who is waiting, for what and
    for which ticket: the phrase is fixed for the action (for example `report ready`), the
    count is one number from 0 to 999 with its noun (for example `5 items`, `3 findings`)
    or the cause is one from a fixed list (for example
    `BUILDER | blocked | <tag> | <project> | scope expansion`; the causes are `question`,
    `stop-rule`, `scope` and `other`), and never a word a session writes; a
    model-gate stop has a phrase of its own, `blocked: model gate`, and takes no
    cause; every message has the same priority; a message is at most 120 characters, which
    a ticket tag of at most 41 characters (real tags are about 20 to 30) guarantees; a call
    whose ticket tag is longer is refused as a usage error and sends nothing, never a cut
    message; the orchestrator's own
    messages have no ticket tag and name the folder that holds this saved file as the project
    in the place of the tag (`ORCHESTRATOR | decision needed | <project> | 5 items`), and a
    pasted block that is not saved sends nothing. The orchestrator
    copies the line into every ticket header, so the builder and the reviewer read
    their setting from the ticket. A `Notify:` line is read only when it begins at
    the first column with exactly `Notify:` (capital N, then the colon); an
    indented line, another spelling or a space before the colon is not read and
    gives no message. A line in any other form is declined: it counts
    as off, and the session says "Notify line not used: <reason>" once. When two lines begin
    with exactly `Notify:` both are declined and the reason names the first two of them by
    their line numbers, counted from 1 in the part of the file that is read: `duplicate-line
    (lines <a> and <b>)`; only the numbers are printed, never the text of a line. With `--config`
    the helper reads the saved configuration file only up to its CURRENT STATE line: the
    first line that begins with `CURRENT STATE` followed by a space, a tab, `(` or the end
    of the line; a `Notify:` line after it is not read, and a file with no such line is
    read whole. The
    Pushover token and user key are read only from `ACODER_PUSHOVER_TOKEN` and
    `ACODER_PUSHOVER_USER` in the host environment of each session: set them in your
    shell profile before you start a session, never in a session and never in this
    file. A session without them says once that they are not set and goes on. In
    codex-cli 0.169.0, the version of the record of stage S4, both variables reach a codex
    session's commands with the default `shell_environment_policy`. They are removed only if
    `shell_environment_policy.ignore_default_excludes=false` is switched on: then
    `ACODER_PUSHOVER_TOKEN` is removed and `ACODER_PUSHOVER_USER` is kept, and the helper
    reports "not set". Do not switch it on in a configuration where a codex session should
    send. A container-dispatched reviewer never sends; the orchestrator sends its
    event when the run record lands. A notification is information only, never an
    approval.

-----------------------------------------------------------------------------
TEMPLATE A: ROADMAP RUN (continue or start a release)
-----------------------------------------------------------------------------

```text
PROJECT

Run type: ROADMAP
Repository: <absolute path>
Branch: <branch>  |  "orchestrator proposes per BOOTSTRAP 1b"   (the owner pushes, merges and tags)
Mailbox: <absolute path outside the repository>/<project>/
Handoff file: <mailbox>/orchestrator/handoff.md

Objective: Resume the <version> run from the handoff and issue the next stage ticket.
  (new release: Start the <version> run. Scope is in ROADMAP.md and docs/backlog-<version>.md,
   or the GitHub milestone if that file does not exist yet. Read the handoff if there is one,
   verify against git, then run BOOTSTRAP: confirm the run sheet with me, have the builder
   record it in docs/decisions.md, and give me the BUILDER/PREPARE ticket for the whole-release plan.)
Definition of done: the <version> stages in docs/backlog-<version>.md are fixed, tested and
  validated per the prompt, with owner-approved limits.
Risk tiers: <per stage or item: LOW | STANDARD | HIGH, and what raises a tier>
Low findings: fix | defer
  (keep one word: the line counts only when it reads "Low findings: fix" or "Low findings: defer")
Bundles: <stages that may share one review, for example "R17 + R19 + R23 (same files)"> | none
  (never include a HIGH stage; the orchestrator announces each bundle when the plan is approved)

Builder: <model and effort>. Reviewer: <model, preferably a different family from the builder>.
Tooling: <verification and mutation tools the orchestrator runs; changes to them are builder tickets>
Verification entry point (run once per builder report, from the repository root):
  <command with its arguments>
Report validator (the reviewer and the orchestrator run it on a review report):
  <command with its arguments> | none
Review exports: git archive (never a git worktree) | <export tool command>
Reviewer dispatch: manual | container (Container launcher: <command>; model endpoint; provider)
Container limits: <minutes> minutes, <calls> calls, <tokens> tokens | none   (container dispatch only)
Budget: <scope> <amount> <unit>[; <scope> <amount> <unit>] | none   (scope: project, stage; unit: tokens, tool calls; see Tooling and process settings)
Reviewer models: <tiers>: <model> <effort>; <tiers>: <model> <effort> | none
Notify: off | pushover | pushover; <ROLE>: <setting>[; <ROLE>: <setting>]...   (ROLE: ORCHESTRATOR, BUILDER, REVIEWER; setting: off, needs-owner, needs-owner+done)
Dispatch: manual | ask | <base>; <ROLE>: manual|ask[; ...]   (base: manual or ask; ROLE: BUILDER, REVIEWER; no line or none: manual)
Dispatch standing: <ROLE> <tier>[, <tier>][; <ROLE> <tier>[, <tier>]] | none   (ROLE: BUILDER, REVIEWER; tier: LOW, STANDARD; needs Dispatch: ask for the role; no line: none)
Dispatch tools: <tool> <x.y.z>[; <tool> <x.y.z>] | none   (tool: claude, codex, each at most once; adds to the recorded versions; no line: none)
Dispatch models: <name>: <tool> <id>[; <name>: <tool> <id>] | none   (tool: claude, codex; adds to the built-in models; no line: none)
Follow-up reviewer: <model> <effort> | none   (the model of the follow-up tickets after a provider block; no line or none: the orchestrator asks)
Process options: Plan-first: yes | no.  Bundled review: yes | no.  Mechanical confirmation: yes | no.
Where the rules live: <run sheet, plan and decisions locations; review cadence>
Rules: <never push, publish, install or transmit; commit message trailer; style rules; local runtime notes>
Release statistics: <file the orchestrator appends to at wrap-up> | none

CURRENT STATE (the orchestrator refreshes only these lines at a stage close; leave them as they are)
  Handoff path: <full absolute path of the handoff file, or "none yet">
  Branch: <branch, or "none yet">
  HEAD and tree state: <full HEAD, clean | dirty>, or "none yet"
  Last completed stage: <stage> | none
  Next stage: <stage> | none
  Next ticket source: <plan section or triage IDs> | none
  Highest ticket tag: <tag> | none

Give me one next action at a time and name the tag the receiving session should show on its card.
```

-----------------------------------------------------------------------------
TEMPLATE B: DIRECTED RUN (you define the work)
-----------------------------------------------------------------------------

```text
PROJECT

Run type: DIRECTED
Repository: <absolute path>
Branch: <branch>  |  "orchestrator proposes per BOOTSTRAP 1b"
Mailbox: <absolute path outside the repository>/<project>/
Handoff file: <mailbox>/orchestrator/handoff-<run-slug>.md   (one per run, so other handoffs are kept)

Objective: <free text: what you want, in your own words, as short or as long as you like>
Brief: INTAKE | COMPLETE | NO_QUESTIONS
  INTAKE        (default) the orchestrator asks in rounds of up to five questions until the
                objective, definition of done, scope, constraints and success evidence are
                clear, then shows you the brief to confirm
  COMPLETE      the lines below are the whole brief; it checks them and asks only about gaps
  NO_QUESTIONS  proceed on stated assumptions, which it lists for you to veto; it still asks
                about anything hard to reverse or touching sensitive data
Open-ended: YES | NO | ASK
  YES  the work list must be discovered first (audits, bug hunts, performance passes):
       the run starts with a survey and an independent audit, then asks you to triage
  NO   the work is already defined (a feature, a refactor, an upgrade)
Deliverable: code changes | report only | both | ASK
Definition of done: <numbered statements, or leave blank to have INTAKE draft them>
Scope and exclusions: <or leave blank>
Autonomy: <what the run may settle without asking, for example "fix reproduced CRITICAL, HIGH and MEDIUM
  review findings; ask me about anything disputed or out of scope"> | ASK
Risk tier: LOW | STANDARD | HIGH | propose
Low findings: fix | defer
  (keep one word: the line counts only when it reads "Low findings: fix" or "Low findings: defer")
Measurement: <command that prints the metric, from the repository root> | none | needs a tooling ticket
  (only for speed, size, memory or coverage goals; say the baseline and what counts as noise if you know them)

Builder: <model and effort>. Reviewer: <model, preferably a different family from the builder>.
Tooling: <verification and mutation tools the orchestrator runs; changes to them are builder tickets>
Verification entry point (run once per builder report, from the repository root):
  <command with its arguments>
Report validator: <command with its arguments> | none
Review exports: git archive (never a git worktree) | <export tool command>
Reviewer dispatch: manual | container (Container launcher: <command>; model endpoint; provider)
Container limits: <minutes> minutes, <calls> calls, <tokens> tokens | none   (container dispatch only)
Budget: <scope> <amount> <unit>[; <scope> <amount> <unit>] | none   (scope: project, stage; unit: tokens, tool calls; see Tooling and process settings)
Reviewer models: <tiers>: <model> <effort>; <tiers>: <model> <effort> | none
Notify: off | pushover | pushover; <ROLE>: <setting>[; <ROLE>: <setting>]...   (ROLE: ORCHESTRATOR, BUILDER, REVIEWER; setting: off, needs-owner, needs-owner+done)
Dispatch: manual | ask | <base>; <ROLE>: manual|ask[; ...]   (base: manual or ask; ROLE: BUILDER, REVIEWER; no line or none: manual)
Dispatch standing: <ROLE> <tier>[, <tier>][; <ROLE> <tier>[, <tier>]] | none   (ROLE: BUILDER, REVIEWER; tier: LOW, STANDARD; needs Dispatch: ask for the role; no line: none)
Dispatch tools: <tool> <x.y.z>[; <tool> <x.y.z>] | none   (tool: claude, codex, each at most once; adds to the recorded versions; no line: none)
Dispatch models: <name>: <tool> <id>[; <name>: <tool> <id>] | none   (tool: claude, codex; adds to the built-in models; no line: none)
Follow-up reviewer: <model> <effort> | none   (the model of the follow-up tickets after a provider block; no line or none: the orchestrator asks)
Process options: Plan-first: yes | no.  Bundled review: yes | no.  Mechanical confirmation: yes | no.
Rules: <never push, publish, install or transmit; commit message trailer; style rules; local runtime notes>

CURRENT STATE (the orchestrator refreshes only these lines at a stage close; leave them as they are)
  Handoff path: <full absolute path of the handoff file, or "none yet">
  Branch: <branch, or "none yet">
  HEAD and tree state: <full HEAD, clean | dirty>, or "none yet"
  Last completed stage: <stage> | none
  Next stage: <stage> | none
  Next ticket source: <plan section or triage IDs> | none
  Highest ticket tag: <tag> | none

Give me one next action at a time and name the tag the receiving session should show on its card.
(During intake and triage you may put numbered questions or items to me in one message.)
```

-----------------------------------------------------------------------------
TEMPLATE C: ASK (you have not decided, or are describing the work in chat)
-----------------------------------------------------------------------------

```text
PROJECT

Run type: ASK
Repository: <absolute path>
Mailbox: <absolute path outside the repository>/<project>/
Builder: <...>. Reviewer: <...>.
Tooling / Verification entry point / Report validator / Rules: <as above>

Objective: (I will describe it in my first message.)
```

-----------------------------------------------------------------------------
OBJECTIVE EXAMPLES (Objective line of Template B)
-----------------------------------------------------------------------------

Find and fix bugs across the whole project
  Run type: DIRECTED   Brief: INTAKE   Open-ended: YES   Deliverable: both
  Objective: Review the entire project for bugs and fix the ones worth fixing. Correctness
    and data loss matter more than polish.
  Expected shape: intake rounds (what counts as "worth fixing", areas to skip, risk tier,
  autonomy), S0 discovery by both builder and reviewer, a triage table for you, then fix
  stages with the normal review loop, then a coverage statement of what was and was not examined.

Find performance improvements
  Run type: DIRECTED   Brief: INTAKE   Open-ended: YES   Deliverable: both
  Measurement: <benchmark command>
  Objective: Find performance optimizations or enhancements for this project and implement
    the ones that pay off.
  Expected shape: intake settles the metric, the workload, the baseline, the noise level and
  the rule that behavior must not change (so fixes use CHARACTERIZATION tests); S0 reports
  profiled hot spots with numbers; the orchestrator re-runs the measurement itself and the
  reviewer re-runs it independently.

Implement a feature you define
  Run type: DIRECTED   Brief: INTAKE   Open-ended: NO   Deliverable: code changes
  Objective: Implement <feature X>. Done when <XYZ>. Ask me clarifying questions in rounds
    until the definition is entirely clear.
  Expected shape: rounds of up to five questions with recommendations until nothing that
  affects scope, behavior or evidence is open, then the brief to confirm, then PREPARE, one SPEC
  review round for a new consequential contract, and BUILD stages (Plan-first for LOW and STANDARD
  stages). No survey stage.

Audit only, no changes
  Run type: DIRECTED   Open-ended: YES   Deliverable: report only
  Objective: Security-review the authentication and file-upload code and give me a ranked
    report. Change nothing.
  Expected shape: S0 survey and audit, triage table, run ends with the summary.
