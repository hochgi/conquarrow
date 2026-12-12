import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent, ReactElement, WheelEvent } from 'react';
import {
  DEFAULT_MATCH_CONFIG,
  endTurn,
  gameTitle,
  type ArrowId,
  type GameState,
  type MatchConfig,
  type Move,
  type OnlineHostPort,
  type PagesLobbyMode,
  type SubmitOutcome,
  type InviteSeat,
  type PlayerId,
  type ReplayBatch,
} from '@conquarrow/contracts';
import { makeLayout, makeMatch, makeTiling } from '@conquarrow/geometry-tiling';
import { isLost, makeRules } from '@conquarrow/rules-core';
import { styleFor } from './colors';
import { hasLegalStep, onlinePassMove, passIfExhausted } from './autoEndTurn';
import { Board } from './Board';
import { cullArrows, cullVertices } from './cull';
import { COARSE_HIT_PADDING_PX, hitArrow, hitSpawnerVertex } from './hit';
import { EliminationToasts } from './EliminationToasts';
import { Hud } from './Hud';
import type { TutorialHud } from './Hud';
import {
  ELIMINATION_TOAST_MS,
  eliminationToasts,
  lostSeatIds,
  matchIdentity,
  observeLosses,
  type EliminationToast,
  type LossMemory,
} from './lostSeat';
import { labelForSeat, seatLineLabel } from './seatLabel';
import { seatLineView } from './seatLine';
import { standingsForHud } from './standings';
import {
  localConfigKind,
  localTurnSeat,
  onlineTurnSeat,
  type TurnBannerSeat,
} from './turnBanner';
import type { InputMode, InputSnapshot } from './input/modes';
import { createInputMode } from './input/modes';
import { cancelPointer, pointerUpIntent, type PointerUpIntent } from './input/pointer';
import { Lobby } from './Lobby';
import type { LobbyResume } from './Lobby';
import {
  advanceCursor,
  emptyRecency,
  movableArrows,
  nextStack,
  panForSelection,
  pushRecency,
  turnAnchor,
} from './selection/cursor';
import type { RecencyStacks } from './selection/cursor';
import { mergeOptions, stripLines } from './selection/status';
import { TutorialOverlay } from './TutorialOverlay';
import { hydrateState } from './online-hydrate';
import { settleSubmit, submitNote } from './online-submit';
import { commitSequence, divergenceReport } from './online-replay';
import { parsePagesHash } from './online-hash';
import { isCallerToMove } from './online-pages';
import { usePagesHost } from './online-runtime';
import {
  EXPORT_FAILED_COPY,
  exportFileName,
  gameSignInNote,
  kindsForHost,
  lobbyLibraryDue,
  lockedPressNote,
  logFromOnlineBoard,
} from './online-shell-ui';
import { BUILD_STAMP } from './buildStamp';
import {
  downloadMatchLog,
  heuristicStamp,
  recordCuts,
  savedDownloadText,
} from './localExport';
import type { ByokRunStats, MatchLog, SeatDriverLog } from './matchLog';
import {
  appendMoves,
  appendMovesWithSummary,
  createMatchLog,
  downloadJsonText,
  matchSummaryLine,
  saveMatchLog,
  withByokStats,
  withWinner,
} from './matchLog';
import {
  LOCAL_RESUME_MODE,
  browserResumeBacking,
  createResumeStore,
  liveResumeMode,
  persistResume,
  replayResumeLog,
  resumeOffer,
  seatPlanFromLog,
  seatRuntimeFromPlan,
  shouldGuardLeave,
} from './resume';
import type { ResumeOffer } from './resume';
import { useResumeLeaveGuard } from './resumeLeave';
import { clearByokPlans, playLlmBotTurn } from './byokBot';
import type { OfferAbout } from '@conquarrow/byok-offer';
import { byokSeatAbout } from './byokAbout';
import { trackedSetter } from './trackedState';
import { isByokReady } from './byokConfig';
import { clearTargetLocks } from './targets';
import {
  aiSeatIds,
  byokConfigForSeat,
  driverSeatAt,
  planForModeSwitch,
  type DriverSeatConfig,
  firstHumanSeat,
  hasAiSeat,
  hasByokSeat,
  loadSeatPlan,
  saveSeatPlan,
  seatPlanReady,
  seatPlayerId,
  summarizeDrivers,
  type SeatConfig,
  type SeatPlan,
} from './seatPlan';
import {
  applyMovesSequentially,
  BOT_PLAYBACK_GAP_MS,
  localAiChairKey,
} from './botPlayback';
import {
  botsHeld,
  idlePaused,
  isAllBot,
  pauseKind,
  pauseOffered,
} from './botPause';
import { playBotTurn } from './opponent';
import { createCameraTween } from './cameraTween';
import { Settings } from './Settings';
import { loadPrefs, savePrefs, type Prefs } from './prefs';
import {
  cameraLocked,
  focusArrow as targetStack,
  groupTiming,
  isSpectatedSeat,
  showingMoves,
  restoreTarget,
  suppressed,
  type CameraTarget,
  type OwnSeat,
} from './spectate';
import { cameraCues, type CameraCue } from './cameraCues';
import { spectatedConversion, type ConversionFrame } from './conversionPlayback';
import { presentRefusal, refusalText, type FxOverlay } from './fx/present';
import { catchUpFor, effectiveSpeed, NO_CATCH_UP, type CatchUp } from './fx/catchUp';
import { presentPlayback, seatLabelOf, type PlaybackFxRefs } from './fx/playbackFx';
import { createSkipControl, skipOffer } from './fx/skip';
import { EventCaption } from './EventCaption';
import { SkipButton } from './SkipButton';
import {
  emptyQueue,
  enqueue,
  isResolving,
  pruneQueue,
  queueSettleMs,
  type FxItem,
} from './fx/queue';
import { celebrationWaitMs, victoryAt } from './fx/celebration';
import { loadSoundEnabled, playOverlayCues, saveSoundEnabled } from './fx/sound';
import { replaySteps } from './fx/steps';
import { ConvertTip } from './ConvertTip';
import { RouteDock } from './RouteDock';
import { CONVERT_REFUSED_COPY } from './refusedConvert';
import { countControl, routePaint } from './route';
import { selectionPaint, type PointerKind } from './selectionChrome';
import { spawnerInfoAt } from './spawnerInfo';
import { SpawnerTip } from './SpawnerTip';
import type { Viewport } from './viewport';
import { ZOOM, centerOn, createViewport, panBy, resize, toScreen, zoomAt } from './viewport';
import { hudReplay, lobbyReplay, watchReplay } from './replay-viewer/browser';
import { LESSONS, lessonById } from './tutorial/catalogue';
import { firstRunCardVisible, practiceBoard } from './tutorial/chrome';
import { decorateInputMode, restrictionFor } from './tutorial/restrict';
import type { TutoredSnapshot } from './tutorial/restrict';
import { lessonTargets, narrateCardBox, shouldPanToExpect } from './tutorial/stage';
import { TutorialSession } from './tutorial/session';
import { createProgressStore } from './tutorial/storage';
import type { Lesson } from './tutorial/types';
import { openingOf } from './tutorial/validate';

const geometry = makeTiling();
const layout = makeLayout();
const rules = makeRules(geometry);

const TUTORIAL_PROGRESS_KEY = 'conquarrow:tutorial-progress';

const tutorialBacking = {
  read: (): string | undefined => {
    if (typeof localStorage === 'undefined') return undefined;
    return localStorage.getItem(TUTORIAL_PROGRESS_KEY) ?? undefined;
  },
  write: (value: string): void => {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(TUTORIAL_PROGRESS_KEY, value);
  },
};

const pointerKindOf = (pointerType: string): PointerKind =>
  pointerType === 'touch' || pointerType === 'pen' ? 'coarse' : 'fine';

const hitPadding = (pointerType: string): { readonly paddingPx: number } | undefined =>
  pointerKindOf(pointerType) === 'coarse' ? { paddingPx: COARSE_HIT_PADDING_PX } : undefined;

/**
 * Layout-space centroid of an arrow tile — same space as `viewport.cx/cy`.
 *
 * Exported for P48: the spectated-turn camera speaks lattice points, so this is
 * the one place `ArrowId -> {x, y}` happens for both policies.
 */
export const arrowCentroid = (arrow: ArrowId): { x: number; y: number } => {
  const poly = layout.polygon(arrow);
  let sx = 0;
  let sy = 0;
  for (const p of poly) {
    sx += p.x;
    sy += p.y;
  }
  const n = poly.length === 0 ? 1 : poly.length;
  return { x: sx / n, y: sy / n };
};

/** P70: ease to converted stacks that sit outside the shot, then start the hand-off. */
const runConversionFrame = async (
  frame: ConversionFrame,
  run: (target: CameraTarget, ms: number) => Promise<void>,
): Promise<void> => {
  if (!frame.ease) return;
  await run(frame.target, frame.hardCut ? 0 : frame.handoffWaitMs);
};

/**
 * Apply a whole trip, one step at a time.
 *
 * A reach destination several steps away is several `step` moves — the engine has one
 * move kind and this adapter does not get to invent a compound one, which is also what
 * keeps a replay honest (P10). If a step is refused the trip stops there and the heads
 * stay where they got to: the reach preview was computed by simulating this same engine,
 * so that should not happen, and swallowing it silently would hide it if it did.
 */
const applyMoves = (
  state: GameState,
  moves: readonly Move[],
): { readonly state: GameState; readonly applied: readonly Move[] } => {
  let at = state;
  const applied: Move[] = [];
  for (const move of moves) {
    if (at.winner !== undefined) break;
    try {
      at = rules.apply(at, move);
      applied.push(move);
    } catch {
      break;
    }
  }
  const passed = passIfExhausted(rules, at);
  return { state: passed.state, applied: [...applied, ...passed.moves] };
};

const idleSnap = (): InputSnapshot => ({
  phase: { kind: 'idle' },
  highlights: { targets: new Set() },
});

const adapterSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });

const byokTurnMessage = (seatKey: string, stats: ByokRunStats): string | undefined => {
  if (stats.llmFallbacks > 0 && stats.lastError !== undefined) {
    return `${seatKey} LLM fallback ×${String(stats.llmFallbacks)} (hits ${String(stats.llmHits)}): ${stats.lastError}`;
  }
  if (stats.llmHits > 0) {
    return `${seatKey} LLM ok · ${String(stats.llmHits)} picks this turn`;
  }
  return undefined;
};

type LocalAiPlan = {
  readonly moves: readonly Move[];
  readonly byok: { readonly delta: ByokRunStats; readonly seat: PlayerId } | undefined;
};

const planLocalAiTurn = async (seat: SeatConfig, start: GameState, about: OfferAbout | undefined): Promise<LocalAiPlan> => {
  if (seat.kind === 'byok') {
    const turn = await playLlmBotTurn(
      geometry,
      rules,
      start,
      start.activePlayer,
      byokConfigForSeat(seat),
      fetch,
      about,
    );
    return {
      moves: turn.moves,
      byok: {
        delta: {
          llmHits: turn.llmHits,
          llmFallbacks: turn.llmFallbacks,
          lastError: turn.lastError,
          promptTokens: turn.promptTokens ?? 0,
          completionTokens: turn.completionTokens ?? 0,
          lengthOuts: turn.lengthOuts ?? 0,
          salvageParses: turn.salvageParses ?? 0,
          maxTokens: turn.maxTokens ?? 0,
        },
        seat: start.activePlayer,
      },
    };
  }
  const { moves } = playBotTurn(geometry, rules, start, start.activePlayer);
  return { moves, byok: undefined };
};

/** The hover read-out, or nothing when the vertex turns out to carry no spawner. */
const SpawnerTipFor = ({
  state,
  hover,
  viewport,
}: {
  state: GameState;
  hover: { readonly vertex: import('@conquarrow/contracts').VertexId; readonly x: number; readonly y: number };
  viewport: Viewport;
}): ReactElement | null => {
  const info = spawnerInfoAt(geometry, state, hover.vertex);
  if (info === undefined) return null;
  return (
    <SpawnerTip
      info={info}
      x={hover.x}
      y={hover.y}
      stageWidth={viewport.width}
      stageHeight={viewport.height}
    />
  );
};

