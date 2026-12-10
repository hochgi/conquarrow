/**
 * P119 D13 — keys to commands, pure. The bindings are `VIEWER_CONFIG.keys`.
 *
 * Ignored with Ctrl, Alt or Meta down, and while a field (the speed control,
 * the scrub bar, a text box) has focus. A focused button keeps its own Space.
 *
 * @see docs/spec/replay-viewer/replay-viewer.md
 */

import type { KeyBinding, KeyCommand } from './config';
import type { ViewerMsg } from './machine';

/** What has focus, as far as keys care. */
export type FocusKind = 'none' | 'button' | 'field';

export interface KeyInput {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly metaKey: boolean;
  readonly focus: FocusKind;
}

const FIELDS: ReadonlySet<string> = new Set(['INPUT', 'SELECT', 'TEXTAREA']);

/** The focus kind of an element, from its tag name. */
export const focusKindOf = (element: { readonly tagName: string } | null): FocusKind => {
  if (element === null) return 'none';
  if (FIELDS.has(element.tagName)) return 'field';
  return element.tagName === 'BUTTON' ? 'button' : 'none';
};

export const keyCommand = (input: KeyInput, bindings: readonly KeyBinding[]): KeyCommand | undefined => {
  if (input.ctrlKey || input.altKey || input.metaKey || input.focus === 'field') return undefined;
  if (input.focus === 'button' && input.key === ' ') return undefined;
  return bindings.find((b) => b.key === input.key && (b.shift ?? false) === input.shiftKey)?.command;
};

/** The parts of a DOM keyboard event the viewer reads. */
export interface KeyEventLike {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly metaKey: boolean;
  readonly target: unknown;
  preventDefault(): void;
}

const tagOf = (target: unknown): { readonly tagName: string } | null =>
  typeof target === 'object' && target !== null && typeof (target as { tagName?: unknown }).tagName === 'string'
    ? (target as { readonly tagName: string })
    : null;

/** A key on the viewer: dispatch its command and keep the browser from acting on it. */
export const handleViewerKey = (
  event: KeyEventLike,
  bindings: readonly KeyBinding[],
  dispatch: (msg: ViewerMsg) => void,
): void => {
  const command = keyCommand(
    {
      key: event.key,
      shiftKey: event.shiftKey,
      ctrlKey: event.ctrlKey,
      altKey: event.altKey,
      metaKey: event.metaKey,
      focus: focusKindOf(tagOf(event.target)),
    },
    bindings,
  );
  if (command === undefined) return;
  event.preventDefault();
  dispatch({ type: 'command', command });
};
