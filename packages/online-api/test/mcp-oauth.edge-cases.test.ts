/**
 * docs/spec/mcp-oauth/mcp-oauth.edge-cases.feature — one test per scenario.
 * Outline rows are expanded. CIMD leaf scenarios live in cimd-fetch.edge-cases.test.ts.
 *
 * @see docs/spec/mcp-oauth/mcp-oauth.edge-cases.feature
 */

import { readFileSync } from 'node:fs';
import { env } from 'node:process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { McpHttpResult } from '../src/mcp-http';
import { ADVANCE_BUDGET_MS } from '../src/game-advance';
import {
  ALICE,
  CLIENT_ID,
  CLOCK,
  CODE,
  MCP_AUDIENCE,
  OTHER_CLIENT,
  OTHER_REDIRECT,
  OTHER_USER,
  OTHER_VERIFIER,
  PreconditionFailed,
  REFRESH_TTL_MS,
  STATE,
  TICKET,
  TICKET_TTL_MS,
  USER,
  activeCode,
  activeTicket,
  authorizeQuery,
  callDoor,
  closeOauth,
  codeFields,
  codeKey,
  deletes,
  gets,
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
  seedCode,
  seedRefresh,
  seedTicket,
  sha256,
  stored,
  ticketKey,
  ticketKeys,
  type DoorSettled,
  type OauthRig,
} from './mcp-oauth.support';
import { accessToken, inviteHandle, postDoor, toolJson, toolsCall } from './remote-agent-mcp.support';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (path: string): string => readFileSync(resolve(root, path), 'utf8');

afterEach(closeOauth);

const expectError = (settled: DoorSettled, status: number, error: string): void => {
  expect(settled.thrown, 'door threw').toBeUndefined();
  expect(settled.result?.statusCode).toBe(status);
  expect(oauthError(settled.result)).toBe(error);
};

const refused = (settled: DoorSettled): void => {
  expect(settled.thrown, 'door threw').toBeUndefined();
  expect(settled.result?.statusCode).toBe(400);
  expect(oauthError(settled.result)).toBeTruthy();
};

const postToken = (rig: OauthRig, fields: Record<string, unknown>): Promise<DoorSettled> =>
  callDoor(rig, { method: 'POST', path: '/token', body: JSON.stringify(fields) });

describe('response_type and request shape', () => {
  it.each(['', 'token', 'id_token', 'code id_token', 'CODE', 'codex'])(
    '/authorize requires response_type code (<%s>)',
    async (value) => {
      const rig = openOauth();
      programCimd(rig);

      const settled = await callDoor(rig, {
        method: 'GET',
        path: '/authorize',
        query: authorizeQuery({ response_type: value }),
      });

      expectError(settled, 400, 'unsupported_response_type');
      rig.metadata.probe.on('fetch').expect.neverCalled();
      expect(ticketKeys(rig)).toEqual([]);
    },
  );

  it.each([
    '',
    'http://example.com/client',
    'https://example.com/',
    'https://example.com',
    'not-a-url',
    'https://localhost/client',
    'https://127.0.0.1/client',
    'https://10.0.0.1/client',
    'https://192.168.1.1/client',
    'https://172.16.0.1/client',
    'https://169.254.169.254/x',
    'https://0.0.0.0/client',
    'https://[::1]/client',
    'https://[::]/client',
    'https://[fe80::1]/client',
    'https://[fc00::1]/client',
    'https://x.local/client',
  ])('/authorize rejects malformed client_id before fetch (%s)', async (clientId) => {
    const rig = openOauth();
    programCimd(rig);

    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/authorize',
      query: authorizeQuery({ client_id: clientId }),
    });

    refused(settled);
    rig.metadata.probe.on('fetch').expect.neverCalled();
    expect(ticketKeys(rig)).toEqual([]);
  });

  it.each([
    ['redirect_uri', 'invalid_request'],
    ['code_challenge', 'invalid_request'],
    ['code_challenge_method', 'invalid_request'],
    ['resource', 'invalid_request'],
  ] as const)('/authorize rejects missing %s', async (missing, error) => {
    const rig = openOauth();
    programCimd(rig);

    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/authorize',
      query: authorizeQuery({ [missing]: null }),
    });

    expectError(settled, 400, error);
    expect(ticketKeys(rig)).toEqual([]);
  });

  it('resource wrong on /authorize is refused and stores no ticket', async () => {
    const rig = openOauth();
    programCimd(rig);

    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/authorize',
      query: authorizeQuery({ resource: 'https://evil.example/other' }),
    });

    refused(settled);
    expect(ticketKeys(rig)).toEqual([]);
  });

  it.each(['PLAIN', 'plain'])('code_challenge_method %s is refused', async (method) => {
    const rig = openOauth();
    programCimd(rig);

    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/authorize',
      query: authorizeQuery({ code_challenge_method: method }),
    });

    refused(settled);
    expect(ticketKeys(rig)).toEqual([]);
  });

  it('redirect_uri not-listed is refused and stores no ticket', async () => {
    const rig = openOauth();
    programCimd(rig, JSON.stringify({ client_id: CLIENT_ID, redirect_uris: [OTHER_REDIRECT] }));

    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/authorize',
      query: authorizeQuery(),
    });

    expectError(settled, 400, 'invalid_redirect');
    expect(ticketKeys(rig)).toEqual([]);
  });

  it('state is optional and preserved when non-empty', async () => {
    const rig = openOauth();
    programCimd(rig);

    const withState = await callDoor(rig, {
      method: 'GET',
      path: '/authorize',
      query: authorizeQuery(),
    });
    expect(withState.thrown).toBeUndefined();
    const first = puts(rig).at(-1);
    expect(JSON.parse(first?.body ?? 'null')).toMatchObject({ clientState: STATE, exp: CLOCK + TICKET_TTL_MS });

    const without = await callDoor(rig, {
      method: 'GET',
      path: '/authorize',
      query: authorizeQuery({ state: null }),
    });
    expect(without.thrown).toBeUndefined();
    const second = puts(rig).at(-1);
    const body = JSON.parse(second?.body ?? 'null') as { clientState?: unknown; exp?: unknown };
    expect(body.clientState).toBeUndefined();
    expect(body.exp).toBe(CLOCK + TICKET_TTL_MS);
  });
});

