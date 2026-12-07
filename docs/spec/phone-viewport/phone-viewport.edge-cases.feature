# language: en
# Overview: docs/spec/phone-viewport/phone-viewport.md

Feature: Edge cases of the sign-in prompt and the locked press

  Rule: Only a signed-out online game asks for sign-in (D2)

    Scenario Outline: The sentence by state
      Given online is <online>, signed in is <signedIn>, session expired is <expired>
      When the sign-in sentence is read
      Then it is <sentence>

      Examples:
        | online | signedIn | expired | sentence       |
        | false  | false    | false   | absent         |
        | false  | false    | true    | absent         |
        | true   | true     | false   | absent         |
        | true   | true     | true    | absent         |
        | true   | false    | false   | signed out     |
        | true   | false    | true    | session expired |

    Scenario: A signed-in or local HUD has no prompt and no chooser slot
      Given no sign-in prompt is passed
      When the HUD renders
      Then the markup has no chooser slot and no Sign in button

  Rule: A locked press names a held submit (D4)

    Scenario Outline: The note by lock cause
      Given submitting is <submitting> and a submit is pending is <pending>
      When End turn or Next stack is pressed on a locked board
      Then the note is <note>

      Examples:
        | submitting | pending | note    |
        | false      | true    | held    |
        | true       | true    | absent  |
        | false      | false   | absent  |
        | true       | false   | absent  |
