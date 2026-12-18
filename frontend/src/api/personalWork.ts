import { apiFetch, authHeader } from './client'

export interface Problem { ref: string; n: number; topic: string; q: string; img?: string | null; src: string }
export interface Draft { student_id: number; name: string; n: number | null; refs: string[]; reason: string; review?: string; diagnostic_date: string | null; source?: 'ai' | 'history' | 'manual'; evidence?: {diagnostics: number; graded_homework: number; weak_numbers: number[]} }
export interface Preview { rows: Draft[]; bank: Problem[]; other_exam: number; class_name?: string; ai_available?: boolean }
export interface Work extends Problem { id: number; batch_id: number; due: string; student: string | null; student_id: number; max: number; answer: string | null; score: number | null; has_photo: boolean; status: 'open' | 'submitted' | 'scored' }
export interface Choice { student_id: number; refs: string[] }
const group = (id: number) => '/teacher/personal-work/' + id
export const previewWork = (id: number): Promise<Preview> => apiFetch(group(id) + '/preview')
export const recommendWork = (id: number, student: number): Promise<{row: Draft; notice: string}> => apiFetch(group(id) + '/recommend/' + student, {method: 'POST'})
export const issueWork = (id: number, request_key: string, due: string, rows: Choice[], wholeClass = false): Promise<{id: number; students: number}> =>
  apiFetch(group(id) + '/issue', { method: 'POST', body: JSON.stringify({ request_key, due, rows, ...(wholeClass ? {whole_class:true} : {}) }) })
export const resultsWork = (id: number): Promise<{items: Work[]}> => apiFetch(group(id) + '/results')
export const myWork = (): Promise<{items: Work[]}> => apiFetch('/me/personal-work')
export const gradeWork = (id: number, score: number): Promise<Work> =>
  apiFetch('/teacher/personal-work/items/' + id + '/grade', { method: 'POST', body: JSON.stringify({ score }) })
export async function submitWork(id: number, answer: string, photo?: File): Promise<Work> {
  const body = new FormData()
  body.set('answer', answer)
  if (photo) body.set('photo', photo)
  const r = await fetch('/api/me/personal-work/items/' + id + '/submit', { method: 'POST', headers: authHeader(), body })
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || 'Не удалось сдать работу')
  return r.json()
}
export async function loadPhoto(id: number): Promise<string> {
  const r = await fetch('/api/personal-work/items/' + id + '/photo', { headers: authHeader() })
  if (!r.ok) throw new Error('Не удалось открыть фото')
  return URL.createObjectURL(await r.blob())
}
