// Fase 1: panel Context detail de solo lectura. El colector consulta las RPC
// locales de la sesión y el modelo puro (model.mjs) construye la vista que pinta
// el canvas. No hace peticiones al modelo ni escribe en el repositorio.

import { createServer } from "node:http";
import { mkdirSync, writeFileSync, appendFileSync, readFileSync, renameSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { joinSession, createCanvas, CanvasError } from "@microsoft/copilot-sdk/extension";
import manifest from "./extension.json" with { type: "json" };
import { sanitize, safeSessionId } from "./sanitize.mjs";
import { createEntry, attachSession, collectSnapshot, refreshViewModel, liveSummary } from "./collector.mjs";
import { BASE_PROVIDER, BASE_WINDOW, PHASE, SCHEMA_VERSION } from "./model.mjs";
import { DEFAULT_LANG, SUPPORTED_LANGS } from "./i18n.mjs";
import {
    allowedMethods,
    authorizeToken,
    generateToken,
    isAllowedHost,
    isAllowedOrigin,
    normalizeBaseParam,
    normalizeBooleanParam,
    normalizeLangParam,
    normalizePreferences,
    requestBodyTooLarge,
    sseCapacityExceeded
} from "./http-guard.mjs";
import { registerSseClient } from "./sse.mjs";
import { fallbackInstanceId, openContextDetailCanvas } from "./command-open.mjs";
import { extensionIdFromError, isLaunchPermissionError, launchPermissionHint } from "./launch-hints.mjs";

const CANVAS_ID = "context-detail";
const EXTENSION_DIR = dirname(fileURLToPath(import.meta.url));
const HTML = readFileSync(join(EXTENSION_DIR, "renderer.html"), "utf8");
const CSS = readFileSync(join(EXTENSION_DIR, "renderer.css"), "utf8");
const JS = readFileSync(join(EXTENSION_DIR, "renderer.js"), "utf8");
const I18N_JS = readFileSync(join(EXTENSION_DIR, "i18n.mjs"), "utf8");
const STATIC_ASSETS = {
    "/app.css": { contentType: "text/css; charset=utf-8", body: CSS },
    "/app.js": { contentType: "text/javascript; charset=utf-8", body: JS },
    "/i18n.js": { contentType: "text/javascript; charset=utf-8", body: I18N_JS }
};

const CSP = [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "connect-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    "base-uri 'none'",
    "form-action 'none'"
].join("; ");

const COMMON_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
    "Content-Security-Policy": CSP
};

const entries = new Map();
const evidenceDirs = new Map();
let joinedSession = null;

function nowIso() {
    return new Date().toISOString();
}

function canonicalInstanceId(session) {
    const compact = String(session?.sessionId || "session").replace(/[^A-Za-z0-9]/g, "").slice(0, 8) || "session";
    return `context-detail-${compact}`;
}

function preferredLangForEvidence(evidenceDir) {
    try {
        const raw = JSON.parse(readFileSync(join(evidenceDir, "preferences.json"), "utf8"));
        return raw?.lang === "en" ? "en" : DEFAULT_LANG;
    } catch {
        return DEFAULT_LANG;
    }
}

function resolveEvidenceDir(session) {
    const sessionId = safeSessionId(session?.sessionId);
    if (evidenceDirs.has(sessionId)) return evidenceDirs.get(sessionId);
    const copilotHome = process.env.COPILOT_HOME || join(homedir(), ".copilot");
    const candidates = [
        join(copilotHome, "session-state", sessionId, "files", "context-detail-evidence"),
        join(session?.workspacePath || process.cwd(), "files", "context-detail-evidence")
    ];
    for (const candidate of candidates) {
        try {
            mkdirSync(candidate, { recursive: true });
            evidenceDirs.set(sessionId, candidate);
            return candidate;
        } catch {
            // Try the next candidate.
        }
    }
    const fallback = join(process.cwd(), ".context-detail-evidence");
    mkdirSync(fallback, { recursive: true });
    evidenceDirs.set(sessionId, fallback);
    return fallback;
}

function preferencesPath(entry) {
    return join(entry.evidenceDir, "preferences.json");
}

function loadPreferences(entry) {
    try {
        const parsed = JSON.parse(readFileSync(preferencesPath(entry), "utf8"));
        return normalizePreferences(parsed);
    } catch {
        return normalizePreferences(null);
    }
}

function savePreferences(entry) {
    const target = preferencesPath(entry);
    const temp = `${target}.${process.pid}.tmp`;
    const payload = JSON.stringify(entry.preferences, null, 2);
    try {
        mkdirSync(entry.evidenceDir, { recursive: true });
        writeFileSync(temp, payload, "utf8");
        renameSync(temp, target);
        entry.lastPreferenceError = null;
        return true;
    } catch (error) {
        try {
            unlinkSync(temp);
        } catch {
            // Temporary file may not exist.
        }
        try {
            writeFileSync(target, payload, "utf8");
            entry.lastPreferenceError = null;
            return true;
        } catch (fallbackError) {
            entry.lastPreferenceError = String(fallbackError?.message || fallbackError);
            return false;
        }
    }
}

