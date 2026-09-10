#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# deploy-backend.sh — update and restart the backend on this machine.
#
# Run this on the server (mohan-dev) after you have pushed backend changes
# to the `main` branch:
#
#     cd /home/mohan/reliantV2/reliant-project
#     ./deploy-backend.sh
#
# It will ask for your password at the "restart service" step.
# See DEPLOYMENT.md for the full guide.
# ---------------------------------------------------------------------------
set -euo pipefail

REPO="/home/mohan/reliantV2/reliant-project"
SERVICE="docuextract"

cd "$REPO"

echo "==> [1/5] Pulling latest main"
git fetch origin
git checkout main
git pull --ff-only origin main

echo "==> [2/5] Installing dependencies (no-op if nothing changed)"
pnpm install --frozen-lockfile

echo "==> [3/5] Regenerating Prisma client (no-op if the schema is unchanged)"
pnpm --filter @docuextract/db exec prisma generate

echo "==> [4/5] Rebuilding the frontend fallback copy (the backend needs apps/frontend/dist to exist)"
pnpm --filter frontend build

echo "==> [5/5] Restarting the $SERVICE service"
sudo systemctl restart "$SERVICE"
sleep 3

echo
echo "==> Service status:"
systemctl is-active "$SERVICE"

echo
echo "==> Health check:"
if curl -fsS http://localhost:3000/health; then
  echo
  echo "✅ Backend deployed and healthy."
else
  echo
  echo "❌ Health check failed. Inspect the logs:"
  echo "   journalctl -u $SERVICE -n 50 --no-pager"
  exit 1
fi
