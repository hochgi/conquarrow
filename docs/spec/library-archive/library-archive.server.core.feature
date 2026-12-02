# language: en
# Overview: docs/spec/library-archive/library-archive.md
# Packet P112 — server (packages/online-api)

Feature: Old finished games move to an Archived list
  As a player with a long history of games
  I want the lobby to show recent games and keep the old ones one tap away
  So that My games stays short and nothing is lost

  Background:
    Given the policy keepRecent 10 and archiveDays 30
    And the server clock is 2026-12-02T00:00:00Z

  Rule: A finished game that is neither recent nor within the days is archived (D2, D3)

    Scenario: A finished game older than 30 days outside the newest 10 is archived
      Given Alice has 12 finished games, the oldest two last active 40 and 41 days ago and the rest within a day
      When Alice gets /my-games
      Then games holds 10 finished rows
      And counts.finished is 10 and counts.archived is 2
      And neither old game is in games

    Scenario: One of the newest 10 stays even when it is old
      Given Alice has 3 finished games, all last active 100 days ago
      When Alice gets /my-games
      Then games holds all 3 and counts.archived is 0

    Scenario: A game within 30 days stays even when it is outside the newest 10
      Given Alice has 12 finished games, all last active within the last 29 days
      When Alice gets /my-games
      Then counts.finished is 12 and counts.archived is 0

    Scenario: A game that is still being played is never archived
      Given Alice has a waiting game and a your-turn game, both last active 90 days ago
      And Alice has 10 newer finished games
      When Alice gets /my-games
      Then both games are in games and counts.archived is 0

  Rule: The Archived list is paged and opens games (D3)

    Scenario: The archived section pages in listing order
      Given Alice has 10 recent and 12 archived finished games
      When Alice gets /my-games?section=archived&offset=10&limit=10
      Then the answer is 200 with total 12 and the 2 oldest archived games, newest first

    Scenario: The finished section holds no archived row
      Given Alice has 10 recent and 3 archived finished games
      When Alice gets /my-games?section=finished&offset=0&limit=50
      Then it holds the 10 recent games and total 10

    Scenario: An archived game opens and exports as any finished game
      Given Alice has an archived game that was really played
      When Alice gets the game and its export
      Then both answer 200

  Rule: Hide and archive are independent (D2)

    Scenario: A hidden game is in Hidden only
      Given Alice has 11 finished games and hides the 5th newest
      When Alice gets /my-games
      Then counts is finished 10, archived 0, hidden 1

    Scenario: Unhiding returns an old game to Archived
      Given Alice has 10 recent finished games and one 60 days old that she hid
      When Alice unhides it
      Then counts.archived is 1 and counts.hidden is 0

  Rule: Archive is per caller (D2)

    Scenario: Two members see their own split
      Given Alice and Bob share 11 finished games and Bob has hidden the 3 newest
      When each gets /my-games
      Then Alice's counts.archived is 1 and Bob's is 0

  Rule: The policy is configuration (D1)

    Scenario: A policy of keepRecent 1 and archiveDays 1 archives sooner
      Given the policy keepRecent 1 and archiveDays 1
      And Alice has 3 finished games, last active 2, 3 and 4 days ago
      When Alice gets /my-games
      Then counts.finished is 1 and counts.archived is 2

    Scenario: The Lambda environment sets the policy
      Given the environment LIBRARY_KEEP_RECENT 3 and LIBRARY_ARCHIVE_DAYS 7
      Then readEntryEnv answers the policy keepRecent 3 and archiveDays 7
