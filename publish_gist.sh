#!/usr/bin/env bash
# Genera, valida y sube summary.json a un Gist YA existente con `gh gist edit`.
# Requiere IA_METRICS_GIST_ID. No crea ni publica nada por su cuenta.
set -euo pipefail
cd "$(dirname "$0")"
: "${IA_METRICS_GIST_ID:?Define IA_METRICS_GIST_ID con el ID del Gist}"
out="${IA_METRICS_SUMMARY:-summary.json}"
python3 export_summary.py -o "$out" "$@"
python3 export_summary.py --validate "$out"
gh gist edit "$IA_METRICS_GIST_ID" "$out"
