/**
 * API Gateway HTTP event → `OnlineRequest`, and the HTTP Lambda handler over
 * `createOnlineApi`. Pure mapping; the entry file (`http.ts`) only reads env and
 * builds the leaves.
 *
 * Both payload formats are read: v2 (`requestContext.http.method`, `rawPath`,
 * `rawQueryString`) and v1 (`httpMethod`, `path`).
 */

import type {
  OnlineHeaders,
  OnlineHttpResult,
  OnlineRequest,
} from '@conquarrow/contracts';
import type { OnlineApiDeps } from './api-types';
import { createOnlineApi } from './create-online-api';
import { asRecord } from './invite-record';

/**
 * A header by name, case-insensitively (RFC 9110 §5.1). The v2 payload already
 * lowercases names; v1 (REST) keeps the client's case, e.g. `Authorization`.
 * The lowercase spelling wins when an event carries both.
 */
const headerValue = (
  headers: Record<string, unknown> | undefined,
  name: string,
): string | undefined => {
  if (headers === undefined) return undefined;
  const wanted = name.toLowerCase();
  const exact = headers[wanted];
  if (typeof exact === 'string') return exact;
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted && typeof value === 'string') return value;
  }
  return undefined;
};

const eventMethod = (event: Record<string, unknown>): 'GET' | 'POST' => {
  const ctx = asRecord(event['requestContext']);
  const http = ctx === undefined ? undefined : asRecord(ctx['http']);
  const fromCtx = http?.['method'];
  if (fromCtx === 'POST') return 'POST';
  if (typeof event['httpMethod'] === 'string' && event['httpMethod'] === 'POST') {
    return 'POST';
  }
  return 'GET';
};

const eventPath = (event: Record<string, unknown>): string => {
  const raw = event['rawPath'];
  if (typeof raw === 'string' && raw.length > 0) return raw;
  const path = event['path'];
  if (typeof path === 'string' && path.length > 0) return path;
  return '/';
};

const eventHeaders = (event: Record<string, unknown>): OnlineHeaders | undefined => {
  const raw = asRecord(event['headers']);
  const authorization = headerValue(raw, 'authorization');
  const ifMatch = headerValue(raw, 'if-match');
  if (authorization === undefined && ifMatch === undefined) return undefined;
  return {
    ...(authorization === undefined ? {} : { authorization }),
    ...(ifMatch === undefined ? {} : { ifMatch }),
  };
};

/**
 * `queryStringParameters` (both payload formats decode it the same way), or the
 * `rawQueryString` v2 carries alongside it. P49's `since` is the only reader.
 */
const eventQuery = (
  event: Record<string, unknown>,
): Readonly<Record<string, string>> | undefined => {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(asRecord(event['queryStringParameters']) ?? {})) {
    if (typeof value === 'string') out[key] = value;
  }
  const raw = event['rawQueryString'];
  if (typeof raw === 'string' && raw.length > 0) {
    for (const [key, value] of new URLSearchParams(raw)) {
      out[key] ??= value;
    }
  }
  return Object.keys(out).length === 0 ? undefined : out;
};

const eventBody = (event: Record<string, unknown>): string | undefined => {
  const body = event['body'];
  if (typeof body !== 'string') return undefined;
  if (event['isBase64Encoded'] === true) {
    const bytes = Uint8Array.from(atob(body), (ch) => ch.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  }
  return body;
};

export const toOnlineRequest = (event: unknown): OnlineRequest => {
  const rec = asRecord(event) ?? {};
  const headers = eventHeaders(rec);
  const body = eventBody(rec);
  const query = eventQuery(rec);
  return {
    method: eventMethod(rec),
    path: eventPath(rec),
    ...(headers === undefined ? {} : { headers }),
    ...(query === undefined ? {} : { query }),
    ...(body === undefined ? {} : { body }),
  };
};

/** The slice of the Lambda context the handler may read (advance-progress D7). */
export interface LambdaContextLike {
  readonly getRemainingTimeInMillis?: () => number;
}

/**
 * advance-progress D7: the one context-to-remaining-time leaf both Lambda
 * doors share. A context supplying `getRemainingTimeInMillis` yields the
 * per-invocation `remainingMs` reader; anything else means unknown (no gate).
 */
export const remainingMsOf = (
  context: LambdaContextLike | undefined,
): (() => number) | undefined => {
  const getRemainingTimeInMillis = context?.getRemainingTimeInMillis;
  return typeof getRemainingTimeInMillis === 'function'
    ? () => getRemainingTimeInMillis()
    : undefined;
};

/**
 * The HTTP Lambda handler: every event through `toOnlineRequest` into the
 * port. advance-progress D7: each invocation's deps carry `remainingMs`
 * from `remainingMsOf(context)`; absent a context it is `undefined` (no gate).
 */
export const createHttpHandler = (
  deps: OnlineApiDeps,
): ((event: unknown, context?: LambdaContextLike) => Promise<OnlineHttpResult>) => {
  return (event, context) =>
    createOnlineApi({ ...deps, remainingMs: remainingMsOf(context) }).handle(
      toOnlineRequest(event),
    );
};
