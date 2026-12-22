import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { buildModel, HEAVIEST_MESSAGES_LIMIT, BASE_PROVIDER, BASE_WINDOW } from "../model.mjs";
import { createHistoryAccumulator, ingestHistoryRecord, parseHistoryLine, summarizeHistoryState } from "../history.mjs";
import { translate } from "../i18n.mjs";

const fixture = JSON.parse(fs.readFileSync(new URL("../fixtures/phase0-real.json", import.meta.url), "utf8"));

function close(actual, expected, epsilon = 1e-6) {
    assert.ok(Math.abs(actual - expected) <= epsilon, `expected ${expected}, got ${actual}`);
}

function syntheticInput(overrides = {}) {
    const attribution = {
        totalTokens: 1000,
        limit: 10000,
        promptTokenLimit: 10000,
        bufferTokens: 100,
        compactionThreshold: 8000,
        compactions: { count: 0 },
        categories: {
            systemPrompt: 100,
            customInstructions: 20,
            systemTools: 150,
            mcpTools: 50,
            messages: 680,
            freeSpace: 9000,
            buffer: 100
        },
        entries: [
            { kind: "system", id: "systemPrompt", label: "System prompt", tokens: 100 },
            { kind: "system", id: "toolDefinitions", label: "Tool definitions", tokens: 200 },
            { kind: "toolDefinition", id: "toolDefinition:view", label: "view", tokens: 100, parentId: "toolDefinitions" },
            { kind: "toolDefinition", id: "toolDefinition:powershell", label: "powershell", tokens: 50, parentId: "toolDefinitions" },
            { kind: "toolDefinition", id: "toolDefinition:server-a-tool1", label: "server-a-tool1", tokens: 30, parentId: "toolDefinitions" },
            { kind: "toolDefinition", id: "toolDefinition:server-b-tool1", label: "server-b-tool1", tokens: 20, parentId: "toolDefinitions" },
            { kind: "tool", id: "tool:view", label: "view", tokens: 300 },
            { kind: "tool", id: "tool:powershell", label: "powershell", tokens: 100 },
            { kind: "mcpServer", id: "mcpServer:server-a", label: "server-a", tokens: 80 },
            { kind: "mcpServer", id: "mcpServer:server-b", label: "server-b", tokens: 20 },
            { kind: "skill", id: "skill:skill-one", label: "skill-one", tokens: 30 },
            { kind: "subagent", id: "subagent:explore", label: "explore", tokens: 50 }
        ]
    };
    const contextInfo = {
        totalTokens: 1000,
        systemTokens: 100,
        conversationTokens: 680,
        toolDefinitionsTokens: 200,
        mcpToolsTokens: 50,
        limit: 10000,
        promptTokenLimit: 10000,
        bufferTokens: 100
    };
    const toolsCatalog = [
        { name: "view", deferLoading: false, paramCount: 1, descriptionLength: 100, inputSchemaKeys: ["type"] },
        { name: "powershell", deferLoading: false, paramCount: 2, descriptionLength: 80, inputSchemaKeys: ["type"] },
        {
            name: "server-a-tool1",
            deferLoading: false,
            mcpServerName: "server-a",
            mcpToolName: "tool1",
            mcpServerDisplayName: "server-a",
            paramCount: 3,
            descriptionLength: 60,
            inputSchemaKeys: ["type"]
        },
        {
            name: "server-b-tool1",
            deferLoading: false,
            mcpServerName: "server-b",
            mcpToolName: "tool1",
            mcpServerDisplayName: "server-b",
            paramCount: 0,
            descriptionLength: 20,
            inputSchemaKeys: ["type"]
        },
        { name: "deferred-tool", deferLoading: true, paramCount: 1, descriptionLength: 30, inputSchemaKeys: ["type"] }
    ];
    return {
        attribution,
        contextInfo,
        liveUsageInfo: null,
        liveAssistantUsage: null,
        usageMetrics: null,
        toolsCatalog,
        skillsCatalog: [{ name: "skill-one", source: "builtin", enabled: true, description: "Skill one" }],
        skillsInvoked: [{ name: "skill-one", invokedAtTurn: 2, contentLength: 123 }],
        mcpServers: [
            { name: "server-a", status: "connected", instructionsLength: 100 },
            { name: "server-b", status: "connected", instructionsLength: 50 }
        ],
        instructionSources: [],
        heaviestMessages: null,
        preferenceBase: BASE_WINDOW,
        capturedAt: "2026-01-01T00:00:00.000Z",
        trigger: "test",
        collectMs: 5,
        evidenceDir: "test-evidence",
        sessionId: "test-session",
        ...overrides
    };
}

