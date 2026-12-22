// Pure presentation model for Context detail (Fase 3.0). No DOM, no Node APIs,
// no RPC calls: the collector feeds raw RPC/event values in and the renderer
// paints the returned view. Every number is traceable to a source.

import { localizeView, normalizeLang } from "./i18n.mjs";

export const BASE_WINDOW = "window";
export const BASE_PROVIDER = "provider";
export const PHASE = "3.0";
export const SCHEMA_VERSION = 6;
export const HEAVIEST_MESSAGES_LIMIT = 24;

export const BASE_META = {
    [BASE_WINDOW]: {
        label: "Ventana actual",
        short: "Ventana",
        dot: "systemPrompt",
        description:
            "Total medido por el runtime: session.usage_info.currentTokens en vivo o metadata.contextInfo.totalTokens. El desglose reescala la composición de getContextAttribution por un único factor para que las familias sumen ese total medido."
    },
    [BASE_PROVIDER]: {
        label: "Última llamada",
        short: "Última llamada",
        dot: "systemTools",
        description:
            "Total = inputTokens de la última llamada principal al proveedor (incluye lecturas y escrituras de caché). El desglose reescala la composición de getContextAttribution; las filas son un reparto estimado."
    }
};

export const FAMILY_META = {
    system: {
        label: "Sistema",
        dot: "systemPrompt",
        note: "Prompt del sistema e instrucciones personalizadas. Es el coste fijo que se reenvía en cada petición."
    },
    tools: {
        label: "Herramientas",
        dot: "systemTools",
        note: "Definiciones de herramientas (sistema + MCP activas) y llamadas/resultados de herramientas atribuidos por kind=tool, que se recortan de Mensajes."
    },
    messages: {
        label: "Mensajes",
        dot: "conversation",
        note: "Conversación y otros, más las skills atribuidas por kind=skill y el contexto de servidores MCP (kind=mcpServer). Las llamadas/resultados de herramientas salen de este bucket hacia Herramientas."
    }
};

const CATEGORY_ROWS = {
    systemPrompt: {
        key: "systemPrompt",
        family: "system",
        label: "Prompt del sistema",
        dot: "systemPrompt",
        note: "Instrucciones permanentes que el runtime envía antes de la conversación (identidad, reglas de herramientas, etc.)."
    },
    customInstructions: {
        key: "customInstructions",
        family: "system",
        label: "Instrucciones personalizadas",
        dot: "customInstructions",
        note: "Bloque de instrucciones personalizadas que el runtime separa del prompt base."
    },
    systemTools: {
        key: "systemTools",
        family: "tools",
        label: "Definiciones del sistema",
        dot: "systemTools",
        note: "Definiciones de herramientas no MCP incluidas en la petición (las diferidas no cuentan)."
    },
    mcpTools: {
        key: "mcpTools",
        family: "tools",
        label: "Definiciones MCP",
        dot: "mcpTools",
        note: "Definiciones de herramientas de servidores MCP activas en la petición (las diferidas no cuentan)."
    },
    toolCalls: {
        key: "toolCalls",
        family: "tools",
        label: "Llamadas y resultados",
        dot: "toolCalls",
        note: "Tokens atribuidos por getContextAttribution a las llamadas y resultados de herramientas (kind=tool). Se recortan del bucket de mensajes para contarlos en Herramientas."
    },
    conversation: {
        key: "conversation",
        family: "messages",
        label: "Conversación y otros",
        dot: "conversation",
        note: "Resto del bucket de mensajes: lo que escribes, respuestas del agente, avisos y otros elementos no atribuidos a herramientas, skills o servidores MCP."
    },
    mcpServer: {
        key: "mcpServer",
        family: "messages",
        label: "Servidores MCP",
        dot: "mcpServer",
        note: "Instrucciones y contexto de servidores MCP atribuidos por kind=mcpServer. No incluye definiciones de herramientas (van en Definiciones MCP) ni llamadas/resultados (van en Llamadas y resultados)."
    },
    skills: {
        key: "skills",
        family: "messages",
        label: "Skills",
        dot: "skills",
        note: "Skills invocadas/catálogo atribuidas por kind=skill. Viven dentro del bucket de mensajes, no son herramientas."
    }
};

const SOURCE_LABELS = {
    "live-usage-info": "session.usage_info · en vivo",
    "metadata-contextInfo": "metadata.contextInfo",
    attribution: "getContextAttribution · total bruto",
    "attribution-fallback": "getContextAttribution · sin medición de ventana",
    "live-assistant-usage": "assistant.usage · en vivo",
    "usage-metrics-last-call": "usage.getMetrics · última llamada",
    "history-usage-record": "events.jsonl · session.usage_record",
    none: "sin fuente"
};

