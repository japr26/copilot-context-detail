import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { mkdtemp, writeFile, appendFile, rm } from "node:fs/promises";
import os from "node:os";
import { join } from "node:path";

import {
    HISTORY_SERIES_LIMIT,
    createHistoryAccumulator,
    ingestHistoryRecord,
    mergeCompactions,
    parseHistoryLine,
    refreshHistoryFile,
    summarizeHistoryState
} from "../history.mjs";
import { buildModel, BASE_PROVIDER, BASE_WINDOW } from "../model.mjs";

const fixture = JSON.parse(fs.readFileSync(new URL("../fixtures/phase0-real.json", import.meta.url), "utf8"));

const SECRET_SUMMARY = "SECRET_SUMMARY_CONTENT_DO_NOT_PERSIST";
const SECRET_INSTRUCTIONS = "SECRET_FOCUS_INSTRUCTIONS_DO_NOT_PERSIST";
const SECRET_ERROR = "SECRET_ERROR_DETAIL_DO_NOT_PERSIST";
const SECRET_INSTRUCTION = "SECRET_RUNTIME_INSTRUCTION_CONTENT_DO_NOT_PERSIST";
const SECRET_MESSAGE = "SECRET_ASSISTANT_MESSAGE_DO_NOT_PERSIST";

function usageLine({ ts, input = 1000, cacheRead = 800, cacheWrite = 0, output = 50, reasoning = 10, initiator = "agent", interactionType = "conversation-agent", finishReason = "tool_calls", duration = 1200 }) {
    return JSON.stringify({
        type: "session.usage_record",
        timestamp: ts,
        id: `evt-${ts}`,
        parentId: null,
        data: {
            apiCallIdFromUsageId: true,
            usage: {
                model: "test/model",
                modelDisplayName: "Test Model",
                inputTokens: input,
                cacheReadTokens: cacheRead,
                cacheWriteTokens: cacheWrite,
                outputTokens: output,
                reasoningTokens: reasoning,
                initiator,
                interactionType,
                finishReason,
                duration,
                timeToFirstTokenMs: 120,
                maxPromptTokens: 1000000,
                availableToolCount: 64,
                toolTokenCount: 27940,
                cost: 0
            }
        }
    });
}

function compactionStartLine(ts, attemptId = "att-1") {
    return JSON.stringify({
        type: "session.compaction_start",
        timestamp: ts,
        data: {
            compactionAttemptId: attemptId,
            trigger: "manual",
            execution: "direct",
            model: "test/model",
            systemTokens: 14000,
            conversationTokens: 600000,
            toolDefinitionsTokens: 27000,
            currentTokens: 641000,
            tokenLimit: 1000000
        }
    });
}

function compactionCompleteLine(ts, attemptId = "att-1") {
    return JSON.stringify({
        type: "session.compaction_complete",
        timestamp: ts,
        data: {
            success: true,
            outcome: "applied",
            compactionAttemptId: attemptId,
            preCompactionMessagesLength: 500,
            messagesRemoved: 496,
            preCompactionTokens: 641000,
            postCompactionTokens: 52000,
            tokensRemoved: 589000,
            systemTokens: 14000,
            conversationTokens: 12000,
            toolDefinitionsTokens: 27000,
            tokenLimit: 1000000,
            checkpointNumber: 1,
            checkpointPath: "C:\\secret\\checkpoint.md",
            trigger: "manual",
            execution: "direct",
            behaviorModelId: "test/model",
            tokenAccountingBasis: "local_full_context_estimate",
            summaryContent: SECRET_SUMMARY,
            customInstructions: SECRET_INSTRUCTIONS,
            error: SECRET_ERROR,
            requestId: "secret-request-id",
            serviceRequestId: "secret-service-request-id",
            attemptMetrics: { durationMs: 390000, suspendedMs: 0 },
            compactionTokensUsed: {
                requestCount: 1,
                inputTokens: 428977,
                outputTokens: 8059,
                cacheReadTokens: 0,
                cacheWriteTokens: 0,
                duration: 389906,
                model: "test/model"
            }
        }
    });
}

