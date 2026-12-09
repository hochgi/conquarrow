# mcp-oauth-review — message flows

**Spec:** [overview](./mcp-oauth-review.md) · [core](./mcp-oauth-review.core.feature)
· [edge cases](./mcp-oauth-review.edge-cases.feature) ·
[P116 packet](../../design/packets/P116-mcp-oauth-review-followups.md).

One `sequenceDiagram` per changed protocol flow. Every `alt`, `opt`, `par`
path has one `@hochgi/test-kit` component test. Escape any literal `;` as
`#59;`. Component `handleMcpHttp`; probe `ObjectStore`, `CimdFetch`, injected
`fetchImpl`, injected `resolveHost`.

---

## 1. `/token` `grant_type=refresh_token` + cache headers + `invalid_grant`

```mermaid
sequenceDiagram
  participant CLI
  participant Mcp as MCP door
  participant S3 as ObjectStore
  CLI->>Mcp: POST /token grant_type=refresh_token refresh_token + optional matching resource
  Mcp-->>CLI: every response + Cache-Control=no-store + Pragma=no-cache
  alt body malformed
    Mcp-->>CLI: 400 invalid_request
  else refresh_token absent or wrong type
    Mcp-->>CLI: 400 invalid_request
  else resource present wrong
    Mcp-->>CLI: 400 invalid_target
    Note over S3: no reads or writes
  else resource omitted or matching
    Mcp->>S3: get conquarrow/oauth/refresh-index/<sha256-presented>
    alt index missing
      S3-->>Mcp: undefined
      Mcp-->>CLI: 400 invalid_grant
    else index malformed or key invalid
      S3-->>Mcp: malformed JSON or invalid key
      Mcp-->>CLI: 400 invalid_grant
    else per-user object missing
      Mcp->>S3: get K1
      S3-->>Mcp: undefined
      Mcp-->>CLI: 400 invalid_grant
    else per-user object malformed
      Mcp->>S3: get K1
      S3-->>Mcp: malformed JSON or invalid shape
      Mcp-->>CLI: 400 invalid_grant
    else hash mismatch
      Mcp->>S3: get K1
      S3-->>Mcp: hash not sha256-presented
      Mcp-->>CLI: 400 invalid_grant
      Note over S3: current hash + current index kept
    else expired
      Mcp->>S3: get K1
      S3-->>Mcp: exp at or before clock
      Mcp-->>CLI: 400 invalid_grant
      Note over S3: current hash + current index kept
    else valid unexpired match
      Mcp->>S3: get K1 + userRaw
      S3-->>Mcp: hash + exp + sub
      alt claim PreconditionFailed
        Mcp->>S3: put K1 newRecord ifMatch userRaw
        S3--xMcp: PreconditionFailed
        Mcp-->>CLI: 400 invalid_grant
        Note over S3: no loser index write or delete
      else claimant
        Mcp->>S3: put K1 newRecord ifMatch userRaw
        S3-->>Mcp: claimed
        Mcp->>S3: put conquarrow/oauth/refresh-index/<newDigest> key=K1
        Mcp->>S3: delete conquarrow/oauth/refresh-index/<oldDigest>
        Mcp-->>CLI: 200 access_token + refresh_token + expires_in=900
      end
    end
  end
```

`oldDigest === sha256(presented)`. `newDigest === sha256(newRefresh)`.
`newRecord = {hash=newDigest, exp=clock+30d, sub}`. `sub` is stored `sub` when
string else `userHash`. `oldDigest===newDigest` shall not delete `newDigest`.

---

## 2. `/token` `grant_type=authorization_code` + cache headers

```mermaid
sequenceDiagram
  participant CLI
  participant Mcp as MCP door
  participant S3 as ObjectStore
  CLI->>Mcp: POST /token grant_type=authorization_code + valid fields
  alt invalid_request
    Mcp-->>CLI: 400 invalid_request + no-store + no-cache
  else invalid_grant
    Mcp-->>CLI: 400 invalid_grant + no-store + no-cache
  else invalid_target
    Mcp-->>CLI: 400 invalid_target + no-store + no-cache
  else unsupported_grant
    Mcp-->>CLI: 400 unsupported_grant + no-store + no-cache
  else claimant
    Mcp->>S3: atomic claim + claimant delete
    Mcp->>S3: claim per-user ifMatch userRaw
    Mcp->>S3: write new refresh-index
    Mcp->>S3: remove old refresh-index when safe
    Mcp-->>CLI: 200 + no-store + no-cache
  end
```

