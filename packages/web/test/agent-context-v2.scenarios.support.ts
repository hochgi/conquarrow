/**
 * Probed chat completion for SCENARIOS.md 6b. The component is
 * `playLlmBotTurn`. `fetchImpl` is the leaf, wrapped so the kit can probe it.
 * One rig per test.
 *
 * @see docs/spec/agent-context-v2/SCENARIOS.md
 */

import { createRig, type Rig } from '@hochgi/test-kit';
import { createProbedMock, type ProbedMock } from '@hochgi/test-kit-mock';
import { BYOK_UPSTREAM_HEADER } from '../src/byokConfig';
import type { FetchLike } from '../src/byokBot';

/** The injected fetch, as a Promise method the kit can probe. */
export interface ChatCompletionApi {
  post(input: string, init: RequestInit): Promise<Response>;
}

export interface ByokScenarioRig {
  readonly chat: ProbedMock<ChatCompletionApi>;
  readonly fetchImpl: FetchLike;
  readonly close: () => Promise<void>;
}

export interface CompletionMessage {
  readonly method: string;
  readonly path: string;
  readonly url: string;
  readonly user: string;
}

export const createByokScenarioRig = (): ByokScenarioRig => {
  const rig: Rig = createRig();
  const chat = rig.attach(
    createProbedMock<ChatCompletionApi>({ harness: rig, methods: ['post'] }),
  );
  return {
    chat,
    fetchImpl: (input, init) => chat.adapter.post(input, init ?? {}),
    close: () => rig.close(),
  };
};

const jsonResponse = (content: string): Response =>
  new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

/** One model reply. Register before the When, in call order. */
export const answerCompletion = (rig: ByokScenarioRig, content: string): void => {
  rig.chat.probe.on('post').once().answer(jsonResponse(content));
};

const asRecord = (value: unknown): Record<string, unknown> | undefined => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
};

const userOf = (init: RequestInit): string => {
  if (typeof init.body !== 'string') return '';
  let parsed: unknown;
  try {
    parsed = JSON.parse(init.body) as unknown;
  } catch {
    return '';
  }
  const messages = asRecord(parsed)?.['messages'];
  if (!Array.isArray(messages)) return '';
  for (const item of messages) {
    const row = asRecord(item);
    if (row?.['role'] === 'user' && typeof row['content'] === 'string') return row['content'];
  }
  return '';
};

/** The model path: the upstream header when the dev proxy is in front, else the URL. */
const pathOf = (url: string, init: RequestInit): string => {
  const upstream = asRecord(init.headers)?.[BYOK_UPSTREAM_HEADER];
  const target = typeof upstream === 'string' && upstream.length > 0 ? upstream : url;
  return new URL(target, 'https://model.invalid').pathname;
};

export const completionsOf = (rig: ByokScenarioRig): CompletionMessage[] =>
  rig.chat.probe.on('post').calls.map((call) => {
    const url = call.args[0];
    const init = call.args[1];
    return {
      method: init.method ?? '',
      path: pathOf(url, init),
      url,
      user: userOf(init),
    };
  });
