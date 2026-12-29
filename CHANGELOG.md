# Changelog

All notable changes to **copilot-context-detail** are documented here. Versions follow semantic versioning.

## [3.0.5] — 2026-12-29

### Documentation

- Corrected the launch-permission troubleshooting in `README.md` and `README.es.md` with the behaviour observed in the app:
  - An "always allow" consent is persisted per session working directory (`permissions-config.json` → `locations` → `tool_approvals`, kind `extension-permission-access`). Each chat session runs in its own folder, so an approval in one chat does not cover other chats or new sessions.
  - Sessions in permission mode **Allow all** auto-approve extension launches (`auto_approve=true`); the default **Assisted** mode declines the launch in Autopilot sessions because it cannot show the prompt.
  - A denied first launch attempt (`denied-no-approval-rule-and-could-not-request-from-user`) withdraws the dormant canvas declaration for that session; later attempts fail with `No canvas "context-detail" is registered`. The extension never launched and cannot re-register itself: fix the permission first, then reload extensions in that session (or reopen it) and retry.

### Tests

- Documentation-only change; 61/61 unit tests remain green.
## [3.0.4] — 2026-12-29

### Added

- **Actionable launch-permission guidance.** When `/context-detail` fails because the app declined to launch the extension (missing `extension-launch` user consent, typical of Autopilot sessions), the command records `launchPermission: true` in `commands.jsonl` and posts an ephemeral timeline message (Spanish or English, following the saved language preference) explaining how to approve the extension once. New `launch-hints.mjs` module: `isLaunchPermissionError`, `extensionIdFromError`, `launchPermissionHint`.

### Documentation

- New troubleshooting section in `README.md` and `README.es.md`: a user-scoped extension needs explicit user consent to launch; Autopilot sessions cannot show that prompt and the app declines with `denied-no-approval-rule-and-could-not-request-from-user`. Documents the one-time approval and notes that extensions cannot relax session permissions themselves.

### Tests

- 61 tests (added launch-hint coverage: runtime error matching, extension id extraction, ES/EN hints and command-handler logging).
## [3.0.3] — 2026-12-22

### Fixed

- **`/context-detail` failed after moving the extension from session scope to user/project scope.** The canonical instance id (`context-detail-<first 8 chars of the session id>`) could still be reserved by the previous provider, so opening returned `Canvas instance ID "…" is already owned by a different canvas` while the canvas was not listed. New `command-open.mjs` detects that ownership error, closes the stale instance and retries the canonical id; if the reservation survives, it falls back to the deterministic `<canonical>-alt` id. `command_check` now accepts both ids.
- **Scope documentation.** README (English/Spanish) now explains that session-scoped installs are only visible in the owning session; install at user or project scope to use the canvas in every session.

### Tests

- 60 tests (added recovery test: first-attempt open, close + reopen canonical, fallback id, no-close path and propagation of unrelated errors).

## [3.0.2] — 2026-12-22

### Fixed

- **Frozen panel (SSE clients dropped immediately).** The Phase 3 `req.resume()` completes the GET request stream, and Node then emits `close` on the request (`req`) right away. The old cleanup listened to `req.on("close")`, so every SSE client was removed and its heartbeat cleared right after the initial snapshot, and subsequent broadcasts never reached the iframe. SSE lifecycle now lives in `sse.mjs`: clients stay registered while the **response** is open, the 15 s keep-alive heartbeat keeps running, and release happens on `res` `close`/`error` (idempotent).
- **Broadcast storm while the agent works.** `onLiveUpdate` used to push the full snapshot (~450 KB) on every live event, including high-frequency non-view events (`hook.start`/`end`, `tool.shell_output`, `sandbox.decision`, `session.background_tasks_changed`), saturating the renderer. Broadcasts and live persistence are now scheduled only when a live view event actually refreshed the model (`assistant.usage`, `session.usage_info`); auto-refresh snapshots and explicit refreshes still broadcast as before.

### Tests

- 59 tests (added regression tests for SSE lifecycle/policy: cleanup on response close, not request close; only view-refreshing live events request a broadcast; noisy events never rebuild the view).
- Live validation: SSE client receives the initial snapshot, refresh broadcast and the 15 s heartbeat; a headless Chrome page updates its DOM from `En vivo` to `Actualizado` after a `/refresh` push without reloading, stays stable while idle and reports 0 console errors.

## [3.0.1] — 2026-12-22

### Changed

- Removed the muted `solo lectura` / `read-only` pill from the canvas header (main panel). The footer note, the canvas status returned when opening the panel and the read-only behavior are unchanged.

