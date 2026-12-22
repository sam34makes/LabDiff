import { compare } from '../src/compare.ts'
import { redact } from '../src/export.ts'
import { InputError } from '../src/parse.ts'
import type { Finding, Report } from '../src/types.ts'

declare const SAMPLES: Record<'before' | 'after' | 'rekeyed', string>

const icons: Record<string, string> = {
  shield: 'M12 3 4 6v6q0 6 8 10 8-4 8-10V6Z M8.7 12l2.2 2.2 4.7-5',
  book: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  upload: 'M12 16V4m-5 5 5-5 5 5M4 15v5h16v-5',
  plus: 'M5 12h14M12 5v14',
  x: 'm6 6 12 12M6 18 18 6',
  file: 'M6 2h8l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2ZM14 2v6h5 M10 11q-1 0-1 1v1q0 1-1 1 1 0 1 1v1q0 1 1 1m3-6q1 0 1 1v1q0 1 1 1-1 0-1 1v1q0 1-1 1',
  arrow: 'M3 12h17m-7-7 7 7-7 7',
  right: 'm9 6 6 6-6 6',
  left: 'm15 6-6 6 6 6',
  down: 'm6 9 6 6 6-6',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
  flask: 'M8 3h8m-6 0v7l-6 9q-.8 2 2 2h12q2.8 0 2-2l-6-9V3M8 14h8',
  removed: 'M5 12h14',
  added: 'M5 12h14M12 5v14',
  changed: 'M3 8h17l-4-4M21 16H4l4 4',
  unresolved: 'M12 3 2 21h20ZM12 10v4m0 3v.1',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 11v5m0-9v.5',
}

function icon(name: string, size = 17) {
  const i = document.createElement('i')
  // Only constant SVG paths are rendered as markup. All user data uses textContent.
  i.innerHTML =
    '<svg aria-hidden="true" width="' +
    size +
    '" height="' +
    size +
    '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' +
    icons[name] +
    '"/></svg>'
  return i
}
document.querySelectorAll<HTMLElement>('[data-icon]').forEach((node) => {
  const name = node.dataset.icon!
  node.replaceWith(icon(name, name === 'file' ? 23 : name === 'down' || name === 'flask' ? 14 : 17))
})
const el = (id: string) => document.getElementById(id)!
const button = (id: string) => el(id) as HTMLButtonElement
const filter = el('filter') as HTMLSelectElement
const query = el('query') as HTMLInputElement
const modal = el('modal') as HTMLDialogElement
function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cls = '') {
  const result = document.createElement(tag)
  result.className = cls
  result.textContent = text
  return result
}

let report: Report
let visible: Finding[]
let current = 0
const pageSize = 12

function show(data: Report, source: string, target: string, demo = false) {
  report = data
  const s = data.summary
  for (const id of ['matched', 'unchanged', 'unresolved'] as const) el(id).textContent = String(s[id])
  el('source').textContent = el('source').title = source
  el('target').textContent = el('target').title = target
  el('demo').hidden = !demo
  el('scope').textContent =
    s.before +
    ' source and ' +
    s.after +
    ' export resources in scope' +
    (s.ignoredBefore || s.ignoredAfter
      ? ' · ' + s.ignoredBefore + ' source and ' + s.ignoredAfter + ' export entries skipped'
      : '') +
    (s.uncheckedDifferences ? ' · Unchecked field differences: ' + s.uncheckedDifferences : '')
  el('warning').hidden = !s.unresolved
  el('warning').textContent =
    'Incomplete comparison. Some identities or links could not be resolved. Review unresolved findings before relying on the counts.'
  filter.disabled = button('searchButton').disabled = s.findings === 0
  el('search').hidden = true
  button('searchButton').setAttribute('aria-expanded', 'false')
  reset()
}

function sample(which: 'after' | 'rekeyed') {
  show(compare(SAMPLES.before, SAMPLES[which]), 'before.json', which + '.json', true)
  modal.close()
}

function reset() {
  filter.value = query.value = ''
  applyFilter()
}

