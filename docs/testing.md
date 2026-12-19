# Reproducing the checks

## Repository tests

Use Node.js 22.18+ on the 22.x line or Node.js 24+. From the repository root, run the following commands.

```sh
npm ci --ignore-scripts
npm run verify
npm run test:browser
```

- `npm test` exercises the parser, resource matching, reference resolution, comparison rules, error behavior, CLI and output filtering. It runs with Node's built-in test runner.
- `npm run check` checks the TypeScript sources. `npm run build` embeds the synthetic examples, Inter font, CSS and bundled JavaScript into `labdiff.html`. The build also updates the script hash used by the page's content security policy.
- `npm run verify` runs the type checker, Node tests and build, then uses Git to check that the committed viewer matches the generated output. For a ZIP without Git metadata use the individual commands instead.
- `npm run test:browser` loads that HTML into an offline Chromium page, checks eight viewport widths, runs selected axe accessibility checks, exercises navigation, file selection, errors and pagination, and examines the downloaded JSON. Set `CHROME_PATH` to an installed Chrome or Chromium executable if automatic discovery fails. The suite does not install a browser or establish full accessibility conformance.

To refresh the README screenshot on a POSIX shell, run `SCREENSHOT=docs/viewer.png npm run test:browser`. Keep the initial synthetic view in the screenshot.

## Independent example from HL7

The [HL7 R4 example](https://hl7.org/fhir/R4/diagnosticreport-example.json) contains one report and 17 observations. Download this public fixture separately if you want to run the following optional check. The comparison itself stays offline.

```sh
curl -fsSL https://hl7.org/fhir/R4/diagnosticreport-example.json -o diagnosticreport-example.json
node scripts/check-reference.mjs diagnosticreport-example.json
```

The check compares the original file with itself, then removes each link one at a time and separately points each at a missing observation. Expected results are 18 matched resources, 17 detected removals and 17 incomplete comparisons. The test reserializes both sides of each controlled mutation the same way to isolate the link differences. It tests the report graph. The original-number tests in `test/compare.test.ts` separately exercise precision.

## Schema check for the bundled examples

The bundled files were checked against [HL7's R4 JSON schema](https://hl7.org/fhir/R4/fhir.schema.json.zip). To reproduce this optional structural check with Python 3 and the `jsonschema` package installed, download the schema, then run this snippet from the root.

```sh
curl -fsSL https://hl7.org/fhir/R4/fhir.schema.json.zip -o fhir.schema.json.zip
python3 - <<'PY'
import json
from pathlib import Path
from zipfile import ZipFile
from jsonschema import Draft6Validator

with ZipFile("fhir.schema.json.zip") as archive:
    validator = Draft6Validator(json.loads(archive.read("fhir.schema.json")))
for path in sorted(Path("examples").glob("*.json")):
    validator.validate(json.loads(path.read_text(encoding="utf-8")))
    print(path, "passed")
PY
```

All three files should pass, including the one with five changes. The example illustrates why structure and preservation are separate questions. Schema validation cannot establish complete profile conformance, correctness of a laboratory measurement or clinical safety.

## Adding a regression

Use a small synthetic pair covering one change. Assert its exact rule, kind, path and exit behavior, then add a control where the content survives. Keep numeric tokens literal for precision tests. Run both the focused tests and the complete checks, and update [the coverage notes](rules.md) if a rule changes.
