/**
 * docs/spec/phone-viewport/phone-viewport.edge-cases.feature.
 *
 * @see docs/spec/phone-viewport/phone-viewport.md
 */

import { describe, expect, it } from 'vitest';
import {
  GAME_SIGNED_OUT_COPY,
  SESSION_EXPIRED_COPY,
  gameSignInNote,
  lockedPressNote,
} from '../src/online-shell-ui';
import { submitNote } from '../src/online-submit';
import { renderHud } from './board-selection-model.support';

describe('Only a signed-out online game asks for sign-in (D2)', () => {
  it.each([
    [false, false, false, undefined],
    [false, false, true, undefined],
    [true, true, false, undefined],
    [true, true, true, undefined],
    [true, false, false, GAME_SIGNED_OUT_COPY],
    [true, false, true, SESSION_EXPIRED_COPY],
  ] as const)(
    'online %s, signed in %s, expired %s',
    (online, signedIn, sessionExpired, sentence) => {
      expect(gameSignInNote({ online, signedIn, sessionExpired })).toBe(sentence);
    },
  );

  it('A signed-in or local HUD has no prompt and no chooser slot', () => {
    const html = renderHud();

    expect(html).not.toContain('conquarrow-gis-chooser');
    expect(html).not.toContain('Sign in with Google');
    expect(html).not.toContain('hud-signin');
  });
});

describe('The refusal line (D3)', () => {
  it('is absent when there is no refusal', () => {
    expect(renderHud()).not.toContain('lobby-byok-warn');
    expect(renderHud({ illegal: 'nope' })).toContain('lobby-byok-warn');
  });
});

describe('A locked press names a held submit (D4)', () => {
  it.each([
    [false, true, submitNote('held')],
    [true, true, undefined],
    [false, false, undefined],
    [true, false, undefined],
  ] as const)('submitting %s, pending %s', (submitting, submitPending, note) => {
    expect(lockedPressNote({ submitting, submitPending })).toBe(note);
  });

  it('The held note is a real sentence that names the sign-in', () => {
    expect(submitNote('held')).toMatch(/sign in/i);
  });
});
