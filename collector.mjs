// Read-only collector for the phase 0 spike. It queries the session's RPC
// surface, subscribes to live events and keeps the latest sanitized snapshot.

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { sanitize, shape, eventFacts, safeSessionId } from "./sanitize.mjs";
import { buildModel, BASE_WINDOW, PHASE, SCHEMA_VERSION, HEAVIEST_MESSAGES_LIMIT } from "./model.mjs";
import { createHistoryAccumulator, refreshHistoryFile } from "./history.mjs";

const LIVE_RECENT_LIMIT = 24;
const LIVE_FACTS_LIMIT = 6;

const LIVE_VIEW_EVENTS = new Set(["assistant.usage", "session.usage_info"]);

const AUTO_REFRESH_EVENTS = new Set([
    "assistant.turn_end",
    "session.idle",
    "session.compaction_start",
    "session.compaction_complete",
    "session.context_cleared",
    "session.model_change",
    "session.tools_updated",
    "session.skills_loaded",
    "session.mcp_servers_loaded",
    "session.mcp_server_tools_loaded",
    "session.mcp_server_removed",
    "session.mcp_server_status_changed",
    "instruction.update"
]);

function round(ms) {
    return Math.round(ms * 100) / 100;
}

function nowIso() {
    return new Date().toISOString();
}

function errorInfo(error) {
    if (!error || typeof error !== "object") {
        return { name: "Error", message: String(error).slice(0, 500) };
    }
    const info = {
        name: error.name || "Error",
        message: String(error.message || error).slice(0, 500)
    };
    for (const key of ["code", "data", "errno", "syscall", "status", "errorType"]) {
        if (error[key] !== undefined) {
            info[key] = sanitize(error[key], { maxString: 240, maxDepth: 4, maxArray: 30 });
        }
    }
    if (error.cause !== undefined) {
        info.cause = String(error.cause?.message || error.cause).slice(0, 300);
    }
    return info;
}

async function probe(fn, timeoutMs = 8000) {
    const started = performance.now();
    let timer;
    try {
        const value = await Promise.race([
            Promise.resolve().then(fn),
            new Promise((_, reject) => {
                timer = setTimeout(() => {
                    const error = new Error(`Timeout tras ${timeoutMs} ms`);
                    error.code = "PROBE_TIMEOUT";
                    reject(error);
                }, timeoutMs);
            })
        ]);
        return { ok: true, ms: round(performance.now() - started), value };
    } catch (error) {
        return { ok: false, ms: round(performance.now() - started), error: errorInfo(error) };
    } finally {
        clearTimeout(timer);
    }
}

function notAvailable(label) {
    return {
        ok: false,
        ms: 0,
        error: { name: "NotAvailable", message: `Método no disponible en session.rpc: ${label}` }
    };
}

function apiDescription(rpc) {
    const result = {};
    for (const key of Object.keys(rpc || {})) {
        let value;
        try {
            value = rpc[key];
        } catch {
            result[key] = ["[getter-failed]"];
            continue;
        }
        if (typeof value === "function") {
            result[key] = ["(función)"];
        } else if (value && typeof value === "object") {
            result[key] = Object.keys(value).filter((child) => typeof value[child] === "function").slice(0, 80);
        }
    }
    return result;
}

function safeEnv() {
    const keys = Object.keys(process.env).filter((key) => /copilot|session|extension/i.test(key)).sort();
    const values = {};
    for (const key of ["COPILOT_HOME", "COPILOT_VERSION", "SESSION_ID", "NODE_VERSION"]) {
        if (process.env[key]) values[key] = String(process.env[key]).slice(0, 240);
    }
    return { envNames: keys.slice(0, 40), values };
}

function resolveEventsPath(entry, session) {
    if (entry.eventsFilePath && existsSync(entry.eventsFilePath)) return entry.eventsFilePath;
    const candidates = [];
    if (entry.evidenceDir) {
        candidates.push(join(dirname(entry.evidenceDir), "..", "events.jsonl"));
    }
    if (session?.sessionId) {
        const copilotHome = process.env.COPILOT_HOME || join(homedir(), ".copilot");
        candidates.push(join(copilotHome, "session-state", safeSessionId(session.sessionId), "events.jsonl"));
    }
    if (session?.workspacePath) candidates.push(join(session.workspacePath, "events.jsonl"));
    const found = candidates.find((candidate) => {
        try {
            return existsSync(candidate);
        } catch {
            return false;
        }
    });
    return found || candidates[0] || join(process.cwd(), "events.jsonl");
}

function describeAttribution(attribution) {
    if (!attribution || typeof attribution !== "object") return null;
    const categories = attribution.categories && typeof attribution.categories === "object" ? attribution.categories : {};
    const entries = Array.isArray(attribution.entries) ? attribution.entries : [];
    const byKind = {};
    for (const entry of entries) {
        const kind = String(entry?.kind ?? "unknown");
        const bucket = (byKind[kind] ||= { count: 0, tokens: 0 });
        bucket.count += 1;
        bucket.tokens += Number(entry?.tokens) || 0;
    }
    const topEntries = [...entries]
        .sort((left, right) => (Number(right?.tokens) || 0) - (Number(left?.tokens) || 0))
        .slice(0, 10)
        .map((entry) => ({
            id: entry.id,
            kind: entry.kind,
            label: entry.label,
            tokens: entry.tokens,
            parentId: entry.parentId ?? null
        }));
    const categorySum =
        (Number(categories.systemPrompt) || 0) +
        (Number(categories.customInstructions) || 0) +
        (Number(categories.systemTools) || 0) +
        (Number(categories.mcpTools) || 0) +
        (Number(categories.messages) || 0);
    const totalTokens = Number(attribution.totalTokens) || 0;
    const limit = Number(attribution.limit) || 0;
    const buffer = Number(categories.buffer ?? attribution.bufferTokens) || 0;
    return {
        totalTokens,
        limit,
        promptTokenLimit: attribution.promptTokenLimit ?? null,
        bufferTokens: attribution.bufferTokens ?? null,
        compactionThreshold: attribution.compactionThreshold ?? null,
        modelId: attribution.modelId ?? null,
        modelSource: attribution.modelSource ?? null,
        categories,
        categorySum,
        totalTokensMinusCategorySum: totalTokens - categorySum,
        freeSpace: categories.freeSpace ?? null,
        derivedFreeSpace: limit > 0 ? Math.max(0, limit - totalTokens - buffer) : null,
        derivedFreeSpaceWithoutBuffer: limit > 0 ? Math.max(0, limit - totalTokens) : null,
        buffer,
        entriesCount: entries.length,
        nestedEntriesCount: entries.filter((entry) => entry.parentId).length,
        entriesByKind: byKind,
        topEntries,
        compactions: attribution.compactions?.count ?? null
    };
}

