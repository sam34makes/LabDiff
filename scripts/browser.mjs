import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright-core'

const binary =
  process.env.CHROME_PATH ||
  [
    '/usr/bin/chromium',
    '/usr/bin/google-chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].find(existsSync)
const browser = await chromium.launch({ executablePath: binary })
try {
  const page = await browser.newPage({ offline: true })
  page.setDefaultTimeout(5000)
  const errors = []
  const requests = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (req) => {
    if (/^https?:/.test(req.url())) requests.push(req.url())
  })
  const html = await readFile('labdiff.html', 'utf8')
  await page.setContent(html)
  await page.evaluate(() => document.fonts.ready)
  const get = (selector) => page.locator(selector)
  const click = (selector) => get(selector).click()
  const text = (selector) => get(selector).innerText()

  assert.equal(await get('.row').count(), 5)
  assert.equal(await text('#matched'), '8')
  assert.match(await text('.finding-label'), /LOINC 1988-5/)
  assert.match(await text('.source'), /< 0\.50 mg\/L/)
  assert.equal(await text('.export'), '0.50 mg/L')
  for (const width of [320, 375, 580, 640, 820, 830, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
  }
  if (process.env.SCREENSHOT) await page.screenshot({ path: process.env.SCREENSHOT, fullPage: true })
  const axe = await readFile('node_modules/axe-core/axe.min.js', 'utf8')
  await page.evaluate(axe)
  async function checkAccessibility() {
    const issues = await page.evaluate(async () => {
      const results = await window.axe.run(document, {
        runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
      })
      return results.violations.map((v) => [v.id, v.nodes.map((n) => n.target)])
    })
    assert.deepEqual(issues, [])
  }
  await checkAccessibility()
  await click('#next')
  assert.equal(await text('.source'), 'mg/dL')
  await get('#filter').selectOption('changed')
  assert.equal(await get('.row').count(), 2)
  await click('#searchButton')
  await get('#query').fill('creatinine')
  assert.equal(await text('.source'), '0.90')
  await get('#query').fill('Nonexistent')
  await click('#clear')
  assert.ok(await get('#query').evaluate((node) => node === document.activeElement))
  assert.equal(await get('.row').count(), 5)
  const [download] = await Promise.all([page.waitForEvent('download'), click('#download')])
  const exported = await readFile(await download.path(), 'utf8')
  assert.equal(JSON.parse(exported).findings.length, 5)
  assert.doesNotMatch(exported, /creatinine|mg\/dL|before\.json|LOINC|LAB-00|1988-5/i)
  await click('#examples')
  await click('#rekeyed')
  assert.equal(await text('#unchanged'), '8')
  assert.equal(await get('.row').count(), 0)
  await click('#guide')
  assert.ok(await get('#help').isVisible())
  await page.keyboard.press('Escape')

  const setFile = (i, contents) =>
    get('#slot' + i + ' input').setInputFiles({
      name: 'local-' + i + '.json',
      mimeType: 'application/json',
      buffer: Buffer.from(contents),
    })
  const before = await readFile('examples/before.json', 'utf8')
  await click('#start')
  await checkAccessibility()
  await setFile(0, before)
  assert.ok(await get('#run').isDisabled())
  await setFile(1, '{"private":')
  await click('#run')
  await get('#error').waitFor()
  assert.match(await text('#error'), /Invalid JSON/)
  assert.doesNotMatch(await text('#error'), /private/)
  await setFile(1, before.replace('Patient/demo', 'Patient/other'))
  await click('#run')
  await get('#modal').waitFor({ state: 'hidden' })
  assert.equal(await text('#total'), '1')
  assert.equal(await text('#detail h3'), 'Subject changed')
  assert.doesNotMatch(await text('#scope'), /Unchecked/)

  await click('#start')
  await setFile(0, before)
  await setFile(1, before.replace('"status"', '"partOf": [{ "reference": "Procedure/demo" }], "status"'))
  await click('#run')
  await get('#modal').waitFor({ state: 'hidden' })
  assert.equal(await text('#total'), '0')
  assert.match(await text('#scope'), /Unchecked field differences: 1/)
  assert.match(await text('#detail'), /outside coverage differ/)
  await page.setViewportSize({ width: 320, height: 900 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320)

  await page.setViewportSize({ width: 375, height: 812 })
  const many = (changed) =>
    JSON.stringify({
      resourceType: 'Bundle',
      type: 'collection',
      entry: Array.from({ length: 14 }, (_, i) => ({
        resource: {
          resourceType: 'Observation',
          id: i > 0 ? 'obs-' + i : undefined,
          code: { text: '<b>Example</b>' },
          status: changed ? 'amended' : 'final',
        },
      })),
    })
  await click('#start')
  await setFile(0, many(false))
  await setFile(1, many(true))
  await click('#run')
  await get('#warning').waitFor()
  assert.equal(await text('#unresolved'), '2')
  assert.equal(await get('#list b').count(), 0)
  assert.equal(await get('.row').count(), 12)
  await get('.row').last().click()
  await click('#pageNext')
  assert.ok(
    await get('.row')
      .first()
      .evaluate((node) => node === document.activeElement),
  )
  assert.equal(await get('.row').count(), 3)
  await get('.row').last().click()
  assert.equal(await text('#detail h3'), 'Identity unresolved')
  assert.equal(await text('.finding-label'), '<b>Example</b>')
  await checkAccessibility()
  assert.deepEqual(errors, [])
  assert.deepEqual(requests, [])
  console.log(
    'Offline browser checks passed. Tested eight widths, navigation, accessibility, file inputs, errors, pagination and redacted download.',
  )
} finally {
  await browser.close()
}