function isObject(value) {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function toFinite(value) {
    if (value === null || value === undefined || value === "") return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
}

function num(value) {
    return toFinite(value) ?? 0;
}

function optNum(value) {
    const number = toFinite(value);
    return number === null ? null : number;
}

function sum(values) {
    return values.reduce((total, value) => total + (Number(value) || 0), 0);
}

function zeroCategories() {
    return {
        systemPrompt: 0,
        customInstructions: 0,
        systemTools: 0,
        mcpTools: 0,
        messages: 0,
        freeSpace: 0,
        buffer: 0
    };
}

function sanitizeText(value, max = 200) {
    if (value === null || value === undefined) return null;
    const text = String(value);
    return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** Cache-hit colour bucket used by the panel (same thresholds as dsh-context-detail). */
export function cacheHitBucket(hit) {
    const number = toFinite(hit);
    if (number === null || number < 0) return "none";
    if (number < 0.5) return "red";
    if (number < 0.6) return "deep-orange";
    if (number < 0.7) return "orange";
    if (number < 0.8) return "yellow";
    if (number < 0.9) return "lime";
    return "green";
}

function roundRate(value) {
    return value === null ? null : Math.round(value * 100) / 100;
}

/**
 * Throughput metrics (tokens per second, tk/s) derived from provider call timings.
 * - outputTps: outputTokens / total call duration (includes time to first token).
 * - generationTps: outputTokens / (duration - timeToFirstTokenMs), i.e. after the first token.
 * - prefillTps: inputTokens / timeToFirstTokenMs (prompt ingestion while waiting for the first token).
 * - totalTps: (inputTokens + outputTokens) / total call duration.
 * Any ratio with a missing or non-positive denominator is null; never NaN or Infinity.
 */
export function computeThroughput(metrics = {}) {
    const source = isObject(metrics) ? metrics : {};
    const inputTokens = toFinite(source.inputTokens);
    const outputTokens = toFinite(source.outputTokens);
    const rawDurationMs = toFinite(source.durationMs ?? source.duration);
    const rawTtftMs = toFinite(source.timeToFirstTokenMs);
    const durationMs = rawDurationMs !== null && rawDurationMs > 0 ? rawDurationMs : null;
    const timeToFirstTokenMs = rawTtftMs !== null && rawTtftMs >= 0 ? rawTtftMs : null;
    const validTtft = rawTtftMs !== null && rawTtftMs > 0 ? rawTtftMs : null;
    const durationSec = durationMs !== null ? durationMs / 1000 : null;
    const ttftSec = validTtft !== null ? validTtft / 1000 : null;
    const generationMs = durationMs !== null && validTtft !== null && durationMs > validTtft ? durationMs - validTtft : null;
    const outputValid = outputTokens !== null && outputTokens >= 0;
    const inputValid = inputTokens !== null && inputTokens >= 0;
    return {
        inputTokens,
        outputTokens,
        durationMs,
        timeToFirstTokenMs,
        generationMs,
        outputTps: roundRate(durationSec !== null && outputValid ? outputTokens / durationSec : null),
        generationTps: roundRate(generationMs !== null && outputValid ? outputTokens / (generationMs / 1000) : null),
        prefillTps: roundRate(ttftSec !== null && inputValid ? inputTokens / ttftSec : null),
        totalTps: roundRate(durationSec !== null && inputValid && outputValid ? (inputTokens + outputTokens) / durationSec : null)
    };
}

function normalizeLiveUsageInfo(raw) {
    if (!isObject(raw)) return null;
    const currentTokens = toFinite(raw.currentTokens);
    if (currentTokens === null || currentTokens <= 0) return null;
    return {
        currentTokens,
        tokenLimit: toFinite(raw.tokenLimit),
        systemTokens: toFinite(raw.systemTokens),
        toolDefinitionsTokens: toFinite(raw.toolDefinitionsTokens),
        conversationTokens: toFinite(raw.conversationTokens),
        messagesLength: toFinite(raw.messagesLength),
        isInitial: typeof raw.isInitial === "boolean" ? raw.isInitial : null,
        at: raw.at ?? null
    };
}

function normalizeLiveAssistantUsage(raw) {
    if (!isObject(raw)) return null;
    const inputTokens = toFinite(raw.inputTokens);
    if (inputTokens === null || inputTokens <= 0) return null;
    const cacheReadTokens = toFinite(raw.cacheReadTokens) ?? 0;
    const cacheWriteTokens = toFinite(raw.cacheWriteTokens) ?? 0;
    const outputTokens = toFinite(raw.outputTokens);
    const reasoningTokens = toFinite(raw.reasoningTokens);
    return {
        at: raw.at ?? null,
        inputTokens,
        outputTokens,
        cacheReadTokens,
        cacheWriteTokens,
        reasoningTokens,
        maxPromptTokens: toFinite(raw.maxPromptTokens),
        maxOutputTokens: toFinite(raw.maxOutputTokens),
        model: raw.model ?? null,
        modelDisplayName: raw.modelDisplayName ?? null,
        initiator: raw.initiator ?? null,
        apiEndpoint: raw.apiEndpoint ?? null,
        finishReason: raw.finishReason ?? null,
        duration: toFinite(raw.duration),
        timeToFirstTokenMs: toFinite(raw.timeToFirstTokenMs),
        availableToolCount: toFinite(raw.availableToolCount),
        toolTokenCount: toFinite(raw.toolTokenCount),
        isByok: typeof raw.isByok === "boolean" ? raw.isByok : null,
        cost: toFinite(raw.cost)
    };
}

function normalizeHeaviest(raw) {
    if (!isObject(raw)) return null;
    const rawMessages = Array.isArray(raw.messages) ? raw.messages : [];
    const declaredTotal = toFinite(raw.totalTokens);
    const messages = rawMessages.slice(0, HEAVIEST_MESSAGES_LIMIT).map((message) => ({
        id: message?.id ?? null,
        label: sanitizeText(message?.label ?? "", 80),
        role: message?.role ?? null,
        tokens: num(message?.tokens)
    }));
    const topTokens = sum(messages.map((message) => message.tokens));
    const totalTokens = declaredTotal !== null ? declaredTotal : topTokens;
    const messageRows = messages.map((message) => ({
        ...message,
        share: totalTokens && totalTokens > 0 ? message.tokens / totalTokens : null
    }));
    const roleBuckets = new Map();
    for (const message of messageRows) {
        const rawRole = String(message.role || "other").toLowerCase();
        const role = ["user", "assistant", "tool", "system"].includes(rawRole) ? rawRole : "other";
        const bucket = roleBuckets.get(role) || { role, count: 0, tokens: 0 };
        bucket.count += 1;
        bucket.tokens += message.tokens;
        roleBuckets.set(role, bucket);
    }
    const roleOrder = ["user", "assistant", "tool", "system", "other"];
    const byRole = roleOrder
        .filter((role) => roleBuckets.has(role))
        .map((role) => {
            const bucket = roleBuckets.get(role);
            return {
                role,
                count: bucket.count,
                tokens: bucket.tokens,
                shareOfTop: topTokens > 0 ? bucket.tokens / topTokens : null,
                shareOfTotal: totalTokens && totalTokens > 0 ? bucket.tokens / totalTokens : null
            };
        });
    return {
        totalTokens,
        count: messages.length,
        topTokens,
        messages: messageRows,
        byRole
    };
}

function normalizeInstructions(rawSources) {
    const sources = Array.isArray(rawSources) ? rawSources : [];
    const byType = {};
    const byLocation = {};
    const items = sources.map((source) => {
        const type = String(source?.type ?? "unknown");
        const location = String(source?.location ?? "unknown");
        byType[type] = (byType[type] || 0) + 1;
        byLocation[location] = (byLocation[location] || 0) + 1;
        return {
            id: source?.id ?? null,
            label: sanitizeText(source?.label ?? source?.id ?? "—", 80),
            type: source?.type ?? null,
            location: source?.location ?? null,
            sourcePath: sanitizeText(source?.sourcePath ?? "", 160),
            contentLength: optNum(source?.contentLength),
            description: sanitizeText(source?.description ?? "", 140),
            defaultDisabled: typeof source?.defaultDisabled === "boolean" ? source.defaultDisabled : null
        };
    });
    return { count: items.length, byType, byLocation, sources: items };
}

function normalizeHistoryRecord(raw) {
    if (!isObject(raw)) return null;
    const inputTokens = toFinite(raw.inputTokens) ?? 0;
    const cacheReadTokens = toFinite(raw.cacheReadTokens) ?? 0;
    const cacheWriteTokens = toFinite(raw.cacheWriteTokens) ?? 0;
    const outputTokens = toFinite(raw.outputTokens) ?? 0;
    const duration = toFinite(raw.duration);
    const timeToFirstTokenMs = toFinite(raw.timeToFirstTokenMs);
    const rate = computeThroughput({ inputTokens, outputTokens, durationMs: duration, timeToFirstTokenMs });
    const hit = toFinite(raw.hit) ?? (inputTokens > 0 ? cacheReadTokens / inputTokens : null);
    return {
        kind: "usage",
        at: raw.at ?? null,
        model: sanitizeText(raw.model, 80),
        modelDisplayName: sanitizeText(raw.modelDisplayName ?? raw.model, 120),
        initiator: sanitizeText(raw.initiator, 32),
        interactionType: sanitizeText(raw.interactionType, 48),
        finishReason: sanitizeText(raw.finishReason, 40),
        inputTokens,
        cacheReadTokens,
        cacheWriteTokens,
        outputTokens,
        reasoningTokens: toFinite(raw.reasoningTokens) ?? 0,
        uncachedInput: Math.max(0, inputTokens - cacheReadTokens - cacheWriteTokens),
        hit,
        hitBucket: cacheHitBucket(hit),
        duration,
        timeToFirstTokenMs,
        outputTps: rate.outputTps,
        generationTps: rate.generationTps,
        prefillTps: rate.prefillTps,
        totalTps: rate.totalTps,
        maxPromptTokens: toFinite(raw.maxPromptTokens),
        availableToolCount: toFinite(raw.availableToolCount),
        toolTokenCount: toFinite(raw.toolTokenCount)
    };
}

function normalizeHistoryBuckets(raw) {
    const result = {};
    if (!isObject(raw)) return result;
    for (const [key, value] of Object.entries(raw).slice(0, 24)) {
        if (!isObject(value)) continue;
        const safeKey = sanitizeText(key, 48);
        if (!safeKey) continue;
        result[safeKey] = {
            count: toFinite(value.count) ?? 0,
            inputTokens: toFinite(value.inputTokens) ?? 0
        };
    }
    return result;
}

function normalizeCompactionItem(raw) {
    if (!isObject(raw)) return null;
    const used = isObject(raw.compactionTokensUsed) ? raw.compactionTokensUsed : null;
    return {
        attemptId: sanitizeText(raw.attemptId, 80),
        startedAt: raw.startedAt ?? null,
        completedAt: raw.completedAt ?? null,
        at: raw.at ?? raw.completedAt ?? raw.startedAt ?? null,
        inProgress: Boolean(raw.inProgress),
        success: typeof raw.success === "boolean" ? raw.success : null,
        outcome: sanitizeText(raw.outcome, 48),
        outcomeReason: sanitizeText(raw.outcomeReason, 80),
        failureReason: sanitizeText(raw.failureReason, 80),
        hasError: Boolean(raw.hasError),
        statusCode: toFinite(raw.statusCode),
        trigger: sanitizeText(raw.trigger, 32),
        execution: sanitizeText(raw.execution, 32),
        model: sanitizeText(raw.model, 120),
        reasoningEffort: sanitizeText(raw.reasoningEffort, 24),
        reasoningPruned: typeof raw.reasoningPruned === "boolean" ? raw.reasoningPruned : null,
        tokenAccountingBasis: sanitizeText(raw.tokenAccountingBasis, 48),
        checkpointNumber: toFinite(raw.checkpointNumber),
        summaryChars: toFinite(raw.summaryChars),
        customInstructionsChars: toFinite(raw.customInstructionsChars),
        tokenLimit: toFinite(raw.tokenLimit),
        targetPromptTokenLimit: toFinite(raw.targetPromptTokenLimit),
        systemTokensBefore: toFinite(raw.systemTokensBefore),
        conversationTokensBefore: toFinite(raw.conversationTokensBefore),
        toolDefinitionsTokensBefore: toFinite(raw.toolDefinitionsTokensBefore),
        currentTokensBefore: toFinite(raw.currentTokensBefore),
        systemTokensAfter: toFinite(raw.systemTokensAfter),
        conversationTokensAfter: toFinite(raw.conversationTokensAfter),
        toolDefinitionsTokensAfter: toFinite(raw.toolDefinitionsTokensAfter),
        preCompactionTokens: toFinite(raw.preCompactionTokens),
        postCompactionTokens: toFinite(raw.postCompactionTokens),
        tokensRemoved: toFinite(raw.tokensRemoved),
        preCompactionMessagesLength: toFinite(raw.preCompactionMessagesLength),
        messagesRemoved: toFinite(raw.messagesRemoved),
        durationMs: toFinite(raw.durationMs),
        compactionTokensUsed: used
            ? {
                  inputTokens: toFinite(used.inputTokens),
                  outputTokens: toFinite(used.outputTokens),
                  cacheReadTokens: toFinite(used.cacheReadTokens),
                  cacheWriteTokens: toFinite(used.cacheWriteTokens),
                  duration: toFinite(used.duration),
                  requestCount: toFinite(used.requestCount),
                  model: sanitizeText(used.model, 120),
                  modelDisplayName: sanitizeText(used.modelDisplayName, 120),
                  aiCreditsStatus: sanitizeText(used.aiCreditsStatus, 24)
              }
            : null
    };
}

function normalizeHistoryCompactions(raw) {
    if (!isObject(raw)) return { count: 0, startedCount: 0, completedCount: 0, items: [], last: null };
    const items = (Array.isArray(raw.items) ? raw.items : []).map(normalizeCompactionItem).filter(Boolean).slice(-50);
    const last = normalizeCompactionItem(raw.last) ?? items.at(-1) ?? null;
    return {
        count: Math.max(toFinite(raw.count) ?? 0, items.length),
        startedCount: toFinite(raw.startedCount) ?? 0,
        completedCount: toFinite(raw.completedCount) ?? 0,
        items,
        last
    };
}

function normalizeHistoryView(raw, disabled = false) {
    const zeroUsage = {
        count: 0,
        seriesLimit: 300,
        seriesDropped: 0,
        seriesTruncated: false,
        totals: { requests: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 },
        cacheHit: null,
        cacheHitBucket: "none",
        cacheWriteShare: null,
        uncachedInput: 0,
        byInteraction: {},
        byInitiator: {},
        series: [],
        last: null,
        maxInput: null,
        firstAt: null,
        lastAt: null
    };
    const base = {
        adapter: "events.jsonl-readonly",
        version: 1,
        experimental: true,
        readOnly: true,
        disabled: Boolean(disabled),
        available: false,
        file: { name: "events.jsonl", exists: false, sizeBytes: 0, mtimeAt: null, offset: 0, pendingBytes: 0, resetCount: 0 },
        readAt: null,
        lastReadMs: null,
        error: disabled ? null : null,
        counters: { chunks: 0, linesRead: 0, relevant: 0, malformed: 0, skipped: 0, resets: 0 },
        usage: zeroUsage,
        compactions: { count: 0, startedCount: 0, completedCount: 0, items: [], last: null },
        instructionUpdates: { count: 0, totalChars: 0, items: [], last: null },
        resumes: { count: 0, items: [], last: null },
        shutdowns: { count: 0, items: [], last: null }
    };
    if (disabled || !isObject(raw)) return base;

    const rawUsage = isObject(raw.usage) ? raw.usage : {};
    const rawTotals = isObject(rawUsage.totals) ? rawUsage.totals : {};
    const totals = {
        requests: toFinite(rawTotals.requests) ?? 0,
        inputTokens: toFinite(rawTotals.inputTokens) ?? 0,
        outputTokens: toFinite(rawTotals.outputTokens) ?? 0,
        cacheReadTokens: toFinite(rawTotals.cacheReadTokens) ?? 0,
        cacheWriteTokens: toFinite(rawTotals.cacheWriteTokens) ?? 0,
        reasoningTokens: toFinite(rawTotals.reasoningTokens) ?? 0
    };
    const cacheHit = totals.inputTokens > 0 ? totals.cacheReadTokens / totals.inputTokens : null;
    const seriesRaw = (Array.isArray(rawUsage.series) ? rawUsage.series : []).map(normalizeHistoryRecord).filter(Boolean);
    const series = seriesRaw
        .slice(-300)
        .map((item) => ({
            at: item.at,
            model: item.model,
            initiator: item.initiator,
            finishReason: item.finishReason,
            inputTokens: item.inputTokens,
            cacheReadTokens: item.cacheReadTokens,
            cacheWriteTokens: item.cacheWriteTokens,
            outputTokens: item.outputTokens,
            reasoningTokens: item.reasoningTokens,
            hit: item.hit,
            hitBucket: item.hitBucket,
            duration: item.duration,
            timeToFirstTokenMs: item.timeToFirstTokenMs,
            outputTps: item.outputTps,
            generationTps: item.generationTps,
            prefillTps: item.prefillTps,
            totalTps: item.totalTps,
            maxPromptTokens: item.maxPromptTokens,
            availableToolCount: item.availableToolCount,
            toolTokenCount: item.toolTokenCount
        }));
    const last = normalizeHistoryRecord(rawUsage.last) ?? seriesRaw.at(-1) ?? null;
    const maxRaw = isObject(rawUsage.maxInput) ? rawUsage.maxInput : null;
    const usage = {
        count: toFinite(rawUsage.count) ?? series.length,
        seriesLimit: toFinite(rawUsage.seriesLimit) ?? 300,
        seriesDropped: toFinite(rawUsage.seriesDropped) ?? 0,
        seriesTruncated: Boolean(rawUsage.seriesTruncated),
        totals,
        cacheHit,
        cacheHitBucket: cacheHitBucket(cacheHit),
        cacheWriteShare: totals.inputTokens > 0 ? totals.cacheWriteTokens / totals.inputTokens : null,
        uncachedInput: Math.max(0, totals.inputTokens - totals.cacheReadTokens - totals.cacheWriteTokens),
        byInteraction: normalizeHistoryBuckets(rawUsage.byInteraction),
        byInitiator: normalizeHistoryBuckets(rawUsage.byInitiator),
        series,
        last,
        maxInput: maxRaw
            ? {
                  at: maxRaw.at ?? null,
                  inputTokens: toFinite(maxRaw.inputTokens) ?? 0,
                  toolTokenCount: toFinite(maxRaw.toolTokenCount),
                  availableToolCount: toFinite(maxRaw.availableToolCount),
                  model: sanitizeText(maxRaw.model, 80),
                  initiator: sanitizeText(maxRaw.initiator, 32)
              }
            : null,
        firstAt: rawUsage.firstAt ?? null,
        lastAt: rawUsage.lastAt ?? null
    };

    const normalizeInstructionUpdates = () => {
        const src = isObject(raw.instructionUpdates) ? raw.instructionUpdates : {};
        const items = (Array.isArray(src.items) ? src.items : [])
            .map((item) =>
                isObject(item)
                    ? {
                          at: item.at ?? null,
                          name: sanitizeText(item.name, 80),
                          authority: sanitizeText(item.authority, 32),
                          lifetime: sanitizeText(item.lifetime, 32),
                          boundary: sanitizeText(item.boundary, 48),
                          fallback: sanitizeText(item.fallback, 48),
                          chars: toFinite(item.chars) ?? 0
                      }
                    : null
            )
            .filter(Boolean)
            .slice(-64);
        return {
            count: toFinite(src.count) ?? items.length,
            totalChars: toFinite(src.totalChars) ?? sum(items.map((item) => item.chars)),
            items,
            last: items.at(-1) ?? null
        };
    };
    const normalizeResumes = () => {
        const src = isObject(raw.resumes) ? raw.resumes : {};
        const items = (Array.isArray(src.items) ? src.items : [])
            .map((item) =>
                isObject(item)
                    ? {
                          at: item.at ?? null,
                          eventCount: toFinite(item.eventCount),
                          eventsFileSizeBytes: toFinite(item.eventsFileSizeBytes),
                          selectedModel: sanitizeText(item.selectedModel, 120),
                          reasoningEffort: sanitizeText(item.reasoningEffort, 24),
                          sessionWasActive: typeof item.sessionWasActive === "boolean" ? item.sessionWasActive : null,
                          alreadyInUse: typeof item.alreadyInUse === "boolean" ? item.alreadyInUse : null
                      }
                    : null
            )
            .filter(Boolean)
            .slice(-20);
        return { count: toFinite(src.count) ?? items.length, items, last: items.at(-1) ?? null };
    };
    const normalizeShutdowns = () => {
        const src = isObject(raw.shutdowns) ? raw.shutdowns : {};
        const items = (Array.isArray(src.items) ? src.items : [])
            .map((item) =>
                isObject(item)
                    ? {
                          at: item.at ?? null,
                          shutdownType: sanitizeText(item.shutdownType, 32),
                          currentModel: sanitizeText(item.currentModel, 120),
                          currentTokens: toFinite(item.currentTokens),
                          conversationTokens: toFinite(item.conversationTokens),
                          systemTokens: toFinite(item.systemTokens),
                          toolDefinitionsTokens: toFinite(item.toolDefinitionsTokens),
                          eventsFileSizeBytes: toFinite(item.eventsFileSizeBytes),
                          totalApiDurationMs: toFinite(item.totalApiDurationMs)
                      }
                    : null
            )
            .filter(Boolean)
            .slice(-10);
        return { count: toFinite(src.count) ?? items.length, items, last: items.at(-1) ?? null };
    };

    const rawFile = isObject(raw.file) ? raw.file : {};
    const rawCounters = isObject(raw.counters) ? raw.counters : {};
    const file = {
        name: sanitizeText(rawFile.name ?? "events.jsonl", 40) || "events.jsonl",
        exists: Boolean(rawFile.exists),
        sizeBytes: toFinite(rawFile.sizeBytes) ?? 0,
        mtimeAt: rawFile.mtimeAt ?? null,
        offset: toFinite(rawFile.offset) ?? 0,
        pendingBytes: toFinite(rawFile.pendingBytes) ?? 0,
        resetCount: toFinite(rawFile.resetCount) ?? 0
    };
    const compactions = normalizeHistoryCompactions(raw.compactions);
    const instructionUpdates = normalizeInstructionUpdates();
    const resumes = normalizeResumes();
    const shutdowns = normalizeShutdowns();
    return {
        ...base,
        available: Boolean(file.exists || usage.count > 0 || compactions.count > 0),
        file,
        readAt: raw.readAt ?? null,
        lastReadMs: toFinite(raw.lastReadMs),
        error: sanitizeText(raw.error, 200),
        counters: {
            chunks: toFinite(rawCounters.chunks) ?? 0,
            linesRead: toFinite(rawCounters.linesRead) ?? 0,
            relevant: toFinite(rawCounters.relevant) ?? 0,
            malformed: toFinite(rawCounters.malformed) ?? 0,
            skipped: toFinite(rawCounters.skipped) ?? 0,
            resets: toFinite(rawCounters.resets) ?? 0
        },
        usage,
        compactions,
        instructionUpdates,
        resumes,
        shutdowns
    };
}

function buildRawComposition(input) {
    const warnings = [];
    const attribution = isObject(input.attribution) ? input.attribution : null;
    const contextInfo = isObject(input.contextInfo) ? input.contextInfo : null;
    let compositionSource = "none";
    let rawTotal = 0;
    let categories = zeroCategories();

    if (attribution) {
        const sourceCategories = isObject(attribution.categories) ? attribution.categories : {};
        const candidate = {
            systemPrompt: num(sourceCategories.systemPrompt),
            customInstructions: num(sourceCategories.customInstructions),
            systemTools: num(sourceCategories.systemTools),
            mcpTools: num(sourceCategories.mcpTools),
            messages: num(sourceCategories.messages),
            freeSpace: num(sourceCategories.freeSpace),
            buffer: num(sourceCategories.buffer)
        };
        const candidateSum =
            candidate.systemPrompt + candidate.customInstructions + candidate.systemTools + candidate.mcpTools + candidate.messages;
        const total = toFinite(attribution.totalTokens);
        if (candidateSum > 0 || (total !== null && total > 0)) {
            compositionSource = "attribution";
            categories = candidate;
            rawTotal = total !== null && total > 0 ? total : candidateSum;
            if (candidateSum <= 0) warnings.push("getContextAttribution no trajo tokens en categories; la composición queda vacía.");
        }
    }

    if (compositionSource === "none" && contextInfo) {
        const total = toFinite(contextInfo.totalTokens);
        const systemTokens = num(contextInfo.systemTokens);
        const toolDefinitionsTokens = num(contextInfo.toolDefinitionsTokens);
        const mcpToolsTokens = num(contextInfo.mcpToolsTokens);
        const conversationTokens = num(contextInfo.conversationTokens);
        const candidateSum = systemTokens + toolDefinitionsTokens + conversationTokens;
        if ((total !== null && total > 0) || candidateSum > 0) {
            compositionSource = "contextInfo-fallback";
            categories = {
                systemPrompt: systemTokens,
                customInstructions: 0,
                systemTools: Math.max(0, toolDefinitionsTokens - mcpToolsTokens),
                mcpTools: mcpToolsTokens,
                messages: conversationTokens,
                freeSpace: 0,
                buffer: num(contextInfo.bufferTokens)
            };
            rawTotal = total !== null && total > 0 ? total : candidateSum;
            warnings.push(
                "Sin getContextAttribution: se sintetizó la composición desde metadata.contextInfo (sin filas por origen)."
            );
        }
    }

    if (compositionSource === "none") {
        warnings.push("Sin getContextAttribution ni metadata.contextInfo utilizables: todavía no hay medición de contexto.");
        return {
            compositionSource,
            warnings,
            rawTotal: 0,
            categories,
            weightScale: 1,
            entries: [],
            toolEntryMap: new Map(),
            definitionEntryMap: new Map(),
            skillEntryMap: new Map(),
            mcpServerEntryMap: new Map(),
            mcpServerEntries: [],
            toolEntriesSumRaw: 0,
            toolCallsRaw: 0,
            afterToolsRaw: 0,
            skillEntriesSumRaw: 0,
            skillsRawTotal: 0,
            afterSkillsRaw: 0,
            mcpServerEntriesSumRaw: 0,
            mcpServersRawTotal: 0,
            conversationRaw: 0,
            toolWeightScale: 0,
            defWeightScale: 0,
            skillWeightScale: 0,
            mcpServerWeightScale: 0,
            clamped: { tool: false, skill: false, mcpServer: false }
        };
    }

    const usedSum = categories.systemPrompt + categories.customInstructions + categories.systemTools + categories.mcpTools + categories.messages;
    let weightScale = 1;
    if (rawTotal > 0 && usedSum > 0 && Math.abs(rawTotal - usedSum) > 0.5) {
        weightScale = rawTotal / usedSum;
        categories = {
            ...categories,
            systemPrompt: categories.systemPrompt * weightScale,
            customInstructions: categories.customInstructions * weightScale,
            systemTools: categories.systemTools * weightScale,
            mcpTools: categories.mcpTools * weightScale,
            messages: categories.messages * weightScale
        };
        warnings.push(
            `getContextAttribution.totalTokens (${rawTotal}) no coincide con la suma de categories (${usedSum}); se normalizaron los buckets por un factor de ${weightScale.toFixed(4)}.`
        );
    }

    const entries = Array.isArray(attribution?.entries) ? attribution.entries : [];
    const toolEntryMap = new Map();
    const definitionEntryMap = new Map();
    const skillEntryMap = new Map();
    const mcpServerEntryMap = new Map();
    let unknownEntryKindsTokens = 0;
    for (const entry of entries) {
        if (!isObject(entry)) continue;
        const kind = String(entry.kind ?? "");
        const tokens = num(entry.tokens) * weightScale;
        const label = String(entry.label ?? entry.id ?? "").trim();
        const colon = label.indexOf(":");
        const name = colon > 0 ? label.slice(colon + 1) : label;
        const id = String(entry.id ?? "");
        const idName = id.includes(":") ? id.slice(id.indexOf(":") + 1) : id;
        const key = name || idName;
        if (!key) continue;
        if (kind === "tool") {
            toolEntryMap.set(key, (toolEntryMap.get(key) || 0) + tokens);
        } else if (kind === "toolDefinition") {
            definitionEntryMap.set(key, (definitionEntryMap.get(key) || 0) + tokens);
        } else if (kind === "skill") {
            skillEntryMap.set(key, (skillEntryMap.get(key) || 0) + tokens);
        } else if (kind === "mcpServer") {
            mcpServerEntryMap.set(key, (mcpServerEntryMap.get(key) || 0) + tokens);
        } else if (!["system", "tool", "toolDefinition", "skill", "mcpServer"].includes(kind) && kind) {
            unknownEntryKindsTokens += tokens;
        }
    }

    const toolEntriesSumRaw = sum([...toolEntryMap.values()]);
    const messagesRaw = categories.messages;
    const toolCallsRaw = Math.min(toolEntriesSumRaw, messagesRaw);
    const toolClamped = toolEntriesSumRaw > toolCallsRaw + 0.5;
    if (toolClamped) {
        warnings.push(
            `Las entradas kind=tool (${Math.round(toolEntriesSumRaw)}) superan categories.messages (${Math.round(messagesRaw)}); se recortan para no restar más de lo que hay.`
        );
    }
    const afterToolsRaw = Math.max(0, messagesRaw - toolCallsRaw);
    const skillEntriesSumRaw = sum([...skillEntryMap.values()]);
    const skillsRawTotal = Math.min(skillEntriesSumRaw, afterToolsRaw);
    const skillClamped = skillEntriesSumRaw > skillsRawTotal + 0.5;
    if (skillClamped) {
        warnings.push(
            `Las entradas kind=skill (${Math.round(skillEntriesSumRaw)}) no caben en el resto de mensajes (${Math.round(afterToolsRaw)}); se recortan.`
        );
    }
    const afterSkillsRaw = Math.max(0, afterToolsRaw - skillsRawTotal);
    const mcpServerEntriesSumRaw = sum([...mcpServerEntryMap.values()]);
    const mcpServersRawTotal = Math.min(mcpServerEntriesSumRaw, afterSkillsRaw);
    const mcpServerClamped = mcpServerEntriesSumRaw > mcpServersRawTotal + 0.5;
    if (mcpServerClamped) {
        warnings.push(
            `Las entradas kind=mcpServer (${Math.round(mcpServerEntriesSumRaw)}) no caben en el resto de mensajes (${Math.round(afterSkillsRaw)}); se recortan.`
        );
    }
    const conversationRaw = Math.max(0, afterSkillsRaw - mcpServersRawTotal);
    const mcpServerWeightScale = mcpServerEntriesSumRaw > 0 ? mcpServersRawTotal / mcpServerEntriesSumRaw : 0;
    const defEntriesSumRaw = sum([...definitionEntryMap.values()]);
    const defsBucketRaw = categories.systemTools + categories.mcpTools;
    if (defEntriesSumRaw > 0 && defsBucketRaw > 0 && Math.abs(defEntriesSumRaw - defsBucketRaw) > Math.max(10, defsBucketRaw * 0.01)) {
        warnings.push(
            `Las definiciones por herramienta suman ${Math.round(defEntriesSumRaw)} tok y las categorías ${Math.round(defsBucketRaw)}; el árbol reparte el presupuesto de categorías entre las herramientas activas.`
        );
    }

    return {
        compositionSource,
        warnings,
        rawTotal,
        categories,
        weightScale,
        entries,
        toolEntryMap,
        definitionEntryMap,
        skillEntryMap,
        mcpServerEntryMap,
        mcpServerEntries: [...mcpServerEntryMap.entries()]
            .map(([key, tokens]) => ({ key, tokens }))
            .sort((left, right) => right.tokens - left.tokens || left.key.localeCompare(right.key)),
        toolEntriesSumRaw,
        toolCallsRaw,
        afterToolsRaw,
        skillEntriesSumRaw,
        skillsRawTotal,
        afterSkillsRaw,
        mcpServerEntriesSumRaw,
        mcpServersRawTotal,
        conversationRaw,
        defEntriesSumRaw,
        defsBucketRaw,
        toolWeightScale: toolEntriesSumRaw > 0 ? toolCallsRaw / toolEntriesSumRaw : 0,
        defWeightScale: defEntriesSumRaw > 0 ? defsBucketRaw / defEntriesSumRaw : 0,
        skillWeightScale: skillEntriesSumRaw > 0 ? skillsRawTotal / skillEntriesSumRaw : 0,
        mcpServerWeightScale,
        unknownEntryKindsTokens,
        clamped: { tool: toolClamped, skill: skillClamped, mcpServer: mcpServerClamped }
    };
}

function buildFamiliesRaw(raw) {
    const cats = raw.categories;
    return {
        system: {
            key: "system",
            totalRaw: cats.systemPrompt + cats.customInstructions,
            rows: [
                { ...CATEGORY_ROWS.systemPrompt, rawTokens: cats.systemPrompt },
                { ...CATEGORY_ROWS.customInstructions, rawTokens: cats.customInstructions }
            ]
        },
        tools: {
            key: "tools",
            totalRaw: cats.systemTools + cats.mcpTools + raw.toolCallsRaw,
            rows: [
                { ...CATEGORY_ROWS.systemTools, rawTokens: cats.systemTools },
                { ...CATEGORY_ROWS.mcpTools, rawTokens: cats.mcpTools },
                { ...CATEGORY_ROWS.toolCalls, rawTokens: raw.toolCallsRaw }
            ]
        },
        messages: {
            key: "messages",
            totalRaw: raw.conversationRaw + raw.mcpServersRawTotal + raw.skillsRawTotal,
            rows: [
                { ...CATEGORY_ROWS.conversation, rawTokens: raw.conversationRaw },
                { ...CATEGORY_ROWS.mcpServer, rawTokens: raw.mcpServersRawTotal },
                { ...CATEGORY_ROWS.skills, rawTokens: raw.skillsRawTotal }
            ]
        }
    };
}

function buildToolsRaw(input, raw) {
    const warnings = [];
    const catalog = Array.isArray(input.toolsCatalog) ? input.toolsCatalog.filter((tool) => isObject(tool) && tool.name) : [];
    const activeTools = catalog.filter((tool) => tool.deferLoading !== true);
    const deferredTools = catalog.filter((tool) => tool.deferLoading === true);
    const activeByName = new Map(activeTools.map((tool) => [String(tool.name), tool]));
    const deferredByName = new Map(deferredTools.map((tool) => [String(tool.name), tool]));
    const callMap = new Map();
    for (const [name, tokens] of raw.toolEntryMap.entries()) {
        callMap.set(name, tokens * raw.toolWeightScale);
    }
    const defWeightMap = new Map();
    for (const [name, tokens] of raw.definitionEntryMap.entries()) {
        defWeightMap.set(name, tokens * raw.weightScale);
    }
    const getCallWeight = (name) => callMap.get(name) ?? 0;
    const getDefWeight = (name) => defWeightMap.get(name) ?? 0;

    const groups = new Map();
    const ensureGroup = (serverName) => {
        const key = serverName ? `mcp:${serverName}` : "system";
        if (!groups.has(key)) {
            groups.set(key, {
                key,
                mcp: Boolean(serverName),
                mcpServerName: serverName || null,
                label: serverName || "Sistema / plugins",
                displayName: serverName || "Sistema / plugins",
                activeToolCount: 0,
                tools: []
            });
        }
        return groups.get(key);
    };

    for (const tool of activeTools) {
        const name = String(tool.name);
        const server = tool.mcpServerName ? String(tool.mcpServerName) : null;
        const group = ensureGroup(server);
        if (server && tool.mcpServerDisplayName) group.displayName = String(tool.mcpServerDisplayName);
        group.activeToolCount += 1;
        group.tools.push({
            name,
            active: true,
            deferred: false,
            mcpServerName: server,
            mcpToolName: tool.mcpToolName ?? null,
            displayName: tool.mcpServerDisplayName ?? server ?? null,
            definitionWeight: getDefWeight(name),
            callWeight: getCallWeight(name),
            paramCount: optNum(tool.paramCount),
            descriptionLength: optNum(tool.descriptionLength),
            inputSchemaKeys: Array.isArray(tool.inputSchemaKeys) ? tool.inputSchemaKeys.slice(0, 12) : []
        });
    }

    const extraNames = new Set();
    for (const name of callMap.keys()) if (!activeByName.has(name)) extraNames.add(name);
    for (const name of defWeightMap.keys()) if (!activeByName.has(name)) extraNames.add(name);
    for (const name of extraNames) {
        const deferredTool = deferredByName.get(name) || null;
        const server = deferredTool?.mcpServerName ? String(deferredTool.mcpServerName) : null;
        const group = ensureGroup(server);
        if (server && deferredTool?.mcpServerDisplayName) group.displayName = String(deferredTool.mcpServerDisplayName);
        group.tools.push({
            name,
            active: false,
            deferred: Boolean(deferredTool),
            mcpServerName: server,
            mcpToolName: deferredTool?.mcpToolName ?? null,
            displayName: deferredTool?.mcpServerDisplayName ?? server ?? null,
            definitionWeight: 0,
            callWeight: getCallWeight(name),
            paramCount: optNum(deferredTool?.paramCount),
            descriptionLength: optNum(deferredTool?.descriptionLength),
            inputSchemaKeys: Array.isArray(deferredTool?.inputSchemaKeys) ? deferredTool.inputSchemaKeys.slice(0, 12) : []
        });
    }

    const allGroups = [...groups.values()];
    const mcpGroups = allGroups.filter((group) => group.mcp);
    const systemGroup = allGroups.find((group) => !group.mcp) || null;

    function allocateDefinitions(targetGroups, budget) {
        const rows = targetGroups.flatMap((group) => group.tools);
        if (rows.length === 0) return;
        const weightSum = sum(rows.map((row) => row.definitionWeight));
        if (weightSum > 0) {
            for (const row of rows) row.defsRaw = (budget * row.definitionWeight) / weightSum;
        } else {
            const eligible = rows.filter((row) => row.active);
            const target = eligible.length > 0 ? eligible : rows;
            const each = budget / target.length;
            for (const row of target) row.defsRaw = each;
            for (const row of rows) if (row.defsRaw === undefined) row.defsRaw = 0;
            if (budget > 0) warnings.push("Sin pesos de definición para las herramientas activas; se repartió el presupuesto por igual.");
        }
    }
    allocateDefinitions(mcpGroups, raw.categories.mcpTools);
    if (systemGroup) allocateDefinitions([systemGroup], raw.categories.systemTools);

    const allRows = allGroups.flatMap((group) => group.tools);
    const callWeightSum = sum(allRows.map((row) => row.callWeight));
    for (const row of allRows) {
        row.callsRaw = callWeightSum > 0 && raw.toolCallsRaw > 0 ? (raw.toolCallsRaw * row.callWeight) / callWeightSum : 0;
        row.totalRaw = row.defsRaw + row.callsRaw;
        row.called = row.callWeight > 0;
        delete row.definitionWeight;
        delete row.callWeight;
    }
    for (const group of allGroups) {
        group.tools.sort((left, right) => right.totalRaw - left.totalRaw || left.name.localeCompare(right.name));
        group.defsRaw = sum(group.tools.map((row) => row.defsRaw));
        group.callsRaw = sum(group.tools.map((row) => row.callsRaw));
        group.totalRaw = group.defsRaw + group.callsRaw;
        group.totalToolCount = group.tools.length;
    }
    const orderedGroups = [
        ...mcpGroups.sort((left, right) => right.totalRaw - left.totalRaw || left.label.localeCompare(right.label)),
        ...(systemGroup ? [systemGroup] : [])
    ];

    const deferred = deferredTools
        .map((tool) => ({
            name: String(tool.name),
            mcpServerName: tool.mcpServerName ?? null,
            mcpServerDisplayName: tool.mcpServerDisplayName ?? tool.mcpServerName ?? null,
            paramCount: optNum(tool.paramCount),
            descriptionLength: optNum(tool.descriptionLength),
            inputSchemaKeys: Array.isArray(tool.inputSchemaKeys) ? tool.inputSchemaKeys.slice(0, 12) : []
        }))
        .sort((left, right) => left.name.localeCompare(right.name));

    const calledToolsCount = allRows.filter((row) => row.called).length;
    const activeMcpCount = activeTools.filter((tool) => tool.mcpServerName).length;
    const deferredMcpCount = deferred.filter((tool) => tool.mcpServerName).length;

    return {
        warnings,
        counts: {
            catalogTotal: catalog.length,
            active: activeTools.length,
            activeMcp: activeMcpCount,
            activeNonMcp: activeTools.length - activeMcpCount,
            deferred: deferredTools.length,
            deferredMcp: deferredMcpCount,
            deferredNonMcp: deferredTools.length - deferredMcpCount,
            calledTools: calledToolsCount,
            activeMcpServers: mcpGroups.length
        },
        rawTotals: {
            definitions: raw.categories.systemTools + raw.categories.mcpTools,
            systemDefinitions: raw.categories.systemTools,
            mcpDefinitions: raw.categories.mcpTools,
            calls: raw.toolCallsRaw,
            total: raw.categories.systemTools + raw.categories.mcpTools + raw.toolCallsRaw
        },
        groups: orderedGroups,
        deferred
    };
}

export function scaleTools(rawTools, factor, total, limit) {
    const scale = (value) => value * factor;
    const groups = rawTools.groups.map((group) => {
        const tools = group.tools.map((row) => {
            const defs = scale(row.defsRaw);
            const calls = scale(row.callsRaw);
            const rowTotal = defs + calls;
            return {
                ...row,
                defsRaw: undefined,
                callsRaw: undefined,
                totalRaw: undefined,
                defs,
                calls,
                total: rowTotal,
                share: total > 0 ? rowTotal / total : null,
                windowShare: limit > 0 ? rowTotal / limit : null
            };
        });
        for (const row of tools) {
            delete row.defsRaw;
            delete row.callsRaw;
            delete row.totalRaw;
        }
        const defs = scale(group.defsRaw);
        const calls = scale(group.callsRaw);
        const groupTotal = defs + calls;
        return {
            key: group.key,
            mcp: group.mcp,
            mcpServerName: group.mcpServerName,
            label: group.label,
            displayName: group.displayName,
            activeToolCount: group.activeToolCount,
            totalToolCount: group.totalToolCount,
            defs,
            calls,
            total: groupTotal,
            share: total > 0 ? groupTotal / total : null,
            windowShare: limit > 0 ? groupTotal / limit : null,
            tools
        };
    });
    const treeDefs = scale(rawTools.rawTotals.definitions);
    const treeCalls = scale(rawTools.rawTotals.calls);
    const treeTotal = treeDefs + treeCalls;
    return {
        counts: rawTools.counts,
        warnings: rawTools.warnings,
        groups,
        deferred: rawTools.deferred,
        totals: {
            definitions: treeDefs,
            calls: treeCalls,
            total: treeTotal,
            share: total > 0 ? treeTotal / total : null,
            windowShare: limit > 0 ? treeTotal / limit : null
        }
    };
}

function buildSkillsRaw(input, raw) {
    const catalog = Array.isArray(input.skillsCatalog) ? input.skillsCatalog.filter((skill) => isObject(skill) && skill.name) : [];
    const invoked = Array.isArray(input.skillsInvoked) ? input.skillsInvoked.filter((skill) => isObject(skill) && skill.name) : [];
    const catalogByName = new Map(catalog.map((skill) => [String(skill.name), skill]));
    const invokedByName = new Map(invoked.map((skill) => [String(skill.name), skill]));
    const names = new Set([...invokedByName.keys(), ...raw.skillEntryMap.keys()]);
    const rows = [...names].map((name) => {
        const catalogSkill = catalogByName.get(name) || null;
        const invokedSkill = invokedByName.get(name) || null;
        const rawEntryTokens = (raw.skillEntryMap.get(name) || 0) * raw.skillWeightScale;
        return {
            name,
            source: catalogSkill?.source ?? null,
            enabled: typeof catalogSkill?.enabled === "boolean" ? catalogSkill.enabled : null,
            userInvocable: typeof catalogSkill?.userInvocable === "boolean" ? catalogSkill.userInvocable : null,
            description: sanitizeText(catalogSkill?.description ?? "", 160),
            invoked: Boolean(invokedSkill),
            invokedAtTurn: optNum(invokedSkill?.invokedAtTurn),
            contentLength: optNum(invokedSkill?.contentLength),
            inAttribution: raw.skillEntryMap.has(name),
            rawTokens: rawEntryTokens
        };
    });
    rows.sort((left, right) => right.rawTokens - left.rawTokens || left.name.localeCompare(right.name));
    const bySource = {};
    let enabled = 0;
    let disabled = 0;
    for (const skill of catalog) {
        const source = String(skill.source ?? "unknown");
        bySource[source] = (bySource[source] || 0) + 1;
        if (skill.enabled === false) disabled += 1;
        else enabled += 1;
    }
    return {
        catalogTotal: catalog.length,
        enabled,
        disabled,
        bySource,
        invokedCount: invoked.length,
        attributedCount: [...raw.skillEntryMap.keys()].length,
        catalog: catalog.map((skill) => ({
            name: String(skill.name),
            source: skill.source ?? null,
            enabled: skill.enabled !== false,
            userInvocable: typeof skill.userInvocable === "boolean" ? skill.userInvocable : null
        })),
        rows
    };
}

function buildUsageModel(input, liveAssistantUsage, historyLastCall = null) {
    const metrics = isObject(input.usageMetrics) ? input.usageMetrics : null;
    const models = [];
    const totals = {
        requests: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        reasoningTokens: 0
    };
    if (metrics) {
        for (const [model, value] of Object.entries(metrics.modelMetrics || {})) {
            if (!isObject(value)) continue;
            const usage = isObject(value.usage) ? value.usage : {};
            const requests = num(value.requests?.count);
            const entry = {
                model,
                requests,
                cost: optNum(value.requests?.cost),
                inputTokens: num(usage.inputTokens),
                outputTokens: num(usage.outputTokens),
                cacheReadTokens: num(usage.cacheReadTokens),
                cacheWriteTokens: num(usage.cacheWriteTokens),
                reasoningTokens: num(usage.reasoningTokens),
                totalNanoAiu: optNum(value.totalNanoAiu)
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
    }
    const cacheHit = totals.inputTokens > 0 ? totals.cacheReadTokens / totals.inputTokens : null;
    const cacheWriteShare = totals.inputTokens > 0 ? totals.cacheWriteTokens / totals.inputTokens : null;
    const uncachedInput = Math.max(0, totals.inputTokens - totals.cacheReadTokens - totals.cacheWriteTokens);
    const sessionAvailable = totals.requests > 0 || totals.inputTokens > 0 || totals.outputTokens > 0;
    const lastTurn = liveAssistantUsage
        ? {
              at: liveAssistantUsage.at,
              inputTokens: liveAssistantUsage.inputTokens,
              outputTokens: liveAssistantUsage.outputTokens,
              cacheReadTokens: liveAssistantUsage.cacheReadTokens,
              cacheWriteTokens: liveAssistantUsage.cacheWriteTokens,
              reasoningTokens: liveAssistantUsage.reasoningTokens,
              uncachedInput: Math.max(
                  0,
                  liveAssistantUsage.inputTokens - liveAssistantUsage.cacheReadTokens - liveAssistantUsage.cacheWriteTokens
              ),
              hit:
                  liveAssistantUsage.inputTokens > 0
                      ? liveAssistantUsage.cacheReadTokens / liveAssistantUsage.inputTokens
                      : null,
              hitBucket: cacheHitBucket(
                  liveAssistantUsage.inputTokens > 0 ? liveAssistantUsage.cacheReadTokens / liveAssistantUsage.inputTokens : null
              ),
              model: liveAssistantUsage.modelDisplayName || liveAssistantUsage.model || null,
              finishReason: liveAssistantUsage.finishReason ?? null,
              initiator: liveAssistantUsage.initiator ?? null,
              apiEndpoint: liveAssistantUsage.apiEndpoint ?? null,
              maxPromptTokens: liveAssistantUsage.maxPromptTokens,
              availableToolCount: liveAssistantUsage.availableToolCount,
              toolTokenCount: liveAssistantUsage.toolTokenCount,
              duration: liveAssistantUsage.duration,
              timeToFirstTokenMs: liveAssistantUsage.timeToFirstTokenMs,
              isByok: liveAssistantUsage.isByok
          }
        : null;
    const totalApiDurationMs = optNum(metrics?.totalApiDurationMs);
    const liveThroughput = liveAssistantUsage
        ? computeThroughput({
              inputTokens: liveAssistantUsage.inputTokens,
              outputTokens: liveAssistantUsage.outputTokens,
              durationMs: liveAssistantUsage.duration,
              timeToFirstTokenMs: liveAssistantUsage.timeToFirstTokenMs
          })
        : null;
    const historyThroughput = historyLastCall
        ? computeThroughput({
              inputTokens: historyLastCall.inputTokens,
              outputTokens: historyLastCall.outputTokens,
              durationMs: historyLastCall.duration,
              timeToFirstTokenMs: historyLastCall.timeToFirstTokenMs
          })
        : null;
    const hasTiming = (rate) =>
        Boolean(
            rate &&
                (rate.durationMs !== null ||
                    rate.timeToFirstTokenMs !== null ||
                    rate.outputTps !== null ||
                    rate.generationTps !== null ||
                    rate.prefillTps !== null)
        );
    let lastCallThroughput;
    if (liveThroughput && (hasTiming(liveThroughput) || !hasTiming(historyThroughput))) {
        lastCallThroughput = { ...liveThroughput, source: "live-assistant-usage", at: liveAssistantUsage.at ?? null };
    } else if (historyThroughput) {
        lastCallThroughput = { ...historyThroughput, source: "history-usage-record", at: historyLastCall.at ?? null };
    } else {
        lastCallThroughput = { ...computeThroughput({}), source: "none", at: null };
    }
    const sessionThroughput = computeThroughput({
        inputTokens: totals.inputTokens,
        outputTokens: totals.outputTokens,
        durationMs: totalApiDurationMs,
        timeToFirstTokenMs: null
    });
    const throughput = {
        lastCall: lastCallThroughput,
        session: {
            ...sessionThroughput,
            requests: totals.requests,
            available: sessionAvailable && totalApiDurationMs !== null && totalApiDurationMs > 0
        }
    };
    return {
        sessionAvailable,
        totals,
        cacheHit,
        cacheHitBucket: cacheHitBucket(cacheHit),
        cacheWriteShare,
        uncachedInput,
        cacheDenominatorNote: "inputTokens incluye cacheReadTokens y cacheWriteTokens; hit = cacheReadTokens / inputTokens",
        cacheTokensExceedInput: totals.cacheReadTokens + totals.cacheWriteTokens > totals.inputTokens,
        models,
        lastTurn,
        throughput,
        historyLastCall: historyLastCall
            ? {
                  ...historyLastCall,
                  source: "history-usage-record",
                  sourceLabel: SOURCE_LABELS["history-usage-record"]
              }
            : null,
        lastCall: {
            inputTokens: optNum(metrics?.lastCallInputTokens),
            outputTokens: optNum(metrics?.lastCallOutputTokens)
        },
        totalUserRequests: optNum(metrics?.totalUserRequests),
        currentModel: metrics?.currentModel ?? null,
        totalApiDurationMs,
        totalPremiumRequestCost: optNum(metrics?.totalPremiumRequestCost),
        sessionStartTime: metrics?.sessionStartTime ?? null,
        aiCreditsStatus: metrics?.aiCreditsStatus ?? null
    };
}

function materializeFamilies(familiesRaw, factor, total, limit, estimated) {
    return Object.values(familiesRaw).map((family) => {
        const meta = FAMILY_META[family.key];
        const rows = family.rows.map((row) => {
            const tokens = row.rawTokens * factor;
            return {
                key: row.key,
                family: row.family,
                label: row.label,
                dot: row.dot,
                note: row.note,
                rawTokens: row.rawTokens,
                tokens,
                share: total > 0 ? tokens / total : null,
                windowShare: limit > 0 ? tokens / limit : null,
                estimated
            };
        });
        const tokens = family.totalRaw * factor;
        return {
            key: family.key,
            label: meta.label,
            dot: meta.dot,
            note: meta.note,
            tokens,
            rawTokens: family.totalRaw,
            share: total > 0 ? tokens / total : null,
            windowShare: limit > 0 ? tokens / limit : null,
            estimated,
            rows
        };
    });
}

function buildBarSegments(families, total, limit, buffer) {
    if (total === null || total === undefined || total <= 0) return [];
    const bufferValue = Math.max(0, num(buffer));
    const limitValue = Math.max(0, num(limit));
    const denominator = Math.max(total, limitValue, total + bufferValue, 1);
    const segments = [];
    for (const family of families) {
        segments.push({
            key: family.key,
            label: family.label,
            kind: "family",
            tokens: family.tokens,
            widthShare: family.tokens / denominator,
            dot: family.dot
        });
    }
    if (bufferValue > 0) {
        segments.push({
            key: "buffer",
            label: "Reserva de salida / búfer",
            kind: "buffer",
            tokens: bufferValue,
            widthShare: bufferValue / denominator,
            dot: "buffer"
        });
    }
    const free = Math.max(0, denominator - total - bufferValue);
    if (free > 0) {
        segments.push({
            key: "freeSpace",
            label: "Espacio libre",
            kind: "free",
            tokens: free,
            widthShare: free / denominator,
            dot: "freeSpace"
        });
    }
    return segments;
}

function buildDetailBarSegments(families, total, limit, buffer) {
    if (total === null || total === undefined || total <= 0) return [];
    const bufferValue = Math.max(0, num(buffer));
    const limitValue = Math.max(0, num(limit));
    const denominator = Math.max(total, limitValue, total + bufferValue, 1);
    const segments = [];
    for (const family of families) {
        for (const row of family.rows || []) {
            if (!(row.tokens > 0)) continue;
            segments.push({
                key: row.key,
                family: family.key,
                label: row.label,
                kind: "row",
                tokens: row.tokens,
                widthShare: row.tokens / denominator,
                dot: row.dot
            });
        }
    }
    if (bufferValue > 0) {
        segments.push({
            key: "buffer",
            label: "Reserva de salida / búfer",
            kind: "buffer",
            tokens: bufferValue,
            widthShare: bufferValue / denominator,
            dot: "buffer"
        });
    }
    const free = Math.max(0, denominator - total - bufferValue);
    if (free > 0) {
        segments.push({
            key: "freeSpace",
            label: "Espacio libre",
            kind: "free",
            tokens: free,
            widthShare: free / denominator,
            dot: "freeSpace"
        });
    }
    return segments;
}

function materializeBase({ key, total, source, at, raw, limit, buffer, promptTokenLimit, compactionThreshold, warnings }) {
    const meta = BASE_META[key];
    const available = total !== null && total !== undefined && total > 0;
    const ifAvailable = {
        key,
        label: meta.label,
        short: meta.short,
        dot: meta.dot,
        description: meta.description,
        available,
        total: available ? total : null,
        limit: limit ?? null,
        occupancy: available && limit > 0 ? total / limit : null,
        buffer: buffer ?? null,
        promptTokenLimit: promptTokenLimit ?? null,
        compactionThreshold: compactionThreshold ?? null,
        factor: null,
        rescaled: false,
        estimated: false,
        families: [],
        barSegments: [],
        detailBarSegments: [],
        freeSpace: null,
        freeSpaceWithoutBuffer: null,
        compactions: null,
        warnings
    };
    if (!available) {
        return {
            ...ifAvailable,
            source: source || "none",
            sourceLabel: SOURCE_LABELS[source || "none"] || source || "sin fuente",
            at: at ?? null
        };
    }
    const compositionAvailable = raw.rawTotal > 0;
    const factor = compositionAvailable ? total / raw.rawTotal : 0;
    const familiesRaw = compositionAvailable ? buildFamiliesRaw(raw) : { system: { totalRaw: 0, rows: [] }, tools: { totalRaw: 0, rows: [] }, messages: { totalRaw: 0, rows: [] } };
    const estimated = key === BASE_PROVIDER || !compositionAvailable || Math.abs(factor - 1) > 0.0005;
    const families = compositionAvailable
        ? materializeFamilies(familiesRaw, factor, total, limit, estimated)
        : [];
    const freeSpace = limit > 0 ? Math.max(0, limit - total - num(buffer)) : null;
    const freeSpaceWithoutBuffer = limit > 0 ? Math.max(0, limit - total) : null;
    return {
        ...ifAvailable,
        available: true,
        source: source || "none",
        sourceLabel: SOURCE_LABELS[source || "none"] || source || "sin fuente",
        at: at ?? null,
        factor: compositionAvailable ? factor : null,
        rescaled: compositionAvailable && Math.abs(factor - 1) > 0.0005,
        estimated,
        compositionAvailable,
        families,
        barSegments: compositionAvailable ? buildBarSegments(families, total, limit, buffer) : buildBarSegments([], total, limit, buffer),
        detailBarSegments: compositionAvailable ? buildDetailBarSegments(families, total, limit, buffer) : buildDetailBarSegments([], total, limit, buffer),
        freeSpace,
        freeSpaceWithoutBuffer,
        compactions: null,
        familyTotals: Object.fromEntries(families.map((family) => [family.key, family.tokens])),
        rawAttributionTotal: raw.rawTotal
    };
}

/**
 * Build the complete, pure view model used by the canvas.
 *
 * @param {object} input Raw RPC/event values:
 *   attribution, contextInfo, usageMetrics, toolsCatalog, skillsCatalog,
 *   skillsInvoked, mcpServers, instructionSources, heaviestMessages,
 *   liveUsageInfo, liveAssistantUsage, currentModel, preferenceBase,
 *   capturedAt, trigger, collectMs, evidenceDir, sessionId, capabilitiesSummary.
 */
export function buildModel(input = {}) {
    const lang = normalizeLang(input.lang);
    const warnings = [];
    const raw = buildRawComposition(input);
    warnings.push(...raw.warnings);

    const attribution = isObject(input.attribution) ? input.attribution : null;
    const contextInfo = isObject(input.contextInfo) ? input.contextInfo : null;
    const liveUsageInfo = normalizeLiveUsageInfo(input.liveUsageInfo);
    const liveAssistantUsage = normalizeLiveAssistantUsage(input.liveAssistantUsage);
    const history = normalizeHistoryView(input.history, Boolean(input.historyDisabled));
    const historyLastCall = history.usage.last;
    const usage = buildUsageModel(input, liveAssistantUsage, historyLastCall);

    const attributionCategories = isObject(attribution?.categories) ? attribution.categories : {};
    const limit =
        liveUsageInfo?.tokenLimit ??
        toFinite(contextInfo?.limit) ??
        toFinite(attribution?.limit) ??
        null;
    const buffer =
        toFinite(attribution?.bufferTokens) ??
        toFinite(contextInfo?.bufferTokens) ??
        toFinite(attributionCategories.buffer) ??
        0;
    const promptTokenLimit =
        toFinite(attribution?.promptTokenLimit) ??
        toFinite(contextInfo?.promptTokenLimit) ??
        limit;
    const compactionThreshold =
        toFinite(attribution?.compactionThreshold) ??
        toFinite(contextInfo?.compactionThreshold) ??
        null;
    const compactions = toFinite(attribution?.compactions?.count) ?? 0;

    // Ventana actual: prefer the live runtime gauge (usage_info), then metadata.contextInfo, then raw attribution.
    let windowTotal = null;
    let windowSource = "none";
    let windowAt = null;
    if (liveUsageInfo) {
        windowTotal = liveUsageInfo.currentTokens;
        windowSource = "live-usage-info";
        windowAt = liveUsageInfo.at;
    } else if (toFinite(contextInfo?.totalTokens) !== null && toFinite(contextInfo?.totalTokens) > 0) {
        windowTotal = toFinite(contextInfo.totalTokens);
        windowSource = "metadata-contextInfo";
    } else if (raw.rawTotal > 0) {
        windowTotal = raw.rawTotal;
        windowSource = "attribution-fallback";
    }

    // Última llamada: live assistant.usage first, then usage.getMetrics().lastCallInputTokens,
    // then the persisted session.usage_record history (when available).
    let providerTotal = null;
    let providerSource = "none";
    let providerAt = null;
    if (liveAssistantUsage) {
        providerTotal = liveAssistantUsage.inputTokens;
        providerSource = "live-assistant-usage";
        providerAt = liveAssistantUsage.at;
    } else if (toFinite(input.usageMetrics?.lastCallInputTokens) !== null && toFinite(input.usageMetrics?.lastCallInputTokens) > 0) {
        providerTotal = toFinite(input.usageMetrics.lastCallInputTokens);
        providerSource = "usage-metrics-last-call";
    } else if (historyLastCall && historyLastCall.inputTokens > 0) {
        providerTotal = historyLastCall.inputTokens;
        providerSource = "history-usage-record";
        providerAt = historyLastCall.at;
    }

    const windowBase = materializeBase({
        key: BASE_WINDOW,
        total: windowTotal,
        source: windowSource,
        at: windowAt,
        raw,
        limit,
        buffer,
        promptTokenLimit,
        compactionThreshold,
        warnings: []
    });
    const providerBase = materializeBase({
        key: BASE_PROVIDER,
        total: providerTotal,
        source: providerSource,
        at: providerAt,
        raw,
        limit,
        buffer,
        promptTokenLimit,
        compactionThreshold,
        warnings: []
    });
    windowBase.compactions = compactions;
    providerBase.compactions = compactions;

    const preferredBase = input.preferenceBase === BASE_PROVIDER ? BASE_PROVIDER : BASE_WINDOW;
    let activeBaseKey = preferredBase;
    let fallback = null;
    const bases = { [BASE_WINDOW]: windowBase, [BASE_PROVIDER]: providerBase };
    if (!bases[preferredBase].available) {
        const other = preferredBase === BASE_PROVIDER ? BASE_WINDOW : BASE_PROVIDER;
        if (bases[other].available) {
            activeBaseKey = other;
            fallback = {
                from: preferredBase,
                to: other,
                reason: `${BASE_META[preferredBase].label} no tiene una medición disponible; se muestra ${BASE_META[other].label}. La preferencia guardada no cambia.`
            };
        }
    }
    const active = bases[activeBaseKey];

    const factor = active.available ? active.factor || 0 : 0;
    const rawTools = buildToolsRaw(input, raw);
    warnings.push(...rawTools.warnings);
    const tools = scaleTools(rawTools, factor, active.total || 0, limit || 0);

    // Sub-desglose por servidor/herramienta y por servidor MCP (kind=mcpServer).
    const mcpServerScale = raw.mcpServerWeightScale * factor;
    const mcpServerRows = (raw.mcpServerEntries || [])
        .map((entry) => {
            const tokens = entry.tokens * mcpServerScale;
            return {
                key: entry.key,
                label: entry.key,
                tokens,
                share: active.total > 0 ? tokens / active.total : null,
                windowShare: limit > 0 ? tokens / limit : null
            };
        })
        .sort((left, right) => right.tokens - left.tokens || left.key.localeCompare(right.key));
    const mcpServerTokensByKey = new Map(mcpServerRows.map((row) => [row.key, row.tokens]));
    const mcpServerTotal = sum(mcpServerRows.map((row) => row.tokens));
    const toolsTotal = tools.totals.total;
    const breakdownGroups = tools.groups.map((group) => ({
        key: group.key,
        label: group.displayName || group.label,
        mcp: group.mcp,
        mcpServerName: group.mcpServerName,
        defs: group.defs,
        calls: group.calls,
        mcpServerTokens: group.mcpServerName ? mcpServerTokensByKey.get(group.mcpServerName) || 0 : 0,
        total: group.total,
        shareOfTools: toolsTotal > 0 ? group.total / toolsTotal : null,
        activeToolCount: group.activeToolCount,
        totalToolCount: group.totalToolCount
    }));
    const allToolRows = tools.groups.flatMap((group) =>
        group.tools.map((tool) => ({
            name: tool.name,
            groupKey: group.key,
            serverLabel: group.displayName || group.label,
            mcp: group.mcp,
            defs: tool.defs,
            calls: tool.calls,
            total: tool.total,
            shareOfTools: toolsTotal > 0 ? tool.total / toolsTotal : null,
            active: tool.active,
            called: tool.called
        }))
    );
    allToolRows.sort((left, right) => right.total - left.total || left.name.localeCompare(right.name));
    const TOP_TOOLS_LIMIT = 8;
    const topTools = allToolRows.filter((tool) => tool.total > 0).slice(0, TOP_TOOLS_LIMIT);
    const restRows = allToolRows.filter((tool) => tool.total > 0).slice(TOP_TOOLS_LIMIT);
    const restTotals = {
        count: restRows.length,
        defs: sum(restRows.map((tool) => tool.defs)),
        calls: sum(restRows.map((tool) => tool.calls)),
        total: sum(restRows.map((tool) => tool.total))
    };
    restTotals.shareOfTools = toolsTotal > 0 ? restTotals.total / toolsTotal : null;
    tools.breakdown = {
        topLimit: TOP_TOOLS_LIMIT,
        groups: breakdownGroups,
        topTools,
        rest: restTotals,
        restCount: Math.max(0, allToolRows.length - topTools.length),
        mcpServers: mcpServerRows,
        mcpServerTotal,
        mcpServerShare: active.total > 0 ? mcpServerTotal / active.total : null
    };

    const rawSkills = buildSkillsRaw(input, raw);
    const skills = {
        ...rawSkills,
        rows: rawSkills.rows.map((row) => {
            const tokens = row.rawTokens * factor;
            return {
                ...row,
                tokens,
                share: active.total > 0 ? tokens / active.total : null
            };
        }),
        attributedTokens: raw.skillsRawTotal * factor,
        attributedShare: active.total > 0 ? (raw.skillsRawTotal * factor) / active.total : null
    };

    const instructions = normalizeInstructions(input.instructionSources);
    const heaviest = normalizeHeaviest(input.heaviestMessages);

    const attributionTotal = toFinite(attribution?.totalTokens);
    const contextInfoTotal = toFinite(contextInfo?.totalTokens);
    const rawCategoryValues = {
        systemPrompt: toFinite(attributionCategories.systemPrompt),
        customInstructions: toFinite(attributionCategories.customInstructions),
        systemTools: toFinite(attributionCategories.systemTools),
        mcpTools: toFinite(attributionCategories.mcpTools),
        messages: toFinite(attributionCategories.messages)
    };
    const deltaMessages =
        contextInfo && rawCategoryValues.messages !== null
            ? num(contextInfo.conversationTokens) - rawCategoryValues.messages
            : null;
    const deltaSystemPrompt =
        contextInfo && rawCategoryValues.systemPrompt !== null
            ? num(contextInfo.systemTokens) - rawCategoryValues.systemPrompt
            : null;
    const deltaDefinitions =
        contextInfo && rawCategoryValues.systemTools !== null && rawCategoryValues.mcpTools !== null
            ? num(contextInfo.toolDefinitionsTokens) - (rawCategoryValues.systemTools + rawCategoryValues.mcpTools)
            : null;

    const historyVsMetrics = {
        requestsDelta: history.usage.count - usage.totals.requests,
        inputTokensDelta: history.usage.totals.inputTokens - usage.totals.inputTokens,
        outputTokensDelta: history.usage.totals.outputTokens - usage.totals.outputTokens,
        cacheReadTokensDelta: history.usage.totals.cacheReadTokens - usage.totals.cacheReadTokens,
        cacheWriteTokensDelta: history.usage.totals.cacheWriteTokens - usage.totals.cacheWriteTokens,
        reasoningTokensDelta: history.usage.totals.reasoningTokens - usage.totals.reasoningTokens,
        lastCallInputDelta:
            historyLastCall && toFinite(input.usageMetrics?.lastCallInputTokens) !== null
                ? historyLastCall.inputTokens - toFinite(input.usageMetrics.lastCallInputTokens)
                : null,
        available: history.available && history.usage.count > 0
    };

    const reconciliation = {
        windowTotal: windowBase.available ? windowBase.total : null,
        contextInfoTotal,
        liveUsageInfoCurrentTokens: liveUsageInfo?.currentTokens ?? null,
        attributionTotal,
        deltaWindowMinusAttribution:
            windowBase.available && attributionTotal !== null ? windowBase.total - attributionTotal : null,
        deltaContextInfoMinusAttribution:
            contextInfoTotal !== null && attributionTotal !== null ? contextInfoTotal - attributionTotal : null,
        deltaConversationMinusMessages: deltaMessages,
        deltaSystemMinusSystemPrompt: deltaSystemPrompt,
        deltaToolDefinitionsMinusDefinitions: deltaDefinitions,
        messagesOnlyDifference:
            deltaMessages !== null &&
            Math.abs(deltaMessages) > 0.5 &&
            (deltaSystemPrompt === null || Math.abs(deltaSystemPrompt) < 0.5) &&
            (deltaDefinitions === null || Math.abs(deltaDefinitions) < 0.5),
        contextInfoModelName: contextInfo?.modelName ?? null,
        historyVsMetrics,
        instructionUpdatesCount: history.instructionUpdates.count,
        instructionUpdatesChars: history.instructionUpdates.totalChars,
        historyCompactionsCount: history.compactions.count,
        note:
            "Comparación informativa: la base Ventana actual usa contextInfo/usage_info como total medido y reescala la composición de getContextAttribution. Las diferencias observadas se documentan en el informe de Fase 0/1; no se mezclan buckets de ambas fuentes."
    };

    const modelId =
        attribution?.modelId ??
        contextInfo?.modelName ??
        liveAssistantUsage?.modelDisplayName ??
        liveAssistantUsage?.model ??
        input.currentModel?.modelId ??
        null;

    const notes = [];
    if (activeBaseKey === BASE_WINDOW) {
        notes.push(
            "Base Ventana actual: el total es la medición del runtime (usage_info en vivo o metadata.contextInfo). Las filas reparten ese total en las proporciones de getContextAttribution; los tokens por fila son estimados proporcionales."
        );
    } else {
        notes.push(
            "Base Última llamada: el total es inputTokens de la última llamada principal al proveedor (incluye lecturas y escrituras de caché). Las filas son un reparto estimado de la atribución actual."
        );
    }
    if (fallback) notes.push(fallback.reason);
    if (activeBaseKey === BASE_WINDOW && windowBase.source === "live-usage-info") {
        notes.push("session.usage_info es un evento efímero: solo está disponible mientras la extensión recibe eventos de la sesión.");
    }
    if (activeBaseKey === BASE_PROVIDER && providerBase.source === "usage-metrics-last-call") {
        notes.push(
            historyLastCall
                ? "No hay assistant.usage en vivo; el total de la última llamada viene de usage.getMetrics().lastCallInputTokens. La caché por llamada se toma del último session.usage_record en events.jsonl (histórico local, solo lectura)."
                : "No hay assistant.usage en vivo; el total de la última llamada viene de usage.getMetrics().lastCallInputTokens (sin desglose de caché por llamada)."
        );
    }
    if (activeBaseKey === BASE_PROVIDER && providerBase.source === "live-assistant-usage") {
        notes.push("assistant.usage es un evento efímero; la caché de la última llamada solo se puede mostrar mientras está en vivo. Tras reabrir, el histórico local permite recuperarla.");
    }
    if (activeBaseKey === BASE_PROVIDER && providerBase.source === "history-usage-record") {
        notes.push("No hay assistant.usage en vivo ni lastCallInputTokens en usage.getMetrics(); el total y la caché de la última llamada vienen de session.usage_record en events.jsonl (histórico local, solo lectura).");
    }
    if (history.disabled) {
        notes.push("El histórico local (events.jsonl) está desactivado en preferencias; la serie de crecimiento, el detalle de compactaciones y la caché tras reabrir no se consultan.");
    } else if (history.available) {
        notes.push("Histórico local: events.jsonl se lee en modo incremental y solo lectura; únicamente se extraen métricas numéricas y metadatos (nunca mensajes, resúmenes de compactación ni instrucciones). El formato es interno y el adaptador es experimental.");
        if (history.instructionUpdates.count > 0) {
            notes.push(
                `events.jsonl registra ${history.instructionUpdates.count} actualizaciones de instrucciones del runtime (${history.instructionUpdates.totalChars.toLocaleString(lang === "en" ? "en-US" : "es-ES")} chars en total). Su contenido no se almacena; pueden contribuir al residuo del bucket de mensajes, sin reparto demostrado.`
            );
        }
    } else if (history.error) {
        notes.push(`Histórico local no disponible: ${history.error}`);
    }
    for (const warning of warnings) notes.push(warning);

    const mcp = {
        count: Array.isArray(input.mcpServers) ? input.mcpServers.length : 0,
        servers: (Array.isArray(input.mcpServers) ? input.mcpServers : []).map((server) => ({
            name: server?.name ?? null,
            displayName: server?.displayName ?? server?.name ?? null,
            status: server?.status ?? null,
            source: server?.source ?? null,
            sourcePlugin: server?.sourcePlugin ?? null,
            hasUrl: Boolean(server?.hasUrl),
            hasError: Boolean(server?.hasError),
            error: sanitizeText(server?.error ?? "", 160),
            instructionsLength: optNum(server?.instructionsLength)
        }))
    };

    const view = {
        schemaVersion: SCHEMA_VERSION,
        phase: PHASE,
        lang,
        generatedAt: input.capturedAt || new Date().toISOString(),
        trigger: input.trigger || "manual",
        collectMs: optNum(input.collectMs),
        sessionId: input.sessionId ?? null,
        evidenceDir: input.evidenceDir ?? null,
        modelId,
        base: {
            preferred: preferredBase,
            active: activeBaseKey,
            changed: activeBaseKey !== preferredBase,
            fallback
        },
        bases,
        active,
        tools,
        skills,
        mcp,
        instructions,
        usage,
        heaviestMessages: heaviest,
        compactions: {
            count: compactions,
            available: Number.isFinite(compactions),
            detailsAvailable: history.compactions.count > 0,
            historyCount: history.compactions.count,
            startedCount: history.compactions.startedCount,
            completedCount: history.compactions.completedCount,
            items: history.compactions.items,
            latest: history.compactions.last,
            mismatch:
                Number.isFinite(compactions) && history.available
                    ? history.compactions.count - compactions
                    : null,
            note: history.disabled
                ? "Detalle de compactaciones desactivado junto con el histórico local; se muestra solo el contador de getContextAttribution()."
                : history.compactions.count > 0
                  ? "Detalle reconstruido de session.compaction_start/complete en events.jsonl (solo métricas; el resumen y las instrucciones personalizadas nunca se guardan)."
                  : "Sin eventos de compactación en el histórico local; se muestra solo el contador de getContextAttribution()."
        },
        history,
        reconciliation,
        warnings,
        notes,
        rawDebug: {
            compositionSource: raw.compositionSource,
            attributionWeightScale: raw.weightScale,
            toolEntriesRaw: raw.toolEntriesSumRaw,
            toolCallsRaw: raw.toolCallsRaw,
            skillEntriesRaw: raw.skillEntriesSumRaw,
            skillsRawTotal: raw.skillsRawTotal,
            mcpServerEntriesRaw: raw.mcpServerEntriesSumRaw,
            mcpServersRawTotal: raw.mcpServersRawTotal,
            mcpServerEntries: raw.mcpServerEntries,
            conversationRaw: raw.conversationRaw,
            defsBucketRaw: raw.defsBucketRaw,
            defEntriesRaw: raw.defEntriesSumRaw,
            clamped: raw.clamped,
            categories: raw.categories,
            familyTotalsRaw: {
                system: raw.categories.systemPrompt + raw.categories.customInstructions,
                tools: raw.categories.systemTools + raw.categories.mcpTools + raw.toolCallsRaw,
                messages: raw.conversationRaw + raw.mcpServersRawTotal + raw.skillsRawTotal
            }
        }
    };
    return localizeView(view, lang);
}

export default buildModel;
