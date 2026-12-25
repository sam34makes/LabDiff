# LabDiff

**Did the export preserve the lab result?** An interface can transfer every row and still turn `< 0.50 mg/L` into `0.50 mg/L`. LabDiff compares two FHIR R4 JSON bundles from the same synthetic case and shows which fields and report links changed.

[Research and related projects](docs/research.md) · [Comparison rules](docs/rules.md) · [Test protocol](docs/testing.md) · [Data handling](SECURITY.md)

![LabDiff inspecting a lost comparator and four other changes in the synthetic example](docs/viewer.png)

## Try the viewer

**[Open the live demo](https://sam34makes.github.io/LabDiff/labdiff.html)**. It runs entirely in your browser and sends nothing to a server.

To work offline, download the repository, extract it, and open **[labdiff.html](labdiff.html)** in a modern browser. The file includes the comparison engine, fonts and examples, and needs JavaScript enabled.

1. Select **C-reactive protein** to inspect what happened to the `<` sign.
2. Select **Laboratory report** to see a link disappear while the observation remains in the bundle.
3. Choose **Load example → Rewritten IDs only**. All eight resources should match with zero findings.
4. Choose **New comparison** and select two synthetic bundles to test a mapping of your own.

**Use synthetic data only.** This is a software regression tool for interface engineers and testers. It has no clinical validation. An unchanged report covers only the checks below. It cannot certify a mapping, judge a result, or determine whether a change was medically appropriate.

## Run in a terminal

Use Node.js 22.18+ on the 22.x line or Node.js 24+. The CLI runs directly from the checkout with no dependency installation.

```sh
# Clean control. Exits 0.
node src/cli.ts examples/before.json examples/rekeyed.json

# Deliberate regressions. Prints five findings and exits 1.
node src/cli.ts examples/before.json examples/after.json

# Same check for CI. Exit status still applies.
node src/cli.ts --json examples/before.json examples/after.json > report.json
```

| Exit | Outcome | Meaning |
| --- | --- | --- |
| 0 | `unchanged` | All selected checks agree. |
| 1 | `differences` | At least one addition, removal or change needs review. |
| 2 | `incomplete` or error | A match or link is unresolved, or input could not be processed. An incomplete report includes all known findings. Input errors go to stderr with no report. |

Both CLI formats and **Export JSON** omit filenames, clinical values, labels and identifiers. Reports retain field paths, entry indexes and counts. Use the local viewer to inspect values. See [the data-handling notes](SECURITY.md) before sharing any output.

## What the example tests

The [source](examples/before.json) contains seven observations and one diagnostic report. The [control](examples/rekeyed.json) changes addresses, logical IDs, entry order and references. The [regression fixture](examples/after.json) adds five changes to that control.

| Resource | Source | Export | Rule |
| --- | --- | --- | --- |
| C-reactive protein | `< 0.50 mg/L` | `0.50 mg/L` | Comparator removed |
| Glucose | `mg/dL` | `mmol/L` | Unit code changed while the printed label stayed the same |
| Creatinine | `0.90` | `0.9` | Written precision changed |
| Sodium | Reference interval present | Interval absent | Reference range removed |
| Laboratory report | Seven result links | Six result links | Link to urea nitrogen removed |

The numbers, reference intervals and case are illustrative. No values here should guide patient care.

## How it differs from other tools

[fhir-resource-diff](https://github.com/dnlbox/fhir-resource-diff) reports structural differences between FHIR resources path by path. [Trove FHIR Viewer](https://github.com/trovehealth/trove-fhir-viewer) reads whole bundles in the browser and includes a bundle diff. Choose those for general FHIR work. LabDiff is narrower. It covers only observations and diagnostic reports, reports lost comparators and written precision as separate findings, and follows report links after IDs are rewritten. The [research notes](docs/research.md#existing-tools-and-overlap) list more projects. This comparison comes from their documentation, without a benchmark.

## What to expect

- LabDiff follows unique shared business identifiers across rewrites. Ambiguous identities, repeated components with differing content and unresolved references trigger an incomplete result.
- Decimal tokens are compared as written. Supply original JSON files. A separate parse and reserialization step can erase trailing zeros before LabDiff sees them.
- Inputs are UTF-8 FHIR R4 `Bundle` objects with `entry` arrays. Limits per file are 5 MiB, 5,000 entries and 64 levels of nesting. The source must have at least one `Observation` or `DiagnosticReport`.
- All resources of those two types are in scope, including non-laboratory observations. Other types count as skipped. Changes to separate patient records, arbitrary narrative and many profile-specific fields are outside coverage.
- Each file must hold the complete case. LabDiff does not follow or warn about the `next` link of a paged search result.
- `unchanged` does not mean identical. Fields outside the [documented list](docs/rules.md#fields), such as `media`, `imagingStudy`, `resultsInterpreter` and `partOf`, are not compared. If one differs between matched resources, the report adds it to `uncheckedDifferences` without naming it, and the exit code stays the same. Check that count as well as the outcome.
- Run a FHIR validator separately. LabDiff checks selected structures and differences. It performs no terminology lookup, unit conversion, clinical interpretation or network retrieval.

## Develop

```sh
npm ci --ignore-scripts
npm run verify
npm run test:browser
```

The browser suite uses installed Chromium or Google Chrome. Set `CHROME_PATH` to the browser executable if needed. The [testing guide](docs/testing.md) includes the independent HL7 example and fixture checks.

Edit `src/` for the shared comparison engine and `web/` for the interface. Run `npm run build` to regenerate the self-contained HTML. Keep the synthetic decimals in `examples/` intact. Formatting these files with ordinary JSON tools can change the test.

## Licence

LabDiff is available under the [MIT licence](LICENSE).

The viewer embeds [Inter](https://github.com/rsms/inter) under the SIL Open Font License 1.1, reproduced inside the HTML. Example codes use [LOINC](https://loinc.org/) and [UCUM](https://ucum.org/). LabDiff is an independent project.
