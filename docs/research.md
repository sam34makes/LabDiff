# Why compare laboratory exports?

An interface engineer changes a mapping and runs the same synthetic case through both versions. Both exports contain the expected number of observations. Did a result of `<5` become `5`? Does the report still point to the same observations? LabDiff is designed for this review before a release.

## What the evidence supports

In a [study of 45 institutions](https://pmc.ncbi.nlm.nih.gov/articles/PMC5513146/), Perrotta and Karcher found that 1,052 of 1,059 results were transmitted accurately to the electronic health record. In a separate assessment of completeness, 732 of 1,051 contained all the reporting elements the study defined as essential. The study covered multiple transmission methods and cannot estimate failure rates for FHIR or validate LabDiff.

HL7 FHIR R4 gives concrete reasons to check more than the number.

- [Quantity.comparator](https://hl7.org/fhir/R4/datatypes-definitions.html#Quantity.comparator) modifies how the measured value is understood. Removing `<` changes the assertion.
- [FHIR JSON](https://hl7.org/fhir/R4/json.html) warns that parsing can turn `2.00` into `2`. These values are numerically equal but express different precision.
- [Observation](https://hl7.org/fhir/R4/observation-definitions.html) separates the result from its status, interpretation, reference ranges and components. [DiagnosticReport.result](https://hl7.org/fhir/R4/diagnosticreport-definitions.html#DiagnosticReport.result) links the report to observations. An export can retain an observation while losing its link to the report.

## Existing tools and overlap

These are capabilities the projects describe in their READMEs. We reviewed documentation and did not benchmark the implementations.

| Project | Relevant capability |
| --- | --- |
| [Trove FHIR Viewer](https://github.com/trovehealth/trove-fhir-viewer/blob/940c56957dceccfc652ad71e20036279e1bc5328/README.md) | Local browser comparison of two bundles using natural keys, plus data quality checks. |
| [fhir-resource-diff](https://github.com/dnlbox/fhir-resource-diff/blob/0844ab317fd9bd107ddc81303afd0be3c93375cb/README.md) | Structural differences by path, JSON output and command-line exit codes for automated checks. |
| [FHIR Migration Quality](https://github.com/mhatipog/fhir-migration-quality/blob/8e6049c11fcf5a0c0f33d46f290a18323b4fed21/README.md) | Snapshot reconciliation, reference checks and observation quality rules for migrations. |
| [HealthBundleDiff](https://github.com/MahaMShawkat/HealthBundleDiff/blob/0004c955f7f3c8f46aa3dcf38d8c58bb1edd9aae/README.md) | Bundle comparison by resource type and ID, with a separate model-assisted explanation layer. |

LabDiff compares selected fields in R4 laboratory exports. When resource IDs change, a shared business identifier can still link the same observation across exports so the reviewer can check report membership. LabDiff flags ambiguous matches for review. The same rules support local inspection and automated regression tests.

This limited review cannot establish uniqueness. A difference may reflect an intentional correction, and an unchanged result says nothing about unexamined fields or clinical correctness.

## Other candidates

| Candidate | Why we deferred it |
| --- | --- |
| [Translation checks for discharge instructions](https://pmc.ncbi.nlm.nih.gov/articles/PMC12252260/) | Matching doses and intervals could miss a reversed instruction. Evaluation would need bilingual review. |
| [Tracking tests pending at discharge](https://pmc.ncbi.nlm.nih.gov/articles/PMC6025668/) | A result notification alone cannot establish who acted on it. Evaluating follow-up requires local workflows and chart review. |
| [MedicationRequest](https://hl7.org/fhir/R4/medicationrequest-definitions.html#MedicationRequest.dosageInstruction) dosage conversion | [Dosage](https://hl7.org/fhir/R4/dosage-definitions.html) combines free text, timing, as-needed conditions, doses and rates. Testing equivalence would require pharmacy-reviewed cases. |
