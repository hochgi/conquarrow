/**
 * docs/spec/agent-offer-combat-owner/SCENARIOS.md diagram 4.
 *
 * The component is `playLlmBotTurn`. The leaf is the injected fetch, probed as
 * `ChatCompletionApi.post`. One rig per test, closed in `afterEach`. The model
 * reply is programmed before the When. No external network.
 *
 * @see docs/spec/agent-offer-combat-owner/SCENARIOS.md
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { endTurn } from '@conquarrow/contracts';
import {
  AGENT_TEACHING_NOTE,
  COMBAT_PREVIEW_LEGEND,
  EXIT_OWNER_LEGEND,
  MAP_LEGEND,
  clearByokPlans,
  formatLegalMoves,
  movesForLlm,
  offerText,
} from '@conquarrow/byok-offer';
import { BYOK_UPSTREAM_HEADER, chatCompletionsUrl } from '../src/byokConfig';
import { buildSystemPrompt, buildUserPrompt, playLlmBotTurn } from '../src/byokBot';
import { clearTargetLocks, syncTargetLocks } from '../src/targets';
import { geometry, readyConfig, rules } from './byok-batch-turn.support';
import { readTeachingFile } from './byok-teaching-prompt.support';
import {
  answerCompletion,
  completionsOf,
  createByokScenarioRig,
  type ByokScenarioRig,
} from './agent-context-v2.scenarios.support';
import { showcase } from './agent-offer-combat-owner.support';

const PROXY = 'https://proxy.invalid/byok';

let rig: ByokScenarioRig;

beforeEach(() => {
  clearByokPlans();
  clearTargetLocks();
  rig = createByokScenarioRig();
});

afterEach(async () => {
  await rig.close();
  clearByokPlans();
  clearTargetLocks();
});

const headerOf = (headers: HeadersInit | undefined, name: string): string | undefined => {
  if (headers === undefined) return undefined;
  if (headers instanceof Headers) return headers.get(name) ?? undefined;
  if (Array.isArray(headers)) {
    const found = headers.find(([key]) => key.toLowerCase() === name.toLowerCase());
    return found?.[1];
  }
  return headers[name];
};

const messagesOf = (body: string): readonly { readonly role: string; readonly content: string }[] => {
  const parsed: unknown = JSON.parse(body);
  if (typeof parsed !== 'object' || parsed === null) return [];
  const messages = (parsed as { messages?: unknown }).messages;
  if (!Array.isArray(messages)) return [];
  return messages.flatMap((item) => {
    if (typeof item !== 'object' || item === null) return [];
    const row = item as { role?: unknown; content?: unknown };
    if (typeof row.role !== 'string' || typeof row.content !== 'string') return [];
    return [{ role: row.role, content: row.content }];
  });
};

describe('SCENARIOS.md 4 — a BYOK turn receives the shared teaching and the same offer', () => {
  it('play BYOK turn: one probed POST, system then user, applied endTurn', async () => {
    const { state, me } = showcase();
    const config = readyConfig({ proxyUrl: PROXY, baseUrl: 'https://api.openai.com/v1' });
    const teaching = readTeachingFile();
    answerCompletion(rig, JSON.stringify({ moves: [], endTurn: true, why: 'done', plan: '' }));

    const turn = await playLlmBotTurn(geometry, rules, state, me, config, rig.fetchImpl);

    const calls = rig.chat.probe.on('post').calls;
    expect(calls).toHaveLength(1);
    const posted = calls[0];
    if (posted === undefined) throw new Error('setup: no completion call');
    const init = posted.args[1];
    expect(init.method).toBe('POST');
    expect(posted.args[0]).toBe(PROXY);
    expect(headerOf(init.headers, BYOK_UPSTREAM_HEADER)).toBe(chatCompletionsUrl(config.baseUrl));
    const seen = completionsOf(rig);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ method: 'POST', path: '/v1/chat/completions', url: PROXY });
    if (typeof init.body !== 'string') throw new Error('setup: completion body is not text');
    const messages = messagesOf(init.body);
    expect(messages.map((message) => message.role)).toEqual(['system', 'user']);
    const system = messages[0]?.content ?? '';
    const user = messages[1]?.content ?? '';
    const roleAt = system.indexOf(`You are seat ${String(me)} in Conquarrow`);
    const teachingAt = system.indexOf(teaching);
    const noteAt = system.indexOf(AGENT_TEACHING_NOTE);
    const mapAt = system.indexOf('BOARD_MAP:');
    expect(roleAt).toBe(0);
    expect(teachingAt).toBeGreaterThan(roleAt);
    expect(noteAt).toBeGreaterThan(teachingAt + teaching.length - 1);
    expect(mapAt).toBeGreaterThan(noteAt);
    expect(system).toContain(MAP_LEGEND.join('\n'));
    expect(teaching).not.toContain(AGENT_TEACHING_NOTE);
    const rendered = formatLegalMoves(
      movesForLlm(rules.legalMoves(state)),
      geometry,
      rules,
      state,
      me,
      syncTargetLocks(geometry, rules, state, me),
    );
    expect(user).toContain(rendered);
    expect(user).toContain(COMBAT_PREVIEW_LEGEND);
    expect(user).toContain(EXIT_OWNER_LEGEND);
    expect(user).toContain('combat=2v3 a-2 d-3 land=no');
    expect(user).toContain('combat=1v1 a-0 d-1 land=yes');
    expect(user).toContain('exit_owner=me');
    expect(user).toContain('exit_owner=none');
    expect(user).toContain('exit_owner=D');
    expect(user).toContain('onto_home');
    expect(user).toMatch(/\btags=\S*\bcombat\b/);
    expect(turn.moves).toEqual([endTurn()]);
    expect(turn.moves.at(-1)).toEqual(endTurn());
    expect(turn.llmHits).toBe(1);
    expect(turn.llmFallbacks).toBe(0);
    expect(turn.state.activePlayer).not.toBe(me);
  });
});

describe('SCENARIOS.md 4 — builders still print the same offer', () => {
  it('buildSystemPrompt then buildUserPrompt: teaching file, shared note, map legend, same LEGAL_MOVES', () => {
    const { state, me } = showcase();
    const teaching = readTeachingFile();
    const system = buildSystemPrompt(me, true);
    const teachingAt = system.indexOf(teaching);
    const noteAt = system.indexOf(AGENT_TEACHING_NOTE);
    const mapAt = system.indexOf('BOARD_MAP:');
    expect(system.startsWith(`You are seat ${String(me)} in Conquarrow`)).toBe(true);
    expect(teachingAt, 'verbatim docs/byok-teaching.md').toBeGreaterThan(0);
    expect(noteAt, 'AGENT_TEACHING_NOTE after the teaching file').toBeGreaterThan(teachingAt + teaching.length - 1);
    expect(mapAt, 'BOARD_MAP after AGENT_TEACHING_NOTE').toBeGreaterThan(noteAt);
    expect(system.indexOf(AGENT_TEACHING_NOTE)).toBe(system.lastIndexOf(AGENT_TEACHING_NOTE));
    expect(teaching).not.toContain(AGENT_TEACHING_NOTE);
    const user = buildUserPrompt(geometry, state, me, rules.legalMoves(state), true, rules);
    const mcp = offerText(state, me);
    const steps = (text: string): readonly string[] => text.split('\n').filter((line) => /^\[\d+\] step /.test(line));
    expect(steps(user)).toEqual(steps(mcp));
    for (const text of [user, mcp]) {
      expect(text).toContain('exit_owner=me');
      expect(text).toContain('exit_owner=none');
      expect(text).toContain('exit_owner=D');
      expect(text).toContain('onto_home');
      expect(text).toContain('combat=2v3 a-2 d-3 land=no');
      expect(text).toContain('combat=1v1 a-0 d-1 land=yes');
      expect(text).toContain(EXIT_OWNER_LEGEND);
      expect(text).toContain(COMBAT_PREVIEW_LEGEND);
    }
    expect(system).toContain('lone head cannot attack');
    expect(system).toContain('SPEC.md wins');
  });
});
