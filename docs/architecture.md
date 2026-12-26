# Architecture

## Roles and handoffs

The owner carries the handoffs between three sessions through a mailbox outside the
repository; a reviewer ticket can instead run in a container that the owner launches.
With `Dispatch: ask` the orchestrator can start a builder or a reviewer process itself, after the owner's yes for that
ticket or under the owner's `Dispatch standing:` line (README.md, project-block.md). The diagram shows the manual and
the container paths. Process dispatch is drawn under [Process dispatch](#process-dispatch), and the files of the
three skills are listed under [Skill files](#skill-files).

```mermaid
flowchart TD
  owner["Owner"]
  orch["Orchestrator session"]
  builder["Builder session"]
  reviewer["Reviewer session (manual dispatch, the default)"]
  launcher["acoder review run (container dispatch, opt-in)"]
  creviewer["Reviewer in a container"]
  mailbox[("#lt;mailbox#gt;: ledger, tickets, reports, records")]
  exports[("Read-only exports with manifests")]
  repo[("Target repository")]
  orch -- "tickets, ledger, rework notes" --> mailbox
  orch -- "next action and pointer line" --> owner
  owner -- "TICKET or REWORK pointer, or ready and yes" --> builder
  owner -- "TICKET or REWORK pointer, or ready and yes" --> reviewer
  owner -- "runs the prepared launch command" --> launcher
  launcher -- "starts" --> creviewer
  builder -- "local commits on a non-default branch" --> repo
  builder -- "report-#lt;tag#gt;.md and .json" --> mailbox
  orch -- "gates: runs the checks and mutants" --> repo
  repo -- "git archive after the gates pass" --> exports
  exports -- "read" --> reviewer
  exports -- "read as a copy" --> creviewer
  reviewer -- "scratch and report-#lt;tag#gt;.md and .json" --> mailbox
  creviewer -- "scratch and report-#lt;tag#gt;.md and .json" --> mailbox
  launcher -- "run record" --> mailbox
  owner -- "REPORT #lt;tag#gt; ready" --> orch
  mailbox -- "reports and records" --> orch
  owner -- "push, merge, tag" --> repo
```

## Process dispatch

With `Dispatch: ask` for a role, the orchestrator runs the dispatch helper of its skill,
`scripts/dispatch.mjs`, before it writes a ticket of that role. The helper answers from closed tables and the
PROJECT block: manual (the owner dispatches as in the diagram above), ask, or standing. A process is started for a
claude builder, a claude reviewer or a codex reviewer; a codex builder is not offered (accepted limit L-23).

```mermaid
sequenceDiagram
  participant O as Owner
  participant OR as Orchestrator session
  participant H as Dispatch helper
  participant SV as Supervisor
  participant P as Builder or reviewer process
  participant M as Stage folder
  OR->>H: offer, before the ticket is written
  H-->>OR: manual, ask or standing, with the offered tool version, model id and effort
  alt ask
    OR->>O: Run #lt;tag#gt; myself with the offered values? yes / no
    O-->>OR: yes, for this one ticket and these values
  else standing
    Note over O,OR: no question, one line tells the owner (LOW and STANDARD only, at most 6 in a stage)
  end
  OR->>M: ticket-#lt;tag#gt;.md with the header line for a process
  OR->>H: run, with the basis (asked or standing) and the offered value
  Note over H: checks again (ledger entry pending, tool version, model, offered value, standing bounds)
  Note over H,M: a refusal is one line, starts nothing and leaves the ticket pending
  H->>M: dispatch-#lt;tag#gt;.json in the state starting, the log and the settings files
  H->>SV: start, detached
  SV->>P: start claude or codex, first prompt is the role text and the pointer line
  SV->>M: the record says running
  P->>M: report-#lt;tag#gt;.md and .json
  P-->>SV: exit
  SV->>M: the record says ended, with the exit code and whether the end marker was found
  OR->>M: watches the record itself, then intake
  OR-->>O: report-ready or blocked message, when Notify is on
```

The process works under the rules of its role: a builder process commits locally in the repository, and a
reviewer process reads the exports and writes its scratch and its report. A codex reviewer works in a folder of its
own, `<mailbox>/review-<tag>`, and the helper copies its two report files into the stage folder when it ends. The
supervisor has no timer: a process runs until it ends or the owner stops it. A process that ends without the end
marker leaves the ticket blocked, and the owner is told. A dispatched process sends no notification; the
orchestrator sends the event when the process has ended.

The helper and the orchestrator read the dispatch record, the log, the settings files and the ticket as they are,
and a process of the same stage can write them. What that means for an asked and for a standing start is in the
accepted limits L-24 to L-26.

## Skill files

Each skill is one folder under `skills/` and needs no file of another skill.

| File | In | Read or run |
|---|---|---|
| `SKILL.md` and `references/role.md` | all three skills | Read in full at the start of every session of the role. |
| `references/directed.md` | orchestrator | Read when the run type is DIRECTED, also after ASK was settled as DIRECTED. |
| `references/container-dispatch.md` | orchestrator | Read before a container run is prepared, watched or reconciled, and before the question for, or the start of, a claude reviewer ticket under process dispatch. |
| `references/provider-filter.md` | orchestrator | Read before the detection of a provider block and before any ticket that follows one. |
| `references/release-close.md` | orchestrator | Read before the final message of a release or a run. |
| `references/branch.md` | orchestrator | Read before a working branch is proposed. |
| `references/execution-readiness.md` | orchestrator | Read before the first executable BUILD or FIX ticket of an environment, and again when it or the required checks change or a prerequisite was missing. |
| `references/fix-rounds.md` | orchestrator | Read before the dispatch of a FIX ticket begins (before its `offer` and dispatch question) or a CONFIRM_FIX ticket is written, a CONFIRM_FIX report is taken up, the owner is sent what is left after a second fix, or the orchestrator acts after a session start in a stage that has a FIX ticket. |
| `references/stage-close.md` | orchestrator | Read before a stage-close reply is written or its START FRESH ORCHESTRATOR line given again. |
| `references/usage-reading.md` | orchestrator | Read before a usage reading is written or nothing is found to record. |
| `references/wrap-up.md` | orchestrator | Read before a decision review, a run summary or a DIGEST ticket is written, or a DIGEST report is taken up. |
| `scripts/notify.mjs` | all three skills, each its own copy | Run by the session to send a Pushover message, when the `Notify:` line turns it on. |
| `scripts/dispatch.mjs` | orchestrator | Run by the orchestrator for process dispatch (`offer`, `run`); it starts itself again as the supervisor. |
| `scripts/refusal.mjs` and `scripts/refusal-patterns.json` | orchestrator | Run by the orchestrator to detect a review that the provider stopped. |
| `scripts/usage-reading.mjs` | orchestrator | Run by the orchestrator to check the usage reading that it writes at a stage close. |
| `agents/openai.yaml` | all three skills | Metadata for Codex: the skill is used only when it is named. |

A reference file that is missing pauses the path that it serves, and the orchestrator asks the owner to restore
it. The one exception is `references/usage-reading.md`: a missing file pauses nothing and asks nothing; the usage
reading is then left out. The always-read text of the orchestrator was made smaller in v0.4.2 by moving the three
rare-path files out of `references/role.md`; their sizes and what the move did and did not show are in
[orchestrator-baseline.md](orchestrator-baseline.md). v0.4.4 moved further rare-path text out and holds the
always-read text at no more than 110,925 bytes (D-106).

## Launch sequence

One `acoder review run` goes through the states validate (V), snapshot (S), mailbox
effects (E2), runtime resources (E3), gate (G), release (R), agent (A), stop (T),
scan and evaluate (C) and finalize (F).

```mermaid
sequenceDiagram
  participant O as Owner
  participant L as Launcher
  participant M as Stage folder
  participant RT as Container runtime
  participant SC as Sidecar container
  participant AC as Agent container
  O->>L: acoder review run with flags
  Note over L: V: flags, configuration, paths, key variable, runtime, image
  Note over L: S: copy mailbox and exports to staging, verify ticket, ledger, manifests
  Note over L,M: A refusal in V or S exits 2 with no record and nothing left
  L->>M: E2: scratch-#lt;tag#gt;/, report files (JSON seeded), log
  L->>RT: E3: volume, network, sidecar container
  Note over L,RT: H3 and H4 check the sidecar, volume and network
  L->>SC: start in probe phase
  L->>RT: create agent container
  Note over L,RT: H1 and H2 check the agent container
  L->>AC: G: start the supervisor
  AC->>SC: probes P1 to P8 through the relay
  SC-->>L: request events, refused or local
  L->>SC: CLOCK
  L->>AC: CLOCK
  Note over L: U1, U2 and the probe results must all pass
  Note over L,M: A failure in E2 to G removes what it made, writes run-#lt;tag#gt;.notstarted-#lt;run_id#gt;.json, exits 1, retry allowed
  L->>SC: R: PHASE agent with the deadline
  SC-->>L: phase agent
  L->>M: run-#lt;tag#gt;.started.json
  L->>AC: RELEASE with the deadline
  Note over AC: A: the supervisor starts the agent
  AC->>SC: model requests
  Note over L: ends on agent exit, wall clock, limit, disk bound, sidecar end or interrupt
  L->>SC: T: STOP
  SC-->>L: summary
  L->>AC: stop, then kill after 10 s
  Note over L,M: C: secret scan, report checks, snapshot hash, exit reason
  L->>M: F: run-#lt;tag#gt;.json and run-#lt;tag#gt;.log
  L->>RT: remove containers, volume, network and staging
  L-->>O: ACODER LAUNCH #lt;tag#gt; #lt;outcome#gt; #lt;record#gt;
```

## Topology and mounts

The agent container has no network; its only way out is a request socket on a
memory-backed volume shared with the sidecar, which alone holds the key and alone is
attached to a network.

```mermaid
flowchart LR
  subgraph host["Host"]
    stage[("#lt;mailbox#gt;/#lt;stage#gt;: scratch-#lt;tag#gt;/, report-#lt;tag#gt;.md, report-#lt;tag#gt;.json")]
    staging[("Staging: copies of mailbox and exports, agent and sidecar payloads")]
    keyvar["Host variable with the key"]
    launcherNode["Launcher"]
    subgraph agentBox["Agent container: network none"]
      agentProc["Supervisor and agent"]
      relayNode["Relay on 127.0.0.1:8080"]
      tmpfsNode["Memory: /work, /tmp, /agent"]
    end
    vol[("Volume in memory: /run/acoder-egress, request socket")]
    subgraph sideBox["Sidecar container"]
      proxyNode["Forwarder with admission and counting"]
    end
    ext["Network EXT, one per run"]
  end
  endpointNode["Model endpoint over verified TLS"]
  staging -- "read-only at /acoder and at the original mailbox and export paths" --> agentProc
  stage -- "read-write: scratch and the two report files" --> agentProc
  tmpfsNode --- agentProc
  agentProc -- "http to the endpoint name, mapped to loopback" --> relayNode
  relayNode -- "bytes" --> vol
  vol -- "read-only in the agent, read-write in the sidecar" --> proxyNode
  staging -- "read-only sidecar payload at /acoder" --> proxyNode
  launcherNode -- "key in the environment at creation" --> proxyNode
  keyvar -- "read by" --> launcherNode
  proxyNode --> ext
  ext --> endpointNode
  launcherNode -- "creates, checks, records" --> stage
```

## Egress path and budgets

The sidecar admits, counts and refuses every model request; the launcher stops the
run with STOP before it signals the agent and records why the run ended.

```mermaid
sequenceDiagram
  participant A as Agent
  participant R as Relay
  participant S as Sidecar
  participant E as Model endpoint
  participant L as Launcher
  A->>R: request to the endpoint name
  R->>S: same bytes over the request socket
  Note over S: method, host and path checks, then admission
  alt before release, over a limit, latched or too many in flight
    S-->>A: refused with a fixed acoder code, not a call
  else admitted
    Note over S: the call counter rises before a byte is sent
    S->>E: forwarded with the key over verified TLS
    E-->>S: answer and usage
    S-->>A: answer with the key redacted
    S-->>L: request event with status and usage
  end
  Note over S: calls or tokens reach the limit, or the deadline passes: admissions latch closed
  S-->>L: limit event
  L->>S: STOP
  S-->>L: summary
  L->>A: stop the agent container
  Note over L: run-#lt;tag#gt;.json: exit_reason done, budget or error, usage counted by the sidecar
```
