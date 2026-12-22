import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { buildModel, BASE_WINDOW } from "../model.mjs";
import { DEFAULT_LANG, SUPPORTED_LANGS, localizeView, normalizeLang, translate } from "../i18n.mjs";
import { createHistoryAccumulator, ingestHistoryRecord, parseHistoryLine, summarizeHistoryState } from "../history.mjs";

const fixture = JSON.parse(fs.readFileSync(new URL("../fixtures/phase0-real.json", import.meta.url), "utf8"));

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

function historyWithInstructionUpdate() {
    const acc = createHistoryAccumulator();
    const lines = [
        JSON.stringify({
            type: "session.usage_record",
            timestamp: "2026-01-01T00:00:01.000Z",
            data: {
                usage: {
                    model: "test/model",
                    inputTokens: 1000,
                    cacheReadTokens: 900,
                    cacheWriteTokens: 0,
                    outputTokens: 50,
                    reasoningTokens: 10,
                    initiator: "agent",
                    interactionType: "conversation-agent",
                    finishReason: "stop",
                    duration: 100
                }
            }
        }),
        JSON.stringify({
            type: "instruction.update",
            timestamp: "2026-01-01T00:00:05.000Z",
            data: { name: "deferred-tools", authority: "runtime", lifetime: "persistent", content: "SECRET_CONTENT" }
        })
    ];
    for (const line of lines) {
        const parsed = parseHistoryLine(line);
        if (parsed.record) ingestHistoryRecord(acc, parsed.record);
    }
    return summarizeHistoryState(acc);
}

test("normalizeLang defaults to Spanish and accepts only es/en", () => {
    assert.equal(DEFAULT_LANG, "es");
    assert.deepEqual([...SUPPORTED_LANGS], ["es", "en"]);
    assert.equal(normalizeLang("en"), "en");
    assert.equal(normalizeLang("es"), "es");
    assert.equal(normalizeLang("fr"), "es");
    assert.equal(normalizeLang(undefined), "es");
    assert.equal(normalizeLang(undefined), "es");
});

test("translate leaves Spanish untouched and translates exact labels and dynamic templates", () => {
    assert.equal(translate("es", "Ventana actual"), "Ventana actual");
    assert.equal(translate("en", "Ventana actual"), "Current window");
    assert.equal(translate("en", "Ventana"), "Window");
    assert.equal(translate("en", "Herramientas"), "Tools");
    assert.equal(translate("en", "Base: Ventana actual"), "Basis: Current window");
    assert.equal(translate("en", "Caché de sesión: cacheReadTokens / inputTokens (93,793,024 / 95,463,203)"), "Session cache: cacheReadTokens / inputTokens (93,793,024 / 95,463,203)");
    assert.equal(translate("en", "Current window"), "Current window");
    assert.equal(translate("en", "events.jsonl"), "events.jsonl");
    assert.equal(translate("en", "events.jsonl registro 4 actualizaciones"), "events.jsonl registro 4 actualizaciones");
    assert.equal(translate("en", "algún texto desconocido"), "algún texto desconocido");
    assert.equal(translate("en", ""), "");
    assert.equal(translate("en", null), null);
});

test("translate handles renderer tooltips with numbers, plural forms and interpolated fragments", () => {
    assert.equal(
        translate("en", "Sistema (familia): 15.395 tok · 5,0% de la capacidad mostrada"),
        "System (family): 15.395 tok · 5,0% of the displayed capacity"
    );
    assert.equal(translate("en", "Espacio libre (libre): 642.963 tok · 64,3% de la capacidad mostrada"), "Free space (free): 642.963 tok · 64,3% of the displayed capacity");
    assert.equal(translate("en", "Sistema: ≈ 15.395 tok (5,0% del total usado)"), "System: ≈ 15.395 tok (5,0% of the used total)");
    assert.equal(
        translate("en", "Las entradas kind=tool (12) superan categories.messages (10); se recortan para no restar más de lo que hay."),
        "kind=tool entries (12) exceed categories.messages (10); they are clamped so as not to subtract more than available."
    );
    assert.equal(
        translate("en", "Árbol por servidor y herramienta (3 grupos)"),
        "Tree by server and tool (3 groups)"
    );
    assert.equal(translate("en", "Herramientas diferidas (4) · fuera de la ventana"), "Deferred tools (4) · outside the window");
    assert.equal(translate("en", "Detalle desactivado con el histórico local. El contador de atribución marca 1 compactación(es)."), "Detail disabled with local history. The attribution counter shows 1 compaction(s).");
    assert.equal(translate("en", "No se pudo leer el estado: HTTP 500"), "Could not read state: HTTP 500");
    assert.equal(translate("en", "Base activa: Última llamada. Cambiar a Ventana actual"), "Active basis: Last call. Switch to Current window");
    assert.equal(translate("en", "en curso"), "in progress");
    assert.equal(translate("en", "fallida"), "failed");
    assert.equal(translate("en", "con error"), "with error");
    assert.equal(translate("en", "Exportado (648.123 B)"), "Exported (648.123 B)");
    assert.equal(translate("en", "Si el texto no está en el diccionario se deja igual."), "Si el texto no está en el diccionario se deja igual.");
});

