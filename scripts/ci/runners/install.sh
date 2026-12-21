#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
repo=racos-dev/taurent
docker build -t taurent-ci - < Dockerfile
for i in 1 2 3; do
  name=taurent-ci-$i
  docker run -d --restart unless-stopped --name "$name" --cpus 4 --memory 4g \
    -e CARGO_TARGET_DIR=/home/runner/target taurent-ci
  gh api -X POST "repos/$repo/actions/runners/registration-token" --jq .token |
    docker exec -i "$name" bash -ec '
      read -r token
      ./config.sh --unattended --url https://github.com/racos-dev/taurent \
        --name "$1" --labels taurent-ci --token "$token"
      touch .ready
    ' bash "$name"
done

# Keep gh credentials on the host. Expired timestamps send new jobs to GitHub.
units=$HOME/.config/systemd/user
mkdir -p "$units"
cat > "$units/taurent-ci.sh" <<'SCRIPT'
set -euo pipefail
gh api repos/racos-dev/taurent/actions/runners |
  jq -e '[.runners[] | select(.status == "online" and any(.labels[]; .name == "taurent-ci"))] | length == 3' &&
  gh variable set TAURENT_RUNNERS_SEEN -R racos-dev/taurent --body "$(date +%s)"
SCRIPT
cat > "$units/taurent-ci.service" <<'UNIT'
[Service]
Type=oneshot
ExecStart=/bin/bash %h/.config/systemd/user/taurent-ci.sh
UNIT
cat > "$units/taurent-ci.timer" <<'UNIT'
[Timer]
OnStartupSec=10s
OnUnitActiveSec=60s
AccuracySec=5s

[Install]
WantedBy=timers.target
UNIT
systemctl --user daemon-reload
systemctl --user enable --now taurent-ci.timer
