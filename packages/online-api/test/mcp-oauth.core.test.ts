/**
 * docs/spec/mcp-oauth/mcp-oauth.core.feature — one component test per scenario.
 *
 * @see docs/spec/mcp-oauth/mcp-oauth.md
 */

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ALICE,
  CLIENT_ID,
  CLOCK,
  CODE,
  EXPIRES_IN,
  GOOGLE_CODE,
  MCP_AUDIENCE,
  MCP_ISSUER,
  OTHER_CLIENT,
  REDIRECT,
  REFRESH_TTL_MS,
  STATE,
  TICKET,
  TICKET_TTL_MS,
  USER,
  VERIFIER,
  activeCode,
  activeTicket,
  authorizeQuery,
  callDoor,
  closeOauth,
  codeFields,
  codeKey,
  headerOf,
  jsonOf,
  oauthError,
  openOauth,
  programCimd,
  programGoogleOk,
  puts,
  refreshFields,
  refreshIndexKey,
  refreshKey,
  s256,
  seedCode,
  seedRefresh,
  seedTicket,
  sha256,
  stored,
  ticketKey,
  ticketKeys,
  type DoorSettled,
} from './mcp-oauth.support';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

afterEach(closeOauth);

const expectError = (settled: DoorSettled, status: number, error: string): void => {
  expect(settled.thrown, 'door threw').toBeUndefined();
  expect(settled.result?.statusCode).toBe(status);
  expect(oauthError(settled.result)).toBe(error);
};