function applyFilter() {
  const needle = query.value.trim().toLowerCase()
  visible = report.findings.filter(
    (f) =>
      (!filter.value || f.kind === filter.value) &&
      [f.title, f.path, f.label, f.resourceType, f.loinc, f.rule]
        .join(' ')
        .toLowerCase()
        .includes(needle),
  )
  current = 0
  draw()
}

function draw() {
  const n = visible.length
  const start = Math.floor(current / pageSize) * pageSize
  el('total').textContent =
    n === report.summary.findings ? String(n) : n + ' / ' + report.summary.findings
  el('position').textContent = n ? current + 1 + ' of ' + n : ''
  button('prev').disabled = current === 0
  button('next').disabled = current + 1 >= n
  el('page').hidden = n <= pageSize
  el('page').querySelector('span')!.textContent =
    start + 1 + '–' + Math.min(n, start + pageSize) + ' of ' + n
  button('pagePrev').disabled = start === 0
  button('pageNext').disabled = start + pageSize >= n
  el('list').replaceChildren()
  el('empty').hidden = n > 0
  if (!n) {
    const clean = report.outcome === 'unchanged'
    el('empty').querySelector('strong')!.textContent = clean
      ? 'No differences detected'
      : 'No matching findings'
    el('empty').querySelector('p')!.textContent = clean
      ? 'The selected checks agree across both bundles.'
      : 'Try a different search or filter.'
    el('clear').hidden = clean
    el('detail').textContent = clean
      ? report.summary.uncheckedDifferences
        ? 'Some fields outside coverage differ. Compare the original files before relying on this result.'
        : 'Unchanged applies only to the fields checked. See the guide for coverage.'
      : 'Select a finding to inspect its fields.'
    return
  }
  visible.slice(start, start + pageSize).forEach((f, index) => {
    const row = node('button', '', 'row')
    row.setAttribute('aria-controls', 'detail')
    row.setAttribute('aria-current', String(start + index === current))
    const name = node('span', '', 'rowname')
    name.append(node('strong', f.label), node('span', f.loinc ? 'LOINC ' + f.loinc : f.resourceType))
    const field = node('span', '', 'field')
    field.append(
      f.rule === 'precision'
        ? 'Decimal precision'
        : f.title.replace(/ (removed|added|changed|unresolved)$/, ''),
      node('span', f.path),
    )
    field.title = f.path
    const badge = node('span', '', 'badge ' + f.kind)
    badge.append(icon(f.kind, 14), f.kind[0].toUpperCase() + f.kind.slice(1))
    const arrow = icon('right', 16)
    arrow.className = 'chev'
    row.append(name, field, badge, arrow)
    row.onclick = () => {
      current = start + index
      draw()
      if (matchMedia('(max-width:820px)').matches) {
        el('inspectorTitle').focus({ preventScroll: true })
        document.querySelector('.inspector')!.scrollIntoView({ block: 'start' })
      } else {
        document
          .querySelector<HTMLButtonElement>('.row[aria-current="true"]')
          ?.focus({ preventScroll: true })
      }
    }
    el('list').append(row)
  })
  details(visible[current])
}

function details(f: Finding) {
  const box = el('detail')
  box.replaceChildren(
    node('div', f.loinc ? f.label + ' · LOINC ' + f.loinc : f.label, 'finding-label'),
    node('h3', f.title),
    node('p', f.resourceType + '.' + f.path, 'path'),
  )
  for (const side of ['before', 'after'] as const) {
    const before = side === 'before'
    const idx = before ? f.beforeIndex : f.afterIndex
    const context = before ? f.quantityBefore : f.quantityAfter
    const token = f[side]
    const line = node('div', before ? 'Source' : 'Export', 'line')
    line.append(node('span', idx === null ? 'No entry' : 'entry[' + idx + ']', 'location'))
    const value = node('div', '', 'value ' + (before ? 'source' : 'export'))
    if (context) {
      if (token) value.append(node('mark', token), ' ')
      value.append(context)
    } else if (token === null) {
      value.append(node('em', f.kind === 'unresolved' ? 'Unassessed' : 'Not present'))
    } else {
      value.textContent = token
      if (token.length > 38) value.classList.add('long')
    }
    box.append(line, value)
  }
  const note = node('div', '', 'note')
  const heading = node('strong')
  heading.append(icon('info'), 'What to review')
  note.append(heading, f.explanation)
  box.append(note)
}

