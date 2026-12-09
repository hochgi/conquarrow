# language: en
# Overview: docs/spec/agent-offer-combat-owner/agent-offer-combat-owner.md

Feature: Agent-offer combat preview and destination owner — edge cases
  As an agent reading unusual but legal rows
  I want exact output for contested ground, trail-on-land, combat bounds, and teaching conflicts
  So that no inference fills the offer's gaps

  Background:
    Given the generated tiling behind GeometryPort and the pure RulesPort
    And me is seat A
    And other seats include D

  Rule: exit_owner reads territory, nothing else

    Scenario: E1 enemy trail on my territory keeps exit_owner=me
      Given a legal step onto an arrow owned by A territory
      And D has trail on that arrow
      When the step row is rendered
      Then it prints "exit_owner=me"

    Scenario: E2 my trail on enemy territory prints enemy owner
      Given a legal step onto an arrow owned by D territory
      And A has trail on that arrow
      When the step row is rendered
      Then it prints "exit_owner=D"

    Scenario: E3 my stack on enemy territory prints enemy owner
      Given a legal step onto an arrow owned by D territory
      And destination has an A stack
      When the step row is rendered
      Then it prints "exit_owner=D"

    Scenario: E4 enemy stack on my territory prints my owner
      Given a legal step onto an arrow owned by A territory
      And destination has a D stack
      When the step row is rendered
      Then it prints "exit_owner=me"
      And it prints combat facts if the step is offered

    Scenario: E5 enemy trail on neutral destination prints none
      Given a legal step onto an arrow with no territory owner
      And D has trail on that arrow
      When the step row is rendered
      Then it prints "exit_owner=none"
      And it may print "cut" independently

    Scenario: E6 my trail on neutral destination prints none
      Given a legal step onto an arrow with no territory owner
      And A has trail on that arrow
      When the step row is rendered
      Then it prints "exit_owner=none"

    Scenario: E7 no tag is invented for trail ownership
      Given a legal step onto a contested trail arrow with no territory owner
      When the step row is rendered
      Then it prints only "exit_owner=none" for destination owner
      And any cut / near_trail tags name trail, not destination territory

  Rule: combat= prints exactly what apply would do

    Scenario: E8 attacker loses no heads
      Given a legal attack printing combat=AvD
      And resolveBattle(A,D).aRem = A
      When the combat clause is rendered
      Then `a-0` prints
      And `land=yes` prints iff resolveBattle(A,D).dRem = 0

    Scenario: E9 attacker loses some heads but lands
      Given a legal attack printing combat=AvD
      And 0 < resolveBattle(A,D).aRem < A
      And resolveBattle(A,D).dRem = 0
      When the combat clause is rendered
      Then `a-X` prints X > 0 and X < A
      And `land=yes` prints

    Scenario: E10 attacker loses all heads and does not land
      Given a legal attack printing combat=AvD
      And resolveBattle(A,D).aRem = 0
      And resolveBattle(A,D).dRem > 0
      When the combat clause is rendered
      Then `a-A` prints
      And `land=no` prints
      And `d-Y` prints actual defender losses

    Scenario: E11 both sides are wiped but attacker does not land
      Given a legal attack printing combat=2v3
      When the combat clause is rendered
      Then it prints "combat=2v3 a-2 d-3 land=no"
      And actual apply leaves destination empty
      And actual apply leaves no attacker on destination
      And no `land=yes` is printed

    Scenario: E12 defender is reduced but not killed
      Given a legal attack printing combat=AvD
      And resolveBattle(A,D).dRem > 0
      When the combat clause is rendered
      Then `d-Y` prints actual defender losses Y < D
      And `land=no` prints
      And `a-X` prints actual attacker losses X

    Scenario: E13 combat preview matches actual apply event counts
      Given any legal attack row printed on a real rendered offer
      When apply applies that same step
      Then printed `a-X` equals attacker heads lost
      And printed `d-Y` equals defender heads lost
      And printed `land=yes|no` equals whether attacker lands
      And printed `A` / `D` equal count and pre-step defender heads

  Rule: Shared teaching does not drift

    Scenario: E14 BYOK receives short note in addition to full teaching
      When buildSystemPrompt renders a BYOK seat
      Then verbatim docs/byok-teaching.md content appears
      And AGENT_TEACHING_NOTE appears
      And nothing in AGENT_TEACHING_NOTE contradicts SPEC

    Scenario: E15 MCP receives short note on observe and move tool descriptions
      When tools/list is read
      Then observe description contains AGENT_TEACHING_NOTE
      And move description contains AGENT_TEACHING_NOTE
      And no MCP-only teaching text is introduced

    Scenario: E16 no new game rule or §11 gap
      When this packet renders an offer
      Then no legality changes, no SPEC game rule changes, no SPEC §11 item is added
      And combat= / exit_owner= values are read from existing state + resolveBattle + apply parity
      And unknown facts are not invented
