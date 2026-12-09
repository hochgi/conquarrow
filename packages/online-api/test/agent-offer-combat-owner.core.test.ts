/**
 * C12 — MCP observe, MCP move, and BYOK buildUserPrompt print the same facts.
 *
 * @see docs/spec/agent-offer-combat-owner/agent-offer-combat-owner.core.feature
 */

import { describe, expect, it } from 'vitest';
import { buildSystemPrompt, buildUserPrompt } from '../../web/src/byokBot';
import { clearByokPlans } from '@conquarrow/byok-offer';
import { geometry, jsonOf, withRig } from './remote-agent-mcp.support';
import {
  AGENT_TEACHING_NOTE,
  COMBAT_PREVIEW_LEGEND_TEXT,
  EXIT_OWNER_LEGEND_TEXT,
  expectJsonThenOffer,
  expectTeaching,
  listTools,
  move,
  observe,
  rules,
  seedShowcase,
  showcase,
} from './agent-offer-combat-owner.support';

const clauses = (text: string): readonly string[] =>
  [...text.matchAll(/combat=\d+v\d+ a-\d+ d-\d+ land=(?:yes|no)/g)].map((match) => match[0]).sort();

const owners = (text: string): readonly string[] =>
  [...text.matchAll(/exit_owner=(?:me|none|[A-H])/g)].map((match) => match[0]).sort();

describe('one shared teaching note reaches MCP and BYOK, with legend', () => {
  it('C12 MCP and BYOK print the same facts and teaching', async () => {
    clearByokPlans();
    await withRig(async (rig) => {
      const board = showcase();
      seedShowcase(rig, board.state);
      const observed = expectJsonThenOffer(await observe(rig));
      rig.storeMock.probe.clearCalls();
      const moved = expectJsonThenOffer(await move(rig, { moves: [], endTurn: false }));
      const user = buildUserPrompt(geometry, board.state, board.me, rules.legalMoves(board.state), false, rules);
      const listed = await listTools(rig);
      const tools = (
        jsonOf(listed) as {
          result?: { tools?: { name: string; description: string }[] };
        }
      ).result?.tools;
      const observeHelp = tools?.find((tool) => tool.name === 'observe')?.description ?? '';
      const moveHelp = tools?.find((tool) => tool.name === 'move')?.description ?? '';
      const system = buildSystemPrompt(board.me, false);
      for (const text of [observed, moved, user]) {
        expect(text).toContain('combat=2v3 a-2 d-3 land=no');
        expect(text).toContain('exit_owner=me');
        expect(text).toContain('exit_owner=none');
        expect(text).toContain('exit_owner=D');
        expect(text).toContain(EXIT_OWNER_LEGEND_TEXT);
        expect(text).toContain(COMBAT_PREVIEW_LEGEND_TEXT);
      }
      expect(clauses(observed)).toEqual(clauses(moved));
      expect(clauses(observed)).toEqual(clauses(user));
      expect(owners(observed)).toEqual(owners(moved));
      expect(owners(observed)).toEqual(owners(user));
      expectTeaching(AGENT_TEACHING_NOTE);
      expect(system).toContain(AGENT_TEACHING_NOTE);
      expect(observeHelp).toContain(AGENT_TEACHING_NOTE);
      expect(moveHelp).toContain(AGENT_TEACHING_NOTE);
      expect(system).toContain(AGENT_TEACHING_NOTE);
      expect(observeHelp.slice(observeHelp.indexOf(AGENT_TEACHING_NOTE), observeHelp.indexOf(AGENT_TEACHING_NOTE) + AGENT_TEACHING_NOTE.length)).toBe(
        AGENT_TEACHING_NOTE,
      );
    });
  });
});
