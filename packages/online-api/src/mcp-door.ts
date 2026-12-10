/**
 * MCP door dispatch (P92). The handler owns join, the offer check, the burst,
 * and the ping decision. Leaves stay leaves.
 *
 * @see docs/spec/remote-agent-mcp/SCENARIOS.md
 */

import { createHash } from 'node:crypto';
import { BlockList } from 'node:net';
import type { GameState, InviteSeat, Move, PlayerId } from '@conquarrow/contracts';
import { endTurn as endTurnMove, movesEqual } from '@conquarrow/contracts';
import {
  AGENT_TEACHING_NOTE,
  BATCH_RULE,
  BOARD_OPTIONS,
  MAP_LEGEND,
  agentContext,
  explainRefusal,
  formatMatchEnded,
  formatRefusal,
  offerText,
  replyEntries,
  resolveEntry,
  type BoardOption,
  type RefusalDetail,
  type ReplyEntry,
} from '@conquarrow/byok-offer';
import { readOfferAbout } from './agent-about';
import { isPreconditionFailed, type OnlineApiDeps } from './api-types';
import { applyLogged, geometry, hasStep, rules } from './game-advance';
import type { LoggedMove } from './game-log';
import { buildGameExport } from './game-export';
import {
  AdvancePersistFailed,
  advanceAndPersistPosition,
  ensurePosition,
  persistPosition,
} from './game-handlers';
import { readGameMeta } from './game-member';
import type { LastSubmit } from './game-snapshot';
import { summaryOf } from './game-summary';
import { bytesToHex, groupHashFromUserHashes, userHashFromSub } from './hashing';
import {
  boundHumanHashes,
  bindReservedAgents,
  holdsAgentSeatAt,
  indexOfBoundAgent,
  nextUnboundAgentIndex,
  parseInvite,
  serializeInvite,
  type GameMeta,
  type InviteRecord,
} from './invite-record';
import { notifyHumans } from './notify';
import { gameLogKey, inviteKey, lobbyKey } from './s3-keys';
import { deleteObject, getObject, putObject } from './store-io';
import { upsertProfileDisplayName } from './user-profile';
import {
  MCP_AUDIENCE,
  MCP_ISSUER,
  MCP_RESOURCE_METADATA,
  redactSecrets,
  type McpAccessClaims,
  type McpHttpDeps,
  type McpHttpRequest,
  type McpHttpResult,
} from './mcp-http';

const PLAN_CAP = 512;
const ACCESS_MS = 15 * 60 * 1000;
const REFRESH_MS = 30 * 24 * 60 * 60 * 1000;
/** Online BSSN. Intermediate ticket lifetime; shorter than forever, longer than a 60 s code. */
const TICKET_TTL_MS = 10 * 60 * 1000;
const CODE_TTL_MS = 60 * 1000;
const REFRESH_INDEX_PREFIX = 'conquarrow/oauth/refresh-index/';
const REFRESH_USER_KEY = /^conquarrow\/users\/([^/]+)\/mcp-refresh\.json$/;
const EXPIRES_IN = ACCESS_MS / 1000;
const TOKEN_HEX = /^[0-9a-f]{64}$/;
const INVITE_IN_TEXT = /\/invite\/([0-9a-f]{64})/;
const KNOWN_VERSIONS = ['2025-03-26', '2025-06-18', '2025-11-25', '2026-07-28'];

const json = (statusCode: number, body: unknown, extra?: Record<string, string>): McpHttpResult => ({
  statusCode,
  headers: { 'content-type': 'application/json', ...extra },
  body: JSON.stringify(body),
});

const unauthorized = (): McpHttpResult =>
  json(401, { error: 'invalid_token' }, {
    'WWW-Authenticate': `Bearer error="invalid_token", resource_metadata="${MCP_RESOURCE_METADATA}"`,
  });

const asRecord = (value: unknown): Record<string, unknown> | undefined => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
};

const bearerOf = (header: string | undefined): string | undefined => {
  if (header === undefined) return undefined;
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match?.[1];
};

const sha256 = (value: string): string => createHash('sha256').update(value, 'utf8').digest('hex');

const onlineDeps = (deps: McpHttpDeps): OnlineApiDeps => ({
  google: deps.google,
  s3: deps.store,
  clock: deps.clock,
  randomBytes: deps.randomBytes,
  ...(deps.heuristic === undefined ? {} : { heuristic: deps.heuristic }),
  // Stryker disable next-line ConditionalExpression -- equivalent: the false branch spreads { remainingMs: undefined }, which ensurePosition's own spread in game-handlers reads as absent (D7); the defined case is the unchanged true branch.
  ...(deps.remainingMs === undefined ? {} : { remainingMs: deps.remainingMs }),
  postToConnection: deps.postToConnection,
});

const claimsOf = (deps: McpHttpDeps, request: McpHttpRequest): McpAccessClaims | undefined => {
  const token = bearerOf(request.headers?.['authorization'] ?? request.headers?.['Authorization']);
  if (token === undefined) return undefined;
  const claims = deps.signer.verify(token);
  if (claims === undefined) return undefined;
  if (claims.iss !== MCP_ISSUER || claims.aud !== MCP_AUDIENCE) return undefined;
  if (claims.exp <= deps.clock()) return undefined;
  return claims;
};

const handleOf = (raw: string): string | undefined => {
  if (TOKEN_HEX.test(raw)) return raw;
  return INVITE_IN_TEXT.exec(raw)?.[1];
};

/** The JSON payload is always the first text block; `texts` follow it as plain text blocks (P93 map). */
const toolResult = (
  id: unknown,
  payload: unknown,
  isError: boolean,
  texts: readonly string[] = [],
): McpHttpResult =>
  json(200, {
    jsonrpc: '2.0',
    id: id ?? null,
    result: {
      content: [JSON.stringify(payload), ...texts].map((text) => ({ type: 'text', text })),
      isError,
    },
  });

const protocolVersion = (requested: unknown): string =>
  typeof requested === 'string' && KNOWN_VERSIONS.includes(requested) ? requested : '2026-07-28';

const metadataDocument = (): McpHttpResult =>
  json(200, {
    resource: MCP_AUDIENCE,
    authorization_servers: [MCP_ISSUER],
    bearer_methods_supported: ['header'],
    resource_name: 'conquarrow',
  });

const authorizationServer = (): McpHttpResult =>
  json(200, {
    issuer: MCP_ISSUER,
    authorization_endpoint: `${MCP_ISSUER}/authorize`,
    token_endpoint: `${MCP_ISSUER}/token`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    client_id_metadata_document_supported: true,
    token_endpoint_auth_methods_supported: ['none'],
  });

const unwrapHost = (hostname: string): string =>
  hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;

/**
 * Node's `URL.hostname` serialises an IPv4-mapped address as `[::ffff:hhhh:hhhh]`
 * (`[::ffff:a00:1]` for 10.0.0.1), not the dotted form the request spelled.
 */
