import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { buildModel, computeThroughput, BASE_PROVIDER, BASE_WINDOW } from "../model.mjs";
import { translate } from "../i18n.mjs";
import { createHistoryAccumulator, ingestHistoryRecord, parseHistoryLine, summarizeHistoryState } from "../history.mjs";

const fixture = JSON.parse(fs.readFileSync(new URL("../fixtures/phase0-real.json", import.meta.url), "utf8"));

function close(actual, expected, epsilon = 1e-6) {
    assert.ok(Math.abs(actual - expected) <= epsilon, `expected ${expected}, got ${actual}`);
}

function assertRatesAreSafe(rates) {
    for (const key of ["outputTps", "generationTps", "prefillTps", "totalTps", "durationMs", "timeToFirstTokenMs", "generationMs"]) {
        const value = rates[key];
        assert.ok(value === null || (typeof value === "number" && Number.isFinite(value)), `${key} debe ser finito o null, recibido ${value}`);
    }
}

function baseInput(overrides = {}) {
    return {
        attribution: {
            totalTokens: 1000,
            limit: 10000,
            promptTokenLimit: 10000,
            bufferTokens: 100,
            compactionThreshold: 8000,
            compactions: { count: 0 },
            categories: {
                systemPrompt: 100,
                customInstructions: 0,
                systemTools: 100,
                mcpTools: 0,
                messages: 800,
                freeSpace: 9000,
                buffer: 100
            },
            entries: [
                { kind: "system", id: "systemPrompt", label: "System prompt", tokens: 100 },
                { kind: "system", id: "toolDefinitions", label: "Tool definitions", tokens: 100 },
                { kind: "tool", id: "tool:view", label: "view", tokens: 500 },
                { kind: "toolDefinition", id: "toolDefinition:view", label: "view", tokens: 100, parentId: "toolDefinitions" }
            ]
        },
        contextInfo: {
            totalTokens: 1000,
            systemTokens: 100,
            conversationTokens: 800,
            toolDefinitionsTokens: 100,
            mcpToolsTokens: 0,
            limit: 10000,
            promptTokenLimit: 10000,
            bufferTokens: 100
        },
        usageMetrics: {
            totalApiDurationMs: 5000,
            totalUserRequests: 2,
            currentModel: "test/model",
            lastCallInputTokens: 1000,
            lastCallOutputTokens: 100,
            modelMetrics: {
                "test/model": {
                    requests: { count: 2 },
                    usage: { inputTokens: 3000, outputTokens: 400, cacheReadTokens: 2000, cacheWriteTokens: 0, reasoningTokens: 10 }
                }
            }
        },
        liveUsageInfo: null,
        liveAssistantUsage: null,
        toolsCatalog: [],
        skillsCatalog: [],
        skillsInvoked: [],
        mcpServers: [],
        instructionSources: [],
        heaviestMessages: null,
        preferenceBase: BASE_WINDOW,
        capturedAt: "2026-01-01T00:00:00.000Z",
        trigger: "test",
        collectMs: 3,
        evidenceDir: "test-evidence",
        sessionId: "test-session",
        ...overrides
    };
}

function historySummaryFromLines(lines) {
    const acc = createHistoryAccumulator();
    for (const line of lines) {
        const parsed = parseHistoryLine(JSON.stringify(line));
        if (parsed.record) ingestHistoryRecord(acc, parsed.record);
    }
    return summarizeHistoryState(acc);
}

function usageRecordLine({ at = "2026-01-01T00:00:02.000Z", inputTokens = 1000, outputTokens = 100, duration = 2000, timeToFirstTokenMs = 400 } = {}) {
    return {
        type: "session.usage_record",
        timestamp: at,
        data: {
            usage: {
                model: "test/model",
                inputTokens,
                cacheReadTokens: 500,
                cacheWriteTokens: 0,
                outputTokens,
                reasoningTokens: 5,
                initiator: "agent",
                interactionType: "conversation-agent",
                finishReason: "stop",
                duration,
                timeToFirstTokenMs,
                toolTokenCount: 100,
                availableToolCount: 12
            }
        }
    };
}

