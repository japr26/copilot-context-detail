// Fase 3: capa de internacionalización ES/EN.
// La fuente canónica de los textos es el español (idioma por defecto); este módulo
// traduce etiquetas, notas, avisos y mensajes dinámicos al inglés sin tocar los
// datos de la sesión (nombres de herramientas, skills, modelos o rutas).
//
// `translate` se usa en el servidor (modelo) y en el navegador (renderer). Las
// plantillas con marcadores `{0}`, `{1}`… se compilan a expresiones regulares
// ancladas para traducir textos ya interpolados.

export const DEFAULT_LANG = "es";
export const SUPPORTED_LANGS = Object.freeze(["es", "en"]);

export function normalizeLang(value) {
    return value === "en" ? "en" : DEFAULT_LANG;
}

const EN_EXACT = {
    // ── Shell / transporte ───────────────────────────────────────────────
    "solo lectura": "read-only",
    "Conectando…": "Connecting…",
    "En vivo": "Live",
    "Sin conexión": "Disconnected",
    "SSE no soportado": "SSE not supported",
    "Reconectando…": "Reconnecting…",
    "Exportar": "Export",
    "Actualizar": "Refresh",
    "Exportando…": "Exporting…",
    "Actualizando…": "Refreshing…",
    "Exportado ({0} B)": "Exported ({0} B)",
    "Snapshot exportado": "Snapshot exported",
    "Guardar una copia del snapshot saneado en la carpeta de evidencia": "Save a copy of the sanitized snapshot to the evidence folder",
    "Volver a consultar las APIs locales y el histórico events.jsonl": "Query the local APIs and events.jsonl history again",
    "Cambiar la base de medición": "Change the measurement basis",
    "Distribución del contexto": "Context distribution",
    "Franja de contexto": "Context strip",
    "Solo lectura · sin peticiones al modelo · datos locales de la sesión": "Read-only · no model requests · local session data",
    "Más información": "More information",
    "Context detail": "Context detail",
    "Idioma": "Language",
    "Cambiar a English": "Switch to English",
    "Cambiar a español": "Switch to Spanish",
    "Idioma: español. Cambiar a English": "Language: Spanish. Switch to English",
    "Idioma: inglés. Cambiar a español": "Language: English. Switch to Spanish",
    "EN": "EN",
    "ES": "ES",

    // ── Bases y familias (modelo) ────────────────────────────────────────
    "Ventana actual": "Current window",
    "Ventana": "Window",
    "Última llamada": "Last call",
    "Sistema": "System",
    "Herramientas": "Tools",
    "Mensajes": "Messages",
    "Prompt del sistema": "System prompt",
    "Instrucciones personalizadas": "Custom instructions",
    "Definiciones del sistema": "System definitions",
    "Definiciones MCP": "MCP definitions",
    "Llamadas y resultados": "Calls and results",
    "Conversación y otros": "Conversation and others",
    "Skills": "Skills",
    "Reserva de salida / búfer": "Output reserve / buffer",
    "Espacio libre": "Free space",
    "Sistema / plugins": "System / plugins",
    "Total medido por el runtime: session.usage_info.currentTokens en vivo o metadata.contextInfo.totalTokens. El desglose reescala la composición de getContextAttribution por un único factor para que las familias sumen ese total medido.":
        "Total measured by the runtime: session.usage_info.currentTokens live or metadata.contextInfo.totalTokens. The breakdown rescales the getContextAttribution composition by a single factor so the families add up to that measured total.",
    "Total = inputTokens de la última llamada principal al proveedor (incluye lecturas y escrituras de caché). El desglose reescala la composición de getContextAttribution; las filas son un reparto estimado.":
        "Total = inputTokens of the last main provider call (includes cache reads and writes). The breakdown rescales the getContextAttribution composition; rows are an estimated distribution.",
    "Prompt del sistema e instrucciones personalizadas. Es el coste fijo que se reenvía en cada petición.":
        "System prompt and custom instructions. Fixed cost re-sent on every request.",
    "Definiciones de herramientas (sistema + MCP activas) y llamadas/resultados de herramientas atribuidos por kind=tool, que se recortan de Mensajes.":
        "Tool definitions (active system + MCP) and tool calls/results attributed via kind=tool, which are cut out of Messages.",
    "Conversación y otros, más las skills atribuidas por kind=skill. Las llamadas/resultados de herramientas salen de este bucket hacia Herramientas.":
        "Conversation and others, plus skills attributed via kind=skill. Tool calls/results leave this bucket into Tools.",
    "Instrucciones permanentes que el runtime envía antes de la conversación (identidad, reglas de herramientas, etc.).":
        "Permanent instructions the runtime sends before the conversation (identity, tool rules, etc.).",
    "Bloque de instrucciones personalizadas que el runtime separa del prompt base.":
        "Custom instructions block that the runtime separates from the base prompt.",
    "Definiciones de herramientas no MCP incluidas en la petición (las diferidas no cuentan).":
        "Non-MCP tool definitions included in the request (deferred ones do not count).",
    "Definiciones de herramientas de servidores MCP activas en la petición (las diferidas no cuentan).":
        "MCP server tool definitions active in the request (deferred ones do not count).",
    "Tokens atribuidos por getContextAttribution a las llamadas y resultados de herramientas (kind=tool). Se recortan del bucket de mensajes para contarlos en Herramientas.":
        "Tokens attributed by getContextAttribution to tool calls and results (kind=tool). Cut from the messages bucket to count them in Tools.",
    "Resto del bucket de mensajes: lo que escribes, respuestas del agente, avisos y otros elementos no atribuidos a herramientas o skills.":
        "Rest of the messages bucket: what you type, agent replies, notices and other items not attributed to tools or skills.",
    "Skills invocadas/catálogo atribuidas por kind=skill. Viven dentro del bucket de mensajes, no son herramientas.":
        "Invoked/catalog skills attributed via kind=skill. They live inside the messages bucket; they are not tools.",

    // ── Fuentes (modelo / renderer) ──────────────────────────────────────
    "session.usage_info · en vivo": "session.usage_info · live",
    "metadata.contextInfo": "metadata.contextInfo",
    "getContextAttribution · total bruto": "getContextAttribution · raw total",
    "getContextAttribution · sin medición de ventana": "getContextAttribution · no window measurement",
    "assistant.usage · en vivo": "assistant.usage · live",
    "usage.getMetrics · última llamada": "usage.getMetrics · last call",
    "events.jsonl · session.usage_record": "events.jsonl · session.usage_record",
    "sin fuente": "no source",
    "sin dato": "no data",
    "session.usage_record · histórico local": "session.usage_record · local history",
    "events.jsonl (histórico local)": "events.jsonl (local history)",
    "usage.getMetrics": "usage.getMetrics",
    "assistant.usage en vivo": "assistant.usage live",
    "events.jsonl · solo lectura · experimental": "events.jsonl · read-only · experimental",
    "inputTokens incluye cacheReadTokens y cacheWriteTokens; hit = cacheReadTokens / inputTokens":
        "inputTokens includes cacheReadTokens and cacheWriteTokens; hit = cacheReadTokens / inputTokens",

    // ── Avisos y notas del modelo ────────────────────────────────────────
    "getContextAttribution no trajo tokens en categories; la composición queda vacía.":
        "getContextAttribution returned no tokens in categories; the composition is empty.",
    "Sin getContextAttribution: se sintetizó la composición desde metadata.contextInfo (sin filas por origen).":
        "No getContextAttribution: the composition was synthesized from metadata.contextInfo (no rows by origin).",
    "Sin getContextAttribution ni metadata.contextInfo utilizables: todavía no hay medición de contexto.":
        "No usable getContextAttribution or metadata.contextInfo: there is no context measurement yet.",
    "Sin pesos de definición para las herramientas activas; se repartió el presupuesto por igual.":
        "No definition weights for active tools; the budget was split evenly.",
    "Comparación informativa: la base Ventana actual usa contextInfo/usage_info como total medido y reescala la composición de getContextAttribution. Las diferencias observadas se documentan en el informe de Fase 0/1; no se mezclan buckets de ambas fuentes.":
        "Informative comparison: the Current window basis uses contextInfo/usage_info as the measured total and rescales the getContextAttribution composition. Observed differences are documented in the Phase 0/1 report; buckets from both sources are not mixed.",
    "Base Ventana actual: el total es la medición del runtime (usage_info en vivo o metadata.contextInfo). Las filas reparten ese total en las proporciones de getContextAttribution; los tokens por fila son estimados proporcionales.":
        "Current window basis: the total is the runtime measurement (usage_info live or metadata.contextInfo). Rows split that total in getContextAttribution proportions; per-row tokens are proportional estimates.",
    "Base Última llamada: el total es inputTokens de la última llamada principal al proveedor (incluye lecturas y escrituras de caché). Las filas son un reparto estimado de la atribución actual.":
        "Last call basis: the total is inputTokens of the last main provider call (includes cache reads and writes). Rows are an estimated distribution of the current attribution.",
    "session.usage_info es un evento efímero: solo está disponible mientras la extensión recibe eventos de la sesión.":
        "session.usage_info is an ephemeral event: it is only available while the extension receives session events.",
    "No hay assistant.usage en vivo; el total de la última llamada viene de usage.getMetrics().lastCallInputTokens. La caché por llamada se toma del último session.usage_record en events.jsonl (histórico local, solo lectura).":
        "No live assistant.usage; the last call total comes from usage.getMetrics().lastCallInputTokens. Per-call cache is taken from the last session.usage_record in events.jsonl (local history, read-only).",
    "No hay assistant.usage en vivo; el total de la última llamada viene de usage.getMetrics().lastCallInputTokens (sin desglose de caché por llamada).":
        "No live assistant.usage; the last call total comes from usage.getMetrics().lastCallInputTokens (no per-call cache breakdown).",
    "assistant.usage es un evento efímero; la caché de la última llamada solo se puede mostrar mientras está en vivo. Tras reabrir, el histórico local permite recuperarla.":
        "assistant.usage is an ephemeral event; the last-call cache can only be shown while it is live. After reopening, local history recovers it.",
    "No hay assistant.usage en vivo ni lastCallInputTokens en usage.getMetrics(); el total y la caché de la última llamada vienen de session.usage_record en events.jsonl (histórico local, solo lectura).":
        "No live assistant.usage and no lastCallInputTokens in usage.getMetrics(); the last call total and cache come from session.usage_record in events.jsonl (local history, read-only).",
    "El histórico local (events.jsonl) está desactivado en preferencias; la serie de crecimiento, el detalle de compactaciones y la caché tras reabrir no se consultan.":
        "Local history (events.jsonl) is disabled in preferences; the growth series, compaction detail and cache after reopening are not read.",
    "Histórico local: events.jsonl se lee en modo incremental y solo lectura; únicamente se extraen métricas numéricas y metadatos (nunca mensajes, resúmenes de compactación ni instrucciones). El formato es interno y el adaptador es experimental.":
        "Local history: events.jsonl is read incrementally and read-only; only numeric metrics and metadata are extracted (never messages, compaction summaries or instructions). The format is internal and the adapter is experimental.",
    "Sin ruta de events.jsonl": "No events.jsonl path",
    "Detalle de compactaciones desactivado junto con el histórico local; se muestra solo el contador de getContextAttribution().":
        "Compaction detail disabled along with local history; only the getContextAttribution() counter is shown.",
    "Detalle reconstruido de session.compaction_start/complete en events.jsonl (solo métricas; el resumen y las instrucciones personalizadas nunca se guardan).":
        "Detail reconstructed from session.compaction_start/complete in events.jsonl (metrics only; the summary and custom instructions are never stored).",
    "Sin eventos de compactación en el histórico local; se muestra solo el contador de getContextAttribution().":
        "No compaction events in local history; only the getContextAttribution() counter is shown.",

    // ── Franja / controles (renderer) ────────────────────────────────────
    "Base: {0}": "Basis: {0}",
    "Base: {0} · clic para cambiar": "Basis: {0} · click to change",
    "Esperando primera captura…": "Waiting for the first capture…",
    "Sin medición de contexto todavía": "No context measurement yet",
    "Captura en curso": "Capture in progress",
    "Caché": "Cache",
    "Última": "Last",
    "Caché de sesión": "Session cache",
    "Caché de sesión: cacheReadTokens / inputTokens ({0} / {1})": "Session cache: cacheReadTokens / inputTokens ({0} / {1})",
    "Caché de la última llamada (en vivo): {0} / {1}": "Last-call cache (live): {0} / {1}",
    "Caché de la última llamada (events.jsonl, histórico local): {0} / {1}":
        "Last-call cache (events.jsonl, local history): {0} / {1}",
    "Última llamada conocida por usage.getMetrics: input {0} tok (sin desglose de caché)":
        "Last call known from usage.getMetrics: input {0} tok (no cache breakdown)",
    "Modelo: {0}": "Model: {0}",
    "En vivo {0}": "Live {0}",
    "Actualizado {0}": "Updated {0}",
    "Última recogida completa: {0}": "Last full collection: {0}",
    "Base activa: {0}. {1}": "Active basis: {0}. {1}",
    "Cambiar a {0}": "Switch to {0}",
    " {0} no tiene medición disponible.": " {0} has no measurement available.",
    "{0} Clic para cambiar a {1}.": "{0} Click to switch to {1}.",
    "{0} (sin medición disponible ahora mismo)": "{0} (no measurement available right now)",
    "familia": "family",
    "reserva": "reserve",
    "libre": "free",
    "fila": "row",
    "{0} ({1}): {2} tok · {3} de la capacidad mostrada": "{0} ({1}): {2} tok · {3} of the displayed capacity",
    "{0}: ≈ {1} tok ({2} del total usado)": "{0}: ≈ {1} tok ({2} of the used total)",
    "≈ {0} / {1} tokens · base {2}": "≈ {0} / {1} tokens · basis {2}",

    // ── Ventana de contexto ──────────────────────────────────────────────
    "Ventana de contexto": "Context window",
    "Base de medición": "Measurement basis",
    "Fuente del total: {0} ({1})": "Total source: {0} ({1})",
    "Fuente del total: {0}": "Total source: {0}",
    "Composición reescalada ×{0} desde la atribución bruta ({1} tok) para sumar el total medido.":
        "Composition rescaled ×{0} from raw attribution ({1} tok) to match the measured total.",
    "El total es inputTokens de la última llamada principal: incluye lecturas y escrituras de caché.":
        "The total is inputTokens of the last main call: it includes cache reads and writes.",
    "Composición de la ventana según {0}": "Window composition by {0}",
    "Sin composición por origen disponible; se muestra solo el total medido.":
        "No composition by origin available; only the measured total is shown.",
    "limit − usado − búfer": "limit − used − buffer",
    "Búfer reservado": "Reserved buffer",
    "Reserva de salida / búfer del runtime": "Output reserve / runtime buffer",
    "Umbral compactación": "Compaction threshold",
    "Token count en el que arranca la compactación en segundo plano": "Token count at which background compaction starts",
    "Compactaciones": "Compactions",
    "histórico de la sesión": "session history",
    "Límite de la ventana (denominador)": "Window limit (denominator)",
    "Prompt token limit": "Prompt token limit",
    "Atribución bruta (getContextAttribution)": "Raw attribution (getContextAttribution)",
    "Diferencia ventana − atribución bruta": "Window − raw attribution difference",
    "La diferencia se concentra en el bucket de mensajes.": "The difference is concentrated in the messages bucket.",
    "Diferencia entre la medición del runtime y getContextAttribution.":
        "Difference between the runtime measurement and getContextAttribution.",
    "La diferencia entre metadata.contextInfo y getContextAttribution está solo en mensajes ({0} tok){1}. El total mostrado es el medido y la composición solo se reescala.":
        "The difference between metadata.contextInfo and getContextAttribution is only in messages ({0} tok){1}. The displayed total is the measured one and the composition is only rescaled.",
    "; el total en vivo (usage_info) difiere de contextInfo en {0} tok por el muestreo":
        "; the live total (usage_info) differs from contextInfo by {0} tok due to sampling",

    // ── Desglose ─────────────────────────────────────────────────────────
    "Desglose": "Breakdown",
    "Por familia y fila": "By family and row",
    "Las filas son participaciones proporcionales de la composición de getContextAttribution reescaladas al total medido de la base activa. El total es la medición; cada fila es un reparto estimado.":
        "Rows are proportional shares of the getContextAttribution composition rescaled to the measured total of the active basis. The total is the measurement; each row is an estimated distribution.",
    "Las filas provienen de la composición de getContextAttribution y suman el total medido.":
        "Rows come from the getContextAttribution composition and add up to the measured total.",
    "Sin composición por origen disponible en esta captura.": "No composition by origin available in this capture.",
    "≈ Filas estimadas: el total es la medición de la base activa; la composición de getContextAttribution se reescala por un único factor para que las familias sumen ese total.":
        "≈ Estimated rows: the total is the measurement of the active basis; the getContextAttribution composition is rescaled by a single factor so the families add up to that total.",
    "Filas medidas por getContextAttribution; las familias suman el total.":
        "Rows measured by getContextAttribution; families add up to the total.",
    "Herramientas = definiciones activas (sistema + MCP) + llamadas y resultados atribuidos (kind=tool), recortados de Mensajes. Mensajes incluye la conversación, otros avisos y las skills atribuidas.":
        "Tools = active definitions (system + MCP) + attributed calls and results (kind=tool), cut from Messages. Messages includes the conversation, other notices and attributed skills.",

    // ── Herramientas y MCP ───────────────────────────────────────────────
    "Herramientas y MCP": "Tools & MCP",
    "Definiciones activas = systemTools + mcpTools. Las llamadas/resultados provienen de las entradas kind=tool y se cuentan en la familia Herramientas. Las herramientas diferidas (deferLoading=true) quedan fuera de la ventana.":
        "Active definitions = systemTools + mcpTools. Calls/results come from kind=tool entries and are counted in the Tools family. Deferred tools (deferLoading=true) stay outside the window.",
    "Activas": "Active",
    "Diferidas": "Deferred",
    "Catálogo total": "Total catalog",
    "Herramientas (familia)": "Tools (family)",
    "{0} no MCP · {1} MCP": "{0} non-MCP · {1} MCP",
    "Herramientas con definición incluida en la petición": "Tools whose definition is included in the request",
    "{0} MCP · {1} no MCP · fuera de la ventana": "{0} MCP · {1} non-MCP · outside the window",
    "deferLoading=true; no entran en el total de contexto": "deferLoading=true; not included in the context total",
    "{0} con llamadas atribuidas": "{0} with attributed calls",
    "tools.getCurrentMetadata().tools.length": "tools.getCurrentMetadata().tools.length",
    "{0} del total · defs {1} + llamadas {2}": "{0} of total · defs {1} + calls {2}",
    "Suma de definiciones activas + llamadas/resultados; coincide con la familia Herramientas":
        "Sum of active definitions + calls/results; matches the Tools family",
    "{0} activas · {1} llamadas fuera del catálogo activo": "{0} active · {1} calls outside the active catalog",
    "{0} activas": "{0} active",
    "llamadas {0}": "calls {0}",
    "Herramienta": "Tool",
    "Llamadas": "Calls",
    "Total": "Total",
    "diferida": "deferred",
    "no activa": "inactive",
    "Árbol por servidor y herramienta ({0} grupos)": "Tree by server and tool ({0} groups)",
    "Herramienta diferida": "Deferred tool",
    "Servidor MCP": "MCP server",
    "Params": "Params",
    "Desc": "Desc",
    "Herramientas diferidas ({0}) · fuera de la ventana": "Deferred tools ({0}) · outside the window",
    "Las herramientas diferidas no suman en la ventana. Una herramienta que fue llamada pero ya no está en el catálogo activo aparece en el árbol con sus llamadas y sin definición.":
        "Deferred tools do not count toward the window. A tool that was called but is no longer in the active catalog appears in the tree with its calls and no definition.",

    // ── Skills e instrucciones ───────────────────────────────────────────
    "Skills e instrucciones": "Skills & instructions",
    "skills.list · instructions.getSources · instruction.update": "skills.list · instructions.getSources · instruction.update",
    "Skills disponibles en el catálogo, skills invocadas en la sesión y fuentes de instrucciones. Las skills atribuidas en el contexto (kind=skill) viven en el bucket de mensajes. De instruction.update solo se muestran metadatos, nunca el contenido.":
        "Skills available in the catalog, skills invoked in the session and instruction sources. Attributed skills in the context (kind=skill) live in the messages bucket. For instruction.update only metadata is shown, never the content.",
    "Skills disponibles": "Available skills",
    "Skills invocadas": "Invoked skills",
    "Skills atribuidas": "Attributed skills",
    "Fuentes de instrucciones": "Instruction sources",
    "{0} activas · {1} inactivas": "{0} enabled · {1} disabled",
    "skills.list(): catálogo completo": "skills.list(): full catalog",
    "skills.getInvoked()": "skills.getInvoked()",
    "Skills invocadas durante la sesión": "Skills invoked during the session",
    "{0} del total": "{0} of total",
    "Entradas kind=skill dentro de Mensajes": "kind=skill entries inside Messages",
    "0 archivos · {0} avisos runtime": "0 files · {0} runtime notices",
    "{0} avisos runtime": "{0} runtime notices",
    "sin archivos en esta sesión": "no files in this session",
    "instructions.getSources(): metadatos; el contenido nunca se guarda":
        "instructions.getSources(): metadata; content is never stored",
    "Skill en contexto": "Skill in context",
    "Origen": "Source",
    "Turno": "Turn",
    "No hay skills invocadas ni entradas kind=skill en la atribución actual.":
        "No invoked skills or kind=skill entries in the current attribution.",
    "otros": "others",
    "Skills disponibles ({0}) · por origen": "Available skills ({0}) · by origin",
    "inactiva": "disabled",
    "activa": "enabled",
    "Fuente de instrucciones": "Instruction source",
    "Tipo": "Type",
    "Ubicación": "Location",
    "Chars": "Chars",
    "Fuentes de instrucciones ({0})": "Instruction sources ({0})",
    "Sin archivos de instrucciones descubiertos por instructions.getSources en esta sesión de chat (0 fuentes). En un repositorio con AGENTS.md o .github/copilot-instructions.md se listarían aquí como metadatos; su coste quedaría dentro del prompt del sistema y esta API no separa tokens por fuente.":
        "No instruction files discovered by instructions.getSources in this chat session (0 sources). In a repository with AGENTS.md or .github/copilot-instructions.md they would be listed here as metadata; their cost stays inside the system prompt and this API does not separate tokens per source.",
    "instrucción": "instruction",
    "Avisos de instrucciones del runtime ({0}) · {1} chars": "Runtime instruction notices ({0}) · {1} chars",
    "instruction.update en events.jsonl: solo nombre, autoridad, vigencia, longitud y hora; el contenido nunca se guarda. Pueden contribuir al residuo del bucket de mensajes, sin reparto demostrado.":
        "instruction.update in events.jsonl: only name, authority, lifetime, length and time; content is never stored. They may contribute to the messages bucket residual, with no proven breakdown.",

    // ── Uso y caché ──────────────────────────────────────────────────────
    "Uso de la sesión y caché": "Session usage & cache",
    "usage.getMetrics · assistant.usage · events.jsonl": "usage.getMetrics · assistant.usage · events.jsonl",
    "Datos del proveedor; no cambian con la base de medición. inputTokens incluye lecturas y escrituras de caché; hit = cacheReadTokens / inputTokens. La última llamada usa assistant.usage en vivo y, tras reabrir, el último session.usage_record del histórico local.":
        "Provider data; it does not change with the measurement basis. inputTokens includes cache reads and writes; hit = cacheReadTokens / inputTokens. The last call uses live assistant.usage and, after reopening, the last session.usage_record from local history.",
    "Uso y caché": "Usage & cache",
    "Caché · última llamada": "Cache · last call",
    "usage.getMetrics sin datos todavía": "usage.getMetrics has no data yet",
    "Sin assistant.usage en vivo ni session.usage_record en el histórico local.":
        "No live assistant.usage and no session.usage_record in local history.",
    "en vivo {0}": "live {0}",
    "Incluye cacheReadTokens y cacheWriteTokens": "Includes cacheReadTokens and cacheWriteTokens",
    "Lecturas de caché": "Cache reads",
    "cacheReadTokens (incluidas en inputTokens)": "cacheReadTokens (included in inputTokens)",
    "Escrituras de caché": "Cache writes",
    "cacheWriteTokens (incluidas en inputTokens)": "cacheWriteTokens (included in inputTokens)",
    "Input sin caché": "Uncached input",
    "inputTokens − cacheReadTokens − cacheWriteTokens": "inputTokens − cacheReadTokens − cacheWriteTokens",
    "Razonamiento": "Reasoning",
    "reasoningTokens del proveedor": "provider reasoningTokens",
    "Incluido en output o reportado aparte según el proveedor": "Included in output or reported separately depending on the provider",
    "Solicitudes": "Requests",
    "{0} iniciadas por usuario": "{0} user-initiated",
    "API requests acumuladas por modelo": "API requests accumulated by model",
    "Última llamada · input": "Last call · input",
    "inputTokens de la última llamada principal": "inputTokens of the last main call",
    "Última llamada · output": "Last call · output",
    "Última llamada · escrituras de caché": "Last call · cache writes",
    "Última llamada · razonamiento": "Last call · reasoning",
    "Última llamada · modelo": "Last call · model",
    "Última llamada · origen": "Last call · source",
    "Última llamada · initiator / fin": "Last call · initiator / finish",
    "Última llamada · duración": "Last call · duration",
    "Última llamada · output (métricas)": "Last call · output (metrics)",
    "sin desglose de caché en vivo (se muestra solo el agregado de sesión)":
        "no live cache breakdown (only the session aggregate is shown)",
    "assistant.usage no estaba presente al abrir el panel": "assistant.usage was not present when the panel opened",
    "Modelo actual": "Current model",
    "Duración acumulada de API": "Accumulated API duration",
    "Inicio de sesión": "Session start",
    "Coste premium total": "Total premium cost",
    "usage.getMetrics no devolvió todavía métricas de sesión.": "usage.getMetrics returned no session metrics yet.",
    "Aviso: cacheRead + cacheWrite supera inputTokens; revisar la contabilidad del proveedor.":
        "Warning: cacheRead + cacheWrite exceeds inputTokens; check the provider accounting.",
    "El último session.usage_record en disco ({0} tok) difiere de usage.getMetrics().lastCallInputTokens ({1} tok) en {2} tok; puede faltar un registro por volcar.":
        "The last session.usage_record on disk ({0} tok) differs from usage.getMetrics().lastCallInputTokens ({1} tok) by {2} tok; a record may still be pending flush.",
    "Fórmula de caché: {0}. La serie de crecimiento por petición y la caché de la última llamada tras reabrir están en la tarjeta Histórico y crecimiento (events.jsonl, solo lectura).":
        "Cache formula: {0}. The per-request growth series and the last-call cache after reopening are in the History & growth card (events.jsonl, read-only).",
    "Modelo": "Model",
    "Caché R": "Cache R",
    "Caché W": "Cache W",
    "Por modelo ({0})": "By model ({0})",

    // ── Serie, histórico y crecimiento ───────────────────────────────────
    "Sin registros session.usage_record todavía.": "No session.usage_record entries yet.",
    "Serie de {0} llamadas; input máximo {1} tokens": "Series of {0} calls; max input {1} tokens",
    "Compactación{0}: {1} → {2} tokens": "Compaction{0}: {1} → {2} tokens",
    "{0} · {1} input · caché {2} · {3} output · {4}{5}": "{0} · {1} input · cache {2} · {3} output · {4}{5}",
    "0 → {0} tok · {1} llamadas": "0 → {0} tok · {1} calls",
    "color = caché": "color = cache",
    "Hora": "Time",
    "Out": "Out",
    "ms": "ms",
    "Mostrando las últimas {0} de {1} llamadas.": "Showing the last {0} of {1} calls.",
    "Histórico y crecimiento": "History & growth",
    "Adaptador incremental de solo lectura sobre el log persistido de la sesión (events.jsonl). Extrae únicamente métricas de session.usage_record, metadatos de compactación, instrucciones del runtime y reanudaciones; nunca guarda mensajes, resúmenes ni contenido de instrucciones. El formato es interno y puede cambiar.":
        "Incremental read-only adapter over the session's persisted log (events.jsonl). It extracts only session.usage_record metrics, compaction metadata, runtime instructions and resumes; it never stores messages, summaries or instruction content. The format is internal and may change.",
    "Histórico local": "Local history",
    "Activar histórico local": "Enable local history",
    "Desactivar histórico local": "Disable local history",
    "Volver a leer events.jsonl en solo lectura para recuperar serie, caché y compactaciones":
        "Read events.jsonl in read-only mode again to recover the series, cache and compactions",
    "Dejar de leer events.jsonl; el panel seguirá funcionando solo con las RPC de la sesión":
        "Stop reading events.jsonl; the panel will keep working from the session RPCs only",
    "Histórico local desactivado en preferences.json. La serie de crecimiento, la caché tras reabrir y el detalle de compactaciones no se consultan; el resto del panel sigue operativo con las RPC de la sesión.":
        "Local history disabled in preferences.json. The growth series, cache after reopening and compaction detail are not read; the rest of the panel keeps working from the session RPCs.",
    "Histórico local no disponible: {0}": "Local history unavailable: {0}",
    "events.jsonl todavía no existe o no contiene eventos relevantes; se reintentará en la próxima recarga.":
        "events.jsonl does not exist yet or has no relevant events; it will be retried on the next refresh.",
    "Llamadas registradas": "Recorded calls",
    "serie: últimas {0} ({1} omitidas)": "series: last {0} ({1} omitted)",
    "{0} en la serie": "{0} in the series",
    "session.usage_record en events.jsonl; los totales cuentan todas las llamadas":
        "session.usage_record in events.jsonl; totals count every call",
    "Pico de input": "Input peak",
    "Recuperada de session.usage_record aunque assistant.usage ya no esté en vivo (reabrir/recargar)":
        "Recovered from session.usage_record even when assistant.usage is no longer live (reopen/reload)",
    "Vista de la serie de llamadas": "Call series view",
    "Barras": "Bars",
    "Tabla": "Table",
    "Altura = inputTokens por llamada; cada barra es un session.usage_record y la línea discontinua marca una compactación.":
        "Height = inputTokens per call; each bar is a session.usage_record and the dashed line marks a compaction.",
    "Altura = inputTokens por llamada; cada barra es un session.usage_record y la línea discontinua marca una compactación. Iniciadas por: {0}.":
        "Height = inputTokens per call; each bar is a session.usage_record and the dashed line marks a compaction. Started by: {0}.",
    "usage_record vs usage.getMetrics: Δ solicitudes {0} · Δ input {1} tok · Δ output {2} tok · Δ caché R {3} tok":
        "usage_record vs usage.getMetrics: Δ requests {0} · Δ input {1} tok · Δ output {2} tok · Δ cache R {3} tok",
    "{0}. Ambos miden la misma sesión (Δ ≤ 1 tok).": "{0}. Both measure the same session (Δ ≤ 1 tok).",
    "{0}. Diferencia posiblemente por un registro aún sin volcar o por contabilidad distinta.":
        "{0}. Difference possibly due to a record not yet flushed or different accounting.",

    // ── Compactaciones ───────────────────────────────────────────────────
    "getContextAttribution · session.compaction_* · events.jsonl": "getContextAttribution · session.compaction_* · events.jsonl",
    "El contador viene de getContextAttribution().compactions.count. El detalle se reconstruye emparejando session.compaction_start y session.compaction_complete en events.jsonl (solo lectura): tokens antes/después, mensajes eliminados, checkpoint y llamada de compactación. El resumen generado y las instrucciones personalizadas nunca se guardan; solo su longitud.":
        "The counter comes from getContextAttribution().compactions.count. Detail is reconstructed by pairing session.compaction_start and session.compaction_complete in events.jsonl (read-only): before/after tokens, removed messages, checkpoint and compaction call. The generated summary and custom instructions are never stored; only their length.",
    "Contador (atribución)": "Counter (attribution)",
    "getContextAttribution().compactions.count": "getContextAttribution().compactions.count",
    "Contador que reporta el runtime": "Counter reported by the runtime",
    "En histórico": "In history",
    "histórico desactivado": "history disabled",
    "eventos emparejados": "paired events",
    "Compactaciones reconstruidas de events.jsonl": "Compactions reconstructed from events.jsonl",
    "Última · reducción": "Last · reduction",
    "sin compactación": "no compaction",
    "−{0} tokens · {1} mensajes eliminados": "−{0} tokens · {1} messages removed",
    "Checkpoint / resultado": "Checkpoint / result",
    "en curso": "in progress",
    "fallida": "failed",
    "getContextAttribution informa {0} compactaciones y events.jsonl contiene {1}; puede haber eventos anteriores al log actual o aún sin volcar.":
        "getContextAttribution reports {0} compactions and events.jsonl contains {1}; there may be events older than the current log or still pending flush.",
    "Inicio / fin": "Start / end",
    "Disparo / ejecución": "Trigger / execution",
    "Resultado": "Result",
    "con error": "with error",
    "Tokens antes → después": "Tokens before → after",
    "Antes: sist / conv / tools": "Before: syst / conv / tools",
    "Después: sist / conv / tools": "After: syst / conv / tools",
    "Mensajes: antes / quitados": "Messages: before / removed",
    "Checkpoint / base contable": "Checkpoint / accounting basis",
    "Duración": "Duration",
    "caché R {0}": "cache R {0}",
    "Llamada de compactación": "Compaction call",
    "Resumen generado": "Generated summary",
    "{0} chars (contenido no almacenado)": "{0} chars (content not stored)",
    "Instrucciones /compact": "/compact instructions",
    "Detalle desactivado con el histórico local. El contador de atribución marca {0} compactación(es).":
        "Detail disabled with local history. The attribution counter shows {0} compaction(s).",
    "getContextAttribution informa {0} compactación(es), pero no hay eventos session.compaction_start/complete en el histórico local accesible.":
        "getContextAttribution reports {0} compaction(s), but there are no session.compaction_start/complete events in the accessible local history.",

    // ── Mensajes más pesados ─────────────────────────────────────────────
    "Mensajes más pesados": "Heaviest messages",
    "getContextHeaviestMessages": "getContextHeaviestMessages",
    "Lista informativa de los mensajes individuales más pesados según el tokenizador. No se suma al desglose de familias; úsala para localizar qué mensajes ocupan más contexto.":
        "Informative list of the heaviest individual messages according to the tokenizer. It does not add to the family breakdown; use it to locate which messages take up more context.",
    "Mensaje": "Message",
    "Rol": "Role",
    "Ver los {0} mensajes más pesados": "View the {0} heaviest messages",
    "Ver {0} mensajes más pesados": "View {0} heaviest messages",
    "Total de referencia de la lista: {0} tok. Los porcentajes son relativos a ese total de la lista, no al total de la ventana.":
        "Reference total for the list: {0} tok. Percentages are relative to that list total, not to the window total.",

    // ── Diagnóstico y fuentes ────────────────────────────────────────────
    "Diagnóstico y fuentes": "Diagnostics & sources",
    "sonda local · solo lectura": "local probe · read-only",
    "Base activa: {0}": "Active basis: {0}",
    "Contexto en vivo: {0}": "Live context: {0}",
    "Sesión {0}": "Session {0}",
    "Ventana actual · total / fuente": "Current window · total / source",
    "Última llamada · total / fuente": "Last call · total / source",
    "Δ ventana − atribución": "Δ window − attribution",
    "Δ mensajes (contextInfo − atribución)": "Δ messages (contextInfo − attribution)",
    "Δ definiciones de herramientas": "Δ tool definitions",
    "Histórico local · events.jsonl": "Local history · events.jsonl",
    "Δ usage_record − usage.getMetrics (solicitudes)": "Δ usage_record − usage.getMetrics (requests)",
    "Δ usage_record − usage.getMetrics (input)": "Δ usage_record − usage.getMetrics (input)",
    "Δ usage_record − usage.getMetrics (output)": "Δ usage_record − usage.getMetrics (output)",
    "Compactaciones atribución / histórico": "Compactions attribution / history",
    "instruction.update (avisos runtime)": "instruction.update (runtime notices)",
    "session.resume observados": "Observed session.resume",
    "session.shutdown observados": "Observed session.shutdown",
    "Evidencia": "Evidence",
    "desactivado": "disabled",
    "no disponible": "unavailable",
    "sin detalle": "no detail",
    "Reconciliación de totales y fuentes": "Reconciliation of totals and sources",
    "Sonda de APIs ({0}/{1} correctas)": "API probe ({0}/{1} OK)",
    "Eventos en vivo (esta conexión)": "Live events (this connection)",
    "{0} tipos distintos": "{0} distinct types",
    "getEvents / getRawEvents": "getEvents / getRawEvents",
    "eventLog.read (backward)": "eventLog.read (backward)",
    "eventLog.read (forward)": "eventLog.read (forward)",
    "usage_record vía RPC": "usage_record via RPC",
    "no por RPC · {0} en events.jsonl (solo lectura)": "no via RPC · {0} in events.jsonl (read-only)",
    "events.jsonl · archivo": "events.jsonl · file",
    "no existe todavía": "does not exist yet",
    "usage_record vs usage.getMetrics": "usage_record vs usage.getMetrics",
    "Errores de parseo del histórico": "History parse errors",
    "no (efímero)": "no (ephemeral)",
    "Eventos de compactación (RPC / disco)": "Compaction events (RPC / disk)",
    "Eventos y persistencia": "Events & persistence",
    "Notas y límites ({0})": "Notes & limits ({0})",
    "correcto": "ok",
    "sí": "yes",
    "no": "no",

    // ── Estados / banners ────────────────────────────────────────────────
    "Recolectando contexto de solo lectura…": "Collecting read-only context…",
    "Preparando la primera medición…": "Preparing the first measurement…",
    "No se pudo construir la vista: {0}": "Could not build the view: {0}",
    "Aviso del modelo: {0}": "Model warning: {0}",
    "No se pudo leer el estado: {0}": "Could not read state: {0}",
    "Mensaje SSE inválido: {0}": "Invalid SSE message: {0}",
    "No se pudo cambiar la base: {0}": "Could not change the basis: {0}",
    "No se pudo cambiar el histórico local: {0}": "Could not change local history: {0}",
    "No se pudo cambiar el idioma: {0}": "Could not change the language: {0}",
    "No se pudo exportar: {0}": "Could not export: {0}",
    "No se pudo actualizar: {0}": "Could not refresh: {0}",
    "No se pudo guardar la preferencia de idioma: {0}": "Could not save the language preference: {0}",

    // ── Fase 2.2: desglose por filas, MCP, subdesglose y roles ───────────
    "Servidores MCP": "MCP servers",
    "Instrucciones y contexto de servidores MCP atribuidos por kind=mcpServer. No incluye definiciones de herramientas (van en Definiciones MCP) ni llamadas/resultados (van en Llamadas y resultados).":
        "Instructions and context of MCP servers attributed via kind=mcpServer. It does not include tool definitions (those are in MCP definitions) or calls/results (those are in Calls and results).",
    "Conversación y otros, más las skills atribuidas por kind=skill y el contexto de servidores MCP (kind=mcpServer). Las llamadas/resultados de herramientas salen de este bucket hacia Herramientas.":
        "Conversation and others, plus skills attributed via kind=skill and MCP server context (kind=mcpServer). Tool calls/results leave this bucket into Tools.",
    "Resto del bucket de mensajes: lo que escribes, respuestas del agente, avisos y otros elementos no atribuidos a herramientas, skills o servidores MCP.":
        "Rest of the messages bucket: what you type, agent replies, notices and other items not attributed to tools, skills or MCP servers.",
    "Las entradas kind=mcpServer ({0}) no caben en el resto de mensajes ({1}); se recortan.":
        "kind=mcpServer entries ({0}) do not fit in the rest of messages ({1}); they are clamped.",
    "Composición de la ventana por desglose según {0}": "Window composition by breakdown, basis {0}",
    "Desglose por servidor y herramienta": "Breakdown by server and tool",
    "Subdesglose estimado: reparte el presupuesto de definiciones (systemTools/mcpTools) y las llamadas kind=tool según los pesos de getContextAttribution. El contexto de servidores MCP (kind=mcpServer) se muestra aparte porque vive en Mensajes.":
        "Estimated sub-breakdown: splits the definitions budget (systemTools/mcpTools) and kind=tool calls according to getContextAttribution weights. MCP server context (kind=mcpServer) is shown separately because it lives in Messages.",
    "Por servidor / grupo": "By server / group",
    "Top herramientas por coste": "Top tools by cost",
    "Contexto de servidores MCP (kind=mcpServer)": "MCP server context (kind=mcpServer)",
    "{0} de herramientas": "{0} of tools",
    "Definiciones: {0} tok · {1}": "Definitions: {0} tok · {1}",
    "Llamadas: {0} tok · {1}": "Calls: {0} tok · {1}",
    "Contexto MCP: {0} tok · {1} del total": "MCP context: {0} tok · {1} of total",
    "Resto ({0} herramientas)": "Rest ({0} tools)",
    "defs {0} · llamadas {1} · total {2}": "defs {0} · calls {1} · total {2}",
    "defs {0} + llamadas {1} · total {2}": "defs {0} + calls {1} · total {2}",
    "{0} tok de servidor MCP · defs {1} · llamadas {2} · total {3}": "{0} tok MCP server · defs {1} · calls {2} · total {3}",
    "Usuario": "User",
    "Asistente": "Assistant",
    "Otro": "Other",
    "Desglose por rol de los {0} mensajes más pesados": "Role breakdown of the {0} heaviest messages",
    "{0}: {1} mensajes · {2} tok · {3} del top {4}": "{0}: {1} messages · {2} tok · {3} of the top {4}",
    "{0}: {1} mensaje · {2} tok · {3} del top {4}": "{0}: {1} message · {2} tok · {3} of the top {4}",
    "{0}: {1} mensajes": "{0}: {1} messages",
    "{0}: {1} mensaje": "{0}: {1} message",
    "{0} tok · {1} del top": "{0} tok · {1} of top",
    "Desglose por rol de los {0} mensajes más pesados (top {1}). Los porcentajes de rol son relativos a la suma de ese top ({2} tok), no al total de la ventana.":
        "Role breakdown of the {0} heaviest messages (top {1}). Role percentages are relative to the sum of that top ({2} tok), not to the window total.",
    "Total de referencia de la lista: {0} tok. Los porcentajes son relativos a ese total de la lista, no al total de la ventana.":
        "Reference total for the list: {0} tok. Percentages are relative to that list total, not to the window total.",
    "Herramientas · última llamada": "Tools · last call",
    "toolTokenCount y availableToolCount de la última llamada (session.usage_record)":
        "toolTokenCount and availableToolCount of the last call (session.usage_record)",
    "{0} herramientas disponibles": "{0} tools available",
    "{0} tok · {1} herramientas disponibles": "{0} tok · {1} tools available",
    "Última llamada · herramientas": "Last call · tools",
    "toolTokenCount por llamada": "toolTokenCount per call",
    "Serie de {0} llamadas; toolTokenCount máximo {1} tokens": "Series of {0} calls; max toolTokenCount {1} tokens",
    "{0} · {1} tok en herramientas · {2} herramientas disponibles · input {3} · caché {4}":
        "{0} · {1} tok in tools · {2} tools available · input {3} · cache {4}",
    "Altura = toolTokenCount por llamada; cada barra es un session.usage_record y la línea discontinua marca una compactación. Herramientas disponibles: última {0} · máx {1}.":
        "Height = toolTokenCount per call; each bar is a session.usage_record and the dashed line marks a compaction. Tools available: last {0} · max {1}.",
        "Sin datos de toolTokenCount en los registros.": "No toolTokenCount data in the records.",

        // ── Fase 3.0: tokens por segundo (tk/s) ──────────────────────────────
        "Tokens por segundo (tk/s)": "Tokens per second (tk/s)",
        "Fuente": "Source",
        "Última llamada · salida (tk/s)": "Last call · output (tk/s)",
        "Última llamada · generación (tk/s)": "Last call · generation (tk/s)",
        "Última llamada · prompt (tk/s)": "Last call · prompt (tk/s)",
        "Sesión · salida media (tk/s)": "Session · average output (tk/s)",
        "sin TTFT": "no TTFT",
        "sin duración acumulada": "no accumulated duration",
        "salida: {0} tok / {1}": "output: {0} tok / {1}",
        "TTFT {0} · {1} ms generando": "TTFT {0} · {1} ms generating",
        "{0} tok / TTFT {1}": "{0} tok / TTFT {1}",
        "{0} solicitudes · {1}": "{0} requests · {1}",
        "tk/s de salida = outputTokens / duración; generación = outputTokens / (duración − TTFT); prompt = inputTokens / TTFT; sesión = outputTokens totales / duración acumulada de API ({0} total in+out).":
            "Output tk/s = outputTokens / duration; generation = outputTokens / (duration − TTFT); prompt = inputTokens / TTFT; session = total outputTokens / accumulated API duration ({0} total in+out).",
        "outputTokens / duración total de la llamada (incluye TTFT). {0}: {1}":
            "outputTokens / total call duration (includes TTFT). {0}: {1}",
        "outputTokens / (duración − timeToFirstTokenMs): velocidad tras el primer token":
            "outputTokens / (duration − timeToFirstTokenMs): speed after the first token",
        "inputTokens / timeToFirstTokenMs: procesamiento del prompt antes del primer token":
            "inputTokens / timeToFirstTokenMs: prompt processing before the first token",
        "outputTokens totales / totalApiDurationMs de usage.getMetrics":
            "total outputTokens / totalApiDurationMs from usage.getMetrics",
        "Última llamada · primer token (TTFT)": "Last call · first token (TTFT)",
        "Última llamada · tk/s (total in+out)": "Last call · tk/s (total in+out)",
        "Sesión · tk/s (total in+out)": "Session · tk/s (total in+out)",
        "Última llamada · tk/s": "Last call · tk/s",
    "tk/s · última llamada": "tk/s · last call",
        "generación {0}": "generation {0}",
        "{0} de salida · {1} generación · {2} prompt": "{0} output · {1} generation · {2} prompt",
        "outputTokens / duración y outputTokens / (duración − TTFT) de la última llamada (session.usage_record)":
            "outputTokens / duration and outputTokens / (duration − TTFT) of the last call (session.usage_record)",
        "{0} · {1} input · caché {2} · {3} output · {4}{5} · {6}": "{0} · {1} input · cache {2} · {3} output · {4}{5} · {6}",
        "Rendimiento de salida (última llamada): outputTokens / duración = {0} tok / {1} = {2}. Generación tras TTFT: {3} · prompt: {4}.":
            "Output throughput (last call): outputTokens / duration = {0} tok / {1} = {2}. Post-TTFT generation: {3} · prompt: {4}.",
        "Rendimiento medio de salida de la sesión: outputTokens totales / duración acumulada de API = {0} tok / {1} = {2}.":
            "Session average output throughput: total outputTokens / accumulated API duration = {0} tok / {1} = {2}."
};

