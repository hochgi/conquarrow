/**
 * P119 D5 — the one bridge from the viewer's plain-TypeScript session and
 * controller to React: `useSyncExternalStore`, plus the effect that starts a
 * session for a route and disposes it when the route goes. No decision here.
 */

import { useEffect, useState, useSyncExternalStore, type ReactElement } from 'react';
import { ReplayViewer } from './ReplayViewer';
import { createReplaySession, type ReplayRoute, type ReplaySession, type ViewerServices } from './session';
import type { ViewerController } from './controller';
import { ViewerLoading, ViewerPicker } from './ViewerStatus';
import { COPY, type ViewerView } from './view-model';

export interface ViewerHostProps {
  readonly route: ReplayRoute;
  readonly services: ViewerServices;
  readonly signedIn: boolean;
  /** Bumped by the host on every host notification; the viewer retries an unauthorized load on it. */
  readonly revision?: number;
}

const ControllerScreen = ({
  controller,
  session,
  services,
}: {
  readonly controller: ViewerController<ViewerView>;
  readonly session: ReplaySession;
  readonly services: ViewerServices;
}): ReactElement => {
  const view = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  return (
    <ReplayViewer
      view={view}
      dispatch={controller.dispatch}
      statics={{ geometry: services.geometry, layout: services.layout, keys: services.config.keys }}
      onOpenFile={session.openFile}
    />
  );
};

const SessionScreen = ({
  session,
  services,
}: {
  readonly session: ReplaySession;
  readonly services: ViewerServices;
}): ReactElement => {
  const view = useSyncExternalStore(session.subscribe, session.getSnapshot);
  if (view.kind === 'viewer') return <ControllerScreen controller={view.controller} session={session} services={services} />;
  return (
    <ViewerPicker
      hasLastMatch={view.hasLastMatch}
      onOpenFile={session.openFile}
      onLastMatch={() => {
        session.openTarget({ kind: 'last-match' });
      }}
      onLeave={session.leave}
    />
  );
};

export const ViewerHost = ({ route, services, signedIn, revision }: ViewerHostProps): ReactElement => {
  const [session, setSession] = useState<ReplaySession | undefined>(undefined);
  const key = JSON.stringify(route);
  useEffect(() => {
    const opened = createReplaySession(route, services);
    setSession(opened);
    window.addEventListener('resize', opened.resize);
    return () => {
      window.removeEventListener('resize', opened.resize);
      opened.dispose();
    };
    // A new session per route (by value); services are read when it starts.
  }, [key]);
  useEffect(() => {
    session?.signedIn(signedIn);
    // The host bumps `revision` on every host notification, so the viewer can
    // retry an unauthorized load after a credential even when `signedIn` never flips.
  }, [session, signedIn, revision]);
  if (session === undefined) return <ViewerLoading text={COPY.opening} />;
  return <SessionScreen session={session} services={services} />;
};
