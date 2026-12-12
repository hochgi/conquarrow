# replay-viewer — sequence diagrams

Participants are the doors and the leaf seams a test probes, not internal
functions. **Viewer** is the stateless shell (`Shell`, `ViewerHost`, the
components). **Controller** is `createViewerController`. **Source** is
`parseReplaySource` / `recordFromMatchLog`. **Host** is `OnlineHostPort`
(`online-host.ts`), **Pages** is `createOnlinePages`, **Session** the host's
token store, **GIS** `OnlinePagesGis`, **API** the injected HTTP door
(`PagesApi.send`). **Timers** is the controller's injected `schedule` /
`cancel` / `now`. **Hash** is the injected `HashPort`. **Files** is the injected
`readFile`, **Last** the injected last-match store. [Overview](./replay-viewer.md).

The protocol here is the **existing** export route, called by a new client
path. Each diagram below, including every `alt`, `opt` and `par`, is a
component test:

- Diagrams 1 and 6, and the retry legs of S1.5, S1.6 and S1.9, run the real
  host with the HTTP door probed, as
  `packages/web/test/session-expired.scenarios.test.ts` does. The request and
  quiet-route paths are in
  `packages/web/test/replay-viewer.online.scenarios.test.ts`; the mounted
  viewer's sign-in retry and Retry are in
  `packages/web/test/replay-viewer.online-retry.scenarios.test.ts`, whose last
  test mounts the real `Shell` so the host change counter reaching the viewer
  is pinned. GIS
  `prompt` is synchronous, so the tests count that fake and do not probe it.
  The session store is the injected store.
- Diagrams 2, 3, 4 and 7 run the real controller with `Timers`, `Files`,
  `Last` and `Hash` as scripted fakes, in
  `replay-viewer.controller.test.ts`, `replay-viewer.machine.test.ts` and
  `replay-viewer.session.test.ts`. Diagram 5's entry points and route kinds are
  in `replay-viewer.session.test.ts`, `replay-viewer.shell.test.ts` and
  `replay-viewer.dom.test.ts`. They are not HTTP, so they use counted fakes,
  not `@hochgi/test-kit`, which probes asynchronous leaves only.

## 1. Open an online game's replay

```mermaid
sequenceDiagram
  participant Viewer
  participant Host
  participant Pages
  participant Session
  participant GIS
  participant API
  participant Source
  participant Controller
  Viewer->>Host: fetchExport(group, game)
  alt a finished game's export is already held for this tab
    Host-->>Viewer: ok, text (no request)
    Note over API: nothing is sent
  else not held
    Host->>Pages: fetchExport(group, game)
    Pages->>Session: refresh the token if it is stale
    Pages->>API: GET /games/{group}/{game}/export, Bearer token
    alt 200, the body is a log
      API-->>Pages: 200 body
      Pages-->>Host: ok, text
      opt the body's winner is set
        Note over Host: held in memory only, keyed by group and game
      end
      Host-->>Viewer: ok, text
      Viewer->>Source: parseReplaySource(text)
      Source-->>Viewer: record, possibly with a fault
      Viewer->>Controller: create(record, ports), start
      Note over Controller: paused at the shared move or 0
    else 200, the body is not a log
      API-->>Pages: 200 body
      Pages-->>Host: ok, text
      Host-->>Viewer: ok, text
      Viewer->>Source: parseReplaySource(text)
      Source-->>Viewer: error (not-json, not-a-log, unsupported-version, bad-config, bad-moves, too-large)
      Note over Viewer: error screen with the code's copy, Back to lobby
    else 401
      API-->>Pages: 401
      Pages->>Session: remove token, forget socket
      Pages->>GIS: prompt()
      Pages-->>Host: failed, unauthorized
      Host-->>Viewer: failed, unauthorized
      Note over Viewer: "Sign in to watch this game." with a Sign in button
      Viewer->>Host: credential delivered
      Host->>Pages: deliverGoogleCredential
      Note over Pages: the token is stored; a replay route reads no library and no export
      Host-->>Viewer: change notification (the host's change counter)
      Viewer->>Host: fetchExport once more
      Host->>Pages: fetchExport
      Pages->>API: GET /games/{group}/{game}/export, Bearer new token
      alt 200
        API-->>Pages: 200 body
        Note over Viewer: continues as the 200 path above
      else 401 again
        API-->>Pages: 401
        Note over Viewer: "unauthorized" shown again, no third request
      end
    else 403
      API-->>Pages: 403
      Pages-->>Viewer: failed, forbidden
      Note over Viewer: "You are not a player in this game."
    else 404
      API-->>Pages: 404
      Pages-->>Viewer: failed, not-found
      Note over Viewer: "This game no longer exists."
    else 500, 502, 503, or the request is lost
      API-->>Pages: 5xx or a thrown error
      Pages-->>Viewer: failed, failed
      Note over Viewer: "Could not load the game. Try again." with Retry
      Viewer->>Host: Retry, fetchExport again
    end
  end
```

