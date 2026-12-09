# mcp-oauth — message flows

**Spec:** [overview](./mcp-oauth.md) · [core](./mcp-oauth.core.feature) ·
[edge cases](./mcp-oauth.edge-cases.feature) ·
[packet](../../design/packets/P115-mcp-oauth-conformance-hardening.md).

One `sequenceDiagram` per protocol flow. Participants are doors and leaf seams,
not internal functions. Every path, including every `alt`, `opt`, and `par`, has
one `@hochgi/test-kit` component test. A scripted fetch that calls the same
functions is not that test. Probe `ObjectStore`, `ClientMetadataFetch`, or the
narrow `CimdFetch` injected `fetchImpl` / `resolveHost`; clock, `randomBytes`,
signer, Google leaves remain injected. Synchronous leaves stay counted fakes.
Every literal `;` inside mermaid would be written `#59;`; none is present.

Component suite for phase 2: `packages/online-api/test/mcp-oauth.scenarios.test.ts`
(plus `mcp-oauth.support.ts`; core + edge-case suites for Gherkin;
`mcp-oauth.invariants.test.ts` for EARS; `cimd-fetch.*` probes for the hardened
leaf when simpler than full-door scenarios; infra checks for template / docs).

---

## 1. `/authorize` — CIMD, `response_type`, PKCE, resource, redirect

```mermaid
sequenceDiagram
  participant CLI
  participant Mcp as MCP door
  participant Metadata as ClientMetadataFetch
  participant S3 as ObjectStore
  CLI->>Mcp: GET /authorize response_type=code client_id redirect_uri PKCE S256 resource
  alt response_type missing or not code
    Mcp-->>CLI: 400 unsupported_response_type
    Note over Metadata,S3: no CIMD fetch and no ticket write
  else client_id syntax refused
    Mcp-->>CLI: 400 invalid_client
    Note over Metadata,S3: no CIMD fetch and no ticket write
  else required PKCE resource redirect invalid
    Mcp-->>CLI: 400 invalid_request or invalid_target or invalid_redirect
    Note over Metadata,S3: no ticket write
  else Metadata.fetch rejects
    Mcp->>Metadata: fetch client_id
    Metadata--xMcp: rejection (404 DNS timeout byte cap redirect etc.)
    Mcp-->>CLI: 400 invalid_client
    Note over S3: no ticket write
  else Metadata returns invalid JSON
    Mcp->>Metadata: fetch client_id
    Metadata-->>Mcp: body that JSON.parse cannot read
    Mcp-->>CLI: 400 invalid_client
    Note over S3: no ticket write
  else document.client_id mismatch
    Mcp->>Metadata: fetch client_id
    Metadata-->>Mcp: document client_id not equal URL
    Mcp-->>CLI: 400 invalid_client
    Note over S3: no ticket write
  else requested redirect_uri not allowed
    Mcp->>Metadata: fetch client_id
    Metadata-->>Mcp: document redirect_uris
    Mcp-->>CLI: 400 invalid_redirect
    Note over S3: no ticket write
  else document matches
    Mcp->>Metadata: fetch client_id
    Metadata-->>Mcp: CIMD document
    Mcp->>S3: put conquarrow/oauth/tickets/<ticket> with clientId redirect challenge resource exp clientState?
    Mcp-->>CLI: 200 page naming redirect host + continue
    Note over Mcp,S3: no Google redirect yet
  end
```

`resource` must equal `MCP_AUDIENCE`. `code_challenge_method=S256`.
`response_type=code`. `client_id` syntax refusal is `invalid_client`. The
`invalid_request or invalid_target or invalid_redirect` branch names the actual
existing refusal; exactly one applies. `clientState` means stored `clientState`
only when client `state` was sent. `?` is mermaid punctuation, not OAuth.

---

## 2. `/authorize/continue` — ticket → Google

