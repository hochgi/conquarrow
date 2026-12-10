// @vitest-environment happy-dom
/**
 * P119 — the stateless pieces rendered on their own: every control's enabled
 * state and exact message (S2, S3, S5), the feed's rows and move list (C14),
 * the optional lines of the screen (E30, C15) and the loading status.
 */

import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeLayout, makeMatch as openTimelineMatch } from '@conquarrow/geometry-tiling';
import { createViewport } from '../src/viewport';
import { VIEWER_CONFIG } from '../src/replay-viewer/config';
import type { FeedRow } from '../src/replay-viewer/feed';
import { initialModel, type ViewerMsg } from '../src/replay-viewer/machine';
import { ReplayViewer } from '../src/replay-viewer/ReplayViewer';
import type { ReplayRecord } from '../src/replay-viewer/source';
import { extendTimeline, openTimeline } from '../src/replay-viewer/timeline';
import { ViewerControls } from '../src/replay-viewer/ViewerControls';
import { ViewerFeed } from '../src/replay-viewer/ViewerFeed';
import { ViewerLoading } from '../src/replay-viewer/ViewerStatus';
import { viewOf, type ControlsView, type ReadyView } from '../src/replay-viewer/view-model';
import { config3, generated, geometry, rules } from './replay-viewer.support';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let sent: ViewerMsg[];
const dispatch = (msg: ViewerMsg): void => {
  sent.push(msg);
};

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  sent = [];
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  host.remove();
});

const render = (element: ReactElement): void => {
  act(() => {
    root.render(element);
  });
};

const button = (label: string): HTMLButtonElement => {
  const found = [...host.querySelectorAll('button')].find(
    (b) => b.getAttribute('aria-label') === label || b.textContent === label,
  );
  if (found === undefined) throw new Error(`no button ${label}`);
  return found;
};

const click = (label: string): void => {
  act(() => {
    button(label).click();
  });
};

const controls = (over: Partial<ControlsView> = {}): ControlsView => ({
  disabled: false,
  playing: false,
  canBack: true,
  canForward: true,
  paces: [
    { label: '1×', pace: { kind: 'rate', rate: 1 }, selected: true },
    { label: '2×', pace: { kind: 'rate', rate: 2 }, selected: false },
  ],
  follow: true,
  scrub: { value: 3, max: 10 },
  turn: { value: 1, max: 4 },
  ...over,
});

const BACK = ['To start', 'Previous turn', 'Step back'];
const FORWARD = ['Step forward', 'Next turn', 'To end'];

