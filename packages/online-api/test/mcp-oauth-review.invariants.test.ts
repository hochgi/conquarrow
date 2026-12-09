/**
 * EARS invariants from docs/spec/mcp-oauth-review/mcp-oauth-review.md.
 * Table-driven where the invariant is a refusal set. No fast-check here.
 * DNS rebinding is the documented residual, not a pinned connect.
 *
 * @see docs/spec/mcp-oauth-review/mcp-oauth-review.md
 */

import { env } from 'node:process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ALICE } from './support';
import {
  CLOCK,
  CODE,
  MCP_AUDIENCE,
  PUBLIC_CIMD,
  USER,
  activeCode,
  callDoor,
  closeOauth,
  codeFields,
  codeKey,
  deletes,
  gets,
  httpResponse,
  puts,
  refreshFields,
  refreshIndexKey,
  refreshKey,
  seedCode,
  sha256,
  stored,
} from './mcp-oauth.support';
import {
  R_OLD,
  clientIdFor,
  expectClaimOrder,
  expectInvalidGrant,
  expectNoStore,
  expectOauth,
  expectStatus,
  postToken,
  read,
  refusedLeaf,
  rejectClaim,
  sameTokenBytes,
  seedCurrent,
} from './mcp-oauth-review.support';
import { openOauth } from './mcp-oauth.support';

afterEach(closeOauth);

