/**
 * Pins for CIMD fetch mutants: race settlement, decimal Content-Length,
 * status boundaries, and multi-chunk bodies.
 *
 * @see docs/spec/mcp-oauth/SCENARIOS.md diagram 6
 */

import { afterEach, describe, expect, it } from 'vitest';
import { CimdFetchRejected, type CimdAbortSignal } from '../src/cimd-fetch';
import {
  PUBLIC_CIMD,
  bodyOf,
  callLeaf,
  closeOauth,
  fetchInits,
  httpResponse,
  openCimdRig,
  programHttp,
  programResolve,
  textBody,
  type LeafSettled,
} from './mcp-oauth.support';

afterEach(closeOauth);

const within = (work: Promise<LeafSettled>, ms: number): Promise<LeafSettled | 'hung'> =>
  Promise.race([
    work,
    new Promise<'hung'>((resolve) => {
      setTimeout(() => {
        resolve('hung');
      }, ms);
    }),
  ]);

describe('CIMD fetch mutation pins', () => {
  it('a fetch rejection is CimdFetchRejected and does not hang', async () => {
    const edge = openCimdRig({ timeoutMs: 5_000 });
    programResolve(edge, ['8.8.8.8']);
    edge.http.probe.on('fetch').always().reject(new Error('connection reset'));

    const settled = await within(callLeaf(edge.leaf, PUBLIC_CIMD), 200);

    expect(settled).not.toBe('hung');
    expect(settled === 'hung' ? undefined : settled.error).toBeInstanceOf(CimdFetchRejected);
    expect(edge.http.probe.on('fetch').calls).toHaveLength(1);
  });

  it('a fast success does not abort after timeoutMs', async () => {
    const edge = openCimdRig({ timeoutMs: 30 });
    programResolve(edge, ['8.8.8.8']);
    programHttp(edge, httpResponse(200, textBody('ok')));

    const settled = await callLeaf(edge.leaf, PUBLIC_CIMD);
    const signal = fetchInits(edge)[0]?.signal;
    expect(settled.body).toBe('ok');
    expect(signal?.aborted).toBe(false);
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 50);
    });
    expect(signal?.aborted).toBe(false);
  });

  it('a parked fetch aborts the signal and rejects', async () => {
    const edge = openCimdRig({ timeoutMs: 20 });
    programResolve(edge, ['8.8.8.8']);
    edge.http.probe.on('fetch').always().answerWith(() => new Promise(() => undefined));

    const pending = callLeaf(edge.leaf, PUBLIC_CIMD);
    await Promise.resolve();
    const signal = fetchInits(edge)[0]?.signal;
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 40);
    });
    expect(signal?.aborted).toBe(true);
    const settled = await within(pending, 200);
    expect(settled === 'hung' ? undefined : settled.error).toBeInstanceOf(CimdFetchRejected);
  });

  it.each([199, 300, 301, 404])('status %i is rejected', async (status) => {
    const edge = openCimdRig();
    programResolve(edge, ['8.8.8.8']);
    programHttp(edge, httpResponse(status, textBody('no')));
    const settled = await callLeaf(edge.leaf, PUBLIC_CIMD);
    expect(settled.error).toBeInstanceOf(CimdFetchRejected);
    expect(settled.body).toBeUndefined();
  });

  it('Content-Length equal to maxBytes is accepted', async () => {
    const edge = openCimdRig({ maxBytes: 4 });
    programResolve(edge, ['8.8.8.8']);
    programHttp(edge, httpResponse(200, textBody('abcd'), { 'content-length': '4' }));
    expect((await callLeaf(edge.leaf, PUBLIC_CIMD)).body).toBe('abcd');
  });

  it('a spaced decimal Content-Length over the cap is rejected', async () => {
    const edge = openCimdRig({ maxBytes: 4 });
    programResolve(edge, ['8.8.8.8']);
    programHttp(edge, httpResponse(200, textBody('abcd'), { 'content-length': '  9' }));
    expect((await callLeaf(edge.leaf, PUBLIC_CIMD)).error).toBeInstanceOf(CimdFetchRejected);
  });

  it('a non-decimal Content-Length is not treated as oversized', async () => {
    const edge = openCimdRig({ maxBytes: 4 });
    programResolve(edge, ['8.8.8.8']);
    programHttp(edge, httpResponse(200, textBody('ab'), { 'content-length': '0x10' }));
    expect((await callLeaf(edge.leaf, PUBLIC_CIMD)).body).toBe('ab');
  });

  it('Infinity is not a decimal Content-Length', async () => {
    const edge = openCimdRig({ maxBytes: 4 });
    programResolve(edge, ['8.8.8.8']);
    programHttp(edge, httpResponse(200, textBody('ab'), { 'content-length': 'Infinity' }));
    expect((await callLeaf(edge.leaf, PUBLIC_CIMD)).body).toBe('ab');
  });

  it('two chunks are concatenated in order', async () => {
    const edge = openCimdRig();
    programResolve(edge, ['8.8.8.8']);
    programHttp(
      edge,
      httpResponse(200, bodyOf([
        Uint8Array.from([97, 98]),
        Uint8Array.from([99, 100]),
      ])),
    );
    expect((await callLeaf(edge.leaf, PUBLIC_CIMD)).body).toBe('abcd');
  });

  it('a null body under the cap is empty text', async () => {
    const edge = openCimdRig();
    programResolve(edge, ['8.8.8.8']);
    programHttp(edge, httpResponse(200, null));
    expect((await callLeaf(edge.leaf, PUBLIC_CIMD)).body).toBe('');
  });

  it('a chunk without bytes is skipped', async () => {
    const edge = openCimdRig();
    programResolve(edge, ['8.8.8.8']);
    programHttp(edge, httpResponse(200, {
      getReader: () => ({
        read: (() => {
          const steps = [{ done: false }, { done: false, value: Uint8Array.from([97]) }, { done: true }];
          return () => Promise.resolve(steps.shift() ?? { done: true });
        })(),
        cancel: () => Promise.resolve(),
      }),
    }));
    expect((await callLeaf(edge.leaf, PUBLIC_CIMD)).body).toBe('a');
  });

  it('a zero-length chunk does not change the text', async () => {
    const edge = openCimdRig();
    programResolve(edge, ['8.8.8.8']);
    programHttp(
      edge,
      httpResponse(200, bodyOf([
        new Uint8Array(0),
        Uint8Array.from([97]),
      ])),
    );
    expect((await callLeaf(edge.leaf, PUBLIC_CIMD)).body).toBe('a');
  });

  it('a malformed URL rejects before resolve', async () => {
    const edge = openCimdRig();
    const settled = await callLeaf(edge.leaf, 'https://[not a host]/client.json');
    expect(settled.error).toBeInstanceOf(CimdFetchRejected);
    edge.resolver.probe.on('resolveHost').expect.neverCalled();
  });

  it('a timeout removes the abort listener readCapped added', async () => {
    const edge = openCimdRig({ timeoutMs: 25 });
    programResolve(edge, ['8.8.8.8']);
    const added: Array<() => void> = [];
    const removed: Array<() => void> = [];
    let resolveRead: ((result: { done: true }) => void) | undefined;
    let cancels = 0;
    edge.http.probe.on('fetch').always().answerWith((call) => {
      watchAbort(call.args[1].signal, added, removed);
      return Promise.resolve(
        httpResponse(200, {
          getReader: () => ({
            read: () =>
              new Promise((resolve) => {
                resolveRead = resolve;
              }),
            cancel: () => {
              cancels += 1;
              resolveRead?.({ done: true });
              return Promise.resolve();
            },
          }),
        }),
      );
    });

    const settled = await within(callLeaf(edge.leaf, PUBLIC_CIMD), 200);

    expect(settled).not.toBe('hung');
    expect(settled === 'hung' ? undefined : settled.error).toBeInstanceOf(CimdFetchRejected);
    expect(settled === 'hung' ? undefined : settled.body).toBeUndefined();
    expect(fetchInits(edge)[0]?.signal.aborted).toBe(true);
    expect(cancels).toBe(1);
    await Promise.resolve();
    expect(added).toHaveLength(1);
    expect(removed).toEqual(added);
  });
});

const watchAbort = (
  signal: CimdAbortSignal,
  added: Array<() => void>,
  removed: Array<() => void>,
): void => {
  const add = signal.addEventListener.bind(signal);
  const remove = signal.removeEventListener.bind(signal);
  signal.addEventListener = (type, listener) => {
    added.push(listener);
    add(type, listener);
  };
  signal.removeEventListener = (type, listener) => {
    removed.push(listener);
    remove(type, listener);
  };
};
