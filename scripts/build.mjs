import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { build } from 'esbuild'

const read = (file) => readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
const font = 'node_modules/@fontsource-variable/inter/'
const data = readFileSync(font + 'files/inter-latin-wght-normal.woff2').toString('base64')
const samples = Object.fromEntries(
  ['before', 'after', 'rekeyed'].map((key) => [key, read('examples/' + key + '.json')]),
)
const result = await build({
  entryPoints: ['web/app.ts'],
  bundle: true,
  minify: true,
  write: false,
  format: 'iife',
  target: 'es2022',
  define: { SAMPLES: JSON.stringify(samples) },
})
const js = result.outputFiles[0].text
const hash = createHash('sha256').update(js).digest('base64')
const css = '/*\n' + read(font + 'LICENSE') + '\n*/\n' + read('web/styles.css').replace('__FONT__', data)
const html = read('web/page.html')
  .replace('__HASH__', hash)
  .replace('__CSS__', () => css)
  .replace('__SCRIPT__', () => js)
writeFileSync('labdiff.html', html)
console.log('Built standalone labdiff.html')
