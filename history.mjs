// Adaptador de solo lectura para el log persistido de la sesión (events.jsonl).
//
// El formato de events.jsonl es interno de Copilot y puede cambiar entre
// versiones: este módulo es experimental, incremental y tolerante a fallos.
// Solo extrae métricas numéricas y metadatos acordados; nunca guarda
// contenido de mensajes, resúmenes de compactación ni instrucciones.

import { open, stat } from "node:fs/promises";
import { basename } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { cacheHitBucket } from "./model.mjs";

export const HISTORY_ADAPTER = "events.jsonl-readonly";
export const HISTORY_VERSION = 1;
export const HISTORY_SERIES_LIMIT = 300;
export const HISTORY_INSTRUCTIONS_LIMIT = 64;
export const HISTORY_RESUMES_LIMIT = 20;
export const HISTORY_SHUTDOWNS_LIMIT = 10;
export const HISTORY_COMPACTIONS_LIMIT = 50;
const READ_CHUNK_BYTES = 2 * 1024 * 1024;
export const MAX_HISTORY_LINE_CHARS = 1_000_000;

const RELEVANT_MARKERS = [
    '"session.usage_record"',
    '"session.compaction_start"',
    '"session.compaction_complete"',
    '"instruction.update"',
    '"session.resume"',
    '"session.shutdown"'
];

function isObject(value) {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function num(value, fallback = 0) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
}

function optNum(value) {
    if (value === null || value === undefined || value === "") return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
}

function text(value, max = 120) {
    if (value === null || value === undefined) return null;
    const s = String(value);
    return s.length > max ? `${s.slice(0, max)}…` : s;
}

function round(ms) {
    return Math.round(ms * 100) / 100;
}