describe('CIMD fetch failure maps to invalid_client', () => {
  it.each([
    '404 not found',
    'DNS failure',
    'timeout',
    'connection reset',
    'non-2xx',
    'byte cap exceeded',
    'redirect',
    'refused resolved IP',
    'malformed URL',
  ])('cause %s', async (cause) => {
    const rig = openOauth();
    rig.metadata.probe.on('fetch').once().reject(new Error(cause));

    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/authorize',
      query: authorizeQuery(),
    });

    expectError(settled, 400, 'invalid_client');
    expect(ticketKeys(rig)).toEqual([]);
    expect([...rig.data.keys()].some((key) => key.startsWith('conquarrow/oauth/codes/'))).toBe(false);
  });
});

describe('OAuth ticket expiry, corruption, and replay', () => {
  it('active ticket accepted just before exp', async () => {
    const rig = openOauth();
    seedTicket(rig, TICKET, activeTicket(CLOCK + 1));

    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/authorize/continue',
      query: { ticket: TICKET },
    });

    expect(settled.thrown).toBeUndefined();
    expect(settled.result?.statusCode).toBe(302);
    expect(headerOf(settled.result ?? blank(), 'location')).toContain('accounts.google.com');
  });

  it('expired ticket rejected and removed at continue', async () => {
    const rig = openOauth();
    seedTicket(rig, TICKET, activeTicket(CLOCK - 1));

    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/authorize/continue',
      query: { ticket: TICKET },
    });

    expectError(settled, 400, 'invalid_request');
    expect(rig.data.has(ticketKey(TICKET))).toBe(false);
    expect(headerOf(settled.result ?? blank(), 'location') ?? '').not.toContain('google');
  });

  it('expired ticket rejected and removed at callback', async () => {
    const rig = openOauth();
    seedTicket(rig, TICKET, activeTicket(CLOCK - 1));

    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/oauth/callback',
      query: { state: TICKET, code: 'GoogleCode1' },
    });

    expectError(settled, 400, 'invalid_request');
    expect(rig.data.has(ticketKey(TICKET))).toBe(false);
    rig.codeExchange.probe.on('exchange').expect.neverCalled();
    expect([...rig.data.keys()].some((key) => key.startsWith('conquarrow/oauth/codes/'))).toBe(false);
  });

  it.each(['not-json', '[]', 'null', '{}', '{"clientId":3}'])(
    'malformed ticket at continue is invalid_request not 500 (%s)',
    async (body) => {
      const rig = openOauth();
      seedTicket(rig, TICKET, body);

      const settled = await callDoor(rig, {
        method: 'GET',
        path: '/authorize/continue',
        query: { ticket: TICKET },
      });

      expectError(settled, 400, 'invalid_request');
      expect(headerOf(settled.result ?? blank(), 'location') ?? '').not.toContain('accounts.google.com');
    },
  );

  it.each([
    'not-json',
    '[]',
    'null',
    '{}',
    '{"redirect":"x","challenge":"y"}',
    '{"redirect":"x","challenge":"y","exp":1}',
  ])('malformed ticket at callback is invalid_request not 500 (%s)', async (body) => {
    const rig = openOauth();
    seedTicket(rig, TICKET, body);

    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/oauth/callback',
      query: { state: TICKET, code: 'GoogleCode1' },
    });

    expectError(settled, 400, 'invalid_request');
    rig.codeExchange.probe.on('exchange').expect.neverCalled();
    expect([...rig.data.keys()].some((key) => key.startsWith('conquarrow/oauth/codes/'))).toBe(false);
  });

  it('consumed ticket cannot replay through Google', async () => {
    const rig = openOauth();
    seedTicket(rig, TICKET, activeTicket(CLOCK + TICKET_TTL_MS, { googleVerifier: 'g'.repeat(64) }));
    programGoogleOk(rig);

    const first = await callDoor(rig, {
      method: 'GET',
      path: '/oauth/callback',
      query: { state: TICKET, code: 'GoogleCode1' },
    });
    const replay = await callDoor(rig, {
      method: 'GET',
      path: '/oauth/callback',
      query: { state: TICKET, code: 'GoogleCode2' },
    });

    expect(first.thrown).toBeUndefined();
    expect(first.result?.statusCode).toBe(302);
    expectError(replay, 400, 'invalid_request');
    expect(rig.codeExchange.probe.on('exchange').calls.map((call) => call.args[0])).toEqual(['GoogleCode1']);
    expect(rig.data.has(ticketKey(TICKET))).toBe(false);
  });

  it('failed Google exchange does not leave replayable ticket', async () => {
    const rig = openOauth();
    seedTicket(rig, TICKET, activeTicket(CLOCK + TICKET_TTL_MS, { googleVerifier: 'g'.repeat(64) }));
    rig.codeExchange.probe.on('exchange').once().reject(new Error('google down'));

    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/oauth/callback',
      query: { state: TICKET, code: 'GoogleCode1' },
    });

    expect(settled.thrown).toBeUndefined();
    expect(settled.result?.statusCode).toBeGreaterThanOrEqual(400);
    expect(rig.data.has(ticketKey(TICKET))).toBe(false);
  });

  it('missing ticket fields are invalid_request', async () => {
    const rig = openOauth();

    const settled = await callDoor(rig, { method: 'GET', path: '/authorize/continue' });

    expectError(settled, 400, 'invalid_request');
  });

  it('expired stored ticket does not poison other valid tickets', async () => {
    const rig = openOauth();
    seedTicket(rig, 'bad-ticket', 'not-json');
    seedTicket(rig, TICKET, activeTicket());

    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/authorize/continue',
      query: { ticket: TICKET },
    });

    expect(settled.thrown).toBeUndefined();
    expect(settled.result?.statusCode).toBe(302);
    expect(headerOf(settled.result ?? blank(), 'location')).toContain('accounts.google.com');
    expect(rig.data.get(ticketKey('bad-ticket'))).toBe('not-json');
  });
});

