/**
 * docs/spec/mcp-oauth-review/SCENARIOS.md — one test-kit test per diagram path,
 * including every alt and opt. Component is handleMcpHttp or createCimdFetch.
 * Probe ObjectStore, CimdFetch's fetchImpl / resolveHost. DNS rebinding is the
 * documented residual: Http is not asserted to receive pinned addresses.
 *
 * D1×11 D2×5 D3×4 D4×8. Diagrams 5 and 6 are the production and infra files.
 *
 * @see docs/spec/mcp-oauth-review/SCENARIOS.md
 */

import { afterEach, describe, expect, it } from 'vitest';
import { CimdFetchRejected } from '../src/cimd-fetch';
import { ALICE } from './support';
import {
  CLOCK,
  CODE,
  MCP_AUDIENCE,
  PUBLIC_CIMD,
  REFRESH_TTL_MS,
  USER,
  activeCode,
  callLeaf,
  closeOauth,
  codeFields,
  codeKey,
  deletes,
  fetchInits,
  gets,
  httpResponse,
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
  expectClaimOrder,
  expectInvalidGrant,
  expectNoStore,
  expectOauth,
  expectSuccessPair,
  postToken,
  rejectClaim,
  sameTokenBytes,
  seedCurrent,
} from './mcp-oauth-review.support';
import { openCimdRig, openOauth } from './mcp-oauth.support';

afterEach(closeOauth);

describe('SCENARIOS.md 1 — /token refresh_token', () => {
  it('alt body malformed: 400 invalid_request, no-store, no-cache, no store', async () => {
    const rig = openOauth();

    const settled = await postToken(rig, '{');

    expectOauth(settled, 400, 'invalid_request');
    rig.storeMock.probe.on('get').expect.neverCalled();
  });

  it('alt refresh_token absent or wrong type: 400 invalid_request, no store', async () => {
    const rig = openOauth();

    const settled = await postToken(rig, { grant_type: 'refresh_token', refresh_token: 3 });

    expectOauth(settled, 400, 'invalid_request');
    rig.storeMock.probe.on('get').expect.neverCalled();
    rig.storeMock.probe.on('listPrefix').expect.neverCalled();
  });

  it('alt resource present wrong: 400 invalid_target, no reads or writes, no-store', async () => {
    const rig = openOauth();
    seedRefresh(rig, R_OLD);

    const settled = await postToken(
      rig,
      refreshFields(R_OLD, { resource: 'https://evil.example/other' }, []),
    );

    expectOauth(settled, 400, 'invalid_target');
    expect(gets(rig)).toEqual([]);
    expect(puts(rig)).toEqual([]);
    expect(deletes(rig)).toEqual([]);
  });

  it('alt index missing: one get, 400 invalid_grant, no-store, no WWW-Authenticate', async () => {
    const rig = openOauth();

    const settled = await postToken(rig, refreshFields(R_OLD));

    expectInvalidGrant(settled);
    expect(gets(rig)).toEqual([refreshIndexKey(sha256(R_OLD))]);
    rig.storeMock.probe.on('listPrefix').expect.neverCalled();
  });

  it('alt index malformed or key invalid: 400 invalid_grant, no per-user scan', async () => {
    const rig = openOauth();
    const digest = sha256(R_OLD);
    rig.data.set(refreshIndexKey(digest), 'not-json');
    rig.data.set(refreshKey('cccc'), 'not-json');

    const settled = await postToken(rig, refreshFields(R_OLD));

    expectInvalidGrant(settled);
    expect(gets(rig)).toEqual([refreshIndexKey(digest)]);
    expect(gets(rig)).not.toContain(refreshKey('cccc'));
    rig.storeMock.probe.on('listPrefix').expect.neverCalled();
  });

  it('alt per-user object missing: get index then get K1, 400 invalid_grant', async () => {
    const rig = openOauth();
    const digest = sha256(R_OLD);
    rig.data.set(refreshIndexKey(digest), JSON.stringify({ key: refreshKey(USER) }));

    const settled = await postToken(rig, refreshFields(R_OLD));

    expectInvalidGrant(settled);
    expect(gets(rig)).toEqual([refreshIndexKey(digest), refreshKey(USER)]);
    expect(puts(rig)).toEqual([]);
    expect(deletes(rig)).toEqual([]);
  });

  it('alt per-user object malformed: 400 invalid_grant, not 500', async () => {
    const rig = openOauth();
    const digest = sha256(R_OLD);
    rig.data.set(refreshIndexKey(digest), JSON.stringify({ key: refreshKey(USER) }));
    rig.data.set(refreshKey(USER), 'not-json');

    const settled = await postToken(rig, refreshFields(R_OLD));

    expectInvalidGrant(settled);
    expect(settled.thrown).toBeUndefined();
    expect(gets(rig)).toEqual([refreshIndexKey(digest), refreshKey(USER)]);
    expect(puts(rig)).toEqual([]);
  });

  it('alt hash mismatch: 400 invalid_grant, current hash and current index kept', async () => {
    const rig = openOauth();
    const current = 'f'.repeat(64);
    const digest = sha256(R_OLD);
    const body = JSON.stringify({ hash: sha256(current), exp: CLOCK + REFRESH_TTL_MS, sub: ALICE.sub });
    rig.data.set(refreshKey(USER), body);
    rig.data.set(refreshIndexKey(digest), JSON.stringify({ key: refreshKey(USER) }));

    const settled = await postToken(rig, refreshFields(R_OLD));

    expectInvalidGrant(settled);
    expect(rig.data.get(refreshKey(USER))).toBe(body);
    expect(rig.data.get(refreshIndexKey(digest))).toBe(JSON.stringify({ key: refreshKey(USER) }));
    expect(puts(rig)).toEqual([]);
    expect(deletes(rig)).toEqual([]);
  });

  it('alt expired: 400 invalid_grant, current hash and current index kept', async () => {
    const rig = openOauth();
    const seeded = seedRefresh(rig, R_OLD, CLOCK);

    const settled = await postToken(rig, refreshFields(R_OLD));

    expectInvalidGrant(settled);
    expect(stored(rig, seeded.key)).toEqual({ hash: seeded.digest, exp: CLOCK, sub: ALICE.sub });
    expect(rig.data.has(refreshIndexKey(seeded.digest))).toBe(true);
    expect(puts(rig)).toEqual([]);
    expect(deletes(rig)).toEqual([]);
  });

  it('alt claim PreconditionFailed: put ifMatch userRaw, 400 invalid_grant, no loser index write or delete', async () => {
    const rig = openOauth();
    const seeded = seedCurrent(rig);
    rejectClaim(rig, seeded.key);

    const settled = await postToken(rig, refreshFields(R_OLD, { resource: MCP_AUDIENCE }, []));

    expectInvalidGrant(settled);
    expect(puts(rig).some((put) => put.key === seeded.key && put.ifMatch === seeded.userRaw)).toBe(true);
    expect(puts(rig).some((put) => put.key.startsWith('conquarrow/oauth/refresh-index/'))).toBe(false);
    expect(deletes(rig)).toEqual([]);
    expect(rig.data.get(seeded.key)).toBe(seeded.userRaw);
  });

  it('alt claimant: claim ifMatch, put new index, delete old index, 200 no-store expires_in 900', async () => {
    const rig = openOauth();
    const seeded = seedCurrent(rig);

    const settled = await postToken(rig, refreshFields(R_OLD, { resource: MCP_AUDIENCE }, []));
    const next = expectSuccessPair(settled, R_OLD);

    expectClaimOrder(rig, seeded.userRaw, seeded.digest, next);
  });
});

