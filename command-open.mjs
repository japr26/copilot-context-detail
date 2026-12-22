// Apertura robusta del canvas desde /context-detail. Si el id canónico quedó
// reservado por un proveedor anterior (por ejemplo al pasar la extensión de
// ámbito de sesión a ámbito de usuario), se libera o se usa un id alternativo.

const OWNERSHIP_ERROR = /already owned by a different canvas/i;

export function isCanvasOwnershipError(error) {
    return OWNERSHIP_ERROR.test(String(error?.message || error || ""));
}

export function fallbackInstanceId(instanceId) {
    return `${instanceId}-alt`;
}

export async function openContextDetailCanvas({ canvas, canvasId, instanceId, input, close }) {
    const request = { canvasId, instanceId, input };
    try {
        const opened = await canvas.open(request);
        return { request, opened, attempts: ["open"] };
    } catch (error) {
        if (!isCanvasOwnershipError(error)) throw error;
    }

    const attempts = ["open-conflict"];
    if (typeof close === "function") {
        try {
            await close({ instanceId });
            attempts.push("close-stale");
        } catch {
            attempts.push("close-stale-failed");
        }
    }

    try {
        const opened = await canvas.open(request);
        return { request, opened, attempts: [...attempts, "reopen"] };
    } catch (error) {
        if (!isCanvasOwnershipError(error)) throw error;
    }

    const fallback = { canvasId, instanceId: fallbackInstanceId(instanceId), input };
    const opened = await canvas.open(fallback);
    return { request: fallback, opened, attempts: [...attempts, "fallback"] };
}
