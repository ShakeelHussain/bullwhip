#!/usr/bin/env bash
# The Juice Simulation: one command to build and run everything.
#   ./start.sh          build + start (adds an ngrok tunnel if NGROK_AUTHTOKEN is set)
#   ./start.sh logs     follow server logs
#   ./start.sh stop     stop everything (games are kept in a Docker volume)
#   ./start.sh reset    stop and DELETE all saved games
set -euo pipefail
cd "$(dirname "$0")"

bold() { printf '\033[1m%s\033[0m\n' "$*"; }
info() { printf '  %s\n' "$*"; }

command -v docker >/dev/null 2>&1 || { echo "Docker is required: https://docs.docker.com/get-docker/"; exit 1; }
docker info >/dev/null 2>&1 || { echo "Docker is installed but not running. Start Docker Desktop and try again."; exit 1; }

# First run: create .env with a generated admin password.
if [ ! -f .env ]; then
  cp .env.example .env
  pw=$(LC_ALL=C tr -dc 'a-z0-9' </dev/urandom | head -c 10 || true)
  sed -i.bak "s/^ADMIN_PASSWORD=.*/ADMIN_PASSWORD=${pw}/" .env && rm -f .env.bak
  bold "Created .env with a new admin password."
fi
# Values already set in the environment win over .env.
while IFS='=' read -r k v; do
  case "$k" in ''|\#*) continue ;; esac
  if [ -z "${!k:-}" ]; then export "$k=$v"; fi
done < .env

PROFILE_ARGS=()
if [ -n "${NGROK_AUTHTOKEN:-}" ]; then
  PROFILE_ARGS=(--profile share)
  export NGROK_API="http://ngrok:4040"
else
  export NGROK_API=""
fi

case "${1:-start}" in
  stop)  docker compose --profile share down; exit 0 ;;
  logs)  docker compose logs -f app; exit 0 ;;
  reset) docker compose --profile share down -v; echo "All saved games deleted."; exit 0 ;;
  start) ;;
  *) echo "Usage: ./start.sh [start|logs|stop|reset]"; exit 1 ;;
esac

# Detect this machine's LAN IP so phones on the same Wi-Fi can join.
if [ -z "${HOST_IP:-}" ]; then
  if command -v ipconfig >/dev/null 2>&1 && [ "$(uname)" = "Darwin" ]; then
    HOST_IP=$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || true)
  elif command -v hostname >/dev/null 2>&1; then
    HOST_IP=$(hostname -I 2>/dev/null | awk '{print $1}' || true)
  fi
fi
export HOST_IP="${HOST_IP:-}"
PORT="${PORT:-3000}"; export PORT

bold "🧃 Building and starting The Juice Simulation…"
docker compose ${PROFILE_ARGS[@]+"${PROFILE_ARGS[@]}"} up -d --build

printf '  Waiting for the server'
for _ in $(seq 1 60); do
  if curl -fs "http://localhost:${PORT}/healthz" >/dev/null 2>&1; then break; fi
  printf '.'; sleep 1
done
echo

NGROK_URL=""
if [ -n "${NGROK_AUTHTOKEN:-}" ]; then
  for _ in $(seq 1 20); do
    NGROK_URL=$(curl -fs http://localhost:4040/api/tunnels 2>/dev/null | grep -o '"public_url":"https[^"]*' | head -1 | cut -d'"' -f4 || true)
    [ -n "$NGROK_URL" ] && break; sleep 1
  done
fi

echo
bold "────────────────────────────────────────────────────────────"
bold "  🧃 The Juice Simulation is running"
bold "────────────────────────────────────────────────────────────"
info "Facilitator:  http://localhost:${PORT}/admin"
info "Password:     ${ADMIN_PASSWORD}   (stored in .env)"
[ -n "$HOST_IP" ] && info "Same Wi-Fi:   http://${HOST_IP}:${PORT}"
if [ -n "$NGROK_URL" ]; then
  info "Public link:  ${NGROK_URL}"
elif [ -n "${NGROK_AUTHTOKEN:-}" ]; then
  info "Public link:  ngrok is still starting; it will appear in the admin console."
else
  info "Public link:  add NGROK_AUTHTOKEN to .env and re-run for an internet link."
fi
echo
info "Logs: ./start.sh logs   ·   Stop: ./start.sh stop"
echo

# Open the console in a browser when possible (set BW_NO_OPEN=1 to skip).
if [ -n "${BW_NO_OPEN:-}" ]; then :
elif command -v open >/dev/null 2>&1; then open "http://localhost:${PORT}/admin" >/dev/null 2>&1 || true
elif command -v xdg-open >/dev/null 2>&1; then xdg-open "http://localhost:${PORT}/admin" >/dev/null 2>&1 || true; fi
