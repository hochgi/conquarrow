/**
 * docs/spec/agent-offer-combat-owner/SCENARIOS.md diagrams 1–3.
 * One probed test per path. No alt, opt, or par. The leaf is ObjectStore.
 *
 * @see docs/spec/agent-offer-combat-owner/SCENARIOS.md
 */

import { describe, expect, it } from 'vitest';
import { offerText } from '@conquarrow/byok-offer';
import { gameLogKey, gameStateKey } from '../src/s3-keys';
import { jsonOf, toolJson, withRig } from './remote-agent-mcp.support';
import {
  AGENT_TEACHING_NOTE,
  COMBAT_PREVIEW_LEGEND_TEXT,
  EXIT_OWNER_LEGEND_TEXT,
  expectJsonThenOffer,
  expectOfferFacts,
  expectReadInviteStateLog,
  expectTeaching,
  groupOf,
  listTools,
  move,
  observe,
  rules,
  seedShowcase,
  showcase,
  stepLines,
  storeTrace,
} from './agent-offer-combat-owner.support';

describe('SCENARIOS.md 1 — MCP observe returns destination-owner and combat-preview facts', () => {
  it('tools/call observe reads invite, state, and log, then returns JSON then the offer', async () => {
    await withRig(async (rig) => {
      const board = showcase();
      const seats = seedShowcase(rig, board.state);
      rig.storeMock.probe.clearCalls();
      const result = await observe(rig);
      expectReadInviteStateLog(rig, seats);
      expect(storeTrace(rig).some((line) => line.startsWith('put '))).toBe(false);
      const offer = expectJsonThenOffer(result);
      expectOfferFacts(offer);
      expect(offer).toContain('combat=2v3 a-2 d-3 land=no');
    });
  });
});

describe('SCENARIOS.md 2 — MCP move returns the next offer with the same facts', () => {
  it('tools/call move reads state N, writes state N+1 and the log, and the next offer uses the same builder', async () => {
    await withRig(async (rig) => {
      const board = showcase();
      const seats = seedShowcase(rig, board.state);
      const index = rules.legalMoves(board.state).findIndex(
        (candidate) => candidate.kind === 'step' && candidate.exit === board.enemyLand && candidate.count === 1,
      );
      if (index < 0) throw new Error('setup: no count-1 step onto enemy land');
      const step = rules.legalMoves(board.state)[index];
      if (step === undefined || step.kind !== 'step') throw new Error('setup: index is not a step');
      rig.storeMock.probe.clearCalls();
      const result = await move(rig, { moves: [index], endTurn: false, why: 'preview', plan: 'read the fight' });
      expectReadInviteStateLog(rig, seats);
      const stateKey = gameStateKey(groupOf(seats), '000001');
      const logKey = gameLogKey(groupOf(seats), '000001');
      const trace = storeTrace(rig);
      expect(trace.indexOf(`put ${stateKey}`)).toBeGreaterThan(trace.indexOf(`get ${stateKey}`));
      expect(trace.indexOf(`put ${logKey}`)).toBeGreaterThan(trace.indexOf(`put ${stateKey}`));
      expect(jsonOf(result)).toBeDefined();
      const payload = (jsonOf(result) as { result?: { isError?: boolean } }).result;
      expect(payload?.isError).not.toBe(true);
      const offer = expectJsonThenOffer(result);
      expect(toolJson(result)).toMatchObject({ applied: true, version: 2, stop: false });
      const after = rules.apply(board.state, step);
      const local = offerText(after, after.activePlayer);
      expect(stepLines(offer)).toEqual(stepLines(local));
      expect(offer).toContain(EXIT_OWNER_LEGEND_TEXT);
      expect(offer).toContain(COMBAT_PREVIEW_LEGEND_TEXT);
      expect(offer).toMatch(/exit_owner=(me|none|D)/);
      expect(offer).toMatch(/combat=\d+v\d+ a-\d+ d-\d+ land=(yes|no)/);
      expect(local).toContain(EXIT_OWNER_LEGEND_TEXT);
      const combatRows = stepLines(offer).filter((line) => /\btags=\S*\bcombat\b/.test(line));
      expect(combatRows.length).toBeGreaterThan(0);
      for (const line of combatRows) {
        expect(line).toMatch(/combat=\d+v\d+ a-\d+ d-\d+ land=(yes|no)/);
        expect(line).toMatch(/exit_owner=/);
      }
    });
  });
});

describe('SCENARIOS.md 3 — MCP tools/list shares teaching with BYOK', () => {
  it('tools/list puts AGENT_TEACHING_NOTE on observe and move, and on no other tool', async () => {
    await withRig(async (rig) => {
      rig.storeMock.probe.clearCalls();
      const result = await listTools(rig);
      expect(rig.storeMock.probe.on('get').calls).toEqual([]);
      expect(rig.storeMock.probe.on('put').calls).toEqual([]);
      const body = jsonOf(result) as {
        result?: { tools?: { name: string; description: string }[] };
      };
      const tools = body.result?.tools ?? [];
      expect(tools.map((tool) => tool.name)).toEqual(['join', 'observe', 'move', 'export']);
      const observeTool = tools.find((tool) => tool.name === 'observe');
      const moveTool = tools.find((tool) => tool.name === 'move');
      const join = tools.find((tool) => tool.name === 'join');
      const exported = tools.find((tool) => tool.name === 'export');
      expect(observeTool?.description).toContain(AGENT_TEACHING_NOTE);
      expect(moveTool?.description).toContain(AGENT_TEACHING_NOTE);
      expectTeaching(observeTool?.description ?? '');
      expectTeaching(moveTool?.description ?? '');
      expect(join?.description ?? '').not.toContain(AGENT_TEACHING_NOTE);
      expect(exported?.description ?? '').not.toContain(AGENT_TEACHING_NOTE);
      expect(join?.description ?? '').not.toContain('lone head cannot attack');
      expect(exported?.description ?? '').not.toContain('exit_owner=');
    });
  });
});
