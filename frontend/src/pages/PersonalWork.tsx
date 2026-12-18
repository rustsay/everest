import { useEffect, useRef, useState } from 'react'
import { apiFetch } from '../api/client'
import { gradeWork, loadPhoto, submitWork } from '../api/personalWork'
import type { Work } from '../api/personalWork'
import ProblemText from '../components/ProblemText'
import './personal-work.css'

const message = (e: unknown) => e instanceof Error ? e.message : 'Не удалось загрузить данные'
const dateLabel = (s: string) => s.split('-').reverse().join('.')
function Photo({ id }: { id: number }) {
  const [open, setOpen] = useState(false), [url,setUrl] = useState(''), [error,setError] = useState('')
  useEffect(() => {
    if (!open) return
    let live = true, objectUrl = ''
    loadPhoto(id).then(u => {objectUrl = u; if(live) setUrl(u); else URL.revokeObjectURL(u)})
      .catch(e => { if(live) setError(message(e)) })
    return () => {live = false; if(objectUrl) URL.revokeObjectURL(objectUrl)}
  }, [id, open])
  return <div><button type="button" className="btn btn-sm btn-line" onClick={() => {setUrl('');setError('');setOpen(!open)}}>{open ? 'Закрыть фото' : 'Открыть фото решения'}</button>
    {open && (url ? <img className="pw-photo" src={url} alt="Фото решения ученика" /> : <p>{error || 'Загружаю…'}</p>)}</div>
}

const status = (w: Work) => w.status === 'open' ? 'Не сдано' : w.status === 'submitted' ? 'На проверке у учителя' : 'Проверено: ' + w.score + ' из ' + w.max
function Item({ w, teacher, update }: { w: Work; teacher: boolean; update: (w: Work) => void }) {
  const [expandedOnce,setExpandedOnce] = useState(false)
  const [ans,setAns] = useState(''), [file,setFile] = useState<File>(), [grade,setGrade] = useState(''), [busy,setBusy] = useState(false), [error,setError] = useState('')
  const run = async (f: () => Promise<Work>) => {
    if (busy) return; setBusy(true);setError(''); try {update(await f())} catch(e){setError(message(e))} finally{setBusy(false)}
  }
  return <details className="pw-row" onToggle={e => { if (e.currentTarget.open) setExpandedOnce(true) }}><summary>{teacher && (w.student + ' · ')}№{w.n} · {w.topic || 'Задача'} · {status(w)}</summary>
    {expandedOnce && <><p className="muted">До {dateLabel(w.due)} · {w.src} · {w.ref}</p>
    <ProblemText q={w.q} img={w.img} typeset />
    {w.answer && <p className="pw-answer"><strong>Ответ ученика:</strong> {w.answer}</p>}{w.has_photo && <Photo id={w.id} />}
    {!teacher && w.status === 'open' && <form className="pw-fields" onSubmit={e => {e.preventDefault(); void run(() => submitWork(w.id, ans, file))}}>
       {w.n <= 12 ? <label>Краткий ответ<input className="input" maxLength={80} required value={ans} onChange={e => setAns(e.target.value)} /></label> :
       <><label>Решение<textarea className="input" maxLength={8000} value={ans} onChange={e => setAns(e.target.value)} /></label>
       <label>Или фото решения (одно, JPG, PNG или WebP, до 8 МБ)<input type="file" accept="image/jpeg,image/png,image/webp" onChange={e => {
         const f = e.target.files?.[0]
         if (f && f.size > 8 * 1024 * 1024) { setError('Фото больше 8 МБ'); setFile(undefined); e.target.value = '' }
         else { setError(''); setFile(f) }
       }} /></label>
       <small>Развёрнутое решение проверит учитель.</small></>}
       <button className="btn btn-gold" disabled={busy || (!ans.trim() && !file)}>{busy ? 'Отправляю…' : 'Сдать решение'}</button>
    </form>}
    {teacher && w.n > 12 && w.status !== 'open' && <form className="pw-fields" onSubmit={e => {e.preventDefault(); void run(() => gradeWork(w.id,Number(grade)))}}>
      <label>Балл за решение<select className="input" value={grade} onChange={e => setGrade(e.target.value)} required><option value="">Выберите балл</option>
      {Array.from({length: w.max + 1}, (_,i) => <option key={i} value={i}>{i} из {w.max}</option>)}</select></label>
      <button className="btn btn-sm btn-line" disabled={!grade || busy}>Сохранить оценку</button>
    </form>}
    {error && <p role="alert">{error}</p>}</>}
  </details>
}
const PAGE_SIZE = 24
type WorkPage = { items: Work[]; total: number; submitted: number; scored: number; pupils?: { id: number; name: string }[] }

