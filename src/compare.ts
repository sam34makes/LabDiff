import { inspectFields, nameOf } from './fields.ts'
import type { Emit } from './fields.ts'
import { makeResolver, match } from './identity.ts'
import { InputError, parseBundle } from './parse.ts'
import type { Finding, Item, Pair, Report } from './types.ts'

function read(text: string, side: string) {
  try {
    return parseBundle(text)
  } catch (error) {
    if (error instanceof InputError) throw new InputError(side + ' bundle — ' + error.message)
    throw error
  }
}

// Compare links by the crosswalk of matched resources, never by their spelling.
// A missing link is different from one whose destination we cannot determine.
function graph(before: Item[], after: Item[], matches: ReturnType<typeof match>) {
  const resolveBefore = makeResolver(before)
  const resolveAfter = makeResolver(after)
  const crosswalk = new Map(matches.pairs.map((p) => [p.after, p.before]))
  const uncertain = new Set([...matches.uncertainBefore, ...matches.uncertainAfter])
  return function inspectLinks(pair: Pair, emit: Emit) {
    const path = pair.before.resource.resourceType === 'DiagnosticReport' ? 'result' : 'hasMember'
    const counts = new Map<Item, number>()
    let unresolved = false
    for (const [source, resolve, step] of [
      [pair.before, resolveBefore, 1],
      [pair.after, resolveAfter, -1],
    ] as const) {
      for (const ref of source.resource[path] ?? []) {
        const destination = resolve(source, ref)
        if (!destination || uncertain.has(destination)) {
          unresolved = true
          continue
        }
        const target = crosswalk.get(destination) ?? destination
        counts.set(target, (counts.get(target) ?? 0) + step)
      }
    }
    const label = path === 'result' ? 'Result link' : 'Member link'
    if (unresolved) {
      emit({
        kind: 'unresolved',
        rule: 'link-target',
        title: label + ' unresolved',
        path,
        before: null,
        after: null,
        explanation:
          'At least one destination is missing, ambiguous or unsupported. This set of links could not be compared. Include the referenced observations and check their addresses.',
      })
      return
    }
    for (const [target, count] of counts) {
      if (!count) continue
      const value = nameOf(target.resource) + (Math.abs(count) > 1 ? ' × ' + Math.abs(count) : '')
      const kind = count > 0 ? 'removed' : 'added'
      emit({
        kind,
        rule: 'link',
        title: label + ' ' + kind,
        path,
        before: count > 0 ? value : null,
        after: count < 0 ? value : null,
        explanation:
          'The number of links to this observation changed. Check panel membership and reference rewrites, even if the observation itself still exists.',
      })
    }
  }
}

/** Compare two R4 JSON snapshots. Pass the original texts to preserve decimals. */
export function compare(beforeText: string, afterText: string): Report {
  const left = read(beforeText, 'Source')
  const right = read(afterText, 'Export')
  if (!left.items.length)
    throw new InputError('The source needs at least one Observation or DiagnosticReport.')
  const matches = match(left.items, right.items)
  const inspectLinks = graph(left.items, right.items, matches)
  const findings: Finding[] = []
  let unchanged = 0
  let uncheckedDifferences = 0

  function reporter(before?: Item, after?: Item): Emit {
    const item = (before ?? after)!
    const label = nameOf(item.resource)
    const loinc = item.resource.code.coding?.find(
      (c: { system?: string }) => c.system === 'http://loinc.org',
    )?.code
    function quantity(item?: Item) {
      const q = item?.resource.valueQuantity
      return q?.value && [q.value.raw, q.unit ?? q.code].filter(Boolean).join(' ').slice(0, 100)
    }
    return (change) => {
      if (findings.length >= 10000)
        throw new InputError('More than 10,000 findings. Compare smaller, self-contained bundles.')
      findings.push({
        ...change,
        label,
        loinc,
        quantityBefore: change.path === 'valueQuantity.comparator' ? quantity(before) : undefined,
        quantityAfter: change.path === 'valueQuantity.comparator' ? quantity(after) : undefined,
        resourceType: item.resource.resourceType,
        beforeIndex: before?.index ?? null,
        afterIndex: after?.index ?? null,
      })
    }
  }
  for (const pair of matches.pairs) {
    const start = findings.length
    const emit = reporter(pair.before, pair.after)
    uncheckedDifferences += inspectFields(pair.before.resource, pair.after.resource, emit)
    inspectLinks(pair, emit)
    if (findings.length === start) unchanged++
  }
  for (const [items, source, uncertain] of [
    [matches.missing, true, false],
    [matches.added, false, false],
    [matches.uncertainBefore, true, true],
    [matches.uncertainAfter, false, true],
  ] as const) {
    for (const item of items) {
      const kind = uncertain ? 'unresolved' : source ? 'removed' : 'added'
      reporter(
        source ? item : undefined,
        source ? undefined : item,
      )({
        kind,
        path: 'resource',
        rule: uncertain ? 'identity' : 'resource',
        title: uncertain ? 'Identity unresolved' : 'Resource ' + kind,
        before: source ? nameOf(item.resource) : null,
        after: source ? null : nameOf(item.resource),
        explanation: uncertain
          ? 'No unique identity could be established. Check for missing, conflicting or duplicated identifiers. This resource was not compared.'
          : 'No matching key was found in the other bundle. Check whether an identifier changed or the resource was added or removed.',
      })
    }
  }
  const unresolved = findings.filter((f) => f.kind === 'unresolved').length
  return {
    schemaVersion: 1,
    outcome: unresolved ? 'incomplete' : findings.length ? 'differences' : 'unchanged',
    summary: {
      before: left.items.length,
      after: right.items.length,
      ignoredBefore: left.ignored,
      ignoredAfter: right.ignored,
      matched: matches.pairs.length,
      unchanged,
      findings: findings.length,
      unresolved,
      uncheckedDifferences,
    },
    findings,
  }
}