/**
 * P49 D5. A replayed state disagreeing with the authoritative snapshot at the
 * same version is a bug in purity or in log ordering. Report it loudly and
 * mitigate nothing: no reconcile, no swap, no message the player could act on.
 */
const reportDivergence = (
  host: OnlineHostPort,
  version: number,
  replayed: GameState | undefined,
): void => {
  const board = host.board();
  if (board === undefined || board.version !== version || replayed === undefined) return;
  const snapshot = hydrateState(board.state);
  if (snapshot === undefined) return;
  const route = parsePagesHash(window.location.hash);
  const report = divergenceReport({
    groupHash: route.kind === 'game' ? route.groupHash : 'unknown',
    gameNumber: route.kind === 'game' ? route.gameNumber : 'unknown',
    version,
    replayed,
    snapshot,
  });
  if (report !== undefined) console.error(report);
};

/**
 * Lobby buttons for a stored local match. Empty means nothing was saved.
 * A parse failure still offers download; Resume is only the replayable case.
 */
const guardingLeave = (
  state: GameState | undefined,
  log: MatchLog | undefined,
  tutorial: boolean,
  online: boolean,
): boolean =>
  state !== undefined &&
  log !== undefined &&
  shouldGuardLeave({
    mode: liveResumeMode({ tutorial, online }),
    winner: state.winner,
  });

const lobbyResume = (
  offer: ResumeOffer,
  fault: string | undefined,
  onResume: () => void,
  onDownload: () => void,
): LobbyResume | undefined => {
  if (offer.kind === 'empty') return undefined;
  const error = offer.kind === 'error' ? offer.error : fault;
  return {
    onDownload,
    ...(offer.kind === 'offer' ? { description: offer.description, onResume } : {}),
    ...(error === undefined ? {} : { error }),
  };
};

/**
 * P101: online copy reads game seats (`board().seats`, else `inviteSeats()`),
 * never `aiSeatsRef` or `seatConfigsRef`.
 */
// Stryker disable all -- no DOM harness; turnBannerCopy / onlineTurnSeat hold the decision and are tested.
const onlineBannerSeat = (
  seats: readonly InviteSeat[] | undefined,
  userHash: string | undefined,
  players: readonly string[],
  active: string,
  // Stryker disable next-line all -- no DOM harness; turnBannerCopy / onlineTurnSeat hold the decision and are tested.
): TurnBannerSeat => {
  const derived = onlineTurnSeat({
    players,
    active,
    // Stryker disable next-line all -- no DOM harness; turnBannerCopy / onlineTurnSeat hold the decision and are tested.
    ...(seats === undefined ? {} : { seats }),
    // Stryker disable next-line all -- no DOM harness; turnBannerCopy / onlineTurnSeat hold the decision and are tested.
    ...(userHash === undefined ? {} : { userHash }),
  });
  return {
    venue: 'online',
    kind: derived.kind,
    relation: derived.relation,
    // Stryker disable next-line all -- no DOM harness; turnBannerCopy / onlineTurnSeat hold the decision and are tested.
    ...(derived.ownerName === undefined ? {} : { ownerName: derived.ownerName }),
  };
};
// Stryker restore all

/**
 * The displayed rules state's lost letters. `isLost` is the only loss fact.
 * A letter that is not a player is not lost — `lostSeatIds` only asks about players.
 */
// Stryker disable all -- no DOM harness; lostSeatIds / observeLosses / eliminationToasts hold the decision and are tested.
const lostAt = (state: GameState, letter: string): boolean => {
  const player = state.players.find((id) => String(id) === letter);
  if (player === undefined) return false;
  return isLost(state, player, geometry);
};
// Stryker restore all

