import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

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
    sseCapacityExceeded,
    MAX_REQUEST_BODY_BYTES,
    MAX_SSE_CLIENTS
} from "../http-guard.mjs";
import { eventFacts, safeSessionId, sanitize, scrubUrlTokens, shape } from "../sanitize.mjs";
import {
    createHistoryAccumulator,
    ingestHistoryText,
    MAX_HISTORY_LINE_CHARS
} from "../history.mjs";

const read = (relative) => fs.readFileSync(new URL(relative, import.meta.url), "utf8");
const manifest = JSON.parse(read("../extension.json"));
const copilotManifest = JSON.parse(read("../copilot-extension.json"));
const extensionSource = read("../extension.mjs");
const rendererSource = read("../renderer.js");

test("manifest declares exactly the expected command, canvas and actions with allowed fields", () => {
    assert.equal(manifest.version, 1);
    assert.equal(manifest.initialization, "module");
    assert.deepEqual(Object.keys(manifest).sort(), ["canvases", "commands", "initialization", "version"]);
    assert.equal(manifest.commands.length, 1);
    assert.deepEqual(Object.keys(manifest.commands[0]).sort(), ["description", "name"]);
    assert.equal(manifest.commands[0].name, "context-detail");
    assert.ok(manifest.commands[0].description.length > 0);

    assert.equal(manifest.canvases.length, 1);
    const canvas = manifest.canvases[0];
    assert.deepEqual(Object.keys(canvas).sort(), ["actions", "description", "displayName", "id"]);
    assert.equal(canvas.id, "context-detail");
    assert.equal(canvas.displayName, "Context detail");
    assert.ok(canvas.description.length > 0);

    const expectedActions = ["refresh", "snapshot", "export", "command_check", "set_base", "set_history", "set_lang"];
    assert.deepEqual(canvas.actions.map((action) => action.name), expectedActions);
    for (const action of canvas.actions) {
        assert.ok(!action.name.startsWith("canvas."), `reserved action name: ${action.name}`);
        assert.ok(Object.keys(action).every((key) => ["name", "description", "inputSchema"].includes(key)));
        assert.ok(typeof action.description === "string" && action.description.length > 0);
        assert.ok(extensionSource.includes(`async ${action.name}(ctx)`), `missing handler for ${action.name}`);
    }
    const byName = Object.fromEntries(canvas.actions.map((action) => [action.name, action]));
    assert.deepEqual(byName.set_base.inputSchema.properties.base.enum, ["window", "provider"]);
    assert.deepEqual(byName.set_base.inputSchema.required, ["base"]);
    assert.equal(byName.set_history.inputSchema.properties.enabled.type, "boolean");
    assert.equal(byName.set_history.inputSchema.required[0], "enabled");
    assert.deepEqual(byName.set_lang.inputSchema.properties.lang.enum, ["es", "en"]);

    assert.deepEqual(copilotManifest, { name: "context-detail", version: 1 });

    // stdout is reserved for JSON-RPC: no console.log or unsafe DOM sinks in shipped code.
    for (const file of ["extension.mjs", "collector.mjs", "history.mjs", "model.mjs", "i18n.mjs", "sanitize.mjs", "http-guard.mjs", "renderer.js"]) {
        const source = read(`../${file}`);
        assert.equal(/console\.log\s*\(/.test(source), false, `console.log found in ${file}`);
        assert.equal(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\s*\(|new Function\s*\(/.test(source), false, `unsafe sink found in ${file}`);
    }
    assert.ok(rendererSource.includes("textContent"));
});

test("http guard routes accept only known paths and methods", () => {
    assert.deepEqual(allowedMethods("/"), ["GET"]);
    assert.deepEqual(allowedMethods("/state"), ["GET"]);
    assert.deepEqual(allowedMethods("/events"), ["GET"]);
    assert.deepEqual(allowedMethods("/app.css"), ["GET"]);
    assert.deepEqual(allowedMethods("/app.js"), ["GET"]);
    assert.deepEqual(allowedMethods("/i18n.js"), ["GET"]);
    for (const pathname of ["/refresh", "/export", "/prefer-base", "/prefer-history", "/prefer-lang"]) {
        assert.deepEqual(allowedMethods(pathname), ["POST"]);
    }
    assert.equal(allowedMethods("/unknown"), null);
    assert.equal(allowedMethods("/__proto__"), null);
    assert.equal(allowedMethods("toString"), null);
    assert.equal(allowedMethods("/state/../refresh"), null);
});

test("token authorization compares safely and rejects malformed or mismatched tokens", () => {
    const token = generateToken(24);
    assert.match(token, /^[0-9a-f]{48}$/);
    assert.equal(authorizeToken(token, token), true);
    const different = `${token.slice(0, -1)}${token.endsWith("0") ? "1" : "0"}`;
    assert.equal(authorizeToken(token, different), false);
    assert.equal(authorizeToken(token, token.slice(0, 24)), false);
    assert.equal(authorizeToken(token, `${token}0`), false);
    assert.equal(authorizeToken(token, ""), false);
    assert.equal(authorizeToken(token, null), false);
    assert.equal(authorizeToken(token, undefined), false);
    assert.equal(authorizeToken("", token), false);
    assert.equal(authorizeToken(undefined, token), false);
    assert.equal(authorizeToken(token, 12345), false);
    assert.notEqual(generateToken(24), token);
});

test("preferences, base, history toggle and language parameters are normalized strictly", () => {
    assert.deepEqual(normalizePreferences(null), { base: "window", history: true, lang: "es" });
    assert.deepEqual(normalizePreferences({ base: "provider", history: false, lang: "en" }), { base: "provider", history: false, lang: "en" });
    assert.deepEqual(normalizePreferences({ base: "bogus", history: "no", lang: "fr" }), { base: "window", history: true, lang: "es" });
    assert.deepEqual(normalizePreferences({ base: 1, history: 0, lang: null }), { base: "window", history: true, lang: "es" });

    assert.equal(normalizeBaseParam("window"), "window");
    assert.equal(normalizeBaseParam("provider"), "provider");
    assert.equal(normalizeBaseParam("WINDOW"), null);
    assert.equal(normalizeBaseParam(""), null);
    assert.equal(normalizeBaseParam(null), null);

    assert.equal(normalizeLangParam("es"), "es");
    assert.equal(normalizeLangParam("en"), "en");
    assert.equal(normalizeLangParam("EN"), null);
    assert.equal(normalizeLangParam("fr"), null);
    assert.equal(normalizeLangParam(null), null);

    assert.equal(normalizeBooleanParam("true"), true);
    assert.equal(normalizeBooleanParam("false"), false);
    assert.equal(normalizeBooleanParam("1"), null);
    assert.equal(normalizeBooleanParam("yes"), null);
    assert.equal(normalizeBooleanParam(null), null);
});

test("host, origin, body-size and SSE guards mitigate loopback abuse", () => {
    assert.equal(isAllowedHost("127.0.0.1:5000", 5000), true);
    assert.equal(isAllowedHost("127.0.0.1:5000".toUpperCase(), 5000), true);
    assert.equal(isAllowedHost("localhost:5000", 5000), true);
    assert.equal(isAllowedHost(" 127.0.0.1:5000 ", 5000), true);
    assert.equal(isAllowedHost("127.0.0.1:5001", 5000), false);
    assert.equal(isAllowedHost("evil.example:5000", 5000), false);
    assert.equal(isAllowedHost("127.0.0.1", 5000), false);
    assert.equal(isAllowedHost(undefined, 5000), false);
    assert.equal(isAllowedHost("127.0.0.1:5000", 0), false);
    assert.equal(isAllowedHost("127.0.0.1:5000", "5000"), false);

    const origin = "http://127.0.0.1:5000";
    assert.equal(isAllowedOrigin(undefined, origin), true);
    assert.equal(isAllowedOrigin(null, origin), true);
    assert.equal(isAllowedOrigin("", origin), true);
    assert.equal(isAllowedOrigin(origin, origin), true);
    assert.equal(isAllowedOrigin("https://evil.example", origin), false);
    assert.equal(isAllowedOrigin("http://127.0.0.1:5001", origin), false);
    assert.equal(isAllowedOrigin("null", origin), false);

    assert.equal(requestBodyTooLarge(undefined), false);
    assert.equal(requestBodyTooLarge(""), false);
    assert.equal(requestBodyTooLarge("abc"), false);
    assert.equal(requestBodyTooLarge(String(MAX_REQUEST_BODY_BYTES)), false);
    assert.equal(requestBodyTooLarge(String(MAX_REQUEST_BODY_BYTES + 1)), true);
    assert.equal(requestBodyTooLarge("999999999"), true);

    assert.equal(sseCapacityExceeded(0), false);
    assert.equal(sseCapacityExceeded(MAX_SSE_CLIENTS - 1), false);
    assert.equal(sseCapacityExceeded(MAX_SSE_CLIENTS), true);
    assert.equal(sseCapacityExceeded(Number.NaN), false);
});

test("sanitize redacts secrets, URL tokens, circular references, getters and oversized payloads", () => {
    const safe = sanitize({
        Authorization: "Bearer secret-value",
        nested: {
            apiKey: "abc123",
            password: "hunter2",
            note: "http://127.0.0.1:1234/?token=supersecret&x=1",
            refreshToken: "refresh-value"
        }
    });
    assert.equal(safe.Authorization, "[redacted]");
    assert.equal(safe.nested.apiKey, "[redacted]");
    assert.equal(safe.nested.password, "[redacted]");
    assert.equal(safe.nested.refreshToken, "[redacted]");
    assert.equal(safe.nested.note, "http://127.0.0.1:1234/?token=[redacted]&x=1");
    assert.equal(scrubUrlTokens("https://host/path?token=abc123&other=1"), "https://host/path?token=[redacted]&other=1");
    assert.equal(scrubUrlTokens("sin secretos visibles"), "sin secretos visibles");

    const circular = { name: "loop" };
    circular.self = circular;
    const limited = sanitize(
        {
            list: [1, 2, 3, 4],
            deep: { a: { b: { c: { d: 1 } } } },
            big: 12n,
            fn() {},
            long: "x".repeat(30),
            circular,
            broken: {
                get boom() {
                    throw new Error("getter failed");
                }
            }
        },
        { maxArray: 2, maxString: 10, maxDepth: 3 }
    );
    assert.deepEqual(limited.list, [1, 2, "[+2 more]"]);
    assert.equal(limited.deep.a.b, "[depth-limit]");
    assert.equal(limited.big, "12n");
    assert.equal(limited.fn, "[function]");
    assert.equal(limited.long, "xxxxxxxxxx…[len=30]");
    assert.equal(limited.circular.self, "[circular]");
    assert.equal(limited.broken.boom, "[getter-failed]");
    assert.equal(sanitize(null), null);
    assert.equal(sanitize(undefined), null);
    assert.equal(sanitize(7), 7);
    assert.equal(sanitize(true), true);

    const shaped = shape({ text: "hello", n: 3, flag: true, arr: [1, "ab"], nothing: null, missing: undefined });
    assert.equal(shaped.text, "string(len=5)");
    assert.equal(shaped.n, "number(3)");
    assert.equal(shaped.flag, "boolean(true)");
    assert.equal(shaped.nothing, "null");
    assert.equal(shaped.missing, "undefined");
    assert.deepEqual(shaped.arr, { __array: 2, first: ["number(1)", "string(len=2)"] });
});

test("event facts keep only whitelisted metrics and never conversation content", () => {
    const liveFacts = eventFacts({
        type: "assistant.usage",
        data: {
            inputTokens: 10000,
            outputTokens: 500,
            duration: 2500,
            timeToFirstTokenMs: 500,
            toolTokenCount: 1200,
            availableToolCount: 70,
            reasoningTokens: 50,
            model: "test/model",
            prompt: "SECRET_PROMPT",
            messages: [{ content: "SECRET_MESSAGE" }],
            summaryContent: "SECRET_SUMMARY"
        }
    });
    assert.equal(liveFacts.inputTokens, 10000);
    assert.equal(liveFacts.outputTokens, 500);
    assert.equal(liveFacts.duration, 2500);
    assert.equal(liveFacts.timeToFirstTokenMs, 500);
    assert.equal(liveFacts.toolTokenCount, 1200);
    assert.equal(liveFacts.availableToolCount, 70);
    for (const forbidden of ["prompt", "messages", "summaryContent"]) assert.equal(forbidden in liveFacts, false);

    const historyFacts = eventFacts({
        type: "session.usage_record",
        data: {
            usage: {
                inputTokens: 1000,
                outputTokens: 100,
                duration: 2000,
                timeToFirstTokenMs: 400,
                toolTokenCount: 100,
                availableToolCount: 12,
                content: "SECRET_CONTENT",
                customInstructions: "SECRET_INSTRUCTIONS"
            }
        }
    });
    assert.equal(historyFacts.inputTokens, 1000);
    assert.equal(historyFacts.timeToFirstTokenMs, 400);
    assert.equal(historyFacts.toolTokenCount, 100);
    assert.equal("content" in historyFacts, false);
    assert.equal("customInstructions" in historyFacts, false);

    assert.equal(eventFacts({ type: "assistant.message", data: { content: "SECRET_MESSAGE" } }), undefined);
    assert.equal(eventFacts({ type: "instruction.update", data: { content: "SECRET_INSTRUCTIONS" } }), undefined);
    assert.equal(eventFacts(null), undefined);
    assert.equal(eventFacts({ type: "assistant.usage", data: null }), undefined);
});

test("safeSessionId prevents path traversal in session-scoped paths", () => {
    assert.equal(safeSessionId("12345678-1234-4123-8123-123456789abc"), "12345678-1234-4123-8123-123456789abc");
    assert.equal(safeSessionId("../../etc/passwd"), "etcpasswd");
    assert.equal(safeSessionId("a/b\\c:d*e"), "abcde");
    assert.equal(safeSessionId(""), "unknown-session");
    assert.equal(safeSessionId(null), "unknown-session");
    assert.equal(safeSessionId(undefined, "fallback"), "fallback");
    assert.equal(safeSessionId("x".repeat(120)).length, 80);
    assert.ok(extensionSource.includes("safeSessionId"));
});

test("history adapter skips oversized lines and carry without unbounded buffering", () => {
    const acc = createHistoryAccumulator();
    ingestHistoryText(acc, `${"x".repeat(MAX_HISTORY_LINE_CHARS + 1)}\n`);
    assert.equal(acc.counters.skipped, 1);
    assert.equal(acc.counters.linesRead, 0);

    const partial = createHistoryAccumulator();
    ingestHistoryText(partial, "y".repeat(MAX_HISTORY_LINE_CHARS + 5));
    assert.equal(partial.carry, "");
    assert.equal(partial.counters.skipped, 1);
    ingestHistoryText(partial, "\n");
    assert.equal(partial.counters.linesRead, 0);

    const normal = createHistoryAccumulator();
    const line = JSON.stringify({
        type: "session.usage_record",
        timestamp: "2026-01-01T00:00:01.000Z",
        data: { usage: { inputTokens: 10, outputTokens: 2, duration: 100, timeToFirstTokenMs: 10 } }
    });
    ingestHistoryText(normal, `${line}\n`);
    assert.equal(normal.counters.relevant, 1);
    assert.equal(normal.counters.skipped, 0);
    assert.equal(normal.usage.count, 1);
    assert.equal(normal.usage.totals.inputTokens, 10);
    assert.equal(normal.carry, "");
});
