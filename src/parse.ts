import type { Item, Resource } from './types.ts'

export class InputError extends Error {
  override name = 'InputError'
}

/** JSON number as written, including trailing zeros and exponent notation. */
export class Decimal {
  readonly raw: string
  constructor(raw: string) {
    this.raw = raw
  }
}

const maxBytes = 5 * 1024 * 1024
const maxDepth = 64
const maxEntries = 5000

// JSON.parse alone collapses duplicate keys and rounds numbers before a reviver
// sees them. Use it only to decode a single, already delimited string.
function readJSON(text: string): unknown {
  if (
    typeof text !== 'string' ||
    text.length > maxBytes ||
    new TextEncoder().encode(text).length > maxBytes
  ) {
    throw new InputError('Expected JSON text of at most 5 MiB.')
  }
  const number = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y
  const spaces = /[ \r\n\t]*/y
  let pos = 0

  function invalid(): never {
    throw new InputError(`Invalid JSON at character ${pos + 1}.`)
  }
  function peek() {
    spaces.lastIndex = pos
    spaces.test(text)
    pos = spaces.lastIndex
    return text[pos]
  }
  function take(char: string): boolean {
    if (peek() !== char) return false
    pos++
    return true
  }
  function quoted(): string {
    const start = pos++
    while (pos < text.length) {
      const char = text[pos++]
      if (char === '\\') pos++
      if (char === '"') {
        try {
          return JSON.parse(text.slice(start, pos))
        } catch {
          // Native parser messages may quote sensitive input.
          invalid()
        }
      }
    }
    invalid()
  }
  function value(depth: number, entries = false): unknown {
    const char = peek()
    if (char === '"') return quoted()
    if ((char === '{' || char === '[') && depth >= maxDepth) {
      throw new InputError('JSON nesting exceeds 64 levels.')
    }
    if (take('{')) {
      const object: Resource = Object.create(null)
      if (take('}')) return object
      do {
        if (peek() !== '"') invalid()
        const key = quoted()
        if (Object.hasOwn(object, key)) throw new InputError('Duplicate JSON object key.')
        if (!take(':')) invalid()
        object[key] = value(depth + 1, depth === 0 && key === 'entry')
      } while (take(','))
      if (!take('}')) invalid()
      return object
    }
    if (take('[')) {
      const array: unknown[] = []
      if (take(']')) return array
      do {
        if (entries && array.length >= maxEntries) throw new InputError('Bundle exceeds 5000 entries.')
        array.push(value(depth + 1))
      } while (take(','))
      if (!take(']')) invalid()
      return array
    }
    if (text.startsWith('true', pos)) {
      pos += 4
      return true
    }
    if (text.startsWith('false', pos)) {
      pos += 5
      return false
    }
    if (text.startsWith('null', pos)) {
      pos += 4
      return null
    }
    number.lastIndex = pos
    const token = number.exec(text)
    if (!token) invalid()
    pos = number.lastIndex
    return new Decimal(token[0])
  }

  const root = value(0)
  if (peek() !== undefined) invalid()
  return root
}

// Guard the structures used by the comparison. Terminology, profiles and
// FHIR invariants beyond these checks belong in a separate FHIR validator.
type Check = (value: unknown, path: string) => void
type Fields = Record<string, Check>

function malformed(path: string): never {
  throw new InputError(`Missing or malformed ${path}.`)
}

function object(value: unknown, path: string): Resource {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value instanceof Decimal)
    malformed(path)
  return value
}

function fields(schema: Fields, required: string[] = []): Check {
  const checks = Object.entries(schema)
  return (value, path) => {
    const obj = object(value, path)
    if (!Object.keys(obj).length) malformed(path)
    for (const key of required) if (obj[key] === undefined) malformed(`${path}.${key}`)
    for (const [key, check] of checks) {
      if (obj[key] !== undefined) check(obj[key], `${path}.${key}`)
    }
  }
}

function list(check: Check): Check {
  return (value, path) => {
    if (!Array.isArray(value)) malformed(path)
    value.forEach((item, i) => check(item, `${path}[${i}]`))
  }
}

