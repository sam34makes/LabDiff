import { Decimal, resultMetadataKeys } from './parse.ts'
import type { Kind, Resource } from './types.ts'

export type Change = {
  kind: Kind
  rule: string
  title: string
  explanation: string
  path: string
  before: string | null
  after: string | null
}
export type Emit = (change: Change) => void

// Sort only collections where this comparison deliberately ignores order.
// Preserve multiplicity. JSON object order never carries meaning.
const unordered = new Set([
  'coding',
  'interpretation',
  'referenceRange',
  'appliesTo',
  'conclusionCode',
  'category',
  'identifier',
  'contained',
])
function canonical(value: any, field = ''): string {
  if (value instanceof Decimal) return value.raw
  if (Array.isArray(value)) {
    const parts = value.map((v) => canonical(v))
    if (unordered.has(field)) parts.sort()
    return '[' + parts.join(',') + ']'
  }
  if (value && typeof value === 'object') {
    return (
      '{' +
      Object.keys(value)
        .sort()
        .map((key) => JSON.stringify(key) + ':' + canonical(value[key], key))
        .join(',') +
      '}'
    )
  }
  return JSON.stringify(value)
}

function brief(text: string): string {
  return text.length > 500 ? text.slice(0, 499) + '…' : text
}

export function nameOf(resource: Resource): string {
  const coding = resource.code.coding?.[0]
  return brief(
    resource.code.text ?? coding?.display ?? coding?.code ?? resource.resourceType ?? 'Component',
  )
}

function evidence(value: any): string | null {
  if (value === undefined) return null
  return brief(typeof value === 'string' ? value : canonical(value))
}

const suffix = { removed: 'removed', added: 'added', changed: 'changed' }
function difference(
  path: string,
  a: any,
  b: any,
  emit: Emit,
  rule: string,
  label: string,
  explanation: string,
) {
  const field = path.split('.').at(-1)
  if (a === b || canonical(a, field) === canonical(b, field)) return
  const kind = a === undefined ? 'added' : b === undefined ? 'removed' : 'changed'
  emit({
    path,
    rule,
    kind,
    title: label + ' ' + suffix[kind],
    explanation,
    before: evidence(a),
    after: evidence(b),
  })
}

// Compare the coefficient and exponent exactly, without converting to a JS float.
// Bound exponent arithmetic on arbitrary JSON. Fall back to a general change.
function numericKey(token: string): string | undefined {
  const [mantissa, exponent = '0'] = token.toLowerCase().split('e')
  if (exponent.length > 8) return
  const [whole, fraction = ''] = mantissa.replace('-', '').split('.')
  const digits = (whole + fraction).replace(/^0+/, '')
  if (!digits) return '0'
  let end = digits.length
  while (digits[end - 1] === '0') end--
  return (
    (mantissa.startsWith('-') ? '-' : '') +
    digits.slice(0, end) +
    'e' +
    (Number(exponent) - fraction.length + digits.length - end)
  )
}

function quantity(a: Resource, b: Resource, prefix: string, emit: Emit) {
  const at = prefix + 'valueQuantity.'
  difference(
    at + 'comparator',
    a.comparator,
    b.comparator,
    emit,
    'comparator',
    'Comparator',
    'A comparator qualifies the number. Removing “<” changes a bound into an apparently exact value. Check the mapping for Quantity.comparator.',
  )
  for (const key of ['extension', '_value', '_comparator', '_unit', '_code', '_system']) {
    difference(
      at + key,
      a[key],
      b[key],
      emit,
      'extension',
      'Quantity metadata',
      'The extensions or primitive metadata on this quantity changed. Check how the receiver handles this field.',
    )
  }
  const leftKey = a.value && numericKey(a.value.raw)
  const sameValue = leftKey !== undefined && b.value && leftKey === numericKey(b.value.raw)
  if (sameValue) {
    difference(
      at + 'value',
      a.value,
      b.value,
      emit,
      'precision',
      'Decimal representation',
      'The number is equivalent, but its written precision or notation differs. Check decimal serialization and retained trailing zeros.',
    )
  } else {
    difference(
      at + 'value',
      a.value,
      b.value,
      emit,
      'value',
      'Numeric value',
      'Check the number and its associated units against the source. LabDiff does not convert values or infer clinical significance.',
    )
  }
  for (const [field, label] of [
    ['code', 'Unit code'],
    ['unit', 'Unit label'],
    ['system', 'Unit system'],
  ]) {
    difference(
      at + field,
      a[field],
      b[field],
      emit,
      'unit',
      label,
      'The unit code, system and display label are compared independently. Verify that the receiving system interprets the number in the intended units.',
    )
  }
}

function metadata(a: Resource, b: Resource, prefix: string, keys: readonly string[], emit: Emit) {
  for (const key of keys) {
    difference(
      prefix + key,
      a[key],
      b[key],
      emit,
      'extension',
      key.startsWith('_value') ? 'Result metadata' : 'Time metadata',
      'FHIR primitive metadata can explain a missing value. Check the extensions even when the value itself is unchanged.',
    )
  }
}

