import { describe, expect, it } from 'vitest';
import { PLAYER_SEAT_LABELS, libraryVsLine, playerLetterLabel } from '../src/index';
import type { LibrarySeat } from '../src/index';

const seat = (label: string, you: boolean): LibrarySeat => ({ kind: 'human', label, you });

describe('playerLetterLabel', () => {
  it('spells each seat index as its Player letter', () => {
    PLAYER_SEAT_LABELS.forEach((label, index) => {
      expect(playerLetterLabel(index)).toBe(label);
    });
    expect(playerLetterLabel(0)).toBe('Player A');
  });

  it('is empty for an index with no seat', () => {
    expect(playerLetterLabel(PLAYER_SEAT_LABELS.length)).toBe('');
    expect(playerLetterLabel(-1)).toBe('');
  });
});

describe('libraryVsLine', () => {
  it('joins the other chairs in seat order with a middle dot', () => {
    expect(libraryVsLine([seat('Ann', true), seat('Bo', false), seat('Cy', false)])).toBe('Bo · Cy');
  });

  it('leaves out every chair that is you, wherever it sits', () => {
    expect(libraryVsLine([seat('Bo', false), seat('Ann', true), seat('Cy', false)])).toBe('Bo · Cy');
    expect(libraryVsLine([seat('Ann', true)])).toBe('');
  });

  it('is empty with no chairs and a bare label with one opponent', () => {
    expect(libraryVsLine([])).toBe('');
    expect(libraryVsLine([seat('Ann', true), seat('Bo', false)])).toBe('Bo');
  });
});
