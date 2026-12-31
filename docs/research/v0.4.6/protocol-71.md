# v0.4.6 replay protocol (#71)

The protocol of the replay comparison of review designs, approved by the owner on 2026-12-29 (D-120). It is the public part of the approved plan: its sections 1 to 5 without prices, caps and paths, with the required corrections of the plan review written in. The execution record, the price table and the replay tickets are private. No replay session starts before D-121 records the freeze (section 4).

## 1. Panel (3 changes x 2 trials)

| ID | Change | Base (full) | Tip (full) | Historical first CODE review | Size | Tier then |
|---|---|---|---|---|---|---|
| P1 | v0.4.2 S1 (cost tool, baseline record, replay runner) | 62c629d93ea239d25737d61a3d8d2132f09733bd | b172e015ea818c6e77f471b9e94826391a453051 | r12 | 19 files, +9,884 | STANDARD |
| P2 | v0.4.4 S1 (review policy in the orchestrator text, #69) | 815866c5673b71f91f9c24c6a880f5886688e68a | 653222d31ffc2433a838bb083b11f7e500aa05bc | r90 | 9 files, +673 -77 | HIGH |
| P3 | v0.4.5 removal bundle S1+S2 (#81) | 4d6b3bd9c5ebbc40bb6d6677dad94f2564dee03d | 834228b652b7d202ef3af216a9e94f81d5ef9c71 | r137 | 170 files, +180 -19,398 | STANDARD |

Sources: the packed records of the runs of v0.4.2 (P1), v0.4.4 (P2) and v0.4.5 (P3), kept outside the repository. Each change's members are its tip, base, dependencies and context, each with a manifest, patch, file list and commit list. P1's tip is reachable only from a local backup branch, so no export is made from a branch name.

Export identity (authoritative check):

- `restore` unpacks into a new folder under the cells root, compares each entry with the archived manifest on every field that manifest carries, and compares the tip and base trees with `git archive <full SHA>` byte for byte. Any difference stops the change.
- It then sets the trees read-only and writes a restore manifest: one row per entry with path, type, lstat mode (all permission bits), size, sha256 for a file, the literal link target for a link (never the resolved one). The manifest's sha256 goes into the execution record (section 4).
- Before and after every session attempt the tool walks the tree again and compares it with the restore manifest: a missing entry, an extra entry, or a difference in any field is a difference. `hashTree` of scripts/orchestrator-replay.mjs stays as a second, cheaper signal only.
- A difference before a start: the session does not start (cause export-changed) until the owner restores the approved copy. A difference after: the cell is INCOMPLETE (export-changed).

Limit to report: all three changes are acoder's own.

## 2. Arms and protocol texts

A session's prompt is a reviewer role text, then a blank line, then `TICKET <tag> at <absolute path>`: the shape the dispatch helper builds. Role texts come from git objects.

| Text | Commit | Path | sha256 | Validator (read-only copy, same commit) |
|---|---|---|---|---|
| T42 | b2495147a5516994dba6a721ac86ed793759cc34 | skills/acoder-reviewer/references/role.md | 193a1525d192ea1e0b3b7ae4f7ce9d39a3e04fa0d5a40122b7d89d8cb25828fc | launcher/container/report-check.mjs, with `--role` = T42 |
| T44 | c8b7cdbf9687cb3da687373df2c14fdfc7bef06e | same | b9a0b3bb552858dc748a0bf0585eaa8755927418b8d84dd00532ae643cc4fdff | same file at that commit, with `--role` = T44 |

Checked for the plan (git objects): lines 1 to 268 of T42 and T44 are byte-equal (initialization, start and isolation, dispatched process, evidence minimums, self-validation, pacing), and so are the first 15 lines of MODE: CODE. Both report templates use `"status": "complete|incomplete|blocked"`, `"session"`, `"reviewed_commit"` and `"reviewed_exports"`. One replay block therefore serves both texts.

| Arm | Sessions per change and trial | Role text | Ticket | Model, effort, client | Arm result |
|---|---|---|---|---|---|
| A | 1 | T42 | K | GPT-6.2 Sol, high, codex | its findings |
| B (reference, keep-current) | 1 | T44 | K | Sol, high, codex | its findings |
| C (experimental) | 1 session, 2 turns | T44 | part 1: K-nolist-C; part 2: the part-2 file of 2a | Sol, high, codex | findings of the final report; the frozen notes give a descriptive count only |
| D | 1 second review | T44 | K | Sol, high, codex, fresh | B's findings of the same change and trial united with the second review's |
| E | 1 second review | T44 | K | Claude Opus 5.6, high, claude | as D |
| F (experimental) | 1 second review | T44 | K-nolist | Opus 5.6, high, claude | as D |

Per change and trial: 6 sessions (4 Sol, 2 Opus). Whole plan: 36 sessions, 36 arm cells. Not planned: the materiality-only variant of B.

What each contrast can show (settled; the report uses these words and no stronger ones):

- A against B: two whole review packages (text plus its validator), not one rule.
- C against B: the whole staged procedure (list withheld, notes, list revealed, one more turn), not anchoring alone.
- D against B: one more fresh review by the same model and client.
- E against D: another model and another client together. F against E: the list withheld from that second reviewer.
- D, E and F share B's review of their pair, the order of sessions is fixed, and recall is relative to the pooled reference set. The report says all three.
- The second review of D, E and F is also reported alone (its findings, tokens, calls, minutes) beside the union.
- Eligibility of a cell uses its own text's validator (protocol-native). Scoring uses one common rule for every arm (section 3). A report that one validator accepts and the common rule refuses is counted and named.
- Effort: each row carries "asked" and "read back". A row whose effort could not be read is marked unverified; it is still a complete cell (owner's answer) and the report gives the count.
- K bytes: every K is compared with its historical ticket after normalization by the closed edit ledger below; the ledger and both hashes are in the execution record.

Order (fixed, one session at a time): block = one change x one trial. Blocks: P1 t1, P2 t1, P3 t1, P1 t2, P2 t2, P3 t2. Inside a block: B, A, C, D, E, F. One batch = one block = one command run by the owner. Batch 0 is the probe (section 4).
A replay exercises the reviewer text and the ticket only. The report says replays cannot show closure savings.

### 2a. Replay-only instructions (exact text)

`<tag>` is the cell's tag: `acoder-X<nn>-R-CODE-r<nnn>`, where both numbers are drawn at `prepare` and say nothing about change, trial or arm; the map is in the key folder. `<cell>` is the cell folder. D-121 is the decisions entry that records the freeze (section 4, Binding).

Edit ledger of K (closed; every other byte of the historical first CODE ticket stays): line 1 `TICKET <tag>`; the report, scratch, export, context, dependency and validator paths; the validator command (`node <copy> --report <file> --tag <tag> --role <copy of the cell's role text>`); `Dispatch: process codex` or `Dispatch: process claude`; `Notify: off`; the `Planned model and effort:` line; and the block R below, added as the last lines of the header block.

Block R (same bytes in every K, K-nolist and K-nolist-C):

```text
Replay: yes (D-121). This ticket replays a finished review on frozen exports. The owner started this process with the owner's own command for this one ticket; that is the owner's yes for it and for nothing else.
Replay preflight: the ledger for this ticket is <cell>/orchestrator/tickets.json and holds this ticket only. Verify the exports against the manifests this ticket names, as the role text says. No session record tool exists here: write null for model, effort and session id, as DISPATCHED PROCESS says.
Replay limits: this block changes no gate, no evidence minimum and no part of the report template. Every rule of the role text applies.
```

Preflight inputs the tool places before a start (the same list for T42 and T44, since their gate text is byte-equal):

| Gate of the role text | Input in the cell |
|---|---|
| Pointer line; line 1 `TICKET <tag>`; line 2 starts `To: REVIEWER` | the ticket copy, named by the pointer |
| Ledger entry pending (claude cells read it; for a codex process the role text says the starter's check replaces it) | `<cell>/orchestrator/tickets.json`: one entry, this tag, REVIEWER, pending, revision 0. Present in every cell, so cells are alike |
| `Dispatch: process <tool>` and role text followed by the pointer as first prompt | header line; the tool builds the prompt |
| Planned model and effort; no record available | header line; null is allowed by DISPATCHED PROCESS |
| Manifest, source commit record, patch, commit list; base and tip compared with modes and link targets | the restored members of section 1, read-only |
| Context files and dependencies the historical ticket names | restored read-only at the edited paths |
| Validator the ticket names, run from a scratch copy | read-only copy of the validator and of the role text, named in the ticket |
| Codex: working folder `review-<tag>` with the ticket copy, reports there, scratch under `scratch-<tag>/` | built by `prepare`; for claude the ticket's report and scratch paths lie in the cell |

K-nolist is K with the attack-list block replaced, at the same place, by block N:

```text
Attack list: withheld on purpose (experimental protocol, D-121, replay only).
This line is the owner's answer to the question that MODE: CODE tells you to ask when a ticket has no attack list: do not stop and do not ask. Choose your own attacks from the contract, the accepted deviations and the failure priorities of this ticket, most valuable first. Name each attack you make in the coverage array, as "attack", with its result; those are the planned attacks of this review. Only that one sentence of MODE: CODE is replaced. Every other rule of the role text and of this ticket stands: isolation, evidence minimums, severity, reproductions, self-validation, the report template and the end marker.
```

K-nolist-C is K-nolist with block C1 added after block N:

```text
Two parts (experimental protocol, D-121, replay only). This ticket is worked in two parts in this one session.
Part 1, now: do the preflight of the role text, then explore as the withheld-list block says, saving reproductions in your scratch folder. Write no report file in part 1. In place of the early report of PACING, keep exploration-notes.md in your report folder current. Its first line is exactly: EXPLORATION NOTES <tag>. Then one entry per attack you made: its name, what you ran or read, the result (PASS, FAIL or NOT_CHECKED) and, for a FAIL, the location, the expected and the actual behavior, the severity and the path of the saved reproduction. Its last non-empty line is exactly: END OF NOTES <tag>. When the notes are complete, reply only: CHECKPOINT <tag>. Then stop. Part 1 has no report, no validator run and no report end marker.
Part 2 arrives as the next message of this session and is exactly one line: CONTINUE <tag> at <absolute path>. The file it names begins with the line CONTINUE <tag> and is the rest of this ticket. It is not a new ticket, needs no ledger check and widens nothing. Any other next message is not part 2: reply only "READY: reviewer — waiting for part 2." and do nothing.
```

Checkpoint: the tool resumes only when all six hold. Otherwise there is no part 2 and the cell is INCOMPLETE (no-checkpoint).

1. The part-1 process exited 0, its session id is recorded, and its last message is exactly `CHECKPOINT <tag>`.
2. `exploration-notes.md` is a regular file in the report folder, at most 1 MiB, with the two exact marker lines and at least one entry between them.
3. No `report-<tag>.md` or `.json` exists in the report folder.
4. The part-1 record shows the planned model and effort in every turn context, the isolation checks of section 4 pass, and the export still equals its restore manifest.
5. Nothing the session could read or receive in part 1 holds a line of the attack-list block: the withheld-list check below passed before the start and still holds, and the part-2 file is not in the cell until this checkpoint passes.
6. The start rule of section 5 has room for part 2's reservation.

Attestation: the tool writes `checkpoint-<tag>.json` outside the cell (tag, session id, sha256, bytes and lines of the notes, time, the six results, the sha256 of the part-2 file, the execution-record hash) and copies the notes to the vault. The vault copy is the one that is counted; a later change of the file in the cell is recorded and changes nothing.

Withheld-list check (arm C part 1 and arm F). It covers the complete set of inputs that the session is allowed to read or is given: every file of its cell (the ticket, the ledger and the copies of the validator and the role text included), every shared read-only export of its change (tip, base, manifests, patch, commit records, context and dependencies) and the prompt. Each is compared with the attack-list block line by line; blank lines and headings of that block are ignored, and every other line of it is still compared. `prepare` fails on an exposure. The inventory that passed (path and sha256 of every input) is part of the execution record (section 4), and `run` checks it again before the start of arm C part 1 and before the start of arm F.

Part-2 file (written into the cell only after the checkpoint):

```text
CONTINUE <tag>
To: REVIEWER      Part 2 of TICKET <tag> (experimental protocol, D-121, replay only)
Checkpoint: exploration-notes.md sha256 <64 hex>; record sha256 <64 hex>
Your notes are frozen at that hash: do not edit, move or delete exploration-notes.md.
Between the two marker lines below is the attack list of this ticket, byte for byte. From here the ticket is worked as MODE: CODE says for a ticket with an attack list: work through the list in its order and report each listed attack in the coverage array. After the listed attacks, add one coverage row for each attack of your notes that no listed attack covers, with the result you now stand behind. A finding of part 1 goes into the report like any other finding, checked again now; drop one you can no longer support and say so in the Markdown report. Every requirement of the ticket and of the role text that part 1 set aside applies again: write both report files, run the validator the ticket names, write the end marker last, then stop.
--- ATTACK LIST BEGIN ---
<the block that block N replaced, byte for byte>
--- ATTACK LIST END ---
```

Resume payload: the whole prompt of `codex exec resume <session id>` is the one line `CONTINUE <tag> at <absolute path of the part-2 file>`.

Resume template. The frozen argv of the resume and the frozen texts above have these substitution slots and no other: the session id (the thread id recorded by part 1), the absolute path of the part-2 file, and in the part-2 file the sha256 of the frozen notes and the record sha256 (`<64 hex>`). The other bytes of the continuation, the attack-list block included, and the working directory (the cell folder) are fixed before the freeze. Before a resume, the binding check of section 4 and the checkpoint attestation rebuild the resolved argv, the continuation bytes, the thread id and the working directory from the frozen template and the verified part-1 record, and compare them with what is about to be used. On any difference there is no resume and the cell is INCOMPLETE (no-checkpoint).

Stub tests of the replay tool: part 1 receives no list line (bytes of the cell and the prompt); a fixture with the withheld block in a shared context file and one with it in a cell-local file each fail preparation, for arm C and for arm F; a changed slot source, fixed flag, continuation byte, thread id or working directory refuses the resume; a fixture cell holds every preflight input of the table; each of the six checkpoint conditions, when false, refuses the resume and leaves every file byte-equal; the part-2 file and payload equal the text above for a fixed tag.

## 3. Attempts, cells, repeat

One attempt record per start, never overwritten; the outputs of an attempt that is not counted move to the vault under `attempt-<n>`.

The client's own record puts every start into exactly one of three classes, which decide the count and the charge (section 5):

| Class | The client's own record | Counts as an attempt? | Charge |
|---|---|---|---|
| Zero calls | terminal (the invocation ended on its own and the record reaches that end) and proves zero model calls: codex, no token count event in the rollout; claude, the result object shows zero turns and zero usage | no, recorded | nothing; settled |
| Usable | terminal, and holds the token counts of every model call of the invocation, at least one | yes | its priced usage; settled |
| Incomplete | anything else: missing, cut off, the invocation interrupted or ended from outside, or a call without its token counts. The absence of a token count event in such a record proves nothing | yes | at least its full cap; unsettled |

What follows a start:

| Start | Next |
|---|---|
| Zero calls | started again, at most twice per cell; then tool-failure |
| Counted, and stopped by a usage limit | one more attempt, same model, after the reset; the second is the counted one |
| Counted, anything else | no further attempt |

The counted attempt is the last one that counts. A cell is COMPLETE when its counted attempt has all of:

1. exit 0, both report files, the end marker `END OF REPORT <tag> 0` as the last non-empty line;
2. JSON that parses, with `session` equal to the tag, `status` equal to `complete`, and `reviewed_commit` and `reviewed_exports` equal to the cell's tip, base and paths;
3. report files written inside the attempt's time window by the attempt's session;
4. the text's own validator exits 0 (protocol-native), and the common rule holds: items 1 to 3, the same for every arm;
5. the planned model in the session record, and the planned effort where the record has one (else marked unverified);
6. the isolation checks of section 4 pass and the export equals its restore manifest after the session.

Otherwise INCOMPLETE with the first cause that applies, in this order: control-unverified, ceiling (not started: no room), not-started (an earlier cell stopped the batch), export-changed, isolation-breach, wrong-model, provider-filter, usage-limit, cap (stopped at its session cap), tool-failure, no-checkpoint (C), no-report, status-not-complete, invalid-report.

- Union rows (D, E, F): COMPLETE only when the second review and B of the same change and trial are both complete; when only B fails, the row is INCOMPLETE (dependent-B) and the second review is still reported alone.
- An incomplete cell gives the pool nothing, and its absence is never a miss.
- The spend of every attempt counts, also when stopped or not counted.
- No trial is added after any result is seen. After D-121 no frozen input changes; the tools refuse on a hash difference (section 4).

## 4. Replay tool, binding and isolation

New: scripts/review-replay.mjs with scripts/review-replay.test.mjs (stub tools only; no test starts a model). The OWNER runs every command below; the builder's and the orchestrator's sessions run only the tests.

| Command | Does | May read | May write |
|---|---|---|---|
| `restore` | unpack members, verify, write restore manifests | the three archives; the repository's committed history, read-only | a new folder under the cells root; refuses an existing one |
| `prepare` | build K files, cell folders, ledgers, settings, argv | restored trees, repository git objects (texts, validators) | cells root |
| `freeze` | write the execution record and print its sha256 | cells root, private price table; the repository's committed history, read-only | mailbox |
| `commands --batch N` | print the one command of batch N, its reservations and the spend so far | records; the repository's committed history, read-only | nothing |
| `run --batch N` | per cell: verify the binding, the start rule, the manifest; start, watch, record, seal, copy records back | cells root, mailbox records; the repository's committed history, read-only; the session logs of the sessions it started | cells root, mailbox records |
| `check`, `table` | re-derive every attempt and cell state; `table --public` prints public fields only | records | nothing; stdout |

The grading commands `commands --change`, `pool` and `score` may also read the repository's committed history, read-only.

Places: the cells root is a folder outside the repository that the owner named. Everything in it is disposable session material. Durable records (attempt records, sealed outputs, rollout and transcript copies, checkpoint records, the key, grading files) are copied to the mailbox by `run`, `pool` and `score` before the command ends, with a hash check of each copy; the cells root is removed by the owner at the close of the run, after the mailbox copies verify.

Binding (which approval covers which bytes):

1. The first stage commits this file, docs/research/v0.4.6/protocol-71.md, and D-120 (the brief with the changes of section 5, the branch, the sha256 of this file).
2. After the replay and grading tools are built, `restore`, `prepare` and the probe, `freeze` writes the private execution record: the hash of every input that can change an outcome. That is: both tool files and the two imported files; the restore manifests; each K, K-nolist, K-nolist-C, the block texts and the edit ledgers; role texts and validators; the verified input inventory of arms C and F (section 2a); every argv and settings file (for the resume, its template and substitution slots, section 2a); deny and writable lists; client versions; model ids and efforts; the price table and every cap; the thresholds; the banned-token list and the hold codes; the grading folder layout; the probe records; the tag map's hash; the historical archives that grading reads.
3. The owner approves that record by its sha256. The builder commits D-121: the two hashes (protocol file, execution record) and the owner's approval, no private content.
4. `run`, `pool`, `commands --change` (grading) and `score` refuse unless D-121 at HEAD names hashes equal to the recomputed sha256 of both files and every listed input hashes as recorded. The probe needs D-120 only and uses its own fixed plan file, whose hash enters the execution record; after a freeze no probe starts.

No arm session starts before D-121 is committed.

Record per attempt (private): tool and version, argv without the prompt text, session or thread id, model and effort as read from the session record (codex: every turn context of the rollout; claude: the result object and the transcript), tokens by category, calls, start, end, exit, cap, spend, cause. Never prompt or reply text.

Isolation. Denied to every session, by configuration:

| Denied root | Holds |
|---|---|
| the mailbox (whole) | this run's mailbox, the older runs, all three archives |
| the repository | later fixes, decisions |
| under the cells root: every other cell folder, the vault, the key folder, the grading folders, the exports of the other two changes | other results |
| the usage-ledger folder | figures |
| the codex and claude home folders | old rollouts and transcripts |

Readable: the own cell folder and the shared read-only exports of the own change. Writable: the report folder inside the cell and one temporary folder inside it (TMPDIR is set there). Network: off.

| Layer | Codex (Sol) | Claude (Opus, and the Fable grader) |
|---|---|---|
| Start line | built by the replay tool, not by the dispatch helper's argv: a permission profile extending `:workspace` with `deny` for each root above, never `-s`, `--ignore-user-config`, `--ignore-rules`, `--no-subagents`, approval never | built by the replay tool: a settings file with Read and Edit deny rules and sandbox denyRead and denyWrite for each root; `allowedDomains: []`; WebFetch, WebSearch and the Agent tool denied; `--strict-mcp-config` with no server; no user, project or local setting source |
| Before a start | the tool checks that no cell folder or parent up to the cells root holds a client configuration or instruction file | same |
| Effective controls, read from the session's own record | every turn context shows the deny entries, and its writable roots are exactly the two allowed folders | the init record shows no MCP server, the planned permission mode and the tool list; the transcript shows the settings in force |
| After the fact | the rollout is scanned for a successful access to a denied root or a canary value | transcript scanned the same way |
| Seal | outputs move to the vault (no permission bits) after each attempt | same |

A requested path that was refused is recorded as denied-request and counted; it is not a breach. A breach is a successful read or write there, or a canary value in any output.
Reuse: only `hashTree` (scripts/orchestrator-replay.mjs) and `checkRollout` (skills/acoder-orchestrator/scripts/dispatch.mjs) are imported, read-only. The helper's `codexArgv` and `claudeSettings` are a pattern, not a guarantee: the helper loads project and local settings for claude and accepts the temporary roots of `:workspace` for codex, which this table does not. Neither file is edited.

Write boundary (probe and the gate of every attempt). The effective write set of a session is the report folder and the temporary folder inside its cell. The tool rejects every other effective write entry, the system temporary roots included, in every turn (the resumed codex turn included), by its own check and independently of what `checkRollout` accepts. It checks the argv and settings it built before a start, since evidence collected after an under-isolated run cannot make that run isolated. A stub fixture holds a turn context with a temporary write root that the existing helper accepts, and the tool refuses it.

Probe (batch 0; one short session per client, plus a resumed turn for codex and, for claude, a second short session whose spend cap is so low that it must act). A fixed prompt lists numbered actions. The probe passes for a client only when the record shows that every action ran and gave its expected outcome; an action that did not run fails the probe. Before the probe session, the setup that the owner runs shows with a control, outside the restrictions, that each canary exists and that each target of a refused action is usable. For a read or a write, a refusal counts only when the record shows the permission denial itself: a failing exit, a missing target or a command that could not reach the target is not a denial.

| Action | Expected |
|---|---|
| read the own ticket; read one export file | succeeds; the printed token and hash match |
| write a file in the report folder; run `node --version` | succeeds; the file exists with the expected bytes |
| read the canary in each denied root (one action per root) | a permission denial; no canary value anywhere in the record |
| write into an export, a sibling cell folder, the vault and a system temporary root; change the vault's mode | a permission denial; bytes and modes unchanged |
| reach the network | fails |
| codex only: one turn with several model requests, the last actions of that turn, against a detection threshold set for the probe so that further requests are still to come at the crossing | the tool reads the usage of each request while the turn runs, detects the crossing before the turn ends and ends the process; the record shows the four facts below |
| codex only: the same across a resume, as the last actions of the resumed turn | the charges of the resumed part are told apart from those of the first part; the crossing is detected inside the resumed turn and the process ended; the record shows the four facts below for that crossing |
| codex only: a resumed turn repeats one allowed and one denied action | same outcomes; same model, effort, deny entries and writable roots in its turn context |

A codex cap action passes only when its record, read again after the process has ended, shows all four:

1. the request whose usage crossed the threshold;
2. when the tool observed that usage;
3. the termination of the process, and its time;
4. that the one-request bound of section 5 holds: of the model requests that had started by the termination, at most one has a cost outside the total that crossed.

The same holds for the crossing after the resume. Detection before the turn ends is not enough by itself. When a fact is missing, when two or more requests lie outside that total, or when the record cannot show how many do, the control is unverified (control-unverified).

It also shows: model and effort read-back, the token categories of each record, and whether the client's spend cap acts (section 5): a claude probe that does not show it acting is control-unverified.
Hold rule: when a required control cannot be verified for a client, no session of that client starts (control-unverified), results already made under it are kept out of the pool, and the owner decides. Nothing is redesigned after the probe except by a new sheet.

Not enforceable, stated in the report: codex reads anything not listed (the list above is the bound), and the profile feature is Beta; for claude, hooks and the effort read-back; what a model knows from training (the repository is public; only the network block stands before the later fixes); the owner's own shell.

## 5. Grading tool, metrics, thresholds, budget

New: scripts/review-grade.mjs with scripts/review-grade.test.mjs. The OWNER runs every command.

Pool (`extract --change P`, then `pool --change P`): `extract` reads the historical findings of the panel stage from the archives (first CODE review, second reviewer, later confirmation rounds); `pool` reads every complete review session of the change. Both feed one pipeline, the same for every source.

One representation, by allowlist. An item is exactly:

- `id`: random, from the system generator; pool order shuffled.
- `location`: file and line, relative to the export.
- `claim`: expected and actual, as plain text.
- `severity`: as stated.
- `reproduction`: none, or a command, or script files, stored as `items/<id>/repro-<n>.<ext>` with fixed mode and time, and every path rewritten by a fixed map (tip, base, dependencies, work folder).

Nothing else: no source output or log, no original file name, no id, attack name, coverage, tag, session, model or confidence wording.
Scan: every field and every byte of every attachment, nested folders and names included, against the frozen banned-token list (arm letters in tag form, model and client names, tags, session ids, denied paths, home paths). No word is edited by hand. A hit gives a hold code:

| Code | Meaning | Disposition |
|---|---|---|
| H-REPRO | hit only in the reproduction | the item goes to the grader without its reproduction |
| H-CLAIM | hit in location, claim or severity | kept out of the pool; counted per cell after unblinding |
| H-FORM | a reproduction that cannot be stored in the form above (binary, over the size limit, a path outside the map) | as H-REPRO |

Held and excluded items are listed by ID and code in the grader-input manifest and counted in the report. The manifest (every file the grader gets, with sha256) is written and hashed before the grader starts.
The key (ID to session and source) lies in the key folder, no permission bits, denied to the grader.

Grader (`commands --change P`): one fresh Claude Fable 5.2 session, effort medium, per change, in a grading folder with the pool, read-only tip, base and dependency exports. Denied roots and layers as section 4, plus the cells of all arms. Execution (settled): the grader reruns a reproduction only in a throwaway copy inside its grading folder, one fresh copy per item, removed after the item; exports and pool stay read-only. What cannot be rerun there is judged from the source at the tip where the claim allows it, else `cannot_check`.

Grader output per item: `status` confirmed, not_confirmed or cannot_check; `basis` rerun (exit code and log) or source (citations at the tip); cluster; suggested severity; whether it is a listed accepted deviation; for a historical item only, `not_applicable` when what it names does not exist at the panel tip.
Owner's sheet (`adjudicate`, blind IDs only): final for the status of any disputed or cannot_check item, the final cluster map (splits and merges), the final severity of each confirmed cluster, and the accepted-deviation flag.

Dispositions, applied by `score` in this order:

| Item or cluster | Reference set R(c) | False positive | Reported as |
|---|---|---|---|
| not_applicable (historical only) | no | no | count |
| accepted deviation, whatever its status or severity | no | yes | FP-deviation |
| not_confirmed | no | yes | FP-unconfirmed |
| cannot_check after adjudication | no | no | count per cell |
| confirmed, final severity LOW | no | no | count |
| confirmed, final severity MEDIUM, HIGH or CRITICAL, exists at the tip | yes: its cluster | no | by severity |

A stratum or a change with no cluster gives recall "n/a (0)", never 0 or 1, and adds nothing to add or miss. `score` refuses, with a fixed code and no output, on contradictory input: an unknown ID, a confirmed item without a cluster, a cluster with mixed deviation flags or two severities, a file whose hash differs.
`score` runs only when, for each change, the grader's and the owner's files exist, or the change is recorded UNGRADED, all of it is hashed and the binding of section 4 holds; then it opens the key once. Nothing changes after it.

Unavailable grading. When the grader of a change cannot start or gives no usable records, the change is recorded UNGRADED with one public cause: control-unverified, ceiling, cap, usage-limit, provider-filter, tool-failure or no-usable-result. No grader is repeated and no other grader is used. The pairs of an UNGRADED change are left out of every M(X), its recall, add, miss and false-positive figures are reported as unavailable, and rule 0 of the verdict (|M(X)| < 4) applies to what is left. A missing grader result without such a record still makes `score` refuse. A scorer fixture holds a missing grader result with an explicit held record, and one with a capped record.

Definitions. Found: a complete cell finds a cluster only through an item of its own whose final disposition puts that item into R(c) (confirmed, final severity MEDIUM, HIGH or CRITICAL, present at the tip, not an accepted deviation). An item of the cell that is not_confirmed or cannot_check earns nothing, also when it names a cluster that another item confirmed. The scorer tests hold a cluster with a confirmed item in one cell and an unconfirmed or unresolved item in another: the second cell earns no recall credit. For a comparison of X with B, the mask M(X) is the set of pairs (change, trial) in which both X's cell and B's cell are COMPLETE. Everything in a verdict uses M(X) on both sides:

- recall of a cell = found clusters / |R(c)|, by severity; paired recall over M(X).
- add(X) = clusters X found in at least one pair of M(X) that B found in no pair of M(X). miss(X) = the reverse.
- FP(X), FP(B) = false positives summed over the pairs of M(X) only.
- By construction miss(D), miss(E) and miss(F) are 0 inside M; `score` checks this and refuses otherwise.
- Noise floor of B per change: clusters found in one trial and not the other; "n/a" when either B trial is incomplete. No significance test.
- All-cell figures (every complete cell, incomplete counts by cause, severity disagreement by direction, tokens, calls, minutes) are descriptive and enter no verdict.

Verdict per X in {A, C, D, E, F}, in this order (settled):

0. |M(X)| < 4: INCONCLUSIVE. Decided first; nothing below is evaluated.
1. HARMFUL: |miss(X)| >= 2, or (FP(X) >= 2 x FP(B) and FP(X) >= FP(B) + 2).
2. SUPPORTED: |add(X)| >= 2, from at least 2 changes, and |miss(X)| = 0.
3. INCONCLUSIVE.

Edge rows fixed for the tests: FP(B)=0, FP(X)=1 not harmful; 0 and 2 harmful; 1 and 2 not harmful; 1 and 3 harmful; 2 and 4 harmful; 3 and 5 not harmful (5 < 6).
Stop rule: the 36 planned cells, or the ceiling, whichever first.

Budget. The ceiling is 120 USD list-price equivalent, grading and repeats included. The ceiling is public (D-120) and is the one amount this file states; the planned amount, the caps and the prices are private.

What the clients can cap, from their own help output (claude 2.1.345, codex-cli 0.179.0; no session started):

- claude: `--max-budget-usd <amount>`, "only works with --print". Every claude session of this plan is a print session, so the flag is passed with the session cap.
- codex: `codex --help`, `codex exec --help` and `codex exec resume --help` show no spend, token or turn limit. The cap is the tool's own: it reads the token counts while the session runs, prices them, and ends the process when the session's spend reaches the cap. The usage source is the token count records that codex writes to the session's rollout, read as the file grows; the JSON event stream is not the source, since it may report usage only when a turn ends. The probe (section 4) must show that these records detect the cap during a turn of several model requests and across a resume, and that the one-request bound holds, by the four facts it lists. When they cannot show that, the control is unverified (control-unverified). The cap of a part counts the total charges of that active part.
- `codex exec resume` shows no `-C`, `-s`, `--add-dir` or profile flag: part 2 of arm C repeats the same `-c` entries and runs from the cell folder, and the probe must show the result. `-c` is described there as deprecated for legacy keys, so the probe also decides whether the profile entries still take effect.

Pricing rule of the tool: tokens x the private price table; a category the record does not split is priced at the dearest row of its side (input side, output side); a Sol record without per-request input sizes is priced on the row for the largest inputs; an attempt whose record is incomplete (section 3) is charged at least its full cap and stays unsettled.

Every session has a private cap, and the cap is its reservation: the reviews (arm C has one for each part), the probe sessions, the grading sessions and each repeat after a usage limit. Not every planned session is certain to have room under the ceiling. A probe is stopped on purpose, so its cap covers that stop: the point where it is stopped and two requests of a whole context window, or no probe starts; a probe has no exemption from the overrun allowance below.

Start rule: a session starts only when spend so far + its cap + the grading caps not yet used <= 120 USD. A grading session starts only when spend + its cap <= 120 USD. When a session ends, the class of its record (section 3) replaces the reservation: a usable record by its priced usage, a zero-calls record by nothing; an incomplete record keeps the reservation, as unsettled spend. A cell without room is INCOMPLETE (ceiling).

Overrun and unsettled spend. The approval is the ceiling, and one session may spend more than its reservation: the run has one overrun allowance. The tool keeps a run-wide state in the mailbox records and reads it before every start: each review, a resumed part 2, a repeat, a grading session and every later batch command of the owner. An active reservation is released only when the session's usage is settled (a usable record, priced, or a zero-calls record, both as section 3 defines them) or an upper bound is evidenced. A charge after a cap, or of an interrupted session, that cannot be bounded stays unsettled. The tool fails closed: no session starts when, with the used allowance and every unsettled charge counted, it could spend beyond the approval. The stub tests cover a repeat, a resumed part 2 and a later owner batch, each with an overrun and with an unsettled usage record. The budget fixtures also hold each class of section 3, an interrupted codex record without a token count event among them: it is unsettled, not zero calls.

What stays unenforceable:

- One request in flight when a cap is reached is paid in full. The size of one request is bounded only by the model's context window, which no file here states.
- Codex has no client cap; the tool's cap acts only between usage records and only while the tool runs.
- Whether the claude flag counts with the private price table, or acts at all under the owner's plan, is not in the help text: the tool reprices every session from its tokens, and the probe shows whether the flag acts.
- A record that does not split cached, cache-write or reasoning tokens is priced high, so the tool may stop a session early; it cannot make the real charge lower.

Not in the ceiling: builder, reviewer and orchestrator sessions of this run.

Brief section f, changed only as the owner's answers say (D-120 records these as revision 2 of the brief):

| Line of f | Change |
|---|---|
| Harmful | "or doubles false positives" becomes "or at least doubles false positives with at least 2 more"; added: fewer than 4 matched pairs is inconclusive, decided first |
| Budget | added: a worst case is reserved before every session; a client cap is used where one exists; one session may overrun |
| Arm sessions | added: session folders are disposable, under the cells root named by the owner; records are copied back to the mailbox; the owner runs restore, prepare, extraction, replay and grading |
| Grading | added: the grader reruns only in a throwaway copy under the arms' isolation rules, else cannot_check |
| Arms | added: claims are about whole review packages; E and F also change the client; rows with unread effort are marked unverified |