test("buildModel in English localizes copy and notes while keeping session data intact", () => {
    const history = historyWithInstructionUpdate();
    const spanish = buildModel(modelInput({ history }));
    const english = buildModel(modelInput({ history, lang: "en" }));

    assert.equal(spanish.lang, "es");
    assert.equal(english.lang, "en");
    assert.equal(english.phase, "3.0");
    assert.equal(english.schemaVersion, 6);

    assert.equal(spanish.active.label, "Ventana actual");
    assert.equal(english.active.label, "Current window");
    assert.equal(english.bases.provider.label, "Last call");
    assert.equal(english.bases.window.short, "Window");
    assert.deepEqual(english.active.families.map((family) => family.label), ["System", "Tools", "Messages"]);
    assert.equal(english.active.families[0].note, "System prompt and custom instructions. Fixed cost re-sent on every request.");
    assert.equal(english.active.rows ?? english.active.families[0].rows[0].label, "System prompt");
    assert.equal(english.active.barSegments.find((segment) => segment.key === "buffer").label, "Output reserve / buffer");
    assert.equal(english.active.sourceLabel, "session.usage_info · live");
    assert.ok(english.active.description.startsWith("Total measured by the runtime"));
    assert.equal(english.reconciliation.note.startsWith("Informative comparison:"), true);
    assert.ok(english.notes[0].startsWith("Current window basis:"));
    assert.ok(english.notes.some((note) => note.includes("records 1 runtime instruction updates")));
    assert.equal(english.compactions.note.startsWith("No compaction events"), true);

    // Session identifiers and data labels must not be altered.
    assert.equal(english.sessionId, spanish.sessionId);
    assert.equal(english.modelId, spanish.modelId);
    assert.equal(english.evidenceDir, spanish.evidenceDir);
    assert.deepEqual(
        english.tools.groups.map((group) => group.tools.map((tool) => tool.name)),
        spanish.tools.groups.map((group) => group.tools.map((tool) => tool.name))
    );
    assert.deepEqual(
        english.skills.rows.map((row) => row.name),
        spanish.skills.rows.map((row) => row.name)
    );
    assert.equal(english.mcp.count, spanish.mcp.count);
    assert.equal(english.usage.cacheDenominatorNote, "inputTokens includes cacheReadTokens and cacheWriteTokens; hit = cacheReadTokens / inputTokens");

    // No Spanish UI copy remains in notes or warnings for the fixture.
    assert.equal(english.warnings.some((warning) => /[áéíóúñü¿¡]/i.test(warning)), false);
    assert.equal(english.notes.some((note) => /[áéíóúñü¿¡]/i.test(note)), false);

    // Building a Spanish model again must not be affected by the English pass.
    const spanishAgain = buildModel(modelInput({ history }));
    assert.equal(spanishAgain.active.label, "Ventana actual");
    assert.equal(spanishAgain.notes[0].startsWith("Base Ventana actual:"), true);
});

test("buildModel in English formats the runtime instruction note with English number grouping", () => {
    const history = historyWithInstructionUpdate();
    const english = buildModel(modelInput({ history, lang: "en" }));
    const note = english.notes.find((text) => text.includes("runtime instruction updates"));
    assert.ok(note.includes("(14 chars total)"));
    assert.ok(!note.includes("SECRET"));
});

test("buildModel fallback reason and warnings are translated in English", () => {
    const english = buildModel(
        modelInput({
            attribution: null,
            contextInfo: null,
            liveAssistantUsage: null,
            usageMetrics: { ...fixture.usageMetrics, lastCallInputTokens: null, lastCallOutputTokens: null },
            lang: "en"
        })
    );
    assert.equal(english.base.active, "window");
    assert.ok(english.warnings.includes("No usable getContextAttribution or metadata.contextInfo: there is no context measurement yet."));

    const fallback = buildModel(
        modelInput({
            preferenceBase: "provider",
            liveAssistantUsage: null,
            history: null,
            usageMetrics: { ...fixture.usageMetrics, lastCallInputTokens: null, lastCallOutputTokens: null },
            lang: "en"
        })
    );
    assert.equal(fallback.base.active, "window");
    assert.ok(fallback.base.fallback);
    assert.ok(fallback.base.fallback.reason.includes("Last call has no measurement available"));
    assert.ok(fallback.base.fallback.reason.includes("Current window is shown"));
    assert.ok(fallback.base.fallback.reason.endsWith("The saved preference is unchanged."));
    assert.ok(fallback.notes.some((note) => note.includes("Last call has no measurement available")));

    const clamped = buildModel(
        modelInput({
            attribution: {
                ...fixture.attribution,
                totalTokens: fixture.attribution.totalTokens + 100,
                categories: { ...fixture.attribution.categories, messages: 5 }
            },
            lang: "en"
        })
    );
    assert.ok(clamped.warnings.some((warning) => /categories\.messages/.test(warning) && warning.startsWith("kind=tool entries")));
});

test("localizeView is a no-op in Spanish and does not mutate identifiers in English", () => {
    const data = {
        active: { label: "Ventana actual", description: "Espacio libre" },
        sessionId: "s-1",
        modelId: "deepseek/model",
        tools: [{ name: "Ventana actual", label: "Sistema / plugins" }],
        notes: ["sin fuente"]
    };
    const same = localizeView(data, "es");
    assert.equal(same.active.label, "Ventana actual");
    localizeView(data, "en");
    assert.equal(data.active.label, "Current window");
    assert.equal(data.active.description, "Free space");
    assert.equal(data.sessionId, "s-1");
    assert.equal(data.modelId, "deepseek/model");
    assert.equal(data.tools[0].name, "Ventana actual");
    assert.equal(data.tools[0].label, "System / plugins");
    assert.equal(data.notes[0], "no source");
});