const string: Check = (v, p) => {
  if (typeof v !== 'string' || !v.trim()) malformed(p)
}
const boolean: Check = (v, p) => {
  if (typeof v !== 'boolean') malformed(p)
}
const decimal: Check = (v, p) => {
  if (!(v instanceof Decimal)) malformed(p)
}
const integer: Check = (v, p) => {
  if (!(v instanceof Decimal) || !/^-?\d+$/.test(v.raw)) malformed(p)
}
const period = fields({ start: string, end: string })
const coding = fields({
  system: string,
  code: string,
  version: string,
  display: string,
  userSelected: boolean,
})
const concept = fields({ coding: list(coding), text: string })
const identifier = fields({ system: string, value: string, use: string, type: concept, period })
const reference = fields({ reference: string, identifier, type: string, display: string })
const primitiveMetadata = fields({ id: string, extension: list(fields({ url: string }, ['url'])) })
const quantity = fields({
  value: decimal,
  comparator: string,
  system: string,
  unit: string,
  code: string,
})
const range = fields({ low: quantity, high: quantity })
const referenceRange = fields({
  low: quantity,
  high: quantity,
  text: string,
  type: concept,
  appliesTo: list(concept),
  age: range,
})
const choices: Fields = {
  valueQuantity: quantity,
  valueCodeableConcept: concept,
  valueString: string,
  valueBoolean: boolean,
  valueInteger: integer,
  valueTime: string,
  valueDateTime: string,
  _valueString: primitiveMetadata,
  _valueBoolean: primitiveMetadata,
  _valueInteger: primitiveMetadata,
  _valueTime: primitiveMetadata,
  _valueDateTime: primitiveMetadata,
  valuePeriod: period,
  valueRange: range,
  valueRatio: fields({ numerator: quantity, denominator: quantity }),
  valueSampledData: fields({
    origin: quantity,
    period: decimal,
    dimensions: integer,
    data: string,
    factor: decimal,
    lowerLimit: decimal,
    upperLimit: decimal,
  }),
}
// Comparison paths come from this fixed schema, never keys supplied by a bundle.
export const resultMetadataKeys = Object.freeze(
  Object.keys(choices).filter((key) => key.startsWith('_')),
)

function choice(obj: Resource, path: string, prefix: string, options: Fields): boolean {
  let found: string | undefined
  for (const key of Object.keys(obj)) {
    // A primitive and its metadata are one choice. Either can appear alone.
    const name = key.startsWith('_') ? key.slice(1) : key
    if (!name.startsWith(prefix)) continue
    // Only use known field names in diagnostics.
    const field = `${path}.${prefix}[x]`
    if ((found && found !== name) || !Object.hasOwn(options, key)) malformed(field)
    options[key](obj[key], `${path}.${key}`)
    found = name
  }
  return found !== undefined
}

const resultFields = fields(
  {
    code: concept,
    dataAbsentReason: concept,
    interpretation: list(concept),
    referenceRange: list(referenceRange),
  },
  ['code'],
)
const result: Check = (value, path) => {
  const obj = object(value, path)
  resultFields(obj, path)
  if (choice(obj, path, 'value', choices) && obj.dataAbsentReason !== undefined) {
    throw new InputError(`Conflicting value[x] and dataAbsentReason at ${path}.`)
  }
}
const common = fields(
  {
    id: string,
    status: string,
    identifier: list(identifier),
    basedOn: list(reference),
    subject: reference,
    implicitRules: string,
    issued: string,
    _issued: primitiveMetadata,
    category: list(concept),
    encounter: reference,
    performer: list(reference),
  },
  ['status'],
)
const effective = {
  effectiveDateTime: string,
  _effectiveDateTime: primitiveMetadata,
  effectivePeriod: period,
}
const observationEffective = {
  ...effective,
  effectiveInstant: string,
  _effectiveInstant: primitiveMetadata,
  effectiveTiming: object,
}
const observation = fields({
  component: list(result),
  focus: list(reference),
  specimen: reference,
  hasMember: list(reference),
  derivedFrom: list(reference),
  method: concept,
  bodySite: concept,
  device: reference,
  note: list(fields({ text: string })),
})
const report = fields(
  {
    code: concept,
    result: list(reference),
    specimen: list(reference),
    conclusion: string,
    conclusionCode: list(concept),
    presentedForm: list(fields({ contentType: string, data: string, url: string, title: string })),
  },
  ['code'],
)

export function parseBundle(text: string): { items: Item[]; ignored: number } {
  const bundle = object(readJSON(text), 'Bundle')
  if (bundle.resourceType !== 'Bundle' || !Array.isArray(bundle.entry)) {
    throw new InputError('Expected a FHIR Bundle with an entry array.')
  }
  const items: Item[] = []
  let ignored = 0
  for (const [index, raw] of bundle.entry.entries()) {
    const path = `Bundle.entry[${index}]`
    const entry = object(raw, path)
    if (entry.fullUrl !== undefined) string(entry.fullUrl, `${path}.fullUrl`)
    const resource = object(entry.resource, `${path}.resource`)
    string(resource.resourceType, `${path}.resource.resourceType`)
    const type = resource.resourceType
    if (type !== 'Observation' && type !== 'DiagnosticReport') {
      ignored++
      continue
    }
    const location = `${path}.${type}`
    common(resource, location)
    if (type === 'Observation') {
      choice(resource, location, 'effective', observationEffective)
      observation(resource, location)
      result(resource, location)
    } else {
      choice(resource, location, 'effective', effective)
      report(resource, location)
    }
    const item: Item = { index, resource }
    if (entry.fullUrl !== undefined) item.fullUrl = entry.fullUrl
    items.push(item)
  }
  return { items, ignored }
}
