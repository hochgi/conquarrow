/**
 * E14 — BYOK buildSystemPrompt keeps the teaching file and adds the shared note.
 *
 * @see docs/spec/agent-offer-combat-owner/agent-offer-combat-owner.edge-cases.feature
 */

import { describe, expect, it } from 'vitest';
import { mintPlayerId } from '@conquarrow/contracts';
import { AGENT_TEACHING_NOTE } from '@conquarrow/byok-offer';
import { buildSystemPrompt } from '../src/byokBot';
import { readTeachingFile } from './byok-teaching-prompt.support';

describe('shared teaching does not drift', () => {
  it('E14 BYOK receives the short note in addition to the full teaching', () => {
    const teaching = readTeachingFile();
    const me = mintPlayerId('A');
    for (const reasoning of [false, true]) {
      const prompt = buildSystemPrompt(me, reasoning);
      const teachingAt = prompt.indexOf(teaching);
      const noteAt = prompt.indexOf(AGENT_TEACHING_NOTE);
      const mapAt = prompt.indexOf('BOARD_MAP:');
      expect(teachingAt, 'verbatim docs/byok-teaching.md').toBeGreaterThanOrEqual(0);
      expect(noteAt, 'AGENT_TEACHING_NOTE after the teaching file').toBeGreaterThan(teachingAt + teaching.length - 1);
      expect(mapAt, 'BOARD_MAP after AGENT_TEACHING_NOTE').toBeGreaterThan(noteAt);
      expect(prompt.split(AGENT_TEACHING_NOTE).length - 1).toBe(1);
    }
    expect(AGENT_TEACHING_NOTE).toMatch(/SPEC\.md wins/);
    expect(AGENT_TEACHING_NOTE).toContain('combat=1v1 a-0 d-1 land=yes');
    expect(AGENT_TEACHING_NOTE).toContain('combat=1v3 a-1 d-1 land=no');
    expect(AGENT_TEACHING_NOTE).not.toMatch(/lone head (?:can|may) attack/);
    const tagLine = teaching.split('\n').find((row) => row.includes('Tags on the offer name outcomes'));
    expect(tagLine, 'tag list').toBeDefined();
    expect(tagLine ?? '').toContain('onto_home');
    expect(tagLine ?? '').toContain('leave_home');
    expect(tagLine ?? '').toContain('combat');
    expect(tagLine ?? '').toContain('combat=');
    expect(tagLine ?? '').toContain('combat=AvD');
    expect(tagLine ?? '').toContain('exit_owner');
    expect(teaching).not.toContain(AGENT_TEACHING_NOTE);
  });
});
