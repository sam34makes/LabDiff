import type { Report } from './types.ts'

// Keep this allowlist explicit at every level. New inspector fields must stay
// local until their inclusion in a shareable report has been reviewed.
export function redact(report: Report) {
  const { schemaVersion, outcome, summary, findings } = report
  return {
    schemaVersion,
    outcome,
    summary: {
      before: summary.before,
      after: summary.after,
      ignoredBefore: summary.ignoredBefore,
      ignoredAfter: summary.ignoredAfter,
      matched: summary.matched,
      unchanged: summary.unchanged,
      findings: summary.findings,
      unresolved: summary.unresolved,
      uncheckedDifferences: summary.uncheckedDifferences,
    },
    findings: findings.map((finding) => ({
      kind: finding.kind,
      rule: finding.rule,
      title: finding.title,
      explanation: finding.explanation,
      path: finding.path,
      resourceType: finding.resourceType,
      beforeIndex: finding.beforeIndex,
      afterIndex: finding.afterIndex,
    })),
  }
}
