/**
 * docs/spec/mcp-oauth/SCENARIOS.md — one `@hochgi/test-kit` test per diagram
 * path, including every `alt` and `opt`. Diagram 6 is
 * `cimd-fetch.scenarios.test.ts` (the hardened leaf is the component).
 *
 * 60 paths: D1×8 D2×7 D3×8 D4×12 D5×10 D6×9 D7×2 D8×2 D9×2.
 *
 * @see docs/spec/mcp-oauth/SCENARIOS.md
 */

import { readFileSync } from 'node:fs';
import { env } from 'node:process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createProbedMock } from '@hochgi/test-kit-mock';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CIMD_MAX_BYTES,
  createCimdFetch,
  type CimdHostResolver,
  type CimdHttpFetch,
} from '../src/cimd-fetch';
import { ADVANCE_BUDGET_MS } from '../src/game-advance';
import type { McpHttpResult } from '../src/mcp-http';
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
  OTHER_REDIRECT,
  OTHER_VERIFIER,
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
  HANG_BOUND_MS,
  callDoor,
  closeOauth,
  codeFields,
  codeKey,
  deletes,
  gets,
  headerOf,
  httpResponse,
  jsonOf,
  oauthError,
  openOauth,
  ops,
  programCimd,
  programGoogleOk,
  puts,
  raceProductionTimer,
  watchScheduledTimeouts,
  refreshFields,
  refreshIndexKey,
  refreshKey,
  s256,
  seedCode,
  seedRefresh,
  seedTicket,
  sha256,
  stored,
  textBody,
  ticketKey,
  ticketKeys,
  type DoorSettled,
  type OauthRig,
} from './mcp-oauth.support';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (path: string): string => readFileSync(resolve(root, path), 'utf8');

afterEach(async () => {
  await closeOauth();
});

const expectError = (settled: DoorSettled, status: number, error: string): void => {
  expect(settled.thrown, 'door threw instead of an OAuth response').toBeUndefined();
  expect(settled.result?.statusCode).toBe(status);
  expect(oauthError(settled.result)).toBe(error);
};

const authorize = (rig: OauthRig, query: Readonly<Record<string, string>>): Promise<DoorSettled> =>
  callDoor(rig, { method: 'GET', path: '/authorize', query });

const postToken = (rig: OauthRig, body: string): Promise<DoorSettled> =>
  callDoor(rig, { method: 'POST', path: '/token', body });

const codeKeys = (rig: OauthRig): readonly string[] =>
  [...rig.data.keys()].filter((key) => key.startsWith('conquarrow/oauth/codes/'));

