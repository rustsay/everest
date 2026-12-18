import type { Choice, Draft } from '../api/personalWork'

export const numbers = Array.from({ length: 19 }, (_, i) => i + 1)
export interface Selection { numbers: number[]; refs: string[]; skip: boolean }
export function initial(r: Draft): Selection {
  return { numbers: [r.n || 0, r.n || 0], refs: [r.refs[0] || '', r.refs[1] || ''], skip: false }
}
export function changeSlot(pick: Selection, slot: number, n: number, ref = ''): Selection {
  return { ...pick, numbers: pick.numbers.map((v, i) => i === slot ? n : v), refs: pick.refs.map((v, i) => i === slot ? ref : v) }
}
export function recipients(rows: Draft[], picks: Record<number, Selection>): Choice[] {
  return rows.flatMap(r => {
    const pick = picks[r.student_id], refs = pick?.refs.filter(Boolean)
    return refs?.length && !pick.skip ? [{student_id:r.student_id, refs}] : []
  })
}