// Plantillas con marcadores. Cada plantilla DEBE contener texto español literal
// (además de los marcadores) para no capturar cadenas arbitrarias.
const RAW_PATTERNS = [
    [
        "{0} no tiene una medición disponible; se muestra {1}. La preferencia guardada no cambia.",
        "{0} has no measurement available; {1} is shown. The saved preference is unchanged."
    ],
    [
        "getContextAttribution.totalTokens ({0}) no coincide con la suma de categories ({1}); se normalizaron los buckets por un factor de {2}.",
        "getContextAttribution.totalTokens ({0}) does not match the sum of categories ({1}); buckets were normalized by a factor of {2}."
    ],
    [
        "Las entradas kind=tool ({0}) superan categories.messages ({1}); se recortan para no restar más de lo que hay.",
        "kind=tool entries ({0}) exceed categories.messages ({1}); they are clamped so as not to subtract more than available."
    ],
    [
        "Las entradas kind=skill ({0}) no caben en el resto de mensajes ({1}); se recortan.",
        "kind=skill entries ({0}) do not fit in the rest of messages ({1}); they are clamped."
    ],
    [
        "Las definiciones por herramienta suman {0} tok y las categorías {1}; el árbol reparte el presupuesto de categorías entre las herramientas activas.",
        "Per-tool definitions add up to {0} tok and categories to {1}; the tree splits the category budget among active tools."
    ],
    [
        "events.jsonl registra {0} actualizaciones de instrucciones del runtime ({1} chars en total). Su contenido no se almacena; pueden contribuir al residuo del bucket de mensajes, sin reparto demostrado.",
        "events.jsonl records {0} runtime instruction updates ({1} chars total). Their content is not stored; they may contribute to the messages bucket residual, with no proven breakdown."
    ],
    ["Histórico local no disponible: {0}", "Local history unavailable: {0}"]
];

