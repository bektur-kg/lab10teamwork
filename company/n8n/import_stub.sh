#!/usr/bin/env bash
# Import + activate the TooTech stub webhook workflow in the Lab 9 n8n container.
# Usage: [N8N_PROJECT_ID=<id>] import_stub.sh [--deactivate]
#   (no args)     import stub_webhook.json, publish it, restart n8n, wait for health
#   --deactivate  unpublish the stub (free the path for the real agent), restart n8n
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONTAINER="n8n"
WORKFLOW_ID="tootechStub0001"
# Optional: n8n project to import into. If unset, n8n uses the owner's personal project.
PROJECT_ID="${N8N_PROJECT_ID:-}"
HEALTH_URL="http://127.0.0.1:5678/healthz"
TIMEOUT=90

wait_healthy() {
  local i code
  for ((i = 0; i < TIMEOUT; i++)); do
    code="$(curl -s -o /dev/null -w '%{http_code}' "$HEALTH_URL" || true)"
    if [[ "$code" == "200" ]]; then
      echo "n8n is healthy."
      return 0
    fi
    sleep 1
  done
  echo "ERROR: n8n did not become healthy within ${TIMEOUT}s" >&2
  return 1
}

case "${1:-}" in
  --deactivate)
    docker exec "$CONTAINER" n8n unpublish:workflow --id="$WORKFLOW_ID"
    ;;
  "")
    docker cp "$HERE/stub_webhook.json" "$CONTAINER:/tmp/stub_webhook.json"
    import_args=(--input=/tmp/stub_webhook.json)
    if [[ -n "$PROJECT_ID" ]]; then import_args+=(--projectId="$PROJECT_ID"); fi
    docker exec "$CONTAINER" n8n import:workflow "${import_args[@]}"
    docker exec "$CONTAINER" n8n publish:workflow --id="$WORKFLOW_ID"
    ;;
  *)
    echo "Usage: $0 [--deactivate]" >&2
    exit 2
    ;;
esac

# A running n8n applies publish/unpublish asynchronously; give it time before restarting.
sleep 5
docker restart "$CONTAINER" >/dev/null
sleep 2
wait_healthy