describe('mcp-oauth-review invariants', () => {
  it('1. POST /token responds Cache-Control no-store', async () => {
    const rig = openOauth();
    seedCurrent(rig);
    const settled = await postToken(rig, refreshFields(R_OLD));
    expectNoStore(settled.result);
  });

  it('2. POST /token responds Pragma no-cache', async () => {
    const rig = openOauth();
    const settled = await postToken(rig, '{');
    expect(settled.result?.headers && header(settled.result.headers, 'pragma')).toBe('no-cache');
  });

  it('3. cache headers apply to every token outcome', async () => {
    const rig = openOauth();
    seedCode(rig, CODE, activeCode());
    const cases = [
      codeFields(),
      codeFields({ code: 'missing' }),
      refreshFields(R_OLD),
      refreshFields('missing'),
      '{',
      refreshFields(R_OLD, { resource: 'https://evil.example' }, []),
      { grant_type: 'password' },
    ];
    for (const body of cases) {
      const settled = await postToken(rig, body);
      expectNoStore(settled.result);
    }
  });

  it('4. non-token responses are not given token cache headers', async () => {
    const rig = openOauth();
    const settled = await callDoor(rig, {
      method: 'GET',
      path: '/.well-known/oauth-authorization-server',
    });
    expect(settled.result?.statusCode).toBe(200);
    expect(header(settled.result?.headers ?? {}, 'cache-control')).not.toBe('no-store');
    expect(header(settled.result?.headers ?? {}, 'pragma')).not.toBe('no-cache');
  });

  it('5. refresh grant failures are invalid_grant, not unauthorized', async () => {
    const rig = openOauth();
    const settled = await postToken(rig, refreshFields(R_OLD));
    expectInvalidGrant(settled);
    expect(settled.result?.statusCode).not.toBe(401);
  });

  it('6. missing or wrong-type refresh_token stays invalid_request', async () => {
    const rig = openOauth();
    const missing = await postToken(rig, { grant_type: 'refresh_token' });
    const typed = await postToken(rig, { grant_type: 'refresh_token', refresh_token: false });
    expectOauth(missing, 400, 'invalid_request');
    expectOauth(typed, 400, 'invalid_request');
  });

  it('7. wrong resource is invalid_target; omitted and matching resource proceed', async () => {
    const wrong = openOauth();
    seedCurrent(wrong);
    const bad = await postToken(wrong, refreshFields(R_OLD, { resource: 'https://nope.example' }, []));
    expectOauth(bad, 400, 'invalid_target');
    await wrong.close();
    const omitted = openOauth();
    seedCurrent(omitted);
    expect((await postToken(omitted, refreshFields(R_OLD))).result?.statusCode).toBe(200);
    await omitted.close();
    const matching = openOauth();
    seedCurrent(matching);
    expect(
      (await postToken(matching, refreshFields(R_OLD, { resource: MCP_AUDIENCE }, []))).result?.statusCode,
    ).toBe(200);
  });

  it('8. refresh claim puts the per-user key with ifMatch userRaw', async () => {
    const rig = openOauth();
    const seeded = seedCurrent(rig);
    const settled = await postToken(rig, refreshFields(R_OLD));
    expect(settled.result?.statusCode).toBe(200);
    expect(puts(rig)[0]).toMatchObject({ key: seeded.key, ifMatch: seeded.userRaw });
  });

  it('9. PreconditionFailed on the claim is invalid_grant', async () => {
    const rig = openOauth();
    const seeded = seedCurrent(rig);
    rejectClaim(rig, seeded.key);
    expectInvalidGrant(await postToken(rig, refreshFields(R_OLD)));
  });

  it('10. only the claimant writes the new index and deletes the old index', async () => {
    const rig = openOauth();
    seedCurrent(rig);
    const [left, right] = await Promise.all([
      postToken(rig, refreshFields(R_OLD)),
      postToken(rig, refreshFields(R_OLD)),
    ]);
    const wins = [left, right].filter((item) => item.result?.statusCode === 200);
    expect(wins).toHaveLength(1);
    expect(puts(rig).filter((put) => put.key.startsWith('conquarrow/oauth/refresh-index/'))).toHaveLength(1);
    expect(deletes(rig).filter((key) => key.startsWith('conquarrow/oauth/refresh-index/'))).toHaveLength(1);
  });

  it('11. order is claim per-user, then write new index, then delete old index', async () => {
    const rig = openOauth();
    const seeded = seedCurrent(rig);
    const settled = await postToken(rig, refreshFields(R_OLD));
    const next = (stored(rig, seeded.key) as { hash?: string }).hash ?? '';
    expectClaimOrder(rig, seeded.userRaw, seeded.digest, tokenOf(settled) || digestToken(next));
  });

  it('12. concurrent refresh yields one 200 and one invalid_grant', async () => {
    const rig = openOauth();
    seedCurrent(rig);
    const [left, right] = await Promise.all([
      postToken(rig, refreshFields(R_OLD)),
      postToken(rig, refreshFields(R_OLD)),
    ]);
    const codes = [left.result?.statusCode, right.result?.statusCode].sort();
    expect(codes).toEqual([200, 400]);
    expectInvalidGrant(left.result?.statusCode === 400 ? left : right);
  });

  it('13. the loser writes no second refresh-index', async () => {
    const rig = openOauth();
    seedCurrent(rig);
    await Promise.all([postToken(rig, refreshFields(R_OLD)), postToken(rig, refreshFields(R_OLD))]);
    expect(indexes(rig)).toHaveLength(1);
  });

  it('14. a failed claim writes and deletes no index', async () => {
    const rig = openOauth();
    const seeded = seedCurrent(rig);
    rejectClaim(rig, seeded.key);
    await postToken(rig, refreshFields(R_OLD));
    expect(puts(rig).some((put) => put.key.startsWith('conquarrow/oauth/refresh-index/'))).toBe(false);
    expect(deletes(rig)).toEqual([]);
  });

  it('15. a failed new-index write does not delete the old index', async () => {
    const rig = openOauth();
    const seeded = seedCurrent(rig);
    rig.storeMock.probe
      .on('put')
      .filter((call) => call.args[0].startsWith('conquarrow/oauth/refresh-index/'), 'new index')
      .once()
      .reject(new Error('injected'));
    await postToken(rig, refreshFields(R_OLD));
    expect(deletes(rig)).not.toContain(refreshIndexKey(seeded.digest));
    expect(rig.data.has(refreshIndexKey(seeded.digest))).toBe(true);
  });

  it('16. equal digests do not delete the newly written index', async () => {
    const rig = openOauth({ randomBytes: sameTokenBytes(R_OLD) });
    seedCurrent(rig);
    await postToken(rig, refreshFields(R_OLD));
    expect(deletes(rig)).not.toContain(refreshIndexKey(sha256(R_OLD)));
    expect(stored(rig, refreshIndexKey(sha256(R_OLD)))).toEqual({ key: refreshKey(USER) });
  });

  it('17. ObjectStore gains no method', () => {
    const source = read('packages/online-api/src/api-types.ts');
    const face = source.slice(source.indexOf('export interface ObjectStore'), source.indexOf('export type HeuristicChooser'));
    expect(face).toContain('get:');
    expect(face).toContain('put:');
    expect(face).toContain('delete:');
    expect(face).toContain('listPrefix:');
    expect(face.match(/readonly \w+:/g)).toEqual([
      'readonly get:',
      'readonly put:',
      'readonly delete:',
      'readonly listPrefix:',
    ]);
  });

  it('18. tests do not import test-kit into the rules core', () => {
    const banned = ['packages/contracts', 'packages/rules-core', 'packages/geometry-tiling'];
    for (const dir of banned) {
      expect(read(`${dir}/package.json`)).not.toContain('@hochgi/test-kit');
    }
  });

  it('19. exchangeCode reads the old per-user hash before overwrite', async () => {
    const rig = openOauth();
    seedCode(rig, CODE, activeCode());
    await postToken(rig, codeFields());
    expect(gets(rig)).toContain(refreshKey(USER));
  });

  it('20. exchangeCode removes a different old digest', async () => {
    const rig = openOauth();
    const seeded = seedCurrent(rig);
    seedCode(rig, CODE, activeCode());
    await postToken(rig, codeFields());
    expect(deletes(rig)).toContain(refreshIndexKey(seeded.digest));
    expect(rig.data.has(refreshIndexKey(seeded.digest))).toBe(false);
  });

  it('21. refresh rotation leaves no orphaned old index', async () => {
    const rig = openOauth();
    const seeded = seedCurrent(rig);
    await postToken(rig, refreshFields(R_OLD));
    expect(rig.data.has(refreshIndexKey(seeded.digest))).toBe(false);
    expect(indexes(rig)).toHaveLength(1);
  });

  it('22. S3 lifecycle expires tickets, codes, and refresh-index', () => {
    const bucket = matchBucket();
    expect(days(bucket, 'conquarrow/oauth/tickets/')).toBe(1);
    expect(days(bucket, 'conquarrow/oauth/codes/')).toBe(1);
    expect(days(bucket, 'conquarrow/oauth/refresh-index/')).toBe(31);
  });

  it('23. per-user mcp-refresh.json has no lifecycle rule', () => {
    expect(matchBucket()).not.toContain('mcp-refresh.json');
  });

  it('24. refused hosts include localhost, private, link-local, and not-an-ip', async () => {
    for (const host of ['localhost', 'foo.local', '0.0.0.0', '127.0.0.1', '10.0.0.1']) {
      const rig = openOauth();
      const settled = await callDoor(rig, {
        method: 'GET',
        path: '/authorize',
        query: {
          response_type: 'code',
          client_id: clientIdFor(host),
          redirect_uri: 'http://127.0.0.1:9/callback',
          code_challenge: 'c',
          code_challenge_method: 'S256',
          resource: MCP_AUDIENCE,
        },
      });
      expectStatus(settled, 400, 'invalid_client');
      rig.metadata.probe.on('fetch').expect.neverCalled();
      await rig.close();
    }
    await refusedLeaf('not-an-ip');
  });

  it('25. blocked v4 ranges are refused', async () => {
    for (const address of ['0.1.2.3', '10.1.2.3', '100.64.0.1', '127.0.0.2', '169.254.1.1', '172.16.0.1', '192.0.0.8', '192.168.0.1', '198.18.0.1', '224.0.0.1', '240.0.0.1']) {
      await refusedLeaf(address);
    }
  });

  it('26. blocked v6 ranges are refused', async () => {
    for (const address of ['::', '::1', '::ffff:127.0.0.1', '64:ff9b::1', '2002::1', 'fc00::1', 'fe80::1', 'ff00::1']) {
      await refusedLeaf(address);
    }
  });

  it('27. mapped, compatible, NAT64, and 6to4 forms do not bypass the check', async () => {
    for (const address of ['::ffff:10.0.0.1', '0:0:0:0:0:ffff:7f00:1', '::127.0.0.1', '64:ff9b::7f00:1', '2002::1']) {
      await refusedLeaf(address);
    }
  });

  it('28. lexical and resolved checks both refuse a private address', async () => {
    const rig = openOauth();
    const lexical = await callDoor(rig, {
      method: 'GET',
      path: '/authorize',
      query: {
        response_type: 'code',
        client_id: clientIdFor('100.64.0.1'),
        redirect_uri: 'http://127.0.0.1:9/callback',
        code_challenge: 'c',
        code_challenge_method: 'S256',
        resource: MCP_AUDIENCE,
      },
    });
    expectStatus(lexical, 400, 'invalid_client');
    rig.metadata.probe.on('fetch').expect.neverCalled();
    await refusedLeaf('100.64.0.1');
  });

  it('29. DNS pinning is not claimed; connect-time addresses are the residual', () => {
    const scenarios = read('docs/spec/mcp-oauth-review/SCENARIOS.md');
    expect(scenarios).toMatch(/DNS rebinding/);
    expect(scenarios).toMatch(/known residual/);
    expect(scenarios).not.toMatch(/rebinding is closed/i);
  });

  it('30. the DNS rebinding residual is documented in scenarios, the packet, and the backlog', () => {
    for (const path of [
      'docs/spec/mcp-oauth-review/SCENARIOS.md',
      'docs/design/packets/P116-mcp-oauth-review-followups.md',
      'docs/design/backlog.md',
    ]) {
      const text = read(path);
      expect(text, path).toMatch(/DNS rebinding/i);
      expect(text, path).toMatch(/known residual/i);
    }
  });

  it('31. cimdFetchImpl has no Stryker disable', () => {
    expect(read('packages/online-api/src/mcp-lambda.ts')).not.toMatch(/cimdFetchImpl[\s\S]{0,80}Stryker disable|Stryker disable[\s\S]{0,120}cimdFetchImpl/);
    expect(read('packages/online-api/src/mcp-lambda.ts')).not.toContain('Stryker disable');
  });

  it('32. resolveCimdHost has no Stryker disable', () => {
    expect(read('packages/online-api/src/mcp-lambda.ts')).not.toContain('Stryker disable');
  });

  it('33. lookup is called with all true', async () => {
    const { createRig } = await import('@hochgi/test-kit');
    const { createProbedMock } = await import('@hochgi/test-kit-mock');
    const { createProductionResolveCimdHost } = await import('../src/mcp-lambda');
    const rig = createRig();
    try {
      const lookup = rig.attach(
        createProbedMock<{
          lookup(hostname: string, options: { readonly all: true }): Promise<readonly { address: string }[]>;
        }>({ harness: rig, methods: ['lookup'] }),
      );
      lookup.probe.on('lookup').always().answer([{ address: '8.8.8.8' }]);
      await createProductionResolveCimdHost((hostname, options) => lookup.adapter.lookup(hostname, options))('H1');
      expect(lookup.probe.on('lookup').calls[0]?.args[1]).toEqual({ all: true });
    } finally {
      await rig.close();
    }
  });

  it('34. lookup records are mapped to address strings', async () => {
    const { createRig } = await import('@hochgi/test-kit');
    const { createProbedMock } = await import('@hochgi/test-kit-mock');
    const { createProductionResolveCimdHost } = await import('../src/mcp-lambda');
    const rig = createRig();
    try {
      const lookup = rig.attach(
        createProbedMock<{
          lookup(hostname: string, options: { readonly all: true }): Promise<readonly { address: string }[]>;
        }>({ harness: rig, methods: ['lookup'] }),
      );
      lookup.probe.on('lookup').always().answer([{ address: '8.8.8.8' }, { address: '1.1.1.1' }]);
      await expect(
        createProductionResolveCimdHost((hostname, options) => lookup.adapter.lookup(hostname, options))('H1'),
      ).resolves.toEqual([
        '8.8.8.8',
        '1.1.1.1',
      ]);
    } finally {
      await rig.close();
    }
  });

  it('35. metadata.fetch calls cimd.fetch', async () => {
    const { createCimdMetadataFetch } = await import('../src/mcp-lambda');
    const seen: string[] = [];
    const metadata = createCimdMetadataFetch({
      fetch: (url) => {
        seen.push(url);
        return Promise.resolve('doc');
      },
    });
    await expect(metadata.fetch(PUBLIC_CIMD)).resolves.toBe('doc');
    expect(seen).toEqual([PUBLIC_CIMD]);
  });

  it('36. fetchImpl receives redirect manual, method GET, and the signal', async () => {
    const { createRig } = await import('@hochgi/test-kit');
    const { createProbedMock } = await import('@hochgi/test-kit-mock');
    const { createProductionCimdFetchImpl } = await import('../src/mcp-lambda');
    const rig = createRig();
    try {
      const http = rig.attach(
        createProbedMock<{
          fetch(url: string, init: { method: 'GET'; redirect: 'manual'; signal: { aborted: boolean } }): Promise<ReturnType<typeof httpResponse>>;
        }>({ harness: rig, methods: ['fetch'] }),
      );
      http.probe.on('fetch').always().answer(httpResponse(200, null));
      const signal = { aborted: false, addEventListener: () => undefined, removeEventListener: () => undefined };
      await createProductionCimdFetchImpl((url, init) => http.adapter.fetch(url, init))(PUBLIC_CIMD, {
        method: 'GET',
        redirect: 'manual',
        signal,
      });
      expect(http.probe.on('fetch').calls[0]?.args[1]).toMatchObject({
        method: 'GET',
        redirect: 'manual',
        signal,
      });
    } finally {
      await rig.close();
    }
  });

  it('37. loadCode conditional disables on challenge, redirect, clientId, and exp are gone', () => {
    const source = read('packages/online-api/src/mcp-door.ts');
    expect(source).not.toContain('a non-string challenge still fails');
    expect(source).not.toContain('a non-string redirect still fails');
    expect(source).not.toContain('a non-string clientId still fails');
    expect(source).not.toContain('a non-number code exp still fails');
  });

  it('38. valid code wrong-type rows are invalid_grant', async () => {
    for (const [field, value] of [
      ['sub', 3],
      ['challenge', 3],
      ['redirect', false],
      ['clientId', 3],
      ['exp', 'soon'],
    ] as const) {
      const rig = openOauth();
      const raw = activeCode(CLOCK + 60_000, { [field]: value });
      rig.data.set(codeKey(CODE), raw);
      const settled = await postToken(rig, codeFields());
      expectInvalidGrant(settled);
      expect(rig.data.get(codeKey(CODE))).toBe(raw);
      await rig.close();
    }
  });

  it('39. a valid code redeems, including valid sub challenge redirect clientId and exp', async () => {
    const rig = openOauth();
    seedCode(rig, CODE, activeCode());
    const settled = await postToken(rig, codeFields());
    expect(settled.result?.statusCode).toBe(200);
    expect(rig.data.has(codeKey(CODE))).toBe(false);
    expect(stored(rig, refreshKey(USER))).toMatchObject({ sub: ALICE.sub });
  });

  it('40. mcp-lambda gains no Stryker suppression', () => {
    expect(read('packages/online-api/src/mcp-lambda.ts')).not.toContain('Stryker disable');
  });

  it('41. P116 status says awaiting review', () => {
    expect(read('docs/design/packets/P116-mcp-oauth-review-followups.md')).toMatch(/awaiting review/);
    expect(read('docs/design/02-work-packets.md')).toMatch(/P116[\s\S]{0,400}awaiting review/);
    expect(read('docs/spec/mcp-oauth-review/mcp-oauth-review.md')).toMatch(/awaiting review/);
  });

  it('42. current oauth prose does not contradict refresh invalid_grant', () => {
    const oauth = read('docs/spec/mcp-oauth/mcp-oauth.md');
    const diagram = read('docs/spec/mcp-oauth/SCENARIOS.md');
    const refresh = diagram.slice(diagram.indexOf('## 5.'));
    const remote = read('docs/spec/remote-agent-mcp/remote-agent-mcp.md');
    const remoteDiagram = read('docs/spec/remote-agent-mcp/SCENARIOS.md');
    const rotation = remoteDiagram.slice(remoteDiagram.indexOf('## 3. Refresh rotation'));
    expect(oauth).not.toContain('refresh-token mismatch / expiry / corrupt / missing');
    expect(refresh).not.toContain('401 invalid_token');
    expect(remote).not.toContain('The previous refresh token is then 401');
    expect(rotation).not.toContain('Mcp-->>IDE: 401');
    expect(read('docs/spec/remote-agent-mcp/remote-agent-mcp.edge-cases.feature')).not.toContain(
      'previous refresh token is 401',
    );
  });

  it('43. McpJwtSecret has MinLength 1 and a constraint description', () => {
    const param = read('infra/template.yaml').slice(
      read('infra/template.yaml').indexOf('  McpJwtSecret:'),
      read('infra/template.yaml').indexOf('  McpGoogleClientId:'),
    );
    expect(param).toContain('MinLength: 1');
    expect(param).toMatch(/ConstraintDescription:\s*\S/);
    expect(param).toContain('NoEcho: true');
  });

  it('44. MatchBucket lifecycle rules match the packet', () => {
    const bucket = matchBucket();
    expect(bucket).toContain('LifecycleConfiguration:');
    expect(days(bucket, 'conquarrow/oauth/tickets/')).toBe(1);
    expect(days(bucket, 'conquarrow/oauth/codes/')).toBe(1);
    expect(days(bucket, 'conquarrow/oauth/refresh-index/')).toBe(31);
  });

  it('45. docs name the lifecycle, the DNS residual, and no accidental placeholder', () => {
    const packet = read('docs/design/packets/P116-mcp-oauth-review-followups.md');
    expect(packet).toMatch(/LifecycleConfiguration|refresh-index/);
    expect(read('docs/design/backlog.md')).toMatch(/known residual/);
    for (const path of [
      'docs/spec/mcp-oauth-review/mcp-oauth-review.md',
      'docs/spec/mcp-oauth-review/SCENARIOS.md',
      'docs/design/packets/P116-mcp-oauth-review-followups.md',
    ]) {
      expect(read(path), path).not.toMatch(/\bTBD\b|\bTODO\b|lorem ipsum/);
    }
  });
});