function move(delta: number) {
  current += delta
  draw()
  if (matchMedia('(min-width:821px)').matches) {
    document.querySelector('.row[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
  }
}
button('prev').onclick = () => move(-1)
button('next').onclick = () => move(1)
function changePage(direction: 1 | -1) {
  current = (Math.floor(current / pageSize) + direction) * pageSize
  draw()
  const first = document.querySelector<HTMLButtonElement>('.row')
  first?.focus({ preventScroll: true })
  first?.scrollIntoView({ block: 'center' })
}
button('pageNext').onclick = () => changePage(1)
button('pagePrev').onclick = () => changePage(-1)
filter.onchange = applyFilter
query.oninput = applyFilter
button('clear').onclick = () => {
  reset()
  const control = el('search').hidden ? filter : query
  control.focus()
}
button('searchButton').onclick = () => {
  const hidden = (el('search').hidden = !el('search').hidden)
  button('searchButton').setAttribute('aria-expanded', String(!hidden))
  if (!hidden) query.focus()
  else {
    query.value = ''
    applyFilter()
  }
}

function openDialog(id: string, heading: string) {
  for (const name of ['help', 'samples', 'compareForm']) el(name).hidden = name !== id
  el('modalHeading').textContent = heading
  modal.showModal()
}
button('guide').onclick = () => openDialog('help', 'How LabDiff works')
button('examples').onclick = () => openDialog('samples', 'Load example')
button('changes').onclick = () => sample('after')
button('rekeyed').onclick = () => sample('rekeyed')
button('close').onclick = button('cancel').onclick = () => modal.close()
button('start').onclick = () => openDialog('compareForm', 'New comparison')
button('download').onclick = () => {
  const json = JSON.stringify(redact(report), null, 2) + '\n'
  const a = node('a')
  a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
  a.download = 'labdiff-report.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}

const files: (File | undefined)[] = []
let generation = 0
function choose(index: number, file?: File) {
  generation++
  files[index] = file
  el('slot' + index).querySelector('span')!.textContent = file?.name ?? 'Choose file or drop here'
  el('error').hidden = true
  button('run').disabled = !files[0] || !files[1]
}
modal.onclose = () => {
  for (const i of [0, 1]) {
    el('slot' + i).querySelector('input')!.value = ''
    choose(i)
  }
}
for (const index of [0, 1]) {
  const slot = el('slot' + index)
  const input = slot.querySelector('input')!
  input.onchange = () => choose(index, input.files?.[0])
  slot.ondragover = (event) => {
    event.preventDefault()
    slot.classList.add('over')
  }
  slot.ondragleave = () => slot.classList.remove('over')
  slot.ondrop = (event) => {
    event.preventDefault()
    slot.classList.remove('over')
    input.value = ''
    choose(index, event.dataTransfer?.files[0])
  }
}

async function readFile(file: File) {
  if (file.size > 5 * 1024 * 1024) throw new InputError('Each file must be 5 MiB or smaller.')
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
  } catch {
    throw new InputError('Could not read the file as UTF-8. Choose a readable JSON file.')
  }
}
button('run').onclick = async () => {
  const [before, after] = files
  if (!before || !after) return
  const batch = generation
  button('run').disabled = true
  try {
    const texts = await Promise.all([readFile(before), readFile(after)])
    if (batch !== generation || !modal.open) return
    show(compare(texts[0], texts[1]), before.name, after.name)
    modal.close()
  } catch (e) {
    if (batch !== generation) return
    el('error').textContent =
      e instanceof InputError ? e.message : 'Comparison failed. Check the input files.'
    el('error').hidden = false
    button('run').disabled = false
  }
}
sample('after')