const mappedIpv4 = (host: string): string | undefined => {
  const dotted = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(host);
  if (dotted?.[1] !== undefined) return dotted[1];
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
  const hiText = hex?.[1];
  const loText = hex?.[2];
  if (hiText === undefined || loText === undefined) return undefined;
  const hi = Number.parseInt(hiText, 16);
  const lo = Number.parseInt(loText, 16);
  const octet = (word: number, shift: number): string => String((word >> shift) & 0xff);
  return [octet(hi, 8), octet(hi, 0), octet(lo, 8), octet(lo, 0)].join('.');
};

const bareHost = (hostname: string): string => {
  const host = unwrapHost(hostname).toLowerCase();
  return mappedIpv4(host) ?? host;
};

const blockedMetadataV4 = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blockedMetadataV4.addSubnet(network, prefix, 'ipv4');
}

const blockedMetadataV6 = new BlockList();
for (const [network, prefix] of [
  ['::', 96],
  ['::', 128],
  ['::1', 128],
  ['::ffff:0:0', 96],
  ['64:ff9b::', 96],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  blockedMetadataV6.addSubnet(network, prefix, 'ipv6');
}

/** Loopback, private, link-local, reserved, multicast, and other refused hosts. */
export const isRefusedMetadataHost = (hostname: string): boolean => {
  const host = bareHost(hostname);
  if (host === 'localhost' || host.endsWith('.local')) return true;
  if (blockedMetadataV4.check(host, 'ipv4')) return true;
  if (!host.includes(':')) return false;
  return blockedMetadataV6.check(host, 'ipv6');
};

const httpsClientId = (raw: string | undefined): URL | undefined => {
  if (raw === undefined) return undefined;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' || url.pathname === '/' || url.pathname === '') return undefined;
  if (isRefusedMetadataHost(url.hostname)) return undefined;
  return url;
};

const s256 = (verifier: string): string =>
  createHash('sha256').update(verifier, 'utf8').digest('base64url');

const readInvite = async (
  deps: McpHttpDeps,
  token: string,
): Promise<{ readonly invite: InviteRecord; readonly raw: string } | undefined> => {
  const raw = await getObject(deps.store, inviteKey(token));
  if (raw === undefined) return undefined;
  const invite = parseInvite(raw);
  if (invite === undefined) return undefined;
  return { invite, raw };
};

const bindAgent = async (
  deps: McpHttpDeps,
  token: string,
  userHash: string,
): Promise<McpHttpResult> => {
  for (;;) {
    const loaded = await readInvite(deps, token);
    if (loaded === undefined) return toolResult(1, { error: 'bad-handle' }, true);
    const { invite, raw } = loaded;
    if (invite.status === 'revoked') return toolResult(1, { error: 'revoked' }, true);
    if (invite.status === 'started') return toolResult(1, { error: 'started' }, true);
    if (invite.status === 'deleted') return toolResult(1, { error: 'deleted' }, true);
    const reserved = bindReservedAgents(invite.seats, userHash);
    if (reserved !== undefined) {
      try {
        await putObject(deps.store, inviteKey(token), serializeInvite({ ...invite, seats: reserved }), { ifMatch: raw });
      } catch (error: unknown) {
        if (isPreconditionFailed(error)) continue;
        throw error;
      }
      await putObject(deps.store, lobbyKey(userHash, token), '{}');
      const first = indexOfBoundAgent(reserved, userHash);
      return toolResult(1, { seatIndex: first, kind: 'agent', status: 'joined' }, false);
    }
    const held = indexOfBoundAgent(invite.seats, userHash);
    if (held >= 0) {
      await putObject(deps.store, lobbyKey(userHash, token), '{}');
      return toolResult(1, { seatIndex: held, kind: 'agent', status: 'joined' }, false);
    }
    if (!invite.seats.some((seat) => seat.kind === 'agent')) {
      return toolResult(1, { error: 'no-agent-seat' }, true);
    }
    const next = nextUnboundAgentIndex(invite.seats);
    if (next < 0) return toolResult(1, { error: 'full' }, true);
    const seats = invite.seats.map((seat, index) =>
      index === next ? { kind: 'agent' as const, userHash } : seat,
    );
    try {
      await putObject(deps.store, inviteKey(token), serializeInvite({ ...invite, seats }), { ifMatch: raw });
    } catch (error: unknown) {
      if (isPreconditionFailed(error)) continue;
      throw error;
    }
    await putObject(deps.store, lobbyKey(userHash, token), '{}');
    return toolResult(1, { seatIndex: next, kind: 'agent', status: 'joined' }, false);
  }
};

const seatIndexOf = (game: GameState): number => {
  const active = String(game.activePlayer);
  for (let i = 0; i < game.players.length; i += 1) {
    if (String(game.players[i]) === active) return i;
  }
  return -1;
};

const groupOf = (invite: InviteRecord): { readonly groupHash: string; readonly gameNumber: string } | undefined => {
  if (invite.gameNumber === undefined) return undefined;
  return { groupHash: groupHashFromUserHashes(boundHumanHashes(invite.seats)), gameNumber: invite.gameNumber };
};

const stop = (id: unknown, reason: string): McpHttpResult =>
  toolResult(id, { stop: true, reason }, false);

const legalNow = (state: GameState, move: Move): boolean =>
  rules.legalMoves(state).some((offered) => movesEqual(offered, move));

const stepsRemain = hasStep;

const clip = (value: string | undefined): string | undefined => {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (trimmed === '') return undefined;
  return trimmed.slice(0, PLAN_CAP);
};

/**
 * P96 D2 / P107 D4: the reply line — the entries the agent sent (P109: rows or step objects), the moves they
 * became, the version its offer was built from, and the seat (on the line, so
 * the export can withhold a rival's plan). An absent `why` / `plan` is
 * `undefined`, which `JSON.stringify` drops.
 */
const replyLine = (
  version: number,
  at: string,
  seat: string,
  reply: {
    readonly moves: readonly ReplyEntry[];
    readonly resolved: readonly Move[];
    readonly offerVersion: number;
    readonly endTurn: boolean;
    readonly why: string | undefined;
    readonly plan: string | undefined;
  },
): string =>
  JSON.stringify({
    v: version,
    at,
    seat,
    agentReply: {
      moves: reply.moves,
      resolved: reply.resolved,
      offerVersion: reply.offerVersion,
      endTurn: reply.endTurn,
      why: reply.why,
      plan: reply.plan,
    },
  });

const ping = async (
  deps: McpHttpDeps,
  seats: readonly InviteSeat[],
  acting: string,
  version: number,
  groupHash: string,
  gameNumber: string,
): Promise<void> => {
  await notifyHumans(
    deps.store,
    deps.postToConnection,
    seats,
    { type: 'stateChanged', version, groupHash, gameNumber },
    acting,
    (line) => {
      deps.log.write(line);
    },
  );
};

const commit = async (
  deps: McpHttpDeps,
  groupHash: string,
  gameNumber: string,
  version: number,
  game: GameState,
  moves: readonly LoggedMove[],
  raw: string,
  extra: string,
  seats: readonly InviteSeat[],
  acting: string,
  lastSubmit: LastSubmit | undefined,
): Promise<'ok' | 'lost'> => {
  try {
    await persistPosition(deps.store, groupHash, gameNumber, {
      version,
      game,
      logMoves: moves,
      previousRaw: raw,
      extraLogLine: extra,
      ...(lastSubmit === undefined ? {} : { lastSubmit }),
      now: deps.clock(),
    });
  } catch (error: unknown) {
    if (isPreconditionFailed(error)) return 'lost';
    throw error;
  }
  await ping(deps, seats, acting, version, groupHash, gameNumber);
  return 'ok';
};

export const handleMcpHttp = async (
  deps: McpHttpDeps,
  request: McpHttpRequest,
): Promise<McpHttpResult> => {
  if (request.path === '/.well-known/oauth-protected-resource/conquarrow' && request.method === 'GET') {
    return metadataDocument();
  }
  if (request.path === '/.well-known/oauth-authorization-server' && request.method === 'GET') {
    return authorizationServer();
  }
  if (request.path === '/register') return json(404, { error: 'not found' });
  if (request.path === '/cimd/cli-client.json' && request.method === 'GET') return cliCimdDocument();
  if (request.path === '/authorize' && request.method === 'GET') return authorize(deps, request);
  if (request.path === '/authorize/continue' && request.method === 'GET') return continueAuthorize(deps, request);
  if (request.path === '/oauth/callback' && request.method === 'GET') return oauthCallback(deps, request);
  if (request.path === '/token' && request.method === 'POST') return tokenNoStore(await token(deps, request));
  if (request.path === '/conquarrow' && (request.method === 'GET' || request.method === 'DELETE')) {
    return { statusCode: 405, headers: { 'content-type': 'application/json' }, body: '' };
  }
  if (request.path !== '/conquarrow' || request.method !== 'POST') {
    return json(404, { error: 'not found' });
  }
  const claims = claimsOf(deps, request);
  if (claims === undefined) return unauthorized();
  return rpc(deps, request, claims);
};

const parseHttpUrl = (value: string): URL | undefined => {
  try {
    return new URL(value);
  } catch {
    return undefined;
  }
};

const isLoopbackHost = (hostname: string): boolean => {
  const host = unwrapHost(hostname).toLowerCase();
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
};

/**
 * Exact match, or the same loopback scheme, host, and path with another port.
 * IDEs bind an ephemeral port. RFC 8252 §7.3 requires the server to allow it.
 * `asked` is already a URL. A non-loopback request matches only the verbatim string.
 */
const redirectListed = (listed: readonly unknown[], requested: string, asked: URL): boolean => {
  if (listed.includes(requested)) return true;
  for (const entry of listed) {
    if (typeof entry !== 'string') continue;
    const allowed = parseHttpUrl(entry);
    if (allowed === undefined || !isLoopbackHost(allowed.hostname)) continue;
    if (
      allowed.protocol === asked.protocol &&
      allowed.hostname === asked.hostname &&
      allowed.pathname === asked.pathname &&
      allowed.search === asked.search
    ) {
      return true;
    }
  }
  return false;
};

const invalidRequest = (): McpHttpResult => json(400, { error: 'invalid_request' });

const invalidGrant = (): McpHttpResult => json(400, { error: 'invalid_grant' });

const invalidClient = (): McpHttpResult => json(400, { error: 'invalid_client' });

const invalidTarget = (): McpHttpResult => json(400, { error: 'invalid_target' });

const tokenNoStore = (result: McpHttpResult): McpHttpResult => ({
  ...result,
  headers: { ...result.headers, 'cache-control': 'no-store', pragma: 'no-cache' },
});

const refreshIndexKey = (digest: string): string => `${REFRESH_INDEX_PREFIX}${digest}`;

const CLI_CIMD_DOCUMENT = {
  client_id: `${MCP_ISSUER}/cimd/cli-client.json`,
  client_name: 'Conquarrow CLI',
  redirect_uris: ['http://127.0.0.1/callback', 'http://localhost/callback', 'http://[::1]/callback'],
  token_endpoint_auth_method: 'none',
  grant_types: ['authorization_code', 'refresh_token'],
  response_types: ['code'],
} as const;

const cliCimdDocument = (): McpHttpResult => json(200, CLI_CIMD_DOCUMENT);

/** Absent is fine. Present and not a string is corrupt. */
const optionalString = (
  record: Record<string, unknown>,
  key: string,
): string | undefined | false => {
  if (!Object.hasOwn(record, key)) return undefined;
  const value = record[key];
  return typeof value === 'string' ? value : false;
};

interface ActiveTicket {
  readonly clientId: string;
  readonly redirect: string;
  readonly redirectUrl: URL;
  readonly challenge: string;
  readonly resource: string;
  readonly exp: number;
  readonly clientState: string | undefined;
  readonly googleVerifier: string | undefined;
  readonly raw: Record<string, unknown>;
}

const loadTicket = (raw: string | undefined, now: number): ActiveTicket | 'expired' | undefined => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw as string) as unknown;
  }
  // Stryker disable next-line BlockStatement -- invariant 10/25: malformed ticket JSON is invalid_request, not 500; an emptied catch leaves parsed undefined and asRecord(undefined) is the same refusal
  catch {
    return undefined;
  }
  const record = asRecord(parsed);
  if (record === undefined) return undefined;
  const expiry = record['exp'];
  if (!Number.isFinite(expiry)) return undefined;
  const exp = expiry as number;
  if (now >= exp) return 'expired';
  const clientId = record['clientId'];
  const redirect = record['redirect'];
  const challenge = record['challenge'];
  const resource = record['resource'];
  if (
    typeof clientId !== 'string' ||
    typeof redirect !== 'string' ||
    typeof challenge !== 'string' ||
    typeof resource !== 'string'
  ) {
    return undefined;
  }
  const redirectUrl = parseHttpUrl(redirect);
  if (redirectUrl === undefined) return undefined;
  const clientState = optionalString(record, 'clientState');
  const googleVerifier = optionalString(record, 'googleVerifier');
  if (clientState === false || googleVerifier === false) return undefined;
  return {
    clientId,
    redirect,
    redirectUrl,
    challenge,
    resource,
    exp,
    clientState,
    googleVerifier,
    raw: record,
  };
};

