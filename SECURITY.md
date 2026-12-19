# Data handling and safe use

Use synthetic test cases only. Keep real patient data, credentials and production exports out of this project, issues, screenshots and CI logs. This tool has no clinical or regulatory validation.

## Data flow

- The standalone HTML reads only the two files you select or drop. The app does not upload data, fetch FHIR references, load remote assets, send telemetry or write application storage. Its content security policy restricts scripts to the bundled code and blocks network connections.
- The selected filenames and comparison details can be visible on screen. Reloading the page resets the app to its built-in example. Your browser, extensions, device and screen capture tools can retain information independently.
- The CLI reads two local files. The browser's JSON download and both CLI formats use an explicit allowlist. It omits filenames, input values, identifiers, labels and raw objects. Counts, entry indexes and paths can still reveal structure. The report is **not a de-identification guarantee**.
- `compare()` returns an in-memory object containing unredacted inspection data. Never print it directly or send it to logs. Use `redact()` from `src/export.ts` for the limited report.
- Installing development dependencies contacts the package registry. Running the built viewer or CLI needs no package installation or external service. The build embeds all three files in `examples/`. Never replace them with private data.

## Reporting problems

Use a minimal synthetic reproduction. Include the version, expected behavior, actual outcome and affected rule. If a security issue could expose inputs, use a private reporting channel with the maintainer. Avoid public reports containing sensitive details.