function isoFromMs(ms) {
    const n = optNum(ms);
    if (n === null || n <= 0) return null;
    const date = new Date(n);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function emptyUsage() {
    return {
        count: 0,
        totals: {
            requests: 0,
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            reasoningTokens: 0
        },
        byInteraction: {},
        byInitiator: {},
        series: [],
        seriesDropped: 0,
        last: null,
        maxInput: null,
        firstAt: null,
        lastAt: null
    };
}

export function createHistoryAccumulator() {
    return {
        version: HISTORY_VERSION,
        adapter: HISTORY_ADAPTER,
        filePath: null,
        fileName: "events.jsonl",
        exists: false,
        sizeBytes: 0,
        mtimeMs: null,
        ino: null,
        dev: null,
        offset: 0,
        carry: "",
        readAt: null,
        lastReadMs: null,
        error: null,
        counters: {
            chunks: 0,
            linesRead: 0,
            relevant: 0,
            malformed: 0,
            skipped: 0,
            resets: 0
        },
        usage: emptyUsage(),
        compactionStarts: [],
        compactionCompletes: [],
        compactionStartsTotal: 0,
        compactionCompletesTotal: 0,
        instructionUpdatesTotal: 0,
        instructionCharsTotal: 0,
        instructionUpdates: [],
        resumesTotal: 0,
        resumes: [],
        shutdowns: []
    };
}

function resetHistoryData(acc) {
    acc.offset = 0;
    acc.carry = "";
    acc.usage = emptyUsage();
    acc.compactionStarts = [];
    acc.compactionCompletes = [];
    acc.compactionStartsTotal = 0;
    acc.compactionCompletesTotal = 0;
    acc.instructionUpdatesTotal = 0;
    acc.instructionCharsTotal = 0;
    acc.instructionUpdates = [];
    acc.resumesTotal = 0;
    acc.resumes = [];
    acc.shutdowns = [];
}

export function extractUsageRecord(event) {
    const data = isObject(event?.data) ? event.data : {};
    const usage = isObject(data.usage) ? data.usage : null;
    if (!usage) return null;
    const inputTokens = num(usage.inputTokens);
    const cacheReadTokens = num(usage.cacheReadTokens);
    const cacheWriteTokens = num(usage.cacheWriteTokens);
    const hit = inputTokens > 0 ? cacheReadTokens / inputTokens : null;
    return {
        kind: "usage",
        at: event.timestamp ?? null,
        model: text(usage.model, 80),
        modelDisplayName: text(usage.modelDisplayName ?? usage.model, 120),
        initiator: text(usage.initiator, 32),
        interactionType: text(usage.interactionType, 48),
        finishReason: text(usage.finishReason, 40),
        inputTokens,
        cacheReadTokens,
        cacheWriteTokens,
        outputTokens: num(usage.outputTokens),
        reasoningTokens: num(usage.reasoningTokens),
        uncachedInput: Math.max(0, inputTokens - cacheReadTokens - cacheWriteTokens),
        hit,
        hitBucket: cacheHitBucket(hit),
        duration: optNum(usage.duration),
        timeToFirstTokenMs: optNum(usage.timeToFirstTokenMs),
        maxPromptTokens: optNum(usage.maxPromptTokens),
        availableToolCount: optNum(usage.availableToolCount),
        toolTokenCount: optNum(usage.toolTokenCount)
    };
}

export function extractCompactionStart(event) {
    const data = isObject(event?.data) ? event.data : {};
    return {
        kind: "compaction_start",
        at: event.timestamp ?? null,
        attemptId: text(data.compactionAttemptId, 80),
        trigger: text(data.trigger, 32),
        execution: text(data.execution, 32),
        model: text(data.model, 120),
        switchTargetModel: text(data.switchTargetModel, 120),
        systemTokens: optNum(data.systemTokens),
        conversationTokens: optNum(data.conversationTokens),
        toolDefinitionsTokens: optNum(data.toolDefinitionsTokens),
        currentTokens: optNum(data.currentTokens),
        tokenLimit: optNum(data.tokenLimit),
        targetPromptTokenLimit: optNum(data.targetPromptTokenLimit)
    };
}

export function extractCompactionComplete(event) {
    const data = isObject(event?.data) ? event.data : {};
    const used = isObject(data.compactionTokensUsed) ? data.compactionTokensUsed : null;
    const attemptMetrics = isObject(data.attemptMetrics) ? data.attemptMetrics : null;
    const usage = used
        ? {
              inputTokens: optNum(used.inputTokens),
              outputTokens: optNum(used.outputTokens),
              cacheReadTokens: optNum(used.cacheReadTokens),
              cacheWriteTokens: optNum(used.cacheWriteTokens),
              duration: optNum(used.duration),
              requestCount: optNum(used.requestCount),
              model: text(used.model, 120),
              modelDisplayName: text(used.modelDisplayName, 120),
              aiCreditsStatus: text(used.aiCreditsStatus, 24)
          }
        : null;
    const summaryContent = typeof data.summaryContent === "string" ? data.summaryContent : null;
    const customInstructions = typeof data.customInstructions === "string" ? data.customInstructions : null;
    const error = typeof data.error === "string" ? data.error : null;
    return {
        kind: "compaction_complete",
        at: event.timestamp ?? null,
        attemptId: text(data.compactionAttemptId, 80),
        success: typeof data.success === "boolean" ? data.success : null,
        outcome: text(data.outcome, 48),
        outcomeReason: text(data.outcomeReason, 80),
        failureReason: text(data.failureReason, 80),
        statusCode: optNum(data.statusCode),
        hasError: Boolean(error),
        errorChars: error ? error.length : 0,
        trigger: text(data.trigger, 32),
        execution: text(data.execution, 32),
        model: text(data.behaviorModelId ?? data.model, 120),
        initialModel: text(data.initialModel, 120),
        switchTargetModel: text(data.switchTargetModel, 120),
        tokenAccountingBasis: text(data.tokenAccountingBasis, 48),
        reasoningEffort: text(data.reasoningEffort, 24),
        reasoningPruned: typeof data.reasoningPruned === "boolean" ? data.reasoningPruned : null,
        checkpointNumber: optNum(data.checkpointNumber),
        summaryChars: summaryContent ? summaryContent.length : null,
        customInstructionsChars: customInstructions ? customInstructions.length : null,
        systemTokens: optNum(data.systemTokens),
        conversationTokens: optNum(data.conversationTokens),
        toolDefinitionsTokens: optNum(data.toolDefinitionsTokens),
        preCompactionTokens: optNum(data.preCompactionTokens),
        postCompactionTokens: optNum(data.postCompactionTokens),
        tokensRemoved: optNum(data.tokensRemoved),
        preCompactionMessagesLength: optNum(data.preCompactionMessagesLength),
        messagesRemoved: optNum(data.messagesRemoved),
        tokenLimit: optNum(data.tokenLimit),
        targetPromptTokenLimit: optNum(data.targetPromptTokenLimit),
        durationMs: optNum(attemptMetrics?.durationMs) ?? optNum(used?.duration),
        compactionTokensUsed: usage
    };
}

export function extractInstructionUpdate(event) {
    const data = isObject(event?.data) ? event.data : {};
    const content = typeof data.content === "string" ? data.content : "";
    return {
        kind: "instruction_update",
        at: event.timestamp ?? null,
        name: text(data.name, 80),
        authority: text(data.authority, 32),
        lifetime: text(data.lifetime, 32),
        boundary: text(data.boundary, 48),
        fallback: text(data.fallback, 48),
        chars: content.length
    };
}

export function extractSessionResume(event) {
    const data = isObject(event?.data) ? event.data : {};
    return {
        kind: "session_resume",
        at: event.timestamp ?? null,
        eventCount: optNum(data.eventCount),
        eventsFileSizeBytes: optNum(data.eventsFileSizeBytes),
        selectedModel: text(data.selectedModel, 120),
        reasoningEffort: text(data.reasoningEffort, 24),
        sessionWasActive: typeof data.sessionWasActive === "boolean" ? data.sessionWasActive : null,
        alreadyInUse: typeof data.alreadyInUse === "boolean" ? data.alreadyInUse : null
    };
}

export function extractSessionShutdown(event) {
    const data = isObject(event?.data) ? event.data : {};
    return {
        kind: "session_shutdown",
        at: event.timestamp ?? null,
        shutdownType: text(data.shutdownType, 32),
        currentModel: text(data.currentModel, 120),
        currentTokens: optNum(data.currentTokens),
        conversationTokens: optNum(data.conversationTokens),
        systemTokens: optNum(data.systemTokens),
        toolDefinitionsTokens: optNum(data.toolDefinitionsTokens),
        eventsFileSizeBytes: optNum(data.eventsFileSizeBytes),
        totalApiDurationMs: optNum(data.totalApiDurationMs)
    };
}

export function isRelevantHistoryLine(line) {
    if (typeof line !== "string" || line.length === 0) return false;
    return RELEVANT_MARKERS.some((marker) => line.includes(marker));
}

export function parseHistoryLine(line) {
    if (!isRelevantHistoryLine(line)) return { skipped: true };
    let event;
    try {
        event = JSON.parse(line);
    } catch (error) {
        return { malformed: true, error: String(error?.message || error).slice(0, 120) };
    }
    if (!isObject(event)) return { skipped: true };
    switch (event.type) {
        case "session.usage_record": {
            const record = extractUsageRecord(event);
            return record ? { record } : { skipped: true };
        }
        case "session.compaction_start":
            return { record: extractCompactionStart(event) };
        case "session.compaction_complete":
            return { record: extractCompactionComplete(event) };
        case "instruction.update":
            return { record: extractInstructionUpdate(event) };
        case "session.resume":
            return { record: extractSessionResume(event) };
        case "session.shutdown":
            return { record: extractSessionShutdown(event) };
        default:
            return { skipped: true };
    }
}

function bumpBucket(map, key, inputTokens) {
    const safeKey = key || "unknown";
    const bucket = (map[safeKey] ||= { count: 0, inputTokens: 0 });
    bucket.count += 1;
    bucket.inputTokens += inputTokens;
}

export function ingestHistoryRecord(acc, record) {
    if (!isObject(record)) return false;
    switch (record.kind) {
        case "usage": {
            const usage = acc.usage;
            usage.count += 1;
            usage.totals.requests += 1;
            usage.totals.inputTokens += record.inputTokens;
            usage.totals.outputTokens += record.outputTokens;
            usage.totals.cacheReadTokens += record.cacheReadTokens;
            usage.totals.cacheWriteTokens += record.cacheWriteTokens;
            usage.totals.reasoningTokens += record.reasoningTokens;
            bumpBucket(usage.byInteraction, record.interactionType, record.inputTokens);
            bumpBucket(usage.byInitiator, record.initiator, record.inputTokens);
            if (!usage.firstAt || (record.at && record.at < usage.firstAt)) usage.firstAt = record.at;
            if (record.at && (!usage.lastAt || record.at >= usage.lastAt)) usage.lastAt = record.at;
            usage.last = record;
            if (!usage.maxInput || record.inputTokens > usage.maxInput.inputTokens) {
                usage.maxInput = {
                    at: record.at,
                    inputTokens: record.inputTokens,
                    model: record.model,
                    initiator: record.initiator
                };
            }
            usage.series.push(record);
            if (usage.series.length > HISTORY_SERIES_LIMIT) {
                usage.series.shift();
                usage.seriesDropped += 1;
            }
            return true;
        }
        case "compaction_start": {
            acc.compactionStartsTotal += 1;
            acc.compactionStarts.push(record);
            if (acc.compactionStarts.length > HISTORY_COMPACTIONS_LIMIT) acc.compactionStarts.shift();
            return true;
        }
        case "compaction_complete": {
            acc.compactionCompletesTotal += 1;
            acc.compactionCompletes.push(record);
            if (acc.compactionCompletes.length > HISTORY_COMPACTIONS_LIMIT) acc.compactionCompletes.shift();
            return true;
        }
        case "instruction_update": {
            acc.instructionUpdatesTotal += 1;
            acc.instructionCharsTotal += num(record.chars);
            acc.instructionUpdates.push(record);
            if (acc.instructionUpdates.length > HISTORY_INSTRUCTIONS_LIMIT) acc.instructionUpdates.shift();
            return true;
        }
        case "session_resume": {
            acc.resumesTotal += 1;
            acc.resumes.push(record);
            if (acc.resumes.length > HISTORY_RESUMES_LIMIT) acc.resumes.shift();
            return true;
        }
        case "session_shutdown": {
            acc.shutdowns.push(record);
            if (acc.shutdowns.length > HISTORY_SHUTDOWNS_LIMIT) acc.shutdowns.shift();
            return true;
        }
        default:
            return false;
    }
}

function ingestHistoryLine(acc, rawLine) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (!line) return;
    acc.counters.linesRead += 1;
    const parsed = parseHistoryLine(line);
    if (parsed.skipped) {
        acc.counters.skipped += 1;
        return;
    }
    if (parsed.malformed) {
        acc.counters.malformed += 1;
        return;
    }
    if (parsed.record && ingestHistoryRecord(acc, parsed.record)) {
        acc.counters.relevant += 1;
    } else {
        acc.counters.skipped += 1;
    }
}

