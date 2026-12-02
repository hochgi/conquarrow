/**
 * P111 wiring: the caption sentences, the seat labels read from App's refs,
 * the playback bridge and the Skip offer — the pieces App calls without a DOM
 * harness of its own.
 *
 * @see docs/spec/event-pacing/event-pacing.md
 */

import { describe, expect, it } from 'vitest';
import type { GameEvent, InviteSeat, PlayerId } from '@conquarrow/contracts';
import { resolveEvents } from '@conquarrow/rules-core';
import { spectatedConversion } from '../src/conversionPlayback';
import { captionOverlays, captionText, seatNames } from '../src/fx/caption';
import { presentEvents, presentSteps } from '../src/fx/present';
import {
  playbackSpeedFor,
  presentPlayback,
  seatLabelOf,
  type SeatLabelHost,
  type SeatLabelRefs,
} from '../src/fx/playbackFx';
import { celebrationWaitMs } from '../src/fx/celebration';
import { emptyQueue, enqueue } from '../src/fx/queue';
import { createSkipControl, skipOffer } from '../src/fx/skip';
import { createViewport } from '../src/viewport';
import {
  A,
  B,
  C,
  closureStep,
  convertStep,
  cutStep,
  geometry,
  heavyCombatStep,
  labels,
  letters,
  refsFor,
  routineStep,
  state,
  tile,
  vanishStep,
} from './event-pacing.support';

const textOf = (s: ReturnType<typeof routineStep>, labelOf = letters): string | undefined =>
  captionText(resolveEvents(s), seatNames(s.before.players, labelOf));

describe('caption sentences', () => {
  it('names a fight with both losses', () => {
    expect(textOf(heavyCombatStep())).toBe('A attacked B: −2 / −3');
  });

  it('counts every converted head and names both seats', () => {
    expect(textOf(convertStep())).toBe("3 of B's heads went to A");
    expect(textOf(convertStep(), labels({ B: 'you', A: 'Ada' }))).toBe('3 of your heads went to Ada');
  });

  it('adds the heads of every conversion in the batch', () => {
    const one = convertStep();
    const garrison2 = tile(0, 1, 3);
    const two = {
      ...one,
      before: state({
        groups: [[tile(4, 0, 0), A, 1], [tile(0, 1, 0), B, 3], [garrison2, B, 2]],
        territory: [[tile(0, 1, 0), A], [garrison2, A], [tile(7, 0, 0), B]],
      }),
      after: state({
        groups: [[tile(4, 0, 1), A, 1], [tile(0, 1, 0), A, 3], [garrison2, A, 2]],
        territory: [[tile(0, 1, 0), A], [garrison2, A], [tile(7, 0, 0), B]],
      }),
    };
    expect(resolveEvents(two).filter((e) => e.kind === 'unitsConverted')).toHaveLength(2);
    expect(textOf(two)).toBe("5 of B's heads went to A");
  });

  it('A mixed conversion batch counts only the named pair', () => {
    const one = convertStep();
    const fromB = tile(0, 1, 0);
    const fromC = tile(0, 1, 3);
    const cHome = tile(8, 0, 0);
    const mixed = {
      ...one,
      before: state({
        groups: [[tile(4, 0, 0), A, 1], [fromB, B, 3], [fromC, C, 2]],
        territory: [[fromB, A], [fromC, A], [tile(7, 0, 0), B], [cHome, C]],
      }),
      after: state({
        groups: [[tile(4, 0, 1), A, 1], [fromB, A, 3], [fromC, A, 2]],
        territory: [[fromB, A], [fromC, A], [tile(7, 0, 0), B], [cHome, C]],
      }),
    };
    const converted = resolveEvents(mixed).filter((e) => e.kind === 'unitsConverted');
    expect(converted.map((e) => [e.from, e.to, e.heads])).toEqual([
      [B, A, 3],
      [C, A, 2],
    ]);
    expect(textOf(mixed)).toBe("3 of B's heads went to A");
  });

  it('locks the to guard: same from, different to is not summed', () => {
    const batch: readonly GameEvent[] = [
      { kind: 'unitsConverted', arrow: tile(0, 1, 0), from: B, to: A, heads: 3 },
      { kind: 'unitsConverted', arrow: tile(0, 1, 3), from: B, to: C, heads: 2 },
    ];
    expect(captionText(batch, seatNames([A, B, C], letters))).toBe("3 of B's heads went to A");
  });

  it('locks the kind guard: a turnPassed sharing the named from and to adds no heads', () => {
    const batch: readonly GameEvent[] = [
      { kind: 'unitsConverted', arrow: tile(0, 1, 0), from: B, to: A, heads: 3 },
      { kind: 'turnPassed', from: B, to: A },
    ];
    expect(captionText(batch, seatNames([A, B, C], letters))).toBe("3 of B's heads went to A");
  });

  it('a seat other than you is out', () => {
    expect(textOf(vanishStep(), labels({ C: 'Ada' }))).toBe('Ada is out');
  });

  it('the victim is "your" when it is you', () => {
    expect(textOf(cutStep(A, B), labels({ B: 'you', A: 'Ada' }))).toBe('Ada cut your trail');
  });

  it('passes the match seats to the label function', () => {
    const seen: (readonly PlayerId[])[] = [];
    seatNames([A, B], (letter, players) => {
      seen.push(players);
      return letter;
    })(A);
    expect(seen.every((players) => players.join() === 'A,B')).toBe(true);
    expect(seen.length).toBeGreaterThan(0);
  });

  it('a caption overlay is tier 2 and starts at once', () => {
    const [caption] = captionOverlays([cutStep()], letters, { seq: 4, speed: 1 });
    expect(caption).toEqual({
      id: 'fx-4-caption',
      offsetMs: 0,
      durationMs: 1600,
      tier: 2,
      kind: 'caption',
      text: "B cut A's trail",
    });
  });
});

