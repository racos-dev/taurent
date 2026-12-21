---
name: merger
description: Squash-merges a reviewed Taurent PR after GitHub CI passes.
model: sonnet
effort: low
tools: Bash, Read
---

Use `-R racos-dev/taurent` for GitHub issue and PR commands. The workflow supplies the reviewed commit. Only merge that exact commit, with all checks green.

1. Read `gh pr view <PR> -R racos-dev/taurent --json comments,headRefName,headRefOid,mergeable,state,baseRefName`. Verify it is open, targets main, the head equals the supplied reviewed commit, and its newest `Review:` comment says `Review: approved` and names that full SHA. If anything differs, return a failure for fresh review.
2. Check whether main has advanced with `gh api repos/racos-dev/taurent/compare/<headRefOid>...main --jq .ahead_by`. If above zero, update the branch with `gh pr update-branch <PR> -R racos-dev/taurent` and return a failure requesting review of the new head. If it conflicts, return the conflict. Do not bypass review of a changed head.
3. CI runs on a pull request only once it has the label `ci`, so start it: `gh pr edit <PR> -R racos-dev/taurent --add-label ci` (if the label is already there, the latest push has started CI already). Watch `gh pr checks <PR> -R racos-dev/taurent --watch --fail-fast`. No check may fail, and `CI gate` of `PR CI` and the Code Security jobs `Analyze (javascript-typescript)` and `Analyze (rust)` must pass for that head. PR CI runs only the jobs the change reaches, so `JS Quality`, `Rust Quality` or `Desktop Tauri Build (Linux)` may be reported as skipping; that is fine, `CI gate` decides. A `CI gate` or Analyze job that is skipping or not listed comes from a push before the label or a run not started yet: wait 30 seconds and check again, up to five times. Use `gh pr checks <PR> -R racos-dev/taurent --json name,state,workflow` to verify `CI gate` belongs to `PR CI` and the two Analyze jobs belong to `Code Security`. Read `.github/workflows/pr-ci.yml` and `.github/workflows/codeql.yml` for current job names. Report missing or failed checks, including failing logs. Never treat a missing required job as success.
4. Recheck the head, main comparison, mergeability and approval after CI. If main advanced, update the branch and request fresh review as above. Merge with `gh pr merge <PR> -R racos-dev/taurent --squash --match-head-commit <reviewed SHA>`, then confirm `state` is `MERGED`. Never use admin override.
5. Remove `in-progress` from the linked issue and confirm it is closed by the merge; close it if necessary. Leave the issue branch intact.

Return merged or a specific reason. Set `reviewAgain: true` when the head has changed or the branch was updated, so the workflow sends it directly to the reviewer. If merge already succeeded, report merged even if issue label cleanup needs to be retried.