describe('Authorization code expiry, corruption, binding, and concurrency', () => {
  it('code expires at injected clock boundary', async () => {
    const rig = openOauth();
    seedCode(rig, 'k1', activeCode(CLOCK + 1));
    seedCode(rig, 'k2', activeCode(CLOCK));

    const before = await postToken(rig, codeFields({ code: 'k1' }));
    expect(before.thrown).toBeUndefined();
    expect(before.result?.statusCode).toBe(200);

    const at = await postToken(rig, codeFields({ code: 'k2' }));
    expectError(at, 400, 'invalid_grant');
  });

  it.each([
    'not-json',
    '[]',
    'null',
    '{}',
    '{"sub":"u","challenge":"c","redirect":"r","exp":"soon"}',
    '{"sub":"u","challenge":"c","redirect":"r","exp":1,"clientId":3}',
    '{"sub":"u","challenge":"c","redirect":"r","exp":1,"clientId":"x","extra":true}',
  ])('malformed code is invalid_grant not 500 (%s)', async (body) => {
    const rig = openOauth();
    seedCode(rig, CODE, body);

    const settled = await postToken(rig, codeFields());

    expectError(settled, 400, 'invalid_grant');
    expect(rig.data.has(refreshKey(USER))).toBe(false);
    expect([...rig.data.keys()].some((key) => key.startsWith('conquarrow/oauth/refresh-index/'))).toBe(false);
  });

  it.each([
    ['code absent', ['code'], {}, 'invalid_request'],
    ['code_verifier absent', ['code_verifier'], {}, 'invalid_request'],
    ['client_id absent', ['client_id'], {}, 'invalid_request'],
    ['redirect_uri absent', ['redirect_uri'], {}, 'invalid_request'],
    ['resource absent', ['resource'], {}, 'invalid_target'],
    ['resource wrong', [], { resource: 'https://evil.example' }, 'invalid_target'],
    ['client_id wrong', [], { client_id: OTHER_CLIENT }, 'invalid_grant'],
    ['redirect_uri wrong', [], { redirect_uri: OTHER_REDIRECT }, 'invalid_grant'],
    ['code_verifier wrong', [], { code_verifier: OTHER_VERIFIER }, 'invalid_grant'],
    ['client_id type wrong', [], { client_id: 3 }, 'invalid_request'],
    ['redirect_uri type wrong', [], { redirect_uri: 3 }, 'invalid_request'],
    ['code type wrong', [], { code: 3 }, 'invalid_request'],
    ['code_verifier type wrong', [], { code_verifier: 3 }, 'invalid_request'],
    ['grant_type unsupported', [], { grant_type: 'password' }, 'unsupported_grant'],
    ['grant_type absent', ['grant_type'], {}, 'unsupported_grant'],
  ] as const)('authorization-code request shape: %s', async (_label, omit, patch, error) => {
    const rig = openOauth();
    const raw = activeCode();
    seedCode(rig, CODE, raw);

    const settled = await postToken(rig, codeFields({ ...patch }, [...omit]));

    expectError(settled, 400, error);
    if (error !== 'unsupported_grant') expect(rig.data.get(codeKey(CODE))).toBe(raw);
    expect(deletes(rig)).not.toContain(codeKey(CODE));
  });

  it('wrong client_id does not redeem a valid code', async () => {
    const rig = openOauth();
    const raw = activeCode();
    seedCode(rig, CODE, raw);

    const wrong = await postToken(rig, codeFields({ client_id: OTHER_CLIENT }));
    expectError(wrong, 400, 'invalid_grant');
    expect(rig.data.get(codeKey(CODE))).toBe(raw);

    const again = await postToken(rig, codeFields());
    expect(again.thrown).toBeUndefined();
    expect(again.result?.statusCode).toBe(200);
  });

  it('wrong redirect_uri does not redeem a valid code', async () => {
    const rig = openOauth();
    const raw = activeCode();
    seedCode(rig, CODE, raw);

    const settled = await postToken(rig, codeFields({ redirect_uri: OTHER_REDIRECT }));

    expectError(settled, 400, 'invalid_grant');
    expect(rig.data.get(codeKey(CODE))).toBe(raw);
  });

  it('wrong code_verifier does not redeem a valid code', async () => {
    const rig = openOauth();
    const raw = activeCode();
    seedCode(rig, CODE, raw);

    const settled = await postToken(rig, codeFields({ code_verifier: OTHER_VERIFIER }));

    expectError(settled, 400, 'invalid_grant');
    expect(rig.data.get(codeKey(CODE))).toBe(raw);
  });

  it('already redeemed code cannot redeem again', async () => {
    const rig = openOauth();
    seedCode(rig, CODE, activeCode());

    const first = await postToken(rig, codeFields());
    expect(first.result?.statusCode).toBe(200);
    const indexes = [...rig.data.keys()].filter((key) => key.startsWith('conquarrow/oauth/refresh-index/'));

    const again = await postToken(rig, codeFields());
    expectError(again, 400, 'invalid_grant');
    expect([...rig.data.keys()].filter((key) => key.startsWith('conquarrow/oauth/refresh-index/'))).toEqual(
      indexes,
    );
    expect([...rig.data.keys()].filter((key) => key.endsWith('/mcp-refresh.json'))).toHaveLength(1);
  });

  it('concurrent valid redeems produce exactly one success', async () => {
    const rig = openOauth();
    seedCode(rig, CODE, activeCode());
    const body = JSON.stringify(codeFields());

    const [left, right] = await Promise.all([
      callDoor(rig, { method: 'POST', path: '/token', body }),
      callDoor(rig, { method: 'POST', path: '/token', body }),
    ]);
    const statuses = [left, right].map((item) => item.result?.statusCode);

    expect(statuses.filter((status) => status === 200)).toHaveLength(1);
    expect(statuses.filter((status) => status === 400)).toHaveLength(1);
    expect([left, right].some((item) => oauthError(item.result) === 'invalid_grant')).toBe(true);
    expect([...rig.data.keys()].filter((key) => key.startsWith('conquarrow/oauth/refresh-index/'))).toHaveLength(1);
    expect([...rig.data.keys()].filter((key) => key.endsWith('/mcp-refresh.json'))).toHaveLength(1);
    expect(rig.data.has(codeKey(CODE))).toBe(false);
  });

  it('claim precondition failure returns invalid_grant', async () => {
    const rig = openOauth();
    const raw = activeCode();
    seedCode(rig, CODE, raw);
    rig.storeMock.probe
      .on('put')
      .filter((call) => call.args[0] === codeKey(CODE) && call.args[2]?.ifMatch === raw, 'claim ifMatch')
      .once()
      .reject(new PreconditionFailed());

    const settled = await postToken(rig, codeFields());

    expectError(settled, 400, 'invalid_grant');
    expect(deletes(rig)).not.toContain(codeKey(CODE));
  });
});