async function setPreferredBase(entry, base) {
    if (base !== BASE_WINDOW && base !== BASE_PROVIDER) {
        throw new CanvasError("invalid_base", 'La base debe ser "window" o "provider".');
    }
    entry.preferences = { ...(entry.preferences || {}), base };
    const saved = savePreferences(entry);
    let view = null;
    if (entry.modelInput) {
        view = refreshViewModel(entry, { trigger: "base-change", capturedAt: nowIso() });
    }
    if (!view) {
        const snapshot = await collectSnapshot(entry, { reason: "base-change", trigger: "base" });
        view = snapshot.view || null;
    }
    persistSnapshot(entry);
    broadcastSnapshot(entry);
    return { view, saved };
}

async function setPreferredHistory(entry, enabled) {
    if (typeof enabled !== "boolean") {
        throw new CanvasError("invalid_history", "El historial local debe activarse o desactivarse con un booleano.");
    }
    entry.preferences = { ...(entry.preferences || {}), history: enabled };
    const saved = savePreferences(entry);
    if (enabled) {
        await collectSnapshot(entry, { reason: "history-toggle", trigger: "history" });
    } else {
        entry.historySummary = null;
        if (entry.modelInput) {
            entry.modelInput.history = null;
            entry.modelInput.historyDisabled = true;
            refreshViewModel(entry, { trigger: "history-change", capturedAt: nowIso() });
        }
        persistSnapshot(entry);
        broadcastSnapshot(entry);
    }
    return { view: entry.lastView ?? entry.snapshot?.view ?? null, saved };
}

function appendJsonLine(filePath, value) {
    try {
        mkdirSync(dirname(filePath), { recursive: true });
        appendFileSync(filePath, `${JSON.stringify(value)}\n`, "utf8");
        return true;
    } catch {
        return false;
    }
}

async function setPreferredLanguage(entry, lang) {
    if (!SUPPORTED_LANGS.includes(lang)) {
        throw new CanvasError("invalid_lang", 'El idioma debe ser "es" o "en".');
    }
    entry.preferences = { ...(entry.preferences || {}), lang };
    const saved = savePreferences(entry);
    let view = null;
    if (entry.modelInput) {
        view = refreshViewModel(entry, { trigger: "language-change", capturedAt: nowIso() });
    }
    if (!view) {
        const snapshot = await collectSnapshot(entry, { reason: "language-change", trigger: "language" });
        view = snapshot.view || null;
    }
    persistSnapshot(entry);
    broadcastSnapshot(entry);
    return { view, saved };
}

function recordRun(entry, payload) {
    if (!entry?.evidenceDir) return;
    appendJsonLine(join(entry.evidenceDir, "runs.jsonl"), {
        at: nowIso(),
        sessionId: entry.sessionId,
        instanceId: entry.instanceId,
        extensionId: entry.extensionId,
        openCount: entry.openCount,
        ...payload
    });
}

function persistSnapshot(entry) {
    if (!entry?.snapshot || !entry.evidenceDir) return null;
    try {
        entry.snapshot.events.live = liveSummary(entry.live);
        const target = join(entry.evidenceDir, "snapshot.json");
        writeFileSync(target, JSON.stringify(entry.snapshot, null, 2), "utf8");
        entry.lastEvidencePath = target;
        entry.lastEvidenceError = null;
        return target;
    } catch (error) {
        entry.lastEvidenceError = String(error?.message || error);
        return null;
    }
}

function pendingState(entry) {
    return {
        pending: true,
        schemaVersion: SCHEMA_VERSION,
        phase: PHASE,
        capturedAt: null,
        trigger: "pending",
        sessionId: entry.sessionId,
        instanceId: entry.instanceId,
        evidenceDir: entry.evidenceDir,
        preferences: entry.preferences ?? { base: BASE_WINDOW, history: true, lang: DEFAULT_LANG },
        view: null,
        live: liveSummary(entry.live)
    };
}

function authorize(req, url, entry) {
    const given = url.searchParams.get("token") || req.headers["x-context-detail-token"] || "";
    return authorizeToken(entry.token, typeof given === "string" ? given : "");
}

function sendJson(res, status, value) {
    const body = JSON.stringify(value);
    res.writeHead(status, { ...COMMON_HEADERS, "Content-Type": "application/json; charset=utf-8" });
    res.end(body);
}

function sendText(res, status, text) {
    res.writeHead(status, { ...COMMON_HEADERS, "Content-Type": "text/plain; charset=utf-8" });
    res.end(text);
}

function sendAsset(res, contentType, body) {
    res.writeHead(200, { ...COMMON_HEADERS, "Content-Type": contentType });
    res.end(body);
}