interface StoredCode {
  readonly sub: string;
  readonly challenge: string;
  readonly redirect: string;
  readonly clientId: string;
  readonly exp: number;
}

export const loadCode = (raw: string | undefined): StoredCode | undefined => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw as string) as unknown;
  }
  // Stryker disable next-line BlockStatement -- invariant 14/25: malformed code JSON is invalid_grant, not 500; an emptied catch leaves parsed undefined and loadCode still returns undefined
  catch {
    return undefined;
  }
  const record = asRecord(parsed);
  if (record === undefined) return undefined;
  const sub = record['sub'];
  const challenge = record['challenge'];
  const redirect = record['redirect'];
  const clientId = record['clientId'];
  const exp = record['exp'];
  if (
    typeof sub !== 'string' ||
    typeof challenge !== 'string' ||
    typeof redirect !== 'string' ||
    typeof clientId !== 'string' ||
    typeof exp !== 'number' ||
    !Number.isFinite(exp)
  ) {
    return undefined;
  }
  return { sub, challenge, redirect, clientId, exp };
};

const googleAuthorization = (deps: McpHttpDeps, ticket: string, verifier: string): McpHttpResult => {
  const google = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  google.searchParams.set('client_id', deps.googleAuthClientId ?? '');
  google.searchParams.set('response_type', 'code');
  google.searchParams.set('redirect_uri', `${MCP_ISSUER}/oauth/callback`);
  google.searchParams.set('scope', 'openid profile');
  google.searchParams.set('state', ticket);
  google.searchParams.set('code_challenge', s256(verifier));
  google.searchParams.set('code_challenge_method', 'S256');
  return { statusCode: 302, headers: { location: google.toString() }, body: '' };
};

