import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { buildModel, cacheHitBucket, BASE_PROVIDER, BASE_WINDOW } from "../model.mjs";

const fixture = JSON.parse(fs.readFileSync(new URL("../fixtures/phase0-real.json", import.meta.url), "utf8"));

function input(overrides = {}) {
    return {
        ...fixture,
        preferenceBase: BASE_WINDOW,
        capturedAt: fixture.capturedAt,
        trigger: "test",
        collectMs: 12,
        evidenceDir: "test-evidence",
        sessionId: "test-session",
        ...overrides
    };
}

function close(actual, expected, epsilon = 1e-6, message = "") {
    assert.ok(
        Math.abs(actual - expected) <= epsilon,
        `${message} expected ${expected}, got ${actual} (diff ${actual - expected})`
    );
}

function family(model, key) {
    return model.active.families.find((item) => item.key === key);
}

function row(model, familyKey, rowKey) {
    return family(model, familyKey).rows.find((item) => item.key === rowKey);
}

function rawToolEntriesTokens(attr = fixture.attribution) {
    return attr.entries.filter((entry) => entry.kind === "tool").reduce((sum, entry) => sum + entry.tokens, 0);
}

function rawSkillEntriesTokens(attr = fixture.attribution) {
    return attr.entries.filter((entry) => entry.kind === "skill").reduce((sum, entry) => sum + entry.tokens, 0);
}

test("cacheHitBucket uses the documented colour thresholds", () => {
    assert.equal(cacheHitBucket(null), "none");
    assert.equal(cacheHitBucket(undefined), "none");
    assert.equal(cacheHitBucket(-0.01), "none");
    assert.equal(cacheHitBucket(0), "red");
    assert.equal(cacheHitBucket(0.499), "red");
    assert.equal(cacheHitBucket(0.5), "deep-orange");
    assert.equal(cacheHitBucket(0.599), "deep-orange");
    assert.equal(cacheHitBucket(0.6), "orange");
    assert.equal(cacheHitBucket(0.699), "orange");
    assert.equal(cacheHitBucket(0.7), "yellow");
    assert.equal(cacheHitBucket(0.799), "yellow");
    assert.equal(cacheHitBucket(0.8), "lime");
    assert.equal(cacheHitBucket(0.899), "lime");
    assert.equal(cacheHitBucket(0.9), "green");
    assert.equal(cacheHitBucket(1), "green");
});

test("real fixture: default window base uses the runtime total and reconciles every sum", () => {
    const model = buildModel(input());
    const rawTotal = fixture.attribution.totalTokens;
    const windowTotal = fixture.liveUsageInfo.currentTokens;
    const limit = fixture.contextInfo.limit;
    const buffer = fixture.attribution.bufferTokens;
    const factor = windowTotal / rawTotal;

    assert.equal(model.base.preferred, BASE_WINDOW);
    assert.equal(model.base.active, BASE_WINDOW);
    assert.equal(model.base.changed, false);
    assert.equal(model.base.fallback, null);
    assert.equal(model.active.available, true);
    assert.equal(model.active.source, "live-usage-info");
    assert.equal(model.active.total, windowTotal);
    assert.equal(model.active.limit, limit);
    assert.equal(model.active.buffer, buffer);
    assert.equal(model.active.occupancy, windowTotal / limit);
    close(model.active.factor, factor, 1e-12);
    assert.equal(model.active.rescaled, true);

    close(model.active.families.reduce((sum, item) => sum + item.tokens, 0), windowTotal, 1e-6);
    for (const item of model.active.families) {
        close(item.rows.reduce((sum, entry) => sum + entry.tokens, 0), item.tokens, 1e-6, `${item.key} rows`);
        close(item.share, item.tokens / windowTotal, 1e-12);
        assert.equal(item.estimated, true);
    }
    assert.deepEqual(
        model.active.families.map((item) => item.key),
        ["system", "tools", "messages"]
    );
    close(
        model.active.families.reduce((sum, item) => sum + item.share, 0),
        1,
        1e-12,
        "family shares"
    );

    close(model.active.freeSpace, limit - windowTotal - buffer, 1e-6);
    close(model.active.freeSpaceWithoutBuffer, limit - windowTotal, 1e-6);
    close(
        model.active.barSegments.reduce((sum, segment) => sum + segment.widthShare, 0),
        1,
        1e-12,
        "bar widths"
    );
    close(row(model, "system", "systemPrompt").rawTokens, fixture.attribution.categories.systemPrompt);
    close(row(model, "system", "customInstructions").rawTokens, fixture.attribution.categories.customInstructions);
    close(row(model, "tools", "toolCalls").rawTokens, Math.min(rawToolEntriesTokens(), fixture.attribution.categories.messages));
    close(row(model, "messages", "skills").rawTokens, rawSkillEntriesTokens());
    close(
        row(model, "messages", "conversation").rawTokens,
        fixture.attribution.categories.messages - rawToolEntriesTokens() - rawSkillEntriesTokens()
    );
    assert.ok(model.rawDebug.familyTotalsRaw.tools > 0);
    assert.equal(model.rawDebug.clamped.tool, false);
    assert.equal(model.rawDebug.clamped.skill, false);
});

