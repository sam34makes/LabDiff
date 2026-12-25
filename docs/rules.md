# What LabDiff compares

Use a source export and a second export of the **same snapshot**. With different patient visits, a legitimate change can look exactly like a broken mapping. LabDiff reports differences without assigning clinical severity.

## Matching resources

1. Restrict each bundle to top-level `Observation` and `DiagnosticReport` entries. Retain the original zero-based `Bundle.entry` indexes.
2. Build keys from the resource type and each nonblank `identifier.system` and `identifier.value` pair. Match case exactly. A shared key must yield a unique pair in both directions. A repeated alias on the same resource counts once. An alias collision across resources or conflicting matches makes the identity unresolved.
3. When neither side supplies a complete business identifier, require the same resource type, valid logical ID and exact `fullUrl`, or require both full URLs to be absent. Omitting both assumes one shared ID namespace. Avoid this fallback for unrelated systems.
4. Resources with different usable keys appear as a removal and an addition. Replacing an identifier can therefore look like replacing a record. Resources with no usable key are unresolved. LabDiff never matches entire observations by test code, date, label or position.

A shared business identifier permits changed IDs and full URLs. Remaining identifier differences are still reported. Full URL and logical ID changes have no separate finding when the match succeeds.

## Fields

| Area | Checks |
| --- | --- |
| Both resource types | Identifier collection, order references (`basedOn`), status, code, subject, category, effective date/time or period, issued time, specimen, encounter, performer, implicit rules, top-level extensions and modifier extensions, contained resources |
| Observation | Result datatype and value, reason for absence, interpretation, reference ranges, components, effective instant or timing, body site, method, device, note, derived-from references and focus |
| Quantity values | Number, comparator, unit display, unit code, system, extensions and primitive metadata on those fields |
| DiagnosticReport | Conclusion, conclusion codes, presented forms and result links |
| Panel membership | Observation members and report results pointing to observations |

FHIR JSON can hold a primitive's extensions in a separate object, even when the primitive has no value. LabDiff checks `_valueString`, `_valueBoolean`, `_valueInteger`, `_valueTime` and `_valueDateTime` on observations and their components. It also checks `_effectiveDateTime` and `_issued` on both resource types and `_effectiveInstant` on observations. A lost extension explaining that a result was masked produces a finding even when both snapshots omit the result itself.

A [contained resource](https://hl7.org/fhir/R4/references.html#contained) is addressed inside its container by a local reference such as `#p`. That reference stays the same when the export swaps the patient or specimen behind it, so LabDiff compares the whole `contained` list. Any difference is one `contained` finding, including a rewritten contained ID.

Decimal equality uses the written tokens. For direct `valueQuantity.value` fields LabDiff also compares coefficient and exponent without floating-point rounding. Numerically equal spellings such as `0.90` and `0.9` produce a `precision` finding. This category includes exponent notation and signed zero. An exponent token longer than eight characters falls back to a general value change. Numbers in reference ranges, ratios and other nested values are compared as part of the complete structure.

Components pair by their sorted system and code tuples, or by the entire code object when tuples are unavailable. A code replacement can appear as a removal plus an addition. Repeated groups compare as multisets. If those groups differ, the group is unresolved. The tool avoids guessing which repetition changed.

Object property order is ignored. Arrays named `coding`, `identifier`, `category`, `interpretation`, `referenceRange`, `appliesTo`, `conclusionCode` and `contained` compare without order and preserve duplicates. Other arrays retain order unless a specific component or link rule applies. A change to a code's display text can therefore produce a finding even when the code is unchanged.

## Following links

For matched reports and panels, resolve each `DiagnosticReport.result` and `Observation.hasMember` locally. Compare the number of links to each matched observation. Two links becoming one is a removal. Changing an address while preserving the matched target leaves membership unchanged.

- An absolute URI or URN must match one unique in-scope observation full URL.
- A relative `Observation/id` resolves against the referring resource's REST base. In small fixtures without either full URL, a unique local logical ID suffices.
- An identifier-only reference requires a unique business key. When both forms are supplied, they must independently resolve to the same observation.
- Conditional, contained and version-specific references are unsupported as result or member links. Any unresolvable target marks that set of links unresolved and suppresses speculative additions and removals for the set. Other fields still compare.

Only the target identities and counts are checked for these links. Display strings and link metadata are outside coverage. Other reference fields, including `basedOn`, subject and specimen, compare literally. Changes to their IDs can trigger findings even when they refer to the same entity. LabDiff does not retrieve the referenced orders.

## Reading the report

The JSON export uses `schemaVersion: 1`. Its `summary` gives in-scope counts, skipped counts, matched pairs, unchanged pairs, total findings, unresolved findings and unchecked differences. `uncheckedDifferences` counts the top-level fields outside the coverage above that differ within matched resources. Logical IDs are excluded because exports may rewrite them. The count never names a field or shows a value, and it does not affect the outcome or exit code. Nested fields outside coverage are not counted. A pair with multiple differences contributes several findings. An unpaired resource is reported once, without inspecting its fields. A report is incomplete if any finding is unresolved.

Each finding gives `kind`, `rule`, a short title, explanation, resource type, field path and the two entry indexes. An absent side has a null index. Paths are relative to the resource. Component indexes identify the source position, or the export position for an addition. Components can move between snapshots. A path is a review aid, never an instruction to patch data.

The inspector displays up to 500 characters of each ordinary value. Comparator context shows up to 100 characters of the quantity. Review the original files for complete values and repeated links. More than 10,000 findings stop the comparison with an error so a partial report cannot be mistaken for a full one.

## Boundaries

LabDiff reads only the entries in each file. A FHIR server may split a search result into [pages](https://hl7.org/fhir/R4/http.html#paging) joined by a `next` link. LabDiff neither follows that link nor warns about it, so two first pages can be `unchanged` while later results were never compared. Collect every page into one bundle first.

The engine does not inspect bundle metadata, resource narratives, general `meta`, every primitive extension or all R4 elements. It makes no claim about FHIR conformance, whether a code exists, whether two units are equivalent, or whether the underlying data is correct. It accepts some reduced test fixtures that a validator might reject. Use separate profile, terminology and clinical review where required.
