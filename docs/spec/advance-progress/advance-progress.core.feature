# language: en
# Advance-progress core scenarios. Overview: ./advance-progress.md

Feature: An advance that outlives its invocation still makes progress
  As the server
  I want every finished heuristic turn persisted before the next one starts
  So that a Lambda timeout discards nothing that was already played

  Background:
    Given a started game whose active seats are heuristic seats followed by a human seat
    And the store leaf is the probed object store the handlers persist through

  Rule: A completed heuristic turn is durable before the next seat plays

    Scenario: The heal checkpoints after each completed heuristic turn
      Given two heuristic seats are to play before the human seat's turn
      When a member reads the game
      Then the state is written at the new version more than once, once per completed heuristic turn
      And every write carries that same version
      And the served state is the position after both heuristic turns
      And each server move is logged once, stamped with the new version
      And the humans are woken once, after the last write

    Scenario: A browser move checkpoints the heuristic turns after it
      Given the human seat submits a legal move at the current version
      When the move is posted
      Then the answer is 200 with the next version, a single version step from the submitted one
      And the state is written at that version more than once, once per completed heuristic turn after the human move
      And the human move and every server move are logged once, stamped with that version
      And the humans are woken once

    Scenario: An agent move checkpoints and writes its reply line once
      Given an agent seat applies its moves and ends its turn, with heuristic seats after it
      When the agent move is called
      Then the answer reports the move applied at the next version
      And the state is written at that version more than once, once per completed heuristic turn
      And the reply line appears exactly once in the log, written by the first write of the request
      And the bound humans are pinged once

  Rule: A lost invocation loses nothing finished

    Scenario: A kill after a checkpoint resumes from the checkpoint, without replaying it
      Given the first heuristic seat's turn completes and is checkpointed
      And the heuristic then fails the request the way a killed invocation would
      When the game is read again with a working heuristic
      Then the first seat's moves are in the log exactly once, from the failed request
      And the advance continues from the checkpointed position to the human seat
      And no move is applied twice across the two requests

    Scenario: A checkpointed submit retried by its owner is a duplicate
      Given a browser move and the heuristic turn after it were checkpointed with its submit id
      And the request was then lost before its answer
      When the same move is posted again with the same submit id
      Then the answer is 200 naming the version the lost request produced, marked duplicate
      And the move is logged once

  Rule: The gate ends a turn it cannot afford to start

    Scenario: Below the reserve the seat's turn ends and the next read continues past it
      Given remaining time reads below the reserve at a heuristic seat
      When the game is read
      Then the heuristic is not called for that seat
      And the log holds a server end-turn for that seat, stamped with the new version
      And the following seats are not played by this request
      And the persisted position has the next seat active
      When the game is read again with the reserve restored
      Then the advance plays on from the next seat
