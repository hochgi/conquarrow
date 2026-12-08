# Conquarrow MCP OAuth

Conquarrow's remote MCP server uses OAuth authorization code + PKCE. It does
**not** use Dynamic Client Registration (DCR); see
[ADR 0009](../adr/0009-remote-agent-mcp-seat.md). There is no client secret.

## Server facts

- `MCP_ISSUER`: `https://mcp.games.hochgi.com`
- Protected resource / `resource`: `https://mcp.games.hochgi.com/conquarrow`
- `MCP_RESOURCE_METADATA`:
  `https://mcp.games.hochgi.com/.well-known/oauth-protected-resource/conquarrow`
- Authorization endpoint: `https://mcp.games.hochgi.com/authorize`
- Token endpoint: `https://mcp.games.hochgi.com/token`
- Protected-resource metadata:
  `GET /.well-known/oauth-protected-resource/conquarrow`
- Authorization-server metadata: `GET /.well-known/oauth-authorization-server`
- `client_id_metadata_document_supported: true`
- `code_challenge_methods_supported: ["S256"]`
- `response_types_supported: ["code"]`
- `grant_types_supported: ["authorization_code", "refresh_token"]`
- `token_endpoint_auth_methods_supported: ["none"]`
- no `registration_endpoint`; `POST /register` and `GET /register` are 404

## What a CLI client must send

1. `GET /authorize` query:
   - `response_type=code`
   - `client_id`: https URL of a CIMD document. The document's `client_id` must
     equal this URL; its `redirect_uris` must list your `redirect_uri`.
   - `redirect_uri`: your callback. A listed loopback `127.0.0.1`, `localhost`,
     or `::1` callback may use any port when scheme / host / path match. Other
     callbacks need an exact listed https `redirect_uri`.
   - `code_challenge`: `base64url(sha256(code_verifier))`
   - `code_challenge_method=S256`
   - `resource=https://mcp.games.hochgi.com/conquarrow`
   - `state` (optional but recommended); if sent non-empty it is returned.
2. Follow the served continue page to `/authorize/continue`.
3. Receive Google callback to your `redirect_uri` with `code`, `iss`, and
   original `state`. Redeem `code`.
4. `POST /token` form or JSON:
   - `grant_type=authorization_code`
   - `code`
   - `code_verifier`
   - `client_id` matching `/authorize`
   - `redirect_uri` matching `/authorize`
   - `resource=https://mcp.games.hochgi.com/conquarrow`
5. Success returns `access_token`, `refresh_token`, `token_type="Bearer"`, and
   `expires_in=900`. Access tokens last 15 minutes.
6. `POST /token` refresh:
   - `grant_type=refresh_token`
   - `refresh_token`
   - `resource`, **optional**; when present it must equal
     `https://mcp.games.hochgi.com/conquarrow`
   Success returns a new `access_token`, new `refresh_token`, `token_type`, and
   `expires_in=900`. The previous refresh token stops working.
7. Call `POST /conquarrow` with `Authorization: Bearer <access_token>`. A Google
   ID token is not an MCP access token. Bad, expired, consumed, mismatched,
   malformed, or concurrently claimed authorization codes are `invalid_grant`,
   400. `invalid_request`, `invalid_target`, `unsupported_grant`, and
   `unsupported_response_type`, 400, are separate request-shape errors.

## Hosted CIMD for CLI clients

A ready-made Conquarrow CLI CIMD is served at:

`GET https://mcp.games.hochgi.com/cimd/cli-client.json`

In-repo artifact: [cimd-cli-client.json](./cimd-cli-client.json).

```json
{
  "client_id": "https://mcp.games.hochgi.com/cimd/cli-client.json",
  "client_name": "Conquarrow CLI",
  "redirect_uris": [
    "http://127.0.0.1/callback",
    "http://localhost/callback",
    "http://[::1]/callback"
  ],
  "token_endpoint_auth_method": "none",
  "grant_types": ["authorization_code", "refresh_token"],
  "response_types": ["code"]
}
```

Use `client_id=https://mcp.games.hochgi.com/cimd/cli-client.json`. Bind a
local server on an ephemeral port at `127.0.0.1`, `localhost`, or `::1`, send
`redirect_uri=http://127.0.0.1:<port>/callback` (or `localhost` / `[::1]`), and
use PKCE S256. No client secret is issued. The in-repo artifact is for
deployment of the hosted route; no external CLI verification is claimed.

## Client matrix

| Client | Works? | Requirement |
|---|---|---|
| Conquarrow CLI using hosted `cimd-cli-client.json` | Yes | Hosted CIMD route; loopback callback; PKCE S256; no secret. |
| OpenCode / Claude Code / Cursor / VS Code-style CLI or IDE | Protocol-compatible | Its CIMD must list your `redirect_uri`; use CIMD + PKCE S256 + `response_type=code`. No external verification claimed. |
| DCR-only clients | No | No `/register`; no `registration_endpoint`. |
| Non-PKCE or `plain` PKCE clients | No | `S256` only. |
| `implicit`, `token`, `id_token`, `code id_token`, other `response_type` | No | `response_type=code`. |
| Clients omitting `client_id`, `redirect_uri`, `code_verifier`, matching `resource`, `client_id`, `redirect_uri`, `code_challenge`, `resource` | No | Required. Only refresh `resource` is optional. |
| Web apps | Conditional | CIMD + matching https `redirect_uri` in `redirect_uris`; no wildcard. |
| Google ID-token-only clients | No | Conquarrow MCP uses its own OAuth; Google is upstream for user sign-in. |

## Security notes

- `/authorize` requires an https `client_id` URL with a path; loopback, private,
  link-local, local, IPv4-mapped, ULA, link-local, `0.0.0.0`, `::`, `::1`
  metadata hosts are refused.
- CIMD fetch is hardened: `redirect=manual`, no redirect following, timeout,
  byte cap, lexical + resolved-IP checks, non-2xx rejection. CIMD fetch
  failure, malformed CIMD, `client_id` mismatch, or `redirect_uri` mismatch
  refuse authorization; CIMD fetch failure is `invalid_client`.
- OAuth tickets and authorization codes expire; tickets last 10 minutes; codes
  last 60 seconds. Stored OAuth JSON that is malformed is a 4xx, not a 500.
- Authorization codes are one-time, bound to `client_id`, `redirect_uri`, PKCE
  `challenge`, `sub`, `exp`, and redeemed atomically. `client_id` /
  `redirect_uri` at token must match `/authorize`. `code_verifier` must match
  `code_challenge`.
- Refresh tokens rotate. Server stores per-user `mcp-refresh.json` plus an
  O(1) `conquarrow/oauth/refresh-index/<sha256(refresh-token)>`. Corrupt
  unrelated user objects cannot break refresh.
- `MCP_JWT_SECRET` must be non-empty at cold start; otherwise MCP Lambda fails
  closed. Do not commit secrets.

## Lambda note

`MoveFunction` and `McpFunction` keep `Timeout: 60` in `infra/template.yaml`.
API Gateway caps requests at 30 s; `ADVANCE_BUDGET_MS` is 20 s; shipped
advance-progress checkpointing relies on the longer Lambda invocation. The
gateway may return 504 first. Lowering `MoveFunction` to ≤29 would undo shipped
advance-progress; the documented choice is to keep 60 and state the residual.