test("parseHistoryLine extracts only whitelisted metrics and never retains content", () => {
    const complete = parseHistoryLine(compactionCompleteLine("2026-01-01T00:00:02.000Z"));
    assert.ok(complete.record);
    const record = complete.record;
    assert.equal(record.kind, "compaction_complete");
    assert.equal(record.summaryChars, SECRET_SUMMARY.length);
    assert.equal(record.customInstructionsChars, SECRET_INSTRUCTIONS.length);
    assert.equal(record.hasError, true);
    assert.equal(record.errorChars, SECRET_ERROR.length);
    assert.equal(record.checkpointPath, undefined);
    assert.equal(record.summaryContent, undefined);
    assert.equal(record.customInstructions, undefined);
    assert.equal(record.requestId, undefined);
    assert.equal(record.compactionTokensUsed.inputTokens, 428977);
    const serialized = JSON.stringify(record);
    for (const secret of [SECRET_SUMMARY, SECRET_INSTRUCTIONS, SECRET_ERROR, "secret-request-id", "secret-service-request-id", "C:\\secret\\checkpoint.md"]) {
        assert.ok(!serialized.includes(secret), `leaked ${secret}`);
    }

    const instruction = parseHistoryLine(
        JSON.stringify({
            type: "instruction.update",
            timestamp: "2026-01-01T00:00:03.000Z",
            data: { name: "mode-state", authority: "runtime", lifetime: "persistent", boundary: "nextModelRequest", content: SECRET_INSTRUCTION }
        })
    );
    assert.ok(instruction.record);
    assert.equal(instruction.record.chars, SECRET_INSTRUCTION.length);
    assert.ok(!JSON.stringify(instruction.record).includes(SECRET_INSTRUCTION));

    const message = parseHistoryLine(JSON.stringify({ type: "assistant.message", data: { content: SECRET_MESSAGE } }));
    assert.equal(message.skipped, true);

    const malformed = parseHistoryLine('{"type":"session.usage_record", not-json');
    assert.equal(malformed.malformed, true);
});

