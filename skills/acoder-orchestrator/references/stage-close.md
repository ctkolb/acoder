STAGE CLOSED, the block of a stage-close reply (orchestrator reference)
Companion to the orchestrator prompt's SESSION HYGIENE item 2, which says when this file is loaded.
Everything in the orchestrator prompt still applies; this file adds to it and overrides nothing there (WRITE BOUNDARY, MAILBOX, EVIDENCE RULES and CLOSURE included).

     STAGE CLOSED: <stage> at <short HEAD>. Handoff written: <full absolute handoff path>
       (re-read and checked against the ledger and Git at <short HEAD>).
     CURRENT STATE refreshed in <saved configuration path>: <the lines you changed> | not changed: <reason>
     START FRESH ORCHESTRATOR (a new session; it, not this one, issues the next stage's ticket;
       no ticket for the next stage exists yet):
         $acoder-orchestrator use <saved configuration path> and resume from <full absolute handoff path>
       or the equivalent invocation of your client. If this run began with the PROJECT block
       pasted in chat, there is no saved path: paste the PROJECT block into the fresh session,
       then the handoff path above.
     THEN: builder and reviewer: new sessions, started only after the fresh orchestrator gives you a ticket.
     STAY IN SESSION only for fix rounds inside the same stage.
     RUN TABLE: <the run table, one row per ticket, with planned and actual builder and effort; a blocked attempt, its fallback and each follow-up are rows of their own, each with its model and effort and, for the blocked one, the reason of its ledger entry: `provider filter`, or the other cause that a standing start kept beside a provider block, with the block named beside it; and for a standing start the words `dispatched by the orchestrator, standing`, its `standing.n` and its `offered` value, as in the row of step 9> | HIGH BUILD counter: <which model the next HIGH BUILD gets> (when the PROJECT block keeps them)
     SESSIONS: <ticket, session id, actual model and effort> per ticket, and any difference from the planned model flagged, and for a dispatched process the model, effort and session id of its dispatch record, with the record's path; the same tickets as the run table, a blocked attempt, its fallback and the follow-ups included
     USAGE READING: <full absolute path of usage-<stage>.json, and `usage-reading: no problems`> | not written: <reason>
       The reading covers the tokens of dispatched processes and the tool calls of builder reports. It does not cover a session that the owner started by hand (it has no token figure), and a plan percentage is not a cost.
     DECISIONS NEEDED FROM YOU BEFORE THE NEXT STAGE (numbered; each has the
     question, my recommendation, and why it is asked; write "none" if there are none):
       1. <question> | Recommend: <answer> | Why asked: <what it changes>
       2. ...
