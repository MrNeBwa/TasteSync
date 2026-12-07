#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PNPM_BIN="$(command -v pnpm || echo "npx pnpm@10.15.0")"

port_in_use() {
  local port="$1"
  if command -v ss >/dev/null 2>&1; then
    ss -tlnH "sport = :$port" 2>/dev/null | grep -q .
  elif command -v lsof >/dev/null 2>&1; then
    lsof -iTCP:"$port" -sTCP:LISTEN -Pn >/dev/null 2>&1
  else
    python3 -c "import socket,sys; s=socket.socket(); sys.exit(0 if s.connect_ex(('127.0.0.1',$port))==0 else 1)" 2>/dev/null
  fi
}

pick_free_port() {
  local preferred="$1"
  local port="$preferred"
  while port_in_use "$port"; do
    port=$((port + 1))
  done
  echo "$port"
}

detect_lan_ip() {
  local ip=""
  if command -v ip >/dev/null 2>&1; then
    # Prefer physical Wi-Fi / Ethernet LAN addresses over Docker bridges or VPN tunnels
    ip="$(ip -4 -o addr show scope global 2>/dev/null \
      | awk '$2 !~ /^(docker|br-|veth|virbr|tun|tap|wg|tailscale|.*vpn)/ {split($4,a,"/"); print a[1]; exit}' || true)"
    if [ -z "$ip" ]; then
      ip="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") {print $(i+1); exit}}' || true)"
    fi
  fi
  if [ -z "$ip" ] && command -v hostname >/dev/null 2>&1; then
    ip="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
  fi
  echo "$ip"
}

API_PORT="${API_PORT:-$(pick_free_port 8000)}"
WEB_PORT="${WEB_PORT:-$(pick_free_port 5173)}"
LAN_IP="$(detect_lan_ip)"

echo "==> [1/4] Запуск PostgreSQL и Redis (Docker)..."
docker compose -f "$ROOT/infra/docker-compose.yml" up -d

echo "==> [2/4] Подготовка Backend API и миграций..."
cd "$ROOT/apps/api"
if [ ! -d ".venv" ]; then
  uv sync
fi
for attempt in $(seq 1 15); do
  if uv run alembic upgrade head >/dev/null 2>&1; then
    break
  fi
  if [ "$attempt" -eq 15 ]; then
    echo "Ошибка: не удалось применить миграции Alembic."
    uv run alembic upgrade head
    exit 1
  fi
  sleep 1
done

API_PID=""
WEB_PID=""
cleanup() {
  echo ""
  echo "==> Останавливаем TasteSync..."
  [ -n "$WEB_PID" ] && kill "$WEB_PID" 2>/dev/null || true
  [ -n "$API_PID" ] && kill "$API_PID" 2>/dev/null || true
  wait 2>/dev/null || true
}
trap cleanup INT TERM EXIT

echo "==> [3/4] Запуск FastAPI на порту $API_PORT..."
uv run uvicorn app.main:app --reload --host 0.0.0.0 --port "$API_PORT" &
API_PID=$!

for attempt in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:${API_PORT}/health" >/dev/null 2>&1; then
    break
  fi
  sleep 0.5
done

echo "==> [4/4] Запуск Web (Vite) на порту $WEB_PORT (прокси -> API :$API_PORT)..."
cd "$ROOT/apps/web"
if [ ! -d "$ROOT/node_modules" ]; then
  (cd "$ROOT" && $PNPM_BIN install)
fi
VITE_API_PORT="$API_PORT" npx vite --host 0.0.0.0 --port "$WEB_PORT" &
WEB_PID=$!

sleep 1
echo ""
echo "=========================================================="
echo "  TasteSync запущен и готов к работе!"
echo "----------------------------------------------------------"
echo "  Web (локально):   http://localhost:${WEB_PORT}"
if [ -n "$LAN_IP" ]; then
  echo "  Web (по Wi-Fi):   http://${LAN_IP}:${WEB_PORT}"
fi
echo "  API Docs:         http://localhost:${API_PORT}/docs"
echo "  API Health:       http://localhost:${API_PORT}/health"
if [ -n "$LAN_IP" ]; then
  echo "  Mobile APK URL:   http://${LAN_IP}:${API_PORT}/api"
fi
echo "----------------------------------------------------------"
echo "  Нажмите Ctrl+C для остановки API и Web"
echo "=========================================================="
echo ""

wait
