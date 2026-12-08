/**
 * docs/spec/mcp-oauth/SCENARIOS.md diagram 6 — one test per alt.
 * Component is `createCimdFetch`. Probed leaves are `resolveHost` and `fetchImpl`.
 * Invariant 7's abort is the whole fetch, not only `fetchImpl`.
 *
 * @see docs/spec/mcp-oauth/SCENARIOS.md
 */

import { afterEach, describe, expect, it } from 'vitest';
import { CimdFetchRejected, type CimdBody } from '../src/cimd-fetch';
import {
  CIMD_MAX_BYTES,
  CIMD_TIMEOUT_MS,
  HANG_BOUND_MS,
  PUBLIC_CIMD,
  bodyOf,
  callLeaf,
  closeOauth,
  fetchInits,
  httpResponse,
  openCimdRig,
  programHttp,
  programResolve,
  raceProductionTimer,
  textBody,
  watchScheduledTimeouts,
  type CimdRig,
  type LeafSettled,
  type ProductionRace,
} from './mcp-oauth.support';

afterEach(closeOauth);

const expectRejected = (error: unknown): void => {
  expect(error).toBeInstanceOf(CimdFetchRejected);
};

const allowed = (edge: CimdRig): void => {
  programResolve(edge, ['8.8.8.8']);
};

describe('SCENARIOS.md 6 — hardened CIMD fetch', () => {
  it('alt URL invalid, not https, or lexical refused host: reject, no resolve, no HTTP', async () => {
    const edge = openCimdRig();

    const settled = await callLeaf(edge.leaf, 'http://metadata.example/client.json');

    expectRejected(settled.error);
    edge.resolver.probe.on('resolveHost').expect.neverCalled();
    edge.http.probe.on('fetch').expect.neverCalled();
  });

  it('alt resolver rejects: reject, no HTTP', async () => {
    const edge = openCimdRig();
    edge.resolver.probe.on('resolveHost').once().reject(new Error('dns failure'));

    const settled = await callLeaf(edge.leaf, PUBLIC_CIMD);

    expectRejected(settled.error);
    expect(edge.resolver.probe.on('resolveHost').calls.map((call) => call.args[0])).toEqual([
      'metadata.example',
    ]);
    edge.http.probe.on('fetch').expect.neverCalled();
  });

  it('alt any address refused: reject, no HTTP', async () => {
    const edge = openCimdRig();
    programResolve(edge, ['8.8.8.8', '10.0.0.1']);

    const settled = await callLeaf(edge.leaf, PUBLIC_CIMD);

    expectRejected(settled.error);
    edge.http.probe.on('fetch').expect.neverCalled();
  });

  it('alt redirect response: reject, Location not followed', async () => {
    const edge = openCimdRig();
    allowed(edge);
    programHttp(edge, httpResponse(302, null, { location: 'https://evil.example/stolen' }));

    const settled = await callLeaf(edge.leaf, PUBLIC_CIMD);

    expectRejected(settled.error);
    const calls = edge.http.probe.on('fetch').calls;
    expect(calls).toHaveLength(1);
    expect(calls[0]?.args[0]).toBe(PUBLIC_CIMD);
    expect(fetchInits(edge)[0]?.redirect).toBe('manual');
    expect(calls.map((call) => call.args[0])).not.toContain('https://evil.example/stolen');
  });

  it('alt non-2xx: reject', async () => {
    const edge = openCimdRig();
    allowed(edge);
    programHttp(edge, httpResponse(404, textBody('missing')));

    const settled = await callLeaf(edge.leaf, PUBLIC_CIMD);

    expectRejected(settled.error);
    expect(edge.http.probe.on('fetch').calls).toHaveLength(1);
    expect(settled.body).toBeUndefined();
  });

  it('alt timeout: fetch signal aborts after timeoutMs', async () => {
    const edge = openCimdRig({ timeoutMs: 25 });
    allowed(edge);
    edge.http.probe.on('fetch').always().answerWith(
      () => new Promise(() => undefined),
    );

    const pending = callLeaf(edge.leaf, PUBLIC_CIMD);
    await Promise.resolve();
    expect(edge.http.probe.on('fetch').calls).toHaveLength(1);
    const signal = fetchInits(edge)[0]?.signal;
    expect(signal?.aborted).toBe(false);
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 40);
    });

    expect(signal?.aborted).toBe(true);
    const settled = await pending;
    expectRejected(settled.error);
  });

  it('alt Content-Length over maxBytes: reject without reading the body', async () => {
    const edge = openCimdRig({ maxBytes: 8 });
    allowed(edge);
    let reads = 0;
    programHttp(
      edge,
      httpResponse(
        200,
        {
          getReader: () => ({
            read: () => {
              reads += 1;
              return Promise.resolve({ done: true });
            },
            cancel: () => Promise.resolve(),
          }),
        },
        { 'content-length': String(CIMD_MAX_BYTES + 1) },
      ),
    );

    const settled = await callLeaf(edge.leaf, PUBLIC_CIMD);

    expectRejected(settled.error);
    expect(reads).toBe(0);
    expect(fetchInits(edge)[0]?.redirect).toBe('manual');
  });

  it('alt streamed body over maxBytes: cancel reader and reject', async () => {
    const edge = openCimdRig({ maxBytes: 4 });
    allowed(edge);
    let cancelled = false;
    programHttp(
      edge,
      httpResponse(200, bodyOf([Uint8Array.from([1, 2, 3, 4, 5])], () => {
        cancelled = true;
      })),
    );

    const settled = await callLeaf(edge.leaf, PUBLIC_CIMD);

    expectRejected(settled.error);
    expect(cancelled).toBe(true);
  });

  it('alt body at or under maxBytes: GET redirect=manual, return the text', async () => {
    const edge = openCimdRig();
    allowed(edge);
    programHttp(edge, httpResponse(200, textBody('{"client_id":"ok"}')));

    const settled = await callLeaf(edge.leaf, PUBLIC_CIMD);

    expect(settled.error).toBeUndefined();
    expect(settled.body).toBe('{"client_id":"ok"}');
    const init = fetchInits(edge)[0];
    expect(init?.method).toBe('GET');
    expect(init?.redirect).toBe('manual');
    expect(init?.signal.aborted).toBe(false);
    expect(edge.resolver.probe.on('resolveHost').calls[0]?.args[0]).toBe('metadata.example');
    expect(CIMD_TIMEOUT_MS).toBe(5_000);
    expect(CIMD_MAX_BYTES).toBe(65_536);
  });
});

