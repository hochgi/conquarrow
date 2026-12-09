# P116 — MCP OAuth review follow-ups

> **Not a game-rule change.** Follow-up to merged
> [P115](./P115-mcp-oauth-conformance-hardening.md) / issue
> [#170](https://github.com/hochgi/conquarrow/issues/170), from external review
> of [P115 PR #169](https://github.com/hochgi/conquarrow/pull/169). Online-api,
> infra, docs, tests only. No `SPEC.md`, contracts, rules-core, geometry,
> DCR, paid service, or new always-on AWS.

**Status:** spec **awaiting review** until Gilad accepts.
**Depends on:** P115, P92, P93, ADR 0009, ADR 0002.
**Spec:** [mcp-oauth-review](../../spec/mcp-oauth-review/mcp-oauth-review.md),
[core](../../spec/mcp-oauth-review/mcp-oauth-review.core.feature),
[edge cases](../../spec/mcp-oauth-review/mcp-oauth-review.edge-cases.feature),
[SCENARIOS.md](../../spec/mcp-oauth-review/SCENARIOS.md).

## Findings in scope

Every item below is a reviewer-confirmed finding. Online BSSN choices are
recorded here. No finding relies on inventing a SPEC game rule.

1. **Production wiring tests; drop invalid suppressions.** The five
   `mcp-lambda.ts` suppressions are removed: `cimdFetchImpl`, production
   `resolveCimdHost` body, `lookup(..., { all: true })`, `records.map(...)`,
   `metadata.fetch`. A production test suite uses injected `lookup`, `fetch`,
   `resolveHost`, `fetchImpl`, `metadata`, not just scripted `ClientMetadataFetch`.
   It proves `{ all: true }`, address output, `redirect=manual`, `method=GET`,
   `signal`, `CimdFetch` wiring, and `/authorize` reaches `cimd.fetch`. No
   replacement `Stryker disable`. Production leaves are injected at factory
   boundaries; no public contract change.
2. **SSRF address completeness.** Keep P115's refused hosts + add `BlockList`
   CIDR coverage. V4 blocked: `0/8`, `10/8`, `100.64/10`, `127/8`,
   `169.254/16`, `172.16/12`, `192.0.0/24`, `192.168/16`, `198.18/15`,
   `224/4`, `240/4`. V6 blocked: `::`, `::1`, `::ffff:0:0/96`, `64:ff9b::/96`,
   `2002::/16`, `fc00::/7`, `fe80::/10`, `ff00::/8`. Unwrap IPv4-mapped
   forms; reject IPv4-compatible `::a.b.c.d`, NAT64, 6to4, CGNAT, multicast,
   broadcast, reserved, `.local`, `localhost`, invalid + unverifiable addresses.
   Keep lexical + DNS-resolved checks. Tests `it.each`.
3. **DNS rebinding.** Prefer connecting to validated DNS answers, not re-DNS.
   P116 does **not** implement pinned DNS. **Known residual:** checked
   `resolveHost` output + independently re-resolving production `fetch` does not
   close DNS rebinding. Pinned DNS would require `createCimdFetch` pass checked
   `addresses`, production `https.request` custom `lookup`, original `servername`
   + `Host`, TLS checking, non-redirecting GET; any connect-time `lookup` output
   must re-check `addressBlocked`. Documented in `SCENARIOS.md` + packet +
   backlog; never claim closed. No DNS cache or revocation list.
4. **Refresh `invalid_grant`.** `/token grant_type=refresh_token` failures
   unknown / invalid / expired / revoked / mismatched refresh token + corrupt
   stored refresh + invalid stored `hash` + invalid `exp` + invalid `key` +
   missing per-user + missing index return **400 `invalid_grant`**, not 401
   `invalid_token`, unless another specific error such as `invalid_request` or
   `invalid_target` applies. No `WWW-Authenticate`. `unauthorized()`
   remains for `/conquarrow`, Google callback, and any explicitly listed
   non-token 401; **not** refresh token endpoint. Update `mcp-oauth` invariant
   21 + `SCENARIOS.md` diagram 5.
5. **Refresh atomic + crash-safe + orphaned.**
   - `refreshMatch` returns `{ userRaw, sub }`. Current `hash` + `exp` are
     checked; not returned.
   - `refreshTarget` validates `key`, `userHash`.
   - Read per-user + index; validate `hash===digest`, `exp`, `sub`, index key.
   - `newRecord = {hash:sha256(newRefresh), exp:clock+REFRESH_MS, sub}`.
   - **Claim** per-user `key`: `putObject(key, JSON.stringify(newRecord),
     { ifMatch: userRaw })`. `PreconditionFailed` returns `invalid_grant`, no
     second refresh response.
   - Only claimant writes `refresh-index/<newDigest>` `{key}` then removes
     `refresh-index/<oldDigest>`. `oldDigest===newDigest` cannot happen
     (randomBytes refresh token differs; if it did, don't delete new index).
   - Ordering `claim per-user` → `write new index` → `delete old index`.
     Concurrent claimants: one `ifMatch` winner; loser no writes.
   - **Crash safety best possible with `ObjectStore`:** no cross-key atomic
     transaction. Tests inject failures between claim + new-index + old-index.
     We guarantee no double-mint; **old + new** can both briefly exist;
     **old index + per-user old** cannot persist after claim; failure before
     new index means caller has no returned new token; user reauth may be
     required; don't silently claim full atomicity. We don't revert claim.
   - **Orphaned old refresh index:** rotation removes old digest. Expired /
     mismatched refresh can opportunistically delete matching `refresh-index`
     **only when per-user record for that digest exists and its `hash` no
     longer equals digest**? We must not delete current `refresh-index`.
     Simpler safe choice: don't delete on expired/mismatch; **new-login cleanup**:
     `exchangeCode`, before overwriting per-user `mcp-refresh.json`, read
     current raw per-user; if `hash` string `oldDigest`, read matching
     `refresh-index/<oldDigest>`? We can delete `refresh-index/<oldDigest>`
     without reading it if it isn't `newDigest`. Existing `refresh-index`
     `{key}` pointing to this per-user key is safe to delete; if concurrent
     writer has replaced it, delete would race.
     P116 implements **new-login cleanup** + **orphan cleanup in `refresh` only
     when index points to per-user whose `hash` mismatches `digest`.** But
     mismatch request can't find per-user by digest anymore after our new
     index reading. The current P115 `refresh` reads per-user only when index
     exists. A stale `refresh-index/<oldDigest>` can't be found on an
     expired/old request after rotation removes it.
     We can add `exchangeCode` old-index removal.
   - **S3 lifecycle** in P116 covers abandoned orphans independently.
6. **Token `Cache-Control` + `Pragma`.** Every `/token` response, success +
   errors, has `Cache-Control: no-store`, `Pragma: no-cache`. Apply at route
   dispatch wrapper, not only successes. Add scenario assertions. No change to
   non-token responses.
7. **Deploy secret `McpJwtSecret`.** `MinLength: 1`, `ConstraintDescription`.
   Runtime non-whitespace check remains (`MinLength` alone accepts `"   "`;
   CloudFormation `MinLength` stops explicitly passed `''`, CI guard can stop
   unset `McpJwtSecret=`. P116 does not commit a secret.
8. **S3 lifecycle.** `MatchBucket.LifecycleConfiguration`. Prefix rules:
   `conquarrow/oauth/tickets/` expiration 1 day;
   `conquarrow/oauth/codes/` expiration 1 day;
   `conquarrow/oauth/refresh-index/` expiration 31 days. No rule for per-user
   `mcp-refresh.json`. No tag requirement. Infra test.
9. **Docs `awaiting review`.** P116 itself `Status: spec awaiting review`.
   Update shipped P115 packet + `mcp-oauth` + work-packets row only if its
   statement conflicts; historical P115 shipped wording can remain if it
   describes ship-time, but repo says no history. Prefer update **current**
   `docs/spec/mcp-oauth` to P116 truth + packet P115 ship-time status only
   when not contradictory. Specifically P115's shipped wording.
10. **`Stryker` scope.** Remove five `mcp-lambda` + check four `loadCode`
    conditional disables. Current four in `loadCode` are on `challenge`,
    `redirect`, `clientId`, `exp`; `sub` has no P115-added disable in current
    main. Remove `ConditionalExpression` disable on those lines if test
    additions kill both `true` + `false`. Add valid-code wrong-type rows:
    `sub`, `challenge`, `redirect`, `clientId`, `exp`, plus valid `sub`, etc.
    Kill before removing. Never broaden a `Stryker disable`.

## Verification

- `pnpm verify`
- `pnpm test:mutation:changed`
- `pnpm test:mutation:online-api`
- Phase 2 test-kit per `SCENARIOS.md`, phase 4 + phase 5 re-run.
- PR `🤖:`. Packet + spec + `SCENARIOS`. Backlog removes P116 shipped +
  removes issue #170 if all in-scope findings shipped; records **documented
  DNS rebinding residual** or closure accurately. `Closes #170` only if no
  residual left; otherwise link follow-up.
- No accidental placeholder text.
