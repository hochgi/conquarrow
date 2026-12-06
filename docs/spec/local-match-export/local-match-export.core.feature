# language: en
# Overview: docs/spec/local-match-export/local-match-export.md
# P113, issue #150. Adapter only — the local download. No game rule.

Feature: A local game downloads as match log v2
  As a playtester reviewing a local game
  I want the download to name every seat, every move's time and events, and the build that started it
  So that I can compare playtests without re-running the bots

  Background:
    Given a local match log opened with a known config
    And the log stores build "abc123def456" and a heuristic stamp
    And an injected clock and the tiling rules

  Rule: The file is a local v2 export

    Scenario: Download is formatVersion 2 and has no single bot seat
      Given the log has a human seat A and heuristic seats B and C
      And the log has one logged step by A and one by B
      When the log is exported
      Then format is "conquarrow-local-export"
      And formatVersion is 2
      And the document has no property named botSeat, humanSeat, apiKey, groupHash or withheldReplies
      And seats lists A as human "Player A", B as heuristic "AI", and C as heuristic "AI"
      And vsBot and botMode are the log's values

    Scenario: One applied move is one line
      Given one step was logged for seat A at "2026-12-03T12:00:00.000Z"
      When the log is exported
      Then log has one line
      And that line's v is 1
      And that line's at is "2026-12-03T12:00:00.000Z"
      And that line's seat is "A"
      And that line's move is the logged step
      And that line's events equal logEventsOf for that step
      And moves equals the logged moves in order

    Scenario: v is the 1-based index of each move
      Given three moves were logged
      When the log is exported
      Then the lines' v are 1, 2 and 3
      And no two lines share a v

    Scenario: A quiet step still writes events
      Given a logged step whose logEventsOf list is empty
      When the log is exported
      Then that line's events is an empty list
      And the events property is present

    Scenario: The filename uses startedAt
      Given startedAt is "2026-12-03T12:00:00.000Z"
      When the log is exported
      Then the filename is "conquarrow-match-2026-12-03T120000-000Z.json"

    Scenario: BYOK stats are copied when the log has them
      Given the log has byokStats with llmHits 2
      And byokStatsBySeat for seat B
      When the log is exported
      Then byokStats.llmHits is 2
      And byokStatsBySeat.B is the log's seat B stats
      And the text is pretty JSON ending in a newline

    Scenario: A heuristic move is marked server, a human move is not
      Given seat A is human and seat B is heuristic
      And A logged a step and B logged a step
      When the log is exported
      Then A's line has no by
      And B's line has by "server"

    Scenario: The header is the stamp stored at the start
      Given the match was created with build "abc123def456"
      And heuristic impl "beam-v1" and rivalry leaderPull 2, shareForce 1, attackOdds true
      When the log is exported
      Then build is "abc123def456"
      And heuristic.impl is "beam-v1"
      And heuristic.rivalry is leaderPull 2, shareForce 1, attackOdds true

  Rule: The summary cut count is the events

    Scenario: summary.cuts equals the trailCut events in the log
      Given the stored summary.cuts is 33
      And the log has fewer than 10 moves
      And the stored steps, endTurns, closes and firstCloseAt are not zero
      When the log is exported
      Then summary.cuts equals the number of trailCut events in log
      And that number is not 33
      And summary.steps, summary.endTurns, summary.closes and summary.firstCloseAt are the stored values

    Scenario: turns, winner and activePlayer come from the replay
      Given the logged moves include 3 endTurn moves
      And the rules argument ends the replay with winner B and activePlayer C
      When the log is exported
      Then turns is 3
      And winner is "B"
      And activePlayer is "C"
      And exportedAt is the export clock as ISO
      And startedAt is the log's startedAt
