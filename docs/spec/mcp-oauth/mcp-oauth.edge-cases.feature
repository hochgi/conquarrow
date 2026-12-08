# language: en
# Edge cases for docs/spec/mcp-oauth/mcp-oauth.md

Feature: MCP OAuth conformance and hardening — edge cases
  As a security-conscious MCP operator
  I want malformed, expired, replayed, hostile, and concurrent inputs refused cleanly
  So that OAuth cannot be replayed, phished, scanned internally, or broken by corrupt data

Background:
  Given an MCP OAuth server at MCP_ISSUER
  And MCP_AUDIENCE is the exact protected resource
  And CLI client C1 uses CIMD at CLIENT_ID
  And CLI client C1 registered redirect R1 in its CIMD
  And PKCE verifier V1 has S256 challenge Ch1

Rule: response_type and request shape

  Scenario Outline: /authorize requires response_type code
    Given CIMD at CLIENT_ID contains client_id CLIENT_ID and redirect_uris including R1
    When C1 GETs /authorize with response_type "<value>" and otherwise valid fields
    Then the response is 400 unsupported_response_type
    And CIMD is not fetched
    And no ticket is stored

    Examples:
      | value         |
      |               |
      | token         |
      | id_token      |
      | code id_token |
      | CODE          |
      | codex         |

  Scenario Outline: /authorize rejects malformed client_id before fetch
    When C1 GETs /authorize with response_type code, client_id "<client_id>", redirect_uri R1, code_challenge Ch1, code_challenge_method S256, resource MCP_AUDIENCE
    Then the response is refused
    And CIMD is not fetched
    And no ticket is stored

    Examples:
      | client_id                    |
      |                              |
      | http://example.com/client    |
      | https://example.com/         |
      | https://example.com          |
      | not-a-url                    |
      | https://localhost/client     |
      | https://127.0.0.1/client     |
      | https://10.0.0.1/client      |
      | https://192.168.1.1/client   |
      | https://172.16.0.1/client    |
      | https://169.254.169.254/x    |
      | https://0.0.0.0/client       |
      | https://[::1]/client         |
      | https://[::]/client          |
      | https://[fe80::1]/client     |
      | https://[fc00::1]/client     |
      | https://x.local/client       |

  Scenario Outline: /authorize rejects missing PKCE resource redirect and challenge-method
    When C1 GETs /authorize with response_type code, client_id CLIENT_ID, and "<missing>" absent or invalid
    Then the response is refused
    And no ticket is stored

    Examples:
      | missing                  |
      | redirect_uri             |
      | code_challenge           |
      | code_challenge_method    |
      | resource                 |
      | resource wrong           |
      | code_challenge_method PLAIN |
      | code_challenge_method plain |
      | redirect_uri not-listed  |

  Scenario: state is optional and preserved when non-empty
    Given CIMD at CLIENT_ID contains client_id CLIENT_ID and redirect_uris including R1
    When C1 GETs /authorize with valid fields and state S1
    Then stored ticket has clientState S1
    When C1 GETs /authorize with valid fields and no state
    Then stored ticket has no clientState

