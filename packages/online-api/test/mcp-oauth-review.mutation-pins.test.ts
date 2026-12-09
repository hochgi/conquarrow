/**
 * Pins for P116 mutants the suite left alive. Observable outcomes only.
 * Equivalent catch redundancy is reported, not suppressed here.
 *
 * @see docs/spec/mcp-oauth-review/SCENARIOS.md
 */

import { afterEach, describe, expect, it } from 'vitest';
import { PreconditionFailed } from '../src/api-types';
import type { ObjectPutOptions } from '../src/api-types';
import {
  CODE,
  OTHER_USER,
  USER,
  activeCode,
  callDoor,
  closeOauth,
  codeFields,
  deletes,
  headerOf,
  refreshFields,
  refreshIndexKey,
  refreshKey,
  seedCode,
  sha256,
} from './mcp-oauth.support';
import {
  R_OLD,
  expectInvalidGrant,
  expectStatus,
  postToken,
  sameTokenBytes,
  seedCurrent,
} from './mcp-oauth-review.support';
import { openOauth } from './mcp-oauth.support';

afterEach(closeOauth);

const userPutOptions = (rig: ReturnType<typeof openOauth>): ObjectPutOptions | undefined =>
  rig.storeMock.probe
    .on('put')
    .calls.find((call) => call.args[0] === refreshKey(USER))?.args[2];

describe('token door method', () => {
  it.each(['GET', 'DELETE'] as const)('%s /token is not the token door', async (method) => {
    const rig = openOauth();

    const settled = await callDoor(rig, {
      method,
      path: '/token',
      body: JSON.stringify(refreshFields(R_OLD)),
    });

    expect(settled.thrown).toBeUndefined();
    expect(settled.result?.statusCode).toBe(404);
    expect(headerOf(settled.result ?? { statusCode: 0, headers: {}, body: '' }, 'cache-control')).not.toBe(
      'no-store',
    );
    rig.storeMock.probe.on('get').expect.neverCalled();
  });

  it('POST /token is the token door and POST elsewhere is not', async () => {
    const rig = openOauth();

    const token = await postToken(rig, '{');
    const other = await callDoor(rig, { method: 'POST', path: '/nope', body: '{}' });

    expectStatus(token, 400, 'invalid_request');
    expect(headerOf(token.result ?? { statusCode: 0, headers: {}, body: '' }, 'cache-control')).toBe('no-store');
    expect(other.result?.statusCode).toBe(404);
    expect(headerOf(other.result ?? { statusCode: 0, headers: {}, body: '' }, 'cache-control')).not.toBe(
      'no-store',
    );
  });
});

describe('exchangeCode per-user claim options', () => {
  it('absent per-user refresh is claimed with ifNoneMatch', async () => {
    const rig = openOauth();
    seedCode(rig, CODE, activeCode());

    const settled = await postToken(rig, codeFields());

    expect(settled.result?.statusCode).toBe(200);
    expect(userPutOptions(rig)).toEqual({ ifNoneMatch: '*' });
  });

  it('present per-user refresh is claimed with ifMatch userRaw', async () => {
    const rig = openOauth();
    const seeded = seedCurrent(rig);
    seedCode(rig, CODE, activeCode());

    const settled = await postToken(rig, codeFields());

    expect(settled.result?.statusCode).toBe(200);
    expect(userPutOptions(rig)).toEqual({ ifMatch: seeded.userRaw });
  });

  it.each(['not-json', '[]', 'null'])(
    'malformed existing per-user raw is claimed with ifMatch and does not delete an index (%s)',
    async (raw) => {
      const rig = openOauth();
      const decoy = refreshIndexKey(sha256('d'.repeat(64)));
      rig.data.set(refreshKey(USER), raw);
      rig.data.set(decoy, JSON.stringify({ key: refreshKey(USER) }));
      seedCode(rig, CODE, activeCode());

      const settled = await postToken(rig, codeFields());

      expect(settled.result?.statusCode).toBe(200);
      expect(userPutOptions(rig)).toEqual({ ifMatch: raw });
      expect(deletes(rig)).not.toContain(decoy);
      expect(rig.data.get(decoy)).toBe(JSON.stringify({ key: refreshKey(USER) }));
    },
  );
});

