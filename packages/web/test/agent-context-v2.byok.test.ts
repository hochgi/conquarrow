/**
 * docs/spec/agent-context-v2/SCENARIOS.md 4 — a BYOK seat gives its model the
 * same offer: the seat table and the recent window from its local log, and
 * this turn's steps appended between completions (P108).
 *
 * @see docs/spec/agent-context-v2/agent-context-v2.md
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ContractViolation, endTurn } from '@conquarrow/contracts';
import type { Move, PlayerId } from '@conquarrow/contracts';
import { makeMatch } from '@conquarrow/geometry-tiling';
import { clearByokPlans, offerText, recentFromMoves, type OfferAbout } from '@conquarrow/byok-offer';
import { playLlmBotTurn } from '../src/byokBot';
import { byokSeatAbout, byokTurnAbout, localOfferSeats } from '../src/byokAbout';
import { clearTargetLocks } from '../src/targets';
import { THREE_MATCH, batchJson, geometry, mockChat, postedMessage, readyConfig, rules } from './byok-batch-turn.support';

afterEach(() => {
  vi.restoreAllMocks();
  clearByokPlans();
  clearTargetLocks();
});

const p = (id: string): PlayerId => id as PlayerId;

describe('SCENARIOS.md 4 — the local seat table', () => {
  it('Player → human "Player <letter>", AI → heuristic "AI", BYOK and agent → agent "Agent"; you on the offered seat only', () => {
    const seats = [
      { player: p('A'), kind: 'human' as const },
      { player: p('B'), kind: 'byok' as const },
      { player: p('C'), kind: 'heuristic' as const },
      { player: p('D'), kind: 'agent' as const },
    ];
    expect(localOfferSeats(seats, p('B'))).toEqual([
      { player: 'A', kind: 'human', name: 'Player A' },
      { player: 'B', kind: 'agent', name: 'Agent', relation: 'you' },
      { player: 'C', kind: 'heuristic', name: 'AI' },
      { player: 'D', kind: 'agent', name: 'Agent' },
    ]);
  });
});

describe('SCENARIOS.md 4 — a local game has no owner (one screen; Gilad, 2026-11-29)', () => {
  it('Player, BYOK, AI, BYOK, offered to the second BYOK seat: humans are Player X, only that seat is you, the other BYOK seat is a plain Agent', () => {
    const opening = makeMatch({ ...THREE_MATCH, playerCount: 6 });
    const kinds = ['human', 'byok', 'heuristic', 'byok', 'human', 'heuristic'] as const;
    const seats = opening.players.map((player, i) => ({ player, kind: kinds[i] ?? 'heuristic' }));
    const [a, b, c, d, e, f] = opening.players.map((player) => String(player)) as [string, string, string, string, string, string];
    const me = opening.players[3] as PlayerId;
    const offer = offerText(opening, me, byokTurnAbout({ config: { ...THREE_MATCH, playerCount: 6 }, moves: [], seats }, me));
    expect(offer).toContain(
      ['Seats in turn order:', `${a} human Player ${a}`, `${b} agent Agent`, `${c} heuristic AI`, `${d} agent Agent (you)`, `${e} human Player ${e}`, `${f} heuristic AI`].join('\n'),
    );
    expect(offer).not.toContain('(your owner)');
    expect(offer).not.toContain('(also you)');
  });

  it('every mix of local seat kinds: the only relation is you, on the offered seat', () => {
    const all = ['human', 'byok', 'heuristic', 'agent'] as const;
    let checked = 0;
    for (const x of all) {
      for (const y of all) {
        for (const z of all) {
          const seats = [x, y, z].map((kind, i) => ({ player: p('ABC'.charAt(i)), kind }));
          for (const me of seats) {
            const rows = localOfferSeats(seats, me.player);
            expect(rows.map((row) => row.relation)).toEqual(seats.map((seat) => (seat === me ? 'you' : undefined)));
            checked += 1;
          }
        }
      }
    }
    expect(checked).toBe(4 * 4 * 4 * 3);
  });
});

describe('SCENARIOS.md 4 — byokTurnAbout: the window from the local log', () => {
  it('replays the log from makeMatch(config) and keeps the window for this seat', () => {
    const opening = makeMatch(THREE_MATCH);
    const moves: Move[] = [endTurn(), endTurn()];
    const me = rules.apply(rules.apply(opening, endTurn()), endTurn()).activePlayer;
    const seats = opening.players.map((player) => ({ player, kind: 'byok' as const }));
    const about = byokTurnAbout({ config: THREE_MATCH, moves, seats }, me);
    expect(about.recent).toEqual(recentFromMoves(geometry, opening, moves, me));
    expect(about.seats).toEqual(localOfferSeats(seats, me));
  });

  it('a log that does not replay gives no history (the block is left out), not an error', () => {
    const seats = [{ player: p('A'), kind: 'byok' as const }];
    const bogus: Move = { kind: 'step', from: 'nowhere' as never, exit: 'nowhere' as never, count: 1 };
    const about = byokTurnAbout({ config: THREE_MATCH, moves: [bogus], seats }, p('A'));
    expect(about.recent).toBeUndefined();
    expect(about.seats).toEqual(localOfferSeats(seats, p('A')));
  });
});

describe('SCENARIOS.md 4 — only a BYOK seat with a match log gets an about', () => {
  const opening = makeMatch(THREE_MATCH);
  const me = opening.activePlayer;
  const log = { config: THREE_MATCH, moves: [] as Move[], seats: opening.players.map((player) => ({ player, kind: 'byok' as const })) };

  it('a BYOK seat with a log: its turn about', () => {
    expect(byokSeatAbout('byok', log, me)).toEqual(byokTurnAbout(log, me));
  });

  it.each(['heuristic', 'human', 'agent'] as const)('alt a %s seat: none', (kind) => {
    expect(byokSeatAbout(kind, log, me)).toBeUndefined();
  });

  it('alt no match log yet: none', () => {
    expect(byokSeatAbout('byok', undefined, me)).toBeUndefined();
  });
});

describe('SCENARIOS.md 4 — each completion carries the about', () => {
  const start = () => {
    const state = makeMatch(THREE_MATCH);
    const me = state.activePlayer;
    const about: OfferAbout = {
      seats: state.players.map((player) => ({ player: String(player), kind: 'agent', name: 'Agent', ...(player === me ? { relation: 'you' as const } : {}) })),
      recent: [],
    };
    return { state, me, about };
  };

  it('the first completion has the seat table and the history block', async () => {
    const { state, me, about } = start();
    const spy = mockChat([batchJson([0], true)]);
    await playLlmBotTurn(geometry, rules, state, me, readyConfig(), spy, about);
    const user = postedMessage(spy, 'user');
    expect(user).toContain(`\n${String(me)} agent Agent (you)\n`);
    expect(user.split('\n')).toContain('Since your last turn: nothing recorded yet.');
  });

  it('opt a step applied: the next completion\'s history ends with it', async () => {
    const { state, me, about } = start();
    const spy = mockChat([batchJson([0], false), batchJson([], true)]);
    await playLlmBotTurn(geometry, rules, state, me, readyConfig(), spy, about);
    expect(spy.mock.calls.length).toBeGreaterThanOrEqual(2);
    const second = postedMessage(spy, 'user', 1).split('\n');
    const at = second.indexOf(`Since your last turn (oldest first; ${String(me)} is you):`);
    expect(at).toBeGreaterThan(0);
    expect(second[at + 1]).toMatch(new RegExp(`^${String(me)}, 1 steps: `));
  });

  it('no about: no seat table and no history block', async () => {
    const { state, me } = start();
    const spy = mockChat([batchJson([0], true)]);
    await playLlmBotTurn(geometry, rules, state, me, readyConfig(), spy);
    const user = postedMessage(spy, 'user');
    expect(user).not.toContain('Seats in turn order');
    expect(user).not.toContain('Since your last turn');
  });
});

describe('SCENARIOS.md 6 — a BYOK reply walks a stack twice (P109 D8)', () => {
  const chainOf = (state: ReturnType<typeof makeMatch>) => {
    for (const [index, first] of rules.legalMoves(state).entries()) {
      if (first.kind !== 'step') continue;
      const after = rules.apply(state, first);
      if (after.activePlayer !== state.activePlayer) continue;
      const second = rules.legalMoves(after).find((m) => m.kind === 'step' && m.from === first.exit);
      if (second?.kind === 'step') return { index, first, second };
    }
    throw new Error('setup: no stack can step twice');
  };
  const asObject = (m: { from: unknown; exit: unknown; count: number }) => ({ from: String(m.from), exit: String(m.exit), count: m.count });

  it('legal now: a row, then a step object from where it landed — both are played', async () => {
    const state = makeMatch(THREE_MATCH);
    const { index, first, second } = chainOf(state);
    const spy = mockChat([JSON.stringify({ moves: [index, asObject(second)], endTurn: true })]);
    const turn = await playLlmBotTurn(geometry, rules, state, state.activePlayer, readyConfig(), spy);
    expect(turn.moves.slice(0, 2)).toEqual([first, second]);
    expect(turn.lastError).toBeUndefined();
  });

  it('alt not legal now: the second step first stops the batch there; the error names the entry', async () => {
    const state = makeMatch(THREE_MATCH);
    const { index, second } = chainOf(state);
    const submitted = asObject(second);
    let reason = '';
    try {
      rules.apply(state, { kind: 'step', from: second.from, exit: second.exit, count: second.count });
    } catch (error) {
      reason = error instanceof ContractViolation ? error.message : '';
    }
    const spy = mockChat([JSON.stringify({ moves: [submitted, index], endTurn: true })]);
    const turn = await playLlmBotTurn(geometry, rules, state, state.activePlayer, readyConfig(), spy);
    expect(turn.lastError).toBe(
      `entry 0 of 2 (step from=${submitted.from} exit=${submitted.exit} count=${String(submitted.count)}) is refused: ${reason}. Nothing was applied.`,
    );
  });
});