Rule: CIMD fetch hardening

  Scenario Outline: CIMD fetch failure maps to invalid_client
    Given CIMD at CLIENT_ID cannot be fetched because "<cause>"
    When C1 GETs /authorize with response_type code, client_id CLIENT_ID, redirect_uri R1, code_challenge Ch1, code_challenge_method S256, resource MCP_AUDIENCE
    Then the response is 400 invalid_client
    And no ticket is stored
    And no authorization code is stored

    Examples:
      | cause              |
      | 404 not found      |
      | DNS failure        |
      | timeout            |
      | connection reset   |
      | non-2xx            |
      | byte cap exceeded  |
      | redirect           |
      | refused resolved IP |
      | malformed URL      |

  Scenario: CIMD fetch uses manual redirects, timeout, byte cap, and https only
    Given a CIMD client_id URL on a public https host
    When createCimdFetch fetches it
    Then fetch receives redirect manual
    And fetch receives an abort signal
    And fetch is aborted after CIMD_TIMEOUT_MS
    And response bodies over CIMD_MAX_BYTES are rejected
    And bodies at or under CIMD_MAX_BYTES are returned
    And non-2xx responses are rejected
    And http, loopback, private, link-local, local, IPv4-mapped, ULA, link-local IPv6, 0.0.0.0, ::, ::1 hosts are rejected before fetch
    And redirect responses are rejected without following Location

  Scenario Outline: Resolved address is checked with injected resolver
    Given client_id URL hostname H1 passes lexical checks
    And injected resolver returns addresses "<addresses>"
    When createCimdFetch fetches CLIENT_ID
    Then fetch is called only if no returned address is refused
    And a resolved value that is not a valid IP address is rejected without fetch
    And disallowed addresses include 127.0.0.1, 10.0.0.1, 172.16.0.1, 172.31.255.255, 192.168.1.1, 169.254.1.1, 0.0.0.0, ::1, ::, fe80::1, fc00::1, fd00::1, ::ffff:127.0.0.1, ::ffff:10.0.0.1, ::ffff:a00:1
    And allowed public addresses include 8.8.8.8 and 2606:4700:4700::1111
    And resolver rejection rejects the fetch

    Examples:
      | addresses             |
      | 127.0.0.1             |
      | 10.0.0.1              |
      | 192.168.1.1           |
      | 169.254.169.254       |
      | 8.8.8.8, 10.0.0.1     |
      | ::1                   |
      | fe80::1               |
      | fc00::1               |
      | ::ffff:10.0.0.1       |
      | ::ffff:a00:1          |
      | not-an-ip             |

Rule: OAuth ticket expiry, corruption, and replay

  Scenario: active ticket accepted just before exp
    Given ticket T1 has exp clock + 1
    When clock is clock
    Then T1 is active

  Scenario: expired ticket rejected and removed at continue
    Given ticket T1 has exp clock - 1
    When C1 GETs /authorize/continue with ticket T1
    Then the response is 400 invalid_request
    And ticket T1 is deleted
    And Google is not called

  Scenario: expired ticket rejected and removed at callback
    Given ticket T1 has exp clock - 1
    When Google GETs /oauth/callback with state T1, code GoogleCode1
    Then the response is 400 invalid_request
    And ticket T1 is deleted
    And GoogleCodeExchange is not called
    And no MCP authorization code is stored

  Scenario Outline: malformed ticket is invalid_request not 500
    Given ticket T1 contains "<stored>"
    When C1 GETs /authorize/continue with ticket T1
    Then the response is 400 invalid_request
    And no Google redirect is returned

    Examples:
      | stored          |
      | not-json        |
      | []              |
      | null            |
      | {}              |
      | {"clientId":3}  |

  Scenario Outline: malformed ticket at callback is invalid_request not 500
    Given ticket T1 contains "<stored>"
    When Google GETs /oauth/callback with state T1, code GoogleCode1
    Then the response is 400 invalid_request
    And GoogleCodeExchange is not called
    And no MCP authorization code is stored

    Examples:
      | stored                                  |
      | not-json                                |
      | []                                      |
      | null                                    |
      | {}                                      |
      | {"redirect":"x","challenge":"y"}        |
      | {"redirect":"x","challenge":"y","exp":1} |

  Scenario: consumed ticket cannot replay through Google
    Given an active valid ticket T1
    When Google GETs /oauth/callback with state T1, code GoogleCode1
    And Google GETs /oauth/callback again with state T1, code GoogleCode2
    Then the first callback may store one MCP code
    And the replay response is 400 invalid_request
    And GoogleCodeExchange is called only for GoogleCode1
    And ticket T1 is absent

  Scenario: failed Google exchange does not leave replayable ticket
    Given an active valid ticket T1
    And GoogleCodeExchange rejects
    When Google GETs /oauth/callback with state T1, code GoogleCode1
    Then the response is rejected
    And ticket T1 is absent

  Scenario: missing ticket fields are invalid_request
    Given ticket T1 has no ticket id
    When C1 GETs /authorize/continue
    Then the response is 400 invalid_request

  Scenario: expired stored ticket does not poison other valid tickets
    Given ticket T1 contains malformed JSON
    And ticket T2 is active valid
    When C1 GETs /authorize/continue with ticket T2
    Then the response redirects to Google
    And ticket T1 remains irrelevant and no 500 occurs