export function ingestHistoryText(acc, chunk) {
    if (!chunk) return;
    const combined = acc.carry + chunk;
    const lines = combined.split("\n");
    acc.carry = lines.pop() ?? "";
    if (acc.carry.length > MAX_HISTORY_LINE_CHARS) {
        acc.carry = "";
        acc.counters.skipped += 1;
    }
    for (const line of lines) {
        if (line.length > MAX_HISTORY_LINE_CHARS) {
            acc.counters.skipped += 1;
            continue;
        }
        ingestHistoryLine(acc, line);
    }
}

function latestByAt(items) {
    if (!Array.isArray(items) || items.length === 0) return null;
    return [...items].sort((a, b) => String(a.at || "").localeCompare(String(b.at || ""))).at(-1) ?? null;
}

export function mergeCompactions(acc) {
    const starts = Array.isArray(acc.compactionStarts) ? acc.compactionStarts : [];
    const completes = Array.isArray(acc.compactionCompletes) ? acc.compactionCompletes : [];
    const pairedStarts = new Set();
    const pairedCompletes = new Set();
    const items = [];

    const buildItem = (start, complete) => {
        const base = complete || start || {};
        const startedAt = start?.at ?? null;
        const completedAt = complete?.at ?? null;
        const preTokens = complete?.preCompactionTokens ?? start?.currentTokens ?? null;
        const postTokens = complete?.postCompactionTokens ?? null;
        let tokensRemoved = complete?.tokensRemoved ?? null;
        if (tokensRemoved === null && preTokens !== null && postTokens !== null) tokensRemoved = preTokens - postTokens;
        const preMessages = complete?.preCompactionMessagesLength ?? null;
        const messagesRemoved = complete?.messagesRemoved ?? null;
        return {
            attemptId: text(start?.attemptId ?? complete?.attemptId ?? null, 80),
            startedAt,
            completedAt,
            at: completedAt || startedAt,
            inProgress: Boolean(start && !complete),
            success: complete ? complete.success : null,
            outcome: complete?.outcome ?? null,
            outcomeReason: complete?.outcomeReason ?? null,
            failureReason: complete?.failureReason ?? null,
            hasError: complete?.hasError ?? false,
            statusCode: complete?.statusCode ?? null,
            trigger: complete?.trigger ?? start?.trigger ?? null,
            execution: complete?.execution ?? start?.execution ?? null,
            model: complete?.model ?? start?.model ?? null,
            reasoningEffort: complete?.reasoningEffort ?? null,
            reasoningPruned: complete?.reasoningPruned ?? null,
            tokenAccountingBasis: complete?.tokenAccountingBasis ?? null,
            checkpointNumber: complete?.checkpointNumber ?? null,
            summaryChars: complete?.summaryChars ?? null,
            customInstructionsChars: complete?.customInstructionsChars ?? null,
            tokenLimit: complete?.tokenLimit ?? start?.tokenLimit ?? null,
            targetPromptTokenLimit: complete?.targetPromptTokenLimit ?? start?.targetPromptTokenLimit ?? null,
            systemTokensBefore: start?.systemTokens ?? null,
            conversationTokensBefore: start?.conversationTokens ?? null,
            toolDefinitionsTokensBefore: start?.toolDefinitionsTokens ?? null,
            currentTokensBefore: start?.currentTokens ?? null,
            systemTokensAfter: complete?.systemTokens ?? null,
            conversationTokensAfter: complete?.conversationTokens ?? null,
            toolDefinitionsTokensAfter: complete?.toolDefinitionsTokens ?? null,
            preCompactionTokens: preTokens,
            postCompactionTokens: postTokens,
            tokensRemoved,
            preCompactionMessagesLength: preMessages,
            messagesRemoved,
            durationMs: complete?.durationMs ?? null,
            compactionTokensUsed: complete?.compactionTokensUsed ?? null
        };
    };

    for (const complete of completes) {
        let start = null;
        if (complete.attemptId) {
            const index = starts.findIndex((candidate) => !pairedStarts.has(candidate) && candidate.attemptId === complete.attemptId);
            if (index >= 0) {
                start = starts[index];
                pairedStarts.add(start);
            }
        }
        if (!start) {
            const candidates = starts.filter(
                (candidate) => !pairedStarts.has(candidate) && (!complete.at || !candidate.at || candidate.at <= complete.at)
            );
            if (candidates.length > 0) {
                start = candidates[candidates.length - 1];
                pairedStarts.add(start);
            }
        }
        pairedCompletes.add(complete);
        items.push(buildItem(start, complete));
    }
    for (const start of starts) {
        if (pairedStarts.has(start)) continue;
        items.push(buildItem(start, null));
    }
    return items.sort((a, b) => String(a.at || "").localeCompare(String(b.at || "")));
}

