/**
 * P119 D8 — what the screen says, as data. Components render these fields and
 * nothing else; every sentence is in `COPY` and asserted verbatim.
 *
 * @see docs/spec/replay-viewer/replay-viewer.md#copy
 */

import type { ArrowId, GameState, GeometryPort, VertexId } from '@conquarrow/contracts';
import { cullArrows, cullVertices } from '../cull';
import { captionText } from '../fx/caption';
import { victoryFx, type VictoryFx } from '../fx/victory';
import type { Viewport } from '../viewport';
import type { Pace, ViewerConfig } from './config';
import { feedRows, turnAt, type FeedRow } from './feed';
import { seatNamesOf, seatViewsOf, type SeatView } from './labels';
import { shownFrame, type ViewerModel } from './machine';
import { paceLabel, samePace } from './pacing';
import type { LoadError, SourceKind } from './sources';
import { bufferedOf, divergence, isComplete, type Frame, type Timeline, type TimelineRules } from './timeline';

const MB = 1024 * 1024;

/** `8 MB`, `1.5 MB`. */
export const formatLimit = (bytes: number): string => `${String(Math.round((bytes / MB) * 10) / 10)} MB`;

export const COPY = {
  notJson: "This isn't a Conquarrow log: it isn't valid JSON, or the file was cut off. Download it again.",
  tooLarge: (limit: number) => `This file is larger than the viewer opens (${formatLimit(limit)}).`,
  notALog: 'This is JSON, but not a Conquarrow game log.',
  unsupportedVersion: (version: string, accepted: string) =>
    `This log is format version ${version}. This build opens ${accepted}.`,
  badConfig: (reason: string) => `The log's match setup can't be opened: ${reason}.`,
  badMoves: 'The log has no list of moves.',
  unfinishedRefused: 'This game has no winner yet, and this build opens finished games only.',
  unauthorized: 'Sign in to watch this game.',
  forbidden: 'You are not a player in this game.',
  notFound: 'This game no longer exists.',
  failed: 'Could not load the game. Try again.',
  readFailed: 'Could not read that file. Choose it again.',
  noLastMatch: 'There is no last match saved on this device.',
  badEntry: (k: number, reason: string) =>
    `Played up to move ${String(k)}. Entry ${String(k + 1)} of the file is not a move (${reason}), so the rest was not read.`,
  limit: (k: number) => `Showing the first ${String(k)} moves. This log has more than the viewer's limit.`,
  stop: (k: number, reason: string) =>
    `Played up to move ${String(k)}. Move ${String(k + 1)} is not legal in this position (${reason}). The log may have been recorded under older rules.`,
  diverged: (what: string) =>
    `This log replays to a different ending than it recorded (${what}). It may have been recorded under older rules, so positions may differ from what was played.`,
  unfinished: 'End of log. The game was still in progress.',
  endOfLog: 'End of log.',
  wins: (label: string) => `${label} wins.`,
  empty: 'No moves yet. This game has not started.',
  loading: (buffered: number, total: number) => `Loading position… ${String(buffered)} of ${String(total)}`,
  opening: 'Loading the game…',
  finalPosition: 'Final position',
  turn: (turn: number, label: string) => `Turn ${String(turn)} · ${label}`,
  move: (frame: number, total: number) => `Move ${String(frame)} of ${String(total)}`,
  localTitle: 'Local match',
  onlineTitle: 'Online game',
} as const;

export const errorText = (error: LoadError): string => {
  switch (error.code) {
    case 'not-json':
      return COPY.notJson;
    case 'too-large':
      return COPY.tooLarge(error.limit);
    case 'not-a-log':
      return COPY.notALog;
    case 'unsupported-version':
      return COPY.unsupportedVersion(error.version, error.accepted);
    case 'bad-config':
      return COPY.badConfig(error.reason);
    case 'bad-moves':
      return COPY.badMoves;
    case 'unfinished':
      return COPY.unfinishedRefused;
    case 'unauthorized':
      return COPY.unauthorized;
    case 'forbidden':
      return COPY.forbidden;
    case 'not-found':
      return COPY.notFound;
    case 'failed':
      return COPY.failed;
    case 'read-failed':
      return COPY.readFailed;
    case 'no-last-match':
      return COPY.noLastMatch;
  }
};

export type ErrorAction = 'signIn' | 'retry' | 'chooseFile' | 'lobby';

/** E1, E43: what an error screen offers. */
export const errorActions = (error: LoadError, source: SourceKind): readonly ErrorAction[] => {
  if (error.code === 'unauthorized') return ['signIn', 'lobby'];
  if (error.code === 'failed') return ['retry', 'lobby'];
  if (error.code === 'forbidden' || error.code === 'not-found' || source === 'online' || source === 'live') {
    return ['lobby'];
  }
  return ['chooseFile', 'lobby'];
};

export interface PaceOption {
  readonly label: string;
  readonly pace: Pace;
  readonly selected: boolean;
}

export interface ControlsView {
  /** E16: nothing to play. */
  readonly disabled: boolean;
  readonly playing: boolean;
  readonly canBack: boolean;
  readonly canForward: boolean;
  readonly paces: readonly PaceOption[];
  readonly follow: boolean;
  readonly scrub: { readonly value: number; readonly max: number };
  readonly turn: { readonly value: number; readonly max: number };
}