describe('seat labels from refs', () => {
  const ME = 'me-hash';
  const seats: readonly InviteSeat[] = [{ kind: 'human', userHash: ME }, { kind: 'heuristic' }];
  const host = (board: { seats?: readonly InviteSeat[] } | undefined, invite?: readonly InviteSeat[]): SeatLabelHost => ({
    board: () => board,
    adapter: () => ({ inviteSeats: () => invite, userHash: () => ME }),
  });
  const refs = (over: Partial<SeatLabelRefs>): SeatLabelRefs => ({
    host: { current: undefined },
    online: { current: false },
    seatConfigs: { current: new Map() },
    log: { current: undefined },
    ...over,
  });
  const players = [A, B];

  it('online reads the board chairs, else the invite chairs', () => {
    const fromBoard = seatLabelOf(refs({ online: { current: true }, host: { current: host({ seats }) } }));
    expect([fromBoard('A', players), fromBoard('B', players)]).toEqual(['you', 'AI']);
    const fromInvite = seatLabelOf(refs({ online: { current: true }, host: { current: host(undefined, seats) } }));
    expect([fromInvite('A', players), fromInvite('B', players)]).toEqual(['you', 'AI']);
    const noSeats = seatLabelOf(refs({ online: { current: true }, host: { current: host({}, seats) } }));
    expect(noSeats('A', players)).toBe('you');
  });

  it('a host that is not online is ignored, and no log means the bare letter', () => {
    const offline = seatLabelOf(refs({ host: { current: host({ seats }) } }));
    expect(offline('A', players)).toBe('A');
    const onlineNoHost = seatLabelOf(refs({ online: { current: true } }));
    expect(onlineNoHost('B', players)).toBe('B');
  });

  it('local reads the configured kind, then the log', () => {
    const local = seatLabelOf(
      refs({
        seatConfigs: { current: new Map([['B', { kind: 'heuristic' as const }]]) },
        log: { current: { seats: [{ player: 'A', kind: 'human' }, { player: 'B', kind: 'human' }] } },
      }),
    );
    expect([local('A', players), local('B', players)]).toEqual(['Player A', 'AI']);
    const solo = seatLabelOf(refs({ log: { current: { seats: [{ player: 'A', kind: 'human' }, { player: 'B', kind: 'heuristic' }] } } }));
    expect([solo('A', players), solo('B', players)]).toEqual(['you', 'AI']);
  });
});

