import ProblemText, { AnswerPic } from '../components/ProblemText'
import { FormEvent, useCallback, useEffect, useState } from 'react'
import { createVariant, deleteVariant, editVariant, getVariant, listVariants, submitVariant, teacherOverview, variantCandidates } from '../api/client'
import { uploadWorksheet, downloadWorksheet } from '../api/variantFiles'
import { useApp } from '../app/store'
import type { PracticeItem, VariantFull, VariantSummary } from '../types'
import { Icon, fmtD } from '../design/ui'

const ALL = Array.from({ length: 19 }, (_, i) => i + 1)

/** Teacher / tutor: compose variants from the task bank and give them to a class. */
export default function Variants() {
  const app = useApp()
  const [list, setList] = useState<VariantSummary[] | null>(null)
  const [groupText,entry]=String(app.view.id||'').split('~')
  const group=Number(groupText)||undefined
  const [mode, setMode] = useState<'auto' | 'hand' | 'fipi' | 'file'>(entry==='file'?'file':'fipi')
  const [file,setFile]=useState<File|null>(null), [failure,setFailure]=useState('')
  const [title, setTitle] = useState('')
  const [tasks, setTasks] = useState<number[]>(ALL.slice(0, 12))
  const [pickTask, setPickTask] = useState(1)
  const [cands, setCands] = useState<PracticeItem[]>([])
  const [picked, setPicked] = useState<PracticeItem[]>([])
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => listVariants().then((r) => setList(r.variants)).catch(() => setList([])), [])
  useEffect(() => { load() }, [load])
  useEffect(() => { if (mode === 'hand') variantCandidates(pickTask).then((r) => setCands(r.items)).catch(() => setCands([])) }, [mode, pickTask])

  const create = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true);setFailure('')
    try {
      if(mode==='file'){
        if(!file || file.size>8*1024*1024)throw new Error('Выберите файл до 8 МБ')
        const r=await uploadWorksheet(title.trim()||file.name.replace(/\.[^.]+$/,''),file)
        app.go({v:'variant',id:String(r.id)+(group?'~'+group:'')});return
      }
      const r = await createVariant({
        title: title.trim() || `Вариант от ${fmtD(new Date())}`,
        ...(mode === 'auto' || mode === 'fipi' ? { auto_tasks: tasks, fipi_only: mode==='fipi' } : { items: picked.map((p) => p.ref) }),
        class_id: null, due: null,
      })
      app.toast(r.missing.length ? `Вариант собран: ${r.items} задач. Нет задач в банке для № ${r.missing.join(', ')}` : `Вариант собран: ${r.items} задач`)
      setTitle(''); setPicked([])
      app.go({ v: 'variant', id: String(r.id)+(group?'~'+group:'') })
    } catch (err) { setFailure(String(err).replace('Error: ', '')) } finally { setBusy(false) }
  }

  return (
    <>
      <div>{group&&<a className="btn btn-sm btn-ghost" href={'#class-work/'+group+'~variants'}><Icon n="prev" s={15}/>К группе</a>}<h1>Варианты</h1></div>
      <form className="card" onSubmit={create}>
        <div className="card-h" style={{flexWrap:"wrap"}}><h2>Новый вариант</h2>
          <div className="seg" style={{flexWrap:'wrap'}} role="group" aria-label="Как собрать">
            <button type="button" aria-pressed={mode === 'fipi'} onClick={() => setMode('fipi')}>Из ФИПИ</button>
            <button type="button" aria-pressed={mode === 'file'} onClick={() => setMode('file')}>Свой файл</button>
            <button type="button" aria-pressed={mode === 'auto'} onClick={() => setMode('auto')}>Из всего банка</button>
            <button type="button" aria-pressed={mode === 'hand'} onClick={() => setMode('hand')}>Выбрать задачи</button>
          </div>
        </div>
        <div className="field"><label htmlFor="vTitle">Название</label>
          <input id="vTitle" className="input" value={title} maxLength={200} placeholder="Например, Пробник 1, 11А" onChange={(e) => setTitle(e.target.value)} /></div>

        {mode==='file'?<div className="field" style={{marginTop:14}}><label htmlFor="worksheet-file">Файл с условиями</label>
          <input id="worksheet-file" className="input" type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={e=>{setFile(e.target.files?.[0]||null);setFailure('')}}/>
          <small className="muted">PDF, PNG или JPEG, до 8 МБ. Ученики получат файл целиком и смогут отправить письменный ответ. Автоматической проверки файла нет.</small></div>:
        mode === 'auto'||mode==='fipi' ? (
          <div className="field" style={{ marginTop: 12 }}><label>{mode==='fipi'?'Профильный ЕГЭ: по одному условию из открытого банка ФИПИ на выбранный номер':'По одной опубликованной задаче из всего банка на номер'}</label>
            <div className="tm-tabs">
              {ALL.map((k) => <button type="button" key={k} className={`${tasks.includes(k) ? 'on' : ''} ${k >= 13 ? 'p2' : ''}`}
                onClick={() => setTasks(tasks.includes(k) ? tasks.filter((x) => x !== k) : [...tasks, k].sort((a, b) => a - b))}>{k}</button>)}
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setTasks(ALL.slice(0, 12))}>Часть 1</button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setTasks(ALL)}>Весь вариант</button>
            </div>
          </div>
        ) : (
          <div className="grid2" style={{ marginTop: 12, alignItems: 'start' }}>
            <div>
              <div className="tm-tabs">{ALL.map((k) => <button type="button" key={k} className={`${k === pickTask ? 'on' : ''} ${k >= 13 ? 'p2' : ''}`} onClick={() => setPickTask(k)}>{k}</button>)}</div>
              <div className="var-cands">
                {cands.length === 0 && <p className="muted" style={{ fontSize: 13 }}>Опубликованных задач по № {pickTask} пока нет.</p>}
                {cands.map((c) => {
                  const on = picked.some((p) => p.ref === c.ref)
                  return (
                    <div key={c.ref} className={`var-cand ${on ? 'on' : ''}`}>
                      <div style={{ fontSize: 13.5 }}><ProblemText q={c.q} img={c.img} small /></div>
                      <p className="muted" style={{ fontSize: 12 }}>{c.proto_name}{c.answer ? ` · ответ ${c.answer}` : ' · по фото'}{c.src ? ` · ${c.src}` : ''}</p>
                      <button type="button" className={`btn btn-sm ${on ? 'btn-ghost' : 'btn-line'}`} onClick={() => setPicked(on ? picked.filter((p) => p.ref !== c.ref) : [...picked, c].sort((a, b) => a.task - b.task))}>{on ? 'Убрать' : 'Добавить'}</button>
                    </div>
                  )
                })}
              </div>
            </div>
            <div>
              <b>В варианте: {picked.length}</b>
              <ol className="tm-know">{picked.map((p) => <li key={p.ref}>№ {p.task}. {p.q.slice(0, 90)}{p.q.length > 90 ? '…' : ''}</li>)}</ol>
            </div>
          </div>
        )}

        <div className="bank-import" style={{ marginTop: 14 }}>
          <p className="muted" style={{flex:1}}>Сначала сохраните черновик. Ученикам он пока не виден.</p>
          <button className="btn btn-em" type="submit" disabled={busy || (mode==='file'?!file:mode === 'hand' ? !picked.length : !tasks.length)}><Icon n="ok" s={18} />{busy ? 'Сохраняю…' : mode==='file'?'Сохранить файл и посмотреть':'Собрать и посмотреть'}</button>
          {failure&&<p role="alert" className="auth-msg">{failure}</p>}
        </div>
      </form>

      <section>
        <h2 style={{ marginBottom: 10 }}>Мои варианты</h2>
        {list === null && <p className="muted">Загружаю…</p>}
        {list?.length === 0 && <p className="muted">Вариантов пока нет.</p>}
        <div className="tm-links">
          {list?.map((v) => (
            <div key={v.id} className="item">
              <Icon n="pen" s={18} />
              <button className="t-strong" style={{ flex: 1, textAlign: 'left', background: 'none', border: 0, font: 'inherit', color: 'inherit', cursor: 'pointer', padding: 0 }} onClick={() => app.go({ v: 'variant', id: String(v.id)+(group?'~'+group:'') })}>
                {v.title}<small className="muted" style={{ display: 'block', fontWeight: 600 }}>{v.kind==='file'?'Свой файл':v.count+' задач'}{v.class_name ? ` · выдан ${v.class_name}` : ' · не выдан'}{v.due ? ` · до ${fmtD(v.due)}` : ''}</small>
              </button>
              <button className="iconbtn" aria-label={'Удалить ' + v.title} onClick={async () => { await deleteVariant(v.id).catch(() => null); load() }}><Icon n="trash" s={18} /></button>
            </div>
          ))}
        </div>
      </section>
    </>
  )
}

