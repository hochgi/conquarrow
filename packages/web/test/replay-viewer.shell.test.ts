// @vitest-environment happy-dom
/**
 * P119 D5 — the route switch: a replay route shows the viewer over the shared
 * host; any other route is the App, unchanged; a hash change switches.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { Shell } from '../src/Shell';
import { settle } from './replay-viewer.support';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('Shell', () => {
  it('#/replay shows the picker; leaving the route shows the App; coming back shows the viewer', async () => {
    window.location.hash = '#/replay';
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(createElement(Shell));
      await settle();
    });
    expect(container.textContent).toContain('Watch a replay');
    await act(async () => {
      window.location.hash = '';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      await settle();
    });
    expect(container.textContent).not.toContain('Watch a replay');
    expect(container.querySelector('.lobby')).not.toBeNull();
    await act(async () => {
      window.location.hash = '#/replay';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      await settle();
    });
    expect(container.textContent).toContain('Watch a replay');
    act(() => {
      root.unmount();
    });
    window.location.hash = '';
  });
});

describe('styles', () => {
  it('every class the viewer renders has a rule, and Follow shows when it is on', () => {
    const css = readFileSync(join(__dirname, '../src/styles.css'), 'utf8');
    for (const name of [
      'replay',
      'replay-header',
      'replay-title',
      'replay-seats',
      'replay-badge',
      'replay-model',
      'replay-turn-line',
      'replay-buffer',
      'replay-loading',
      'replay-caption',
      'replay-end',
      'replay-notice',
      'replay-controls',
      'replay-transport',
      'replay-scrub',
      'replay-settings',
      'replay-turn',
      'replay-feed',
      'replay-feed-current',
      'replay-feed-moves',
      'replay-feed-move',
      'replay-feed-shown',
      'replay-status',
      'replay-actions',
      'replay-file',
      'lobby-replay',
    ]) {
      expect(css).toMatch(new RegExp(`\\.${name}[\\s,.:>{\\[]`));
    }
    expect(css).toContain(".replay-settings button[aria-pressed='true']");
  });
});
