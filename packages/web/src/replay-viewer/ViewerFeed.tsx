/**
 * P119 D8 — the move feed. Stateless: a row or a move is a button that seeks.
 */

import type { ReactElement } from 'react';
import type { FeedRow } from './feed';
import type { ViewerMsg } from './machine';

export interface ViewerFeedProps {
  readonly rows: readonly FeedRow[];
  readonly dispatch: (msg: ViewerMsg) => void;
}

export const ViewerFeed = ({ rows, dispatch }: ViewerFeedProps): ReactElement => (
  <ol className="replay-feed" aria-label="Moves">
    {rows.map((row) => (
      <li key={row.turn} className={row.current ? 'replay-feed-row replay-feed-current' : 'replay-feed-row'}>
        <button type="button" onClick={() => { dispatch({ type: 'act', action: { type: 'seek', to: row.seekTo } }); }}>
          {row.text}
        </button>
        {row.moves.length === 0 ? null : (
          <ol className="replay-feed-moves">
            {row.moves.map((move) => (
              <li key={move.frame}>
                <button
                  type="button"
                  className={move.current ? 'replay-feed-move replay-feed-shown' : 'replay-feed-move'}
                  aria-current={move.current ? 'step' : undefined}
                  onClick={() => { dispatch({ type: 'act', action: { type: 'seek', to: move.frame } }); }}
                >
                  {move.text}
                </button>
              </li>
            ))}
          </ol>
        )}
      </li>
    ))}
  </ol>
);
