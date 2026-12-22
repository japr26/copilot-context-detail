// Fase 3: guardas puras de seguridad y validación para el servidor loopback
// del canvas. No dependen del SDK de Copilot y se prueban con node:test.

import { randomBytes, timingSafeEqual } from "node:crypto";
import { BASE_PROVIDER, BASE_WINDOW } from "./model.mjs";
import { normalizeLang } from "./i18n.mjs";

export const MAX_SSE_CLIENTS = 16;
export const MAX_REQUEST_BODY_BYTES = 16 * 1024;
export const LOOPBACK_HOST = "127.0.0.1";

const ROUTES = Object.freeze({
    "/": Object.freeze(["GET"]),
    "/state": Object.freeze(["GET"]),
    "/events": Object.freeze(["GET"]),
    "/app.css": Object.freeze(["GET"]),
    "/app.js": Object.freeze(["GET"]),
    "/i18n.js": Object.freeze(["GET"]),
    "/refresh": Object.freeze(["POST"]),
    "/export": Object.freeze(["POST"]),
    "/prefer-base": Object.freeze(["POST"]),
    "/prefer-history": Object.freeze(["POST"]),
    "/prefer-lang": Object.freeze(["POST"])
});

export function allowedMethods(pathname) {
    return Object.prototype.hasOwnProperty.call(ROUTES, pathname) ? ROUTES[pathname] : null;
}

export function generateToken(bytes = 24) {
    return randomBytes(bytes).toString("hex");
}

export function authorizeToken(expectedToken, givenToken) {
    if (typeof expectedToken !== "string" || expectedToken.length === 0) return false;
    if (typeof givenToken !== "string" || givenToken.length === 0) return false;
    const expected = Buffer.from(expectedToken, "utf8");
    const given = Buffer.from(givenToken, "utf8");
    if (expected.length !== given.length) return false;
    try {
        return timingSafeEqual(expected, given);
    } catch {
        return false;
    }
}

export function normalizePreferences(parsed) {
    return {
        base: parsed?.base === BASE_PROVIDER ? BASE_PROVIDER : BASE_WINDOW,
        history: parsed?.history !== false,
        lang: normalizeLang(parsed?.lang)
    };
}

export function normalizeBaseParam(value) {
    return value === BASE_WINDOW || value === BASE_PROVIDER ? value : null;
}

export function normalizeLangParam(value) {
    return value === "es" || value === "en" ? value : null;
}

export function normalizeBooleanParam(value) {
    if (value === "true") return true;
    if (value === "false") return false;
    return null;
}

export function isAllowedHost(hostHeader, port) {
    if (typeof hostHeader !== "string" || !Number.isInteger(port) || port <= 0) return false;
    const host = hostHeader.trim().toLowerCase();
    return host === `${LOOPBACK_HOST}:${port}` || host === `localhost:${port}`;
}

// Same-origin POSTs from the canvas include Origin; requests without Origin
// (curl, same-origin GET, host bridge) are allowed as long as the token matches.
export function isAllowedOrigin(originHeader, expectedOrigin) {
    if (originHeader === undefined || originHeader === null || originHeader === "") return true;
    return typeof originHeader === "string" && originHeader === expectedOrigin;
}

export function requestBodyTooLarge(contentLengthHeader, maxBytes = MAX_REQUEST_BODY_BYTES) {
    if (contentLengthHeader === undefined || contentLengthHeader === null || contentLengthHeader === "") return false;
    const length = Number(contentLengthHeader);
    return Number.isFinite(length) && length > maxBytes;
}

export function sseCapacityExceeded(clientCount, maxClients = MAX_SSE_CLIENTS) {
    return Number.isFinite(clientCount) && clientCount >= maxClients;
}