Rule: Authorization code expiry, corruption, binding, and concurrency

  Scenario: code expires at injected clock boundary
    Given active unexpired code K1 has exp clock + 1
    When POST /token redeems K1 before exp
    Then redemption can proceed
    Given active unexpired code K2 has exp clock
    When POST /token redeems K2 at exp
    Then the response is 400 invalid_grant

  Scenario Outline: malformed code is invalid_grant not 500
    Given code K1 contains "<stored>"
    When C1 POSTs /token with grant_type authorization_code, code K1, code_verifier V1, client_id CLIENT_ID, redirect_uri R1, resource MCP_AUDIENCE
    Then the response is 400 invalid_grant
    And no refresh object is written
    And no refresh-index object is written

    Examples:
      | stored                                                                         |
      | not-json                                                                       |
      | []                                                                             |
      | null                                                                           |
      | {}                                                                             |
      | {"sub":"u","challenge":"c","redirect":"r","exp":"soon"}                        |
      | {"sub":"u","challenge":"c","redirect":"r","exp":1,"clientId":3}                 |
      | {"sub":"u","challenge":"c","redirect":"r","exp":1,"clientId":"x","extra":true}  |

  Scenario Outline: authorization-code request shape
    When C1 POSTs /token with grant_type authorization_code and "<case>"
    Then the response is "<error>"
    And code is not redeemed

    Examples:
      | case                         | error           |
      | code absent                  | invalid_request |
      | code_verifier absent         | invalid_request |
      | client_id absent             | invalid_request |
      | redirect_uri absent          | invalid_request |
      | resource absent              | invalid_target  |
      | resource wrong               | invalid_target  |
      | client_id wrong              | invalid_grant   |
      | redirect_uri wrong           | invalid_grant   |
      | code_verifier wrong          | invalid_grant   |
      | client_id type wrong         | invalid_request |
      | redirect_uri type wrong      | invalid_request |
      | code type wrong              | invalid_request |
      | code_verifier type wrong     | invalid_request |
      | grant_type unsupported       | unsupported_grant |
      | grant_type absent            | unsupported_grant |

  Scenario: wrong client_id does not redeem a valid code
    Given an active valid code K1 for clientId CLIENT_ID
    When C1 POSTs /token with grant_type authorization_code, code K1, code_verifier V1, client_id OTHER_CLIENT, redirect_uri R1, resource MCP_AUDIENCE
    Then the response is 400 invalid_grant
    And K1 remains unclaimed
    When C1 POSTs /token with grant_type authorization_code, code K1, code_verifier V1, client_id CLIENT_ID, redirect_uri R1, resource MCP_AUDIENCE
    Then redemption can proceed

  Scenario: wrong redirect_uri does not redeem a valid code
    Given an active valid code K1 for redirect R1
    When C1 POSTs /token with grant_type authorization_code, code K1, code_verifier V1, client_id CLIENT_ID, redirect_uri OTHER_REDIRECT, resource MCP_AUDIENCE
    Then the response is 400 invalid_grant
    And K1 remains unclaimed

  Scenario: wrong code_verifier does not redeem a valid code
    Given an active valid code K1 for challenge Ch1
    When C1 POSTs /token with grant_type authorization_code, code K1, code_verifier OTHER_VERIFIER, client_id CLIENT_ID, redirect_uri R1, resource MCP_AUDIENCE
    Then the response is 400 invalid_grant
    And K1 remains unclaimed

  Scenario: already redeemed code cannot redeem again
    Given code K1 was redeemed
    When C1 POSTs /token with valid code K1 fields
    Then the response is 400 invalid_grant
    And only one refresh-index + per-user refresh object pair exists for that redemption

  Scenario: concurrent valid redeems produce exactly one success
    Given an active valid code K1
    When two concurrent POST /token requests redeem K1 with identical valid fields
    Then exactly one response is 200
    And the other response is 400 invalid_grant
    And only one refresh-index + per-user refresh object pair results
    And K1 is absent

  Scenario: claim precondition failure returns invalid_grant
    Given an active valid code K1
    And ObjectStore put for K1 ifMatch raw rejects PreconditionFailed
    When C1 POSTs /token with valid K1 fields
    Then the response is 400 invalid_grant
    And delete is not called by this caller

