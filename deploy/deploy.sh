#!/usr/bin/env bash
# Runs on the server, from the folder that holds compose.yml and .env:  ./deploy.sh <image tag>
# Backs up the database, then replaces the containers. Compose stops an old container before it starts the new one, so two
# server versions never run against one database at once (see "Rolling out" in PAYMENT-DESIGN.md).
set -euo pipefail

export IMAGE_TAG="${1:?usage: deploy.sh <image tag>}"
cd "$(dirname "$0")"
[ -f .env ] || { echo "No .env in $(pwd). Copy .env.example and fill it in." >&2; exit 1; }

docker compose pull

# The first deployment has no database to back up. After that, a failed backup stops the deployment.
if [ -n "$(docker compose ps --status running -q mongo)" ]; then
  mkdir -p backups
  chmod 700 backups
  backup="backups/$(date -u +%Y%m%dT%H%M%SZ).archive.gz"
  docker compose exec -T mongo mongodump --archive --gzip >"$backup"
  echo "Database backed up to $backup"
  # Keep the newest 10.
  ls -1t backups/*.archive.gz | tail -n +11 | xargs -r rm --
fi

docker compose up -d --wait --wait-timeout 300 --remove-orphans

# Downloads the model the first time; does nothing much after that. Skipped when Ollama is elsewhere.
if ! grep -q '^OLLAMA_URL=' .env; then
  model="$(sed -n 's/^OLLAMA_MODEL=//p' .env)"
  docker compose exec -T ollama ollama pull "${model:-llama3.2:latest}"
fi

# Remembered, so that a later "docker compose up" by hand uses the same version.
sed -i '/^IMAGE_TAG=/d' .env
[ -z "$(tail -c1 .env)" ] || echo >>.env
echo "IMAGE_TAG=$IMAGE_TAG" >>.env
docker compose ps
