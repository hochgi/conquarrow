# language: en
# Advance-progress edge cases. Overview: ./advance-progress.md

Feature: Advance progress at its boundaries
  As the server
  I want the gate, the checkpoints and the lost races to behave at their edges
  So that no boundary reintroduces a stuck game

  Background:
    Given a started game with heuristic seats in the turn order
    And the store leaf is the probed object store the handlers persist through

  Rule: The reserve boundary

    Scenario Outline: Remaining time around the reserve
      Given remaining time reads <remaining> when the heuristic seat is to move
      When the game is read
      Then the heuristic is <called> for that seat
      And the seat's turn <ending> in this request

      Examples:
        | remaining             | called   | ending |
        | one ms below ADVANCE_BUDGET_MS | is not | ends   |
        | exactly ADVANCE_BUDGET_MS      | is     | plays  |
        | one ms above ADVANCE_BUDGET_MS | is     | plays  |

  Rule: The gate mid-turn and beside pass-only seats

    Scenario: The gate trips part-way through a heuristic turn
      Given remaining time starts above the reserve and drops below it after some of the seat's choices
      When the game is read
      Then the seat's choices made so far stay in the log
      And a server end-turn for the seat follows them, stamped with the new version
      And the advance stops there
      And the next read continues with the following seat

    Scenario: A pass-only seat is passed before the gate is consulted
      Given a pass-only seat sits between the current position and a heuristic seat
      And remaining time reads below the reserve
      When the game is read
      Then the pass-only seat's server end-turn is logged
      And the heuristic seat's turn is ended by the gate without a heuristic call
      And the position is persisted with the seat after it active

    Scenario: No remaining-time leaf means no gate
      Given the deps carry no remainingMs
      When a heuristic seat is advanced past the elapsed budget between moves
      Then the elapsed budget alone stops the advance, mid-turn if that is where it falls
      And no fail-safe end-turn is logged for the seat

  Rule: Lost races and storage failures at a checkpoint

    Scenario: A checkpoint that loses its conditional write serves the winner
      Given another writer publishes a new version while the heal is advancing
      And the heal's checkpoint write loses the race
      When the game is read
      Then the answer serves the winning writer's position
      And no further write is made by the losing request
      And no wake is sent by the losing request

    Scenario: A browser move whose checkpoint loses its race answers stale or duplicate
      Given another writer publishes a new version before the move's first checkpoint
      When the move is posted
      Then the answer is the lost-race answer for that submit, duplicate when the winner is this very submit and stale otherwise
      And the move is logged at most once across both writers' versions

    Scenario: A storage failure at a checkpoint fails the request but keeps earlier checkpoints
      Given the first heuristic turn is checkpointed
      And the store then fails a later checkpoint write with a non-race error
      When the game is read
      Then the request fails without a served position
      And the store still holds the first checkpointed position at the target version
      And a later read continues from it

  Rule: Completed turns checkpoint

    Scenario: A heuristic seat that runs out of steps mid-turn checkpoints before the next seat plays
      Given a heuristic seat makes choices and is then left with no legal step
      When the game is read
      Then the server end-turn for that seat is logged after its choices
      And that completed turn is checkpointed before the next seat plays

  Rule: Openings and turn limits use the same driver

    Scenario: An opening whose first seat is heuristic checkpoints like a heal
      Given a game is started with a heuristic seat first in the order and further heuristic seats after it
      When the game is materialised by its first read
      Then the opening state is persisted at version 0 with the completed turns' moves logged once each
      And the served position is after those turns

    Scenario: The forced end-turn at the per-turn move limit completes a turn
      Given a heuristic seat's choices reach the per-turn limit inside one advance
      When the game is read
      Then its forced server end-turn is logged
      And that completed turn is checkpointed before the next seat plays
