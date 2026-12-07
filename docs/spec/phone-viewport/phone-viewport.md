# phone-viewport — the page stays one screen wide, and a signed-out game says so

**Report:** Gilad, Android Chrome, online game 000007, 2026-12-07 ~13:01
(Asia/Jerusalem). The screen went dark; pinching out showed the whole game as
a block about a quarter of the screen wide in the top-left. After a refresh the
board was the right size but End turn, Next stack and Send did nothing, with no
message. A second refresh showed the sign-in page; after Google sign-in the game
worked.
**SPEC:** not edited. No game rule is added or changed.
**Layer:** `packages/web` only (`styles.css`, `Hud.tsx`, `online-shell-ui.ts`,
`App.tsx`). No `online-api` change, no new protocol path, so no `SCENARIOS.md`.
**Features:** [core](./phone-viewport.core.feature) ·
[edge cases](./phone-viewport.edge-cases.feature)

## Terms

| Term | Means |
|---|---|
| **page width** | `document.documentElement.scrollWidth`. On Android Chrome the minimum zoom is derived from it |
| **body-level element** | an element a third-party script appends straight to `<body>` |
| **sign-in prompt** | the HUD block under the action row: one sentence, a Sign in with Google button and the chooser slot |
| **locked press** | End turn or Next stack tapped while `inputLocked` is true |

## Causes

1. **Wide page.** Google Identity Services appends `#g_a11y_announcement` to
   `<body>` with `position: absolute; right: -10000px` (its stylesheet,
   `accounts.google.com/gsi/style`) whenever One Tap announces something. With no
   positioned ancestor its containing block is the initial one, so the page
   became ~10 000 px wide. `overflow-x: hidden` on `html`, `body` and `#root`
   did not stop it: the document's `scrollWidth` stays 10 412 in a 412 px
   emulation. Android Chrome then lets the user zoom out to fit that width, down
   to its floor of about 25 %. The refresh path is the trigger: an expiring or
   expired token makes the client call `gis.prompt()` (`refreshTokenIfStale`,
   `expireSession`).
2. **Silent signed-out game.** The only sign-in control lived on the lobby. In a
   game the client could only prompt One Tap once per token; when One Tap was
   skipped there was nothing to tap. Every refusal wrote its sentence to the
   `illegal` line, the last line of the 28 dvh phone HUD, which scrolls. A held
   submit (a 401 on `POST /moves`) also locked the board while the buttons stayed
   enabled, and a locked press returned without a word.

## Decisions (web BSSN)

### D1 — `body` is a containing block

`body { position: relative }`. Its own `overflow-x: hidden` then clips a
body-level absolute element, and the page width stays the viewport width.

### D2 — a signed-out online game shows the sign-in prompt

`gameSignInNote({ online, signedIn, sessionExpired })` is the sentence, or
`undefined`. Local games, and online games while signed in, have none. Expired
says `SESSION_EXPIRED_COPY`; any other signed-out state says
`GAME_SIGNED_OUT_COPY`. The HUD renders the prompt directly under the action row,
with a Sign in with Google button that calls `promptSignIn()` and the chooser
slot `#conquarrow-gis-chooser`. The slot exists in the game HUD only inside this
prompt, so it is never present while signed in, and the lobby, which owns its own
slot, is not on screen at the same time.

### D3 — refusals are not below the fold

The `illegal` line renders directly under the action row and the sign-in prompt,
before the game name and the turn banner.

### D4 — a locked press that a held submit caused says so

`lockedPressNote({ submitting, submitPending })` is the `held` note when no submit
is in flight and one is pending (held for a sign-in), and `undefined` otherwise.
App sets it as the submit note on a locked End turn or Next stack. Other locks
(a bot thinking, a replay, a submit in flight) keep their own banners.

## Invariants (EARS)

1. *Ubiquitous*: The page shall be no wider than the viewport, whatever a script appends to `<body>`.
2. *State-driven*: While an online game is open and the player is signed out, the HUD shall show the sign-in prompt.
3. *Unwanted*: If the game is local or the player is signed in, then the HUD shall not show the sign-in prompt or the chooser slot.
4. *Ubiquitous*: The refusal line shall render before the game name and the turn banner.
5. *Event-driven*: When End turn or Next stack is pressed while a submit is held and none is in flight, the HUD shall show the held note.

## Counts

5 invariants · 2 feature files · 7 scenarios. Not covered by a unit test: that
the live GIS script is what appends the element, and the zoom-out on a real
phone (a headless Chrome cannot pinch). The first is read from Google's
published script and stylesheet; the second needs the phone.
