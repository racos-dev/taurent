#!/bin/bash
# PreToolUse guard for Bash. It limits agents, not the owner.
#
# A call from the owner's own session carries no agent type and passes. A call from any agent (the
# build workflow's planner, implementer, reviewer, merger and cleaner, or any other subagent) is
# checked against the rules below, whatever the permission rules say. Exit 2 blocks the call and
# shows the reason to the agent.
input=$(cat)
cmd=$(printf '%s' "$input" | jq -r '.tool_input.command // ""')
agent=$(printf '%s' "$input" | jq -r '.agent_type // ""')

[ -z "$agent" ] && exit 0

block() {
  echo "Blocked by .claude/hooks/guard-bash.sh: $1" >&2
  exit 2
}

# a command word at the start of the line or after ; & | ( or whitespace
word() { printf '%s' "$cmd" | grep -Eq "(^|[;&|(]|[[:space:]])($1)([[:space:]]|\$)"; }
has() { printf '%s' "$cmd" | grep -Eq "$1"; }

word 'ssh|scp|rsync|pgbackrest|aws|b2|rclone' && block "remote hosts, backups and cloud storage are the owner's to run"
# a word whose path part is .env or .env.* or ends in .env (web.env); process.env.X is not a file
printf '%s' "$cmd" | tr -s ' \t\n"'"'"'();|&<>' '\n' | grep -Ev '\.env\.example$' | grep -Eq '(^|/)\.env(\.|$)|\.env$' &&
  block "agents do not touch .env files"
has '(\.aws|\.kube|\.ssh|\.config/gh|\.codex/auth)' && block "agents do not read credentials"

if has 'git[[:space:]].*push'; then
  has 'push.*[[:space:]:](main|master)([[:space:]]|$)' && block "nothing is pushed to main; open a pull request"
  has 'push.*([[:space:]]--force(-with-lease)?([[:space:]=]|$)|[[:space:]]-f([[:space:]]|$)|[[:space:]]\+)' && block "never force-push; push a new commit"
fi
has 'git[[:space:]].*(reset[[:space:]]+--hard[[:space:]]+origin/main|branch[[:space:]]+-D[[:space:]]+main)' && block "leave main alone"

has 'gh[[:space:]]+(auth|secret|variable|ssh-key|gpg-key)' && block "agents do not touch GitHub credentials or settings"
has 'gh[[:space:]]+repo[[:space:]]+(delete|edit|archive|rename)' && block "agents do not change the repository itself"
has 'gh[[:space:]].*--admin' && block "never bypass branch rules"

# per-agent limits: only the merger merges, only the planner creates issues, only the cleaner
# removes worktrees (the repo flag may come before the subcommand: gh -R owner/repo pr merge)
GH='gh[[:space:]]+((-R|--repo)[[:space:]=]+[^[:space:]]+[[:space:]]+)?'
if has "${GH}pr[[:space:]]+merge" && [ "$agent" != "merger" ]; then
  block "only the merger agent merges pull requests"
fi
if has "${GH}issue[[:space:]]+create" && [ "$agent" != "planner" ]; then
  block "only the planner agent creates issues; report what is missing instead"
fi
if has 'worktree[[:space:]]+(remove|prune)|clean-worktrees' && [ "$agent" != "cleaner" ]; then
  block "only the cleaner agent removes worktrees"
fi

exit 0
