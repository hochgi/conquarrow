# language: en
# Overview: docs/spec/event-pacing/event-pacing.md
# P111, issue #124. Presentation only; no game rule.

Feature: Major events read at 1×, and a burst can be sped up or skipped
  As a player watching another seat's turn
  I want fights, cuts, closures and conversions to stay on screen long enough to read
  So that I know what happened before the next move lands

  Background:
    Given a board behind GeometryPort
    And the shared event resolver from rules-core

  Rule: Major beats are longer, routine beats are not

    Scenario: A fight plays for 560 ms, a heavy one for 720 ms
      Given a step whose events include one combat
      When the step is presented
      Then the combat overlay lasts 560 ms
      And a combat that cost three or more heads lasts 720 ms

    Scenario: A closure's pulse, fill and freshness keep their causal order
      Given a step that closes a loop and captures ground
      When the step is presented
      Then the loop pulse starts at 40 ms and lasts 520 ms
      And the capture fill starts at 280 ms and lasts 560 ms
      And the fresh outline starts at 500 ms

    Scenario: A routine step keeps its old timing
      Given a step that only moves a stack and lays trail
      When the step is presented
      Then the advance lasts 220 ms and the trail 200 ms

  Rule: Spectated playback waits for the beat

    Scenario: The gap after a spectated fight covers the fight
      Given playback is spectated at speed 1 with motion on
      When the gap after a step with a combat is asked
      Then the gap equals that step's tier-1 settle

    Scenario: A spectated routine step keeps the ordinary gap
      Given playback is spectated at speed 1
      When the gap after a step with no major event is asked
      Then the gap is 400 ms

    Scenario: The conversion gap scales with speed
      Given playback is spectated with motion on
      When the gap after a converting step is asked at speed 2
      Then the gap is 800 ms

  Rule: The speed slider scales a spectated step's effects

    Scenario: At 2× every offset, duration and cell delay halves
      Given a spectated step presented at speed 2
      Then each overlay's offset, duration and cell delays are half of the 1× values, rounded

    Scenario: The human's own step plays at 1×
      Given the step is not spectated
      When it is presented with the slider at 2
      Then its overlays equal the 1× overlays

  Rule: The fill reveals new territory

    Scenario: Captured empty ground is held empty until the fill arrives
      Given a step that captures an empty cell
      When the step is presented
      Then a territory hold covers that cell with the empty look
      And the hold ends when that cell's fill starts

    Scenario: Ground taken from another seat is held in that seat's colour
      Given a step that captures a cell player B held
      When the step is presented
      Then the hold for that cell shows B's territory

  Rule: One caption names the major event

    Scenario: A cut is captioned with both seats
      Given a step whose events include A cutting B's trail
      When the batch is captioned
      Then the caption reads "A cut B's trail"

    Scenario: A closure is captioned with its size
      Given a step whose events include A closing a loop that claims 5 tiles
      When the batch is captioned
      Then the caption reads "A closed a loop: 5 tiles"

    Scenario: A caption uses the seat labels
      Given the label of A is "you" and the label of B is "Ada"
      When A cuts B's trail
      Then the caption reads "You cut Ada's trail"

    Scenario: A mixed conversion batch counts only the named pair
      Given a batch whose first unitsConverted is 3 heads from B to A
      And a later unitsConverted in that batch is 2 heads from C to A
      When the batch is captioned
      Then the caption reads "3 of B's heads went to A"

  Rule: A burst can be skipped

    Scenario: Skip applies the rest of the burst at once
      Given a spectated burst of three moves
      And Skip is pressed after the first move
      When playback continues
      Then the other two moves apply with no sleep and no camera hook
      And the final state equals the unskipped burst's

    Scenario: The Skip control shows only while a burst plays
      Given no replay and no local playback
      Then no Skip is offered
      And while a replay plays, "Skip" is offered

  Rule: A long catch-up plays faster

    Scenario: A catch-up over 8 seconds plays at 2×
      Given queued online moves whose spectated gaps sum past 8000 ms at speed 1
      When the drain starts
      Then catch-up is on and the effective speed is 2
      And the Skip offer reads "Skip to my turn"
