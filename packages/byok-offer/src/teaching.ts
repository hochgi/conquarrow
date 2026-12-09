/**
 * Shared agent teaching and offer-legend lines (P117).
 *
 * One note, one source. BYOK appends it after `docs/byok-teaching.md`; MCP
 * appends the same string to `observe` and `move`. Facts already in SPEC §4,
 * §6.2, and §6.3 — no new game rule.
 *
 * @see docs/spec/agent-offer-combat-owner/agent-offer-combat-owner.md
 */

/** One short note for MCP `tools/list` and BYOK `buildSystemPrompt`. */
export const AGENT_TEACHING_NOTE =
  'Stay-behind (SPEC §4, §6.2, §6.3): an attack may not empty `from`; a lone head cannot attack; at least one head must remain on `from`. From any stack with stay-behind, count=1 when D=1 kills that single defender at no attacker cost and prints combat=1v1 a-0 d-1 land=yes; when D≥2 it trades 1-for-1 and does not land; read combat= (e.g. combat=1v3 a-1 d-1 land=no) (SPEC §4, §6.2, §6.3). A step onto another player\'s territory is legal only when `from` is my territory, or `from` is in my trail and that stretch is territory grade (SPEC §4, §6.2, §6.3). A stack on enemy land with no life line to its own territory converts intact to the seat that owns the land; stack grade and dormant do not protect (SPEC §4, §6.2, §6.3). exit_owner=me, exit_owner=none, exit_owner=<seat>, onto_home, combat, and combat=AvD a-X d-Y land=yes|no are facts, not orders; where this note conflicts, SPEC.md wins (SPEC §4, §6.2, §6.3).';

/** Exact `LEGAL_MOVES` line for `exit_owner=me|none|<seat>`. */
export const EXIT_OWNER_LEGEND =
  'exit_owner=me|none|<seat>: who owns destination territory; onto_home means me';

/** Exact `LEGAL_MOVES` line for `combat=AvD a-X d-Y land=yes|no`. */
export const COMBAT_PREVIEW_LEGEND =
  'combat=AvD a-X d-Y land=yes|no: combat preview; A=count attacking, D=defender heads, X/Y heads lost, land=yes iff attacker lands';