describe('ViewerControls', () => {
  it('S2: each control dispatches exactly its one message', () => {
    render(createElement(ViewerControls, { controls: controls(), dispatch }));
    for (const label of [...BACK, 'Play', ...FORWARD, 'Follow', 'Zoom out', 'Zoom in']) click(label);
    expect(sent).toEqual([
      { type: 'act', action: { type: 'toStart' } },
      { type: 'act', action: { type: 'prevTurn' } },
      { type: 'act', action: { type: 'step', by: -1 } },
      { type: 'act', action: { type: 'toggle' } },
      { type: 'act', action: { type: 'step', by: 1 } },
      { type: 'act', action: { type: 'nextTurn' } },
      { type: 'act', action: { type: 'toEnd' } },
      { type: 'act', action: { type: 'toggleFollow' } },
      { type: 'camera', msg: { type: 'zoom', by: -1 } },
      { type: 'camera', msg: { type: 'zoom', by: 1 } },
    ]);
  });

  it('E16: disabled turns off transport, scrub and turn even when moves remain both ways', () => {
    render(createElement(ViewerControls, { controls: controls({ disabled: true }), dispatch }));
    for (const label of [...BACK, 'Play', ...FORWARD]) expect(button(label).disabled).toBe(true);
    expect(host.querySelector<HTMLInputElement>('.replay-scrub')?.disabled).toBe(true);
    expect(host.querySelector<HTMLInputElement>('.replay-turn')?.disabled).toBe(true);
  });

  it('S2.3: at the start only back is off; at the end only forward is off', () => {
    render(createElement(ViewerControls, { controls: controls({ canBack: false }), dispatch }));
    expect(BACK.map((l) => button(l).disabled)).toEqual([true, true, true]);
    expect(FORWARD.map((l) => button(l).disabled)).toEqual([false, false, false]);
    render(createElement(ViewerControls, { controls: controls({ canForward: false }), dispatch }));
    expect(BACK.map((l) => button(l).disabled)).toEqual([false, false, false]);
    expect(FORWARD.map((l) => button(l).disabled)).toEqual([true, true, true]);
  });

  it('S3: the speed list shows the selected pace and a change sends that pace', () => {
    render(createElement(ViewerControls, { controls: controls({ playing: true, follow: false }), dispatch }));
    expect(button('Pause').textContent).toBe('Pause');
    expect(button('Follow').getAttribute('aria-pressed')).toBe('false');
    const select = host.querySelector('select');
    if (select === null) throw new Error('no select');
    expect(select.value).toBe('0');
    act(() => {
      select.value = '1';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(sent).toEqual([{ type: 'act', action: { type: 'setPace', pace: { kind: 'rate', rate: 2 } } }]);
  });

  it('S3: a speed value outside the pace list (an edited page) sends nothing and throws nothing', () => {
    render(createElement(ViewerControls, { controls: controls(), dispatch }));
    const select = host.querySelector('select');
    if (select === null) throw new Error('no select');
    const stray = document.createElement('option');
    stray.value = '9';
    select.append(stray);
    const errors: unknown[] = [];
    const onError = (event: ErrorEvent): void => {
      errors.push(event.error);
      event.preventDefault();
    };
    window.addEventListener('error', onError);
    try {
      act(() => {
        select.value = '9';
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
    } catch (e) {
      errors.push(e);
    } finally {
      window.removeEventListener('error', onError);
    }
    expect(errors).toEqual([]);
    expect(sent).toEqual([]);
  });
});

const rows: readonly FeedRow[] = [
  { turn: 1, text: 'Turn 1', current: false, seekTo: 0, moves: [] },
  {
    turn: 2,
    text: 'Turn 2',
    current: true,
    seekTo: 4,
    moves: [
      { frame: 5, text: 'Move 5', current: false },
      { frame: 6, text: 'Move 6', current: true },
    ],
  },
];

describe('ViewerFeed', () => {
  it('C14: only the current row lists its moves; the shown move is marked; clicks seek', () => {
    render(createElement(ViewerFeed, { rows, dispatch }));
    const items = host.querySelectorAll('.replay-feed > li');
    expect(items[0]?.className).toBe('replay-feed-row');
    expect(items[0]?.querySelector('.replay-feed-moves')).toBeNull();
    expect(items[1]?.className).toBe('replay-feed-row replay-feed-current');
    const moveButtons = [...host.querySelectorAll('.replay-feed-move')];
    expect(moveButtons.map((b) => b.className)).toEqual(['replay-feed-move', 'replay-feed-move replay-feed-shown']);
    expect(moveButtons.map((b) => b.getAttribute('aria-current'))).toEqual([null, 'step']);
    click('Turn 1');
    click('Move 6');
    expect(sent).toEqual([
      { type: 'act', action: { type: 'seek', to: 0 } },
      { type: 'act', action: { type: 'seek', to: 6 } },
    ]);
  });
});

describe('ViewerLoading', () => {
  it('shows its text as a status', () => {
    render(createElement(ViewerLoading, { text: 'Opening…' }));
    expect(host.querySelector('[role="status"]')?.textContent).toBe('Opening…');
  });
});

const readyView = (): ReadyView => {
  const record: ReplayRecord = {
    format: 'match-log',
    config: config3,
    moves: generated(config3, 12),
    seats: [],
    declared: {},
  };
  const opened = openTimeline(record, { rules, makeMatch: openTimelineMatch }, VIEWER_CONFIG);
  if (!opened.ok) throw new Error(opened.reason);
  const timeline = extendTimeline(opened.timeline, { rules, makeMatch: openTimelineMatch }, VIEWER_CONFIG, 99);
  const model = {
    ...initialModel(0, createViewport(400, 400), VIEWER_CONFIG).model,
    phase: 'ready' as const,
    timeline,
    cursor: { cursor: 2, playing: false, pace: VIEWER_CONFIG.defaultPace, follow: true },
  };
  const view = viewOf(model, { geometry, rules, config: VIEWER_CONFIG, source: 'file' });
  if (view.screen !== 'ready') throw new Error('not ready');
  return view;
};

const statics = { geometry, layout: makeLayout(), keys: VIEWER_CONFIG.keys };
const noFile = (): void => undefined;

describe('ReplayViewer, ready screen', () => {
  it('E30, C15: optional lines and seat extras appear only when the view has them', () => {
    const base = readyView();
    const bare: ReadyView = {
      ...base,
      seats: [{ letter: 'A', label: 'Ann' }],
      progress: { buffered: 0, total: 0 },
    };
    render(createElement(ReplayViewer, { view: bare, dispatch, statics, onOpenFile: noFile }));
    for (const cls of ['.replay-loading', '.replay-caption', '.replay-end', '.replay-badge', '.replay-model']) {
      expect(host.querySelector(cls)).toBeNull();
    }
    expect(host.querySelector('progress')?.getAttribute('max')).toBe('1');

    const full: ReadyView = {
      ...base,
      seats: [{ letter: 'B', label: 'Bot', badge: 'AI', model: 'gpt-x' }],
      loadingLine: 'Loading moves…',
      caption: 'Player B attacked',
      endLine: 'Player B wins.',
      progress: { buffered: 5, total: 12 },
      notices: ['The log stops at move 5.', 'This game is in progress.'],
    };
    render(createElement(ReplayViewer, { view: full, dispatch, statics, onOpenFile: noFile }));
    expect([...host.querySelectorAll('.replay-notice')].map((n) => [n.getAttribute('role'), n.textContent])).toEqual([
      ['note', 'The log stops at move 5.'],
      ['note', 'This game is in progress.'],
    ]);
    expect(host.querySelector('.replay-loading')?.textContent).toBe('Loading moves…');
    expect(host.querySelector('.replay-caption')?.textContent).toBe('Player B attacked');
    expect(host.querySelector('.replay-end')?.textContent).toBe('Player B wins.');
    expect(host.querySelector('.replay-badge')?.textContent).toBe('AI');
    expect(host.querySelector('.replay-model')?.textContent).toBe('gpt-x');
    expect(host.querySelector('progress')?.getAttribute('max')).toBe('12');
    click('Back to lobby');
    expect(sent).toEqual([{ type: 'leave' }]);
  });
});