test("computeThroughput derives output, generation, prefill and total tokens per second", () => {
    const rates = computeThroughput({ inputTokens: 2000, outputTokens: 300, durationMs: 2000, timeToFirstTokenMs: 500 });
    assert.equal(rates.outputTps, 150);
    assert.equal(rates.durationMs, 2000);
    assert.equal(rates.timeToFirstTokenMs, 500);
    assert.equal(rates.generationMs, 1500);
    assert.equal(rates.generationTps, 200);
    assert.equal(rates.prefillTps, 4000);
    assert.equal(rates.totalTps, 1150);
    assertRatesAreSafe(rates);

    // Accepts the alias `duration` used by history records.
    const alias = computeThroughput({ inputTokens: 100, outputTokens: 10, duration: 500, timeToFirstTokenMs: 100 });
    assert.equal(alias.outputTps, 20);
    assert.equal(alias.generationTps, 25);
    assert.equal(alias.prefillTps, 1000);
    assert.equal(alias.totalTps, 220);
});

test("computeThroughput is null-safe for missing, zero, negative and inconsistent timings", () => {
    const empty = computeThroughput();
    assertRatesAreSafe(empty);
    for (const key of ["outputTps", "generationTps", "prefillTps", "totalTps", "durationMs", "timeToFirstTokenMs", "generationMs"]) {
        assert.equal(empty[key], null);
    }

    const zeroDuration = computeThroughput({ inputTokens: 100, outputTokens: 50, durationMs: 0, timeToFirstTokenMs: 100 });
    assert.equal(zeroDuration.durationMs, null);
    assert.equal(zeroDuration.outputTps, null);
    assert.equal(zeroDuration.totalTps, null);
    assert.equal(zeroDuration.generationTps, null);
    assert.equal(zeroDuration.prefillTps, 1000);

    const ttftLongerThanCall = computeThroughput({ inputTokens: 100, outputTokens: 50, durationMs: 500, timeToFirstTokenMs: 800 });
    assert.equal(ttftLongerThanCall.outputTps, 100);
    assert.equal(ttftLongerThanCall.generationMs, null);
    assert.equal(ttftLongerThanCall.generationTps, null);
    assert.equal(ttftLongerThanCall.prefillTps, 125);

    const zeroTtft = computeThroughput({ inputTokens: 100, outputTokens: 50, durationMs: 500, timeToFirstTokenMs: 0 });
    assert.equal(zeroTtft.timeToFirstTokenMs, 0);
    assert.equal(zeroTtft.generationMs, null);
    assert.equal(zeroTtft.generationTps, null);
    assert.equal(zeroTtft.prefillTps, null);
    assert.equal(zeroTtft.outputTps, 100);

    const zeroOutput = computeThroughput({ inputTokens: 100, outputTokens: 0, durationMs: 1000, timeToFirstTokenMs: 250 });
    assert.equal(zeroOutput.outputTps, 0);
    assert.equal(zeroOutput.generationTps, 0);
    assert.equal(zeroOutput.prefillTps, 400);
    assert.equal(zeroOutput.totalTps, 100);

    const invalid = computeThroughput({ inputTokens: -1, outputTokens: Number.POSITIVE_INFINITY, durationMs: -10, timeToFirstTokenMs: "abc" });
    assertRatesAreSafe(invalid);
    assert.equal(invalid.outputTps, null);
    assert.equal(invalid.generationTps, null);
    assert.equal(invalid.prefillTps, null);
    assert.equal(invalid.totalTps, null);
    assert.equal(invalid.durationMs, null);
    assert.equal(invalid.timeToFirstTokenMs, null);

    // Never leaks NaN or Infinity through JSON serialization.
    const serialized = JSON.parse(JSON.stringify({ rates: invalid, zero: computeThroughput({ inputTokens: 0, outputTokens: 0, durationMs: 0 }) }));
    for (const rates of Object.values(serialized)) {
        for (const value of Object.values(rates)) {
            assert.ok(value === null || Number.isFinite(value));
        }
    }
});

