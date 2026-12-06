# language: en
# Overview: docs/spec/local-match-export/local-match-export.md
# P113, issue #150. Boundaries of the local export, the cut count, and resume.

Feature: Local match export — seats, old saves, cuts, resume
  As the web adapter
  I want an old save, a failed replay, and a trail shrink that is not a trailCut to stay honest
  So that the download never invents a bot seat, a time, or a cut

  Background:
    Given a local match log
    And an injected clock and the tiling rules

  Rule: Every chair is a row, and by follows the kind

    Scenario: Five heuristic seats and one human have no botSeat
      Given seats A human and B, C, D, E, F heuristic
      And each heuristic seat logged one step and A logged one step
      When the log is exported
      Then seats has 6 rows
      And the document has no botSeat and no humanSeat
      And each heuristic line has by "server"
      And A's line has no by
      And each heuristic row's name is "AI"
      And A's name is "Player A"

    Scenario: An all-human log has no by
      Given every seat is human
      And two steps were logged
      When the log is exported
      Then no line has by
      And every row's kind is "human"

    Scenario: A BYOK seat keeps its model and drops any key
      Given seat B is byok with model "grok-4.7"
      And B logged a step
      When the log is exported
      Then B's row kind is "byok" and name is "BYOK"
      And B's row model is "grok-4.7"
      And B's line has no by
      And the document has no property named apiKey

    Scenario: An agent seat is Agent, not a server move
      Given seat C is agent
      And C logged a step
      When the log is exported
      Then C's row kind is "agent" and name is "Agent"
      And C's line has no by
      And C's row has no model

    Scenario: A line whose seat is not in the table omits by
      Given the seat table has only A as human
      And a logged move whose replayed active player is "Z"
      When the log is exported
      Then that line's seat is "Z"
      And that line has no by

    Scenario: A finished BYOK game and a 2-seat tutorial both export
      Given a log with a winner, which resume would refuse
      When that log is exported
      Then the export is ok
      And winner is set
      And a 2-seat tutorial config also exports ok

  Rule: What an old or partial save can still say

    Scenario: A pre-packet save exports events and omits the stamp and at
      Given a version-1 log with moves and no loggedAt, no build, and no heuristic
      When the log is exported
      Then each line has seat, v and events
      And no line has at
      And build is absent
      And heuristic is absent
      And the export does not read the live BOT_RIVALRY

    Scenario: A short loggedAt stamps only the moves it covers
      Given three logged moves
      And loggedAt has one ISO string
      When the log is exported
      Then line 1 has that at
      And lines 2 and 3 omit at

    Scenario: loggedAt entries past the moves are ignored
      Given one logged move
      And loggedAt has two ISO strings
      When the log is exported
      Then log has one line
      And that line's at is the first string

    Scenario: A shared clock reading is still written
      Given two moves logged against a clock that does not advance
      When the log is exported
      Then both lines have the same at
      And both lines have at

    Scenario: A stepping clock gives one time per move
      Given a clock that advances one second per read
      And two moves are logged
      When the log is exported
      Then the two lines' at differ by one second
      And they are in log order

  Rule: Replay failure is not a v2 file

    Scenario: A move the rules refuse is not exported as v2
      Given the logged moves include one the rules refuse
      When the log is exported
      Then the result is not ok
      And the reason is one line
      And downloadMatchLog writes the v1 serializeMatchLog text
      And that text has no formatVersion 2

    Scenario: A saved log that will not replay downloads the raw text
      Given a stored resume string that parses
      And its moves will not replay
      When savedDownloadText runs
      Then the text is the stored string, not a re-serialize
      And the filename is "conquarrow-resume.json"

    Scenario: A stored string that does not parse downloads raw
      Given a stored resume string that is not a version-1 log
      When savedDownloadText runs
      Then the text is that string
      And the filename is "conquarrow-resume.json"

    Scenario: An empty log exports an empty line list
      Given a log with no moves
      When the log is exported
      Then log is empty
      And moves is empty
      And summary.cuts is 0
      And activePlayer is the opening state's active player
      And winner is absent

  Rule: Cuts count trailCut events, and closes stay the proxy

    Scenario: Two trailCuts in one batch add 2
      Given a summary with cuts 4
      And a one-step batch
      And trailCuts 2
      When foldMatchSummary runs
      Then cuts is 6
      And closes is unchanged

    Scenario: A trail shrink that is not a trailCut adds nothing
      Given player B's trail is smaller after than before
      And B did not gain territory
      And trailCuts is 0
      When foldMatchSummary runs on a one-step batch
      Then cuts is 0

    Scenario: A close still counts, and a trailCut does not set firstCloseAt
      Given player A's territory count increased
      And trailCuts is 1
      And firstCloseAt is unset
      When foldMatchSummary runs on a one-step batch
      Then closes is 1
      And firstCloseAt is the batch-start index
      And cuts is 1

    Scenario: An empty batch ignores trailCuts and does not read the clock
      Given a non-empty summary
      And a clock
      When foldMatchSummary and appendMovesWithSummary run with no moves and trailCuts 9
      Then the summary is unchanged
      And the move list is unchanged
      And the clock was not read

  Rule: The stamp is a copy, and the build falls back

    Scenario: Mutating BOT_RIVALRY after create does not change the export
      Given a log created from heuristicStamp of BOT_RIVALRY
      When BOT_RIVALRY.leaderPull is changed
      And the log is exported
      Then heuristic.rivalry.leaderPull is the value at create
      And mutating the object passed into createMatchLog also leaves the stored rivalry unchanged

    Scenario: buildStampFrom falls back to dev
      When buildStampFrom is called with absent, "" and "   "
      Then each result is "dev"
      And buildStampFrom of "abc123def456" is "abc123def456"
      And buildStampFrom does not call git

  Rule: Resume still reads a version-1 save

    Scenario: A version-1 save without the new fields still parses and replays
      Given a resume JSON of version 1 with moves, seats and no build, heuristic or loggedAt
      When parseResumeLog runs
      Then it is ok
      And replayResumeLog replays those moves
      And botSeat is still read when present

    Scenario: A round-trip keeps the stamp and the times
      Given a log with build, heuristic and loggedAt of the same length as moves
      When it is serialized and parseResumeLog reads it back
      Then build, heuristic and loggedAt equal the originals

    Scenario: A dirty stamp does not fail the save
      Given a version-1 save whose build is 12, whose heuristic is "fast", and whose loggedAt is "nope"
      When parseResumeLog runs
      Then it is ok
      And build, heuristic and loggedAt are omitted

    Scenario: A version that is not 1 is still rejected
      Given a resume JSON whose version is 2
      When parseResumeLog runs
      Then it is not ok

  Rule: Wiring

    Scenario: The app stamps new logs, and online download stays the server body
      Then App.tsx createMatchLog calls pass build BUILD_STAMP and heuristic heuristicStamp
      And the local Download log calls downloadMatchLog
      And the online Download log still calls exportGame and downloadJsonText
      And the online Download log does not call exportLocalMatch
      And vite.config.ts defines __CONQUARROW_BUILD__ from git rev-parse, falling back to dev
      And packages/rules-core and packages/contracts are not edited
