import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { EventEmitter } from "node:events";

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
import { registerSseClient, SSE_HEARTBEAT_MS } from "../sse.mjs";
import { attachSession, createEntry } from "../collector.mjs";
import { fallbackInstanceId, isCanvasOwnershipError, openContextDetailCanvas } from "../command-open.mjs";
import { extensionIdFromError, isLaunchPermissionError, launchPermissionHint } from "../launch-hints.mjs";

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
    for (const file of ["extension.mjs", "collector.mjs", "history.mjs", "model.mjs", "i18n.mjs", "sanitize.mjs", "http-guard.mjs", "sse.mjs", "command-open.mjs", "launch-hints.mjs", "renderer.js"]) {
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

test("SSE clients stay registered until the response closes and release exactly once", async () => {
    // Regression: cleanup used to listen on req 'close', which fires when the GET
    // request completes, so clients were removed immediately and the panel froze.
    const res = new EventEmitter();
    res.writableEnded = false;
    res.destroyed = false;
    const writes = [];
    res.write = (chunk) => {
        writes.push(chunk);
        return true;
    };
    let releases = 0;
    const release = registerSseClient(res, () => {
        releases += 1;
    }, { heartbeatMs: 10 });

    await new Promise((resolve) => setTimeout(resolve, 45));
    assert.ok(writes.filter((chunk) => chunk === ": keep-alive\n\n").length >= 2, "heartbeat should keep firing while open");
    assert.equal(releases, 0);

    // A response error releases once; a later close must not release again.
    res.emit("error", new Error("connection reset"));
    assert.equal(releases, 1);
    const writesAfterRelease = writes.length;
    res.emit("close");
    assert.equal(releases, 1);
    release();
    assert.equal(releases, 1);
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(writes.length, writesAfterRelease, "heartbeat must stop after release");

    // Close is also idempotent, never throws from user cleanup and clears the timer.
    const res2 = new EventEmitter();
    res2.writableEnded = false;
    res2.destroyed = false;
    res2.write = () => true;
    let releases2 = 0;
    registerSseClient(res2, () => {
        releases2 += 1;
        throw new Error("cleanup failure");
    }, { heartbeatMs: 1000 });
    assert.doesNotThrow(() => res2.emit("close"));
    res2.emit("error", new Error("late error"));
    assert.equal(releases2, 1);
    assert.equal(SSE_HEARTBEAT_MS, 15000);

    // A response that already ended is released when close is emitted.
    const res3 = new EventEmitter();
    res3.writableEnded = true;
    res3.destroyed = true;
    res3.write = () => true;
    let releases3 = 0;
    registerSseClient(res3, () => {
        releases3 += 1;
    });
    res3.emit("close");
    assert.equal(releases3, 1);

    const openEventStreamSource = extensionSource.slice(extensionSource.indexOf("function openEventStream"), extensionSource.indexOf("async function handleHttp"));
    assert.ok(openEventStreamSource.includes("registerSseClient(res, () => entry.clients.delete(res))"));
    assert.ok(openEventStreamSource.includes("if (res.destroyed || res.writableEnded) release()"));
    assert.equal(/req\.on\(\s*["']close["']/.test(extensionSource), false, "SSE cleanup must not listen to request close");
    const sseSource = read("../sse.mjs");
    assert.ok(sseSource.includes('res.on("close", release)'));
    assert.ok(sseSource.includes('res.on("error", release)'));
});

test("command open releases or falls back when the canonical canvas instance is owned by another provider", async () => {
    // Regression: after moving the extension from session scope to user scope, the
    // canonical instance id can stay reserved by the previous provider, and
    // /context-detail failed with "already owned by a different canvas".
    const canonical = "context-detail-12345678";
    const conflict = () => Object.assign(new Error(`Canvas instance ID "${canonical}" is already owned by a different canvas.`), { code: -32603 });
    assert.equal(isCanvasOwnershipError(conflict()), true);
    assert.equal(isCanvasOwnershipError(new Error("different failure")), false);
    assert.equal(fallbackInstanceId(canonical), `${canonical}-alt`);
    assert.ok(extensionSource.includes("openContextDetailCanvas"));
    assert.ok(extensionSource.includes("fallbackInstanceId(canonical)"));

    // Normal path: canonical id opens on the first attempt; close is never called.
    const calls = [];
    const working = {
        async open(request) {
            calls.push(["open", request.instanceId]);
            return { ...request, extensionId: "user:context-detail", url: "http://127.0.0.1:1/?token=x" };
        }
    };
    const plain = await openContextDetailCanvas({ canvas: working, canvasId: "context-detail", instanceId: canonical, input: { source: "command", args: "" } });
    assert.deepEqual(plain.attempts, ["open"]);
    assert.equal(plain.request.instanceId, canonical);
    assert.equal(plain.opened.instanceId, canonical);
    assert.deepEqual(calls, [["open", canonical]]);

    // Stale reservation: close the old instance and reopen the canonical id.
    const events = [];
    let firstConflict = true;
    const reopenable = {
        async open(request) {
            events.push(`open:${request.instanceId}`);
            if (firstConflict && request.instanceId === canonical) {
                firstConflict = false;
                throw conflict();
            }
            return { ...request, url: "http://127.0.0.1:2/?token=y" };
        },
        async close(params) {
            events.push(`close:${params.instanceId}`);
        }
    };
    const reopened = await openContextDetailCanvas({
        canvas: reopenable,
        canvasId: "context-detail",
        instanceId: canonical,
        input: { source: "command", args: "" },
        close: (params) => reopenable.close(params)
    });
    assert.deepEqual(reopened.attempts, ["open-conflict", "close-stale", "reopen"]);
    assert.equal(reopened.opened.instanceId, canonical);
    assert.deepEqual(events, [`open:${canonical}`, `close:${canonical}`, `open:${canonical}`]);

    // Reservation survives close: fall back to a deterministic alternate id.
    const fallbackEvents = [];
    const stuck = {
        async open(request) {
            fallbackEvents.push(`open:${request.instanceId}`);
            if (request.instanceId === canonical) throw conflict();
            return { ...request, url: "http://127.0.0.1:3/?token=z" };
        },
        async close(params) {
            fallbackEvents.push(`close:${params.instanceId}`);
        }
    };
    const fallback = await openContextDetailCanvas({
        canvas: stuck,
        canvasId: "context-detail",
        instanceId: canonical,
        input: { source: "command", args: "" },
        close: (params) => stuck.close(params)
    });
    assert.deepEqual(fallback.attempts, ["open-conflict", "close-stale", "fallback"]);
    assert.equal(fallback.request.instanceId, `${canonical}-alt`);
    assert.equal(fallback.opened.instanceId, `${canonical}-alt`);
    assert.deepEqual(fallbackEvents, [`open:${canonical}`, `close:${canonical}`, `open:${canonical}`, `open:${canonical}-alt`]);

    // Without a close helper the fallback still works; unrelated errors propagate untouched.
    const noClose = await openContextDetailCanvas({
        canvas: stuck,
        canvasId: "context-detail",
        instanceId: canonical,
        input: { source: "command", args: "" }
    });
    assert.deepEqual(noClose.attempts, ["open-conflict", "fallback"]);
    assert.equal(noClose.opened.instanceId, `${canonical}-alt`);

    let unrelatedCalls = 0;
    const broken = {
        async open() {
            unrelatedCalls += 1;
            throw new Error("transport closed");
        },
        async close() {
            unrelatedCalls += 1;
        }
    };
    await assert.rejects(
        openContextDetailCanvas({ canvas: broken, canvasId: "context-detail", instanceId: canonical, input: {}, close: () => broken.close() }),
        /transport closed/
    );
    assert.equal(unrelatedCalls, 1);
});

test("launch permission failures produce an actionable hint in the session language", () => {
    // The runtime/host requires user consent (`extension-launch`) before a
    // user-scoped extension starts; Autopilot sessions decline it without any
    // extension code running. When /context-detail hits that failure it must
    // explain the next step instead of failing silently.
    const runtimeMessage = 'Request session.canvas.open failed with message: Extension "user:context-detail" could not launch: denied-no-approval-rule-and-could-not-request-from-user';
    assert.equal(isLaunchPermissionError(new Error(runtimeMessage)), true);
    assert.equal(isLaunchPermissionError("denied-no-approval-rule-and-could-not-request-from-user"), true);
    assert.equal(isLaunchPermissionError("Extension \"user:context-detail\" could not launch: transport closed"), true);
    assert.equal(isLaunchPermissionError(new Error("Canvas instance ID \"x\" is already owned by a different canvas.")), false);
    assert.equal(isLaunchPermissionError(new Error("transport closed")), false);
    assert.equal(isLaunchPermissionError(undefined), false);
    assert.equal(isLaunchPermissionError(null), false);

    assert.equal(extensionIdFromError(runtimeMessage), "user:context-detail");
    assert.equal(extensionIdFromError("Extension \"project:context-detail\" could not launch: denied"), "project:context-detail");
    assert.equal(extensionIdFromError("transport closed"), null);
    assert.equal(extensionIdFromError(undefined), null);

    const es = launchPermissionHint("es", "user:context-detail");
    const en = launchPermissionHint("en", "user:context-detail");
    for (const hint of [es, en]) {
        assert.ok(hint.includes("user:context-detail"));
        assert.ok(/autopilot/i.test(hint));
        assert.ok(hint.includes("/context-detail"));
        assert.ok(hint.includes("always-allow") || hint.includes("permitir siempre"));
        assert.ok(hint.includes("Allow all") || hint.includes("Permitir todo"));
    }
    assert.ok(es.startsWith("Context detail no pudo iniciarse"));
    assert.ok(en.startsWith("Context detail could not start"));
    assert.ok(launchPermissionHint("es", null).includes("context-detail"));
    assert.ok(launchPermissionHint("en", undefined).includes("context-detail"));

    assert.ok(extensionSource.includes("isLaunchPermissionError"));
    assert.ok(extensionSource.includes("launchPermissionHint"));
    assert.ok(extensionSource.includes("await session.log(hint, { ephemeral: true })"));
    assert.ok(extensionSource.includes("launchPermission"));
});

test("collector marks only live view events as viewRefreshed so SSE broadcasts cannot storm", () => {
    const fixture = JSON.parse(read("../fixtures/phase0-real.json"));
    const listeners = [];
    const session = {
        on(handler) {
            listeners.push(handler);
            return () => {};
        }
    };
    const entry = createEntry({ instanceId: "test-instance", extensionId: "test-ext", sessionId: "test-session", evidenceDir: undefined });
    entry.snapshot = { events: { live: null }, checks: {} };
    entry.modelInput = {
        ...fixture,
        preferenceBase: "window",
        capturedAt: fixture.capturedAt,
        trigger: "test",
        evidenceDir: "test-evidence",
        sessionId: "test-session",
        historyDisabled: false
    };
    const calls = [];
    attachSession(entry, session, undefined, {
        onLiveUpdate(_entry, info) {
            calls.push(info);
        },
        onSnapshot() {}
    });
    assert.equal(listeners.length, 1);
    const emit = (event) => listeners[0](event);

    emit({ type: "tool.shell_output", timestamp: "2026-01-01T00:00:00.000Z", data: { output: "streamed output" } });
    emit({ type: "hook.start", timestamp: "2026-01-01T00:00:00.100Z", data: {} });
    emit({ type: "session.background_tasks_changed", timestamp: "2026-01-01T00:00:00.200Z", data: {} });
    assert.deepEqual(calls.slice(0, 3), [
        { type: "tool.shell_output", viewRefreshed: false },
        { type: "hook.start", viewRefreshed: false },
        { type: "session.background_tasks_changed", viewRefreshed: false }
    ]);
    assert.equal(entry.snapshot.view, undefined, "noisy events must not rebuild the view");

    emit({
        type: "assistant.usage",
        timestamp: "2026-01-01T00:00:01.000Z",
        data: { inputTokens: 500, outputTokens: 20, cacheReadTokens: 300, cacheWriteTokens: 0, duration: 1000, timeToFirstTokenMs: 100 }
    });
    assert.equal(calls[3].type, "assistant.usage");
    assert.equal(calls[3].viewRefreshed, true);
    assert.equal(entry.snapshot.view.trigger, "live");
    assert.equal(entry.snapshot.view.usage.throughput.lastCall.outputTps, 20);
    assert.ok(entry.lastView);

    emit({ type: "session.usage_info", timestamp: "2026-01-01T00:00:02.000Z", data: { currentTokens: 1234, tokenLimit: 10000 } });
    assert.equal(calls[4].type, "session.usage_info");
    assert.equal(calls[4].viewRefreshed, true);
    assert.equal(entry.snapshot.view.trigger, "live");
    assert.equal(entry.snapshot.view.usage.throughput.lastCall.outputTps, 20);

    listeners[0](null);
    assert.equal(calls.length, 5);

    assert.ok(extensionSource.includes("if (info.viewRefreshed)"));
    assert.ok(extensionSource.includes("scheduleBroadcast(entry);"));
    assert.ok(extensionSource.includes("scheduleLivePersist(entry);"));
});
