// Sanitizers used by the phase 0 spike. Evidence must describe shapes and
// numbers without copying prompts, message bodies, tool arguments or secrets.

const SECRET_KEY = /(authorization|bearer|password|passwd|secret|cookie|api[-_]?key|access[-_]?token|refresh[-_]?token|credential)/i;

const LIMITS = {
    maxDepth: 9,
    maxArray: 260,
    maxKeys: 96,
    maxString: 280
};

function truncateString(text, max) {
    const textValue = String(text);
    if (textValue.length <= max) return textValue;
    return `${textValue.slice(0, max)}…[len=${textValue.length}]`;
}

function scrubUrlTokens(text) {
    return String(text).replace(/([?&]token=)[^&\s]+/gi, "$1[redacted]");
}

/**
 * Keep scalar values (truncated) and object structure. Suitable for small RPC
 * payloads such as attribution entries, usage metrics or command metadata.
 */
export function sanitize(value, options = {}) {
    const maxDepth = options.maxDepth ?? LIMITS.maxDepth;
    const maxArray = options.maxArray ?? LIMITS.maxArray;
    const maxKeys = options.maxKeys ?? LIMITS.maxKeys;
    const maxString = options.maxString ?? LIMITS.maxString;
    const seen = options.seen ?? new WeakSet();

    function walk(current, key, depth) {
        if (current === null || current === undefined) return current ?? null;
        if (typeof current === 'string') {
            if (SECRET_KEY.test(key)) return '[redacted]';
            return truncateString(scrubUrlTokens(current), maxString);
        }
        if (typeof current === 'number' || typeof current === 'boolean') return current;
        if (typeof current === 'bigint') return `${current.toString()}n`;
        if (typeof current === 'function') return '[function]';
        if (typeof current !== 'object') return truncateString(current, maxString);
        if (depth >= maxDepth) return '[depth-limit]';
        if (seen.has(current)) return '[circular]';
        seen.add(current);

        if (Array.isArray(current)) {
            const items = current.slice(0, maxArray).map((entry, index) => walk(entry, key, depth + 1));
            if (current.length > maxArray) items.push(`[+${current.length - maxArray} more]`);
            return items;
        }

        const output = {};
        const keys = Object.keys(current).slice(0, maxKeys);
        for (const childKey of keys) {
            if (SECRET_KEY.test(childKey)) {
                output[childKey] = '[redacted]';
                continue;
            }
            let child;
            try {
                child = current[childKey];
            } catch {
                output[childKey] = '[getter-failed]';
                continue;
            }
            output[childKey] = walk(child, childKey, depth + 1);
        }
        const totalKeys = Object.keys(current).length;
        if (totalKeys > maxKeys) output['…'] = `[+${totalKeys - maxKeys} keys]`;
        return output;
    }

    return walk(value, '', 0);
}

/**
 * Describe a payload without its text. Used for live event samples so the
 * evidence can show which fields exist while staying free of conversation
 * content.
 */
export function shape(value, depth = 0, maxDepth = 4) {
    if (value === null) return 'null';
    if (value === undefined) return 'undefined';
    if (typeof value === 'string') return `string(len=${value.length})`;
    if (typeof value === 'number') return `number(${Number.isFinite(value) ? value : String(value)})`;
    if (typeof value === 'boolean') return `boolean(${value})`;
    if (typeof value === 'bigint') return `bigint(${value.toString().length} digits)`;
    if (typeof value === 'function') return 'function';
    if (depth >= maxDepth) return Array.isArray(value) ? `array(len=${value.length})` : `object(keys=${Object.keys(value).length})`;
    if (Array.isArray(value)) {
        if (value.length === 0) return 'array(len=0)';
        return { __array: value.length, first: value.slice(0, 3).map((entry) => shape(entry, depth + 1, maxDepth)) };
    }
    const keys = Object.keys(value);
    const result = {};
    for (const key of keys.slice(0, 28)) {
        let child;
        try {
            child = value[key];
        } catch {
            result[key] = '[getter-failed]';
            continue;
        }
        result[key] = shape(child, depth + 1, maxDepth);
    }
    if (keys.length > 28) result['…'] = `+${keys.length - 28} keys`;
    return result;
}