```mermaid
sequenceDiagram
  participant CLI
  participant Mcp as MCP door
  participant S3 as ObjectStore
  participant Google
  CLI->>Mcp: GET /authorize/continue ticket
  alt ticket id missing
    Mcp-->>CLI: 400 invalid_request
  else ticket object missing
    Mcp->>S3: get conquarrow/oauth/tickets/<ticket>
    S3-->>Mcp: undefined
    Mcp-->>CLI: 400 invalid_request
  else ticket JSON malformed
    Mcp->>S3: get conquarrow/oauth/tickets/<ticket>
    S3-->>Mcp: malformed JSON
    Mcp-->>CLI: 400 invalid_request
  else ticket non-object or incomplete
    Mcp->>S3: get conquarrow/oauth/tickets/<ticket>
    S3-->>Mcp: [] null {} or wrong types
    Mcp-->>CLI: 400 invalid_request
  else ticket expired
    Mcp->>S3: get conquarrow/oauth/tickets/<ticket>
    S3-->>Mcp: stored ticket
    Mcp->>S3: delete conquarrow/oauth/tickets/<ticket>
    Mcp-->>CLI: 400 invalid_request
    Note over Google: not called
  else ticket active
    Mcp->>S3: get conquarrow/oauth/tickets/<ticket>
    S3-->>Mcp: stored ticket
    alt googleVerifier absent
      Mcp->>S3: put stored + googleVerifier random32
    else googleVerifier already stored
      Note over Mcp,S3: reuse stored googleVerifier
    end
    Mcp-->>CLI: 302 Google authorization
    Note over Mcp,Google: response_type=code redirect_uri=MCP_ISSUER/oauth/callback scope=openid profile state=ticket S256 challenge
  end
```

`/authorize/continue` itself does not delete an active ticket; `/oauth/callback`
does. An expired ticket is deleted. A malformed active ticket is refused without
500. Replay before Google returns a 400 unless the first attempt already
consumed the ticket, which is also a refusal.

---

## 3. `/oauth/callback` — Google → bound one-time MCP code

```mermaid
sequenceDiagram
  participant CLI
  participant Mcp as MCP door
  participant S3 as ObjectStore
  participant GoogleCodeExchange
  participant GoogleVerifier
  participant Google
  Google->>Mcp: GET /oauth/callback state=ticket code=google-code
  alt callback query missing
    Mcp-->>CLI: 400 invalid_request
  else ticket object missing
    Mcp->>S3: get conquarrow/oauth/tickets/<ticket>
    S3-->>Mcp: undefined
    Mcp-->>CLI: 400 invalid_request
  else ticket JSON malformed
    Mcp->>S3: get conquarrow/oauth/tickets/<ticket>
    S3-->>Mcp: malformed JSON
    Mcp-->>CLI: 400 invalid_request
  else ticket non-object incomplete or expired
    Mcp->>S3: get conquarrow/oauth/tickets/<ticket>
    S3-->>Mcp: invalid stored ticket
    opt expired
      Mcp->>S3: delete conquarrow/oauth/tickets/<ticket>
    end
    Mcp-->>CLI: 400 invalid_request
  else active valid ticket
    Mcp->>S3: get conquarrow/oauth/tickets/<ticket>
    S3-->>Mcp: stored ticket
    Mcp->>S3: delete conquarrow/oauth/tickets/<ticket>
    alt GoogleCodeExchange rejects
      Mcp->>GoogleCodeExchange: exchange google-code MCP_ISSUER/oauth/callback googleVerifier?
      GoogleCodeExchange--xMcp: rejection
      Mcp-->>CLI: 401 invalid_token
      Note over S3: ticket already removed and no MCP code stored
    else GoogleVerifier rejects
      Mcp->>GoogleCodeExchange: exchange google-code MCP_ISSUER/oauth/callback googleVerifier?
      GoogleCodeExchange-->>Mcp: idToken
      Mcp->>GoogleVerifier: verify Bearer idToken
      GoogleVerifier-->>Mcp: ok false
      Mcp-->>CLI: 401 invalid_token
      Note over S3: ticket already removed and no MCP code stored
    else Google verified
      Mcp->>GoogleCodeExchange: exchange google-code MCP_ISSUER/oauth/callback googleVerifier?
      GoogleCodeExchange-->>Mcp: idToken
      Mcp->>GoogleVerifier: verify Bearer idToken
      GoogleVerifier-->>Mcp: ok true sub displayName?
      Mcp->>S3: upsert profile display name
      Mcp->>S3: put conquarrow/oauth/codes/<ours> sub challenge redirect clientId exp
      Mcp-->>CLI: 302 redirect + code + iss + original state?
      Note over Mcp,CLI: no refresh object until /token
    end
  end
```

Replaying callback `state` after a completed callback finds no ticket. Replaying
it after failed Google exchange also finds no ticket. `googleVerifier?` means
send `stored.googleVerifier` when it is a string. `displayName?` and `state?`
mean include only when valid / present.

