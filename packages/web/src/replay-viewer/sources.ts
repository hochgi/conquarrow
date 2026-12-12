/**
 * P119 D5, D11 — where a log comes from. Each source is one `ReplaySource`
 * over an injected port; a new source is one more function here.
 *
 * Online: `fetchExport(group, game)`; a finished export (winner set) is kept in
 * memory for the tab, an unfinished one never is. File: refused over the byte
 * limit before it is read. Last match: the `conquarrow:last-match` text, read,
 * never written. Live: the match just ended on screen, no parse.
 *
 * @see docs/spec/replay-viewer/replay-viewer.md
 */

import type { GameNumber, GroupHash } from '@conquarrow/contracts';
import type { MatchLog } from '../matchLog';
import type { GameExportFetch } from '../online-pages';
import type { ViewerConfig } from './config';
import { parseReplaySource, recordFromMatchLog, type ReplayRecord, type SourceError } from './source';

export type ExportFetch = GameExportFetch;

export type ExportFailure = Extract<GameExportFetch, { readonly ok: false }>['reason'];

export type LoadError =
  | SourceError
  | { readonly code: ExportFailure }
  | { readonly code: 'read-failed' }
  | { readonly code: 'no-last-match' };

export type LoadResult =
  | { readonly ok: true; readonly record: ReplayRecord }
  | { readonly ok: false; readonly error: LoadError };

export type SourceKind = 'online' | 'file' | 'last-match' | 'live';

export interface ReplaySource {
  readonly kind: SourceKind;
  load(): Promise<LoadResult>;
}

/** Finished exports by `group/game`, for the life of the tab. Memory only. */
export interface ExportCache {
  get(key: string): string | undefined;
  set(key: string, text: string): void;
}

export const createExportCache = (): ExportCache => {
  const held = new Map<string, string>();
  return {
    get: (key) => held.get(key),
    set: (key, text) => {
      held.set(key, text);
    },
  };
};

export interface OnlinePorts {
  readonly fetchExport: (groupHash: GroupHash, gameNumber: GameNumber) => Promise<ExportFetch>;
  readonly cache: ExportCache;
}

export const onlineSource = (
  ports: OnlinePorts,
  config: ViewerConfig,
  groupHash: GroupHash,
  gameNumber: GameNumber,
): ReplaySource => ({
  kind: 'online',
  load: async () => {
    const key = `${groupHash}/${gameNumber}`;
    const held = ports.cache.get(key);
    if (held !== undefined) return parseReplaySource(held, config);
    const fetched = await ports.fetchExport(groupHash, gameNumber);
    if (!fetched.ok) return { ok: false, error: { code: fetched.reason } };
    const parsed = parseReplaySource(fetched.text, config);
    if (parsed.ok && typeof parsed.record.declared.winner === 'string') ports.cache.set(key, fetched.text);
    return parsed;
  },
});

/** The two things a browser `File` has that the viewer reads. */
export interface PickedFile {
  readonly size: number;
  text(): Promise<string>;
}

/** The first file of an `<input type="file">`'s list, if one was chosen. */
export const firstFile = (files: { readonly length: number; item(index: number): PickedFile | null } | null): PickedFile | undefined =>
  files === null || files.length === 0 ? undefined : (files.item(0) ?? undefined);

export const fileSource = (file: PickedFile, config: ViewerConfig): ReplaySource => ({
  kind: 'file',
  load: async () => {
    const limit = config.limits.maxBytes;
    if (file.size > limit) return { ok: false, error: { code: 'too-large', limit } };
    let text: string;
    try {
      text = await file.text();
    } catch {
      return { ok: false, error: { code: 'read-failed' } };
    }
    return parseReplaySource(text, config);
  },
});

/** Reads the last-match slot's text; `undefined` when empty. Never writes. */
export interface LastMatchPort {
  read(): string | undefined;
}

/** E47: whether the slot holds a match; a storage that throws counts as empty. */
export const lastMatchSaved = (port: LastMatchPort): boolean => {
  try {
    return port.read() !== undefined;
  } catch {
    return false;
  }
};

export const lastMatchSource = (port: LastMatchPort, config: ViewerConfig): ReplaySource => ({
  kind: 'last-match',
  load: () => {
    let text: string | undefined;
    try {
      text = port.read();
    } catch {
      return Promise.resolve({ ok: false, error: { code: 'read-failed' } });
    }
    if (text === undefined) return Promise.resolve({ ok: false, error: { code: 'no-last-match' } });
    return Promise.resolve(parseReplaySource(text, config));
  },
});

export const liveSource = (log: MatchLog, config: ViewerConfig): ReplaySource => ({
  kind: 'live',
  load: () => Promise.resolve(recordFromMatchLog(log, config)),
});
