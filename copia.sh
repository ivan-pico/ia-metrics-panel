#!/usr/bin/env bash
# Copia cifrada de los datos de ia-metrics como release de este repo.
# El repo es público: solo se sube el fichero cifrado, nunca los datos en claro.
# Uso: ./copia.sh   (lo lanza cada semana el temporizador ia-metrics-copia.timer)
set -euo pipefail
cd "$(dirname "$0")"
ORIGEN="${IAM_ORIGEN:-$PWD}"
CLAVE="${IAM_CLAVE:-$HOME/.config/ia-metrics/clave-copias.txt}"
CONSERVAR=4
umask 077
tmp="$(mktemp -d)"
fin() {
  rc=$?
  rm -rf "$tmp"
  if [ "$rc" -ne 0 ]; then
    echo "ERROR: la copia ha fallado (código $rc)"
    notify-send -u critical "ia-metrics" "La copia semanal de datos ha fallado" 2>/dev/null || true
  fi
}
trap fin EXIT

[ "$(head -n1 "$CLAVE" 2>/dev/null | tr -d '\n' | wc -c)" -ge 32 ] || { echo "Falta la clave o es corta: $CLAVE"; exit 1; }
[ -s "$ORIGEN/data/logs.jsonl" ] || { echo "No hay datos en $ORIGEN/data"; exit 1; }
repo="$(gh repo view --json nameWithOwner --jq .nameWithOwner)"

tag="copia-$(date +%Y%m%d-%H%M%S)"
f="ia-metrics-$tag.tar.zst.gpg"
# tar devuelve 1 si un fichero crece mientras se lee (el colector sigue escribiendo): es normal.
{ tar -C "$ORIGEN" -c data 2>/dev/null || [ $? -eq 1 ]; } | zstd -q -T2 -6 > "$tmp/datos.tar.zst"
gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-file "$CLAVE" \
  --symmetric --cipher-algo AES256 -o "$tmp/$f" "$tmp/datos.tar.zst"

# Última barrera antes de publicar: tiene que ser un fichero cifrado con AES256.
paquetes="$(gpg --batch --list-packets --pinentry-mode cancel "$tmp/$f" 2>&1 || true)"
grep -q 'symkey enc packet.*cipher 9' <<<"$paquetes" \
  || { echo "El fichero no está cifrado: no se sube"; exit 1; }

gh release create "$tag" "$tmp/$f" -R "$repo" --title "$tag" --notes "Copia cifrada de los datos." >/dev/null

# Se descarga lo subido y se descifra: solo entonces la copia se da por buena.
mkdir "$tmp/v"
gh release download "$tag" -R "$repo" -p "$f" -D "$tmp/v"
gpg --batch --quiet --pinentry-mode loopback --passphrase-file "$CLAVE" -d "$tmp/v/$f" 2>/dev/null \
  | cmp - "$tmp/datos.tar.zst"
echo "$(date -Is) $tag subida y verificada ($(stat -c %s "$tmp/$f") bytes)"

# Conserva las últimas copias.
gh release list -R "$repo" -L 100 --json tagName --jq '.[].tagName' | { grep -E '^copia-[0-9]{8}-[0-9]{6}$' || true; } \
  | sort -r | tail -n "+$((CONSERVAR + 1))" | while read -r t; do
    gh release delete "$t" -R "$repo" --cleanup-tag --yes && echo "borrada la antigua $t"
  done
