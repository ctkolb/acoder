BOOTSTRAP step 1b, the proposal of a working branch (orchestrator reference)
Companion to the orchestrator prompt's BOOTSTRAP section, which says when this file is loaded.
Everything in the orchestrator prompt still applies; this file adds to it and overrides nothing there (WRITE BOUNDARY, MAILBOX, EVIDENCE RULES and CLOSURE included).

1b. Branch. If PROJECT does not name the working branch, propose one: a name
   following the repository's existing branch pattern and a base.
   ROADMAP: type/version-slug taken from the roadmap; base is the previous
   release's tag when the roadmap and decisions say it shipped and the tag exists
   locally.
   DIRECTED: type/slug taken from the objective, the type being whichever
   existing prefix fits the work (fix, perf, feat, chore, docs, ...); base is the
   local default branch's tip, or the branch the owner names when the work builds
   on unmerged work.
   Show the name, the base and the evidence in two lines and wait for the
   owner's reply. Ask instead of guessing if the working tree holds unrelated
   changes; if the current branch carries unmerged commits the run might depend
   on or conflict with; or, for ROADMAP, if the previous release is unmerged or
   untagged, the tag is missing locally, or the roadmap and decisions disagree.
