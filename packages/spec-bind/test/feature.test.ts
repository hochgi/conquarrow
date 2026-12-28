import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { bindFeature, feature, UnboundFeature } from '../feature';

const fixture = (name: string): string => fileURLToPath(new URL(`./fixtures/${name}.feature`, import.meta.url));

const ruled = fixture('ruled');
const happy = 'A step is bound › The happy path';
const boundary = 'A step is bound › A count at the boundary';

const bindAll = (scenario: (title: string, body: () => void) => void): void => {
  scenario(happy, () => {});
  scenario(boundary, () => {});
};

feature(new URL('./fixtures/ruled.feature', import.meta.url), (scenario) => {
  scenario(happy, () => {
    expect(true).toBe(true);
  });
  scenario(boundary, (example) => {
    expect(example['result']).toBe(example['count'] === '1' ? 'ok' : 'full');
  });
});

describe('bindFeature', () => {
  it('registers one test per scenario and one per Examples row, and ignores Background', () => {
    const bound = bindFeature(ruled, bindAll);

    expect(bound.feature).toBe('Bind witness');
    expect(bound.tests.map((test) => test.title)).toEqual([
      happy,
      `${boundary} (count: 1, result: ok)`,
      `${boundary} (count: 2, result: full)`,
    ]);
    expect(bound.tests[1]?.example).toEqual({ count: '1', result: 'ok' });
  });

  it('titles a scenario with no rule by its name alone', () => {
    const bound = bindFeature(fixture('plain'), (scenario) => {
      scenario('A scenario with no rule', () => {});
    });

    expect(bound.tests.map((test) => test.title)).toEqual(['A scenario with no rule']);
  });

  it('throws a pasteable stub when a scenario is missing, unknown, or bound twice', () => {
    expect(() =>
      bindFeature(ruled, (scenario) => {
        scenario(happy, () => {});
      }),
    ).toThrow(UnboundFeature);
    expect(() =>
      bindFeature(ruled, (scenario) => {
        scenario(happy, () => {});
      }),
    ).toThrow(stubMessage(boundary));

    expect(() =>
      bindFeature(ruled, (scenario) => {
        bindAll(scenario);
        scenario('not a scenario', () => {});
      }),
    ).toThrow(/unknown: not a scenario/);

    expect(() =>
      bindFeature(ruled, (scenario) => {
        bindAll(scenario);
        scenario(happy, () => {});
      }),
    ).toThrow(/duplicate: A step is bound › The happy path/);
  });

  it('rejects a feature that names one scenario twice, or names none', () => {
    expect(() => bindFeature(fixture('duplicate'), () => {})).toThrow(/two scenarios are titled "Same name"/);
    expect(() => bindFeature(fixture('empty'), () => {})).toThrow(/holds no scenarios/);
  });
});

const stubMessage = (title: string): string => `scenario(${JSON.stringify(title)}, async () => {});`;