const never = <T>(): Promise<T> => new Promise(() => undefined);

interface RejectionEvents {
  on(event: 'unhandledRejection', listener: (reason: unknown) => void): void;
  off(event: 'unhandledRejection', listener: (reason: unknown) => void): void;
}

const rejectionEvents = (): RejectionEvents =>
  (globalThis as unknown as { readonly process: RejectionEvents }).process;

const expectProductionTimeout = (
  raced: ProductionRace<LeafSettled>,
  timeoutMs: number,
  scheduled: readonly number[],
): LeafSettled => {
  expect(scheduled, 'production schedules setTimeout(timeoutMs), not a shorter timer').toEqual([timeoutMs]);
  expect(
    raced.via,
    `production timeoutMs=${String(timeoutMs)} did not fire; harness won at ${String(raced.elapsed)}ms`,
  ).toBe('production');
  expect(raced.elapsed).toBeLessThan(HANG_BOUND_MS);
  expect(raced.value?.error).toBeInstanceOf(CimdFetchRejected);
  expect(raced.value?.body).toBeUndefined();
  if (raced.value === undefined) throw new Error('production race missing value');
  return raced.value;
};

describe('SCENARIOS.md 6 timeout — whole operation, not only fetchImpl', () => {
  it('alt timeout: stalled DNS rejects after timeoutMs and does not fetch', async () => {
    const timeoutMs = 25;
    const edge = openCimdRig({ timeoutMs });
    edge.resolver.probe.on('resolveHost').always().answerWith(() => never());
    programHttp(edge, httpResponse(200, textBody('programmed-but-not-fetched')));

    const watch = watchScheduledTimeouts();
    const started = performance.now();
    const pending = callLeaf(edge.leaf, PUBLIC_CIMD);
    const scheduled = [...watch.delays];
    watch.restore();
    const raced = await raceProductionTimer(pending, started);

    expectProductionTimeout(raced, timeoutMs, scheduled);
    expect(edge.resolver.probe.on('resolveHost').calls.map((call) => call.args[0])).toEqual([
      'metadata.example',
    ]);
    expect(fetchInits(edge)).toEqual([]);
    edge.http.probe.on('fetch').expect.neverCalled();
  });

  it('alt timeout: stalled response body aborts, cancels the reader, and returns no body', async () => {
    const timeoutMs = 25;
    const edge = openCimdRig({ timeoutMs });
    allowed(edge);
    let cancels = 0;
    const body: CimdBody = {
      getReader: () => ({
        read: () => never(),
        cancel: () => {
          cancels += 1;
          return Promise.resolve();
        },
      }),
    };
    programHttp(edge, httpResponse(200, body));

    const watch = watchScheduledTimeouts();
    const started = performance.now();
    const pending = callLeaf(edge.leaf, PUBLIC_CIMD);
    const scheduled = [...watch.delays];
    watch.restore();
    await Promise.resolve();
    expect(edge.http.probe.on('fetch').calls).toHaveLength(1);
    const signal = fetchInits(edge)[0]?.signal;
    expect(signal?.aborted).toBe(false);
    const raced = await raceProductionTimer(pending, started);

    expectProductionTimeout(raced, timeoutMs, scheduled);
    expect(fetchInits(edge)[0]?.method).toBe('GET');
    expect(fetchInits(edge)[0]?.redirect).toBe('manual');
    expect(fetchInits(edge)[0]?.signal.aborted).toBe(true);
    expect(cancels).toBe(1);
    expect(edge.http.probe.on('fetch').calls.map((call) => call.args[0])).toEqual([PUBLIC_CIMD]);
  });

  it('a body read rejection after timeout is not unhandled', async () => {
    const timeoutMs = 25;
    const edge = openCimdRig({ timeoutMs });
    allowed(edge);
    let rejectRead: (error: unknown) => void = () => undefined;
    let cancels = 0;
    const body: CimdBody = {
      getReader: () => ({
        read: () =>
          new Promise((_resolve, reject) => {
            rejectRead = reject;
          }),
        cancel: () => {
          cancels += 1;
          return Promise.resolve();
        },
      }),
    };
    programHttp(edge, httpResponse(200, body));
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    rejectionEvents().on('unhandledRejection', onUnhandled);
    const watch = watchScheduledTimeouts();
    try {
      const started = performance.now();
      const pending = callLeaf(edge.leaf, PUBLIC_CIMD);
      const scheduled = [...watch.delays];
      watch.restore();
      const raced = await raceProductionTimer(pending, started);

      expectProductionTimeout(raced, timeoutMs, scheduled);
      expect(cancels).toBe(1);
      rejectRead(new Error('body read failed after timeout'));
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 20);
      });
      expect(unhandled).toEqual([]);
    } finally {
      watch.restore();
      rejectionEvents().off('unhandledRejection', onUnhandled);
    }
  });

  it('a fetch rejection after timeout is not unhandled', async () => {
    const timeoutMs = 25;
    const edge = openCimdRig({ timeoutMs });
    allowed(edge);
    let rejectFetch: (error: unknown) => void = () => undefined;
    edge.http.probe.on('fetch').always().answerWith(
      () =>
        new Promise((_resolve, reject) => {
          rejectFetch = reject;
        }),
    );
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    rejectionEvents().on('unhandledRejection', onUnhandled);
    const watch = watchScheduledTimeouts();
    try {
      const started = performance.now();
      const pending = callLeaf(edge.leaf, PUBLIC_CIMD);
      const scheduled = [...watch.delays];
      watch.restore();
      await Promise.resolve();
      const signal = fetchInits(edge)[0]?.signal;
      const raced = await raceProductionTimer(pending, started);

      expectProductionTimeout(raced, timeoutMs, scheduled);
      expect(signal?.aborted).toBe(true);
      rejectFetch(new Error('connection reset after timeout'));
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 20);
      });
      expect(unhandled).toEqual([]);
    } finally {
      watch.restore();
      rejectionEvents().off('unhandledRejection', onUnhandled);
    }
  });
});
