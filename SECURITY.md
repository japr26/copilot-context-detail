# Security policy and security model

## Reporting a vulnerability

Please report security issues privately through the repository's **Security → Report a vulnerability** (GitHub private vulnerability reporting). Do not open a public issue for an unpatched vulnerability.

Include the affected version, a minimal reproduction and impact. This is a local, read-only extension with no backend; no credentials or telemetry are collected.

## Supported versions

| Version | Supported |
| --- | --- |
| 3.x | Yes |
| < 3.0 | No |

## Security model

- **No network egress / no model calls.** The extension never calls a model or an external service. It reads local session RPCs, live session events and the local `events.jsonl` log.
- **Read-only by design.** It never modifies the repository, the session events file or the session state beyond its own evidence folder (`context-detail-evidence` under the session's `files/` directory).
- **Local canvas only.** The HTTP server binds to `127.0.0.1` on an OS-assigned port. It serves the canvas iframe, static assets, JSON state, SSE and preference/export endpoints.
- **Token authentication.** Every non-asset endpoint requires the random 24-byte hex token created per canvas instance, passed as `?token=…` or `x-context-detail-token`. Comparison uses `crypto.timingSafeEqual` after a length check.
- **Request validation.** Requests must target a known route and method (`404`/`405`), carry a loopback `Host` header (`127.0.0.1:<port>` or `localhost:<port>`), pass a same-origin `Origin` check when an `Origin` header is present on non-GET requests, and stay below the body-size limit (`413`). Extra SSE subscriptions beyond 16 are rejected (`429`).
- **Browser hardening headers.** Canvas responses send `Content-Security-Policy` (`default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none'`), `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store` and `Permissions-Policy` disabling camera, microphone, geolocation and payment.
- **Static assets** (`/app.css`, `/app.js`, `/i18n.js`) are served without a token because the iframe's `<link>`/`<script>` requests do not carry the query token. They contain only the UI code, never session data.
- **SSE lifecycle.** Event streams stay registered while the HTTP response is open (heartbeat every 15 s) and are released on the response's `close`/`error`; snapshots are only pushed when the live view actually changed, coalesced with a 150 ms debounce, so rapid tool/hook events cannot flood the canvas.
- **Rendered safely.** The renderer builds DOM with `textContent` and SVG nodes; it never uses `innerHTML`, `eval` or inline scripts. CSP blocks everything else.
- **Sanitized output.** Evidence and RPC payloads are sanitized with a depth/array/key/string limit, secret-named keys are replaced with `[redacted]`, URL `token=` values are scrubbed, and `events.jsonl` extraction is whitelist-only: it never keeps message bodies, compaction summaries, instruction content, tool arguments or request IDs.
- **Preferences** are parsed and normalized strictly (`base`: `window`|`provider`, `history`: boolean, `lang`: `es`|`en`) and written atomically (temp file + rename, with direct-write fallback).
- **Session paths** used for evidence and `events.jsonl` are built from a sanitized session id (`[A-Za-z0-9_-]`, max 80 characters) to prevent path traversal.

## Out of scope

- The security of the host GitHub Copilot app, its extension runtime or the `@microsoft/copilot-sdk` resolver.
- Confidentiality of data deliberately exported by the user from the evidence folder (`snapshot.json`).
- Attacks requiring local code execution with the user's filesystem permissions.