describe('SCENARIOS.md 1 — /authorize', () => {
  it('alt response_type missing or not code: 400 unsupported_response_type, no CIMD fetch, no ticket', async () => {
    const rig = openOauth();
    programCimd(rig);

    const settled = await authorize(rig, authorizeQuery({ response_type: null }));

    expectError(settled, 400, 'unsupported_response_type');
    rig.metadata.probe.on('fetch').expect.neverCalled();
    expect(ticketKeys(rig)).toEqual([]);
    expect(ops(rig)).toEqual([]);
  });

  it('alt client_id syntax refused: 400 invalid_client, no CIMD fetch, no ticket', async () => {
    const rig = openOauth();
    programCimd(rig);

    const settled = await authorize(rig, authorizeQuery({ client_id: 'https://127.0.0.1/client.json' }));

    expectError(settled, 400, 'invalid_client');
    rig.metadata.probe.on('fetch').expect.neverCalled();
    expect(ticketKeys(rig)).toEqual([]);
  });

  it('alt required PKCE resource redirect invalid: 400 invalid_request, no ticket', async () => {
    const rig = openOauth();
    programCimd(rig);

    const settled = await authorize(rig, authorizeQuery({ code_challenge: null }));

    expectError(settled, 400, 'invalid_request');
    expect(ticketKeys(rig)).toEqual([]);
    expect(puts(rig)).toEqual([]);
  });

  it('alt Metadata.fetch rejects: 400 invalid_client, no ticket', async () => {
    const rig = openOauth();
    rig.metadata.probe.on('fetch').once().reject(new Error('metadata fetch failed'));

    const settled = await authorize(rig, authorizeQuery());

    expectError(settled, 400, 'invalid_client');
    expect(rig.trace).toEqual([`Metadata.fetch ${CLIENT_ID}`]);
    expect(ticketKeys(rig)).toEqual([]);
    expect(puts(rig)).toEqual([]);
  });

  it('alt Metadata.fetch rejects: stalled CIMD DNS aborts after timeoutMs, 400 invalid_client, no ticket, no HTTP', async () => {
    const timeoutMs = 25;
    const rig = openOauth();
    const http = rig.rig.attach(
      createProbedMock<CimdHttpFetch>({ harness: rig.rig, methods: ['fetch'] }),
    );
    const resolver = rig.rig.attach(
      createProbedMock<CimdHostResolver>({ harness: rig.rig, methods: ['resolveHost'] }),
    );
    const leaf = createCimdFetch({
      fetchImpl: (url, init) => http.adapter.fetch(url, init),
      resolveHost: (hostname) => resolver.adapter.resolveHost(hostname),
      timeoutMs,
      maxBytes: CIMD_MAX_BYTES,
    });
    resolver.probe.on('resolveHost').always().answerWith(() => new Promise(() => undefined));
    http.probe.on('fetch').always().answer(httpResponse(200, textBody('programmed-but-not-fetched')));
    rig.metadata.probe.on('fetch').always().answerWith((call) => leaf.fetch(call.args[0]));

    const watch = watchScheduledTimeouts();
    const started = performance.now();
    const pending = authorize(rig, authorizeQuery());
    const scheduled = [...watch.delays];
    watch.restore();
    const raced = await raceProductionTimer(pending, started);

    expect(scheduled, 'production schedules setTimeout(timeoutMs), not a shorter timer').toEqual([timeoutMs]);
    expect(
      raced.via,
      `production timeoutMs=${String(timeoutMs)} did not fire; harness won at ${String(raced.elapsed)}ms`,
    ).toBe('production');
    expect(raced.elapsed).toBeLessThan(HANG_BOUND_MS);
    if (raced.value === undefined) throw new Error('production race missing value');
    expectError(raced.value, 400, 'invalid_client');
    expect(rig.trace).toEqual([`Metadata.fetch ${CLIENT_ID}`]);
    expect(resolver.probe.on('resolveHost').calls.map((call) => call.args[0])).toEqual(['ide.example']);
    expect(http.probe.on('fetch').calls.map((call) => call.args[1])).toEqual([]);
    http.probe.on('fetch').expect.neverCalled();
    expect(ticketKeys(rig)).toEqual([]);
    expect(puts(rig)).toEqual([]);
    expect(codeKeys(rig)).toEqual([]);
  });

  it('alt Metadata returns invalid JSON: 400 invalid_client, no ticket', async () => {
    const rig = openOauth();
    programCimd(rig, '{');

    const settled = await authorize(rig, authorizeQuery());

    expectError(settled, 400, 'invalid_client');
    expect(ops(rig)).toEqual(['Metadata.fetch']);
    expect(ticketKeys(rig)).toEqual([]);
  });

  it('alt document.client_id mismatch: 400 invalid_client, no ticket', async () => {
    const rig = openOauth();
    programCimd(rig, JSON.stringify({ client_id: OTHER_CLIENT, redirect_uris: [REDIRECT] }));

    const settled = await authorize(rig, authorizeQuery());

    expectError(settled, 400, 'invalid_client');
    expect(ops(rig)).toEqual(['Metadata.fetch']);
    expect(ticketKeys(rig)).toEqual([]);
  });

  it('alt requested redirect_uri not allowed: 400 invalid_redirect, no ticket', async () => {
    const rig = openOauth();
    programCimd(rig, JSON.stringify({ client_id: CLIENT_ID, redirect_uris: [OTHER_REDIRECT] }));

    const settled = await authorize(rig, authorizeQuery());

    expectError(settled, 400, 'invalid_redirect');
    expect(ops(rig)).toEqual(['Metadata.fetch']);
    expect(ticketKeys(rig)).toEqual([]);
  });

  it('alt document matches: fetch CIMD, put ticket with exp, 200 continue page, no Google redirect', async () => {
    const rig = openOauth();
    programCimd(rig);

    const settled = await authorize(rig, authorizeQuery());

    expect(settled.thrown).toBeUndefined();
    const result = settled.result;
    expect(result?.statusCode).toBe(200);
    expect(result?.headers['content-type']).toContain('text/html');
    expect(result?.body).toContain('127.0.0.1');
    expect(result?.body).toContain('/authorize/continue?ticket=');
    expect(headerOf(result ?? blank(), 'location') ?? '').not.toContain('google.com');
    expect(ops(rig)).toEqual(['Metadata.fetch', 'S3.put']);
    expect(rig.trace[0]).toBe(`Metadata.fetch ${CLIENT_ID}`);
    const written = puts(rig);
    expect(written).toHaveLength(1);
    expect(written[0]?.key.startsWith('conquarrow/oauth/tickets/')).toBe(true);
    expect(JSON.parse(written[0]?.body ?? 'null')).toEqual({
      clientId: CLIENT_ID,
      redirect: REDIRECT,
      challenge: s256(VERIFIER),
      resource: MCP_AUDIENCE,
      clientState: STATE,
      exp: CLOCK + TICKET_TTL_MS,
    });
    expect(codeKeys(rig)).toEqual([]);
  });
});

