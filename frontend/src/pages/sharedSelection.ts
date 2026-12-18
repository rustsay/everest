import type { Problem } from '../api/personalWork'

/** Insertion order is the order that the teacher reviewed. No exercise-count quota. */
export function addRefs(previous: string[], refs: Iterable<string>): string[] {
  return Array.from(new Set([...previous, ...refs]))
}

export function exercisesForTopic(bank: Problem[], n: number, proto: string): Problem[] {
  return bank.filter(p => p.n === n && p.proto === proto)
}

type SharedDraft = { refs: string[]; due: string; key?: string; signature?: string }
const empty = (due: string): SharedDraft => ({refs: [], due})
export function loadDraft(storageKey: string, defaultDate: string): SharedDraft {
  try {
    const d = JSON.parse(sessionStorage.getItem(storageKey) || 'null')
    if (!d || !Array.isArray(d.refs) || !d.refs.every((r: unknown) => typeof r === 'string')) return empty(defaultDate)
    return {refs: addRefs([],d.refs), due: typeof d.due === 'string' ? d.due : defaultDate, key: d.key, signature: d.signature}
  } catch { return empty(defaultDate) }
}
export function saveDraft(storageKey: string, draft: SharedDraft | null) {
  try { if (draft) sessionStorage.setItem(storageKey,JSON.stringify(draft)); else sessionStorage.removeItem(storageKey) } catch { /* still works in memory */ }
}
