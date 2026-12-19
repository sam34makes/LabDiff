// Run only on the HL7 DiagnosticReport/101 example described in docs/testing.md.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { compare } from '../src/compare.ts'

const raw = readFileSync(process.argv[2], 'utf8')
const fixture = JSON.parse(raw)
assert.equal(fixture.entry[0].resource.resourceType, 'DiagnosticReport')
const result = fixture.entry[0].resource.result
assert.equal(result.length, 17)
assert.equal(compare(raw, raw).outcome, 'unchanged')
assert.equal(compare(raw, raw).summary.matched, 18)

// Use the same serialization for both sides of each controlled link test.
// This isolates the mutation from any lost zeros in JSON.stringify.
const baseline = JSON.stringify(fixture)
for (let index = 0; index < result.length; index++) {
  for (const broken of [false, true]) {
    const test = structuredClone(fixture)
    const refs = test.entry[0].resource.result
    if (broken) refs[index] = { reference: 'Observation/nonexistent' }
    else refs.splice(index, 1)
    const report = compare(baseline, JSON.stringify(test))
    assert.equal(report.outcome, broken ? 'incomplete' : 'differences')
    assert.deepEqual(
      report.findings.map((f) => [f.rule, f.kind]),
      [broken ? ['link-target', 'unresolved'] : ['link', 'removed']],
    )
  }
}
console.log('18 resources matched. All 17 removed links and 17 dangling references detected.')
