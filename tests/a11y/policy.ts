import type { Result } from 'axe-core';

/** axe impacts that fail the build. Minor and moderate findings are attached to the report only. */
const BLOCKING = ['serious', 'critical'];

export interface A11yException {
  /** axe rule id, for example "color-contrast". */
  rule: string;
  /** The screen name used in screens.spec.ts. */
  screen: string;
  /** The exact selector axe reports for the element. */
  target: string;
  /** Why this is acceptable for now, and what will remove the exception. */
  reason: string;
  /** Link to the issue that tracks it. */
  issue: string;
}

/** Problems in the exception list itself. */
export function invalidExceptions(exceptions: A11yException[]): string[] {
  return exceptions.flatMap((e) => {
    const problems = [];
    if (!e.rule || !e.screen || !e.target || /[*,]/.test(e.target)) {
      problems.push('must name one rule, one screen and one element');
    }
    if (e.reason.trim().length < 20) problems.push('needs a real reason');
    if (!/^https:\/\/github\.com\/[^/]+\/[^/]+\/issues\/\d+$/.test(e.issue)) problems.push('needs an issue link');
    return problems.map((problem) => `${e.rule} on ${e.screen} (${e.target}): ${problem}`);
  });
}

/** Everything that should fail this screen: blocking violations and exceptions that no longer apply. */
export function screenFailures(
  screen: string,
  violations: Pick<Result, 'id' | 'impact' | 'help' | 'helpUrl' | 'nodes'>[],
  exceptions: A11yException[]
): string[] {
  const unused = new Set(exceptions.filter((e) => e.screen === screen));
  const failures: string[] = [];
  for (const violation of violations) {
    if (!BLOCKING.includes(violation.impact ?? '')) continue;
    for (const node of violation.nodes) {
      const target = node.target.join(' ');
      const match = exceptions.find(
        (e) => e.screen === screen && e.rule === violation.id && e.target === target
      );
      if (match) unused.delete(match);
      else {
        failures.push(
          `[${violation.impact}] ${violation.id}: ${violation.help}\n  ${target}\n  ${node.failureSummary ?? ''}\n  ${violation.helpUrl}`
        );
      }
    }
  }
  for (const e of unused) failures.push(`Remove the exception for ${e.rule} (${e.target}): it no longer applies.`);
  return failures;
}
