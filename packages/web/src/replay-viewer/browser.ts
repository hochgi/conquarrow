/**
 * P119 — the browser's ports for the viewer: `location.hash`, the last-match
 * slot (read only), timers and clock, the board size, and the shared online
 * host. The only module of the feature that touches `window`.
 *
 * @see docs/spec/replay-viewer/replay-viewer.md
 */

import type { GameState } from '@conquarrow/contracts';
import { makeMatch, makeTiling, makeLayout } from '@conquarrow/geometry-tiling';
import { makeRules } from '@conquarrow/rules-core';
import { LAST_MATCH_STORAGE_KEY, withWinner, type MatchLog } from '../matchLog';
import { parsePagesHash } from '../online-hash';
import type { WebOnlineHost } from '../online-host';
import { boardSize } from './camera';
import { VIEWER_CONFIG } from './config';
import { createHandoff, entryOffers, watch, type HashPort, type ReplayEntryProps } from './entry';
import type { ViewerServices } from './session';
import { createExportCache, lastMatchSaved, type LastMatchPort } from './sources';

export const browserHash: HashPort = {
  get: () => window.location.hash,
  set: (hash) => {
    window.location.hash = hash;
  },
};

/** `useSyncExternalStore`'s subscribe for `location.hash`. */
export const subscribeHash = (listener: () => void): (() => void) => {
  window.addEventListener('hashchange', listener);
  return () => {
    window.removeEventListener('hashchange', listener);
  };
};

export const browserLastMatch: LastMatchPort = {
  read: () => window.localStorage.getItem(LAST_MATCH_STORAGE_KEY) ?? undefined,
};

/** One per tab: the local log handed to `#/replay`, and finished exports. */
export const replayHandoff = createHandoff();
export const exportCache = createExportCache();

export const watchReplay = watch({ hash: browserHash, handoff: replayHandoff });

/** The lobby's *Open a log file…* and *Review last match*. */
export const lobbyReplay = (): ReplayEntryProps => ({
  offers: entryOffers('lobby', { hasLastMatch: lastMatchSaved(browserLastMatch) }, VIEWER_CONFIG),
  onWatch: watchReplay,
});

/** The game-over HUD's *Watch replay*: online when a game route is on screen, else the local match. */
export const hudReplay = (board: {
  readonly winner: GameState['winner'];
  readonly online: boolean;
  readonly log: MatchLog;
}): ReplayEntryProps => {
  const route = parsePagesHash(browserHash.get());
  const online =
    board.online && route.kind === 'game' ? { groupHash: route.groupHash, gameNumber: route.gameNumber } : undefined;
  const log = withWinner(board.log, board.winner);
  const winner = board.winner === undefined ? undefined : String(board.winner);
  return {
    offers: entryOffers('hud', { board: { winner, log, online } }, VIEWER_CONFIG),
    onWatch: watchReplay,
  };
};

const geometry = makeTiling();
const layout = makeLayout();
const rules = makeRules(geometry);

/** The services a session gets in the browser, over the shared online host. */
export const browserServices = (host: WebOnlineHost | undefined): ViewerServices => ({
  config: VIEWER_CONFIG,
  geometry,
  layout,
  rules,
  makeMatch,
  fetchExport: (groupHash, gameNumber) =>
    host === undefined
      ? Promise.resolve({ ok: false, reason: 'failed' })
      : host.adapter().fetchExport(groupHash, gameNumber),
  cache: exportCache,
  lastMatch: browserLastMatch,
  handoff: replayHandoff,
  hash: browserHash,
  schedule: (delayMs, run) => window.setTimeout(run, delayMs),
  cancel: (handle) => {
    window.clearTimeout(handle as number);
  },
  now: () => performance.now(),
  promptSignIn: () => {
    host?.promptSignIn();
  },
  size: () => boardSize(window, VIEWER_CONFIG),
});