export const App = (): ReactElement => {
  const { host, gen, refresh } = usePagesHost();
  // P95 D12: the token lives in the host's store (localStorage), so ask the host.
  const signedIn = host?.signedIn() ?? false;
  const hostRef = useRef(host);
  hostRef.current = host;
  const onlinePlayRef = useRef(false);
  const [lobbyMode, setLobbyMode] = useState<PagesLobbyMode>('local');
  const [seatPlan, setSeatPlan] = useState<SeatPlan>(() => loadSeatPlan());
  const [tutorialStore] = useState(() => createProgressStore(tutorialBacking));
  const [learnEpoch, setLearnEpoch] = useState(0);
  const [tutorial, setTutorial] = useState<{ lesson: Lesson; session: TutorialSession } | undefined>(
    undefined,
  );
  const tutorialRef = useRef(tutorial);
  tutorialRef.current = tutorial;
  const [tutorialGen, setTutorialGen] = useState(0);
  const demoKeyRef = useRef<string | undefined>(undefined);
  const [mode] = useState<InputMode>(() => createInputMode(geometry));
  const inputRef = useRef<InputMode>(mode);
  const liveInput = (): InputMode => inputRef.current;
  const bumpTutorial = (): void => {
    setTutorialGen((n) => n + 1);
  };
  const [state, setState] = useState<GameState | undefined>(undefined);
  const [log, setLogState] = useState<MatchLog | undefined>(undefined);
  /** P108: the match log a BYOK seat's offer reads its seat table and history from; written by setLog itself. */
  const logRef = useRef<MatchLog | undefined>(undefined);
  const setLog = useRef(trackedSetter(setLogState, logRef)).current;
  // Stryker disable all -- no DOM harness; lostSeatIds / observeLosses / eliminationToasts hold the decision and are tested.
  const [toasts, setToasts] = useState<readonly EliminationToast[]>([]);
  // Stryker restore all
  const lossMemoryRef = useRef<LossMemory | undefined>(undefined);
  // Stryker disable all -- no DOM harness; lostSeatIds / observeLosses / eliminationToasts hold the decision and are tested.
  const dismissToast = useCallback((id: string): void => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);
  // Stryker restore all
  const [resumeStore] = useState(() => createResumeStore(browserResumeBacking()));
  const [resumeFault, setResumeFault] = useState<string | undefined>(undefined);
  const [snap, setSnap] = useState<InputSnapshot>(idleSnap);
  const [viewport, setViewport] = useState<Viewport>(() => createViewport(800, 600));
  const [hover, setHover] = useState<
    { readonly vertex: import('@conquarrow/contracts').VertexId; readonly x: number; readonly y: number } | undefined
  >(undefined);
  /** Arrow under the cursor — convert-refusal tooltip (P28) when the grain out is refused. */
  const [hoverArrow, setHoverArrow] = useState<
    { readonly arrow: ArrowId; readonly x: number; readonly y: number } | undefined
  >(undefined);
  /** Last board pointer: touch/pen is coarse, otherwise fine (P31). */
  const [pointerKind, setPointerKind] = useState<PointerKind>('fine');
  /** Reach destination under the cursor — drives the pulsed path preview. */
  const [botBusy, setBotBusy] = useState(false);
  const [manualPause, setManualPause] = useState(false);
  const [tabFocused, setTabFocused] = useState(true);
  const [byokStatus, setByokStatus] = useState<string | undefined>(undefined);
  /** Live gameplay effects. Additive over `state`, so losing one cannot mislead. */
  const [fx, setFx] = useState<readonly FxItem[]>(emptyQueue);
  /**
   * The deciding move's instant, and how far the celebration clock has been read
   * since (P38).
   *
   * `at` is stamped once, the first frame `winner` is seen, on the same `Date.now()`
   * clock the queue stamps overlays with — so the two are comparable. `now` only
   * ever advances on an event (the stamp itself, then the timer that fires when the
   * move's overlays are due to have finished), which keeps rendering a pure function
   * of state rather than of the wall clock.
   */
  const [decided, setDecided] = useState<{ readonly at: number; readonly now: number }>();
  /** Monotonic id source for overlays — a counter, never a clock. */
  const fxSeq = useRef(0);
  const [soundOn, setSoundOn] = useState<boolean>(() => loadSoundEnabled());
  const soundRef = useRef(soundOn);
  soundRef.current = soundOn;
  /** One short line naming why the last click did nothing. */
  const [refusalNote, setRefusalNote] = useState<string | undefined>(undefined);
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  /** Active pointers for pinch-zoom (phone has no wheel). */
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<
    { dist: number; midX: number; midY: number; moved: boolean } | null
  >(null);
  const shellRef = useRef<HTMLDivElement>(null);
  /** Non-human seats for the live match. */
  const aiSeatsRef = useRef<ReadonlySet<string>>(new Set());
  const seatConfigsRef = useRef<ReadonlyMap<string, DriverSeatConfig>>(new Map());
  const botEpoch = useRef(0);
  const stateRef = useRef<GameState | undefined>(undefined);
  const passEpoch = useRef(0);
  /** P49: a replay batch is playing, so the snapshot must not be installed over it. */
  const replayBusy = useRef(false);
  const replayEpoch = useRef(0);
  /** D7 mirror for render: the board is showing a superseded position. */
  const [replayPlaying, setReplayPlaying] = useState(false);
  /** P111: the pending replay is long enough to play at the catch-up speed. */
  const catchUpRef = useRef<CatchUp>(NO_CATCH_UP);
  const [catchUp, setCatchUp] = useState<CatchUp>(NO_CATCH_UP);
  /** P111: the in-replay Skip; read by playback, pressed from the stage. */
  const skipControl = useRef(createSkipControl()).current;
  /** P111: what `presentPlayback` reads; assigned each render once spectatedIn exists. */
  const playbackFx = useRef<PlaybackFxRefs | undefined>(undefined);
  /** P103: a local AI seat's planned moves are being applied (not planned). */
  // Stryker disable next-line BooleanLiteral -- no DOM harness for App; the initial value is the unlocked camera, and showingMoves is tested.
  const [localPlayback, setLocalPlayback] = useState(false);
  /**
   * P94 D6: an online submit has not settled. Set synchronously on the tap, so
   * the lock and the spinner answer it before the first request leaves.
   */
  const [submitting, setSubmitting] = useState(false);
  /** P94 D6: the last submit's note (`submitNote`), cleared by the next submit. */
  const [submitNoteText, setSubmitNoteText] = useState<string | undefined>(undefined);
  /** P96 D12: the online Download log could not read the server's export. */
  const [exportNote, setExportNote] = useState<string | undefined>(undefined);
  /** P96 D6: the name typed for the next invite. */
  const [inviteName, setInviteName] = useState('');

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  // ---- P48 spectated-turn camera -----------------------------------------
  /** The two persisted preferences; one `conquarrow:prefs` key. */
  const [prefs, setPrefs] = useState<Prefs>(() => loadPrefs());
  const prefsRef = useRef<Prefs>(prefs);
  prefsRef.current = prefs;
  const [reducedMotion, setReducedMotion] = useState(false);
  const reducedMotionRef = useRef(reducedMotion);
  reducedMotionRef.current = reducedMotion;
  /** Open exactly between the first hop of a spectated run and the restore. */
  const [replayOpen, setReplayOpen] = useState(false);
  const replayOpenRef = useRef(false);
  const viewportRef = useRef<Viewport>(viewport);
  viewportRef.current = viewport;
  const snapRef = useRef<InputSnapshot>(snap);
  snapRef.current = snap;
  /**
   * One saved camera per client, not per seat. P52 keeps nothing else: a group
   * is one direct tween from wherever the camera stands, with no bridging fit
   * to remember (D12), and the hold length is the plan's, not a seat compare.
   */
  const spectateRef = useRef<{ saved: CameraTarget | undefined }>({ saved: undefined });
  /** This turn's `step` exits in play order, and the selection at the commit. */
  const turnExitsRef = useRef<readonly ArrowId[]>([]);
  const selectedAtCommitRef = useRef<ArrowId | undefined>(undefined);
  const turnOwnerRef = useRef<string | undefined>(undefined);
  /**
   * P50. The selection cursor's per-seat recency: the arrows a seat acted on
   * this turn, most recent first. Adapter state — never persisted, never in
   * `GameState`, so a reload is exactly the first-turn case. `cursorSeatRef`
   * remembers which seat we last anchored for, so the turn anchor runs once per
   * turn rather than on every render.
   */
  const recencyRef = useRef<RecencyStacks>(emptyRecency());
  const cursorSeatRef = useRef<string | undefined>(undefined);
  /**
   * A new match is a new lap. Without this, a match opening on the same seat id
   * the last one ended on would short-circuit the turn anchor — `cursorSeatRef`
   * would already say that seat — and inherit the dead match's recency.
   */
  const resetCursorState = (): void => {
    recencyRef.current = emptyRecency();
    cursorSeatRef.current = undefined;
  };

  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = (): void => {
      setReducedMotion(query.matches);
    };
    sync();
    query.addEventListener('change', sync);
    return () => {
      query.removeEventListener('change', sync);
    };
  }, []);

  const [tween] = useState(() =>
    createCameraTween(
      () => viewportRef.current,
      (target) => {
        setViewport((v) => ({ ...v, cx: target.cx, cy: target.cy, scale: target.scale }));
      },
    ),
  );
  useEffect(() => () => {
    tween.cancel();
  }, [tween]);

  useEffect(() => {
    const sync = (): void => {
      setTabFocused(document.visibilityState === 'visible' && document.hasFocus());
    };
    sync();
    window.addEventListener('focus', sync);
    window.addEventListener('blur', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      window.removeEventListener('focus', sync);
      window.removeEventListener('blur', sync);
      document.removeEventListener('visibilitychange', sync);
    };
  }, []);

  useEffect(() => {
    host?.setSeatPlan(kindsForHost(seatPlan, lobbyMode === 'online'));
  }, [host, seatPlan, lobbyMode]);

  useEffect(() => {
    if (host === undefined) return;
    setLobbyMode(host.mode());
  }, [host, gen]);

  useEffect(() => {
    const current = hostRef.current;
    if (current === undefined) return;
    if (parsePagesHash(window.location.hash).kind !== 'game') return;
    const board = current.board();
    if (board === undefined) return;
    // P49 D4: while a batch is queued or playing, the board is deliberately
    // showing a superseded position. Installing the snapshot here would swap the
    // very moves the replay exists to show.
    if (replayBusy.current || current.adapter().pendingReplays().length > 0) return;
    const game = hydrateState(board.state);
    if (game === undefined) return;
    onlinePlayRef.current = true;
    aiSeatsRef.current = new Set();
    seatConfigsRef.current = new Map();
    stateRef.current = game;
    setState(game);
    setLog((prev) => prev ?? logFromOnlineBoard(game, board.seats));
    setSnap(mode.reset());
    // A snapshot install is a displayed position too (D4, EARS 6).
    current.adapter().noteDisplayed(board.version);
  }, [gen, mode]);

  const pageHash = window.location.hash;
  // Observe when the displayed rules state or the log changes, not because the
  // hash changed. Identity is the hash on this render — the install render
  // already has the new hash. A hash-only flush must not write loss memory.
  // Not a server snapshot the replay has not installed, and not an animation frame.
  // Stryker disable all -- no DOM harness; observeLosses / lostSeatIds / eliminationToasts / labelForSeat holds the decision and are tested.
  useEffect(() => {
    if (state === undefined || log === undefined) return;
    const onlineHost =
      hostRef.current !== undefined && onlinePlayRef.current ? hostRef.current : undefined;
    const identity = matchIdentity(onlineHost !== undefined, pageHash, log.startedAt);
    const players = state.players.map((id) => String(id));
    const nextLost = lostSeatIds(players, (letter) => lostAt(state, letter));
    const previous = lossMemoryRef.current;
    const observed = observeLosses(previous, identity, nextLost);
    lossMemoryRef.current = observed.memory;
    const seats = onlineHost?.board()?.seats ?? onlineHost?.adapter().inviteSeats();
    const userHash = onlineHost?.adapter().userHash();
    const incoming = eliminationToasts(observed.newly, (letter) =>
      labelForSeat({
        letter,
        online: onlineHost === undefined ? undefined : { players, seats, userHash },
        local: { configKind: localConfigKind(seatConfigsRef.current.get(letter)), logSeats: log.seats },
      }),
    );
    const switched = previous === undefined || previous.identity !== identity;
    if (switched) {
      setToasts(incoming);
      return;
    }
    if (incoming.length === 0) return;
    setToasts((current) => [...current, ...incoming]);
  }, [state, log]);
  // Stryker restore all

  useEffect(() => {
    const current = host;
    if (current === undefined) return;
    // Same hash the pages adapter routes on. A library already set by the
    // credential handler is loaded, so this effect does not send a second GET.
    const onLobby = parsePagesHash(window.location.hash).kind === 'lobby';
    if (!lobbyLibraryDue(signedIn, onLobby, current.adapter().myGames() !== undefined)) {
      return;
    }
    void current.refreshLibrary().then(refresh);
  }, [host, refresh, signedIn]);

  useEffect(() => {
    if (host === undefined || state !== undefined) return;
    if (host.adapter().inviteToken() === undefined) return;
    if (host.board() !== undefined) return;
    const id = window.setInterval(() => {
      void host.refreshLobby().then(refresh);
    }, 2000);
    return () => {
      window.clearInterval(id);
    };
  }, [host, state, refresh, gen]);

  useEffect(() => {
    const el = shellRef.current;
    if (el === null) return;
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry === undefined) return;
      const { width, height } = entry.contentRect;
      const w = Math.max(320, width);
      const h = Math.max(240, height);
      setViewport((v) => {
        // Phone stage is short — start a bit zoomed out so homes fit.
        const scale =
          h < 520 && v.scale === ZOOM.default ? Math.min(v.scale, 34) : v.scale;
        return { ...resize(v, w, h), scale };
      });
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
    };
  }, [state]);

  const record = useCallback(
    (
      moves: readonly Move[],
      nextState: GameState,
      beforeState?: GameState,
      byokDelta?: ByokRunStats,
      byokSeat?: PlayerId,
    ): void => {
      if (moves.length === 0) return;
      // Stryker disable next-line all -- no DOM harness; the leaf clock is Date.now (D10). The tested seam is the injected clock.
      const clock = () => Date.now();
      setLog((prev) => {
        if (prev === undefined) return prev;
        // Stryker disable next-line all -- no DOM harness; recordCuts holds the decision and is tested.
        const cuts = beforeState !== undefined ? recordCuts(geometry, rules, beforeState, moves) : 0;
        const base =
          beforeState !== undefined
            ? appendMovesWithSummary(prev, moves, beforeState, nextState, clock, cuts)
            : appendMoves(prev, moves, clock);
        let updated = withWinner(base, nextState.winner);
        if (byokDelta !== undefined) updated = withByokStats(updated, byokDelta, byokSeat);
        saveMatchLog(updated);
        persistResume(
          resumeStore,
          updated,
          liveResumeMode({
            tutorial: tutorialRef.current !== undefined,
            online: onlinePlayRef.current,
          }),
        );
        return updated;
      });
    },
    [],
  );

  /**
   * Resolve what a committed batch changed, and queue the effects for it.
   *
   * The state transition has already happened by the time this runs — every
   * overlay decorates a board that is already correct — so this is allowed to
   * fail, be capped, or be interrupted without affecting play.
   */
  const pushFx = useCallback(
    (before: GameState | undefined, moves: readonly Move[], next: GameState): void => {
      if (before === undefined || moves.length === 0) return;
      const steps = replaySteps(rules, before, moves, next);
      const overlays = presentPlayback(steps, { geometry, seq: fxSeq.current }, playbackFx.current);
      if (overlays.length === 0) return;
      fxSeq.current += overlays.length + 1;
      const now = Date.now();
      setFx((prev) => enqueue(prev, overlays, now));
      if (soundRef.current) playOverlayCues(overlays);
    },
    [],
  );

  /** Localized feedback for a click that could not do anything (Event 11). */
  const pushRefusal = useCallback((overlay: FxOverlay, note: string): void => {
    fxSeq.current += 1;
    setFx((prev) => enqueue(prev, [overlay], Date.now()));
    setRefusalNote(note);
  }, []);

  /** Apply + log outside React updater functions (Strict Mode double-invokes those). */
  const commitApplied = useCallback(
    (
      moves: readonly Move[],
      next: GameState,
      byokDelta?: ByokRunStats,
      byokSeat?: PlayerId,
    ): void => {
      const before = stateRef.current;
      pushFx(before, moves, next);
      stateRef.current = next;
      record(moves, next, before, byokDelta, byokSeat);
      setState(next);
      setSnap(mode.reset());
      setRefusalNote(undefined);
      const play = tutorialRef.current;
      if (play !== undefined && before !== undefined) {
        play.session.onCommitted(before, next, moves);
        setTutorialGen((n) => n + 1);
      }
    },
    [mode, record, pushFx],
  );

  /**
   * Put the player back where they were when the replay window opened, nudging
   * only if the target stack is off screen. One saved camera per client.
   */
  const restoreCamera = useCallback(async (): Promise<void> => {
    const saved = spectateRef.current.saved;
    spectateRef.current = { saved: undefined };
    replayOpenRef.current = false;
    setReplayOpen(false);
    if (saved === undefined) return;
    const at = stateRef.current;
    const owner = turnOwnerRef.current;
    const owned = new Set<ArrowId>();
    if (at !== undefined && owner !== undefined) {
      for (const [arrow, group] of at.groups) {
        if (String(group.owner) === owner) owned.add(arrow);
      }
    }
    const selected = selectedAtCommitRef.current;
    const focus = targetStack({
      ...(selected === undefined ? {} : { selectedAtCommit: selected }),
      turnExits: turnExitsRef.current,
      owned,
    });
    const target = restoreTarget(
      saved,
      focus === undefined ? undefined : arrowCentroid(focus),
      viewportRef.current,
    );
    const { restoreMs } = groupTiming({
      speed: effectiveSpeed(prefsRef.current.playbackSpeed, catchUpRef.current),
      boundary: false,
      reducedMotion: reducedMotionRef.current,
    });
    await tween.run(target, restoreMs);
  }, [tween]);

  /**
   * Remember what this client's turn looked like: the selection at the click and
   * this turn's `step` exits, in play order. The restore walks them backwards.
   */
  const noteLocalTurn = useCallback(
    (before: GameState, moves: readonly Move[], atClick: InputSnapshot): void => {
      const owner = String(before.activePlayer);
      if (turnOwnerRef.current !== owner) {
        turnOwnerRef.current = owner;
        turnExitsRef.current = [];
      }
      // Only an End Turn click has a selection worth restoring to. A turn ended
      // by exhaustion has none, and falls back to this turn's exits.
      const endedByClick = moves.some((m) => m.kind === 'endTurn');
      selectedAtCommitRef.current =
        endedByClick && atClick.phase.kind !== 'idle' ? atClick.phase.from : undefined;
      turnExitsRef.current = [
        ...turnExitsRef.current,
        ...moves.flatMap((m) => (m.kind === 'step' ? [m.exit] : [])),
      ];
    },
    [],
  );

  /**
   * The camera work at the head of one group (P52): open the window if this is
   * the first cue, then one tween — or nothing at all when the target is
   * indistinguishable from where the camera stands — and a hold. The group's
   * moves then play with the camera perfectly still; nothing here can change
   * which moves apply.
   */
  const playGroup = useCallback(
    async (cue: CameraCue): Promise<void> => {
      if (!replayOpenRef.current) {
        // The window opens now, so this is the camera we save — panning during
        // a seat's thinking time is respected.
        const v = viewportRef.current;
        spectateRef.current = { saved: { cx: v.cx, cy: v.cy, scale: v.scale } };
        replayOpenRef.current = true;
        setReplayOpen(true);
      }
      const timing = groupTiming({
        speed: effectiveSpeed(prefsRef.current.playbackSpeed, catchUpRef.current),
        boundary: cue.boundary,
        reducedMotion: reducedMotionRef.current,
      });
      const v = viewportRef.current;
      const standing: CameraTarget = { cx: v.cx, cy: v.cy, scale: v.scale };
      if (!suppressed(standing, cue.target, v)) {
        await tween.run(cue.target, cue.hardCut ? 0 : timing.moveMs);
      }
      await adapterSleep(timing.holdMs);
    },
    [tween],
  );

  /**
   * P49 D6. Whose seat is to move online. Unknown identity defaults to *ours*,
   * so an online game with no `/me` yet behaves exactly as it did before P49.
   */
  const ownSeatOf = useCallback((game: GameState): OwnSeat => {
    const h = hostRef.current;
    if (h === undefined) return 'ours';
    const seats = h.board()?.seats ?? h.adapter().inviteSeats();
    const mine = isCallerToMove(
      seats,
      h.adapter().userHash(),
      game.players.map((id) => String(id)),
      String(game.activePlayer),
    );
    return mine ? 'ours' : 'theirs';
  }, []);

  /** The P48 predicate for a live position, with P49's online clause supplied. */
  const spectatedIn = useCallback(
    (game: GameState): boolean => {
      const online = onlinePlayRef.current;
      const seat = seatConfigsRef.current.get(String(game.activePlayer));
      return isSpectatedSeat({
        seatKind: seat?.kind ?? 'human',
        online,
        tutorial: tutorialRef.current !== undefined,
        ...(online ? { ownSeat: ownSeatOf(game) } : {}),
      });
    },
    [ownSeatOf],
  );
  playbackFx.current = {
    prefs: prefsRef,
    catchUp: catchUpRef,
    skip: skipControl,
    spectated: spectatedIn,
    labelOf: seatLabelOf({
      host: hostRef,
      online: onlinePlayRef,
      seatConfigs: seatConfigsRef,
      log: logRef,
    }),
  };

  /**
   * P49. One replay batch, move by move, through the *same* commit path a local
   * move takes — which is what buys online the effects layer and the match log
   * it has never had. The camera hops on the moves that show something.
   */
  const playBatch = useCallback(
    async (
      h: OnlineHostPort,
      batch: ReplayBatch,
      cancelled: () => boolean,
    ): Promise<void> => {
      const start = stateRef.current;
      if (start === undefined) return;
      const moves = commitSequence([batch]);
      const cues = cameraCues(moves, arrowCentroid, viewportRef.current);
      await applyMovesSequentially(rules, start, moves, {
        gapMs: ({ move, before, after }) =>
          spectatedConversion({
            before,
            after,
            move,
            spectated: spectatedIn(before),
            reducedMotion: reducedMotionRef.current,
            speed: effectiveSpeed(prefsRef.current.playbackSpeed, catchUpRef.current),
            viewport: viewportRef.current,
            centroid: arrowCentroid,
            geometry,
          }).gapMs,
        sleep: adapterSleep,
        cancelled,
        skip: skipControl,
        beforeApply: async (move, index) => {
          const at = stateRef.current;
          const cue = cues[index];
          if (at === undefined || cue === undefined) return;
          if (!prefsRef.current.autoFocus || !spectatedIn(at)) return;
          await playGroup(cue);
        },
        afterApply: async ({ move, before, after }) => {
          if (!prefsRef.current.autoFocus || !spectatedIn(before)) return;
          const { frame } = spectatedConversion({
            before,
            after,
            move,
            spectated: true,
            reducedMotion: reducedMotionRef.current,
            speed: effectiveSpeed(prefsRef.current.playbackSpeed, catchUpRef.current),
            viewport: viewportRef.current,
            centroid: arrowCentroid,
          });
          await runConversionFrame(frame, (target, ms) => tween.run(target, ms));
        },
        onApplied: (move, after) => {
          commitApplied([move], after);
        },
      });
      if (cancelled()) return;
      h.adapter().noteDisplayed(batch.to);
      reportDivergence(h, batch.to, stateRef.current);
    },
    [commitApplied, playGroup, spectatedIn, tween],
  );

  // P49. Drain the queue in arrival order, skipping nothing. Local input is
  // already refused by the adapter for the duration (D7).
  useEffect(() => {
    const h = hostRef.current;
    if (h === undefined || replayBusy.current) return;
    if (h.adapter().pendingReplays().length === 0) return;
    replayBusy.current = true;
    setReplayPlaying(true);
    // P111: a long pending replay plays at the catch-up speed, estimated once
    // over everything queued now.
    catchUpRef.current = catchUpFor({
      rules,
      start: stateRef.current,
      moves: commitSequence(h.adapter().pendingReplays()),
      geometry,
      speed: prefsRef.current.playbackSpeed,
      reducedMotion: reducedMotionRef.current,
    });
    setCatchUp(catchUpRef.current);
    const epoch = ++replayEpoch.current;
    const cancelled = (): boolean => epoch !== replayEpoch.current;
    void (async () => {
      try {
        for (;;) {
          const batch = h.adapter().takeReplay();
          if (batch === undefined || cancelled()) return;
          await playBatch(h, batch, cancelled);
          if (cancelled()) return;
        }
      } finally {
        if (!cancelled()) {
          replayBusy.current = false;
          setReplayPlaying(false);
          catchUpRef.current = NO_CATCH_UP;
          setCatchUp(NO_CATCH_UP);
        }
        // Cancelled or not, a pressed Skip must not outlive the playback it was for.
        skipControl.settle(stateRef.current, playbackFx.current);
        refresh();
      }
    })();
  }, [gen, playBatch, refresh]);

  // P104 D4: a poll or a resume healed a held Send — say what happened, once.
  // Stryker disable all -- no DOM harness for App; takeHealOutcome is read-once and tested in send-self-heal.scenarios, the wiring by a source scan.
  useEffect(() => {
    const healed = hostRef.current?.adapter().takeHealOutcome();
    if (healed !== undefined) setSubmitNoteText(submitNote(healed));
  }, [gen]);
  // Stryker restore all

  // The restore happens when control returns to this client — never between two
  // spectated seats, and exactly once, because it closes the window itself.
  useEffect(() => {
    if (!replayOpen || state === undefined) return;
    const stillSpectated = state.winner === undefined && spectatedIn(state);
    if (stillSpectated) return;
    void restoreCamera();
  }, [replayOpen, state, restoreCamera, spectatedIn]);

  // Retire finished effects. One timer for the whole queue, armed for the longest
  // remaining lifetime — the board is already correct, so a late prune is only a
  // few extra shapes, never a wrong position.
  useEffect(() => {
    if (fx.length === 0) return;
    const wait = queueSettleMs(fx, Date.now()) + 40;
    const handle = window.setTimeout(() => {
      setFx((prev) => pruneQueue(prev, Date.now()));
    }, wait);
    return () => {
      window.clearTimeout(handle);
    };
  }, [fx]);

  const softLockKey = useRef<string | null>(null);
  useEffect(() => {
    if (state === undefined) return;
    if (onlinePlayRef.current) return;
    if (tutorialRef.current !== undefined) return;
    if (state.winner !== undefined) {
      softLockKey.current = null;
      return;
    }
    if (aiSeatsRef.current.has(String(state.activePlayer))) {
      // AI owns exhaustion via playBotTurn / chooseMove — avoid racing auto-pass.
      return;
    }
    if (hasLegalStep(rules, state)) {
      softLockKey.current = null;
      return;
    }
    const { state: next, moves } = passIfExhausted(rules, state);
    if (Object.is(next, state) || moves.length === 0) return;
    if (!hasLegalStep(rules, next) && next.winner === undefined) {
      // P36: the single starvation streak became per seat. Read it through
      // `players` so the key never depends on the map's own insertion order.
      const streaks = next.players
        .map((player) => String(next.starvationStreaks.get(player) ?? 0))
        .join(',');
      const key = `${String(next.activePlayer)}:${String(next.groups.size)}:${streaks}`;
      if (softLockKey.current === key) return;
      softLockKey.current = key;
    } else {
      softLockKey.current = null;
    }
    const epoch = ++passEpoch.current;
    const handle = window.setTimeout(() => {
      if (epoch !== passEpoch.current) return;
      if (stateRef.current !== state) return;
      commitApplied(moves, next);
    }, 0);
    return () => {
      window.clearTimeout(handle);
      passEpoch.current += 1;
    };
  }, [state, snap.phase.kind, commitApplied]);

  useEffect(() => {
    const play = tutorial;
    if (play === undefined) {
      inputRef.current = mode;
      return;
    }
    const restriction = restrictionFor(play.session.step());
    inputRef.current = restriction === undefined ? mode : decorateInputMode(mode, restriction);
  }, [tutorial, tutorialGen, mode]);

  const expectPanKey =
    tutorial !== undefined && tutorial.session.step().kind === 'expect'
      ? `${tutorial.lesson.id}:${String(tutorial.session.stepIndex())}`
      : '';

  useEffect(() => {
    if (expectPanKey === '') return;
    const play = tutorialRef.current;
    if (play === undefined) return;
    const step = play.session.step();
    if (step.kind !== 'expect') return;
    const from = step.action.from;
    setViewport((v) => {
      const at = arrowCentroid(from);
      const fromScreen = toScreen(v, at.x, at.y);
      if (!shouldPanToExpect({ step, draftLength: 0, fromScreen, viewport: v })) return v;
      return centerOn(v, at.x, at.y);
    });
  }, [expectPanKey]);

  const demoStepKey =
    tutorial !== undefined && tutorial.session.step().kind === 'demo'
      ? `${tutorial.lesson.id}:${String(tutorial.session.stepIndex())}`
      : '';

  useEffect(() => {
    if (demoStepKey === '') return;
    const play = tutorialRef.current;
    if (play === undefined) return;
    if (play.session.halted()) return;
    const pending = play.session.demoPending();
    if (pending === undefined || pending.length === 0) return;
    if (demoKeyRef.current === demoStepKey) return;
    demoKeyRef.current = demoStepKey;
    const run = { cancelled: false, finished: false };
    void (async () => {
      for (const move of pending) {
        await adapterSleep(BOT_PLAYBACK_GAP_MS);
        if (run.cancelled) return;
        const before = stateRef.current;
        if (before === undefined) return;
        try {
          const after = rules.apply(before, move);
          commitApplied([move], after);
        } catch (cause) {
          play.session.onDemoHalted(move, cause);
          setTutorialGen((n) => n + 1);
          return;
        }
      }
      if (run.cancelled) return;
      play.session.next();
      run.finished = true;
      setTutorialGen((n) => n + 1);
    })();
    return () => {
      run.cancelled = true;
      if (!run.finished) demoKeyRef.current = undefined;
    };
  }, [demoStepKey, commitApplied]);

  useEffect(() => {
    const play = tutorial;
    if (play === undefined || state === undefined) return;
    if (play.session.halted()) return;
    // Only auto-pass B while the learner is on the board. Passing during
    // narrate would consume B's demo (L5 stages B to move).
    const kind = play.session.step().kind;
    if (kind !== 'expect' && kind !== 'objective') return;
    const human = state.players[0];
    if (human === undefined || state.activePlayer === human) return;
    const handle = window.setTimeout(() => {
      if (stateRef.current !== state) return;
      try {
        commitApplied([endTurn()], rules.apply(state, endTurn()));
      } catch {
        /* B cannot pass */
      }
    }, 0);
    return () => {
      window.clearTimeout(handle);
    };
  }, [tutorial, tutorialGen, state, commitApplied]);

  useEffect(() => {
    if (state === undefined || !onlinePlayRef.current) return;
    if (replayBusy.current) return;
    const move = onlinePassMove(rules, state);
    if (move === undefined) return;
    const epoch = ++passEpoch.current;
    const handle = window.setTimeout(() => {
      if (epoch !== passEpoch.current) return;
      if (stateRef.current !== state) return;
      const h = hostRef.current;
      if (h === undefined) return;
      const seats = h.board()?.seats ?? h.adapter().inviteSeats();
      if (
        !isCallerToMove(
          seats,
          h.adapter().userHash(),
          state.players.map((id) => String(id)),
          String(state.activePlayer),
        )
      ) {
        return;
      }
      const before = h.board();
      setSubmitting(true);
      void h
        .submitMoves([move])
        .then((outcome) => {
          setSubmitNoteText(submitNote(outcome));
        })
        .finally(() => {
          setSubmitting(false);
          if (epoch !== passEpoch.current) return;
          if (h.board() === before) return;
          refresh();
        });
    }, 0);
    return () => {
      window.clearTimeout(handle);
      passEpoch.current += 1;
    };
  }, [state, refresh]);

  // Local AI chair — occupancy must not restart playback (P30).
  const idleHold = idlePaused({
    allBot: isAllBot(log?.seats.map((row) => row.kind) ?? []),
    tabFocused,
    online: onlinePlayRef.current,
  });
  const held = botsHeld({ manual: manualPause, idle: idleHold });
  const botChair = held
    ? null
    : localAiChairKey(state, {
        online: onlinePlayRef.current,
        isAiSeat: (id) => aiSeatsRef.current.has(id),
      });

  // Any AI seat: heuristic or BYOK when it is their chair.
  useEffect(() => {
    if (botChair === null) {
      setBotBusy(false);
      // Stryker disable next-line BooleanLiteral -- no DOM harness for App; a cancelled playback must not leave the lock on.
      setLocalPlayback(false);
      return;
    }
    const start = stateRef.current;
    if (start === undefined) return;
    if (String(start.activePlayer) !== botChair) return;
    const seatConfig = seatConfigsRef.current.get(botChair);
    if (seatConfig === undefined || seatConfig.kind === 'human') {
      setBotBusy(false);
      return;
    }
    setBotBusy(true);
    const epoch = ++botEpoch.current;
    const cancelled = (): boolean => epoch !== botEpoch.current;
    const run = async (): Promise<void> => {
      try {
        await adapterSleep(30);
        if (cancelled()) return;
        const plan = await planLocalAiTurn(
          seatConfig,
          start,
          byokSeatAbout(seatConfig.kind, logRef.current, start.activePlayer),
        );
        if (cancelled()) return;
        if (plan.moves.length === 0) return;
        if (plan.byok !== undefined) {
          const status = byokTurnMessage(botChair, plan.byok.delta);
          if (status !== undefined) setByokStatus(status);
        }
        const spectated = isSpectatedSeat({
          seatKind: seatConfig.kind,
          online: onlinePlayRef.current,
          tutorial: tutorialRef.current !== undefined,
        });
        const speed = prefsRef.current.playbackSpeed;
        // Invariant 28: local playback and online replay consume one plan.
        const cues = cameraCues(plan.moves, arrowCentroid, viewportRef.current);
        // Stryker disable next-line BooleanLiteral -- no DOM harness for App; showingMoves decides the lock and is tested.
        setLocalPlayback(true);
        await applyMovesSequentially(rules, start, plan.moves, {
          // Speed is an *opponent playback* preference, so it scales the gap
          // whether or not the camera is following. A converting spectated
          // step takes the hand-off hold scaled by that speed (P111).
          gapMs: spectated
            ? ({ move, before, after }) =>
                spectatedConversion({
                  before,
                  after,
                  move,
                  spectated: true,
                  reducedMotion: reducedMotionRef.current,
                  speed,
                  viewport: viewportRef.current,
                  centroid: arrowCentroid,
                  geometry,
                }).gapMs
            : BOT_PLAYBACK_GAP_MS,
          sleep: adapterSleep,
          cancelled,
          skip: skipControl,
          beforeApply: async (_move, index) => {
            const cue = cues[index];
            if (cue === undefined) return;
            if (!spectated || !prefsRef.current.autoFocus) return;
            await playGroup(cue);
          },
          afterApply: async ({ move, before, after }) => {
            if (!spectated || !prefsRef.current.autoFocus) return;
            const { frame } = spectatedConversion({
              before,
              after,
              move,
              spectated: true,
              reducedMotion: reducedMotionRef.current,
              speed,
              viewport: viewportRef.current,
              centroid: arrowCentroid,
            });
            await runConversionFrame(frame, (target, ms) => tween.run(target, ms));
          },
          onApplied: (move, after, index) => {
            if (plan.byok !== undefined && index === plan.moves.length - 1) {
              commitApplied([move], after, plan.byok.delta, plan.byok.seat);
              return;
            }
            commitApplied([move], after);
          },
        });
      } catch (err: unknown) {
        if (!cancelled() && seatConfig.kind === 'byok') {
          const detail = err instanceof Error ? err.message : 'unknown error';
          setByokStatus(`${botChair} playback failed: ${detail}`);
        }
      } finally {
        // Stryker disable next-line all -- no DOM harness for App; showingMoves decides the lock and is tested.
        if (!cancelled()) setLocalPlayback(false);
        if (!cancelled()) setBotBusy(false);
        skipControl.settle(stateRef.current, playbackFx.current);
      }
    };
    void run();
    return () => {
      botEpoch.current += 1;
    };
  }, [botChair, commitApplied, playGroup]);

  const arrows = useMemo(
    () => (state === undefined ? [] : cullArrows(geometry, viewport)),
    [state, viewport],
  );
  const vertices = useMemo(
    () =>
      state === undefined
        ? new Set<import('@conquarrow/contracts').VertexId>()
        : cullVertices(geometry, viewport),
    [state, viewport],
  );
  const spawnerVertices = useMemo(() => {
    const set = new Set<import('@conquarrow/contracts').VertexId>();
    if (state === undefined) return set;
    for (const vertex of vertices) if (state.spawners.has(vertex)) set.add(vertex);
    return set;
  }, [state, vertices]);

  const movable = useMemo(() => {
    const set = new Set<import('@conquarrow/contracts').ArrowId>();
    if (state === undefined) return set;
    if (aiSeatsRef.current.has(String(state.activePlayer))) {
      return set;
    }
    for (const m of rules.legalMoves(state)) {
      if (m.kind === 'step') set.add(m.from);
    }
    return set;
  }, [state]);

  // P77: the mode measures P28's refused exits itself, at the tip on the scratch
  // state the draft leaves — the app no longer patches the source's in.
  const boardHighlights = snap.highlights;

  const chrome = useMemo(() => {
    const hover = hoverArrow?.arrow;
    return hover === undefined
      ? selectionPaint({ phase: snap.phase, highlights: boardHighlights, pointer: pointerKind })
      : selectionPaint({
          phase: snap.phase,
          highlights: boardHighlights,
          pointer: pointerKind,
          hoverArrow: hover,
        });
  }, [snap.phase, boardHighlights, pointerKind, hoverArrow?.arrow]);

  /**
   * The three route tiers plus the tip (P34).
   *
   * A pure lookup into the offer the phase already carries, so hovering costs no
   * `rules.apply` call — the offer was built once, when the draft last changed.
   */
  const route = useMemo(() => {
    const hover = hoverArrow?.arrow;
    return hover === undefined
      ? routePaint({ phase: snap.phase, pointer: pointerKind })
      : routePaint({ phase: snap.phase, pointer: pointerKind, hoverArrow: hover });
  }, [snap.phase, pointerKind, hoverArrow?.arrow]);

  /**
   * Stamp the instant the match was decided, once, and clear it for a new one.
   *
   * The celebration needs to know *when* the win landed, and `GameState` cannot say:
   * `winner` is a fact about the board, not about the frame. This is the only clock
   * read in the celebration path, and it happens here rather than anywhere deeper —
   * the same rule the fx queue keeps.
   */
  useEffect(() => {
    if (state?.winner === undefined) {
      if (decided !== undefined) setDecided(undefined);
      return;
    }
    if (decided !== undefined) return;
    const at = Date.now();
    setDecided({ at, now: at });
  }, [state, decided]);

  // Wake once, when the deciding move's overlays are due to have finished, so the
  // celebration paints then rather than on whatever render happens next. The wait
  // comes from the queue itself (`celebrationWaitMs`), never from a constant: the
  // headline winning move settles at 1200ms, and MAJOR_SEQUENCE_MS is 700.
  useEffect(() => {
    if (decided === undefined) return;
    const wait = celebrationWaitMs({ decidedAt: decided.at, now: decided.now, queue: fx });
    if (wait <= 0) return;
    const handle = window.setTimeout(() => {
      setDecided({ at: decided.at, now: Date.now() });
    }, wait);
    return () => {
      window.clearTimeout(handle);
    };
  }, [decided, fx]);

  /**
   * The board's victory reading — *playing* until the winning move has finished
   * playing out, and only then the dim-everything-but-the-winner treatment (P38).
   *
   * The winning move is the most spectacular in the game: a closure that fills
   * ground, converts a stack and vanishes a seat. Painting the celebration on the
   * frame it commits put that treatment *over* the thing that won the match.
   *
   * This never gates input — `inputLocked` reads `winner`, and so does the HUD's
   * button lock (invariant 12), both of which are true from the deciding move on.
   */
  const victory = useMemo(
    () =>
      victoryAt(state, geometry, {
        decidedAt: decided?.at,
        now: decided?.now ?? 0,
        queue: fx,
      }),
    [state, decided, fx],
  );

  /**
   * The read-out that makes capture → production legible (Event 1F).
   *
   * Heads in hand and land held, for the player to move. The HUD emphasises each
   * value when it changes, on a delay tuned to land with the capture fill — so the
   * number visibly moves *because* ground changed hands, rather than at some
   * unrelated moment.
   */
  const activeTotals = useMemo(() => {
    if (state === undefined) return { heads: 0, land: 0 };
    let heads = 0;
    for (const group of state.groups.values()) {
      if (group.owner === state.activePlayer) heads += group.heads;
    }
    let land = 0;
    for (const owner of state.territory.values()) {
      if (owner === state.activePlayer) land += 1;
    }
    return { heads, land };
  }, [state]);

  /**
   * Put the cursor on `arrow`: select it, and pan only when it is actually off
   * screen. A camera that jumps after every trip destroys the spatial
   * orientation the capture effect depends on, and the effect is playing at
   * exactly that moment.
   */
  const placeCursor = useCallback(
    (arrow: ArrowId | undefined, at: GameState): InputSnapshot => {
      // P77: the cursor *selects* (or deselects) — never a click, which could
      // toggle the selection off or extend a draft.
      if (arrow === undefined) return inputRef.current.reset();
      const placed = inputRef.current.select(arrow, at, rules);
      // A select the tutorial's guard refused leaves the selection where it was,
      // so the camera stays too.
      if (placed.highlights.selected !== arrow) return placed;
      const focus = arrowCentroid(arrow);
      setViewport((v) => panForSelection(v, focus));
      return placed;
    },
    [],
  );

  const commitSnap = useCallback(
    (next: InputSnapshot) => {
      setSnap(next);
      if (next.refusal !== undefined) {
        const { arrow, reason } = next.refusal;
        // The mode names the reason itself (P77), refused exits included.
        pushRefusal(
          presentRefusal(arrow, reason, fxSeq.current),
          refusalText(reason, next.highlights.selected),
        );
      } else {
        // Any action that *did* something answers the last refusal — leaving the
        // note up would have it explain a click two clicks ago.
        setRefusalNote(undefined);
      }
      if (next.pending === undefined) return;
      if (onlinePlayRef.current) {
        const h = hostRef.current;
        if (h === undefined) return;
        // P94 D3: the adapter replays these moves, and every seat after them,
        // from the displayed baseline — effects and match log come from that
        // replay, so nothing is pushed or recorded here.
        setSubmitting(true);
        setSubmitNoteText(undefined);
        // P100 D3: a refusal sent nothing, so the drawn route comes back.
        let settled: SubmitOutcome | undefined;
        void h
          .submitMoves(next.pending)
          .then((outcome) => {
            setSubmitNoteText(submitNote(outcome));
            settled = outcome;
          })
          .finally(() => {
            setSubmitting(false);
            const after = settleSubmit(settled, mode);
            setSnap(after.snap);
            // Stryker disable next-line all -- no DOM harness for App; settleSubmit decides `refresh` and is tested.
            if (after.refresh) refresh();
          });
        return;
      }
      const s = stateRef.current;
      if (s === undefined) return;
      const { state: applied, applied: moves } = applyMoves(s, next.pending);
      // The restore's target stack, captured *before* the commit — `commitApplied`
      // clears the selection, so it can never be read back afterwards (P48).
      noteLocalTurn(s, moves, snapRef.current);
      commitApplied(moves, applied);

      // P50. Every acted-upon arrow feeds the acting seat's recency stack, which
      // the *next* turn of that seat reads for its anchor.
      const acted = moves.flatMap((m) => (m.kind === 'step' ? [m.from] : []));
      for (const from of acted) {
        recencyRef.current = pushRecency(recencyRef.current, s.activePlayer, from);
      }

      // Advance the cursor onto the next stack that can still step. A commit that
      // ended the turn is the turn-anchor effect's business, not this one's.
      if (applied.winner !== undefined) return;
      if (tutorialRef.current !== undefined) return;
      if (applied.activePlayer !== s.activePlayer) return;
      if (aiSeatsRef.current.has(String(applied.activePlayer))) return;
      if (!hasLegalStep(rules, applied)) return;
      const last = moves.findLast((m) => m.kind === 'step');
      if (last === undefined) return;
      // The cursor's position for branch F is the *last leg's* source, not the
      // arrow the trip was drafted from: a multi-leg trip ends there, and the
      // precedence branches above already read that leg. The two coincide for
      // every single-leg trip, which is the common case.
      setSnap(
        placeCursor(
          advanceCursor(last.from, movableArrows(rules, applied), {
            from: last.from,
            exit: last.exit,
          }),
          applied,
        ),
      );
    },
    [
      placeCursor,
      commitApplied,
      mode,
      record,
      refresh,
      pushFx,
      pushRefusal,
      noteLocalTurn,
    ],
  );

  /**
   * P50. Turn start is anchored: when a seat's turn begins, its recency stack is
   * read for the most recently acted arrow that is still movable, and only then
   * cleared. Read before clear — clearing first would discard the very entry
   * that chooses the anchor. An empty or fully dead stack falls back to the
   * first movable arrow in baseline order.
   */
  useEffect(() => {
    if (state === undefined) return;
    const seat = String(state.activePlayer);
    if (cursorSeatRef.current === seat) return;
    cursorSeatRef.current = seat;
    const movable = state.winner === undefined ? movableArrows(rules, state) : [];
    const { cursor, recency } = turnAnchor(recencyRef.current, state.activePlayer, movable);
    recencyRef.current = recency;
    // A seat somebody else is driving gets no cursor from here: P48/P49 own the
    // camera for a spectated turn, and online a remote seat's cursor is that
    // client's business (P50 non-goal). Without this the opponent's turn would
    // move the local selection and fight the spectated camera.
    if (tutorialRef.current !== undefined) return;
    if (aiSeatsRef.current.has(seat) || spectatedIn(state)) return;
    setSnap(placeCursor(cursor, state));
  }, [state, placeCursor, spectatedIn]);

  /**
   * The button (P77): the lap from the current selection — every movable stack
   * in order, then none. It selects or deselects, discarding any open draft, and
   * goes through `commitSnap` so it answers the last refusal like any action.
   */
  const pressNextStack = useCallback(() => {
    const at = stateRef.current;
    if (at === undefined || at.winner !== undefined) return;
    const cursor = nextStack(snapRef.current.highlights.selected, movableArrows(rules, at));
    commitSnap(placeCursor(cursor, at));
  }, [placeCursor, commitSnap]);

  const setCarry = useCallback(
    (n: number) => {
      setSnap(liveInput().setCarry(n));
    },
    [mode],
  );

  // Escape discards an open draft. Nothing was applied, so there is nothing to
  // undo — which is the whole reason in-turn undo is out of P34's scope. It goes
  // through `commitSnap` so it is the *same* cancel as the button and the
  // background click: a cancel answers the last refusal and clears its note,
  // which a bare `setSnap` would leave on screen explaining an older click.
  // Declared after `commitSnap` because the dependency array reads it at render.
  useEffect(() => {
    if (snap.phase.kind !== 'route') return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') commitSnap(liveInput().cancel());
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [snap.phase.kind, mode, commitSnap]);

  const returnToLobby = (): void => {
    onlinePlayRef.current = false;
    if (parsePagesHash(window.location.hash).kind === 'game') {
      window.location.hash = '';
    }
    setState(undefined);
    stateRef.current = undefined;
    resetCursorState();
    setLog(undefined);
    setResumeFault(undefined);
    aiSeatsRef.current = new Set();
    seatConfigsRef.current = new Map();
    setBotBusy(false);
    // Stryker disable next-line BooleanLiteral -- no DOM harness for App; a reset must not leave the lock on.
    setLocalPlayback(false);
    setManualPause(false);
    setByokStatus(undefined);
    setFx(emptyQueue());
    setRefusalNote(undefined);
    clearTargetLocks();
    setSnap(mode.reset());
    setTutorial(undefined);
    demoKeyRef.current = undefined;
    softLockKey.current = null;
    // Leaving the match closes any open replay window: a saved camera from a
    // finished match must never move the next one's (P48).
    tween.cancel();
    spectateRef.current = { saved: undefined };
    replayOpenRef.current = false;
    setReplayOpen(false);
    turnExitsRef.current = [];
    selectedAtCommitRef.current = undefined;
    turnOwnerRef.current = undefined;
  };

  // P96 D12: the game on screen was deleted (a wake or a 404) — back to the
  // lobby, which says so.
  useEffect(() => {
    if (host === undefined || !onlinePlayRef.current) return;
    if (host.adapter().gameDeleted()) returnToLobby();
  });

  const lookAt = (arrow: ArrowId): void => {
    const at = arrowCentroid(arrow);
    setViewport((v) => centerOn(v, at.x, at.y));
  };

  const lookAtLesson = (lesson: Lesson, opening: GameState): void => {
    const narrate0 = lesson.steps[0];
    const named =
      narrate0?.kind === 'narrate' && narrate0.focus !== undefined ? narrate0.focus[0] : undefined;
    const human = opening.players[0];
    let home: ArrowId | undefined;
    if (human !== undefined) {
      for (const [arrow, group] of opening.groups) {
        if (group.owner === human) {
          home = arrow;
          break;
        }
      }
    }
    const look = named ?? home;
    if (look !== undefined) lookAt(look);
  };

  const startLesson = (id: Lesson['id']): void => {
    const lesson = lessonById(id) ?? LESSONS[0];
    if (lesson === undefined) return;
    onlinePlayRef.current = false;
    const opening = openingOf(lesson);
    const session = TutorialSession.start(lesson);
    const human = opening.players[0];
    if (human === undefined) return;
    const seatLogs: SeatDriverLog[] = opening.players.map((player) => ({
      player,
      kind: 'human',
    }));
    aiSeatsRef.current = new Set();
    seatConfigsRef.current = new Map();
    clearTargetLocks();
    const nextLog = createMatchLog({
      config: lesson.config,
      vsBot: false,
      botMode: 'human-hotseat',
      seats: seatLogs,
      humanSeat: human,
      botSeat: undefined,
      build: BUILD_STAMP,
      heuristic: heuristicStamp(),
    });
    saveMatchLog(nextLog);
    setLog(nextLog);
    setManualPause(false);
    setByokStatus(undefined);
    setFx(emptyQueue());
    setRefusalNote(undefined);
    resetCursorState();
    stateRef.current = opening;
    setState(opening);
    setSnap(mode.reset());
    setTutorial({ lesson, session });
    demoKeyRef.current = undefined;
    setTutorialGen((n) => n + 1);
    softLockKey.current = null;
    lookAtLesson(lesson, opening);
  };

  const restartLesson = (): void => {
    const play = tutorialRef.current;
    if (play === undefined) return;
    play.session.restart();
    const opening = openingOf(play.lesson);
    resetCursorState();
    stateRef.current = opening;
    setState(opening);
    setSnap(mode.reset());
    setFx(emptyQueue());
    setRefusalNote(undefined);
    demoKeyRef.current = undefined;
    bumpTutorial();
    lookAtLesson(play.lesson, opening);
  };

  const skipLesson = (): void => {
    const play = tutorialRef.current;
    if (play === undefined) return;
    const index = LESSONS.findIndex((entry) => entry.id === play.lesson.id);
    const next = index >= 0 ? LESSONS[index + 1] : undefined;
    if (next === undefined) {
      returnToLobby();
      return;
    }
    startLesson(next.id);
  };

  const advanceTutorial = (): void => {
    const play = tutorialRef.current;
    if (play === undefined) return;
    play.session.next();
    if (play.session.completed()) {
      tutorialStore.markComplete(play.session.id);
      skipLesson();
      return;
    }
    bumpTutorial();
  };

  const downloadSaved = (): void => {
    const raw = resumeStore.readRaw();
    if (raw === undefined) return;
    // Stryker disable next-line all -- no DOM harness; the leaf clock is Date.now (D9). The tested seam is the injected clock.
    const chosen = savedDownloadText(raw, { geometry, rules, clock: () => Date.now() });
    downloadJsonText(chosen.text, chosen.filename);
  };

  const resumeSaved = (): void => {
    const offer = resumeOffer(resumeStore.readRaw());
    if (offer.kind !== 'offer') return;
    const replayed = replayResumeLog(offer.log);
    if (!replayed.ok) {
      setResumeFault(replayed.error);
      return;
    }
    const plan = seatPlanFromLog(replayed.log);
    const runtime = seatRuntimeFromPlan(plan, replayed.state.players);
    onlinePlayRef.current = false;
    setTutorial(undefined);
    demoKeyRef.current = undefined;
    aiSeatsRef.current = runtime.aiKeys;
    seatConfigsRef.current = runtime.configs;
    clearTargetLocks();
    clearByokPlans();
    saveMatchLog(replayed.log);
    setLog(replayed.log);
    setManualPause(false);
    setByokStatus(undefined);
    setResumeFault(undefined);
    resetCursorState();
    stateRef.current = replayed.state;
    setState(replayed.state);
    setSnap(mode.reset());
    softLockKey.current = null;
  };

  const startMatch = (plan: SeatPlan): void => {
    if (!seatPlanReady(plan)) return;
    onlinePlayRef.current = false;
    setTutorial(undefined);
    demoKeyRef.current = undefined;
    const config: MatchConfig = {
      ...DEFAULT_MATCH_CONFIG,
      playerCount: plan.playerCount,
    };
    const opening = makeMatch(config);
    const configs = new Map<string, DriverSeatConfig>();
    const aiKeys = new Set<string>();
    const seatLogs: SeatDriverLog[] = [];
    for (let i = 0; i < plan.seats.length; i += 1) {
      const seat = driverSeatAt(plan, i);
      const player = opening.players[i] ?? seatPlayerId(i);
      if (seat === undefined) continue;
      configs.set(String(player), seat);
      if (seat.kind !== 'human') aiKeys.add(String(player));
      seatLogs.push({
        player,
        kind: seat.kind,
        ...(seat.kind === 'byok' ? { model: seat.byok.model.trim() } : {}),
      });
    }
    aiSeatsRef.current = aiKeys;
    seatConfigsRef.current = configs;
    clearTargetLocks();
    clearByokPlans();
    const human = firstHumanSeat(plan) ?? opening.players[0];
    if (human === undefined) return;
    const bots = aiSeatIds(plan);
    const botMode = summarizeDrivers(plan);
    const nextLog = createMatchLog({
      config,
      vsBot: hasAiSeat(plan),
      botMode,
      seats: seatLogs,
      humanSeat: human,
      botSeat: bots[0],
      build: BUILD_STAMP,
      heuristic: heuristicStamp(),
    });
    saveMatchLog(nextLog);
    persistResume(resumeStore, nextLog, LOCAL_RESUME_MODE);
    setLog(nextLog);
    setResumeFault(undefined);
    setManualPause(false);
    setByokStatus(hasByokSeat(plan) ? 'BYOK seat(s) armed' : undefined);
    resetCursorState();
    stateRef.current = opening;
    setState(opening);
    setSnap(mode.reset());
    softLockKey.current = null;
  };

  useResumeLeaveGuard(
    guardingLeave(state, log, tutorial !== undefined, onlinePlayRef.current),
    returnToLobby,
  );

  if (state === undefined || log === undefined) {
    const resume = lobbyResume(
      resumeOffer(resumeStore.readRaw()),
      resumeFault,
      resumeSaved,
      downloadSaved,
    );
    return (
      <Lobby
        plan={seatPlan}
        onPlan={(next) => {
          setSeatPlan(next);
          saveSeatPlan(next);
        }}
        onStart={() => {
          if (host?.mode() === 'online' && host.onlineModeOffered()) {
            void host.start().then(refresh);
            return;
          }
          void host?.start();
          startMatch(seatPlan);
        }}
        onLearn={() => {
          startLesson('L0');
        }}
        learnCardVisible={learnEpoch >= 0 && firstRunCardVisible(tutorialStore)}
        onDismissLearnCard={() => {
          tutorialStore.dismissCard();
          setLearnEpoch((n) => n + 1);
        }}
        {...(host === undefined
          ? {}
          : {
              online: {
                offered: host.onlineModeOffered(),
                mode: lobbyMode,
                onMode: (next: PagesLobbyMode) => {
                  // P106: planForModeSwitch decides (and is tested); the same mode keeps the plan.
                  const nextPlan = planForModeSwitch(seatPlan, lobbyMode, next);
                  setSeatPlan(nextPlan);
                  saveSeatPlan(nextPlan);
                  setLobbyMode(next);
                  host.selectMode(next);
                  host.setSeatPlan(kindsForHost(nextPlan, next === 'online'));
                  refresh();
                },
                signedIn,
                onSignIn: () => {
                  host.promptSignIn();
                },
                onSignOut: () => {
                  host.signOut();
                  refresh();
                },
                createOffered: host.createOffered(),
                createInvitePending: host.createInvitePending(),
                onCreate: () => {
                  const creating = host.createInvite();
                  refresh();
                  void creating.finally(refresh);
                },
                acceptOffered: host.acceptOffered(),
                onAccept: () => {
                  void host.acceptInvite().then(refresh);
                },
                copiedUrl: host.copiedInviteUrl(),
                startOffered: host.startOffered(),
                inviteGone: host.inviteGone(),
                goneReason: host.adapter().inviteGoneReason(),
                lobbyFull: host.adapter().lobbyFull(),
                library: host.adapter().myGames(),
                hiddenGames: host.adapter().hiddenGames(),
                archivedGames: host.adapter().archivedGames(),
                onOpenGame: (groupHash, gameNumber) => {
                  void host.openMyGame(groupHash, gameNumber).then(refresh);
                },
                onLoadMore: (list) => {
                  void host.adapter().loadMoreGames(list).then(refresh);
                },
                onRename: async (groupHash, gameNumber, name) => {
                  const ok = await host.adapter().renameGame(groupHash, gameNumber, name);
                  refresh();
                  return ok;
                },
                onDelete: (groupHash, gameNumber) => {
                  void host.adapter().deleteGame(groupHash, gameNumber).then(refresh);
                },
                onHide: (groupHash, gameNumber, hidden) => {
                  void host.adapter().hideGame(groupHash, gameNumber, hidden).then(refresh);
                },
                onWatch: watchReplay,
                inviteName,
                onInviteName: (name) => {
                  setInviteName(name);
                  host.adapter().setInviteName(name);
                  refresh();
                },
                inviteNameValid: host.adapter().inviteNameValid(),
                gameDeleted: host.adapter().gameDeleted(),
                seatKinds: host.seatKindOptions(),
                seatEditsOffered: host.seatEditsOffered(),
                inviteSeats: host.adapter().inviteSeats(),
                userHash: host.adapter().userHash(),
                sessionExpired: host.sessionExpired(),
                createInviteNote: host.createInviteNote(),
                libraryFailed: host.libraryFailed(),
                onRetryLibrary: () => {
                  void host.refreshLibrary().then(refresh);
                },
              },
            })}
        {...(resume === undefined ? {} : { resume })}
        replay={lobbyReplay()}
      />
    );
  }

  const activeIsAi = aiSeatsRef.current.has(String(state.activePlayer));
  const activeSeat = seatConfigsRef.current.get(String(state.activePlayer));
  const byokActive = activeSeat?.kind === 'byok' && isByokReady(byokConfigForSeat(activeSeat));

  /** Manual pan and zoom, locked for the replay window only. */
  const cameraLockedNow = cameraLocked({
    spectating: spectatedIn(state),
    autoFocus: prefs.autoFocus,
    // P103: moves on screen, not the camera-save window — a seat's think is free.
    inReplayWindow: showingMoves({
      replaying: replayPlaying,
      // Stryker disable next-line all -- no DOM harness for App; reads the queue length, showingMoves decides and is tested.
      pendingReplays: host?.adapter().pendingReplays().length ?? 0,
      localPlayback,
    }),
    paused: held,
  });

  const inputLocked =
    botBusy ||
    // D7: a commit against a superseded position would be a move chosen from the past.
    replayPlaying ||
    // P94 D6: a submit in flight locks the board as well as the buttons.
    submitting ||
    // P95 D10: a submit held for the next sign-in keeps the lock; it is not lost.
    (host?.submitPending() ?? false) ||
    activeIsAi ||
    state.winner !== undefined ||
    (tutorial !== undefined && !tutorial.session.boardInputOpen());
  // A signed-out or expired online player gets a visible sign-in prompt in the game.
  // Stryker disable all -- no DOM harness; gameSignInNote holds the decision and is tested for every input.
  const gameSignIn = gameSignInNote({
    online: host !== undefined && onlinePlayRef.current,
    signedIn,
    sessionExpired: host?.sessionExpired() ?? false,
  });
  // Stryker restore all
  /**
   * A button press the lock swallowed. A submit held for the next sign-in locks
   * the board while the buttons stay enabled; saying nothing looked like a dead
   * button. Name the held move. Any other lock (a bot thinking, a replay) stays as is.
   */
  // Stryker disable all -- no DOM harness; lockedPressNote holds the decision and is tested for every input.
  const explainLockedPress = (): void => {
    const note = lockedPressNote({
      submitting,
      submitPending: host?.submitPending() ?? false,
    });
    if (note !== undefined) setSubmitNoteText(note);
  };
  // Stryker restore all
  /**
   * The docked count control's model, or `undefined` when there is nothing to ask.
   *
   * Absent with an empty draft (no run has been named yet), while a seat is
   * thinking and once the match is over — the three cases the spec names. It
   * carries no coordinate, so it cannot be positioned from the tip.
   */
  const dock = countControl({
    phase: snap.phase,
    inputLocked,
    matchOver: state.winner !== undefined,
  });
  /** The board is mid-resolution: a seat is thinking, or a major effect is playing. */
  const resolving = botBusy || activeIsAi || isResolving(fx, Date.now());

  const notePointer = (pointerType: string): void => {
    const next = pointerKindOf(pointerType);
    setPointerKind((prev) => (prev === next ? prev : next));
  };

  const onPointerDown = (e: PointerEvent<SVGSVGElement>): void => {
    notePointer(e.pointerType);
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    pointers.current.set(e.pointerId, { x, y });
    e.currentTarget.setPointerCapture(e.pointerId);

    if (pointers.current.size >= 2) {
      const pts = [...pointers.current.values()];
      const a = pts[0];
      const b = pts[1];
      if (a !== undefined && b !== undefined) {
        pinch.current = {
          dist: Math.hypot(b.x - a.x, b.y - a.y),
          midX: (a.x + b.x) / 2,
          midY: (a.y + b.y) / 2,
          moved: false,
        };
      }
      drag.current = null;
      return;
    }
    // Pan/zoom stay live during LLM waits — only arrow clicks / HUD actions are locked.
    drag.current = { x: e.clientX, y: e.clientY, moved: false };
  };

  const onPointerMove = (e: PointerEvent<SVGSVGElement>): void => {
    notePointer(e.pointerType);
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (pointers.current.has(e.pointerId)) {
      pointers.current.set(e.pointerId, { x, y });
    }

    if (pointers.current.size >= 2 && pinch.current !== null) {
      const pts = [...pointers.current.values()];
      const a = pts[0];
      const b = pts[1];
      if (a === undefined || b === undefined) return;
      const dist = Math.hypot(b.x - a.x, b.y - a.y);
      const midX = (a.x + b.x) / 2;
      const midY = (a.y + b.y) / 2;
      const prev = pinch.current;
      if (cameraLockedNow) return;
      if (prev.dist > 4 && dist > 4) {
        const factor = dist / prev.dist;
        if (Math.abs(factor - 1) > 0.001 || Math.hypot(midX - prev.midX, midY - prev.midY) > 1) {
          pinch.current = { dist, midX, midY, moved: true };
          setHover(undefined);
          setHoverArrow(undefined);
          setViewport((v) => {
            const zoomed = zoomAt(v, prev.midX, prev.midY, factor);
            return panBy(zoomed, midX - prev.midX, midY - prev.midY);
          });
        }
      } else {
        pinch.current = { dist, midX, midY, moved: prev.moved };
      }
      return;
    }

    if (drag.current === null) {
      // Inspect tips are a fine-pointer read-out. On touch they pin after the
      // first move event and cover the rail (P44 mobile playtest: the share
      // label "NEXT" reads as the lesson button).
      if (pointerKindOf(e.pointerType) === 'coarse') return;
      const vertex = hitSpawnerVertex(layout, viewport, x, y, spawnerVertices, 16);
      setHover(vertex === undefined ? undefined : { vertex, x, y });
      const over = hitArrow(layout, viewport, x, y, arrows, hitPadding(e.pointerType));
      // Hover is a *lookup*: `routePaint` reads the preview out of the offer the
      // phase already carries, so a fine-pointer sweep costs no measurement (P34).
      setHoverArrow(over === undefined ? undefined : { arrow: over, x, y });
      return;
    }
    setHover(undefined);
    setHoverArrow(undefined);
    const dx = e.clientX - drag.current.x;
    const dy = e.clientY - drag.current.y;
    if (Math.hypot(dx, dy) > 3) drag.current.moved = true;
    if (!drag.current.moved) return;
    if (cameraLockedNow) return;
    setViewport((v) => panBy(v, dx, dy));
    drag.current = { x: e.clientX, y: e.clientY, moved: true };
  };

  const onPointerUp = (e: PointerEvent<SVGSVGElement>): void => {
    notePointer(e.pointerType);
    pointers.current.delete(e.pointerId);
    const pinched = pinch.current?.moved === true;
    if (pointers.current.size < 2) pinch.current = null;

    const wasDrag = drag.current?.moved === true;
    const hadPointer = drag.current !== null;
    drag.current = null;
    if (pointerKindOf(e.pointerType) === 'coarse') {
      setHover(undefined);
      setHoverArrow(undefined);
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const hit =
      pinched || !hadPointer || wasDrag
        ? undefined
        : hitArrow(layout, viewport, e.clientX - rect.left, e.clientY - rect.top, arrows, hitPadding(e.pointerType));
    const intent = pointerUpIntent({ hadPointer, dragged: wasDrag, pinched, inputLocked, hit });
    if (intent.kind === 'arrow') {
      // Drop capture so the strip owns the next events (and the ghost tap from
      // this finger-up cannot bounce back into the board).
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      pointers.current.clear();
    }
    actOnPointerUp(intent);
  };

  /** What a decided pointer-up does (P77 *The click, decided*). */
  const actOnPointerUp = (intent: PointerUpIntent): void => {
    switch (intent.kind) {
      case 'nothing':
        return;
      case 'background':
        commitSnap(liveInput().onBackgroundClick());
        return;
      case 'refuse':
        // A click on an arrow while the board is locked is refused like any
        // other; the input mode is not consulted, so the selection stands.
        pushRefusal(
          presentRefusal(intent.arrow, intent.reason, fxSeq.current),
          refusalText(intent.reason),
        );
        return;
      case 'arrow':
        commitSnap(liveInput().onArrowClick(intent.arrow, state, rules));
        return;
    }
  };

  /** P100 D4: a system pinch or scroll cancelled the pointer; end its drag. */
  // Stryker disable next-line all -- no DOM harness for App; cancelPointer holds the decision and is tested.
  const onPointerCancel = (e: PointerEvent<SVGSVGElement>): void => {
    // Stryker disable next-line all -- as above.
    if (cancelPointer(pointers.current, e.pointerId)) pinch.current = null;
    drag.current = null;
  };

  const onPointerLeave = (): void => {
    drag.current = null;
    pointers.current.clear();
    pinch.current = null;
    setHover(undefined);
    setHoverArrow(undefined);
  };

  const onWheel = (e: WheelEvent<SVGSVGElement>): void => {
    e.preventDefault();
    if (cameraLockedNow) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
    setViewport((v) => zoomAt(v, e.clientX - rect.left, e.clientY - rect.top, factor));
  };

  // P28's tooltip follows the refused set the mode measured at the tip (P77).
  const convertCopy =
    hoverArrow !== undefined && snap.highlights.refused?.has(hoverArrow.arrow) === true
      ? CONVERT_REFUSED_COPY
      : undefined;
  const strip = stripLines({
    locked: inputLocked,
    selected: snap.highlights.selected,
    heads:
      snap.highlights.selected === undefined
        ? 0
        : (state.groups.get(snap.highlights.selected)?.heads ?? 0),
    movable: [...movable],
    refusal: refusalNote,
  });
  const tutorialStep = tutorial?.session.step();
  const snapCoach = tutorial === undefined ? undefined : (snap as TutoredSnapshot).coach;
  const tutorialCoach =
    snapCoach ?? (tutorialStep?.kind === 'expect' ? tutorialStep.coach : undefined);
  const restriction = tutorialStep === undefined ? undefined : restrictionFor(tutorialStep);
  const railTargets = restriction === undefined ? undefined : lessonTargets(restriction);
  const tutorialFocus =
    tutorialStep?.kind === 'narrate' &&
    tutorialStep.focus !== undefined &&
    tutorialStep.focus.length > 0
      ? new Set(tutorialStep.focus)
      : railTargets !== undefined && railTargets.size > 0
        ? railTargets
        : undefined;
  const focusArrow =
    tutorialStep?.kind === 'narrate' && tutorialStep.focus !== undefined
      ? tutorialStep.focus[0]
      : undefined;
  const narrateBox = ((): ReturnType<typeof narrateCardBox> | undefined => {
    if (focusArrow === undefined) return undefined;
    const at = arrowCentroid(focusArrow);
    return narrateCardBox(viewport, toScreen(viewport, at.x, at.y));
  })();
  const tutorialHud: TutorialHud | undefined =
    tutorial === undefined
      ? undefined
      : {
          title: tutorial.lesson.title,
          practice: practiceBoard(tutorial.lesson.config),
          coach: tutorialCoach,
          onRestart: restartLesson,
          onSkipLesson: skipLesson,
        };

  const onlineRoute = parsePagesHash(window.location.hash);
  const onlineGameName =
    host !== undefined && onlinePlayRef.current && onlineRoute.kind === 'game'
      ? gameTitle(host.board()?.name, onlineRoute.gameNumber)
      : undefined;
  // Stryker disable all -- no DOM harness; seatLineView / seatLineLabel / lostSeatIds / standingsForHud hold the decision and are tested.
  const onlineHost = host !== undefined && onlinePlayRef.current ? host : undefined;
  const seatLinePlayers = state.players.map((id) => String(id));
  const seatLineChairs = onlineHost?.board()?.seats ?? onlineHost?.adapter().inviteSeats();
  const seatLineUser = onlineHost?.adapter().userHash();
  const seatLine = seatLineView(
    log.seats.map((seat) => ({
      letter: String(seat.player),
      kindLabel: seatLineLabel({
        letter: String(seat.player),
        online:
          onlineHost === undefined
            ? undefined
            : { players: seatLinePlayers, seats: seatLineChairs, userHash: seatLineUser },
        local: { configKind: localConfigKind(seatConfigsRef.current.get(String(seat.player))), logSeats: log.seats },
      }),
    })),
    lostSeatIds(
      state.players.map((id) => String(id)),
      (letter) => lostAt(state, letter),
    ),
  );
  const standings = standingsForHud(
    victory.kind === 'over',
    onlineHost?.board()?.summary,
    onlineHost === undefined ? undefined : (onlineHost.board()?.seats ?? onlineHost.adapter().inviteSeats()),
    onlineHost?.adapter().userHash(),
  );
  // Stryker restore all

  return (
    <div className="app">
      <Hud
        state={state}
        victory={victory}
        phase={snap.phase}
        movableCount={movable.size}
        vsBot={tutorial !== undefined ? false : log.vsBot}
        byokActive={byokActive}
        byokStatus={byokStatus ?? log.byokStats?.lastError}
        botBusy={botBusy}
        pauseOffered={pauseOffered({
          vsBot: tutorial !== undefined ? false : log.vsBot,
          online: onlinePlayRef.current,
          matchOver: state.winner !== undefined,
          tutorial: tutorial !== undefined,
        })}
        pauseKind={pauseKind({ manual: manualPause, idle: idleHold })}
        manualPause={manualPause}
        aiChair={activeIsAi}
        onTogglePause={() => {
          setManualPause((prev) => !prev);
        }}
        seatLine={seatLine}
        standings={standings}
        moveCount={log.moves.length}
        matchSummary={matchSummaryLine(victory.kind === 'over', log.summary)}
        heads={activeTotals.heads}
        land={activeTotals.land}
        soundOn={soundOn}
        onToggleSound={() => {
          const next = !soundOn;
          setSoundOn(next);
          saveSoundEnabled(next);
        }}
        // Stryker disable all -- no DOM harness; the press only routes a locked tap to explainLockedPress, whose decision (lockedPressNote) is tested, and an unlocked one to the same calls as before.
        onEndTurn={() => {
          if (inputLocked) {
            explainLockedPress();
            return;
          }
          commitSnap(liveInput().requestEndTurn());
        }}
        onNextStack={() => {
          if (inputLocked) {
            explainLockedPress();
            return;
          }
          pressNextStack();
        }}
        // Stryker restore all
        onDownloadLog={() => {
          const route = parsePagesHash(window.location.hash);
          if (host === undefined || !onlinePlayRef.current || route.kind !== 'game') {
            downloadMatchLog(withWinner(log, state.winner));
            return;
          }
          // P96 D12: online, the server's record is the log — never the local session.
          const name = host.board()?.name;
          setExportNote(undefined);
          void host
            .adapter()
            .exportGame()
            .then((text) => {
              if (text === undefined) {
                setExportNote(EXPORT_FAILED_COPY);
                return;
              }
              downloadJsonText(text, exportFileName(name, route.gameNumber));
            });
        }}
        onNewMatch={returnToLobby}
        replay={hudReplay({ winner: state.winner, online: onlinePlayRef.current, log })}
        illegal={host?.illegal() ?? exportNote ?? submitNoteText}
        // Stryker disable all -- no DOM harness; gameSignIn is the tested gameSignInNote, and the tap forwards to the host's promptSignIn, covered by the online-gis tests.
        {...(gameSignIn === undefined
          ? {}
          : {
              signIn: {
                note: gameSignIn,
                onSignIn: () => {
                  host?.promptSignIn();
                },
              },
            })}
        // Stryker restore all
        {...(onlineGameName === undefined ? {} : { gameName: onlineGameName })}
        submitting={submitting}
        replaying={replayPlaying}
        turnSeat={
          // Stryker disable next-line all -- no DOM harness; turnBannerCopy / onlineTurnSeat hold the decision and are tested.
          host !== undefined && onlinePlayRef.current
            ? onlineBannerSeat(
                // Stryker disable next-line all -- no DOM harness; turnBannerCopy / onlineTurnSeat hold the decision and are tested.
                host.board()?.seats ?? host.adapter().inviteSeats(),
                host.adapter().userHash(),
                // Stryker disable next-line all -- no DOM harness; turnBannerCopy / onlineTurnSeat hold the decision and are tested.
                state.players.map((id) => String(id)),
                String(state.activePlayer),
              )
            // Stryker disable next-line all -- no DOM harness; turnBannerCopy / onlineTurnSeat hold the decision and are tested.
            : { venue: 'local', ...localTurnSeat({ configKind: localConfigKind(activeSeat), logSeats: log.seats, active: String(state.activePlayer) }) }
        }
        {...(tutorialHud === undefined ? {} : { tutorial: tutorialHud })}
      />
      <div className="stage" ref={shellRef}>
        <Settings
          prefs={prefs}
          onChange={(next) => {
            setPrefs(next);
            savePrefs(next);
          }}
        />
        {/* Whose turn it is, and whether the board is still resolving — an edge
            ring rather than a modal.

            Two nodes, because they are two facts with two animations. The outer
            ring is keyed on the active seat, so its handover sweep plays exactly
            once per change of hands; the inner one only exists while the board is
            resolving. One node carrying both classes would restart the handover
            sweep every time an effect finished. */}
        {tutorial === undefined ? (
          <div
            key={`turn-${String(state.activePlayer)}`}
            className="turn-ring handover"
            style={{ ['--turn-tint' as string]: styleFor(state.activePlayer).fill }}
            aria-hidden
          />
        ) : null}
        {resolving ? (
          <div
            className="turn-ring resolving"
            style={{ ['--turn-tint' as string]: styleFor(state.activePlayer).fill }}
            aria-hidden
          />
        ) : null}
        <Board
          geometry={geometry}
          layout={layout}
          state={state}
          viewport={viewport}
          arrows={arrows}
          vertices={vertices}
          highlights={boardHighlights}
          chrome={chrome}
          route={route}
          movable={movable}
          effects={fx}
          victory={victory}
          {...(hover === undefined ? {} : { hoveredSpawner: hover.vertex })}
          {...(tutorialFocus === undefined ? {} : { focus: tutorialFocus })}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerLeave={onPointerLeave}
          onPointerCancel={onPointerCancel}
          onWheel={onWheel}
        />
        <EventCaption items={fx} />
        <SkipButton
          offer={skipOffer({ replaying: replayPlaying, localPlayback, catchUp })}
          onSkipReplay={skipControl.request}
        />
        {tutorial === undefined ? null : (
          <>
            {tutorial.session.halted() ||
            tutorial.session.step().kind === 'narrate' ||
            tutorial.session.step().kind === 'end' ? (
              <div className="tutorial-dim" aria-hidden />
            ) : null}
            <TutorialOverlay
              step={tutorial.session.step()}
              halted={tutorial.session.halted()}
              haltDetail={tutorial.session.halted() ? tutorial.session.haltDetail() : undefined}
              onNext={advanceTutorial}
              {...(tutorialCoach === undefined ? {} : { coach: tutorialCoach })}
              {...(narrateBox === undefined ? {} : { cardBox: narrateBox })}
            />
          </>
        )}
        {convertCopy !== undefined && hoverArrow !== undefined ? (
          <ConvertTip
            text={convertCopy}
            x={hoverArrow.x}
            y={hoverArrow.y}
            stageWidth={viewport.width}
            stageHeight={viewport.height}
          />
        ) : hover !== undefined ? (
          <SpawnerTipFor state={state} hover={hover} viewport={viewport} />
        ) : null}
      </div>
      {/* The count control for the drafted run, **outside** the board — see
          `RouteDock`. Rendered here, as a sibling of the board's container, so no
          stage pixel can reach it and nothing it draws can cover the offer it is
          asking about.

          Rendered *unconditionally*, with `control` undefined when there is
          nothing to ask: the strip then paints nothing but keeps its row, so the
          board does not shrink by the strip's height on the first click of every
          route — which would slide every arrow under the player's finger
          mid-gesture, on the one packet whose premise is that the model reads
          badly on a phone. */}
      <RouteDock
        control={dock}
        selection={strip.selection}
        message={strip.message}
        merges={mergeOptions({
          merges: snap.highlights.merges,
          locked: inputLocked,
          selected: snap.highlights.selected,
          groups: state.groups,
          centreOf: arrowCentroid,
        })}
        onCount={setCarry}
        onMerge={(arrow) => {
          commitSnap(liveInput().mergeInto(arrow));
        }}
        onSend={() => {
          commitSnap(liveInput().send());
        }}
        onCancel={() => {
          commitSnap(liveInput().cancel());
        }}
      />
      <EliminationToasts toasts={toasts} dismissMs={ELIMINATION_TOAST_MS} onDismiss={dismissToast} />
    </div>
  );
};
