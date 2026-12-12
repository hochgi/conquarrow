/**
 * P119 D9 — the entry buttons a surface shows: one per offer from
 * `entryOffers`. The list decides which exist; the surface only renders them.
 */

import type { ReactElement } from 'react';
import type { ReplayEntryProps } from './entry';

export const ReplayOffers = ({ offers, onWatch }: ReplayEntryProps): ReactElement | null =>
  offers.length === 0 ? null : (
    <div className="lobby-replay">
      {offers.map((offer) => (
        <button
          key={offer.id}
          type="button"
          className="lobby-byok-test"
          onClick={() => {
            onWatch(offer.target);
          }}
        >
          {offer.label}
        </button>
      ))}
    </div>
  );

