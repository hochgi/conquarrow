# language: en
# Boundary + regression scenarios for P116

Feature: P116 MCP OAuth review follow-ups — edge cases
  As a security reviewer
  I want malformed, concurrent, crash, address, suppression, and deployment cases checked
  So that confirmed reviewer findings cannot regress

Background:
  Given P115 shipped
  And no test is weakened
  And no rule not in SPEC or P116 packet is invented

Rule: Refresh request shape + error taxonomy

  Scenario Outline: refresh request errors remain separate
    Given refresh request has "<case>"
    When C1 POSTs /token
    Then response error is "<error>"
    And Cache-Control no-store + Pragma no-cache are present

    Examples:
      | case                         | error           |
      | refresh_token absent         | invalid_request |
      | refresh_token not string     | invalid_request |
      | refresh_token empty string   | invalid_request |
      | grant_type unsupported       | unsupported_grant |
      | grant_type absent            | unsupported_grant |
      | resource wrong               | invalid_target  |
      | resource null                | invalid_target  |
      | resource matching            | proceeds        |
      | resource omitted             | proceeds        |
      | body malformed              | invalid_request |

  Scenario Outline: invalid refresh stored objects are invalid_grant not 500
    Given per-user refresh object K1 contains "<stored>"
    And refresh-index sha256(R1) points at K1
    When C1 refreshes R1
    Then response is 400 invalid_grant
    And no 500 occurs

    Examples:
      | stored                                      |
      | not-json                                    |
      | []                                          |
      | null                                        |
      | {}                                          |
      | {"hash":"x","exp":"soon"}                   |
      | {"hash":"x","exp":1}                        |
      | {"hash":3,"exp":1,"sub":"u"}                |
      | {"hash":"wrong","exp":1,"sub":"u"}          |
      | {"hash":"x","exp":-1,"sub":"u"}             |
      | {"hash":"x","exp":1,"sub":3}                |

  Scenario Outline: invalid refresh-index objects are invalid_grant not 500
    Given refresh-index sha256(R1) contains "<stored>"
    When C1 refreshes R1
    Then response is 400 invalid_grant
    And no per-user scan is attempted
    And no 500 occurs

    Examples:
      | stored                                 |
      | not-json                               |
      | []                                     |
      | null                                   |
      | {}                                     |
      | {"key":3}                              |
      | {"key":"x"}                            |
      | {"key":"conquarrow/oauth/tickets/x"}   |
      | {"key":"conquarrow/users/u/other.json"} |
      | {"key":"conquarrow/users/u/mcp-refresh.json","extra":true} |

  Scenario: corrupt unrelated user objects cannot break refresh
    Given K1 valid + other user refresh objects malformed
    When C1 refreshes R1
    Then refresh proceeds
    And unrelated objects are not read

Rule: Concurrency + races + crash safety

  Scenario: concurrent refresh attempts cannot both win
    Given R_old valid
    When two refreshes read same userRaw + digest
    Then only one `ifMatch userRaw` claim succeeds
    And loser does not `writeRefresh`
    And loser does not delete `refresh-index`

  Scenario: concurrent refresh + new login conflicts safely
    Given R_old valid
    And concurrent refresh + exchangeCode target K1
    When both attempt conditional claims
    Then only one `ifMatch userRaw` winner proceeds
    And loser leaves no extra refresh-index
    And loser response is rejected

  Scenario Outline: injected failure between claim + indexes
    Given R_old valid
    And injected `putObject` or `deleteObject` rejects at "<stage>"
    When C1 refreshes R_old
    Then no test claims cross-key atomicity
    And no test weakens no-double-mint
    And state analysis matches packet notes

    Examples:
      | stage                        |
      | claim per-user               |
      | write new refresh-index      |
      | delete old refresh-index     |

  Scenario: old digest equals new digest defensive guard
    Given sha256(R_new) equals oldDigest
    When claimant writes new index
    Then old index is not deleted after writing it

Rule: SSRF address hardening

  Scenario Outline: lexical refused hosts
    When client_id URL hostname is "<host>"
    Then no CIMD fetch occurs
    Then authorization returns refusal

    Examples:
      | host                    |
      | localhost               |
      | foo.local               |
      | 0.0.0.0                 |
      | 127.0.0.1               |
      | 10.0.0.1                |
      | 100.64.0.1              |
      | 192.168.1.1             |
      | 192.0.0.1               |
      | 169.254.1.1             |
      | 172.16.0.1              |
      | 198.18.0.1              |
      | 224.0.0.1               |
      | 255.255.255.255         |
      | ::1                     |
      | ::                      |
      | fe80::1                 |
      | fc00::1                 |
      | ff00::1                 |
      | [::1]                   |

  Scenario Outline: resolved address hardening
    Given hostname passes lexical checks
    And injected resolver returns "<address>"
    Then no HTTP request occurs

    Examples:
      | address                 |
      | 0.1.2.3                 |
      | 100.64.0.1              |
      | 100.127.255.255         |
      | 100.64.0.0              |
      | 127.0.0.1               |
      | 10.0.0.1                |
      | 172.31.255.255          |
      | 192.0.0.1               |
      | 192.168.1.1             |
      | 169.254.169.254         |
      | 224.0.0.1               |
      | 239.255.255.255         |
      | 240.0.0.1               |
      | 255.255.255.255         |
      | ::1                     |
      | ::                      |
      | ::ffff:127.0.0.1        |
      | ::ffff:10.0.0.1         |
      | 0:0:0:0:0:ffff:7f00:1   |
      | ::127.0.0.1             |
      | 64:ff9b::7f00:1         |
      | 2002::1                 |
      | fe80::1                 |
      | fc00::1                 |
      | ff00::1                 |
      | not-an-ip               |

  Scenario: public addresses still fetch
    When injected resolver returns 8.8.8.8 + 2606:4700:4700::1111 only
    Then HTTP request may occur

Rule: Production leaves + `Stryker`

  Scenario: production wiring has no invalid suppression
    Then `cimdFetchImpl` has no `Stryker disable`
    And `resolveCimdHost` has no `Stryker disable`
    And no replacement `Stryker disable` is added

  Scenario: four loadCode conditional disables are removed
    Given valid code + wrong-type variants
    Then `Stryker disable ConditionalExpression` on `challenge`, `redirect`, `clientId`, `exp` is not needed
    And both mutation directions are killed by tests

Rule: Deployment + lifecycle + docs

  Scenario: MCP JWT secret CloudFormation constraints
    Given `McpJwtSecret`
    Then `MinLength=1`
    And `ConstraintDescription` is non-empty
    And `NoEcho=true`
    And no `Default=''`
    And runtime whitespace rejection remains

  Scenario: OAuth S3 lifecycle
    Given `MatchBucket`
    Then `conquarrow/oauth/tickets/` expires after 1 day
    And `conquarrow/oauth/codes/` expires after 1 day
    And `conquarrow/oauth/refresh-index/` expires after 31 days
    And per-user `mcp-refresh.json` has no lifecycle rule

  Scenario: docs say awaiting review
    Given P116 packet + work-packets + mcp-oauth-review
    Then status says awaiting review until Gilad accepts
