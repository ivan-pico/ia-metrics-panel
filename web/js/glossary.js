// Glosario único del panel: textos breves (popovers "i") y documentación extensa (vista Documentación).
// Cada concepto: { id, term, short, section, body }. `id` es el ancla de #docs/<id>.
// `body` es una lista de bloques: { p } párrafo, { h } subtítulo, { list: [] }, { code }.
// Todo se pinta con textContent: no uses HTML aquí.

export const SECTIONS = [
  { id: "intro", title: "Introducción" },
  { id: "uso", title: "Métricas de uso" },
  { id: "coste", title: "Coste y tokens" },
  { id: "rendimiento", title: "Rendimiento" },
  { id: "productividad", title: "Productividad" },
  { id: "prevision", title: "Previsión" },
  { id: "usuarios", title: "Usuarios y privacidad" },
  { id: "prompts", title: "Prompts" },
  { id: "colector", title: "Colector y configuración" },
];

export const CONCEPTS = [
  // ---------------------------------------------------------------- Introducción
  {
    id: "fuente-datos", section: "intro", term: "De dónde salen los datos",
    short: "Claude Code envía su telemetría por OpenTelemetry a un colector local, que la guarda en data/logs.jsonl (eventos) y data/metrics.jsonl (métricas).",
    body: [
      { p: "Cuando la telemetría está activa (CLAUDE_CODE_ENABLE_TELEMETRY=1), Claude Code envía dos tipos de señal por OTLP al colector:" },
      { list: [
        "Eventos (logs): un registro por cada hecho concreto, como claude_code.api_request (una llamada al modelo), claude_code.user_prompt (un mensaje tuyo), claude_code.api_error, claude_code.tool_decision o claude_code.tool_result.",
        "Métricas: contadores agregados que se envían cada cierto tiempo, como claude_code.session.count, claude_code.active_time.total, claude_code.token.usage, claude_code.cost.usage, claude_code.lines_of_code.count, claude_code.commit.count o claude_code.pull_request.count.",
      ] },
      { p: "El colector escribe cada señal en un fichero JSONL dentro de data/. El servidor del panel (server.py) los lee en cada refresco, normaliza los atributos y elimina los que identifican a la persona antes de enviarlos al navegador." },
      { h: "Qué datos usa cada parte del panel" },
      { list: [
        "Consultas, coste, tokens, latencia, TTFT, modelos y origen: eventos api_request.",
        "Tiempo activo, líneas de código, commits y PR: métricas.",
        "Prompts y nube de palabras: eventos user_prompt.",
      ] },
      { h: "Limitaciones" },
      { list: [
        "Solo se registra lo que ocurre en sesiones abiertas después de activar la telemetría. Las ventanas de VS Code abiertas antes no envían nada hasta que se recargan.",
        "Las métricas solo aparecen cuando hay actividad de ese tipo: si no se ha hecho ningún commit desde Claude Code, no existe la serie de commits.",
        "Las fechas se agrupan por día en la hora local del equipo que ejecuta el servidor.",
      ] },
    ],
  },
  {
    id: "rango-fechas", section: "intro", term: "Rango de fechas",
    short: "Los presets y las fechas de la cabecera filtran casi todas las vistas. La Previsión es la excepción: usa todo el histórico.",
    body: [
      { p: "Los botones 1 día, 1 semana, 28 días, 90 días y Año actual fijan un rango que termina hoy. También puedes escribir las fechas a mano. El rango elegido se guarda en el navegador." },
      { p: "Todas las cifras del Resumen y del Análisis extendido se calculan solo con los eventos cuya fecha local cae dentro del rango, ambos días incluidos." },
      { p: "La página no se actualiza sola: pulsa Refrescar para volver a leer los ficheros del colector." },
    ],
  },

  // ---------------------------------------------------------------- Uso
  {
    id: "consultas", section: "uso", term: "Consultas",
    short: "Número de llamadas a la API del modelo (eventos api_request) en el periodo. Incluye las internas, como subagentes o títulos de sesión.",
    body: [
      { p: "Una consulta es una petición de Claude Code a la API del modelo. Cada una genera un evento claude_code.api_request con el modelo, los tokens, el coste y la duración." },
      { h: "Cómo se calcula" },
      { p: "Se cuentan los eventos api_request cuya fecha está en el rango. El dato secundario «por día activo» divide ese total entre los días que tienen al menos una consulta, no entre todos los días del rango." },
      { h: "Cómo interpretarlo" },
      { p: "No equivale a mensajes escritos por la persona. Un solo prompt puede generar varias consultas: el agente encadena llamadas mientras usa herramientas, lanza subagentes o genera sugerencias. Para ver cuántas son de cada tipo, mira el origen de consulta en el Análisis extendido." },
      { h: "Ejemplo" },
      { p: "Escribes un prompt, Claude lee 3 archivos y edita 1: eso suele dar 4 o 5 consultas, más alguna interna (título de sesión, sugerencia de siguiente prompt)." },
    ],
  },
  {
    id: "sesiones", section: "uso", term: "Sesiones",
    short: "Conversaciones distintas de Claude Code (valores distintos de session.id) con al menos una consulta en el periodo.",
    body: [
      { p: "Una sesión es una conversación de Claude Code: se abre al iniciar Claude (en la terminal o en un panel de VS Code) y dura hasta que se cierra o se empieza una nueva." },
      { h: "Cómo se calcula" },
      { p: "Se cuentan los session.id distintos que aparecen en los eventos api_request del rango. Si no hubiera ninguno, se usa la suma de la métrica claude_code.session.count." },
      { p: "El dato secundario indica cuántos días del rango tienen actividad." },
      { h: "Limitaciones" },
      { p: "Cada ejecución no interactiva (claude -p) y cada subagente en segundo plano cuenta como sesión propia, así que en entornos con mucha automatización el número sube sin que haya más personas trabajando." },
    ],
  },
  {
    id: "tiempo-activo", section: "uso", term: "Tiempo activo",
    short: "Tiempo real de uso según la métrica active_time: «usuario» es la persona interactuando y «CLI» es Claude trabajando.",
    body: [
      { p: "Procede de la métrica claude_code.active_time.total, en segundos, que Claude Code envía con el atributo type:" },
      { list: [
        "type=user: tiempo en que la persona interactúa (escribe, lee o responde a una petición de permiso).",
        "type=cli: tiempo en que Claude está trabajando (esperando al modelo o ejecutando herramientas).",
      ] },
      { h: "Cómo se calcula" },
      { p: "Se suman los puntos de la métrica de cada día del rango. El total es la suma de ambos tipos." },
      { h: "Cómo interpretarlo" },
      { p: "Es el mejor indicador disponible de cuánto tiempo se dedica a trabajar con IA. No incluye el tiempo en que la ventana está abierta pero sin actividad." },
      { h: "Limitaciones" },
      { p: "Las ejecuciones no interactivas (claude -p) solo registran tiempo de CLI. Otras herramientas de IA (Copilot, ChatGPT…) no aparecen aquí." },
    ],
  },
  {
    id: "modelos", section: "uso", term: "Modelos",
    short: "Modelo de lenguaje que atendió cada consulta (atributo model del evento api_request).",
    body: [
      { p: "Cada evento api_request indica el modelo usado, por ejemplo claude-opus-5-5, claude-sonnet-5-5 o claude-haiku-5-5." },
      { h: "Cómo interpretarlo" },
      { list: [
        "Los modelos grandes (Opus) cuestan más por token y suelen usarse para el trabajo principal.",
        "Los pequeños (Haiku) son baratos y rápidos; Claude Code los usa también para tareas internas, como generar el título de la sesión.",
        "Un reparto con mucho Opus en tareas sencillas es una oportunidad de ahorro.",
      ] },
      { p: "Cada modelo tiene siempre el mismo color en todas las gráficas." },
    ],
  },
  {
    id: "origen-consulta", section: "uso", term: "Origen de consulta",
    short: "Qué parte de Claude Code lanzó la consulta (atributo query_source): la conversación principal, un subagente, una sugerencia…",
    body: [
      { p: "El atributo query_source del evento api_request indica quién originó la llamada. Valores observados en los datos recogidos:" },
      { list: [
        "sdk: consulta lanzada a través del SDK, que es como se conectan la extensión de VS Code y las ejecuciones con claude -p.",
        "agent:builtin:fork (u otros agent:…): consultas de un subagente.",
        "prompt_suggestion: sugerencia automática del siguiente prompt.",
        "generate_session_title: generación del título de la sesión.",
      ] },
      { p: "Pueden aparecer otros valores según la versión de Claude Code. Los que no tienen valor se muestran como «—»." },
      { h: "Cómo interpretarlo" },
      { p: "Sirve para separar el trabajo que pide la persona del coste de fondo (sugerencias, títulos) y del uso de subagentes." },
    ],
  },
  {
    id: "effort", section: "uso", term: "Effort (esfuerzo)",
    short: "Nivel de esfuerzo de razonamiento con que se pidió la respuesta (atributo effort), por ejemplo low, medium o high.",
    body: [
      { p: "Claude Code indica en cada api_request el nivel de esfuerzo solicitado al modelo. Más esfuerzo suele significar respuestas más elaboradas, más tokens de salida y más latencia." },
      { p: "En los datos recogidos hasta ahora el valor habitual es medium. Si en algún momento cambia, se puede comparar coste y latencia por nivel en el Análisis extendido." },
    ],
  },

  // ---------------------------------------------------------------- Coste y tokens
  {
    id: "coste", section: "coste", term: "Coste",
    short: "El panel distingue el valor equivalente API (tokens × tabla de precios) del coste real (lo que se paga: cuota de suscripción o consumo por API).",
    body: [
      { p: "Cada evento api_request trae los tokens de la consulta (entrada, salida, lectura y escritura de caché) y cost_usd, el coste que estima Claude Code. El panel calcula su propio coste con la tabla de precios de Ajustes y lo usa en todas las vistas." },
      { h: "Dos cifras distintas" },
      { list: [
        "Valor equivalente API: lo que costaría ese uso pagando por tokens. Es la cifra de las gráficas de coste por día, modelo o sesión.",
        "Coste real: lo que se paga de verdad. Para quien tiene suscripción es la cuota prorrateada; para quien paga por API, el valor equivalente API.",
      ] },
      { h: "Cómo se calcula el valor de una consulta" },
      { list: [
        "Tokens de entrada × precio de entrada + tokens de salida × precio de salida.",
        "Lectura de caché × precio de lectura.",
        "Escritura de caché a 5 minutos y a 1 hora, cada una a su precio. Si el evento no trae el desglose, toda la escritura se cobra a 5 minutos.",
        "Todo dividido entre un millón, porque los precios son por millón de tokens (MTok).",
        "Si el prompt (entrada + caché) supera el umbral de contexto largo del modelo, se usa el tramo caro. Hoy solo lo tiene Claude Haiku 5.5, por encima de 100 000 tokens.",
        "En modo rápido (speed = fast) se multiplica por el factor del modelo.",
      ] },
      { h: "Cuándo se usa el cálculo de Claude Code" },
      { p: "Si el modelo no está en la tabla o le falta algún precio («sin confirmar»), esa consulta usa cost_usd de Claude Code. El análisis extendido lo marca en la columna Precio." },
      { h: "Limitaciones" },
      { list: [
        "No refleja descuentos, créditos incluidos en el plan, precios negociados ni el recargo de 1,1× por inferencia solo en EE. UU.",
        "Bedrock y Vertex tienen sus propios precios: si se usan, cámbialos en Ajustes.",
      ] },
    ],
  },
  {
    id: "valor-api", section: "coste", term: "Valor equivalente API",
    short: "Lo que costaría el uso registrado pagando por tokens a precio de API, según la tabla de precios de Ajustes.",
    body: [
      { p: "Es la suma del coste calculado de cada consulta del rango (ver «Coste»). Responde a: «si todo esto se hubiera pagado por API, ¿cuánto sería?»." },
      { h: "Para qué sirve" },
      { list: [
        "Comparar usuarios, modelos y sesiones con la misma vara, tengan suscripción o no.",
        "Ver si una suscripción compensa: si el valor consumido supera la cuota, la suscripción sale a cuenta.",
        "Estimar el presupuesto si la empresa pasara a pagar por API.",
      ] },
      { h: "Comparación con Claude Code" },
      { p: "Con los precios oficiales coincide con la suma de cost_usd de Claude Code. Si cambias precios en Ajustes, la diferencia se ve en la columna «Coste (Claude Code)» del análisis extendido." },
    ],
  },
  {
    id: "coste-real", section: "coste", term: "Coste real",
    short: "Lo que se paga en el periodo: cuota prorrateada para quien tiene suscripción y consumo a precio de API para quien paga por tokens.",
    body: [
      { p: "Cada usuario tiene un modo de facturación. Por defecto se deduce del atributo anthropic.plan que envía Claude Code (pro, max, team, enterprise…); en Ajustes → Facturación por usuario se puede fijar a mano." },
      { h: "Cómo se calcula" },
      { list: [
        "Suscripción: cuota mensual × 12 / 365 por cada día del rango. Se cuenta desde el primer día con datos de ese usuario, o desde el inicio del rango si es posterior, hasta hoy o hasta el final del rango.",
        "Pago por API: el valor equivalente API de sus consultas.",
        "Planes con «+ API» (Enterprise): la cuota prorrateada más el valor de sus consultas.",
      ] },
      { h: "Ejemplo" },
      { p: "Pro a 20 USD/mes durante 7 días: 20 × 12 / 365 × 7 ≈ 4,60 USD, aunque el valor de lo consumido sea 40 USD." },
      { h: "Limitaciones" },
      { list: [
        "No sabe cuándo se dio de alta cada licencia: usa el primer día con telemetría. Las licencias sin uso no aparecen.",
        "Con filtros por modelo, origen o sesión no se puede repartir la cuota, así que el coste real solo se muestra para todos los datos o por usuario.",
        "La cuota es la del pago mensual. Si pagáis anualmente, edita el importe en Planes.",
      ] },
    ],
  },
  {
    id: "precios-modelo", section: "coste", term: "Precios por modelo",
    short: "Tabla en USD por millón de tokens (entrada, salida, lectura y escritura de caché) que el panel usa para calcular el valor de cada consulta.",
    body: [
      { p: "Se edita en Ajustes y se guarda en el servidor, en pricing.json, para que todo el que use el panel vea las mismas cifras. Los valores oficiales están en pricing.defaults.json y se pueden restaurar con un botón." },
      { h: "Columnas" },
      { list: [
        "Entrada y Salida: tokens normales.",
        "Caché lectura: tokens servidos desde la caché de prompts (mucho más baratos).",
        "Caché esc. 5 min y 1 h: tokens escritos en la caché, con su duración.",
        "× rápido: multiplicador del modo rápido. La caché se multiplica igual.",
        "Contexto largo: algunos modelos tienen un segundo tramo cuando el prompt supera un umbral.",
      ] },
      { h: "Estados" },
      { list: [
        "Oficial: igual que pricing.defaults.json.",
        "Modificado: se ha cambiado algún precio (por ejemplo, un precio negociado o de Bedrock).",
        "Propio: modelo que no está en los precios oficiales.",
        "Sin confirmar: falta algún precio. Ese modelo usa cost_usd de Claude Code.",
      ] },
      { h: "Origen de los precios oficiales" },
      { p: "Página de precios de Anthropic (platform.claude.com/docs/en/about-claude/pricing), consultada el 5 de diciembre de 2026. Cada fila guarda su fuente y fecha." },
    ],
  },
  {
    id: "planes-suscripcion", section: "coste", term: "Planes de suscripción",
    short: "Cuota fija en USD por persona y mes de cada plan (Pro, Max, Ultra, Team, Enterprise) para calcular el coste real.",
    body: [
      { p: "Los importes por defecto son los publicados en claude.com/pricing con pago mensual, consultados el 5 de diciembre de 2026. Se editan en Ajustes → Planes de suscripción." },
      { list: [
        "Pro: 20 USD/mes (17 con pago anual).",
        "Max: 100 USD/mes. Ultra: 200 USD/mes.",
        "Team: 25 USD por puesto estándar y 125 por puesto premium (20 y 100 con pago anual).",
        "Enterprise: 20 USD por puesto y mes más el uso a precio de API (marcado «+ API»).",
      ] },
      { h: "Plan detectado" },
      { p: "Claude Code envía el tipo de cuenta en anthropic.plan. La correspondencia con estos planes está en plan_map, dentro de pricing.json. Como Team no distingue puesto estándar de premium, se asume estándar: cámbialo por usuario si hace falta." },
      { h: "Limitaciones" },
      { p: "Los planes tienen límites de uso que la telemetría no muestra, y algunos incluyen créditos de API. El panel no los descuenta." },
    ],
  },
  {
    id: "comparativa-planes", section: "coste", term: "Cuota frente a valor consumido",
    short: "Compara lo que cuesta la suscripción de un usuario con lo que valdría su uso a precio de API, normalizado a 30 días.",
    body: [
      { p: "En el panel lateral de Usuarios se comparan, para el periodo elegido y llevados a 30 días:" },
      { list: [
        "Cuota del plan: el importe mensual.",
        "Valor consumido: valor equivalente API ÷ días facturados × 30.",
      ] },
      { h: "Cómo leer el resultado" },
      { list: [
        "Valor consumido menor que la cuota: pagando por API saldría más barato.",
        "Valor consumido mayor que la cuota: la suscripción compensa. El panel indica cuántas veces.",
        "Errores 429 (límite de uso alcanzado): el plan se le queda corto; conviene valorar un plan superior.",
        "Para quien paga por API, se compara su consumo con las cuotas de los planes para ver si le saldría a cuenta una suscripción.",
      ] },
      { h: "Limitaciones" },
      { p: "Con pocos días de datos la normalización a 30 días exagera los picos. Úsalo con al menos 2–4 semanas de uso." },
    ],
  },
  {
    id: "tokens", section: "coste", term: "Tokens por tipo",
    short: "Los tokens son las unidades de texto que procesa el modelo. Se separan en entrada, salida, escritura en caché y lectura de caché.",
    body: [
      { p: "Un token es un fragmento de texto, de media unos 3–4 caracteres. Las APIs cobran por token y distinguen cuatro tipos, que vienen en cada api_request:" },
      { list: [
        "input_tokens: entrada nueva, no cacheada.",
        "output_tokens: texto que genera el modelo.",
        "cache_creation_tokens: entrada que se guarda en caché para reutilizarla.",
        "cache_read_tokens: entrada reutilizada desde la caché, mucho más barata.",
      ] },
      { p: "En un agente como Claude Code cada consulta reenvía el contexto completo de la conversación, así que la lectura de caché suele ser con diferencia el volumen mayor." },
    ],
  },
  {
    id: "tokens-entrada", section: "coste", term: "Tokens de entrada",
    short: "Suma de input_tokens: entrada nueva enviada al modelo, sin contar la leída o escrita en caché.",
    body: [
      { p: "Suma del atributo input_tokens de las consultas del rango." },
      { p: "No incluye el contexto reutilizado (cache_read_tokens) ni el que se guarda en caché (cache_creation_tokens). Por eso suele ser un número pequeño comparado con el total procesado." },
    ],
  },
  {
    id: "tokens-salida", section: "coste", term: "Tokens de salida",
    short: "Suma de output_tokens: texto generado por el modelo (respuestas, código, llamadas a herramientas).",
    body: [
      { p: "Suma del atributo output_tokens de las consultas del rango. El dato secundario es la media por consulta." },
      { p: "Son los tokens más caros por unidad. Un aumento fuerte suele indicar respuestas más largas, generación de mucho código o niveles de esfuerzo altos." },
    ],
  },
  {
    id: "cache", section: "coste", term: "Caché",
    short: "Porcentaje de la entrada que se leyó de la caché: lectura ÷ (entrada + lectura + escritura). Cuanto más alto, más barato.",
    body: [
      { p: "La caché de prompts permite reutilizar el contexto ya enviado (instrucciones del sistema, archivos leídos, historial) sin pagarlo entero de nuevo." },
      { h: "Cómo se calcula" },
      { code: "ratio = cache_read ÷ (input + cache_read + cache_creation)" },
      { p: "El dato secundario muestra los tokens leídos de la caché y los escritos en ella." },
      { h: "Cómo interpretarlo" },
      { list: [
        "Por encima del 80–90 % es lo normal en conversaciones largas de Claude Code.",
        "Un ratio bajo indica muchas sesiones cortas o cambios de contexto frecuentes: cada sesión nueva tiene que escribir su caché desde cero.",
        "Escribir en caché cuesta algo más que la entrada normal; leer cuesta mucho menos.",
      ] },
    ],
  },

  // ---------------------------------------------------------------- Rendimiento
  {
    id: "latencia", section: "rendimiento", term: "Latencia (media y p95)",
    short: "Duración de cada consulta (duration_ms), desde que se envía hasta que termina la respuesta. p95: el 95 % de las consultas tardó menos.",
    body: [
      { p: "Cada api_request incluye duration_ms: el tiempo total de la llamada, incluida la generación completa de la respuesta." },
      { h: "Cómo se calcula" },
      { list: [
        "Media: promedio de duration_ms de las consultas del rango (se ignoran las de duración 0).",
        "p95: percentil 95, con interpolación lineal. El 5 % de las consultas más lentas queda por encima.",
      ] },
      { h: "Cómo interpretarlo" },
      { p: "La latencia depende sobre todo de cuántos tokens de salida se generan y del modelo. La media se ve muy afectada por unas pocas consultas largas; el p95 describe mejor la experiencia en los peores casos." },
    ],
  },
  {
    id: "ttft", section: "rendimiento", term: "TTFT",
    short: "Time To First Token: tiempo desde que se envía la consulta hasta que llega el primer token de la respuesta (ttft_ms).",
    body: [
      { p: "Es el tiempo de espera percibido antes de que empiece a aparecer la respuesta. Viene en el atributo ttft_ms del api_request." },
      { h: "Cómo se calcula" },
      { p: "Media de ttft_ms de las consultas que lo traen (mayor que 0)." },
      { h: "Cómo interpretarlo" },
      { p: "Un TTFT alto con latencia normal suele deberse a un contexto muy grande o a carga del proveedor. Uno bajo con latencia alta indica respuestas largas." },
    ],
  },
  {
    id: "errores-api", section: "rendimiento", term: "Errores de API",
    short: "Llamadas al modelo que fallaron (eventos api_error): límites de uso, sobrecarga, errores de red…",
    body: [
      { p: "Cada fallo de una llamada al modelo genera un evento claude_code.api_error con el código de estado, el mensaje, el modelo y la duración." },
      { p: "Si hay errores en el periodo, el Resumen muestra un aviso y el detalle se consulta en el Análisis extendido." },
      { h: "Cómo interpretarlo" },
      { list: [
        "429: se alcanzó un límite de uso. Si se repite, puede hacer falta otro plan o repartir mejor el uso.",
        "529 u overloaded: el proveedor está saturado; Claude Code reintenta solo.",
        "Errores de red: problemas de conexión o de proxy en la empresa.",
      ] },
    ],
  },

  // ---------------------------------------------------------------- Productividad
  {
    id: "lineas-codigo", section: "productividad", term: "Líneas de código",
    short: "Líneas añadidas y eliminadas por Claude Code en los archivos (métrica lines_of_code.count). Solo aparece cuando hay ediciones.",
    body: [
      { p: "Procede de la métrica claude_code.lines_of_code.count, con el atributo type=added o type=removed." },
      { h: "Cómo interpretarlo" },
      { list: [
        "Mide volumen de cambios, no calidad ni valor: una refactorización buena puede eliminar más de lo que añade.",
        "Solo cuenta las ediciones hechas por Claude Code y aceptadas; no las que la persona escribe a mano.",
      ] },
      { p: "Si en el periodo no hubo ediciones, el valor es 0 porque la métrica no se llega a enviar." },
    ],
  },
  {
    id: "commits", section: "productividad", term: "Commits",
    short: "Commits de git creados por Claude Code (métrica commit.count). No cuenta los que se hacen fuera de Claude.",
    body: [
      { p: "Procede de la métrica claude_code.commit.count. Solo cuenta los commits que crea Claude Code; los que la persona hace desde la terminal o desde VS Code no aparecen." },
      { p: "Para medir el impacto real sobre el código conviene cruzarlo con el historial de git, por ejemplo buscando la línea Co-Authored-By que Claude añade a sus commits." },
    ],
  },
  {
    id: "pull-requests", section: "productividad", term: "Pull requests",
    short: "Pull requests creadas por Claude Code (métrica pull_request.count).",
    body: [
      { p: "Procede de la métrica claude_code.pull_request.count. Se incrementa cuando Claude Code crea una pull request, normalmente con la CLI de GitHub." },
      { p: "Igual que con los commits, no cuenta las pull requests creadas a mano." },
    ],
  },

  // ---------------------------------------------------------------- Previsión
  {
    id: "prevision", section: "prevision", term: "Previsión de gasto",
    short: "Proyección del coste (o tokens) futuro con una regresión lineal sobre el histórico diario, con banda de incertidumbre del 80 %.",
    body: [
      { p: "La vista Previsión usa todo el histórico recogido (no el filtro de fechas de la cabecera), limitado a la ventana que elijas: 28 días, 90 días o 1 año." },
      { h: "Cómo se calcula" },
      { list: [
        "Serie diaria: el valor de cada día del histórico; los días sin uso cuentan como 0.",
        "Tendencia: regresión lineal por mínimos cuadrados sobre esa serie. La proyección es esa recta prolongada hacia el futuro, sin bajar de 0.",
        "Media móvil de 7 días: suaviza los picos para ver la tendencia reciente.",
        "Banda: intervalo de predicción aproximado del 80 % (±1,28 errores típicos). Se ensancha al alejarse del histórico.",
      ] },
      { h: "Limitaciones" },
      { list: [
        "Con menos de 7 días de datos la previsión es solo orientativa; el panel lo avisa.",
        "Una recta no capta estacionalidad (fines de semana, vacaciones) ni cambios bruscos, como incorporar un equipo nuevo.",
        "Hereda las limitaciones del coste: el valor equivalente API usa la tabla de precios, y el coste real suma las cuotas prorrateadas día a día, también los días sin uso.",
      ] },
    ],
  },

  // ---------------------------------------------------------------- Usuarios
  {
    id: "seudonimo", section: "usuarios", term: "Seudónimo de usuario",
    short: "Identificador estable que sustituye al email de cada persona, para analizar el uso por usuario sin mostrar quién es.",
    body: [
      { p: "Los eventos de Claude Code incluyen la cuenta de quien los genera (user.email, user.account_uuid). El panel muestra a cada persona con un seudónimo del tipo usr-1a2b3c4d en lugar del email. En Ajustes se puede elegir entre seudónimo y email completo; el cambio se aplica al momento." },
      { h: "Cómo se calcula" },
      { p: "El servidor toma el email (o, si no hay, el account_uuid o el user.id), le añade una sal aleatoria guardada en data/.salt y calcula un hash SHA-256. Los 8 primeros caracteres forman el seudónimo. La misma persona tiene siempre el mismo seudónimo mientras no se borre data/.salt." },
      { h: "Para qué sirve" },
      { list: [
        "Comparar adopción e intensidad de uso entre personas sin exponer identidades.",
        "Compartir capturas o informes del panel con menos riesgo.",
      ] },
      { h: "Limitaciones" },
      { list: [
        "Un seudónimo no es anonimato: quien tenga acceso a los ficheros de data/ puede relacionarlo con la persona.",
        "Ocultar el email es solo una opción de presentación: el servidor sigue enviando al navegador la relación entre seudónimo y email (solo en este equipo, 127.0.0.1).",
        "Con autenticación por API key puede no venir el email; en ese caso conviene añadir un identificador propio con OTEL_RESOURCE_ATTRIBUTES.",
      ] },
    ],
  },
  {
    id: "proyecto", section: "usuarios", term: "Proyecto y nombre ficticio",
    short: "Repositorio en el que se trabajaba. Se muestra con un nombre ficticio; el uso sin repositorio aparece como «Sin proyecto».",
    body: [
      { p: "Cuando la telemetría incluye el repositorio (atributo vcs.repository.name), el panel agrupa el uso por proyecto. Cada proyecto recibe un nombre ficticio por orden de primera aparición y lo conserva. En Ajustes, en el panel local, se puede elegir entre el nombre ficticio y el nombre real del repositorio." },
      { h: "Cómo se asigna" },
      { p: "La correspondencia se guarda en data/projects.json. Hay 100 nombres; si se agotan, se repiten con el sufijo -v2, -v3…" },
      { h: "Privacidad" },
      { list: [
        "El panel público solo recibe nombres ficticios: ni nombre real, ni propietario, ni URL, ni proveedor del repositorio.",
        "El propietario y la URL tampoco se muestran en el panel local.",
      ] },
      { h: "Limitaciones" },
      { list: [
        "El uso anterior a activar el atributo, o en carpetas sin repositorio remoto, aparece como «Sin proyecto».",
        "El coste real (cuota del plan) no se reparte por proyecto: el desglose usa el valor equivalente API.",
        "Si se borra data/projects.json, los nombres ficticios pueden cambiar.",
      ] },
    ],
  },
  {
    id: "privacidad", section: "usuarios", term: "Privacidad y uso responsable",
    short: "Los datos permiten ver el uso por persona. En una empresa hay que informar antes y publicar preferiblemente datos agregados.",
    body: [
      { p: "La telemetría de Claude Code registra quién usa la herramienta, cuánto y, si se activa, qué escribe. En España, monitorizar la actividad de los trabajadores exige informarles antes a ellos y a su representación, y cumplir el RGPD (finalidad y proporcionalidad)." },
      { h: "Recomendaciones" },
      { list: [
        "Definir y comunicar la finalidad: diagnóstico y estrategia, no evaluación individual.",
        "Usar seudónimos y publicar los informes agregados por equipo (mínimo unas 5 personas por grupo).",
        "No activar el registro del texto de los prompts salvo acuerdo expreso.",
        "Limitar quién accede a data/ y rotar o borrar los datos antiguos.",
      ] },
      { p: "El servidor del panel quita de los eventos el email y los identificadores de cuenta, y envía aparte la relación seudónimo → email para que Ajustes pueda mostrarlo. Solo escucha en este equipo (127.0.0.1)." },
    ],
  },

  // ---------------------------------------------------------------- Prompts
  {
    id: "prompts", section: "prompts", term: "Prompts registrados",
    short: "Mensajes escritos por la persona (eventos user_prompt). El texto solo se guarda si OTEL_LOG_USER_PROMPTS=1; si no, solo la longitud.",
    body: [
      { p: "Cada mensaje enviado a Claude Code genera un evento claude_code.user_prompt con su longitud (prompt_length). El texto llega como <REDACTED> salvo que se active OTEL_LOG_USER_PROMPTS=1." },
      { p: "También aparecen como prompts algunos mensajes que no escribe una persona, como los avisos automáticos de tareas en segundo plano." },
      { h: "Nube de palabras (experimental)" },
      { list: [
        "Se pasa el texto a minúsculas, se quitan URLs, código y palabras vacías en español e inglés.",
        "El tamaño de cada palabra es su frecuencia.",
        "El color indica un tema (depuración, tests, refactorización, documentación, infraestructura, frontend, datos…) detectado con una lista fija de palabras clave, no con un modelo de lenguaje.",
      ] },
    ],
  },
  {
    id: "otel-log-user-prompts", section: "prompts", term: "OTEL_LOG_USER_PROMPTS",
    short: "Variable que hace que Claude Code envíe el texto completo de los prompts. Por defecto está desactivada.",
    body: [
      { p: "Con OTEL_LOG_USER_PROMPTS=1 en el bloque env del settings.json, el texto de cada prompt viaja al colector y se guarda en data/logs.jsonl sin cifrar." },
      { h: "Riesgos" },
      { list: [
        "Los prompts pueden contener código, datos de clientes, credenciales o información personal.",
        "Solo afecta a los prompts escritos después de activarla y en sesiones nuevas o recargadas.",
      ] },
      { p: "Se puede generar la configuración desde la vista Configuración del panel." },
    ],
  },

  // ---------------------------------------------------------------- Colector
  {
    id: "colector", section: "colector", term: "Colector OpenTelemetry",
    short: "Contenedor Docker que recibe la telemetría por OTLP/gRPC en 127.0.0.1:4317 y la escribe en data/*.jsonl.",
    body: [
      { p: "Es una instancia de otel/opentelemetry-collector-contrib definida en docker-compose.yml y configurada en otel-config.yaml. Escucha solo en este equipo y añade los datos al final de los ficheros (append), sin borrarlos al reiniciar." },
      { h: "Acciones desde el panel" },
      { list: [
        "Arrancar: docker compose up -d.",
        "Pausar y Reanudar: congela el contenedor sin pararlo. Mientras está pausado, la telemetría que llega se pierde.",
        "Parar y Reiniciar: detiene o reinicia el contenedor.",
        "Rotar datos: mueve los ficheros actuales a data/archive/<fecha>/ y empieza unos nuevos. No borra nada, pero los datos archivados dejan de verse en el panel.",
      ] },
    ],
  },
  {
    id: "telemetria", section: "colector", term: "Configuración de la telemetría",
    short: "Variables de entorno de Claude Code (en settings.json) que activan la telemetría y dicen adónde enviarla.",
    body: [
      { p: "Se definen en el bloque env de ~/.claude/settings.json (para un usuario) o de /etc/claude-code/managed-settings.json (impuesta por la empresa, no se puede desactivar)." },
      { list: [
        "CLAUDE_CODE_ENABLE_TELEMETRY=1: activa la telemetría.",
        "OTEL_METRICS_EXPORTER y OTEL_LOGS_EXPORTER: otlp para enviarlas al colector.",
        "OTEL_EXPORTER_OTLP_PROTOCOL y OTEL_EXPORTER_OTLP_ENDPOINT: protocolo (grpc o http) y dirección del colector.",
        "OTEL_RESOURCE_ATTRIBUTES: etiquetas propias, como department=… o team=…, para agrupar.",
        "OTEL_LOG_USER_PROMPTS: guardar el texto de los prompts.",
      ] },
      { p: "La configuración se aplica a las sesiones que se abren después de cambiarla. La vista Configuración genera el bloque listo para pegar." },
    ],
  },
];

const BY_ID = new Map(CONCEPTS.map((c) => [c.id, c]));
export function concept(id) { return BY_ID.get(id); }
