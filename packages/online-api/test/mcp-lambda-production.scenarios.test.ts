/**
 * docs/spec/mcp-oauth-review/SCENARIOS.md diagram 5. Component is the
 * mcp-lambda CIMD composition. Probe injected lookup and fetch. No DNS.
 *
 * @see docs/spec/mcp-oauth-review/SCENARIOS.md
 */

import { createRig, type Rig } from '@hochgi/test-kit';
import { createProbedMock, type ProbedMock } from '@hochgi/test-kit-mock';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createCimdFetch, type CimdFetchInit, type CimdFetchResponse } from '../src/cimd-fetch';
import {
  createCimdMetadataFetch,
  createMcpCimdWiring,
  createProductionCimdFetchImpl,
  createProductionResolveCimdHost,
  type CimdDnsLookup,
  type ProductionCimdHttp,
} from '../src/mcp-lambda';
import { CIMD_MAX_BYTES, CIMD_TIMEOUT_MS, PUBLIC_CIMD, httpResponse, textBody } from './mcp-oauth.support';

let rig: Rig;

beforeEach(() => {
  rig = createRig();
});

afterEach(async () => {
  await rig.close();
});

const attachLookup = (host: Rig): ProbedMock<CimdDnsLookup> => {
  const lookup = host.attach(createProbedMock<CimdDnsLookup>({ harness: host, methods: ['lookup'] }));
  lookup.probe.on('lookup').always().reject(new Error('unprogrammed lookup'));
  return lookup;
};

const attachHttp = (host: Rig): ProbedMock<ProductionCimdHttp> => {
  const http = host.attach(createProbedMock<ProductionCimdHttp>({ harness: host, methods: ['fetch'] }));
  http.probe.on('fetch').always().reject(new Error('unprogrammed fetch'));
  return http;
};

describe('SCENARIOS.md 5 — production CIMD wiring', () => {
  it('composition builds resolveCimdHost, cimdFetchImpl, createCimdFetch, and metadata.fetch', async () => {
    const lookup = attachLookup(rig);
    const http = attachHttp(rig);
    lookup.probe.on('lookup').always().answer([{ address: '8.8.8.8' }, { address: '1.1.1.1' }]);
    http.probe
      .on('fetch')
      .always()
      .answerWith(() => httpResponse(200, textBody('{"client_id":"x"}')));

    const wiring = createMcpCimdWiring({
      lookup: (hostname, options) => lookup.adapter.lookup(hostname, options),
      fetch: (url, init) => http.adapter.fetch(url, init),
    });
    const leaf = createCimdFetch({
      fetchImpl: wiring.fetchImpl,
      resolveHost: wiring.resolveHost,
      timeoutMs: CIMD_TIMEOUT_MS,
      maxBytes: CIMD_MAX_BYTES,
    });

    await expect(wiring.metadata.fetch(PUBLIC_CIMD)).resolves.toBe('{"client_id":"x"}');
    expect(lookup.probe.on('lookup').calls.map((call) => call.args)).toEqual([
      ['metadata.example', { all: true }],
    ]);
    expect(http.probe.on('fetch').calls.map((call) => call.args[0])).toEqual([PUBLIC_CIMD]);
    const init = http.probe.on('fetch').calls[0]?.args[1];
    expect(init?.method).toBe('GET');
    expect(init?.redirect).toBe('manual');
    expect(init?.signal).toBeDefined();
    await expect(leaf.fetch(PUBLIC_CIMD)).resolves.toBe('{"client_id":"x"}');
  });

  it('resolveCimdHost calls lookup with all true and maps addresses', async () => {
    const lookup = attachLookup(rig);
    lookup.probe.on('lookup').always().answer([{ address: '8.8.8.8' }, { address: '2606:4700:4700::1111' }]);

    const resolve = createProductionResolveCimdHost((hostname, options) => lookup.adapter.lookup(hostname, options));
    await expect(resolve('metadata.example')).resolves.toEqual(['8.8.8.8', '2606:4700:4700::1111']);

    expect(lookup.probe.on('lookup').calls.map((call) => call.args)).toEqual([
      ['metadata.example', { all: true }],
    ]);
  });

  it('cimdFetchImpl forwards method GET, redirect manual, and the signal', async () => {
    const http = attachHttp(rig);
    http.probe.on('fetch').always().answer(httpResponse(200, textBody('ok')));
    const signal: CimdFetchInit['signal'] = {
      aborted: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };

    const fetchImpl = createProductionCimdFetchImpl((url, init) => http.adapter.fetch(url, init));
    const response: CimdFetchResponse = await fetchImpl(PUBLIC_CIMD, {
      method: 'GET',
      redirect: 'manual',
      signal,
    });

    expect(response.status).toBe(200);
    expect(http.probe.on('fetch').calls.map((call) => call.args)).toEqual([
      [PUBLIC_CIMD, { method: 'GET', redirect: 'manual', signal }],
    ]);
  });

  it('metadata.fetch calls cimd.fetch and returns that body', async () => {
    const seen: string[] = [];
    const metadata = createCimdMetadataFetch({
      fetch: (url) => {
        seen.push(url);
        return Promise.resolve('leaf-body');
      },
    });

    await expect(metadata.fetch(PUBLIC_CIMD)).resolves.toBe('leaf-body');
    expect(seen).toEqual([PUBLIC_CIMD]);
  });
});