describe('Refresh resource, corruption, index, expiry, and O(1)', () => {
  const token = 'a'.repeat(64);

  it('omitted resource is accepted on refresh', async () => {
    const rig = openOauth();
    seedRefresh(rig, token);

    const settled = await postToken(rig, refreshFields(token));

    expect(settled.thrown).toBeUndefined();
    expect(settled.result?.statusCode).toBe(200);
    expect((jsonOf(settled.result ?? blank()) as { expires_in?: unknown }).expires_in).toBe(900);
  });

  it('matching resource is accepted on refresh', async () => {
    const rig = openOauth();
    seedRefresh(rig, token);

    const settled = await postToken(rig, refreshFields(token, { resource: MCP_AUDIENCE }, []));

    expect(settled.result?.statusCode).toBe(200);
  });

  it('wrong resource on refresh is invalid_target', async () => {
    const rig = openOauth();
    const seeded = seedRefresh(rig, token);
    const before = rig.data.get(seeded.key);

    const settled = await postToken(rig, refreshFields(token, { resource: 'https://evil.example' }, []));

    expectError(settled, 400, 'invalid_target');
    expect(rig.data.get(seeded.key)).toBe(before);
    expect(rig.data.has(refreshIndexKey(seeded.digest))).toBe(true);
    expect(puts(rig)).toEqual([]);
  });

  it('wrong resource check runs before any refresh scan', async () => {
    const rig = openOauth();

    const settled = await postToken(rig, refreshFields('missing-token', { resource: 'https://evil.example' }, []));

    expectError(settled, 400, 'invalid_target');
    expect(gets(rig)).toEqual([]);
    rig.storeMock.probe.on('listPrefix').expect.neverCalled();
  });

  it('missing refresh token request field is invalid_request', async () => {
    const rig = openOauth();

    const settled = await postToken(rig, { grant_type: 'refresh_token' });

    expectError(settled, 400, 'invalid_request');
  });

  it('mismatched refresh token is rejected and current hash kept', async () => {
    const rig = openOauth();
    const current = 'b'.repeat(64);
    const seeded = seedRefresh(rig, current);
    rig.data.set(refreshKey(OTHER_USER), 'not-json');

    const settled = await postToken(rig, refreshFields('c'.repeat(64), {}, []));

    expect(settled.thrown).toBeUndefined();
    expect(settled.result?.statusCode).toBeGreaterThanOrEqual(400);
    expect(stored(rig, seeded.key)).toEqual({
      hash: seeded.digest,
      exp: CLOCK + REFRESH_TTL_MS,
      sub: ALICE.sub,
    });
    expect(rig.data.has(refreshIndexKey(seeded.digest))).toBe(true);
    expect(gets(rig)).not.toContain(refreshKey(OTHER_USER));
    rig.storeMock.probe.on('listPrefix').expect.neverCalled();
  });

  it('expired refresh token is rejected and current hash kept', async () => {
    const rig = openOauth();
    const seeded = seedRefresh(rig, token, CLOCK - 1);

    const settled = await postToken(rig, refreshFields(token, {}, []));

    expect(settled.result?.statusCode).toBeGreaterThanOrEqual(400);
    expect(settled.result?.statusCode).toBeLessThan(500);
    expect(stored(rig, seeded.key)).toEqual({ hash: seeded.digest, exp: CLOCK - 1, sub: ALICE.sub });
    expect(rig.data.has(refreshIndexKey(seeded.digest))).toBe(true);
  });

  it.each([
    'not-json',
    '[]',
    'null',
    '{}',
    '{"hash":"x","exp":"soon"}',
    '{"hash":"x","exp":1}',
    '{"hash":3,"exp":1,"sub":"u"}',
  ])('corrupt matched refresh object is rejected not 500 (%s)', async (body) => {
    const rig = openOauth();
    const digest = sha256(token);
    rig.data.set(refreshIndexKey(digest), JSON.stringify({ key: refreshKey(USER) }));
    rig.data.set(refreshKey(USER), body);
    rig.data.set(refreshKey(OTHER_USER), 'not-json');

    const settled = await postToken(rig, refreshFields(token, {}, []));

    expect(settled.thrown).toBeUndefined();
    expect(settled.result?.statusCode).toBe(400);
    expect(oauthError(settled.result)).toBe('invalid_grant');
    expect(gets(rig)).not.toContain(refreshKey(OTHER_USER));
    rig.storeMock.probe.on('listPrefix').expect.neverCalled();
  });

  it.each([
    'not-json',
    '[]',
    'null',
    '{}',
    '{"key":3}',
    '{"key":"x"}',
    '{"key":"conquarrow/oauth/tickets/x"}',
    '{"key":"conquarrow/users/u/other.json"}',
    '{"key":"conquarrow/users/u/mcp-refresh.json","extra":true}',
  ])('corrupt or mismatched refresh-index is rejected not 500 (%s)', async (body) => {
    const rig = openOauth();
    rig.data.set(refreshIndexKey(sha256(token)), body);
    rig.data.set(refreshKey(OTHER_USER), 'not-json');

    const settled = await postToken(rig, refreshFields(token, {}, []));

    expect(settled.thrown).toBeUndefined();
    expect(settled.result?.statusCode).toBe(400);
    expect(oauthError(settled.result)).toBe('invalid_grant');
    rig.storeMock.probe.on('listPrefix').expect.neverCalled();
    expect(gets(rig)).toEqual([refreshIndexKey(sha256(token))]);
    expect(gets(rig)).not.toContain(refreshKey(OTHER_USER));
  });

  it('corrupt unrelated user objects cannot break refresh', async () => {
    const rig = openOauth();
    seedRefresh(rig, token);
    rig.data.set(refreshKey(OTHER_USER), 'not-json');
    rig.data.set(refreshKey('dddd'), 'not-json');

    const settled = await postToken(rig, refreshFields(token));

    expect(settled.result?.statusCode).toBe(200);
    expect(gets(rig)).not.toContain(refreshKey(OTHER_USER));
    expect(gets(rig)).not.toContain(refreshKey('dddd'));
  });

  it('refresh lookup reads one index object + one per-user object', async () => {
    const rig = openOauth();
    const seeded = seedRefresh(rig, token);
    rig.data.set(refreshKey(OTHER_USER), JSON.stringify({ hash: 'other', exp: CLOCK + 1 }));

    const settled = await postToken(rig, refreshFields(token));

    expect(settled.result?.statusCode).toBe(200);
    rig.storeMock.probe.on('listPrefix').expect.neverCalled();
    expect(gets(rig)).toEqual([refreshIndexKey(seeded.digest), seeded.key]);
    expect(deletes(rig)).toEqual([refreshIndexKey(seeded.digest)]);
    const written = puts(rig).map((put) => put.key);
    expect(written).toContain(seeded.key);
    expect(written.some((key) => key.startsWith('conquarrow/oauth/refresh-index/'))).toBe(true);
    expect(gets(rig).some((key) => key.includes(OTHER_USER))).toBe(false);
    expect(written.some((key) => key.includes(OTHER_USER))).toBe(false);
  });

  it('refresh rotation removes old index and leaves no stale hash', async () => {
    const rig = openOauth();
    const seeded = seedRefresh(rig, token);

    const settled = await postToken(rig, refreshFields(token));
    const next = (jsonOf(settled.result ?? blank()) as { refresh_token?: string }).refresh_token ?? '';

    expect((stored(rig, refreshKey(USER)) as { hash?: string }).hash).toBe(sha256(next));
    expect(rig.data.has(refreshIndexKey(seeded.digest))).toBe(false);
    expect(stored(rig, refreshIndexKey(sha256(next)))).toEqual({ key: refreshKey(USER) });
    const indexes = [...rig.data.keys()].filter((key) => key.startsWith('conquarrow/oauth/refresh-index/'));
    expect(indexes).toEqual([refreshIndexKey(sha256(next))]);

    const replay = await postToken(rig, refreshFields(token));
    expect(replay.result?.statusCode).toBeGreaterThanOrEqual(400);
    expect(rig.data.has(refreshIndexKey(seeded.digest))).toBe(false);
  });

  it('sub fallback remains userHash when stored sub is not a string', async () => {
    const rig = openOauth();
    const digest = sha256(token);
    rig.data.set(refreshKey(USER), JSON.stringify({ hash: digest, exp: CLOCK + 86_400_000, sub: 3 }));
    rig.data.set(refreshIndexKey(digest), JSON.stringify({ key: refreshKey(USER) }));

    const settled = await postToken(rig, refreshFields(token, {}, []));

    expect(settled.result?.statusCode).toBe(200);
    expect((stored(rig, refreshKey(USER)) as { sub?: unknown }).sub).toBe(USER);
    rig.storeMock.probe.on('listPrefix').expect.neverCalled();
  });
});