describe('MCP OAuth conformance and hardening', () => {
  it('Valid CIMD PKCE authorization request stores an expiring bound ticket', async () => {
    const rig = openOauth();
    programCimd(rig);

    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/authorize',
      query: authorizeQuery(),
    });

    expect(settled.thrown).toBeUndefined();
    expect(settled.result?.statusCode).toBe(200);
    expect(settled.result?.body).toContain('127.0.0.1');
    const written = puts(rig);
    expect(written).toHaveLength(1);
    expect(JSON.parse(written[0]?.body ?? 'null')).toEqual({
      clientId: CLIENT_ID,
      redirect: REDIRECT,
      challenge: s256(VERIFIER),
      resource: MCP_AUDIENCE,
      clientState: STATE,
      exp: CLOCK + TICKET_TTL_MS,
    });
    expect([...rig.data.keys()].some((key) => key.startsWith('conquarrow/oauth/codes/'))).toBe(false);
    expect(rig.metadata.probe.on('fetch').calls[0]?.args[0]).toBe(CLIENT_ID);
  });

  it('CIMD fetch rejection is invalid_client', async () => {
    const rig = openOauth();
    rig.metadata.probe.on('fetch').once().reject(new Error('dns failure'));

    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/authorize',
      query: authorizeQuery(),
    });

    expectError(settled, 400, 'invalid_client');
    expect(ticketKeys(rig)).toEqual([]);
    expect([...rig.data.keys()].some((key) => key.startsWith('conquarrow/oauth/codes/'))).toBe(false);
  });

  it('CIMD invalid JSON or document mismatch is refused', async () => {
    const rig = openOauth();
    const cases = [
      '{',
      JSON.stringify({ client_id: OTHER_CLIENT, redirect_uris: [REDIRECT] }),
      JSON.stringify({ client_id: CLIENT_ID, redirect_uris: ['http://127.0.0.1:9/other'] }),
    ];
    for (const body of cases) {
      programCimd(rig, body);
      const before = [...rig.data.keys()];
      const settled = await callDoor(rig, {
        method: 'GET',
        path: '/authorize',
        query: authorizeQuery(),
      });
      expect(settled.thrown, body).toBeUndefined();
      expect(settled.result?.statusCode, body).toBe(400);
      expect(['invalid_client', 'invalid_redirect']).toContain(oauthError(settled.result));
      expect([...rig.data.keys()]).toEqual(before);
    }
  });

  it('response_type must be code', async () => {
    const rig = openOauth();
    programCimd(rig);

    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/authorize',
      query: authorizeQuery({ response_type: 'token' }),
    });

    expectError(settled, 400, 'unsupported_response_type');
    rig.metadata.probe.on('fetch').expect.neverCalled();
    expect(ticketKeys(rig)).toEqual([]);
  });

  it('CLI CIMD is served for command-line clients', async () => {
    const rig = openOauth();
    const artifact = JSON.parse(
      readFileSync(resolve(root, 'docs/mcp-oauth/cimd-cli-client.json'), 'utf8'),
    ) as {
      client_id: string;
      redirect_uris: string[];
      token_endpoint_auth_method: string;
      response_types: string[];
      grant_types: string[];
      client_secret?: string;
    };

    const settled = await callDoor(rig, { method: 'GET', path: '/cimd/cli-client.json' });

    expect(settled.thrown).toBeUndefined();
    expect(settled.result?.statusCode).toBe(200);
    const body = JSON.parse(settled.result?.body ?? 'null') as typeof artifact;
    expect(body).toEqual(artifact);
    expect(body.client_id).toBe(`${MCP_ISSUER}/cimd/cli-client.json`);
    expect(body.token_endpoint_auth_method).toBe('none');
    expect(body.response_types).toEqual(['code']);
    expect(body.grant_types).toEqual(['authorization_code', 'refresh_token']);
    expect(body.redirect_uris.some((uri) => uri.startsWith('http://127.0.0.1'))).toBe(true);
    expect(body.client_secret).toBeUndefined();
  });

  it('Continue an active ticket redirects to Google with PKCE', async () => {
    const rig = openOauth();
    seedTicket(rig, TICKET, activeTicket());

    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/authorize/continue',
      query: { ticket: TICKET },
    });

    expect(settled.thrown).toBeUndefined();
    const location = headerOf(settled.result ?? { statusCode: 0, headers: {}, body: '' }, 'location');
    const google = new URL(location ?? 'https://example.invalid/');
    expect(settled.result?.statusCode).toBe(302);
    expect(typeof (stored(rig, ticketKey(TICKET)) as { googleVerifier?: unknown }).googleVerifier).toBe(
      'string',
    );
    expect(google.hostname).toBe('accounts.google.com');
    expect(google.searchParams.get('response_type')).toBe('code');
    expect(google.searchParams.get('redirect_uri')).toBe(`${MCP_ISSUER}/oauth/callback`);
    expect(google.searchParams.get('state')).toBe(TICKET);
    expect(google.searchParams.get('code_challenge_method')).toBe('S256');
    expect(google.searchParams.get('client_id')).toBe('google-auth-client');
    expect(google.searchParams.get('scope')).toBe('openid profile');
  });

  it('Google callback stores one bound one-time code and removes ticket', async () => {
    const rig = openOauth();
    const verifier = 'g'.repeat(64);
    seedTicket(rig, TICKET, activeTicket(CLOCK + TICKET_TTL_MS, { googleVerifier: verifier }));
    programGoogleOk(rig);

    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/oauth/callback',
      query: { state: TICKET, code: GOOGLE_CODE },
    });

    expect(settled.thrown).toBeUndefined();
    expect(rig.codeExchange.probe.on('exchange').calls[0]?.args).toEqual([
      GOOGLE_CODE,
      `${MCP_ISSUER}/oauth/callback`,
      verifier,
    ]);
    expect(rig.googleMock.probe.on('verify').calls).toHaveLength(1);
    expect(rig.data.has(ticketKey(TICKET))).toBe(false);
    const back = new URL(headerOf(settled.result ?? { statusCode: 0, headers: {}, body: '' }, 'location') ?? 'http://127.0.0.1/missing');
    const ours = back.searchParams.get('code') ?? '';
    expect(stored(rig, codeKey(ours))).toEqual({
      sub: ALICE.sub,
      challenge: s256(VERIFIER),
      redirect: REDIRECT,
      clientId: CLIENT_ID,
      exp: CLOCK + 60_000,
    });
    expect(back.searchParams.get('iss')).toBe(MCP_ISSUER);
    expect(back.searchParams.get('state')).toBe(STATE);
    expect(rig.data.has(refreshKey(USER))).toBe(false);
  });

  it('Valid authorization code redeems once with bound client and redirect', async () => {
    const rig = openOauth();
    seedCode(rig, CODE, activeCode());

    const first = await callDoor(rig, {
      method: 'POST',
      path: '/token',
      body: JSON.stringify(codeFields()),
    });
    const body = jsonOf(first.result ?? { statusCode: 0, headers: {}, body: '' }) as {
      access_token?: string;
      refresh_token?: string;
      token_type?: string;
      expires_in?: number;
    };

    expect(first.thrown).toBeUndefined();
    expect(first.result?.statusCode).toBe(200);
    expect(body.token_type).toBe('Bearer');
    expect(body.expires_in).toBe(EXPIRES_IN);
    expect(rig.data.has(codeKey(CODE))).toBe(false);
    const refresh = body.refresh_token ?? '';
    expect(stored(rig, refreshKey(USER))).toEqual({
      hash: sha256(refresh),
      exp: CLOCK + REFRESH_TTL_MS,
      sub: ALICE.sub,
    });
    expect(stored(rig, refreshIndexKey(sha256(refresh)))).toEqual({ key: refreshKey(USER) });
    expect(rig.signer.signed[0]).toEqual({
      iss: MCP_ISSUER,
      aud: MCP_AUDIENCE,
      sub: ALICE.sub,
      iat: CLOCK,
      exp: CLOCK + 15 * 60 * 1000,
    });

    const again = await callDoor(rig, {
      method: 'POST',
      path: '/token',
      body: JSON.stringify(codeFields()),
    });
    expectError(again, 400, 'invalid_grant');
  });

  it('Bad or expired code is invalid_grant', async () => {
    const rig = openOauth();

    const settled = await callDoor(rig, {
      method: 'POST',
      path: '/token',
      body: JSON.stringify(codeFields()),
    });

    expectError(settled, 400, 'invalid_grant');
    expect(rig.data.has(refreshKey(USER))).toBe(false);
    expect([...rig.data.keys()].some((key) => key.startsWith('conquarrow/oauth/refresh-index/'))).toBe(
      false,
    );
  });

  it('Refresh rotates token and returns expires_in without requiring resource', async () => {
    const rig = openOauth();
    const previous = 'c'.repeat(64);
    const seeded = seedRefresh(rig, previous, CLOCK + 24 * 60 * 60 * 1000);

    const rotated = await callDoor(rig, {
      method: 'POST',
      path: '/token',
      body: JSON.stringify(refreshFields(previous)),
    });
    const body = jsonOf(rotated.result ?? { statusCode: 0, headers: {}, body: '' }) as {
      access_token?: string;
      refresh_token?: string;
      token_type?: string;
      expires_in?: number;
    };

    expect(rotated.thrown).toBeUndefined();
    expect(rotated.result?.statusCode).toBe(200);
    expect(body.token_type).toBe('Bearer');
    expect(body.expires_in).toBe(EXPIRES_IN);
    const next = body.refresh_token ?? '';
    expect(next).not.toBe(previous);
    expect(stored(rig, refreshKey(USER))).toEqual({
      hash: sha256(next),
      exp: CLOCK + REFRESH_TTL_MS,
      sub: ALICE.sub,
    });
    expect(rig.data.has(refreshIndexKey(seeded.digest))).toBe(false);
    expect(stored(rig, refreshIndexKey(sha256(next)))).toEqual({ key: refreshKey(USER) });

    const replay = await callDoor(rig, {
      method: 'POST',
      path: '/token',
      body: JSON.stringify(refreshFields(previous)),
    });
    expect(replay.thrown).toBeUndefined();
    expect(replay.result?.statusCode).toBeGreaterThanOrEqual(400);
    expect(oauthError(replay.result)).not.toBeUndefined();
  });

  it('Matching resource on refresh is accepted', async () => {
    const rig = openOauth();
    seedRefresh(rig, 'd'.repeat(64));

    const settled = await callDoor(rig, {
      method: 'POST',
      path: '/token',
      body: JSON.stringify(refreshFields('d'.repeat(64), { resource: MCP_AUDIENCE }, [])),
    });
    const body = jsonOf(settled.result ?? { statusCode: 0, headers: {}, body: '' }) as {
      token_type?: string;
      expires_in?: number;
      refresh_token?: string;
      access_token?: string;
    };

    expect(settled.thrown).toBeUndefined();
    expect(settled.result?.statusCode).toBe(200);
    expect(body.token_type).toBe('Bearer');
    expect(body.expires_in).toBe(EXPIRES_IN);
    expect(typeof body.access_token).toBe('string');
    expect(typeof body.refresh_token).toBe('string');
  });

  it('Stored corrupt OAuth JSON is rejected without 500', async () => {
    const rig = openOauth();
    seedTicket(rig, TICKET, 'not-json');
    seedCode(rig, CODE, 'not-json');
    rig.data.set(refreshIndexKey(sha256('e'.repeat(64))), 'not-json');
    rig.data.set(refreshKey(USER), 'not-json');

    const continued = await callDoor(rig, {
      method: 'GET',
      path: '/authorize/continue',
      query: { ticket: TICKET },
    });
    const redeemed = await callDoor(rig, {
      method: 'POST',
      path: '/token',
      body: JSON.stringify(codeFields()),
    });
    const refreshed = await callDoor(rig, {
      method: 'POST',
      path: '/token',
      body: JSON.stringify(refreshFields('e'.repeat(64))),
    });

    for (const settled of [continued, redeemed, refreshed]) {
      expect(settled.thrown).toBeUndefined();
      expect(settled.result?.statusCode).toBeGreaterThanOrEqual(400);
      expect(settled.result?.statusCode).toBeLessThan(500);
      expect(oauthError(settled.result)).toBeTruthy();
    }
    expect(rig.data.get(refreshKey(USER))).toBe('not-json');
  });
});
