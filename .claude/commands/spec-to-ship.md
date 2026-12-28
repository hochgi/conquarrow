---
description: Pointer. The live spec-to-ship pipeline is the OpenCode command. Claude agent frontmatter picks the model.
argument-hint: <path-to-work-packet>
---

# /spec-to-ship

The live pipeline is the OpenCode command
[`.opencode/command/spec-to-ship.md`](../../.opencode/command/spec-to-ship.md).
Follow that file. This is not a second pipeline.

When you launch a subagent, launch it by name and do not pass `model`.
`.claude/agents/` picks it: opus for spec-author and reviewer, sonnet for
test-author and coder, haiku for verifier. Each agent follows the matching
OpenCode agent file. Do not copy an OpenCode model id into this session.
There is no babysit step, and no handoff that waits for a pasted report.
