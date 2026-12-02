# language: en
# Overview: docs/spec/heuristic-anti-snowball/heuristic-anti-snowball.md
# Adapter only — how the live heuristic seat weighs enemies and shares, not a game rule

Feature: The heuristic seat resists the leader
  As a heuristic seat in a game of three or more
  I want to hurt whoever is ahead and to value fast spawners above slow ones
  So that a human who takes the lead meets pressure instead of a grind

  Background:
    Given the generated tiling behind GeometryPort and the pure RulesPort
    And BOT_RIVALRY { leaderPull: 2, shareForce: 1, attackOdds: true }

  Rule: A share is worth its spawner's force

    Scenario: C1 a border of a fast spawner outvalues a border of a slow one
      Given a board with one spawner of force 1/3 and one of force 1/12
      And seat A owns one border arrow of each spawner
      When shareValues is read
      Then A's share value is 1/3 ÷ mean + 1/12 ÷ mean, where mean is (1/3 + 1/12) / 2
      And with shareForce 0 A's share value is 2

  Rule: The leader weighs most

    Scenario: C2 the strongest of three live enemies carries the largest weight
      Given seats A, B, C and D, with B holding more material than C and D
      When leaderWeights is read for A
      Then B's weight is greater than 1 and C's and D's are less than 1
      And the three weights sum to 3

    Scenario: C3 evaluate prefers taking a head from the leader
      Given the same four seats
      When one head is removed from B in one copy of the board and from C in another
      Then evaluate for A scores the board where B lost the head higher

  Rule: Findings follow the leader and the fight

    Scenario: C4 cutting the leader's trail pays more than cutting a weaker trail
      Given a step of A that cuts B's trail and a step that cuts C's trail, B leading
      When collectFindings is read for A
      Then the cut of B's trail has the larger reward, 70 × B's weight

    Scenario: C5 an attack that loses is not a finding
      Given a step of A onto an enemy stack that wins the fight and another onto a bigger stack that only trades head for head
      When collectFindings is read for A
      Then only the winning step is an attack finding, with reward 55 × the defender's weight

    Scenario: C6 a fight that takes more heads than it costs is a finding even when it does not land
      Given A sends 2 heads onto an enemy stack of 3 and both stacks are wiped
      When collectFindings is read for A
      Then that step is an attack finding
      And sending 1 head onto the same stack, which costs one head each, is not
