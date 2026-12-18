import { localDate, uuid } from './workForm'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../app/store'
import { issueWork, previewWork, recommendWork } from '../api/personalWork'
import type { Draft, Preview, Problem } from '../api/personalWork'
import { Icon, plural } from '../design/ui'
import PersonalBank, { ProblemCard } from './PersonalBank'
import { WorkList } from './PersonalWork'
import { changeSlot, initial, MAX_TASKS, recipients, removeSlot, type Selection } from './personalSelection'
import './personal-studio.css'
import './personal-collection.css'
import SharedWork from './SharedWork'

const err=(e:unknown)=>e instanceof Error?e.message:'Не удалось загрузить данные'
function dateLabel(s:string){return s.split('-').reverse().join('.')}
const initials=(s:string)=>s.trim().split(/\s+/).slice(0,2).map(p=>p[0]).join('').toLocaleUpperCase('ru')
const num=(n:number,one:string,two:string,many:string)=>n+' '+plural(n,one,two,many)
function pickFrom(r:Draft,index:Map<string,Problem>){const s=initial(r);return {...s,numbers:s.refs.map(ref=>index.get(ref)?.n||r.n||0)}}
type Proposal={row:Draft;notice:string}
export default function PersonalStudio({classId}:{classId:number}){
  const app=useApp()
  const [data,setData]=useState<Preview>(), [picks,setPicks]=useState<Record<number,Selection>>({})
  const [active,setActive]=useState(0),[tab,setTab]=useState<'edit'|'shared'|'results'>('edit'),[mode,setMode]=useState<'edit'|'bank'|'confirm'>('edit'),[slot,setSlot]=useState(0)
  const [due,setDue]=useState(()=>localDate(7)),[error,setError]=useState(''),[load,setLoad]=useState(0),[busy,setBusy]=useState(false),[issued,setIssued]=useState<number>()
  const [aiBusy,setAiBusy]=useState<number>(),[proposals,setProposals]=useState<Record<number,Proposal>>({})
  const [batch,setBatch]=useState<{done:number;total:number;fails:number}>(), [batchCheck,setBatchCheck]=useState(false)
  const [changed,setChanged]=useState<Record<number,boolean>>({})
  const mounted=useRef(true), guard=useRef(false), aiGuard=useRef(false), req=useRef({sig:'',key:''}), pane=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    let live=true; mounted.current=true; setError('')
    previewWork(classId).then(v=>{
      if(!live)return
      const ix=new Map(v.bank.map(p=>[p.ref,p]))
      setData(v);setPicks(Object.fromEntries(v.rows.map(r=>[r.student_id,pickFrom(r,ix)])));setActive(v.rows[0]?.student_id||0)
    }).catch(e=>{if(live)setError(err(e))})
    return ()=>{live=false;mounted.current=false}
  },[classId,load])
  const index=useMemo(()=>new Map((data?.bank||[]).map(p=>[p.ref,p])),[data?.bank])
  const rows=data?recipients(data.rows,picks):[]
  const count=rows.reduce((s,r)=>s+r.refs.length,0)
  const row=data?.rows.find(r=>r.student_id===active), pick=picks[active], proposal=proposals[active]
  function focusPane(){requestAnimationFrame(()=>{pane.current?.focus({preventScroll:true});pane.current?.scrollIntoView({block:'start',behavior:'instant'})})}
  function editPick(v:Selection){setPicks(old=>({...old,[active]:v}));setChanged(old=>({...old,[active]:true}))}
  function choosePupil(id:number){setActive(id);setMode('edit');setError('');if(matchMedia('(max-width:760px)').matches)focusPane()}
  function openBank(i:number){setSlot(i);setMode('bank');focusPane()}
  const eligible=(data?.rows||[]).filter(r=>!picks[r.student_id]?.skip&&!proposals[r.student_id] && (r.refs.length || r.evidence?.weak_numbers.length))
  async function groupAI(){
    if(aiGuard.current||!data?.ai_available||!eligible.length)return
    const queue=eligible.slice(0,20);let pos=0,done=0,fails=0
    aiGuard.current=true;setBatchCheck(false);setBatch({done,total:queue.length,fails});setError('')
    const work=async()=>{while(mounted.current && pos<queue.length){
      const id=queue[pos++].student_id
      try{const p=await recommendWork(classId,id);if(p.row.student_id!==id)throw new Error('Несовпадение ученика');setProposals(v=>({...v,[id]:p}))}
      catch{fails++}
      finally{done++;setBatch({done,total:queue.length,fails})}
    }}
    try{await Promise.all([work(),work()])}finally{aiGuard.current=false}
  }
  async function askAI(){
    if(!row||aiGuard.current)return
    const id=row.student_id;aiGuard.current=true;setAiBusy(id);setError('')
    try{const p=await recommendWork(classId,id);if(p.row.student_id!==id)throw new Error('Ответ не соответствует ученику. Попробуйте ещё раз.');setProposals(v=>({...v,[id]:p}))}
    catch(e){setError(err(e))}finally{aiGuard.current=false;setAiBusy(undefined)}
  }
  async function issue(){
    if(guard.current||aiGuard.current||!rows.length||!due||due<localDate(0))return
    const sig=JSON.stringify([due,rows])
    if(req.current.sig!==sig)req.current={sig,key:uuid()}
    guard.current=true;setBusy(true);setError('')
    try{const r=await issueWork(classId,req.current.key,due,rows);setIssued(r.students);setMode('edit');setTab('results');setData(undefined);setPicks({});setChanged({});setProposals({});setBatch(undefined);setBatchCheck(false);req.current={sig:'',key:''};setLoad(v=>v+1);window.scrollTo({top:0,behavior:'instant'})}
    catch(e){setError(err(e))}finally{guard.current=false;setBusy(false)}
  }
  function applyProposal(){
    if(!proposal||!row||!pick)return
    const kept=pick.refs.filter(ref=>!row.refs.includes(ref))
    const refs=[...new Set([...proposal.row.refs,...kept])]
    if(refs.length>MAX_TASKS){setError(`В подборке будет больше ${MAX_TASKS} заданий. Сначала уберите ненужные.`);return}
    const next=pickFrom({...proposal.row,refs},index)
    setData(d=>d&&({...d,rows:d.rows.map(x=>x.student_id===active?proposal.row:x)}))
    setPicks(v=>({...v,[active]:next}));setChanged(v=>({...v,[active]:kept.length>0}))
    setProposals(v=>{const out={...v};delete out[active];return out});setError('')
  }
  const bankButton=(i:number,chosen?:Problem)=><button className="studio-button ghost small" onClick={()=>openBank(i)}><Icon n={chosen?'restart':'book'} s={15}/>{chosen?'Заменить':'Открыть банк'}</button>
  return <div className="studio">
    <nav className="studio-crumb" aria-label="Хлебные крошки"><button onClick={()=>app.go('teacher')}><Icon n="prev" s={14}/> {app.me.role==='tutor'?'Мои ученики':'Мои классы'}</button><i>/</i><span>{data?.class_name||'Группа'}</span></nav>
    <header className="studio-pagehead">
      <h1>{app.me.role === 'tutor' ? 'Задания для группы' : 'Задания для класса'}</h1>
      <span className="pill p-em">ЕГЭ · профильная математика</span>
    </header>
    <nav className="studio-tabs" aria-label="Разделы мастерской"><button disabled={busy} aria-current={tab==='edit'?'page':undefined} onClick={()=>{setTab('edit');setError('')}}><Icon n="map" s={17}/> Подбор заданий</button><button disabled={busy} aria-current={tab==='shared'?'page':undefined} onClick={()=>{setTab('shared');setError('')}}><Icon n="class" s={17}/> Одно задание всем</button><button disabled={busy} aria-current={tab==='results'?'page':undefined} onClick={()=>{setTab('results');setError('')}}><Icon n="chart" s={17}/> Результаты выдачи</button></nav>
    {tab==='results'?<section className="studio-block studio-results"><div className="studio-kicker">Журнал группы</div><h2>Выданные работы</h2>{issued!==undefined&&<p className="studio-success" role="status"><Icon n="ok" s={17}/>Задания получили: {issued}. Они уже в кабинетах учеников.</p>}<WorkList classId={classId}/></section>:
      !data?<section className="studio-block" role="status">{error?<>{error} <button className="studio-link" onClick={()=>setLoad(x=>x+1)}>Повторить</button></>:'Готовим подборки группы…'}</section>:
      !data.rows.length?<div className="studio-empty studio-block"><Icon n="class" s={30}/><h2>Пока нет учеников профильного ЕГЭ</h2><p>Добавьте ученика с профильной математикой в группу.</p><button className="studio-link" onClick={()=>app.go('teacher')}>Вернуться к группе</button></div>:
      tab==='shared'?<SharedWork classId={classId} data={data} uuid={uuid} today={()=>localDate(0)} defaultDue={()=>localDate(7)} onBusy={setBusy} onIssued={n=>{setIssued(n);setTab('results');window.scrollTo({top:0,behavior:'instant'})}}/>:
      <><div className="studio-layout">
        <aside className="studio-roster" aria-label="Ученики группы"><div className="studio-sectionhead"><h2>Ученики</h2><span className="studio-counter">{data.rows.length}</span></div>
          {data.ai_available&&<div className="studio-group-ai">
            {batchCheck?<><p>Запросить рекомендации для {Math.min(20,eligible.length)} учеников? Готовые подборки останутся без изменений, пока вы не примените предложения.</p><div className="studio-actions"><button className="studio-button small" disabled={!eligible.length} onClick={groupAI}>Запустить</button><button className="studio-link" onClick={()=>setBatchCheck(false)}>Отмена</button></div></>:
            <button className="studio-link" disabled={!eligible.length||!!aiBusy||!!batch&&batch.done<batch.total||busy} onClick={()=>setBatchCheck(true)}>✦ Подбор ИИ для группы</button>}
            {batch&&<small role="status">{batch.done<batch.total?'Подбираем: ':'Обработано: '}{batch.done}/{batch.total}{batch.fails?' · ошибок: '+batch.fails:''}</small>}
          </div>}
          <div className="studio-students">{data.rows.map((r,i)=>{
            const sel=picks[r.student_id],n=sel?.refs.filter(Boolean).length||0
            return <button key={r.student_id} aria-current={r.student_id===active && mode!=='confirm'?'true':undefined} disabled={busy} onClick={()=>choosePupil(r.student_id)}>
              <span className={'studio-avatar tone-'+i%4}>{initials(r.name)}</span><span className="studio-student-info"><b>{r.name}</b><small>{sel?.skip?'Пропущен':proposals[r.student_id]?'Есть предложение':n?num(n,'задание','задания','заданий'):'Нужен подбор'}</small></span><i className={n&&!sel?.skip?'ready':''}/>
            </button>
          })}</div>
          <div className="studio-roster-foot"><span>Готовы к выдаче<b>{rows.length} / {data.rows.length}</b></span><div><i style={{width:(100*rows.length/data.rows.length)+'%'}}/></div></div>
          {!!data.other_exam&&<small className="studio-note">Другой экзамен: {data.other_exam}. Эти ученики не включены.</small>}
        </aside>
        <div className="studio-pane" ref={pane} tabIndex={-1}>
          {mode==='confirm'?<section className="studio-block studio-review">
            <button disabled={busy} className="studio-link" onClick={()=>setMode('edit')}><Icon n="prev" s={15}/>Продолжить подбор</button>
            <div className="studio-kicker">Последний шаг</div><h2>Проверка перед выдачей</h2><p className="studio-sub">Каждый ученик увидит только свои задания.</p>
            <div className="studio-review-list">{rows.map(c=><div key={c.student_id}><b>{data.rows.find(r=>r.student_id===c.student_id)?.name}</b><ul>{c.refs.map(ref=>{const p=index.get(ref);return <li key={ref}><strong>№{p?.n}</strong> {p?.topic} <code>{ref}</code></li>})}</ul></div>)}</div>
            <label className="studio-date">Общий срок сдачи<input type="date" disabled={busy} value={due} min={localDate(0)} required onChange={e=>setDue(e.target.value)}/></label>
            <p className="studio-sub">{num(count,'задание','задания','заданий')} · Получат работу: {rows.length} из {data.rows.length}.</p>
            <button className="studio-button primary" disabled={busy||!!aiBusy||!!batch&&batch.done<batch.total||!rows.length||!due||due<localDate(0)} onClick={issue}><Icon n="send" s={17}/>{busy?'Выдаём…':'Подтвердить выдачу'}</button>
          </section>:row&&pick&&(mode==='bank'?<PersonalBank key={active+':'+slot} bank={data.bank} name={row.name} slot={slot} start={pick.numbers[slot]||0} chosen={pick.refs} onClose={()=>{setMode('edit');focusPane()}} onSelect={p=>{editPick(changeSlot({...pick,skip:false},slot,p.n,p.ref));setMode('edit');focusPane()}}/>:
          <section className="studio-block studio-learner">
            <div className="studio-studenthead"><div><div className="studio-kicker">Персональная подборка</div><h2>{row.name}</h2></div>
              <button className={'studio-skip'+(pick.skip?' on':'')} aria-pressed={pick.skip} onClick={()=>editPick({...pick,skip:!pick.skip})}>{pick.skip?'Вернуть в выдачу':'Пропустить ученика'}</button></div>
            {pick.skip?<div className="studio-empty"><Icon n="clock" s={26}/><b>Этот ученик пропущен</b><span>Его подборка сохранена в текущем черновике, но не будет выдана.</span></div>:<>
            <div className="studio-insight"><div className="studio-insight-title"><span className="studio-spark">✦</span><b>{row.source==='ai'?'Рекомендация ИИ':row.refs.length?'Подбор по успеваемости':'Что известно об ученике'}</b></div>
              <p>{row.reason}</p>
              {row.evidence&&<div className="studio-signals"><span>Диагностики: <b>{row.evidence.diagnostics}</b></span><span>Проверенные задания: <b>{row.evidence.graded_homework}</b></span></div>}
              {row.review&&<details className="studio-feedback"><summary>Комментарий к решению</summary><p>{row.review}</p></details>}
              <div className="studio-ai-line">{data.ai_available?<button className="studio-button ghost small" disabled={!!aiBusy||!!batch&&batch.done<batch.total||!row.refs.length&&!row.evidence?.weak_numbers.length} onClick={askAI}><span>✦</span>{aiBusy===active?'ИИ подбирает…':'Предложить с ИИ'}</button>:<span>ИИ не подключён · доступен подбор по истории и вручную.</span>}</div>
            </div>
            {proposal&&<div className="studio-proposal" role="status"><b>{proposal.row.source==='ai'?'Предложение ИИ':'Подбор по истории'}</b><p>{proposal.notice}</p>{proposal.row.reason!==proposal.notice&&<p>{proposal.row.reason}</p>}
              {proposal.row.refs.map(ref=><div className="studio-proposed-ref" key={ref}>№{index.get(ref)?.n} · {index.get(ref)?.topic} <code>{ref}</code></div>)}
              <div className="studio-actions">{proposal.row.refs.length>0&&<button className="studio-button small" onClick={applyProposal}>Применить к подборке</button>}<button className="studio-link" onClick={()=>setProposals(v=>{const n={...v};delete n[active];return n})}>Закрыть</button></div></div>}
            <div className="studio-sectionhead"><div><h3>Задания ученику</h3><span className="studio-sub">{changed[active]?'Подборка отредактирована вами':'Можно оставить рекомендации или выбрать свои задачи'}</span></div><b className="studio-counter">{num(pick.refs.length,'задание','задания','заданий')}</b></div>
            <div className="studio-grid">{pick.refs.map((ref,i)=>{const p=index.get(ref);return p&&<ProblemCard key={ref} p={p}><div className="studio-actions">{bankButton(i,p)}<button className="studio-remove" aria-label={'Убрать задачу '+(i+1)} onClick={()=>editPick(removeSlot(pick,i))}><Icon n="close" s={15}/></button></div></ProblemCard>})}</div>
            {pick.refs.length<MAX_TASKS?<button className="studio-button ghost studio-add-task" onClick={()=>openBank(pick.refs.length)}><Icon n="plus" s={16}/>Добавить задание</button>:<p className="studio-sub">В одной выдаче можно выбрать до {MAX_TASKS} заданий на ученика.</p>}
            </>}
          </section>)}
          {error&&<p className="studio-error" role="alert">{error}</p>}
        </div></div>
        {mode!=='confirm'&&<footer className="studio-footer"><div><span className="studio-kicker">Черновик группы</span><b>{num(count,'задание','задания','заданий')} · получателей: {rows.length}</b></div><button className="studio-button primary" disabled={!rows.length} onClick={()=>{setMode('confirm');focusPane()}}>Проверить и выдать <Icon n="arrow" s={17}/></button></footer>}
      </>}
  </div>
}