describe('SCENARIOS.md 2 — /authorize/continue', () => {
  it('alt ticket id missing: 400 invalid_request', async () => {
    const rig = openOauth();

    const settled = await callDoor(rig, { method: 'GET', path: '/authorize/continue' });

    expectError(settled, 400, 'invalid_request');
    rig.storeMock.probe.on('get').expect.neverCalled();
  });

  it('alt ticket object missing: get undefined, 400 invalid_request', async () => {
    const rig = openOauth();

    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/authorize/continue',
      query: { ticket: TICKET },
    });

    expectError(settled, 400, 'invalid_request');
    expect(gets(rig)).toEqual([ticketKey(TICKET)]);
    expect(puts(rig)).toEqual([]);
  });

  it('alt ticket JSON malformed: 400 invalid_request, not 500', async () => {
    const rig = openOauth();
    seedTicket(rig, TICKET, 'not-json');

    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/authorize/continue',
      query: { ticket: TICKET },
    });

    expectError(settled, 400, 'invalid_request');
    expect(gets(rig)).toEqual([ticketKey(TICKET)]);
    expect(headerOf(settled.result ?? blank(), 'location') ?? '').not.toContain('google');
  });

  it('alt ticket non-object or incomplete: 400 invalid_request', async () => {
    const rig = openOauth();
    seedTicket(rig, TICKET, '{}');

    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/authorize/continue',
      query: { ticket: TICKET },
    });

    expectError(settled, 400, 'invalid_request');
    expect(gets(rig)).toEqual([ticketKey(TICKET)]);
    expect(puts(rig)).toEqual([]);
    expect(headerOf(settled.result ?? blank(), 'location') ?? '').not.toContain('accounts.google.com');
  });

  it('alt ticket expired: delete ticket, 400 invalid_request, Google not called', async () => {
    const rig = openOauth();
    seedTicket(rig, TICKET, activeTicket(CLOCK - 1));

    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/authorize/continue',
      query: { ticket: TICKET },
    });

    expectError(settled, 400, 'invalid_request');
    expect(ops(rig)).toEqual(['S3.get', 'S3.delete']);
    expect(deletes(rig)).toEqual([ticketKey(TICKET)]);
    expect(rig.data.has(ticketKey(TICKET))).toBe(false);
    expect(headerOf(settled.result ?? blank(), 'location') ?? '').not.toContain('google');
  });

  it('alt ticket active / alt googleVerifier absent: put verifier, 302 Google authorization', async () => {
    const rig = openOauth();
    seedTicket(rig, TICKET, activeTicket());

    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/authorize/continue',
      query: { ticket: TICKET },
    });

    expect(settled.thrown).toBeUndefined();
    expect(settled.result?.statusCode).toBe(302);
    const google = new URL(headerOf(settled.result ?? blank(), 'location') ?? 'https://example.invalid/');
    expect(google.hostname).toBe('accounts.google.com');
    expect(google.searchParams.get('response_type')).toBe('code');
    expect(google.searchParams.get('redirect_uri')).toBe(`${MCP_ISSUER}/oauth/callback`);
    expect(google.searchParams.get('scope')).toBe('openid profile');
    expect(google.searchParams.get('state')).toBe(TICKET);
    expect(google.searchParams.get('code_challenge_method')).toBe('S256');
    expect(google.searchParams.get('code_challenge')).toBeTruthy();
    expect(google.searchParams.get('client_id')).toBe('google-auth-client');
    expect(ops(rig)).toEqual(['S3.get', 'S3.put']);
    const body = stored(rig, ticketKey(TICKET)) as { googleVerifier?: unknown; exp?: unknown };
    expect(typeof body.googleVerifier).toBe('string');
    expect(body.exp).toBe(CLOCK + TICKET_TTL_MS);
    expect(rig.data.has(ticketKey(TICKET))).toBe(true);
  });

  it('alt ticket active / alt googleVerifier already stored: reuse verifier, no second put', async () => {
    const rig = openOauth();
    const verifier = 'd'.repeat(64);
    seedTicket(rig, TICKET, activeTicket(CLOCK + TICKET_TTL_MS, { googleVerifier: verifier }));

    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/authorize/continue',
      query: { ticket: TICKET },
    });

    expect(settled.thrown).toBeUndefined();
    expect(settled.result?.statusCode).toBe(302);
    const google = new URL(headerOf(settled.result ?? blank(), 'location') ?? 'https://example.invalid/');
    expect(google.searchParams.get('code_challenge')).toBe(s256(verifier));
    expect(ops(rig)).toEqual(['S3.get']);
    expect(puts(rig)).toEqual([]);
    expect((stored(rig, ticketKey(TICKET)) as { googleVerifier?: unknown }).googleVerifier).toBe(verifier);
  });
});

