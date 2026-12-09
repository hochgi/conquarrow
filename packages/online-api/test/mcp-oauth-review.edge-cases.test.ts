/**
 * docs/spec/mcp-oauth-review/mcp-oauth-review.edge-cases.feature — one
 * component test per scenario, outline rows expanded.
 *
 * @see docs/spec/mcp-oauth-review/mcp-oauth-review.md
 */

import { env } from 'node:process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CimdFetchRejected } from '../src/cimd-fetch';
import {
  CODE,
  MCP_AUDIENCE,
  OTHER_USER,
  PUBLIC_CIMD,
  USER,
  activeCode,
  callDoor,
  callLeaf,
  closeOauth,
  codeFields,
  deletes,
  fetchInits,
  gets,
  httpResponse,
  openCimdRig,
  programHttp,
  programResolve,
  puts,
  refreshFields,
  refreshIndexKey,
  refreshKey,
  seedCode,
  seedRefresh,
  sha256,
  stored,
  textBody,
} from './mcp-oauth.support';
import {
  R_OLD,
  clientIdFor,
  expectInvalidGrant,
  expectNoStore,
  expectOauth,
  expectStatus,
  postToken,
  read,
  rejectClaim,
  sameTokenBytes,
  seedCurrent,
} from './mcp-oauth-review.support';
import { openOauth } from './mcp-oauth.support';

afterEach(closeOauth);

describe('Refresh request shape and error taxonomy', () => {
  it.each([
    ['refresh_token absent', { grant_type: 'refresh_token' }, 'invalid_request'],
    ['refresh_token not string', { grant_type: 'refresh_token', refresh_token: 3 }, 'invalid_request'],
    ['refresh_token empty string', { grant_type: 'refresh_token', refresh_token: '' }, 'invalid_request'],
    ['grant_type unsupported', { grant_type: 'password', refresh_token: R_OLD }, 'unsupported_grant'],
    ['grant_type absent', { refresh_token: R_OLD }, 'unsupported_grant'],
    ['resource wrong', refreshFields(R_OLD, { resource: 'https://evil.example' }, []), 'invalid_target'],
    ['resource null', refreshFields(R_OLD, { resource: null }, []), 'invalid_target'],
    ['body malformed', '{', 'invalid_request'],
  ] as const)('refresh request errors remain separate (%s)', async (_name, body, error) => {
    const rig = openOauth();
    seedRefresh(rig, R_OLD);

    const settled = await postToken(rig, body);

    expectOauth(settled, 400, error);
    expect(gets(rig)).toEqual([]);
  });

  it('resource matching proceeds and carries no-store', async () => {
    const rig = openOauth();
    seedCurrent(rig);

    const settled = await postToken(rig, refreshFields(R_OLD, { resource: MCP_AUDIENCE }, []));

    expect(settled.result?.statusCode).toBe(200);
    expectNoStore(settled.result);
    expect(gets(rig)[0]).toBe(refreshIndexKey(sha256(R_OLD)));
  });

  it('resource omitted proceeds and carries no-store', async () => {
    const rig = openOauth();
    seedCurrent(rig);

    const settled = await postToken(rig, refreshFields(R_OLD));

    expect(settled.result?.statusCode).toBe(200);
    expectNoStore(settled.result);
    expect(gets(rig)[0]).toBe(refreshIndexKey(sha256(R_OLD)));
  });

  it.each([
    'not-json',
    '[]',
    'null',
    '{}',
    '{"hash":"x","exp":"soon"}',
    '{"hash":"x","exp":1}',
    '{"hash":3,"exp":1,"sub":"u"}',
    '{"hash":"wrong","exp":1,"sub":"u"}',
    '{"hash":"x","exp":-1,"sub":"u"}',
    '{"hash":"x","exp":1,"sub":3}',
  ])('invalid refresh stored object is invalid_grant not 500 (%s)', async (body) => {
    const rig = openOauth();
    const digest = sha256(R_OLD);
    rig.data.set(refreshIndexKey(digest), JSON.stringify({ key: refreshKey(USER) }));
    rig.data.set(refreshKey(USER), body);

    const settled = await postToken(rig, refreshFields(R_OLD, {}, []));

    expectInvalidGrant(settled);
    expect(settled.result?.statusCode).not.toBe(500);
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
  ])('invalid refresh-index object is invalid_grant not 500 (%s)', async (body) => {
    const rig = openOauth();
    rig.data.set(refreshIndexKey(sha256(R_OLD)), body);
    rig.data.set(refreshKey(OTHER_USER), 'not-json');

    const settled = await postToken(rig, refreshFields(R_OLD, {}, []));

    expectInvalidGrant(settled);
    expect(gets(rig)).toEqual([refreshIndexKey(sha256(R_OLD))]);
    expect(gets(rig)).not.toContain(refreshKey(OTHER_USER));
    rig.storeMock.probe.on('listPrefix').expect.neverCalled();
  });

  it('corrupt unrelated user objects cannot break refresh', async () => {
    const rig = openOauth();
    seedCurrent(rig);
    rig.data.set(refreshKey(OTHER_USER), 'not-json');

    const settled = await postToken(rig, refreshFields(R_OLD));

    expect(settled.result?.statusCode).toBe(200);
    expectNoStore(settled.result);
    expect(gets(rig)).not.toContain(refreshKey(OTHER_USER));
  });
});

