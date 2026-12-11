// @vitest-environment happy-dom
/**
 * P119 — the React wiring, in a DOM (happy-dom, decided 2026-12-10): the host
 * over fake services and timers, every control reaching its message, the
 * picker, the error actions, unmount disposing (E48), the lobby and HUD entry
 * buttons, the route switch and the browser ports.
 */

import { act, createElement, StrictMode, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameNumber, GroupHash } from '@conquarrow/contracts';
import type { WebOnlineHost } from '../src/online-host';
import { makeLayout, makeMatch } from '@conquarrow/geometry-tiling';
import { Hud, type HudProps } from '../src/Hud';
import { Lobby, type LobbyProps } from '../src/Lobby';
import { LAST_MATCH_STORAGE_KEY } from '../src/matchLog';
import {
  browserHash,
  browserLastMatch,
  browserServices,
  subscribeHash,
  hudReplay,
  lobbyReplay,
  replayHandoff,
} from '../src/replay-viewer/browser';
import { VIEWER_CONFIG } from '../src/replay-viewer/config';
import { createHandoff, type ReplayEntryProps, type ReplayTarget } from '../src/replay-viewer/entry';
import type { ReplayRoute, ViewerServices } from '../src/replay-viewer/session';
import { createExportCache, type ExportFetch } from '../src/replay-viewer/sources';
import { ViewerHost } from '../src/replay-viewer/ViewerHost';
import { COPY } from '../src/replay-viewer/view-model';
import { blankState } from './ray-run-input.support';
import { config3, fakeTimers, generated, geometry, matchLogDoc, onlineDoc, rules, settle, text } from './replay-viewer.support';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const G = 'grp' as GroupHash;
const N = '4' as GameNumber;
const moves = generated(config3, 30);
const finished = text(onlineDoc({ moves, winner: 'A' }));
const rawLog = text(matchLogDoc({ config: config3, moves }));

const hudNoop = (): void => undefined;

export const renderHudElement = (replay: ReplayEntryProps | undefined): ReactElement => {
  const props = {
    state: blankState(),
    victory: { kind: 'playing' },
    phase: { kind: 'idle' },
    movableCount: 0,
    vsBot: false,
    byokActive: false,
    byokStatus: undefined,
    botBusy: false,
    pauseOffered: false,
    pauseKind: 'running',
    manualPause: false,
    aiChair: false,
    onTogglePause: hudNoop,
    seatLine: [],
    standings: { kind: 'fallback' },
    moveCount: 0,
    matchSummary: undefined,
    heads: 0,
    land: 0,
    refusalNote: undefined,
    soundOn: false,
    onToggleSound: hudNoop,
    onEndTurn: hudNoop,
    onNextStack: hudNoop,
    onDownloadLog: hudNoop,
    onNewMatch: hudNoop,
    illegal: undefined,
    ...(replay === undefined ? {} : { replay }),
  } as unknown as HudProps;
  return createElement(Hud, props);
};

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  window.location.hash = '';
  window.localStorage.clear();
});

const render = async (element: ReactElement): Promise<void> => {
  await act(async () => {
    root.render(element);
    await settle();
  });
};

const servicesOf = (answers: ExportFetch[] = [{ ok: true, text: finished }], over: Partial<ViewerServices> = {}) => {
  const timers = fakeTimers();
  const hashes: string[] = [];
  const fetches: string[] = [];
  const services: ViewerServices = {
    config: VIEWER_CONFIG,
    geometry,
    layout: makeLayout(),
    rules,
    makeMatch,
    fetchExport: (g, n) => {
      fetches.push(`${g}/${n}`);
      return Promise.resolve(answers.shift() ?? { ok: false, reason: 'failed' });
    },
    cache: createExportCache(),
    lastMatch: { read: () => undefined },
    handoff: createHandoff(),
    hash: { get: () => '', set: (h) => hashes.push(h) },
    schedule: timers.ports.schedule,
    cancel: timers.ports.cancel,
    now: timers.ports.now,
    promptSignIn: timers.ports.promptSignIn,
    size: () => ({ width: 400, height: 300 }),
    ...over,
  };
  return { services, timers, hashes, fetches };
};

