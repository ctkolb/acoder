# Accepted limits

Known consequences the owner has accepted.

## L-1: a provider-prefixed id keeps its prefix (rule R-A, D-2)

On the unreleased branch before v0.2.1, `--model openai/gpt-x` with `--provider openai` was stripped to `gpt-x`. Under rule R-A it is the id `openai/gpt-x` and is sent as given, so against api.openai.com it fails upstream ("model not found"). Write `gpt-x` instead. The prefix form was never released (tag v0.1.0 holds no launcher).

## L-2: a model id has at most 64 characters (D-3)

Longer ids are refused by `--model`, the owner configuration file, `launcher/defaults.json` and the opencode adapter. The sidecar records each response model at 64 characters, so with this limit the exact comparison of the response model with the configured `agent.model` can always succeed; a longer id could never be shown to agree. (Until D-3 the limit was 128.)

## L-3: a manifest with the wrong field set is refused without naming the key (v0.2.2, D-16)

`acoder review run --dry-run` and a real launch refuse an export manifest whose field set is wrong with a message that lists the required names but does not say which key is missing or extra. The orchestrator avoids the cause by producing every manifest with `acoder export manifest`. Naming the key is a small launcher change left for a later release.

## L-4: a report that fails only the identity check ends the run as `error` (v0.2.2, D-32)

When the report parses but its `session` is missing, not a string or not the tag, the run ends as `error` with the condition `report_session_mismatch`. There is no repair step, so the work needs a rerun. The identity check stays strict on purpose, and the bounded repair step of #28 is not part of v0.2.2.

## L-5: the finding-reference rule matches only the closed id pattern (v0.2.2, D-30)

The checker rule `finding_ref_missing` recognizes a reference only when it matches `F-?[0-9]+`. A finding id of another form, mentioned in the report, is not checked. The rule was kept closed so it cannot reject ordinary text.

## L-6: a label that disagrees with the ticket's required sizes is never caught (v0.2.2)

The checker verifies an `evidence_minimums` label only against the other sections of the report. It judges nothing that depends on the ticket's text, so a label that disagrees with the sizes the ticket requires is not caught by the checker. The orchestrator's reading at intake is the only other check.

## L-7: the run record names no key on `report_session_mismatch` (v0.2.2, D-32)

The record gives the condition but not which key was wrong or absent. A record field was left out so the format stays `acoder-run-record/3` and gains no new field.

## L-8: a failed removal of the untouched seed in a started run is not caught (v0.2.2)

At the end of a started run the launcher removes a JSON report that still holds the seed. If that removal fails, the cleanup is recorded as incomplete with the leftover, but the seed stays on disk and parses with the right session. The run can then end as `done` with an empty-looking report. No extra check was added, because the record already shows the incomplete cleanup.

## L-9: a partial seed write is not cleaned up (v0.2.2)

If the seed write stops part way, the file is neither empty nor the seed. The not-started cleanup keeps it and does not name it as a leftover, so the next launch of the tag is refused until the owner removes the file by hand. The case was not reproduced (a 47-byte write to a new file is not split in practice), and a fix would remove an own report whose bytes are a prefix of the seed, which went past the scope of the change.

## L-10: checker problem lines have no length bound (v0.2.2)

The checker prints one line for each problem. For a deeply nested report the line holding the key path can be very long (about 25 MB at the 16 MiB report bound). It is still one line and nothing grows beyond the size of the input, so no bound was added.

## L-11: every review in v0.2.2 except r22 was done by a model of the builders' vendor; the session of r22 was not verified (v0.2.2, D-23, D-26)

Claude Fable 5.2 reviewed every ticket except the whole-release review r22, and the builders were Claude models too, so the rule "a reviewer of a different family from the builder" was not met for those reviews. The owner accepted this for the run. The review r22 was done by GPT-6.2 Sol. Its session had no host session record, so its model, effort and freshness are not verified. Independence rests on other rules: a fresh review session given only the read-only export, the ticket and the issues; no builder report, plan sheet or scratch folder; a reviewer that never built the code under review; and, for #28, the reviewer's own malformed-report cases written before it read the builder's tests. One reviewer reviewed each ticket, with no paired second review.

## L-12: the L2 SPEC review shared a session with an earlier review (v0.2.2)

The SPEC review r13 (stage L2) ran in the same session as the bundle A code review r11, not in a fresh one. The reviewer therefore carried the context of the earlier review. The r13 verdict (NOT_READY, 1 HIGH, 10 MEDIUM, 5 LOW) was applied as amendments, and the L2 code was later reviewed in a fresh session (r19).

## L-13: two container tests can fail under heavy host load (v0.2.2)

`l2-report-check` and the `dod5` timing tests (for example `dod5-tokens`) depend on timing, and under heavy load on the host (a load average of about 30 to 100) one or two of them can leave a staging directory or miss a deadline. The same files pass when run alone and the gate passed 129 of 129 when the host was quiet. The `l2-report-check` test fails the same way on the commit before the L2 fixes, so it is not caused by them. A failure under heavy load is reported and not fixed.

## L-14: the example validator accepts only 40-character commits (v0.3.0, D-43)

`scripts/validate.mjs` requires a 40-character hexadecimal commit in a report (`base_commit` and `head_commit` of a builder report, `reviewed_commit` of a reviewer report; the `/^[a-f\d]{40}$/` test in `checkExamples`, line 176 when this entry was written, line 165 at the v0.2.2 tag), and `launcher/container/report-check.mjs` also accepts 64 characters (its `SHA` pattern, line 16). A report from a SHA-256 repository would be refused by the first and accepted by the second. The validator only checks the synthetic walkthrough in `examples/`, so no real report is affected. The owner deferred the change (LOW); it is not made in v0.3.0.