test("real fixture: tools tree counts, deferred exclusion and totals", () => {
    const model = buildModel(input());
    const factor = model.active.factor;

    assert.equal(model.tools.counts.catalogTotal, 108);
    assert.equal(model.tools.counts.active, 64);
    assert.equal(model.tools.counts.activeMcp, 2);
    assert.equal(model.tools.counts.activeNonMcp, 62);
    assert.equal(model.tools.counts.deferred, 44);
    assert.equal(model.tools.counts.deferredMcp, 9);
    assert.equal(model.tools.counts.deferredNonMcp, 35);
    assert.equal(model.tools.deferred.length, 44);

    const toolsFamily = family(model, "tools");
    close(model.tools.totals.total, toolsFamily.tokens, 1e-6, "tools tree total vs tools family");
    close(model.tools.totals.definitions, (fixture.attribution.categories.systemTools + fixture.attribution.categories.mcpTools) * factor, 1e-6);
    close(model.tools.totals.calls, row(model, "tools", "toolCalls").tokens, 1e-6);

    const groups = model.tools.groups;
    close(groups.reduce((sum, group) => sum + group.total, 0), model.tools.totals.total, 1e-6, "groups sum");
    for (const group of groups) {
        close(group.tools.reduce((sum, tool) => sum + tool.total, 0), group.total, 1e-6, `${group.key} rows`);
        assert.ok(group.tools.length >= group.activeToolCount);
    }
    const mcpGroups = groups.filter((group) => group.mcp);
    close(mcpGroups.reduce((sum, group) => sum + group.defs, 0), fixture.attribution.categories.mcpTools * factor, 1e-6);
    const systemGroup = groups.find((group) => !group.mcp);
    assert.ok(systemGroup, "system group present");
    close(systemGroup.defs, fixture.attribution.categories.systemTools * factor, 1e-6);

    const activeMcpNames = groups
        .filter((group) => group.mcp)
        .flatMap((group) => group.tools.filter((tool) => tool.active).map((tool) => tool.name))
        .sort();
    assert.deepEqual(activeMcpNames, ["browser-use-manage_tab", "github-mcp-server-list_copilot_spaces"]);
    assert.deepEqual(
        mcpGroups.map((group) => group.key).sort(),
        ["mcp:browser-use", "mcp:github-mcp-server"]
    );
    for (const tool of groups.flatMap((group) => group.tools)) {
        close(tool.total, tool.defs + tool.calls, 1e-9);
        assert.ok(tool.total >= 0);
    }
    const activeNames = new Set(groups.flatMap((group) => group.tools.filter((tool) => tool.active).map((tool) => tool.name)));
    for (const deferred of model.tools.deferred) assert.equal(activeNames.has(deferred.name), false);
});

test("real fixture: skill row appears and messages composition stays additive", () => {
    const model = buildModel(input());
    const factor = model.active.factor;
    const createCanvas = model.skills.rows.find((item) => item.name === "create-canvas");
    assert.ok(createCanvas, "invoked skill row");
    assert.equal(createCanvas.invoked, true);
    assert.equal(createCanvas.source, "custom");
    assert.equal(createCanvas.enabled, true);
    assert.equal(createCanvas.invokedAtTurn, 40);
    assert.equal(createCanvas.inAttribution, true);
    close(createCanvas.tokens, 7248 * factor, 1e-6);

    assert.equal(model.skills.catalogTotal, 27);
    assert.equal(model.skills.enabled, 24);
    assert.equal(model.skills.disabled, 3);
    assert.equal(model.skills.invokedCount, 1);
    close(model.skills.attributedTokens, row(model, "messages", "skills").tokens, 1e-6);
    close(
        model.skills.rows.reduce((sum, item) => sum + item.tokens, 0),
        model.skills.attributedTokens,
        1e-6
    );

    const messages = family(model, "messages");
    close(
        messages.rows.reduce((sum, item) => sum + item.tokens, 0),
        messages.tokens,
        1e-6
    );
    close(row(model, "messages", "conversation").rawTokens, fixture.attribution.categories.messages - rawToolEntriesTokens() - rawSkillEntriesTokens());
});

