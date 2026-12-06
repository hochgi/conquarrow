/**
 * P114 measurement (advisory sim gate, not CI): 6 heuristic seats self-play on
 * BOTS_MATCH_CONFIG, one seed per run. Spec:
 * docs/spec/heuristic-deny-close/heuristic-deny-close.md, "Simulator gate".
 *
 * Run from the repo root (one process per seed; ~9 min each for 240 turns):
 *   SEED=1 TURNS=240 ARM=main node node_modules/.pnpm/vite-node@*\/node_modules/vite-node/vite-node.mjs scripts/p114-sim.ts
 *
 * ARM:
 *   main  — whatever the checked-out code does (the baseline was run on 8dd3b96).
 *   off   — P114 code with BOT_DENY_CLOSE.weight = 0 for every seat (must equal main's numbers).
 *   on    — P114 code, defaults, every seat.
 *   mixA  — P114 defaults on seats with an even index (A, C, E), weight 0 on B, D, F.
 *   mixB  — the mirror: defaults on B, D, F, weight 0 on A, C, E.
 * The mix arms flip the config before each seat's turn; nothing else changes.
 *
 * Output: one JSON line. Readings are measured with this file's own oracle of
 * the spec's Terms ("pending close", "threat"), never with the code under test.
 */
import { speed } from '../packages/contracts/src/index.ts';
import type { ArrowId, GameState, PlayerId } from '../packages/contracts/src/index.ts';
import { makeMatch, makeTiling } from '../packages/geometry-tiling/src/index.ts';
import { makeRules, resolveEvents } from '../packages/rules-core/src/index.ts';
import { loot } from '../packages/web/src/botClose.ts';
import { homewardPath } from '../packages/web/src/botEvaluate.ts';
import { BOTS_MATCH_CONFIG } from '../packages/web/src/botReport.ts';
import * as rivalry from '../packages/web/src/botRivalry.ts';
import { materialOf, shareValues } from '../packages/web/src/botRivalry.ts';
import { playBotTurn } from '../packages/web/src/opponent.ts';

const arm = process.env.ARM ?? 'main';
const seed = Number(process.env.SEED ?? 1);
const TURNS = Number(process.env.TURNS ?? 240);

// P114 adds BOT_DENY_CLOSE next to BOT_RIVALRY. On main it does not exist.
const deny = (rivalry as Record<string, unknown>).BOT_DENY_CLOSE as { weight: number } | undefined;
const defaultWeight = deny?.weight;
const setDeny = (on: boolean): void => {
  if (deny === undefined) {
    if (arm !== 'main') throw new Error(`ARM=${arm} needs BOT_DENY_CLOSE (P114 code)`);
    return;
  }
  (deny as { weight: number }).weight = on ? (defaultWeight as number) : 0;
};

const geo = makeTiling();
const rules = makeRules(geo);
let s: GameState = makeMatch({ ...BOTS_MATCH_CONFIG, spawnerSeed: seed });
const P: readonly PlayerId[] = s.players;
const yard = { leaderPull: 2, shareForce: 1, attackOdds: true } as const;
const mat = (st: GameState) => materialOf(st, shareValues(geo, st, yard));

// ---- oracle of the spec's Terms -------------------------------------------
const flanks = new Set<string>();
for (const v of s.spawners.keys()) for (const a of geo.borderArrows(v)) flanks.add(String(a));

const tipsOf = (st: GameState, p: PlayerId): ArrowId[] => {
  const trail = st.trails.get(p);
  if (trail === undefined || trail.size === 0) return [];
  const out: ArrowId[] = [];
  for (const [a, g] of st.groups) if (g.owner === p && trail.has(a)) out.push(a);
  return out;
};
/** Spec "threat": max over p's pending closes of loot(shares, arrows); 0 with none. */
const threat = (st: GameState, p: PlayerId): number => {
  let best = 0;
  for (const tip of tipsOf(st, p)) {
    const h = st.groups.get(tip)?.heads ?? 0;
    if (h < 1) continue;
    const a = speed(h);
    const home = homewardPath(geo, st, p, tip, a);
    if (home.distance > a) continue;
    const claimed = new Set<string>();
    for (const x of st.trails.get(p) ?? []) if (st.territory.get(x) !== p) claimed.add(String(x));
    for (const x of home.path) if (st.territory.get(x) !== p) claimed.add(String(x));
    let shares = 0;
    for (const k of claimed) if (flanks.has(k)) shares += 1;
    best = Math.max(best, loot(shares, claimed.size));
  }
  return best;
};