function broadcastSnapshot(entry) {
    if (!entry.snapshot) return;
    entry.snapshot.events.live = liveSummary(entry.live);
    const payload = `data: ${JSON.stringify(entry.snapshot)}\n\n`;
    for (const client of [...entry.clients]) {
        if (client.writableEnded || client.destroyed) {
            entry.clients.delete(client);
            continue;
        }
        try {
            client.write(payload);
        } catch {
            entry.clients.delete(client);
        }
    }
}

function scheduleBroadcast(entry, delay = 150) {
    if (entry.broadcastTimer) return;
    entry.broadcastTimer = setTimeout(() => {
        entry.broadcastTimer = null;
        broadcastSnapshot(entry);
    }, delay);
}

function scheduleLivePersist(entry, delay = 1800) {
    if (entry.livePersistTimer) clearTimeout(entry.livePersistTimer);
    entry.livePersistTimer = setTimeout(() => {
        entry.livePersistTimer = null;
        if (entry.snapshot) {
            entry.snapshot.events.live = liveSummary(entry.live);
            persistSnapshot(entry);
        }
    }, delay);
}

const collectorCallbacks = {
    onLiveUpdate(entry, info = {}) {
        if (!entry.snapshot) return;
        entry.snapshot.events.live = liveSummary(entry.live);
        // Solo las actualizaciones de vista (assistant.usage / session.usage_info)
        // justifican empujar el snapshot completo por SSE; el resto de eventos
        // (hooks, sandbox, shell_output…) pueden llegar a ráfagas y congelarían
        // el panel si se reenviara ~0,5 MB por evento.
        if (info.viewRefreshed) {
            scheduleBroadcast(entry);
            scheduleLivePersist(entry);
        }
    },
    async onSnapshot(entry, snapshot) {
        void snapshot;
        persistSnapshot(entry);
        broadcastSnapshot(entry);
    }
};

function openEventStream(entry, res) {
    if (sseCapacityExceeded(entry.clients.size)) {
        return sendJson(res, 429, { ok: false, error: "Demasiadas conexiones SSE abiertas" });
    }
    res.writeHead(200, {
        ...COMMON_HEADERS,
        "Content-Type": "text/event-stream; charset=utf-8",
        "Connection": "keep-alive",
        "X-Accel-Buffering": "no"
    });
    res.write(": connected\n\n");
    entry.clients.add(res);
    const initial = entry.snapshot ?? pendingState(entry);
    if (entry.snapshot) entry.snapshot.events.live = liveSummary(entry.live);
    res.write(`data: ${JSON.stringify(initial)}\n\n`);
    const release = registerSseClient(res, () => entry.clients.delete(res));
    if (res.destroyed || res.writableEnded) release();
}

async function handleHttp(entry, req, res) {
    req.resume();
    const method = req.method || "GET";
    let url;
    try {
        url = new URL(req.url || "/", "http://127.0.0.1");
    } catch {
        return sendText(res, 400, "Bad request");
    }
    const path = url.pathname;

    if (!isAllowedHost(req.headers.host, entry.port)) return sendText(res, 403, "Forbidden");
    if (method !== "GET" && !isAllowedOrigin(req.headers.origin, entry.origin)) return sendText(res, 403, "Forbidden");
    if (requestBodyTooLarge(req.headers["content-length"])) return sendText(res, 413, "Payload too large");

    const allowed = allowedMethods(path);
    if (!allowed) return sendText(res, 404, "Not found");
    if (!allowed.includes(method)) {
        res.setHeader("Allow", allowed.join(", "));
        return sendText(res, 405, "Method not allowed");
    }

    const asset = STATIC_ASSETS[path];
    if (asset) return sendAsset(res, asset.contentType, asset.body);

    if (!authorize(req, url, entry)) return sendText(res, 403, "Forbidden");

    if (path === "/") return sendAsset(res, "text/html; charset=utf-8", HTML);
    if (path === "/state") return sendJson(res, 200, entry.snapshot ?? pendingState(entry));
    if (path === "/events") return openEventStream(entry, res);

    if (path === "/refresh") {
        const snapshot = await collectSnapshot(entry, { reason: "ui-refresh", trigger: "ui" });
        return sendJson(res, 200, entry.snapshot ?? snapshot);
    }

    if (path === "/export") {
        const target = persistSnapshot(entry);
        let bytes = null;
        if (target) {
            try {
                bytes = readFileSync(target).byteLength;
            } catch {
                bytes = null;
            }
        }
        return sendJson(res, 200, { ok: Boolean(target), path: target, bytes, error: entry.lastEvidenceError ?? null });
    }

    if (path === "/prefer-base") {
        const base = normalizeBaseParam(url.searchParams.get("base"));
        if (!base) {
            return sendJson(res, 400, { ok: false, error: 'base debe ser "window" o "provider"' });
        }
        try {
            const result = await setPreferredBase(entry, base);
            return sendJson(res, 200, {
                ok: true,
                preferences: entry.preferences,
                persisted: result.saved,
                activeBase: result.view?.base?.active ?? null,
                preferredBase: result.view?.base?.preferred ?? entry.preferences.base
            });
        } catch (error) {
            return sendJson(res, 500, { ok: false, error: String(error?.message || error) });
        }
    }

    if (path === "/prefer-history") {
        const enabled = normalizeBooleanParam(url.searchParams.get("enabled"));
        if (enabled === null) {
            return sendJson(res, 400, { ok: false, error: 'enabled debe ser "true" o "false"' });
        }
        try {
            const result = await setPreferredHistory(entry, enabled);
            return sendJson(res, 200, {
                ok: true,
                preferences: entry.preferences,
                persisted: result.saved,
                historyDisabled: entry.preferences.history === false,
                available: result.view?.history?.available ?? false,
                count: result.view?.history?.usage?.count ?? 0
            });
        } catch (error) {
            return sendJson(res, 500, { ok: false, error: String(error?.message || error) });
        }
    }

    if (path === "/prefer-lang") {
        const lang = normalizeLangParam(url.searchParams.get("lang"));
        if (!lang) {
            return sendJson(res, 400, { ok: false, error: 'lang debe ser "es" o "en"' });
        }
        try {
            const result = await setPreferredLanguage(entry, lang);
            return sendJson(res, 200, {
                ok: true,
                preferences: entry.preferences,
                persisted: result.saved,
                lang: entry.preferences.lang,
                viewLang: result.view?.lang ?? null
            });
        } catch (error) {
            return sendJson(res, 500, { ok: false, error: String(error?.message || error) });
        }
    }

    return sendText(res, 404, "Not found");
}

