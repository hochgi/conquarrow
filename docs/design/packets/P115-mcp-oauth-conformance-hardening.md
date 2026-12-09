# P115 — MCP OAuth conformance and hardening

> **Not a game-rule change.** Online-api MCP OAuth only. No `SPEC.md` edit.
> No contracts, rules-core or geometry change. No new always-on AWS. No paid
> service. No DCR (ADR 0009 keeps dynamic client registration out). Breaking
> changes are allowed: there are no external clients to keep.

**Status:** spec. **Depends on:** P92, P93, P95, P98, ADR 0009, ADR 0002.
**Issue:** [#151](https://github.com/hochgi/conquarrow/issues/151) (`[08] MCP
OAuth conformance and hardening`, split into 08a protocol + 08b security in the
issue; shipped as one packet because no shipped-packet conflict and no
substantial unexpected cost).
**Spec:** [mcp-oauth](../../spec/mcp-oauth/mcp-oauth.md),
[core](../../spec/mcp-oauth/mcp-oauth.core.feature),
[edge cases](../../spec/mcp-oauth/mcp-oauth.edge-cases.feature),
[SCENARIOS.md](../../spec/mcp-oauth/SCENARIOS.md).

## Symptom

A re-verification of issue #151 on `main` @ `5114982` (2026-12-07) found all
13 items still open. The OAuth/token code has not changed since `086da51`; only
line numbers moved. The MCP OAuth door needs protocol-conformance fixes
(RFC 6749 / RFC 8707) and security hardening (SSRF, fail-closed secret,
ticket/code lifetime, atomic redeem, refresh lookup). One user-visible result:
CLI clients have a documented protocol shape and a hosted CIMD; clients no
longer see a 500 where a 4xx `invalid_client` / `invalid_grant` /
`invalid_request` is required.

## Scope

Packet `P115`. Protocol delivery: `docs/spec/mcp-oauth/SCENARIOS.md`, one
`@hochgi/test-kit` component test per diagram path including every `alt`,
`opt`, `par`. `pnpm verify`, `pnpm test:mutation:changed`,
`pnpm test:mutation:online-api`. The package already has `@hochgi/test-kit`,
`@hochgi/test-kit-mock`; no new test-kit dependency.

### In scope (all 13 items from issue #151)

#### 08a — protocol

1. **CIMD fetch failure is `invalid_client`.** `/authorize` catches rejection
   from `deps.metadata.fetch(client_id)`, `!ok`, DNS failure, timeout, byte-cap
   overflow, redirect refusal, and the lambda's `metadata fetch failed`, and
   returns **400 `invalid_client`**. It does not write an OAuth ticket. JSON
   parse failure already returns `invalid_client`. CIMD *document* mismatches
   (`client_id`, `redirect_uris`, requested `redirect_uri`) stay on their
   existing `invalid_redirect` / `invalid_client` refusal paths; this item does
   not rename them.
2. **Bad or expired authorization code is `invalid_grant`.** `exchangeCode`
   returns **400 `invalid_grant`** (not 401 `invalid_token`) when `code` is
   unknown, malformed stored content, expired, already redeemed, claimed by a
   concurrent redeem, PKCE `code_verifier` mismatch, `client_id` mismatch, or
   `redirect_uri` mismatch. Missing `code` / `code_verifier` stay
   **400 `invalid_request`**. `code_verifier` failure must not redeem the code.
   The same `unauthorized()` helper stays for `/conquarrow`, `/oauth/callback`
   Google failures; refresh token-endpoint failures use `invalid_grant` (P116).
3. **`expires_in`.** Both `authorization_code` and `refresh_token` success
   responses include `expires_in: 900` (`ACCESS_MS / 1000`), numeric seconds.
   Access tokens remain 15 minutes.
4. **Refresh `resource` is optional.** RFC 8707 `resource` on
   `grant_type=refresh_token` may be omitted. If present it must equal
   `MCP_AUDIENCE`, else **400 `invalid_target`**. `resource` remains required
   and exactly `MCP_AUDIENCE` for `authorization_code`. `resource` checks no
   longer run before the refresh grant branch.
5. **`response_type=code`.** `/authorize` requires query `response_type=code`.
   Missing or wrong `response_type` returns **400 `unsupported_response_type`**
   and does not fetch CIMD or write a ticket. (`observe` / `move` on an unknown
   but well-formed invite still returns `stop:not-seated`, not `bad-handle`;
   `bad-handle` remains for a handle `handleOf` cannot extract. Issue wording
   noted this current shape; this packet pins it. No `observe` / `move`
   contract change.)
6. **Corrupt stored OAuth JSON is a 4xx, not a 500.** `continueAuthorize`,
   `oauthCallback`, `exchangeCode`, `refresh`, and the refresh-index reads parse
   stored JSON through guarded parsing (`loadTicket`, `loadCode`,
   `refreshTarget`, `refreshMatch`, plus ticket/code reads in `continue` /
   `callback`). Corrupt / non-object / `null` / malformed JSON returns
   **400 `invalid_request`** on ticket flows, **400 `invalid_grant`** on
   `exchangeCode`, and **400 `invalid_grant`** on refresh. No path lets
   `JSON.parse` throw to the caller. Valid other stored objects are unaffected.
7. **Docs + hosted CIMD for CLI clients.** `GET /cimd/cli-client.json` serves
   an in-repo hosted CLI client-id metadata document on `MCP_ISSUER`. The
   document `client_id` equals `${MCP_ISSUER}/cimd/cli-client.json`, lists
   loopback `redirect_uris` for `127.0.0.1`, `localhost`, and `::1`, uses PKCE
   S256-compatible clients, and needs no client secret. `docs/mcp-oauth.md`
   (moved here as `docs/mcp-oauth/README.md` in implementation if preferred)
   records: **no DCR** (ADR 0009), required `response_type=code`, `S256`,
   `resource=MCP_AUDIENCE`, `client_id`, `redirect_uri`, `state`, token
   `client_id` + `redirect_uri` binding, `expires_in`, refresh `resource`
   optionality, `invalid_grant`, CIMD hosting, and a **client matrix**:
   OpenCode / Claude Code / Cursor / VS Code-style CLI or IDE clients using
   CIMD + PKCE + loopback redirect can work; DCR-only clients cannot; web
   clients need an allowlisted https `redirect_uri` + hosted CIMD; non-PKCE
   or `plain` clients cannot; Google ID tokens are not MCP access tokens;
   clients must send `client_id`, `redirect_uri`, `code_verifier`, matching
   `resource`, and use the returned `expires_in`. No external client's support
   is claimed beyond protocol shape.

#### 08b — security

8. **CIMD fetch is hardened.** The lambda `metadata.fetch` uses a new thin
   injected leaf `createCimdFetch`, not bare `fetch`. Required leaf options:
   `fetchImpl`, `resolveHost`, `timeoutMs`, `maxBytes`. Requests use
   `redirect: 'manual'`, reject any redirect response, abort after one
   `timeoutMs` budget for the entire operation (DNS + fetch + body), reject
   bodies over `maxBytes`, reject non-2xx, reject non-https,
   reject lexical refused hosts, and reject any resolved IP address for which
   `isRefusedMetadataHost` is true (loopback, private, link-local, `0.0.0.0`,
   `::`, `::1`, `.local`, IPv4-mapped private/loopback/link-local, IPv6
   ULA/link-local). A resolved value that is not a valid IP (`not-an-ip`) is
    unverifiable, so the leaf rejects it and does not fetch. The resolver is
    injected in tests; production uses
   `dns.lookup(hostname, { all: true })`. The existing `isRefusedMetadataHost`
   guard in `mcp-door` remains and is shared. No following redirects. No DNS
   rebinding mitigation beyond the requirement's resolved-IP check. Defaults:
   `CIMD_TIMEOUT_MS = 5_000`, `CIMD_MAX_BYTES = 64 * 1024`. These are online
   BSSN limits, recorded here; failure maps to `invalid_client` at `/authorize`.
9. **Empty `MCP_JWT_SECRET` fails closed at cold start.** `createHandler`
   throws before building any leaves when `MCP_JWT_SECRET` is absent, empty, or
   only whitespace; no request is served with HS256 key `''`. `mcp-lambda`
   never uses `?? ''`. `infra/template.yaml` `McpJwtSecret` loses
   `Default: ''`; deployment must supply a non-empty secret. No placeholder
   secret is committed. The check is tested with an injected env; no secret is
   printed. (`readEntryEnv` is not used for this value; direct env read stays.)
   The pre-existing `McpJwtSecret` `NoEcho: true` stays.
10. **OAuth tickets expire, are validated, and are removed.**
    `conquarrow/oauth/tickets/<ticket>` records written by `/authorize` gain
    `exp = clock + TICKET_TTL_MS`, `TICKET_TTL_MS = 10 * 60 * 1000`. Choice is
    online BSSN (RFC 6749 leaves intermediate ticket lifetime to us); it is
    shorter than nothing-in-store-forever and longer than our 60 s codes. The
    ticket retains `clientId`, `redirect`, `challenge`, `resource`, `clientState`
    (when sent), `googleVerifier` (once `/authorize/continue` runs).
    `/authorize/continue` rejects missing, malformed, expired, or incomplete
    tickets with **400 `invalid_request`**; expired tickets are deleted.
    `/oauth/callback` rejects missing, malformed, expired, or incomplete
    tickets with **400 `invalid_request`**; expired tickets are deleted. On a
    well-formed callback, the ticket is read and then **deleted** before
    Google exchange / code storage, preventing replay through Google. Failed
    Google exchange still cannot leave a replayable ticket. Our 60 s
    `conquarrow/oauth/codes/*` are separate and remain one-time. No sweeper is
    added for never-visited expired tickets (out of scope; S3 lifecycle can
    handle it); this packet stops replay.
11. **Authorization codes bind `client_id` + `redirect_uri`, and redeem
    atomically.** `oauthCallback` reads `clientId` from the validated ticket
    and stores it on `conquarrow/oauth/codes/<ours>`. `oauthCallback` stores
    `redirect`, `challenge`, `sub`, `exp`, `clientId`. `/token`
    `authorization_code` requires `client_id` and `redirect_uri`; both must
    match the stored `clientId` and `redirect`. Mismatch returns
    **400 `invalid_grant`** and does not redeem. `client_id` must equal the
    original `/authorize` `client_id`; `redirect_uri` must equal the original
    `/authorize` `redirect_uri`. `code_verifier`, `exp`, `challenge`, `sub`
    checks stay. **Single-use is atomic:** `exchangeCode` reads `raw`, validates
    the stored record + verifier + bindings + expiry, then claims the code by
    `putObject(key, '', { ifMatch: raw })`; `PreconditionFailed` returns
    `invalid_grant`. Only the claimant `delete`s. The current read→check→delete
    order is replaced. No new `ObjectStore` method. `resource` remains checked
    as `MCP_AUDIENCE`, which was checked at `/authorize`. Two concurrent
    redeems of the same valid code produce exactly one success. Wrong-client /
    wrong-redirect / wrong-verifier attempts on an unclaimed valid code do not
    redeem it. Corrupt code content returns `invalid_grant`, not 500. (The
    existing form-encoded + JSON tests remain; tests that seeded codes without
    `clientId` / `redirect_uri` matching are corrected, not weakened. The
    existing test named *A form-encoded token request redeems the code* gains
    matching `client_id` / `redirect_uri`; no test asserts a seeded valid code
    without client binding.)
12. **Refresh lookup is O(1) by token hash.** Per-user
    `conquarrow/users/<userHash>/mcp-refresh.json` remains the rotated refresh
    record `{ hash, exp, sub }`. New sibling `conquarrow/oauth/refresh-index/`
    (not `conquarrow/users/`) holds `<sha256(presented-refresh-token)>` keys:
    `conquarrow/oauth/refresh-index/<hash>` containing JSON `{ key }`, where
    `key` is the per-user `mcp-refresh.json` object key. On
    `exchangeCode`, write per-user + `refresh-index/<sha256(newRefresh)>`. On
    refresh success, read exactly one `getObject(refresh-index/<digest>)`, then
    exactly one `getObject(stored.key)`; no `listPrefix('conquarrow/users/')`,
    no per-user scan, no `sort`. Validate `key` shape `conquarrow/users/…/
    mcp-refresh.json`, `hash === digest`, `exp`, `sub`. Rotation deletes
    `refresh-index/<old-hash>`, overwrites per-user `{ hash: sha256(newRefresh),
    exp, sub }`, writes `refresh-index/<sha256(newRefresh)>`. Order: claim
    per-user `ifMatch` → write new `refresh-index` → remove old
    `refresh-index`. The previous token's index entry is removed; per-user
    `hash` always names the current token. Mismatch / expired / corrupt /
    missing returns **400 `invalid_grant`**; it does not wipe current hash.
    `expires_in` is added. Corrupt *other* user refresh
    objects are never read. Corrupt *other* `mcp-refresh.json` objects under
    `conquarrow/users/` no longer break refresh. `sub` remains the Google
    `sub`, not merely `userHash`. The `mcp-refresh.json` legacy scan fallback
    is not kept.
13. **Lambda timeouts.** `MoveFunction.Timeout` and `McpFunction.Timeout` stay
    **60 s**, because shipped `advance-progress` requires Lambda timeout 60 s
    with its in-request 20 s bound + remaining-time gate, and lowering the
    shared Move Lambda would undo that shipped packet. Document in
    `infra/template.yaml` beside both `Timeout: 60` lines: **API Gateway HTTP
    APIs cap a request at 30 s; MCP requests are bounded in-app by
    `ADVANCE_BUDGET_MS` = 20 s; Move requests rely on `ADVANCE_BUDGET_MS` +
    `remainingMs` checkpointing; Lambda 60 s is deliberately above the gateway
    cap to let in-flight work checkpoint / complete locally, and the gateway
    may return 504 first; the residual mismatch is documented, not silently
    changed.** Documentation satisfies issue #151 item 13's "document why 60
    is kept" branch. No AWS change. `Globals.Timeout` stays 10; only the two
    shipped 60 s overrides are documented. (McpFunction itself has no new
    unbounded CIMD path after item 8.)

### Protocol corrections to shipped P92 text

The P92 remote-agent-mcp shipped baseline said refresh mismatch is 401, no
`expires_in`, no `client_id` / `redirect_uri` token binding, refresh requires
`resource`, and refresh scans `mcp-refresh.json`. P115's packet/spec amend
those online details; P116 updates refresh `invalid_grant`, atomic + ordered
rotation, and `Cache-Control` + `Pragma`. `SPEC.md` is untouched.
Existing P92 tests are corrected only where P115 changes the pinned behaviour;
no P92 test is weakened to hide a regression.

### Out of scope

- DCR `/register` support (ADR 0009 says no; route stays 404; metadata stays
  no `registration_endpoint`).
- Moving advance to an async worker (ADR 0011 backlog).
- Game rules, contracts, rules-core, geometry, renderer, BYOK.
- Revocation lists, token-family cascades, refresh-token reuse response,
  refresh `resource` requirement removal beyond RFC 8707, DNS pinning /
  custom DNS agent (P116 documents known rebinding residual), `fetch` redirect following,
  CIMD re-fetch caches, expired-ticket sweeper, CIMD *document* schema beyond
  `client_id` + `redirect_uris`, web session changes, Google scopes changes,
  secret rotation, CloudFormation deployment.
- `SPEC.md` §11. No game-rule gap; online BSSN choices above are recorded.

## Escalate

None. No SPEC.md game-rule gap. No substantial unexpected cost. No big
behavioural shift versus SPEC.md, ADR 0002, ADR 0009, P92/P93/P95/P98, or
advance-progress. OAuth protocol hardening is explicitly in scope for issue
#151. We record choices, not ask. **In-repo + route-served CIMD ships; an
externally *hosted* CIMD URL is served by `MCP_ISSUER` once `McpApi` is
deployed; this run opens no AWS changes.** We do not claim external CLI
client verification.