function summarizeTools(result) {
    const tools = Array.isArray(result?.tools) ? result.tools : null;
    if (!tools) return { count: 0, note: "tools.getCurrentMetadata devolvió null o sin tools" };
    const summary = {
        count: tools.length,
        mcp: 0,
        nonMcp: 0,
        deferred: 0,
        byServer: {},
        tools: [],
        samples: []
    };
    for (const tool of tools) {
        const deferred = tool?.deferLoading === true;
        if (deferred) summary.deferred += 1;
        const isMcp = Boolean(tool?.mcpServerName);
        if (isMcp) summary.mcp += 1;
        else summary.nonMcp += 1;
        const server = isMcp ? String(tool.mcpServerName) : "(sin servidor MCP)";
        summary.byServer[server] = (summary.byServer[server] || 0) + 1;
        const schema = tool?.input_schema && typeof tool.input_schema === "object" ? tool.input_schema : null;
        const properties = schema?.properties && typeof schema.properties === "object" ? Object.keys(schema.properties) : [];
        summary.tools.push({
            name: tool?.name,
            namespacedName: tool?.namespacedName ?? null,
            mcpServerName: tool?.mcpServerName ?? null,
            mcpToolName: tool?.mcpToolName ?? null,
            mcpServerDisplayName: tool?.mcpServerDisplayName ?? null,
            deferLoading: deferred,
            descriptionLength: typeof tool?.description === "string" ? tool.description.length : 0,
            inputSchemaKeys: schema ? Object.keys(schema).slice(0, 12) : [],
            paramCount: properties.length,
            requiredCount: Array.isArray(schema?.required) ? schema.required.length : 0
        });
        if (summary.samples.length < 3 && (!isMcp || summary.samples.length === 0)) {
            summary.samples.push(sanitize(tool, { maxString: 360, maxDepth: 6, maxArray: 40, maxKeys: 40 }));
        }
    }
    summary.servers = Object.entries(summary.byServer)
        .sort((left, right) => right[1] - left[1])
        .map(([name, count]) => ({ name, count }));
    return summary;
}

function summarizeUsage(metrics) {
    if (!metrics || typeof metrics !== "object") return null;
    const models = [];
    const totals = { requests: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 };
    for (const [model, value] of Object.entries(metrics.modelMetrics || {})) {
        const usage = value?.usage || {};
        const requests = Number(value?.requests?.count) || 0;
        const entry = {
            model,
            requests,
            cost: value?.requests?.cost ?? null,
            inputTokens: Number(usage.inputTokens) || 0,
            outputTokens: Number(usage.outputTokens) || 0,
            cacheReadTokens: Number(usage.cacheReadTokens) || 0,
            cacheWriteTokens: Number(usage.cacheWriteTokens) || 0,
            reasoningTokens: Number(usage.reasoningTokens) || 0,
            totalNanoAiu: value?.totalNanoAiu ?? null
        };
        models.push(entry);
        totals.requests += entry.requests;
        totals.inputTokens += entry.inputTokens;
        totals.outputTokens += entry.outputTokens;
        totals.cacheReadTokens += entry.cacheReadTokens;
        totals.cacheWriteTokens += entry.cacheWriteTokens;
        totals.reasoningTokens += entry.reasoningTokens;
    }
    models.sort((left, right) => right.inputTokens - left.inputTokens);
    const cacheHit = totals.inputTokens > 0 ? totals.cacheReadTokens / totals.inputTokens : null;
    const accountedCache = totals.cacheReadTokens + totals.cacheWriteTokens;
    return {
        totals,
        models,
        cacheHit,
        cacheDenominatorNote: "inputTokens incluye cacheReadTokens y cacheWriteTokens; hit = cacheReadTokens / inputTokens",
        cacheTokensExceedInput: accountedCache > totals.inputTokens,
        lastCallInputTokens: metrics.lastCallInputTokens ?? null,
        lastCallOutputTokens: metrics.lastCallOutputTokens ?? null,
        totalUserRequests: metrics.totalUserRequests ?? null,
        currentModel: metrics.currentModel ?? null,
        totalApiDurationMs: metrics.totalApiDurationMs ?? null,
        totalPremiumRequestCost: metrics.totalPremiumRequestCost ?? null,
        sessionStartTime: metrics.sessionStartTime ?? null,
        aiCreditsStatus: metrics.aiCreditsStatus ?? null,
        tokenDetailsKeys: metrics.tokenDetails && typeof metrics.tokenDetails === "object" ? Object.keys(metrics.tokenDetails) : []
    };
}

function summarizeCommands(result) {
    const commands = Array.isArray(result?.commands) ? result.commands : [];
    const bySourceKind = {};
    for (const command of commands) {
        const key = `${command?.source ?? "?"} / ${command?.kind ?? "?"}`;
        bySourceKind[key] = (bySourceKind[key] || 0) + 1;
    }
    const ours = commands.filter((command) => /context[-_]?detail/i.test(String(command?.name || "")));
    const clientCommands = commands.filter(
        (command) => String(command?.source) === "protocol-client" || String(command?.kind) === "client"
    );
    return {
        count: commands.length,
        bySourceKind,
        ours: sanitize(ours, { maxArray: 10, maxString: 300 }),
        clientCommands: sanitize(clientCommands.slice(0, 40), { maxString: 220 }),
        firstNames: commands.slice(0, 20).map((command) => command?.name)
    };
}

