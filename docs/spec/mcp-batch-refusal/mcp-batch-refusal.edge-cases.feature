# language: en
# Overview: docs/spec/mcp-batch-refusal/mcp-batch-refusal.md

Feature: Refused-batch detail — boundaries, hostile input, interactions
  As an agent that sends odd or long replies
  I want exact, bounded, read-only refusal detail
  So that no input can break, flood, or change the game through an error path

  Background:
    Given the generated tiling behind GeometryPort and the pure RulesPort
    And it is seat B's turn, B is an agent seat
    # Tags: @option-a / @option-b depend on open decision 1.
    # @d2-ignore / @d2-refuse depend on open decision 2.

  Rule: Naming is exact at the edges

    Scenario: E1 the last entry is the refused one
      Given a reply of 4 entries where entries 0 to 2 are legal and entry 3 is not
      Then the refusal names entry 3 of 4
      And entries 0-2 are described by the outcome sentence of the chosen option

    Scenario: E2 hostile or very long ids are clipped and stay on one line
      Given a step object whose from, exit and engine reason contain more than the id cap and contain CR, LF and a quote
      When the refusal is built
      Then the echoed ids are clipped to REFUSAL_ID_CAP and end with "…"
      And the reason is at most REFUSAL_TEXT_CAP characters
      And the reason contains no CR or LF
      And the result is valid JSON

    Scenario: E3 a negative row is unknown
      When B replies with moves [-1]
      Then the code is "unknown_row"
      And the reason names row -1 and the valid row range

    Scenario: E4 a foreign arrow id is rejected with the engine's text
      When B replies with a step object whose from is not an arrow of the tiling
      Then the code is "rejected"
      And the reason is the engine's "not an arrow of this tiling: <id>", clipped

    Scenario: E5 only the first refusal is reported
      Given entries 2 and 4 would both be refused
      When B replies
      Then the refusal names entry 2
      And entry 4 is not tried and is not mentioned

    Scenario: E6 a step object never gets the row hint
      Given entry 1 is a step object that is refused
      Then the refusal has no hint

  Rule: A step after the deciding entry (open decision 2)

    @d2-ignore
    Scenario: E7i entries after a game-deciding entry are ignored
      Given entry 1 captures the last enemy territory and wins the game
      And entry 2 is any step
      When B replies with moves [0, 1, 2]
      Then the game is won and the reply finishes as a win with the summary
      And no refusal is reported for entry 2

    @d2-refuse
    Scenario: E7r entries after a game-deciding entry are refused as match_over
      Given entry 1 wins the game and entry 2 is any step
      When B replies with moves [0, 1, 2]
      Then the refusal names entry 2 of 3
      And the code is "match_over"
      And the outcome follows the open decision 1 option

  Rule: endTurn is never honoured past a refusal

    @option-a
    Scenario: E8a atomic: a refused reply with endTurn true does not end the turn
      Given a reply with endTurn true and entry 1 refused
      Then the active seat is still B
      And the stored version is unchanged

    @option-b
    Scenario: E8b prefix: a refused reply with endTurn true applies the prefix and does not end the turn
      Given a reply with endTurn true, entry 0 legal and entry 1 refused
      And a legal step remains after entry 0
      Then entry 0 is applied and the active seat is still B
      And the sentence ends with "endTurn was not honoured."

    @option-b
    Scenario: E9 prefix that leaves no legal step passes the turn with the detail
      Given entry 0 uses the last step B has and entry 1 is refused
      When B calls move
      Then the turn ends as on a normal finishing move, with "stop" true and no offer
      And the "refused" field is present with "applied" 1

    @option-b
    Scenario: E10 a lost conditional write answers as today and carries no refusal
      Given a reply with a nonempty legal prefix and a refused entry
      And the conditional write loses the race
      Then the answer is the error "the position changed; observe and try once"
      And nothing was written

  Rule: Existing answers keep their precedence and shape

    Scenario: E11 not your turn is decided before any entry is looked at
      Given it is not B's turn
      When B calls move with an entry that would be refused
      Then the answer is stop true with reason "not-your-turn"
      And there is no refusal detail

    Scenario: E12 a finished game is decided before any entry is looked at
      Given the game has a winner
      When B calls move
      Then the answer is stop true with reason "game-over" and the summary
      And there is no refusal detail

    Scenario: E13 empty moves with endTurn false stays a no-op
      Given a legal step remains
      When B calls move with moves [] and endTurn false
      Then the answer is the current offer, unchanged version
      And there is no refusal detail

    Scenario: E14 a malformed reply is still "reply is not usable"
      When B calls move with a step object whose count is 0
      Then the answer is the error "reply is not usable" with stop false
      And there is no refusal detail

  Rule: BYOK refusal lines follow the latest reply only

    Scenario: E15 a clean reply clears the line, a second refusal replaces it
      Given a BYOK seat-turn with three completions
      And completion 1 had entry 2 refused, completion 2 had entry 0 refused after a nonempty prefix, completion 3 was clean
      Then the prompt for completion 2 shows only completion 1's refusal
      And the prompt for completion 3 shows only completion 2's refusal
      And no prompt after a clean reply shows a "Your last reply:" line

  Rule: The explainer is a pure read

    Scenario Outline: E16 a step is reported refused iff it is not offered
      Given a position and the step <step>
      When explainRefusal and rules.apply are asked about it
      Then the step is "rejected" or "not_offered" iff it is not in rules.legalMoves
      And rules.apply throws iff it is not in rules.legalMoves

      Examples:
        | step                                                    |
        | every offered step                                      |
        | every offered step with count + 1                       |
        | every arrow pair of the offer with counts 1 to 4        |
        | a step on a group that has spent its allowance          |
        | a step by a lone head onto an enemy stack               |
        | a self-converting step onto enemy territory             |

    Scenario: E17 building a refusal writes nothing
      Given a store that counts writes
      When any refusal is built, including under option b before the commit
      Then the explainer performed no store write, no log append and no ping
      And the input state object is unchanged

  Rule: The batch rule is one text

    Scenario: E18 BATCH_RULE is the same constant and true of both seats
      Then the MCP "move" tool description and the BYOK user prompt both contain the identical BATCH_RULE
      And it says the first entry that is not legal stops the reply there and the answer names it and says what was applied
      And it no longer says the reply is spoiled
