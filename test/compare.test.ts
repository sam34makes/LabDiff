import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { compare } from '../src/compare.ts'
import { redact } from '../src/export.ts'
import { InputError } from '../src/parse.ts'
import type { Report, Resource } from '../src/types.ts'

function bundle(...resources: Resource[]) {
  return JSON.stringify({
    resourceType: 'Bundle',
    type: 'collection',
    entry: resources.map((resource) => ({ resource })),
  })
}

function observation(id: string, fields: Resource = {}) {
  return { resourceType: 'Observation', id, status: 'final', code: { text: id }, ...fields }
}

function panel(...ids: string[]) {
  return {
    resourceType: 'DiagnosticReport',
    id: 'panel',
    status: 'final',
    code: { text: 'Panel' },
    result: ids.map((id) => ({ reference: 'Observation/' + id })),
  }
}

function compareResult(before: Resource, after: Resource) {
  return compare(bundle(observation('lab', before)), bundle(observation('lab', after)))
}

function changes(report: Report) {
  return report.findings.map((f) => [f.rule, f.kind, f.path])
}

test('the published fixtures distinguish rekeying from five independent losses and changes', () => {
  const example = (name: string) =>
    readFileSync(new URL('../examples/' + name + '.json', import.meta.url), 'utf8')
  const original = example('before')
  const clean = compare(original, example('rekeyed'))
  assert.equal(clean.outcome, 'unchanged')
  assert.equal(clean.summary.unchanged, 8)

  const changed = compare(original, example('after'))
  assert.equal(changed.outcome, 'differences')
  assert.deepEqual(changed.summary, {
    before: 8,
    after: 8,
    ignoredBefore: 0,
    ignoredAfter: 0,
    matched: 8,
    unchanged: 3,
    findings: 5,
    unresolved: 0,
    uncheckedDifferences: 0,
  })
  assert.deepEqual(changes(changed), [
    ['comparator', 'removed', 'valueQuantity.comparator'],
    ['unit', 'changed', 'valueQuantity.code'],
    ['precision', 'changed', 'valueQuantity.value'],
    ['referenceRange', 'removed', 'referenceRange'],
    ['link', 'removed', 'result'],
  ])
  assert.deepEqual(
    changed.findings.map((f) => [f.beforeIndex, f.afterIndex]),
    [
      [0, 1],
      [1, 4],
      [2, 3],
      [3, 0],
      [7, 7],
    ],
  )
  assert.equal(changed.findings[4].before, 'Urea nitrogen')
})

test('numeric comparisons retain written precision and distinguish values beyond float precision', () => {
  // Insert number tokens directly to avoid rounding in the test itself.
  const raw = (token: string) =>
    bundle(observation('x', { valueQuantity: { value: 'TOKEN' } })).replace('"TOKEN"', token)
  for (const [a, b, rule] of [
    ['0.000', '-0', 'precision'],
    ['0.50', '5e-1', 'precision'],
    ['-0.01020', '-102E-4', 'precision'],
    ['1.20e+8', '120000000', 'precision'],
    ['9007199254740992', '9007199254740993', 'value'],
    ['1.00000000000000001', '1.00000000000000002', 'value'],
    ['1e-500', '2e-500', 'value'],
    ['-0.0102', '0.0102', 'value'],
  ]) {
    const report = compare(raw(a), raw(b))
    assert.deepEqual(changes(report), [[rule, 'changed', 'valueQuantity.value']])
    assert.deepEqual([report.findings[0].before, report.findings[0].after], [a, b])
    assert.equal(compare(raw(a), raw(a)).outcome, 'unchanged')
  }
})

test('the bound, numeric value, unit code, display and unit namespace are independent', () => {
  const report = compareResult(
    { valueQuantity: { value: 0, comparator: '<', code: 'mg/dL', system: 'http://unitsofmeasure.org' } },
    { valueQuantity: { value: 1, comparator: '<=', code: 'mg/L', unit: 'mg/L' } },
  )
  assert.deepEqual(changes(report), [
    ['comparator', 'changed', 'valueQuantity.comparator'],
    ['value', 'changed', 'valueQuantity.value'],
    ['unit', 'changed', 'valueQuantity.code'],
    ['unit', 'added', 'valueQuantity.unit'],
    ['unit', 'removed', 'valueQuantity.system'],
  ])
})

test('false, missing data and a changed result datatype have different meanings', () => {
  const absent = { dataAbsentReason: { text: 'Not performed' } }
  assert.deepEqual(changes(compareResult(absent, { valueBoolean: false })), [
    ['value', 'added', 'valueBoolean'],
    ['dataAbsentReason', 'removed', 'dataAbsentReason'],
  ])
  assert.deepEqual(changes(compareResult({ valueBoolean: false }, { valueString: 'false' })), [
    ['value', 'changed', 'value[x]'],
  ])
  assert.deepEqual(changes(compareResult({ valueInteger: 0 }, {})), [
    ['value', 'removed', 'valueInteger'],
  ])
})

