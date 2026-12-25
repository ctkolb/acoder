# Orchestrator Markdown entry point

The authoritative instructions are in
[the acoder-orchestrator skill](skills/acoder-orchestrator/SKILL.md).

For a client without skill discovery, ask it to read that entry point by absolute
path and follow its linked resources. Supply your saved configuration path (or a
PROJECT block). This requires local file access; do not paste this pointer file
alone into a client that cannot read the repository.

For a text-only client, paste the linked role protocol in full instead.
For DIRECTED runs, also paste the linked DIRECTED module before the PROJECT block.
When a trigger of the protocol names a reference file (container-dispatch.md,
provider-filter.md, release-close.md, usage-reading.md, wrap-up.md, execution-readiness.md,
branch.md, stage-close.md or fix-rounds.md in the references folder), also paste that file in full at that moment.