const authorize = async (deps: McpHttpDeps, request: McpHttpRequest): Promise<McpHttpResult> => {
  const query = request.query ?? {};
  if (query['response_type'] !== 'code') {
    return json(400, { error: 'unsupported_response_type' });
  }
  const clientId = httpsClientId(query['client_id']);
  if (clientId === undefined) return invalidClient();
  const redirect = query['redirect_uri'];
  const challenge = query['code_challenge'];
  const method = query['code_challenge_method'];
  const resource = query['resource'];
  if (redirect === undefined || challenge === undefined || method !== 'S256' || resource !== MCP_AUDIENCE) {
    return invalidRequest();
  }
  const host = parseHttpUrl(redirect);
  if (host === undefined) return invalidRequest();
  let fetched: string;
  try {
    fetched = await deps.metadata.fetch(clientId.toString());
  } catch {
    return invalidClient();
  }
  let doc: unknown;
  try {
    doc = JSON.parse(fetched) as unknown;
  } catch {
    return invalidClient();
  }
  const rec = asRecord(doc);
  if (rec === undefined || rec['client_id'] !== clientId.toString()) return invalidClient();
  const listed = rec['redirect_uris'];
  if (!Array.isArray(listed) || !redirectListed(listed, redirect, host)) {
    return json(400, { error: 'invalid_redirect' });
  }
  const ticket = bytesToHex(deps.randomBytes(16));
  const state = query['state'];
  await putObject(
    deps.store,
    `conquarrow/oauth/tickets/${ticket}`,
    JSON.stringify({
      clientId: clientId.toString(),
      redirect,
      challenge,
      resource,
      clientState: state,
      exp: deps.clock() + TICKET_TTL_MS,
    }),
  );
  const href = `/authorize/continue?ticket=${ticket}`;
  return {
    statusCode: 200,
    headers: { 'content-type': 'text/html' },
    body: `<p>Continue to ${host.hostname}</p><a href="${href}">Continue</a>`,
  };
};

const continueAuthorize = async (
  deps: McpHttpDeps,
  request: McpHttpRequest,
): Promise<McpHttpResult> => {
  const ticket = request.query?.['ticket'];
  if (ticket === undefined) return invalidRequest();
  const key = `conquarrow/oauth/tickets/${ticket}`;
  const loaded = loadTicket(await getObject(deps.store, key), deps.clock());
  if (loaded === 'expired') {
    await deleteObject(deps.store, key);
    return invalidRequest();
  }
  if (loaded === undefined) return invalidRequest();
  const verifier = loaded.googleVerifier ?? bytesToHex(deps.randomBytes(32));
  if (loaded.googleVerifier === undefined) {
    await putObject(deps.store, key, JSON.stringify({ ...loaded.raw, googleVerifier: verifier }));
  }
  return googleAuthorization(deps, ticket, verifier);
};

const oauthCallback = async (deps: McpHttpDeps, request: McpHttpRequest): Promise<McpHttpResult> => {
  const ticket = request.query?.['state'];
  const code = request.query?.['code'];
  if (ticket === undefined || code === undefined) return invalidRequest();
  const key = `conquarrow/oauth/tickets/${ticket}`;
  const loaded = loadTicket(await getObject(deps.store, key), deps.clock());
  if (loaded === 'expired') {
    await deleteObject(deps.store, key);
    return invalidRequest();
  }
  if (loaded === undefined) return invalidRequest();
  const back = loaded.redirectUrl;
  await deleteObject(deps.store, key);
  let exchanged: { readonly idToken: string };
  try {
    exchanged = await deps.googleCodeExchange.exchange(
      code,
      `${MCP_ISSUER}/oauth/callback`,
      loaded.googleVerifier,
    );
  } catch {
    return unauthorized();
  }
  const verified = await deps.google.verify(`Bearer ${exchanged.idToken}`);
  if (!verified.ok) return unauthorized();
  await upsertProfileDisplayName(deps.store, userHashFromSub(verified.sub), verified.displayName);
  const ours = bytesToHex(deps.randomBytes(32));
  await putObject(
    deps.store,
    `conquarrow/oauth/codes/${ours}`,
    JSON.stringify({
      sub: verified.sub,
      challenge: loaded.challenge,
      redirect: loaded.redirect,
      clientId: loaded.clientId,
      exp: deps.clock() + CODE_TTL_MS,
    }),
  );
  back.searchParams.set('code', ours);
  back.searchParams.set('iss', MCP_ISSUER);
  if (loaded.clientState !== undefined && loaded.clientState !== '') {
    back.searchParams.set('state', loaded.clientState);
  }
  return { statusCode: 302, headers: { location: back.toString() }, body: '' };
};

const issuePair = (
  deps: McpHttpDeps,
  sub: string,
): { readonly access: string; readonly refresh: string; readonly claims: McpAccessClaims } => {
  const iat = deps.clock();
  const claims: McpAccessClaims = {
    iss: MCP_ISSUER,
    aud: MCP_AUDIENCE,
    sub,
    iat,
    exp: iat + ACCESS_MS,
  };
  return { access: deps.signer.sign(claims), refresh: bytesToHex(deps.randomBytes(32)), claims };
};

/** An IDE posts RFC 6749 form fields. Tests also send JSON. */
const tokenFields = (body: string | undefined): Record<string, unknown> | undefined => {
  const text = body ?? '';
  const trimmed = text.trim();
  if (trimmed.startsWith('{')) {
    try {
      return asRecord(JSON.parse(trimmed) as unknown);
    } catch {
      return undefined;
    }
  }
  if (trimmed === '') return undefined;
  const fields: Record<string, unknown> = {};
  for (const [key, value] of new URLSearchParams(text)) fields[key] = value;
  return fields;
};

const token = async (deps: McpHttpDeps, request: McpHttpRequest): Promise<McpHttpResult> => {
  const rec = tokenFields(request.body);
  if (rec === undefined) return invalidRequest();
  if (rec['grant_type'] === 'refresh_token') return refresh(deps, rec);
  if (rec['grant_type'] !== 'authorization_code') return json(400, { error: 'unsupported_grant' });
  return exchangeCode(deps, rec);
};