const TEMPLATE_ENTRIES = Object.entries(EN_EXACT).filter(([key]) => /\{\d+\}/.test(key));
const STATIC_ENTRIES = Object.entries(EN_EXACT).filter(([key]) => !/\{\d+\}/.test(key));

const PATTERN_RULES = [...RAW_PATTERNS, ...TEMPLATE_ENTRIES]
    .map(([es, en]) => {
        const parts = es.split(/\{\d+\}/);
        const escaped = parts.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
        return {
            literalSize: parts.join("").length,
            regex: new RegExp(`^${escaped.join("(.*?)")}$`, "su"),
            render: (match) => {
                const captures = match.slice(1);
                return en.replace(/\{(\d+)\}/g, (_, index) => {
                    const value = captures[Number(index)] ?? "";
                    return translate("en", value, 6);
                });
            }
        };
    })
    // Más literales específicos primero: evita que plantillas cortas como "{0} del total"
    // capturen una frase larga que tiene su propia plantilla.
    .sort((left, right) => right.literalSize - left.literalSize || right.regex.source.length - left.regex.source.length);

const STATIC_MAP = Object.fromEntries(STATIC_ENTRIES);

export function translate(lang, text, depth = 0) {
    if (normalizeLang(lang) !== "en" || typeof text !== "string" || text.length === 0) return text;
    const exact = STATIC_MAP[text];
    if (typeof exact === "string") return exact;
    if (depth > 6) return text;
    for (const rule of PATTERN_RULES) {
        const match = rule.regex.exec(text);
        if (match) return rule.render(match);
    }
    return text;
}

