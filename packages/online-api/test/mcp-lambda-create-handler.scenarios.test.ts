/**
 * Production `createHandler` wiring through `metadata`, `CimdFetch`, `fetch`,
 * `resolveHost`, `lookup`, `ObjectStore`. External leaves are injected.
 */

import { createRig } from '@hochgi/test-kit';
import { createProbedMock } from '@hochgi/test-kit-mock';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CimdFetchInit } from '../src/cimd-fetch';
import { MCP_AUDIENCE } from '../src/mcp-http';
import type { ProductionCimdHttp, CimdDnsLookup } from '../src/mcp-lambda';
import { httpResponse, textBody } from './mcp-oauth.support';
import { env } from 'node:process';

const CLIENT_ID = 'https://metadata.example/client.json';
const REDIRECT = 'http://127.0.0.1:61762/callback';

let closeRig: (() => Promise<void>) | undefined;

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.resetModules();
  await closeRig?.();
  closeRig = undefined;
  delete env['MCP_JWT_SECRET'];
});

describe('createHandler production CIMD wiring', () => {
  it('/authorize reaches injected lookup + fetch + metadata + CimdFetch, GET redirect=manual signal', async () => {
    const rig = createRig();
    closeRig = () => rig.close();
    const lookup = rig.attach(createProbedMock<CimdDnsLookup>({ harness: rig, methods: ['lookup'] }));
    const http = rig.attach(createProbedMock<ProductionCimdHttp>({ harness: rig, methods: ['fetch'] }));
    lookup.probe.on('lookup').always().answer([{ address: '8.8.8.8' }]);
    http.probe
      .on('fetch')
      .always()
      .answerWith(() =>
        httpResponse(
          200,
          textBody(JSON.stringify({ client_id: CLIENT_ID, redirect_uris: [REDIRECT] })),
        ),
      );

    const stores: string[] = [];
    const puts: string[] = [];
    const store = {
      get: () => undefined,
      put: (key: string, body: string) => {
        puts.push(`${key}:${body}`);
        return Promise.resolve();
      },
      delete: () => Promise.resolve(),
      listPrefix: () => [],
    };

    vi.resetModules();
    vi.doMock('node:dns/promises', () => ({
      lookup: (hostname: string, options: { readonly all: true }) => lookup.adapter.lookup(hostname, options),
    }));
    vi.doMock('../src/s3-store', () => ({
      createS3Store: () => {
        stores.push('createS3Store');
        return store;
      },
    }));

    const receivedInits: { readonly method: string | undefined; readonly redirect: string | undefined; readonly hasSignal: boolean }[] = [];
    vi.stubGlobal(
      'fetch',
      (_url: string, init?: { readonly method?: string; readonly redirect?: string; readonly signal?: CimdFetchInit['signal'] }) => {
        const forwarded: CimdFetchInit = {
          method: 'GET',
          redirect: 'manual',
          signal:
            init?.signal ??
            ({ aborted: false, addEventListener: () => undefined, removeEventListener: () => undefined } satisfies CimdFetchInit['signal']),
        };
        receivedInits.push({ method: init?.method, redirect: init?.redirect, hasSignal: init?.signal !== undefined });
        return http.adapter.fetch(_url, forwarded);
      },
    );

    env['MCP_JWT_SECRET'] = 'present-secret';
    const { createHandler } = await import('../src/mcp-lambda');
    const handler = createHandler();
    const result = await handler({
      requestContext: { http: { method: 'GET' } },
      rawPath: '/authorize',
      queryStringParameters: {
        response_type: 'code',
        client_id: CLIENT_ID,
        redirect_uri: REDIRECT,
        code_challenge: 'challenge',
        code_challenge_method: 'S256',
        resource: MCP_AUDIENCE,
      },
    });

    expect(result.statusCode, result.body).toBe(200);
    expect(result.body).toContain('Continue to 127.0.0.1');
    expect(lookup.probe.on('lookup').calls.map((call) => call.args)).toEqual([['metadata.example', { all: true }]]);
    expect(http.probe.on('fetch').calls.map((call) => call.args[0])).toEqual([CLIENT_ID]);
    const init = http.probe.on('fetch').calls[0]?.args[1];
    expect(init?.method).toBe('GET');
    expect(init?.redirect).toBe('manual');
    expect(init?.signal).toBeDefined();
    expect(receivedInits[0]).toEqual({ method: 'GET', redirect: 'manual', hasSignal: true });
    expect(puts.some((entry) => entry.startsWith('conquarrow/oauth/tickets/'))).toBe(true);
    expect(stores).toContain('createS3Store');
  });
});