describe('SCENARIOS.md 3 — /oauth/callback', () => {
  it('alt callback query missing: 400 invalid_request', async () => {
    const rig = openOauth();

    const settled = await callDoor(rig, { method: 'GET', path: '/oauth/callback', query: { state: TICKET } });

    expectError(settled, 400, 'invalid_request');
    rig.storeMock.probe.on('get').expect.neverCalled();
    rig.codeExchange.probe.on('exchange').expect.neverCalled();
  });

  it('alt ticket object missing: get undefined, 400 invalid_request', async () => {
    const rig = openOauth();

    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/oauth/callback',
      query: { state: TICKET, code: GOOGLE_CODE },
    });

    expectError(settled, 400, 'invalid_request');
    expect(gets(rig)).toEqual([ticketKey(TICKET)]);
    rig.codeExchange.probe.on('exchange').expect.neverCalled();
    expect(codeKeys(rig)).toEqual([]);
  });

  it('alt ticket JSON malformed: 400 invalid_request, not 500', async () => {
    const rig = openOauth();
    seedTicket(rig, TICKET, 'not-json');

    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/oauth/callback',
      query: { state: TICKET, code: GOOGLE_CODE },
    });

    expectError(settled, 400, 'invalid_request');
    rig.codeExchange.probe.on('exchange').expect.neverCalled();
    expect(codeKeys(rig)).toEqual([]);
  });

  it('alt ticket non-object incomplete, opt expired not taken: 400 invalid_request, no delete, no exchange', async () => {
    const rig = openOauth();
    seedTicket(rig, TICKET, JSON.stringify({ redirect: REDIRECT, challenge: s256(VERIFIER) }));

    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/oauth/callback',
      query: { state: TICKET, code: GOOGLE_CODE },
    });

    expectError(settled, 400, 'invalid_request');
    expect(ops(rig)).toEqual(['S3.get']);
    expect(deletes(rig)).toEqual([]);
    rig.codeExchange.probe.on('exchange').expect.neverCalled();
    expect(codeKeys(rig)).toEqual([]);
    expect(rig.data.has(ticketKey(TICKET))).toBe(true);
  });

  it('opt expired: delete ticket, 400 invalid_request, GoogleCodeExchange not called', async () => {
    const rig = openOauth();
    seedTicket(rig, TICKET, activeTicket(CLOCK - 1, { googleVerifier: 'g'.repeat(64) }));

    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/oauth/callback',
      query: { state: TICKET, code: GOOGLE_CODE },
    });

    expectError(settled, 400, 'invalid_request');
    expect(ops(rig)).toEqual(['S3.get', 'S3.delete']);
    expect(rig.data.has(ticketKey(TICKET))).toBe(false);
    rig.codeExchange.probe.on('exchange').expect.neverCalled();
    expect(codeKeys(rig)).toEqual([]);
  });

  it('alt GoogleCodeExchange rejects: ticket already removed, 401 invalid_token, no MCP code', async () => {
    const rig = openOauth();
    const verifier = 'g'.repeat(64);
    seedTicket(rig, TICKET, activeTicket(CLOCK + TICKET_TTL_MS, { googleVerifier: verifier }));
    rig.codeExchange.probe.on('exchange').once().reject(new Error('google code exchange failed'));

    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/oauth/callback',
      query: { state: TICKET, code: GOOGLE_CODE },
    });

    expectError(settled, 401, 'invalid_token');
    expect(ops(rig)).toEqual(['S3.get', 'S3.delete', 'GoogleCodeExchange.exchange']);
    expect(rig.codeExchange.probe.on('exchange').calls[0]?.args).toEqual([
      GOOGLE_CODE,
      `${MCP_ISSUER}/oauth/callback`,
      verifier,
    ]);
    expect(rig.data.has(ticketKey(TICKET))).toBe(false);
    expect(codeKeys(rig)).toEqual([]);
  });

  it('alt GoogleVerifier rejects: ticket already removed, 401 invalid_token, no MCP code', async () => {
    const rig = openOauth();
    seedTicket(rig, TICKET, activeTicket(CLOCK + TICKET_TTL_MS, { googleVerifier: 'g'.repeat(64) }));
    rig.codeExchange.probe.on('exchange').always().answer({ idToken: 'google-id' });
    rig.googleMock.probe.on('verify').always().answer({ ok: false, reason: 'invalid' });

    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/oauth/callback',
      query: { state: TICKET, code: GOOGLE_CODE },
    });

    expectError(settled, 401, 'invalid_token');
    expect(ops(rig)).toEqual([
      'S3.get',
      'S3.delete',
      'GoogleCodeExchange.exchange',
      'GoogleVerifier.verify',
    ]);
    expect(rig.googleMock.probe.on('verify').calls[0]?.args[0]).toBe('Bearer google-id');
    expect(rig.data.has(ticketKey(TICKET))).toBe(false);
    expect(codeKeys(rig)).toEqual([]);
  });

  it('alt Google verified: delete ticket, store bound code, 302 with code iss state, no refresh yet', async () => {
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
    expect(settled.result?.statusCode).toBe(302);
    expect(ops(rig)).toEqual([
      'S3.get',
      'S3.delete',
      'GoogleCodeExchange.exchange',
      'GoogleVerifier.verify',
      'S3.put',
      'S3.put',
    ]);
    expect(rig.codeExchange.probe.on('exchange').calls[0]?.args).toEqual([
      GOOGLE_CODE,
      `${MCP_ISSUER}/oauth/callback`,
      verifier,
    ]);
    expect(rig.data.has(ticketKey(TICKET))).toBe(false);
    const back = new URL(headerOf(settled.result ?? blank(), 'location') ?? 'http://127.0.0.1/missing');
    expect(back.origin + back.pathname).toBe('http://127.0.0.1:9/callback');
    expect(back.searchParams.get('iss')).toBe(MCP_ISSUER);
    expect(back.searchParams.get('state')).toBe(STATE);
    const ours = back.searchParams.get('code');
    expect(ours).toBeTruthy();
    expect(stored(rig, codeKey(ours ?? ''))).toEqual({
      sub: ALICE.sub,
      challenge: s256(VERIFIER),
      redirect: REDIRECT,
      clientId: CLIENT_ID,
      exp: CLOCK + 60_000,
    });
    expect(rig.data.has(refreshKey(USER))).toBe(false);
    expect([...rig.data.keys()].some((key) => key.startsWith('conquarrow/oauth/refresh-index/'))).toBe(false);
  });
});