test("real fixture: reconciliation keeps window, contextInfo and raw attribution distinct", () => {
    const model = buildModel(input());
    const r = model.reconciliation;
    assert.equal(r.windowTotal, fixture.liveUsageInfo.currentTokens);
    assert.equal(r.contextInfoTotal, fixture.contextInfo.totalTokens);
    assert.equal(r.attributionTotal, fixture.attribution.totalTokens);
    assert.equal(r.deltaWindowMinusAttribution, fixture.contextInfo.totalTokens - fixture.attribution.totalTokens);
    assert.equal(r.deltaConversationMinusMessages, fixture.contextInfo.conversationTokens - fixture.attribution.categories.messages);
    assert.equal(r.deltaSystemMinusSystemPrompt, 0);
    assert.equal(r.deltaToolDefinitionsMinusDefinitions, 0);
    assert.equal(r.messagesOnlyDifference, true);
    assert.ok(r.note.length > 20);
});

test("provider base uses live assistant.usage and scales every family/tool sum to inputTokens", () => {
    const model = buildModel(input({ preferenceBase: BASE_PROVIDER }));
    const live = fixture.liveAssistantUsage;
    const factor = live.inputTokens / fixture.attribution.totalTokens;
    assert.equal(model.base.active, BASE_PROVIDER);
    assert.equal(model.base.changed, false);
    assert.equal(model.active.source, "live-assistant-usage");
    assert.equal(model.active.total, live.inputTokens);
    assert.equal(model.active.estimated, true);
    close(model.active.factor, factor, 1e-12);
    close(model.active.families.reduce((sum, item) => sum + item.tokens, 0), live.inputTokens, 1e-6);
    close(model.tools.totals.total, family(model, "tools").tokens, 1e-6);
    close(model.tools.totals.definitions, (fixture.attribution.categories.systemTools + fixture.attribution.categories.mcpTools) * factor, 1e-6);
    close(model.skills.rows[0].tokens, 7248 * factor, 1e-6);

    const expectedHit = live.cacheReadTokens / live.inputTokens;
    assert.ok(model.usage.lastTurn, "lastTurn present");
    close(model.usage.lastTurn.hit, expectedHit, 1e-12);
    assert.equal(model.usage.lastTurn.hitBucket, "green");
    assert.equal(model.usage.lastTurn.uncachedInput, live.inputTokens - live.cacheReadTokens - live.cacheWriteTokens);
    assert.equal(model.active.limit, fixture.contextInfo.limit);
    close(model.active.occupancy, live.inputTokens / fixture.contextInfo.limit, 1e-12);
    assert.ok(model.active.barSegments.every((segment) => segment.widthShare >= 0));
    close(model.active.barSegments.reduce((sum, item) => sum + item.widthShare, 0), 1, 1e-12);
});

test("provider base falls back to usage.getMetrics lastCallInputTokens without a live event", () => {
    const model = buildModel(
        input({
            preferenceBase: BASE_PROVIDER,
            liveAssistantUsage: null
        })
    );
    assert.equal(model.base.active, BASE_PROVIDER);
    assert.equal(model.active.source, "usage-metrics-last-call");
    assert.equal(model.active.total, fixture.usageMetrics.lastCallInputTokens);
    assert.equal(model.usage.lastTurn, null);
    const factor = fixture.usageMetrics.lastCallInputTokens / fixture.attribution.totalTokens;
    close(model.active.factor, factor, 1e-12);
    close(model.active.families.reduce((sum, item) => sum + item.tokens, 0), fixture.usageMetrics.lastCallInputTokens, 1e-6);
    close(model.tools.totals.total, family(model, "tools").tokens, 1e-6);
});

