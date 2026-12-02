# library-archive — sequence diagrams

Participants are the seams the tests probe: **App** (the lobby's caller),
**Pages** (`createOnlinePages`), **API** (`createOnlineApi`, or the injected
`fetch` in web tests) and **Store** (the object store). [Overview](./library-archive.md).

Each diagram below, including every `alt`, is a component test in
`packages/online-api/test/library-archive.scenarios.test.ts` (1, 2; API is the
component, Store the leaf) and `packages/web/test/library-archive.scenarios.test.ts`
(3; Pages is the component, the injected `fetch` the leaf).

## 1. The lobby read splits Finished from Archived

```mermaid
sequenceDiagram
  participant Pages
  participant API
  participant Store
  Pages->>API: GET /my-games (Bearer)
  API->>Store: list the caller's games, read each meta, hidden pointers
  Note over API: policy {keepRecent, archiveDays}, clock now (D1, D2)
  alt a finished game is not recent and older than archiveDays
    API-->>Pages: 200 {games without it, counts.archived n}
  else it is among the keepRecent newest, or within archiveDays
    API-->>Pages: 200 {games with it in Finished, counts.archived 0}
  else it is hidden
    API-->>Pages: 200 {counts.hidden 1}, in no other list
  end
  Note over Store: no object written, no wake
```

## 2. Show the Archived list

```mermaid
sequenceDiagram
  participant Pages
  participant API
  Pages->>API: GET /my-games?section=archived&offset=0&limit=10
  alt a valid page
    API-->>Pages: 200 {section archived, offset, limit, total, games}
  else offset or limit not an integer in range
    API-->>Pages: 422
  end
  Pages->>API: GET /games/g/n (open a row for replay)
  API-->>Pages: 200 as for any finished game
```

## 3. The lobby loads and hides from Archived

```mermaid
sequenceDiagram
  participant App
  participant Pages
  participant API
  App->>Pages: loadMoreGames(archived)
  Pages->>API: GET /my-games?section=archived&offset=held&limit=10
  API-->>Pages: 200 page
  Note over Pages: append to archivedGames(), set counts.archived = total
  App->>Pages: hideGame(g, n, true)
  Pages->>API: POST /games/g/n/hide {hidden true}
  Pages->>API: GET /my-games
  alt the archived rows had been loaded and counts.archived > 0
    Pages->>API: GET /my-games?section=archived&offset=0&limit=10
  else
    Note over Pages: archivedGames() empty
  end
```
