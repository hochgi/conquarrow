/**
 * P111: the in-replay Skip control. Shown only while a burst plays; the
 * label and mode come from `skipOffer`.
 *
 * @see docs/spec/event-pacing/event-pacing.md
 */

import type { ReactElement } from 'react';
import type { SkipMode, SkipOffer } from './fx/skip';

export const SkipButton = ({
  offer,
  onSkipReplay,
}: {
  readonly offer: SkipOffer | undefined;
  readonly onSkipReplay: (mode: SkipMode) => void;
}): ReactElement | null => {
  if (offer === undefined) return null;
  return (
    <button
      type="button"
      className="skip-replay"
      onClick={() => {
        onSkipReplay(offer.mode);
      }}
    >
      {offer.label}
    </button>
  );
};