function pickNumbers(source, keys) {
    const result = {};
    if (!source || typeof source !== 'object') return result;
    for (const key of keys) {
        const value = source[key];
        if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') {
            result[key] = typeof value === 'string' ? truncateString(value, 120) : value;
        }
    }
    return result;
}

/** Safe scalar fields for the event types that matter to the panel. */
export function eventFacts(event) {
    const data = event?.data;
    if (!data || typeof data !== 'object') return undefined;
    switch (event.type) {
        case 'assistant.usage':
            return pickNumbers(data, [
                'inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens',
                'acceptedPredictionTokens', 'rejectedPredictionTokens', 'maxPromptTokens', 'maxOutputTokens',
                'model', 'modelDisplayName', 'initiator', 'apiEndpoint', 'finishReason', 'duration',
                'timeToFirstTokenMs', 'cost', 'availableToolCount', 'toolTokenCount', 'isByok', 'costUnits'
            ]);
        case 'session.usage_record': {
            const usage = data.usage && typeof data.usage === 'object' ? data.usage : data;
            return pickNumbers(usage, [
                'inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens',
                'maxPromptTokens', 'availableToolCount', 'toolTokenCount', 'model', 'modelDisplayName',
                'initiator', 'apiEndpoint', 'finishReason', 'duration', 'timeToFirstTokenMs', 'cost'
            ]);
        }
        case 'session.usage_info':
        case 'session.truncation':
            return pickNumbers(data, [
                'currentTokens', 'tokenLimit', 'systemTokens', 'toolDefinitionsTokens', 'conversationTokens',
                'messagesLength', 'isInitial', 'preTruncationTokensInMessages', 'postTruncationTokensInMessages',
                'tokensRemovedDuringTruncation', 'compactionAttemptId'
            ]);
        case 'session.compaction_start':
            return pickNumbers(data, [
                'compactionAttemptId', 'currentTokens', 'tokenLimit', 'systemTokens', 'toolDefinitionsTokens',
                'conversationTokens', 'trigger', 'model'
            ]);
        case 'session.compaction_complete':
            return pickNumbers(data, [
                'compactionAttemptId', 'success', 'outcome', 'failureReason', 'preCompactionTokens',
                'postCompactionTokens', 'messagesRemoved', 'preCompactionMessagesLength', 'conversationTokens',
                'checkpointNumber', 'model', 'trigger', 'statusCode', 'reasoningEffort'
            ]);
        case 'session.context_cleared':
            return pickNumbers(data, ['messagesCleared']);
        case 'tool.execution_start':
            return pickNumbers(data, ['toolName', 'turnId', 'model']);
        case 'tool.execution_complete': {
            const facts = pickNumbers(data, ['toolName', 'turnId', 'model', 'success']);
            const metrics = data.toolTelemetry?.metrics;
            if (metrics && typeof metrics === 'object') facts.metrics = pickNumbers(metrics, [
                'context_token_limit', 'context_current_tokens', 'result_token_count', 'large_output_threshold_bytes'
            ]);
            return facts;
        }
        case 'assistant.turn_end':
        case 'assistant.turn_start':
        case 'assistant.message_start':
            return pickNumbers(data, ['turnId', 'messageId']);
        case 'session.model_change':
            return pickNumbers(data, ['model', 'previousModel', 'reason']);
        case 'session.tools_updated':
            return pickNumbers(data, ['model']);
        case 'session.skills_loaded':
            return { skills: Array.isArray(data.skills) ? data.skills.length : undefined };
        case 'session.mcp_servers_loaded':
            return { servers: Array.isArray(data.servers) ? data.servers.length : undefined };
        case 'session.canvas.opened':
        case 'session.canvas.closed':
        case 'session.canvas.unavailable':
            return pickNumbers(data, ['canvasId', 'instanceId', 'reopen', 'availability', 'extensionId']);
        default:
            return undefined;
    }
}

export { SECRET_KEY, truncateString, scrubUrlTokens };

/** Solo caracteres seguros para formar rutas bajo session-state. */
export function safeSessionId(value, fallback = "unknown-session") {
    const cleaned = String(value ?? "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80);
    return cleaned || fallback;
}