// Claves cuyos valores son identificadores/datos de la sesión y nunca se traducen.
const SKIP_KEYS = new Set([
    "sessionId",
    "evidenceDir",
    "modelId",
    "currentModel",
    "generatedAt",
    "capturedAt",
    "at",
    "startedAt",
    "completedAt",
    "firstAt",
    "lastAt",
    "readAt",
    "updatedAt",
    "id",
    "key",
    "dot",
    "source",
    "sourcePath",
    "type",
    "location",
    "name",
    "model",
    "initiator",
    "finishReason",
    "trigger",
    "execution",
    "outcome",
    "outcomeReason",
    "failureReason",
    "authority",
    "lifetime",
    "boundary",
    "adapter",
    "version",
    "readOnly",
    "file",
    "sessionStartTime",
    "contextInfoModelName",
    "aiCreditsStatus",
    "sessionWorkspacePath",
    "workingDirectory",
    "processCwd",
    "platform",
    "arch",
    "node"
]);

function localizeValue(value, lang, depth) {
    if (typeof value === "string") return translate(lang, value, depth);
    if (Array.isArray(value)) return value.map((item) => localizeValue(item, lang, depth));
    if (value && typeof value === "object") {
        for (const [key, child] of Object.entries(value)) {
            if (SKIP_KEYS.has(key)) continue;
            value[key] = localizeValue(child, lang, depth);
        }
        return value;
    }
    return value;
}