describe('SCENARIOS.md 4 — /token authorization_code', () => {
  it('alt body malformed: 400 invalid_request', async () => {
    const rig = openOauth();

    const settled = await postToken(rig, '{');

    expectError(settled, 400, 'invalid_request');
    rig.storeMock.probe.on('get').expect.neverCalled();
  });

  it('alt grant_type unsupported: 400 unsupported_grant', async () => {
    const rig = openOauth();

    const settled = await postToken(rig, JSON.stringify(codeFields({ grant_type: 'password' })));

    expectError(settled, 400, 'unsupported_grant');
    rig.storeMock.probe.on('get').expect.neverCalled();
  });

  it('alt required code verifier client_id redirect_uri absent: 400 invalid_request, code unredeemed', async () => {
    const rig = openOauth();
    const raw = activeCode();
    seedCode(rig, CODE, raw);

    const settled = await postToken(rig, JSON.stringify(codeFields({}, ['client_id'])));

    expectError(settled, 400, 'invalid_request');
    expect(rig.data.get(codeKey(CODE))).toBe(raw);
    expect(deletes(rig)).not.toContain(codeKey(CODE));
    expect(rig.data.has(refreshKey(USER))).toBe(false);
  });

  it('alt resource absent or wrong: 400 invalid_target', async () => {
    const rig = openOauth();
    seedCode(rig, CODE, activeCode());

    const settled = await postToken(rig, JSON.stringify(codeFields({}, ['resource'])));

    expectError(settled, 400, 'invalid_target');
    rig.storeMock.probe.on('get').expect.neverCalled();
    expect(rig.data.has(codeKey(CODE))).toBe(true);
  });

  it('alt code unknown: get undefined, 400 invalid_grant', async () => {
    const rig = openOauth();

    const settled = await postToken(rig, JSON.stringify(codeFields()));

    expectError(settled, 400, 'invalid_grant');
    expect(gets(rig)).toEqual([codeKey(CODE)]);
    expect(rig.data.has(refreshKey(USER))).toBe(false);
    expect([...rig.data.keys()].some((key) => key.startsWith('conquarrow/oauth/refresh-index/'))).toBe(false);
  });

  it('alt code JSON malformed: 400 invalid_grant, not 500', async () => {
    const rig = openOauth();
    seedCode(rig, CODE, 'not-json');

    const settled = await postToken(rig, JSON.stringify(codeFields()));

    expectError(settled, 400, 'invalid_grant');
    expect(gets(rig)).toEqual([codeKey(CODE)]);
    expect(puts(rig)).toEqual([]);
  });

  it('alt code non-object invalid expired: 400 invalid_grant', async () => {
    const rig = openOauth();
    seedCode(rig, CODE, activeCode(CLOCK));

    const settled = await postToken(rig, JSON.stringify(codeFields()));

    expectError(settled, 400, 'invalid_grant');
    expect(rig.data.has(codeKey(CODE))).toBe(true);
    expect(rig.data.has(refreshKey(USER))).toBe(false);
  });

  it('alt client_id mismatch: 400 invalid_grant, code remains unclaimed', async () => {
    const rig = openOauth();
    const raw = activeCode();
    seedCode(rig, CODE, raw);

    const settled = await postToken(rig, JSON.stringify(codeFields({ client_id: OTHER_CLIENT })));

    expectError(settled, 400, 'invalid_grant');
    expect(rig.data.get(codeKey(CODE))).toBe(raw);
    expect(deletes(rig)).not.toContain(codeKey(CODE));
    expect(puts(rig).filter((put) => put.ifMatch === raw)).toEqual([]);
  });

  it('alt redirect_uri mismatch: 400 invalid_grant, code remains unclaimed', async () => {
    const rig = openOauth();
    const raw = activeCode();
    seedCode(rig, CODE, raw);

    const settled = await postToken(rig, JSON.stringify(codeFields({ redirect_uri: OTHER_REDIRECT })));

    expectError(settled, 400, 'invalid_grant');
    expect(rig.data.get(codeKey(CODE))).toBe(raw);
    expect(deletes(rig)).not.toContain(codeKey(CODE));
  });

  it('alt code_verifier mismatch: 400 invalid_grant, code remains unclaimed', async () => {
    const rig = openOauth();
    const raw = activeCode();
    seedCode(rig, CODE, raw);

    const settled = await postToken(rig, JSON.stringify(codeFields({ code_verifier: OTHER_VERIFIER })));

    expectError(settled, 400, 'invalid_grant');
    expect(rig.data.get(codeKey(CODE))).toBe(raw);
    expect(deletes(rig)).not.toContain(codeKey(CODE));
  });

  it('alt claim precondition failed: put empty ifMatch raw, 400 invalid_grant, delete not called', async () => {
    const rig = openOauth();
    const raw = activeCode();
    seedCode(rig, CODE, raw);
    rig.storeMock.probe
      .on('put')
      .filter(
        (call) => call.args[0] === codeKey(CODE) && call.args[2]?.ifMatch === raw,
        `claim ${codeKey(CODE)}`,
      )
      .once()
      .reject(new (await import('../src/api-types')).PreconditionFailed());

    const settled = await postToken(rig, JSON.stringify(codeFields()));

    expectError(settled, 400, 'invalid_grant');
    expect(deletes(rig)).not.toContain(codeKey(CODE));
    expect(puts(rig).some((put) => put.key === codeKey(CODE) && put.body === '' && put.ifMatch === raw)).toBe(
      true,
    );
    expect(rig.data.has(refreshKey(USER))).toBe(false);
  });

  it('alt claimant: atomic claim, delete, per-user refresh, refresh-index, 200 expires_in 900', async () => {
    const rig = openOauth();
    const raw = activeCode();
    seedCode(rig, CODE, raw);

    const settled = await postToken(rig, JSON.stringify(codeFields()));

    expect(settled.thrown).toBeUndefined();
    expect(settled.result?.statusCode).toBe(200);
    const body = jsonOf(settled.result ?? blank()) as {
      access_token?: unknown;
      refresh_token?: unknown;
      token_type?: unknown;
      expires_in?: unknown;
    };
    expect(body.token_type).toBe('Bearer');
    expect(body.expires_in).toBe(EXPIRES_IN);
    expect(typeof body.access_token).toBe('string');
    expect(typeof body.refresh_token).toBe('string');
    const claim = puts(rig).find((put) => put.key === codeKey(CODE));
    expect(claim).toEqual({ key: codeKey(CODE), body: '', ifMatch: raw });
    expect(ops(rig)).toEqual(['S3.get', 'S3.get', 'S3.put', 'S3.delete', 'S3.put', 'S3.put']);
    expect(rig.data.has(codeKey(CODE))).toBe(false);
    const refresh = body.refresh_token;
    expect(typeof refresh).toBe('string');
    const digest = sha256(String(refresh));
    expect(stored(rig, refreshKey(USER))).toEqual({
      hash: digest,
      exp: CLOCK + REFRESH_TTL_MS,
      sub: ALICE.sub,
    });
    expect(stored(rig, refreshIndexKey(digest))).toEqual({ key: refreshKey(USER) });
    expect(rig.signer.signed[0]).toEqual({
      iss: MCP_ISSUER,
      aud: MCP_AUDIENCE,
      sub: ALICE.sub,
      iat: CLOCK,
      exp: CLOCK + 15 * 60 * 1000,
    });
    rig.storeMock.probe.on('listPrefix').expect.neverCalled();
  });
});