describe('Cold start', () => {
  const saved = env['MCP_JWT_SECRET'];
  const event = {
    requestContext: { http: { method: 'GET' } },
    rawPath: '/.well-known/oauth-protected-resource/conquarrow',
  };

  afterEach(() => {
    if (saved === undefined) delete env['MCP_JWT_SECRET'];
    else env['MCP_JWT_SECRET'] = saved;
  });

  it.each(['', '   ', '\t', '\n'])('empty MCP_JWT_SECRET fails closed (%j)', async (value) => {
    env['MCP_JWT_SECRET'] = value;
    vi.resetModules();
    const { handler } = await import('../src/mcp-lambda');
    let thrown: unknown;
    let result: McpHttpResult | undefined;
    try {
      result = await handler(event);
    } catch (error) {
      thrown = error;
    }

    expect(result).toBeUndefined();
    expect(thrown).toBeInstanceOf(Error);
    if (value.length > 0) expect(String(thrown)).not.toContain(JSON.stringify(value));
  });

  it('missing MCP_JWT_SECRET fails closed at cold start', async () => {
    delete env['MCP_JWT_SECRET'];
    vi.resetModules();
    const { handler } = await import('../src/mcp-lambda');
    // Missing is not blank: the undefined check must throw this error.
    // Dropping it calls `.trim()` on undefined and throws TypeError instead.
    await expect(handler(event)).rejects.toThrow('MCP_JWT_SECRET is required');
  });

  it('non-empty MCP_JWT_SECRET constructs handler', async () => {
    env['MCP_JWT_SECRET'] = 'present-secret';
    vi.resetModules();
    const { handler } = await import('../src/mcp-lambda');

    const result = await handler(event);

    expect(result.statusCode).toBe(200);
    expect(result.body).not.toContain('present-secret');
  });
});