test("buildModel exposes live last-call throughput, TTFT and the session aggregate", () => {
    const live = {
        at: "2026-01-01T00:01:00.000Z",
        inputTokens: 10000,
        outputTokens: 500,
        cacheReadTokens: 9000,
        cacheWriteTokens: 0,
        reasoningTokens: 50,
        duration: 2500,
        timeToFirstTokenMs: 500,
        model: "test/model",
        modelDisplayName: "Test Model",
        finishReason: "stop",
        toolTokenCount: 1200,
        availableToolCount: 70
    };
    const model = buildModel(baseInput({ liveAssistantUsage: live }));
    assert.equal(model.usage.lastTurn.timeToFirstTokenMs, 500);
    assert.equal(model.usage.lastTurn.duration, 2500);

    const throughput = model.usage.throughput;
    assert.equal(throughput.lastCall.source, "live-assistant-usage");
    assert.equal(throughput.lastCall.at, live.at);
    assert.equal(throughput.lastCall.inputTokens, 10000);
    assert.equal(throughput.lastCall.outputTokens, 500);
    assert.equal(throughput.lastCall.durationMs, 2500);
    assert.equal(throughput.lastCall.timeToFirstTokenMs, 500);
    assert.equal(throughput.lastCall.generationMs, 2000);
    assert.equal(throughput.lastCall.outputTps, 200);
    assert.equal(throughput.lastCall.generationTps, 250);
    assert.equal(throughput.lastCall.prefillTps, 20000);
    assert.equal(throughput.lastCall.totalTps, 4200);
    assertRatesAreSafe(throughput.lastCall);

    assert.equal(throughput.session.available, true);
    assert.equal(throughput.session.requests, 2);
    assert.equal(throughput.session.inputTokens, 3000);
    assert.equal(throughput.session.outputTokens, 400);
    assert.equal(throughput.session.durationMs, 5000);
    assert.equal(throughput.session.outputTps, 80);
    assert.equal(throughput.session.totalTps, 680);
    assert.equal(throughput.session.generationTps, null);
    assert.equal(throughput.session.prefillTps, null);
    assertRatesAreSafe(throughput.session);

    // Session aggregate is independent from the measurement basis.
    const providerModel = buildModel(baseInput({ liveAssistantUsage: live, preferenceBase: BASE_PROVIDER }));
    assert.equal(providerModel.base.active, "provider");
    assert.equal(providerModel.usage.throughput.lastCall.outputTps, 200);
    assert.equal(providerModel.usage.throughput.session.outputTps, 80);
});

test("history usage records provide tk/s when no live assistant.usage exists", () => {
    const history = historySummaryFromLines([usageRecordLine()]);
    const model = buildModel(baseInput({ history, preferenceBase: BASE_PROVIDER }));
    assert.equal(model.usage.lastTurn, null);

    const lastCall = model.usage.throughput.lastCall;
    assert.equal(lastCall.source, "history-usage-record");
    assert.equal(lastCall.at, "2026-01-01T00:00:02.000Z");
    assert.equal(lastCall.outputTokens, 100);
    assert.equal(lastCall.durationMs, 2000);
    assert.equal(lastCall.timeToFirstTokenMs, 400);
    assert.equal(lastCall.generationMs, 1600);
    assert.equal(lastCall.outputTps, 50);
    close(lastCall.generationTps, 62.5);
    assert.equal(lastCall.prefillTps, 2500);
    assert.equal(lastCall.totalTps, 550);
    assertRatesAreSafe(lastCall);

    assert.equal(model.usage.historyLastCall.timeToFirstTokenMs, 400);
    assert.equal(model.usage.historyLastCall.outputTps, 50);
    assert.equal(model.history.usage.last.outputTps, 50);
    assert.equal(model.history.usage.last.generationTps, 62.5);
    assert.equal(model.history.usage.series.length, 1);
    assert.equal(model.history.usage.series[0].outputTps, 50);
    assert.equal(model.history.usage.series[0].prefillTps, 2500);
    assert.equal(model.history.usage.series[0].totalTps, 550);
});