describe('SCENARIOS.md 5 — /token refresh_token', () => {
  const presented = 'e'.repeat(64);

  it('alt body malformed: 400 invalid_request', async () => {
    const rig = openOauth();

    const settled = await postToken(rig, '{');

    expectError(settled, 400, 'invalid_request');
    rig.storeMock.probe.on('get').expect.neverCalled();
  });

  it('alt refresh_token missing or wrong type: 400 invalid_request', async () => {
    const rig = openOauth();

    const settled = await postToken(
      rig,
      JSON.stringify({ grant_type: 'refresh_token', refresh_token: 3 }),
    );

    expectError(settled, 400, 'invalid_request');
    rig.storeMock.probe.on('get').expect.neverCalled();
    rig.storeMock.probe.on('listPrefix').expect.neverCalled();
  });

  it('alt resource present and wrong: 400 invalid_target, no reads or writes', async () => {
    const rig = openOauth();
    seedRefresh(rig, presented);

    const settled = await postToken(
      rig,
      JSON.stringify(refreshFields(presented, { resource: 'https://evil.example/other' }, [])),
    );

    expectError(settled, 400, 'invalid_target');
    expect(ops(rig)).toEqual([]);
    expect(stored(rig, refreshKey(USER))).toEqual({
      hash: sha256(presented),
      exp: CLOCK + REFRESH_TTL_MS,
      sub: ALICE.sub,
    });
  });

  it('alt refresh-index missing: one get, 400 invalid_grant', async () => {
    const rig = openOauth();

    const settled = await postToken(rig, JSON.stringify(refreshFields(presented)));

    expectError(settled, 400, 'invalid_grant');
    expect(gets(rig)).toEqual([refreshIndexKey(sha256(presented))]);
    rig.storeMock.probe.on('listPrefix').expect.neverCalled();
  });

  it('alt refresh-index malformed or key invalid: 400 invalid_grant, no per-user scan', async () => {
    const rig = openOauth();
    const digest = sha256(presented);
    rig.data.set(refreshIndexKey(digest), 'not-json');
    rig.data.set(refreshKey('cccc'), 'not-json');

    const settled = await postToken(rig, JSON.stringify(refreshFields(presented)));

    expectError(settled, 400, 'invalid_grant');
    expect(gets(rig)).toEqual([refreshIndexKey(digest)]);
    rig.storeMock.probe.on('listPrefix').expect.neverCalled();
    expect(gets(rig)).not.toContain(refreshKey('cccc'));
  });

  it('alt per-user object missing: get index then get key, 400 invalid_grant', async () => {
    const rig = openOauth();
    const digest = sha256(presented);
    rig.data.set(refreshIndexKey(digest), JSON.stringify({ key: refreshKey(USER) }));

    const settled = await postToken(rig, JSON.stringify(refreshFields(presented)));

    expectError(settled, 400, 'invalid_grant');
    expect(gets(rig)).toEqual([refreshIndexKey(digest), refreshKey(USER)]);
    rig.storeMock.probe.on('listPrefix').expect.neverCalled();
  });

  it('alt per-user object malformed: 400 invalid_grant, not 500', async () => {
    const rig = openOauth();
    const digest = sha256(presented);
    rig.data.set(refreshIndexKey(digest), JSON.stringify({ key: refreshKey(USER) }));
    rig.data.set(refreshKey(USER), 'not-json');

    const settled = await postToken(rig, JSON.stringify(refreshFields(presented)));

    expectError(settled, 400, 'invalid_grant');
    expect(gets(rig)).toEqual([refreshIndexKey(digest), refreshKey(USER)]);
    expect(puts(rig)).toEqual([]);
  });

  it('alt hash mismatch: 400 invalid_grant, current hash kept', async () => {
    const rig = openOauth();
    const current = 'f'.repeat(64);
    const digest = sha256(presented);
    rig.data.set(refreshKey(USER), JSON.stringify({ hash: sha256(current), exp: CLOCK + REFRESH_TTL_MS, sub: ALICE.sub }));
    rig.data.set(refreshIndexKey(digest), JSON.stringify({ key: refreshKey(USER) }));
    const before = rig.data.get(refreshKey(USER));

    const settled = await postToken(rig, JSON.stringify(refreshFields(presented)));

    expectError(settled, 400, 'invalid_grant');
    expect(gets(rig)).toEqual([refreshIndexKey(digest), refreshKey(USER)]);
    expect(rig.data.get(refreshKey(USER))).toBe(before);
    expect(puts(rig)).toEqual([]);
    expect(deletes(rig)).toEqual([]);
  });

  it('alt expired: 400 invalid_grant, current hash kept', async () => {
    const rig = openOauth();
    const seeded = seedRefresh(rig, presented, CLOCK - 1);

    const settled = await postToken(rig, JSON.stringify(refreshFields(presented)));

    expectError(settled, 400, 'invalid_grant');
    expect(gets(rig)).toEqual([refreshIndexKey(seeded.digest), seeded.key]);
    expect(stored(rig, seeded.key)).toEqual({ hash: seeded.digest, exp: CLOCK - 1, sub: ALICE.sub });
    expect(rig.data.has(refreshIndexKey(seeded.digest))).toBe(true);
    expect(puts(rig)).toEqual([]);
  });

  it('alt match unexpired: rotate index, 200 expires_in 900, no listPrefix', async () => {
    const rig = openOauth();
    const seeded = seedRefresh(rig, presented);

    const settled = await postToken(rig, JSON.stringify(refreshFields(presented)));

    expect(settled.thrown).toBeUndefined();
    expect(settled.result?.statusCode).toBe(200);
    const body = jsonOf(settled.result ?? blank()) as { refresh_token?: unknown; expires_in?: unknown; token_type?: unknown };
    expect(body.token_type).toBe('Bearer');
    expect(body.expires_in).toBe(EXPIRES_IN);
    expect(typeof body.refresh_token).toBe('string');
    expect(body.refresh_token).not.toBe(presented);
    const next = sha256(String(body.refresh_token));
    expect(ops(rig)).toEqual(['S3.get', 'S3.get', 'S3.put', 'S3.put', 'S3.delete']);
    expect(gets(rig)).toEqual([refreshIndexKey(seeded.digest), seeded.key]);
    expect(deletes(rig)).toEqual([refreshIndexKey(seeded.digest)]);
    expect(rig.data.has(refreshIndexKey(seeded.digest))).toBe(false);
    expect(stored(rig, refreshKey(USER))).toEqual({
      hash: next,
      exp: CLOCK + REFRESH_TTL_MS,
      sub: ALICE.sub,
    });
    expect(stored(rig, refreshIndexKey(next))).toEqual({ key: refreshKey(USER) });
    rig.storeMock.probe.on('listPrefix').expect.neverCalled();
  });
});

