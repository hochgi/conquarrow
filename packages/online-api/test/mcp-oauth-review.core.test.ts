/**
 * docs/spec/mcp-oauth-review/mcp-oauth-review.core.feature — one component
 * test per scenario. Outlines are one row each.
 *
 * @see docs/spec/mcp-oauth-review/mcp-oauth-review.md
 */

import { afterEach, describe, expect, it } from 'vitest';
import { CimdFetchRejected } from '../src/cimd-fetch';
import {
  CLOCK,
  CODE,
  CODE_TTL_MS,
  EXPIRES_IN,
  MCP_AUDIENCE,
  PUBLIC_CIMD,
  REFRESH_TTL_MS,
  USER,
  activeCode,
  callDoor,
  closeOauth,
  codeFields,
  codeKey,
  deletes,
  gets,
  httpResponse,
  jsonOf,
  textBody,
  puts,
  refreshFields,
  refreshIndexKey,
  refreshKey,
  seedCode,
  sha256,
  stored,
} from './mcp-oauth.support';
import { ALICE } from './support';
import {
  R_OLD,
  clientIdFor,
  expectClaimOrder,
  expectInvalidGrant,
  expectNoStore,
  expectOauth,
  expectRotated,
  expectStatus,
  expectSuccessPair,
  postToken,
  refusedLeaf,
  rejectClaim,
  sameTokenBytes,
  seedCurrent,
  type DoorSettled,
} from './mcp-oauth-review.support';
import { openOauth } from './mcp-oauth.support';

afterEach(closeOauth);

describe('Token response cache protection', () => {
  it.each([
    ['authorization_code', 'authorization code redeem'],
    ['authorization_code', 'invalid_grant'],
    ['refresh_token', 'refresh rotation'],
    ['refresh_token', 'invalid_grant'],
    ['malformed', 'invalid_request'],
    ['wrong resource', 'invalid_target'],
    ['unsupported', 'unsupported_grant'],
  ])('every token endpoint response has no-store and no-cache (%s / %s)', async (request, outcome) => {
    const rig = openOauth();
    if (outcome === 'authorization code redeem' || outcome === 'refresh rotation') {
      if (outcome === 'refresh rotation') seedCurrent(rig);
      else seedCode(rig, CODE, activeCode());
    }
    if (outcome === 'invalid_grant' && request === 'authorization_code') {
      seedCode(rig, CODE, activeCode(CLOCK - 1));
    }
    const body = bodyFor(request, outcome);

    const settled = await postToken(rig, body);

    expectNoStore(settled.result);
    if (outcome === 'invalid_request') expectOauth(settled, 400, 'invalid_request');
    if (outcome === 'invalid_grant') expectInvalidGrant(settled);
    if (outcome === 'invalid_target') expectOauth(settled, 400, 'invalid_target');
    if (outcome === 'unsupported_grant') expectOauth(settled, 400, 'unsupported_grant');
    if (outcome === 'authorization code redeem' || outcome === 'refresh rotation') {
      expect(settled.result?.statusCode).toBe(200);
      expect(jsonOf(settled.result ?? { statusCode: 0, headers: {}, body: '' })).toMatchObject({
        token_type: 'Bearer',
        expires_in: EXPIRES_IN,
      });
    }
  });
});

