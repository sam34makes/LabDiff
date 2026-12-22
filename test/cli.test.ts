import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { redact } from '../src/export.ts'
import type { Report } from '../src/types.ts'

const root = fileURLToPath(new URL('../', import.meta.url))
const before = 'examples/before.json'
const after = 'examples/after.json'

function run(status: number, ...args: string[]) {
  const result = spawnSync(process.execPath, ['src/cli.ts', ...args], {
    cwd: root,
    encoding: 'utf8',
    timeout: 10_000,
  })
  assert.ifError(result.error)
  assert.equal(result.status, status, result.stderr)
  assert.doesNotMatch(
    result.stdout + result.stderr,
    /PRIVATE|C-reactive protein|Glucose|LAB-001|Patient\/demo|example\.org/,
  )
  return result
}

function temporaryDirectory(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'PRIVATE-fixtures-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('redaction allowlists fields even when future report extensions include data', () => {
  const report: Report = {
    schemaVersion: 1,
    outcome: 'differences',
    summary: {
      before: 1,
      after: 1,
      ignoredBefore: 0,
      ignoredAfter: 0,
      matched: 1,
      unchanged: 0,
      findings: 1,
      unresolved: 0,
      uncheckedDifferences: 0,
    },
    findings: [
      {
        kind: 'changed',
        rule: 'test',
        title: 'Result changed',
        explanation: 'Check the source.',
        path: 'valueString',
        resourceType: 'Observation',
        beforeIndex: 0,
        afterIndex: 0,
        label: 'PRIVATE-label',
        before: 'PRIVATE-value',
        after: 'PRIVATE-new',
      },
    ],
  }
  for (const target of [report, report.summary, report.findings[0]]) {
    Object.assign(target, { extra: 'PRIVATE-extension' })
  }
  const safe = redact(report)
  assert.equal(safe.summary.matched, 1)
  assert.equal(safe.findings[0].beforeIndex, 0)
  assert.doesNotMatch(JSON.stringify(safe), /PRIVATE/)
  assert.equal(report.findings[0].label, 'PRIVATE-label')
})

test('CLI reports no changes for rekeying and five findings for the regression fixture', () => {
  const clean = run(0, '--json', before, 'examples/rekeyed.json')
  assert.equal(JSON.parse(clean.stdout).outcome, 'unchanged')
  const changed = JSON.parse(run(1, '--json', before, after).stdout)
  assert.equal(changed.schemaVersion, 1)
  assert.equal(changed.outcome, 'differences')
  assert.equal(changed.summary.matched, 8)
  assert.equal(changed.summary.findings, 5)
  assert.equal(changed.findings.length, 5)
  for (const finding of changed.findings) {
    assert.deepEqual(Object.keys(finding).sort(), [
      'afterIndex',
      'beforeIndex',
      'explanation',
      'kind',
      'path',
      'resourceType',
      'rule',
      'title',
    ])
  }
  assert.match(run(1, before, after).stdout, /Findings: 5/)
  assert.match(run(1, before, after).stdout, /Unchecked differences: 0/)
})

test('text and JSON omit raw values, labels and filenames even for incomplete comparisons', (t) => {
  const dir = temporaryDirectory(t)
  const original = join(dir, 'PRIVATE-original.json')
  const path = join(dir, 'PRIVATE-input.json')
  const bundle = (id?: string, valueString = 'PRIVATE-result') =>
    JSON.stringify({
      resourceType: 'Bundle',
      entry: [
        {
          resource: {
            resourceType: 'Observation',
            id,
            status: 'final',
            code: { text: 'PRIVATE-test' },
            valueString,
          },
        },
      ],
    })
  writeFileSync(original, bundle('PRIVATE-id', 'PRIVATE-old'))
  writeFileSync(path, bundle('PRIVATE-id'))
  run(1, original, path)
  run(1, '--json', original, path)
  writeFileSync(path, bundle())
  assert.equal(JSON.parse(run(2, '--json', path, path).stdout).outcome, 'incomplete')
  assert.match(run(2, path, path).stdout, /incomplete/)
})

test('invalid input goes only to stderr with safe diagnostics', (t) => {
  const dir = temporaryDirectory(t)
  const path = join(dir, 'PRIVATE-input.json')
  function fails(input: string, reason: RegExp) {
    const result = run(2, '--json', before, input)
    assert.equal(result.stdout, '')
    assert.match(result.stderr, reason)
  }
  fails(path, /Could not read/)
  fails(dir, /regular file|Could not read/)
  writeFileSync(path, '{"PRIVATE": PRIVATE}')
  fails(path, /Invalid JSON/)
  writeFileSync(path, Buffer.from([0xff, 0xfe, 0xfd]))
  fails(path, /UTF-8/)
  writeFileSync(path, Buffer.alloc(5 * 1024 * 1024 + 1))
  fails(path, /5 MiB/)
})

test('help and invalid options do not echo user arguments', () => {
  assert.match(run(0, '--help').stdout, /--json/)
  assert.match(run(2, '--PRIVATE', before).stderr, /Usage/)
  assert.match(run(2, '--json', before).stderr, /Usage/)
})
