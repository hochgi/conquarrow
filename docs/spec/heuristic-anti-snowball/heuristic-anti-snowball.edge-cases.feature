# language: en
# Overview: docs/spec/heuristic-anti-snowball/heuristic-anti-snowball.md

Feature: Edge cases of the heuristic seat's rivalry weights

  Background:
    Given the generated tiling behind GeometryPort and the pure RulesPort

  Scenario: E1 one live enemy weighs 1
    Given a game where A faces a single live enemy B, B far ahead
    When leaderWeights is read for A
    Then B's weight is 1

  Scenario: E2 an enemy with no material weighs 1 and is not in the mean
    Given A, B, C and D where D holds no heads, territory or shares
    When leaderWeights is read for A
    Then D's weight is 1 and B's and C's weights sum to 2

  Scenario: E3 the seat's own material never moves a weight
    Given A, B and C
    When A's material grows
    Then B's and C's weights are unchanged

  Scenario: E4 equal enemies all weigh 1
    Given A, B and C with B and C holding equal material
    Then B and C each weigh 1

  Scenario: E5 leaderPull 0 weighs everyone 1
    Given A, B and C with B ahead
    When leaderWeights is read with leaderPull 0
    Then B and C each weigh 1

  Scenario: E6 spawners of force 0 value a share at 1
    Given a board whose only spawner has force 0 and A owns one of its borders
    Then A's share value is 1

  Scenario: E7 a doubly fed arrow counts once per spawner
    Given an arrow on the border of two spawners, owned by A
    Then A's share value counts that arrow once for each spawner

  Scenario: E8 the legacy rivalry is the pre-P110 seat
    Given rivalry { leaderPull: 0, shareForce: 0, attackOdds: false }
    Then evaluate equals its pre-P85 recorded value at every P85 fixture
    And an attack that loses the fight is an attack finding again, with reward 55

  Scenario: E10 share values are keyed by exactly the seats
    Given any board
    Then shareValues has one entry per seat in state.players, in that order, and no other key

  Scenario: E9 a cut of several trails pays the heaviest victim's weight
    Given a step of A that shortens both B's and C's trails, B leading
    Then the cut's reward is 70 × B's weight

  Scenario: E11 two copies of one board score bit-identically
    Given the same spawners inserted into the state's map in two different orders
    Then shareValues returns the same numbers, bit for bit, walking spawners by vertex id

  Scenario: E12 enemyTotals weighs each enemy and skips the seat itself
    Given heads, territory, trail and share value for A, B, C and D, and weights B 2, C 1/2, D absent
    Then enemyTotals for A is each enemy's amount times its weight (absent = 1), and A's own amounts count nowhere

  Scenario: E13 a step onto the seat's own stack is never an attack
    Given A steps onto its own stack
    Then no attack finding names that step
