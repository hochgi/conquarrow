/**
 * Pins for P115 mutants the scenario fixtures do not isolate: one bad field
 * beside otherwise valid stored records, check order, and exact key shape.
 *
 * @see docs/spec/mcp-oauth/mcp-oauth.md
 */

import { afterEach, describe, expect, it } from 'vitest';
import { putRaw } from './remote-agent-mcp.support';
import {
  ALICE,
  CLIENT_ID,
  CLOCK,
  CODE,
  MCP_AUDIENCE,
  MCP_ISSUER,
  REDIRECT,
  STATE,
  TICKET,
  TICKET_TTL_MS,
  USER,
  VERIFIER,
  activeCode,
  authorizeQuery,
  callDoor,
  closeOauth,
  codeFields,
  codeKey,
  gets,
  headerOf,
  oauthError,
  openOauth,
  programCimd,
  programGoogleOk,
  refreshFields,
  refreshIndexKey,
  refreshKey,
  s256,
  seedCode,
  seedTicket,
  sha256,
  ticketKeys,
  type DoorSettled,
  type OauthRig,
} from './mcp-oauth.support';

afterEach(closeOauth);

const expectError = (settled: DoorSettled, status: number, error: string): void => {
  expect(settled.thrown, 'door threw').toBeUndefined();
  expect(settled.result?.statusCode).toBe(status);
  expect(oauthError(settled.result)).toBe(error);
};

const ticket = (patch: Readonly<Record<string, unknown>>, omit: readonly string[] = []): string => {
  const fields: Record<string, unknown> = {
    clientId: CLIENT_ID,
    redirect: REDIRECT,
    challenge: s256(VERIFIER),
    resource: MCP_AUDIENCE,
    exp: CLOCK + TICKET_TTL_MS,
    ...patch,
  };
  for (const key of omit) Reflect.deleteProperty(fields, key);
  return JSON.stringify(fields);
};

const code = (patch: Readonly<Record<string, unknown>>): string =>
  JSON.stringify({
    sub: ALICE.sub,
    challenge: s256(VERIFIER),
    redirect: REDIRECT,
    clientId: CLIENT_ID,
    exp: CLOCK + 60_000,
    ...patch,
  });

const continueTicket = (rig: OauthRig, body: string): Promise<DoorSettled> => {
  seedTicket(rig, TICKET, body);
  return callDoor(rig, { method: 'GET', path: '/authorize/continue', query: { ticket: TICKET } });
};

describe('ticket field checks are each required', () => {
  it.each(['clientId', 'redirect', 'challenge', 'resource'] as const)(
    'a non-string %s is invalid_request and is not sent to Google',
    async (field) => {
      const rig = openOauth();
      const settled = await continueTicket(rig, ticket({ [field]: 3 }));
      expectError(settled, 400, 'invalid_request');
      expect(headerOf(settled.result ?? { statusCode: 0, headers: {}, body: '' }, 'location') ?? '').not.toContain(
        'google',
      );
      expect(rig.data.has(`conquarrow/oauth/tickets/${TICKET}`)).toBe(true);
    },
  );

  it('a non-finite exp is incomplete, not an active redirect', async () => {
    const rig = openOauth();
    const settled = await continueTicket(rig, ticket({ exp: Number.POSITIVE_INFINITY }));
    expectError(settled, 400, 'invalid_request');
    expect(rig.storeMock.probe.on('delete').calls).toEqual([]);
  });

  it('exp equal to clock is expired and deleted', async () => {
    const rig = openOauth();
    const settled = await continueTicket(rig, ticket({ exp: CLOCK }));
    expectError(settled, 400, 'invalid_request');
    expect(rig.data.has(`conquarrow/oauth/tickets/${TICKET}`)).toBe(false);
  });

  it('a non-string clientState is corrupt, not omitted', async () => {
    const rig = openOauth();
    const settled = await continueTicket(rig, ticket({ clientState: 3 }));
    expectError(settled, 400, 'invalid_request');
  });

  it('a non-string googleVerifier is corrupt, not replaced', async () => {
    const rig = openOauth();
    const settled = await continueTicket(rig, ticket({ googleVerifier: 3 }));
    expectError(settled, 400, 'invalid_request');
    expect(rig.storeMock.probe.on('put').calls).toEqual([]);
  });
});