describe('Stored corruption across OAuth doors', () => {
  it.each([
    ['/authorize/continue', { method: 'GET' as const, path: '/authorize/continue', query: { ticket: TICKET } }],
    ['/oauth/callback', { method: 'GET' as const, path: '/oauth/callback', query: { state: TICKET, code: 'g' } }],
  ])('corrupt ticket on %s is not 500', async (_flow, request) => {
    const rig = openOauth();
    seedTicket(rig, TICKET, 'not-json');

    const settled = await callDoor(rig, request);

    expect(settled.thrown).toBeUndefined();
    expect(settled.result?.statusCode).not.toBe(500);
    expect(settled.result?.statusCode).toBe(400);
    expect(oauthError(settled.result)).toBe('invalid_request');
  });

  it('corrupt code on /token is not 500', async () => {
    const rig = openOauth();
    seedCode(rig, CODE, 'not-json');

    const settled = await postToken(rig, codeFields());

    expectError(settled, 400, 'invalid_grant');
  });

  it('corrupt refresh-index on refresh is not 500', async () => {
    const rig = openOauth();
    rig.data.set(refreshIndexKey(sha256('e'.repeat(64))), 'not-json');

    const settled = await postToken(rig, refreshFields('e'.repeat(64)));

    expect(settled.thrown).toBeUndefined();
    expect(settled.result?.statusCode).toBe(400);
    expect(oauthError(settled.result)).toBe('invalid_grant');
  });

  it('corrupt per-user refresh plus unrelated corrupt objects is not 500', async () => {
    const rig = openOauth();
    const digest = sha256('e'.repeat(64));
    rig.data.set(refreshIndexKey(digest), JSON.stringify({ key: refreshKey(USER) }));
    rig.data.set(refreshKey(USER), 'not-json');
    rig.data.set(refreshKey(OTHER_USER), 'not-json');

    const settled = await postToken(rig, refreshFields('e'.repeat(64)));

    expect(settled.thrown).toBeUndefined();
    expect(settled.result?.statusCode).toBe(400);
    expect(oauthError(settled.result)).toBe('invalid_grant');
    expect(gets(rig)).not.toContain(refreshKey(OTHER_USER));
  });
});

