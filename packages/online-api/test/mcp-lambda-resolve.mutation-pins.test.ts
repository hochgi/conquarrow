/**
 * Pins production `resolveCimdHost`. The lookup is mocked; no DNS.
 *
 * @see docs/spec/mcp-oauth-review/SCENARIOS.md diagram 5
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

const { lookupMock } = vi.hoisted(() => ({
  lookupMock: vi.fn((_hostname: string, _options: { readonly all: true }) =>
    Promise.resolve([{ address: '8.8.8.8' }, { address: '1.1.1.1' }]),
  ),
}));

vi.mock('node:dns/promises', () => ({
  lookup: lookupMock,
}));

import { resolveCimdHost } from '../src/mcp-lambda';

describe('production resolveCimdHost', () => {
  afterEach(() => {
    lookupMock.mockClear();
  });

  it('calls lookup with all true and maps records to addresses', async () => {
    await expect(resolveCimdHost('metadata.example')).resolves.toEqual(['8.8.8.8', '1.1.1.1']);
    expect(lookupMock).toHaveBeenCalledTimes(1);
    expect(lookupMock).toHaveBeenCalledWith('metadata.example', { all: true });
  });
});