// ---- counters -------------------------------------------------------------
const c = {
  converted: 0, // heads that changed owner by §6.3 (every seat is a bot: "bot heads lost to closes")
  convertedEvents: 0,
  born: 0,
  closes: 0,
  attacks: 0,
  attackLanded: 0,
  attackOneForOne: 0, // attacker lost 1, defender lost 1, attacker did not land
  attackLosing: 0, // attacker did not land
  threatTurns: 0, // (bot turn, enemy) pairs with an enemy pending close at the turn's start
  threatDenied: 0, // ... whose threat is 0 at the end of the bot's turn
  threatDeniedByAttack: 0, // ... and the bot's turn had a combat on that enemy's tip
  deniableByAttack: 0, // ... where some single legal attack step from the start state brings the threat to 0
  threatClosedNext: 0, // ... where that enemy closed on its own next turn (the close was not stopped)
  convertedByWho: {} as Record<string, number>,
  lostByWho: {} as Record<string, number>,
};
const pendingWatch = new Map<PlayerId, boolean>(); // enemy -> was threatened and not denied at some seat's turn end
const leadRatio: number[] = [];
const roundMaterial: Record<number, Record<string, number>> = {};
const t0 = Date.now();
let turn = 0;
for (; turn < TURNS && s.winner === undefined; turn++) {
  const me = s.activePlayer;
  if (arm === 'on') setDeny(true);
  else if (arm === 'off') setDeny(false);
  else if (arm === 'mixA') setDeny(P.indexOf(me) % 2 === 0);
  else if (arm === 'mixB') setDeny(P.indexOf(me) % 2 === 1);
  else setDeny(false);

  const threats0 = new Map<PlayerId, number>();
  for (const p of P) if (p !== me) threats0.set(p, threat(s, p));
  const deniable = new Set<PlayerId>();
  for (const [p, t] of threats0) {
    if (t <= 0) continue;
    for (const m of rules.legalMoves(s)) {
      if (m.kind !== 'step') continue;
      if (s.groups.get(m.exit)?.owner !== p) continue;
      let after: GameState;
      try { after = rules.apply(s, m); } catch { continue; }
      if (threat(after, p) === 0) { deniable.add(p); break; }
    }
  }

  const { moves } = playBotTurn(geo, rules, s, me);
  let at = s;
  const attackedTipOf = new Set<PlayerId>();
  for (const move of moves) {
    const before = at;
    at = rules.apply(at, move);
    for (const ev of resolveEvents({ before, after: at, move })) {
      if (ev.kind === 'unitsConverted') {
        c.converted += ev.heads; c.convertedEvents += 1;
        c.convertedByWho[ev.to] = (c.convertedByWho[ev.to] ?? 0) + ev.heads;
        c.lostByWho[ev.from] = (c.lostByWho[ev.from] ?? 0) + ev.heads;
      } else if (ev.kind === 'unitsProduced') c.born += ev.amount;
      else if (ev.kind === 'enclosureClosed') {
        c.closes += 1;
        if (pendingWatch.get(ev.player) === true) c.threatClosedNext += 1;
      } else if (ev.kind === 'combat' && ev.attacker === me) {
        c.attacks += 1;
        const landed = ev.holder === me;
        if (landed) c.attackLanded += 1; else c.attackLosing += 1;
        if (!landed && ev.attackerLost === 1 && ev.defenderLost === 1) c.attackOneForOne += 1;
        if (tipsOf(before, ev.defender).some((t) => t === ev.arrow)) attackedTipOf.add(ev.defender);
      }
    }
  }
  // me's own turn is over: its watch flag (set by earlier seats) is consumed.
  pendingWatch.delete(me);
  for (const [p, t] of threats0) {
    if (t <= 0) continue;
    c.threatTurns += 1;
    if (deniable.has(p)) c.deniableByAttack += 1;
    const t1 = threat(at, p);
    if (t1 === 0) {
      c.threatDenied += 1;
      if (attackedTipOf.has(p)) c.threatDeniedByAttack += 1;
    } else pendingWatch.set(p, true);
  }
  s = at;
  if (s.activePlayer === me && s.winner === undefined) break;
  if ((turn + 1) % 6 === 0) {
    const m1 = mat(s);
    const vals = P.map((p) => m1.get(p) ?? 0).toSorted((a, b) => b - a);
    const rest = vals.slice(1).filter((v) => v > 0);
    leadRatio.push(rest.length ? vals[0]! / (rest.reduce((a, b) => a + b, 0) / rest.length) : 99);
    const r = (turn + 1) / 6;
    if (r === 10 || r === 20 || r === 30 || r === 40) {
      roundMaterial[r] = Object.fromEntries(P.map((p) => [p, Math.round(m1.get(p) ?? 0)]));
    }
  }
}
const mEnd = mat(s);
const even = P.filter((_, i) => i % 2 === 0).reduce((a, p) => a + (mEnd.get(p) ?? 0), 0);
const odd = P.filter((_, i) => i % 2 === 1).reduce((a, p) => a + (mEnd.get(p) ?? 0), 0);
const pick = (r: number) => +(leadRatio[r - 1] ?? NaN).toFixed(2);
console.log(JSON.stringify({
  arm, seed, turns: turn, secs: Math.round((Date.now() - t0) / 1000), winner: s.winner ?? null,
  lead: { r10: pick(10), r20: pick(20), r30: pick(30), r40: pick(40) },
  leadRatioByRound: leadRatio.map((x) => +x.toFixed(2)),
  counters: c,
  evenShare: +(even / Math.max(1, even + odd)).toFixed(3),
  roundMaterial,
  final: Object.fromEntries(P.map((p) => [p, Math.round(mEnd.get(p) ?? 0)])),
}));
