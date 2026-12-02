/**
 * P111: the HUD line naming the latest major event ("A cut B's trail"). It
 * reads the effect queue, so it lives exactly as long as its caption overlay
 * and is dropped with it. Announced politely to screen readers.
 *
 * @see docs/spec/event-pacing/event-pacing.md
 */

import type { ReactElement } from 'react';
import type { FxItem } from './fx/queue';
import { overlaysOfKind } from './fx/queue';

export const EventCaption = ({
  items,
}: {
  readonly items: readonly FxItem[];
}): ReactElement | null => {
  const caption = overlaysOfKind(items, 'caption').at(-1);
  if (caption === undefined) return null;
  return (
    <div
      key={caption.id}
      className="fx-caption"
      role="status"
      aria-live="polite"
      style={{ animationDuration: `${String(caption.durationMs)}ms` }}
    >
      {caption.text}
    </div>
  );
};