describe('Concurrency, races, and crash safety', () => {
  it('concurrent refresh attempts cannot both win', async () => {
    const rig = openOauth();
    const seeded = seedCurrent(rig);
    const body = refreshFields(R_OLD);

    const [left, right] = await Promise.all([postToken(rig, body), postToken(rig, body)]);
    const statuses = [left.result?.statusCode, right.result?.statusCode].sort();

    expect(statuses).toEqual([200, 400]);
    expect(puts(rig).filter((put) => put.key === seeded.key).every((put) => put.ifMatch === seeded.userRaw)).toBe(
      true,
    );
    const loser = left.result?.statusCode === 400 ? left : right;
    expectInvalidGrant(loser);
    expect(puts(rig).filter((put) => put.key.startsWith('conquarrow/oauth/refresh-index/'))).toHaveLength(1);
    expect(deletes(rig).filter((key) => key === refreshIndexKey(seeded.digest))).toHaveLength(1);
  });

  it('concurrent refresh and new login conflict on one ifMatch winner', async () => {
    const rig = openOauth();
    const seeded = seedCurrent(rig);
    seedCode(rig, CODE, activeCode());

    const [refreshed, redeemed] = await Promise.all([
      postToken(rig, refreshFields(R_OLD)),
      postToken(rig, codeFields()),
    ]);
    const wins = [refreshed, redeemed].filter((item) => item.result?.statusCode === 200);
    const losses = [refreshed, redeemed].filter((item) => item.result?.statusCode !== 200);

    expect(wins).toHaveLength(1);
    expect(losses).toHaveLength(1);
    expect(losses[0]?.result?.statusCode).not.toBe(200);
    expect(puts(rig).filter((put) => put.key === seeded.key).some((put) => put.ifMatch === seeded.userRaw)).toBe(true);
    const hashes = indexes(rig).map((key) => stored(rig, key));
    expect(hashes.filter((body) => JSON.stringify(body).includes(seeded.key))).toHaveLength(1);
  });

  it('injected claim failure is invalid_grant and a later retry is not locked out', async () => {
    const rig = openOauth();
    const seeded = seedCurrent(rig);
    rejectClaim(rig, seeded.key);

    const settled = await postToken(rig, refreshFields(R_OLD));

    expectInvalidGrant(settled);
    expect(deletes(rig)).toEqual([]);
    expect(puts(rig).some((put) => put.key.startsWith('conquarrow/oauth/refresh-index/'))).toBe(false);
    expect(rig.data.get(seeded.key)).toBe(seeded.userRaw);
    const retry = await postToken(rig, refreshFields(R_OLD));
    expect(retry.result?.statusCode).toBe(200);
  });

  it('injected new-index failure does not delete the old index and login still works', async () => {
    const rig = openOauth();
    const seeded = seedCurrent(rig);
    let armed = true;
    rig.storeMock.probe
      .on('put')
      .filter(
        (call) => armed && call.args[0].startsWith('conquarrow/oauth/refresh-index/'),
        'new index while armed',
      )
      .once()
      .reject(new Error('injected new index'));

    const settled = await postToken(rig, refreshFields(R_OLD));
    armed = false;

    expect(settled.result?.statusCode).not.toBe(200);
    expect(rig.data.has(refreshIndexKey(seeded.digest))).toBe(true);
    expect(deletes(rig)).not.toContain(refreshIndexKey(seeded.digest));
    seedCode(rig, CODE, activeCode());
    const recovered = await postToken(rig, codeFields());
    expect(recovered.result?.statusCode).toBe(200);
  });

  it('injected old-index delete failure keeps the new index and does not double-mint', async () => {
    const rig = openOauth();
    const seeded = seedCurrent(rig);
    rig.storeMock.probe.on('delete').once().reject(new Error('injected delete'));

    const settled = await postToken(rig, refreshFields(R_OLD));

    expect(settled.result).toBeUndefined();
    expect(settled.thrown).toBeInstanceOf(Error);
    expect((settled.thrown as Error).message).toBe('injected delete');
    const oldIndex = refreshIndexKey(seeded.digest);
    expect(rig.data.has(oldIndex)).toBe(true);
    const written = puts(rig).filter((put) => put.key.startsWith('conquarrow/oauth/refresh-index/'));
    const newIndex = written.map((put) => put.key).find((key) => key !== oldIndex);
    expect(newIndex).toBeDefined();
    if (newIndex === undefined) throw new Error('new refresh-index was not written');
    expect(rig.data.has(newIndex)).toBe(true);
    const perUser = stored(rig, seeded.key) as { hash?: string };
    expect(perUser.hash).not.toBe(seeded.digest);
    expect(perUser.hash).toBe(newIndex.replace('conquarrow/oauth/refresh-index/', ''));
    const replay = await postToken(rig, refreshFields(R_OLD));
    expect(replay.result?.statusCode).not.toBe(200);
  });

  it('old digest equal to new digest does not delete the index after writing it', async () => {
    const rig = openOauth({ randomBytes: sameTokenBytes(R_OLD) });
    const seeded = seedCurrent(rig);

    const settled = await postToken(rig, refreshFields(R_OLD));

    expect(settled.result?.statusCode).toBe(200);
    expectNoStore(settled.result);
    expect(deletes(rig)).not.toContain(refreshIndexKey(seeded.digest));
    expect(stored(rig, refreshIndexKey(seeded.digest))).toEqual({ key: refreshKey(USER) });
    const writeAt = puts(rig).findIndex((put) => put.key === refreshIndexKey(seeded.digest));
    const deleteAt = deletes(rig).indexOf(refreshIndexKey(seeded.digest));
    expect(writeAt).toBeGreaterThanOrEqual(0);
    expect(deleteAt).toBe(-1);
  });
});

