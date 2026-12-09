/**
 * Leaf half of docs/spec/mcp-oauth/mcp-oauth.edge-cases.feature —
 * "CIMD fetch uses manual redirects" and "Resolved address is checked".
 *
 * `not-an-ip` is not on the refusal list (`isRefusedMetadataHost` is false).
 * The leaf rejects it as unverifiable and does not fetch. Online BSSN, pinned
 * below; the weaker resolver-ran test stays so the outline row is not dropped.
 *
 * @see docs/spec/mcp-oauth/mcp-oauth.edge-cases.feature
 */

import { afterEach, describe, expect, it } from 'vitest';
import { CimdFetchRejected } from '../src/cimd-fetch';
import {
  CIMD_MAX_BYTES,
  CIMD_TIMEOUT_MS,
  PUBLIC_CIMD,
  callLeaf,
  closeOauth,
  fetchInits,
  httpResponse,
  openCimdRig,
  programHttp,
  programResolve,
  textBody,
} from './mcp-oauth.support';

afterEach(closeOauth);

const REFUSED = new Set([
  '127.0.0.1',
  '10.0.0.1',
  '172.16.0.1',
  '172.31.255.255',
  '192.168.1.1',
  '169.254.1.1',
  '169.254.169.254',
  '0.0.0.0',
  '::1',
  '::',
  'fe80::1',
  'fc00::1',
  'fd00::1',
  '::ffff:127.0.0.1',
  '::ffff:10.0.0.1',
  '::ffff:a00:1',
]);

const lexical = [
  'http://metadata.example/client.json',
  'https://127.0.0.1/client.json',
  'https://10.0.0.1/client.json',
  'https://192.168.1.1/client.json',
  'https://169.254.169.254/latest',
  'https://0.0.0.0/client.json',
  'https://[::1]/client.json',
  'https://[::]/client.json',
  'https://[fe80::1]/client.json',
  'https://[fc00::1]/client.json',
  'https://x.local/client.json',
  'not-a-url',
];

