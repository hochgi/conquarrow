# language: en
# Overview: docs/spec/library-archive/library-archive.md
# Packet P112 — server edge cases

Feature: The archive rule's boundaries
  As the server
  I want the age and rank boundaries exact
  So that a game is never archived a moment early

  Background:
    Given the policy keepRecent 10 and archiveDays 30
    And the server clock is 2026-12-02T00:00:00Z

  Rule: The age boundary is inclusive (D2)

    Scenario: Activity exactly 30 days ago stays
      Given Alice has 11 finished games and the oldest was last active exactly 30 days ago
      When Alice gets /my-games
      Then counts.archived is 0

    Scenario: Activity 30 days and one millisecond ago is archived
      Given Alice has 11 finished games and the oldest was last active 30 days and 1 ms ago
      When Alice gets /my-games
      Then counts.archived is 1

  Rule: The rank boundary (D2)

    Scenario: The 10th newest stays and the 11th goes
      Given Alice has 11 finished games, all 40 or more days old
      When Alice gets /my-games
      Then the 11th newest is archived and the 10th is not

    Scenario: keepRecent 0 keeps nothing by rank
      Given the policy keepRecent 0 and archiveDays 30
      And Alice has a finished game last active 31 days ago and one last active 1 day ago
      When Alice gets /my-games
      Then only the old one is archived

    Scenario: archiveDays 0 keeps only activity at or after now
      Given the policy keepRecent 0 and archiveDays 0
      And Alice has finished games last active now and 1 ms ago
      When Alice gets /my-games
      Then only the 1 ms old one is archived

  Rule: Dates (D2)

    Scenario: startedAt stands in for a missing lastActivityAt
      Given Alice has 11 finished games and the oldest has only startedAt 40 days ago
      When Alice gets /my-games
      Then that game is archived

    Scenario: An undated game outside the newest 10 is archived
      Given Alice has 10 dated finished games and one with no date at all
      When Alice gets /my-games
      Then the undated game is archived

    Scenario: An unparseable activity time counts as undated
      Given a finished row outside the newest keepRecent whose lastActivityAt is "not a date"
      When the rows are marked
      Then it is archived (the server only writes ISO times, so this guards a hand-edited meta)

    Scenario: An activity time in the future is not old
      Given Alice has 10 recent finished games and one last active 5 days from now
      When Alice gets /my-games
      Then counts.archived is 0

  Rule: The policy values (D1)

    Scenario Outline: A bad value reads as the default
      Given the environment <name> is "<value>"
      Then readEntryEnv answers the default for that value

      Examples:
        | name                | value |
        | LIBRARY_KEEP_RECENT | -1    |
        | LIBRARY_KEEP_RECENT | 2.5   |
        | LIBRARY_KEEP_RECENT | ten   |
        | LIBRARY_KEEP_RECENT |       |
        | LIBRARY_ARCHIVE_DAYS | 1e3  |
        | LIBRARY_ARCHIVE_DAYS | 30d  |

    Scenario: Zero is a value, not a default
      Given the environment LIBRARY_KEEP_RECENT is "0" and LIBRARY_ARCHIVE_DAYS is "0"
      Then readEntryEnv answers keepRecent 0 and archiveDays 0

  Rule: Paging (D3)

    Scenario: An invalid archived page is refused
      When Alice gets /my-games?section=archived&offset=-1
      Then the answer is 422

    Scenario: The listing writes nothing and wakes no one
      Given Alice has an archived game
      When Alice gets /my-games
      Then the store holds the same objects as before, but for Alice's profile
      And no connection was sent a message
