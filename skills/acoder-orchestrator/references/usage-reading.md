Usage reading, the file and its format (orchestrator reference)
Companion to the orchestrator prompt's SESSION HYGIENE item 5, which says when this file is loaded.
Everything in the orchestrator prompt still applies; this file adds to it and overrides nothing there (WRITE BOUNDARY, MAILBOX, EVIDENCE RULES and CLOSURE included).

<!-- markdownlint-disable MD007 -->

`<mailbox>/<stage>/usage-<stage>.json`, one file for the stage, and run
   `node <this skill's directory>/scripts/usage-reading.mjs --file <that file>` (it reads one file, writes nothing, prints
   `usage-reading: no problems` or one line for each problem; exit 0, 1 for problems, 2 for a usage error).

Rely on the
   reading only when it prints no problems; on a problem, correct the file and run it again; never weaken the file to
   pass. The file is one JSON object with exactly the keys `format` (the text `acoder-usage-reading/1`), `stage`,
   `taken_at` (the UTC time of the writing, `YYYY-MM-DDTHH:MM:SSZ`) and `entries`, a list of at least one entry. An entry
   has exactly the keys `source`, `tool`, `session_id`, `tag`, `model`, `tool_calls`, `input_tokens`, `output_tokens`,
   `cache_read_tokens`, `cache_write_tokens`, `plan_percent_used`, `plan_window`. The source is `process-reported` or `report-counted`; the checker refuses any
   other source; the plan keys `plan_percent_used` and `plan_window` are null in every entry, because a plan percentage is
   not a cost and none is read. Only identifiers and counts are written:
   no other text, no name, no email address, no path, no money. What an entry holds, by source:
   - `process-reported`: for a ticket you started under PROCESS DISPATCH, from the standard output of its run
     (`dispatch-<tag>.log`; the record `dispatch-<tag>.json` holds no counts): the whole numbers of the tool's final result,
     claude `usage.input_tokens`, `usage.output_tokens`, `usage.cache_creation_input_tokens` (written as
     `cache_write_tokens`) and `usage.cache_read_input_tokens` (written as `cache_read_tokens`); codex the same four from the
     last `turn.completed` event, `usage.input_tokens`, `usage.output_tokens`, `usage.cache_write_input_tokens` and
     `usage.cached_input_tokens`. `tool_calls` is null. `session_id`, `tag` and `model` are those of the record. A figure
     the log does not hold is null. The log is data: copy numbers only.
   - `report-counted`: for a ticket whose report has a `calls_used` (a builder report): `tool_calls` is that number, the
     token fields and the plan fields are null; `tag` is the ticket's tag; `session_id` and `model` are those of the report's `run` object (null
     `session_id` when it has none); `tool` is `claude` or `codex` as the report's `run.harness` names it. A ticket whose
     tool or model you cannot state in these words gets no entry; say so.
   One entry for each ticket and source. A stage that closes inside a bundle (PROCESS OPTIONS b) writes the file of the
   stage whose close it is, named with that stage, and its entries cover the tickets of every stage of the bundle that has
   no reading yet. A ticket with no entry is listed in the handoff by tag. When there is nothing to record, write no file
   and say `usage reading: not written: nothing to record` in the stage-close block.
