// @vitest-environment happy-dom
/**
 * P119 D5 — the route switch: a replay route shows the viewer over the shared
 * host; any other route is the App, unchanged; a hash change switches.
 */

import { readdirSync, readFileSync } from 'node:fs';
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

  it('S5.5 #/g/<group>/<game>/replay mounts the viewer for that game, not the board', async () => {
    window.location.hash = '#/g/grp/4/replay/7';
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(createElement(Shell));
      await settle();
    });
    expect(container.querySelector('.replay-status')).not.toBeNull();
    expect(container.querySelector('.lobby')).toBeNull();
    act(() => {
      root.unmount();
    });
    container.remove();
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

describe('invariants 22 and 23: the shape of the code', () => {
  const dir = join(__dirname, '../src/replay-viewer');
  const files = readdirSync(dir);
  const code = (name: string): string =>
    readFileSync(join(dir, name), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');

  it('the pure modules touch no React, DOM, network, storage or clock; browser.ts holds the ports', () => {
    const pure = files.filter((f) => f.endsWith('.ts') && f !== 'browser.ts');
    expect(pure.length).toBeGreaterThan(10);
    for (const name of pure) {
      expect(code(name), name).not.toMatch(/from 'react|\b(window|document|localStorage|fetch|Date|performance|setTimeout)\b/);
    }
    expect(code('browser.ts')).toMatch(/\bwindow\b/);
  });

  it('components hold no state or effect; ViewerHost.tsx is the only hook module', () => {
    const components = files.filter((f) => f.endsWith('.tsx'));
    expect(components).toContain('ViewerHost.tsx');
    for (const name of components.filter((f) => f !== 'ViewerHost.tsx')) {
      expect(code(name), name).not.toMatch(/\buse[A-Z]\w*\(/);
    }
  });

  it('no Stryker disable in the new code', () => {
    for (const name of files) expect(readFileSync(join(dir, name), 'utf8'), name).not.toMatch(/Stryker (disable|restore)/);
  });
});