describe('callback state is included only when it is a non-empty string', () => {
  const callback = async (rig: OauthRig, body: string): Promise<DoorSettled> => {
    seedTicket(rig, TICKET, body);
    programGoogleOk(rig);
    return callDoor(rig, {
      method: 'GET',
      path: '/oauth/callback',
      query: { state: TICKET, code: 'google-code' },
    });
  };

  it('an absent clientState does not add state to the redirect', async () => {
    const rig = openOauth();
    const settled = await callback(rig, ticket({}, ['clientState']));
    expect(settled.result?.statusCode).toBe(302);
    const back = new URL(headerOf(settled.result ?? { statusCode: 0, headers: {}, body: '' }, 'location') ?? 'http://127.0.0.1/missing');
    expect(back.searchParams.has('state')).toBe(false);
  });

  it('an empty clientState does not add state to the redirect', async () => {
    const rig = openOauth();
    const settled = await callback(rig, ticket({ clientState: '' }));
    expect(settled.result?.statusCode).toBe(302);
    const back = new URL(headerOf(settled.result ?? { statusCode: 0, headers: {}, body: '' }, 'location') ?? 'http://127.0.0.1/missing');
    expect(back.searchParams.has('state')).toBe(false);
    expect(back.searchParams.get('iss')).toBe(MCP_ISSUER);
  });

  it('a non-empty clientState is returned', async () => {
    const rig = openOauth();
    const settled = await callback(rig, ticket({ clientState: STATE }));
    const back = new URL(headerOf(settled.result ?? { statusCode: 0, headers: {}, body: '' }, 'location') ?? 'http://127.0.0.1/missing');
    expect(back.searchParams.get('state')).toBe(STATE);
  });
});

describe('authorize and token check order', () => {
  it('POST /cimd/cli-client.json is not the hosted document', async () => {
    const rig = openOauth();
    const settled = await callDoor(rig, { method: 'POST', path: '/cimd/cli-client.json', body: '{}' });
    expect(settled.result?.statusCode).toBe(404);
  });

  it('a loopback redirect on an ephemeral port is still listed when the host is lowercase', async () => {
    const rig = openOauth();
    programCimd(rig, JSON.stringify({
      client_id: CLIENT_ID,
      redirect_uris: ['http://localhost/callback'],
    }));
    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/authorize',
      query: authorizeQuery({ redirect_uri: 'http://localhost:61762/callback' }),
    });
    expect(settled.thrown).toBeUndefined();
    expect(settled.result?.statusCode).toBe(200);
    expect(settled.result?.body).toContain('localhost');
  });

  it('a bad client_id is invalid_client, not a later invalid_request', async () => {
    const rig = openOauth();
    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/authorize',
      query: authorizeQuery({ client_id: 'https://127.0.0.1/client.json', code_challenge: null }),
    });
    expectError(settled, 400, 'invalid_client');
  });

  it('missing client_id is invalid_request even when resource is also absent', async () => {
    const rig = openOauth();
    seedCode(rig, CODE, activeCode());
    const settled = await callDoor(rig, {
      method: 'POST',
      path: '/token',
      body: JSON.stringify(codeFields({}, ['client_id', 'resource'])),
    });
    expectError(settled, 400, 'invalid_request');
    expect(rig.data.has(codeKey(CODE))).toBe(true);
  });

  it('callback without a ticket does not read when a code is present', async () => {
    const rig = openOauth();
    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/oauth/callback',
      query: { code: 'google-code' },
    });
    expectError(settled, 400, 'invalid_request');
    rig.storeMock.probe.on('get').expect.neverCalled();
    rig.codeExchange.probe.on('exchange').expect.neverCalled();
  });

  it('callback without code does not read or exchange a live ticket', async () => {
    const rig = openOauth();
    seedTicket(rig, TICKET, ticket({}));
    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/oauth/callback',
      query: { state: TICKET },
    });
    expectError(settled, 400, 'invalid_request');
    rig.storeMock.probe.on('get').expect.neverCalled();
    rig.codeExchange.probe.on('exchange').expect.neverCalled();
  });
});

describe('code field checks are each required', () => {
  it.each(['sub', 'challenge', 'redirect', 'clientId'] as const)(
    'a non-string %s is invalid_grant and is not redeemed',
    async (field) => {
      const rig = openOauth();
      const raw = code({ [field]: 3 });
      seedCode(rig, CODE, raw);
      const settled = await callDoor(rig, {
        method: 'POST',
        path: '/token',
        body: JSON.stringify(codeFields()),
      });
      expectError(settled, 400, 'invalid_grant');
      expect(rig.data.get(codeKey(CODE))).toBe(raw);
    },
  );

  it('a non-finite code exp is invalid_grant', async () => {
    const rig = openOauth();
    const raw = code({ exp: Number.POSITIVE_INFINITY });
    seedCode(rig, CODE, raw);
    const settled = await callDoor(rig, {
      method: 'POST',
      path: '/token',
      body: JSON.stringify(codeFields()),
    });
    expectError(settled, 400, 'invalid_grant');
    expect(rig.data.get(codeKey(CODE))).toBe(raw);
  });
});

