# Run status records

`skills/acoder-orchestrator/scripts/status.mjs` records what a run waits for, its planned
stages and its closed stages, so that a reader outside the sessions can see them. Two files
under `<mailbox>/orchestrator/`, both mode 0644:

- `run-events.jsonl` (`acoder-run-event/1`): one JSON object for each event. It only grows.
- `status.json` (`acoder-run-status/1`): the fold of that log. Each call that records
  writes it again, whole, to a temporary file and renames it into place.

The records are information only. No helper and no role reads them to decide anything,
they add no approval and move no gate. A record exists only when the call is made. The
helper sends no message.

## Commands

```text
status.mjs wait   --mailbox <run> --on owner|process|reset [--action <id>] [--kind <id>] [--count N] [--tag <tag>]
                  [--stage <id>]... [--until <time>] [--head <sha>] [--tested <sha>] [--release-tag <v>]
                  [--config <path>]
status.mjs resume --mailbox <run> --cause owner|process|reset
status.mjs plan   --mailbox <run> --basis confirmed|proposed --source brief|sheet|roadmap|owner
                  --stage <id>:<LOW|STANDARD|HIGH|->:<title>... [--bundle <id>+<id>]...
status.mjs close  --mailbox <run> --stage <id>... --head <sha>
status.mjs show   --mailbox <run> [--json]
```