describe('old refresh-index is deleted only when it points at this user', () => {
  it('a matching old index is removed', async () => {
    const rig = openOauth();
    const seeded = seedCurrent(rig);
    seedCode(rig, CODE, activeCode());

    const settled = await postToken(rig, codeFields());

    expect(settled.result?.statusCode).toBe(200);
    expect(deletes(rig)).toContain(refreshIndexKey(seeded.digest));
    expect(rig.data.has(refreshIndexKey(seeded.digest))).toBe(false);
  });

  it('an old index that points at another key is kept', async () => {
    const rig = openOauth();
    const seeded = seedCurrent(rig);
    const foreign = JSON.stringify({ key: refreshKey(OTHER_USER) });
    rig.data.set(refreshIndexKey(seeded.digest), foreign);
    seedCode(rig, CODE, activeCode());

    const settled = await postToken(rig, codeFields());

    expect(settled.result?.statusCode).toBe(200);
    expect(deletes(rig)).not.toContain(refreshIndexKey(seeded.digest));
    expect(rig.data.get(refreshIndexKey(seeded.digest))).toBe(foreign);
  });

  it('an absent old index is not deleted', async () => {
    const rig = openOauth();
    const seeded = seedCurrent(rig);
    rig.data.delete(refreshIndexKey(seeded.digest));
    seedCode(rig, CODE, activeCode());

    const settled = await postToken(rig, codeFields());

    expect(settled.result?.statusCode).toBe(200);
    expect(deletes(rig)).not.toContain(refreshIndexKey(seeded.digest));
  });

  it('a malformed old index is not deleted', async () => {
    const rig = openOauth();
    const seeded = seedCurrent(rig);
    rig.data.set(refreshIndexKey(seeded.digest), 'not-json');
    seedCode(rig, CODE, activeCode());

    const settled = await postToken(rig, codeFields());

    expect(settled.result?.statusCode).toBe(200);
    expect(deletes(rig)).not.toContain(refreshIndexKey(seeded.digest));
    expect(rig.data.get(refreshIndexKey(seeded.digest))).toBe('not-json');
  });

  it('equal old and new digests do not delete the index', async () => {
    const rig = openOauth({ randomBytes: sameTokenBytes(R_OLD) });
    seedCurrent(rig);

    const settled = await postToken(rig, refreshFields(R_OLD));

    expect(settled.result?.statusCode).toBe(200);
    expect(deletes(rig)).not.toContain(refreshIndexKey(sha256(R_OLD)));
    expect(rig.data.get(refreshIndexKey(sha256(R_OLD)))).toBe(JSON.stringify({ key: refreshKey(USER) }));
  });

  it('a non-string stored hash does not delete an index', async () => {
    const rig = openOauth();
    const raw = JSON.stringify({ hash: 3, exp: 1_700_000_000_000 + 86_400_000, sub: 'u' });
    rig.data.set(refreshKey(USER), raw);
    const decoy = refreshIndexKey('d'.repeat(64));
    rig.data.set(decoy, JSON.stringify({ key: refreshKey(USER) }));
    seedCode(rig, CODE, activeCode());

    const settled = await postToken(rig, codeFields());

    expect(settled.result?.statusCode).toBe(200);
    expect(deletes(rig)).not.toContain(decoy);
    expect(rig.data.get(decoy)).toBe(JSON.stringify({ key: refreshKey(USER) }));
  });
});

describe('claim errors stay distinct', () => {
  it('exchangeCode maps per-user PreconditionFailed to invalid_grant', async () => {
    const rig = openOauth();
    seedCode(rig, CODE, activeCode());
    rig.storeMock.probe
      .on('put')
      .filter((call) => call.args[0] === refreshKey(USER), 'user claim')
      .once()
      .reject(new PreconditionFailed());

    const settled = await postToken(rig, codeFields());

    expectInvalidGrant(settled);
    expect(rig.storeMock.probe.on('put').calls.some((call) => call.args[0].startsWith('conquarrow/oauth/refresh-index/'))).toBe(
      false,
    );
  });

  it('exchangeCode does not map a generic per-user put error to invalid_grant', async () => {
    const rig = openOauth();
    seedCode(rig, CODE, activeCode());
    rig.storeMock.probe
      .on('put')
      .filter((call) => call.args[0] === refreshKey(USER), 'user claim')
      .once()
      .reject(new Error('disk'));

    const settled = await postToken(rig, codeFields());

    expect(settled.result).toBeUndefined();
    expect(settled.thrown).toBeInstanceOf(Error);
    expect((settled.thrown as { name?: string }).name).not.toBe('PreconditionFailed');
  });

  it('refresh maps claim PreconditionFailed to invalid_grant and a generic error is thrown', async () => {
    const granted = openOauth();
    const grantedSeed = seedCurrent(granted);
    granted.storeMock.probe
      .on('put')
      .filter((call) => call.args[0] === grantedSeed.key, 'refresh claim')
      .once()
      .reject(new PreconditionFailed());
    expectInvalidGrant(await postToken(granted, refreshFields(R_OLD)));
    await granted.close();

    const rig = openOauth();
    const seeded = seedCurrent(rig);
    rig.storeMock.probe
      .on('put')
      .filter((call) => call.args[0] === seeded.key, 'refresh claim')
      .once()
      .reject(new Error('disk'));

    const settled = await postToken(rig, refreshFields(R_OLD));

    expect(settled.result).toBeUndefined();
    expect(settled.thrown).toBeInstanceOf(Error);
    expect((settled.thrown as { name?: string }).name).not.toBe('PreconditionFailed');
    expect(deletes(rig)).toEqual([]);
  });
});