async function startServer(entry) {
    if (entry.server) return entry;
    if (entry.starting) {
        await entry.starting;
        return entry;
    }
    entry.starting = (async () => {
        const server = createServer((req, res) => {
            handleHttp(entry, req, res).catch((error) => {
                if (!res.headersSent) sendJson(res, 500, { ok: false, error: String(error?.message || error) });
                else {
                    try {
                        res.end();
                    } catch {
                        // Ignore.
                    }
                }
            });
        });
        server.requestTimeout = 30000;
        server.headersTimeout = 10000;
        server.keepAliveTimeout = 5000;
        await new Promise((resolve, reject) => {
            server.once("error", reject);
            server.listen(0, "127.0.0.1", () => resolve());
        });
        const address = server.address();
        const port = typeof address === "object" && address ? address.port : 0;
        entry.server = server;
        entry.port = port;
        entry.token = generateToken(24);
        entry.origin = `http://127.0.0.1:${port}`;
        entry.url = `${entry.origin}/?token=${entry.token}`;
    })();
    try {
        await entry.starting;
    } finally {
        entry.starting = null;
    }
    return entry;
}

async function ensureEntry(ctx, source) {
    let entry = entries.get(ctx.instanceId);
    let created = false;
    if (!entry) {
        const evidenceDir = resolveEvidenceDir(ctx.session);
        entry = createEntry({
            instanceId: ctx.instanceId,
            extensionId: ctx.extensionId || "session:context-detail",
            sessionId: ctx.session.sessionId,
            evidenceDir
        });
        entries.set(ctx.instanceId, entry);
        created = true;
        recordRun(entry, { event: "entry_created", source });
    }
    if (created) entry.preferences = loadPreferences(entry);
    attachSession(entry, ctx.session, ctx.workingDirectory, collectorCallbacks);
    if (!entry.server) await startServer(entry);
    if (!entry.snapshot && !entry.collecting) {
        collectSnapshot(entry, { reason: `open:${source}`, trigger: "open" }).catch((error) => {
            recordRun(entry, { event: "collect_error", source, error: String(error?.message || error) });
        });
    }
    return entry;
}