describe('SCENARIOS.md 2 — /token authorization_code cache headers', () => {
  it('alt invalid_request: 400 invalid_request, no-store, no-cache', async () => {
    const rig = openOauth();

    const settled = await postToken(rig, { grant_type: 'authorization_code' });

    expectOauth(settled, 400, 'invalid_request');
  });

  it('alt invalid_grant: 400 invalid_grant, no-store, no-cache', async () => {
    const rig = openOauth();

    const settled = await postToken(rig, codeFields());

    expectInvalidGrant(settled);
  });

  it('alt invalid_target: 400 invalid_target, no-store, no-cache', async () => {
    const rig = openOauth();
    seedCode(rig, CODE, activeCode());

    const settled = await postToken(rig, codeFields({ resource: 'https://evil.example' }));

    expectOauth(settled, 400, 'invalid_target');
  });

  it('alt unsupported_grant: 400 unsupported_grant, no-store, no-cache', async () => {
    const rig = openOauth();

    const settled = await postToken(rig, { grant_type: 'password' });

    expectOauth(settled, 400, 'unsupported_grant');
  });

  it('alt claimant: claim, write new index, remove old index when safe, 200 no-store', async () => {
    const rig = openOauth();
    const previous = seedCurrent(rig);
    seedCode(rig, CODE, activeCode());

    const settled = await postToken(rig, codeFields());
    const next = expectSuccessPair(settled, R_OLD);

    expect(gets(rig)).toContain(codeKey(CODE));
    expect(gets(rig)).toContain(previous.key);
    expect(puts(rig).some((put) => put.key === codeKey(CODE) && put.ifMatch !== undefined)).toBe(true);
    expect(deletes(rig)).toContain(codeKey(CODE));
    expect(deletes(rig)).toContain(refreshIndexKey(previous.digest));
    expect(stored(rig, refreshIndexKey(sha256(next)))).toEqual({ key: refreshKey(USER) });
    expect(rig.data.has(refreshIndexKey(previous.digest))).toBe(false);
    expectNoStore(settled.result);
    const s3 = rig.trace.filter((line) => line.startsWith('S3.'));
    const claimAt = s3.indexOf(`S3.put ${refreshKey(USER)}`);
    const writeNewAt = s3.indexOf(`S3.put ${refreshIndexKey(sha256(next))}`);
    const removeOldAt = s3.indexOf(`S3.delete ${refreshIndexKey(previous.digest)}`);
    expect(claimAt).toBeGreaterThanOrEqual(0);
    expect(writeNewAt).toBeGreaterThan(claimAt);
    expect(removeOldAt).toBeGreaterThan(writeNewAt);
  });
});

