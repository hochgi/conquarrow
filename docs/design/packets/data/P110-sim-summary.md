# P110 sim A/B (6 heuristic seats, R=7, seeds 1-3, 240 turns = 40 rounds)

old = BOT_RIVALRY {0,0,false} (pre-P110), new = default. Damage = material (120·heads+25·terr+100·force-weighted shares) an enemy lost during the actor's turn. Leader = the actor's strongest enemy at turn start. Lead ratio = top seat material / mean of the other live seats, end of round.

| run | leader-directed damage | hits leader/others | lead r10 | r20 | r30 | r40 |
|---|---|---|---|---|---|---|
| old s1 | 33.7% | 21/36 | 1.33 | 1.4 | 1.64 | 1.55 |
| old s2 | 41.3% | 17/28 | 1.28 | 2.11 | 3.4 | 4.18 |
| old s3 | 33.6% | 3/10 | 1.66 | 2.46 | 3.55 | 4.08 |
| **old pooled** | **36.7%** (total 22866) | | | | | mean 3.27 |
| newland s1 | 51.5% | 24/20 | 1.43 | 1.88 | 2.79 | 2.1 |
| newland s2 | 27.8% | 15/26 | 1.24 | 1.79 | 3.16 | 3.87 |
| newland s3 | 69.2% | 36/19 | 1.31 | 2.21 | 1.72 | 2.2 |
| **newland pooled** | **51.7%** (total 40839) | | | | | mean 2.72 |
| new s1 | 51.5% | 24/20 | 1.43 | 1.88 | 2.79 | 2.1 |
| new s2 | 27.8% | 15/26 | 1.24 | 1.79 | 3.16 | 3.87 |
| new s3 | 71.7% | 35/20 | 1.31 | 2.21 | 1.72 | 2.29 |
| **new pooled** | **53.3%** (total 42569) | | | | | mean 2.75 |

newland = first P110 cut (attack only when it lands, `8fca9c7`); new = `aac2d70` (lands or exchange). Old/new damage yardstick is the same (force-weighted material).

## Script

Run from the repo root: `ARM=old|new SEED=1 TURNS=240 node node_modules/.pnpm/vite-node@*/node_modules/vite-node/vite-node.mjs P110-sim.ts` (save the block below as `P110-sim.ts`).

```ts
// P110 measurement: 6 heuristic seats self-play; who takes damage, and how far the leader pulls away.
// Run: ARM=new|old SEED=1 TURNS=120 node <vite-node> /workspace/conquarrow-notes/analysis/p110-sim.ts
import { makeMatch, makeTiling } from '/workspace/conquarrow/packages/geometry-tiling/src/index.ts';
import { makeRules } from '/workspace/conquarrow/packages/rules-core/src/index.ts';
import { BOT_RIVALRY, materialOf, shareValues } from '/workspace/conquarrow/packages/web/src/botRivalry.ts';
import { playBotTurn } from '/workspace/conquarrow/packages/web/src/opponent.ts';
import { BOTS_MATCH_CONFIG } from '/workspace/conquarrow/packages/web/src/botReport.ts';

const arm = process.env.ARM ?? 'new';
if (arm === 'old') Object.assign(BOT_RIVALRY as any, { leaderPull: 0, shareForce: 0, attackOdds: false });
const seed = Number(process.env.SEED ?? 1);
const TURNS = Number(process.env.TURNS ?? 120);
const geo = makeTiling();
const rules = makeRules(geo);
let s: any = makeMatch({ ...BOTS_MATCH_CONFIG, spawnerSeed: seed });
const P: string[] = s.players;
// material for measurement is always the force-weighted one (same yardstick for both arms)
const yard = { leaderPull: 2, shareForce: 1 } as any;
const mat = (st: any) => materialOf(st, shareValues(geo, st, yard));
const dmg = { leader: 0, other: 0 };
const hits = { leader: 0, other: 0 };
const leadRatio: number[] = [];
const t0 = Date.now();
let turn = 0;
for (; turn < TURNS && s.winner === undefined; turn++) {
  const me = s.activePlayer;
  const m0 = mat(s);
  // leader among me's enemies (by material at turn start)
  let leader: string | undefined; let best = -1;
  for (const p of P) if (p !== me && (m0.get(p) ?? 0) > best) { best = m0.get(p) ?? 0; leader = p; }
  const { state: after } = playBotTurn(geo, rules, s, me);
  // endTurn accrual included in after? playBotTurn applies its plan (ends with endTurn)
  const m1 = mat(after);
  for (const p of P) {
    if (p === me) continue;
    const lost = Math.max(0, (m0.get(p) ?? 0) - (m1.get(p) ?? 0));
    if (lost > 0) {
      if (p === leader) { dmg.leader += lost; hits.leader++; } else { dmg.other += lost; hits.other++; }
    }
  }
  s = after;
  if (s.activePlayer === me) break;
  if ((turn + 1) % 6 === 0) {
    const vals = P.map((p) => m1.get(p) ?? 0).sort((a, b) => b - a);
    const rest = vals.slice(1).filter((v) => v > 0);
    leadRatio.push(rest.length ? vals[0]! / (rest.reduce((a, b) => a + b, 0) / rest.length) : 99);
  }
}
const mEnd = mat(s);
const out = {
  arm, seed, turns: turn, secs: Math.round((Date.now() - t0) / 1000), winner: s.winner ?? null,
  leaderDamageShare: +(dmg.leader / Math.max(1, dmg.leader + dmg.other)).toFixed(3),
  dmg, hits,
  leadRatioByRound: leadRatio.map((x) => +x.toFixed(2)),
  final: Object.fromEntries(P.map((p) => [p, Math.round(mEnd.get(p) ?? 0)])),
};
console.log(JSON.stringify(out));
```