const ONLINE: ReplayRoute = { kind: 'replay', groupHash: G, gameNumber: N, at: 0 };
const LOCAL: ReplayRoute = { kind: 'replay-local' };

const q = (selector: string): HTMLElement => {
  const found = container.querySelector<HTMLElement>(selector);
  if (found === null) throw new Error(`no ${selector}`);
  return found;
};
const field = (selector: string): HTMLInputElement => q(selector) as HTMLInputElement;
const picker = (): HTMLSelectElement => q('select') as HTMLSelectElement;
const button = (label: string): HTMLButtonElement => {
  const found = [...container.querySelectorAll('button')].find(
    (b) => b.getAttribute('aria-label') === label || b.textContent.trim() === label,
  );
  if (found === undefined) throw new Error(`no button ${label}`);
  return found;
};
const click = async (el: HTMLElement): Promise<void> => {
  await act(async () => {
    el.click();
    await settle();
  });
};
const moveLine = (): string => q('.replay-move-line').textContent;
const change = async (el: HTMLInputElement | HTMLSelectElement, value: string): Promise<void> => {
  await act(async () => {
    const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
    await settle();
  });
};

const openOnline = async () => {
  const s = servicesOf();
  await render(createElement(ViewerHost, { route: ONLINE, services: s.services, signedIn: true }));
  await act(async () => {
    s.timers.drainSlices();
    await settle();
  });
  return s;
};