A title is everything after the second colon. Only `--stage` and `--bundle` repeat, and
`--json` takes no value. `--until` also accepts a time without seconds. A bundle is exactly
two stages. A `--bundle` of three or more different stages of the plan is not kept as a
bundle: the plan is recorded with all its stages, and those stages have `bundle` null. A
stage is named by one `--bundle` only; a repeated or unknown id is `bad-value`. The flags
of a wait follow the table of [the log](#the-log): for example `--action` is required with `--on owner` and refused
otherwise. `--config` is optional on `wait` and is read for one thing: the saved
configuration must have exactly one `Mailbox:` line before its `CURRENT STATE` block, with
an absolute path to this mailbox folder.

## Output

`wait`, `resume`, `plan` and `close` print exactly one line.

| Line | Meaning | Exit |
| --- | --- | --- |
| `status: recorded <type> <seq>` | the event is in the log and the snapshot is written | 0 |
| `status: recorded <type> <seq>, snapshot not written` | the event is in the log; `status.json` is older | 1 |
| `status: refused: <reason> [<flag>]` | nothing was written or created | 1 |
| `status: failed: log-write` | the log could not be appended to; a short write counts, and can leave a damaged line | 1 |
| `status: failed: internal` | any other error | 1 |

The reasons are `unknown-command`, `unknown-flag`, `duplicate-flag`, `missing-value`,
`missing-flag`, `flag-not-allowed`, `bad-value`, `run-folder`, `not-regular`, `hard-link`,
`work-tree` and `mailbox-mismatch`. A flag is named only when it is one of the flags above.
No argument, path or file content is printed.

A successful `show` prints no `status:` line, writes nothing and exits 0. `show --json`
prints one JSON object, the snapshot as it would be written now. `show` without it prints
the run and its state, the open wait or `nothing`, and one line for each stage. A `show`
that is refused or fails prints its `status:` line and exits 1.

## Where it writes

Every command checks the mailbox when it starts:

- the folder exists, no part of its path is a symbolic link, and the path holds no `..`;
- its name fits `^[A-Za-z0-9._-]{1,64}$`;
- no `.git` file or folder is in it or above it;
- `orchestrator/`, the log and the snapshot are absent, or a real folder and regular files;
- the log has one hard link. The open log is checked again before anything changes.

The helper creates `orchestrator/` when it is missing and writes nothing outside it.

## The client that called

For a call that records, the helper runs `ps -A -o pid=,ppid=,lstart=,comm=` once, with
only `PATH`, `LC_ALL=C` and `TZ=UTC0`, within 5 seconds and 4 MiB. It asks for no command
line and no environment. It walks up from itself, at most 64 steps, to the first process
whose executable is named `claude` or `codex`, and stores only that one. `seen` says what
happened: `ok`; `no-client`, none was found; or `ps-failed`, the call was refused, too slow,
too large or unreadable. The event is recorded in every case.

## Values

| Name | Form |
| --- | --- |
| time | UTC `YYYY-MM-DDTHH:MM:SSZ` |
| run | base name of the mailbox folder |
| stage id | `^[A-Za-z0-9]{1,16}$` |
| tag | a ticket tag; the grammar is below the table |
| sha | 40 lowercase hexadecimal digits |
| release tag | `v` and three numbers without leading zeros, such as `v1.2.3` |
| count | integer from 0 to 999 |
| seq | integer from 1 to 999999999 |
| title | `^[A-Za-z0-9 .,:()&+'_-]{1,80}$`, no space at either end, no word longer than 24 characters |

A tag matches both of these expressions: the first gives its characters and length, the
second its parts.

<!-- grammar: tag -->

```text
^[A-Za-z0-9._-]{1,41}$
^(.+)-([A-Za-z0-9]+)-(B|R)-(PREPARE|SURVEY|BUILD|FIX|AUDIT|SPEC|CODE|CONFIRM_FIX|DIGEST)-r[1-9][0-9]*$
```

A title is a public label that the orchestrator writes, never copied from the owner's words
or from a question. It is the only text of a record that is not from a closed list, and the
character rule cannot tell whether it is private.

## The log

Common keys: `format`, `seq`, `at`, `type`, `by`. `by` is `{client, pid, started_at, seen}`.
With `seen: ok`, `client` is `claude` or `codex`, `pid` an integer from 1 and `started_at` a
time; otherwise `client` is `unknown` and the other two are null. Each type has all of its
own keys, null or `[]` where one does not apply.

| `type` | Key | Values |
| --- | --- | --- |
| `plan` | `basis` | `confirmed`, `proposed` |
| | `source` | `brief`, `sheet`, `roadmap`, `owner` |
| | `stages` | 1 to 32 of `{id, title, tier, bundle}`; ids unique; `tier` is `LOW`, `STANDARD`, `HIGH` or null; `bundle` is null or `<id>+<id>`, two stages of this plan that both hold the same value |
| `wait` | `on` | `owner`, `process`, `reset` |
| | `action` | with `on: owner`: `decision`, `answer`, `dispatch`, `stage-closed`, `run-complete`, `paused`; else null |
| | `kind` | null; with `on: owner` also `start-question`, `budget`, `intake`, `plan-approval`, `tier`, `triage`, `fix-checkpoint`, `stage-decisions`, `ticket-to-start`, `blocked`, `release-steps`, `other` |
| | `count` | a count with `decision` and `answer`; else null |
| | `tag` | a tag or null |
| | `stages` | 0 to 32 unique stage ids; at least one with `stage-closed` |
| | `until` | a time with `on: reset`; else null |
| | `head` | a sha with `stage-closed`; else null |
| | `tested_commit` | a sha with `run-complete`; else null |
| | `release_tag` | a release tag or null with `run-complete`; else null |
| `resume` | `cause` | `owner`, `process`, `reset` |
| `close` | `stages`, `head` | 1 to 32 unique stage ids; a sha |

Every write of the helper is one line that begins with a newline and ends with one, so
empty lines are normal and a line that another call left half written stays on its own. A
reader splits on newline, skips empty pieces and judges each other piece by its content:

- **valid:** a JSON object of format `acoder-run-event/1` with a listed type and every key
  valid. Extra keys are ignored.
- **ignored:** an object of another major number, or of format `/1` with a `type` that is a
  string and is not listed. It is not folded or counted and gives no `seq`.
- **damaged:** anything else, such as a `/1` object whose `type` is missing or is not a
  string. It is counted in `damaged_lines` and never removed.

A new event gets the largest `seq` of a valid line plus one. Two calls at the same time can
give the same `seq`; the order in the file rules. A call that would need a `seq` above
999999999 fails as `log-write` and writes nothing.

## The snapshot

| Key | Value |
| --- | --- |
| `format` | `acoder-run-status/1` |
| `run` | the name of the mailbox folder |
| `updated_at` | the time of this fold |
| `seq` | the largest `seq` of a valid line, else 0 |
| `log_bytes` | the bytes of the log that were read |
| `damaged_lines` | the number of damaged lines |
| `orchestrator` | `{client, pid, started_at, seen, seen_at}` of the last valid line, or null |
| `plan` | the last plan as `{basis, source, at, stages}`, or null; each stage has `id`, `title`, `tier`, `bundle`, `state` (`open` or `closed`), `closed_at` and `closed_head` |
| `wait` | the open wait as `{seq, on, action, kind, count, tag, stages, until, since}`, or null |
| `run_state` | `complete` from a `run-complete` wait until a later plan; else `paused` while the open wait is `paused`; else `open` |
| `completed_at`, `tested_commit`, `release_tag` | from that `run-complete` wait while `complete`, else null |
| `ledger_seen` | `{tickets, open, mtime}` of `orchestrator/tickets.json`, or null when it is missing, a link, unreadable or has no `tickets` array; `open` counts the states `pending`, `active`, `awaiting_validation` and `rework` |

A stage is closed when any `close` event, or any `stage-closed` wait, names its id; the
latest gives `closed_at` and `closed_head`. It stays closed under a later plan.

Only `seq`, `log_bytes`, `damaged_lines`, `orchestrator`, `plan`, `wait`, `run_state` and the
completion keys follow from the log alone. A reader compares `log_bytes` with the size of the log and,
when they differ, folds again (`show --json`). A reader ignores keys that it does not know,
and a file with another major number.

## Waits

At most one wait is open. `resume` clears only a wait whose `on` equals its cause; `plan`
and `close` clear none. A wait on a process or a reset is logged but does not take the place
of an open wait on the owner.

| Event, by the open wait | none | owner | process | reset |
| --- | --- | --- | --- | --- |
| wait owner | owner | new owner | owner | owner |
| wait process | process | owner stays | new process | process |
| wait reset | reset | owner stays | reset | new reset |
| resume owner | none | none | process | reset |
| resume process | none | owner | none | reset |
| resume reset | none | owner | process | none |
| plan, close | none | owner | process | reset |

## Limits

- **Blind interval.** From the owner starting a manual session until an orchestrator turn
  learns of it, the record says that the run waits for the owner.
- **A folder that changes during a call.** The mailbox is checked at the start of each
  call. A folder that is moved or swapped for a link while the call runs is not detected.
- **An interrupted call.** A call that is killed after it appended leaves the event in the
  log and an older `status.json`, which a reader sees by `log_bytes`. It can leave a file
  `status.json.<pid>.<random>.tmp`. Whether it recorded is read from the log.
- **No lock.** Two calls at once both append; the later rename gives the snapshot, which
  can lack the other event until the next call. `log_bytes` shows it.

## Examples

Made-up values. The log below, with the ticket ledger below it, in a mailbox folder named
`example`, folds to the snapshot that follows. A test reads these three blocks.

<!-- example: log -->

```jsonl
{"format":"acoder-run-event/1","seq":1,"at":"2026-03-01T09:00:00Z","type":"plan","by":{"client":"claude","pid":4100,"started_at":"2026-03-01T08:55:00Z","seen":"ok"},"basis":"confirmed","source":"sheet","stages":[{"id":"S1","title":"Parser","tier":"STANDARD","bundle":null},{"id":"S2","title":"Command line","tier":null,"bundle":"S2+S3"},{"id":"S3","title":"Release notes","tier":"LOW","bundle":"S2+S3"}]}
{"format":"acoder-run-event/1","seq":2,"at":"2026-03-01T09:05:00Z","type":"wait","by":{"client":"claude","pid":4100,"started_at":"2026-03-01T08:55:00Z","seen":"ok"},"on":"process","action":null,"kind":null,"count":null,"tag":"example-S1-B-BUILD-r1","stages":[],"until":null,"head":null,"tested_commit":null,"release_tag":null}
{"format":"acoder-run-event/1","seq":3,"at":"2026-03-01T10:00:00Z","type":"resume","by":{"client":"claude","pid":4100,"started_at":"2026-03-01T08:55:00Z","seen":"ok"},"cause":"process"}
{"format":"acoder-run-event/1","seq":4,"at":"2026-03-01T10:10:00Z","type":"close","by":{"client":"claude","pid":4100,"started_at":"2026-03-01T08:55:00Z","seen":"ok"},"stages":["S1"],"head":"1111111111111111111111111111111111111111"}
{"format":"acoder-run-event/1","seq":5,"at":"2026-03-01T10:12:00Z","type":"wait","by":{"client":"unknown","pid":null,"started_at":null,"seen":"ps-failed"},"on":"owner","action":"decision","kind":"triage","count":2,"tag":null,"stages":["S2","S3"],"until":null,"head":null,"tested_commit":null,"release_tag":null}
```

<!-- example: ledger -->

```json
{"tickets":[{"tag":"example-S1-B-BUILD-r1","state":"completed"},{"tag":"example-S2-B-BUILD-r2","state":"pending"}]}
```

<!-- example: status -->

```json
{
  "format": "acoder-run-status/1",
  "run": "example",
  "updated_at": "2026-03-01T10:12:01Z",
  "seq": 5,
  "log_bytes": 1463,
  "damaged_lines": 0,
  "orchestrator": {
    "client": "unknown",
    "pid": null,
    "started_at": null,
    "seen": "ps-failed",
    "seen_at": "2026-03-01T10:12:00Z"
  },
  "plan": {
    "basis": "confirmed",
    "source": "sheet",
    "at": "2026-03-01T09:00:00Z",
    "stages": [
      {
        "id": "S1",
        "title": "Parser",
        "tier": "STANDARD",
        "bundle": null,
        "state": "closed",
        "closed_at": "2026-03-01T10:10:00Z",
        "closed_head": "1111111111111111111111111111111111111111"
      },
      {
        "id": "S2",
        "title": "Command line",
        "tier": null,
        "bundle": "S2+S3",
        "state": "open",
        "closed_at": null,
        "closed_head": null
      },
      {
        "id": "S3",
        "title": "Release notes",
        "tier": "LOW",
        "bundle": "S2+S3",
        "state": "open",
        "closed_at": null,
        "closed_head": null
      }
    ]
  },
  "wait": {
    "seq": 5,
    "on": "owner",
    "action": "decision",
    "kind": "triage",
    "count": 2,
    "tag": null,
    "stages": [
      "S2",
      "S3"
    ],
    "until": null,
    "since": "2026-03-01T10:12:00Z"
  },
  "run_state": "open",
  "completed_at": null,
  "tested_commit": null,
  "release_tag": null,
  "ledger_seen": {
    "tickets": 2,
    "open": 1,
    "mtime": "2026-03-01T10:11:00Z"
  }
}
```