export interface BoardView {
  readonly state: GameState;
  readonly viewport: Viewport;
  readonly arrows: readonly ArrowId[];
  readonly vertices: ReadonlySet<VertexId>;
  readonly victory: VictoryFx;
}

export interface ReadyView {
  readonly screen: 'ready';
  readonly title: string;
  readonly seats: readonly SeatView[];
  readonly turnLine: string;
  readonly moveLine: string;
  readonly loadingLine?: string;
  readonly progress: { readonly buffered: number; readonly total: number };
  readonly caption?: string;
  readonly endLine?: string;
  readonly notices: readonly string[];
  readonly feed: readonly FeedRow[];
  readonly controls: ControlsView;
  readonly board: BoardView;
}

export type ViewerView =
  | { readonly screen: 'loading'; readonly text: string }
  | { readonly screen: 'error'; readonly text: string; readonly actions: readonly ErrorAction[] }
  | ReadyView;

export interface ViewStatics {
  readonly geometry: GeometryPort;
  readonly rules: TimelineRules;
  readonly config: ViewerConfig;
  readonly source: SourceKind;
}

/** Fault, stop, divergence and the empty log, in that order. */
export const noticesOf = (timeline: Timeline): readonly string[] => {
  const { record, stop } = timeline;
  const out: string[] = [];
  if (record.moves.length === 0 && record.fault === undefined) out.push(COPY.empty);
  const fault = record.fault;
  if (fault?.kind === 'bad-entry') out.push(COPY.badEntry(fault.index, fault.reason));
  if (fault?.kind === 'limit') out.push(COPY.limit(fault.index));
  if (stop !== undefined) out.push(COPY.stop(stop.index, stop.reason));
  const diverged = divergence(timeline);
  if (diverged.length > 0) out.push(COPY.diverged(diverged.join('; ')));
  return out;
};

/** D8: the end line, at the last frame of a fully built log with moves. */
export const endLineOf = (
  timeline: Timeline,
  shown: number,
  names: (player: GameState['activePlayer']) => string,
  rules: TimelineRules,
): string | undefined => {
  if (timeline.length === 0 || shown !== timeline.length || !isComplete(timeline)) return undefined;
  const state = (timeline.frames[shown] as Frame).state;
  if (state.winner !== undefined) return COPY.wins(names(state.winner));
  const clean = timeline.stop === undefined && timeline.record.fault === undefined;
  return clean && rules.legalMoves(state).length > 0 ? COPY.unfinished : COPY.endOfLog;
};

const titleOf = (timeline: Timeline): string =>
  timeline.record.name ?? (timeline.record.format === 'online-export' ? COPY.onlineTitle : COPY.localTitle);

const readyView = (model: ViewerModel, timeline: Timeline, statics: ViewStatics): ReadyView => {
  const { geometry, config } = statics;
  const { cursor, camera } = model;
  const shown = shownFrame(timeline, cursor.cursor);
  const buffered = bufferedOf(timeline);
  const frame = timeline.frames[shown] as Frame;
  const state = frame.state;
  const players = (timeline.frames[0] as Frame).state.players;
  const names = seatNamesOf(timeline.record, players);
  const endLine = endLineOf(timeline, shown, names, statics.rules);
  const caption = captionText(frame.events, names);
  const atFinal = endLine !== undefined && state.winner !== undefined;
  const viewport = camera.viewport;
  return {
    screen: 'ready',
    title: titleOf(timeline),
    seats: seatViewsOf(timeline.record, players),
    turnLine: atFinal ? COPY.finalPosition : COPY.turn(timeline.turnOf[shown] ?? 1, names(state.activePlayer)),
    moveLine: COPY.move(shown, timeline.length),
    ...(cursor.cursor > buffered ? { loadingLine: COPY.loading(buffered, timeline.length) } : {}),
    progress: { buffered, total: timeline.length },
    ...(caption === undefined ? {} : { caption }),
    ...(endLine === undefined ? {} : { endLine }),
    notices: noticesOf(timeline),
    feed: feedRows(timeline, shown, names, config.feedWindow),
    controls: {
      disabled: timeline.length === 0,
      playing: cursor.playing,
      canBack: cursor.cursor > 0,
      canForward: cursor.cursor < timeline.length,
      paces: config.paces.map((pace) => ({ label: paceLabel(pace), pace, selected: samePace(pace, cursor.pace) })),
      follow: cursor.follow,
      scrub: { value: cursor.cursor, max: timeline.length },
      turn: { value: turnAt(timeline, shown), max: timeline.turnStarts.length },
    },
    board: {
      state,
      viewport,
      arrows: cullArrows(geometry, viewport),
      vertices: cullVertices(geometry, viewport),
      victory: victoryFx(state, geometry),
    },
  };
};

export const viewOf = (model: ViewerModel, statics: ViewStatics): ViewerView => {
  // `error` is set exactly while the phase is `error` (machine.ts).
  if (model.error !== undefined) {
    return { screen: 'error', text: errorText(model.error), actions: errorActions(model.error, statics.source) };
  }
  const timeline = model.timeline;
  if (timeline === undefined) return { screen: 'loading', text: COPY.opening };
  return readyView(model, timeline, statics);
};