describe('playback bridge', () => {
  it('without refs it is presentSteps', () => {
    expect(presentPlayback([closureStep()], { geometry, seq: 0 }, undefined)).toEqual(
      presentSteps([closureStep()], { geometry, seq: 0 }),
    );
  });

  it('a skip shows nothing', () => {
    const skip = createSkipControl();
    skip.request('burst');
    expect(presentPlayback([closureStep()], { geometry, seq: 0 }, refsFor({ skip }))).toEqual([]);
  });

  it('adds the caption, labelled through the refs', () => {
    const out = presentPlayback([cutStep(A, B)], { geometry, seq: 0 }, refsFor({ labelOf: labels({ A: 'you' }) }));
    expect(out.filter((o) => o.kind === 'caption').map((o) => ('text' in o ? o.text : ''))).toEqual([
      "You cut B's trail",
    ]);
  });

  it('the caption carries the batch seq and the effective speed', () => {
    const out = presentPlayback([cutStep(A, B)], { geometry, seq: 7 }, refsFor({
      prefs: { current: { autoFocus: true, playbackSpeed: 2 } },
      spectated: () => true,
    }));
    const caption = out.find((o) => o.kind === 'caption');
    expect([caption?.id, caption?.durationMs]).toEqual(['fx-7-caption', 800]);
  });

  it('speed: 1× with no steps or when not spectated; catch-up raises it', () => {
    const fast = { prefs: { current: { autoFocus: true, playbackSpeed: 1.5 } }, spectated: () => true };
    expect(playbackSpeedFor([], refsFor(fast))).toBe(1);
    expect(playbackSpeedFor([routineStep()], refsFor({ ...fast, spectated: () => false }))).toBe(1);
    expect(playbackSpeedFor([routineStep()], refsFor(fast))).toBe(1.5);
    expect(playbackSpeedFor([routineStep()], refsFor({ ...fast, catchUp: { current: { active: true } } }))).toBe(2);
  });

  it('the spectated flag is read from the first step’s before', () => {
    const s = routineStep();
    const seen: unknown[] = [];
    playbackSpeedFor([s], refsFor({ spectated: (g) => (seen.push(g), true) }));
    expect(seen).toEqual([s.before]);
  });
});

describe('overlay identity', () => {
  it('a hold is tier 1, named after its fill; a sentry is tier 2', () => {
    const overlays = presentSteps([closureStep()], { geometry, seq: 0 });
    const hold = overlays.find((o) => o.kind === 'territoryHold');
    const fill = overlays.find((o) => o.kind === 'captureFill');
    expect(fill).toBeDefined();
    expect([hold?.id, hold?.tier]).toEqual([`${String(fill?.id)}-hold`, 1]);
    const [sentry] = presentEvents(
      [{ kind: 'sentryLeft', player: A, arrow: tile(0, 0, 0), heads: 1 }],
      { geometry, seq: 0 },
    );
    expect([sentry?.kind, sentry?.tier, sentry?.offsetMs, sentry?.id.includes('sentry')]).toEqual([
      'sentry',
      2,
      60,
      true,
    ]);
  });
});

describe('the celebration ignores the caption', () => {
  it('a deciding move with a caption waits exactly as long as without one', () => {
    const s = closureStep();
    const effects = presentSteps([s], { geometry, seq: 0 });
    const caption = captionOverlays([s], letters, { seq: 99, speed: 1 });
    expect(caption).toHaveLength(1);
    const wait = (overlays: typeof effects): number =>
      celebrationWaitMs({ decidedAt: 0, now: 0, queue: enqueue(emptyQueue(), overlays, 0) });
    expect(wait([...effects, ...caption])).toBe(wait(effects));
    expect(wait(effects)).toBeGreaterThan(0);
    expect(wait(caption)).toBe(0);
  });
});

describe('skip offer', () => {
  it('local bot playback offers a burst skip', () => {
    expect(skipOffer({ replaying: false, localPlayback: true, catchUp: { active: false } })).toEqual({
      label: 'Skip',
      mode: 'burst',
    });
  });
});

describe('spectatedConversion gap', () => {
  const args = {
    reducedMotion: false,
    speed: 1,
    viewport: createViewport(800, 600, { x: 0, y: 0 }, 48),
    centroid: () => ({ x: 0, y: 0 }),
    geometry,
  };

  it('spectated waits for the beat; not spectated takes the ordinary gap', () => {
    const s = heavyCombatStep();
    expect(spectatedConversion({ ...s, ...args, spectated: true }).gapMs).toBe(720);
    expect(spectatedConversion({ ...s, ...args, spectated: false }).gapMs).toBe(400);
    expect(spectatedConversion({ ...s, ...args, spectated: false, speed: 2 }).gapMs).toBe(200);
  });
});
