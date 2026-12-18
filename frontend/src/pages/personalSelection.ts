import type { Choice, Draft } from '../api/personalWork'

export const numbers = Array.from({ length: 19 }, (_, i) => i + 1)
export interface Selection { numbers: number[]; refs: string[]; skip: boolean }
export function initial(r: Draft): Selection {
  const refs = [...new Set(r.refs.filter(Boolean))]
  return { numbers: refs.map(() => r.n || 0), refs, skip: false }
}
export function changeSlot(pick: Selection, slot: number, n: number, ref: string): Selection {
  if (!Number.isInteger(slot) || slot < 0 || slot > pick.refs.length || !ref) return pick
  if (pick.refs.some((v,i)=> i !== slot && v === ref)) return pick
  const refs = [...pick.refs], nums = [...pick.numbers]
  refs[slot]=ref; nums[slot]=n
  return {...pick,refs,numbers:nums}
}
export function removeSlot(pick: Selection, slot: number): Selection {
  return {...pick, refs:pick.refs.filter((_,i)=>i!==slot), numbers:pick.numbers.filter((_,i)=>i!==slot)}
}
export function recipients(rows: Draft[], picks: Record<number, Selection>): Choice[] {
  return rows.flatMap(r => {
    const pick = picks[r.student_id], refs = pick?.refs.filter(Boolean)
    return refs?.length && !pick.skip ? [{student_id:r.student_id, refs}] : []
  })
}
