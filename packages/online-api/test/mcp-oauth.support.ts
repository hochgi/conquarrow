/**
 * Rig for P115 MCP OAuth. Probes the leaves SCENARIOS.md names: ObjectStore,
 * ClientMetadataFetch, GoogleCodeExchange, GoogleVerifier, and the hardened
 * CimdFetch `fetchImpl` / `resolveHost`. Clock, signer, and randomBytes stay
 * injected. The door keeps the rule.
 *
 * @see docs/spec/mcp-oauth/SCENARIOS.md
 */

import { createHash } from 'node:crypto';
import { createRig, type Rig } from '@hochgi/test-kit';
import { createProbedMock, type ProbedMock } from '@hochgi/test-kit-mock';
import { PreconditionFailed } from '../src/api-types';
import {
  CIMD_MAX_BYTES,
  CIMD_TIMEOUT_MS,
  createCimdFetch,
  type CimdBody,
  type CimdFetch,
  type CimdFetchInit,
  type CimdFetchResponse,
  type CimdHostResolver,
  type CimdHttpFetch,
} from '../src/cimd-fetch';
import { userHashFromSub } from '../src/hashing';
import { MCP_AUDIENCE, MCP_ISSUER, type McpHttpResult } from '../src/mcp-http';
import { userProfileKey } from '../src/s3-keys';
import { ALICE, userHashOf } from './support';
import {
  CLOCK,
  createRemoteRig,
  headerOf,
  jsonOf,
  putRaw,
  type RemoteRig,
  type RigOptions,
} from './remote-agent-mcp.support';

export const TICKET_TTL_MS = 10 * 60 * 1000;
export const CODE_TTL_MS = 60_000;
export const ACCESS_TTL_MS = 15 * 60 * 1000;
export const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const EXPIRES_IN = 900;
export const CLIENT_ID = 'https://ide.example/client.json';
export const OTHER_CLIENT = 'https://other.example/client.json';
export const REDIRECT = 'http://127.0.0.1:9/callback';
export const OTHER_REDIRECT = 'http://127.0.0.1:9/stolen';
export const VERIFIER = 'b'.repeat(43);
export const OTHER_VERIFIER = 'c'.repeat(43);
export const STATE = 'client-state';
export const TICKET = 'aa'.repeat(16);
export const CODE = 'bb'.repeat(32);
export const GOOGLE_CODE = 'google-code';
export const GOOGLE_CLIENT = 'google-auth-client';
export const PUBLIC_CIMD = 'https://metadata.example/client.json';
export const CLI_CIMD_PATH = '/cimd/cli-client.json';
export const CLI_CLIENT_ID = `${MCP_ISSUER}${CLI_CIMD_PATH}`;

export { CIMD_MAX_BYTES, CIMD_TIMEOUT_MS, CLOCK, MCP_AUDIENCE, MCP_ISSUER, PreconditionFailed };
export { ALICE };

export const USER = userHashFromSub(ALICE.sub);
export const OTHER_USER = userHashOf('other-sub');

export const sha256 = (value: string): string =>
  createHash('sha256').update(value, 'utf8').digest('hex');

export const s256 = (verifier: string): string =>
  createHash('sha256').update(verifier, 'utf8').digest('base64url');

export const ticketKey = (id: string): string => `conquarrow/oauth/tickets/${id}`;
export const codeKey = (id: string): string => `conquarrow/oauth/codes/${id}`;
export const refreshKey = (userHash: string): string =>
  `conquarrow/users/${userHash}/mcp-refresh.json`;
export const refreshIndexKey = (digest: string): string =>
  `conquarrow/oauth/refresh-index/${digest}`;

export interface OauthRig extends RemoteRig {
  readonly trace: readonly string[];
}

