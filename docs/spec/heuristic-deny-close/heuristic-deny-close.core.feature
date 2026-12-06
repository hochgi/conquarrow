# language: en
# Overview: docs/spec/heuristic-deny-close/heuristic-deny-close.md
# Adapter only — how the heuristic seat values stopping an enemy's next-turn close, not a game rule.
# Boards G1…G11 and B1 are the overview's Fixtures table (literal arrow ids, prefix tiling:a: dropped).

Feature: The heuristic seat values denying an enemy close
  As a heuristic seat facing an enemy stack that can close next turn
  I want a step that takes that close away to score by the land it saves
  So that a losing attack that buys the turn to cut is played, and losing attacks are never forbidden

  Background:
    Given the generated tiling behind GeometryPort and the pure RulesPort
    And BOT_RIVALRY { leaderPull: 2, shareForce: 1, attackOdds: true }
    And BOT_DENY_CLOSE { weight: 0.5, delayOnly: 0.25 }

  Rule: An enemy close that can land next turn is a threat worth its loot

    Scenario: C1 a 4-stack three grain steps from home is a pending close worth 750
      Given board G1
      When pendingCloses is read for seat A
      Then it holds exactly one entry: tip -1,4,0, heads 4, allowance 3, reach 3, arrows 6, shares 3, loot 750
      And closeThreat for A is 750

    Scenario: C2 a tip whose reach exceeds its allowance is no threat
      Given board G5, where A's 4-stack is 4 grain steps from home and walks 3
      When closeThreat is read for seat A
      Then it is 0
      And no offer row on G5 carries a denies_close or delays_close tag

  Rule: A losing attack that costs a power-of-two stack its step relieves the threat (Gilad's example)

    Scenario: C3 one head lost against a 4-stack stops its close and sets up the cut
      Given board G1
      When B attacks -2,4,0 → -1,4,0 with count 1
      Then the fight leaves A 3 heads on -1,4,0 and B 1 head on -2,4,0
      And closeRelief for B lists A with before 750, after 0, delta 750, followUp true
      And denyCloseCredit is 375

    Scenario: C4 the playtest's 1 v 16 is the same reading
      Given board G2
      When B attacks -2,10,0 → -1,10,0 with count 1
      Then A keeps 15 heads, walks 4, and needs 5
      And denyCloseCredit is 112.5

    Scenario: C5 against a stack that is not a power of two the same attack relieves nothing
      Given board G3, where A's stack has 6 heads
      When B attacks -2,4,0 → -1,4,0 with count 1
      Then A keeps 5 heads and still walks 3 to a reach of 3
      And closeRelief for B is empty and denyCloseCredit is 0

  Rule: Without a follow-up a denial is only a delay

    Scenario: C6 a delay with no way to reach the trail is worth delayOnly of a denial
      Given board G11, which is G1 without B's head on -1,4,1
      When B attacks -2,4,0 → -1,4,0 with count 1
      Then closeRelief lists A with delta 750 and followUp false
      And denyCloseCredit is 0.5 × 1 × 750 × 0.25 = 93.75
      And isDenial of that relief is false

  Rule: A denial is a finding, ranked after a close, a share and a cut

    Scenario: C7 the attack in G1 is a deny_close finding
      When collectFindings is read for B on board G1
      Then it holds a deny_close finding for -2,4,0 → -1,4,0 count 1 with reward 375 and cost 1
      And no attack finding for that step

    Scenario: C8 the greedy chooser plays the denial
      When chooseMove is read for B on board G1
      Then it returns step -2,4,0 → -1,4,0 count 1
      # pre-P114: -2,4,0 → -1,4,2 count 1 (approach_spawner)

    Scenario: C9 a cut still comes first
      Given board G6, with a cut -2,5,0 → -1,5,0 and an attack -2,5,0 → -1,5,2 that denies with a follow-up
      When collectFindings and chooseMove are read for B
      Then the cut steps are cut findings and the attack is a deny_close finding with reward 587.5
      And chooseMove returns the cut -2,5,0 → -1,5,0 count 1

    Scenario: C10 between two threats the denial with the follow-up wins
      Given board G7 with three seats, A to move, B and C each threatening a close
      When collectFindings and chooseMove are read for A
      Then exactly one deny_close finding exists, for -2,-2,0 → -1,-2,0 count 1, reward 551.5521 within 1e-4
      And chooseMove returns that step
      # B leads (w 1.0408 vs 0.9592), but C's close is bigger and only C's trail is reachable in time

    Scenario: C11 my own close comes before a denial
      Given board G8, where B can close its own trail with 4,-4,0 → 5,-4,2 and deny as in G1
      When collectFindings and chooseMove are read for B
      Then findings hold a close for 4,-4,0 → 5,-4,2 and a deny_close for -2,4,0 → -1,4,0
      And chooseMove returns the close

  Rule: The live seat's search adds the credit to its terminals

    Scenario: C12 the beam plays Gilad's denial when the follow-up is there
      Given board B1
      When chooseTurnBeam is read for B
      Then the plan contains step -2,4,0 → -1,4,0 count 1
      # pre-P114: -2,4,0 → -1,4,2 ×2, -1,4,2 → -1,3,0 ×2, endTurn

  Rule: A playtest log says which weights were played

    Scenario: C13 the heuristic stamp carries denyClose
      When heuristicStamp() is read with the defaults
      Then it is { impl: "beam-v1", rivalry: { leaderPull: 2, shareForce: 1, attackOdds: true }, denyClose: { weight: 0.5, delayOnly: 0.25 } }
      And a local v2 export of a match started with it has heuristic.denyClose { weight: 0.5, delayOnly: 0.25 }