const masked = {
  extension: [
    {
      url: 'http://hl7.org/fhir/StructureDefinition/data-absent-reason',
      valueCode: 'masked',
    },
  ],
}

test('primitive result metadata survives as its own element even without a value', () => {
  for (const key of ['_valueString', '_valueBoolean', '_valueTime', '_valueInteger', '_valueDateTime']) {
    const source = { [key]: masked }
    assert.equal(compareResult(source, source).outcome, 'unchanged')
    assert.deepEqual(changes(compareResult(source, {})), [['extension', 'removed', key]])
  }
  const component = { code: { text: 'Example' }, valueBoolean: false }
  const before = { component: [{ _valueBoolean: { id: 'metadata' }, ...component }] }
  assert.deepEqual(changes(compareResult(before, { component: [component] })), [
    ['extension', 'removed', 'component[0]._valueBoolean'],
  ])
})

test('time metadata and literal order references compare independently on both resource types', () => {
  const order = { basedOn: [{ reference: 'ServiceRequest/order' }] }
  const moved = { basedOn: [{ reference: 'ServiceRequest/moved' }] }
  const source = bundle(observation('lab', { ...order, _effectiveInstant: masked }), {
    ...panel('lab'),
    ...order,
    _effectiveDateTime: masked,
    _issued: masked,
  })
  const target = bundle(observation('lab', moved), panel('lab'))
  assert.deepEqual(changes(compare(source, target)), [
    ['basedOn', 'changed', 'basedOn'],
    ['extension', 'removed', '_effectiveInstant'],
    ['basedOn', 'removed', 'basedOn'],
    ['extension', 'removed', '_effectiveDateTime'],
    ['extension', 'removed', '_issued'],
  ])
  const when = { effectiveDateTime: '2021-01-01' }
  const withMetadata = { ...when, _effectiveDateTime: { id: 'example' } }
  assert.deepEqual(changes(compareResult(when, withMetadata)), [
    ['extension', 'added', '_effectiveDateTime'],
  ])
})

test('metadata and order references validate shapes and cannot expose private keys in output', () => {
  for (const invalid of [
    { _valueInteger: masked, valueString: 'conflict' },
    { effectivePeriod: { start: '2021' }, _effectiveDateTime: masked },
    { _valueString: { extension: 'wrong shape' } },
    { basedOn: { reference: 'ServiceRequest/id' } },
    { _valuePRIVATE: masked },
    { _effectivePRIVATE: masked },
  ]) {
    assert.throws(
      () => compareResult(invalid, {}),
      (e) => e instanceof InputError && !e.message.includes('PRIVATE'),
    )
  }
  const source = {
    _valueString: { extension: [{ url: 'urn:PRIVATE', valueString: 'PRIVATE', PRIVATE: true }] },
    basedOn: [{ reference: 'ServiceRequest/PRIVATE' }],
  }
  const report = redact(compareResult(source, {}))
  assert.equal(report.findings.length, 2)
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE/)
})

test('context comparisons ignore coding and range ordering, while retaining multiplicity and applicability', () => {
  const first = { low: { value: 4 }, appliesTo: [{ text: 'Adult' }, { text: 'Group A' }] }
  const second = { text: 'See note' }
  const coding = [
    { system: 'urn:one', code: 'H' },
    { system: 'urn:two', code: 'H' },
  ]
  const source = { referenceRange: [first, second], interpretation: [{ coding }] }
  const target = {
    referenceRange: [second, { appliesTo: [...first.appliesTo].reverse(), low: first.low }],
    interpretation: [{ coding: [...coding].reverse() }],
  }
  assert.equal(compareResult(source, target).outcome, 'unchanged')
  const revised = {
    referenceRange: [second, { ...first, appliesTo: [{ text: 'Child' }] }],
    interpretation: [{ coding }, { coding }],
  }
  assert.deepEqual(changes(compareResult(source, revised)), [
    ['referenceRange', 'changed', 'referenceRange'],
    ['interpretation', 'changed', 'interpretation'],
  ])
})

test('component-only observations compare by code and report changes at the source index', () => {
  const a = {
    code: { coding: [{ system: 'urn:test', code: 'a' }] },
    valueQuantity: { comparator: '<', value: 5 },
  }
  const b = { code: { text: 'B' }, valueString: 'present' }
  const source = { component: [a, b] }
  assert.equal(compareResult(source, { component: [b, a] }).outcome, 'unchanged')
  assert.deepEqual(
    changes(compareResult(source, { component: [b, { ...a, valueQuantity: { value: 5 } }] })),
    [['comparator', 'removed', 'component[0].valueQuantity.comparator']],
  )
  assert.deepEqual(changes(compareResult(source, { component: [a] })), [
    ['component', 'removed', 'component[1]'],
  ])
})