function family(model, key) {
    return model.active.families.find((item) => item.key === key);
}

function row(model, familyKey, rowKey) {
    return family(model, familyKey).rows.find((item) => item.key === rowKey);
}

test("mcpServer entries become their own messages row and no longer hide inside conversation", () => {
    const model = buildModel(syntheticInput());
    assert.equal(model.phase, "3.0");
    assert.equal(model.schemaVersion, 6);
    assert.deepEqual(family(model, "messages").rows.map((item) => item.key), ["conversation", "mcpServer", "skills"]);

    // messages raw 680 = tools 400 + skills 30 + mcpServer 100 + conversation 150 (unknown subagent stays in conversation).
    assert.equal(row(model, "messages", "conversation").rawTokens, 150);
    assert.equal(row(model, "messages", "mcpServer").rawTokens, 100);
    assert.equal(row(model, "messages", "skills").rawTokens, 30);
    assert.equal(model.rawDebug.mcpServerEntriesRaw, 100);
    assert.equal(model.rawDebug.mcpServersRawTotal, 100);
    assert.equal(model.rawDebug.conversationRaw, 150);
    assert.equal(model.rawDebug.familyTotalsRaw.messages, 280);
    assert.equal(family(model, "messages").tokens, 280);
    assert.equal(row(model, "messages", "mcpServer").label, "Servidores MCP");
    assert.equal(model.rawDebug.mcpServerEntries.map((entry) => entry.key).join(","), "server-a,server-b");
    assert.equal(model.active.families.reduce((sum, item) => sum + item.tokens, 0), 1000);
    close(model.active.families.reduce((sum, item) => sum + item.rawTokens, 0), 1000, 1e-6);
});

test("mcpServer entries are clamped when they do not fit in the remaining messages bucket", () => {
    const source = syntheticInput();
    source.attribution.totalTokens = 820;
    source.attribution.categories.messages = 500;
    source.contextInfo.totalTokens = 820;
    source.contextInfo.conversationTokens = 500;
    source.attribution.entries = [
        { kind: "skill", id: "skill:s", label: "s", tokens: 400 },
        { kind: "mcpServer", id: "mcpServer:a", label: "a", tokens: 400 }
    ];
    const model = buildModel(source);
    // messages 500 -> tools 0 -> skills clamped to 400 -> afterSkills 100 -> mcpServer clamped to 100 -> conversation 0.
    assert.equal(row(model, "tools", "toolCalls").rawTokens, 0);
    assert.equal(row(model, "messages", "skills").rawTokens, 400);
    assert.equal(row(model, "messages", "mcpServer").rawTokens, 100);
    assert.equal(row(model, "messages", "conversation").rawTokens, 0);
    assert.equal(model.rawDebug.clamped.mcpServer, true);
    assert.ok(model.warnings.some((warning) => warning.includes("kind=mcpServer")));
    close(model.active.families.reduce((sum, item) => sum + item.tokens, 0), 820, 1e-6);
});

test("detailBarSegments splits the window bar by breakdown rows plus buffer and free space", () => {
    const model = buildModel(syntheticInput());
    const active = model.active;
    // Family-level bar stays general (top strip); detail bar has row-level segments.
    assert.deepEqual(active.barSegments.map((segment) => segment.key), ["system", "tools", "messages", "buffer", "freeSpace"]);
    const detailKeys = active.detailBarSegments.map((segment) => segment.key);
    assert.deepEqual(detailKeys, ["systemPrompt", "customInstructions", "systemTools", "mcpTools", "toolCalls", "conversation", "mcpServer", "skills", "buffer", "freeSpace"]);
    const rowSegments = active.detailBarSegments.filter((segment) => segment.kind === "row");
    assert.equal(rowSegments.reduce((sum, segment) => sum + segment.tokens, 0), 1000);
    assert.equal(rowSegments.every((segment) => segment.kind === "row" && segment.family), true);
    assert.equal(active.detailBarSegments.find((segment) => segment.key === "mcpServer").tokens, 100);
    assert.equal(active.detailBarSegments.find((segment) => segment.key === "mcpServer").dot, "mcpServer");
    // Full window denominator: rows 1000 + buffer 100 + free 8900 = limit 10000.
    close(active.detailBarSegments.reduce((sum, segment) => sum + segment.widthShare, 0), 1, 1e-12);
    assert.equal(active.detailBarSegments.find((segment) => segment.key === "freeSpace").tokens, 8900);
});