export const createOauthRig = (options: RigOptions = {}): OauthRig => {
  const trace: string[] = [];
  const remote = createRemoteRig({
    googleAuthClientId: options.googleAuthClientId ?? GOOGLE_CLIENT,
    ...options,
    trace: (line) => {
      trace.push(line);
    },
  });
  remote.codeExchange.probe.on('exchange').always().reject(new Error('unprogrammed google code exchange'));
  remote.metadata.probe.on('fetch').always().reject(new Error('unprogrammed metadata fetch'));
  return { ...remote, trace };
};

let openRig: OauthRig | undefined;
let openCimd: CimdRig | undefined;

export const openOauth = (options?: RigOptions): OauthRig => {
  openRig = createOauthRig(options);
  return openRig;
};

export const closeOauth = async (): Promise<void> => {
  await openRig?.close();
  openRig = undefined;
  await openCimd?.close();
  openCimd = undefined;
};

export const cimdDoc = (
  clientId: string = CLIENT_ID,
  redirects: readonly string[] = [REDIRECT],
): string =>
  JSON.stringify({ client_id: clientId, redirect_uris: [...redirects] });

export const programCimd = (rig: OauthRig, body: string = cimdDoc()): void => {
  rig.metadata.probe.on('fetch').always().answer(body);
};

export const programGoogleOk = (
  rig: OauthRig,
  idToken = 'google-id-token',
  displayName = 'Ada',
): void => {
  rig.codeExchange.probe.on('exchange').always().answer({ idToken });
  rig.googleMock.probe.on('verify').always().answer({ ok: true, sub: ALICE.sub, displayName });
};

/** `null` omits the key. A string replaces it. */
export const authorizeQuery = (
  patch: Readonly<Record<string, string | null>> = {},
): Readonly<Record<string, string>> => {
  const query: Record<string, string> = {
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT,
    code_challenge: s256(VERIFIER),
    code_challenge_method: 'S256',
    resource: MCP_AUDIENCE,
    state: STATE,
  };
  const dropped = new Set(
    Object.entries(patch).flatMap(([key, value]) => (value === null ? [key] : [])),
  );
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(query)) {
    if (!dropped.has(key)) out[key] = value;
  }
  for (const [key, value] of Object.entries(patch)) {
    if (value !== null) out[key] = value;
  }
  return out;
};

export const codeFields = (
  patch: Readonly<Record<string, unknown>> = {},
  omit: readonly string[] = [],
): Record<string, unknown> => {
  const fields: Record<string, unknown> = {
    grant_type: 'authorization_code',
    code: CODE,
    code_verifier: VERIFIER,
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT,
    resource: MCP_AUDIENCE,
  };
  return applyFields(fields, patch, omit);
};

const applyFields = (
  fields: Record<string, unknown>,
  patch: Readonly<Record<string, unknown>>,
  omit: readonly string[],
): Record<string, unknown> => {
  const dropped = new Set(omit);
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (!dropped.has(key)) out[key] = value;
  }
  for (const [key, value] of Object.entries(patch)) out[key] = value;
  return out;
};

export const refreshFields = (
  token: string,
  patch: Readonly<Record<string, unknown>> = {},
  omit: readonly string[] = ['resource'],
): Record<string, unknown> => {
  const fields: Record<string, unknown> = {
    grant_type: 'refresh_token',
    refresh_token: token,
    resource: MCP_AUDIENCE,
  };
  return applyFields(fields, patch, omit);
};

export interface DoorSettled {
  readonly result?: McpHttpResult;
  readonly thrown?: unknown;
}

export const callDoor = async (
  rig: OauthRig,
  request: Parameters<OauthRig['mcp']>[0],
): Promise<DoorSettled> => {
  try {
    return { result: await rig.mcp(request) };
  } catch (thrown) {
    return { thrown };
  }
};

export const oauthError = (result: McpHttpResult | undefined): string | undefined => {
  if (result === undefined) return undefined;
  const body = jsonOf(result);
  if (typeof body !== 'object' || body === null) return undefined;
  const error = (body as { error?: unknown }).error;
  return typeof error === 'string' ? error : undefined;
};

export const keysWith = (rig: OauthRig, prefix: string): readonly string[] =>
  [...rig.data.keys()].filter((key) => key.startsWith(prefix)).sort();

