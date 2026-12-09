import { describe, expect, it } from 'vitest';
import { loadCode } from '../src/mcp-door';

const valid = {
  sub: 'alice-sub',
  challenge: 'challenge',
  redirect: 'http://127.0.0.1/callback',
  clientId: 'https://ide.example/client.json',
  exp: 1_700_000_060_000,
};

describe('loadCode stored-code shape', () => {
  it('accepts a valid code', () => {
    expect(loadCode(JSON.stringify(valid))).toEqual(valid);
  });

  it.each(['sub', 'challenge', 'redirect', 'clientId', 'exp'] as const)(
    'rejects wrong-type %s',
    (field) => {
      const wrong = { ...valid, [field]: field === 'exp' ? 'not-a-number' : 3 };
      expect(loadCode(JSON.stringify(wrong))).toBeUndefined();
    },
  );

  it.each(['sub', 'challenge', 'redirect', 'clientId', 'exp'] as const)(
    'rejects missing %s',
    (field) => {
      const incomplete = Object.fromEntries(Object.entries(valid).filter(([key]) => key !== field));
      expect(loadCode(JSON.stringify(incomplete))).toBeUndefined();
    },
  );

  it.each(['not-json', '[]', 'null', '{}', undefined])('rejects malformed %j', (raw) => {
    expect(loadCode(raw)).toBeUndefined();
  });
});
