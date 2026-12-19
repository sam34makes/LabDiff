import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Decimal, InputError, parseBundle } from '../src/parse.ts'

const observation = { resourceType: 'Observation', status: 'final', code: { text: 'Example' } }
const report = { ...observation, resourceType: 'DiagnosticReport' }
function bundle(...resources: unknown[]): string {
  return JSON.stringify({ resourceType: 'Bundle', entry: resources.map((resource) => ({ resource })) })
}

test('retains the input index, local fullUrl and count of ignored resources', () => {
  const { items, ignored } = parseBundle(
    JSON.stringify({
      resourceType: 'Bundle',
      entry: [
        { resource: { resourceType: 'Patient' } },
        { resource: observation, fullUrl: 'urn:uuid:example' },
        { resource: { resourceType: 'Specimen' } },
        { resource: { ...report, result: [] } },
      ],
    }),
  )
  assert.equal(ignored, 2)
  assert.deepEqual(
    items.map((i) => [i.index, i.resource.resourceType, i.fullUrl]),
    [
      [1, 'Observation', 'urn:uuid:example'],
      [3, 'DiagnosticReport', undefined],
    ],
  )
  assert.deepEqual(parseBundle(bundle()), { items: [], ignored: 0 })
})

test('preserves every number verbatim, including quantities and unknown fields', () => {
  const raw = ['-0', '0.100', '9007199254740993', '-15.0600e-24', '1E+400']
  const text = bundle({ ...observation, valueQuantity: { value: 'REPLACE' }, extras: 'LIST' })
    .replace('"REPLACE"', raw[1])
    .replace('"LIST"', '[' + raw.join(',') + ']')
  const { resource } = parseBundle(text).items[0]
  assert.deepEqual(resource.valueQuantity.value, new Decimal('0.100'))
  assert.deepEqual(
    resource.extras,
    raw.map((token) => new Decimal(token)),
  )
})

test('decodes JSON strings and keeps object keys inert', () => {
  const valueString = 'a "quote", tabs\t, line\n, Unicode 🧾 and slash\\'
  const text = bundle({
    ...observation,
    valueString,
    ['__proto__']: { injected: true },
    constructor: 'ok',
  })
  const { resource } = parseBundle(' \n\t' + text + '\r').items[0]
  assert.equal(resource.valueString, valueString)
  assert.equal(Object.getPrototypeOf(resource), null)
  assert.equal(resource.__proto__.injected, true)
  assert.equal(resource.injected, undefined)
  assert.equal(resource.constructor, 'ok')
})

test('rejects duplicate keys, including escaped aliases nested in ignored entries', () => {
  const text = bundle({ resourceType: 'Patient', text: 'REPLACE' }).replace(
    '"REPLACE"',
    '{"a":1,"\\u0061":2}',
  )
  assert.throws(() => parseBundle(text), /Duplicate JSON/)
  assert.throws(() => parseBundle('{"resourceType":"Bundle","entry":[],"entry":[]}'), /Duplicate JSON/)
})

test('strict JSON syntax applies to every field', () => {
  const valid = bundle({ ...observation, extra: 'REPLACE' })
  for (const token of [
    '1.',
    '00',
    '1e-',
    '1e',
    '+1',
    '.1',
    '--2',
    'Infinity',
    'NaN',
    '0x1',
    'true1',
    'nul',
    '[1,]',
    '[,1]',
    '[1 2]',
    '{x:0}',
    '{"x":0,}',
    '{"x" 0}',
    '/*x*/0',
    '"bad\\u0t00"',
    '"bad\\q"',
    '"line\n"',
    '"unclosed',
    '\u00a01',
  ]) {
    assert.throws(() => parseBundle(valid.replace('"REPLACE"', token)), InputError, token)
  }
  assert.throws(() => parseBundle(valid + 'null'), InputError)
  assert.throws(() => parseBundle(''), InputError)
})

test('diagnostics never echo user-provided keys or payloads', () => {
  const marker = 'EXAMPLE-SECRET'
  for (const text of [
    '{"EXAMPLE-SECRET":"\\q"}',
    '{"EXAMPLE-SECRET":1,"EXAMPLE-SECRET":2}',
    bundle({ ...observation, ['value' + marker]: 'value' }),
    bundle({ ...observation, identifier: [{ value: { marker } }] }),
    bundle({ ...report, result: [{ reference: [marker] }] }),
  ]) {
    assert.throws(
      () => parseBundle(text),
      (e) => e instanceof InputError && !e.message.includes(marker),
    )
  }
})

