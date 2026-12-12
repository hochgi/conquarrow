/**
 * P119 — transport, speed, scrub, turn jump, follow and zoom. Stateless: every
 * control dispatches exactly one message; what is enabled comes from the view.
 */

import type { ReactElement } from 'react';
import type { ViewerMsg } from './machine';
import type { ControlsView } from './view-model';

export interface ViewerControlsProps {
  readonly controls: ControlsView;
  readonly dispatch: (msg: ViewerMsg) => void;
}

export const ViewerControls = ({ controls, dispatch }: ViewerControlsProps): ReactElement => {
  const { disabled, playing, canBack, canForward, paces, follow, scrub, turn } = controls;
  return (
    <div className="replay-controls" role="toolbar" aria-label="Replay controls">
      <div className="replay-transport">
        <button type="button" aria-label="To start" disabled={disabled || !canBack} onClick={() => { dispatch({ type: 'act', action: { type: 'toStart' } }); }}>
          ⏮
        </button>
        <button type="button" aria-label="Previous turn" disabled={disabled || !canBack} onClick={() => { dispatch({ type: 'act', action: { type: 'prevTurn' } }); }}>
          ⏪
        </button>
        <button type="button" aria-label="Step back" disabled={disabled || !canBack} onClick={() => { dispatch({ type: 'act', action: { type: 'step', by: -1 } }); }}>
          ◀
        </button>
        <button type="button" className="replay-play" disabled={disabled} onClick={() => { dispatch({ type: 'act', action: { type: 'toggle' } }); }}>
          {playing ? 'Pause' : 'Play'}
        </button>
        <button type="button" aria-label="Step forward" disabled={disabled || !canForward} onClick={() => { dispatch({ type: 'act', action: { type: 'step', by: 1 } }); }}>
          ▶
        </button>
        <button type="button" aria-label="Next turn" disabled={disabled || !canForward} onClick={() => { dispatch({ type: 'act', action: { type: 'nextTurn' } }); }}>
          ⏩
        </button>
        <button type="button" aria-label="To end" disabled={disabled || !canForward} onClick={() => { dispatch({ type: 'act', action: { type: 'toEnd' } }); }}>
          ⏭
        </button>
      </div>
      <input
        className="replay-scrub"
        type="range"
        aria-label="Move"
        min={0}
        max={scrub.max}
        value={scrub.value}
        disabled={disabled}
        onChange={(event) => { dispatch({ type: 'act', action: { type: 'seek', to: Number(event.currentTarget.value) } }); }}
      />
      <div className="replay-settings">
        <label>
          Speed{' '}
          <select
            aria-label="Speed"
            value={paces.findIndex((p) => p.selected)}
            onChange={(event) => {
              const option = paces[Number(event.currentTarget.value)];
              if (option !== undefined) dispatch({ type: 'act', action: { type: 'setPace', pace: option.pace } });
            }}
          >
            {paces.map((option, index) => (
              <option key={option.label} value={index}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Turn{' '}
          <input
            className="replay-turn"
            type="number"
            aria-label="Turn"
            min={1}
            max={turn.max}
            value={turn.value}
            disabled={disabled}
            onChange={(event) => { dispatch({ type: 'act', action: { type: 'jumpTurn', turn: Number(event.currentTarget.value) } }); }}
          />
        </label>
        <button type="button" aria-pressed={follow} onClick={() => { dispatch({ type: 'act', action: { type: 'toggleFollow' } }); }}>
          Follow
        </button>
        <button type="button" aria-label="Zoom out" onClick={() => { dispatch({ type: 'camera', msg: { type: 'zoom', by: -1 } }); }}>
          −
        </button>
        <button type="button" aria-label="Zoom in" onClick={() => { dispatch({ type: 'camera', msg: { type: 'zoom', by: 1 } }); }}>
          +
        </button>
      </div>
    </div>
  );
};
