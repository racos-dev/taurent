#!/usr/bin/env bash
# Run once as the repository owner. Create only missing workflow labels.
set -euo pipefail

repo=racos-dev/taurent
existing=$(gh label list -R "$repo" --limit 1000 --json name --jq '.[].name')
while IFS='|' read -r name color description; do
  if ! grep -Fxq "$name" <<< "$existing"; then
    gh label create "$name" -R "$repo" --color "$color" --description "$description"
  fi
done <<'LABELS'
afk|0e8a16|Approved for autonomous implementation
hitl|fbca04|Requires owner action or decision
in-progress|1d76db|Claimed by an implementer
stuck|b60205|Waiting on a documented decision
proposed|d4c5f9|Suggested work awaiting acceptance
epic|5319e7|Parent tracking issue
implementer:codex|0366d6|Codex implementation route
implementer:claude|c2e0c6|Claude implementation route
ci|0e8a16|Runs CI on this pull request; the merger adds it after review
LABELS