// Traduce in-place las cadenas de copy de la vista (etiquetas, notas, avisos,
// fuentes) y deja intactos los identificadores y datos de la sesión.
export function localizeView(view, lang) {
    if (normalizeLang(lang) !== "en" || !view || typeof view !== "object") return view;
    return localizeValue(view, "en", 0);
}

// Recorre el DOM del canvas y traduce nodos de texto y atributos visibles.
// Solo actúa en inglés; en español es un no-op. Idempotente.
export function localizeDom(root, lang) {
    if (normalizeLang(lang) !== "en" || !root || typeof document === "undefined") return 0;
    let changed = 0;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
        const parent = node.parentNode;
        const tag = parent && parent.nodeName ? String(parent.nodeName).toLowerCase() : "";
        if (tag === "script" || tag === "style") continue;
        const value = node.nodeValue || "";
        if (!value.trim()) continue;
        const next = translate("en", value);
        if (next !== value) {
            node.nodeValue = next;
            changed += 1;
        }
    }
    for (const element of root.querySelectorAll("[title], [aria-label], [placeholder]")) {
        for (const attr of ["title", "aria-label", "placeholder"]) {
            if (!element.hasAttribute(attr)) continue;
            const value = element.getAttribute(attr) || "";
            const next = translate("en", value);
            if (next !== value) {
                element.setAttribute(attr, next);
                changed += 1;
            }
        }
    }
    return changed;
}

export function listTranslations() {
    return { exact: Object.keys(EN_EXACT).length, patterns: PATTERN_RULES.length };
}

export default { translate, normalizeLang, localizeView, localizeDom, listTranslations, DEFAULT_LANG, SUPPORTED_LANGS };
