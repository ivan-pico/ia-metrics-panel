#!/usr/bin/env bash
# Resumen por día y modelo de las consultas de Claude Code
cd "$(dirname "$0")"
{ echo -e "dia\tmodelo\tconsultas\ttok_in\ttok_out\tcache_read\tcache_new\tcoste_usd\tlatencia_media_s"
jq -r '.resourceLogs[].scopeLogs[].logRecords[]
  | select(.body.stringValue=="claude_code.api_request")
  | (.attributes | map({(.key): (.value | to_entries[0].value)}) | add) as $a
  | [$a["event.timestamp"][0:10], $a.model, $a.input_tokens, $a.output_tokens, $a.cache_read_tokens, $a.cache_creation_tokens, $a.cost_usd, $a.duration_ms] | @tsv' data/logs.jsonl |
awk -F'\t' '{k=$1"\t"$2; n[k]++; i[k]+=$3; o[k]+=$4; r[k]+=$5; w[k]+=$6; c[k]+=$7; d[k]+=$8}
  END{for(k in n) printf "%s\t%d\t%d\t%d\t%d\t%d\t%.4f\t%.1f\n", k,n[k],i[k],o[k],r[k],w[k],c[k],d[k]/n[k]/1000}' | sort; } | column -t -s $'\t'
