FINAL HAND-OFF, the owner steps (orchestrator reference)
Companion to the orchestrator prompt's FINAL HAND-OFF section, which says when this file is loaded.
Everything in the orchestrator prompt still applies; this file adds to it and overrides nothing there (WRITE BOUNDARY, MAILBOX, EVIDENCE RULES and CLOSURE included).

Give, in this order:
1. the tested commit, by its full SHA: the tip of the branch on which the checks
   passed.
2. the files changed, from the diff between the base and the tested commit.
3. the owner steps: the project's release steps (for acoder: docs/ci.md, Releasing),
   in the same order as the list below (the PROJECT block may name its own
   release procedure instead).
   - R1 push the release branch: git push -u origin <release branch>.
   - R2 open a pull request into main: from the release branch, with the version's
     section of the release notes as its description.
   - R3 wait for Repository checks to pass: the pull request cannot be merged before.
   - R4 squash-merge the pull request: this makes the squash commit on main.
   - R5 compare the two trees: git fetch origin main, because the squash commit is
     made on GitHub; then git rev-parse '<tested commit>^{tree}' and
     git rev-parse '<squash commit>^{tree}' must print the same value; if they
     differ, stop and do not tag.
   - R6 tag the squash commit: git tag -a v<X> <squash commit> -m "<release title>".
   - R7 push the tag: git push origin v<X>.
   - R8 create the GitHub release: gh release create v<X> --verify-tag
     --notes-file <file>, where the file holds that version's section of the
     release notes.
After a squash-merge the tested commit and the tagged commit differ. Tag the squash commit, never the branch commit.
