# Taurent CI workers

Run `bash scripts/ci/runners/install.sh` once from WSL with Docker Desktop running,
a systemd user session, jq and an authenticated GitHub CLI with repository admin access.
It registers three persistent Ubuntu 24.04 containers. Each has a separate writable
layer for Cargo and pnpm, four CPUs and 4 GiB RAM. No host files or Docker socket
are mounted. Workers have network access and jobs can modify their container.
Keep PR creation restricted to trusted collaborators and review workflow changes
before allowing any external run. A workflow can request a runner directly.

The host timer updates `TAURENT_RUNNERS_SEEN` every minute while all three are
online. Check it with `journalctl --user -u taurent-ci.service`. To switch back,
stop the heartbeat with `systemctl --user disable --now taurent-ci.timer` and
wait three minutes before starting new runs. Cancel and rerun jobs already queued
on unavailable workers. For permanent removal, unregister the workers in repository
Actions settings and remove the three containers after jobs finish.
