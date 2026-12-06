# language: en
# Overview: docs/spec/heuristic-deny-close/heuristic-deny-close.md

Feature: Edge cases of valuing a denied close

  Background:
    Given the generated tiling behind GeometryPort and the pure RulesPort
    And BOT_DENY_CLOSE { weight: 0.5, delayOnly: 0.25 } unless a scenario says otherwise

  Rule: What is and is not relief

    Scenario: E1 a power-of-two stack that is close enough still closes after losing a head
      Given board G4, where A's 8-stack is 3 grain steps from home
      When B attacks -2,4,0 → -1,4,0 with count 1
      Then A keeps 7 heads, walks 3, reach 3, and denyCloseCredit is 0

    Scenario: E2 a chip trade against a stack with no trail is not a denial and is not forbidden
      Given board G9
      Then closeThreat for A is 0
      And step -2,4,0 → -1,4,0 count 1 is legal and annotateStep gives it no denies_close or delays_close tag
      And collectFindings holds no deny_close and no attack finding for it

    Scenario Outline: E3 a landing that wipes the threatening stack needs no race
      Given board G10
      When B attacks -2,5,0 → -1,5,0 with count <n>
      Then A has no tip afterwards, closeRelief lists A with delta 175 and followUp true
      And denyCloseCredit is 87.5
      And collectFindings keeps that step as a cut finding, not deny_close
      Examples:
        | n |
        | 1 |
        | 2 |
        | 3 |

    Scenario: E4 a cut that shrinks the close is a delay
      Given board G6
      When B cuts -2,5,0 → -1,5,0 with count 1
      Then closeRelief lists A with before 1175, after 400, delta 775, followUp false
      And denyCloseCredit is 96.875

    Scenario: E5 a relief against the leader without a follow-up stays a delay
      Given board G7
      When A attacks -2,2,0 → -1,2,1 with count 1
      Then closeRelief lists B with delta 775 and followUp false
      And denyCloseCredit is 0.5 × w(B) × 775 × 0.25 = 100.8255 within 1e-4
      And collectFindings holds no deny_close for that step

    Scenario: E6 two enemies relieved in one plan add up
      Given board G7
      When A plays -2,-2,0 → -1,-2,0 count 1 then -2,2,0 → -1,2,1 count 1
      Then denyCloseCredit from the start of the turn to that state is 652.3775 within 1e-4

    Scenario: E7 one enemy's threat is the max over its tips, not the sum
      Given board G1 plus an A 8-stack on -1,5,2
      When pendingCloses is read for A
      Then it holds two entries, -1,4,0 and -1,5,2, each with loot 750
      And closeThreat for A is 750

    Scenario: E8 a rising threat is not a negative credit
      Given board G1 and a copy where A's tip has 8 heads and its trail one more arrow -1,8,2
      When closeRelief is read from G1 to the copy
      Then it is empty and denyCloseCredit is 0

  Rule: Weights

    Scenario: E9 weight 0 is the pre-P114 seat
      Given board G1 with BOT_DENY_CLOSE.weight 0
      Then denyCloseCredit is 0 for every step
      And collectFindings holds no deny_close finding
      And chooseMove returns -2,4,0 → -1,4,2 count 1
      And chooseTurnBeam returns -2,4,0 → -1,4,0 ×1, -2,4,0 → -1,4,1 ×1, -1,4,1 → -2,5,0 ×2, endTurn

    Scenario: E10 delayOnly 0 removes the value of a bare delay only
      Given BOT_DENY_CLOSE { weight: 0.5, delayOnly: 0 }
      Then G1's attack is credited 375 and G11's attack 0

    Scenario: E11 in a two-seat game the enemy weighs 1
      Given board G1
      Then the leader weight used for A is 1 and the credit is 0.5 × 750

  Rule: The reading

    Scenario: E12 a seat with no trail, an empty trail, or no group on its trail is no threat
      Then closeThreat is 0 for A on G9, on G1 with A's trail set emptied, and on G1 with A's 4-stack removed

    Scenario: E13 my groups never change an enemy threat
      Given board G1
      When B's groups are removed
      Then closeThreat for A is still 750

    Scenario: E14 the tip's spent steps and merge override are ignored
      Given board G1 with A's tip at spent 3 and speedOverride 1
      Then closeThreat for A is still 750

    Scenario: E15 the credit of a state against itself is 0
      Then for every board G1…G11 and B1 denyCloseCredit(board, board) is 0 and closeRelief is empty

    Scenario: E16 two copies of a board with shuffled maps score bit-identically
      Given board G7 and a copy whose groups, trails, territory and spawners maps were inserted in reverse order
      Then pendingCloses, closeRelief and denyCloseCredit are identical (Object.is) for A's attack on C

  Rule: The search

    Scenario: E17 a denial survives every mission's step filter
      Given board G1, the origin findings of collectFindings, and a MissionContext for B
      When onMissionStep is read for the attack with missions ['bank'], ['cut'], ['intercept'], ['contest'] and ['deny'] in turn
      Then it returns true for each

    Scenario: E18 the readings apply no move
      Given a RulesPort that counts apply and legalMoves calls
      When collectFindings runs on G1 with weight 0.5 and again with weight 0
      Then both runs make the same number of apply and legalMoves calls

    Scenario Outline: E19 the power-of-two case emerges from the general reading
      Given a two-seat board, B to move, A a stack of <h> heads on the tip of the sweep trail for reach speed(<h>), B 2 on that row's attacker arrow
      When B attacks the tip with count 1
      Then the relief for A is <relief>
      Examples:
        | h  | relief |
        | 2  | yes    |
        | 3  | no     |
        | 4  | yes    |
        | 5  | no     |
        | 6  | no     |
        | 7  | no     |
        | 8  | yes    |
        | 9  | no     |
        | 10 | no     |
        | 11 | no     |
        | 12 | no     |
        | 13 | no     |
        | 14 | no     |
        | 15 | no     |
        | 16 | yes    |

  Rule: The stamp in saves and exports

    Scenario: E20 a P113 save without denyClose still parses and keeps its stamp
      Given a resume save whose heuristic is { impl: "beam-v1", rivalry: { 2, 1, true } } and no denyClose
      When parseResumeLog reads it
      Then heuristic is kept with impl and rivalry and has no denyClose

    Scenario: E21 a dirty denyClose is dropped, the rest of the stamp is kept
      Given a resume save whose heuristic.denyClose is { weight: "0.5", delayOnly: 0.25 }
      When parseResumeLog reads it
      Then heuristic keeps impl and rivalry and has no denyClose

    Scenario: E22 a new save round-trips denyClose
      Given a match log written with heuristicStamp() at the defaults
      When it is serialised and parsed back
      Then heuristic.denyClose is { weight: 0.5, delayOnly: 0.25 } and is a copy, not the BOT_DENY_CLOSE object
