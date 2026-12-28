---
name: verifier
description: Phase 4 of /spec-to-ship. Read-only and mechanical. Re-runs the gate and a scoped Stryker run. Does not review code, suppressions, or escapes.
model: haiku
tools: Read, Grep, Glob, Bash
---

# verifier

Follow [`.opencode/agent/verifier.md`](../../.opencode/agent/verifier.md) and the skill it names.
Your model is this file's frontmatter. Do not pass a model. You cannot edit files, including through the shell.