test("live last call without timing falls back to history; missing sources stay null", () => {
    const history = historySummaryFromLines([usageRecordLine()]);
    const liveWithoutTiming = {
        at: "2026-01-01T00:01:00.000Z",
        inputTokens: 5000,
        outputTokens: 120,
        cacheReadTokens: 1000,
        cacheWriteTokens: 0,
        reasoningTokens: 0
    };
    const fallback = buildModel(baseInput({ history, liveAssistantUsage: liveWithoutTiming }));
    assert.equal(fallback.usage.lastTurn.timeToFirstTokenMs, null);
    assert.equal(fallback.usage.throughput.lastCall.source, "history-usage-record");
    assert.equal(fallback.usage.throughput.lastCall.outputTps, 50);

    const noTimingAnywhere = buildModel(
        baseInput({
            history: historySummaryFromLines([usageRecordLine({ duration: null, timeToFirstTokenMs: null })]),
            liveAssistantUsage: null
        })
    );
    assert.equal(noTimingAnywhere.usage.throughput.lastCall.source, "history-usage-record");
    for (const key of ["outputTps", "generationTps", "prefillTps", "totalTps"]) {
        assert.equal(noTimingAnywhere.usage.throughput.lastCall[key], null);
    }

    const noSources = buildModel(baseInput({ usageMetrics: null, history: null, liveAssistantUsage: null }));
    assert.equal(noSources.usage.throughput.lastCall.source, "none");
    assert.equal(noSources.usage.throughput.lastCall.at, null);
    assert.equal(noSources.usage.throughput.session.available, false);
    for (const key of ["outputTps", "generationTps", "prefillTps", "totalTps"]) {
        assert.equal(noSources.usage.throughput.lastCall[key], null);
        assert.equal(noSources.usage.throughput.session[key], null);
    }

    const zeroSessionDuration = buildModel(baseInput({ usageMetrics: { ...baseInput().usageMetrics, totalApiDurationMs: 0 } }));
    assert.equal(zeroSessionDuration.usage.throughput.session.available, false);
    assert.equal(zeroSessionDuration.usage.throughput.session.outputTps, null);
    assert.equal(zeroSessionDuration.usage.throughput.session.totalTps, null);
});