---

## 4. `/token` `grant_type=authorization_code`

```mermaid
sequenceDiagram
  participant CLI
  participant Mcp as MCP door
  participant S3 as ObjectStore
  CLI->>Mcp: POST /token grant_type=authorization_code code verifier client_id redirect_uri resource
  alt body malformed
    Mcp-->>CLI: 400 invalid_request
  else grant_type unsupported
    Mcp-->>CLI: 400 unsupported_grant
  else required code verifier client_id redirect_uri absent or wrong type
    Mcp-->>CLI: 400 invalid_request
  else resource absent or wrong
    Mcp-->>CLI: 400 invalid_target
  else code unknown
    Mcp->>S3: get conquarrow/oauth/codes/<code>
    S3-->>Mcp: undefined
    Mcp-->>CLI: 400 invalid_grant
  else code JSON malformed
    Mcp->>S3: get conquarrow/oauth/codes/<code>
    S3-->>Mcp: malformed JSON
    Mcp-->>CLI: 400 invalid_grant
  else code non-object invalid expired
    Mcp->>S3: get conquarrow/oauth/codes/<code>
    S3-->>Mcp: invalid stored code
    Mcp-->>CLI: 400 invalid_grant
  else client_id mismatch
    Mcp->>S3: get conquarrow/oauth/codes/<code>
    S3-->>Mcp: raw + stored
    Mcp-->>CLI: 400 invalid_grant
    Note over S3: code remains unclaimed if still raw
  else redirect_uri mismatch
    Mcp->>S3: get conquarrow/oauth/codes/<code>
    S3-->>Mcp: raw + stored
    Mcp-->>CLI: 400 invalid_grant
    Note over S3: code remains unclaimed if still raw
  else code_verifier mismatch
    Mcp->>S3: get conquarrow/oauth/codes/<code>
    S3-->>Mcp: raw + stored
    Mcp-->>CLI: 400 invalid_grant
    Note over S3: code remains unclaimed if still raw
  else valid unclaimed code
    Mcp->>S3: get conquarrow/oauth/codes/<code>
    S3-->>Mcp: raw + stored
    Mcp->>S3: get per-user refresh + existingRaw for atomic replace
    S3-->>Mcp: userRaw
    alt claim precondition failed
      Mcp->>S3: put conquarrow/oauth/codes/<code> empty ifMatch raw
      S3--xMcp: PreconditionFailed
      Mcp-->>CLI: 400 invalid_grant
      Note over Mcp: delete not called by this caller
    else claimant
      Mcp->>S3: put conquarrow/oauth/codes/<code> empty ifMatch raw
      S3-->>Mcp: claimed
      Mcp->>S3: delete conquarrow/oauth/codes/<code>
      Mcp->>S3: put conquarrow/users/<userHash>/mcp-refresh.json hash exp sub
      Mcp->>S3: put conquarrow/oauth/refresh-index/<sha256-newRefresh> key
      Mcp-->>CLI: 200 access_token refresh_token Bearer expires_in=900
    end
  end
```

`client_id` equals stored `clientId`. `redirect_uri` equals stored `redirect`.
`s256(code_verifier)` equals stored `challenge`. `clock < exp`. `exp` stored
for a valid code was `clock + 60_000`. Resource was `MCP_AUDIENCE` at
`/authorize`. Exactly one concurrent claimant wins. `invalid_request` covers
malformed inbound body and request type errors. `invalid_grant` covers
authorization grant failures. No client-secret check is added.

---

## 5. `/token` `grant_type=refresh_token`

