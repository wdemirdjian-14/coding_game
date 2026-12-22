#!/usr/bin/env bash
# À lancer UNE FOIS sur le serveur 192.168.30.60 (Debian/Ubuntu), avec sudo :
#   sudo bash deploy/setup-runner.sh <RUNNER_TOKEN>
# Le token se crée dans GitLab : projet coding_game > Settings > CI/CD > Runners > New project runner
#   (tag : coding-game, cocher "Run untagged jobs" : non).
set -euo pipefail
TOKEN="${1:?Usage: setup-runner.sh <RUNNER_TOKEN glrt-...>}"
GITLAB_URL="https://gitlab.jems-group.com"

if ! command -v docker >/dev/null; then
  curl -fsSL https://get.docker.com | sh
fi
docker compose version >/dev/null

if ! command -v gitlab-runner >/dev/null; then
  curl -fsSL https://packages.gitlab.com/install/repositories/runner/gitlab-runner/script.deb.sh | bash
  apt-get install -y gitlab-runner
fi
usermod -aG docker gitlab-runner

gitlab-runner register --non-interactive \
  --url "$GITLAB_URL" \
  --token "$TOKEN" \
  --executor shell \
  --description "coding-game@$(hostname)"

systemctl restart gitlab-runner
echo "Runner prêt. Vérifiez qu'il apparaît en vert dans GitLab > Settings > CI/CD > Runners."