export function summarizeHistoryState(acc) {
    const usage = acc.usage;
    const totals = { ...usage.totals };
    const cacheHit = totals.inputTokens > 0 ? totals.cacheReadTokens / totals.inputTokens : null;
    const uncachedInput = Math.max(0, totals.inputTokens - totals.cacheReadTokens - totals.cacheWriteTokens);
    const compactions = mergeCompactions(acc);
    const resumes = [...(acc.resumes || [])];
    const shutdowns = [...(acc.shutdowns || [])];
    return {
        adapter: HISTORY_ADAPTER,
        version: HISTORY_VERSION,
        experimental: true,
        readOnly: true,
        file: {
            name: acc.fileName || "events.jsonl",
            exists: Boolean(acc.exists),
            sizeBytes: num(acc.sizeBytes),
            mtimeAt: isoFromMs(acc.mtimeMs),
            offset: num(acc.offset),
            pendingBytes: typeof acc.carry === "string" ? acc.carry.length : 0,
            resetCount: num(acc.counters.resets)
        },
        readAt: acc.readAt,
        lastReadMs: acc.lastReadMs === null ? null : round(acc.lastReadMs),
        error: acc.error ?? null,
        counters: { ...acc.counters },
        usage: {
            count: usage.count,
            seriesLimit: HISTORY_SERIES_LIMIT,
            seriesDropped: usage.seriesDropped,
            seriesTruncated: usage.seriesDropped > 0,
            totals,
            cacheHit,
            cacheHitBucket: cacheHitBucket(cacheHit),
            cacheWriteShare: totals.inputTokens > 0 ? totals.cacheWriteTokens / totals.inputTokens : null,
            uncachedInput,
            byInteraction: { ...usage.byInteraction },
            byInitiator: { ...usage.byInitiator },
            series: usage.series.map((record) => ({ ...record })),
            last: usage.last ? { ...usage.last } : null,
            maxInput: usage.maxInput ? { ...usage.maxInput } : null,
            firstAt: usage.firstAt,
            lastAt: usage.lastAt
        },
        compactions: {
            count: compactions.length,
            startedCount: num(acc.compactionStartsTotal),
            completedCount: num(acc.compactionCompletesTotal),
            items: compactions,
            last: compactions.at(-1) ?? null
        },
        instructionUpdates: {
            count: num(acc.instructionUpdatesTotal),
            totalChars: num(acc.instructionCharsTotal),
            items: acc.instructionUpdates.map((item) => ({ ...item })),
            last: latestByAt(acc.instructionUpdates)
        },
        resumes: {
            count: num(acc.resumesTotal),
            items: resumes,
            last: latestByAt(resumes)
        },
        shutdowns: {
            count: shutdowns.length,
            items: shutdowns,
            last: latestByAt(shutdowns)
        }
    };
}