describe('SCENARIOS.md 3 — exchangeCode replaces a per-user refresh token', () => {
  it('alt K1 absent: read per-user, write new record and new index, delete nothing', async () => {
    const rig = openOauth();
    seedCode(rig, CODE, activeCode());

    const settled = await postToken(rig, codeFields());
    const next = expectSuccessPair(settled, '');

    expect(gets(rig)).toContain(refreshKey(USER));
    expect(deletes(rig).some((key) => key.startsWith('conquarrow/oauth/refresh-index/'))).toBe(false);
    expect(stored(rig, refreshIndexKey(sha256(next)))).toEqual({ key: refreshKey(USER) });
    rig.storeMock.probe.on('listPrefix').expect.neverCalled();
  });

  it('alt K1 has old hash and opt oldDigest differs: put new index, delete old index', async () => {
    const rig = openOauth();
    const previous = seedCurrent(rig);
    seedCode(rig, CODE, activeCode());

    const settled = await postToken(rig, codeFields());
    const next = expectSuccessPair(settled, R_OLD);

    const userGet = gets(rig).indexOf(previous.key);
    const userPut = puts(rig).findIndex((put) => put.key === previous.key && put.body.includes(sha256(next)));
    const oldDelete = deletes(rig).indexOf(refreshIndexKey(previous.digest));
    expect(userGet).toBeGreaterThanOrEqual(0);
    expect(userPut).toBeGreaterThanOrEqual(0);
    expect(oldDelete).toBeGreaterThanOrEqual(0);
    expect(stored(rig, refreshKey(USER))).toEqual({
      hash: sha256(next),
      exp: CLOCK + REFRESH_TTL_MS,
      sub: ALICE.sub,
    });
    expect(rig.data.has(refreshIndexKey(previous.digest))).toBe(false);
    expect(stored(rig, refreshIndexKey(sha256(next)))).toEqual({ key: refreshKey(USER) });
    const s3 = rig.trace.filter((line) => line.startsWith('S3.'));
    const claimAt = s3.indexOf(`S3.put ${previous.key}`);
    const writeNewAt = s3.indexOf(`S3.put ${refreshIndexKey(sha256(next))}`);
    const removeOldAt = s3.indexOf(`S3.delete ${refreshIndexKey(previous.digest)}`);
    expect(claimAt).toBeGreaterThanOrEqual(0);
    expect(writeNewAt).toBeGreaterThan(claimAt);
    expect(removeOldAt).toBeGreaterThan(writeNewAt);
  });

  it('opt not taken: oldDigest equals newDigest, so the index is not deleted after the write', async () => {
    const rig = openOauth({ randomBytes: sameTokenBytes(R_OLD) });
    const previous = seedCurrent(rig);
    seedCode(rig, CODE, activeCode());

    const settled = await postToken(rig, codeFields());

    expect(settled.thrown).toBeUndefined();
    expect(settled.result?.statusCode).toBe(200);
    expectNoStore(settled.result);
    const body = JSON.parse(settled.result?.body ?? '{}') as { readonly refresh_token?: unknown };
    expect(body.refresh_token).toBe(R_OLD);
    expect(deletes(rig)).not.toContain(refreshIndexKey(previous.digest));
    expect(stored(rig, refreshIndexKey(previous.digest))).toEqual({ key: refreshKey(USER) });
    expect(puts(rig).some((put) => put.key === refreshIndexKey(previous.digest))).toBe(true);
    const s3 = rig.trace.filter((line) => line.startsWith('S3.'));
    const claimAt = s3.indexOf(`S3.put ${previous.key}`);
    const writeNewAt = s3.indexOf(`S3.put ${refreshIndexKey(previous.digest)}`);
    expect(claimAt).toBeGreaterThanOrEqual(0);
    expect(writeNewAt).toBeGreaterThan(claimAt);
    expect(s3).not.toContain(`S3.delete ${refreshIndexKey(previous.digest)}`);
  });

  it('alt K1 concurrently claimed: conditional write rejects, no extra refresh-index', async () => {
    const rig = openOauth();
    const previous = seedCurrent(rig);
    seedCode(rig, CODE, activeCode());
    rejectClaim(rig, previous.key);

    const settled = await postToken(rig, codeFields());

    expect(settled.result?.statusCode).not.toBe(200);
    expect(puts(rig).some((put) => put.key === previous.key && put.ifMatch === previous.userRaw)).toBe(true);
    expect(puts(rig).some((put) => put.key.startsWith('conquarrow/oauth/refresh-index/') && put.key !== refreshIndexKey(previous.digest))).toBe(
      false,
    );
    expect(rig.data.has(refreshIndexKey(previous.digest))).toBe(true);
    expect(indexCount(rig)).toBe(1);
  });
});

