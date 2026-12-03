# language: en
# Overview: docs/spec/library-archive/library-archive.md
# Packet P112 — web edge cases

Feature: Archived section edges
  As the lobby
  I want malformed or missing answers handled
  So that the archive never breaks My games

  Scenario: A body without counts.archived counts none
    Given the server answers /my-games with counts that have no archived
    Then counts.archived is 0

  Scenario: A page for another section is ignored
    Given the player asks for archived games
    And the server answers a page whose section is finished
    Then archivedGames stays empty

  Scenario: A failed archived page keeps what is held
    Given 10 archived rows held
    When the archived page answers 500
    Then archivedGames still holds the 10 rows

  Scenario: A delete reloads the archived rows that were held
    Given the archived rows are loaded
    When the player deletes one of them
    Then the adapter posts delete, gets the library, and gets section archived from offset 0
    And archivedGames no longer holds it

  Scenario: A library wake that deleted a game removes it from the archived rows held
    Given the archived rows are loaded
    When a libraryChanged wake with change "deleted" arrives for one of them
    Then archivedGames no longer holds it

  Scenario: Signing out clears the archived rows
    Given the archived rows are loaded
    When the session is cleared
    Then archivedGames is empty