describe('the host: an online game, every control', () => {
  it('opens, then each control dispatches its one message', async () => {
    const s = await openOnline();
    expect(s.fetches).toEqual(['grp/4']);
    expect(q('.replay-title').textContent).toBe('Friday game');
    expect(moveLine()).toContain('Move 0 of 30');
    expect(q('.replay-turn-line').textContent).toBe('Turn 1 · Gilad');
    expect(container.querySelectorAll('.replay-seats li')).toHaveLength(3);
    expect(container.querySelector('.replay-badge')?.textContent).toBe('AI');
    expect(button('To start').disabled).toBe(true);

    await click(button('Step forward'));
    expect(moveLine()).toContain('Move 1 of 30');
    await click(button('Step back'));
    expect(moveLine()).toContain('Move 0 of 30');
    await click(button('Next turn'));
    const afterTurn = moveLine();
    expect(q('.replay-turn-line').textContent.startsWith('Turn 2')).toBe(true);
    await click(button('Previous turn'));
    expect(moveLine()).toContain('Move 0 of 30');
    await click(button('To end'));
    expect(moveLine()).toContain('Move 30 of 30');
    expect(button('Step forward').disabled).toBe(true);
    await click(button('To start'));
    expect(moveLine()).toContain('Move 0 of 30');
    expect(afterTurn).not.toContain('Move 0 of');

    await change(field('.replay-scrub'), '12');
    expect(moveLine()).toContain('Move 12 of 30');
    await change(field('.replay-turn'), '1');
    expect(moveLine()).toContain('Move 0 of 30');
    await change(picker(), '4');
    expect(picker().value).toBe('4');

    await click(button('Play'));
    expect(button('Pause').textContent).toBe('Pause');
    await act(async () => {
      s.timers.run();
      await settle();
    });
    expect(moveLine()).toContain('Move 1 of 30');
    await click(button('Pause'));
    expect(s.timers.pending()).toEqual([]);

    const follow = button('Follow');
    expect(follow.getAttribute('aria-pressed')).toBe('true');
    await click(follow);
    expect(button('Follow').getAttribute('aria-pressed')).toBe('false');

    const zoomBefore = q('.replay svg').innerHTML;
    await click(button('Zoom in'));
    await click(button('Zoom out'));
    await click(button('Zoom out'));
    expect(q('.replay svg').innerHTML).not.toBe(zoomBefore);

    const rows = container.querySelectorAll<HTMLButtonElement>('.replay-feed-row > button');
    expect(rows.length).toBeGreaterThan(1);
    await click(rows[1] as HTMLButtonElement);
    expect(q('.replay-turn-line').textContent.startsWith('Turn 2')).toBe(true);
    expect(container.querySelectorAll('.replay-feed-shown')).toHaveLength(0);
    await change(field('.replay-scrub'), '1');
    expect(q('.replay-feed-shown').getAttribute('aria-current')).toBe('step');
    const moveButtons = [...container.querySelectorAll<HTMLButtonElement>('.replay-feed-move')];
    await click(moveButtons[moveButtons.length - 1] as HTMLButtonElement);
    expect(moveLine()).toContain(`Move ${String(moveButtons.length)} of 30`);

    await click(button('Back to lobby'));
    expect(s.hashes).toEqual(['']);
    // One walk through every control (about 40 awaited DOM events): about 1 s alone,
    // but over vitest's 5 s default under Stryker's perTest coverage run. The bound
    // only stops a hung test; it asserts nothing.
  }, 30_000);

  it('keys reach the viewer; pointers and the wheel move the camera and turn follow off', async () => {
    const s = await openOnline();
    const viewer = q('.replay');
    await act(async () => {
      viewer.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      await settle();
    });
    expect(moveLine()).toContain('Move 1 of 30');
    await act(async () => {
      viewer.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
      await settle();
    });
    expect(moveLine()).toContain('Move 30 of 30');
    await act(async () => {
      viewer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await settle();
    });
    expect(s.hashes).toEqual(['']);

    const svg = q('.replay svg');
    const fire = async (type: string, init: Record<string, number>): Promise<void> => {
      await act(async () => {
        const event = type === 'wheel' ? new WheelEvent(type, { bubbles: true, ...init }) : new PointerEvent(type, { bubbles: true, ...init });
        // happy-dom's WheelEvent drops clientX and clientY.
        for (const key of ['clientX', 'clientY'] as const) {
          const value = init[key];
          if (value !== undefined) Object.defineProperty(event, key, { value });
        }
        svg.dispatchEvent(event);
        await settle();
      });
    };
    const before = svg.innerHTML;
    await fire('pointerdown', { pointerId: 1, clientX: 10, clientY: 10 });
    await fire('pointermove', { pointerId: 1, clientX: 60, clientY: 40 });
    await fire('pointerup', { pointerId: 1 });
    expect(button('Follow').getAttribute('aria-pressed')).toBe('false');
    expect(q('.replay svg').innerHTML).not.toBe(before);
    const panned = q('.replay svg').innerHTML;
    await fire('pointermove', { pointerId: 1, clientX: 90, clientY: 90 });
    expect(q('.replay svg').innerHTML).toBe(panned);
    await fire('pointerdown', { pointerId: 2, clientX: 10, clientY: 10 });
    await fire('pointercancel', { pointerId: 2 });
    await fire('pointermove', { pointerId: 2, clientX: 90, clientY: 90 });
    expect(q('.replay svg').innerHTML).toBe(panned);
    await fire('pointerdown', { pointerId: 3, clientX: 10, clientY: 10 });
    await fire('pointerout', { pointerId: 3 });
    await fire('pointermove', { pointerId: 3, clientX: 90, clientY: 90 });
    expect(q('.replay svg').innerHTML).toBe(panned);
    await fire('wheel', { deltaY: 100, clientX: 50, clientY: 50 });
    expect(q('.replay svg').innerHTML).not.toBe(panned);
  });

  it('a window resize resizes the board', async () => {
    let size = { width: 400, height: 300 };
    const s = servicesOf(undefined, { size: () => size });
    await render(createElement(ViewerHost, { route: ONLINE, services: s.services, signedIn: true }));
    expect(q('.replay svg').getAttribute('width')).toBe('400');
    size = { width: 640, height: 480 };
    await act(async () => {
      window.dispatchEvent(new Event('resize'));
      await settle();
    });
    expect(q('.replay svg').getAttribute('width')).toBe('640');
  });

  it('E48 unmounting disposes: the pending tick is cancelled and resize is no longer heard', async () => {
    const s = await openOnline();
    await click(button('Play'));
    expect(s.timers.pending()).toHaveLength(1);
    act(() => {
      root.unmount();
    });
    expect(s.timers.pending()).toEqual([]);
    expect(s.timers.run()).toBe(false);
    root = createRoot(container);
  });

  it('a new route opens a new session and disposes the old one', async () => {
    const s = await openOnline();
    await click(button('Play'));
    await render(createElement(ViewerHost, { route: LOCAL, services: s.services, signedIn: true }));
    expect(s.timers.pending()).toEqual([]);
    expect(container.textContent).toContain('Watch a replay');
  });
});