describe('Refresh token failures and atomic rotation', () => {
  it.each([
    ['unknown', 'missing-index'],
    ['invalid', 'bad-key'],
    ['expired', 'expired'],
    ['revoked', 'revoked'],
    ['mismatched', 'mismatch'],
    ['corrupt', 'corrupt'],
  ])('invalid expired revoked mismatched or corrupt refresh token is invalid_grant (%s)', async (_name, kind) => {
    const rig = openOauth();
    const presented = kind === 'revoked' ? 'a'.repeat(64) : R_OLD;
    if (kind !== 'missing-index') plantRefresh(rig, kind, presented);

    const settled = await postToken(rig, refreshFields(presented, {}, []));

    expectInvalidGrant(settled);
    expect(settled.result?.body).not.toContain('access_token');
    if (kind === 'mismatch' || kind === 'expired') {
      expect(rig.data.has(refreshIndexKey(sha256(presented)))).toBe(true);
      expect(puts(rig)).toEqual([]);
      expect(deletes(rig)).toEqual([]);
    }
  });

  it('valid refresh token rotates atomically', async () => {
    const rig = openOauth();
    const seeded = seedCurrent(rig);

    const settled = await postToken(rig, refreshFields(R_OLD));
    const next = expectSuccessPair(settled, R_OLD);

    expectClaimOrder(rig, seeded.userRaw, seeded.digest, next);
    expectRotated(rig, R_OLD, next);
    const replay = await postToken(rig, refreshFields(R_OLD));
    expectInvalidGrant(replay);
  });

  it('concurrent refresh with the same token produces one success', async () => {
    const rig = openOauth();
    const seeded = seedCurrent(rig);
    const body = refreshFields(R_OLD);

    const [left, right] = await Promise.all([postToken(rig, body), postToken(rig, body)]);

    const wins = [left, right].filter((item) => item.result?.statusCode === 200);
    const losses = [left, right].filter((item) => item.result?.statusCode !== 200);
    expect(wins).toHaveLength(1);
    expect(losses).toHaveLength(1);
    expectInvalidGrant(losses[0] ?? left);
    const next = expectSuccessPair(wins[0] ?? left, R_OLD);
    expect(rig.data.has(refreshIndexKey(seeded.digest))).toBe(false);
    expect(stored(rig, refreshIndexKey(sha256(next)))).toEqual({ key: refreshKey(USER) });
    expect(indexes(rig)).toEqual([refreshIndexKey(sha256(next))]);
    expect(puts(rig).filter((put) => put.key.startsWith('conquarrow/oauth/refresh-index/'))).toHaveLength(1);
    const again = await postToken(rig, refreshFields(next));
    expect(again.result?.statusCode).toBe(200);
    const loserToken = next === refreshTokenOf(left) ? refreshTokenOf(right) : refreshTokenOf(left);
    if (loserToken !== undefined && loserToken !== next) {
      const minted = await postToken(rig, refreshFields(loserToken));
      expect(minted.result?.statusCode).not.toBe(200);
    }
  });

  it('claim precondition failure does not write or delete indexes', async () => {
    const rig = openOauth();
    const seeded = seedCurrent(rig);
    rejectClaim(rig, seeded.key);

    const settled = await postToken(rig, refreshFields(R_OLD));

    expectInvalidGrant(settled);
    expect(puts(rig).some((put) => put.key === seeded.key && put.ifMatch === seeded.userRaw)).toBe(true);
    expect(puts(rig).some((put) => put.key.startsWith('conquarrow/oauth/refresh-index/'))).toBe(false);
    expect(deletes(rig)).toEqual([]);
    expect(settled.result?.body).not.toContain('access_token');
    expect(rig.data.get(seeded.key)).toBe(seeded.userRaw);
  });
});

describe('Crash ordering', () => {
  it('new index is written before old index is removed', async () => {
    const rig = openOauth();
    const seeded = seedCurrent(rig);

    const settled = await postToken(rig, refreshFields(R_OLD));
    const next = expectSuccessPair(settled, R_OLD);

    expectClaimOrder(rig, seeded.userRaw, seeded.digest, next);
    const names = rig.trace.map((line) => line.split(' ')[0]);
    const claim = names.indexOf('S3.put');
    const remove = names.lastIndexOf('S3.delete');
    expect(claim).toBeGreaterThanOrEqual(0);
    expect(remove).toBeGreaterThan(claim);
  });

  it('failed new-index write does not remove the old index', async () => {
    const rig = openOauth();
    const seeded = seedCurrent(rig);
    let armed = true;
    rig.storeMock.probe
      .on('put')
      .filter(
        (call) => armed && call.args[0].startsWith('conquarrow/oauth/refresh-index/'),
        'new refresh-index',
      )
      .once()
      .reject(new Error('injected new index'));

    const settled = await postToken(rig, refreshFields(R_OLD));
    armed = false;

    expect(settled.result?.statusCode).not.toBe(200);
    expect(rig.data.has(refreshIndexKey(seeded.digest))).toBe(true);
    expect(deletes(rig)).not.toContain(refreshIndexKey(seeded.digest));
    const recovered = await redeem(rig);
    expect(recovered.result?.statusCode).toBe(200);
  });
});

