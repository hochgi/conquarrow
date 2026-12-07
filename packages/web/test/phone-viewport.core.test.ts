/**
 * docs/spec/phone-viewport/phone-viewport.core.feature — one test per scenario.
 *
 * @see docs/spec/phone-viewport/phone-viewport.md
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  GAME_SIGNED_OUT_COPY,
  SESSION_EXPIRED_COPY,
  gameSignInNote,
} from '../src/online-shell-ui';
import { renderHud } from './board-selection-model.support';

const css = readFileSync(join(__dirname, '../src/styles.css'), 'utf8');

/** The declaration block of the first rule whose selector list is exactly `selector`. */
const ruleBody = (selector: string): string => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`, 'm').exec(css)?.[1] ?? '';
};

describe('The page is no wider than the viewport (D1)', () => {
  it('A body-level element offset far to the right does not widen the page', () => {
    // A positioned body is the containing block of a body-level absolute element
    // (Google's `#g_a11y_announcement`, right: -10000px), so body's own
    // overflow-x clips it. Measured in a 412 px Chrome emulation: documentElement
    // scrollWidth 10412 without this, 412 with it.
    const body = ruleBody('body');
    expect(body).toMatch(/position:\s*relative/);
    expect(ruleBody('html,\nbody,\n#root')).toMatch(/overflow-x:\s*hidden/);
  });
});

describe('A signed-out online game shows the sign-in prompt (D2)', () => {
  it('An online game while signed out shows the prompt under the action row', () => {
    const html = renderHud({ signInNote: GAME_SIGNED_OUT_COPY, illegal: 'refused' });

    const actions = html.indexOf('class="actions"');
    const prompt = html.indexOf('class="hud-signin"');
    expect(prompt).toBeGreaterThan(actions);
    expect(html).toContain('role="alert"');
    expect(html).toContain(GAME_SIGNED_OUT_COPY);
    expect(html).toContain('Sign in with Google');
    expect(html).toContain('id="conquarrow-gis-chooser"');
    expect(html.indexOf('id="conquarrow-gis-chooser"')).toBeGreaterThan(prompt);
    expect(html.indexOf('refused')).toBeGreaterThan(html.indexOf('id="conquarrow-gis-chooser"'));
  });

  it('An expired session says so', () => {
    expect(gameSignInNote({ online: true, signedIn: false, sessionExpired: true })).toBe(
      SESSION_EXPIRED_COPY,
    );
  });
});

describe('A refusal is not below the fold (D3)', () => {
  it('The refusal line comes before the turn banner', () => {
    const html = renderHud({ illegal: 'You are signed out, so nothing was sent.' });

    const refusal = html.indexOf('You are signed out, so nothing was sent.');
    expect(refusal).toBeGreaterThan(html.indexOf('class="actions"'));
    expect(refusal).toBeLessThan(html.indexOf('class="banner'));
  });
});