describe('Docs, infra, and shipped constraints', () => {
  const block = (name: string, source: string): string => {
    const start = source.indexOf(`\n  ${name}:`);
    const rest = source.slice(start);
    const next = rest.slice(1).search(/\n {2}[A-Za-z]/);
    return next < 0 ? rest : rest.slice(0, next + 1);
  };

  it('Lambda timeouts remain documented rather than silently changed', () => {
    const source = read('infra/template.yaml');
    for (const name of ['MoveFunction', 'McpFunction']) {
      const section = block(name, source);
      expect(section).toContain('Timeout: 60');
      expect(section).toContain('API Gateway');
      expect(section).toContain('30');
      expect(section).toContain('ADVANCE_BUDGET_MS');
      expect(section).toContain(String(ADVANCE_BUDGET_MS / 1000));
      expect(section).toContain('advance-progress');
      expect(section).not.toContain('Timeout: 29');
    }
  });

  it('MCP template no longer accepts empty JWT secret by default', () => {
    const source = read('infra/template.yaml');
    const param = source.slice(source.indexOf('  McpJwtSecret:'), source.indexOf('  McpGoogleClientId:'));
    expect(param).not.toMatch(/Default:\s*''/);
    expect(param).not.toMatch(/Default:\s*""/);
    expect(param).toContain('NoEcho: true');
    expect(source).toContain('MCP_JWT_SECRET: !Ref McpJwtSecret');
  });

  it('no DCR is added', async () => {
    const rig = openOauth();
    const posted = await callDoor(rig, { method: 'POST', path: '/register', body: '{}' });
    const got = await callDoor(rig, { method: 'GET', path: '/register' });
    const metadata = await callDoor(rig, {
      method: 'GET',
      path: '/.well-known/oauth-authorization-server',
    });
    const docs = read('docs/mcp-oauth/README.md');

    expect(posted.result?.statusCode).toBe(404);
    expect(got.result?.statusCode).toBe(404);
    expect(JSON.parse(metadata.result?.body ?? '{}')).not.toHaveProperty('registration_endpoint');
    expect(docs).toContain('DCR-only');
    expect(docs).toContain('ADR 0009');
  });

  it('observe and move on unknown well-formed invite are not bad-handle', async () => {
    const rig = openOauth();
    const token = accessToken(rig, ALICE.sub);
    const unknown = inviteHandle('ab'.repeat(32));

    const observed = await postDoor(rig, toolsCall('observe', { handle: unknown }), token);
    const moved = await postDoor(
      rig,
      toolsCall('move', { handle: unknown, moves: [], endTurn: true }),
      token,
    );
    const bad = await postDoor(rig, toolsCall('observe', { handle: 'not-a-token' }), token);

    expect(toolJson(observed)).toEqual({ stop: true, reason: 'not-seated' });
    expect(toolJson(moved)).toEqual({ stop: true, reason: 'not-seated' });
    expect(toolJson(observed)?.['error']).not.toBe('bad-handle');
    expect(toolJson(bad)).toEqual({ error: 'bad-handle' });
  });
});

const blank = (): McpHttpResult => ({ statusCode: 0, headers: {}, body: '' });
