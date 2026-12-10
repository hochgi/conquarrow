/**
 * P119 D5 — the route switch. A replay route shows the viewer; every other
 * route is the App, unchanged. Both read the one shared online host.
 */

import { useSyncExternalStore, type ReactElement } from 'react';
import { App } from './App';
import { isReplayRoute, parsePagesHash } from './online-hash';
import { usePagesHost } from './online-runtime';
import { browserServices } from './replay-viewer/browser';
import type { ReplayRoute } from './replay-viewer/session';
import { ViewerHost } from './replay-viewer/ViewerHost';
import { ViewerLoading } from './replay-viewer/ViewerStatus';
import { COPY } from './replay-viewer/view-model';

const subscribeHash = (listener: () => void): (() => void) => {
  window.addEventListener('hashchange', listener);
  return () => {
    window.removeEventListener('hashchange', listener);
  };
};

const readHash = (): string => window.location.hash;

const ReplayRouteHost = ({ route }: { readonly route: ReplayRoute }): ReactElement => {
  const { host } = usePagesHost();
  if (host === undefined) return <ViewerLoading text={COPY.opening} />;
  return <ViewerHost route={route} services={browserServices(host)} signedIn={host.signedIn()} />;
};

export const Shell = (): ReactElement => {
  const route = parsePagesHash(useSyncExternalStore(subscribeHash, readHash));
  return isReplayRoute(route) ? <ReplayRouteHost route={route} /> : <App />;
};