test("provider base falls back to window and announces it when there is no provider measurement", () => {
    const model = buildModel(
        input({
            preferenceBase: BASE_PROVIDER,
            liveAssistantUsage: null,
            usageMetrics: { ...fixture.usageMetrics, lastCallInputTokens: 0, lastCallOutputTokens: 0 }
        })
    );
    assert.equal(model.base.preferred, BASE_PROVIDER);
    assert.equal(model.base.active, BASE_WINDOW);
    assert.equal(model.base.changed, true);
    assert.ok(model.base.fallback);
    assert.equal(model.base.fallback.from, BASE_PROVIDER);
    assert.equal(model.base.fallback.to, BASE_WINDOW);
    assert.match(model.base.fallback.reason, /Última llamada/);
    assert.equal(model.bases[BASE_PROVIDER].available, false);
    assert.equal(model.active.total, fixture.liveUsageInfo.currentTokens);
    assert.ok(model.notes.some((note) => note.includes("no tiene una medición disponible")));
});

test("window base uses metadata.contextInfo when usage_info has not arrived yet", () => {
    const model = buildModel(
        input({
            liveUsageInfo: null,
            liveAssistantUsage: null
        })
    );
    assert.equal(model.active.source, "metadata-contextInfo");
    assert.equal(model.active.total, fixture.contextInfo.totalTokens);
    assert.equal(model.bases[BASE_PROVIDER].source, "usage-metrics-last-call");
    close(model.active.families.reduce((sum, item) => sum + item.tokens, 0), fixture.contextInfo.totalTokens, 1e-6);
});

test("window base falls back to raw attribution when contextInfo is missing", () => {
    const model = buildModel(
        input({
            contextInfo: null,
            liveUsageInfo: null
        })
    );
    assert.equal(model.active.source, "attribution-fallback");
    assert.equal(model.active.total, fixture.attribution.totalTokens);
    close(model.active.families.reduce((sum, item) => sum + item.tokens, 0), fixture.attribution.totalTokens, 1e-6);
});

test("missing attribution synthesizes a contextInfo composition without crashing the tools tree", () => {
    const model = buildModel(
        input({
            attribution: null,
            liveUsageInfo: null,
            liveAssistantUsage: null
        })
    );
    assert.equal(model.rawDebug.compositionSource, "contextInfo-fallback");
    assert.equal(model.active.total, fixture.contextInfo.totalTokens);
    assert.ok(model.warnings.some((warning) => warning.includes("sintetizó la composición")));
    close(model.active.families.reduce((sum, item) => sum + item.tokens, 0), model.active.total, 1e-6);
    close(family(model, "system").tokens, fixture.contextInfo.systemTokens, 1e-6);
    close(family(model, "tools").tokens, fixture.contextInfo.toolDefinitionsTokens, 1e-6);
    close(family(model, "messages").tokens, fixture.contextInfo.conversationTokens, 1e-6);
    close(model.tools.totals.definitions, fixture.contextInfo.toolDefinitionsTokens, 1e-6);
    close(model.tools.totals.calls, 0, 1e-9);
    close(model.tools.groups.reduce((sum, group) => sum + group.total, 0), family(model, "tools").tokens, 1e-6);
    assert.equal(row(model, "tools", "toolCalls").rawTokens, 0);
    assert.equal(row(model, "messages", "skills").rawTokens, 0);
    assert.equal(model.usage.lastTurn, null);
    close(
        model.usage.cacheHit,
        fixture.usageMetrics.modelMetrics["deepseek/deepseek-v4.1-flash"].usage.cacheReadTokens /
            fixture.usageMetrics.modelMetrics["deepseek/deepseek-v4.1-flash"].usage.inputTokens,
        1e-12
    );
});

test("totally empty input returns an unavailable model with warnings and no NaN leaks", () => {
    const model = buildModel({
        attribution: null,
        contextInfo: null,
        usageMetrics: null,
        toolsCatalog: [],
        skillsCatalog: [],
        skillsInvoked: [],
        mcpServers: [],
        instructionSources: [],
        heaviestMessages: null,
        liveUsageInfo: null,
        liveAssistantUsage: null,
        currentModel: null,
        preferenceBase: BASE_WINDOW
    });
    assert.equal(model.bases[BASE_WINDOW].available, false);
    assert.equal(model.bases[BASE_PROVIDER].available, false);
    assert.equal(model.active.available, false);
    assert.equal(model.active.total, null);
    assert.equal(model.active.factor, null);
    assert.deepEqual(model.active.families, []);
    assert.deepEqual(model.active.barSegments, []);
    assert.equal(model.active.occupancy, null);
    assert.equal(model.active.freeSpace, null);
    assert.equal(model.usage.sessionAvailable, false);
    assert.equal(model.usage.cacheHit, null);
    assert.equal(model.usage.cacheHitBucket, "none");
    assert.equal(model.tools.counts.catalogTotal, 0);
    assert.equal(model.tools.totals.total, 0);
    assert.equal(model.skills.catalogTotal, 0);
    assert.equal(model.instructions.count, 0);
    assert.equal(model.compactions.count, 0);
    assert.ok(model.warnings.length > 0);
    assert.ok(model.notes.length > 0);
    for (const item of [...model.tools.groups, ...model.active.families]) {
        assert.ok(Number.isFinite(item.total === undefined ? item.tokens : item.total));
    }
});

