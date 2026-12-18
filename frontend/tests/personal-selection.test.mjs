import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

const source = readFileSync(new URL('../src/pages/personalSelection.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText
const exports = {}
new Function('exports', compiled)(exports)
const { initial, changeSlot, recipients, numbers } = exports

test('manual selection covers each profile number; number changes clear only that slot', () => {
  assert.deepEqual(numbers, Array.from({length:19}, (_,i) => i+1))
  const original = initial({student_id:1, n:13, refs:['exA','exB']})
  for (const n of numbers) {
    const pick = changeSlot(original, 0, n)
    assert.deepEqual(pick.numbers, [n,13])
    assert.deepEqual(pick.refs, ['', 'exB'])
    assert.deepEqual(changeSlot(pick, 0, n, 'manual').refs, ['manual','exB'])
  }
  assert.deepEqual(original.refs, ['exA','exB'])
})
test('blank and skipped pupils receive nothing, others keep only exact confirmed refs', () => {
  const rows = [{student_id:1,n:1,refs:['p1','p2']}, {student_id:2,n:null,refs:[]}, {student_id:3,n:19,refs:['p3']}]
  const picks = Object.fromEntries(rows.map(r => [r.student_id,initial(r)]))
  assert.deepEqual(recipients(rows,picks), [{student_id:1,refs:['p1','p2']},{student_id:3,refs:['p3']}])
  picks[1].skip = true
  picks[2] = changeSlot(picks[2], 1, 12, 'manual12')
  assert.deepEqual(recipients(rows,picks), [{student_id:2,refs:['manual12']},{student_id:3,refs:['p3']}])
})
