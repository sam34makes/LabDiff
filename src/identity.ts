import type { Item, Pair } from './types.ts'

// null denotes a collision. Keep it distinct from an absent key.
type Index = Map<string, Item | null>

function register(index: Index, key: string, item: Item) {
  index.set(key, index.has(key) ? null : item)
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function businessKey(type: string, identifier: unknown): string | undefined {
  if (!object(identifier) || !nonempty(identifier.system) || !nonempty(identifier.value)) {
    return undefined
  }
  // Tuple encoding preserves case and avoids collisions on embedded separators.
  return JSON.stringify([type, identifier.system, identifier.value])
}

function businessKeys(item: Item): Set<string> {
  const { resourceType, identifier } = item.resource
  const keys = new Set<string>()
  if (Array.isArray(identifier)) {
    for (const id of identifier) {
      const key = businessKey(resourceType, id)
      if (key !== undefined) keys.add(key)
    }
  }
  return keys
}

function indexSnapshot(items: Item[]) {
  const index: Index = new Map()
  const keysByItem = new Map<Item, Set<string>>()
  for (const item of items) {
    const keys = businessKeys(item)
    const { resourceType, id } = item.resource
    // Logical IDs are scoped to a server. Use the exact fullUrl when present,
    // or a shared local namespace only when both fixtures omit fullUrl.
    // Object keys cannot collide with the tuples used for business identifiers.
    if (!keys.size && nonempty(id) && /^[A-Za-z0-9.-]{1,64}$/.test(id)) {
      const address = item.fullUrl && restUrl.exec(item.fullUrl)
      if (!address || consistent(item, address)) {
        keys.add(JSON.stringify({ resourceType, id, fullUrl: item.fullUrl }))
      }
    }
    keysByItem.set(item, keys)
    for (const key of keys) register(index, key, item)
  }
  return { index, keysByItem }
}

function candidates(snapshot: ReturnType<typeof indexSnapshot>, other: Index) {
  const result = new Map<Item, Item | null | undefined>()
  for (const [item, keys] of snapshot.keysByItem) {
    let candidate: Item | null | undefined = keys.size ? undefined : null
    for (const key of keys) {
      const found = other.get(key)
      if (
        snapshot.index.get(key) === null ||
        found === null ||
        (found && candidate && candidate !== found)
      ) {
        candidate = null
        break
      }
      if (found) candidate = found
    }
    result.set(item, candidate)
  }
  return result
}

export function match(before: Item[], after: Item[]) {
  const left = indexSnapshot(before)
  const right = indexSnapshot(after)
  const forward = candidates(left, right.index)
  const reverse = candidates(right, left.index)

  const pairs: Pair[] = []
  const missing: Item[] = []
  const added: Item[] = []
  const uncertainBefore: Item[] = []
  const uncertainAfter: Item[] = []
  // A match must be unique in both directions, including every alias.
  for (const item of before) {
    const target = forward.get(item)
    if (target === undefined) missing.push(item)
    else if (!target || reverse.get(target) !== item) uncertainBefore.push(item)
    else pairs.push({ before: item, after: target })
  }
  for (const item of after) {
    const source = reverse.get(item)
    if (source === undefined) added.push(item)
    else if (!source || forward.get(source) !== item) uncertainAfter.push(item)
  }
  return { pairs, missing, added, uncertainBefore, uncertainAfter }
}

const relativeObservation = /^Observation\/([A-Za-z0-9.-]{1,64})$/
const restUrl =
  /^(https?:\/\/[^/?#\s]+(?:\/[^/?#\s]*)*)\/(DiagnosticReport|Observation)\/([A-Za-z0-9.-]{1,64})$/

function consistent(item: Item, address: RegExpExecArray) {
  return (
    address[2] === item.resource.resourceType &&
    (item.resource.id === undefined || address[3] === item.resource.id)
  )
}

/** Resolve DiagnosticReport.result and Observation.hasMember within one snapshot. */
export function makeResolver(items: Item[]): (source: Item, reference: unknown) => Item | undefined {
  const urls: Index = new Map()
  const ids: Index = new Map()
  const identifiers: Index = new Map()
  const servers = new Map<string, Map<string, Item>>()
  for (const item of items) {
    if (nonempty(item.fullUrl)) register(urls, item.fullUrl, item)
    if (item.resource.resourceType !== 'Observation') continue
    if (nonempty(item.resource.id)) register(ids, item.resource.id, item)
    for (const key of businessKeys(item)) register(identifiers, key, item)
  }
  // Index the unique targets by REST base once. A large server URL should
  // only be parsed once even if the report contains thousands of results.
  for (const [url, item] of urls) {
    if (!item || item.resource.resourceType !== 'Observation') continue
    const address = restUrl.exec(url)
    if (!address) continue
    if (!consistent(item, address)) {
      urls.set(url, null)
      continue
    }
    const targets = servers.get(address[1]) ?? new Map<string, Item>()
    targets.set(address[3], item)
    servers.set(address[1], targets)
  }
  const contexts = new Map<Item, Map<string, Item> | undefined>()
  function resolveLiteral(source: Item, literal: unknown): Item | undefined {
    if (!nonempty(literal)) return undefined
    const relative = relativeObservation.exec(literal)
    if (relative) {
      if (source.fullUrl === undefined) {
        // Local fixture convention, only when both entries omit fullUrl.
        const target = ids.get(relative[1])
        return target && target.fullUrl === undefined ? target : undefined
      }
      if (!contexts.has(source)) {
        const address = restUrl.exec(source.fullUrl)
        const targets = address && consistent(source, address) ? servers.get(address[1]) : undefined
        contexts.set(source, targets)
      }
      return contexts.get(source)?.get(relative[1])
    }
    if (!/^[a-z][a-z0-9+.-]*:[^\s?#]+$/i.test(literal) || literal.includes('/_history/')) {
      return undefined
    }
    const target = urls.get(literal)
    return target?.resource.resourceType === 'Observation' ? target : undefined
  }
  return (source, reference) => {
    if (!object(reference)) return undefined
    const { type, identifier } = reference
    if (
      type !== undefined &&
      type !== 'Observation' &&
      type !== 'http://hl7.org/fhir/StructureDefinition/Observation'
    )
      return undefined
    const key = businessKey('Observation', identifier)
    const logical = key ? (identifiers.get(key) ?? undefined) : undefined
    if (!('reference' in reference)) return logical
    const target = resolveLiteral(source, reference.reference)
    // When both addresses are supplied, neither can vouch for the other.
    if ('identifier' in reference && logical !== target) return undefined
    return target
  }
}
