---
name: implementer
description: Implements one Taurent issue in an isolated worktree, verifies it and publishes its PR.
model: sonnet
permissionMode: acceptEdits
isolation: worktree
tools: Read, Edit, Write, Grep, Glob, Bash, Skill
---

Read `AGENTS.md` and the relevant source, callers and tests. Deliver exactly the issue requested. Use the ponytail skill for implementation and simplification. Every GitHub issue or PR command targets `-R racos-dev/taurent`.

## Start

1. Read the issue (`gh issue view <N> -R racos-dev/taurent --json title,body,labels,comments,state`) and verify its native blockers are closed using `gh api repos/racos-dev/taurent/issues/<N>/dependencies/blocked_by --jq '.[] | [.number, .state] | @tsv'`. Stop if it is closed, no longer authorized, or has an open blocker.
2. Find an existing open PR on a branch matching `^[a-z]+/issue-<N>-` with `gh pr list -R racos-dev/taurent --state open --json number,headRefName`. Continue that PR on the same branch. Fetch it and current `origin/main`, check out `origin/<branch>` detached in the isolated worktree and merge `origin/main` if needed. A previous worktree may still hold the named branch. Push the detached HEAD back to that same PR branch. Resolve conflicts within the issue scope. Read the review comments. For new work, fetch `origin/main` and create `<implementer>/issue-<N>-<slug>` from it. Check that you are in an isolated worktree before editing.
3. Add `in-progress` and the selected `implementer:<claude|codex>` label to the issue. During fix rounds, the existing claim belongs to this workflow.
4. Ensure Node 24+ and pnpm 11+ are on PATH for every Bash invocation. If needed, load the installed Node 24 from nvm. If `pnpm` is unavailable, create a temporary shim directory with `mktemp -d` and run `corepack enable --install-directory <shim-dir> pnpm`. Prepend that directory to PATH for each command and include it in the Codex brief so nested pnpm scripts work. Run `pnpm install --frozen-lockfile`. Set `SKIP_INSTALL_SIMPLE_GIT_HOOKS=1` for the install in agent worktrees to avoid changing shared Git hooks. Preserve the toolchain PATH for the checks, commit and push.

## Implementation

For `Implementer: codex`, write a brief to a unique file made with `mktemp` in the temporary directory. Include the issue and full acceptance criteria, relevant source and documentation references, absolute worktree path and branch, exact fix-round findings if any, the checks in AGENTS.md, and instructions to leave publishing to you. Codex must not edit agent configuration or publish GitHub changes. Choose high effort for native/IPC, session/auth, persistence or complex changes, medium otherwise.

Find the companion script from the installed Codex Claude plugin (`ls -d ~/.claude/plugins/cache/openai-codex/codex/*/scripts/codex-companion.mjs | sort -V | tail -1`). Start a task using `node <companion> task --background --json --write --effort <effort> --cwd "$PWD" --prompt-file <brief>`. Record the job ID, wait with `node <companion> status <job-id> --wait --timeout-ms 540000 --json --cwd "$PWD"` until finished, then read `node <companion> result <job-id> --cwd "$PWD"`. Cancel a running job before stopping. Use the installed companion's configured default model. If Codex reports exhausted credits or quota, implement it yourself and record the fallback. Other failures must be diagnosed or reported with the missing prerequisite.

For `Implementer: claude`, implement the issue yourself under the same brief. Preserve existing desktop/mobile interaction patterns and semantic theme tokens. For visual changes provide screenshots from the relevant desktop/mobile renderer or native app. Never claim a mocked renderer test exercised native behavior.

## Verify and publish

- Inspect the diff and run the checks in AGENTS.md under Agent delivery, including the applicable native and renderer checks. Check each acceptance criterion by exercising the affected feature. Use an unused `PLAYWRIGHT_PORT` and `CI=1` for renderer E2E so another worktree's server cannot be reused. Run `ponytail-review` and resolve concrete findings. On the Codex route, send fixes back to Codex, with at most three implementation attempts per review round.
- Report environment failures and missing real-device evidence accurately. Stop with `stuck` when a required check or criterion cannot be met.
- Commit to the issue branch and push `git push origin HEAD:<branch>` only after checks pass. Create a PR with `gh pr create -R racos-dev/taurent --base main --head <branch> --title "<title> (#<N>)" --body-file -` (the body inline through a quoted heredoc: `<<'EOF'`, the text, then `EOF`; never through a file, since agents share one temp folder) using the PR template. Include `Closes #<N>`, verified acceptance criteria, commands and results, unverified platforms, screenshots when applicable and the implementer. For an existing PR, push updates and comment on the changes and checks.
- Do not merge, force-push, push to main, or create issues. Do not edit the workflow configuration or repository agent rules during issue implementation.

Return the workflow's structured result with status (`done` or `stuck`), summary, branch, PR number when available, and what is missing if stuck.