describe('CIMD fetch hardening', () => {
  it('CIMD fetch uses manual redirects, timeout, byte cap, and https only', async () => {
    const edge = openCimdRig({ timeoutMs: 20, maxBytes: 4 });
    programResolve(edge, ['8.8.8.8']);
    programHttp(edge, httpResponse(200, textBody('ok')));

    const ok = await callLeaf(edge.leaf, PUBLIC_CIMD);
    expect(ok.body).toBe('ok');
    expect(fetchInits(edge)[0]?.redirect).toBe('manual');
    expect(fetchInits(edge)[0]?.signal).toBeDefined();

    edge.http.probe.clearCalls();
    edge.http.probe.on('fetch').always().answerWith(() => new Promise(() => undefined));
    const pending = callLeaf(edge.leaf, PUBLIC_CIMD);
    await Promise.resolve();
    const signal = fetchInits(edge)[0]?.signal;
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 40);
    });
    expect(signal?.aborted).toBe(true);
    expect((await pending).error).toBeInstanceOf(CimdFetchRejected);

    const capped = openCimdRig({ maxBytes: 4 });
    programResolve(capped, ['8.8.8.8']);
    programHttp(capped, httpResponse(200, textBody('12345')));
    expect((await callLeaf(capped.leaf, PUBLIC_CIMD)).error).toBeInstanceOf(CimdFetchRejected);
    await capped.close();

    const under = openCimdRig({ maxBytes: 4 });
    programResolve(under, ['8.8.8.8']);
    programHttp(under, httpResponse(200, textBody('1234')));
    expect((await callLeaf(under.leaf, PUBLIC_CIMD)).body).toBe('1234');
    await under.close();

    const missing = openCimdRig();
    programResolve(missing, ['8.8.8.8']);
    programHttp(missing, httpResponse(404, textBody('no')));
    expect((await callLeaf(missing.leaf, PUBLIC_CIMD)).error).toBeInstanceOf(CimdFetchRejected);
    await missing.close();

    for (const url of lexical) {
      const refused = openCimdRig();
      const settled = await callLeaf(refused.leaf, url);
      expect(settled.error, url).toBeInstanceOf(CimdFetchRejected);
      refused.resolver.probe.on('resolveHost').expect.neverCalled();
      refused.http.probe.on('fetch').expect.neverCalled();
      await refused.close();
    }

    const redirect = openCimdRig();
    programResolve(redirect, ['8.8.8.8']);
    programHttp(redirect, httpResponse(301, null, { location: 'https://evil.example/x' }));
    expect((await callLeaf(redirect.leaf, PUBLIC_CIMD)).error).toBeInstanceOf(CimdFetchRejected);
    expect(redirect.http.probe.on('fetch').calls.map((call) => call.args[0])).toEqual([PUBLIC_CIMD]);
    await redirect.close();
    expect(CIMD_TIMEOUT_MS).toBe(5_000);
    expect(CIMD_MAX_BYTES).toBe(65_536);
  });

  it.each([
    '127.0.0.1',
    '10.0.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '8.8.8.8, 10.0.0.1',
    '::1',
    'fe80::1',
    'fc00::1',
    '::ffff:10.0.0.1',
    '::ffff:a00:1',
  ])('resolved %s is refused before HTTP', async (addresses) => {
    const edge = openCimdRig();
    const list = addresses.split(',').map((item) => item.trim());
    programResolve(edge, list);

    const settled = await callLeaf(edge.leaf, PUBLIC_CIMD);

    expect(list.some((item) => REFUSED.has(item))).toBe(true);
    expect(settled.error).toBeInstanceOf(CimdFetchRejected);
    edge.http.probe.on('fetch').expect.neverCalled();
  });

  it('resolved not-an-ip is rejected as unverifiable and is not fetched', async () => {
    const edge = openCimdRig();
    programResolve(edge, ['not-an-ip']);

    const settled = await callLeaf(edge.leaf, PUBLIC_CIMD);

    expect(settled.error).toBeInstanceOf(CimdFetchRejected);
    edge.http.probe.on('fetch').expect.neverCalled();
  });

  it('resolved not-an-ip is unspecified by the refusal list; resolver still runs', async () => {
    const edge = openCimdRig();
    programResolve(edge, ['not-an-ip']);

    const settled = await callLeaf(edge.leaf, PUBLIC_CIMD);

    expect(edge.resolver.probe.on('resolveHost').calls).toHaveLength(1);
    expect(settled.error === undefined || settled.error instanceof CimdFetchRejected || settled.body !== undefined).toBe(
      true,
    );
    expect(REFUSED.has('not-an-ip')).toBe(false);
  });

  it('an empty resolved-address list is refused before HTTP', async () => {
    const edge = openCimdRig();
    programResolve(edge, []);
    programHttp(edge, httpResponse(200, textBody('public')));

    const settled = await callLeaf(edge.leaf, PUBLIC_CIMD);

    expect(settled.error).toBeInstanceOf(CimdFetchRejected);
    edge.http.probe.on('fetch').expect.neverCalled();
  });

  it('allowed public addresses are fetched', async () => {
    for (const address of ['8.8.8.8', '2606:4700:4700::1111']) {
      const edge = openCimdRig();
      programResolve(edge, [address]);
      programHttp(edge, httpResponse(200, textBody('public')));
      const settled = await callLeaf(edge.leaf, PUBLIC_CIMD);
      expect(settled.body, address).toBe('public');
      expect(edge.http.probe.on('fetch').calls, address).toHaveLength(1);
      await edge.close();
    }
  });

  it('resolver rejection rejects the fetch', async () => {
    const edge = openCimdRig();
    edge.resolver.probe.on('resolveHost').once().reject(new Error('ENOTFOUND'));

    const settled = await callLeaf(edge.leaf, PUBLIC_CIMD);

    expect(settled.error).toBeInstanceOf(CimdFetchRejected);
    edge.http.probe.on('fetch').expect.neverCalled();
  });
});
