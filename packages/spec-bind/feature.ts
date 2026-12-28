/**
 * One Vitest test per Gherkin scenario, not per step.
 *
 * Stryker re-runs only the test that covered a mutant. A step runner leaves
 * the assertion in a different test, so the mutant survives. This binds the
 * feature and lets the test-author write the body.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { AstBuilder, GherkinClassicTokenMatcher, Parser } from '@cucumber/gherkin';
import { IdGenerator, type Scenario } from '@cucumber/messages';
import { describe, it } from 'vitest';

/** An Examples row, keyed by column header. */
export type Example = Record<string, string>;

export type Body = (example: Example) => Promise<void> | void;

export interface BoundTest {
  readonly title: string;
  readonly example: Example;
  readonly body: Body;
}

interface ParsedScenario {
  readonly title: string;
  readonly examples: readonly Example[];
}

interface Mismatch {
  readonly missing: readonly string[];
  readonly unknown: readonly string[];
  readonly duplicate: readonly string[];
}

/** A feature file and the `scenario()` calls disagree. The message includes pasteable stubs. */
export class UnboundFeature extends Error {
  readonly missing: readonly string[];
  readonly unknown: readonly string[];
  readonly duplicate: readonly string[];

  constructor(path: string, mismatch: Mismatch) {
    super(formatMismatch(path, mismatch));
    this.name = 'UnboundFeature';
    this.missing = mismatch.missing;
    this.unknown = mismatch.unknown;
    this.duplicate = mismatch.duplicate;
  }
}

const stub = (title: string): string => `scenario(${JSON.stringify(title)}, async () => {});`;

function formatMismatch(path: string, mismatch: Mismatch): string {
  return [
    path,
    'Paste the missing stubs into the bind block.',
    `missing: ${mismatch.missing.map(stub).join('\n')}`,
    `unknown: ${mismatch.unknown.join('\n')}`,
    `duplicate: ${mismatch.duplicate.join('\n')}`,
  ].join('\n');
}

function examplesOf(scenario: Scenario): Example[] {
  return scenario.examples.flatMap(({ tableHeader, tableBody }) => {
    const headers = tableHeader?.cells ?? [];
    return tableBody.map((row) =>
      Object.fromEntries(
        row.cells.map((cell, index) => [headers[index]?.value ?? String(index), cell.value]),
      ),
    );
  });
}

function scenariosOf(path: string): { feature: string; scenarios: ParsedScenario[] } {
  const parser = new Parser(new AstBuilder(IdGenerator.uuid()), new GherkinClassicTokenMatcher());
  const document = parser.parse(readFileSync(path, 'utf8'));
  if (!document.feature) throw new Error(`${path}: holds no Feature`);
  const scenarios: ParsedScenario[] = [];
  const add = (scenario: Scenario, rule: string | undefined): void => {
    const title = rule !== undefined && rule.length > 0 ? `${rule} › ${scenario.name}` : scenario.name;
    scenarios.push({ title, examples: examplesOf(scenario) });
  };
  for (const child of document.feature.children) {
    if (child.scenario) add(child.scenario, undefined);
    for (const ruleChild of child.rule?.children ?? []) {
      if (ruleChild.scenario) add(ruleChild.scenario, child.rule?.name);
    }
  }
  if (scenarios.length === 0) throw new Error(`${path}: holds no scenarios`);
  const titles = scenarios.map((scenario) => scenario.title);
  const duplicate = titles.find((title, index) => titles.indexOf(title) !== index);
  if (duplicate !== undefined) throw new Error(`${path}: two scenarios are titled "${duplicate}"`);
  return { feature: document.feature.name, scenarios };
}

const cellsOf = (example: Example): string =>
  Object.entries(example)
    .map(([header, value]) => `${header}: ${value}`)
    .join(', ');

const emptyExample = (): Example => Object.fromEntries([]);

/**
 * Parse `path` and record one test per scenario, one per Examples row.
 * Throws {@link UnboundFeature} when a scenario has no test, a test names no
 * scenario, or a scenario is bound twice.
 */
export function bindFeature(
  path: string,
  bind: (scenario: (title: string, body: Body) => void) => void,
): { feature: string; tests: BoundTest[] } {
  const parsed = scenariosOf(path);
  const byTitle = new Map(parsed.scenarios.map((scenario) => [scenario.title, scenario]));
  const bound = new Set<string>();
  const unknown: string[] = [];
  const duplicate: string[] = [];
  const tests: BoundTest[] = [];

  bind((title, body) => {
    const match = byTitle.get(title);
    if (match === undefined) {
      unknown.push(title);
      return;
    }
    if (bound.has(title)) {
      duplicate.push(title);
      return;
    }
    bound.add(title);
    const rows = match.examples.length === 0 ? [emptyExample()] : match.examples;
    for (const example of rows) {
      const suffix = match.examples.length === 0 ? '' : ` (${cellsOf(example)})`;
      tests.push({ title: `${title}${suffix}`, example, body });
    }
  });

  const missing = parsed.scenarios
    .filter((scenario) => !bound.has(scenario.title))
    .map((scenario) => scenario.title);
  if (missing.length > 0 || unknown.length > 0 || duplicate.length > 0) {
    throw new UnboundFeature(path, { missing, unknown, duplicate });
  }
  return { feature: parsed.feature, tests };
}

/** Bind a feature URL. Call at collection time, not inside a test. */
export function feature(url: URL, bind: (scenario: (title: string, body: Body) => void) => void): void {
  const { feature: name, tests } = bindFeature(fileURLToPath(url), bind);
  describe(`Feature: ${name}`, () => {
    for (const test of tests) it(test.title, () => test.body(test.example));
  });
}