function result(a: Resource, b: Resource, prefix: string, emit: Emit) {
  metadata(a, b, prefix, resultMetadataKeys, emit)
  const left = Object.keys(a).find((key) => key.startsWith('value'))
  const right = Object.keys(b).find((key) => key.startsWith('value'))
  if (left === 'valueQuantity' && right === left) {
    quantity(a[left], b[left], prefix, emit)
  } else if (left || right) {
    const field = left && right && left !== right ? 'value[x]' : (left ?? right)!
    difference(
      prefix + field,
      left ? { [left]: a[left] } : undefined,
      right ? { [right]: b[right] } : undefined,
      emit,
      'value',
      'Result value',
      'Review the complete value and its FHIR datatype. A changed representation may alter what a receiver can read.',
    )
  }
  for (const [key, label, explanation] of [
    [
      'dataAbsentReason',
      'Absence reason',
      'A reason for a missing value can distinguish several states. Verify the source coding.',
    ],
    [
      'referenceRange',
      'Reference range',
      'The interval gives context to the result. Check bounds, units, text and applicability in the export.',
    ],
    [
      'interpretation',
      'Interpretation',
      'The source interpretation carries context separately from the result. Check its coding and text.',
    ],
  ])
    difference(prefix + key, a[key], b[key], emit, key, label, explanation)
}

function componentGroups(items: Resource[] = []) {
  const groups = new Map<string, { item: Resource; index: number }[]>()
  items.forEach((item, index) => {
    const keys = (item.code.coding ?? [])
      .filter((c: Resource) => c.system && c.code)
      .map((c: Resource) => [c.system, c.code])
    const key = keys.length ? canonical(keys, 'coding') : canonical(item.code)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push({ item, index })
  })
  return groups
}

function components(a: Resource, b: Resource, emit: Emit) {
  const left = componentGroups(a.component)
  const right = componentGroups(b.component)
  for (const key of new Set([...left.keys(), ...right.keys()])) {
    const l = left.get(key) ?? []
    const r = right.get(key) ?? []
    if (l.length > 1 || r.length > 1) {
      const group = (rows: typeof l) => rows.map(({ item }) => canonical(item)).sort()
      if (JSON.stringify(group(l)) !== JSON.stringify(group(r))) {
        emit({
          kind: 'unresolved',
          rule: 'component-identity',
          title: 'Repeated component code',
          path: 'component',
          explanation:
            'Multiple components share the same code and their content differs. Compare the group manually.',
          before: String(l.length),
          after: String(r.length),
        })
      }
      continue
    }
    const path = 'component[' + (l[0] ?? r[0]).index + ']'
    const x = l[0]?.item
    const y = r[0]?.item
    if (x && y) {
      difference(
        path + '.code',
        x.code,
        y.code,
        emit,
        'code',
        'Component code',
        'Check the component coding and display text.',
      )
      difference(
        path + '.modifierExtension',
        x.modifierExtension,
        y.modifierExtension,
        emit,
        'modifierExtension',
        'Component modifier',
        'A modifier can change the interpretation of a component. Review the extension.',
      )
      difference(
        path + '.extension',
        x.extension,
        y.extension,
        emit,
        'extension',
        'Component extension',
        'The extension content or order changed. Review the component against the source.',
      )
      result(x, y, path + '.', emit)
    } else {
      difference(
        path,
        x,
        y,
        emit,
        'component',
        'Component',
        'This component code was only found on one side of the comparison.',
      )
    }
  }
}

/** Emit differences in covered fields. Return how many other top-level fields differ. */
export function inspectFields(a: Resource, b: Resource, emit: Emit): number {
  const observation = a.resourceType === 'Observation'
  const common = [
    'identifier',
    'basedOn',
    'status',
    'code',
    'subject',
    'category',
    'effectiveDateTime',
    'effectivePeriod',
    'issued',
    'specimen',
    'encounter',
    'performer',
    'modifierExtension',
    'implicitRules',
    'extension',
  ]
  const extra = observation
    ? [
        'effectiveInstant',
        'effectiveTiming',
        'bodySite',
        'method',
        'device',
        'note',
        'derivedFrom',
        'focus',
      ]
    : ['conclusion', 'conclusionCode', 'presentedForm']
  for (const key of [...common, ...extra]) {
    const title = key[0].toUpperCase() + key.slice(1).replace(/[A-Z]/g, (c) => ' ' + c.toLowerCase())
    difference(
      key,
      a[key],
      b[key],
      emit,
      key,
      title,
      'Check this field against the source snapshot. Intentional edits and changes to literal references outside the result graph can also appear here.',
    )
  }
  // A local reference such as "#p" stays the same when its target changes.
  difference(
    'contained',
    a.contained,
    b.contained,
    emit,
    'contained',
    'Contained resources',
    'Local references such as subject or specimen can point into this list. Check that the export still describes the same patient, specimen or other target.',
  )
  const times = observation
    ? ['_effectiveDateTime', '_effectiveInstant', '_issued']
    : ['_effectiveDateTime', '_issued']
  metadata(a, b, '', times, emit)
  if (observation) {
    result(a, b, '', emit)
    components(a, b, emit)
  }
  // Logical IDs may be rewritten. Links are compared separately in compare.ts.
  const covered = new Set([
    'resourceType',
    'id',
    'contained',
    ...common,
    ...extra,
    ...times,
    ...(observation
      ? ['dataAbsentReason', 'referenceRange', 'interpretation', 'component', 'hasMember']
      : ['result']),
  ])
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(
    (key) =>
      !covered.has(key) &&
      !(observation && /^_?value/.test(key)) &&
      canonical(a[key], key) !== canonical(b[key], key),
  ).length
}
