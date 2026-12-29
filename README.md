# copilot-context-detail

[![CI](https://github.com/japr26/copilot-context-detail/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/japr26/copilot-context-detail/actions/workflows/ci.yml)

**Context detail** is a read-only, bilingual (Spanish/English) extension for the **GitHub Copilot desktop app**. It registers the `/context-detail` command and opens a right-sidebar canvas that shows how the context window is really being spent: composition by family and breakdown row, tool and MCP attribution, tools/MCP server sub-breakdown, skills, instructions, session usage and cache, throughput in tokens per second (`tk/s`), local call history, compactions, heaviest messages and diagnostics.

Inspired by [japr26/dsh-context-detail](https://github.com/japr26/dsh-context-detail) (MIT, a plugin for DeepSeek Harness) and rebuilt from scratch for the GitHub Copilot canvas extension model.

Leer en [español](README.es.md).

---

## Highlights

- **Context strip (sticky header):** segmented bar by family (System / Tools / Messages), occupancy, used/limit tokens, family chips, session cache, last-call cache, **`tk/s` chip**, model and measurement-basis button.
- **Two coherent measurement bases** with a switcher:
  - **Current window** (default): the measured runtime total (`session.usage_info.currentTokens` live or `metadata.contextInfo.totalTokens`) with the `getContextAttribution()` composition rescaled by a single factor.
  - **Last call:** `inputTokens` of the last main provider call (live `assistant.usage`, then `usage.getMetrics().lastCallInputTokens`, then the last `session.usage_record` from local history), with estimated row shares.
- **Context window card:** its inner bar is painted by **breakdown rows** (System prompt, Custom instructions, System definitions, MCP definitions, Calls and results, Conversation and others, MCP servers, Skills) plus output reserve and free space, with a row-level legend. A dedicated **MCP servers** row comes from `getContextAttribution()` entries with `kind=mcpServer`.
- **Tools & MCP:** active vs deferred tools, full tree by MCP server and tool, plus an estimated sub-breakdown: totals by server/group, MCP server context (`kind=mcpServer`) and **top 8 tools by cost** (`defs + calls`) with the rest grouped.
- **Skills & instructions:** catalog, invoked/attributed skills, instruction sources metadata and runtime `instruction.update` notices (lengths only, never content).
- **Session usage & cache + throughput (`tk/s`):**
  - Provider totals: input, cache reads, cache writes, uncached input, output, reasoning, requests, by-model table.
  - Cache hit blocks for the session and the last call (recovered from `session.usage_record` after reopening).
  - **Tokens per second (tk/s):** last-call output rate (`outputTokens / duration`), post-TTFT generation rate (`outputTokens / (duration − timeToFirstTokenMs)`), prompt/prefill rate (`inputTokens / timeToFirstTokenMs`), total rate (`(input + output) / duration`) and the session average (`session outputTokens / totalApiDurationMs`). Missing or zero timings yield `—`, never `NaN` or `Infinity`.
  - Last-call tool tokens (`toolTokenCount` / `availableToolCount`).
- **History & growth (read-only `events.jsonl` adapter):**
  - Incremental, read-only reader that only extracts whitelisted numeric metrics and metadata. It never stores message bodies, compaction summaries, instruction content or request IDs.
  - Per-call series (input tokens bars coloured by cache-hit bucket, compaction markers), **Tools view** (`toolTokenCount`) and **Table view** with a **`tk/s` column** and tooltips.
  - Session totals reconciled against `usage.getMetrics()` and a toggle to disable local history completely.
- **Compactions:** attribution counter plus reconstructed detail from `session.compaction_start` / `session.compaction_complete` (tokens before/after, removed messages, checkpoint, duration, compaction call, summary length only).
- **Heaviest messages:** up to 24 entries from `getContextHeaviestMessages({ limit: 24 })` with a role breakdown (`user` / `assistant` / `tool` / `system` / `other`) and the message table.
- **Diagnostics & sources:** local API probe status, total reconciliation, history file/counter state, reconciliation deltas, runtime notes and limits.
- **ES/EN interface:** one button toggles the language; the preference is persisted and applied to the UI, tooltips, model notes, RPC action payloads and exported snapshots.
- **Export:** saves a sanitized `snapshot.json` in the session evidence folder and reports its size.

## Requirements

- GitHub Copilot desktop app with extension/canvas support (tested with `1.0.126-4` on Windows).
- Extension runtime Node.js `24.x` (bundled with the app; tested with `v24.22.3`).
- No `npm install`, no dependencies, no model requests. `@microsoft/copilot-sdk` is resolved automatically by the Copilot runtime.

## Installation

The repository root **is** the extension folder (`extension.mjs`, `extension.json`, renderer assets and tests).

> **Scope matters.** Session-scoped installs (`session-state/<sessionId>/extensions/`) are only loaded by the session that owns them, so the canvas and `/context-detail` do not appear in other sessions. Install at **user** or **project** scope to use it in every session. No app restart is required: reload extensions and run `/context-detail`. If the extension is moved from session scope to user scope in the same app run, the command releases the previous instance (or falls back to a deterministic `-alt` instance id) automatically.

### User scope (recommended)

```powershell
git clone https://github.com/japr26/copilot-context-detail "$env:USERPROFILE\.copilot\extensions\context-detail"
```

```sh
git clone https://github.com/japr26/copilot-context-detail "$HOME/.copilot/extensions/context-detail"
```

Reload extensions (or restart the app) and run `/context-detail` in a session.

### Project scope

Copy this repository into your trusted repository as `.github/extensions/context-detail/`, reload extensions and run `/context-detail`.

### Sharing as a gist

The folder includes `copilot-extension.json` (`{ "name": "context-detail", "version": 1 }`), so it can also be shared from the app with **Share extension as gist…** and installed back with **Install extension from gist…**.

### Opening from the agent

```
open_canvas({ canvasId: "context-detail", instanceId: "context-detail-<first 8 chars of the session id>" })
```

The panel then refreshes live via SSE while the extension process is running.

## Usage

- `/context-detail` opens or focuses the **Context detail** canvas in the right sidebar.

| Canvas action | Input | Purpose |
| --- | --- | --- |
| `refresh` | — | Re-query read-only local APIs and `events.jsonl`; returns the compact view. |
| `snapshot` | — | Return the last compact view without re-querying. |
| `export` | — | Persist the sanitized `snapshot.json` and return its path/size. |
| `command_check` | — | Verify `/context-detail` is registered, execute it and confirm the canvas is open/focused. |
| `set_base` | `{ "base": "window" \| "provider" }` | Change the measurement basis and persist it. |
| `set_history` | `{ "enabled": true \| false }` | Enable/disable the local `events.jsonl` history reader. |
| `set_lang` | `{ "lang": "es" \| "en" }` | Change the UI/model language and persist it. |

UI controls: basis pill (`Base: Current window` / `Last call`), language button (`EN` / `ES`), history toggle, history view switch (`Bars` / `Tools` / `Table`), `Export` and `Refresh`.

Preferences are stored as `{ "base": "window", "history": true, "lang": "es" }` in `<evidenceDir>/preferences.json`.

## Privacy and security

- **Local and read-only.** No model requests, no telemetry, no outbound network calls. The extension only talks to local session RPCs, local live events and the local `events.jsonl`.
- **Never writes the repository or the session log.** It only writes its own sanitized evidence under `$COPILOT_HOME/session-state/<sessionId>/files/context-detail-evidence/` (`preferences.json`, `snapshot.json`, `runs.jsonl`, `commands.jsonl`) or the session workspace fallback.
- **Strict whitelist for `events.jsonl`.** Only session IDs, timestamps, models, token counters, cache counters, durations, tool counts, compaction metadata, instruction lengths and resume/shutdown metadata are extracted. Message bodies, summaries, instruction text, tool arguments and request IDs are never persisted.
- **Loopback canvas server.** Bound to `127.0.0.1` on an ephemeral port with a random 24-byte token in the URL (or `x-context-detail-token` header), compared with `timingSafeEqual`. Requests are checked for loopback `Host`, same-origin `Origin` on non-GET methods, known route and method, and body size; responses use a strict CSP, `nosniff`, `no-referrer`, `no-store` and `Permissions-Policy`. SSE connections are capped. Static assets (`/app.css`, `/app.js`, `/i18n.js`) are public but contain no session data.
- **Sanitized evidence.** Secrets are redacted by key name and URL tokens are scrubbed before anything is written to evidence.
- See [SECURITY.md](SECURITY.md) for the full security model and reporting instructions.

## Architecture

| File | Role |
| --- | --- |
| `extension.json` | Activation manifest: `/context-detail` command, `context-detail` canvas and its actions. |
| `copilot-extension.json` | Gist sharing manifest (`name`, `version`). |
| `extension.mjs` | Loopback HTTP server, auth/security guards, SSE, preferences, command and canvas action handlers, evidence persistence. |
| `http-guard.mjs` | Pure security helpers: route table, token comparison, preference/query validation, Host/Origin/body/SSE guards. |
| `sse.mjs` | SSE client lifecycle: keep-alive heartbeat while the response is open, release on `res` `close`/`error` (never on request `close`), idempotent cleanup. |
| `command-open.mjs` | Resilient `/context-detail` open: recovers the canonical instance id if a previous provider still holds it (close + reopen) and falls back to `<canonical>-alt` otherwise. |
| `launch-hints.mjs` | Turns the runtime `extension-launch` permission failure into an actionable ES/EN hint for the timeline; extracts the extension id from the runtime message. |
| `collector.mjs` | Read-only collector: 21 local RPC probes in parallel with timeouts, incremental `events.jsonl` history, live event facts, snapshot builder and debounced auto-refresh. |
| `history.mjs` | Pure incremental read-only adapter over `events.jsonl` (whitelist, partial-line carry, rotation/truncation reset, oversized-line guard). |
| `model.mjs` | Pure presentation model: bases, families/rows, MCP row, `detailBarSegments`, tools breakdown, heaviest roles, usage/cache, `computeThroughput` (`tk/s`), history normalization, reconciliation, i18n hook. |
| `i18n.mjs` | ES→EN dictionary (static strings + anchored dynamic templates) and DOM/model localization. Shared as `/i18n.js`. |
| `sanitize.mjs` | Shape/value sanitization, secret/URL-token redaction, live event fact whitelist and `safeSessionId`. |
| `renderer.html`, `renderer.css`, `renderer.js` | Dependency-free canvas UI built with `textContent` and SVG; responsive 300–500 px; SSE; toggles; tk/s metrics. |
| `fixtures/phase0-real.json` | Sanitized fixture (demo paths only) used by the tests. |
| `tests/*.test.mjs` | 61 unit tests covering model, history, i18n, breakdown, throughput, hardening, SSE lifecycle/broadcast policy, command-open recovery and launch-permission guidance. |

## Testing

```sh
node --test tests/model.test.mjs tests/history.test.mjs tests/i18n.test.mjs tests/breakdown.test.mjs tests/throughput.test.mjs tests/hardening.test.mjs
```

**61/61 tests pass** (Node 24). CI runs the same command on every push and pull request (`.github/workflows/ci.yml`).

## Known limitations

- **`events.jsonl` is an internal format.** The adapter is experimental, incremental and tolerant to malformed lines, partial lines, rotation/truncation and oversized lines. If the file is missing or changes, the panel keeps working with the local RPCs and marks history as unavailable.
- **Attribution is rescaled/estimated.** Family and row tokens on the Current window basis respread `getContextAttribution()` proportions to the measured runtime total; tool and server sub-breakdowns are estimates. The full tree keeps the exact per-entry weights.
- **Heaviest messages** cover only the top 24 returned by `getContextHeaviestMessages({ limit: 24 })`; role percentages are relative to that top list, not the window.
- **`tk/s` depends on provider timings.** `duration` and `timeToFirstTokenMs` come from `assistant.usage` (live) or `session.usage_record` (history). Missing, zero or inconsistent timings produce `—`. Session averages use `totalApiDurationMs`; total `in+out / s` is naturally large because cached input tokens count as input.
- **Some events are ephemeral.** `session.usage_info` and `assistant.usage` only exist while received; the persisted `session.usage_record` history restores the last-call cache and timing details after reopening.
- **MCP coverage** depends on what the runtime attributes: only `kind=mcpServer` entries form the MCP servers row; `mcp.list` does not report tokens per server itself.
- **Manual checks not covered by CI:** cold app restart and typing `/context-detail` in the composer. The command handler is verified through RPC (`command_check`), and provider reloads/rehydration are verified during development.

## Troubleshooting: launch blocked in other sessions

The app requires explicit user consent before launching a user-scoped extension (the runtime `extension-launch` permission). Sessions running in **Autopilot** cannot show that consent prompt, so `session.canvas.open` is declined before any extension code runs:

```
Extension "user:context-detail" could not launch: denied-no-approval-rule-and-could-not-request-from-user
```

This is an app/runtime security control, not a panel failure: extensions are not allowed to relax session permissions themselves.

### How long the approval lasts

- When you accept the app prompt, the approval is stored in `%USERPROFILE%\.copilot\permissions-config.json` under `locations` for the **working directory of that session** (kind `extension-permission-access`). Each chat session runs in its own folder (`~\.copilot\chats\<date>\<slug>`), so approving in one chat does **not** cover another chat or a new chat session. A project session's approval covers that project location.
- A session whose permission mode is **Allow all** auto-approves extension launches (`auto_approve=true`), including while it is in Autopilot. The default **Assisted** mode needs the prompt, so a new Autopilot session is declined again.

### Recommended setup

1. To avoid prompts altogether, set the session (or the app's default session permission mode) to **Allow all** — at the cost of relaxing the other approvals in that session.
2. Otherwise keep the session out of Autopilot when opening the panel, run `/context-detail` (or open the Context detail canvas) and accept the app's launch prompt. The runtime remembers that consent for the session's location only.

### `No canvas "context-detail" is registered`

If the first open attempt in a session is denied (`denied-no-approval-rule-and-could-not-request-from-user`), the runtime withdraws the dormant canvas declaration for that session. Later attempts then report:

```
Request session.canvas.open failed with message: No canvas "context-detail" is registered
```

The extension never launched, so it cannot re-register itself. Fix the permission first (**Allow all**, or leave Autopilot so the prompt can be shown), then **reload extensions in that session** (or reopen the session) and run `/context-detail` again. Denied attempts are recorded as `launchPermission: true` in `commands.jsonl`; the "not registered" failure comes from the runtime before any extension code is reached.

## Changelog and license

- Changes: [CHANGELOG.md](CHANGELOG.md)
- Security: [SECURITY.md](SECURITY.md)
- License: [MIT](LICENSE) © 2026 japr26
- Acknowledgement: design and terminology inspired by [japr26/dsh-context-detail](https://github.com/japr26/dsh-context-detail) (DeepSeek Harness plugin, MIT). This repository is an independent implementation for GitHub Copilot.