function compactView(view) {
    if (!view) return null;
    const active = view.active;
    return {
        phase: view.phase,
        lang: view.lang,
        generatedAt: view.generatedAt,
        base: view.base,
        modelId: view.modelId,
        active: active
            ? {
                  key: active.key,
                  label: active.label,
                  available: active.available,
                  total: active.total,
                  limit: active.limit,
                  occupancy: active.occupancy,
                  source: active.source,
                  sourceLabel: active.sourceLabel,
                  at: active.at,
                  factor: active.factor,
                  rescaled: active.rescaled,
                  estimated: active.estimated,
                  freeSpace: active.freeSpace,
                  freeSpaceWithoutBuffer: active.freeSpaceWithoutBuffer,
                  buffer: active.buffer,
                  promptTokenLimit: active.promptTokenLimit,
                  compactionThreshold: active.compactionThreshold,
                  familyTotals: active.familyTotals,
                  families: (active.families || []).map((family) => ({
                      key: family.key,
                      label: family.label,
                      tokens: family.tokens,
                      share: family.share,
                      windowShare: family.windowShare,
                      rows: family.rows.map((row) => ({
                          key: row.key,
                          label: row.label,
                          tokens: row.tokens,
                          share: row.share,
                          windowShare: row.windowShare,
                          rawTokens: row.rawTokens,
                          estimated: row.estimated
                      }))
                  })),
                  barSegments: active.barSegments,
                  detailBarSegments: active.detailBarSegments
              }
            : null,
        tools: {
            counts: view.tools.counts,
            totals: view.tools.totals,
            breakdown: view.tools.breakdown,
            groups: view.tools.groups.map((group) => ({
                key: group.key,
                label: group.label,
                total: group.total,
                defs: group.defs,
                calls: group.calls,
                activeToolCount: group.activeToolCount,
                tools: group.tools.map((tool) => ({
                    name: tool.name,
                    active: tool.active,
                    deferred: tool.deferred,
                    defs: tool.defs,
                    calls: tool.calls,
                    total: tool.total,
                    share: tool.share
                }))
            })),
            deferredCount: view.tools.deferred.length
        },
        skills: {
            catalogTotal: view.skills.catalogTotal,
            enabled: view.skills.enabled,
            disabled: view.skills.disabled,
            invokedCount: view.skills.invokedCount,
            attributedTokens: view.skills.attributedTokens,
            rows: view.skills.rows.map((row) => ({
                name: row.name,
                tokens: row.tokens,
                invoked: row.invoked,
                invokedAtTurn: row.invokedAtTurn,
                inAttribution: row.inAttribution
            }))
        },
        mcp: view.mcp,
        instructions: {
            count: view.instructions.count,
            byType: view.instructions.byType,
            byLocation: view.instructions.byLocation,
            runtimeUpdatesCount: view.history.instructionUpdates.count,
            runtimeUpdatesChars: view.history.instructionUpdates.totalChars
        },
        usage: {
            sessionAvailable: view.usage.sessionAvailable,
            totals: view.usage.totals,
            cacheHit: view.usage.cacheHit,
            cacheHitBucket: view.usage.cacheHitBucket,
            lastTurn: view.usage.lastTurn,
            historyLastCall: view.usage.historyLastCall,
            lastCall: view.usage.lastCall,
            throughput: view.usage.throughput,
            totalApiDurationMs: view.usage.totalApiDurationMs,
            totalUserRequests: view.usage.totalUserRequests,
            currentModel: view.usage.currentModel
        },
        heaviestMessages: view.heaviestMessages
            ? {
                  totalTokens: view.heaviestMessages.totalTokens,
                  count: view.heaviestMessages.count,
                  topTokens: view.heaviestMessages.topTokens,
                  byRole: view.heaviestMessages.byRole,
                  messages: view.heaviestMessages.messages.slice(0, 5)
              }
            : null,
        compactions: view.compactions,
        history: {
            available: view.history.available,
            disabled: view.history.disabled,
            adapter: view.history.adapter,
            version: view.history.version,
            experimental: view.history.experimental,
            readOnly: view.history.readOnly,
            file: view.history.file,
            readAt: view.history.readAt,
            lastReadMs: view.history.lastReadMs,
            error: view.history.error,
            counters: view.history.counters,
            usage: {
                count: view.history.usage.count,
                seriesLimit: view.history.usage.seriesLimit,
                seriesDropped: view.history.usage.seriesDropped,
                seriesTruncated: view.history.usage.seriesTruncated,
                totals: view.history.usage.totals,
                cacheHit: view.history.usage.cacheHit,
                cacheHitBucket: view.history.usage.cacheHitBucket,
                byInteraction: view.history.usage.byInteraction,
                byInitiator: view.history.usage.byInitiator,
                last: view.history.usage.last,
                maxInput: view.history.usage.maxInput,
                firstAt: view.history.usage.firstAt,
                lastAt: view.history.usage.lastAt,
                series: view.history.usage.series.slice(-60)
            },
            compactions: view.history.compactions,
            instructionUpdates: {
                count: view.history.instructionUpdates.count,
                totalChars: view.history.instructionUpdates.totalChars,
                items: view.history.instructionUpdates.items.slice(-12),
                last: view.history.instructionUpdates.last
            },
            resumes: { count: view.history.resumes.count, items: view.history.resumes.items.slice(-3), last: view.history.resumes.last },
            shutdowns: { count: view.history.shutdowns.count, items: view.history.shutdowns.items.slice(-2), last: view.history.shutdowns.last }
        },
        reconciliation: view.reconciliation,
        warnings: view.warnings,
        notes: view.notes
    };
}