function summarizeCanvases(listResult, openResult) {
    const declared = Array.isArray(listResult?.canvases) ? listResult.canvases : [];
    const open = Array.isArray(openResult?.openCanvases) ? openResult.openCanvases : [];
    return {
        declaredCount: declared.length,
        declared: declared.map((canvas) => ({
            canvasId: canvas?.canvasId ?? canvas?.id ?? null,
            displayName: canvas?.displayName ?? null,
            extensionId: canvas?.extensionId ?? null,
            extensionName: canvas?.extensionName ?? null,
            descriptionLength: typeof canvas?.description === "string" ? canvas.description.length : 0,
            actionNames: Array.isArray(canvas?.actions) ? canvas.actions.map((action) => action?.name).filter(Boolean) : [],
            inputSchemaKeys: canvas?.inputSchema && typeof canvas.inputSchema === "object" ? Object.keys(canvas.inputSchema).slice(0, 12) : []
        })),
        openCount: open.length,
        open: open.map((canvas) => ({
            instanceId: canvas?.instanceId ?? null,
            canvasId: canvas?.canvasId ?? null,
            extensionId: canvas?.extensionId ?? null,
            extensionName: canvas?.extensionName ?? null,
            title: canvas?.title ?? null,
            status: canvas?.status ?? null,
            hasUrl: Boolean(canvas?.url),
            url: sanitize(canvas?.url ?? null, { maxString: 200 })
        }))
    };
}

function summarizeInstructions(result) {
    const sources = Array.isArray(result?.sources) ? result.sources : [];
    const byType = {};
    const byLocation = {};
    const items = sources.map((source) => {
        const type = String(source?.type ?? "unknown");
        const location = String(source?.location ?? "unknown");
        byType[type] = (byType[type] || 0) + 1;
        byLocation[location] = (byLocation[location] || 0) + 1;
        return {
            id: source?.id ?? null,
            label: source?.label ?? null,
            type: source?.type ?? null,
            location: source?.location ?? null,
            sourcePath: source?.sourcePath ?? null,
            applyTo: Array.isArray(source?.applyTo) ? source.applyTo.slice(0, 12) : source?.applyTo ?? null,
            description: sanitize(source?.description ?? null, { maxString: 160 }),
            defaultDisabled: source?.defaultDisabled ?? null,
            pluginId: source?.pluginId ?? null,
            contentLength: typeof source?.content === "string" ? source.content.length : null
        };
    });
    return { count: sources.length, byType, byLocation, sources: items };
}

function summarizeSkills(result) {
    const skills = Array.isArray(result?.skills) ? result.skills : [];
    const bySource = {};
    const enabled = { true: 0, false: 0 };
    for (const skill of skills) {
        const source = String(skill?.source ?? "unknown");
        bySource[source] = (bySource[source] || 0) + 1;
        enabled[skill?.enabled === false ? "false" : "true"] += 1;
    }
    return {
        count: skills.length,
        enabled,
        bySource,
        skills: sanitize(skills.slice(0, 80), { maxString: 160, maxArray: 80, maxDepth: 5 })
    };
}

function summarizeInvoked(result) {
    const invoked = Array.isArray(result?.skills) ? result.skills : [];
    return {
        count: invoked.length,
        skills: invoked.map((skill) => ({
            name: skill?.name ?? null,
            path: skill?.path ?? null,
            invokedAtTurn: skill?.invokedAtTurn ?? null,
            allowedTools: Array.isArray(skill?.allowedTools) ? skill.allowedTools.slice(0, 12) : null,
            contentLength: typeof skill?.content === "string" ? skill.content.length : null,
            argumentsLength: typeof skill?.arguments === "string" ? skill.arguments.length : null
        }))
    };
}

function summarizeMcp(result) {
    if (!result || typeof result !== "object") return null;
    const servers = Array.isArray(result.servers) ? result.servers : [];
    const byStatus = {};
    const items = servers.map((server) => {
        const status = String(server?.status ?? "unknown");
        byStatus[status] = (byStatus[status] || 0) + 1;
        const instructions = server?.serverMetadata?.instructions;
        return {
            name: server?.name ?? null,
            displayName: server?.displayName ?? null,
            status: server?.status ?? null,
            source: server?.source ?? null,
            sourcePlugin: server?.sourcePlugin ?? null,
            type: server?.type ?? null,
            hasUrl: Boolean(server?.url),
            hasError: Boolean(server?.error),
            error: sanitize(server?.error ?? null, { maxString: 160 }),
            instructionsLength: typeof instructions === "string" ? instructions.length : null
        };
    });
    return {
        count: servers.length,
        byStatus,
        servers: items,
        hostKeys: result.host && typeof result.host === "object" ? Object.keys(result.host).slice(0, 20) : []
    };
}

function summarizeEventListProbe(result) {
    if (!result.ok) return { ok: false, ms: result.ms, error: result.error };
    const list = result.value;
    if (!Array.isArray(list)) {
        return { ok: true, ms: result.ms, count: null, valueShape: shape(list) };
    }
    const byType = {};
    for (const event of list) {
        const type = String(event?.type ?? "unknown");
        const bucket = (byType[type] ||= { count: 0, firstAt: null, lastAt: null, sampleShape: null, facts: null });
        bucket.count += 1;
        if (event?.timestamp) {
            bucket.firstAt ??= event.timestamp;
            bucket.lastAt = event.timestamp;
        }
        if (!bucket.sampleShape) {
            bucket.sampleShape = {
                envelopeKeys: Object.keys(event || {}).slice(0, 16),
                dataShape: shape(event?.data, 0, 3)
            };
        }
        if (!bucket.facts) {
            const facts = eventFacts(event);
            if (facts && Object.keys(facts).length > 0) bucket.facts = facts;
        }
    }
    return { ok: true, ms: result.ms, count: list.length, byType };
}

