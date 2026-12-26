import type { ImpactValue } from 'axe-core';
import { describe, expect, it } from 'vitest';
import { exceptions } from '../a11y/exceptions';
import { type A11yException, invalidExceptions, screenFailures } from '../a11y/policy';

const violation = (impact: ImpactValue, targets = ['#save']) => ({
  id: 'button-name',
  impact,
  help: 'Buttons must have discernible text',
  helpUrl: 'https://example.test/button-name',
  nodes: targets.map((target) => ({
    target: [target], html: '', any: [], all: [], none: [], failureSummary: 'Add a label',
  })),
});
const exception: A11yException = {
  rule: 'button-name',
  screen: 'admin-menu',
  target: '#save',
  reason: 'The widget is replaced in the next release.',
  issue: 'https://github.com/bhav-17/DineOS/issues/54',
};

describe('screenFailures', () => {
  it.each([['critical', 1], ['serious', 1], ['moderate', 0], ['minor', 0]] as const)(
    'counts a %s violation as %d failure(s)',
    (impact, count) => {
      expect(screenFailures('admin-menu', [violation(impact)], [])).toHaveLength(count);
    }
  );

  it('names the rule, element and fix', () => {
    const [failure] = screenFailures('admin-menu', [violation('critical')], []);
    for (const part of ['critical', 'button-name', '#save', 'Add a label', 'https://example.test/']) {
      expect(failure).toContain(part);
    }
  });

  it('excuses only the listed element on the listed screen', () => {
    expect(screenFailures('admin-menu', [violation('critical')], [exception])).toEqual([]);
    expect(screenFailures('admin-menu', [violation('critical', ['#save', '#other'])], [exception])).toEqual([
      expect.stringContaining('#other'),
    ]);
    expect(screenFailures('login', [violation('critical')], [exception])).toHaveLength(1);
  });

  it('fails when an exception is no longer needed', () => {
    expect(screenFailures('admin-menu', [], [exception])).toEqual([expect.stringContaining('Remove the exception')]);
  });
});

describe('exceptions', () => {
  it('are all valid in this repository', () => {
    expect(invalidExceptions(exceptions)).toEqual([]);
  });

  it.each([
    ['no reason', { reason: 'later' }],
    ['no issue link', { issue: 'TODO' }],
    ['a wildcard target', { target: '*' }],
    ['several targets', { target: '#a, #b' }],
    ['a screen that is not scanned', { screen: 'admin-menus' }],
  ])('are rejected with %s', (_name, change) => {
    expect(invalidExceptions([exception])).toEqual([]);
    expect(invalidExceptions([{ ...exception, ...change }])).toHaveLength(1);
  });
});