test("detailBarSegments skips zero rows and scales with the provider base", () => {
    const source = syntheticInput();
    source.attribution.categories.customInstructions = 0;
    source.attribution.categories.mcpTools = 0;
    source.attribution.categories.systemTools = 170;
    source.attribution.categories.messages = 710;
    source.contextInfo.toolDefinitionsTokens = 170;
    source.contextInfo.mcpToolsTokens = 0;
    source.attribution.entries = source.attribution.entries.filter((entry) => entry.kind !== "skill");
    source.liveAssistantUsage = {
        at: "2026-01-01T00:00:01.000Z",
        inputTokens: 700,
        outputTokens: 10,
        cacheReadTokens: 500,
        cacheWriteTokens: 0,
        reasoningTokens: 0
    };
    source.preferenceBase = BASE_PROVIDER;
    const model = buildModel(source);
    const keys = model.active.detailBarSegments.filter((segment) => segment.kind === "row").map((segment) => segment.key);
    assert.equal(keys.includes("customInstructions"), false);
    assert.equal(keys.includes("skills"), false); // skills row 0 in this variant? source still has skill 30 -> check below
    assert.ok(model.active.detailBarSegments.filter((segment) => segment.kind === "row").every((segment) => segment.tokens > 0));
    assert.equal(model.active.key, "provider");
    assert.equal(model.active.total, 700);
    close(model.active.detailBarSegments.filter((segment) => segment.kind === "row").reduce((sum, segment) => sum + segment.tokens, 0), 700, 1e-6);
    assert.equal(model.active.detailBarSegments.some((segment) => ["system", "tools", "messages"].includes(segment.key)), false);
});

test("tools.breakdown aggregates by server/group, top tools and MCP server context", () => {
    const model = buildModel(syntheticInput());
    const breakdown = model.tools.breakdown;
    assert.equal(breakdown.topLimit, 8);
    assert.deepEqual(breakdown.groups.map((group) => group.key), ["mcp:server-a", "mcp:server-b", "system"]);
    const serverA = breakdown.groups.find((group) => group.key === "mcp:server-a");
    assert.equal(serverA.label, "server-a");
    assert.equal(serverA.mcp, true);
    assert.equal(serverA.defs, 30);
    assert.equal(serverA.calls, 0);
    assert.equal(serverA.mcpServerTokens, 80);
    close(serverA.shareOfTools, 30 / 600, 1e-12);
    const systemGroup = breakdown.groups.find((group) => group.key === "system");
    assert.equal(systemGroup.label, "Sistema / plugins");
    assert.equal(systemGroup.defs, 150);
    assert.equal(systemGroup.calls, 400);
    assert.equal(systemGroup.total, 550);
    close(systemGroup.shareOfTools, 550 / 600, 1e-12);

    assert.deepEqual(breakdown.topTools.map((tool) => tool.name), ["view", "powershell", "server-a-tool1", "server-b-tool1"]);
    assert.equal(breakdown.topTools[0].total, 400);
    assert.equal(breakdown.topTools[0].calls, 300);
    assert.equal(breakdown.topTools[0].defs, 100);
    assert.equal(breakdown.topTools[1].serverLabel, "Sistema / plugins");
    assert.equal(breakdown.topTools[2].mcp, true);
    close(breakdown.topTools[0].shareOfTools, 400 / 600, 1e-12);
    assert.equal(breakdown.rest.count, 0);
    assert.equal(breakdown.rest.total, 0);

    assert.deepEqual(breakdown.mcpServers.map((server) => [server.key, server.tokens]), [["server-a", 80], ["server-b", 20]]);
    assert.equal(breakdown.mcpServerTotal, 100);
    close(breakdown.mcpServerShare, 0.1, 1e-12);
    close(breakdown.mcpServers[0].share, 0.08, 1e-12);
});

