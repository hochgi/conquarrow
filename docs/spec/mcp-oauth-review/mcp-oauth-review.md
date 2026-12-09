# mcp-oauth-review — P116 OAuth review follow-ups

**Packet:** [P116](../../design/packets/P116-mcp-oauth-review-followups.md)
**Issue:** [#170](https://github.com/hochgi/conquarrow/issues/170)
**Source:** [P115 mcp-oauth](../mcp-oauth/mcp-oauth.md),
[P115 SCENARIOS](../mcp-oauth/SCENARIOS.md), merged P115 PR #169.
**Core:** [mcp-oauth-review.core.feature](./mcp-oauth-review.core.feature)
**Edge:** [mcp-oauth-review.edge-cases.feature](./mcp-oauth-review.edge-cases.feature)
**Flows:** [SCENARIOS.md](./SCENARIOS.md)

**Status:** spec **awaiting review** until Gilad accepts.

No `SPEC.md` game rule. Online BSSN only. No contracts/rules-core/geometry.
No DCR. No test weakening. No paid service. No new always-on AWS.

## Purpose

Close confirmed P115 reviewer findings with test-derivable behaviour. P116 does
not weaken P115; it amends current `mcp-oauth` docs + tests + implementation
for protocol security + correctness.

## Terms

| Term | Meaning |
|---|---|
| `invalid_grant` | 400 `{error:'invalid_grant'}`. Bad, invalid, expired, revoked, mismatched, corrupt, claimed, consumed token/grant. |
| `invalid_request` | 400 request-shape error. |
| `invalid_target` | 400 `resource` error. |
| `unauthorized` | P115 401 `invalid_token`, only remaining non-token + non-refresh + Google callback uses. |
| `userRaw` | Current `mcp-refresh.json` body read before claim. |
| `oldDigest` | `hash` in `userRaw`, which equals `sha256(presented)` on a valid refresh. |
| `newDigest` | `sha256(newRefresh)`. |
| `claim` | `putObject(key,newRecord,{ifMatch:userRaw})`, conditional overwrite. |
| `refresh-index` | `conquarrow/oauth/refresh-index/<digest>` `{key}`. |

## Flow

```mermaid
sequenceDiagram
  participant CLI
  participant Mcp as MCP door
  participant S3 as ObjectStore
  CLI->>Mcp: POST /token grant_type=refresh_token
  Mcp->>S3: get refresh-index + per-user
  alt invalid expired mismatch corrupt
    Mcp-->>CLI: 400 invalid_grant
  else valid
    Mcp->>S3: claim per-user ifMatch userRaw
    alt claim PreconditionFailed
      Mcp-->>CLI: 400 invalid_grant
    else claimant
      Mcp->>S3: put refresh-index new
      Mcp->>S3: delete refresh-index old
      Mcp-->>CLI: access_token + refresh_token + expires_in=900
    end
  end
```

Every `/token` response incl. `alt` carries `Cache-Control: no-store`, `Pragma:
no-cache`. Any literal `;` inside mermaid would be `#59;`; none appears.

## Invariants

### Token cache + responses

1. When `POST /token`, the system shall respond `Cache-Control: no-store`.
2. When `POST /token`, the system shall respond `Pragma: no-cache`.
3. `/token` `Cache-Control` + `Pragma` shall apply on `authorization_code` +
   `refresh_token`, success + `invalid_request` + `invalid_grant` +
   `invalid_target` + `unsupported_grant` + `invalid_token` + `invalid_redirect`.
4. Non-token responses shall not be changed.

### Refresh error + atomic rotation

5. Refresh `invalid_grant` shall replace P115 `unauthorized()` for invalid,
   expired, revoked, mismatched, corrupt, unknown, consumed, claimed, or
   otherwise invalid refresh grant.
6. Refresh `invalid_request` shall remain for missing/wrong-type `refresh_token`.
7. `resource` wrong shall remain `invalid_target`; `resource` omitted or
   `MCP_AUDIENCE` shall remain accepted.
8. Refresh claim shall `putObject(perUserKey,newRecord,{ifMatch:userRaw})`.
9. `PreconditionFailed` shall return `invalid_grant`.
10. Only claimant shall write `refresh-index/<newDigest>` + delete
    `refresh-index/<oldDigest>`.
11. Order shall be claim per-user → write new index → delete old index.
12. Concurrent refresh with same `R_old` shall produce one `200` + other
    `invalid_grant`; only one `newHash` remains current.
13. Concurrent refresh shall not leave `refresh-index/<newDigestA>` +
    `refresh-index/<newDigestB>` both pointing to per-user. Loser writes none.
14. Failed `putObject` claim shall not write/delete any index.
15. Failed `putObject` new-index shall not delete old `refresh-index`.
16. `oldDigest === newDigest` shall not delete the newly written index.
17. No new `ObjectStore` method.
18. No test weakening. No test-kit in core.

### Orphaned refresh-index + login

19. `exchangeCode`, before overwriting per-user `mcp-refresh.json`, shall read
    old `hash`.
20. `exchangeCode`, when `oldDigest` is a string + `oldDigest !== newDigest`,
    shall remove `refresh-index/<oldDigest>`, only when safe.
21. Orphaned `refresh-index` shall not remain after refresh rotation.
22. S3 lifecycle shall expire `tickets` + `codes` + `refresh-index`.
23. Per-user `mcp-refresh.json` shall not receive expiry lifecycle rule.

### SSRF + DNS

24. `isRefusedMetadataHost` shall reject `localhost`, `.local`, `0.0.0.0`,
    `::`, `::1`, private, loopback, link-local, CGNAT, reserved, multicast,
    broadcast, `not-an-ip`.
25. Blocked v4 includes `0/8`, `10/8`, `100.64/10`, `127/8`, `169.254/16`,
    `172.16/12`, `192.0.0/24`, `192.168/16`, `198.18/15`, `224/4`, `240/4`.
26. Blocked v6 includes `::`, `::1`, `::ffff:0:0/96`, `64:ff9b::/96`,
    `2002::/16`, `fc00::/7`, `fe80::/10`, `ff00::/8`.
27. IPv4-mapped, IPv4-compatible, NAT64, 6to4, unnormalised forms shall not
    bypass checks.
28. Lexical hostname checks shall use `isRefusedMetadataHost`; resolved
    checks shall use `addressBlocked`. Both rely on shared refusal logic;
    resolved output shall be a valid allowed IP; `[]` shall be rejected.
29. **Known residual (P116): DNS rebinding.** Checked `resolveHost` output +
    independently re-resolving `fetch` does not close DNS rebinding. Documented
    residual, not claimed closed. If DNS pinning implemented, `fetchImpl` shall
    receive checked `addresses`;
    production connect `lookup` shall return only checked addresses; `servername`
    shall remain original hostname; `Host` shall remain original host; TLS
    checking stays enabled; no redirects.
30. If DNS pinning not implemented, `SCENARIOS.md`, packet, backlog shall
    document DNS rebinding as known residual.

### Production wiring tests + `Stryker`

31. `cimdFetchImpl` shall not have a `Stryker disable`.
32. `resolveCimdHost` shall not have a `Stryker disable`.
33. `lookup(hostname,{all:true})` shall be tested.
34. `records.map(record=>record.address)` shall be tested.
35. `metadata.fetch` shall be tested.
36. `fetchImpl` shall receive `redirect=manual`, `method=GET`, `signal`.
37. Four `ConditionalExpression` disables in `loadCode` on `challenge`,
    `redirect`, `clientId`, `exp` shall be removed once tests kill `true` +
    `false`.
38. Valid code wrong-type rows shall include `sub`, `challenge`, `redirect`,
    `clientId`, `exp`.
39. Valid code baseline shall redeem; `sub`, `challenge`, `redirect`,
    `clientId`, `exp` valid shall redeem; no test weakened.
40. No new `Stryker` suppression.

### Docs + infra

41. P116 `Status`, `docs/design/02-work-packets`, `mcp-oauth-review` say
    `awaiting review`.
42. `mcp-oauth`, `remote-agent-mcp`, P115 current prose shall not contradict
    P116 where behaviour changed.
43. `McpJwtSecret` `MinLength: 1` + `ConstraintDescription`.
44. `MatchBucket.LifecycleConfiguration` rules.
45. Docs lifecycle + DNS residual + no accidental placeholder text.
