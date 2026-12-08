# ia-metrics

Panel de uso de Claude Code (OpenTelemetry). Arranque y estructura: `README.md`.

## Forma de trabajar

- Responde en castellano y muy breve. Delega en subagentes en segundo plano lo no trivial (perfiles `datos-y-publicacion` y `panel-estatico`, modelo máximo sonnet).
- Aplica los cambios no críticos sin preguntar; confirma lo crítico (publicar, DNS, borrar datos, reescribir historia).

## Planner (proyecto IAM)

- Registro único de tareas: https://planner.gohan.cat. API key en `~/.config/personalplanner/apiKey`; guía de la API en el repo personalPlanner (`server/agent-guide.md`).
- Mantenlo al día: «En curso», «Revisión», «Hecho», ...
comentarios breves con pruebas y, en la descripción sin borrar lo existente, lo pedido y la misión del subagente.
- Toda pregunta o decisión para el usuario va como tarea asignada a él en el planner, no solo en el chat.
- Toda tarea → en el planner, asignada a su actor (subagente, Claude o el usuario).
- Subagentes: antes de crear uno, buscar en el planner (`GET /api/actors`, `/api/agent-profiles`). Si no hay uno adecuado, crearlo allí con perfil completo y exportarlo (`GET /api/agents/:id/export`) a `.claude/agents/`.

## Git y publicación

- Remoto `origin`: `ivan-pico/ia-metrics-panel` (público). `main` estable; trabajo en `feature/*` y `fix/*`; commits en español.
- Autoría de commits: se usa el email habitual de git; excepción aceptada a la regla de datos personales (IAM-16).
- Publicado: `web/` se despliega en GitHub Pages (workflow `.github/workflows/pages.yml`) en `ia-metrics.gohan.cat`. Lee `summary.json` de un Gist secreto (URL en la meta `iam-summary-url` de `web/index.html`), que actualiza un cron local cada 5 min con `publish_gist.sh`. Solo `web/` es público en el sitio; los cambios en `export_summary.py` deben pasar siempre por el validador.

## Privacidad

- Nunca subir `data/`, prompts, emails ni IDs de cuenta u organización. Lo publicable va seudonimizado y validado.
- Sin datos personales (nombre, email, GitHub, IP) en repo, commits, planner ni documentos: usa `<usuario>`.
