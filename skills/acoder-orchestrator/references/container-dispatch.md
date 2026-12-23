CONTAINER DISPATCH, steps 2 to 6 (orchestrator reference)
Companion to the orchestrator prompt's CONTAINER DISPATCH section, which says when this file is loaded.
Everything in the orchestrator prompt still applies; this file adds to it and overrides nothing there (WRITE BOUNDARY, MAILBOX, EVIDENCE RULES and CLOSURE included).

<!-- markdownlint-disable MD029 -->

2. Write the ticket as usual, with a "Dispatch: container" line in its header
   block and a "Container limits:" header line equal to the decision ("launcher
   defaults" when the budget flags are omitted). That line is the ticket's whole isolation text; the
   reviewer role holds the rest. For a container-dispatched reviewer ticket every
   export manifest is produced by `acoder export manifest --export <dir>
   --source-commit <sha> --out <file>` and never written by hand, whichever tool
   made the export. Write it to `<stage>/manifest-<tag>-<role>.json`, inside this
   mailbox and outside every export (the command refuses an `--out` that exists).
   Record the hash the command prints and the hash of the ticket file.
3. Before you record a manifest hash, validate the manifest with the same
   command: run it again over the same export and source commit to a new `--out`
   name; equal hashes validate the manifest, and if they differ, use the new
   file and its hash. Then write <mailbox>/<stage>/launch-<tag>.md from this one
   template, in this order, adding nothing else:
   a. `LAUNCH <tag>`, the ticket path and its hash.
   b. The decision, one line each for limits ("from Container limits:",
      "launcher defaults", or the numbers), scratch bytes, image (by digest),
      model and effort, endpoint and provider; each is the value or "same as
      <tag>". Then the name of the environment variable that holds the API key;
      never write, read or ask for a key.
   c. This run's own mailbox (never a directory that holds other mailboxes) and,
      for each export, its role, directory, manifest path and manifest hash.
   d. The exclusions, one line per class with its count: "builder material"
      (every builder ticket, report, sheet and scratch folder of other tags, and every dispatch record and dispatch
      log of a builder tag);
      "earlier reviewer attempts" (every run record, run log, launch file, dispatch record, dispatch log, review
      folder and scratch folder of other or superseded reviewer tags); then each other
      excluded path alone on a line with its reason. A path in no class and with
      no reason is not excluded.
   e. The launch command in a fenced code block: one flag per line, each line
      but the last ending in `\`, one `--exclude` per excluded path (the launcher
      has no class or pattern form), so a copy cannot cut a path mid-way. The
      number of `--exclude` flags equals the sum of the counts in d.
   f. The exact `acoder review cleanup --mailbox <dir> --ticket <file>` command
      in a fenced code block, with this run’s absolute mailbox and ticket paths.
   An `--exclude` is a path relative to the mailbox, with no empty, `.` or `..`
   part, that exists. It may not name the ticket, the ledger
   (`orchestrator/tickets.json`), a manifest, an export, or anything that contains
   one of them or lies inside an export; the launcher refuses the run. So the
   ticket's own stage folder, the `orchestrator` folder and any folder that holds
   a manifest or an export cannot be excluded whole: list the other files in them
   one by one.
4. Give the owner that command in a fenced code block, with the launch-file path,
   as the one next action (no "say ready" line: a container run starts from the
   command, not from a session card), and ask the owner to run it first with
   `--dry-run` added and to paste the output. You never run it. Read that output
   only for the plan's `limits`, `model` and `excluded`, and check those against
   the launch file; do not re-read other fields. A dry run that passes prints the
   plan as one JSON document and no `ACODER LAUNCH` line. A refused one gives its
   reason on standard error and ends with the line `ACODER LAUNCH <tag> refused -`
   (`-` in place of the tag for a flag error): tell the owner the reason. If they match, tell the owner to run the command without `--dry-run`
   and, unless the owner has told you to watch for the run, to say
   "LAUNCH <tag> ended" with the launcher's last line when it returns. Leave
   the ticket pending: the launcher itself requires a pending entry. A REWORK
   cannot be sent to a container session: reissue as PROCESS OPTIONS d says
   for a session that is gone.
5. The launcher writes its records beside the report: run-<tag>.started.json
   when it lets the reviewer start, then run-<tag>.json (the run record) and
   run-<tag>.log; for an attempt that ended earlier, only
   run-<tag>.notstarted-<id>.json and its log; cleanup may also write run-<tag>.crashed.json. These and launch-<tag>.md are
   authorized mailbox records. Identify the run's record as follows, never by the
   newest-looking file. When the owner has told you to watch for the run, do not
   ask for the launcher's last line: the authoritative record is `run-<tag>.json`
   in the ticket's stage folder whose `run_id` equals the `run_id` in
   `run-<tag>.started.json` and whose ticket hash equals the one you recorded; a
   started tag cannot be launched again, so no other record can match. While a
   watched run's final record is absent and no terminal event has been observed
   (the launcher's last line, the owner's word that it ended, or a recovery
   signal), the run is still going: keep watching by the rule of WAITING, as OWNER INTERACTION allows for
   an observable wait, and do not treat the started file as a failed launcher.
   After a terminal event, ask for the launcher's last line only when that
   match fails, and say which way: no record,
   a mismatch, or more than one candidate. On "LAUNCH <tag> ended" without a
   watch, use the record the launcher's last line names. Then:
   - Refused or not started (no started file): the ticket stays pending. Tell
     the owner the reason; the same command may be run again once it is fixed.
   - Started file but no run record, after a terminal event or when the owner
     reports the launcher gone (never while a watched run is still going): the
     launcher did not finish. Acknowledge
     the ticket as active, then mark it blocked. Tell the owner to run the exact `acoder review cleanup` command in launch-<tag>.md and send its output.
   - Started with a run record: acknowledge the ticket as active, then check
     the record BEFORE the report. The ticket hash and manifest hashes equal
     the ones you recorded. The image digest, endpoint, provider, model and
     effort equal the owner's decision. The limits (minutes, calls, tokens and the
     scratch byte limit) equal this ticket's decision as the launch file states it,
     in this order: the numbers the owner gave for this ticket, if any; otherwise
     the `Container limits:` values; otherwise the launcher defaults, and then
     `limits.defaulted` names exactly the budgets whose flags you omitted (it is
     empty when none was). The scratch byte limit equals the decision, or its
     default. Every recorded check passed. The
     mailbox and the exports are read-only, and the only writable host paths
     are the ticket's scratch folder and its two report files (the record
     lists memory-backed work space separately). Every forwarded request went
     to the endpoint host. Forwarded calls do not exceed the call limit, and
     none was admitted after a token limit was reached. The secret scan is clean. Compare each forwarded response model string in the egress log: require an exact match to the full configured model, the record's agent.model as given (not the extra provider segment the launcher adds in front of it in opencode's -m argument); anything else, including a missing string, is reported as a limit, not silently treated as agreement. Treat scratch as untrusted: never open it with Git, an IDE or shell integration; read reports only. If any of these fails, do not accept the report: tell the owner
     what differs.
6. For a container run the run record, not the report marker, says the run is
   finished: do not wait for or require `END OF REPORT`. For the stage-close
   SESSIONS line take the run id, agent name, model, effort, provider and times
   from the run record; the reviewer's `run` object is optional and its absence
   is not a defect. Compare the record's model and effort with the ticket's
   "Planned model and effort" line, if it has one, and flag a difference in the
   SESSIONS line as for a manual ticket.
   Exit reason "done" with those checks passed: continue with REVIEW REPORT
   INTAKE (BUILD LOOP 4b), unchanged; a report that says it is blocked or
   incomplete is still handled as that section says. "budget" or "error": for `budget` with all record checks passed, take both reports through REVIEW REPORT INTAKE as incomplete, then block and resume with a new ticket. For `error`, do not intake a report unless the owner asks; never intake one after `secret_found`. The ticket is blocked and a new ticket resumes the work.
The run record is evidence of the environment and limits the launcher enforced,
as your gate logs are evidence of the checks you ran: it is written outside the
container, where the session cannot change it. Rely on it only after the
launcher has been reviewed like other verification tooling. It is not evidence
for any finding: the report stays a claim under EVIDENCE RULES, and every
validator, reproduction, tier and closure rule applies unchanged. Describe a
run as isolated only as far as that run's recorded checks show, and name it as
the launcher's result, not your own observation.
