import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

function load(name) {
  const source = readFileSync(new URL('../src/pages/'+name+'.ts', import.meta.url), 'utf8')
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText
  const exports = {};new Function('exports', compiled)(exports);return exports
}
const { initial, changeSlot, recipients, numbers, removeSlot } = load('personalSelection')
const { addRefs, exercisesForTopic } = load('sharedSelection')
test('an individual teacher selection has no fixed quota, stays ordered and unique', () => {
  assert.deepEqual(numbers,Array.from({length:19},(_,i)=>i+1))
  const original=initial({student_id:1,n:1,refs:['ex0']})
  let pick=original
  for(let i=1;i<100;i++) pick=changeSlot(pick,i,(i%19)+1,'ex'+i)
  assert.equal(pick.refs.length,100)
  assert.deepEqual(original.refs,['ex0'])
  assert.equal(changeSlot(pick,5,1,'ex0'),pick)
  pick=changeSlot(pick,5,19,'replacement');pick=removeSlot(pick,4)
  assert.deepEqual([pick.refs[4],pick.numbers[4]],['replacement',19])
  assert.equal(initial({refs:pick.refs,n:4}).refs.length,99)
})
test('bulk topic selection includes all pages but only exact map and prototype; overlaps do not duplicate', () => {
  const bank=Array.from({length:70},(_,i)=>({ref:'f'+i,n:i<58?19:1,proto:i<48||i>=58?'num':'other'}))
  const fromTopic=exercisesForTopic(bank,19,'num').map(p=>p.ref)
  assert.equal(fromTopic.length,48)
  const manual=['f1','f68']
  assert.deepEqual(addRefs(manual,fromTopic),['f1','f68',...fromTopic.filter(r=>r!=='f1')])
  assert.deepEqual(manual,['f1','f68'])
})
test('unassessed and skipped individual drafts stay independent from whole-group issue', () => {
  const rows=[{student_id:1,n:1,refs:['a','b']},{student_id:2,n:null,refs:[]},{student_id:3,n:19,refs:['c']}]
  const picks=Object.fromEntries(rows.map(r=>[r.student_id,initial(r)]))
  picks[1].skip=true
  picks[2]=changeSlot(picks[2],0,12,'manual12')
  const before=recipients(rows,picks)
  assert.deepEqual(before,[{student_id:2,refs:['manual12']},{student_id:3,refs:['c']}])
  addRefs([],['a','b','c'])
  assert.deepEqual(recipients(rows,picks),before)
})
