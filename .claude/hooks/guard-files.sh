#!/bin/bash
# PreToolUse guard for Read, Grep, Glob, Edit and Write. It limits agents, not the owner.
#
# A call from the owner's own session carries no agent type and passes. A call from any agent is
# refused when it reaches for a .env file (the *.env.example files are allowed) or a credential
# store. Exit 2 blocks the call and shows the reason to the agent.
input=$(cat)
agent=$(printf '%s' "$input" | jq -r '.agent_type // ""')

[ -z "$agent" ] && exit 0

# every place a path or a file pattern can appear in these tools' input
targets=$(printf '%s' "$input" | jq -r '.tool_input | [.file_path, .path, .glob, .pattern] | map(select(. != null)) | .[]')

block() {
  echo "Blocked by .claude/hooks/guard-files.sh: $1" >&2
  exit 2
}

printf '%s\n' "$targets" | grep -Ev '\.env\.example$' | grep -Eq '\.env($|[^[:alnum:]_-])' &&
  block "agents do not touch .env files"
printf '%s\n' "$targets" | grep -Eq '(\.aws|\.kube|\.ssh|\.config/gh|\.codex/auth)' &&
  block "agents do not read credentials"

# the rules and the workflow are the owner's to change
tool=$(printf '%s' "$input" | jq -r '.tool_name // ""')
if [ "$tool" = "Edit" ] || [ "$tool" = "Write" ]; then
  # agents work in .claude/worktrees/<name>/, so match from the worktree's root
  printf '%s\n' "$targets" | sed -E 's|.*/\.claude/worktrees/[^/]+/||' |
    grep -Eq '(^|/)(AGENTS\.md|CLAUDE\.md|\.claude/|\.agents/)' &&
    block "agents do not edit AGENTS.md, CLAUDE.md, .claude/ or .agents/"
fi

exit 0