test("accumulator merges usage totals, compaction start/complete and instruction metadata", () => {
    const acc = createHistoryAccumulator();
    const lines = [
        usageLine({ ts: "2026-01-01T00:00:01.000Z", input: 1000, cacheRead: 800, output: 50, reasoning: 10 }),
        usageLine({ ts: "2026-01-01T00:00:02.000Z", input: 2000, cacheRead: 1900, cacheWrite: 10, output: 80, reasoning: 20, initiator: "user", finishReason: "stop" }),
        compactionStartLine("2026-01-01T00:00:10.000Z", "att-1"),
        compactionCompleteLine("2026-01-01T00:00:20.000Z", "att-1"),
        compactionStartLine("2026-01-01T00:01:00.000Z", "att-2"),
        JSON.stringify({
            type: "instruction.update",
            timestamp: "2026-01-01T00:00:05.000Z",
            data: { name: "deferred-tools", authority: "runtime", lifetime: "persistent", content: SECRET_INSTRUCTION }
        }),
        JSON.stringify({
            type: "session.resume",
            timestamp: "2026-01-01T00:00:00.000Z",
            data: { eventCount: 42, eventsFileSizeBytes: 1234, selectedModel: "test/model", reasoningEffort: "high", sessionWasActive: false }
        }),
        JSON.stringify({
            type: "assistant.message",
            timestamp: "2026-01-01T00:00:03.000Z",
            data: { content: SECRET_MESSAGE }
        }),
        '{"type":"session.usage_record", broken'
    ];
    for (const line of lines) {
        const parsed = parseHistoryLine(line.endsWith("\n") ? line.slice(0, -1) : line);
        if (parsed.record) ingestHistoryRecord(acc, parsed.record);
        else if (parsed.malformed) acc.counters.malformed += 1;
        else acc.counters.skipped += 1;
    }
    const summary = summarizeHistoryState(acc);
    assert.equal(summary.usage.count, 2);
    assert.deepEqual(summary.usage.totals, {
        requests: 2,
        inputTokens: 3000,
        outputTokens: 130,
        cacheReadTokens: 2700,
        cacheWriteTokens: 10,
        reasoningTokens: 30
    });
    assert.equal(summary.usage.last.inputTokens, 2000);
    assert.equal(summary.usage.last.initiator, "user");
    assert.equal(summary.usage.maxInput.inputTokens, 2000);
    assert.equal(summary.usage.byInitiator.agent.count, 1);
    assert.equal(summary.usage.byInitiator.user.count, 1);
    assert.ok(Math.abs(summary.usage.cacheHit - 2700 / 3000) < 1e-12);
    assert.equal(summary.usage.cacheHitBucket, "green");
    assert.equal(summary.usage.last.hitBucket, "green");

    assert.equal(summary.compactions.count, 2);
    assert.equal(summary.compactions.startedCount, 2);
    assert.equal(summary.compactions.completedCount, 1);
    const applied = summary.compactions.items.find((item) => item.attemptId === "att-1");
    assert.equal(applied.success, true);
    assert.equal(applied.outcome, "applied");
    assert.equal(applied.preCompactionTokens, 641000);
    assert.equal(applied.postCompactionTokens, 52000);
    assert.equal(applied.tokensRemoved, 589000);
    assert.equal(applied.messagesRemoved, 496);
    assert.equal(applied.checkpointNumber, 1);
    assert.equal(applied.durationMs, 390000);
    assert.equal(applied.compactionTokensUsed.inputTokens, 428977);
    assert.equal(applied.systemTokensBefore, 14000);
    assert.equal(applied.conversationTokensAfter, 12000);
    const inProgress = summary.compactions.items.find((item) => item.attemptId === "att-2");
    assert.equal(inProgress.inProgress, true);
    assert.equal(inProgress.success, null);

    assert.equal(summary.instructionUpdates.count, 1);
    assert.equal(summary.instructionUpdates.totalChars, SECRET_INSTRUCTION.length);
    assert.equal(summary.instructionUpdates.items[0].name, "deferred-tools");
    assert.equal(summary.resumes.count, 1);
    assert.equal(summary.resumes.last.eventCount, 42);

    const serialized = JSON.stringify(summary);
    for (const secret of [SECRET_SUMMARY, SECRET_INSTRUCTIONS, SECRET_ERROR, SECRET_INSTRUCTION, SECRET_MESSAGE, "secret-request-id", "C:\\secret\\checkpoint.md"]) {
        assert.ok(!serialized.includes(secret), `summary leaked ${secret}`);
    }
});

test("mergeCompactions pairs unmatched completions without a start and keeps chronological order", () => {
    const acc = createHistoryAccumulator();
    acc.compactionCompletes.push({
        kind: "compaction_complete",
        at: "2026-01-01T00:00:20.000Z",
        attemptId: "orphan",
        success: false,
        outcome: "failed",
        preCompactionTokens: 100,
        postCompactionTokens: 100,
        tokensRemoved: 0
    });
    acc.compactionStarts.push({
        kind: "compaction_start",
        at: "2026-01-01T00:00:30.000Z",
        attemptId: "later-start",
        trigger: "auto",
        currentTokens: 500
    });
    const items = mergeCompactions(acc);
    assert.equal(items.length, 2);
    assert.equal(items[0].attemptId, "orphan");
    assert.equal(items[0].success, false);
    assert.equal(items[0].inProgress, false);
    assert.equal(items[0].trigger, null);
    assert.equal(items[0].conversationTokensBefore, null);
    assert.equal(items[1].attemptId, "later-start");
    assert.equal(items[1].inProgress, true);
    assert.equal(items[1].preCompactionTokens, 500);
});