test("tools.breakdown puts the remaining tools in rest after the top 8", () => {
    const source = syntheticInput();
    const entries = source.attribution.entries;
    const catalog = source.toolsCatalog;
    for (let index = 0; index < 6; index += 1) {
        const name = `extra-${index}`;
        entries.push({ kind: "toolDefinition", id: `toolDefinition:${name}`, label: name, tokens: 2, parentId: "toolDefinitions" });
        entries.push({ kind: "tool", id: `tool:${name}`, label: name, tokens: 5 });
        catalog.push({ name, deferLoading: false, paramCount: 0, descriptionLength: 10, inputSchemaKeys: ["type"] });
    }
    const model = buildModel(source);
    const breakdown = model.tools.breakdown;
    assert.equal(breakdown.topTools.length, 8);
    const topNames = breakdown.topTools.map((tool) => tool.name);
    assert.ok(topNames.includes("view"));
    assert.ok(topNames.includes("powershell"));
    assert.ok(topNames.includes("server-a-tool1"));
    // 4 original positive tools + 6 extras = 10 positive tools; top 8 leaves 2 in rest.
    assert.equal(breakdown.rest.count, 2);
    assert.ok(breakdown.rest.total > 0);
    close(breakdown.topTools.reduce((sum, tool) => sum + tool.total, 0) + breakdown.rest.total, model.tools.totals.total, 1e-9);
});

test("heaviest messages keep up to 24 entries and aggregate tokens by role", () => {
    const totalTokens = 5000;
    const rawMessages = Array.from({ length: 30 }, (_, index) => ({
        id: `m-${index}`,
        label: `msg ${index}`,
        role: index % 3 === 0 ? "user" : index % 3 === 1 ? "assistant" : "tool",
        tokens: index < 24 ? 100 - index : 5
    }));
    const model = buildModel(syntheticInput({ heaviestMessages: { totalTokens, messages: rawMessages } }));
    const heaviest = model.heaviestMessages;
    assert.equal(HEAVIEST_MESSAGES_LIMIT, 24);
    assert.equal(heaviest.count, 24);
    assert.equal(heaviest.messages.length, 24);
    assert.equal(heaviest.messages.at(-1).id, "m-23");
    const expectedTop = Array.from({ length: 24 }, (_, index) => 100 - index).reduce((sum, value) => sum + value, 0);
    assert.equal(heaviest.topTokens, expectedTop);
    assert.equal(heaviest.totalTokens, totalTokens);
    close(heaviest.messages.reduce((sum, message) => sum + message.share, 0), expectedTop / totalTokens, 1e-12);
    assert.deepEqual(heaviest.byRole.map((role) => role.role), ["user", "assistant", "tool"]);
    assert.equal(heaviest.byRole.reduce((sum, role) => sum + role.count, 0), 24);
    assert.equal(heaviest.byRole.reduce((sum, role) => sum + role.tokens, 0), expectedTop);
    close(heaviest.byRole.reduce((sum, role) => sum + role.shareOfTop, 0), 1, 1e-12);
    const userRole = heaviest.byRole.find((role) => role.role === "user");
    assert.equal(userRole.count, 8);
    assert.equal(userRole.tokens, [100, 97, 94, 91, 88, 85, 82, 79].reduce((sum, value) => sum + value, 0));
    assert.equal(userRole.shareOfTotal, userRole.tokens / totalTokens);
});