describe('refresh index key shape and expiry boundary', () => {
  const token = 'm'.repeat(64);

  it('a prefixed user key is not a refresh target', async () => {
    const rig = openOauth();
    const digest = sha256(token);
    rig.data.set(refreshIndexKey(digest), JSON.stringify({
      key: `x/${refreshKey(USER)}`,
    }));
    rig.data.set(refreshKey(USER), JSON.stringify({ hash: digest, exp: CLOCK + 1000, sub: ALICE.sub }));
    const settled = await callDoor(rig, {
      method: 'POST',
      path: '/token',
      body: JSON.stringify(refreshFields(token, {}, [])),
    });
    expectError(settled, 400, 'invalid_grant');
    expect(gets(rig)).toEqual([refreshIndexKey(digest)]);
  });

  it('a suffixed user key is not a refresh target', async () => {
    const rig = openOauth();
    const digest = sha256(token);
    rig.data.set(refreshIndexKey(digest), JSON.stringify({
      key: `${refreshKey(USER)}.extra`,
    }));
    const settled = await callDoor(rig, {
      method: 'POST',
      path: '/token',
      body: JSON.stringify(refreshFields(token, {}, [])),
    });
    expectError(settled, 400, 'invalid_grant');
    expect(gets(rig)).toEqual([refreshIndexKey(digest)]);
  });

  it('refresh exp equal to clock is rejected and the hash is kept', async () => {
    const rig = openOauth();
    const digest = sha256(token);
    const body = JSON.stringify({ hash: digest, exp: CLOCK, sub: ALICE.sub });
    rig.data.set(refreshKey(USER), body);
    rig.data.set(refreshIndexKey(digest), JSON.stringify({ key: refreshKey(USER) }));
    const settled = await callDoor(rig, {
      method: 'POST',
      path: '/token',
      body: JSON.stringify(refreshFields(token, {}, [])),
    });
    expectError(settled, 400, 'invalid_grant');
    expect(rig.data.get(refreshKey(USER))).toBe(body);
  });

  it('a non-finite refresh exp is rejected and the hash is kept', async () => {
    const rig = openOauth();
    const digest = sha256(token);
    const body = JSON.stringify({ hash: digest, exp: Number.POSITIVE_INFINITY, sub: ALICE.sub });
    rig.data.set(refreshKey(USER), body);
    rig.data.set(refreshIndexKey(digest), JSON.stringify({ key: refreshKey(USER) }));
    const settled = await callDoor(rig, {
      method: 'POST',
      path: '/token',
      body: JSON.stringify(refreshFields(token, {}, [])),
    });
    expectError(settled, 400, 'invalid_grant');
    expect(rig.data.get(refreshKey(USER))).toBe(body);
  });

  it('a non-numeric refresh exp is rejected and the hash is kept', async () => {
    const rig = openOauth();
    const digest = sha256(token);
    const body = `{"hash":"${digest}","exp":"soon","sub":"${ALICE.sub}"}`;
    rig.data.set(refreshKey(USER), body);
    rig.data.set(refreshIndexKey(digest), JSON.stringify({ key: refreshKey(USER) }));
    const settled = await callDoor(rig, {
      method: 'POST',
      path: '/token',
      body: JSON.stringify(refreshFields(token, {}, [])),
    });
    expectError(settled, 400, 'invalid_grant');
    expect(rig.data.get(refreshKey(USER))).toBe(body);
  });

  it('a store error that is not PreconditionFailed is not invalid_grant', async () => {
    const rig = openOauth();
    const raw = activeCode();
    seedCode(rig, CODE, raw);
    rig.storeMock.probe
      .on('put')
      .filter((call) => call.args[0] === codeKey(CODE), 'claim put')
      .once()
      .reject(new Error('disk'));
    const settled = await callDoor(rig, {
      method: 'POST',
      path: '/token',
      body: JSON.stringify(codeFields()),
    });
    expect(settled.result).toBeUndefined();
    expect(settled.thrown).toBeInstanceOf(Error);
    expect(oauthError(settled.result)).not.toBe('invalid_grant');
    expect(rig.data.has(codeKey(CODE))).toBe(true);
  });

  it('a non-string refresh-index key is invalid_grant and the per-user record is not read', async () => {
    const rig = openOauth();
    const token = 'R1';
    const digest = sha256(token);
    const userKey = refreshKey('U1');
    const perUser = JSON.stringify({ hash: digest, exp: CLOCK + 86_400_000, sub: ALICE.sub });
    // An array is not a string, but its toString() is the joined element — a
    // valid `conquarrow/users/U1/mcp-refresh.json` (`U1` matches `[^/]+`).
    // RegExp.exec would accept that coercion if the string check were skipped.
    const indexBody = JSON.stringify({ key: [userKey] });
    putRaw(rig, refreshIndexKey(digest), indexBody);
    putRaw(rig, userKey, perUser);

    const settled = await callDoor(rig, {
      method: 'POST',
      path: '/token',
      body: JSON.stringify(refreshFields(token, {}, [])),
    });

    expectError(settled, 400, 'invalid_grant');
    expect(gets(rig)).toEqual([refreshIndexKey(digest)]);
    expect(rig.data.get(userKey)).toBe(perUser);
    expect(rig.data.get(refreshIndexKey(digest))).toBe(indexBody);
    rig.storeMock.probe.on('listPrefix').expect.neverCalled();
  });

  it('an empty refresh_token is invalid_request before any read', async () => {
    const rig = openOauth();
    const settled = await callDoor(rig, {
      method: 'POST',
      path: '/token',
      body: JSON.stringify(refreshFields('', {}, [])),
    });
    expectError(settled, 400, 'invalid_request');
    rig.storeMock.probe.on('get').expect.neverCalled();
  });
});

