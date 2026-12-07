# language: en
# Overview: docs/spec/phone-viewport/phone-viewport.md
# Report — the game shrank into a corner, and a signed-out game did nothing

Feature: The page stays one screen wide, and a signed-out game offers sign-in
  As a player on a phone
  I want the game to stay full size and tell me when I am signed out
  So that an expired session is a visible, fixable state

  Rule: The page is no wider than the viewport (D1)

    Scenario: A body-level element offset far to the right does not widen the page
      Given a script appends an absolutely positioned element to the body with right -10000px
      When the page width is read
      Then it equals the viewport width

  Rule: A signed-out online game shows the sign-in prompt (D2)

    Scenario: An online game while signed out shows the prompt under the action row
      Given an online game is open and the player is signed out
      When the HUD renders
      Then it shows the signed-out sentence, a Sign in with Google button and the chooser slot
      And they come after the action row and before the game name

    Scenario: An expired session says so
      Given an online game is open and the session expired
      When the sign-in sentence is read
      Then it is the session-expired sentence

  Rule: A refusal is not below the fold (D3)

    Scenario: The refusal line comes before the turn banner
      Given a refusal note
      When the HUD renders
      Then the refusal line comes before the turn banner
