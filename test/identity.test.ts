import assert from 'node:assert/strict'
import test from 'node:test'
import { makeResolver, match } from '../src/identity.ts'
import type { Item } from '../src/types.ts'

function identifier(value: string, system = 'https://lab.example/results') {
  return { system, value }
}

function observation(index: number, id?: string, ...aliases: string[]): Item {
  return {
    index,
    resource: {
      resourceType: 'Observation',
      id,
      identifier: aliases.map((value) => identifier(value)),
    },
  }
}

function report(index: number, fullUrl?: string): Item {
  return { index, fullUrl, resource: { resourceType: 'DiagnosticReport', id: 'rep' } }
}

test('business aliases survive reordering, logical ID rewrites and repeated entries on one item', () => {
  const a = observation(0, 'old', 'a', 'b', 'a')
  const b = observation(1, 'new', 'b', 'a')
  const c = report(1)
  const d = report(0)
  c.resource.identifier = d.resource.identifier = [identifier('a')]
  assert.deepEqual(match([a, c], [d, b]), {
    pairs: [
      { before: a, after: b },
      { before: c, after: d },
    ],
    missing: [],
    added: [],
    uncertainBefore: [],
    uncertainAfter: [],
  })
})

test('business identities preserve case, namespace and tuple boundaries', () => {
  const a = observation(0, 'same')
  const b = observation(0, 'same')
  a.resource.identifier = [identifier('A'), identifier('b|c', 'urn:a')]
  b.resource.identifier = [
    identifier('a'),
    identifier('A', 'https://LAB.example/results'),
    identifier('c', 'urn:a|b'),
  ]
  assert.deepEqual(match([a], [b]), {
    pairs: [],
    missing: [a],
    added: [b],
    uncertainBefore: [],
    uncertainAfter: [],
  })
})

test('logical ID fallback requires both sides to lack a usable business identifier', () => {
  const a = observation(0, 'same')
  a.resource.identifier = [null, { value: 'A' }, identifier(' '), { system: 'urn:demo', value: 7 }]
  const b = observation(1, 'same')
  const c = observation(2, 'same', 'x')
  assert.deepEqual(match([a], [b]).pairs, [{ before: a, after: b }])
  assert.deepEqual(match([a], [c]).pairs, [])
  assert.deepEqual(match([c], [a]).pairs, [])
})

test('logical IDs belong to the same fullUrl or a shared local fixture namespace', () => {
  const a = { ...observation(0, 'x'), fullUrl: 'https://a.example/r4/Observation/x' }
  const b = { ...observation(1, 'x'), fullUrl: 'https://b.example/r4/Observation/x' }
  const local = observation(2, 'x')
  for (const other of [b, local, { ...b, fullUrl: 'https://a.example/other/Observation/x' }]) {
    assert.deepEqual(match([a], [other]), {
      pairs: [],
      missing: [a],
      added: [other],
      uncertainBefore: [],
      uncertainAfter: [],
    })
  }
  const a2 = { ...a, index: 1 }
  const b2 = { ...b, index: 0 }
  assert.deepEqual(match([a, b], [b2, a2]).pairs, [
    { before: a, after: a2 },
    { before: b, after: b2 },
  ])
  const inconsistent = { ...a, fullUrl: 'https://a.example/r4/Observation/y' }
  assert.deepEqual(match([inconsistent], [inconsistent]).uncertainBefore, [inconsistent])
  // A shared business identifier still allows a transfer between servers.
  a.resource.identifier = b.resource.identifier = [identifier('lab-result-1')]
  assert.deepEqual(match([a], [b]).pairs, [{ before: a, after: b }])
})

test('duplicate, missing and contradictory identities are unassessable on every affected side', () => {
  const before = [observation(0, 'one', 'a', 'b'), observation(1, 'two', 'c'), observation(2)]
  const after = [observation(0, 'x', 'a'), observation(1, 'y', 'b', 'c'), observation(2)]
  assert.deepEqual(match(before, after), {
    pairs: [],
    missing: [],
    added: [],
    uncertainBefore: before,
    uncertainAfter: after,
  })
  const aliases = [observation(0, 'one', 'a', 'b'), observation(1, 'two', 'b')]
  const unique = [observation(0, 'three', 'a')]
  assert.deepEqual(match(aliases, unique), {
    pairs: [],
    missing: [],
    added: [],
    uncertainBefore: aliases,
    uncertainAfter: unique,
  })
  const duplicateIds = [observation(0, 'one'), observation(1, 'one')]
  assert.deepEqual(match([], duplicateIds).uncertainAfter, duplicateIds)
})

