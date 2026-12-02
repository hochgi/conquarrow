/**
 * P111 visual pieces, read without a DOM: server-rendered markup of the caption,
 * the Skip control and the territory hold, plus the stylesheet rules they need.
 * Motion itself is a manual phone check (PR body).
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { makeLayout } from '@conquarrow/geometry-tiling';
import { BOARD_BG, EMPTY_FILL, styleFor } from '../src/colors';
import { EventCaption } from '../src/EventCaption';
import { BoardFx } from '../src/fx/BoardFx';
import { captionOverlays } from '../src/fx/caption';
import { presentSteps } from '../src/fx/present';
import { emptyQueue, enqueue } from '../src/fx/queue';
import { SkipButton } from '../src/SkipButton';
import { createViewport } from '../src/viewport';
import { A, B, closureStep, cutStep, geometry, letters } from './event-pacing.support';

const css = readFileSync(join(__dirname, '../src/styles.css'), 'utf8');

describe('caption', () => {
  it('shows the newest live caption, and nothing without one', () => {
    expect(renderToStaticMarkup(createElement(EventCaption, { items: emptyQueue() }))).toBe('');
    const first = captionOverlays([cutStep(A, B)], letters, { seq: 1, speed: 1 });
    const second = captionOverlays([cutStep(B, A)], letters, { seq: 9, speed: 2 });
    const items = enqueue(enqueue(emptyQueue(), first, 0), second, 10);
    const html = renderToStaticMarkup(createElement(EventCaption, { items }));
    expect(html).toContain("B cut A&#x27;s trail");
    expect(html).not.toContain("A cut B");
    expect(html).toContain('role="status"');
    expect(html).toContain('class="fx-caption"');
    expect(html).toContain('animation-duration:800ms');
  });

  it('has a fade keyframe that the reduced-motion block switches off', () => {
    expect(css).toMatch(/@keyframes fx-caption/);
    expect(css).toMatch(/\.fx-caption\s*\{[^}]*animation-name:\s*fx-caption/);
  });
});

describe('skip', () => {
  it('renders nothing without an offer', () => {
    expect(renderToStaticMarkup(createElement(SkipButton, { offer: undefined, onSkipReplay: () => undefined }))).toBe('');
  });

  it('renders the offer label and reports its mode on click', () => {
    const asked: string[] = [];
    const props = { offer: { label: 'Skip to my turn', mode: 'toMyTurn' as const }, onSkipReplay: (m: string) => asked.push(m) };
    const html = renderToStaticMarkup(createElement(SkipButton, props));
    expect(html).toContain('Skip to my turn');
    expect(html).toContain('class="skip-replay"');
    expect(html).toContain('type="button"');
    const el = SkipButton(props) as ReactElement<{ onClick: () => void }>;
    el.props.onClick();
    expect(asked).toEqual(['toMyTurn']);
  });

  it('has a stylesheet rule', () => {
    expect(css).toMatch(/\.skip-replay\s*\{/);
  });
});

describe('territory hold', () => {
  const render = (): string => {
    const overlays = presentSteps([closureStep()], { geometry, seq: 0 }).filter(
      (o) => o.kind === 'territoryHold',
    );
    const items = enqueue(emptyQueue(), overlays, 0);
    return renderToStaticMarkup(
      createElement(BoardFx, {
        geometry,
        layout: makeLayout(),
        viewport: createViewport(800, 600, { x: 0, y: 0 }, 48),
        items,
      }),
    );
  };

  it('paints each held cell on the board ground, in its old look', () => {
    const html = render();
    expect(html).toContain('class="fx-territory-hold"');
    expect(html).toContain(`fill="${BOARD_BG}"`);
    expect(html).toContain(`fill="${EMPTY_FILL}"`);
    expect(html).toContain(`fill="${styleFor(B).fill}"`);
    expect(html).toContain(`fill="${styleFor(A).trailFill}"`);
    expect(html).toContain('animation-duration:280ms');
  });

  it('ends on hidden, and reduced motion drops it', () => {
    expect(css).toMatch(/@keyframes fx-territory-hold/);
    expect(css).toMatch(/\.fx-territory-hold\s*\{[^}]*animation-name:\s*fx-territory-hold/);
    expect(css).toMatch(/prefers-reduced-motion: reduce\)\s*\{[^@]*\.fx-territory-hold\s*\{\s*display:\s*none/);
  });

  it('a caption overlay draws nothing on the board', () => {
    const items = enqueue(emptyQueue(), captionOverlays([cutStep()], letters, { seq: 1, speed: 1 }), 0);
    const html = renderToStaticMarkup(
      createElement(BoardFx, {
        geometry,
        layout: makeLayout(),
        viewport: createViewport(800, 600, { x: 0, y: 0 }, 48),
        items,
      }),
    );
    expect(html).toBe('<g class="board-fx" style="pointer-events:none"><g></g></g>');
  });
});
