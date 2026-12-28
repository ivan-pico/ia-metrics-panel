# ia-metrics · Panel de uso de IA (Claude Code)

Piloto local para medir el uso de Claude Code mediante OpenTelemetry y presentarlo en un panel web.

## Componentes

| Archivo | Qué hace |
|---|---|
| `docker-compose.yml`, `otel-config.yaml` | Colector OpenTelemetry (gRPC en `127.0.0.1:4317`) que escribe en `data/*.jsonl` |
| `server.py` | Servidor local sin dependencias (Python stdlib): sirve `web/` y la API JSON |
| `web/` | Panel estático: `css/theme.css` (tokens de diseño), `css/app.css` (layout), `js/` (módulos ES) |
| `resumen.sh` | Resumen rápido por terminal |

## Uso

```bash
docker compose up -d     # colector
./run.sh                 # panel → http://127.0.0.1:8765/ (o http://ia-metrics.localhost:8765/)
```

Claude Code debe tener la telemetría activada en `~/.claude/settings.json` (la sección **Configuración** del panel genera el bloque para pegar).

## Secciones

- **Resumen**: KPIs (consultas, coste, tokens, caché, latencia, TTFT, sesiones, tiempo activo, líneas) y evolución diaria.
- **Análisis extendido**: filtros por usuario/proyecto/modelo/origen/sesión, desglose por modelo, latencias, coste por sesión, heatmap hora × día, herramientas, tabla de consultas exportable a CSV.
- **Previsión**: histórico + proyección lineal con banda del 80 %, cierre de mes/año.
- **Prompts** (experimental): nube semántica, temas y palabras más usadas. Requiere `OTEL_LOG_USER_PROMPTS=1`.
- **Colector**: estado, arrancar/pausar/reanudar/parar/reiniciar, rotar datos (se archivan en `data/archive/`, nunca se borran) y logs.
- **Configuración**: settings actual (solo lectura) y generador de configuración de usuario o gestionada.

## API

| Método | Ruta |
|---|---|
| GET | `/api/data?from=YYYY-MM-DD&to=YYYY-MM-DD` |
| GET | `/api/collector/status`, `/api/collector/logs?tail=N` |
| POST | `/api/collector/{start,stop,pause,unpause,restart,rotate}` |
| GET | `/api/settings` |

## Consumo por tarea del planner

`usage_to_planner.py` (stdlib) imputa el consumo de `data/logs.jsonl` a tareas del planner y lo envía a `POST /api/tasks/<CLAVE>/usage` (clave en `~/.config/personalplanner/apiKey`, nunca se imprime).

- Hilo principal: tarea en `~/.claude/tareas/<session_id>` (`--tasks-dir`). Subagente: primera clave `ABC-12` del encargo en `~/.claude/projects/*/<session>/subagents/agent-<id>.jsonl` (`--projects-dir`); si no hay, la de la sesión. Sin tarea: no se envía y se cuenta en la salida.
- Agrupa por (tarea, sesión, agente o `main`, modelo). Incremental e idempotente: offset en `data/usage_state.json`, lote pendiente reprocesado con el mismo `run_id`, rotación detectada. Si un envío falla, no avanza y sale con código 1.
- `--dry-run` no usa red ni toca el estado; `--session`, `--since`, `--until` (ISO) leen el fichero entero y no tocan el estado. Para enviar con filtros hace falta `--until` (el `run_id` sale de los filtros y repetir no duplica).
- Un bloqueo (`data/usage_state.json.lock`) evita dos ejecuciones a la vez.
- Se ejecuta con un hook `Stop` global de Claude Code, en segundo plano; la salida va a `data/usage_hook.log`. Para que el hook funcione, la copia de trabajo debe estar en una rama que contenga el script.
- Tests: `python3 -m unittest discover -s tests`.

## Privacidad

- El servidor solo escucha en `127.0.0.1` y rechaza peticiones con `Host`/`Origin` ajenos.
- La API elimina email, IDs de cuenta, de organización y de usuario antes de enviar datos al navegador.
- Los valores con nombre de secreto en settings se muestran ocultos. El panel nunca escribe `settings.json`.
- Los ficheros de `data/` sí contienen identificadores de la cuenta de `<usuario>`: no los compartas sin seudonimizar.

## Exportación y publicación (summary.json)

- `export_summary.py` reutiliza `server.py` y escribe `summary.json` con la misma forma que `/api/data`, pero seudonimizado: sin email ni IDs de cuenta, organización o usuario; `users` mapea seudónimo → seudónimo y `projects` nombre ficticio → nombre ficticio (los repositorios se sustituyen por nombres de `projects.py`; la correspondencia queda en `data/projects.json` y nunca se publican nombre real, propietario ni URL); sesiones y `prompt_id` se sustituyen por hashes con la sal local; se vacían el texto de los prompts y el texto libre de los errores. Antes de escribir, un validador comprueba que no queda ningún email, UUID, ID de cuenta/organización ni identificador real conocido; si falla, sale con error y no escribe nada. `./export_summary.py --validate summary.json` valida un fichero existente. Opciones: `--data-dir`, `--pricing`, `--from`, `--to`, `-o`.
- `publish_gist.sh` exporta, valida y sube con `gh gist edit <id> summary.json`. El ID va en `IA_METRICS_GIST_ID`; el Gist debe existir ya (el script no crea nada).
- Cron local (cada 5 min; el raw del Gist se cachea 5 min), con `gh` autenticado:

```cron
*/5 * * * * IA_METRICS_GIST_ID=<id-del-gist> /ruta/a/ia-metrics/publish_gist.sh >> /ruta/a/ia-metrics/publish.log 2>&1
```

## Estilo

Cambia colores, tipografía, radios y espaciado en `web/css/theme.css` (tema claro y oscuro). La paleta de series está validada para daltonismo en su orden; si la cambias, mantén el orden o vuelve a validarla.

## Precios y facturación

- `pricing.defaults.json`: precios oficiales de Anthropic en USD (modelos por millón de tokens y cuotas de los planes), con fuente y fecha de consulta.
- `pricing.json`: tabla en uso. Se edita desde **Ajustes** (o a mano) y la valida `PUT /api/pricing`; cada guardado deja copia en `pricing.json.bak`.
- **Valor equivalente API**: el `cost_usd` que envía Claude Code en cada consulta. Solo si falta se calcula como tokens × tabla de precios.
- **Coste real**: cuota del plan prorrateada (mensual × 12 / 365 por día, desde el primer día con datos del usuario) o, si paga por API, el valor de sus consultas.
- El modo de cada usuario se deduce de `anthropic.plan` y se puede fijar en Ajustes. En `pricing.json` solo se guardan seudónimos, nunca emails.

## Copia de seguridad de los datos

`copia.sh` comprime la carpeta `data`, la cifra (gpg, AES256) y la sube como release `copia-AAAAMMDD-HHMMSS`; descarga lo subido para verificarlo y conserva las 4 últimas. Nunca sube datos en claro.

- La lanza cada semana el temporizador de usuario `ia-metrics-copia.timer` (ficheros en `systemd/`, se copian a `~/.config/systemd/user/`). Registro: `journalctl --user -u ia-metrics-copia`.
- La clave está fuera del repo, en `~/.config/ia-metrics/clave-copias.txt`. Sin ella las copias no se pueden abrir.
- Recuperar: descarga el `.gpg` de la release y, en una carpeta vacía, `gpg -d ia-metrics-copia-*.tar.zst.gpg | tar --zstd -x`. El resultado es la carpeta `data`.