test('relative references respect the reporting server even when another server reuses the ID', () => {
  const a = { ...observation(0, 'x'), fullUrl: 'https://a.example/r4/Observation/x' }
  const b = { ...observation(1, 'x'), fullUrl: 'https://b.example/r4/Observation/x' }
  const source = report(2, 'https://b.example/r4/DiagnosticReport/rep')
  const resolve = makeResolver([a, b, source])
  assert.equal(resolve(source, { reference: 'Observation/x' }), b)
  assert.equal(resolve(source, { reference: a.fullUrl }), a)
  assert.equal(resolve(source, { reference: 'https://c.example/r4/Observation/x' }), undefined)
  assert.equal(
    resolve(report(3, 'https://c.example/r4/DiagnosticReport/rep'), { reference: 'Observation/x' }),
    undefined,
  )
  assert.equal(resolve(source, { reference: source.fullUrl }), undefined)
  assert.equal(resolve(source, { reference: b.fullUrl, type: 'Patient' }), undefined)
})

test('exact URNs and logical identifiers resolve uniquely and repeated aliases stay local', () => {
  const a = {
    ...observation(0, 'x', 'A', 'A'),
    fullUrl: 'urn:uuid:187f552a-5e84-4dda-8d15-96d614711201',
  }
  const source = report(1, 'urn:uuid:187f552a-5e84-4dda-8d15-96d614711202')
  const resolve = makeResolver([a, source])
  assert.equal(resolve(source, { reference: a.fullUrl }), a)
  assert.equal(resolve(source, { identifier: identifier('A'), type: 'Observation' }), a)
  assert.equal(resolve(source, { reference: 'Observation/x' }), undefined)
  assert.equal(
    resolve(source, { reference: 'Observation/absent', identifier: identifier('A') }),
    undefined,
  )
  const ambiguous = makeResolver([a, { ...a, index: 2 }])
  assert.equal(ambiguous(source, { reference: a.fullUrl }), undefined)
  assert.equal(ambiguous(source, { identifier: identifier('A') }), undefined)
})

test('literal and identifier must resolve independently to the same observation', () => {
  const a = { ...observation(0, 'x', 'A', 'alias'), fullUrl: 'https://a.example/Observation/x' }
  const b = { ...observation(1, 'y', 'B'), fullUrl: 'https://a.example/Observation/y' }
  const source = report(2, 'https://a.example/DiagnosticReport/rep')
  const resolve = makeResolver([a, b, source])
  const ambiguous = makeResolver([a, b, source, observation(3, 'z', 'A')])
  for (const reference of [a.fullUrl, 'Observation/x']) {
    assert.equal(resolve(source, { reference, identifier: identifier('A') }), a)
    assert.equal(resolve(source, { reference, identifier: identifier('alias') }), a)
    assert.equal(resolve(source, { reference, identifier: identifier('B') }), undefined)
    assert.equal(resolve(source, { reference, identifier: identifier('missing') }), undefined)
    assert.equal(resolve(source, { reference, identifier: { value: 'A' } }), undefined)
    assert.equal(ambiguous(source, { reference, identifier: identifier('A') }), undefined)
  }
  const literalMissing = { reference: 'Observation/missing', identifier: identifier('A') }
  assert.equal(resolve(source, literalMissing), undefined)
})

test('a REST fullUrl conflicting with its resource ID or duplicated across entries is unresolved', () => {
  const source = report(0, 'https://a.example/DiagnosticReport/rep')
  const fullUrl = 'https://a.example/Observation/x'
  const a = { ...observation(1, 'x'), fullUrl }
  const b = { ...observation(2, 'y'), fullUrl }
  for (const resolve of [makeResolver([b]), makeResolver([a, b])]) {
    assert.equal(resolve(source, { reference: fullUrl }), undefined)
    assert.equal(resolve(source, { reference: 'Observation/x' }), undefined)
  }
})

test('fixtures without fullUrl allow only unique local references and reject unresolvable forms', () => {
  const a = observation(0, 'x')
  const source = report(1)
  const resolve = makeResolver([a, source])
  const local = { reference: 'Observation/x' }
  assert.equal(resolve(source, local), a)
  assert.equal(makeResolver([a, observation(2, 'x')])(source, local), undefined)
  for (const invalid of [
    null,
    {},
    3,
    'Observation/x',
    { identifier: { value: 'x' } },
    { reference: null },
    { reference: '#x' },
    { reference: 'Observation/x/_history/2' },
    { reference: 'https://elsewhere.example/Observation/x' },
    { reference: 'Patient/x' },
  ]) {
    assert.equal(resolve(source, invalid), undefined)
  }
})
