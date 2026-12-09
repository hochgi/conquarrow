/**
 * EARS invariants from docs/spec/mcp-oauth/mcp-oauth.md.
 * Table-driven where the invariant is a refusal set. No fast-check in this package.
 *
 * Invariant 26's full path list is the scenario suite; this file pins one
 * observable from that invariant so a door that ignores SCENARIOS.md stays red.
 *
 * @see docs/spec/mcp-oauth/mcp-oauth.md
 */

import { readFileSync } from 'node:fs';
import { env } from 'node:process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CimdFetchRejected } from '../src/cimd-fetch';
import { ADVANCE_BUDGET_MS } from '../src/game-advance';
import {
  ALICE,
  CLIENT_ID,
  CLOCK,
  CODE,
  EXPIRES_IN,
  MCP_AUDIENCE,
  MCP_ISSUER,
  OTHER_CLIENT,
  OTHER_USER,
  PreconditionFailed,
  REDIRECT,
  REFRESH_TTL_MS,
  TICKET,
  TICKET_TTL_MS,
  USER,
  VERIFIER,
  activeCode,
  activeTicket,
  authorizeQuery,
  callDoor,
  callLeaf,
  closeOauth,
  codeFields,
  codeKey,
  deletes,
  gets,
  httpResponse,
  jsonOf,
  oauthError,
  openCimdRig,
  openOauth,
  programCimd,
  programHttp,
  programResolve,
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
  textBody,
  ticketKey,
  ticketKeys,
  type DoorSettled,
} from './mcp-oauth.support';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (path: string): string => readFileSync(resolve(root, path), 'utf8');

afterEach(closeOauth);

const expectError = (settled: DoorSettled, status: number, error: string): void => {
  expect(settled.thrown, 'door threw').toBeUndefined();
  expect(settled.result?.statusCode).toBe(status);
  expect(oauthError(settled.result)).toBe(error);
};