const PUBLIC_REDIRECT = 'https://app.example/callback';

describe('redirect checks that are not the loopback port scan', () => {
  it('a non-URL redirect_uri is invalid_request before CIMD, even when the document repeats it', async () => {
    const rig = openOauth();
    programCimd(rig, JSON.stringify({ client_id: CLIENT_ID, redirect_uris: ['x'] }));

    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/authorize',
      query: authorizeQuery({ redirect_uri: 'x' }),
    });

    expectError(settled, 400, 'invalid_request');
    rig.metadata.probe.on('fetch').expect.neverCalled();
    expect(ticketKeys(rig)).toEqual([]);
    expect(rig.storeMock.probe.on('put').calls).toEqual([]);
  });

  it('an exact non-loopback redirect_uri is listed without the port scan', async () => {
    const rig = openOauth();
    programCimd(rig, JSON.stringify({ client_id: CLIENT_ID, redirect_uris: [PUBLIC_REDIRECT] }));

    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/authorize',
      query: authorizeQuery({ redirect_uri: PUBLIC_REDIRECT }),
    });

    expect(settled.thrown).toBeUndefined();
    expect(settled.result?.statusCode).toBe(200);
    expect(ticketKeys(rig)).toHaveLength(1);
  });

  it('a non-loopback redirect_uri that is not listed is invalid_redirect', async () => {
    const rig = openOauth();
    programCimd(rig, JSON.stringify({ client_id: CLIENT_ID, redirect_uris: ['https://other.example/callback'] }));

    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/authorize',
      query: authorizeQuery({ redirect_uri: PUBLIC_REDIRECT }),
    });

    expectError(settled, 400, 'invalid_redirect');
    expect(ticketKeys(rig)).toEqual([]);
    expect(rig.storeMock.probe.on('put').calls).toEqual([]);
  });

  it('a stored redirect that is not a string is invalid_request even when URL would coerce it', async () => {
    const rig = openOauth();
    const settled = await continueTicket(rig, ticket({ redirect: ['http://127.0.0.1/callback'] }));

    expectError(settled, 400, 'invalid_request');
    expect(headerOf(settled.result ?? { statusCode: 0, headers: {}, body: '' }, 'location') ?? '').not.toContain(
      'google',
    );
    expect(rig.storeMock.probe.on('put').calls).toEqual([]);
  });

  it('a stored redirect that is not a URL is invalid_request and is not continued', async () => {
    const rig = openOauth();
    const settled = await continueTicket(rig, ticket({ redirect: 'x' }));

    expectError(settled, 400, 'invalid_request');
    expect(headerOf(settled.result ?? { statusCode: 0, headers: {}, body: '' }, 'location') ?? '').not.toContain(
      'google',
    );
    expect(rig.storeMock.probe.on('put').calls).toEqual([]);
    expect(rig.data.has(`conquarrow/oauth/tickets/${TICKET}`)).toBe(true);
  });

  it('callback refuses a stored redirect that is not a URL before Google', async () => {
    const rig = openOauth();
    seedTicket(rig, TICKET, ticket({ redirect: 'x' }));
    programGoogleOk(rig);

    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/oauth/callback',
      query: { state: TICKET, code: 'google-code' },
    });

    expectError(settled, 400, 'invalid_request');
    rig.codeExchange.probe.on('exchange').expect.neverCalled();
    expect(rig.storeMock.probe.on('put').calls).toEqual([]);
    expect(rig.data.has(`conquarrow/oauth/tickets/${TICKET}`)).toBe(true);
  });
});