## [3.0.0] — 2026-12-22

Phase 3: throughput (`tk/s`), hardening and public distribution.

### Added

- **Tokens per second (`tk/s`) in the main panel:**
  - `computeThroughput()` in `model.mjs` computes last-call output (`outputTokens / duration`), post-TTFT generation (`outputTokens / (duration − timeToFirstTokenMs)`), prompt/prefill (`inputTokens / timeToFirstTokenMs`) and total (`(input + output) / duration`) rates, plus the session average (`outputTokens / totalApiDurationMs`). Missing, zero, negative or inconsistent timings produce `null` / `—`, never `NaN` or `Infinity`.
  - New **Tokens per second (tk/s)** block in the *Session usage & cache* card, `tk/s` chip in the sticky context strip, last-call duration/TTFT rows, `tk/s` detail rows.
  - History series records keep `outputTps`, `generationTps`, `prefillTps` and `totalTps`; new `tk/s` metric, `tk/s` column in the Table view, `tk/s` in chart tooltips.
  - Full ES/EN copy for all new labels, notes and tooltips.
- **Hardening:**
  - New `http-guard.mjs` with pure, unit-tested route table, timing-safe token authorization, strict preference/query normalization, loopback Host and same-origin Origin checks, body-size limit (`413`) and SSE connection cap (`429`).
  - HTTP `405` with `Allow` for wrong methods, `Permissions-Policy` header, request/header/keep-alive timeouts, and a guarded idempotent server start (`entry.starting`).
  - Atomic preferences write (temp file + rename, fallback direct write); sanitized session ids for evidence/events paths (`safeSessionId`).
  - Live-event handler errors captured instead of thrown into the session emitter; oversized `events.jsonl` lines/carry skipped without unbounded buffering; `timeToFirstTokenMs` added to `session.usage_record` live facts.
  - Evidence folder renamed to `context-detail-evidence`.
- **Distribution:**
  - Public repository layout: extension at repo root (`extension.json`, `extension.mjs`, modules, renderer, tests, sanitized fixture), `README.md` (English) and `README.es.md`, `SECURITY.md`, `LICENSE` (MIT), `CHANGELOG.md`, `.gitignore`, `copilot-extension.json` for gist sharing and a GitHub Actions CI workflow.
  - Test fixture sanitized (demo user paths and a zeroed session id); no personal paths or session ids shipped.
  - Test suite expanded from 41 to **57 tests** (`tests/throughput.test.mjs`, `tests/hardening.test.mjs`).
- Schema `6`, phase `3.0`.

## [2.2.0] — 2026-12-22

- Breakdown-row inner bar and legend in the Context window card (`active.detailBarSegments`).
- Dedicated **MCP servers** row/segment from `kind=mcpServer` attribution entries (clamped inside the messages bucket).
- Tools sub-breakdown (`tools.breakdown`): by server/group, MCP server context, top 8 tools by cost and rest.
- Heaviest messages raised to 24 with role breakdown (`byRole`), role bar and legend.
- `toolTokenCount`, `availableToolCount` and `maxPromptTokens` carried in the history series, Tools view, Tools column, last-call metrics and tooltips.
- Schema `5`, phase `2.2`; 41 tests.

## [2.1.0] — 2026-12-22

- Bilingual ES/EN layer (`i18n.mjs`): static + anchored dynamic templates, model localization on the server (`lang` in view/snapshot), DOM localization in the renderer, `set_lang` action, `/prefer-lang` endpoint and language button; persisted `lang` preference.
- 32 tests.

## [2.0.0] — 2026-12-22

- Read-only incremental `events.jsonl` adapter (`history.mjs`): per-call usage series, cache buckets, session totals reconciled with `usage.getMetrics()`, compactions reconstructed from start/complete events, runtime instruction updates, resumes and shutdowns; disable-history preference.
- Export sanitized snapshot; history card and compactions card.
- 25 tests.

## [1.0.0] — 2026-12-22

- First complete panel: pure model (`model.mjs`), two coherent measurement bases (`window` / `provider`) with switcher and fallbacks, additive families/rows, tools/MCP tree, skills/instructions, usage & cache, preferences (`base`, `history`), SSE live updates and `/context-detail` command.
- 15 tests.

## [0.1.0] — 2026-12-22

- Phase 0 spike: manifest, loopback canvas server with token, read-only RPC probes, sanitized snapshot/evidence, renderer shell and sanitized fixture.
