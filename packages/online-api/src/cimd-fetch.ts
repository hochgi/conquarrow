/**
 * Hardened CIMD fetch leaf (P115). SSRF, redirect, timeout, and byte-cap
 * checks live here. `/authorize` maps any rejection to 400 `invalid_client`.
 * One `timeoutMs` covers DNS, the HTTP exchange, and the body read.
 *
 * A resolved value that is not a valid IP (`not-an-ip`) is not on the
 * `isRefusedMetadataHost` list. It is unverifiable, so the leaf rejects it
 * and does not fetch. Online BSSN, recorded in the P115 packet.
 *
 * @see docs/spec/mcp-oauth/SCENARIOS.md diagram 6
 * @see docs/design/packets/P115-mcp-oauth-conformance-hardening.md
 */

import { isIP } from 'node:net';
import { isRefusedMetadataHost } from './mcp-door';

/** Online BSSN. Abort a CIMD fetch after this many milliseconds. */
export const CIMD_TIMEOUT_MS = 5_000;

/** Online BSSN. Reject a CIMD body larger than this. */
export const CIMD_MAX_BYTES = 64 * 1024;

/**
 * Leaf refusal. A phase-2 skeleton throws plain `Error('not implemented')`,
 * so a test that only asserts `.toThrow()` would go green without the check.
 */
export class CimdFetchRejected extends Error {
  constructor(message = 'cimd fetch rejected') {
    super(message);
    this.name = 'CimdFetchRejected';
  }
}

/** The abort handle the leaf passes to `fetchImpl`. Not the DOM `AbortSignal`. */
export interface CimdAbortSignal {
  readonly aborted: boolean;
  addEventListener(type: 'abort', listener: () => void): void;
  removeEventListener(type: 'abort', listener: () => void): void;
}

/** What diagram 6's HttpFetch receives. `redirect` is manual; the signal aborts at `timeoutMs`. */
export interface CimdFetchInit {
  readonly method: 'GET';
  readonly redirect: 'manual';
  readonly signal: CimdAbortSignal;
}

export interface CimdHeaders {
  get(name: string): string | null;
}

export interface CimdReadResult {
  readonly done: boolean;
  readonly value?: Uint8Array;
}

export interface CimdBodyReader {
  read(): Promise<CimdReadResult>;
  cancel(): Promise<void>;
}

export interface CimdBody {
  getReader(): CimdBodyReader;
}

export interface CimdFetchResponse {
  readonly status: number;
  readonly headers: CimdHeaders;
  readonly body: CimdBody | null;
}

/** Injected HTTP. Tests probe this; production passes `fetch`. */
export interface CimdHttpFetch {
  fetch(url: string, init: CimdFetchInit): Promise<CimdFetchResponse>;
}

/** Injected DNS. Production uses `dns.lookup(hostname, { all: true })`. */
export interface CimdHostResolver {
  resolveHost(hostname: string): Promise<readonly string[]>;
}

export interface CimdFetchDeps {
  readonly fetchImpl: CimdHttpFetch['fetch'];
  readonly resolveHost: CimdHostResolver['resolveHost'];
  readonly timeoutMs: number;
  readonly maxBytes: number;
}

export interface CimdFetch {
  fetch(url: string): Promise<string>;
}

const httpsHostname = (raw: string): string | undefined => {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' ? url.hostname : undefined;
  }
  // Stryker disable next-line BlockStatement -- invariant 7: a URL the constructor rejects is not https; an emptied catch still returns undefined and the fetch is refused before resolve
  catch {
    return undefined;
  }
};

/** Refused, or not a real IP — an unverifiable address must not be fetched. */
const addressBlocked = (address: string): boolean =>
  isIP(address) === 0 || isRefusedMetadataHost(address);

const rejected = (error: unknown): CimdFetchRejected =>
  error instanceof CimdFetchRejected ? error : new CimdFetchRejected();

/** One budget. The timer starts before `work`; a late rejection stays handled. */
const raceTimeout = <T>(work: () => Promise<T>, timeoutMs: number, onTimeout: () => void): Promise<T> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      onTimeout();
      reject(new CimdFetchRejected());
    }, timeoutMs);
    work().then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(rejected(error));
      },
    );
  });

const declaredTooLarge = (headers: CimdHeaders, maxBytes: number): boolean => {
  const raw = headers.get('content-length');
  if (raw === null || !/^\d+$/.test(raw.trim())) return false;
  return Number(raw) > maxBytes;
};

const decode = (chunks: readonly Uint8Array[], total: number): string => {
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
};

const readCapped = async (
  body: CimdBody | null,
  maxBytes: number,
  signal: CimdAbortSignal,
): Promise<string> => {
  if (body === null) return '';
  const reader = body.getReader();
  const onAbort = (): void => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener('abort', onAbort);
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      const value = next.value;
      if (value === undefined) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new CimdFetchRejected();
      }
      chunks.push(value);
    }
    return decode(chunks, total);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
};

const loadCimd = async (
  deps: CimdFetchDeps,
  rawUrl: string,
  hostname: string,
  signal: CimdAbortSignal,
): Promise<string> => {
  const addresses = await deps.resolveHost(hostname);
  if (addresses.some(addressBlocked)) throw new CimdFetchRejected();
  const response = await deps.fetchImpl(rawUrl, {
    method: 'GET',
    redirect: 'manual',
    signal,
  });
  if (response.status < 200 || response.status >= 300) throw new CimdFetchRejected();
  if (declaredTooLarge(response.headers, deps.maxBytes)) throw new CimdFetchRejected();
  return readCapped(response.body, deps.maxBytes, signal);
};

const fetchCimd = async (deps: CimdFetchDeps, rawUrl: string): Promise<string> => {
  const hostname = httpsHostname(rawUrl);
  if (hostname === undefined || isRefusedMetadataHost(hostname)) {
    throw new CimdFetchRejected();
  }
  const controller = new AbortController();
  try {
    return await raceTimeout(
      () => loadCimd(deps, rawUrl, hostname, controller.signal),
      deps.timeoutMs,
      // Stryker disable next-line BlockStatement -- invariant 7: a timeout rejection is caught below, and that catch also controller.abort()s, so the signal is aborted either way
      () => {
        controller.abort();
      },
    );
  } catch (error) {
    controller.abort();
    throw rejected(error);
  }
};

export const createCimdFetch = (deps: CimdFetchDeps): CimdFetch => ({
  fetch: (url) => fetchCimd(deps, url),
});