describe('SSRF address hardening', () => {
  it.each([
    'localhost',
    'foo.local',
    '0.0.0.0',
    '127.0.0.1',
    '10.0.0.1',
    '100.64.0.1',
    '192.168.1.1',
    '192.0.0.1',
    '169.254.1.1',
    '172.16.0.1',
    '198.18.0.1',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    'fe80::1',
    'fc00::1',
    'ff00::1',
    '[::1]',
  ])('lexical refused host %s does not fetch CIMD', async (host) => {
    const rig = openOauth();

    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/authorize',
      query: {
        response_type: 'code',
        client_id: clientIdFor(host),
        redirect_uri: 'http://127.0.0.1:9/callback',
        code_challenge: 'challenge',
        code_challenge_method: 'S256',
        resource: MCP_AUDIENCE,
      },
    });

    expectStatus(settled, 400, 'invalid_client');
    rig.metadata.probe.on('fetch').expect.neverCalled();
  });

  it.each([
    '0.1.2.3',
    '100.64.0.1',
    '100.127.255.255',
    '100.64.0.0',
    '127.0.0.1',
    '10.0.0.1',
    '172.31.255.255',
    '192.0.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '224.0.0.1',
    '239.255.255.255',
    '240.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    '0:0:0:0:0:ffff:7f00:1',
    '::127.0.0.1',
    '64:ff9b::7f00:1',
    '2002::1',
    'fe80::1',
    'fc00::1',
    'ff00::1',
    'not-an-ip',
  ])('resolved address %s is not fetched', async (address) => {
    const edge = openCimdRig();
    programResolve(edge, [address]);
    programHttp(edge, httpResponse(200, textBody('no')));

    const settled = await callLeaf(edge.leaf, PUBLIC_CIMD);

    expect(settled.error).toBeInstanceOf(CimdFetchRejected);
    edge.http.probe.on('fetch').expect.neverCalled();
  });

  it('public addresses still fetch', async () => {
    const edge = openCimdRig();
    programResolve(edge, ['8.8.8.8', '2606:4700:4700::1111']);
    programHttp(edge, httpResponse(200, textBody('ok')));

    const settled = await callLeaf(edge.leaf, PUBLIC_CIMD);

    expect(settled.body).toBe('ok');
    expect(edge.http.probe.on('fetch').calls).toHaveLength(1);
    expect(fetchInits(edge)[0]?.redirect).toBe('manual');
  });
});

