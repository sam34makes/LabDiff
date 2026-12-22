import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs'
import { compare } from './compare.ts'
import { redact } from './export.ts'
import { InputError } from './parse.ts'
import type { Side } from './types.ts'

const usage = 'Usage: node src/cli.ts [--json] before.json after.json'
const help = `${usage}

Compare two local FHIR R4 lab bundles (UTF-8, up to 5 MiB each).
Use --json for a machine-readable report. Both formats omit input values,
labels and filenames. Entry indexes are zero-based.

Exit codes: 0 unchanged, 1 differences, 2 incomplete comparison or error.`

function readBundle(path: string, side: Side): string {
  try {
    // Nonblocking open avoids waiting on a named pipe before the type check.
    const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK)
    try {
      const file = fstatSync(fd)
      if (!file.isFile()) throw new InputError(`Expected a regular file for ${side}.`)
      const limit = 5 * 1024 * 1024
      if (file.size > limit) throw new InputError(`The ${side} file exceeds 5 MiB.`)
      // Bound the read even if the file grows between fstat and read.
      const bytes = Buffer.alloc(file.size + 1)
      let total = 0
      while (total < bytes.length) {
        const n = readSync(fd, bytes, total, bytes.length - total, null)
        if (!n) break
        total += n
      }
      if (total !== file.size) throw new InputError(`The ${side} file changed while reading.`)
      try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, total))
      } catch {
        throw new InputError(`The ${side} file is not valid UTF-8.`)
      }
    } finally {
      closeSync(fd)
    }
  } catch (error) {
    if (error instanceof InputError) throw error
    // Native filesystem errors can include the full path.
    throw new InputError(`Could not read the ${side} file.`)
  }
}

function format(report: ReturnType<typeof redact>): string {
  const s = report.summary
  const lines = [
    `Outcome: ${report.outcome}`,
    `Compared resources: ${s.before} before, ${s.after} after, ${s.matched} matched, ${s.unchanged} unchanged`,
    `Ignored resources: ${s.ignoredBefore} before, ${s.ignoredAfter} after`,
    `Findings: ${s.findings} (${s.unresolved} unresolved)`,
    `Unchecked differences: ${s.uncheckedDifferences} top-level fields outside coverage`,
  ]
  for (const f of report.findings) {
    const indexes = `before ${f.beforeIndex ?? '-'}, after ${f.afterIndex ?? '-'}`
    lines.push(
      '',
      `[${f.rule}] ${f.title}`,
      `  ${f.resourceType} | entry indexes: ${indexes} | ${f.path}`,
      `  ${f.explanation}`,
    )
  }
  return lines.join('\n')
}

function main(args: string[]): number {
  if (args.length === 1 && args[0] === '--help') {
    console.log(help)
    return 0
  }
  const json = args[0] === '--json'
  const files = json ? args.slice(1) : args
  if (files.length !== 2 || files.some((path) => path.startsWith('-'))) {
    console.error(usage)
    return 2
  }
  try {
    const before = readBundle(files[0], 'before')
    const after = readBundle(files[1], 'after')
    const report = redact(compare(before, after))
    console.log(json ? JSON.stringify(report, null, 2) : format(report))
    return { unchanged: 0, differences: 1, incomplete: 2 }[report.outcome]
  } catch (error) {
    console.error(error instanceof InputError ? error.message : 'Comparison failed.')
    return 2
  }
}

process.exitCode = main(process.argv.slice(2))
