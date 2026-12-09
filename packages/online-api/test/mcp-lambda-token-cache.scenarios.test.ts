import { afterEach, describe, expect, it, vi } from 'vitest';
import { env } from 'node:process';
import type { McpHttpResult } from '../src/mcp-http';

afterEach(() => {
  vi.resetModules();
  vi.unstubAllGlobals();
  delete env['MCP_JWT_SECRET'];
});

const eventFor = (method: 'GET' | 'POST' | 'DELETE', path: string): unknown => ({
  requestContext: { http: { method } },
  rawPath: path,
  body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: 'x' }),
});

const tokenEvent = eventFor('POST', '/token');

const result = (statusCode = 200, body = '{}'): McpHttpResult => ({
  statusCode,
  headers: { 'content-type': 'application/json', 'cache-control': 'must-override', pragma: 'must-override' },
  body,
});

const loadMcp = async (handleMcpHttp: () => Promise<McpHttpResult>) => {
  vi.resetModules();
  vi.doMock('../src/mcp-door', () => ({ handleMcpHttp }));
  env['MCP_JWT_SECRET'] = 'present-secret';
  return import('../src/mcp-lambda');
};

describe('mcp-lambda /token-only cache wrapper', () => {
  it('POST /token returned responses get Cache-Control + Pragma', async () => {
    const { handler } = await loadMcp(() => Promise.resolve(result(400, '{"error":"invalid_grant"}')));

    const out = await handler(tokenEvent);

    expect(out.headers['cache-control']).toBe('no-store');
    expect(out.headers['pragma']).toBe('no-cache');
    expect(out.statusCode).toBe(400);
    expect(out.body).toBe('{"error":"invalid_grant"}');
  });

  it('POST /token rejected calls get cache + internal_error', async () => {
    const { handler } = await loadMcp(() => Promise.reject(new Error('injected token failure')));

    const out = await handler(tokenEvent);

    expect(out.headers['cache-control']).toBe('no-store');
    expect(out.headers['pragma']).toBe('no-cache');
    expect(out.statusCode).toBe(500);
    expect(JSON.parse(out.body)).toEqual({ error: 'internal_error' });
  });

  it.each([
    ['GET /token', eventFor('GET', '/token')],
    ['DELETE /token', eventFor('DELETE', '/token')],
    ['POST /nope', eventFor('POST', '/nope')],
    ['GET /nope', eventFor('GET', '/nope')],
    ['POST /conquarrow', eventFor('POST', '/conquarrow')],
    ['GET /conquarrow', eventFor('GET', '/conquarrow')],
  ] as const)('non-token %s is unchanged', async (_name, event) => {
    const { handler } = await loadMcp(() => Promise.resolve(result()));

    const out = await handler(event);

    expect(out.headers['cache-control']).toBe('must-override');
    expect(out.headers['pragma']).toBe('must-override');
  });

  it('non-token rejected calls still propagate and are not cache-converted', async () => {
    const { handler } = await loadMcp(() => Promise.reject(new Error('non-token failure')));

    await expect(handler(eventFor('POST', '/nope'))).rejects.toThrow('non-token failure');
  });

  it('built handler + production leaves are created once and reused', async () => {
    let created = 0;
    let calls = 0;
    vi.resetModules();
    vi.doMock('../src/mcp-door', () => ({
      handleMcpHttp: () => {
        calls += 1;
        return Promise.resolve(result());
      },
    }));
    vi.doMock('../src/entry-env', async () => {
      const actual = await vi.importActual<typeof import('../src/entry-env')>('../src/entry-env');
      return {
        readEntryEnv: (envArg: { readonly [key: string]: string | undefined }) => {
          created += 1;
          return actual.readEntryEnv(envArg);
        },
      };
    });
    env['MCP_JWT_SECRET'] = 'present-secret';
    const { handler } = await import('../src/mcp-lambda');

    await handler(eventFor('GET', '/nope'));
    await handler(eventFor('POST', '/nope'));

    expect(created).toBe(1);
    expect(calls).toBe(2);
  });

  it('POST /token construction rejection returns cache + internal_error', async () => {
    vi.resetModules();
    vi.doMock('../src/mcp-door', () => ({ handleMcpHttp: () => Promise.resolve(result()) }));
    delete env['MCP_JWT_SECRET'];
    const { handler } = await import('../src/mcp-lambda');

    const out = await handler(tokenEvent);

    expect(out.statusCode).toBe(500);
    expect(JSON.parse(out.body)).toEqual({ error: 'internal_error' });
    expect(out.headers['cache-control']).toBe('no-store');
    expect(out.headers['pragma']).toBe('no-cache');
  });

  it('POST /token event conversion rejection returns cache + internal_error', async () => {
    let called = false;
    vi.resetModules();
    vi.doMock('../src/mcp-door', () => ({
      handleMcpHttp: () => {
        called = true;
        return Promise.resolve(result());
      },
    }));
    vi.doMock('../src/s3-store', () => ({
      createS3Store: () => ({ get: () => undefined, put: () => undefined, delete: () => undefined, listPrefix: () => [] }),
    }));
    env['MCP_JWT_SECRET'] = 'present-secret';
    const { handler } = await import('../src/mcp-lambda');

    const out = await handler({
      requestContext: { http: { method: 'POST' } },
      rawPath: '/token',
      body: '!',
      isBase64Encoded: true,
    });

    expect(out.statusCode).toBe(500);
    expect(JSON.parse(out.body)).toEqual({ error: 'internal_error' });
    expect(out.headers['cache-control']).toBe('no-store');
    expect(out.headers['pragma']).toBe('no-cache');
    expect(called).toBe(false);
  });
});
