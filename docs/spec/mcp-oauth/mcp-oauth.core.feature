# language: en
# Core happy-path scenarios for docs/spec/mcp-oauth/mcp-oauth.md

Feature: MCP OAuth conformance and hardening
  As a CLI or IDE agent
  I want a conformant MCP OAuth server
  So that I can authorize, redeem, refresh, and recover without invented or insecure behaviour

Background:
  Given an MCP OAuth server at MCP_ISSUER
  And MCP_AUDIENCE is the exact protected resource
  And CLI client C1 uses CIMD at CLIENT_ID
  And CLI client C1 registered redirect R1 in its CIMD
  And PKCE verifier V1 has S256 challenge Ch1
  And Google returns a verified identity for user U1

Rule: Authorization request

  Scenario: Valid CIMD PKCE authorization request stores an expiring bound ticket
    Given CIMD at CLIENT_ID contains client_id CLIENT_ID and redirect_uris including R1
    When C1 GETs /authorize with response_type code, client_id CLIENT_ID, redirect_uri R1, code_challenge Ch1, code_challenge_method S256, resource MCP_AUDIENCE, state S1
    Then the response is 200 naming R1's host
    And a ticket is stored containing clientId CLIENT_ID, redirect R1, challenge Ch1, resource MCP_AUDIENCE, clientState S1, exp clock + TICKET_TTL_MS
    And no authorization code is stored
    And CIMD was fetched at CLIENT_ID

  Scenario: CIMD fetch rejection is invalid_client
    Given CIMD at CLIENT_ID cannot be fetched
    When C1 GETs /authorize with response_type code, client_id CLIENT_ID, redirect_uri R1, code_challenge Ch1, code_challenge_method S256, resource MCP_AUDIENCE
    Then the response is 400 invalid_client
    And no ticket is stored
    And no authorization code is stored

  Scenario: CIMD invalid JSON or document mismatch is refused
    Given CIMD at CLIENT_ID returns invalid JSON or a document whose client_id is not CLIENT_ID or redirect_uris does not allow R1
    When C1 GETs /authorize with response_type code, client_id CLIENT_ID, redirect_uri R1, code_challenge Ch1, code_challenge_method S256, resource MCP_AUDIENCE
    Then the response is a refusal
    And no ticket is stored

  Scenario: response_type must be code
    Given CIMD at CLIENT_ID contains client_id CLIENT_ID and redirect_uris including R1
    When C1 GETs /authorize without response_type code
    Then the response is 400 unsupported_response_type
    And CIMD is not fetched
    And no ticket is stored

  Scenario: CLI CIMD is served for command-line clients
    When C1 GETs /cimd/cli-client.json without auth
    Then the response is 200 JSON
    And client_id equals MCP_ISSUER + /cimd/cli-client.json
    And token_endpoint_auth_method is none
    And response_types contains only code
    And grant_types contains authorization_code and refresh_token
    And redirect_uris include a listed loopback callback
    And no client secret is returned

Rule: Continue and callback

  Scenario: Continue an active ticket redirects to Google with PKCE
    Given an active unexpired ticket T1 stored for CLIENT_ID, R1, Ch1
    When C1 GETs /authorize/continue with ticket T1
    Then ticket T1 has googleVerifier
    And the response redirects to Google authorization
    And Google receives response_type code, redirect_uri MCP_ISSUER + /oauth/callback, state T1, S256 code_challenge, client_id GoogleAuthClientId
    And Google receives scope openid profile

  Scenario: Google callback stores one bound one-time code and removes ticket
    Given an active unexpired ticket T1 stored for CLIENT_ID, R1, Ch1
    And /authorize/continue stored googleVerifier G1
    When Google GETs /oauth/callback with state T1, code GoogleCode1
    Then GoogleCodeExchange receives GoogleCode1, MCP_ISSUER + /oauth/callback, G1
    Then GoogleVerifier verifies the returned Google ID token
    And ticket T1 is deleted
    And a code K1 is stored containing sub U1, challenge Ch1, redirect R1, clientId CLIENT_ID, exp clock + 60_000
    And the response redirects to R1 with code K1, iss MCP_ISSUER, and original clientState S1
    And no refresh token object is written yet

Rule: Authorization code token

  Scenario: Valid authorization code redeems once with bound client and redirect
    Given an active unexpired code K1 stored for sub U1, challenge Ch1, redirect R1, clientId CLIENT_ID
    When C1 POSTs /token with grant_type authorization_code, code K1, code_verifier V1, client_id CLIENT_ID, redirect_uri R1, resource MCP_AUDIENCE
    Then K1 cannot be redeemed by any other caller
    And K1 is deleted
    And per-user refresh object for U1 contains hash sha256(refresh_token), exp clock + 30 days, sub U1
    And refresh-index sha256(refresh_token) points at per-user refresh object
    And the response is 200 access_token, refresh_token, token_type Bearer, expires_in 900
    And access token claims are iss MCP_ISSUER, aud MCP_AUDIENCE, sub U1, iat clock, exp clock + 15 minutes

  Scenario: Bad or expired code is invalid_grant
    Given no active unexpired valid code K1 is stored
    When C1 POSTs /token with grant_type authorization_code, code K1, code_verifier V1, client_id CLIENT_ID, redirect_uri R1, resource MCP_AUDIENCE
    Then the response is 400 invalid_grant
    And no new refresh token object is written
    And no new refresh-index object is written

Rule: Refresh token

  Scenario: Refresh rotates token and returns expires_in without requiring resource
    Given per-user refresh object for U1 has hash sha256(R_old), exp clock + 1 day, sub U1
    And refresh-index sha256(R_old) points at per-user refresh object
    When C1 POSTs /token with grant_type refresh_token, refresh_token R_old
    Then per-user refresh object has hash sha256(R_new), exp clock + 30 days, sub U1
    And refresh-index sha256(R_old) is deleted
    And refresh-index sha256(R_new) points at per-user refresh object
    And the response is 200 access_token, refresh_token R_new, token_type Bearer, expires_in 900
    When C1 POSTs /token with grant_type refresh_token, refresh_token R_old
    Then the replay response is rejected

  Scenario: Matching resource on refresh is accepted
    Given a current refresh token R1 for user U1
    When C1 POSTs /token with grant_type refresh_token, refresh_token R1, resource MCP_AUDIENCE
    Then the response is 200 access_token, refresh_token, token_type Bearer, expires_in 900

  Scenario: Stored corrupt OAuth JSON is rejected without 500
    Given a stored OAuth ticket, code, refresh-index, or per-user refresh object contains malformed JSON or a non-object
    When the matching OAuth flow reads it
    Then the response is a documented 4xx refusal
    And no stored object is overwritten by accident