describe('Orphaned refresh-index cleanup', () => {
  it('refresh rotation removes the old matching index and no other user index', async () => {
    const rig = openOauth();
    const seeded = seedCurrent(rig);
    const other = refreshIndexKey(sha256('c'.repeat(64)));
    rig.data.set(other, JSON.stringify({ key: refreshKey('other') }));

    const settled = await postToken(rig, refreshFields(R_OLD));
    const next = expectSuccessPair(settled, R_OLD);

    expect(rig.data.has(refreshIndexKey(seeded.digest))).toBe(false);
    expect(stored(rig, refreshIndexKey(sha256(next)))).toEqual({ key: refreshKey(USER) });
    expect(rig.data.get(other)).toBe(JSON.stringify({ key: refreshKey('other') }));
    expect(deletes(rig)).not.toContain(other);
  });

  it('authorization-code login removes the replaced old index', async () => {
    const rig = openOauth();
    const seeded = seedCurrent(rig);
    seedCode(rig, CODE, activeCode());

    const settled = await postToken(rig, codeFields());
    const next = expectSuccessPair(settled, R_OLD);

    expect(stored(rig, refreshKey(USER))).toMatchObject({ hash: sha256(next), sub: ALICE.sub });
    expect(rig.data.has(refreshIndexKey(seeded.digest))).toBe(false);
    expect(stored(rig, refreshIndexKey(sha256(next)))).toEqual({ key: refreshKey(USER) });
    expect(gets(rig)).toContain(seeded.key);
  });

  it('no old index removal when the per-user hash is absent', async () => {
    const rig = openOauth();
    seedCode(rig, CODE, activeCode());

    const settled = await postToken(rig, codeFields());

    expect(settled.result?.statusCode).toBe(200);
    expect(gets(rig)).toContain(refreshKey(USER));
    expect(deletes(rig).filter((key) => key.startsWith('conquarrow/oauth/refresh-index/'))).toEqual([]);
  });

  it('no old index removal when the old digest equals the new digest', async () => {
    const rig = openOauth({ randomBytes: sameTokenBytes(R_OLD) });
    seedCurrent(rig);
    seedCode(rig, CODE, activeCode());

    const settled = await postToken(rig, codeFields());

    expect(settled.result?.statusCode).toBe(200);
    expect(deletes(rig)).not.toContain(refreshIndexKey(sha256(R_OLD)));
    expect(stored(rig, refreshIndexKey(sha256(R_OLD)))).toEqual({ key: refreshKey(USER) });
  });
});

describe('CIMD SSRF completeness', () => {
  it.each([
    '0.1.2.3',
    '100.64.0.1',
    '100.100.100.200',
    '192.0.0.1',
    '198.18.0.1',
    '224.0.0.1',
    '255.255.255.255',
    '64:ff9b::7f00:1',
    '0:0:0:0:0:ffff:7f00:1',
    '::127.0.0.1',
    '2002::1',
    'fe80::1',
    'fc00::1',
    'ff00::1',
  ])('refused metadata address %s makes no HTTP request and authorize maps rejection to invalid_client', async (address) => {
    await refusedLeaf(address);
    const rig = openOauth();
    rig.metadata.probe.on('fetch').always().reject(new CimdFetchRejected());
    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/authorize',
      query: {
        response_type: 'code',
        client_id: clientIdFor('metadata.example'),
        redirect_uri: 'http://127.0.0.1:9/callback',
        code_challenge: 'x'.repeat(43),
        code_challenge_method: 'S256',
        resource: MCP_AUDIENCE,
      },
    });
    expectStatus(settled, 400, 'invalid_client');
  });
});