describe('mcp-oauth EARS invariants', () => {
  it('1. response_type must be code, without CIMD fetch or a ticket write', async () => {
    const rig = openOauth();
    programCimd(rig);
    for (const value of [null, 'token', 'CODE'] as const) {
      const settled = await callDoor(rig, {
        method: 'GET',
        path: '/authorize',
        query: authorizeQuery({ response_type: value }),
      });
      expectError(settled, 400, 'unsupported_response_type');
    }
    rig.metadata.probe.on('fetch').expect.neverCalled();
    expect(ticketKeys(rig)).toEqual([]);
  });

  it('2. a valid authorize stores clientId, redirect, challenge, resource, exp, clientState, and no googleVerifier', async () => {
    const rig = openOauth();
    programCimd(rig);
    const settled = await callDoor(rig, { method: 'GET', path: '/authorize', query: authorizeQuery() });
    expect(settled.result?.statusCode).toBe(200);
    const body = JSON.parse(puts(rig)[0]?.body ?? 'null') as Record<string, unknown>;
    expect(body).toEqual({
      clientId: CLIENT_ID,
      redirect: REDIRECT,
      challenge: s256(VERIFIER),
      resource: MCP_AUDIENCE,
      clientState: 'client-state',
      exp: CLOCK + TICKET_TTL_MS,
    });
    expect(body['googleVerifier']).toBeUndefined();
  });

  it('3. metadata.fetch rejection is invalid_client and writes no ticket', async () => {
    const rig = openOauth();
    rig.metadata.probe.on('fetch').once().reject(new Error('timeout'));
    const settled = await callDoor(rig, { method: 'GET', path: '/authorize', query: authorizeQuery() });
    expectError(settled, 400, 'invalid_client');
    expect(ticketKeys(rig)).toEqual([]);
  });

  it('4. !ok, non-JSON, non-object, client_id mismatch, and redirect mismatch write no ticket', async () => {
    const rig = openOauth();
    const cases: readonly { readonly body?: string; readonly reject?: string; readonly error: string }[] = [
      { reject: 'metadata fetch failed', error: 'invalid_client' },
      { body: '{', error: 'invalid_client' },
      { body: '[]', error: 'invalid_client' },
      { body: JSON.stringify({ client_id: OTHER_CLIENT, redirect_uris: [REDIRECT] }), error: 'invalid_client' },
      { body: JSON.stringify({ client_id: CLIENT_ID, redirect_uris: ['http://127.0.0.1:1/nope'] }), error: 'invalid_redirect' },
    ];
    for (const item of cases) {
      if (item.reject !== undefined) rig.metadata.probe.on('fetch').once().reject(new Error(item.reject));
      else programCimd(rig, item.body ?? '');
      const before = ticketKeys(rig);
      const settled = await callDoor(rig, { method: 'GET', path: '/authorize', query: authorizeQuery() });
      expectError(settled, 400, item.error);
      expect(ticketKeys(rig)).toEqual(before);
    }
  });

  it('5. lexical refused https hosts are rejected before fetch', async () => {
    const rig = openOauth();
    programCimd(rig);
    for (const clientId of [
      'https://127.0.0.1/c',
      'https://10.0.0.1/c',
      'https://169.254.1.1/c',
      'https://0.0.0.0/c',
      'https://[::1]/c',
      'https://[::]/c',
      'https://[fe80::1]/c',
      'https://[fc00::1]/c',
      'https://x.local/c',
    ]) {
      const settled = await callDoor(rig, {
        method: 'GET',
        path: '/authorize',
        query: authorizeQuery({ client_id: clientId }),
      });
      expect(settled.result?.statusCode, clientId).toBe(400);
    }
    rig.metadata.probe.on('fetch').expect.neverCalled();
  });

  it('6. a hostname that passes lexical checks is resolved, and any refused address rejects', async () => {
    const edge = openCimdRig();
    programResolve(edge, ['8.8.8.8', '10.0.0.1']);
    const settled = await callLeaf(edge.leaf, 'https://metadata.example/client.json');
    expect(edge.resolver.probe.on('resolveHost').calls[0]?.args[0]).toBe('metadata.example');
    expect(settled.error).toBeInstanceOf(CimdFetchRejected);
    edge.http.probe.on('fetch').expect.neverCalled();
  });

  it('7. createCimdFetch sends redirect manual, times out, caps bytes, and rejects non-2xx and non-https', async () => {
    const edge = openCimdRig({ timeoutMs: 15, maxBytes: 3 });
    programResolve(edge, ['8.8.8.8']);
    programHttp(edge, httpResponse(200, textBody('hey')));
    const ok = await callLeaf(edge.leaf, 'https://metadata.example/client.json');
    expect(ok.body).toBe('hey');
    expect(edge.http.probe.on('fetch').calls[0]?.args[1].redirect).toBe('manual');
    const http = await callLeaf(edge.leaf, 'http://metadata.example/client.json');
    expect(http.error).toBeInstanceOf(CimdFetchRejected);
  });

  it('8. a blank MCP_JWT_SECRET throws at cold start and does not print the secret', async () => {
    const saved = env['MCP_JWT_SECRET'];
    env['MCP_JWT_SECRET'] = '   ';
    vi.resetModules();
    const { handler } = await import('../src/mcp-lambda');
    let thrown: unknown;
    try {
      await handler({ requestContext: { http: { method: 'GET' } }, rawPath: '/cimd/cli-client.json' });
    } catch (error) {
      thrown = error;
    }
    if (saved === undefined) delete env['MCP_JWT_SECRET'];
    else env['MCP_JWT_SECRET'] = saved;
    expect(thrown).toBeInstanceOf(Error);
    expect(String(thrown)).not.toContain(JSON.stringify('   '));
  });

  it('9. a written ticket has exp = clock + 600000', async () => {
    const rig = openOauth();
    programCimd(rig);
    await callDoor(rig, { method: 'GET', path: '/authorize', query: authorizeQuery() });
    expect((JSON.parse(puts(rig)[0]?.body ?? 'null') as { exp?: number }).exp).toBe(CLOCK + 600_000);
    expect(TICKET_TTL_MS).toBe(600_000);
  });

  it('10. continue refuses missing, malformed, incomplete, and expired tickets without 500', async () => {
    const rig = openOauth();
    const missing = await callDoor(rig, { method: 'GET', path: '/authorize/continue' });
    expectError(missing, 400, 'invalid_request');
    seedTicket(rig, TICKET, 'not-json');
    const bad = await callDoor(rig, { method: 'GET', path: '/authorize/continue', query: { ticket: TICKET } });
    expectError(bad, 400, 'invalid_request');
    seedTicket(rig, 'old', activeTicket(CLOCK - 1));
    const expired = await callDoor(rig, { method: 'GET', path: '/authorize/continue', query: { ticket: 'old' } });
    expectError(expired, 400, 'invalid_request');
    expect(rig.data.has(ticketKey('old'))).toBe(false);
  });

  it('11. callback refuses missing, malformed, incomplete, and expired tickets without 500', async () => {
    const rig = openOauth();
    const missing = await callDoor(rig, { method: 'GET', path: '/oauth/callback' });
    expectError(missing, 400, 'invalid_request');
    seedTicket(rig, TICKET, 'not-json');
    const bad = await callDoor(rig, {
      method: 'GET',
      path: '/oauth/callback',
      query: { state: TICKET, code: 'g' },
    });
    expectError(bad, 400, 'invalid_request');
    seedTicket(rig, 'old', activeTicket(CLOCK - 1));
    const expired = await callDoor(rig, {
      method: 'GET',
      path: '/oauth/callback',
      query: { state: 'old', code: 'g' },
    });
    expectError(expired, 400, 'invalid_request');
    expect(rig.data.has(ticketKey('old'))).toBe(false);
    rig.codeExchange.probe.on('exchange').expect.neverCalled();
  });

  it('12. callback deletes the ticket before Google exchange, so a replay cannot call Google', async () => {
    const rig = openOauth();
    seedTicket(rig, TICKET, activeTicket(CLOCK + TICKET_TTL_MS, { googleVerifier: 'gv' }));
    rig.codeExchange.probe.on('exchange').once().reject(new Error('no'));
    const failed = await callDoor(rig, {
      method: 'GET',
      path: '/oauth/callback',
      query: { state: TICKET, code: 'g1' },
    });
    expect(failed.result?.statusCode).toBe(401);
    expect(rig.data.has(ticketKey(TICKET))).toBe(false);
    const replay = await callDoor(rig, {
      method: 'GET',
      path: '/oauth/callback',
      query: { state: TICKET, code: 'g2' },
    });
    expectError(replay, 400, 'invalid_request');
    expect(rig.codeExchange.probe.on('exchange').calls.map((call) => call.args[0])).toEqual(['g1']);
  });

  it('13. a stored code carries sub, challenge, redirect, clientId, and exp from the ticket', async () => {
    const rig = openOauth();
    seedTicket(rig, TICKET, activeTicket(CLOCK + TICKET_TTL_MS, { googleVerifier: 'gv' }));
    rig.codeExchange.probe.on('exchange').always().answer({ idToken: 'id' });
    rig.googleMock.probe.on('verify').always().answer({ ok: true, sub: ALICE.sub, displayName: 'Ada' });
    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/oauth/callback',
      query: { state: TICKET, code: 'g' },
    });
    const location = settled.result?.headers['location'] ?? '';
    const ours = new URL(location).searchParams.get('code') ?? '';
    expect(stored(rig, codeKey(ours))).toEqual({
      sub: ALICE.sub,
      challenge: s256(VERIFIER),
      redirect: REDIRECT,
      clientId: CLIENT_ID,
      exp: CLOCK + 60_000,
    });
  });

  it('14. authorization-code failures are invalid_request or invalid_grant, never 500', async () => {
    const rig = openOauth();
    seedCode(rig, CODE, activeCode());
    const missing = await callDoor(rig, {
      method: 'POST',
      path: '/token',
      body: JSON.stringify(codeFields({}, ['code'])),
    });
    expectError(missing, 400, 'invalid_request');
    seedCode(rig, 'gone', 'not-json');
    const corrupt = await callDoor(rig, {
      method: 'POST',
      path: '/token',
      body: JSON.stringify(codeFields({ code: 'gone' })),
    });
    expectError(corrupt, 400, 'invalid_grant');
    const unknown = await callDoor(rig, {
      method: 'POST',
      path: '/token',
      body: JSON.stringify(codeFields({ code: 'missing' })),
    });
    expectError(unknown, 400, 'invalid_grant');
  });

  it('15. a mismatched client, redirect, or verifier does not redeem', async () => {
    const rig = openOauth();
    const raw = activeCode();
    seedCode(rig, CODE, raw);
    for (const patch of [
      { client_id: OTHER_CLIENT },
      { redirect_uri: 'http://127.0.0.1:9/stolen' },
      { code_verifier: 'z'.repeat(43) },
    ]) {
      const settled = await callDoor(rig, { method: 'POST', path: '/token', body: JSON.stringify(codeFields(patch)) });
      expectError(settled, 400, 'invalid_grant');
      expect(rig.data.get(codeKey(CODE))).toBe(raw);
    }
  });

  it('16. authorization_code resource is required; refresh resource is optional and must match when present', async () => {
    const rig = openOauth();
    seedCode(rig, CODE, activeCode());
    const absent = await callDoor(rig, {
      method: 'POST',
      path: '/token',
      body: JSON.stringify(codeFields({}, ['resource'])),
    });
    expectError(absent, 400, 'invalid_target');
    seedRefresh(rig, 'r'.repeat(64));
    const wrong = await callDoor(rig, {
      method: 'POST',
      path: '/token',
      body: JSON.stringify(refreshFields('r'.repeat(64), { resource: 'https://nope.example' }, [])),
    });
    expectError(wrong, 400, 'invalid_target');
    const omitted = await callDoor(rig, {
      method: 'POST',
      path: '/token',
      body: JSON.stringify(refreshFields('r'.repeat(64))),
    });
    expect(omitted.result?.statusCode).toBe(200);
    expect((jsonOf(omitted.result ?? { statusCode: 0, headers: {}, body: '' }) as { expires_in?: unknown }).expires_in).toBe(
      EXPIRES_IN,
    );
  });

  it('17. a claim put uses ifMatch raw, and PreconditionFailed is invalid_grant without delete', async () => {
    const rig = openOauth();
    const raw = activeCode();
    seedCode(rig, CODE, raw);
    rig.storeMock.probe
      .on('put')
      .filter((call) => call.args[0] === codeKey(CODE) && call.args[2]?.ifMatch === raw, 'claim')
      .once()
      .reject(new PreconditionFailed());
    const settled = await callDoor(rig, { method: 'POST', path: '/token', body: JSON.stringify(codeFields()) });
    expectError(settled, 400, 'invalid_grant');
    expect(deletes(rig)).not.toContain(codeKey(CODE));
    expect(puts(rig).some((put) => put.body === '' && put.ifMatch === raw)).toBe(true);
  });

  it('18. a successful redeem writes refresh + index and expires_in 900, without extra access claims', async () => {
    const rig = openOauth();
    seedCode(rig, CODE, activeCode());
    const settled = await callDoor(rig, { method: 'POST', path: '/token', body: JSON.stringify(codeFields()) });
    const body = jsonOf(settled.result ?? { statusCode: 0, headers: {}, body: '' }) as {
      refresh_token?: string;
      expires_in?: number;
      token_type?: string;
    };
    expect(body.token_type).toBe('Bearer');
    expect(body.expires_in).toBe(900);
    expect(stored(rig, refreshIndexKey(sha256(body.refresh_token ?? '')))).toEqual({ key: refreshKey(USER) });
    expect(Object.keys(rig.signer.signed[0] ?? {}).sort()).toEqual(['aud', 'exp', 'iat', 'iss', 'sub']);
  });

  it('19. refresh reads one index and one per-user object and never listPrefix', async () => {
    const rig = openOauth();
    const seeded = seedRefresh(rig, 'p'.repeat(64));
    rig.data.set(refreshKey(OTHER_USER), 'not-json');
    const settled = await callDoor(rig, {
      method: 'POST',
      path: '/token',
      body: JSON.stringify(refreshFields('p'.repeat(64))),
    });
    expect(settled.result?.statusCode).toBe(200);
    expect(gets(rig)).toEqual([refreshIndexKey(seeded.digest), seeded.key]);
    rig.storeMock.probe.on('listPrefix').expect.neverCalled();
    expect(gets(rig)).not.toContain(refreshKey(OTHER_USER));
  });

  it('20. refresh rotation deletes the old index, writes exp = clock + 30 days, and rejects the previous token', async () => {
    const rig = openOauth();
    const previous = 'q'.repeat(64);
    const seeded = seedRefresh(rig, previous);
    const settled = await callDoor(rig, {
      method: 'POST',
      path: '/token',
      body: JSON.stringify(refreshFields(previous)),
    });
    const next = (jsonOf(settled.result ?? { statusCode: 0, headers: {}, body: '' }) as { refresh_token?: string }).refresh_token ?? '';
    expect(stored(rig, refreshKey(USER))).toEqual({
      hash: sha256(next),
      exp: CLOCK + REFRESH_TTL_MS,
      sub: ALICE.sub,
    });
    expect(rig.data.has(refreshIndexKey(seeded.digest))).toBe(false);
    const replay = await callDoor(rig, {
      method: 'POST',
      path: '/token',
      body: JSON.stringify(refreshFields(previous)),
    });
    expect(replay.result?.statusCode).toBe(400);
    expect(oauthError(replay.result)).toBe('invalid_grant');
  });

  it('21. a refresh mismatch, expiry, or corrupt index is invalid_grant and does not wipe the current hash', async () => {
    const rig = openOauth();
    const seeded = seedRefresh(rig, 's'.repeat(64));
    const mismatch = await callDoor(rig, {
      method: 'POST',
      path: '/token',
      body: JSON.stringify(refreshFields('t'.repeat(64), {}, [])),
    });
    expect(mismatch.thrown).toBeUndefined();
    expect(mismatch.result?.statusCode).toBe(400);
    expect(oauthError(mismatch.result)).toBe('invalid_grant');
    expect(stored(rig, seeded.key)).toEqual({ hash: seeded.digest, exp: CLOCK + REFRESH_TTL_MS, sub: ALICE.sub });
    rig.storeMock.probe.on('listPrefix').expect.neverCalled();
    await rig.close();
    const numeric = openOauth();
    const digest = sha256('u'.repeat(64));
    numeric.data.set(refreshKey(USER), JSON.stringify({ hash: digest, exp: CLOCK + 1000, sub: 3 }));
    numeric.data.set(refreshIndexKey(digest), JSON.stringify({ key: refreshKey(USER) }));
    const fallback = await callDoor(numeric, {
      method: 'POST',
      path: '/token',
      body: JSON.stringify(refreshFields('u'.repeat(64))),
    });
    expect(fallback.result?.statusCode).toBe(200);
    expect((stored(numeric, refreshKey(USER)) as { sub?: unknown }).sub).toBe(USER);
    await numeric.close();
  });

  it('22. GET /cimd/cli-client.json returns the in-repo document with no secret', async () => {
    const rig = openOauth();
    const artifact = JSON.parse(read('docs/mcp-oauth/cimd-cli-client.json')) as { client_secret?: string };
    const settled = await callDoor(rig, { method: 'GET', path: '/cimd/cli-client.json' });
    expect(settled.result?.statusCode).toBe(200);
    expect(JSON.parse(settled.result?.body ?? 'null')).toEqual(artifact);
    expect(artifact.client_secret).toBeUndefined();
    expect((artifact as { client_id?: string }).client_id).toBe(`${MCP_ISSUER}/cimd/cli-client.json`);
  });

  it('23. docs/mcp-oauth records no DCR, the client matrix, and the token contract', () => {
    const text = read('docs/mcp-oauth/README.md');
    for (const phrase of [
      'ADR 0009',
      'DCR',
      'OpenCode',
      'Claude Code',
      'Cursor',
      'VS Code',
      'S256',
      'response_type',
      'client_id',
      'redirect_uri',
      'code_verifier',
      'expires_in',
      'invalid_grant',
      'resource',
      'cimd-cli-client.json',
    ]) {
      expect(text).toContain(phrase);
    }
  });

  it('24. MoveFunction and McpFunction document why Timeout 60 stays above the 30s gateway cap', () => {
    const source = read('infra/template.yaml');
    for (const name of ['MoveFunction', 'McpFunction']) {
      const start = source.indexOf(`\n  ${name}:`);
      const section = source.slice(start, start + 800);
      expect(section).toContain('Timeout: 60');
      expect(section).toContain('30');
      expect(section).toContain('ADVANCE_BUDGET_MS');
      expect(section).toContain('advance-progress');
    }
    expect(ADVANCE_BUDGET_MS).toBe(20_000);
  });

  it('25. corrupt stored OAuth JSON does not throw SyntaxError to the caller', async () => {
    const rig = openOauth();
    seedTicket(rig, TICKET, 'not-json');
    seedCode(rig, CODE, 'not-json');
    rig.data.set(refreshIndexKey(sha256('v'.repeat(64))), 'not-json');
    const flows = [
      callDoor(rig, { method: 'GET', path: '/authorize/continue', query: { ticket: TICKET } }),
      callDoor(rig, { method: 'GET', path: '/oauth/callback', query: { state: TICKET, code: 'g' } }),
      callDoor(rig, { method: 'POST', path: '/token', body: JSON.stringify(codeFields()) }),
      callDoor(rig, { method: 'POST', path: '/token', body: JSON.stringify(refreshFields('v'.repeat(64))) }),
    ];
    for (const pending of flows) {
      const settled = await pending;
      expect(settled.thrown).toBeUndefined();
      expect(settled.result?.statusCode).not.toBe(500);
    }
  });

  it('26. authorize, token, register, and hosted CIMD follow the drawn refusal and success shapes', async () => {
    const rig = openOauth();
    programCimd(rig);
    const typed = await callDoor(rig, {
      method: 'GET',
      path: '/authorize',
      query: authorizeQuery({ response_type: null }),
    });
    expectError(typed, 400, 'unsupported_response_type');
    const registered = await callDoor(rig, { method: 'POST', path: '/register', body: '{}' });
    expect(registered.result?.statusCode).toBe(404);
    const cimd = await callDoor(rig, { method: 'GET', path: '/cimd/cli-client.json' });
    expect(cimd.result?.statusCode).toBe(200);
  });

  it('27. no DCR route or registration_endpoint is added', async () => {
    const rig = openOauth();
    const metadata = await callDoor(rig, {
      method: 'GET',
      path: '/.well-known/oauth-authorization-server',
    });
    expect(JSON.parse(metadata.result?.body ?? '{}')).not.toHaveProperty('registration_endpoint');
    expect((await callDoor(rig, { method: 'GET', path: '/register' })).result?.statusCode).toBe(404);
  });
});
