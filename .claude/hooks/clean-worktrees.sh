#!/bin/bash
# Removes the worktrees under .claude/worktrees/ that nobody is using. Not a hook: it lives here
# because agents cannot edit this folder. The build workflow's cleaner runs it after every round;
# the owner may run it any time.
#
# Claude Code locks the worktree of a session or agent that is still working, and git refuses to
# remove a locked worktree. Without --force git also refuses a worktree with modified or untracked
# files, so unfinished work stays. Branches are kept; only folders go.
set -u

root=$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")
removed=0
kept=0

while read -r path; do
  if git -C "$root" worktree remove "$path" 2>/dev/null; then
    removed=$((removed + 1))
  else
    kept=$((kept + 1))
  fi
done < <(git -C "$root" worktree list --porcelain | sed -n "s|^worktree \(${root}/\.claude/worktrees/.*\)|\1|p")

git -C "$root" worktree prune
echo "removed $removed worktrees, kept $kept in use or with changes"
