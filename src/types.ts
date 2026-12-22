// Fields are shape-checked at the parse boundary for the supported R4 subset.
export type Resource = Record<string, any>
export type Item = { index: number; resource: Resource; fullUrl?: string }
export type Pair = { before: Item; after: Item }

export type Side = 'before' | 'after'
export type Kind = 'removed' | 'changed' | 'added' | 'unresolved'
export type Finding = {
  kind: Kind
  rule: string
  title: string
  explanation: string
  path: string
  resourceType: 'Observation' | 'DiagnosticReport'
  beforeIndex: number | null
  afterIndex: number | null
  // Only for the in-memory inspector. Never spread a Finding into an export.
  label: string
  loinc?: string
  quantityBefore?: string
  quantityAfter?: string
  before: string | null
  after: string | null
}
export type Summary = {
  before: number
  after: number
  ignoredBefore: number
  ignoredAfter: number
  matched: number
  unchanged: number
  findings: number
  unresolved: number
  uncheckedDifferences: number
}
export type Report = {
  schemaVersion: 1
  outcome: 'unchanged' | 'differences' | 'incomplete'
  summary: Summary
  findings: Finding[]
}
