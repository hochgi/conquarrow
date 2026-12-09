# mcp-oauth — MCP OAuth conformance and hardening

**Packet:** [P115](../../design/packets/P115-mcp-oauth-conformance-hardening.md)
**Issue:** [hochgi/conquarrow#151](https://github.com/hochgi/conquarrow/issues/151)
**Source of truth:** [SPEC.md](../../../SPEC.md) (no game-rule change);
[ADR 0002](../../adr/0002-cheap-async-online.md) online;
[ADR 0009](../../adr/0009-remote-agent-mcp-seat.md) no DCR;
[remote-agent-mcp](../remote-agent-mcp/remote-agent-mcp.md) shipped MCP shape.

**Core:** [mcp-oauth.core.feature](./mcp-oauth.core.feature)
**Edge cases:** [mcp-oauth.edge-cases.feature](./mcp-oauth.edge-cases.feature)
**Message flows:** [SCENARIOS.md](./SCENARIOS.md)

## Purpose

MCP clients need an OAuth authorization server that a CLI can discover,
identify itself with a client-id metadata document (CIMD), complete PKCE, redeem
a one-time code once, receive `expires_in`, and refresh without re-sending
`resource`. The server also needs to refuse malformed or hostile inputs without
500s, keep no replayable expired tickets, bind codes to the original client and
redirect, make redeem single-use under concurrency, look up refresh tokens in
O(1), serve CIMD fetch safely, and fail closed on missing secrets.

This packet changes no game rule. It does not add DCR. It does not weaken P92
OAuth; it corrects and hardens it. `POST /register` stays 404. `MCP_ISSUER`
remains `https://mcp.games.hochgi.com`. `MCP_AUDIENCE` remains
`https://mcp.games.hochgi.com/conquarrow`. `MCP_RESOURCE_METADATA` remains
`https://mcp.games.hochgi.com/.well-known/oauth-protected-resource/conquarrow`.

## Terms

| Term | Meaning |
|---|---|
| **CIMD** | Client-id metadata document. `client_id` is an https URL; the fetched JSON `client_id` equals it; `redirect_uris` lists allowed returns. No DCR. |
| **CLI client** | A command-line or IDE client using CIMD + PKCE S256 + a loopback redirect. No client secret. |
| **ticket** | `conquarrow/oauth/tickets/<ticket>`. Holds `/authorize` details plus `exp`; consumed after Google callback; cannot be replayed through Google. |
| **code** | `conquarrow/oauth/codes/<code>`. One-time, 60-second MCP authorization code, bound to `clientId`, `redirect`, `challenge`, `sub`, `exp`. |
| **PKCE S256** | `code_challenge_method=S256`; `code_challenge = base64url(sha256(code_verifier))`. |
| **resource** | `MCP_AUDIENCE`. Required exactly on `/authorize` and `authorization_code`; optional on `refresh_token`, and if present must equal `MCP_AUDIENCE`. |
| **access token** | HS256 MCP access token. `iss=MCP_ISSUER`, `aud=MCP_AUDIENCE`, `sub`, `iat`, `exp`; lifetime 15 minutes; `expires_in=900`. |
| **refresh token** | Opaque 32-byte hex value; 30-day expiry; stored per user as a SHA-256 `hash`; rotating; looked up through `conquarrow/oauth/refresh-index/<sha256(presented)>`. |
| **refresh index** | `conquarrow/oauth/refresh-index/<hash>` containing `{ key }` pointing at `conquarrow/users/<userHash>/mcp-refresh.json`. |
| **invalid_grant** | 400 `{ "error": "invalid_grant" }`. Bad, expired, consumed, claimed, mismatched, corrupt, unknown, revoked, or unbound authorization codes + refresh tokens. |
| **invalid_client** | 400 `{ "error": "invalid_client" }`. `client_id` cannot be fetched / parsed / validated before CIMD matching, including metadata fetch rejection. Bad `client_id` syntax keeps its existing refusal. |
| **invalid_request** | 400 `{ "error": "invalid_request" }`. Missing required request fields, malformed stored OAuth tickets, malformed form/JSON, invalid `redirect_uri`, incomplete tickets. |
| **unsupported_response_type** | 400 `{ "error": "unsupported_response_type" }`. `response_type` absent or not `code`. |
| **invalid_target** | 400 `{ "error": "invalid_target" }`. `resource` absent/wrong on `authorization_code`; `resource` present but not `MCP_AUDIENCE` on `refresh_token`. |
| **unauthorized** | 401 `invalid_token`. `/conquarrow` access-token failures + Google callback failure; not refresh-token endpoint failures. Refresh-token mismatch / expiry / corrupt / missing / revoked / claimed are `invalid_grant`. |

## Flow

```mermaid
sequenceDiagram
  participant CLI
  participant Mcp as MCP door
  participant Metadata as CIMD fetch
  participant Google
  participant S3
  CLI->>Mcp: GET /cimd/cli-client.json
  Mcp-->>CLI: CLI client metadata
  CLI->>Mcp: GET /authorize response_type=code + client_id + redirect_uri + PKCE + resource
  Mcp->>Metadata: fetch client_id
  Metadata-->>Mcp: CIMD document
  Mcp->>S3: store ticket with exp
  Mcp-->>CLI: continue page
  CLI->>Mcp: GET /authorize/continue
  Mcp->>Google: redirect with PKCE + state
  Google->>Mcp: callback code + state
  Mcp->>Mcp: delete ticket
  Mcp->>S3: store bound one-time code + refresh? no
  Mcp-->>CLI: redirect code + iss + state
  CLI->>Mcp: POST /token authorization_code + client_id + redirect_uri + verifier + resource
  Mcp->>S3: atomic claim + delete code
  Mcp->>S3: write per-user refresh + refresh-index
  Mcp-->>CLI: access_token + refresh_token + expires_in=900
  CLI->>Mcp: POST /token refresh_token + optional matching resource
  Mcp->>S3: read refresh-index + one per-user record
  Mcp->>S3: rotate per-user + refresh-index
  Mcp-->>CLI: access_token + refresh_token + expires_in=900
```

The `Mcp->>S3: store bound one-time code + refresh? no` label intentionally says
no refresh is written until `/token`. Mermaid `;` would need `#59;`; none is
used.

## CIMD served for CLI clients

`GET /cimd/cli-client.json` (no auth) returns:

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

CIMD documents are served only when `MCP_ISSUER` hosts them; the in-repo
artifact is `docs/mcp-oauth/cimd-cli-client.json`. The served document's
`client_id` must equal its own URL. Loopback redirect ports may differ per RFC
8252 §7.3 as implemented by `redirectListed`. A CLI chooses an ephemeral local
port and sends `redirect_uri` matching the listed scheme / host / path. No
client secret is issued. Hosted web clients need a matching https
`redirect_uri` in their own CIMD. DCR-only clients cannot work. Clients that
cannot send `client_id`, `redirect_uri`, `code_verifier`, `resource`, or PKCE
S256 cannot work.

## Client matrix

| Client shape | Supported? | Notes |
|---|---|---|
| OpenCode / Claude Code / Cursor / VS Code-style CLI or IDE with CIMD + PKCE + loopback | Yes, protocol shape | Must use `response_type=code`, `code_challenge_method=S256`, match `client_id`, `redirect_uri`, `resource`, send `code_verifier`, accept `expires_in`. No external-client verification claimed. |
| Hosted `Conquarrow CLI` CIMD at `${MCP_ISSUER}/cimd/cli-client.json` | Yes | Served unauthenticated; `token_endpoint_auth_method=none`. |
| DCR-only clients | No | `/register` is 404; no `registration_endpoint`. ADR 0009. |
| Non-PKCE or `plain` PKCE clients | No | S256 only. |
| `implicit` / `response_type=token` clients | No | `response_type=code` only. |
| Clients omitting `client_id`, `redirect_uri`, `code_verifier`, `resource` | No | Required by this server. Refresh `resource` is the only optional item. |
| Web apps with https `redirect_uri` + CIMD | Protocol-compatible | Their CIMD lists the https `redirect_uri`; no wildcard. |
| Google ID-token-only MCP clients | No | Google ID tokens are not `MCP_ACCESS_TOKEN`s. OAuth `client_id` at `/authorize` is CIMD, not the Google client id. |

## Stored shapes

Ticket (`conquarrow/oauth/tickets/<ticket>`):

```json
{
  "clientId": "https://mcp.games.hochgi.com/cimd/cli-client.json",
  "redirect": "http://127.0.0.1:61762/callback",
  "challenge": "base64url-sha256",
  "resource": "https://mcp.games.hochgi.com/conquarrow",
  "clientState": "client-state-when-sent",
  "googleVerifier": "pkce-for-google-when-continue-ran",
  "exp": 1700000600000
}
```

Code (`conquarrow/oauth/codes/<code>`):

```json
{
  "sub": "google-sub",
  "challenge": "base64url-sha256",
  "redirect": "http://127.0.0.1:61762/callback",
  "clientId": "https://mcp.games.hochgi.com/cimd/cli-client.json",
  "exp": 1700000060000
}
```

Per-user refresh (`conquarrow/users/<userHash>/mcp-refresh.json`):

```json
{ "hash": "sha256-current-refresh", "exp": 1702592000000, "sub": "google-sub" }
```

Refresh index (`conquarrow/oauth/refresh-index/<sha256-current-refresh>`):

```json
{ "key": "conquarrow/users/<userHash>/mcp-refresh.json" }
```

## OAuth conformance map (issue #151)

| # | Requirement | Spec scenarios / diagram paths |
|---|---|---|
| 1 | CIMD fetch failure → 400 `invalid_client` | core `CIMD fetch rejection`; SCENARIOS 1 `alt`; SCENARIOS 6 `alt`. |
| 2 | Bad or expired code → 400 `invalid_grant` | core `bad expired`; SCENARIOS 4 `alt`. |
| 3 | `expires_in` on both token responses | core + SCENARIOS 4/5. |
| 4 | Refresh `resource` optional; matching `resource` accepted; wrong `resource` refused | core + SCENARIOS 5 `alt`. |
| 5 | `response_type=code` checked | core + edge + SCENARIOS 1 `alt`. (`observe` / `move` unknown invite shape pinned, no change.) |
| 6 | Corrupt stored OAuth JSON is 4xx | edge + SCENARIOS 2/3/4 `alt`. |
| 7 | No DCR; client matrix; in-repo + hosted CIMD | `CLI CIMD`, SCENARIOS 8; `docs/mcp-oauth`. No DCR (ADR 0009). |
| 8 | SSRF hardening + injected resolver + `redirect: manual` + timeout + byte cap + resolved-IP check | edge + SCENARIOS 6. |
| 9 | Empty `MCP_JWT_SECRET` fails closed at cold start; template default removed | edge + SCENARIOS 7. |
| 10 | OAuth tickets `exp`, checked, removed; no replay through Google | edge + SCENARIOS 2/3. |
| 11 | Code `client_id` + `redirect_uri` bound; atomic redeem | core + edge + SCENARIOS 4 `alt`. |
| 12 | Refresh O(1) `refresh-index/<sha256>` | core + edge + SCENARIOS 5; implementation tests assert `listPrefix` not called for refresh and only two `get`s. |
| 13 | 60 s timeouts documented because shipped advance needs them; gateway cap noted | `docs/mcp-oauth`, infra template; packet item 13; infra test. |

## Invariants

EARS one-liners. Each maps to at least one component test; protocol diagram
paths are separately test-kit component tests.

1. When `GET /authorize` is called, the system shall reject with **400
   `unsupported_response_type`** unless `response_type` equals `code`, without
   calling CIMD `fetch` or writing `conquarrow/oauth/tickets/*`.
2. When `GET /authorize` has `response_type=code`, an allowed `client_id`, an
   allowed `redirect_uri`, `code_challenge_method=S256`, `code_challenge`, and
   `resource=MCP_AUDIENCE`, the system shall fetch CIMD and, if `client_id`
   and `redirect_uri` are validated, store a ticket containing `clientId`,
   `redirect`, `challenge`, `resource`, `exp`, `clientState` when sent, and
   `googleVerifier` only after `/authorize/continue`.
3. If `deps.metadata.fetch` rejects, then `GET /authorize` shall respond **400
   `invalid_client`** and shall not write a ticket.
4. If `deps.metadata.fetch` returns `!ok`, non-JSON, non-object, `client_id`
   mismatch, or no matching `redirect_uris`, then `GET /authorize` shall refuse
   without writing a ticket. (`!ok` rejection is `invalid_client`; document
   mismatch uses existing `invalid_client` / `invalid_redirect`.)
5. When a CIMD `https` `client_id` URL is fetched, the system shall reject
   before fetch if its hostname is loopback, private, link-local, `0.0.0.0`,
   `::`, `::1`, `.local`, IPv4-mapped private / loopback / link-local, IPv6
   ULA, or IPv6 link-local.
6. When a CIMD `https` `client_id` URL passes hostname checks, the system shall
   resolve its hostname and reject if any returned address is refused or is not
   a valid IP address (`not-an-ip` is unverifiable; online BSSN, not on the
   refusal list).
7. When `createCimdFetch` fetches CIMD, it shall send `redirect: 'manual'`,
   reject any redirect response, abort after `timeoutMs`, reject bodies over
   `maxBytes`, reject non-2xx, reject non-https, and reject lexical + resolved
   refused hosts. Its resolver shall be injected.
8. While `MCP_JWT_SECRET` is missing, empty, or whitespace, `createHandler`
   shall throw at cold start before reading secrets into signer leaves, creating
   S3, creating Google leaves, registering routes, or serving any request. No
   error message shall print the secret. Template `McpJwtSecret` shall not
   default to `''`.
9. When an OAuth ticket is written, the system shall include `exp = clock +
   TICKET_TTL_MS`; `TICKET_TTL_MS = 600000`.
10. If an OAuth ticket is missing, malformed, incomplete, expired, consumed, or
    corrupt, then `/authorize/continue` shall respond **400 `invalid_request`**,
    not 500. Expired tickets shall be deleted.
11. If an OAuth ticket is missing, malformed, incomplete, expired, consumed, or
    corrupt, then `/oauth/callback` shall respond **400 `invalid_request`**,
    not 500. Expired tickets shall be deleted.
12. When `/oauth/callback` has a valid active ticket and Google returns `code`,
    the system shall delete the ticket before exchange; replaying the same
    `state` shall not replay through Google. If Google exchange or verification
    fails, the ticket shall still not remain replayable.
13. When `/oauth/callback` stores a code, it shall store `sub`, `challenge`,
    `redirect`, `clientId`, `exp = clock + 60_000`; `clientId`, `redirect`, and
    `challenge` come from the validated ticket. `clientId` equals the original
    `/authorize` `client_id`. `redirect` equals the original `/authorize`
    `redirect_uri`.
14. When `POST /token` has `grant_type=authorization_code`, it shall reject
    missing `code`, missing `code_verifier`, missing `client_id`, missing
    `redirect_uri`, malformed stored code, unknown code, expired code, consumed
    code, concurrently claimed code, `client_id` mismatch, `redirect_uri`
    mismatch, `code_verifier` mismatch, invalid stored `exp`, invalid stored
    `challenge`, invalid stored `sub`, invalid stored `clientId`, invalid stored
    `redirect`. It shall reject **400 `invalid_grant`** for
    authorization-grant failures above. Missing request fields are **400
    `invalid_request`**. `clientState`, when present on the original ticket, is
    ticket-only; it is not stored on the code.
15. `client_id` on token shall equal stored `clientId`. `redirect_uri` on token
    shall equal stored `redirect`. `s256(code_verifier)` shall equal stored
    `challenge`. `clock < exp`. No attempt shall redeem a code that does not
    match. Failed verification on an unclaimed valid code shall not redeem it.
16. `resource` on `authorization_code` shall equal `MCP_AUDIENCE`. `resource`
    on `refresh_token` shall be omitted or equal `MCP_AUDIENCE`. Wrong
    `resource`, or `resource` absent on `authorization_code`, shall be **400
    `invalid_target`**. Wrong `resource`, when present on `refresh_token`,
    shall be **400 `invalid_target`**.
17. When `exchangeCode` claims a valid code, it shall `putObject(key, '', {
    ifMatch: raw })`; `PreconditionFailed` shall return **400 `invalid_grant`**.
    Only the claimant shall `delete`. Two concurrent redeems shall produce
    exactly one success. No new `ObjectStore` method shall be added.
18. When `exchangeCode` succeeds, the system shall delete the code, write
    per-user `mcp-refresh.json`, write `refresh-index/<sha256(newRefresh)>`,
    respond `{ access_token, refresh_token, token_type: 'Bearer', expires_in:
    900 }`. It shall not include email / invite token / refresh id in access
    claims.
19. When `POST /token` has `grant_type=refresh_token`, it shall require a
    non-empty string `refresh_token`, shall not require `resource`, shall
    reject present wrong `resource`, shall read `sha256(presented)` index, and
    shall read at most one `mcp-refresh.json`. It shall not call
    `listPrefix('conquarrow/users/')`. It shall not scan or sort user keys. It
    shall not read unrelated `mcp-refresh.json` files. Corrupt unrelated stored
    objects shall not break refresh.
20. When a refresh token matches an unexpired per-user record, it shall rotate:
    claim per-user `mcp-refresh.json` with `ifMatch:userRaw`, then write
    `refresh-index/<sha256(newRefresh)>`, then delete `refresh-index/<oldHash>`;
    per-user `hash`, `exp`, `sub` are `hash=sha256(newRefresh)`,
    `exp=clock+30d`, `sub`; respond `expires_in=900`; reject the previous
    refresh token. `sub = stored.sub` when a string, otherwise `userHash`.
    `userHash = key.split('/')[2]`, checked. `oldHash === digest`.
21. If refresh `stored.hash !== digest`, `stored.exp` is not a number, `clock
    >= exp`, `sub` handling would invent data, `key` shape is wrong, index is
    missing, index is corrupt, per-user object is missing, per-user object is
    corrupt, or `key` does not name `conquarrow/users/…/mcp-refresh.json`, then
    the system shall respond **400 `invalid_grant`** and shall not wipe current
    hash. `PreconditionFailed` on claim returns `invalid_grant`. No
    `WWW-Authenticate`. If `sub` is not a string, `sub = userHash` (existing
    fallback), not rejection.
22. When `GET /cimd/cli-client.json` is called without auth, the system shall
    return the in-repo CLI CIMD document `client_id =
    MCP_ISSUER + /cimd/cli-client.json`, `token_endpoint_auth_method=none`,
    `response_types=[code]`, `grant_types=[authorization_code,
    refresh_token]`, PKCE-compatible `redirect_uris`, no secret.
23. `docs/mcp-oauth` shall document no DCR, client matrix, CIMD, PKCE, resource,
    `response_type`, `client_id`, `redirect_uri`, `code_verifier`, `expires_in`,
    `invalid_grant`, refresh `resource`, which clients can / cannot work, and
    in-repo + hosted CIMD. ADR 0009 no-DCR shall remain cited.
24. `MoveFunction` and `McpFunction` shall document that `Timeout: 60` is kept
    although API Gateway caps requests at 30 s; `ADVANCE_BUDGET_MS` = 20 s and
    remaining-time checkpointing bound work; lowering Move would undo
    advance-progress; gateway may time out first; choice is deliberate.
25. Corrupt stored JSON in `continueAuthorize`, `oauthCallback`, `exchangeCode`,
    `refresh`, refresh-index reads shall not throw `SyntaxError` to caller.
    `JSON.parse` on inbound request bodies remains guarded. No corrupt object
    shall cause a 500.
26. `/authorize`, `/authorize/continue`, `/oauth/callback`, `/token`,
    `/cimd/cli-client.json`, `/register`, `/conquarrow`, discovery, legal moves,
    OAuth success + failure + `alt` / `opt` / `par` diagram paths shall behave
    as SCENARIOS.md draws.
27. No DCR shall be added. No `SPEC.md` game-rule change shall be made. No
    contracts / rules-core / geometry change shall be made. No paid service or
    always-on AWS shall be added.

## Counts

- Gherkin scenarios: core 12, edge cases 46, total 58 (outlines expanded;
  counted at phase 2).
- SCENARIOS.md diagrams: 9; diagram paths incl. every `alt`, `opt`, `par`:
  **60** component tests at phase 2. No `par`.
- EARS invariants: 27 (one test per invariant where expressible; protocol
  paths separately).
- BSSN / ADR notes in packet: `TICKET_TTL_MS=600000`, refresh index key,
  `CIMD_TIMEOUT_MS=5000`, `CIMD_MAX_BYTES=65536`, CLI CIMD path, 60 s timeout
  rationale. No `SPEC.md` §11. No escalation.
