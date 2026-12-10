# language: en
# Overview: docs/spec/mcp-batch-refusal/mcp-batch-refusal.md

Feature: A refused agent batch names the entry, the reason, and what was applied
  As an agent (MCP or BYOK) whose reply had an entry that did not apply
  I want to know which entry failed, why, and what the server did with the rest
  So that I fix one entry instead of guessing and re-observing

  Background:
    Given the generated tiling behind GeometryPort and the pure RulesPort
    And it is seat B's turn, B is an agent seat, and B has a legal offer of step rows
    And the reply is {"moves": [...], "endTurn": false} unless a scenario says otherwise
    # MCP is atomic (decided 2026-12-10, Gilad). BYOK keeps its legal prefix.

  Rule: The first entry that does not apply is named

    Scenario: C1 an integer that is not a row of the offer is unknown_row
      Given the offer has rows 0 to 9 and row 10 is endTurn
      When B replies with moves [99]
      Then the refusal names entry 0 of 1
      And it echoes the submitted entry 99
      And the code is "unknown_row"
      And the reason is "row 99 is not in the offer (rows 0-9)"
      And no step is shown for the entry

    Scenario: C2 a stale row after an earlier step is rejected with the engine's reason and a hint
      Given row 3 is a step by a stack whose allowance is 1
      And row 7 is another step by the same stack
      When B replies with moves [3, 7]
      Then row 3 applies
      And the refusal names entry 1 of 2
      And the code is "rejected"
      And the reason is the engine's verbatim `ContractViolation` message for why row 7 is not legal now, clipped
      And the step shown is row 7's from, exit and count
      And a hint says rows keep the numbers of the offer B answered and entries 0-0 did not renumber them

    Scenario: C3 a step object from where a stack landed, over its allowance, is rejected
      Given row 3 steps a stack onto arrow X
      When B replies with moves [3, {"from": X, "exit": Y, "count": 1}]
      And the stack on X has no steps left
      Then the refusal names entry 1 of 2
      And the code is "rejected"
      And the submitted entry is shown as a step object
      And no hint is shown because the entry is not an integer

    Scenario: C4 the endTurn row is not a step
      Given row 10 is the endTurn row
      When B replies with moves [10] and endTurn false
      Then the refusal names entry 0 of 1
      And the code is "end_turn_row"
      And the reason says to send endTurn:true instead of a row

    Scenario: C5 the first entry itself is refused
      Given row 3 is not legal now
      When B replies with moves [3, 4]
      Then the refusal names entry 0 of 2
      And no hint is shown because the entry index is 0
      And entry 1 is neither applied nor reported

    Scenario: C6 a lone head that attacks gets the engine's stay-behind reason
      Given a stack of one head on arrow F with an enemy stack on exit E
      When B replies with a step object from F onto E with count 1
      Then the code is "rejected"
      And the reason is the engine's message "attack from F onto <owner> on E must leave at least one head behind (heads=1, count=1)"

  Rule: One builder, one sentence, for MCP and BYOK

    Scenario: C7 the MCP error text, the MCP detail, and the BYOK prompt line are one sentence
      Given the same position, the same refused entry, and the same outcome
      When the MCP door answers and the BYOK seat builds its next prompt
      Then the MCP "error" equals formatRefusal of the detail
      And the BYOK prompt has the line "Your last reply: " followed by the same sentence, except that the outcome clause is worded for that seat (BYOK prints no version)
      And both come from the same RefusalDetail

    Scenario: C8 BYOK with an empty prefix is not asked again and keeps the sentence in lastError
      Given a BYOK seat whose reply refuses at entry 0
      When the seat finishes the turn
      Then it falls back to the greedy heuristic for the rest of the seat-turn
      And it issues no further completion
      And lastError is the refusal sentence, not "illegal tail indices"

    Scenario: C13 BYOK with a nonempty prefix is re-prompted and told why
      Given a BYOK reply with entries 0 and 1 legal and entry 2 refused
      And legal steps remain after entry 1
      When the seat re-prompts
      Then entries 0 and 1 stay applied
      And the new prompt has the head line "Your last reply: entry 2 of <n> … is refused: …"
      And the line says entries 0-1 were applied
      And endTurn was ignored

  Rule: The refusal says what was applied

    Scenario: C9 MCP atomic: nothing is applied, even when earlier entries were legal
      Given a reply whose entry 2 is refused and whose entries 0 and 1 are legal
      When B calls move
      Then the tool answer is an error with stop false
      And the stored version is unchanged
      And the state and the log are unchanged
      And "refused.applied" is 0
      And the sentence ends "Nothing was applied; state and version are unchanged."
      And the result has no offer block

  Rule: Entries after an entry that ends the match are ignored on both seats (decided 2026-12-10)

    Scenario: C14 a self-win in the middle of a reply
      Given entry 1 captures the last enemy territory and B wins the match
      And entries 2 and 3 are further steps
      When B replies with its 4 entries on the MCP door or as a BYOK seat
      Then entries 0 and 1 are applied and the match is won by B
      And entries 2 and 3 are not tried, not applied and not refused
      And the result says "The match ended at entry 1 (B won). Entries 2-3 were ignored."
      And the result is not an error and has stop true and the summary

    Scenario: C15 a move that makes another player win
      Given B holds no territory but still has heads, so B is already lost by the predicate and the loss has not been resolved
      And only one other seat, D, is not lost
      And entry 0 is any step by B
      When B replies with entries 0, 1 and 2
      Then entry 0 is applied and the match is won by D
      And entries 1 and 2 are ignored
      And the result says "The match ended at entry 0 (D won). Entries 1-2 were ignored."

    Scenario: C16 the match ends at the first entry
      Given entry 0 ends the match
      And entries 1 and 2 follow
      When B replies
      Then entry 0 is applied and the match is over
      And entries 1 and 2 are ignored
      And the result says "The match ended at entry 0 (<winner> won). Entries 1-2 were ignored."

    Scenario: C17 the match ends at the last entry
      Given the last entry of a 3-entry reply ends the match
      When B replies
      Then all 3 entries are applied
      And the result has no match-ended note and no ignored entries

  Rule: Success paths do not change

    Scenario: C12 a fully legal reply carries no refusal anywhere
      Given a reply whose every entry applies
      When B calls move or a BYOK seat plays it
      Then there is no "refused" field
      And no head line starts with "Your last reply:"
      And the existing success answer is unchanged
