import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

const source = readFileSync(new URL('../src/pages/personalSelection.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText
const exports = {}
new Function('exports', compiled)(exports)
const { initial, changeSlot, recipients, numbers } = exports

const { MAX_TASKS, removeSlot, everyone }=exports
test('more than two tasks across all nineteen numbers; add, replace, remove and deduplicate', () => {
  assert.deepEqual(numbers,Array.from({length:19},(_,i)=>i+1))
  const original=initial({student_id:1,n:1,refs:['ex0']})
  let pick=original
  for(let i=1;i<MAX_TASKS;i++) pick=changeSlot(pick,i,(i%19)+1,'ex'+i)
  assert.equal(pick.refs.length,30)
  assert.deepEqual(original.refs,['ex0'])
  assert.equal(changeSlot(pick,MAX_TASKS,1,'extra'),pick)
  assert.equal(changeSlot(pick,5,1,'ex0'),pick)
  pick=changeSlot(pick,5,19,'replacement')
  assert.deepEqual([pick.refs[5],pick.numbers[5]],['replacement',19])
  pick=removeSlot(pick,4)
  assert.deepEqual([pick.refs[4],pick.numbers[4]],['replacement',19])
})
test('unassessed and skipped individual drafts stay independent from whole-group issue', () => {
  const rows=[{student_id:1,n:1,refs:['a','b']},{student_id:2,n:null,refs:[]},{student_id:3,n:19,refs:['c']}]
  const picks=Object.fromEntries(rows.map(r=>[r.student_id,initial(r)]))
  picks[1].skip=true
  picks[2]=changeSlot(picks[2],0,12,'manual12')
  const before=recipients(rows,picks)
  assert.deepEqual(before,[{student_id:2,refs:['manual12']},{student_id:3,refs:['c']}])
  assert.deepEqual(everyone(rows,'z'),rows.map(r=>({student_id:r.student_id,refs:['z']})))
  assert.deepEqual(everyone(rows,''),[])
  assert.deepEqual(recipients(rows,picks),before)
})
