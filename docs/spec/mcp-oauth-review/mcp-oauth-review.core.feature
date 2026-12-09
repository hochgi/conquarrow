# language: en
# Core scenarios for docs/spec/mcp-oauth-review/mcp-oauth-review.md

Feature: P116 MCP OAuth review follow-ups
  As an MCP OAuth operator
  I want reviewer-confirmed hardening findings fixed without weakening tests
  So that OAuth is secure, conformant, atomic, and maintainable

Background:
  Given merged P115 MCP OAuth
  And MCP_AUDIENCE is the exact protected resource
  And CLI client C1 has a current refresh token R_old
  And per-user refresh object K1 has hash sha256(R_old), exp future, sub U1
  And refresh-index sha256(R_old) points at K1
  And no game rule is changed

Rule: Token response cache protection

  Scenario Outline: every token endpoint response has no-store and no-cache
    Given token request "<request>" receives "<outcome>"
    When C1 POSTs /token
    Then response Cache-Control is no-store
    And response Pragma is no-cache
    And response body is unchanged by cache headers

    Examples:
      | request            | outcome                  |
      | authorization_code | authorization code redeem |
      | authorization_code | invalid_grant            |
      | refresh_token      | refresh rotation         |
      | refresh_token      | invalid_grant            |
      | malformed          | invalid_request          |
      | wrong resource     | invalid_target           |
      | unsupported        | unsupported_grant        |

Rule: Refresh token failures + atomic rotation

  Scenario: invalid expired revoked mismatched or corrupt refresh token is invalid_grant
    Given refresh token R1 is unknown expired revoked mismatched corrupt or not currently valid
    When C1 POSTs /token with grant_type refresh_token refresh_token R1
    Then response is 400 invalid_grant
    And no WWW-Authenticate header is sent
    And current hash + current refresh-index are kept unless safe orphan cleanup applies
    And no new access token or refresh token is returned

  Scenario: valid refresh token rotates atomically
    Given refresh token R_old is current + unexpired
    When C1 POSTs /token with grant_type refresh_token refresh_token R_old
    Then K1 hash becomes sha256(R_new)
    And K1 exp becomes clock + 30 days
    And K1 sub remains U1
    And refresh-index sha256(R_new) points at K1
    And refresh-index sha256(R_old) is removed
    And response access_token + refresh_token=R_new + expires_in=900
    And replay of R_old is invalid_grant

  Scenario: concurrent refresh with same token produces one success
    Given refresh token R_old is current + unexpired
    When two concurrent POST /token requests refresh_token R_old arrive
    Then exactly one response is 200
    And the other response is 400 invalid_grant
    And K1 hash names one new token
    And refresh-index sha256(R_old) is absent
    And only refresh-index sha256(R_new_winner) remains for K1
    And no loser index is written
    And no double-minted refresh token remains redeemable

  Scenario: claim precondition failure does not write or delete indexes
    Given refresh token R_old is current + unexpired
    And ObjectStore put for K1 ifMatch userRaw rejects PreconditionFailed
    When C1 POSTs /token with grant_type refresh_token refresh_token R_old
    Then response is 400 invalid_grant
    And no refresh-index write occurs
    And no refresh-index delete occurs
    And no access token or refresh token response is returned

Rule: Crash ordering

  Scenario: new index is written before old index is removed
    Given refresh token R_old is current + unexpired
    When refresh claim succeeds
    Then per-user K1 is claimed
    And refresh-index sha256(R_new) is written
    And refresh-index sha256(R_old) is deleted
    And operation order is claim per-user then write new index then delete old index

  Scenario: failed new-index write does not remove old index
    Given refresh token R_old is current + unexpired
    And ObjectStore put for refresh-index sha256(R_new) rejects
    When C1 refreshes R_old
    Then response is rejected
    And refresh-index sha256(R_old) is not deleted
    And no test claims cross-key atomicity

Rule: Orphaned refresh-index cleanup

  Scenario: refresh rotation removes old matching index
    Given refresh-index sha256(R_old) points at K1
    When C1 refreshes R_old
    Then refresh-index sha256(R_old) is removed
    And refresh-index sha256(R_new) points at K1
    And no other user's refresh-index is removed

  Scenario: authorization-code login removes replaced old index
    Given K1 currently has hash sha256(R_old)
    And refresh-index sha256(R_old) points at K1
    When C1 completes authorization-code login + token redemption writing new refresh token R_new
    Then K1 hash is sha256(R_new)
    And refresh-index sha256(R_old) is removed
    And refresh-index sha256(R_new) points at K1

  Scenario: no old index removal when absent old hash
    Given K1 has no current hash
    When K1 is created
    Then no refresh-index is deleted for this K1

  Scenario: no old index removal when old digest equals new digest
    Given K1 has current hash sha256(R_old)
    And sha256(R_new) equals sha256(R_old)
    When K1 is overwritten
    Then refresh-index sha256(R_old) remains valid pointing at K1

Rule: CIMD SSRF completeness

  Scenario Outline: refused metadata address
    When createCimdFetch resolves or receives "<address>"
    Then no HTTP request is made
    And authorization-code request maps rejection to invalid_client

    Examples:
      | address             |
      | 0.1.2.3             |
      | 100.64.0.1          |
      | 100.100.100.200     |
      | 192.0.0.1           |
      | 198.18.0.1          |
      | 224.0.0.1           |
      | 255.255.255.255     |
      | 64:ff9b::7f00:1     |
      | 0:0:0:0:0:ffff:7f00:1 |
      | ::127.0.0.1         |
      | 2002::1             |
      | fe80::1             |
      | fc00::1             |
      | ff00::1             |

Rule: Production wiring + `Stryker`

  Scenario: production DNS resolver returns addresses
    When resolveCimdHost H1 is called
    Then production dns.lookup is called H1 with all=true
    And returned records are mapped to address strings
    And no returned record object reaches addressBlocked

  Scenario: production fetch wrapper sends hardened request
    When cimdFetchImpl U1 receives init method GET redirect=manual signal S1
    Then production fetch receives U1
    And production fetch receives method GET
    And production fetch receives redirect=manual
    And production fetch receives signal S1

  Scenario: metadata fetch uses CIMD leaf
    When handler metadata.fetch U1 is called
    Then it calls cimd.fetch U1
    And it returns that body

  Scenario: valid stored code with wrong-type field is rejected
    Given an active valid code with field X replaced by a wrong type
    When C1 redeems it
    Then response is invalid_grant
    And no redeem occurs