describe('Production wiring and Stryker', () => {
  it('production DNS resolver returns addresses from lookup all=true', async () => {
    const { createRig } = await import('@hochgi/test-kit');
    const { createProbedMock } = await import('@hochgi/test-kit-mock');
    const { createProductionResolveCimdHost } = await import('../src/mcp-lambda');
    const rig = createRig();
    try {
      const lookup = rig.attach(
        createProbedMock<{
          lookup(hostname: string, options: { readonly all: true }): Promise<readonly { readonly address: string }[]>;
        }>({ harness: rig, methods: ['lookup'] }),
      );
      lookup.probe.on('lookup').always().answer([{ address: '8.8.8.8' }, { address: '1.1.1.1' }]);

      const resolve = createProductionResolveCimdHost((hostname, options) =>
        lookup.adapter.lookup(hostname, options),
      );
      const addresses = await resolve('metadata.example');

      expect(lookup.probe.on('lookup').calls.map((call) => call.args)).toEqual([
        ['metadata.example', { all: true }],
      ]);
      expect(addresses).toEqual(['8.8.8.8', '1.1.1.1']);
      expect(addresses.every((item) => typeof item === 'string')).toBe(true);
    } finally {
      await rig.close();
    }
  });

  it('production fetch wrapper sends method GET, redirect manual, and the signal', async () => {
    const { createRig } = await import('@hochgi/test-kit');
    const { createProbedMock } = await import('@hochgi/test-kit-mock');
    const { createProductionCimdFetchImpl } = await import('../src/mcp-lambda');
    const rig = createRig();
    try {
      const http = rig.attach(
        createProbedMock<{
          fetch(
            url: string,
            init: { method: 'GET'; redirect: 'manual'; signal: { aborted: boolean } },
          ): Promise<ReturnType<typeof httpResponse>>;
        }>({ harness: rig, methods: ['fetch'] }),
      );
      http.probe.on('fetch').always().answer(httpResponse(200, textBody('')));
      const signal = { aborted: false, addEventListener: () => undefined, removeEventListener: () => undefined };

      const fetchImpl = createProductionCimdFetchImpl((url, init) => http.adapter.fetch(url, init));
      await fetchImpl('https://metadata.example/client.json', { method: 'GET', redirect: 'manual', signal });

      expect(http.probe.on('fetch').calls.map((call) => call.args[0])).toEqual([
        'https://metadata.example/client.json',
      ]);
      expect(http.probe.on('fetch').calls[0]?.args[1]).toMatchObject({
        method: 'GET',
        redirect: 'manual',
        signal,
      });
    } finally {
      await rig.close();
    }
  });

  it('metadata fetch uses the CIMD leaf', async () => {
    const { createCimdMetadataFetch } = await import('../src/mcp-lambda');
    const seen: string[] = [];
    const metadata = createCimdMetadataFetch({
      fetch: (url) => {
        seen.push(url);
        return Promise.resolve('body');
      },
    });

    await expect(metadata.fetch(PUBLIC_CIMD)).resolves.toBe('body');
    expect(seen).toEqual([PUBLIC_CIMD]);
  });

  it('valid stored code with a wrong-type field is rejected and not redeemed', async () => {
    const rig = openOauth();
    const raw = activeCode(CLOCK + CODE_TTL_MS, { sub: 3 });
    seedCode(rig, CODE, raw);

    const settled = await postToken(rig, codeFields());

    expectInvalidGrant(settled);
    expect(rig.data.get(codeKey(CODE))).toBe(raw);
    expect(puts(rig)).toEqual([]);
  });
});

const bodyFor = (request: string, outcome: string): string | Readonly<Record<string, unknown>> => {
  if (request === 'malformed') return '{';
  if (request === 'unsupported') return { grant_type: 'password' };
  if (request === 'wrong resource') return refreshFields(R_OLD, { resource: 'https://evil.example' }, []);
  if (request === 'authorization_code' && outcome === 'authorization code redeem') return codeFields();
  if (request === 'authorization_code') return codeFields();
  if (outcome === 'invalid_grant') return refreshFields('no-such-token');
  return refreshFields(R_OLD);
};

const plantRefresh = (rig: ReturnType<typeof openOauth>, kind: string, presented: string): void => {
  const digest = sha256(presented);
  if (kind === 'bad-key') {
    rig.data.set(refreshIndexKey(digest), JSON.stringify({ key: 'conquarrow/oauth/tickets/x' }));
    return;
  }
  if (kind === 'corrupt') {
    rig.data.set(refreshIndexKey(digest), 'not-json');
    return;
  }
  if (kind === 'revoked') {
    rig.data.set(refreshKey(USER), JSON.stringify({ hash: sha256('b'.repeat(64)), exp: CLOCK + REFRESH_TTL_MS, sub: ALICE.sub }));
    rig.data.set(refreshIndexKey(digest), JSON.stringify({ key: refreshKey(USER) }));
    return;
  }
  const exp = kind === 'expired' ? CLOCK : CLOCK + REFRESH_TTL_MS;
  const hash = kind === 'mismatch' ? sha256('f'.repeat(64)) : digest;
  rig.data.set(refreshKey(USER), JSON.stringify({ hash, exp, sub: ALICE.sub }));
  rig.data.set(refreshIndexKey(digest), JSON.stringify({ key: refreshKey(USER) }));
};

const indexes = (rig: ReturnType<typeof openOauth>): readonly string[] =>
  [...rig.data.keys()].filter((key) => key.startsWith('conquarrow/oauth/refresh-index/')).sort();

const refreshTokenOf = (settled: DoorSettled): string | undefined => {
  const body = jsonOf(settled.result ?? { statusCode: 0, headers: {}, body: '' }) as { refresh_token?: string };
  return body.refresh_token;
};

const redeem = async (rig: ReturnType<typeof openOauth>) => {
  seedCode(rig, CODE, activeCode());
  return postToken(rig, codeFields());
};