describe('Production leaves and deployment', () => {
  it('production wiring has no invalid Stryker suppression', () => {
    const source = read('packages/online-api/src/mcp-lambda.ts');
    expect(source).not.toContain('Stryker disable');
  });

  it('four loadCode conditional disables are removed', () => {
    const source = read('packages/online-api/src/mcp-door.ts');
    for (const field of ['challenge', 'redirect', 'clientId', 'exp']) {
      expect(source, field).not.toContain(
        `Stryker disable next-line ConditionalExpression -- invariant 15: a non-string ${field}`,
      );
    }
    expect(source).not.toContain(
      'Stryker disable next-line ConditionalExpression -- invariant 14: a non-number code exp',
    );
  });

  it('alt secret empty: CloudFormation MinLength 1 refuses a blank McpJwtSecret', () => {
    const source = read('infra/template.yaml');
    const param = source.slice(source.indexOf('  McpJwtSecret:'), source.indexOf('  McpGoogleClientId:'));
    expect(param).toContain('MinLength: 1');
    expect(param).toMatch(/ConstraintDescription:\s*\S/);
    expect(param).toContain('NoEcho: true');
    expect(param).not.toMatch(/Default:\s*''/);
    expect(param).not.toMatch(/Default:\s*""/);
  });

  it('alt secret non-empty: runtime still rejects whitespace and accepts a real secret', async () => {
    const saved = env['MCP_JWT_SECRET'];
    const event = {
      requestContext: { http: { method: 'GET' } },
      rawPath: '/.well-known/oauth-protected-resource/conquarrow',
    };
    env['MCP_JWT_SECRET'] = '   ';
    vi.resetModules();
    try {
      const blank = await import('../src/mcp-lambda');
      await expect(blank.handler(event)).rejects.toThrow('MCP_JWT_SECRET is required');
      env['MCP_JWT_SECRET'] = 'present-secret';
      vi.resetModules();
      const ready = await import('../src/mcp-lambda');
      const result = await ready.handler(event);
      expect(result.statusCode).toBe(200);
      expect(result.body).not.toContain('present-secret');
    } finally {
      if (saved === undefined) delete env['MCP_JWT_SECRET'];
      else env['MCP_JWT_SECRET'] = saved;
    }
  });

  it('OAuth S3 lifecycle expires tickets, codes, and refresh-index only', () => {
    const source = read('infra/template.yaml');
    const bucket = source.slice(source.indexOf('  MatchBucket:'), source.indexOf('  HttpApi:'));
    expect(expirationDays(bucket, 'conquarrow/oauth/tickets/')).toBe(1);
    expect(expirationDays(bucket, 'conquarrow/oauth/codes/')).toBe(1);
    expect(expirationDays(bucket, 'conquarrow/oauth/refresh-index/')).toBe(31);
    expect(bucket).not.toContain('mcp-refresh.json');
  });

  it('docs say awaiting review until Gilad accepts', () => {
    for (const path of [
      'docs/design/packets/P116-mcp-oauth-review-followups.md',
      'docs/design/02-work-packets.md',
      'docs/spec/mcp-oauth-review/mcp-oauth-review.md',
    ]) {
      expect(read(path), path).toMatch(/awaiting review/);
    }
  });
});

const indexes = (rig: ReturnType<typeof openOauth>): readonly string[] =>
  [...rig.data.keys()].filter((key) => key.startsWith('conquarrow/oauth/refresh-index/')).sort();

const expirationDays = (block: string, prefix: string): number | undefined => {
  const at = block.indexOf(prefix);
  if (at < 0) return undefined;
  const match = /ExpirationInDays:\s*(\d+)/.exec(block.slice(at));
  return match?.[1] === undefined ? undefined : Number(match[1]);
};