function summarizeEventPage(probeResult) {
    if (!probeResult.ok) return { ok: false, ms: probeResult.ms, error: probeResult.error };
    const value = probeResult.value;
    const events = Array.isArray(value?.events) ? value.events : Array.isArray(value) ? value : [];
    const summary = summarizeEventListProbe({ ok: true, ms: probeResult.ms, value: events });
    return {
        ...summary,
        hasMore: value?.hasMore ?? null,
        cursorStatus: value?.cursorStatus ?? null,
        cursorLength: typeof value?.cursor === "string" ? value.cursor.length : null
    };
}

function summarizeHistory(eventsProbeResult, rawProbeResult, eventLogProbeResult, eventLogUsageProbeResult, eventLogForwardProbeResult) {
    return {
        events: summarizeEventListProbe(eventsProbeResult),
        rawEvents: summarizeEventListProbe(rawProbeResult),
        eventLogRead: eventLogProbeResult ? summarizeEventPage(eventLogProbeResult) : null,
        eventLogUsage: eventLogUsageProbeResult ? summarizeEventPage(eventLogUsageProbeResult) : null,
        eventLogForward: eventLogForwardProbeResult ? summarizeEventPage(eventLogForwardProbeResult) : null,
        notes: [
            "getEvents(): API tipada de historial; getRawEvents(): historial crudo con enteros seguros; eventLog.read(history, backward/forward): lectura paginada del log persistido.",
            "Los eventos efímeros (assistant.usage, session.usage_info, tools/skills/mcp loaded…) pueden no persistir; se compara su presencia en vivo, en getEvents/getRawEvents y en eventLog.read.",
            "eventLog.read se pide con view=history, includeEphemeral=false, max=500; además se prueba un filtro por tipos de usage/compactación (máx. 1000) y una lectura forward (máx. 500)."
        ]
    };
}

export function liveSummary(live) {
    const byType = {};
    for (const [type, info] of live.byType.entries()) {
        byType[type] = {
            count: info.count,
            firstAt: info.firstAt,
            lastAt: info.lastAt,
            sampleShape: info.sampleShape,
            facts: info.facts
        };
    }
    return {
        count: live.count,
        firstAt: live.firstAt,
        lastAt: live.lastAt,
        byType,
        recent: live.recent
    };
}

export function latestLiveFacts(live, type) {
    const info = live?.byType?.get(type);
    if (!info || !Array.isArray(info.facts) || info.facts.length === 0) return null;
    return info.facts[info.facts.length - 1];
}

export function refreshViewModel(entry, options = {}) {
    if (!entry.modelInput) return null;
    const modelInput = entry.modelInput;
    modelInput.preferenceBase = entry.preferences?.base || modelInput.preferenceBase || BASE_WINDOW;
    modelInput.liveUsageInfo = latestLiveFacts(entry.live, "session.usage_info");
    modelInput.liveAssistantUsage = latestLiveFacts(entry.live, "assistant.usage");
    modelInput.evidenceDir = entry.evidenceDir;
    modelInput.sessionId = modelInput.sessionId || entry.sessionId;
    modelInput.lang = entry.preferences?.lang || modelInput.lang || "es";
    if (options.capturedAt) modelInput.capturedAt = options.capturedAt;
    if (options.trigger) modelInput.trigger = options.trigger;
    if (options.collectMs !== undefined) modelInput.collectMs = options.collectMs;
    const view = buildModel(modelInput);
    entry.lastView = view;
    if (entry.snapshot) {
        entry.snapshot.view = view;
        entry.snapshot.viewError = null;
    }
    return view;
}

export function createEntry({ instanceId, extensionId, sessionId, evidenceDir }) {
    return {
        instanceId,
        extensionId,
        sessionId,
        evidenceDir,
        session: null,
        workingDirectory: null,
        createdAt: nowIso(),
        openCount: 0,
        lastOpenSource: null,
        live: { count: 0, firstAt: null, lastAt: null, byType: new Map(), recent: [] },
        preferences: { base: BASE_WINDOW },
        modelInput: null,
        lastView: null,
        snapshot: null,
        collecting: null,
        queuedTrigger: null,
        unsubscribe: null,
        refreshTimer: null,
        broadcastTimer: null,
        livePersistTimer: null,
        historyAcc: createHistoryAccumulator(),
        eventsFilePath: null,
        historySummary: null,
        clients: new Set(),
        server: null,
        url: null,
        origin: null,
        port: null,
        token: null,
        starting: null,
        callbacks: {},
        lastCollect: null,
        lastLiveError: null
    };
}

export function attachSession(entry, session, workingDirectory, callbacks) {
    entry.callbacks = callbacks || entry.callbacks;
    const sameSession = entry.session === session;
    entry.session = session;
    entry.workingDirectory = workingDirectory ?? null;
    if (sameSession && entry.unsubscribe) return;
    if (entry.unsubscribe) {
        try {
            entry.unsubscribe();
        } catch {
            // The old connection may already be gone.
        }
    }
    entry.unsubscribe = session.on((event) => {
        try {
            handleLiveEvent(entry, event);
        } catch (error) {
            entry.lastLiveError = errorInfo(error);
        }
    });
}

function handleLiveEvent(entry, event) {
    if (!event || typeof event !== "object") return;
    const type = String(event.type || "unknown");
    const at = event.timestamp || nowIso();
    const live = entry.live;
    live.count += 1;
    live.firstAt ??= at;
    live.lastAt = at;

    const info = live.byType.get(type) || {
        count: 0,
        firstAt: null,
        lastAt: null,
        sampleShape: null,
        facts: []
    };
    info.count += 1;
    info.firstAt ??= at;
    info.lastAt = at;
    if (!info.sampleShape) {
        info.sampleShape = {
            envelopeKeys: Object.keys(event).slice(0, 16),
            dataShape: shape(event.data, 0, 3)
        };
    }
    const facts = eventFacts(event);
    if (facts && Object.keys(facts).length > 0) {
        info.facts.push({ at, ...facts });
        if (info.facts.length > LIVE_FACTS_LIMIT) info.facts.shift();
    }
    live.byType.set(type, info);

    live.recent.push({ type, at, facts: facts ?? null });
    if (live.recent.length > LIVE_RECENT_LIMIT) live.recent.shift();

    let viewRefreshed = false;
    if (LIVE_VIEW_EVENTS.has(type) && entry.modelInput && entry.snapshot) {
        try {
            refreshViewModel(entry, { trigger: "live", capturedAt: nowIso() });
            viewRefreshed = true;
        } catch (error) {
            entry.snapshot.viewError = errorInfo(error);
        }
    }

    if (entry.callbacks.onLiveUpdate) entry.callbacks.onLiveUpdate(entry, { type, viewRefreshed });

    if (AUTO_REFRESH_EVENTS.has(type) && type !== "session.shutdown") {
        if (entry.refreshTimer) clearTimeout(entry.refreshTimer);
        entry.refreshTimer = setTimeout(() => {
            entry.refreshTimer = null;
            collectSnapshot(entry, { reason: `auto:${type}`, trigger: "auto" }).catch(() => {});
        }, 1500);
    }
}