export const ticketKeys = (rig: OauthRig): readonly string[] =>
  keysWith(rig, 'conquarrow/oauth/tickets/');

export const codeKeys = (rig: OauthRig): readonly string[] =>
  keysWith(rig, 'conquarrow/oauth/codes/');

export const indexKeys = (rig: OauthRig): readonly string[] =>
  keysWith(rig, 'conquarrow/oauth/refresh-index/');

export const ops = (rig: OauthRig): readonly string[] =>
  rig.trace.map((line) => line.split(' ')[0] ?? line);

export const stored = (rig: OauthRig, key: string): unknown => {
  const raw = rig.data.get(key);
  if (raw === undefined) return undefined;
  return JSON.parse(raw) as unknown;
};

export const seedTicket = (rig: OauthRig, id: string, body: string): void => {
  putRaw(rig, ticketKey(id), body);
};

export const seedCode = (rig: OauthRig, id: string, body: string): void => {
  putRaw(rig, codeKey(id), body);
};

export const activeTicket = (
  exp: number = CLOCK + TICKET_TTL_MS,
  extra: Readonly<Record<string, unknown>> = {},
): string =>
  JSON.stringify({
    clientId: CLIENT_ID,
    redirect: REDIRECT,
    challenge: s256(VERIFIER),
    resource: MCP_AUDIENCE,
    clientState: STATE,
    exp,
    ...extra,
  });

export const activeCode = (
  exp: number = CLOCK + CODE_TTL_MS,
  extra: Readonly<Record<string, unknown>> = {},
): string =>
  JSON.stringify({
    sub: ALICE.sub,
    challenge: s256(VERIFIER),
    redirect: REDIRECT,
    clientId: CLIENT_ID,
    exp,
    ...extra,
  });

export const seedRefresh = (
  rig: OauthRig,
  token: string,
  exp: number = CLOCK + REFRESH_TTL_MS,
  sub: unknown = ALICE.sub,
  userHash: string = USER,
): { readonly digest: string; readonly key: string } => {
  const digest = sha256(token);
  const key = refreshKey(userHash);
  putRaw(rig, key, JSON.stringify({ hash: digest, exp, sub }));
  putRaw(rig, refreshIndexKey(digest), JSON.stringify({ key }));
  return { digest, key };
};

export const gets = (rig: OauthRig): readonly string[] =>
  rig.storeMock.probe.on('get').calls.map((call) => call.args[0]);

export const puts = (
  rig: OauthRig,
): readonly { readonly key: string; readonly body: string; readonly ifMatch: string | undefined }[] =>
  rig.storeMock.probe.on('put').calls.map((call) => ({
    key: call.args[0],
    body: call.args[1],
    ifMatch: call.args[2]?.ifMatch,
  }));

export const deletes = (rig: OauthRig): readonly string[] =>
  rig.storeMock.probe.on('delete').calls.map((call) => call.args[0]);

export interface CimdRig {
  readonly rig: Rig;
  readonly http: ProbedMock<CimdHttpFetch>;
  readonly resolver: ProbedMock<CimdHostResolver>;
  readonly leaf: CimdFetch;
  readonly close: () => Promise<void>;
}

export const createCimdRig = (
  options: { readonly timeoutMs?: number; readonly maxBytes?: number } = {},
): CimdRig => {
  const rig = createRig();
  const http = rig.attach(createProbedMock<CimdHttpFetch>({ harness: rig, methods: ['fetch'] }));
  const resolver = rig.attach(
    createProbedMock<CimdHostResolver>({ harness: rig, methods: ['resolveHost'] }),
  );
  http.probe.on('fetch').always().reject(new Error('unprogrammed cimd http'));
  resolver.probe.on('resolveHost').always().reject(new Error('unprogrammed resolver'));
  const leaf = createCimdFetch({
    fetchImpl: (url, init) => http.adapter.fetch(url, init),
    resolveHost: (hostname) => resolver.adapter.resolveHost(hostname),
    timeoutMs: options.timeoutMs ?? CIMD_TIMEOUT_MS,
    maxBytes: options.maxBytes ?? CIMD_MAX_BYTES,
  });
  return { rig, http, resolver, leaf, close: () => rig.close() };
};