describe('SCENARIOS.md 7 — cold start MCP_JWT_SECRET', () => {
  const saved = env['MCP_JWT_SECRET'];
  const metadataEvent = {
    requestContext: { http: { method: 'GET' } },
    rawPath: '/.well-known/oauth-protected-resource/conquarrow',
  };

  afterEach(() => {
    if (saved === undefined) delete env['MCP_JWT_SECRET'];
    else env['MCP_JWT_SECRET'] = saved;
  });

  it('alt secret missing empty or whitespace: throw, request not served, secret not printed', async () => {
    env['MCP_JWT_SECRET'] = '   ';
    vi.resetModules();
    const { handler } = await import('../src/mcp-lambda');

    let result: McpHttpResult | undefined;
    let thrown: unknown;
    try {
      result = await handler(metadataEvent);
    } catch (error) {
      thrown = error;
    }

    expect(result, 'a blank secret must not serve a request').toBeUndefined();
    expect(thrown).toBeInstanceOf(Error);
    expect(String(thrown)).not.toContain(JSON.stringify('   '));
    expect(String(thrown)).not.toContain('super-secret-jwt');
  });

  it('alt secret non-empty: handler ready', async () => {
    env['MCP_JWT_SECRET'] = 'super-secret-jwt';
    vi.resetModules();
    const { handler } = await import('../src/mcp-lambda');

    const result = await handler(metadataEvent);

    expect(result.statusCode).toBe(200);
    expect(result.body).toContain(MCP_AUDIENCE);
    expect(result.body).not.toContain('super-secret-jwt');
  });
});