Rule: Refresh resource, corruption, index, expiry, and O(1)

  Scenario: omitted resource is accepted on refresh
    Given a current refresh token R1
    When C1 POSTs /token with grant_type refresh_token, refresh_token R1, and no resource
    Then redemption can proceed

  Scenario: matching resource is accepted on refresh
    Given a current refresh token R1
    When C1 POSTs /token with grant_type refresh_token, refresh_token R1, resource MCP_AUDIENCE
    Then redemption can proceed

  Scenario: wrong resource on refresh is invalid_target
    Given a current refresh token R1
    When C1 POSTs /token with grant_type refresh_token, refresh_token R1, resource NOT_MCP_AUDIENCE
    Then the response is 400 invalid_target
    And current hash is kept
    And current refresh-index is kept
    And no refresh object is overwritten

  Scenario: wrong resource check runs before any refresh scan
    Given no refresh token R1 exists
    When C1 POSTs /token with grant_type refresh_token, refresh_token R1, resource NOT_MCP_AUDIENCE
    Then the response is 400 invalid_target
    And no per-user reads occur

  Scenario: missing refresh token request field is invalid_request
    When C1 POSTs /token with grant_type refresh_token and no refresh_token
    Then the response is 400 invalid_request

  Scenario: mismatched refresh token is rejected and current hash kept
    Given per-user refresh object for U1 has hash sha256(R_current), exp clock + 1 day
    And refresh-index sha256(R_current) points at per-user refresh object
    When C1 POSTs /token with grant_type refresh_token, refresh_token R_other
    Then the response is rejected
    And per-user refresh object still has hash sha256(R_current)
    And refresh-index sha256(R_current) remains
    And no scan reads other users

  Scenario: expired refresh token is rejected and current hash kept
    Given per-user refresh object for U1 has hash sha256(R1), exp clock - 1
    And refresh-index sha256(R1) points at per-user refresh object
    When C1 POSTs /token with grant_type refresh_token, refresh_token R1
    Then the response is rejected
    And per-user refresh object still has hash sha256(R1)
    And refresh-index sha256(R1) remains

  Scenario Outline: corrupt matched refresh object is rejected not 500
    Given per-user refresh object for U1 contains "<stored>"
    And refresh-index sha256(R1) points at per-user refresh object
    When C1 POSTs /token with grant_type refresh_token, refresh_token R1
    Then the response is rejected
    And no other user's refresh object is read
    And no 500 occurs

    Examples:
      | stored                                         |
      | not-json                                       |
      | []                                             |
      | null                                           |
      | {}                                             |
      | {"hash":"x","exp":"soon"}                      |
      | {"hash":"x","exp":1}                           |
      | {"hash":3,"exp":1,"sub":"u"}                   |

  Scenario Outline: corrupt or mismatched refresh-index is rejected not 500
    Given refresh-index sha256(R1) contains "<stored>"
    When C1 POSTs /token with grant_type refresh_token, refresh_token R1
    Then the response is rejected
    And per-user scan is not attempted
    And no 500 occurs

    Examples:
      | stored                  |
      | not-json                |
      | []                      |
      | null                    |
      | {}                      |
      | {"key":3}               |
      | {"key":"x"}             |
      | {"key":"conquarrow/oauth/tickets/x"} |
      | {"key":"conquarrow/users/u/other.json"} |
      | {"key":"conquarrow/users/u/mcp-refresh.json","extra":true} |

  Scenario: corrupt unrelated user objects cannot break refresh
    Given per-user refresh object for U1 has hash sha256(R1), exp clock + 1 day
    And refresh-index sha256(R1) points at per-user refresh object for U1
    And per-user refresh object for U2 contains malformed JSON
    And per-user refresh object for U3 contains malformed JSON
    When C1 POSTs /token with grant_type refresh_token, refresh_token R1
    Then redemption can proceed
    And U2 + U3 are never read

  Scenario: refresh lookup reads one index object + one per-user object
    Given a current refresh token R1
    When C1 POSTs /token with grant_type refresh_token, refresh_token R1
    Then listPrefix is not called
    And no key sorting is done
    And store reads are exactly refresh-index sha256(R1) + per-user mcp-refresh.json
    And store writes are exactly per-user mcp-refresh.json + new refresh-index
    And store delete is exactly old refresh-index sha256(R1)
    And no reads or writes happen for any other user

  Scenario: refresh rotation removes old index and leaves no stale hash
    Given refresh-index sha256(R_old) points at per-user refresh object
    When C1 POSTs /token with grant_type refresh_token, refresh_token R_old
    Then per-user refresh object hash equals sha256(R_new)
    And refresh-index sha256(R_old) is absent
    And refresh-index sha256(R_new) points at per-user refresh object
    And no other refresh-index object exists for per-user refresh object
    And replay of R_old is rejected
    And replay of R_old does not accidentally find stale sha256(R_old)

  Scenario: sub fallback remains userHash when stored sub is not a string
    Given per-user refresh object has hash sha256(R1), exp clock + 1 day, sub 3
    And refresh-index sha256(R1) points at per-user refresh object for U1
    When C1 POSTs /token with grant_type refresh_token, refresh_token R1
    Then per-user refresh object after rotation has sub U1
    And response redemption can proceed

