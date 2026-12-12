# language: en
# Overview: docs/spec/replay-viewer/replay-viewer.md

Feature: Replay viewer, the happy paths
  As a player or the maintainer reviewing a past game
  I want to watch it back move by move
  So that I can see what happened without reading JSON

  Background:
    Given the generated tiling behind GeometryPort and the pure RulesPort
    And game G is a finished 3-seat game: seat A is a human, seat B is a heuristic seat, seat C is a human
    And G has 600 moves, 120 of them endTurn, and C won
    And the viewer's pace constants and limits are the named constants in the code, never numbers in a test

  Rule: Opening a game

    Scenario: C1 watching a finished online game from a lobby row
      Given A is signed in and G is a Finished row with status "won"
      When A taps Watch on that row
      Then the location hash is "#/g/<group>/<game>/replay"
      And exactly one request is sent: GET /games/<group>/<game>/export
      And the viewer shows the opening position, paused, at "Move 0 of 600"
      And the turn line names seat A as to move, as "Turn 1"

    Scenario: C2 watching from the game-over HUD, online
      Given A has G open and the board shows C as the winner
      When A taps Watch replay in the HUD
      Then the viewer opens on G, paused at move 0
      And one export request is sent

    Scenario: C3 watching a local game from the game-over HUD
      Given a local match that C has just won is on screen
      When the player taps Watch replay
      Then the location hash is "#/replay"
      And no network request is sent
      And the viewer shows that match's opening position, paused, at "Move 0 of 600"

    Scenario: C4 opening a downloaded online export
      Given a file saved by Download log from game G online (conquarrow-online-export, formatVersion 2)
      When the player chooses Open a log file and picks it
      Then the viewer opens at move 0 of 600 with G's seat names
      And no network request is sent

    Scenario: C5 opening a local export file
      Given a file saved by Download log from a local game (conquarrow-local-export, formatVersion 2)
      When the player picks it
      Then the viewer opens at move 0 with seat labels from the file's seats

    Scenario: C6 opening a raw match log
      Given the raw match log written when a local export fails (version 1, no format field)
      When the player picks it
      Then the viewer opens at move 0 and shows the same frames the export would have

    Scenario: C7 reviewing the last local match
      Given the last-match slot holds a local match of 140 moves
      When the player taps Review last match
      Then the viewer opens that match at move 0 of 140
      And the slot is not written

    Scenario: C16 a shared link opens on the frame it names
      Given the hash is "#/g/<group>/<game>/replay/45" and A is signed in and a member
      When the viewer has loaded
      Then it is paused showing frame 45, "Move 45 of 600"
      And the feed's current turn is the turn that contains move 45

  Rule: Playing

    Scenario: C8 play advances one move per tick and says what is on screen
      Given the viewer is open on G at move 0 and the buffer has frames 0 to 3
      When A taps Play
      Then the next tick fires after the delay tickDelayMs gives for frame 0 at pace 1x
      And the cursor becomes 1, then 2, then 3, one move per tick
      And the turn line, move line, caption and feed follow the cursor

    Scenario: C9 pause holds the frame, play resumes from it
      Given the viewer is playing at move 10
      When A taps Pause
      Then no further tick is scheduled and the cursor stays 10
      When A taps Play
      Then the cursor advances from 10

    Scenario: C13 the speed control changes the delay, and turns pace plays a turn per tick
      Given the viewer is playing at move 10
      When A selects 4x
      Then the next scheduled delay is tickDelayMs for that frame at 4x
      When A selects turns
      Then each tick moves the cursor to the start of the next turn

  Rule: Moving around

    Scenario: C10 stepping forward and back
      Given the viewer is paused at move 10
      When A steps forward
      Then the cursor is 11 and playing is false
      When A steps back twice
      Then the cursor is 9
      And no move was applied by the two steps back

    Scenario: C11 turn navigation
      Given turn 5 starts at move 22 and turn 6 starts at move 31
      And the viewer is paused at move 25
      When A taps next turn
      Then the cursor is 31
      When A taps previous turn twice
      Then the cursor is 22 and then the start of turn 4
      When A jumps to turn 80
      Then the cursor is the start of turn 80

    Scenario: C12 scrubbing inside the buffer applies nothing
      Given the timeline is fully buffered
      When A drags the scrub bar to move 400 and then back to move 12
      Then each position is shown at once
      And the count of rules.apply calls does not change

  Rule: The feed follows the board

    Scenario: C14 the feed row for the current turn is open and a row is a seek
      Given the viewer is paused at move 25, in turn 5
      Then the feed shows turn 5 expanded with its moves, move 25 highlighted
      When A taps the row of turn 3
      Then the cursor is the start of turn 3 and turn 3 is the expanded row

  Rule: The end

    Scenario: C15 the end of a finished game names the winner, and Play restarts
      Given the viewer is playing and reaches move 600
      Then playing is false
      And the end line reads "Player C wins."
      When A taps Play
      Then the cursor is 0 and playing is true