describe('SCENARIOS.md 4 — hardened CIMD and SSRF', () => {
  it('alt invalid non-https or lexical refused host: reject, no resolve, no HTTP', async () => {
    const edge = openCimdRig();

    const settled = await callLeaf(edge.leaf, 'https://127.0.0.1/client.json');

    expect(settled.error).toBeInstanceOf(CimdFetchRejected);
    edge.resolver.probe.on('resolveHost').expect.neverCalled();
    edge.http.probe.on('fetch').expect.neverCalled();
  });

  it('alt resolver rejection: reject, no HTTP', async () => {
    const edge = openCimdRig();
    edge.resolver.probe.on('resolveHost').always().reject(new Error('dns'));

    const settled = await callLeaf(edge.leaf, PUBLIC_CIMD);

    expect(settled.error).toBeInstanceOf(CimdFetchRejected);
    edge.http.probe.on('fetch').expect.neverCalled();
  });

  it('alt returned address refused: no HTTP', async () => {
    const edge = openCimdRig();
    programResolve(edge, ['100.64.0.1']);
    programHttp(edge, httpResponse(200, textBody('no')));

    const settled = await callLeaf(edge.leaf, PUBLIC_CIMD);

    expect(settled.error).toBeInstanceOf(CimdFetchRejected);
    edge.http.probe.on('fetch').expect.neverCalled();
  });

  it('alt all checked addresses allowed: GET redirect=manual with a signal', async () => {
    const edge = openCimdRig();
    programResolve(edge, ['8.8.8.8']);
    programHttp(edge, httpResponse(200, textBody('doc')));

    const settled = await callLeaf(edge.leaf, PUBLIC_CIMD);

    expect(settled.body).toBe('doc');
    expect(edge.http.probe.on('fetch').calls.map((call) => call.args[0])).toEqual([PUBLIC_CIMD]);
    const init = fetchInits(edge)[0];
    expect(init?.method).toBe('GET');
    expect(init?.redirect).toBe('manual');
    expect(init?.signal).toBeDefined();
  });

  it('alt redirect: 3xx rejects and is not followed', async () => {
    const edge = openCimdRig();
    programResolve(edge, ['8.8.8.8']);
    programHttp(edge, httpResponse(302, null, { location: 'https://evil.example/x' }));

    const settled = await callLeaf(edge.leaf, PUBLIC_CIMD);

    expect(settled.error).toBeInstanceOf(CimdFetchRejected);
    expect(edge.http.probe.on('fetch').calls.map((call) => call.args[0])).toEqual([PUBLIC_CIMD]);
  });

  it('alt timeout: hanging fetch rejects', async () => {
    const edge = openCimdRig({ timeoutMs: 20 });
    programResolve(edge, ['8.8.8.8']);
    edge.http.probe.on('fetch').always().answerWith(() => new Promise(() => undefined));

    const settled = await callLeaf(edge.leaf, PUBLIC_CIMD);
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 40);
    });

    expect(settled.error).toBeInstanceOf(CimdFetchRejected);
    expect(fetchInits(edge)[0]?.signal.aborted).toBe(true);
  });

  it('alt body cap: oversized body rejects', async () => {
    const edge = openCimdRig({ maxBytes: 4 });
    programResolve(edge, ['8.8.8.8']);
    programHttp(edge, httpResponse(200, textBody('12345')));

    const settled = await callLeaf(edge.leaf, PUBLIC_CIMD);

    expect(settled.error).toBeInstanceOf(CimdFetchRejected);
  });

  it('alt body within cap: return the text', async () => {
    const edge = openCimdRig({ maxBytes: 4 });
    programResolve(edge, ['8.8.8.8']);
    programHttp(edge, httpResponse(200, textBody('1234')));

    const settled = await callLeaf(edge.leaf, PUBLIC_CIMD);

    expect(settled.body).toBe('1234');
    expect(fetchInits(edge)[0]?.redirect).toBe('manual');
  });
});

const indexCount = (rig: ReturnType<typeof openOauth>): number =>
  [...rig.data.keys()].filter((key) => key.startsWith('conquarrow/oauth/refresh-index/')).length;