## 2. Open a local source

```mermaid
sequenceDiagram
  participant Viewer
  participant Files
  participant Last
  participant Source
  participant Controller
  alt a file was chosen
    Viewer->>Files: readFile(file)
    alt the file is larger than maxBytes
      Files-->>Viewer: size over the limit
      Note over Viewer: "too-large", the text is never read or parsed
    else the read fails
      Files-->>Viewer: error
      Note over Viewer: "not-json" copy with Choose another file
    else read
      Files-->>Viewer: text
      Viewer->>Source: parseReplaySource(text)
      alt a record
        Source-->>Viewer: record
        Viewer->>Controller: create(record, ports), start
      else an error
        Source-->>Viewer: error code
        Note over Viewer: the error screen, Choose another file
      end
    end
  else Review last match
    Viewer->>Last: read()
    alt the slot is empty
      Last-->>Viewer: nothing
      Note over Viewer: Review last match is not offered
    else the stored text does not parse
      Last-->>Viewer: text
      Viewer->>Source: parseReplaySource(text)
      Source-->>Viewer: error code
      Note over Viewer: the error screen
    else it parses
      Last-->>Viewer: text
      Viewer->>Source: parseReplaySource(text)
      Source-->>Viewer: record
      Viewer->>Controller: create(record, ports), start
      Note over Last: never written by the viewer
    end
  else the match that just ended on screen (HUD)
    Note over Viewer: recordFromMatchLog(log), no parse, no network
    Viewer->>Controller: create(record, ports), start
  end
```

## 3. Build the timeline and play

```mermaid
sequenceDiagram
  participant Controller
  participant Timeline
  participant Timers
  participant Viewer
  Controller->>Timeline: createTimeline(record) gives frame 0
  Controller->>Timers: schedule(slice, 0)
  loop each slice until every frame is built or a stop
    Timers-->>Controller: slice fires
    loop while now() - sliceStart is under VIEWER_SLICE_MS
      Controller->>Timeline: extendTimeline(1)
      alt apply accepts the move
        Timeline-->>Controller: one more frame
      else apply throws
        Timeline-->>Controller: stop at index i, no more frames
        Note over Controller: length is i, the stop notice is set
      end
    end
    Controller->>Viewer: notify(snapshot)
    Controller->>Timers: schedule(next slice, 0) unless done
  end
  Viewer->>Controller: dispatch(play)
  alt length is 0
    Note over Controller: no change
  else cursor is at length
    Note over Controller: cursor 0, playing
  end
  loop while playing
    alt cursor is below buffered
      Controller->>Timers: schedule(tick, tickDelayMs(frame, pace))
      Timers-->>Controller: tick fires
      Controller->>Controller: reduce(tick), advances one unit only
      Controller->>Viewer: notify(snapshot)
    else cursor is at buffered and below length
      Note over Controller: stalled, no tick is scheduled
      Note over Controller: the next slice that extends the buffer reschedules the tick
    else cursor reached length
      Note over Controller: playing is false, no tick is scheduled
    end
  end
  Viewer->>Controller: dispatch(pause)
  Controller->>Timers: cancel(pending tick)
```

## 4. Seek, step, turn

```mermaid
sequenceDiagram
  participant Viewer
  participant Controller
  participant Timeline
  participant Timers
  Viewer->>Controller: dispatch(seek i), step, nextTurn, prevTurn, jumpTurn or toEnd
  Controller->>Controller: reduce(action), cursor clamped to 0..length, playing false
  opt a tick was pending
    Controller->>Timers: cancel(pending tick)
  end
  alt the cursor is at or below buffered
    Controller->>Viewer: notify, the frame at the cursor
    Note over Timeline: no apply, the frame is already built
  else the cursor is past buffered
    Controller->>Viewer: notify, the buffered frame with the loading line
    Note over Controller: the slices keep extending
    Timers-->>Controller: slice fires, buffer reaches the cursor
    Controller->>Viewer: notify, the frame at the cursor, no loading line
  end
  par scrub while playing
    Viewer->>Controller: dispatch(seek j) while a tick is pending
    Controller->>Timers: cancel(pending tick)
    Note over Controller: playing false, the old tick can never fire
  end
```

## 5. Enter the viewer

