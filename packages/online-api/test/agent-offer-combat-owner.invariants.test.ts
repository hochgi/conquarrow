/**
 * EARS invariant 14 — one shared teaching note, identical on BYOK and MCP.
 *
 * @see docs/spec/agent-offer-combat-owner/agent-offer-combat-owner.md
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { mintPlayerId } from '@conquarrow/contracts';
import { buildSystemPrompt } from '../../web/src/byokBot';
import { jsonOf, withRig } from './remote-agent-mcp.support';
import {
  AGENT_TEACHING_NOTE,
  expectTeaching,
  listTools,
} from './agent-offer-combat-owner.support';

const teachingFile = (): string =>
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../../docs/byok-teaching.md'), 'utf8');

describe('agent-offer shared teaching invariant', () => {
  it('14. AGENT_TEACHING_NOTE shall be the one shared teaching source; BYOK and MCP shall include identical content.', async () => {
    expectTeaching(AGENT_TEACHING_NOTE);
    const file = teachingFile();
    expect(file).not.toContain(AGENT_TEACHING_NOTE);
    const seat = mintPlayerId('A');
    for (const reasoning of [false, true]) {
      const system = buildSystemPrompt(seat, reasoning);
      expect(system).toContain(AGENT_TEACHING_NOTE);
      expect(system.indexOf(AGENT_TEACHING_NOTE)).toBe(system.lastIndexOf(AGENT_TEACHING_NOTE));
    }
    await withRig(async (rig) => {
      const tools = (
        jsonOf(await listTools(rig)) as { result?: { tools?: { name: string; description: string }[] } }
      ).result?.tools ?? [];
      const observeHelp = tools.find((tool) => tool.name === 'observe')?.description ?? '';
      const moveHelp = tools.find((tool) => tool.name === 'move')?.description ?? '';
      expect(observeHelp).toContain(AGENT_TEACHING_NOTE);
      expect(moveHelp).toContain(AGENT_TEACHING_NOTE);
      expect(buildSystemPrompt(seat, true)).toContain(AGENT_TEACHING_NOTE);
      expectTeaching(observeHelp);
      expectTeaching(moveHelp);
    });
  });
});