function fetchPage(classId: number | undefined, pupil: number, offset: number): Promise<WorkPage> {
  const params = new URLSearchParams({ offset: String(offset), limit: String(PAGE_SIZE) })
  if (classId !== undefined && pupil) params.set('student_id', String(pupil))
  const path = classId === undefined ? '/me/personal-work' : `/teacher/personal-work/${classId}/results`
  return apiFetch(path + '?' + params)
}

export function WorkList({ classId }: { classId?: number }) {
  const [page,setPage] = useState<WorkPage>(), [error,setError] = useState(''), [load,setLoad] = useState(0)
  const [pupil,setPupil] = useState(0), [moreBusy,setMoreBusy] = useState(false), [moreError,setMoreError] = useState('')
  const generation = useRef(0), offset = useRef(0), more = useRef(false)
  const invalidate = () => { generation.current++; more.current = false; setMoreBusy(false); setMoreError('') }
  useEffect(() => {
    const current = ++generation.current
    offset.current = 0; more.current = false
    setMoreBusy(false); setMoreError(''); setError('')
    fetchPage(classId,pupil,0).then(r => {
      if (current === generation.current) { setPage(r); offset.current = r.items.length }
    }).catch(e => { if (current === generation.current) setError(message(e)) })
    return () => { generation.current++ }
  }, [classId,pupil,load])
  const showMore = async () => {
    if (more.current) return
    const current = generation.current
    more.current = true; setMoreBusy(true); setMoreError('')
    try {
      const r = await fetchPage(classId,pupil,offset.current)
      if (current !== generation.current) return
      offset.current += r.items.length
      setPage(prev => ({ ...r, items: [...(prev?.items ?? []), ...r.items.filter(w => !prev?.items.some(p => p.id === w.id))] }))
    } catch (e) { if (current === generation.current) setMoreError(message(e)) }
    finally { if (current === generation.current) { more.current = false; setMoreBusy(false) } }
  }
  const update = (w: Work) => setPage(current => {
    if (!current) return current
    const old = current.items.find(item => item.id === w.id)
    if (!old) return current
    return { ...current, items: current.items.map(item => item.id === w.id ? { ...w, student:item.student } : item),
      submitted: current.submitted + Number(w.status !== 'open') - Number(old.status !== 'open'),
      scored: current.scored + Number(w.status === 'scored') - Number(old.status === 'scored') }
  })
  if (error) return <p role="alert">Задания: {error} <button className="btn btn-sm" onClick={() => setLoad(n=>n+1)}>Повторить</button></p>
  if (classId === undefined && !page?.total) return null
  return <section className={classId === undefined ? 'card pw-pupil' : ''}>
    {classId === undefined && <h2>Мне назначено</h2>}
    {(page?.pupils?.length ?? 0) > 1 && <label className="pw-filter">Ученик <select aria-label="Фильтр по ученику" className="input" value={pupil} onChange={e => {
      invalidate(); setPage(prev => prev ? { ...prev, items: [], total: -1 } : prev); setPupil(Number(e.target.value))
    }}><option value={0}>Все ученики</option>{page?.pupils?.map(({id,name}) => <option key={id} value={id}>{name}</option>)}</select></label>}
    {!page || page.total < 0 ? <p role="status">Загружаю…</p> : !page.total ? <p>Работ пока нет.</p> : <>
      <p className="muted">Задач: {page.total} · Сдано: {page.submitted} · Проверено: {page.scored}</p>
      {page.items.map(w => <Item key={w.id} w={w} teacher={classId !== undefined} update={update} />)}
      {offset.current < page.total && <div className="pw-more"><span className="muted" role="status">Показано {page.items.length} из {page.total}</span>
        <button className="btn btn-line" disabled={moreBusy} onClick={showMore}>{moreBusy ? 'Загружаю…' : 'Показать ещё задачи'}</button>
        {moreError && <p role="alert">{moreError}</p>}</div>}</>}
  </section>
}
export function MyPersonalWork() { return <WorkList /> }