function compactSnapshot(entry, snapshot) {
    if (!snapshot) {
        return { ok: false, pending: true, live: liveSummary(entry.live), evidenceDir: entry.evidenceDir, preferences: entry.preferences, view: null };
    }
    const attribution = snapshot.derived?.attribution;
    const usage = snapshot.derived?.usage;
    const tools = snapshot.derived?.tools;
    const commands = snapshot.derived?.commands;
    return {
        ok: true,
        phase: snapshot.phase,
        view: compactView(snapshot.view),
        viewError: snapshot.viewError ?? null,
        preferences: entry.preferences,
        capturedAt: snapshot.capturedAt,
        trigger: snapshot.trigger,
        collectMs: snapshot.timing?.collectMs ?? null,
        sessionId: snapshot.sessionId,
        instanceId: snapshot.instanceId,
        evidenceDir: entry.evidenceDir,
        lastEvidencePath: entry.lastEvidencePath ?? null,
        checks: snapshot.checks,
        attribution: attribution
            ? {
                  totalTokens: attribution.totalTokens,
                  limit: attribution.limit,
                  promptTokenLimit: attribution.promptTokenLimit,
                  bufferTokens: attribution.bufferTokens,
                  compactionThreshold: attribution.compactionThreshold,
                  modelId: attribution.modelId,
                  categories: attribution.categories,
                  categorySum: attribution.categorySum,
                  totalTokensMinusCategorySum: attribution.totalTokensMinusCategorySum,
                  freeSpace: attribution.freeSpace,
                  derivedFreeSpace: attribution.derivedFreeSpace,
                  derivedFreeSpaceWithoutBuffer: attribution.derivedFreeSpaceWithoutBuffer,
                  buffer: attribution.buffer,
                  entriesCount: attribution.entriesCount,
                  nestedEntriesCount: attribution.nestedEntriesCount,
                  entriesByKind: attribution.entriesByKind,
                  topEntries: attribution.topEntries,
                  compactions: attribution.compactions
              }
            : null,
        contextInfo: snapshot.derived?.contextInfo ?? null,
        usage: usage
            ? {
                  totals: usage.totals,
                  cacheHit: usage.cacheHit,
                  lastCallInputTokens: usage.lastCallInputTokens,
                  lastCallOutputTokens: usage.lastCallOutputTokens,
                  totalUserRequests: usage.totalUserRequests,
                  models: usage.models,
                  cacheTokensExceedInput: usage.cacheTokensExceedInput
              }
            : null,
        tools: tools ? { count: tools.count, mcp: tools.mcp, nonMcp: tools.nonMcp, deferred: tools.deferred, servers: tools.servers } : null,
        commands: commands
            ? { count: commands.count, ours: commands.ours, clientCommands: commands.clientCommands, bySourceKind: commands.bySourceKind }
            : null,
        instructions: snapshot.derived?.instructions
            ? {
                  count: snapshot.derived.instructions.count,
                  byType: snapshot.derived.instructions.byType,
                  byLocation: snapshot.derived.instructions.byLocation,
                  sourceLabels: snapshot.derived.instructions.sources.map((source) => ({ label: source.label, type: source.type, location: source.location, contentLength: source.contentLength }))
              }
            : null,
        skills: snapshot.derived?.skills ? { count: snapshot.derived.skills.count, enabled: snapshot.derived.skills.enabled, bySource: snapshot.derived.skills.bySource } : null,
        skillsInvoked: snapshot.derived?.skillsInvoked ?? null,
        mcp: snapshot.derived?.mcp ?? null,
        probes: Object.fromEntries(
            Object.entries(snapshot.probes || {}).map(([key, value]) => [
                key,
                { ok: value.ok, ms: value.ms, error: value.error ?? null }
            ])
        ),
        live: {
            count: entry.live.count,
            firstAt: entry.live.firstAt,
            lastAt: entry.live.lastAt,
            byType: Object.fromEntries([...entry.live.byType.entries()].map(([type, info]) => [type, info.count]))
        },
        history: snapshot.events?.history
            ? {
                  eventsCount: snapshot.events.history.events?.count ?? null,
                  rawCount: snapshot.events.history.rawEvents?.count ?? null,
                  rawTypes: snapshot.events.history.rawEvents?.byType
                      ? Object.keys(snapshot.events.history.rawEvents.byType)
                      : [],
                  eventLogReadCount: snapshot.events.history.eventLogRead?.count ?? null,
                  eventLogReadHasMore: snapshot.events.history.eventLogRead?.hasMore ?? null,
                  eventLogReadTypes: snapshot.events.history.eventLogRead?.byType
                      ? Object.keys(snapshot.events.history.eventLogRead.byType)
                      : [],
                  eventLogUsageCount: snapshot.events.history.eventLogUsage?.count ?? null,
                  eventLogUsageTypes: snapshot.events.history.eventLogUsage?.byType
                      ? Object.keys(snapshot.events.history.eventLogUsage.byType)
                      : [],
                  eventLogForwardCount: snapshot.events.history.eventLogForward?.count ?? null,
                  eventLogForwardTypes: snapshot.events.history.eventLogForward?.byType
                      ? Object.keys(snapshot.events.history.eventLogForward.byType)
                      : []
              }
            : null
    };
}

function withTimeout(promise, timeoutMs, label) {
    let timer;
    return Promise.race([
        Promise.resolve(promise),
        new Promise((_, reject) => {
            timer = setTimeout(() => {
                const error = new Error(`Timeout de ${label} tras ${timeoutMs} ms`);
                error.code = "ACTION_TIMEOUT";
                reject(error);
            }, timeoutMs);
        })
    ]).finally(() => clearTimeout(timer));
}