describe('the host: errors, sign-in, the picker', () => {
  it('unauthorized: Sign in prompts; a sign-in flip retries once', async () => {
    const s = servicesOf([
      { ok: false, reason: 'unauthorized' },
      { ok: true, text: finished },
    ]);
    await render(createElement(ViewerHost, { route: ONLINE, services: s.services, signedIn: false }));
    expect(q('[role="alert"]').textContent).toContain(COPY.unauthorized);
    await click(button('Sign in'));
    expect(s.timers.signIns()).toBe(1);
    await render(createElement(ViewerHost, { route: ONLINE, services: s.services, signedIn: true }));
    expect(s.fetches).toHaveLength(2);
    expect(container.querySelector('.replay')).not.toBeNull();
  });

  it('failed: Retry asks again; Back to lobby leaves', async () => {
    const s = servicesOf([{ ok: false, reason: 'failed' }, { ok: true, text: finished }]);
    await render(createElement(ViewerHost, { route: ONLINE, services: s.services, signedIn: true }));
    expect(q('[role="alert"]').textContent).toContain(COPY.failed);
    await click(button('Back to lobby'));
    expect(s.hashes).toEqual(['']);
    await click(button('Retry'));
    expect(s.fetches).toHaveLength(2);
    expect(container.querySelector('.replay')).not.toBeNull();
  });

  it('E47 the picker: a chosen file opens; a bad one offers another file; Review last match; Back', async () => {
    const s = servicesOf([], { lastMatch: { read: () => rawLog } });
    await render(createElement(StrictMode, null, createElement(ViewerHost, { route: LOCAL, services: s.services, signedIn: false })));
    expect(container.textContent).toContain('Watch a replay');
    expect(container.textContent).toContain('It stays on this device.');
    const input = field('input[type="file"]');
    const choose = async (el: HTMLInputElement, file: File | undefined): Promise<void> => {
      Object.defineProperty(el, 'files', {
        configurable: true,
        value: { length: file === undefined ? 0 : 1, item: () => file ?? null },
      });
      await act(async () => {
        el.dispatchEvent(new Event('change', { bubbles: true }));
        await settle();
      });
    };
    await choose(input, undefined);
    expect(container.textContent).toContain('Watch a replay');
    await choose(input, new File(['{'], 'bad.json'));
    expect(q('[role="alert"]').textContent).toContain(COPY.notJson);
    expect(q('.replay-file').textContent).toContain('Choose another file');
    await choose(field('input[type="file"]'), new File([rawLog], 'good.json'));
    expect(container.querySelector('.replay')).not.toBeNull();
    expect(q('.replay-title').textContent).toBe('Local match');

    await render(createElement(ViewerHost, { route: { kind: 'replay', groupHash: G, gameNumber: '9', at: 0 }, services: s.services, signedIn: false }));
    await render(createElement(ViewerHost, { route: LOCAL, services: s.services, signedIn: false }));
    await click(button('Review last match'));
    expect(container.querySelector('.replay')).not.toBeNull();
    await render(createElement(ViewerHost, { route: { kind: 'replay', groupHash: G, gameNumber: '9', at: 1 }, services: s.services, signedIn: false }));
    await render(createElement(ViewerHost, { route: LOCAL, services: s.services, signedIn: false }));
    await click(button('Back to lobby'));
    expect(s.hashes).toEqual(['']);
  });

  it('with no last match saved, the picker does not offer it', async () => {
    const s = servicesOf([]);
    await render(createElement(ViewerHost, { route: LOCAL, services: s.services, signedIn: false }));
    expect(container.textContent).not.toContain('Review last match');
  });
});

