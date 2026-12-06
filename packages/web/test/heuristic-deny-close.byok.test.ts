/**
 * docs/spec/heuristic-deny-close/SCENARIOS.md 2 — the BYOK seat's prompt.
 * Prompt-text equality. The builder is synchronous; it is not probed.
 */
import { describe, expect, it } from 'vitest';
import { offerText } from '@conquarrow/byok-offer';
import { BOT_DENY_CLOSE } from '../src/botRivalry';
import { buildUserPrompt } from '../src/byokBot';
import {
  D12_LEGEND,
  denyBoard,
  geometry,
  rules,
  withDenyConfig,
} from './heuristic-deny-close.support';

const legalBlock = (text: string): string => {
  const start = text.indexOf('LEGAL_MOVES grouped by from');
  if (start < 0) throw new Error('setup: no LEGAL_MOVES legend');
  const rest = text.slice(start);
  const end = rest.indexOf('\n\n');
  return end < 0 ? rest : rest.slice(0, end);
};

const promptOf = (weight?: number): string => {
  const state = denyBoard('G6');
  const render = (): string =>
    buildUserPrompt(geometry, state, state.activePlayer, rules.legalMoves(state), false, rules);
  if (weight === undefined) return render();
  let text = '';
  withDenyConfig({ weight }, () => {
    text = render();
  });
  return text;
};

describe('SCENARIOS.md 2 — the BYOK seat’s prompt carries the same tags', () => {
  it('SCENARIOS.md 2 default weights — LEGAL_MOVES rows and legend equal diagram 1, byte for byte', () => {
    const state = denyBoard('G6');
    const door = legalBlock(offerText(state, state.activePlayer));
    const seat = legalBlock(promptOf());
    expect(seat).toBe(door);
    expect(seat).toContain('from=tiling:a:-2,5,0');
    expect(seat).toContain('exit=tiling:a:-1,5,2');
    expect(seat).toContain('denies_close:A');
    expect(seat).toContain('delays_close:A');
    expect(seat.split(D12_LEGEND).length - 1).toBe(1);
    expect(door.split(D12_LEGEND).length - 1).toBe(1);
  });

  it('SCENARIOS.md 2 weight 0 — BOT_DENY_CLOSE.weight = 0 gives the identical prompt', () => {
    const atDefault = promptOf();
    expect(BOT_DENY_CLOSE.weight).toBe(0.5);
    const atZero = promptOf(0);
    expect(atZero).toBe(atDefault);
    expect(atZero).toContain('denies_close:A');
    expect(atZero).toContain('delays_close:A');
    expect(BOT_DENY_CLOSE.weight).toBe(0.5);
  });
});
