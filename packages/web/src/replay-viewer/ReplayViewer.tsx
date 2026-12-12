/**
 * P119 — the replay screen. Stateless: `(view, dispatch) → element`. The board
 * is the existing `Board`, with no selection, route or movable marks.
 */

import type { ArrowId, GeometryPort } from '@conquarrow/contracts';
import type { TilingLayout } from '@conquarrow/geometry-tiling';
import type { ReactElement } from 'react';
import { Board } from '../Board';
import type { InputHighlights } from '../input/modes';
import { routePaint } from '../route';
import { selectionPaint } from '../selectionChrome';
import { pointerFromEvent, wheelFromEvent } from './camera';
import type { KeyBinding } from './config';
import { handleViewerKey } from './keys';
import type { ViewerMsg } from './machine';
import type { PickedFile } from './sources';
import { ViewerControls } from './ViewerControls';
import { ViewerFeed } from './ViewerFeed';
import { ViewerError, ViewerLoading } from './ViewerStatus';
import type { ReadyView, ViewerView } from './view-model';

const NO_HIGHLIGHTS: InputHighlights = { targets: new Set<ArrowId>() };
const NO_CHROME = selectionPaint({ phase: { kind: 'idle' }, highlights: NO_HIGHLIGHTS, pointer: 'fine' });
const NO_ROUTE = routePaint({ phase: { kind: 'idle' }, pointer: 'fine' });
const NO_MOVABLE: ReadonlySet<ArrowId> = new Set<ArrowId>();

export interface BoardStatics {
  readonly geometry: GeometryPort;
  readonly layout: TilingLayout;
  readonly keys: readonly KeyBinding[];
}

export interface ReplayViewerProps {
  readonly view: ViewerView;
  readonly dispatch: (msg: ViewerMsg) => void;
  readonly statics: BoardStatics;
  readonly onOpenFile: (file: PickedFile) => void;
}

const ReadyScreen = ({
  view,
  dispatch,
  statics,
}: {
  readonly view: ReadyView;
  readonly dispatch: (msg: ViewerMsg) => void;
  readonly statics: BoardStatics;
}): ReactElement => (
  <div
    className="replay"
    tabIndex={0}
    onKeyDown={(event) => {
      handleViewerKey(event, statics.keys, dispatch);
    }}
  >
    <header className="replay-header">
      <button type="button" className="replay-back" onClick={() => { dispatch({ type: 'leave' }); }}>
        Back to lobby
      </button>
      <h2 className="replay-title">{view.title}</h2>
      <ul className="replay-seats">
        {view.seats.map((seat) => (
          <li key={seat.letter}>
            <span className="replay-seat-letter">{seat.letter}</span> {seat.label}
            {seat.badge === undefined ? null : <span className="replay-badge">{seat.badge}</span>}
            {seat.model === undefined ? null : <span className="replay-model">{seat.model}</span>}
          </li>
        ))}
      </ul>
    </header>
    <Board
      geometry={statics.geometry}
      layout={statics.layout}
      state={view.board.state}
      viewport={view.board.viewport}
      arrows={view.board.arrows}
      vertices={view.board.vertices}
      highlights={NO_HIGHLIGHTS}
      chrome={NO_CHROME}
      route={NO_ROUTE}
      movable={NO_MOVABLE}
      victory={view.board.victory}
      onPointerDown={(e) => { dispatch({ type: 'camera', msg: { type: 'down', pointer: pointerFromEvent(e) } }); }}
      onPointerMove={(e) => { dispatch({ type: 'camera', msg: { type: 'move', pointer: pointerFromEvent(e) } }); }}
      onPointerUp={(e) => { dispatch({ type: 'camera', msg: { type: 'up', id: e.pointerId } }); }}
      onPointerLeave={(e) => { dispatch({ type: 'camera', msg: { type: 'up', id: e.pointerId } }); }}
      onPointerCancel={(e) => { dispatch({ type: 'camera', msg: { type: 'cancel', id: e.pointerId } }); }}
      onWheel={(e) => { dispatch({ type: 'camera', msg: wheelFromEvent(e) }); }}
    />
    <div className="replay-lines" aria-live="polite">
      <p className="replay-turn-line">{view.turnLine}</p>
      <p className="replay-move-line">
        {view.moveLine}
        <progress className="replay-buffer" max={Math.max(1, view.progress.total)} value={view.progress.buffered} />
      </p>
      {view.loadingLine === undefined ? null : <p className="replay-loading">{view.loadingLine}</p>}
      {view.caption === undefined ? null : <p className="replay-caption">{view.caption}</p>}
      {view.endLine === undefined ? null : <p className="replay-end">{view.endLine}</p>}
      {view.notices.map((notice) => (
        <p key={notice} className="replay-notice" role="note">
          {notice}
        </p>
      ))}
    </div>
    <ViewerControls controls={view.controls} dispatch={dispatch} />
    <ViewerFeed rows={view.feed} dispatch={dispatch} />
  </div>
);

export const ReplayViewer = ({ view, dispatch, statics, onOpenFile }: ReplayViewerProps): ReactElement => {
  switch (view.screen) {
    case 'loading':
      return <ViewerLoading text={view.text} />;
    case 'error':
      return <ViewerError text={view.text} actions={view.actions} dispatch={dispatch} onOpenFile={onOpenFile} />;
    case 'ready':
      return <ReadyScreen view={view} dispatch={dispatch} statics={statics} />;
  }
};
