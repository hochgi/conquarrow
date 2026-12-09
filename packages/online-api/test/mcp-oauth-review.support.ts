/**
 * Shared assertions for P116. The door keeps the rule. Leaves stay the P115
 * probes. DNS rebinding is the documented residual — these helpers do not pin
 * a connect-time lookup.
 *
 * @see docs/spec/mcp-oauth-review/SCENARIOS.md
 */

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';
import { PreconditionFailed } from '../src/api-types';
import { CimdFetchRejected } from '../src/cimd-fetch';
import type { McpHttpResult } from '../src/mcp-http';
import {
  ALICE,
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
  callLeaf,
  codeFields,
  deletes,
  gets,
  headerOf,
  httpResponse,
  jsonOf,
  oauthError,
  createCimdRig,
  openOauth,
  programHttp,
  programResolve,
  puts,
  refreshIndexKey,
  refreshKey,
  seedCode,
  seedRefresh,
  sha256,
  stored,
  textBody,
  type DoorSettled,
  type OauthRig,
} from './mcp-oauth.support';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

export const read = (path: string): string => readFileSync(resolve(root, path), 'utf8');

export const R_OLD = 'e'.repeat(64);

export const postToken = (
  rig: OauthRig,
  body: string | Readonly<Record<string, unknown>>,
): Promise<DoorSettled> =>
  callDoor(rig, {
    method: 'POST',
    path: '/token',
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

export const expectNoStore = (result: McpHttpResult | undefined): void => {
  expect(result, 'token response missing').toBeDefined();
  if (result === undefined) return;
  expect(headerOf(result, 'cache-control')).toBe('no-store');
  expect(headerOf(result, 'pragma')).toBe('no-cache');
};

export const expectStatus = (settled: DoorSettled, status: number, error: string): void => {
  expect(settled.thrown, 'door threw instead of an OAuth response').toBeUndefined();
  expect(settled.result?.statusCode).toBe(status);
  expect(oauthError(settled.result)).toBe(error);
  expect(jsonOf(settled.result ?? blank())).toEqual({ error });
};

export const expectOauth = (settled: DoorSettled, status: number, error: string): void => {
  expectStatus(settled, status, error);
  expectNoStore(settled.result);
};

export const expectInvalidGrant = (settled: DoorSettled): void => {
  expectOauth(settled, 400, 'invalid_grant');
  if (settled.result !== undefined) {
    expect(headerOf(settled.result, 'www-authenticate')).toBeUndefined();
  }
};

export const blank = (): McpHttpResult => ({ statusCode: 0, headers: {}, body: '' });

export const userRawOf = (rig: OauthRig, key: string = refreshKey(USER)): string => {
  const raw = rig.data.get(key);
  expect(raw, key).toBeDefined();
  return raw ?? '';
};

export const refreshBody = (
  settled: DoorSettled,
): { access_token?: string; refresh_token?: string; token_type?: string; expires_in?: number } =>
  jsonOf(settled.result ?? blank()) as {
    access_token?: string;
    refresh_token?: string;
    token_type?: string;
    expires_in?: number;
  };

export const hexToBytes = (hex: string): Uint8Array => {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
};

/** Forces the next refresh token to be `token`, so its digest equals sha256(token). */
export const sameTokenBytes =
  (token: string): ((size: number) => Uint8Array) =>
  (size: number): Uint8Array => {
    const bytes = hexToBytes(token);
    const out = new Uint8Array(size);
    out.set(bytes.subarray(0, Math.min(size, bytes.length)));
    return out;
  };

export const clientIdFor = (host: string): string => {
  if (host.startsWith('[')) return `https://${host}/client.json`;
  if (host.includes(':')) return `https://[${host}]/client.json`;
  return `https://${host}/client.json`;
};

export const rejectClaim = (rig: OauthRig, key: string): void => {
  rig.storeMock.probe
    .on('put')
    .filter((call) => call.args[0] === key, `claim ${key}`)
    .once()
    .reject(new PreconditionFailed());
};

export const seedCurrent = (
  rig: OauthRig,
  token: string = R_OLD,
): { readonly digest: string; readonly key: string; readonly userRaw: string } => {
  const seeded = seedRefresh(rig, token);
  return { ...seeded, userRaw: userRawOf(rig, seeded.key) };
};

export const redeemCode = async (rig: OauthRig): Promise<DoorSettled> => {
  seedCode(rig, CODE, activeCode());
  return postToken(rig, codeFields());
};

/** Visible rotation: one current hash, old index gone, new index points at K1. */
export const expectRotated = (rig: OauthRig, previous: string, next: string): void => {
  const nextDigest = sha256(next);
  expect(next).not.toBe(previous);
  expect(stored(rig, refreshKey(USER))).toEqual({
    hash: nextDigest,
    exp: CLOCK + REFRESH_TTL_MS,
    sub: ALICE.sub,
  });
  expect(rig.data.has(refreshIndexKey(sha256(previous)))).toBe(false);
  expect(stored(rig, refreshIndexKey(nextDigest))).toEqual({ key: refreshKey(USER) });
  expect(indexKeysPointingAt(rig, refreshKey(USER))).toEqual([refreshIndexKey(nextDigest)]);
};

export const indexKeysPointingAt = (rig: OauthRig, key: string): readonly string[] =>
  [...rig.data.keys()]
    .filter((storedKey) => storedKey.startsWith('conquarrow/oauth/refresh-index/'))
    .filter((storedKey) => {
      const body = rig.data.get(storedKey);
      return body !== undefined && body.includes(key);
    })
    .sort();

export const expectClaimOrder = (rig: OauthRig, userRaw: string, oldDigest: string, next: string): void => {
  const nextDigest = sha256(next);
  expect(opsOf(rig)).toEqual(['S3.get', 'S3.get', 'S3.put', 'S3.put', 'S3.delete']);
  expect(gets(rig)).toEqual([refreshIndexKey(oldDigest), refreshKey(USER)]);
  expect(puts(rig).map((put) => put.key)).toEqual([refreshKey(USER), refreshIndexKey(nextDigest)]);
  expect(puts(rig)[0]?.ifMatch).toBe(userRaw);
  expect(JSON.parse(puts(rig)[0]?.body ?? 'null')).toEqual({
    hash: nextDigest,
    exp: CLOCK + REFRESH_TTL_MS,
    sub: ALICE.sub,
  });
  expect(deletes(rig)).toEqual([refreshIndexKey(oldDigest)]);
  rig.storeMock.probe.on('listPrefix').expect.neverCalled();
};

const opsOf = (rig: OauthRig): readonly string[] => rig.trace.map((line) => line.split(' ')[0] ?? line);

export const expectSuccessPair = (settled: DoorSettled, previous: string): string => {
  expect(settled.thrown).toBeUndefined();
  expect(settled.result?.statusCode).toBe(200);
  expectNoStore(settled.result);
  const body = refreshBody(settled);
  expect(typeof body.access_token).toBe('string');
  expect(typeof body.refresh_token).toBe('string');
  expect(body.token_type).toBe('Bearer');
  expect(body.expires_in).toBe(EXPIRES_IN);
  expect(body.refresh_token).not.toBe(previous);
  return body.refresh_token ?? '';
};

export const refusedLeaf = async (address: string): Promise<void> => {
  const edge = createCimdRig();
  try {
    programResolve(edge, [address]);
    programHttp(edge, httpResponse(200, textBody('should-not-fetch')));
    const settled = await callLeaf(edge.leaf, PUBLIC_CIMD);
    expect(settled.error, address).toBeInstanceOf(CimdFetchRejected);
    edge.http.probe.on('fetch').expect.neverCalled();
  } finally {
    await edge.close();
  }
};

export const authorizeRefusal = async (host: string): Promise<DoorSettled> => {
  const rig = openOauth();
  return callDoor(rig, {
    method: 'GET',
    path: '/authorize',
    query: {
      response_type: 'code',
      client_id: clientIdFor(host),
      redirect_uri: 'http://127.0.0.1:9/callback',
      code_challenge: 'x',
      code_challenge_method: 'S256',
      resource: MCP_AUDIENCE,
    },
  });
};

export { CODE_TTL_MS, PreconditionFailed, openOauth };
export type { DoorSettled };