const writeRefresh = async (
  deps: McpHttpDeps,
  sub: string,
  refreshToken: string,
  key: string,
  existingRaw: string | undefined,
): Promise<void> => {
  const digest = sha256(refreshToken);
  let oldDigest: unknown;
  try {
    const existing = asRecord(JSON.parse(existingRaw ?? '') as unknown) as Record<string, unknown>;
    oldDigest = existing['hash'];
  } catch { /* no valid old refresh-index */ }
  const record = JSON.stringify({ hash: digest, exp: deps.clock() + REFRESH_MS, sub });
  const claim = existingRaw === undefined ? { ifNoneMatch: '*' as const } : { ifMatch: existingRaw };
  await putObject(deps.store, key, record, claim);
  await putObject(deps.store, refreshIndexKey(digest), JSON.stringify({ key }));
  if (typeof oldDigest !== 'string' || oldDigest === digest) return;
  const oldTarget = refreshTarget(await getObject(deps.store, refreshIndexKey(oldDigest)));
  if (oldTarget?.key === key) await deleteObject(deps.store, refreshIndexKey(oldDigest));
};

const exchangeCode = async (deps: McpHttpDeps, rec: Record<string, unknown>): Promise<McpHttpResult> => {
  const code = rec['code'];
  const verifier = rec['code_verifier'];
  const clientId = rec['client_id'];
  const redirect = rec['redirect_uri'];
  if (
    typeof code !== 'string' ||
    typeof verifier !== 'string' ||
    typeof clientId !== 'string' ||
    typeof redirect !== 'string'
  ) {
    return invalidRequest();
  }
  if (rec['resource'] !== MCP_AUDIENCE) return invalidTarget();
  const key = `conquarrow/oauth/codes/${code}`;
  const raw = await getObject(deps.store, key);
  const stored = loadCode(raw);
  if (
    stored === undefined ||
    deps.clock() >= stored.exp ||
    clientId !== stored.clientId ||
    redirect !== stored.redirect ||
    s256(verifier) !== stored.challenge
  ) {
    return invalidGrant();
  }
  const userRefreshKey = `conquarrow/users/${userHashFromSub(stored.sub)}/mcp-refresh.json`;
  const existingRaw = await getObject(deps.store, userRefreshKey);
  try {
    await putObject(deps.store, key, '', { ifMatch: raw as string });
  } catch (error: unknown) {
    if (isPreconditionFailed(error)) return invalidGrant();
    throw error;
  }
  await deleteObject(deps.store, key);
  const pair = issuePair(deps, stored.sub);
  try {
    await writeRefresh(deps, stored.sub, pair.refresh, userRefreshKey, existingRaw);
  } catch (error: unknown) {
    if (isPreconditionFailed(error)) return invalidGrant();
    throw error;
  }
  return json(200, {
    access_token: pair.access,
    refresh_token: pair.refresh,
    token_type: 'Bearer',
    expires_in: EXPIRES_IN,
  });
};

const refreshTarget = (
  raw: string | undefined,
): { readonly key: string; readonly userHash: string } | undefined => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw ?? '') as unknown;
  }
  // Stryker disable next-line BlockStatement -- invariant 21/25: corrupt refresh-index JSON is 400 invalid_grant, not 500; an emptied catch leaves parsed undefined and asRecord returns undefined
  catch {
    return undefined;
  }
  const record = asRecord(parsed);
  if (record === undefined) return undefined;
  if (Object.keys(record).length !== 1) return undefined;
  const key = record['key'];
  if (typeof key !== 'string') return undefined;
  const userHash = REFRESH_USER_KEY.exec(key)?.[1];
  if (userHash === undefined) return undefined;
  return { key, userHash };
};

const refreshMatch = (
  raw: string | undefined,
  digest: string,
  now: number,
  userHash: string,
): { readonly userRaw: string; readonly sub: string } | undefined => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw ?? '') as unknown;
  }
  // Stryker disable next-line BlockStatement -- invariant 21/25: corrupt per-user refresh JSON is 400 invalid_grant, not 500; an emptied catch leaves parsed undefined and asRecord returns undefined
  catch {
    return undefined;
  }
  const record = asRecord(parsed);
  if (record === undefined || record['hash'] !== digest) return undefined;
  const exp = record['exp'];
  if (!Number.isFinite(exp) || now >= (exp as number)) return undefined;
  const sub = record['sub'];
  return { userRaw: raw as string, sub: typeof sub === 'string' ? sub : userHash };
};

const refresh = async (deps: McpHttpDeps, rec: Record<string, unknown>): Promise<McpHttpResult> => {
  const presented = rec['refresh_token'];
  if (typeof presented !== 'string' || presented.length === 0) return invalidRequest();
  if (Object.hasOwn(rec, 'resource') && rec['resource'] !== MCP_AUDIENCE) return invalidTarget();
  const digest = sha256(presented);
  const indexKey = refreshIndexKey(digest);
  const target = refreshTarget(await getObject(deps.store, indexKey));
  if (target === undefined) return invalidGrant();
  const match = refreshMatch(await getObject(deps.store, target.key), digest, deps.clock(), target.userHash);
  if (match === undefined) return invalidGrant();
  const pair = issuePair(deps, match.sub);
  const newDigest = sha256(pair.refresh);
  const newRecord = JSON.stringify({
    hash: newDigest,
    exp: deps.clock() + REFRESH_MS,
    sub: match.sub,
  });
  try {
    await putObject(deps.store, target.key, newRecord, { ifMatch: match.userRaw });
  } catch (error: unknown) {
    if (isPreconditionFailed(error)) return invalidGrant();
    throw error;
  }
  await putObject(deps.store, refreshIndexKey(newDigest), JSON.stringify({ key: target.key }));
  if (digest !== newDigest) await deleteObject(deps.store, indexKey);
  return json(200, {
    access_token: pair.access,
    refresh_token: pair.refresh,
    token_type: 'Bearer',
    expires_in: EXPIRES_IN,
  });
};

const rpc = async (
  deps: McpHttpDeps,
  request: McpHttpRequest,
  claims: McpAccessClaims,
): Promise<McpHttpResult> => {
  let body: unknown;
  try {
    body = JSON.parse(request.body ?? '') as unknown;
  } catch {
    return json(400, { error: 'parse error' });
  }
  const rec = asRecord(body);
  if (rec === undefined || typeof rec['method'] !== 'string') return json(400, { error: 'invalid request' });
  const method = rec['method'];
  const id = rec['id'];
  if (method === 'notifications/initialized') {
    return { statusCode: 202, headers: { 'content-type': 'application/json' }, body: '' };
  }
  if (method === 'initialize') {
    const params = asRecord(rec['params']);
    return json(200, {
      jsonrpc: '2.0',
      id: id ?? null,
      result: {
        protocolVersion: protocolVersion(params?.['protocolVersion']),
        capabilities: { tools: {} },
        serverInfo: { name: 'conquarrow', version: '0' },
      },
    });
  }
  if (method === 'tools/list') return toolsList(id);
  if (method === 'tools/call') {
    return toolsCall(
      deps,
      id,
      asRecord(rec['params']),
      claims,
      bearerOf(request.headers?.['authorization'] ?? request.headers?.['Authorization']),
    );
  }
  return json(200, { jsonrpc: '2.0', id: id ?? null, error: { code: -32601, message: 'method not found' } });
};