```mermaid
sequenceDiagram
  participant CLI
  participant Mcp as MCP door
  participant S3 as ObjectStore
  CLI->>Mcp: POST /token grant_type=refresh_token refresh_token + optional resource
  alt body malformed
    Mcp-->>CLI: 400 invalid_request
  else refresh_token missing or wrong type
    Mcp-->>CLI: 400 invalid_request
  else resource present and wrong
    Mcp-->>CLI: 400 invalid_target
    Note over S3: no reads or writes
  else resource omitted or resource equals MCP_AUDIENCE
    alt refresh-index missing
      Mcp->>S3: get conquarrow/oauth/refresh-index/<sha256-presented>
      S3-->>Mcp: undefined
      Mcp-->>CLI: 400 invalid_grant
    else refresh-index malformed or key invalid
      Mcp->>S3: get conquarrow/oauth/refresh-index/<sha256-presented>
      S3-->>Mcp: malformed or invalid key
      Mcp-->>CLI: 400 invalid_grant
    else per-user object missing
      Mcp->>S3: get conquarrow/oauth/refresh-index/<sha256-presented>
      S3-->>Mcp: key
      Mcp->>S3: get conquarrow/users/<userHash>/mcp-refresh.json
      S3-->>Mcp: undefined
      Mcp-->>CLI: 400 invalid_grant
    else per-user object malformed
      Mcp->>S3: get conquarrow/oauth/refresh-index/<sha256-presented>
      S3-->>Mcp: key
      Mcp->>S3: get conquarrow/users/<userHash>/mcp-refresh.json
      S3-->>Mcp: malformed JSON or invalid shape
      Mcp-->>CLI: 400 invalid_grant
    else hash mismatch
      Mcp->>S3: get conquarrow/oauth/refresh-index/<sha256-presented>
      S3-->>Mcp: key
      Mcp->>S3: get per-user mcp-refresh.json
      S3-->>Mcp: hash not sha256-presented
      Mcp-->>CLI: 400 invalid_grant
      Note over S3: current hash kept
    else expired
      Mcp->>S3: get conquarrow/oauth/refresh-index/<sha256-presented>
      S3-->>Mcp: key
      Mcp->>S3: get per-user mcp-refresh.json
      S3-->>Mcp: exp at or before clock
      Mcp-->>CLI: 400 invalid_grant
      Note over S3: current hash kept
    else match unexpired
      Mcp->>S3: get conquarrow/oauth/refresh-index/<sha256-presented>
      S3-->>Mcp: key
      Mcp->>S3: get per-user mcp-refresh.json + userRaw
      S3-->>Mcp: hash=sha256-presented exp future sub?
      Mcp->>S3: put per-user mcp-refresh.json hash=sha256-newRefresh exp=clock+30d sub ifMatch userRaw
      Mcp->>S3: put conquarrow/oauth/refresh-index/<sha256-newRefresh> key
      Mcp->>S3: delete conquarrow/oauth/refresh-index/<oldHash>
      Mcp-->>CLI: 200 access_token refresh_token Bearer expires_in=900
    end
  end
```

No `listPrefix`. No `sort`. No other user's `mcp-refresh.json`. No refresh
`resource` requirement. No revocation list. No token-family cascade. `sub?`
means stored `sub` when string else `userHash`. `userHash` is `key.split('/')[2]`
after checking `key` shape `conquarrow/users/<userHash>/mcp-refresh.json`.
Previous token replay finds no `refresh-index/<sha256-presented-old>`.

---

## 6. Hardened CIMD `fetch` — SSRF, redirects, timeout, byte cap

```mermaid
sequenceDiagram
  participant Mcp as MCP door
  participant CimdFetch
  participant Resolver
  participant HttpFetch
  participant CIMD
  Mcp->>CimdFetch: fetch(url)
  alt URL invalid not https lexical refused host
    CimdFetch--xMcp: reject
    Note over Resolver,HttpFetch: no resolve and no HTTP
  else hostname needs DNS
    CimdFetch->>Resolver: resolveHost(hostname)
    alt resolver rejects
      Resolver--xCimdFetch: rejection
      CimdFetch--xMcp: reject
      Note over HttpFetch: no HTTP
    else resolver returns addresses
      Resolver-->>CimdFetch: IP list
      alt any address refused
        CimdFetch--xMcp: reject
        Note over HttpFetch: no HTTP
      else all addresses allowed
        CimdFetch->>HttpFetch: GET url redirect=manual signal=timeout
        alt redirect response
          HttpFetch-->>CimdFetch: 3xx Location
          CimdFetch--xMcp: reject
          Note over CimdFetch: Location not followed
        else non-2xx
          HttpFetch-->>CimdFetch: error status
          CimdFetch--xMcp: reject
        else timeout
          HttpFetch--xCimdFetch: abort
          CimdFetch--xMcp: reject
        else Content-Length over maxBytes
          HttpFetch-->>CimdFetch: oversized header
          CimdFetch--xMcp: reject
        else streamed body over maxBytes
          HttpFetch-->>CimdFetch: chunks
          CimdFetch->>HttpFetch: cancel reader
          CimdFetch--xMcp: reject
        else body at or under maxBytes
          HttpFetch-->>CimdFetch: chunks within cap
          CimdFetch->>CIMD: read text
          CIMD-->>CimdFetch: bytes within cap
          CimdFetch-->>Mcp: body text
        end
      end
    end
  end
```