test("refreshHistoryFile reads incrementally, keeps partial lines and resets on truncation", async () => {
    const dir = await mkdtemp(join(os.tmpdir(), "cd-history-"));
    const file = join(dir, "events.jsonl");
    try {
        const partial = usageLine({ ts: "2026-01-01T00:00:03.000Z", input: 3000, cacheRead: 2900 });
        await writeFile(
            file,
            [
                usageLine({ ts: "2026-01-01T00:00:01.000Z", input: 1000, cacheRead: 900 }),
                JSON.stringify({ type: "assistant.message", data: { content: SECRET_MESSAGE } }),
                partial.slice(0, 40)
            ].join("\n"),
            "utf8"
        );
        const acc = createHistoryAccumulator();
        let summary = await refreshHistoryFile(file, acc);
        assert.equal(summary.file.exists, true);
        assert.equal(summary.usage.count, 1);
        // The last line has no newline, so it sits in carry until a newline arrives.
        assert.ok(acc.carry.length > 0);
        assert.equal(summary.usage.totals.inputTokens, 1000);
        const firstSize = summary.file.sizeBytes;

        await appendFile(file, `${partial.slice(40)}\n${JSON.stringify({ type: "session.resume", timestamp: "2026-01-01T00:00:04.000Z", data: { eventCount: 3 } })}\n`, "utf8");
        summary = await refreshHistoryFile(file, acc);
        assert.equal(summary.file.exists, true);
        assert.equal(summary.usage.count, 2);
        assert.equal(summary.usage.totals.inputTokens, 4000);
        assert.equal(summary.resumes.count, 1);
        assert.ok(summary.file.offset > firstSize);
        assert.ok(!JSON.stringify(summary).includes(SECRET_MESSAGE));

        // No new bytes: no-op read.
        const before = summary.counters.chunks;
        summary = await refreshHistoryFile(file, acc);
        assert.equal(summary.counters.chunks, before);
        assert.equal(summary.usage.count, 2);

        // Truncation/rotation resets the accumulator.
        await writeFile(file, `${usageLine({ ts: "2026-02-01T00:00:01.000Z", input: 500, cacheRead: 0, initiator: "user", finishReason: "stop" })}\n`, "utf8");
        summary = await refreshHistoryFile(file, acc);
        assert.equal(summary.file.resetCount, 1);
        assert.equal(summary.usage.count, 1);
        assert.equal(summary.usage.totals.inputTokens, 500);
        assert.equal(summary.usage.last.initiator, "user");
        assert.equal(summary.usage.last.hitBucket, "red");
        assert.equal(summary.compactions.count, 0);
        assert.equal(summary.resumes.count, 0);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test("refreshHistoryFile handles a missing file without throwing", async () => {
    const dir = await mkdtemp(join(os.tmpdir(), "cd-history-missing-"));
    try {
        const acc = createHistoryAccumulator();
        const summary = await refreshHistoryFile(join(dir, "nope.jsonl"), acc);
        assert.equal(summary.file.exists, false);
        assert.equal(summary.usage.count, 0);
        assert.ok(summary.error);
        const empty = await refreshHistoryFile(null, createHistoryAccumulator());
        assert.equal(empty.file.exists, false);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test("series is capped while totals keep counting every record", () => {
    const acc = createHistoryAccumulator();
    const total = HISTORY_SERIES_LIMIT + 5;
    for (let index = 0; index < total; index += 1) {
        ingestHistoryRecord(acc, {
            kind: "usage",
            at: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
            model: "test/model",
            modelDisplayName: "Test Model",
            initiator: "agent",
            interactionType: "conversation-agent",
            finishReason: "tool_calls",
            inputTokens: 100 + index,
            cacheReadTokens: 50,
            cacheWriteTokens: 0,
            outputTokens: 1,
            reasoningTokens: 0,
            uncachedInput: 50 + index,
            hit: 0.5,
            hitBucket: "deep-orange",
            duration: 10,
            timeToFirstTokenMs: 5,
            maxPromptTokens: 1000000,
            availableToolCount: 64,
            toolTokenCount: 100
        });
    }
    const summary = summarizeHistoryState(acc);
    assert.equal(summary.usage.count, total);
    assert.equal(summary.usage.series.length, HISTORY_SERIES_LIMIT);
    assert.equal(summary.usage.seriesDropped, 5);
    assert.equal(summary.usage.seriesTruncated, true);
    assert.equal(summary.usage.series[0].inputTokens, 100 + 5);
    assert.equal(summary.usage.series.at(-1).inputTokens, 100 + total - 1);
    assert.equal(summary.usage.totals.inputTokens, (total * (100 + (100 + total - 1))) / 2);
});

function modelInput(overrides = {}) {
    return {
        ...fixture,
        preferenceBase: BASE_WINDOW,
        capturedAt: fixture.capturedAt,
        trigger: "test",
        collectMs: 12,
        evidenceDir: "test-evidence",
        sessionId: "test-session",
        historyDisabled: false,
        ...overrides
    };
}

function syntheticHistory() {
    const acc = createHistoryAccumulator();
    const items = [
        parseHistoryLine(usageLine({ ts: "2026-01-01T00:00:01.000Z", input: 1200, cacheRead: 900, output: 60 })),
        parseHistoryLine(usageLine({ ts: "2026-01-01T00:00:02.000Z", input: 166567, cacheRead: 162304, output: 892, reasoning: 397 })),
        parseHistoryLine(compactionStartLine("2026-01-01T00:00:10.000Z", "att-1")),
        parseHistoryLine(compactionCompleteLine("2026-01-01T00:00:20.000Z", "att-1")),
        parseHistoryLine(
            JSON.stringify({
                type: "instruction.update",
                timestamp: "2026-01-01T00:00:05.000Z",
                data: { name: "deferred-tools", authority: "runtime", lifetime: "persistent", content: SECRET_INSTRUCTION }
            })
        )
    ];
    for (const parsed of items) if (parsed.record) ingestHistoryRecord(acc, parsed.record);
    return summarizeHistoryState(acc);
}

test("model enriches last-call cache from history and surfaces compaction details", () => {
    const history = syntheticHistory();
    const model = buildModel(
        modelInput({
            attribution: { ...fixture.attribution, compactions: { count: 1 } },
            liveAssistantUsage: null,
            usageMetrics: { ...fixture.usageMetrics, lastCallInputTokens: 166567, lastCallOutputTokens: 892 },
            history
        })
    );
    assert.equal(model.phase, "3.0");
    assert.equal(model.schemaVersion, 6);
    assert.equal(model.lang, "es");
    assert.equal(model.usage.lastTurn, null);
    assert.ok(model.usage.historyLastCall);
    assert.equal(model.usage.historyLastCall.inputTokens, 166567);
    assert.equal(model.usage.historyLastCall.cacheReadTokens, 162304);
    assert.ok(Math.abs(model.usage.historyLastCall.hit - 162304 / 166567) < 1e-12);
    assert.equal(model.usage.historyLastCall.hitBucket, "green");
    assert.equal(model.usage.historyLastCall.source, "history-usage-record");

    // metrics still win over history when both are present after reopening
    assert.equal(model.bases[BASE_PROVIDER].source, "usage-metrics-last-call");
    assert.equal(model.bases[BASE_PROVIDER].total, 166567);

    assert.equal(model.history.available, true);
    assert.equal(model.history.experimental, true);
    assert.equal(model.history.readOnly, true);
    assert.equal(model.history.usage.count, 2);
    assert.equal(model.history.usage.series.length, 2);
    assert.equal(model.history.usage.totals.inputTokens, 167767);
    assert.equal(model.history.compactions.count, 1);
    assert.equal(model.history.instructionUpdates.count, 1);
    assert.equal(model.history.instructionUpdates.totalChars, SECRET_INSTRUCTION.length);
    assert.equal(model.history.usage.last.hitBucket, "green");

    assert.equal(model.compactions.count, 1);
    assert.equal(model.compactions.detailsAvailable, true);
    assert.equal(model.compactions.mismatch, 0);
    assert.equal(model.compactions.items.length, 1);
    assert.equal(model.compactions.items[0].tokensRemoved, 589000);
    assert.equal(model.compactions.items[0].summaryChars, SECRET_SUMMARY.length);
    assert.equal(model.compactions.items[0].outcome, "applied");
    assert.equal(model.reconciliation.historyCompactionsCount, 1);

    assert.equal(model.reconciliation.historyVsMetrics.available, true);
    assert.equal(model.reconciliation.historyVsMetrics.lastCallInputDelta, 0);
    assert.equal(model.reconciliation.instructionUpdatesCount, 1);
    assert.ok(model.notes.some((note) => note.includes("Histórico local")));
    assert.ok(model.notes.some((note) => note.includes("actualizaciones de instrucciones")));

    const serialized = JSON.stringify(model);
    for (const secret of [SECRET_SUMMARY, SECRET_INSTRUCTIONS, SECRET_ERROR, SECRET_INSTRUCTION, SECRET_MESSAGE]) {
        assert.ok(!serialized.includes(secret), `model leaked ${secret}`);
    }
});

test("provider base falls back to history usage_record when metrics have no last call", () => {
    const history = syntheticHistory();
    const model = buildModel(
        modelInput({
            liveAssistantUsage: null,
            usageMetrics: { ...fixture.usageMetrics, lastCallInputTokens: 0, lastCallOutputTokens: 0 },
            history
        })
    );
    assert.equal(model.usage.lastTurn, null);
    assert.equal(model.bases[BASE_PROVIDER].available, true);
    assert.equal(model.bases[BASE_PROVIDER].source, "history-usage-record");
    assert.equal(model.bases[BASE_PROVIDER].total, 166567);
    assert.equal(model.bases[BASE_PROVIDER].at, "2026-01-01T00:00:02.000Z");
    assert.equal(model.active.key, BASE_WINDOW);
    const provider = buildModel(
        modelInput({
            preferenceBase: BASE_PROVIDER,
            liveAssistantUsage: null,
            usageMetrics: { ...fixture.usageMetrics, lastCallInputTokens: 0, lastCallOutputTokens: 0 },
            history
        })
    );
    assert.equal(provider.base.active, BASE_PROVIDER);
    assert.equal(provider.base.fallback, null);
    assert.equal(provider.active.source, "history-usage-record");
    assert.equal(provider.active.total, 166567);
    assert.ok(Math.abs(provider.active.families.reduce((sum, item) => sum + item.tokens, 0) - 166567) < 1e-6);
    assert.ok(provider.notes.some((note) => note.includes("session.usage_record")));

    const providerMetric = buildModel(
        modelInput({
            preferenceBase: BASE_PROVIDER,
            liveAssistantUsage: null,
            usageMetrics: { ...fixture.usageMetrics, lastCallInputTokens: 166567, lastCallOutputTokens: 892 },
            history
        })
    );
    assert.equal(providerMetric.active.source, "usage-metrics-last-call");
    assert.ok(providerMetric.notes.some((note) => note.includes("La caché por llamada se toma del último session.usage_record")));
});

test("disabling history hides series/compaction detail and preserves the metric fallback", () => {
    const history = syntheticHistory();
    const model = buildModel(
        modelInput({
            attribution: { ...fixture.attribution, compactions: { count: 1 } },
            liveAssistantUsage: null,
            usageMetrics: { ...fixture.usageMetrics, lastCallInputTokens: 166567, lastCallOutputTokens: 892 },
            history,
            historyDisabled: true
        })
    );
    assert.equal(model.history.disabled, true);
    assert.equal(model.history.available, false);
    assert.equal(model.history.usage.count, 0);
    assert.equal(model.history.usage.series.length, 0);
    assert.equal(model.history.compactions.count, 0);
    assert.equal(model.compactions.count, 1);
    assert.equal(model.compactions.detailsAvailable, false);
    assert.equal(model.compactions.historyCount, 0);
    assert.ok(model.notes.some((note) => note.includes("desactivado")));
    assert.equal(model.bases[BASE_PROVIDER].source, "usage-metrics-last-call");
    assert.equal(model.usage.historyLastCall, null);
});

test("without history the phase 1 fallbacks and empty compaction detail remain intact", () => {
    const model = buildModel(modelInput({ attribution: { ...fixture.attribution, compactions: { count: 0 } } }));
    assert.equal(model.history.available, false);
    assert.equal(model.history.disabled, false);
    assert.equal(model.compactions.count, 0);
    assert.equal(model.compactions.detailsAvailable, false);
    assert.equal(model.compactions.items.length, 0);
    assert.equal(model.usage.historyLastCall, null);
    assert.equal(model.reconciliation.historyVsMetrics.available, false);
});