test('dropping a modifier on one component is detected even if its quantity is identical', () => {
  const component = { code: { text: 'Example' }, valueQuantity: { value: 3 } }
  const modifierExtension = [{ url: 'https://example.org/modifier', valueBoolean: true }]
  const report = compareResult(
    { component: [{ ...component, modifierExtension }] },
    { component: [component] },
  )
  assert.equal(report.outcome, 'differences')
  assert.deepEqual(
    report.findings.map((f) => [f.path, f.kind]),
    [['component[0].modifierExtension', 'removed']],
  )
})

test('a change inside Quantity.extension survives comparison of the numeric fields', () => {
  const specimen = (valueString: string) => ({
    valueQuantity: { value: 5, extension: [{ url: 'https://example.org/detail', valueString }] },
  })
  const report = compareResult(specimen('a'), specimen('b'))
  assert.equal(report.outcome, 'differences')
  assert.deepEqual(
    report.findings.map((f) => [f.path, f.kind]),
    [['valueQuantity.extension', 'changed']],
  )
})

test('repeated component codes remain comparable as a group until their content differs', () => {
  const component = (valueInteger: number) => ({ code: { text: 'Repeated' }, valueInteger })
  const source = { component: [component(1), component(2)] }
  assert.equal(compareResult(source, { component: [component(2), component(1)] }).outcome, 'unchanged')
  const report = compareResult(source, { component: [component(1), component(3)] })
  assert.equal(report.outcome, 'incomplete')
  assert.deepEqual(changes(report), [['component-identity', 'unresolved', 'component']])
})

test('a report can retain its observations while losing other report fields', () => {
  const sample = observation('a')
  const source = {
    ...panel('a'),
    conclusion: 'Synthetic interpretation',
    presentedForm: [{ contentType: 'text/plain', data: 'QQ==' }],
    subject: { reference: 'Patient/p' },
    issued: '2021-01-01T10:00:00Z',
  }
  const report = compare(bundle(source, sample), bundle(sample, { ...panel('a'), status: 'corrected' }))
  assert.deepEqual(changes(report), [
    ['status', 'changed', 'status'],
    ['subject', 'removed', 'subject'],
    ['issued', 'removed', 'issued'],
    ['conclusion', 'removed', 'conclusion'],
    ['presentedForm', 'removed', 'presentedForm'],
  ])
  assert.ok(report.findings.every((f) => f.resourceType === 'DiagnosticReport'))
})

test('result and hasMember links preserve multiplicity and use matched destinations across ID changes', () => {
  const a = observation('a', { code: { text: 'A' }, identifier: [{ system: 'urn:test', value: 'one' }] })
  const b = observation('b')
  const group = (id: string) => observation('group', { hasMember: [{ reference: 'Observation/' + id }] })
  const source = bundle(panel('a', 'b', 'a', 'a'), group('a'), a, b)
  const renamed = { ...a, id: 'x' }
  const target = (members: string[], child: string) =>
    bundle(renamed, b, group(child), panel(...members))
  assert.equal(compare(source, target(['b', 'x', 'x', 'x'], 'x')).outcome, 'unchanged')
  const changed = compare(source, target(['b', 'x'], 'b'))
  assert.deepEqual(changes(changed), [
    ['link', 'removed', 'result'],
    ['link', 'removed', 'hasMember'],
    ['link', 'added', 'hasMember'],
  ])
  assert.equal(changed.findings[0].before, 'A × 2')
  assert.equal(changed.findings[2].after, 'b')
})

test('unresolved links prevent conclusions about link loss without suppressing independent changes', () => {
  const source = bundle(panel('a', 'b'), observation('a'), observation('b'))
  const target = bundle(
    panel('absent'),
    observation('a', { status: 'entered-in-error' }),
    observation('b'),
  )
  const report = compare(source, target)
  assert.equal(report.outcome, 'incomplete')
  assert.equal(report.summary.unresolved, 1)
  assert.deepEqual(changes(report), [
    ['link-target', 'unresolved', 'result'],
    ['status', 'changed', 'status'],
  ])
})

test('a uniquely addressable destination with ambiguous business identity cannot prove linkage', () => {
  const fields = { identifier: [{ system: 'urn:test', value: 'same' }] }
  const source = bundle(panel('a'), observation('a', fields))
  const target = bundle(panel('a'), observation('a', fields), observation('other', fields))
  const report = compare(source, target)
  assert.equal(report.outcome, 'incomplete')
  assert.equal(report.summary.matched, 1)
  assert.equal(report.summary.unresolved, 4)
  assert.deepEqual(
    report.findings.map((f) => f.rule),
    ['link-target', 'identity', 'identity', 'identity'],
  )
})