async function commandCheck(entry, ctx) {
    const session = ctx.session;
    const canonical = canonicalInstanceId(session);
    const result = { at: nowIso(), canonicalInstanceId: canonical, steps: [] };
    const commandsNs = session.rpc?.commands;
    const canvasNs = session.rpc?.canvas;
    if (typeof commandsNs?.list !== "function") {
        result.listError = "commands.list no está disponible";
    } else {
        try {
            const list = await withTimeout(
                commandsNs.list({ includeBuiltins: true, includeSkills: true, includeClientCommands: true }),
                8000,
                "commands.list"
            );
            const all = Array.isArray(list?.commands) ? list.commands : [];
            const matches = all.filter((command) => /context[-_]?detail/i.test(String(command?.name || "")));
            result.registered = matches.length > 0;
            result.commandCount = all.length;
            result.matches = sanitize(matches, { maxArray: 10, maxString: 300 });
            result.steps.push({ step: "list", ok: true });
        } catch (error) {
            result.registered = false;
            result.listError = String(error?.message || error);
            result.steps.push({ step: "list", ok: false, error: result.listError });
        }
    }

    const before = typeof canvasNs?.listOpen === "function" ? await canvasNs.listOpen().catch(() => null) : null;
    result.openBefore = (before?.openCanvases || []).map((canvas) => ({
        instanceId: canvas?.instanceId,
        canvasId: canvas?.canvasId,
        extensionId: canvas?.extensionId,
        title: canvas?.title,
        hasUrl: Boolean(canvas?.url)
    }));

    if (typeof commandsNs?.execute === "function") {
        try {
            const started = performance.now();
            const executed = await withTimeout(
                commandsNs.execute({ commandName: "context-detail", args: "" }),
                15000,
                "commands.execute"
            );
            result.execute = sanitize(executed);
            result.executeMs = Math.round(performance.now() - started);
            result.steps.push({ step: "execute", ok: !executed?.error, result: sanitize(executed) });
        } catch (error) {
            result.executeError = String(error?.message || error);
            result.steps.push({ step: "execute", ok: false, error: result.executeError });
        }
    } else {
        result.executeError = "commands.execute no está disponible";
    }

    await new Promise((resolve) => setTimeout(resolve, 700));
    const after = typeof canvasNs?.listOpen === "function" ? await canvasNs.listOpen().catch(() => null) : null;
    result.openAfter = (after?.openCanvases || []).map((canvas) => ({
        instanceId: canvas?.instanceId,
        canvasId: canvas?.canvasId,
        extensionId: canvas?.extensionId,
        title: canvas?.title,
        hasUrl: Boolean(canvas?.url)
    }));
    const commandInstanceIds = new Set([canonical, fallbackInstanceId(canonical)]);
    result.openedOrFocused = result.openAfter.some(
        (canvas) => canvas.canvasId === CANVAS_ID && commandInstanceIds.has(canvas.instanceId)
    );
    result.steps.push({ step: "listOpen", ok: Boolean(entry.server), openCount: result.openAfter.length });
    result.entryServerActive = Boolean(entry.server && entry.server.listening);
    result.commandLogPath = join(entry.evidenceDir, "commands.jsonl");
    recordRun(entry, { event: "command_check", result });
    return result;
}

async function handleContextDetailCommand(commandContext) {
    const session = joinedSession;
    const evidenceDir = resolveEvidenceDir(session);
    const logPath = join(evidenceDir, "commands.jsonl");
    const canonical = canonicalInstanceId(session);
    const args = typeof commandContext?.args === "string" ? commandContext.args : "";
    const request = { canvasId: CANVAS_ID, instanceId: canonical, input: { source: "command", args } };
    appendJsonLine(logPath, {
        at: nowIso(),
        event: "command_invoked",
        command: commandContext?.commandName || "context-detail",
        rawCommand: String(commandContext?.command || "").slice(0, 120),
        sessionId: session?.sessionId ?? null,
        request
    });
    try {
        if (typeof session?.rpc?.canvas?.open !== "function") {
            throw new Error("session.rpc.canvas.open no está disponible");
        }
        const canvas = session.rpc.canvas;
        const { request: openedRequest, opened, attempts } = await openContextDetailCanvas({
            canvas,
            canvasId: CANVAS_ID,
            instanceId: canonical,
            input: request.input,
            close: typeof canvas.close === "function" ? (params) => canvas.close(params) : undefined
        });
        appendJsonLine(logPath, {
            at: nowIso(),
            event: "command_open_ok",
            instanceId: opened?.instanceId ?? openedRequest.instanceId,
            canvasId: opened?.canvasId ?? openedRequest.canvasId,
            extensionId: opened?.extensionId ?? null,
            title: opened?.title ?? null,
            hasUrl: Boolean(opened?.url),
            status: opened?.status ?? null,
            attempts
        });
        try {
            await session.log("Context detail abierto en el panel lateral.", { ephemeral: true });
        } catch {
            // Logging to the timeline is best-effort.
        }
    } catch (error) {
        const message = String(error?.message || error);
        const launchPermission = isLaunchPermissionError(message);
        appendJsonLine(logPath, {
            at: nowIso(),
            event: "command_open_error",
            error: message,
            code: error?.code ?? null,
            launchPermission
        });
        if (launchPermission) {
            const hint = launchPermissionHint(preferredLangForEvidence(evidenceDir), extensionIdFromError(message));
            try {
                await session.log(hint, { ephemeral: true });
            } catch {
                // Logging to the timeline is best-effort.
            }
        }
    }
}

