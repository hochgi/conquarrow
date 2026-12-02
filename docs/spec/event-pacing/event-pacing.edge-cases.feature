# language: en
# Overview: docs/spec/event-pacing/event-pacing.md
# P111 edge cases.

Feature: Event pacing edge cases

  Background:
    Given a board behind GeometryPort

  Rule: Gaps

    Scenario: Reduced motion keeps the base gap and ignores the settle
      Given playback is spectated with reduced motion at speed 1
      When the gap after a step with a combat is asked
      Then the gap is 400 ms

    Scenario: Reduced motion scales the conversion hold
      Given playback is spectated with reduced motion at speed 2
      When the gap after a converting step is asked
      Then the gap is 250 ms

    Scenario: A non-spectated step takes the ordinary gap even after a fight
      Given playback is not spectated at speed 1
      When the gap after a step with a combat is asked
      Then the gap is 400 ms

  Rule: Batch offsets

    Scenario: A routine-only batch keeps the 130 ms step gap
      Given an own batch of two routine steps
      When it is presented
      Then the second step starts 130 ms after the first

    Scenario: A step after a fight waits for the fight
      Given an own batch whose first step fights and whose second step only moves
      When it is presented
      Then the second step starts at the first step's tier-1 settle

  Rule: Scaling

    Scenario: An overlay with no cells scales its offset and duration only
      Given a combat overlay at speed 2
      Then its offset and duration halve

    Scenario: Speed outside the slider range is clamped
      Given a step presented at speed 10
      Then it scales as at speed 3

  Rule: Territory hold

    Scenario: A captured cell holding a stack is not held
      Given a step that captures a cell where a group stands after the step
      When the step is presented
      Then the territory hold does not cover that cell

    Scenario: A trail that becomes territory is held as trail
      Given a step that turns A's trail cell into A's territory
      When the step is presented
      Then the hold for that cell shows A's trail look

    Scenario: A capture with every cell occupied has no hold
      Given every captured cell holds a group after the step
      When the step is presented
      Then there is no territory hold overlay

  Rule: Captions

    Scenario: A batch with no major event has no caption
      Given a batch that only moves
      Then there is no caption

    Scenario: Elimination outranks every other major event
      Given a batch with a combat, a cut and a seat vanishing
      Then the caption names the seat that is out

    Scenario: Two seats with one label are told apart by letter
      Given seats B and C both read "AI"
      When B cuts C's trail
      Then the caption reads "AI (B) cut AI (C)'s trail"

  Rule: Skip and catch-up

    Scenario: A burst skip clears when the burst ends
      Given Skip was pressed in mode burst
      When the burst settles
      Then Skip is no longer active

    Scenario: Skip to my turn carries while the next seat is still spectated
      Given Skip was pressed in mode toMyTurn
      When the burst settles and the seat to move is still spectated
      Then Skip stays active
      And it clears once the seat to move is not spectated or the match is won

    Scenario: A short catch-up keeps the chosen speed
      Given queued moves whose gaps sum to under 8000 ms
      When the drain starts
      Then catch-up is off and the effective speed is the chosen speed