describe('SCENARIOS.md 8 — hosted CLI CIMD + docs', () => {
  it('GET /cimd/cli-client.json matches the in-repo artifact, then authorize validates that client_id', async () => {
    const rig = openOauth();
    const artifact = JSON.parse(cliArtifact()) as { client_id?: string; redirect_uris?: string[] };
    programCimd(rig, JSON.stringify(artifact));

    const served = await callDoor(rig, { method: 'GET', path: '/cimd/cli-client.json' });

    expect(served.thrown).toBeUndefined();
    expect(served.result?.statusCode).toBe(200);
    expect(served.result?.headers['content-type']).toContain('json');
    expect(JSON.parse(served.result?.body ?? 'null')).toEqual(artifact);
    expect(artifact.client_id).toBe(`${MCP_ISSUER}/cimd/cli-client.json`);

    const page = await authorize(rig, authorizeQuery({
      client_id: `${MCP_ISSUER}/cimd/cli-client.json`,
      redirect_uri: 'http://127.0.0.1:61762/callback',
    }));
    expect(page.thrown).toBeUndefined();
    expect(page.result?.statusCode).toBe(200);
    expect(page.result?.body).toContain('127.0.0.1');
  });

  it('docs path: README names CIMD, PKCE, no DCR, client matrix, expires_in, invalid_grant', () => {
    const text = readme();

    expect(text).toContain('ADR 0009');
    expect(text).toContain('no `registration_endpoint`');
    expect(text).toContain('response_type=code');
    expect(text).toContain('S256');
    expect(text).toContain('code_verifier');
    expect(text).toContain('expires_in=900');
    expect(text).toContain('invalid_grant');
    expect(text).toContain('optional');
    expect(text).toContain('cimd-cli-client.json');
    expect(text).toContain('OpenCode');
    expect(text).toContain('Claude Code');
    expect(text).toContain('Cursor');
    expect(text).toContain('VS Code');
    expect(text).toContain('DCR-only');
    expect(text).toContain('No external');
  });
});

describe('SCENARIOS.md 9 — Lambda timeouts documented', () => {
  const block = (name: string, source: string): string => {
    const start = source.indexOf(`\n  ${name}:`);
    expect(start).toBeGreaterThan(0);
    const rest = source.slice(start);
    const next = rest.slice(1).search(/\n {2}[A-Za-z]/);
    return next < 0 ? rest : rest.slice(0, next + 1);
  };

  it('alt work finishes before gateway: Timeout 60 kept, ADVANCE_BUDGET_MS 20s documented', () => {
    const source = template();
    for (const name of ['MoveFunction', 'McpFunction']) {
      const section = block(name, source);
      expect(section).toContain('Timeout: 60');
      expect(section).not.toContain('Timeout: 29');
      expect(section).toContain('ADVANCE_BUDGET_MS');
      expect(section).toContain('20');
      expect(section).toContain('advance-progress');
    }
    expect(ADVANCE_BUDGET_MS).toBe(20_000);
  });

  it('alt gateway times out first: 30s cap and 504 residual documented beside Timeout 60', () => {
    const source = template();
    for (const name of ['MoveFunction', 'McpFunction']) {
      const section = block(name, source);
      expect(section).toContain('Timeout: 60');
      expect(section).toContain('API Gateway');
      expect(section).toContain('30');
      expect(section).toContain('504');
    }
    expect(source).toMatch(/Globals:[\s\S]*Timeout: 10/);
  });
});

const blank = (): McpHttpResult => ({ statusCode: 0, headers: {}, body: '' });

const readme = (): string => read('docs/mcp-oauth/README.md');
const cliArtifact = (): string => read('docs/mcp-oauth/cimd-cli-client.json');
const template = (): string => read('infra/template.yaml');