const actionHandlers = {
    async refresh(ctx) {
        const entry = await ensureEntry(ctx, "action:refresh");
        const snapshot = await collectSnapshot(entry, { reason: "action-refresh", trigger: "action" });
        return compactSnapshot(entry, snapshot);
    },
    async snapshot(ctx) {
        const entry = await ensureEntry(ctx, "action:snapshot");
        return compactSnapshot(entry, entry.snapshot);
    },
    async export(ctx) {
        const entry = await ensureEntry(ctx, "action:export");
        if (!entry.snapshot) await collectSnapshot(entry, { reason: "action-export", trigger: "action" }).catch(() => null);
        const target = persistSnapshot(entry);
        return {
            ok: Boolean(target),
            path: target,
            evidenceDir: entry.evidenceDir,
            bytes: target ? readFileSync(target).byteLength : null,
            error: entry.lastEvidenceError ?? null
        };
    },
    async command_check(ctx) {
        const entry = await ensureEntry(ctx, "action:command_check");
        return commandCheck(entry, ctx);
    },
    async set_base(ctx) {
        const entry = await ensureEntry(ctx, "action:set_base");
        const base = ctx.input?.base;
        if (base !== BASE_WINDOW && base !== BASE_PROVIDER) {
            throw new CanvasError("invalid_base", 'El input.base debe ser "window" o "provider".');
        }
        await setPreferredBase(entry, base);
        return compactSnapshot(entry, entry.snapshot);
    },
    async set_history(ctx) {
        const entry = await ensureEntry(ctx, "action:set_history");
        const enabled = ctx.input?.enabled;
        if (typeof enabled !== "boolean") {
            throw new CanvasError("invalid_history", "El input.enabled debe ser booleano.");
        }
        await setPreferredHistory(entry, enabled);
        return compactSnapshot(entry, entry.snapshot);
    },
    async set_lang(ctx) {
        const entry = await ensureEntry(ctx, "action:set_lang");
        const lang = ctx.input?.lang;
        if (!SUPPORTED_LANGS.includes(lang)) {
            throw new CanvasError("invalid_lang", 'El input.lang debe ser "es" o "en".');
        }
        await setPreferredLanguage(entry, lang);
        return compactSnapshot(entry, entry.snapshot);
    }
};

const commandDeclaration = manifest.commands?.find((command) => command.name === "context-detail") ?? {
    name: "context-detail",
    description: "Abre o enfoca el panel Context detail de esta sesión."
};

const [canvasDeclaration] = manifest.canvases;

const contextDetailCanvas = createCanvas({
    ...canvasDeclaration,
    actions: canvasDeclaration.actions.map((action) => {
        const handler = actionHandlers[action.name];
        if (typeof handler !== "function") {
            throw new CanvasError("missing_handler", `No hay handler para la acción "${action.name}"`);
        }
        return { ...action, handler };
    }),
    open: async (ctx) => {
        const source = typeof ctx.input?.source === "string" ? ctx.input.source.slice(0, 64) : "open";
        const entry = await ensureEntry(ctx, source);
        entry.openCount += 1;
        entry.lastOpenSource = source;
        recordRun(entry, { event: "canvas_open", source, openCount: entry.openCount, origin: entry.origin });
        return {
            title: "Context detail",
            url: entry.url,
            status: entry.preferences?.lang === "en" ? "Read-only" : "Solo lectura"
        };
    },
    onClose: async (ctx) => {
        const entry = entries.get(ctx.instanceId);
        if (!entry) return;
        recordRun(entry, { event: "canvas_close", source: "host" });
        if (entry.refreshTimer) clearTimeout(entry.refreshTimer);
        if (entry.broadcastTimer) clearTimeout(entry.broadcastTimer);
        if (entry.livePersistTimer) clearTimeout(entry.livePersistTimer);
        if (entry.unsubscribe) {
            try {
                entry.unsubscribe();
            } catch {
                // Ignore.
            }
        }
        for (const client of entry.clients) {
            try {
                client.end();
            } catch {
                // Ignore.
            }
        }
        entry.clients.clear();
        if (entry.server) {
            const server = entry.server;
            await new Promise((resolve) => {
                server.close(() => resolve());
                server.closeIdleConnections?.();
                server.closeAllConnections?.();
            });
        }
        entries.delete(ctx.instanceId);
    }
});

joinedSession = await joinSession({
    interaction: {
        commands: [
            {
                name: commandDeclaration.name,
                description: commandDeclaration.description,
                handler: handleContextDetailCommand
            }
        ]
    },
    canvases: { definitions: [contextDetailCanvas] }
});