export async function collectSnapshot(entry, options = {}) {
    if (entry.collecting) {
        entry.queuedTrigger = options.reason || "queued";
        return entry.collecting;
    }
    entry.collecting = runCollect(entry, options)
        .catch((error) => ({ ok: false, capturedAt: nowIso(), error: errorInfo(error) }))
        .finally(() => {
            entry.collecting = null;
            if (entry.queuedTrigger) {
                const reason = entry.queuedTrigger;
                entry.queuedTrigger = null;
                setTimeout(() => {
                    collectSnapshot(entry, { reason, trigger: "queued" }).catch(() => {});
                }, 300);
            }
        });
    return entry.collecting;
}

async function runCollect(entry, options) {
    const started = performance.now();
    const startedAt = nowIso();
    const session = entry.session;
    if (!session) {
        throw new Error("El canvas no tiene una sesión activa");
    }
    const historyDisabled = entry.preferences?.history === false;
    const eventsPath = resolveEventsPath(entry, session);
    entry.eventsFilePath = eventsPath;
    let historySummary = null;
    if (!historyDisabled) {
        try {
            historySummary = await refreshHistoryFile(eventsPath, entry.historyAcc);
        } catch (error) {
            historySummary = { error: errorInfo(error).message, file: { name: "events.jsonl", exists: false }, usage: null, compactions: null };
        }
    }
    entry.historySummary = historySummary;
    const rpc = session.rpc || {};
    const metadata = rpc.metadata || {};
    const toolsNs = rpc.tools || {};
    const usageNs = rpc.usage || {};
    const commandsNs = rpc.commands || {};
    const canvasNs = rpc.canvas || {};
    const modelNs = rpc.model || {};
    const eventLogNs = rpc.eventLog || {};
    const instructionsNs = rpc.instructions || {};
    const skillsNs = rpc.skills || {};
    const mcpNs = rpc.mcp || {};

    const has = (namespace, method) => typeof namespace?.[method] === "function";
    const call = (label, namespace, method, args, timeout) =>
        has(namespace, method) ? probe(() => namespace[method](...args), timeout) : Promise.resolve(notAvailable(label));

    const probes = {};
    const [
        attributionProbe,
        contextInfoProbe,
        heaviestProbe,
        currentModelProbe,
        toolsProbe,
        usageProbe,
        snapshotProbe,
        activityProbe,
        commandsProbe,
        canvasListProbe,
        canvasOpenProbe,
        eventsProbe,
        rawEventsProbe,
        eventLogReadProbe,
        eventLogTailProbe,
        eventLogUsageProbe,
        eventLogForwardProbe,
        instructionsProbe,
        skillsProbe,
        skillsInvokedProbe,
        mcpProbe
    ] = await Promise.all([
        call("metadata.getContextAttribution", metadata, "getContextAttribution", [], 9000),
        call(
            "metadata.contextInfo",
            metadata,
            "contextInfo",
            [{ promptTokenLimit: 0, outputTokenLimit: 0, resolveOutputTokenLimit: false }],
            9000
        ),
        call("metadata.getContextHeaviestMessages", metadata, "getContextHeaviestMessages", [{ limit: HEAVIEST_MESSAGES_LIMIT }], 9000),
        call("model.getCurrent", modelNs, "getCurrent", [], 7000),
        call("tools.getCurrentMetadata", toolsNs, "getCurrentMetadata", [], 9000),
        call("usage.getMetrics", usageNs, "getMetrics", [], 9000),
        call("metadata.snapshot", metadata, "snapshot", [], 7000),
        call("metadata.activity", metadata, "activity", [], 7000),
        call(
            "commands.list",
            commandsNs,
            "list",
            [{ includeBuiltins: true, includeSkills: true, includeClientCommands: true }],
            8000
        ),
        call("canvas.list", canvasNs, "list", [], 7000),
        call("canvas.listOpen", canvasNs, "listOpen", [], 7000),
        probe(() => session.getEvents(), 10000),
        probe(() => session.getRawEvents(), 14000),
        call(
            "eventLog.read",
            eventLogNs,
            "read",
            [{ view: "history", direction: "backward", max: 500, includeEphemeral: false }],
            10000
        ),
        call("eventLog.tail", eventLogNs, "tail", [], 7000),
        call(
            "eventLog.read(usage types)",
            eventLogNs,
            "read",
            [
                {
                    view: "history",
                    direction: "backward",
                    max: 1000,
                    includeEphemeral: false,
                    types: [
                        "session.usage_record",
                        "session.usage_checkpoint",
                        "assistant.usage",
                        "session.usage_info",
                        "session.compaction_start",
                        "session.compaction_complete"
                    ]
                }
            ],
            10000
        ),
        call(
            "eventLog.read(forward)",
            eventLogNs,
            "read",
            [{ view: "history", direction: "forward", max: 500, includeEphemeral: false }],
            10000
        ),
        call("instructions.getSources", instructionsNs, "getSources", [], 7000),
        call("skills.list", skillsNs, "list", [], 7000),
        call("skills.getInvoked", skillsNs, "getInvoked", [], 7000),
        call("mcp.list", mcpNs, "list", [], 9000)
    ]);

    const attribution = attributionProbe.ok ? attributionProbe.value?.contextAttribution ?? null : null;
    const contextInfo = contextInfoProbe.ok ? contextInfoProbe.value?.contextInfo ?? null : null;
    const currentModel = currentModelProbe.ok ? currentModelProbe.value?.model ?? currentModelProbe.value ?? null : null;
    const modelId =
        attribution?.modelId ||
        currentModel?.modelId ||
        (currentModelProbe.ok && typeof currentModelProbe.value === "object" ? currentModelProbe.value?.model?.modelId : null) ||
        null;
    const recomputeProbe = modelId
        ? await call(
              "metadata.recomputeContextTokens",
              metadata,
              "recomputeContextTokens",
              [{ modelId }],
              10000
          )
        : {
              ok: false,
              ms: 0,
              error: { name: "NotAvailable", message: "Sin modelId para recomputeContextTokens" }
          };

    probes.api = {
        attribution: { ok: attributionProbe.ok, ms: attributionProbe.ms, error: attributionProbe.error, value: { contextAttribution: sanitize(attribution) } },
        contextInfo: { ok: contextInfoProbe.ok, ms: contextInfoProbe.ms, error: contextInfoProbe.error, value: { contextInfo: sanitize(contextInfo) } },
        heaviestMessages: { ok: heaviestProbe.ok, ms: heaviestProbe.ms, error: heaviestProbe.error, value: sanitize(heaviestProbe.value) },
        currentModel: { ok: currentModelProbe.ok, ms: currentModelProbe.ms, error: currentModelProbe.error, value: sanitize(currentModelProbe.value) },
        recomputeContextTokens: { ok: recomputeProbe.ok, ms: recomputeProbe.ms, error: recomputeProbe.error, value: sanitize(recomputeProbe.value), modelIdUsed: modelId },
        tools: { ok: toolsProbe.ok, ms: toolsProbe.ms, error: toolsProbe.error, value: toolsProbe.ok ? summarizeTools(toolsProbe.value) : undefined },
        usage: { ok: usageProbe.ok, ms: usageProbe.ms, error: usageProbe.error, value: sanitize(usageProbe.value) },
        metadataSnapshot: { ok: snapshotProbe.ok, ms: snapshotProbe.ms, error: snapshotProbe.error, value: sanitize(snapshotProbe.value) },
        activity: { ok: activityProbe.ok, ms: activityProbe.ms, error: activityProbe.error, value: sanitize(activityProbe.value) },
        commands: { ok: commandsProbe.ok, ms: commandsProbe.ms, error: commandsProbe.error, value: commandsProbe.ok ? summarizeCommands(commandsProbe.value) : undefined },
        canvases: {
            ok: canvasListProbe.ok && canvasOpenProbe.ok,
            ms: Math.max(canvasListProbe.ms, canvasOpenProbe.ms),
            error: canvasListProbe.error || canvasOpenProbe.error,
            value: canvasListProbe.ok ? summarizeCanvases(canvasListProbe.value, canvasOpenProbe.value) : undefined
        },
        eventLogRead: (() => {
            const page = summarizeEventPage(eventLogReadProbe);
            return { ok: page.ok, ms: eventLogReadProbe.ms, error: eventLogReadProbe.error, value: page.ok ? page : undefined };
        })(),
        eventLogTail: {
            ok: eventLogTailProbe.ok,
            ms: eventLogTailProbe.ms,
            error: eventLogTailProbe.error,
            value: eventLogTailProbe.ok
                ? sanitize({
                      cursorLength: typeof eventLogTailProbe.value?.cursor === "string" ? eventLogTailProbe.value.cursor.length : null,
                      keys: eventLogTailProbe.value && typeof eventLogTailProbe.value === "object" ? Object.keys(eventLogTailProbe.value) : []
                  })
                : undefined
        },
        instructions: { ok: instructionsProbe.ok, ms: instructionsProbe.ms, error: instructionsProbe.error, value: instructionsProbe.ok ? summarizeInstructions(instructionsProbe.value) : undefined },
        skills: { ok: skillsProbe.ok, ms: skillsProbe.ms, error: skillsProbe.error, value: skillsProbe.ok ? summarizeSkills(skillsProbe.value) : undefined },
        skillsInvoked: { ok: skillsInvokedProbe.ok, ms: skillsInvokedProbe.ms, error: skillsInvokedProbe.error, value: skillsInvokedProbe.ok ? summarizeInvoked(skillsInvokedProbe.value) : undefined },
        mcp: { ok: mcpProbe.ok, ms: mcpProbe.ms, error: mcpProbe.error, value: mcpProbe.ok ? sanitize(summarizeMcp(mcpProbe.value)) : undefined },
        eventLogUsage: (() => {
            const page = summarizeEventPage(eventLogUsageProbe);
            return { ok: page.ok, ms: eventLogUsageProbe.ms, error: eventLogUsageProbe.error, value: page.ok ? page : undefined };
        })(),
        eventLogForward: (() => {
            const page = summarizeEventPage(eventLogForwardProbe);
            return { ok: page.ok, ms: eventLogForwardProbe.ms, error: eventLogForwardProbe.error, value: page.ok ? page : undefined };
        })()
    };

    const derived = {
        attribution: describeAttribution(attribution),
        contextInfo: sanitize(contextInfo),
        tools: probes.api.tools.value ?? null,
        usage: summarizeUsage(usageProbe.ok ? usageProbe.value : null),
        commands: probes.api.commands.value ?? null,
        canvases: probes.api.canvases.value ?? null,
        instructions: probes.api.instructions.value ?? null,
        skills: probes.api.skills.value ?? null,
        skillsInvoked: probes.api.skillsInvoked.value ?? null,
        mcp: probes.api.mcp.value ?? null,
        currentModel: sanitize(currentModel)
    };

    const history = summarizeHistory(eventsProbe, rawEventsProbe, eventLogReadProbe, eventLogUsageProbe, eventLogForwardProbe);
    const commandsSummary = derived.commands;
    const attributionSummary = derived.attribution;
    const contextInfoValue = contextInfo;
    const diskUsage = historySummary?.usage ?? null;
    const diskCompactions = historySummary?.compactions ?? null;
    const diskInstructionUpdates = historySummary?.instructionUpdates ?? null;
    const metricsTotals = derived.usage?.totals ?? null;
    const diskVsMetrics = diskUsage && metricsTotals
        ? {
              requestsDelta: (diskUsage.count ?? 0) - (metricsTotals.requests ?? 0),
              inputTokensDelta: (diskUsage.totals?.inputTokens ?? 0) - (metricsTotals.inputTokens ?? 0),
              outputTokensDelta: (diskUsage.totals?.outputTokens ?? 0) - (metricsTotals.outputTokens ?? 0),
              cacheReadTokensDelta: (diskUsage.totals?.cacheReadTokens ?? 0) - (metricsTotals.cacheReadTokens ?? 0),
              cacheWriteTokensDelta: (diskUsage.totals?.cacheWriteTokens ?? 0) - (metricsTotals.cacheWriteTokens ?? 0),
              reasoningTokensDelta: (diskUsage.totals?.reasoningTokens ?? 0) - (metricsTotals.reasoningTokens ?? 0),
              lastCallInputDelta:
                  diskUsage.last && usageProbe.ok && probes.api.usage.value
                      ? (diskUsage.last.inputTokens ?? 0) - (Number(probes.api.usage.value?.lastCallInputTokens) || 0)
                      : null
          }
        : null;

    const checks = {
        api: Object.fromEntries(Object.entries(probes.api).map(([key, value]) => [key, value.ok])),
        slashCommandRegistered: Boolean(commandsSummary?.ours?.length),
        slashCommandNames: commandsSummary?.ours?.map((command) => command?.name) ?? [],
        canvasListed: Boolean(derived.canvases?.declared?.some((canvas) => canvas?.canvasId === "context-detail")),
        canvasListDeclaredIds: derived.canvases?.declared?.map((canvas) => canvas?.canvasId) ?? [],
        canvasOpenInstances: derived.canvases?.open?.map((canvas) => ({ instanceId: canvas?.instanceId, canvasId: canvas?.canvasId, extensionId: canvas?.extensionId })) ?? [],
        contextInfoAvailable: Boolean(contextInfoValue),
        attributionAvailable: Boolean(attributionSummary),
        attributionTotalVsContextInfoTotal:
            attributionSummary && contextInfoValue
                ? attributionSummary.totalTokens - (Number(contextInfoValue.totalTokens) || 0)
                : null,
        attributionCategorySumVsTotal: attributionSummary ? attributionSummary.totalTokensMinusCategorySum : null,
        attributionFreeSpaceVsDerived: attributionSummary ? attributionSummary.freeSpace - attributionSummary.derivedFreeSpace : null,
        attributionFreeSpaceVsDerivedWithoutBuffer: attributionSummary ? attributionSummary.freeSpace - attributionSummary.derivedFreeSpaceWithoutBuffer : null,
        recomputeMinusContextInfoTotal:
            attributionSummary && contextInfoValue && probes.api.recomputeContextTokens.ok
                ? (Number(probes.api.recomputeContextTokens.value?.totalTokens) || 0) - (Number(contextInfoValue.totalTokens) || 0)
                : null,
        recomputeMinusAttributionTotal:
            attributionSummary && probes.api.recomputeContextTokens.ok
                ? (Number(probes.api.recomputeContextTokens.value?.totalTokens) || 0) - attributionSummary.totalTokens
                : null,
        liveEventTypes: [...entry.live.byType.keys()],
        liveEventCount: entry.live.count,
        liveHasAssistantUsage: entry.live.byType.has("assistant.usage"),
        liveHasUsageInfo: entry.live.byType.has("session.usage_info"),
        historyHasAssistantUsage: Boolean(history.rawEvents.byType?.["assistant.usage"]),
        historyHasUsageInfo: Boolean(history.rawEvents.byType?.["session.usage_info"]),
        rawHistoryHasUsageRecord: Boolean(history.rawEvents.byType?.["session.usage_record"]),
        eventsHistoryHasUsageRecord: Boolean(history.events.byType?.["session.usage_record"]),
        historyEventLogHasUsageRecord: Boolean(history.eventLogRead?.byType?.["session.usage_record"]),
        historyEventLogHasAssistantUsage: Boolean(history.eventLogRead?.byType?.["assistant.usage"]),
        historyEventLogHasUsageInfo: Boolean(history.eventLogRead?.byType?.["session.usage_info"]),
        eventLogUsageReadCount: history.eventLogUsage?.count ?? null,
        eventLogUsageTypes: Object.keys(history.eventLogUsage?.byType ?? {}),
        historyEventLogFilteredHasUsageRecord: Boolean(history.eventLogUsage?.byType?.["session.usage_record"]),
        historyEventLogFilteredHasAssistantUsage: Boolean(history.eventLogUsage?.byType?.["assistant.usage"]),
        historyEventLogFilteredHasUsageInfo: Boolean(history.eventLogUsage?.byType?.["session.usage_info"]),
        eventLogForwardCount: history.eventLogForward?.count ?? null,
        eventLogForwardTypes: Object.keys(history.eventLogForward?.byType ?? {}),
        eventLogForwardHasUsageRecord: Boolean(history.eventLogForward?.byType?.["session.usage_record"]),
        historyHasUsageRecord:
            Boolean(history.rawEvents.byType?.["session.usage_record"]) ||
            Boolean(history.eventLogRead?.byType?.["session.usage_record"]) ||
            Boolean(history.eventLogUsage?.byType?.["session.usage_record"]) ||
            Boolean(history.eventLogForward?.byType?.["session.usage_record"]),
        historyHasCompactionEvents:
            Boolean(history.rawEvents.byType?.["session.compaction_complete"]) ||
            Boolean(history.rawEvents.byType?.["session.compaction_start"]) ||
            Boolean(history.eventLogRead?.byType?.["session.compaction_complete"]) ||
            Boolean(history.eventLogRead?.byType?.["session.compaction_start"]),
        historyRawCount: history.rawEvents.count ?? null,
        historyEventsCount: history.events.count ?? null,
        eventLogReadCount: history.eventLogRead?.count ?? null,
        eventLogReadHasMore: history.eventLogRead?.hasMore ?? null,
        eventLogTypes: Object.keys(history.eventLogRead?.byType ?? {}),
        instructionSourcesCount: derived.instructions?.count ?? null,
        skillsCount: derived.skills?.count ?? null,
        skillsInvokedCount: derived.skillsInvoked?.count ?? null,
        mcpServers: derived.mcp?.servers?.map((server) => ({ name: server?.name, status: server?.status, source: server?.source })) ?? [],
        usageCacheHit: derived.usage?.cacheHit ?? null,
        usageCacheTokensExceedInput: derived.usage?.cacheTokensExceedInput ?? null,
        historyDisabled: historyDisabled,
        historyFileExists: Boolean(historySummary?.file?.exists),
        historyFileSizeBytes: historySummary?.file?.sizeBytes ?? null,
        historyUsageRecordsCount: diskUsage?.count ?? 0,
        historyUsageCacheHit: diskUsage?.cacheHit ?? null,
        historyUsageTotals: diskUsage?.totals ?? null,
        historyLastCallInputTokens: diskUsage?.last?.inputTokens ?? null,
        historyLastCallCacheReadTokens: diskUsage?.last?.cacheReadTokens ?? null,
        historyCompactionsCount: diskCompactions?.count ?? 0,
        historyCompactionStartedCount: diskCompactions?.startedCount ?? 0,
        historyCompactionCompletedCount: diskCompactions?.completedCount ?? 0,
        historyInstructionUpdatesCount: diskInstructionUpdates?.count ?? 0,
        historyInstructionUpdatesChars: diskInstructionUpdates?.totalChars ?? 0,
        historyResumesCount: historySummary?.resumes?.count ?? 0,
        historyShutdownsCount: historySummary?.shutdowns?.count ?? 0,
        historyMalformedLines: historySummary?.counters?.malformed ?? null,
        historyReadMs: historySummary?.lastReadMs ?? null,
        historyError: historySummary?.error ?? null,
        diskVsMetrics
    };

    const capturedAt = nowIso();
    const collectMs = round(performance.now() - started);
    const modelInput = {
        attribution: attributionProbe.ok ? attribution : null,
        contextInfo: contextInfoProbe.ok ? contextInfo : null,
        usageMetrics: usageProbe.ok ? usageProbe.value : null,
        toolsCatalog: Array.isArray(probes.api.tools.value?.tools) ? probes.api.tools.value.tools : [],
        skillsCatalog: skillsProbe.ok && Array.isArray(skillsProbe.value?.skills) ? skillsProbe.value.skills : [],
        skillsInvoked:
            skillsInvokedProbe.ok && Array.isArray(skillsInvokedProbe.value?.skills) ? skillsInvokedProbe.value.skills : [],
        mcpServers: mcpProbe.ok && Array.isArray(mcpProbe.value?.servers) ? mcpProbe.value.servers : [],
        instructionSources:
            instructionsProbe.ok && Array.isArray(probes.api.instructions.value?.sources)
                ? probes.api.instructions.value.sources
                : [],
        heaviestMessages: heaviestProbe.ok ? heaviestProbe.value : null,
        liveUsageInfo: latestLiveFacts(entry.live, "session.usage_info"),
        liveAssistantUsage: latestLiveFacts(entry.live, "assistant.usage"),
        currentModel: currentModelProbe.ok ? currentModel : null,
        preferenceBase: entry.preferences?.base || BASE_WINDOW,
        lang: entry.preferences?.lang || "es",
        history: historySummary,
        historyDisabled: historyDisabled,
        capturedAt,
        trigger: options.reason || "manual",
        collectMs,
        evidenceDir: entry.evidenceDir,
        sessionId: session.sessionId
    };
    entry.modelInput = modelInput;
    let view = null;
    let viewError = null;
    try {
        view = buildModel(modelInput);
    } catch (error) {
        viewError = errorInfo(error);
    }

    const persistedForSnapshot = historySummary
        ? (() => {
              if (!historySummary.usage) return historySummary;
              const { series, ...usageWithoutSeries } = historySummary.usage;
              return {
                  ...historySummary,
                  usage: { ...usageWithoutSeries, seriesOmittedInSnapshot: true, seriesLength: Array.isArray(series) ? series.length : 0 }
              };
          })()
        : null;

    const snapshot = {
        schemaVersion: SCHEMA_VERSION,
        phase: PHASE,
        capturedAt,
        trigger: options.reason || "manual",
        sessionId: session.sessionId,
        instanceId: entry.instanceId,
        extensionId: entry.extensionId,
        environment: {
            node: process.version,
            platform: process.platform,
            arch: process.arch,
            processCwd: process.cwd(),
            workingDirectory: entry.workingDirectory,
            sessionWorkspacePath: session.workspacePath ?? null,
            evidenceDir: entry.evidenceDir,
            openCount: entry.openCount,
            lastOpenSource: entry.lastOpenSource,
            ...safeEnv()
        },
        capabilities: {
            sessionCapabilities: sanitize(session.capabilities, { maxDepth: 6, maxString: 240, maxArray: 60 }),
            rpc: apiDescription(rpc),
            hasCanvasOpenRpc: has(canvasNs, "open"),
            hasCanvasCloseRpc: has(canvasNs, "close"),
            hasCommandsInvokeRpc: has(commandsNs, "invoke"),
            hasCommandsExecuteRpc: has(commandsNs, "execute")
        },
        probes: probes.api,
        derived,
        events: {
            live: liveSummary(entry.live),
            history,
            persisted: persistedForSnapshot,
            notes: history.notes
        },
        checks,
        view,
        viewError,
        timing: {
            startedAt,
            collectMs
        }
    };

    entry.snapshot = snapshot;
    entry.lastCollect = { at: snapshot.capturedAt, trigger: snapshot.trigger, ms: snapshot.timing.collectMs };

    if (entry.callbacks.onSnapshot) await entry.callbacks.onSnapshot(entry, snapshot);
    return snapshot;
}