export const openCimdRig = (
  options?: { readonly timeoutMs?: number; readonly maxBytes?: number },
): CimdRig => {
  openCimd = createCimdRig(options);
  return openCimd;
};

export const headersOf = (pairs: Readonly<Record<string, string>>): CimdFetchResponse['headers'] => ({
  get: (name) => {
    const want = name.toLowerCase();
    for (const [key, value] of Object.entries(pairs)) {
      if (key.toLowerCase() === want) return value;
    }
    return null;
  },
});

export const bodyOf = (
  chunks: readonly Uint8Array[],
  onCancel: () => void = () => undefined,
): CimdBody => {
  let index = 0;
  return {
    getReader: () => ({
      read: () => {
        const value = chunks[index];
        index += 1;
        if (value === undefined) return Promise.resolve({ done: true });
        return Promise.resolve({ done: false, value });
      },
      cancel: () => {
        onCancel();
        return Promise.resolve();
      },
    }),
  };
};

export const textBody = (text: string): CimdBody =>
  bodyOf([Uint8Array.from(text, (ch) => ch.charCodeAt(0))]);

export const httpResponse = (
  status: number,
  body: CimdBody | null,
  headers: Readonly<Record<string, string>> = {},
): CimdFetchResponse => ({
  status,
  headers: headersOf(headers),
  body,
});

export const programResolve = (edge: CimdRig, addresses: readonly string[]): void => {
  edge.resolver.probe.on('resolveHost').always().answer(addresses);
};

export const programHttp = (edge: CimdRig, response: CimdFetchResponse): void => {
  edge.http.probe.on('fetch').always().answer(response);
};

export interface LeafSettled {
  readonly body?: string;
  readonly error?: unknown;
}

export const callLeaf = async (leaf: CimdFetch, url: string): Promise<LeafSettled> => {
  try {
    return { body: await leaf.fetch(url) };
  } catch (error) {
    return { error };
  }
};

/**
 * Hang bound only. Not the production timeout. A missing timer loses this race
 * instead of hanging until the runner's timeout. Node may wake `setTimeout`
 * a fraction of a millisecond early, so the scheduled delay — not wall-clock
 * elapsed — is what must equal `timeoutMs`. test-kit's clock does not see the
 * leaf's `setTimeout`; this wrapper does not change the leaf.
 */
export const HANG_BOUND_MS = 250;

export const watchScheduledTimeouts = (): { readonly delays: number[]; restore: () => void } => {
  const delays: number[] = [];
  const host = globalThis as unknown as {
    setTimeout: (callback: () => void, ms: number) => number;
  };
  const original = host.setTimeout.bind(host);
  host.setTimeout = (callback, ms) => {
    delays.push(ms);
    return original(callback, ms);
  };
  return {
    delays,
    restore: () => {
      host.setTimeout = original;
    },
  };
};

export interface ProductionRace<T> {
  readonly via: 'production' | 'harness';
  readonly elapsed: number;
  readonly value?: T;
}

export const raceProductionTimer = async <T>(
  pending: Promise<T>,
  startedAt: number,
): Promise<ProductionRace<T>> =>
  Promise.race([
    pending.then((value) => ({
      via: 'production' as const,
      elapsed: performance.now() - startedAt,
      value,
    })),
    new Promise<ProductionRace<T>>((resolve) => {
      setTimeout(() => {
        resolve({ via: 'harness', elapsed: performance.now() - startedAt });
      }, HANG_BOUND_MS);
    }),
  ]);

export const fetchInits = (edge: CimdRig): readonly CimdFetchInit[] =>
  edge.http.probe.on('fetch').calls.map((call) => call.args[1]);

export const profileKey = userProfileKey;

export { headerOf, jsonOf };