/** One variant: the teacher sees the key, results and can print it; the student solves and submits it. */
export function VariantPage({ id, targetClass }: { id: number; targetClass?: number }) {
  const app = useApp()
  const [v, setV] = useState<VariantFull | null>(null)
  const [err, setErr] = useState('')
  const [ans, setAns] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [classes, setClasses] = useState<{ id: number; name: string }[]>([])
  const [cls,setCls]=useState(''),[due,setDue]=useState(''),[actionError,setActionError]=useState('')
  const load = useCallback(() => getVariant(id).then(x=>{setV(x);setCls(String(x.class_id||targetClass||''));setDue(x.due||'')}).catch((e) => setErr(String(e).replace('Error: ', ''))), [id,targetClass])
  useEffect(() => { load() }, [load])
  useEffect(() => { if (v?.owner) teacherOverview().then((o) => setClasses(o.classes)).catch(() => null) }, [v?.owner])
  if (err) return <p className="muted">{err}</p>
  if (!v) return <p className="muted">Загружаю вариант…</p>

  const left = v.items.filter((i) => i.check === 'answer' && !(ans[i.ref] ?? '').trim()).length
  const submit = async () => {
    setBusy(true)
    try { const r = await submitVariant(v.id, ans); app.toast(v.kind==='file'?'Ответ передан учителю':r.max?`За короткие ответы: ${r.score} из ${r.max}`:'Вариант сдан'); if (r.score === r.max && r.max) app.confetti(); load() }
    catch (e) { app.toast(String(e).replace('Error: ', '')) } finally { setBusy(false) }
  }
  async function assign(clear=false){
    if(!v || busy)return
    setBusy(true);setActionError('')
    try{await editVariant(v.id,clear?{unassign:true}:{class_id:Number(cls),due:due||null}); await load();app.toast(clear?'Выдача отменена':'Вариант выдан группе')}
    catch(e){setActionError(String(e).replace('Error: ',''))}finally{setBusy(false)}
  }
  return (
    <>
      <div className="card-h" style={{ margin: 0 }}>
        <div>
          <a className="btn btn-sm btn-ghost no-print" style={{ marginBottom: 8 }} href={v.owner && targetClass?'#class-work/'+targetClass+'~variants':v.owner?'#variants':'#practice'}><Icon n="prev" s={16} />{v.owner && targetClass?'К группе':v.owner?'Варианты':'Банк задач'}</a>
          <p className="muted">{v.kind==='file'?'Загруженный вариант':v.kind==='fipi'?'Вариант ФИПИ':'Вариант'}{v.kind!=='file'&&' · '+v.items.length+' задач'}{v.due ? ` · сдать до ${fmtD(v.due)}` : ''}</p>
          <h1>{v.title}</h1>
        </div>
        {v.owner && v.kind!=='file' && <button className="btn btn-line no-print" onClick={() => window.print()}><Icon n="copy" s={18} />Печать с ответами</button>}
      </div>

      {v.owner && (
        <section className="card no-print">
          <div className="bank-import" style={{ marginBottom: 0 }}>
            <div className="field"><label htmlFor="vpCls">Группа</label>
              <select id="vpCls" className="input" value={cls} disabled={busy} onChange={e=>setCls(e.target.value)}>
                <option value="">Выберите группу</option>{classes.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
            <div className="field"><label htmlFor="vpDue">Срок (необязательно)</label><input id="vpDue" type="date" className="input" value={due} onChange={e=>setDue(e.target.value)}/></div>
            <button className="btn btn-em" disabled={!classes.some(c=>String(c.id)===cls)||busy||(String(v.class_id)===cls && (v.due||'')===due)} onClick={()=>assign()}>{v.class_id?'Подтвердить изменение':'Подтвердить выдачу'}</button>
            {v.class_id&&<button className="btn btn-line" disabled={busy} onClick={()=>assign(true)}>Снять с выдачи</button>}
            <p className="muted" style={{flexBasis:'100%'}}>{v.class_id?'Сейчас выдан: '+(classes.find(c=>c.id===v.class_id)?.name||'группе')+'.':'Черновик: виден только вам.'} {v.kind==='fipi'?'Вариант получат только ученики профильного ЕГЭ.':''} {v.class_id&&cls&&Number(cls)!==v.class_id?'После подтверждения прежняя группа потеряет доступ.':''}</p>
            {actionError&&<p role="alert">{actionError}</p>}
          </div>
          {v.results && <div style={{ marginTop: 14 }}>
            <b>Результаты · сдали {v.results.length}</b>
            {v.results.length ? <table className="var-res"><tbody>{v.results.map((r, i) => <tr key={i}><td>{r.name}</td><td className="num">{v.kind==='file'?<span style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{r.written}</span>:<>{r.max?`${r.score} из ${r.max}`:'Сдано'}</>}</td></tr>)}</tbody></table>
              : <p className="muted" style={{ fontSize: 13.5, marginTop: 4 }}>Пока никто не сдал.</p>}
          </div>}
        </section>
      )}

      {v.file&&<section className="card"><h2>Файл с условиями</h2><p>{v.file.name}</p>
        <button className="btn btn-line" onClick={()=>downloadWorksheet(v.id,v.file!.name).catch(e=>app.toast(e.message))}><Icon n="book" s={17}/>Скачать файл</button>
        {!v.owner&&!v.attempt&&<div className="field" style={{marginTop:16}}><label htmlFor="written-work">Ответы или решение для учителя</label>
          <textarea id="written-work" className="input" rows={6} maxLength={8000} value={ans.written||''} onChange={e=>setAns({written:e.target.value})}/>
          <small>Проверяет учитель. После отправки изменить ответ нельзя.</small></div>}
        {v.attempt&&<p style={{whiteSpace:'pre-wrap'}}>Передано учителю: {v.attempt.answers.written}</p>}
      </section>}
      {v.attempt && v.kind!=='file' && <section className="card" style={{ borderColor: 'var(--em-3)' }}><b>{v.attempt.max?`За короткие ответы: ${v.attempt.score} из ${v.attempt.max}`:'Вариант сдан'}</b>
        <p className="muted" style={{ fontSize: 13.5, marginTop: 4 }}>Ниже правильные ответы и решения. Задания второй части без короткого ответа решай на листе и отправляй на проверку по фото.</p></section>}

      <ol className="var-list">
        {v.items.map((it) => {
          const res = v.attempt?.results[it.ref]
          return (
            <li key={it.ref} className={`tm-prob ${res === 1 ? 'ok' : res === 0 ? 'no' : ''}`}>
              <p className="muted" style={{ fontSize: 12 }}>Задание № {it.task}{it.proto_name ? ` · ${it.proto_name}` : ''}</p>
              <div style={{ marginTop: 4 }}><ProblemText q={it.q} img={it.img} /></div>
              {v.owner || v.attempt ? (
                <div className="tm-res">
                  <p>{it.answer ? <><b>Ответ: {it.answer}.</b>{!v.owner && v.attempt && it.check === 'answer' ? ` Твой ответ: ${v.attempt.answers[it.ref] || '-'}.` : ''}</> : <b>Решение проверяется по фото.</b>}</p>
                  {it.ans_img&&<AnswerPic src={it.ans_img}/>}
                  {it.sol && <p className="muted" style={{ marginTop: 4 }}>{it.sol}</p>}
                </div>
              ) : it.check === 'answer' ? (
                <input className="input" style={{ marginTop: 10, maxWidth: 260 }} inputMode="text" placeholder="Ответ" value={ans[it.ref] ?? ''} onChange={(e) => setAns({ ...ans, [it.ref]: e.target.value })} aria-label={`Ответ к заданию ${it.task}`} />
              ) : (
                <a className="btn btn-sm btn-line" style={{ marginTop: 10 }} href="#check/p2" target="_blank" rel="noopener noreferrer"><Icon n="check" s={16} />Проверить по фото в отдельной вкладке</a>
              )}
            </li>
          )
        })}
      </ol>
      {!v.owner && !v.attempt && <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <button className="btn btn-em" onClick={submit} disabled={busy||(v.kind==='file'&&!ans.written?.trim())}><Icon n="ok" s={18} />{busy ? 'Отправляем…' : 'Сдать вариант'}</button>
        {left > 0 && <span className="muted" style={{ fontSize: 13.5 }}>Без ответа: {left}. Пустой ответ засчитается как неверный, сдать можно один раз.</span>}
      </div>}
    </>
  )
}