test('limits UTF-8 bytes, counting multibyte characters and allowing exactly 5 MiB', () => {
  const text = bundle()
  const atLimit = text.padEnd(5 * 1024 * 1024)
  assert.equal(parseBundle(atLimit).items.length, 0)
  assert.throws(() => parseBundle(atLimit + ' '), /5 MiB/)
  const multibyte = bundle({ ...observation, valueString: 'Ω'.repeat(3 * 1024 * 1024) })
  assert.throws(() => parseBundle(multibyte), /5 MiB/)
})

test('limits object and array nesting to 64 containers', () => {
  function nested(n: number) {
    return '{"resourceType":"Bundle","entry":[],"extra":' + '['.repeat(n) + '0' + ']'.repeat(n) + '}'
  }
  assert.doesNotThrow(() => parseBundle(nested(63)))
  assert.throws(() => parseBundle(nested(64)), /64/)
  assert.throws(() => parseBundle('{"x":'.repeat(10000)), /64/)
})

test('caps all entries including non-lab resources', () => {
  const patients = Array(5000).fill({ resourceType: 'Patient' })
  assert.equal(parseBundle(bundle(...patients)).ignored, 5000)
  assert.throws(() => parseBundle(bundle(...patients, observation)), /5000/)
})

test('requires a Bundle, entry array, typed resources and basic lab fields', () => {
  for (const invalid of [
    null,
    [],
    1,
    {},
    { entry: [] },
    { resourceType: 'Bundle' },
    { resourceType: 'Bundle', entry: [null] },
    { resourceType: 'Bundle', entry: [{}] },
    { resourceType: 'Bundle', entry: [{ fullUrl: 1, resource: report }] },
  ]) {
    assert.throws(() => parseBundle(JSON.stringify(invalid)), InputError)
  }
  for (const resource of [
    null,
    {},
    5,
    [],
    { resourceType: 1 },
    { ...report, status: ' ' },
    { ...observation, code: undefined },
    { ...report, code: [] },
    { ...observation, status: undefined },
  ]) {
    assert.throws(() => parseBundle(bundle(resource)), InputError)
  }
})

test('checks nested shapes on observations, components and report results', () => {
  for (const bad of [
    { identifier: {} },
    { identifier: [null] },
    { identifier: [{ value: 7 }] },
    { subject: 'Patient/1' },
    { code: { coding: [{ code: 23 }] } },
    { component: {} },
    { component: [null] },
    { component: [{ valueBoolean: false }] },
    { component: [{ code: { text: 'X' }, valueQuantity: { value: '1' } }] },
    { valueQuantity: { value: '1.2' } },
    { valueQuantity: { value: null } },
    { valueInteger: 0.1 },
    { valueBoolean: 0 },
    { valueString: null },
    { valueBoolean: false, valueInteger: 0 },
    { dataAbsentReason: { text: 'Unknown' }, valueInteger: 0 },
    { effectiveDateTime: '2021', effectivePeriod: { end: '2022' } },
    { referenceRange: [{ high: { value: false } }] },
    { interpretation: 'high' },
  ])
    assert.throws(() => parseBundle(bundle({ ...observation, ...bad })), InputError)
  for (const result of [{}, ['Observation/x'], [null], [{ reference: 1 }], [{ identifier: [] }]]) {
    assert.throws(() => parseBundle(bundle({ ...report, result })), InputError)
  }
})

test('accepts empty arrays, zero, false and identifier-only references', () => {
  const text = bundle(
    { ...observation, component: [], interpretation: [], valueInteger: 0 },
    { ...observation, identifier: [], valueBoolean: false },
    { ...report, result: [{ identifier: { system: 'urn:lab', value: 'A' } }] },
  )
  const { items } = parseBundle(text)
  assert.deepEqual(items[0].resource.valueInteger, new Decimal('0'))
  assert.equal(items[1].resource.valueBoolean, false)
  assert.equal(items.length, 3)
})