describe('runtime whitespace rejection remains', () => {
  it('a whitespace MCP_JWT_SECRET still fails closed', async () => {
    const saved = env['MCP_JWT_SECRET'];
    env['MCP_JWT_SECRET'] = '   ';
    vi.resetModules();
    try {
      const { handler } = await import('../src/mcp-lambda');
      await expect(handler({ rawPath: '/.well-known/oauth-authorization-server' })).rejects.toThrow(
        'MCP_JWT_SECRET is required',
      );
    } finally {
      if (saved === undefined) delete env['MCP_JWT_SECRET'];
      else env['MCP_JWT_SECRET'] = saved;
    }
  });
});

const header = (headers: Readonly<Record<string, string>>, name: string): string | undefined => {
  const want = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === want) return value;
  }
  return undefined;
};

const indexes = (rig: ReturnType<typeof openOauth>): readonly string[] =>
  [...rig.data.keys()].filter((key) => key.startsWith('conquarrow/oauth/refresh-index/')).sort();

const tokenOf = (settled: { result?: { body: string } }): string => {
  try {
    const body = JSON.parse(settled.result?.body ?? '{}') as { refresh_token?: string };
    return body.refresh_token ?? '';
  } catch {
    return '';
  }
};

const digestToken = (hash: string): string => hash;

const matchBucket = (): string => {
  const source = read('infra/template.yaml');
  return source.slice(source.indexOf('  MatchBucket:'), source.indexOf('  HttpApi:'));
};

const days = (block: string, prefix: string): number | undefined => {
  const at = block.indexOf(prefix);
  if (at < 0) return undefined;
  const match = /ExpirationInDays:\s*(\d+)/.exec(block.slice(at));
  return match?.[1] === undefined ? undefined : Number(match[1]);
};
