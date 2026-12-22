# Agent delivery

Taurent follows the issue-driven Claude Code workflow used by Inventory Platform. GitHub Issues hold scope and dependencies. The repository's [agent guide](../AGENTS.md) defines architecture and verification.

## Setup

Install Claude Code, its Codex companion plugin, Git, an authenticated `gh`, `jq`, Node 24+, pnpm 11+ and the Rust/Tauri prerequisites in [CONTRIBUTING.md](../CONTRIBUTING.md). The project Claude settings enable Ponytail and the Codex plugin. Install Playwright Chromium with `pnpm --filter taurent exec playwright install chromium`.

Initialize the workflow labels in `racos-dev/taurent` once with `bash scripts/setup-workflow-labels.sh`. Existing labels are preserved. The owner marks accepted issues `afk` or `hitl` and sets native GitHub blocked-by dependencies. An unlabelled community report stays available for triage.

## Issue states

| Label | Meaning |
| --- | --- |
| `afk` | Approved for autonomous implementation |
| `hitl` | Requires owner action, a decision, real device access, credentials or release work |
| `in-progress` | Claimed by an implementer |
| `stuck` | Waiting on a decision described on the issue |
| `proposed` | Suggested work awaiting acceptance |
| `epic` | Parent tracking issue |
| `implementer:codex` / `implementer:claude` | Owner-selected implementation harness or the route recorded when work starts |

Use the implementation issue template for a bounded outcome with acceptance criteria and native blockers. An issue becomes ready when it carries `afk`, none of the excluding labels above, and all its blockers are closed.

## Run the workflow

Open Claude Code in Taurent with the workflow files committed on the base used by isolated worktrees. Run `/build` with the desired arguments:

| Arguments | Behavior |
| --- | --- |
| `{"dryRun":true}` | Read-only list of ready issues and unblocked owner work |
| `{"only":[112],"dryRun":true}` | Plan a particular issue if ready |
| `{"only":[112],"maxParallel":1}` | Build a particular approved issue |
| `{}` | Build ready issues in batches of three, up to ten rounds |

Optional `maxFixRounds` (default 3) limits build/review cycles (reviews after a branch update have their own limit of three) and `maxNewIssues` (default 3) limits proposed prerequisite issues. Run one live workflow at a time in this repository. A live run authorizes issue comments and labels, publishing issue PRs, and squash-merging reviewed commits when CI passes.

1. An Opus planner selects ready issues without overlapping scope. The default route is Codex for frontend and native work, with Claude Opus available through `implementer:claude`.
2. Implementers use isolated worktrees and existing Taurent checks. On the Codex route, Sonnet drives the companion, verifies the changes and publishes the PR. Quota exhaustion allows a documented Claude fallback.
3. An Opus reviewer checks each criterion and the actual commit, runs the relevant checks and records its review on the PR. Findings return to the implementer.
4. Merges are serialized. The merger checks the review SHA, adds the `ci` label, and requires `CI gate` and both Code Security jobs to pass. PR CI runs only the jobs a change reaches (`.github/test-sections.txt`); `main` runs everything nightly and on demand. The merge uses a SHA precondition. When main has moved, the merger leaves the branch alone unless main changed a file the PR also changes; then it updates the branch and the reviewer checks the overlap. A conflict goes back to the implementer. CI tests the PR merged with main as of the start of the run, so a break between unrelated files that lands during CI shows up in the nightly run on `main`.
5. The planner resolves missing prerequisites or owner decisions and records them on the issue. The cleaner removes clean, unlocked Claude worktrees while preserving branches.

## Recovery

If a run is interrupted, inspect the issue, worktree and PR before removing `in-progress`. Remove the label when no agent is working on the issue and it is ready to resume. The next run continues the existing issue PR. Keep `stuck` until the documented decision is resolved. Never remove an active agent's worktree. The owner can run `.claude/hooks/clean-worktrees.sh` for idle clean worktrees.

Local checks are defined in [AGENTS.md](../AGENTS.md). CI remains the final PR gate. Mock renderer E2E does not establish real qBittorrent connectivity or device compatibility. Use real-device `hitl` issues when acceptance requires those environments.
