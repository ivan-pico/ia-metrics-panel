# ia-metrics

Panel de uso de Claude Code (OpenTelemetry). Arranque y estructura: `README.md`.

## Forma de trabajar

- Responde en castellano y muy breve. Delega en subagentes en segundo plano lo no trivial (perfiles `datos-y-publicacion` y `panel-estatico`, modelo máximo sonnet).
- Aplica los cambios no críticos sin preguntar; confirma lo crítico (publicar, DNS, borrar datos, reescribir historia).

## Planner (proyecto IAM)

- Registro único de tareas: https://planner.gohan.cat. API key en `~/.config/personalplanner/apiKey`; guía de la API en el repo personalPlanner (`server/agent-guide.md`).
- Mantenlo al día: «En curso», «Revisión», «Hecho», comentarios breves con pruebas y, en la descripción sin borrar lo existente, lo pedido y la misión del subagente.
- Toda pregunta o decisión para el usuario va como tarea asignada a él en el planner, no solo en el chat.

## Git y publicación

- Remoto `origin`: `ivan-pico/ia-metrics-panel` (público). `main` estable; trabajo en `feature/*` y `fix/*`; commits en español.
- Objetivo: panel estático en GitHub Pages en `ia-metrics.gohan.cat` (CNAME) que lee un `summary.json` seudonimizado de un Gist, actualizado por cron local. **No publicar el sitio hasta que el usuario lo autorice.**

## Privacidad

- Nunca subir `data/`, prompts, emails ni IDs de cuenta u organización. Lo publicable va seudonimizado y validado.
- Sin datos personales (nombre, email, GitHub, IP) en repo, commits, planner ni documentos: usa `<usuario>`.