describe('entry buttons on the lobby and the HUD (S5.1–S5.4)', () => {
  const row = (gameNumber: string, status: 'won' | 'active', section: 'finished' | 'your-turn') => ({
    groupHash: G,
    gameNumber,
    status,
    section,
    seats: [{ kind: 'human', label: 'A', you: true }],
    seatIndex: 0,
    owner: false,
    hidden: false,
  });

  it('a won row offers Watch; an active one does not; the lobby offers its own entries', async () => {
    const watched: ReplayTarget[] = [];
    const noop = (): void => undefined;
    const props = {
      plan: { playerCount: 3, seats: ['human', 'human', 'human'] },
      onPlan: noop,
      onStart: noop,
      replay: { offers: [{ id: 'open-file', label: 'Open a log file…', target: { kind: 'picker' } }], onWatch: (t: ReplayTarget) => watched.push(t) },
      online: {
        offered: true,
        mode: 'online',
        onMode: noop,
        signedIn: true,
        onSignIn: noop,
        onSignOut: noop,
        createOffered: false,
        createInvitePending: false,
        onCreate: noop,
        acceptOffered: false,
        onAccept: noop,
        copiedUrl: undefined,
        startOffered: false,
        inviteGone: false,
        goneReason: undefined,
        lobbyFull: false,
        library: {
          lobbies: [],
          games: [row('1', 'won', 'finished'), row('2', 'active', 'your-turn')],
          counts: { 'your-turn': 1, waiting: 0, finished: 1, hidden: 0, archived: 0 },
        },
        hiddenGames: [],
        archivedGames: [],
        onOpenGame: noop,
        onLoadMore: noop,
        onRename: () => Promise.resolve(true),
        onDelete: noop,
        onHide: noop,
        onWatch: (t: ReplayTarget) => watched.push(t),
        inviteName: '',
        onInviteName: noop,
        inviteNameValid: true,
        gameDeleted: false,
        seatKinds: [],
        seatEditsOffered: false,
        inviteSeats: undefined,
        userHash: 'u',
        sessionExpired: false,
        createInviteNote: undefined,
        libraryFailed: false,
        onRetryLibrary: noop,
      },
    } as unknown as LobbyProps;
    await render(createElement(Lobby, props));
    await click(button('My games'));
    const heading = [...container.querySelectorAll<HTMLButtonElement>('.lobby-games-heading')].find((b) =>
      b.textContent.startsWith('Finished'),
    );
    if (heading === undefined) throw new Error('no finished section');
    await click(heading);
    const watches = [...container.querySelectorAll('.lobby-game')].map((li) =>
      [...li.querySelectorAll('.lobby-replay button')].map((b) => b.textContent),
    );
    expect(watches.flat()).toEqual(['Watch']);
    await click(button('Watch'));
    expect(watched).toEqual([{ kind: 'online', groupHash: G, gameNumber: '1' }]);
    await click(button('Open a log file…'));
    expect(watched[1]).toEqual({ kind: 'picker' });

    await render(createElement(Lobby, { ...props, replay: { offers: [], onWatch: noop }, online: { ...props.online, onWatch: undefined } } as unknown as LobbyProps));
    expect(container.querySelector('.lobby-replay')).toBeNull();
    await render(createElement(Lobby, { ...props, replay: undefined, online: { ...props.online, onWatch: undefined } } as unknown as LobbyProps));
    expect(container.querySelector('.lobby-replay')).toBeNull();
  });

  it('the HUD shows Watch replay when offered, and nothing otherwise', async () => {
    const watched: ReplayTarget[] = [];
    await render(renderHudElement({ offers: [{ id: 'hud-game-over', label: 'Watch replay', target: { kind: 'last-match' } }], onWatch: (t: ReplayTarget) => watched.push(t) }));
    await click(button('Watch replay'));
    expect(watched).toEqual([{ kind: 'last-match' }]);
    await render(renderHudElement(undefined));
    expect(container.querySelector('.lobby-replay')).toBeNull();
    await render(renderHudElement({ offers: [], onWatch: () => undefined }));
    expect(container.querySelector('.lobby-replay')).toBeNull();
  });
});