const STOP_CLAUSE =
  'When the result has stop: true, do not call another tool; tell the person to send a message when the human seat has moved.';

const BOARD_ERROR = 'board must be one of "off", "json", "ascii", "both"';

/** `"off"` when missing; `undefined` for any value that is not one of the four. */
const boardOption = (value: unknown): BoardOption | undefined =>
  value === undefined ? 'off' : BOARD_OPTIONS.find((option) => option === value);

const BOARD_DESCRIPTION =
  'Optional view of the whole board, sent only with an offer (never with stop: true). ' +
  '"off" (default): the offer only; cheapest. ' +
  '"json": adds board to the JSON block: every territory and trail arrow by owner, every stack, every spawner with its force (n/d) and held shares, by id; about 9 KB mid-game, more than the offer itself (about 6 KB). ' +
  '"ascii": adds a map of the whole board as its own text block after the offer, about 7 KB mid-game; read it as a grid. The map holds the whole board: the lines after the grid list every stack and whatever a slot hides. ' +
  '"both": both, about 16 KB extra. ' +
  'When: ask for "ascii" at the start of your turn to see borders, enemy fronts and the spawners the offer does not list; "json" only when you need exact ids the offer lacks; "off" for the other calls of the same turn. ' +
  `Map legend (also at the top of the map, whose header gives the column width): ${MAP_LEGEND.join(' ')}`;

const BOARD_PROPERTY = {
  type: 'string',
  enum: [...BOARD_OPTIONS],
  default: 'off',
  description: BOARD_DESCRIPTION,
};

const BOARD_CLAUSE =
  'Optional board: "off", "json", "ascii" or "both" adds the whole board as JSON and/or an ASCII map in its own text block; see the board property.';

const RESULT_CLAUSE =
  'On your turn the result is text blocks: first a JSON block of machine fields (stop, blocks naming the text blocks that follow), then the offer as plain text in its own block, then the map if board asks for it. Read the offer block for the numbered moves.';

/**
 * A result that carries an offer (P93): the JSON block of machine `fields`
 * plus `blocks` (and `board` when asked), then the offer as its own text
 * block, then the map when asked. Built from the shared `agentContext`, with
 * the P108 about (seat table and recent lines) read after any write.
 */
const offerResult = async (
  deps: McpHttpDeps,
  id: unknown,
  fields: Readonly<Record<string, unknown>>,
  turn: ReadyTurn,
  state: GameState,
  option: BoardOption,
): Promise<McpHttpResult> => {
  const seat = state.activePlayer;
  const about = await readOfferAbout(deps.store, turn, turn.invite.seats, turn.seatIndex, turn.userHash);
  const context = agentContext(offerText(state, seat, about), geometry, state, seat, option);
  const texts = context.map === undefined ? [context.offer] : [context.offer, context.map];
  const blocks = context.map === undefined ? ['offer'] : ['offer', 'map'];
  // JSON drops an undefined board, so "off" and "ascii" carry no board key.
  return toolResult(id, { ...fields, board: context.board, blocks }, false, texts);
};

const toolsList = (id: unknown): McpHttpResult =>
  json(200, {
    jsonrpc: '2.0',
    id: id ?? null,
    result: {
      tools: [
        {
          name: 'join',
          description: `Bind the agent seats reserved for you, or else the next open agent seat. Does not Start. ${STOP_CLAUSE} On a correctable error, correct once, then stop.`,
          inputSchema: { type: 'object', properties: { handle: { type: 'string' } }, required: ['handle'] },
        },
        {
          name: 'observe',
          description: `${RESULT_CLAUSE} ${STOP_CLAUSE} On a correctable error, correct once, then stop. ${BOARD_CLAUSE} ${AGENT_TEACHING_NOTE}`,
          inputSchema: {
            type: 'object',
            properties: {
              handle: { type: 'string' },
              board: BOARD_PROPERTY,
            },
            required: ['handle'],
          },
        },
        {
          name: 'move',
          description: `Apply a BYOK reply: moves are offer row indices or step objects {from, exit, count}, endTurn ends the turn, why and plan are short reasons kept in the game's record. ${BATCH_RULE} When steps remain the result also has applied and version in the JSON block, and the new offer as plain text in its own block. ${RESULT_CLAUSE} On a correctable error, correct once, then stop. ${STOP_CLAUSE} ${BOARD_CLAUSE} On move the board is of the position after the move, sent only when the result has an offer. ${AGENT_TEACHING_NOTE}`,
          inputSchema: {
            type: 'object',
            properties: {
              handle: { type: 'string' },
              moves: {
                type: 'array',
                items: {
                  oneOf: [
                    { type: 'integer', minimum: 0 },
                    {
                      type: 'object',
                      properties: {
                        from: { type: 'string' },
                        exit: { type: 'string' },
                        count: { type: 'integer', minimum: 1 },
                      },
                      required: ['from', 'exit', 'count'],
                    },
                  ],
                },
              },
              endTurn: { type: 'boolean' },
              why: { type: 'string' },
              plan: { type: 'string' },
              board: BOARD_PROPERTY,
            },
            required: ['handle', 'moves', 'endTurn'],
          },
        },
        {
          name: 'export',
          description: `The server's record of the game the handle started, the same record the game's Download log saves: its name, seats, config, every move, and the reply records you may read (your own seats' until the game is won, everyone's after). ${STOP_CLAUSE}`,
          inputSchema: { type: 'object', properties: { handle: { type: 'string' } }, required: ['handle'] },
        },
      ],
    },
  });

const toolsCall = async (
  deps: McpHttpDeps,
  id: unknown,
  params: Record<string, unknown> | undefined,
  claims: McpAccessClaims,
  accessToken: string | undefined,
): Promise<McpHttpResult> => {
  const name = params?.['name'];
  const args = asRecord(params?.['arguments']);
  const handleRaw = args?.['handle'];
  if (typeof name !== 'string' || typeof handleRaw !== 'string') {
    return toolResult(id, { error: 'bad arguments', stop: false }, true);
  }
  const token = handleOf(handleRaw);
  if (token === undefined) return toolResult(id, { error: 'bad-handle' }, true);
  const userHash = userHashFromSub(claims.sub);
  if (name === 'join') {
    const joined = await bindAgent(deps, token, userHash);
    return retarget(joined, id);
  }
  if (name === 'export') return exportGame(deps, id, token, userHash);
  if (name !== 'observe' && name !== 'move') return toolResult(id, { error: 'unknown tool', stop: false }, true);
  // Stryker disable next-line OptionalChaining -- equivalent: a missing arguments object already failed the handle check above.
  const option = boardOption(args?.['board']);
  if (option === undefined) return toolResult(id, { error: BOARD_ERROR, stop: false }, true);
  if (name === 'observe') return observe(deps, id, token, userHash, option);
  // Stryker disable next-line LogicalOperator -- equivalent: a missing arguments object already failed the handle check above.
  return move(deps, id, token, userHash, args ?? {}, accessToken, option);
};

