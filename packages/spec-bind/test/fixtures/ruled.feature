Feature: Bind witness

  Background:
    Given a fixture board

  Rule: A step is bound

    Scenario: The happy path
      When the player steps
      Then the head moved

    Scenario Outline: A count at the boundary
      When the count is <count>
      Then the result is <result>

      Examples:
        | count | result |
        | 1     | ok     |
        | 2     | full   |
