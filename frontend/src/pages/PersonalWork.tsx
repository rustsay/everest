import { useEffect, useState } from 'react'
import { gradeWork, loadPhoto, myWork, resultsWork, submitWork } from '../api/personalWork'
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
  const [ans,setAns] = useState(''), [file,setFile] = useState<File>(), [grade,setGrade] = useState(''), [busy,setBusy] = useState(false), [error,setError] = useState('')
  const run = async (f: () => Promise<Work>) => {
    if (busy) return; setBusy(true);setError(''); try {update(await f())} catch(e){setError(message(e))} finally{setBusy(false)}
  }
  return <details className="pw-row"><summary>{teacher && (w.student + ' · ')}№{w.n} · {w.topic || 'Задача'} · {status(w)}</summary>
    <p className="muted">До {dateLabel(w.due)} · {w.src} · {w.ref}</p>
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
    {error && <p role="alert">{error}</p>}
  </details>
}
export function WorkList({ classId }: { classId?: number }) {
  const [items,setItems] = useState<Work[]>(), [error,setError] = useState(''), [load,setLoad] = useState(0)
  useEffect(() => {
    let live = true; setError('')
    const query = classId === undefined ? myWork() : resultsWork(classId)
    query.then(r => {if(live) setItems(r.items)}).catch(e => {if(live) setError(message(e))})
    return () => { live = false }
  }, [classId,load])
  if (error) return <p role="alert">Персональные задания: {error} <button className="btn btn-sm" onClick={() => setLoad(n=>n+1)}>Повторить</button></p>
  if (classId === undefined && !items?.length) return null
  return <section className={classId === undefined ? 'card pw-pupil' : ''}>
    {classId === undefined && <h2>Мне назначено</h2>}
    {!items ? <p>Загружаю…</p> : !items.length ? <p>Персональных работ пока нет.</p> : <>
      <p className="muted">Задач: {items.length} · Сдано: {items.filter(w=>w.status !== 'open').length} · Проверено: {items.filter(w=>w.status === 'scored').length}</p>
      {items.map(w => <Item key={w.id} w={w} teacher={classId !== undefined} update={v => setItems(prev => prev?.map(p => p.id === v.id ? { ...v, student:p.student } : p))} />)}</>}
  </section>
}
export function MyPersonalWork() { return <WorkList /> }