export async function refreshHistoryFile(filePath, accumulator = createHistoryAccumulator()) {
    const started = performance.now();
    const acc = accumulator;
    const finish = () => {
        acc.readAt = new Date().toISOString();
        acc.lastReadMs = round(performance.now() - started);
        return summarizeHistoryState(acc);
    };
    if (!filePath) {
        acc.exists = false;
        acc.error = "Sin ruta de events.jsonl";
        return finish();
    }
    acc.filePath = filePath;
    acc.fileName = basename(filePath) || "events.jsonl";
    let info;
    try {
        info = await stat(filePath);
    } catch (error) {
        acc.exists = false;
        acc.sizeBytes = 0;
        acc.error = `${error?.code || error?.name || "Error"}: ${String(error?.message || error).slice(0, 180)}`;
        return finish();
    }
    if (!info.isFile()) {
        acc.exists = false;
        acc.error = "events.jsonl no es un archivo regular";
        return finish();
    }
    const sameIdentity = acc.ino === null || (info.ino === acc.ino && info.dev === acc.dev);
    const truncated = info.size < acc.offset;
    const rewritten = acc.mtimeMs !== null && info.mtimeMs < acc.mtimeMs;
    if (acc.exists && (!sameIdentity || truncated || rewritten)) {
        acc.counters.resets += 1;
        resetHistoryData(acc);
    }
    acc.exists = true;
    acc.sizeBytes = info.size;
    acc.mtimeMs = info.mtimeMs;
    acc.ino = info.ino;
    acc.dev = info.dev;
    acc.error = null;
    acc.readOnly = true;

    if (info.size > acc.offset) {
        let handle = null;
        try {
            handle = await open(filePath, "r");
            const decoder = new StringDecoder("utf8");
            const buffer = Buffer.allocUnsafe(READ_CHUNK_BYTES);
            let position = acc.offset;
            while (position < info.size) {
                const length = Math.min(READ_CHUNK_BYTES, info.size - position);
                const { bytesRead } = await handle.read(buffer, 0, length, position);
                if (!bytesRead) break;
                position += bytesRead;
                const decoded = decoder.write(buffer.subarray(0, bytesRead));
                if (decoded) ingestHistoryText(acc, decoded);
            }
            const tail = decoder.end();
            if (tail) ingestHistoryText(acc, tail);
            acc.offset = position;
            acc.counters.chunks += 1;
        } catch (error) {
            acc.error = `${error?.code || error?.name || "Error"}: ${String(error?.message || error).slice(0, 180)}`;
        } finally {
            if (handle) await handle.close().catch(() => {});
        }
    }
    return finish();
}

export default refreshHistoryFile;