Rejection from `CimdFetch` is `Metadata.fetch` rejection; `/authorize` maps it
to 400 `invalid_client`. Disallowed addresses include loopback, private,
link-local, `0.0.0.0`, `::`, `::1`, `.local`, IPv4-mapped private / loopback /
link-local, IPv6 ULA, IPv6 link-local. Public `8.8.8.8`, `2606:…`, and public
hostnames whose resolved addresses are all allowed proceed. `CIMD` here means
the caller's `fetch`, not a new probed SDK; a test injects `Resolver`.

---

## 7. Cold start — `MCP_JWT_SECRET` fails closed

```mermaid
sequenceDiagram
  participant Operator
  participant McpLambda
  participant SecretSource
  participant S3 as ObjectStore
  participant Google
  Operator->>McpLambda: first request / cold start
  McpLambda->>SecretSource: read MCP_JWT_SECRET
  alt secret missing empty or whitespace
    SecretSource-->>McpLambda: absent or blank
    McpLambda--xOperator: throw cold-start error
    Note over S3,Google: no leaves serve a request and no OAuth object is read or written
    Note over McpLambda: error does not print secret
  else secret non-empty
    SecretSource-->>McpLambda: secret
    McpLambda->>McpLambda: build HS256 signer + verifier
    McpLambda->>S3: build ObjectStore leaf
    McpLambda->>Google: build Google leaves
    McpLambda-->>Operator: handler ready
  end
```

Template `McpJwtSecret` has `NoEcho` and no empty `Default`. This is fail
closed, not fail open. No secret placeholder is committed. No other env value is
relaxed. `GOOGLE_AUTH_CLIENT_ID` / `GOOGLE_AUTH_CLIENT_SECRET` remain optional
at cold start; their absence affects Google flow, not JWT verification.

---

## 8. Hosted CLI CIMD + docs

```mermaid
sequenceDiagram
  participant CLI
  participant Mcp as MCP door
  participant CIMD as docs/mcp-oauth CIMD artifact
  CLI->>Mcp: GET /cimd/cli-client.json
  Mcp-->>CLI: 200 CLI CIMD document
  Note over CIMD: in-repo artifact matches served document
  CLI->>Mcp: GET /authorize client_id=MCP_ISSUER/cimd/cli-client.json ...
  Mcp-->>CLI: CIMD-validated authorize page
```

Also a `CLI→Mcp→CIMD` docs path: `docs/mcp-oauth/README.md` tells CLI authors
to use `client_id`, `redirect_uri`, `state`, `code_challenge`, S256,
`response_type=code`, `resource`, `code_verifier`, `client_id`, `redirect_uri`,
`expires_in`, refresh optional `resource`, `invalid_grant`, no DCR, no client
secret, CIMD, which clients can / cannot work. CLI CIMD `client_id` equals
`MCP_ISSUER + /cimd/cli-client.json`. `redirect_uris` lists loopback callbacks;
an ephemeral loopback port is allowed when scheme / host / path match. No
external hosted-client claim. No `opt` or `par` paths.

---

## 9. Lambda timeouts — documented, not silently changed

```mermaid
sequenceDiagram
  participant McpApi
  participant Move
  participant Mcp
  participant Advance
  McpApi->>Mcp: request with 30 s gateway cap
  Mcp->>Advance: bounded work ADVANCE_BUDGET_MS=20s + remaining-time checkpoint
  alt work finishes before gateway
    Advance-->>Mcp: result
    Mcp-->>McpApi: response
  else gateway times out first
    McpApi--xMcp: 504 at 30 s
    Note over Move,Mcp: Lambda Timeout=60 documented residual
  end
  Note over Move,Mcp: MoveFunction + McpFunction Timeout=60 retained for shipped advance-progress
  Note over Move,Mcp: lowering to 29 would undo shipped packet#59; document instead
```

API Gateway HTTP API request cap is documented as 30 s. Lambda timeout 60 s is
not changed. No async worker. No AWS change. `Advance` here names existing
in-request advance work, not a new service. `opt` / `par` none.