---

## 3. `exchangeCode` replaces an already-present per-user refresh token

```mermaid
sequenceDiagram
  participant Mcp as MCP door
  participant S3 as ObjectStore
  Mcp->>S3: get per-user K1
  alt K1 absent
    S3-->>Mcp: undefined
    Mcp->>S3: write new per-user K1 + new refresh-index
  else K1 currently has old hash
    S3-->>Mcp: userRaw + oldDigest
    Mcp->>S3: claim per-user K1 ifMatch + set new hash
    Mcp->>S3: put refresh-index newDigest key=K1
    opt oldDigest is string + oldDigest not equal newDigest
      Mcp->>S3: delete refresh-index oldDigest
    end
  else K1 concurrently claimed
    Mcp->>S3: conditional write rejects
    Mcp-->>Mcp: no extra refresh-index
  end
```

S3 lifecycle cleanup can independently remove an expired `refresh-index`, but
P116 does not require reading a stale object by scanning `listPrefix`. No scan.

---

## 4. Hardened CIMD + SSRF address checks

```mermaid
sequenceDiagram
  participant Mcp as MCP door
  participant CimdFetch
  participant Resolver
  participant Http
  Mcp->>CimdFetch: fetch(url)
  alt invalid non-https lexical refused host
    CimdFetch--xMcp: reject
    Note over Resolver,Http: no resolve + no HTTP
  else lexical checks pass
    CimdFetch->>Resolver: resolveHost(hostname)
    alt resolver rejection
      Resolver--xCimdFetch: reject
      CimdFetch--xMcp: reject
    else returned address invalid private refused or unverifiable
      CimdFetch--xMcp: reject
      Note over Http: no HTTP
    else all checked addresses allowed
      CimdFetch->>Http: GET url redirect=manual signal=timeout
      alt redirect
        Http-->>CimdFetch: 3xx
        CimdFetch--xMcp: reject
      else timeout
        CimdFetch--xMcp: reject
      else body cap
        CimdFetch--xMcp: reject
      else body within cap
        Http-->>CimdFetch: body
        CimdFetch-->>Mcp: text
      end
    end
  end
```

**DNS rebinding.** If P116 implements pinned DNS, `Http` must use checked
`addresses`, original `servername`, original `Host`, and no re-resolution; its
`lookup` output must itself reject `addressBlocked`. If not, known residual in
packet + backlog. No claim that checking `Resolver` output + independently
re-resolving `Http` closes rebinding.

---

## 5. Production wiring in `mcp-lambda`

```mermaid
sequenceDiagram
  participant Composition as mcp-lambda
  participant CimdFetch
  participant Resolver
  participant Http
  Composition->>Resolver: build production resolveCimdHost
  Composition->>Http: build production cimdFetchImpl
  Composition->>CimdFetch: createCimdFetch(fetchImpl resolveHost timeoutMs maxBytes)
  Composition->>CimdFetch: metadata.fetch URL
  Note over Composition,Http: no `Stryker disable`
```

- `resolveCimdHost(H1)` calls `lookup(H1,{all:true})`, returns `records.map(record=>record.address)`.
- `cimdFetchImpl(U1,init)` calls `fetch(U1,{method=GET,redirect=manual,signal})`.
- `metadata.fetch(U1)` calls `cimd.fetch(U1)`.
- `fetchImpl`, `resolveHost`, `lookup`, `fetch`, `metadata` tests injected; no real secrets.

---

## 6. Cold start + deploy + lifecycle + docs

```mermaid
sequenceDiagram
  participant Operator
  participant Cfn as CloudFormation
  participant McpLambda
  participant S3
  Operator->>Cfn: deploy McpJwtSecret
  alt secret empty
    Cfn--xOperator: MinLength=1 refusal
  else secret non-empty
    Cfn->>McpLambda: MCP_JWT_SECRET
    McpLambda->>McpLambda: runtime trim non-empty check
  end
  Note over S3: lifecycle tickets+codes 1d + refresh-index 31d
  Note over Operator: docs awaiting review
```

---

## Coverage

- P116 Gherkin + EARS map onto diagrams 1–6. P115 diagrams remain valid except
  P116 amends `invalid_grant`, `Cache-Control`, `Pragma`, atomic refresh,
  orphaned `refresh-index`, SSRF, production wiring, infra, docs.
- No test-kit in `contracts` / `rules-core` / `geometry-*`.
- No test `Stryker disable`.
- No test weakening.
