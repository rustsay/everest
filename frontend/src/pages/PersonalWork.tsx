import { useEffect, useRef, useState } from 'react'
import { gradeWork, issueWork, loadPhoto, myWork, previewWork, resultsWork, submitWork } from '../api/personalWork'
import type { Draft, Preview, Problem, Work } from '../api/personalWork'
import ProblemText from '../components/ProblemText'
import { changeSlot, initial, numbers, recipients, type Selection } from './personalSelection'
import './personal-work.css'

const message = (e: unknown) => e instanceof Error ? e.message : 'Не удалось загрузить данные'
const dateLabel = (s: string) => s.split('-').reverse().join('.')
const dateInput = (offset: number) => {
  const d = new Date(); d.setDate(d.getDate() + offset)
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
}
function DraftEditor({ row, bank, pick, onChange }: { row: Draft; bank: Problem[]; pick: Selection; onChange: (p: Selection) => void }) {
  function change(slot: number, n: number, ref: string) {
    onChange(changeSlot(pick, slot, n, ref))
  }
  return <section className="pw-row">
    <strong>{row.name}</strong> {row.diagnostic_date && <small className="muted">Работа от {dateLabel(row.diagnostic_date)}</small>}
    <p>{row.reason}</p>{row.review && <p className="muted">Из проверки: {row.review}</p>}
    <label><input type="checkbox" checked={pick.skip} onChange={e => onChange({ ...pick, skip: e.target.checked })} /> Пропустить ученика</label>
    {!pick.skip && [0, 1].map(i => {
      const n = pick.numbers[i], options = bank.filter(p => p.n === n), chosen = options.find(p => p.ref === pick.refs[i])
      return <div key={i} className="pw-slot">
        <label>Номер ЕГЭ · задача {i + 1}<select className="input" value={n} onChange={e => change(i, Number(e.target.value), '')}>
          <option value="0">Выберите номер</option>{numbers.map(v => <option key={v} value={v}>№{v}</option>)}
        </select></label>
        <label>Условие · задача {i + 1}<select className="input" value={pick.refs[i]} disabled={!n} onChange={e => change(i, n, e.target.value)}>
          <option value="">{n && !options.length ? 'В банке пока нет задач' : 'Не назначать'}</option>
          {options.map(p => <option key={p.ref} value={p.ref} disabled={p.ref === pick.refs[1-i]}>{p.topic} · {p.q.slice(0, 88)} ({p.ref})</option>)}
        </select></label>
        {chosen && <details className="pw-span"><summary>Посмотреть условие · {chosen.src}</summary><ProblemText key={chosen.ref} q={chosen.q} img={chosen.img} typeset /></details>}
      </div>
    })}
  </section>
}

function PreviewForm({ classId, issued }: { classId: number; issued: (count: number) => void }) {
  const [data, setData] = useState<Preview>(), [picks, setPicks] = useState<Record<number, Selection>>({})
  const [due, setDue] = useState(() => dateInput(7)), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const [reload, setReload] = useState(0), [key] = useState(() => crypto.randomUUID())
  const sending = useRef(false)
  useEffect(() => {
    let live = true
    previewWork(classId).then(v => { if (live) { setPicks(Object.fromEntries(v.rows.map(r => [r.student_id, initial(r)]))); setData(v) } })
      .catch(e => { if (live) setError(message(e)) })
    return () => { live = false }
  }, [classId, reload])
  if (!data) return error ? <p role="alert">{error} <button className="btn btn-sm" onClick={() => {setError(''); setReload(v => v + 1)}}>Повторить</button></p> : <p>Готовлю черновик…</p>
  const rows = recipients(data.rows, picks)
  return <form onSubmit={async e => {
    e.preventDefault(); if (sending.current || !rows.length) return
    sending.current = true; setBusy(true); setError('')
    try { issued((await issueWork(classId, key, due, rows)).students) } catch (e) {setError(message(e))} finally {sending.current = false; setBusy(false)}
  }}>
    <p>Черновик по последней завершённой диагностике или пробнику. Подбор идёт по типу задания. Чтобы учесть конкретную ошибку, сверьтесь с результатом проверки и при необходимости замените задачи. До подтверждения ученики ничего не увидят.</p>
    {!!data.other_exam && <p className="muted">Не включены в профильный ЕГЭ: {data.other_exam}.</p>}
    {!data.rows.length && <p>В группе пока нет учеников профильного ЕГЭ.</p>}
    <fieldset disabled={busy} className="pw-fields">
      {data.rows.map(r => <DraftEditor key={r.student_id} row={r} bank={data.bank} pick={picks[r.student_id]} onChange={v => setPicks(p => ({ ...p, [r.student_id]: v }))} />)}
      {data.rows.length > 0 && <><label>Общий срок сдачи<input className="input" type="date" value={due} min={dateInput(0)} required onChange={e => setDue(e.target.value)} /></label>
        <p>Получат работу: {rows.length} из {data.rows.length}. Пустые строки будут пропущены.</p>
        <button className="btn btn-gold" disabled={!rows.length || busy}>{busy ? 'Выдаю…' : 'Подтвердить выдачу'}</button></>}
    </fieldset>
    {error && <p role="alert">{error}</p>}
  </form>
}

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
function WorkList({ classId }: { classId?: number }) {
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
export function PersonalClassWork({classId,name}:{classId:number;name:string}) {
  const [tab,setTab] = useState<'pick'|'results'>('pick'), [issued,setIssued] = useState<number>()
  return <div><h3>{name}</h3>
    <div className="pw-tabs"><button type="button" className={'btn btn-sm ' + (tab==='pick'?'btn-gold':'btn-line')} onClick={() => setTab('pick')}>Подбор заданий</button>
    <button type="button" className={'btn btn-sm ' + (tab==='results'?'btn-gold':'btn-line')} onClick={() => setTab('results')}>Результаты выдачи</button></div>
    {issued !== undefined && <p role="status">Работа выдана. Учеников с заданием: {issued}.</p>}
    {tab==='pick' ? <PreviewForm classId={classId} issued={count => {setIssued(count);setTab('results')}} /> : <WorkList classId={classId} />}
  </div>
}
