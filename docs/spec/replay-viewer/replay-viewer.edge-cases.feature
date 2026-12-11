# language: en
# Overview: docs/spec/replay-viewer/replay-viewer.md

Feature: Replay viewer, boundaries, hostile and broken input, interactions
  As a viewer who opens logs of every age and quality
  I want a stated outcome for every odd input
  So that a bad file never freezes the page, lies about a game, or hides the part that is good

  Background:
    Given the generated tiling behind GeometryPort and the pure RulesPort
    And the limits and pace constants are the named constants in the code
    # Decided: the prefix rule. Valid frames are kept, the fault or stop is stated.

  Rule: A file that is not a usable log is an error, and says which kind

    Scenario: E1 text that is not JSON, or a file cut off in the middle
      Given a file whose text ends in the middle of a JSON string
      When the viewer opens it
      Then no record is produced and no exception escapes
      And the error screen reads the "not-json" copy
      And it offers Choose another file and Back to lobby

    Scenario: E2 an empty or whitespace-only file
      When the viewer opens a file whose text is "" or only whitespace
      Then the error is "not-json"

    Scenario: E3 a file over the byte limit is refused before it is parsed
      Given a file one byte over VIEWER_LIMITS.maxBytes
      When the viewer opens it
      Then the error is "too-large" and names the limit
      And JSON.parse was not called

    Scenario: E4 JSON that is not a log
      When the viewer opens a file containing <text>
      Then the error is "not-a-log"
      Examples:
        | text |
        | []   |
        | 42   |
        | null |
        | "a string" |
        | {"hello":"world"} |

    Scenario: E5 an unknown format string
      Given a document with format "conquarrow-something-else" and a moves list
      Then the error is "not-a-log"

    Scenario Outline: E6 versions
      Given a document with format "<format>" and <version>
      When the viewer opens it
      Then the outcome is <outcome>
      Examples:
        | format                    | version                  | outcome                                  |
        | conquarrow-online-export  | formatVersion 1          | a record, seat kind "bot" read as heuristic |
        | conquarrow-online-export  | formatVersion 2          | a record                                 |
        | conquarrow-online-export  | formatVersion 3          | error "unsupported-version" naming 3     |
        | conquarrow-online-export  | formatVersion "2"        | error "unsupported-version"              |
        | conquarrow-local-export   | formatVersion 2          | a record                                 |
        | conquarrow-local-export   | formatVersion 1          | error "unsupported-version"              |
        | conquarrow-local-export   | no formatVersion         | error "unsupported-version"              |
        | none (raw match log)      | version 1                | a record                                 |
        | none (raw match log)      | version 2                | error "unsupported-version"              |
        | none (raw match log)      | no version, has moves    | error "not-a-log"                        |

    Scenario Outline: E7 the config decides the board, so a bad one is an error before makeMatch runs
      Given a log whose config has <problem>
      When the viewer opens it
      Then the error is "bad-config" and names the field
      And makeMatch was not called
      Examples:
        | problem                             |
        | no config                           |
        | R missing                           |
        | R a string                          |
        | R above the config limit            |
        | homeOffset above the config limit   |
        | playerCount 1.5                     |
        | dominationN negative                |
        | R NaN or Infinity (as null in JSON) |

    Scenario: E8 a config makeMatch rejects
      Given a config within the limits that makeMatch throws on
      # Implementation note (2026-12-10): no such config exists today. makeMatch clamps
      # what the bound lets through, and playerCount 1 is outside the bound (bad-config
      # before makeMatch runs). The test injects a throwing makeMatch.
      When the viewer opens it
      Then the error is "bad-config" with the thrown message, one line, clipped
      And no exception escapes

    Scenario: E9 a missing or non-list moves field
      Given a document with a valid config and "moves" absent, or a string, or an object
      Then the error is "bad-moves"

  Rule: A bad tail does not hide the good part (the prefix rule)

    Scenario: E10 an entry in the move list that is not a move
      Given a log of 300 moves whose entry 120 is {"kind":"jump"}
      When the viewer opens it
      Then 120 moves are playable and the last frame is the position after move 119
      And the notice reads the "bad-entry" fault copy naming entry 121 and the parseMove reason
      And entries 121 and after were not read

    Scenario: E11 a garbage line the server wrote becomes a bad entry
      Given an online export whose "moves" holds {"foo":1} at index 40, because parseLogLine treats a line with no move key as the move
      Then the viewer plays moves 0 to 39 and shows the "bad-entry" notice naming entry 41

    Scenario: E12 a move list longer than the viewer's limit
      Given a log with VIEWER_LIMITS.maxMoves + 7 valid moves
      Then maxMoves moves are playable
      And the notice reads the "limit" fault copy

    Scenario: E13 a move the engine rejects
      Given a log of 300 moves whose move 120 is a step from an arrow the mover does not hold
      When the timeline is built
      Then 120 moves are playable
      And the notice reads the stop copy with the engine's ContractViolation message, one line, clipped to VIEWER_LIMITS.reasonChars
      And the timeline built no frame past 120

    Scenario: E14 the very first move is rejected
      Given a log whose move 0 is rejected
      Then the viewer shows the opening position, length 0, with the stop notice
      And Play does nothing

    Scenario: E15 moves after the game was already won
      Given a log whose move 599 won the game for C and which has 3 more moves after it
      Then the playable length is 600, the end line reads "Player C wins.", and the stop notice names move 601

    Scenario: E16 a log with no moves
      Given a valid record with 0 moves
      Then the viewer shows the opening position
      And the notice reads "No moves yet. This game has not started."
      And every transport control is disabled and Play does nothing

  Rule: Unfinished, drifted and odd endings are stated, not guessed

    Scenario: E17 a game still in progress
      Given a log of 90 moves with no winner and no fault
      When the cursor reaches 90
      Then the end line reads "End of log. The game was still in progress."
      And the viewer neither polls nor follows the game

    Scenario: E18 a log that replays to a different ending than it recorded
      Given a record whose declared <field> is <declared> and whose full replay gives <actual>
      When the timeline is fully built with no fault and no stop
      Then the diverged notice shows and names the field
      Examples:
        | field        | declared | actual |
        | winner       | B        | C      |
        | winner       | none     | C      |
        | activePlayer | A        | B      |
        | turns        | 118      | 120    |

    Scenario: E19 a recorded ending that is absent or unknown never diverges
      Given a raw match log with no "winner" field and a full replay that ends with C winning
      Then no diverged notice shows
      And given an online export with no "winner" key whose replay also has no winner, none shows either

    Scenario: E20 the diverged check waits for the whole timeline
      Given a long log still buffering
      Then no diverged notice shows until the last frame is built

    Scenario: E21 a terminal board with no winner
      Given a log whose last frame has no winner and no legal move for anyone (SPEC §11 item 44)
      Then the end line reads "End of log." and the viewer does not say the match ended or that anyone lost

  Rule: What only labels the board is lenient

    Scenario Outline: E22 label fields that are missing, short or odd
      Given a valid record whose seats are <seats>
      Then the viewer opens and labels each seat <label>
      Examples:
        | seats                                  | label                                  |
        | absent                                 | "Player A", "Player B" … by letter     |
        | 2 entries for a 3-seat config          | the missing seat by letter             |
        | an entry with kind "wizard"            | by letter, no kind badge               |
        | a human entry with name "you"          | by letter (a reserved word is not a name) |
        | an agent with owner "Ada"              | "Ada's agent"                          |
        | an agent with no owner                 | "Agent"                                |
        | a heuristic entry                      | "AI"                                   |
        | a BYOK entry with a model              | "AI" with the model in the seat line   |

    Scenario: E23 two AI seats are told apart
      Given seats B and C are both heuristic
      Then the labels read "AI (B)" and "AI (C)"

    Scenario: E24 recorded events, times and seats are ignored
      Given an export whose log lines carry events that disagree with the engine, a wrong "seat" and odd "at" values
      Then the feed and caption come from the recomputed events
      And the seat shown for each move is the activePlayer of the frame before it

    Scenario: E25 reply lines and agent reasoning are never shown
      Given a finished online export with agentReply lines carrying "why" and "plan"
      Then no why or plan text appears anywhere in the rendered viewer

  Rule: The game's own shapes

    Scenario: E26 an elimination
      Given seat C loses its last territory on move 200
      Then the caption of frame 201 reads "Player C is out" and the feed row for that turn says so
      And later turns skip C and the turn numbers still count endTurn moves

    Scenario Outline: E27 every seat kind replays alike
      Given a record whose seat B is <kind>
      Then the frames and events for B's moves are built the same way as for a human seat
      And the seat line shows <badge>
      Examples:
        | kind      | badge        |
        | human     | no badge     |
        | heuristic | AI           |
        | byok      | AI (BYOK)    |
        | agent     | Agent        |

    Scenario: E28 turn numbers at the edges of the move list
      Given move lists <moves>
      Then the turn starts are <starts> and the number of endTurn moves is <endTurns>
      And the label at frame k reads "Turn" followed by 1 plus the endTurn moves among the first k
      Examples:
        | moves                         | starts   | endTurns |
        | endTurn                       | 0        | 1        |
        | step, endTurn                 | 0        | 1        |
        | endTurn, endTurn              | 0, 1     | 2        |
        | step, endTurn, step           | 0, 2     | 1        |
        | step, step                    | 0        | 0        |

  Rule: Long games and seeking

    Scenario: E29 a 6-seat game of 1000 or more moves builds in slices and never blocks
      Given a generated 6-seat log of at least 1000 moves
      When the controller starts
      Then each build slice ends when VIEWER_SLICE_MS of the injected clock is spent or the log is built
      And between slices the controller yields through the injected scheduler
      And building all frames applies exactly one move per frame

    Scenario: E30 seeking forward past the buffer waits, then shows
      Given 200 of 900 frames are buffered
      When A seeks to move 700
      Then the cursor is 700 and the screen still shows frame 200
      And the view says "Loading position… 200 of 900"
      And playing is false
      When the buffer reaches 700
      Then the screen shows frame 700 and the loading line is gone

    Scenario: E31 seeking back and stepping back apply nothing
      Given 900 frames are buffered
      When A seeks to 5, steps forward 3, jumps to turn 40, and goes to the end
      Then the count of rules.apply calls is unchanged

    Scenario: E32 playback never outruns the buffer
      Given the cursor is at the last buffered frame, and playing
      When a tick is due
      Then the cursor does not advance and the controller waits for the next slice
      When the next slice extends the buffer
      Then playing continues without a skipped frame

    Scenario: E33 a tab that was hidden does not burst-advance
      Given the viewer is playing and the page was hidden for a minute
      When timers fire again
      Then the cursor advances by exactly one unit per timer fire, never by the number of missed ticks

  Rule: The cursor is clamped and well-ordered, from every state

    Scenario Outline: E34 actions at the bounds
      Given length is 600 and the cursor is <at>
      When the action is <action>
      Then the cursor is <result>
      Examples:
        | at  | action        | result |
        | 0   | step back     | 0      |
        | 0   | prev turn     | 0      |
        | 599 | step forward  | 600    |
        | 600 | step forward  | 600    |
        | 600 | next turn     | 600    |
        | 10  | seek -5       | 0      |
        | 10  | seek 601      | 600    |
        | 10  | seek 600      | 600    |
        | 10  | jump turn 0   | 0      |
        | 10  | jump turn 9999 | the start of the last turn |

    Scenario: E35 a seek while playing pauses
      Given the viewer is playing at move 10
      When A seeks to move 200
      Then playing is false and no tick is scheduled

    Scenario: E36 a pace change while playing applies to the very next delay
      Given the viewer is playing and a tick is already scheduled at 1x
      When A selects 8x
      Then the pending timer is cancelled and the next delay is the 8x delay for the shown frame

    Scenario: E37 an event hold lengthens only the frames that have an event
      Given frame 50 has a closure event and frame 51 has none
      Then tickDelayMs for frame 50 is longer than for frame 51 at the same pace, by the named hold
      And no pace ever yields a delay below the floor

  Rule: Keyboard and camera

    Scenario Outline: E38 keys
      When <key> is pressed with <context>
      Then the action is <action>
      Examples:
        | key          | context              | action        |
        | Space        | nothing focused      | toggle        |
        | ArrowRight   | nothing focused      | step forward  |
        | ArrowLeft    | nothing focused      | step back     |
        | Shift+ArrowRight | nothing focused  | next turn     |
        | Home         | nothing focused      | to start      |
        | End          | nothing focused      | to end        |
        | Space        | focus in the speed control | none    |
        | ArrowRight   | Ctrl held            | none          |
        | Escape       | nothing focused      | leave         |

    Scenario: E39 follow only moves the camera when the move is off screen
      Given follow is on and the move's arrows are inside the viewport margin
      When the cursor advances
      Then the viewport is unchanged
      When the move's arrows are outside the margin
      Then the viewport is recentred on them and its zoom is unchanged

    Scenario: E40 a manual pan or zoom turns follow off
      Given follow is on
      When A drags the board or pinches
      Then follow is off until A turns it on again

    Scenario: E41 pointer gestures
      Then one pointer drags, two pointers pinch about their midpoint, the wheel zooms about the cursor, and a pointer cancel clears the gesture

  Rule: Routes, sign-in, and a quiet host

    Scenario Outline: E42 the move suffix of a replay URL
      Given the hash "#/g/<g>/<n>/replay/<suffix>"
      Then the viewer opens paused at frame <frame>
      Examples:
        | suffix        | frame                                  |
        | 45            | 45                                     |
        | 0             | 0                                      |
        | 99999999      | the last playable frame                |
        | -3            | 0 (the suffix is ignored)              |
        | abc           | 0 (the suffix is ignored)              |
        | 4.5           | 0 (the suffix is ignored)              |
        | 45/extra      | the lobby (not a replay route)         |

    Scenario Outline: E43 the export answers
      Given the viewer asked for GET /games/<g>/<n>/export
      When the server answers <status>
      Then the screen shows <copy> and <action>
      Examples:
        | status          | copy                    | action                       |
        | 401             | "unauthorized"          | Sign in, token removed       |
        | 403             | "forbidden"             | Back to lobby                |
        | 404             | "not-found"             | Back to lobby                |
        | 500, 502, 503   | "failed"                | Retry                        |
        | a lost request  | "failed"                | Retry                        |
        | 200 with a body that is not a log | the matching parse error | Back to lobby |

    Scenario: E44 sign-in recovery retries once
      Given the export answered 401 and the viewer shows Sign in
      When a credential is delivered
      Then the viewer asks for the export once more
      And a second 401 shows the "unauthorized" error again and sends no third request

    Scenario: E45 a finished game's export is kept for the tab, an unfinished one is not
      Given the viewer loaded finished game G
      When A leaves and opens G's replay again
      Then no export request is sent
      Given the viewer loaded an unfinished game H
      When A leaves and opens H's replay again
      Then a new export request is sent

    Scenario: E46 the host stays quiet on a replay route
      When the replay route is on screen, the page becomes visible, a stateChanged socket frame arrives, and the poll timer fires
      Then no GET /my-games, GET /games/<g>/<n>/version or GET /games/<g>/<n>/log is sent

    Scenario: E47 a local replay is not addressable
      Given a replay opened from a file at "#/replay"
      When the page is refreshed
      Then the file picker shows and the log is not in the URL or in storage

  Rule: Leaving

    Scenario: E48 leaving disposes everything
      Given the viewer is playing
      When A taps Back to lobby, or the hash changes away from the replay route
      Then the controller is disposed, the pending timer is cancelled and no timer or slice is scheduled afterwards

    Scenario: E49 opening another log replaces the first cleanly
      Given a replay is playing
      When the player opens a different file
      Then the first controller is disposed before the second is created
      And no tick of the first changes the second