test('ignored entries are counted while report positions remain original Bundle entry indices', () => {
  const patient = { resourceType: 'Patient', id: 'p' }
  const source = bundle(patient, observation('missing'))
  const report = compare(source, bundle(observation('new'), patient, patient))
  assert.equal(report.summary.ignoredBefore, 1)
  assert.equal(report.summary.ignoredAfter, 2)
  assert.deepEqual(
    report.findings.map((f) => [f.kind, f.beforeIndex, f.afterIndex]),
    [
      ['removed', 1, null],
      ['added', null, 0],
    ],
  )
  assert.equal(compare(source, bundle()).outcome, 'differences')
  assert.throws(() => compare(bundle(patient), source), InputError)
  assert.throws(() => compare(source, '{'), /Export bundle/)
  assert.throws(() => compare('{', source), /Source bundle/)
})

test('focus, custom processing rules and extension changes are visible to the reviewer', () => {
  const extension = [{ url: 'https://example.org/testing', valueString: 'Fixture detail' }]
  const source = {
    extension,
    focus: [{ reference: 'Specimen/demo' }],
    implicitRules: 'https://example.org/rules',
    component: [{ code: { text: 'Example' }, extension }],
  }
  const report = compareResult(source, { component: [{ code: { text: 'Example' } }] })
  assert.deepEqual(
    report.findings.map((f) => f.path),
    ['implicitRules', 'extension', 'focus', 'component[0].extension'],
  )
})

test('a contained patient or specimen behind an unchanged local reference is compared', () => {
  const patient = (value: string) => ({
    subject: { reference: '#p' },
    contained: [{ resourceType: 'Patient', id: 'p', identifier: [{ system: 'urn:test', value }] }],
  })
  const specimen = (text: string) => ({ resourceType: 'Specimen', id: 's', type: { text } })
  const collected = (text: string) => ({
    specimen: { reference: '#s' },
    contained: [specimen(text)],
  })
  assert.deepEqual(changes(compareResult(patient('PRIVATE-1'), patient('PRIVATE-2'))), [
    ['contained', 'changed', 'contained'],
  ])
  assert.deepEqual(changes(compareResult(collected('Serum'), collected('Urine'))), [
    ['contained', 'changed', 'contained'],
  ])
  assert.deepEqual(
    changes(compareResult(collected('Serum'), { specimen: { reference: '#s' } })),
    [['contained', 'removed', 'contained']],
  )
  const onReport = (value: string) => bundle({ ...panel('a'), ...patient(value) }, observation('a'))
  const report = compare(onReport('PRIVATE-1'), onReport('PRIVATE-2'))
  assert.equal(report.outcome, 'differences')
  assert.equal(report.summary.uncheckedDifferences, 0)
  assert.equal(report.findings[0].resourceType, 'DiagnosticReport')
  assert.doesNotMatch(JSON.stringify(redact(report)), /PRIVATE/)

  // The list order carries no meaning because references use the contained id.
  const both = [...patient('1').contained, specimen('Serum')]
  assert.equal(
    compareResult({ contained: both }, { contained: [...both].reverse() }).outcome,
    'unchanged',
  )
})

test('differences outside coverage are counted without values or a changed outcome', () => {
  const partOf = [{ reference: 'Procedure/PRIVATE' }]
  const source = bundle(observation('a', { partOf }), panel('a'))
  const target = bundle(observation('a'), { ...panel('a'), PRIVATE: true, media: [{ comment: 'x' }] })
  const report = compare(source, target)
  assert.equal(report.outcome, 'unchanged')
  assert.equal(report.summary.findings, 0)
  assert.equal(report.summary.uncheckedDifferences, 3)
  assert.doesNotMatch(JSON.stringify(redact(report)), /PRIVATE|partOf|media/)
  assert.equal(compare(source, source).summary.uncheckedDifferences, 0)

  // Covered changes stay findings and are never counted twice.
  const covered = compareResult({ valueInteger: 1, _issued: masked }, { valueString: '1' })
  assert.equal(covered.summary.findings, 2)
  assert.equal(covered.summary.uncheckedDifferences, 0)
})

test('incomplete comparisons take precedence over known changes and never report a pass', () => {
  const before = bundle(observation('a'), panel('a'))
  const after = bundle(observation('a', { status: 'amended' }), panel('unknown'))
  const result = compare(before, after)
  assert.equal(result.outcome, 'incomplete')
  assert.equal(result.summary.findings, 2)
  assert.equal(result.summary.unresolved, 1)
  assert.equal(result.summary.unchanged, 0)
})
