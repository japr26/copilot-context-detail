# copilot-context-detail

[![CI](https://github.com/japr26/copilot-context-detail/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/japr26/copilot-context-detail/actions/workflows/ci.yml)

**Context detail** es una extensión de solo lectura y bilingüe (español/inglés) para la **GitHub Copilot desktop app**. Registra el comando `/context-detail` y abre un canvas en el panel derecho que muestra en qué se está gastando realmente la ventana de contexto: composición por familias y filas del desglose, atribución de herramientas y MCP, subdesglose por servidor/herramienta, skills, instrucciones, uso y caché de la sesión, rendimiento en tokens por segundo (`tk/s`), histórico local de llamadas, compactaciones, mensajes más pesados y diagnóstico.

Inspirada en [japr26/dsh-context-detail](https://github.com/japr26/dsh-context-detail) (MIT, plugin para DeepSeek Harness) y reimplementada desde cero para el modelo de canvas extensions de GitHub Copilot.

Read this in [English](README.md).

---

## Puntos destacados

- **Franja de contexto (cabecera sticky):** barra por familias (Sistema / Herramientas / Mensajes), ocupación, usado/límite, chips por familia, caché de sesión, caché de la última llamada, **chip `tk/s`**, modelo y botón de base de medición.
- **Dos bases de medición coherentes** con conmutador:
  - **Ventana actual** (por defecto): total medido por el runtime (`session.usage_info.currentTokens` en vivo o `metadata.contextInfo.totalTokens`) con la composición de `getContextAttribution()` reescalada por un único factor.
  - **Última llamada:** `inputTokens` de la última llamada principal al proveedor (`assistant.usage` en vivo; si no, `usage.getMetrics().lastCallInputTokens`; si no, el último `session.usage_record` del histórico local), con reparto estimado por filas.
- **Ventana de contexto:** la barra interior se pinta con las **filas del desglose** (Prompt del sistema, Instrucciones personalizadas, Definiciones del sistema, Definiciones MCP, Llamadas y resultados, Conversación y otros, Servidores MCP, Skills) más reserva de salida y espacio libre, con leyenda por fila. La fila **Servidores MCP** sale de las entradas `kind=mcpServer` de `getContextAttribution()`.
- **Herramientas y MCP:** activas vs diferidas, árbol completo por servidor y herramienta, y subdesglose estimado: totales por servidor/grupo, contexto de servidores MCP (`kind=mcpServer`) y **top 8 herramientas por coste** (`defs + calls`) con el resto agrupado.
- **Skills e instrucciones:** catálogo, skills invocadas/atribuidas, metadatos de `instructions.getSources()` y avisos `instruction.update` del runtime (solo longitudes, nunca contenido).
- **Uso de la sesión, caché y rendimiento (`tk/s`):**
  - Totales del proveedor: input, lecturas/escrituras de caché, input sin caché, output, razonamiento, solicitudes y tabla por modelo.
  - Bloques de caché hit de sesión y de la última llamada (recuperada de `session.usage_record` al reabrir).
  - **Tokens por segundo (tk/s):** salida de la última llamada (`outputTokens / duración`), generación tras el primer token (`outputTokens / (duración − timeToFirstTokenMs)`), prompt/prefill (`inputTokens / timeToFirstTokenMs`), total (`(input + output) / duración`) y media de sesión (`outputTokens totales / totalApiDurationMs`). Si faltan tiempos o son cero se muestra `—`, nunca `NaN` ni `Infinity`.
  - Herramientas de la última llamada (`toolTokenCount` / `availableToolCount`).
- **Histórico y crecimiento (adaptador de `events.jsonl` de solo lectura):**
  - Lector incremental de solo lectura que solo extrae métricas numéricas y metadatos en lista blanca. Nunca guarda cuerpos de mensajes, resúmenes de compactación, contenido de instrucciones ni request IDs.
  - Serie por llamada (barras de `inputTokens` coloreadas por tramo de caché, marcadores de compactación), **vista Herramientas** (`toolTokenCount`) y **vista Tabla** con columna **`tk/s`** y tooltips.
  - Totales de sesión reconciliados con `usage.getMetrics()` y conmutador para desactivar por completo el histórico local.
- **Compactaciones:** contador de atribución y detalle reconstruido de `session.compaction_start` / `session.compaction_complete` (tokens antes/después, mensajes eliminados, checkpoint, duración, llamada de compactación y longitud del resumen).
- **Mensajes más pesados:** hasta 24 entradas de `getContextHeaviestMessages({ limit: 24 })` con desglose por rol (`user` / `assistant` / `tool` / `system` / `other`) y tabla de mensajes.
- **Diagnóstico y fuentes:** estado de la sonda local, reconciliación de totales, estado del histórico, deltas de reconciliación, notas y límites.
- **Interfaz ES/EN:** un botón cambia el idioma; la preferencia se persiste y se aplica a la UI, tooltips, notas del modelo, respuestas de acciones RPC y snapshots exportados.
- **Exportar:** guarda un `snapshot.json` saneado en la carpeta de evidencia de la sesión e informa de su tamaño.

## Requisitos

- GitHub Copilot desktop app con soporte de extensiones/canvas (probada con `1.0.126-4` en Windows).
- Runtime de extensiones Node.js `24.x` (incluido en la app; probado con `v24.22.3`).
- Sin `npm install`, sin dependencias y sin peticiones al modelo. `@microsoft/copilot-sdk` lo resuelve automáticamente el runtime de Copilot.

## Instalación

La raíz del repositorio **es** la carpeta de la extensión (`extension.mjs`, `extension.json`, assets del renderer y tests).

> **El ámbito importa.** Las instalaciones con ámbito de sesión (`session-state/<sessionId>/extensions/`) solo las carga la sesión dueña, así que el canvas y `/context-detail` no aparecen en otras sesiones. Instala en ámbito de **usuario** o **proyecto** para usarla en todas las sesiones. No hace falta reiniciar la app: recarga las extensiones y ejecuta `/context-detail`. Si la extensión pasa de ámbito de sesión a ámbito de usuario en la misma ejecución de la app, el comando libera la instancia anterior (o usa como alternativa un id determinista `-alt`) automáticamente.

### Ámbito de usuario (recomendado)

```powershell
git clone https://github.com/japr26/copilot-context-detail "$env:USERPROFILE\.copilot\extensions\context-detail"
```

```sh
git clone https://github.com/japr26/copilot-context-detail "$HOME/.copilot/extensions/context-detail"
```

Recarga las extensiones (o reinicia la app) y ejecuta `/context-detail` en una sesión.

### Ámbito de proyecto

Copia este repositorio en tu repositorio de confianza como `.github/extensions/context-detail/`, recarga las extensiones y ejecuta `/context-detail`.

### Compartir como gist

La carpeta incluye `copilot-extension.json` (`{ "name": "context-detail", "version": 1 }`), así que también se puede compartir desde la app con **Share extension as gist…** e instalar de vuelta con **Install extension from gist…**.

### Abrir desde el agente

```
open_canvas({ canvasId: "context-detail", instanceId: "context-detail-<8 primeros caracteres del id de sesión>" })
```

El panel se actualiza en vivo por SSE mientras el proceso de la extensión está arrancado.

## Uso

- `/context-detail` abre o enfoca el canvas **Context detail** en el panel derecho.

| Acción del canvas | Entrada | Propósito |
| --- | --- | --- |
| `refresh` | — | Vuelve a consultar las APIs locales de solo lectura y `events.jsonl`; devuelve la vista compacta. |
| `snapshot` | — | Devuelve la última vista compacta sin volver a consultar. |
| `export` | — | Persiste el `snapshot.json` saneado y devuelve ruta y tamaño. |
| `command_check` | — | Comprueba que `/context-detail` está registrado, lo ejecuta y confirma que el canvas está abierto/enfocado. |
| `set_base` | `{ "base": "window" \| "provider" }` | Cambia la base de medición y la persiste. |
| `set_history` | `{ "enabled": true \| false }` | Activa/desactiva la lectura del histórico local `events.jsonl`. |
| `set_lang` | `{ "lang": "es" \| "en" }` | Cambia el idioma de la interfaz/modelo y lo persiste. |

Controles de la UI: botón de base (`Base: Ventana actual` / `Última llamada`), botón de idioma (`EN` / `ES`), conmutador de histórico, selector de vista (`Barras` / `Herramientas` / `Tabla`), `Exportar` y `Actualizar`.

Las preferencias se guardan como `{ "base": "window", "history": true, "lang": "es" }` en `<evidenceDir>/preferences.json`.

## Privacidad y seguridad

- **Local y de solo lectura.** Sin peticiones al modelo, sin telemetría y sin llamadas de red salientes. La extensión solo habla con RPC locales de la sesión, eventos locales en vivo y el `events.jsonl` local.
- **Nunca escribe en el repositorio ni en el log de la sesión.** Solo escribe su propia evidencia saneada en `$COPILOT_HOME/session-state/<sessionId>/files/context-detail-evidence/` (`preferences.json`, `snapshot.json`, `runs.jsonl`, `commands.jsonl`) o en el fallback del workspace de la sesión.
- **Lista blanca estricta para `events.jsonl`.** Solo se extraen IDs de sesión, timestamps, modelos, contadores de tokens, contadores de caché, duraciones, conteos de herramientas, metadatos de compactación, longitudes de instrucciones y metadatos de reanudación/cierre. Nunca se persisten cuerpos de mensajes, resúmenes, texto de instrucciones, argumentos de herramientas ni request IDs.
- **Servidor loopback del canvas.** Escucha en `127.0.0.1` en un puerto efímero con un token aleatorio de 24 bytes en la URL (o cabecera `x-context-detail-token`), comparado con `timingSafeEqual`. Cada petición valida `Host` loopback, `Origin` same-origin en métodos no-GET, ruta y método conocidos y tamaño del cuerpo; las respuestas usan CSP estricta, `nosniff`, `no-referrer`, `no-store` y `Permissions-Policy`. Las conexiones SSE están limitadas. Los assets estáticos (`/app.css`, `/app.js`, `/i18n.js`) son públicos pero no contienen datos de sesión.
- **Evidencia saneada.** Los secretos se redactan por nombre de clave y los tokens en URL se limpian antes de escribir cualquier evidencia.
- Consulta [SECURITY.md](SECURITY.md) para el modelo de seguridad completo y cómo reportar problemas.

## Arquitectura

| Archivo | Papel |
| --- | --- |
| `extension.json` | Manifiesto de activación: comando `/context-detail`, canvas `context-detail` y sus acciones. |
| `copilot-extension.json` | Manifiesto para compartir por gist (`name`, `version`). |
| `extension.mjs` | Servidor HTTP loopback, guardas de seguridad, SSE, preferencias, handlers de comando/acciones del canvas y persistencia de evidencia. |
| `http-guard.mjs` | Ayudas puras de seguridad: tabla de rutas, comparación de token, validación de preferencias/parámetros, guardas de Host/Origin/cuerpo/SSE. |
| `sse.mjs` | Ciclo de vida de clientes SSE: heartbeat mientras la respuesta sigue abierta, liberación en `close`/`error` de `res` (nunca en `close` de la petición) y limpieza idempotente. |
| `command-open.mjs` | Apertura robusta de `/context-detail`: recupera el id canónico si un proveedor anterior aún lo retiene (cerrar + reabrir) y, si no, usa `<canonical>-alt` como alternativa. |
| `launch-hints.mjs` | Convierte el fallo de permiso `extension-launch` del runtime en una indicación ES/EN accionable para la línea de tiempo; extrae el id de la extensión del mensaje del runtime. |
| `collector.mjs` | Colector de solo lectura: 21 sondas RPC locales en paralelo con timeout, histórico incremental de `events.jsonl`, hechos de eventos en vivo, constructor de snapshot y auto-refresco con debounce. |
| `history.mjs` | Adaptador puro incremental de solo lectura sobre `events.jsonl` (lista blanca, arrastre de líneas parciales, reinicio por rotación/truncado, tope de líneas gigantes). |
| `model.mjs` | Modelo puro de presentación: bases, familias/filas, fila MCP, `detailBarSegments`, desglose de herramientas, roles de mensajes, uso/caché, `computeThroughput` (`tk/s`), normalización del histórico, reconciliación y hook de i18n. |
| `i18n.mjs` | Diccionario ES→EN (cadenas estáticas + plantillas dinámicas ancladas) y localización de DOM/modelo. Se sirve como `/i18n.js`. |
| `sanitize.mjs` | Saneado de formas/valores, redacción de secretos/tokens de URL, lista blanca de hechos de eventos en vivo y `safeSessionId`. |
| `renderer.html`, `renderer.css`, `renderer.js` | UI del canvas sin dependencias, construida con `textContent` y SVG; responsive 300–500 px; SSE; conmutadores; métricas tk/s. |
| `fixtures/phase0-real.json` | Fixture saneado (rutas de demostración) usado por los tests. |
| `tests/*.test.mjs` | 61 tests unitarios de modelo, histórico, i18n, desglose, rendimiento (tk/s), endurecimiento, ciclo de vida SSE/política de broadcast, recuperación de apertura del comando y guía de permiso de lanzamiento. |

## Tests

```sh
node --test tests/model.test.mjs tests/history.test.mjs tests/i18n.test.mjs tests/breakdown.test.mjs tests/throughput.test.mjs tests/hardening.test.mjs
```

**61/61 tests pasan** (Node 24). CI ejecuta el mismo comando en cada push y pull request (`.github/workflows/ci.yml`).

## Límites conocidos

- **`events.jsonl` es un formato interno.** El adaptador es experimental, incremental y tolerante a líneas malformadas, líneas parciales, rotación/truncado y líneas gigantes. Si el archivo no existe o cambia, el panel sigue funcionando con las RPC locales y marca el histórico como no disponible.
- **La atribución se reescala/estima.** Los tokens por familia y fila en la base Ventana actual reparten las proporciones de `getContextAttribution()` sobre el total medido; el subdesglose por herramientas y servidores es una estimación. El árbol completo conserva los pesos exactos por entrada.
- **Mensajes más pesados** cubre solo el top 24 devuelto por `getContextHeaviestMessages({ limit: 24 })`; los porcentajes por rol son relativos a esa lista, no a la ventana.
- **`tk/s` depende de los tiempos del proveedor.** `duration` y `timeToFirstTokenMs` vienen de `assistant.usage` (en vivo) o `session.usage_record` (histórico). Si faltan, son cero o inconsistentes se muestra `—`. Las medias de sesión usan `totalApiDurationMs`; el total `in+out / s` es naturalmente grande porque los tokens de input en caché cuentan como input.
- **Algunos eventos son efímeros.** `session.usage_info` y `assistant.usage` solo existen mientras se reciben; el histórico persistido de `session.usage_record` restaura la caché y los tiempos de la última llamada tras reabrir.
- **Cobertura MCP** depende de lo que atribuya el runtime: solo las entradas `kind=mcpServer` forman la fila de servidores MCP; `mcp.list` no informa tokens por servidor por sí solo.
- **Comprobaciones manuales no cubiertas por CI:** reinicio en frío de la app y escritura de `/context-detail` en el compositor. El handler del comando se verifica por RPC (`command_check`) y las recargas/rehidratación del proveedor se verifican durante el desarrollo.

## Solución de problemas: lanzamiento bloqueado en otras sesiones

La app exige consentimiento explícito del usuario antes de lanzar una extensión de ámbito de usuario (permiso `extension-launch` del runtime). Las sesiones en modo **Autopilot** no pueden mostrar ese aviso, así que `session.canvas.open` se rechaza antes de que se ejecute código de la extensión:

```
Extension "user:context-detail" could not launch: denied-no-approval-rule-and-could-not-request-from-user
```

Es un control de seguridad de la app/runtime, no un fallo del panel: las extensiones no pueden relajar por sí mismas los permisos de la sesión.

### Cuánto dura la aprobación

- Cuando aceptas el aviso de la app, la aprobación se guarda en `%USERPROFILE%\.copilot\permissions-config.json`, dentro de `locations`, para la **carpeta de trabajo de esa sesión** (tipo `extension-permission-access`). Cada sesión de chat usa su propia carpeta (`~\.copilot\chats\<fecha>\<slug>`), así que aprobar en un chat **no** cubre otro chat ni una sesión nueva. La aprobación de una sesión de proyecto cubre la ubicación de ese proyecto.
- Una sesión con modo de permisos **Permitir todo** (Allow all) aprueba automáticamente los lanzamientos de extensiones (`auto_approve=true`), incluso en Autopilot. El modo por defecto **Asistido** (Assisted) necesita el aviso, por lo que una sesión nueva en Autopilot vuelve a rechazarse.

### Configuración recomendada

1. Para no depender de avisos, pon la sesión (o el modo de permisos por defecto de la app) en **Permitir todo** (Allow all); a cambio se relajan las demás aprobaciones de esa sesión.
2. Si no, mantén la sesión fuera de Autopilot al abrir el panel, ejecuta `/context-detail` (o abre el canvas Context detail) y acepta el aviso de lanzamiento de la app. El runtime recuerda ese consentimiento solo para la ubicación de esa sesión.

### `No canvas "context-detail" is registered`

Si el primer intento de apertura en una sesión se rechaza (`denied-no-approval-rule-and-could-not-request-from-user`), el runtime retira la declaración dormida del canvas para esa sesión. Los intentos posteriores responden:

```
Request session.canvas.open failed with message: No canvas "context-detail" is registered
```

La extensión nunca llegó a lanzarse, así que no puede volver a registrarse sola. Corrige primero el permiso (**Permitir todo**, o sal de Autopilot para que se muestre el aviso), luego **recarga las extensiones en esa sesión** (o reabre la sesión) y ejecuta `/context-detail` de nuevo. Los intentos rechazados quedan como `launchPermission: true` en `commands.jsonl`; el fallo de "no registrado" viene del runtime antes de llegar a la extensión.

## Changelog y licencia

- Cambios: [CHANGELOG.md](CHANGELOG.md)
- Seguridad: [SECURITY.md](SECURITY.md)
- Licencia: [MIT](LICENSE) © 2026 japr26
- Reconocimiento: diseño y terminología inspirados en [japr26/dsh-context-detail](https://github.com/japr26/dsh-context-detail) (plugin para DeepSeek Harness, MIT). Este repositorio es una implementación independiente para GitHub Copilot.
