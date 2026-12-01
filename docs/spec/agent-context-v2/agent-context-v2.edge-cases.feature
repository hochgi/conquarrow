Feature: Agent context v2 — edge cases (P108)

  Scenario: The agent's first turn shows everything so far
    Given the agent has not completed a turn yet
    Then the window is every recorded line

  Scenario: Mid-turn, the window still starts at the last completed turn
    Given the agent has applied one step of this turn
    Then the window starts at its previous turn and ends with this turn's step

  Scenario: Lines written before P107 are skipped
    Given a game whose early lines have no seat or events
    Then the window holds only the lines that have them

  Scenario: An empty window says so
    Given no recorded line
    Then the offer says "Since your last turn: nothing recorded yet."

  Scenario: A long run is capped
    Given a run with more than 12 printable events
    Then it prints 12 and "… +k more"

  Scenario: A name cannot add lines
    Given a seat name with a line break and 60 characters
    Then its row is one line and the name is cut to 40 characters

  Scenario: A step that loses its fight reads then=0
    Given a step into a stronger rival stack
    Then its row reads then=0

  Scenario: An agent on two chairs sees its other chair as also you
    Given Gilad's agent holds seats B and D
    Then on B's turn the offer reads D as "also you"

  Scenario: A malformed step makes the whole reply unusable
    Given the agent's reply names a step whose count is 0
    Then the door writes nothing and says the reply is not usable
    And the BYOK seat finishes the rest of the turn with greedy-v1 and keeps no step from that reply

  Scenario: An unknown row is a later failure, not a malformed reply
    Given the agent's reply is a usable batch whose only entry is not a row of the offer
    Then the door writes nothing and says the entry is unknown or illegal now
    And the BYOK seat finishes the rest of the turn with greedy-v1

  Scenario: A legal prefix then an illegal step is kept only by BYOK
    Given the agent's reply steps out legally and then names a step that is not legal there
    And a legal step still remains
    Then the door writes nothing
    And the BYOK seat keeps the first step, does not apply the second, ignores endTurn, and asks the model again
    And it does not fall back to greedy-v1

  Scenario: A legal prefix that leaves no step forces endTurn
    Given the agent's reply applies its last legal step and then names a step that is not legal
    Then the BYOK seat keeps that step, does not ask the model again, and ends the turn
    And it does not fall back to greedy-v1

  Scenario: A local game has no owner and no "also you"
    Given a local game with seats Player, BYOK LLM, AI and BYOK LLM
    When the second seat's BYOK model is offered its turn
    Then the humans read "Player <letter>" with no relation
    And only the offered seat reads "(you)"; the other BYOK seat reads "Agent" with no relation
    And the offer never contains "(your owner)" or "(also you)"
