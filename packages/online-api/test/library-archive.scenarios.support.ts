/**
 * Probed object store for the P112 sequence diagrams. The API is the component.
 * `ObjectStore` is the leaf. The clock is a function, not a probe — the kit
 * rejects sync methods. One rig per test.
 *
 * @see docs/spec/library-archive/SCENARIOS.md
 */

import { createRig, type Rig } from '@hochgi/test-kit';
import { createProbedMock, type ProbedMock } from '@hochgi/test-kit-mock';
import type { OnlinePort, WsPayload } from '@conquarrow/contracts';
import { createOnlineApi } from '../src/create-online-api';
import type { ObjectPutOptions, ObjectStore } from '../src/api-types';
import { PreconditionFailed } from '../src/api-types';
import type { ArchivePolicy } from '../src/library-archive';
import { fakeGoogle, sequentialBytes } from './support';
import { NOW } from './library-archive.support';

/** Promise-shaped store so createProbedMock can probe ObjectStore. */
export interface AsyncObjectStore {
  get(key: string): Promise<string | undefined>;
  put(key: string, body: string, options?: ObjectPutOptions): Promise<void>;
  delete(key: string): Promise<void>;
  listPrefix(prefix: string): Promise<readonly string[]>;
}

/** Promise-shaped wake, so a listing that posts is recorded. */
export interface ConnectionNotifier {
  post(connectionId: string, payload: WsPayload): Promise<200 | 410>;
}

export interface StoreMessage {
  readonly method: string;
  readonly path: string;
}

export interface ArchiveRig {
  readonly api: OnlinePort;
  readonly data: Map<string, string>;
  readonly store: ProbedMock<AsyncObjectStore>;
  readonly notifier: ProbedMock<ConnectionNotifier>;
  readonly close: () => Promise<void>;
}

const compareKeys = (left: string, right: string): number => {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
};

const forwardStore = (data: Map<string, string>): AsyncObjectStore => ({
  get: (key) => Promise.resolve(data.get(key)),
  put: (key, body, options) => {
    const current = data.get(key);
    if (options?.ifNoneMatch === '*' && current !== undefined) {
      return Promise.reject(new PreconditionFailed());
    }
    if (options?.ifMatch !== undefined && current !== options.ifMatch) {
      return Promise.reject(new PreconditionFailed());
    }
    data.set(key, body);
    return Promise.resolve();
  },
  delete: (key) => {
    data.delete(key);
    return Promise.resolve();
  },
  listPrefix: (prefix) =>
    Promise.resolve([...data.keys()].filter((key) => key.startsWith(prefix)).sort(compareKeys)),
});

export const createArchiveRig = (options?: {
  readonly clock?: () => number;
  readonly archive?: ArchivePolicy;
}): ArchiveRig => {
  const rig: Rig = createRig();
  const data = new Map<string, string>();
  const backing = forwardStore(data);
  const store = rig.attach(
    createProbedMock<AsyncObjectStore>({
      harness: rig,
      methods: ['get', 'put', 'delete', 'listPrefix'],
    }),
  );
  store.probe.on('get').always().answerWith((call) => backing.get(call.args[0]));
  store.probe.on('put').always().answerWith((call) => backing.put(call.args[0], call.args[1], call.args[2]));
  store.probe.on('delete').always().answerWith((call) => backing.delete(call.args[0]));
  store.probe.on('listPrefix').always().answerWith((call) => backing.listPrefix(call.args[0]));

  const notifier = rig.attach(
    createProbedMock<ConnectionNotifier>({ harness: rig, methods: ['post'] }),
  );
  notifier.probe.on('post').always().answer(200);

  const objectStore: ObjectStore = {
    get: (key) => store.adapter.get(key),
    put: (key, body, putOptions) => store.adapter.put(key, body, putOptions),
    delete: (key) => store.adapter.delete(key),
    listPrefix: (prefix) => store.adapter.listPrefix(prefix),
  };
  const api = createOnlineApi({
    google: fakeGoogle(),
    s3: objectStore,
    clock: options?.clock ?? ((): number => NOW),
    randomBytes: sequentialBytes(),
    postToConnection: (connectionId, payload) => notifier.adapter.post(connectionId, payload),
    ...(options?.archive === undefined ? {} : { archive: options.archive }),
  });
  return { api, data, store, notifier, close: () => rig.close() };
};

/** Every store call, in order. `path` is the key or prefix. */
export const storeMessages = (rig: ArchiveRig): readonly StoreMessage[] =>
  rig.store.probe.calls.map((call) => ({
    method: call.method,
    path: String(call.args[0]),
  }));
