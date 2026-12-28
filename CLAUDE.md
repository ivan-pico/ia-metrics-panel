# ia-metrics

Panel de uso de Claude Code (OpenTelemetry). Arranque y estructura: `README.md`.

- Planner: proyecto IAM.
- Subagentes: perfiles `datos-y-publicacion` y `panel-estatico`, modelo máximo sonnet.

## Git y publicación

- Remoto `origin`: `<usuario>/ia-metrics-panel` (público).
- Publicado: `web/` se despliega en GitHub Pages (workflow `.github/workflows/pages.yml`) en `ia-metrics.gohan.cat`. Lee `summary.json` de un Gist secreto (URL en la meta `iam-summary-url` de `web/index.html`), que actualiza un cron local cada 5 min con `publish_gist.sh`. Solo `web/` es público en el sitio; los cambios en `export_summary.py` deben pasar siempre por el validador.

## Privacidad

- Nunca subir `data/`, prompts, emails ni IDs de cuenta u organización. Lo publicable va seudonimizado y validado. Única excepción: la copia cifrada de `copia.sh` (releases); la clave nunca va al repo.
- Usa `<usuario>` en lugar de nombre, email, GitHub o IP.
