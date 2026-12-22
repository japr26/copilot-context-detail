// Fase 3.1: ciclo de vida de clientes SSE.
// El cierre debe observarse en la respuesta (res 'close'/'error'), que es la
// que vive mientras dura el stream. Escuchar 'close' en la petición (req)
// dispara al completarse la petición GET y eliminaba al cliente al instante.

export const SSE_HEARTBEAT_MS = 15000;

export function registerSseClient(res, onRelease, options = {}) {
    const heartbeatMs = options.heartbeatMs ?? SSE_HEARTBEAT_MS;
    const heartbeat = setInterval(() => {
        if (res.writableEnded || res.destroyed) return;
        try {
            res.write(": keep-alive\n\n");
        } catch {
            // res 'close'/'error' releases the client.
        }
    }, heartbeatMs);
    if (typeof heartbeat.unref === "function") heartbeat.unref();

    let released = false;
    const release = () => {
        if (released) return;
        released = true;
        clearInterval(heartbeat);
        try {
            onRelease?.();
        } catch {
            // Cleanup is best-effort.
        }
    };
    res.on("close", release);
    res.on("error", release);
    return release;
}

export default registerSseClient;