const retarget = (result: McpHttpResult, id: unknown): McpHttpResult => {
  const parsed = asRecord(JSON.parse(result.body));
  if (parsed === undefined) return result;
  return json(result.statusCode, { ...parsed, id });
};

const loadedTurn = async (
  deps: McpHttpDeps,
  token: string,
  userHash: string,
): Promise<
  | { readonly kind: 'stop'; readonly reason: string }
  | {
      readonly kind: 'ready';
      readonly invite: InviteRecord;
      /** P108: the caller, whose other chairs read `also you` / `your owner`. */
      readonly userHash: string;
      readonly seatIndex: number;
      readonly groupHash: string;
      readonly gameNumber: string;
      readonly game: GameState;
      readonly version: number;
      readonly raw: string;
      readonly lastSubmit: LastSubmit | undefined;
      /** P96 D3: the game's name for the JSON block, when it has one. */
      readonly named: { readonly name?: string };
    }
> => {
  const seated = await seatedGame(deps, token, userHash);
  if (seated.kind === 'stop') return seated;
  const { loaded, seatIndex, located, meta } = seated;
  const position = await ensurePosition(
    onlineDeps(deps),
    located.groupHash,
    located.gameNumber,
    loaded.invite.seats,
    userHash,
  );
  if ('statusCode' in position) return { kind: 'stop', reason: 'not-started' };
  // P106: an agent holding several chairs plays whichever of them is active.
  const active = seatIndexOf(position.game);
  return {
    kind: 'ready',
    invite: loaded.invite,
    userHash,
    seatIndex: holdsAgentSeatAt(loaded.invite.seats, userHash, active) ? active : seatIndex,
    groupHash: located.groupHash,
    gameNumber: located.gameNumber,
    game: position.game,
    version: position.version,
    raw: position.raw,
    lastSubmit: position.lastSubmit,
    named: meta.name === undefined ? {} : { name: meta.name },
  };
};

/**
 * The started game the caller's agent sits in, or why it is not there:
 * `deleted` (P96 D5), `not-started`, or `not-seated`.
 */
const seatedGame = async (
  deps: McpHttpDeps,
  token: string,
  userHash: string,
): Promise<
  | { readonly kind: 'stop'; readonly reason: string }
  | {
      readonly kind: 'seated';
      readonly loaded: { readonly invite: InviteRecord; readonly raw: string };
      readonly seatIndex: number;
      readonly located: { readonly groupHash: string; readonly gameNumber: string };
      readonly meta: GameMeta;
    }
> => {
  const loaded = await readInvite(deps, token);
  if (loaded === undefined) return { kind: 'stop', reason: 'not-seated' };
  if (loaded.invite.status === 'deleted') return { kind: 'stop', reason: 'deleted' };
  if (loaded.invite.status !== 'started') return { kind: 'stop', reason: 'not-started' };
  const seatIndex = indexOfBoundAgent(loaded.invite.seats, userHash);
  if (seatIndex < 0) return { kind: 'stop', reason: 'not-seated' };
  const located = groupOf(loaded.invite);
  if (located === undefined) return { kind: 'stop', reason: 'not-started' };
  const meta = await readGameMeta(deps.store, located.groupHash, located.gameNumber);
  if (meta === undefined) return { kind: 'stop', reason: 'deleted' };
  return { kind: 'seated', loaded, seatIndex, located, meta };
};

/** P96 D3: the browser's export, built by the same builder for the agent's owner. */
const exportGame = async (
  deps: McpHttpDeps,
  id: unknown,
  token: string,
  userHash: string,
): Promise<McpHttpResult> => {
  const seated = await seatedGame(deps, token, userHash);
  if (seated.kind === 'stop') return stop(id, seated.reason);
  const { groupHash, gameNumber } = seated.located;
  const built = await buildGameExport(onlineDeps(deps), groupHash, gameNumber, userHash, seated.meta.seats);
  if ('statusCode' in built) return stop(id, 'not-started');
  return toolResult(id, built, false);
};

type ReadyTurn = Extract<Awaited<ReturnType<typeof loadedTurn>>, { readonly kind: 'ready' }>;

/** P95 D4: the summary of a finished game, read with its log. */
const summaryFor = async (
  deps: McpHttpDeps,
  turn: ReadyTurn,
  game: GameState,
): Promise<ReturnType<typeof summaryOf>> =>
  summaryOf(game, turn.invite.seats, await getObject(deps.store, gameLogKey(turn.groupHash, turn.gameNumber)));

const gameOver = async (deps: McpHttpDeps, id: unknown, turn: ReadyTurn): Promise<McpHttpResult> =>
  toolResult(id, { stop: true, reason: 'game-over', summary: await summaryFor(deps, turn, turn.game) }, false);

/** P93: `option` adds the whole board and/or its map beside the unchanged offer. */
const observe = async (
  deps: McpHttpDeps,
  id: unknown,
  token: string,
  userHash: string,
  option: BoardOption,
): Promise<McpHttpResult> => {
  const turn = await loadedTurn(deps, token, userHash);
  if (turn.kind === 'stop') return stop(id, turn.reason);
  if (turn.game.winner !== undefined) return gameOver(deps, id, turn);
  if (seatIndexOf(turn.game) !== turn.seatIndex) return stop(id, 'not-your-turn');
  const seat = turn.game.players[turn.seatIndex];
  // Stryker disable next-line ConditionalExpression -- unreachable: seatIndexOf just matched this index in players.
  if (seat === undefined) return stop(id, 'not-your-turn');
  return offerResult(deps, id, { stop: false, ...turn.named }, turn, turn.game, option);
};

interface FinishPersist {
  readonly turn: ReadyTurn;
  readonly start: GameState;
  readonly logged: readonly LoggedMove[];
  readonly version: number;
  readonly extra: string;
}

/**
 * advance-progress D3/D6: a finishing move persists through the shared
 * helper — `logged` is the prefix of moves this reply applied, the reply
 * line rides the first persist, and checkpoints carry the turn's
 * `lastSubmit`. `'lost'` is the conditional-write race the door answers
 * with its position-changed error; the ping stays with the caller, once,
 * after the final persist.
 */
const persistFinishedMove = async (
  deps: McpHttpDeps,
  finish: FinishPersist,
): Promise<GameState | 'lost'> => {
  const { turn } = finish;
  try {
    const persisted = await advanceAndPersistPosition({
      store: deps.store,
      groupHash: turn.groupHash,
      gameNumber: turn.gameNumber,
      seats: turn.invite.seats,
      heuristic: deps.heuristic,
      clock: deps.clock,
      // Stryker disable next-line ConditionalExpression -- equivalent: the false branch spreads { remainingMs: undefined }, which advanceAndPersistPosition's own spread drops (D1/D7); the defined case is the unchanged true branch.
      ...(deps.remainingMs === undefined ? {} : { remainingMs: deps.remainingMs }),
      start: finish.start,
      prefix: finish.logged,
      version: finish.version,
      previousRaw: turn.raw,
      extraLogLine: finish.extra,
      // Stryker disable next-line ConditionalExpression -- equivalent: the false branch spreads { lastSubmit: undefined }, which advanceAndPersistPosition's own spread and persistEnvelope read as absent (D4); the defined case is the unchanged true branch.
      ...(turn.lastSubmit === undefined ? {} : { lastSubmit: turn.lastSubmit }),
    });
    return persisted.game;
  } catch (error: unknown) {
    if (isPreconditionFailed(error)) return 'lost';
    if (error instanceof AdvancePersistFailed) throw error.persistError;
    throw error;
  }
};