Rule: Cold start

  Scenario Outline: empty MCP_JWT_SECRET fails closed at cold start
    Given env MCP_JWT_SECRET is "<value>"
    When createHandler is called
    Then it throws
    And no request handler is returned
    And no secret value appears in the error
    And no OAuth ticket / code / refresh object can be read or written

    Examples:
      | value |
      |       |
      | ""    |
      | "   " |
      | "\t"  |
      | "\n"  |

  Scenario: missing MCP_JWT_SECRET fails closed at cold start
    Given env has no MCP_JWT_SECRET
    When createHandler is called
    Then it throws

  Scenario: non-empty MCP_JWT_SECRET constructs handler
    Given env MCP_JWT_SECRET is non-empty
    When createHandler is called
    Then construction does not throw because of JWT secret

Rule: Stored corruption across OAuth doors

  Scenario Outline: corrupt stored JSON does not cause 500
    Given "<key>" contains malformed JSON
    When "<flow>" reads it
    Then response status is not 500
    And documented OAuth error shape is returned

    Examples:
      | key                                                      | flow                 |
      | conquarrow/oauth/tickets/T1                              | /authorize/continue  |
      | conquarrow/oauth/tickets/T1                              | /oauth/callback      |
      | conquarrow/oauth/codes/K1                                | /token               |
      | conquarrow/oauth/refresh-index/<sha256-R1>               | /token refresh       |
      | conquarrow/users/U1/mcp-refresh.json                     | /token refresh       |
      | conquarrow/users/U1/mcp-refresh.json + unrelated corrupt | /token refresh       |

Rule: Docs, infra, and shipped constraints

  Scenario: Lambda timeouts remain documented rather than silently changed
    Given infra template has MoveFunction Timeout 60 and McpFunction Timeout 60
    Then comments document API Gateway 30 s cap
    And comments document ADVANCE_BUDGET_MS 20 s
    And comments document why lowering Move would undo advance-progress
    And comments document why 60 is kept
    And no shipped advance-progress requirement is contradicted

  Scenario: MCP template no longer accepts empty JWT secret by default
    Given infra template parameter McpJwtSecret
    Then Default is not empty string
    And NoEcho is true
    And MCP_JWT_SECRET references McpJwtSecret

  Scenario: no DCR is added
    Given POST /register and GET /register
    When callers ask
    Then both are 404
    And authorization server metadata has no registration_endpoint
    And client matrix says DCR-only clients cannot work
    And ADR 0009 remains cited

  Scenario: observe and move on unknown well-formed invite are not bad-handle
    Given an MCP access token for user U1
    When U1 calls observe or move with a well-formed unknown invite handle
    Then result stop is true
    And reason is not-seated
    And error is not bad-handle
    When U1 calls observe or move with a handle that is not a token
    Then error is bad-handle