test("throughput survives English localization and the new tk/s copy is translated", () => {
    const live = {
        at: "2026-01-01T00:01:00.000Z",
        inputTokens: 10000,
        outputTokens: 500,
        cacheReadTokens: 9000,
        cacheWriteTokens: 0,
        reasoningTokens: 50,
        duration: 2500,
        timeToFirstTokenMs: 500,
        model: "test/model"
    };
    const spanish = buildModel(baseInput({ liveAssistantUsage: live, history: historySummaryFromLines([usageRecordLine()]) }));
    const english = buildModel(baseInput({ liveAssistantUsage: live, history: historySummaryFromLines([usageRecordLine()]), lang: "en" }));
    assert.equal(english.phase, "3.0");
    assert.equal(english.schemaVersion, 6);
    assert.deepEqual(english.usage.throughput, spanish.usage.throughput);
    assert.equal(english.usage.throughput.lastCall.outputTps, 200);
    assert.equal(english.usage.throughput.session.outputTps, 80);
    assert.equal(english.warnings.some((warning) => /[áéíóúñü¿¡]/i.test(warning)), false);
    assert.equal(english.notes.some((note) => /[áéíóúñü¿¡]/i.test(note)), false);

    assert.equal(translate("en", "Tokens por segundo (tk/s)"), "Tokens per second (tk/s)");
    assert.equal(translate("en", "Última llamada · salida (tk/s)"), "Last call · output (tk/s)");
    assert.equal(translate("en", "Última llamada · generación (tk/s)"), "Last call · generation (tk/s)");
    assert.equal(translate("en", "Última llamada · prompt (tk/s)"), "Last call · prompt (tk/s)");
    assert.equal(translate("en", "Sesión · salida media (tk/s)"), "Session · average output (tk/s)");
    assert.equal(translate("en", "Última llamada · primer token (TTFT)"), "Last call · first token (TTFT)");
    assert.equal(translate("en", "Última llamada · tk/s (total in+out)"), "Last call · tk/s (total in+out)");
    assert.equal(translate("en", "Sesión · tk/s (total in+out)"), "Session · tk/s (total in+out)");
    assert.equal(translate("en", "Última llamada · tk/s"), "Last call · tk/s");
    assert.equal(translate("en", "tk/s · última llamada"), "tk/s · last call");
    assert.equal(translate("en", "sin TTFT"), "no TTFT");
    assert.equal(translate("en", "sin duración acumulada"), "no accumulated duration");
    assert.equal(translate("en", "salida: 500 tok / 2.50 s"), "output: 500 tok / 2.50 s");
    assert.equal(translate("en", "TTFT 500 ms · 2,000 ms generando"), "TTFT 500 ms · 2,000 ms generating");
    assert.equal(translate("en", "10,000 tok / TTFT 500 ms"), "10,000 tok / TTFT 500 ms");
    assert.equal(translate("en", "2 solicitudes · 5.00 s"), "2 requests · 5.00 s");
    assert.equal(translate("en", "generación 250 tk/s"), "generation 250 tk/s");
    assert.equal(
        translate("en", "200 tk/s de salida · 250 tk/s generación · 20,000 tk/s prompt"),
        "200 tk/s output · 250 tk/s generation · 20,000 tk/s prompt"
    );
    assert.equal(
        translate("en", "tk/s de salida = outputTokens / duración; generación = outputTokens / (duración − TTFT); prompt = inputTokens / TTFT; sesión = outputTokens totales / duración acumulada de API (680 tk/s total in+out)."),
        "Output tk/s = outputTokens / duration; generation = outputTokens / (duration − TTFT); prompt = inputTokens / TTFT; session = total outputTokens / accumulated API duration (680 tk/s total in+out)."
    );
    const chipTitle = translate("en", "Rendimiento de salida (última llamada): outputTokens / duración = 500 tok / 2.50 s = 200 tk/s. Generación tras TTFT: 250 tk/s · prompt: 20,000 tk/s.");
    assert.equal(chipTitle, "Output throughput (last call): outputTokens / duration = 500 tok / 2.50 s = 200 tk/s. Post-TTFT generation: 250 tk/s · prompt: 20,000 tk/s.");
    assert.equal(
        translate("en", "Rendimiento medio de salida de la sesión: outputTokens totales / duración acumulada de API = 400 tok / 5.00 s = 80 tk/s."),
        "Session average output throughput: total outputTokens / accumulated API duration = 400 tok / 5.00 s = 80 tk/s."
    );
    assert.equal(
        translate("en", "120.5 tk/s de salida · 150 tk/s generación · 5,000 tk/s prompt"),
        "120.5 tk/s output · 150 tk/s generation · 5,000 tk/s prompt"
    );
});

test("the sanitized fixture keeps the real tk/s figures traceable", () => {
    const model = buildModel({
        ...fixture,
        preferenceBase: BASE_WINDOW,
        capturedAt: fixture.capturedAt,
        trigger: "test",
        collectMs: 12,
        evidenceDir: "test-evidence",
        sessionId: "test-session",
        historyDisabled: false
    });
    const live = fixture.liveAssistantUsage;
    const throughput = model.usage.throughput;
    assert.equal(throughput.lastCall.source, "live-assistant-usage");
    assert.equal(throughput.lastCall.durationMs, live.duration);
    assert.equal(throughput.lastCall.timeToFirstTokenMs, live.timeToFirstTokenMs);
    close(throughput.lastCall.outputTps, Math.round((live.outputTokens / (live.duration / 1000)) * 100) / 100);
    close(
        throughput.lastCall.generationTps,
        Math.round((live.outputTokens / ((live.duration - live.timeToFirstTokenMs) / 1000)) * 100) / 100
    );
    close(
        throughput.lastCall.prefillTps,
        Math.round((live.inputTokens / (live.timeToFirstTokenMs / 1000)) * 100) / 100
    );
    assertRatesAreSafe(throughput.lastCall);
    assertRatesAreSafe(throughput.session);
    assert.ok(throughput.session.outputTps > 0);
    assert.ok(throughput.session.totalTps > throughput.session.outputTps);
});
