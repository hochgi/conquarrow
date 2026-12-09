# language: en
# Overview: docs/spec/agent-offer-combat-owner/agent-offer-combat-owner.md

Feature: Agent offers name destination owner, combat outcome, and shared teaching
  As an MCP or BYOK agent reading a legal move
  I want destination ownership, combat result, and accurate teaching on the offer
  So that I need not guess combat arithmetic, land ownership, conversion, or legality

  Background:
    Given the generated tiling behind GeometryPort and the pure RulesPort
    And me is seat A
    And another seat is seat D

  Rule: Every legal step says who owns the destination arrow

    Scenario: C1 my-territory destination is mine
      Given a legal step whose destination territory owner is A
      When the step row is rendered
      Then it has tag "exit_owner=me"
      And it has tag "onto_home"
      And it does not have an "exit_owner=none" or "exit_owner=D" tag

    Scenario: C2 neutral destination is unclaimed
      Given a legal step whose destination has no territory owner
      When the step row is rendered
      Then it has tag "exit_owner=none"
      And it does not have "onto_home"
      And it does not print any enemy seat as destination owner

    Scenario: C3 enemy-territory destination names that seat
      Given a legal step whose destination territory owner is D
      When the step row is rendered
      Then it has tag "exit_owner=D"
      And it does not have "onto_home"
      And it does not print "exit_owner=me"

    Scenario: C4 destination owner is independent of what else sits there
      Given a legal step whose destination territory owner is D
      And destination holds a D stack
      When the step row is rendered
      Then it has tag "exit_owner=D"
      And it has tag "combat"
      And any cut or near-trail tag does not change "exit_owner=D"

    Scenario: C5 enemy-occupied destination on my territory stays mine
      Given a legal step whose destination territory owner is A
      And destination holds a D stack
      When the step row is rendered
      Then it has tag "exit_owner=me"
      And it has tag "combat"

  Rule: Every combat row says what the fight-to-wipe costs

    Scenario: C6 combat clause uses resolveBattle on a 2v3 attack
      Given a legal attack on a D stack with count 2
      And destination has 3 heads
      When the step row is rendered
      Then it has tag "combat"
      And it prints clause "combat=2v3 a-2 d-3 land=no"
      And `a-2` equals 2 - resolveBattle(2,3).aRem
      And `d-3` equals 3 - resolveBattle(2,3).dRem
      And `land=no` equals whether resolveBattle(2,3) lets the attacker land

    Scenario: C7 count-1 attack against a single defender kills it at no attacker cost
      Given a legal attack with count 1
      And source has at least one stay-behind head
      And destination D stack has 1 head
      When the step row is rendered
      Then it prints clause "combat=1v1 a-0 d-1 land=yes"
      And the attacker loses no heads
      And the defender loses one head
      And the attacker lands

    Scenario: C8 count-1 attack against a bigger defender trades one for one
      Given a legal attack with count 1
      And source has at least one stay-behind head
      And destination D stack has 3 heads
      When the step row is rendered
      Then it prints clause "combat=1v3 a-1 d-1 land=no"
      And the attacker loses one head
      And the defender loses one head
      And the attacker does not land

    Scenario: C9 equals favour the attacker in a round where A = D
      Given a legal attack with count 3
      And destination D stack has 3 heads
      When the step row is rendered
      Then it prints clause "combat=3v3 a-1 d-3 land=yes"

    Scenario: C10 non-combat rows have no combat preview
      Given a legal step whose destination holds no enemy group
      When the step row is rendered
      Then it does not have tag "combat"
      And it prints no "combat=" clause
      And it still prints one "exit_owner=" tag

  Rule: One shared teaching note reaches MCP and BYOK, with legend

    Scenario: C11 shared teaching covers combat, destination, entry, and conversion
      When AGENT_TEACHING_NOTE is read
      Then it says a lone head cannot attack
      And it says at least one head must stay on from
      And it says count-1 kills a single at no attacker cost when D=1
      And it says count-1 trades 1-for-1 when D≥2 and does not land
      And it says stepping onto another player's territory requires my territory or territory-grade my-trail
      And it says a stack on enemy land with no life line converts intact to the land's owner
      And it names combat=, combat, exit_owner=me, exit_owner=none, exit_owner=<seat>, onto_home
      And it says tags are facts, not orders
      And it says SPEC.md wins on conflict

    Scenario: C12 MCP and BYOK print the same facts and teaching
      Given one rendered legal move
      When rendered for MCP observe, MCP move, and BYOK buildUserPrompt
      Then combat= output, exit_owner output, legend lines, and AGENT_TEACHING_NOTE wording are identical