const move = async (
  deps: McpHttpDeps,
  id: unknown,
  token: string,
  userHash: string,
  args: Record<string, unknown>,
  accessToken: string | undefined,
  option: BoardOption,
): Promise<McpHttpResult> => {
  const turn = await loadedTurn(deps, token, userHash);
  if (turn.kind === 'stop') return stop(id, turn.reason);
  if (turn.game.winner !== undefined) return gameOver(deps, id, turn);
  if (seatIndexOf(turn.game) !== turn.seatIndex) return stop(id, 'not-your-turn');
  const seat = turn.game.players[turn.seatIndex];
  // Stryker disable next-line ConditionalExpression -- unreachable: seatIndexOf just matched this index in players.
  if (seat === undefined) return stop(id, 'not-your-turn');
  const indices = replyEntries(args['moves']);
  if (indices === undefined || typeof args['endTurn'] !== 'boolean') {
    return toolResult(id, { error: 'reply is not usable', stop: false }, true);
  }
  const endTurn = args['endTurn'];
  const secrets = [token, accessToken ?? ''];
  const why = clip(redactSecrets(stringOrEmpty(args['why']), secrets));
  const plan = clip(redactSecrets(stringOrEmpty(args['plan']), secrets));
  deps.log.write('agent-move');
  if (indices.length === 0 && !endTurn && stepsRemain(turn.game)) {
    return offerResult(deps, id, { stop: false, ...turn.named }, turn, turn.game, option);
  }
  // P107 D4: the reply's time is when it arrived, before any of its moves applied.
  const receivedAt = new Date(deps.clock()).toISOString();
  const applied = applyPrefix(turn.game, indices, deps.clock);
  if (!('game' in applied)) {
    return refusalAnswer(id, applied.refusal);
  }
  const remain = stepsRemain(applied.game);
  const finish = endTurn || !remain || applied.game.winner !== undefined;
  let game = applied.game;
  const logged = [...applied.logged];
  if (finish && game.winner === undefined && String(game.activePlayer) === String(turn.game.activePlayer)) {
    const ended = applyLogged(game, endTurnMove(), deps.clock);
    logged.push(ended.entry);
    game = ended.game;
  }
  const version = turn.version + 1;
  const extra = replyLine(version, receivedAt, String(seat), {
    moves: indices,
    resolved: applied.logged.map((entry) => entry.move),
    offerVersion: turn.version,
    endTurn,
    why,
    plan,
  });
  if (finish) {
    // P95 D2: every pass-only seat and every heuristic seat after the agent,
    // checkpointed as they complete; the ping follows the final persist.
    const finalGame = await persistFinishedMove(deps, { turn, start: game, logged, version, extra });
    if (finalGame === 'lost') {
      return toolResult(id, { error: 'the position changed; observe and try once', stop: false }, true);
    }
    await ping(deps, turn.invite.seats, userHash, version, turn.groupHash, turn.gameNumber);
    if (finalGame.winner !== undefined) {
      const summary = await summaryFor(deps, turn, finalGame);
      return wonAnswer(id, version, summary, applied.matchEnded);
    }
    return toolResult(id, { applied: true, version, stop: true }, false);
  }
  const wrote = await commit(
    deps,
    turn.groupHash,
    turn.gameNumber,
    version,
    game,
    logged,
    turn.raw,
    extra,
    turn.invite.seats,
    userHash,
    turn.lastSubmit,
  );
  if (wrote === 'lost') {
    return toolResult(id, { error: 'the position changed; observe and try once', stop: false }, true);
  }
  return offerResult(deps, id, { applied: true, version, stop: false, ...turn.named }, turn, game, option);
};

const stringOrEmpty = (value: unknown): string => (typeof value === 'string' ? value : '');

/** Later entries of a reply that already set `winner`. Inclusive entry indices. */
interface PrefixMatchEnded {
  readonly entry: number;
  readonly winner: PlayerId;
  readonly ignored: readonly [number, number];
}

type ApplyPrefixResult =
  | {
      readonly game: GameState;
      readonly logged: readonly LoggedMove[];
      readonly matchEnded?: PrefixMatchEnded | undefined;
    }
  | { readonly refusal: RefusalDetail; readonly applied: number };

/** MCP is atomic: a refusal names the entry and writes nothing. A win stops the walk. */
const refusalAnswer = (id: unknown, detail: RefusalDetail): McpHttpResult => {
  const sentence = formatRefusal(detail, { kind: 'mcp' });
  return toolResult(id, { error: sentence, stop: false, refused: { ...detail, applied: 0 } }, true);
};

const wonAnswer = (
  id: unknown,
  version: number,
  summary: Awaited<ReturnType<typeof summaryFor>>,
  ended: PrefixMatchEnded | undefined,
): McpHttpResult => {
  const note = ended === undefined ? '' : formatMatchEnded(ended.entry, ended.winner, ended.ignored);
  const matchEnded =
    ended === undefined
      ? {}
      : { matchEnded: { entry: ended.entry, winner: String(ended.winner), ignored: ended.ignored } };
  return toolResult(
    id,
    { applied: true, version, stop: true, summary, ...matchEnded },
    false,
    note === '' ? [] : [note],
  );
};

const ignoredAfter = (
  entry: number,
  of: number,
  winner: PlayerId,
): PrefixMatchEnded | undefined => {
  const first = entry + 1;
  const last = of - 1;
  if (first > last) return undefined;
  return { entry, winner, ignored: [first, last] };
};

const applyPrefix = (
  state: GameState,
  indices: readonly ReplyEntry[],
  clock: () => number,
): ApplyPrefixResult => {
  const offer = rules.legalMoves(state);
  const logged: LoggedMove[] = [];
  let at = state;
  for (const [k, entry] of indices.entries()) {
    // P109 D8: an offer row (steps only; endTurn is a flag) or a step object, legal at this moment.
    const mapped = resolveEntry(offer, entry);
    if (mapped === undefined || !legalNow(at, mapped)) {
      return { refusal: explainRefusal(rules, offer, at, entry, k, indices.length), applied: k };
    }
    const applied = applyLogged(at, mapped, clock);
    at = applied.game;
    logged.push(applied.entry);
    if (at.winner !== undefined) {
      return { game: at, logged, matchEnded: ignoredAfter(k, indices.length, at.winner) };
    }
  }
  return { game: at, logged };
};