describe('browser ports (browser.ts)', () => {
  it('the hash and the last-match slot, read only', () => {
    browserHash.set('#/replay');
    expect(browserHash.get()).toBe('#/replay');
    expect(browserLastMatch.read()).toBeUndefined();
    window.localStorage.setItem(LAST_MATCH_STORAGE_KEY, 'x');
    expect(browserLastMatch.read()).toBe('x');
    expect(window.localStorage.getItem(LAST_MATCH_STORAGE_KEY)).toBe('x');
  });

  it('subscribeHash calls the listener on each hashchange until unsubscribed', () => {
    let calls = 0;
    const unsubscribe = subscribeHash(() => {
      calls += 1;
    });
    window.dispatchEvent(new Event('hashchange'));
    expect(calls).toBe(1);
    unsubscribe();
    window.dispatchEvent(new Event('hashchange'));
    expect(calls).toBe(1);
  });

  it('lobbyReplay offers the last match only when one is saved, and watch hands it over', () => {
    expect(lobbyReplay().offers.map((o) => o.id)).toEqual(['open-file']);
    window.localStorage.setItem(LAST_MATCH_STORAGE_KEY, rawLog);
    const replay = lobbyReplay();
    expect(replay.offers.map((o) => o.id)).toEqual(['open-file', 'last-match']);
    replay.onWatch({ kind: 'last-match' });
    expect(window.location.hash).toBe('#/replay');
    expect(replayHandoff.current()).toEqual({ kind: 'last-match' });
  });

  it('lobbyReplay offers no last match when storage cannot be read', () => {
    window.localStorage.setItem(LAST_MATCH_STORAGE_KEY, rawLog);
    const spy = vi.spyOn(window.localStorage, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    try {
      expect(lobbyReplay().offers.map((o) => o.id)).toEqual(['open-file']);
    } finally {
      spy.mockRestore();
    }
  });

  it('hudReplay: online on a game route, local otherwise, nothing without a winner', () => {
    const log = { version: 1, moves: [] } as never;
    expect(hudReplay({ winner: undefined, online: false, log }).offers).toEqual([]);
    const local = hudReplay({ winner: 'B' as never, online: false, log }).offers[0]?.target;
    expect(local).toEqual({ kind: 'live', log: { version: 1, moves: [], winner: 'B' } });
    window.location.hash = '#/g/grp/4';
    expect(hudReplay({ winner: 'B' as never, online: true, log }).offers[0]?.target).toEqual({
      kind: 'online',
      groupHash: G,
      gameNumber: N,
    });
    window.location.hash = '';
    expect(hudReplay({ winner: 'B' as never, online: true, log }).offers[0]?.target.kind).toBe('live');
  });

  it('browserServices: the export through the host, else failed; timers; sign-in; size', async () => {
    expect(await browserServices(undefined).fetchExport(G, N)).toEqual({ ok: false, reason: 'failed' });
    let prompts = 0;
    const host = {
      adapter: () => ({ fetchExport: (g: string, n: string) => Promise.resolve({ ok: true, text: `${g}/${n}` }) }),
      promptSignIn: () => {
        prompts += 1;
      },
    } as unknown as WebOnlineHost;
    const services = browserServices(host);
    expect(await services.fetchExport(G, N)).toEqual({ ok: true, text: 'grp/4' });
    services.promptSignIn();
    browserServices(undefined).promptSignIn();
    expect(prompts).toBe(1);
    expect(services.size()).toEqual({ width: window.innerWidth, height: Math.max(240, Math.round(window.innerHeight * 0.6)) });
    expect(typeof services.now()).toBe('number');
    const ran: string[] = [];
    const kept = services.schedule(0, () => ran.push('kept'));
    const dropped = services.schedule(0, () => ran.push('dropped'));
    services.cancel(dropped);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(ran).toEqual(['kept']);
    expect(kept).not.toBe(dropped);
    expect(services.config).toBe(VIEWER_CONFIG);
  });
});