test("tool/skill entry recut clamps to messages and conserves the total", () => {
    const synthetic = {
        attribution: {
            totalTokens: 1000,
            limit: 10000,
            promptTokenLimit: 10000,
            bufferTokens: 100,
            compactionThreshold: 8000,
            categories: {
                systemPrompt: 100,
                customInstructions: 0,
                systemTools: 100,
                mcpTools: 0,
                messages: 300,
                freeSpace: 0,
                buffer: 100
            },
            entries: [
                { kind: "tool", id: "tool:t1", label: "t1", tokens: 500 },
                { kind: "skill", id: "skill:s1", label: "s1", tokens: 100 }
            ],
            compactions: { count: 2 }
        },
        contextInfo: {
            totalTokens: 1000,
            systemTokens: 100,
            conversationTokens: 900,
            toolDefinitionsTokens: 100,
            mcpToolsTokens: 0,
            limit: 10000,
            bufferTokens: 100
        },
        usageMetrics: null,
        toolsCatalog: [],
        skillsCatalog: [],
        skillsInvoked: [],
        mcpServers: [],
        instructionSources: [],
        preferenceBase: BASE_WINDOW
    };
    const model = buildModel(synthetic);
    assert.equal(model.rawDebug.clamped.tool, true);
    assert.equal(model.rawDebug.clamped.skill, true);
    assert.ok(model.warnings.some((warning) => warning.includes("no coincide")));
    assert.ok(model.warnings.some((warning) => warning.includes("kind=tool")));
    assert.equal(model.rawDebug.familyTotalsRaw.system, 200);
    assert.equal(model.rawDebug.familyTotalsRaw.tools, 800);
    assert.equal(model.rawDebug.familyTotalsRaw.messages, 0);
    close(model.active.families.reduce((sum, item) => sum + item.tokens, 0), 1000, 1e-6);
    assert.equal(family(model, "messages").tokens, 0);
    assert.equal(row(model, "messages", "skills").rawTokens, 0);
    assert.equal(row(model, "tools", "toolCalls").rawTokens, 600);
    assert.equal(model.compactions.count, 2);
});

test("zero cache counters and missing reasoning remain null-safe", () => {
    const syntheticUsage = {
        modelMetrics: {
            "m/x": {
                requests: { count: 0, cost: 0 },
                usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
            }
        },
        lastCallInputTokens: 0,
        lastCallOutputTokens: 0,
        totalUserRequests: 0
    };
    const model = buildModel(
        input({
            usageMetrics: syntheticUsage,
            liveAssistantUsage: null,
            liveUsageInfo: null
        })
    );
    assert.equal(model.usage.cacheHit, null);
    assert.equal(model.usage.cacheHitBucket, "none");
    assert.equal(model.usage.lastTurn, null);
    assert.equal(model.usage.totals.reasoningTokens, 0);
    assert.equal(model.usage.cacheTokensExceedInput, false);
    assert.equal(model.usage.lastCall.inputTokens, 0);
    assert.equal(model.bases[BASE_PROVIDER].available, false);
});

test("cacheHit helper flags providers whose cache tokens exceed inputTokens", () => {
    const bad = {
        modelMetrics: {
            "m/x": {
                requests: { count: 1, cost: 0 },
                usage: { inputTokens: 100, outputTokens: 10, cacheReadTokens: 120, cacheWriteTokens: 0, reasoningTokens: 0 }
            }
        },
        lastCallInputTokens: 100,
        lastCallOutputTokens: 10
    };
    const model = buildModel(
        input({
            usageMetrics: bad,
            liveAssistantUsage: null,
            liveUsageInfo: null
        })
    );
    assert.equal(model.usage.cacheTokensExceedInput, true);
    assert.equal(model.usage.cacheHit, 1.2);
    assert.equal(model.usage.cacheHitBucket, "green");
});
