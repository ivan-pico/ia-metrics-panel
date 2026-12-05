#!/usr/bin/env bash
# Arranca el panel local (solo 127.0.0.1). Uso: ./run.sh   ·   Puerto: IA_METRICS_PORT=8765
set -euo pipefail
cd "$(dirname "$0")"
PORT="${IA_METRICS_PORT:-8765}"
if ss -ltn 2>/dev/null | grep -q ":${PORT}\b"; then
  echo "Ya hay algo escuchando en el puerto ${PORT}: http://127.0.0.1:${PORT}/"
  exit 0
fi
PY=/usr/bin/python3; [ -x "$PY" ] || PY=python3
echo "Panel en http://127.0.0.1:${PORT}/  (Ctrl+C para parar)"
exec "$PY" -I server.py