```mermaid
sequenceDiagram
  participant Viewer
  participant Hash
  participant Host
  Viewer->>Viewer: watchOffer(row or board)
  alt a lobby row with status won or lost
    Note over Viewer: Watch is offered, its hash is /g/{group}/{game}/replay
  else a lobby row that is open
    Note over Viewer: no Watch button
  else a board with a winner (online or local)
    Note over Viewer: Watch replay is offered in the HUD
  else a board with no winner
    Note over Viewer: no Watch replay
  end
  Viewer->>Hash: set(replay hash)
  Hash-->>Viewer: hashchange
  Viewer->>Viewer: parsePagesHash(hash)
  alt replay with a group and a game
    Note over Viewer: Shell renders ViewerHost for that game, diagram 1
  else replay-local
    Note over Viewer: ViewerHost shows the picker or the handed-over record, diagram 2
  else a move suffix that is not digits, or has extra segments
    Note over Viewer: the suffix is ignored, or the hash is the lobby
  end
```

## 6. A replay route keeps the host quiet

```mermaid
sequenceDiagram
  participant Viewer
  participant Host
  participant Pages
  participant API
  Viewer->>Host: handleHashChange (a replay route)
  Host->>Pages: boot()
  Note over Pages: token and session as before
  Pages->>Pages: routeFromHash, kind replay
  Note over Pages: unchanged: nothing to read for a route that is not a game or an invite
  par page becomes visible
    Viewer->>Host: handleVisibility(true)
    Host->>Pages: becomeVisible()
    Note over Pages: heals a held send as before, but no refreshLobby and no game read for a replay route
  and a stateChanged frame arrives on the socket
    Viewer->>Host: handleSocketMessage(raw)
    Host->>Pages: receiveStateChanged(payload)
    Note over Pages: no refreshLibrary and no planWake for a replay route
  and the poll timer fires
    Viewer->>Host: handlePoll()
    Host->>Pages: poll()
    Note over Pages: no GET /version, the route is not a game
  end
  Viewer->>Host: fetchExport(group, game)
  Host->>Pages: fetchExport
  Pages->>API: GET /games/{group}/{game}/export
  Note over API: this is the only game or library request the replay causes
```

## 7. Leave

```mermaid
sequenceDiagram
  participant Viewer
  participant Hash
  participant Controller
  participant Timers
  alt Back to lobby, Escape, or the browser Back
    Viewer->>Hash: set(lobby) or hashchange
    Hash-->>Viewer: hashchange
    Viewer->>Controller: dispose()
    Controller->>Timers: cancel(pending tick), cancel(pending slice)
    Note over Controller: no later notify, no later schedule
  else another log is opened over a running replay
    Viewer->>Controller: dispose() of the first
    Controller->>Timers: cancel(pending tick), cancel(pending slice)
    Viewer->>Controller: create(second record, ports)
    Note over Controller: a late tick of the first changes nothing
  end
```

## Paths

Every path is a test. `S<diagram>.<n>` names it in the test title.

| Id | Diagram path |
|---|---|
| S1.1 | held finished export, no request |
| S1.2 | 200, a log, winner set: held, parsed, controller started |
| S1.3 | 200, a log, no winner: not held |
| S1.4 | 200, not a log: each parse error code |
| S1.5 | 401, sign-in, retry once, 200 |
| S1.6 | 401, sign-in, retry once, 401 again, no third request |
| S1.7 | 403 |
| S1.8 | 404 |
| S1.9 | 5xx or a lost request, then Retry |
| S2.1 | file over the limit |
| S2.2 | file read fails |
| S2.3 | file parses to a record |
| S2.4 | file parses to an error |
| S2.5 | last match: empty slot |
| S2.6 | last match: stored text does not parse |
| S2.7 | last match: ok, slot not written |
| S2.8 | the match that just ended: no parse, no network |
| S3.1 | slices until built |
| S3.2 | apply throws: stop |
| S3.3 | play with length 0 |
| S3.4 | play at length restarts |
| S3.5 | tick while buffered |
| S3.6 | stalled at buffered, resumed by a slice |
| S3.7 | reached length |
| S3.8 | pause cancels the tick |
| S4.1 | seek inside the buffer |
| S4.2 | seek past the buffer, loading, then shown |
| S4.3 | seek while playing cancels the tick |
| S5.1 | row won or lost: Watch offered |
| S5.2 | open row: no Watch |
| S5.3 | board with a winner: Watch replay |
| S5.4 | board with no winner: none |
| S5.5 | replay route with a game |
| S5.6 | replay-local |
| S5.7 | bad suffix or extra segments |
| S6.1 | visibility |
| S6.2 | stateChanged frame |
| S6.3 | poll |
| S6.4 | the one export request |
| S7.1 | leave disposes |
| S7.2 | opening another log disposes the first |

7 diagrams, 41 paths.
