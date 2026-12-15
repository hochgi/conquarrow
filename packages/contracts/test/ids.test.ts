import { describe, expect, it } from 'vitest';
import { mintArrowId, mintPlayerId, mintPointId, mintVertexId } from '../src/index';

describe('id minting', () => {
  it('keeps the raw string: an id is opaque but never rewritten', () => {
    expect(String(mintPointId('p-1'))).toBe('p-1');
    expect(String(mintVertexId('v-1'))).toBe('v-1');
    expect(String(mintPlayerId('A'))).toBe('A');
    expect(String(mintArrowId('a-1'))).toBe('a-1');
  });

  it('keeps different strings different', () => {
    expect(mintPlayerId('A')).not.toBe(mintPlayerId('B'));
    expect(mintPointId('p')).not.toBe(mintPointId('q'));
    expect(mintVertexId('v')).not.toBe(mintVertexId('w'));
  });
});
