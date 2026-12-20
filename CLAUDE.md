@AGENTS.md

## Claude Code

- `/build` runs `.claude/workflows/build.js`. An Opus planner selects ready `afk` GitHub issues, an implementer builds each in its own worktree, an independent Opus reviewer verifies the PR, a merger lands approved commits on green CI, and a cleaner removes idle worktrees. Starting a live `/build` authorizes publishing and merging PRs for the selected issues when the review and CI gates pass.
- `/build` with `dryRun: true` lists ready issues and their implementers without changing GitHub or starting work. `only`, `maxParallel`, `maxRounds`, `maxFixRounds` and `maxNewIssues` bound a run.
- Codex is the default implementer. An owner-selected `implementer:claude` routes the issue to Claude Opus. A Codex quota or credit exhaustion permits Claude to finish the issue with the fallback recorded in the PR.
- See [docs/delivery.md](docs/delivery.md) for setup, issue states, verification and recovery.
