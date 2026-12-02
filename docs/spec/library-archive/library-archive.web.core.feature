# language: en
# Overview: docs/spec/library-archive/library-archive.md
# Packet P112 — web (packages/web)

Feature: The lobby's Archived section
  As a player in the browser
  I want old finished games one tap away
  So that I can still replay them

  Scenario: The counts carry archived
    Given the server answers /my-games with counts archived 4
    Then the library's counts.archived is 4

  Scenario: Archived is listed between Finished and Hidden, only when it has games
    Given counts archived 4 and hidden 1
    Then the sections are Your turn, Waiting, Finished, Archived (4), Hidden (1)
    And with archived 0 there is no Archived section

  Scenario: Archived is collapsed and loads on tap
    Given counts archived 4 and no archived row held
    When the player asks for more archived games
    Then the adapter gets section archived from offset 0
    And archivedGames holds the 4 rows

  Scenario: Show more appends the next archived page
    Given 10 archived rows held of 12
    When the player asks for more archived games
    Then the adapter gets section archived from offset 10
    And archivedGames holds 12 rows

  Scenario: Hiding an archived game reloads the archived rows
    Given the archived rows are loaded
    When the player hides one of them
    Then the adapter posts hide, gets the library, and gets section archived from offset 0

  Scenario: An archived row opens like a finished row
    Given an archived row is shown
    Then it has the same title, seat chips, turns line and winner line as a finished row