test("history series and last record keep toolTokenCount, availableToolCount and maxPromptTokens", () => {
    const acc = createHistoryAccumulator();
    const events = [
        {
            type: "session.usage_record",
            timestamp: "2026-01-01T00:00:01.000Z",
            data: {
                usage: {
                    model: "test/model",
                    modelDisplayName: "Test Model",
                    initiator: "agent",
                    interactionType: "conversation-agent",
                    finishReason: "tool_calls",
                    inputTokens: 1000,
                    cacheReadTokens: 800,
                    cacheWriteTokens: 0,
                    outputTokens: 50,
                    reasoningTokens: 10,
                    duration: 1200,
                    timeToFirstTokenMs: 120,
                    maxPromptTokens: 1000000,
                    availableToolCount: 64,
                    toolTokenCount: 27940
                }
            }
        },
        {
            type: "session.usage_record",
            timestamp: "2026-01-01T00:00:02.000Z",
            data: {
                usage: {
                    model: "test/model",
                    modelDisplayName: "Test Model",
                    initiator: "agent",
                    interactionType: "conversation-agent",
                    finishReason: "stop",
                    inputTokens: 500,
                    cacheReadTokens: 400,
                    cacheWriteTokens: 0,
                    outputTokens: 20,
                    reasoningTokens: 0,
                    duration: 900,
                    timeToFirstTokenMs: 80,
                    maxPromptTokens: 1000000,
                    availableToolCount: 70,
                    toolTokenCount: 29332
                }
            }
        }
    ];
    for (const event of events) {
        const parsed = parseHistoryLine(JSON.stringify(event));
        assert.ok(parsed.record);
        ingestHistoryRecord(acc, parsed.record);
    }
    const history = summarizeHistoryState(acc);
    const model = buildModel({ ...fixture, preferenceBase: BASE_WINDOW, history });
    const series = model.history.usage.series;
    assert.equal(series.length, 2);
    assert.equal(series[0].toolTokenCount, 27940);
    assert.equal(series[0].availableToolCount, 64);
    assert.equal(series[0].maxPromptTokens, 1000000);
    assert.equal(series[1].toolTokenCount, 29332);
    assert.equal(series[1].availableToolCount, 70);
    assert.equal(model.history.usage.last.toolTokenCount, 29332);
    assert.equal(model.history.usage.last.availableToolCount, 70);
    assert.equal(model.history.usage.last.maxPromptTokens, 1000000);
});

test("new breakdown copy is translated to English without touching session data", () => {
    assert.equal(translate("en", "Servidores MCP"), "MCP servers");
    assert.equal(translate("en", "Top herramientas por coste"), "Top tools by cost");
    assert.equal(translate("en", "Por servidor / grupo"), "By server / group");
    assert.equal(translate("en", "Contexto de servidores MCP (kind=mcpServer)"), "MCP server context (kind=mcpServer)");
    assert.equal(translate("en", "Resto (3 herramientas)"), "Rest (3 tools)");
    assert.equal(translate("en", "Desglose por rol de los 24 mensajes más pesados"), "Role breakdown of the 24 heaviest messages");
    assert.equal(translate("en", "Asistente: 5 mensajes"), "Assistant: 5 messages");
    assert.equal(translate("en", "33.695 tok · 45,0% del top"), "33.695 tok · 45,0% of top");
    assert.equal(translate("en", "Herramientas · última llamada"), "Tools · last call");
    assert.equal(translate("en", "69 herramientas disponibles"), "69 tools available");
    assert.equal(translate("en", "29.332 tok · 69 herramientas disponibles"), "29.332 tok · 69 tools available");
    assert.equal(translate("en", "toolTokenCount por llamada"), "toolTokenCount per call");
    assert.equal(translate("en", "Serie de 300 llamadas; toolTokenCount máximo 29.400 tokens"), "Series of 300 calls; max toolTokenCount 29.400 tokens");
    assert.equal(translate("en", "6.079 tok de servidor MCP · defs 80 · llamadas 20 · total 100"), "6.079 tok MCP server · defs 80 · calls 20 · total 100");

    const model = buildModel(syntheticInput({ lang: "en" }));
    assert.equal(model.lang, "en");
    assert.equal(row(model, "messages", "mcpServer").label, "MCP servers");
    assert.equal(row(model, "messages", "mcpServer").note.startsWith("Instructions and context of MCP servers"), true);
    assert.equal(model.active.detailBarSegments.find((segment) => segment.key === "mcpServer").label, "MCP servers");
    assert.equal(model.tools.breakdown.groups.find((group) => group.key === "system").label, "System / plugins");
    assert.equal(model.tools.breakdown.mcpServers[0].label, "server-a");
    assert.equal(model.active.detailBarSegments.find((segment) => segment.key === "buffer").label, "Output reserve / buffer");
});
