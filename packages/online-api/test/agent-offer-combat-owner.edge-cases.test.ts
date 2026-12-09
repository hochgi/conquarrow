/**
 * E15 — MCP tools/list carries the shared note on observe and move.
 *
 * @see docs/spec/agent-offer-combat-owner/agent-offer-combat-owner.edge-cases.feature
 */

import { describe, expect, it } from 'vitest';
import { jsonOf, withRig } from './remote-agent-mcp.support';
import {
  AGENT_TEACHING_NOTE,
  expectTeaching,
  listTools,
  observe,
  requireOffer,
  seedShowcase,
} from './agent-offer-combat-owner.support';

describe('shared teaching does not drift', () => {
  it('E15 MCP receives the short note on observe and move tool descriptions', async () => {
    await withRig(async (rig) => {
      const listed = await listTools(rig);
      const tools = (
        jsonOf(listed) as { result?: { tools?: { name: string; description: string }[] } }
      ).result?.tools ?? [];
      const observeHelp = tools.find((tool) => tool.name === 'observe')?.description ?? '';
      const moveHelp = tools.find((tool) => tool.name === 'move')?.description ?? '';
      const join = tools.find((tool) => tool.name === 'join')?.description ?? '';
      const exported = tools.find((tool) => tool.name === 'export')?.description ?? '';
      expect(observeHelp).toContain(AGENT_TEACHING_NOTE);
      expect(moveHelp).toContain(AGENT_TEACHING_NOTE);
      expectTeaching(observeHelp);
      expectTeaching(moveHelp);
      expect(join).not.toContain(AGENT_TEACHING_NOTE);
      expect(exported).not.toContain(AGENT_TEACHING_NOTE);
      expect(join).not.toMatch(/lone head cannot attack/);
      expect(exported).not.toMatch(/exit_owner=/);
      seedShowcase(rig);
      rig.storeMock.probe.clearCalls();
      const offer = requireOffer(await observe(rig));
      expect(offer).not.toContain(AGENT_TEACHING_NOTE);
      expect(offer).not.toMatch(/lone head cannot attack/);
    });
  });
});
