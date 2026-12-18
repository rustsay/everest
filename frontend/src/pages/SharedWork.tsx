import { useEffect, useMemo, useRef, useState } from 'react'
import { issueSharedWork, type CatalogMap, type Preview, type Problem } from '../api/personalWork'
import { useApp } from '../app/store'
import { Icon, plural } from '../design/ui'
import { ProblemCard } from './PersonalBank'
import { addRefs, exercisesForTopic, loadDraft, saveDraft } from './sharedSelection'

export type Source = 'bank' | 'topic'
type Props = { classId: number; data: Preview; source?: Source; initialNumber?:number; initialProto?:string; onIssued: (n:number)=>void; onBusy: (busy:boolean)=>void; uuid: ()=>string; today: ()=>string; defaultDue: ()=>string }
const norm=(s:string)=>s.toLocaleLowerCase('ru').replace(/ё/g,'е')
const countLabel=(n:number)=>n+' '+plural(n,'задание','задания','заданий')

export default function SharedWork({classId,data,source:outerSource,initialNumber,initialProto,onIssued,onBusy,uuid,today,defaultDue}:Props){
  const app=useApp()
  const storageKey='everest:shared-draft:'+app.me.id+':'+classId
  const [draft,setDraft]=useState(()=>loadDraft(storageKey,defaultDue()))
  const [source,setSource]=useState<Source>('bank'), [review,setReview]=useState(false)
  const [busy,setBusy]=useState(false), [error,setError]=useState(''), [reviewLimit,setReviewLimit]=useState(8)
  const [listLimit,setListLimit]=useState(5)
  const guard=useRef(false), top=useRef<HTMLHeadingElement>(null), basket=useRef<HTMLElement>(null)
  const index=useMemo(()=>new Map<string,Problem>(data.bank.map(p=>[p.ref,p])),[data.bank])
  const selected=useMemo(()=>new Set(draft.refs),[draft.refs])
  const picked=useMemo(()=>draft.refs.flatMap(r=>index.get(r)||[]),[index,draft.refs])
  const missing=draft.refs.length-picked.length
  const sourceMode=outerSource||source
  useEffect(()=>{setReview(false);setError('')},[outerSource])
  const update=(patch:Partial<typeof draft>)=>{
    const d={...draft,key:undefined,signature:undefined,...patch}
    setDraft(d);saveDraft(storageKey,d);setError('')
  }
  const remove=(ref:string)=>update({refs:draft.refs.filter(r=>r!==ref)})
  const recipients=data.rows.map(r=>r.student_id)
  const valid=!!picked.length&&!missing&&!!recipients.length&&!!draft.due&&draft.due>=today()
  function switchReview(value:boolean){setReview(value);setReviewLimit(8);setError('');requestAnimationFrame(()=>top.current?.focus())}
  async function send(){
    if(!review||!valid||guard.current)return
    const signature=JSON.stringify([classId,recipients,draft.refs,draft.due])
    const key=draft.signature===signature&&draft.key?draft.key:uuid()
    const toSave={...draft,key,signature};setDraft(toSave);saveDraft(storageKey,toSave)
    guard.current=true;setBusy(true);onBusy(true);setError('')
    try{const r=await issueSharedWork(classId,key,draft.due,draft.refs,recipients);saveDraft(storageKey,null);onIssued(r.students)}
    catch(e){setError(e instanceof Error?e.message:'Не удалось выдать подборку')}
    finally{guard.current=false;setBusy(false);onBusy(false)}
  }
  return <section className="shared-work">
    <header className="shared-heading"><div><h2 ref={top} tabIndex={-1}>{review?'Проверка общей подборки':'Общая подборка'}</h2>
      <p className="studio-sub">{review?'Каждый получит одни и те же условия. До подтверждения задания видны только вам.':'Соберите работу один раз для всей группы. Ученики получат сами условия, искать задания не придётся.'}</p></div>
      {review&&<button className="studio-button ghost" disabled={busy} onClick={()=>switchReview(false)}><Icon n="prev" s={16}/>Изменить подборку</button>}</header>
    {!review&&<button className="studio-button ghost small shared-jump" onClick={()=>basket.current?.focus()}>К составу работы · {picked.length}<Icon n="arrow" s={15}/></button>}
    {!outerSource&&!review&&<nav className="shared-source" aria-label="Источник заданий">{([['bank','Банк заданий','book'],['topic','Из карты заданий','map']] as const).map(([v,label,icon])=><button key={v} aria-pressed={source===v} onClick={()=>setSource(v)}><Icon n={icon} s={16}/>{label}</button>)}</nav>}
    <div className="shared-layout">
      {review?<section className="studio-block shared-library"><h3>Условия для учеников</h3><div className="studio-grid">{picked.slice(0,reviewLimit).map(p=><ProblemCard key={p.ref} p={p}/>)}</div>{picked.length>reviewLimit&&<button className="studio-button ghost studio-more" onClick={()=>setReviewLimit(x=>x+16)}>Показать ещё условия</button>}</section>:
        <Catalog data={data} source={sourceMode} initialNumber={initialNumber} initialProto={initialProto} selected={selected} add={refs=>update({refs:addRefs(draft.refs,refs)})} remove={remove}/>}
      <aside ref={basket} tabIndex={-1} className="studio-block shared-basket" aria-label="Состав подборки">
        <div className="studio-sectionhead"><h3>Состав работы</h3><span className="studio-counter" aria-live="polite">{countLabel(picked.length)}</span></div>
        {!picked.length?<p className="studio-sub">Добавьте задачи из банка или выберите целую тему на карте.</p>:
          <><ol className="shared-list">{picked.slice(0,listLimit).map(p=><li key={p.ref}><span><b>№ {p.n} · {p.topic}</b><small>{p.q || 'Условие на изображении'}</small></span>{!review&&<button className="studio-remove" aria-label={'Убрать '+p.ref} onClick={()=>remove(p.ref)}><Icon n="close" s={14}/></button>}</li>)}</ol>
          {picked.length>listLimit&&<button className="studio-link" onClick={()=>setListLimit(l=>l+12)}>Ещё в подборке: {picked.length-listLimit}</button>}</>}
        {!!missing&&<div role="alert" className="studio-error">Из банка удалено задач: {missing}. <button className="studio-link" onClick={()=>update({refs:picked.map(p=>p.ref)})}>Убрать недоступные</button></div>}
        <details className="shared-people"><summary>Получатели: {recipients.length}</summary><ul>{data.rows.map(r=><li key={r.student_id}>{r.name}</li>)}</ul></details>
        <p className="studio-sub">Профильный ЕГЭ{data.other_exam>0?` · Учеников с другим экзаменом не включаем: ${data.other_exam}.`:''}</p>
        <label className="studio-date">Срок сдачи<input type="date" disabled={busy||review} value={draft.due} min={today()} required onChange={e=>update({due:e.target.value})}/></label>
        {error&&<p role="alert" className="studio-error">{error}</p>}
        {review?<button className="studio-button primary" disabled={!valid||busy} onClick={send}><Icon n="send" s={16}/>{busy?'Выдаём…':'Выдать всей группе'}</button>:
          <button className="studio-button primary" disabled={!valid} onClick={()=>switchReview(true)}>Проверить выдачу <Icon n="arrow" s={16}/></button>}
      </aside>
    </div>
  </section>
}

function Catalog({data,source,initialNumber,initialProto,selected,add,remove}:{data:Preview;source:Source;initialNumber?:number;initialProto?:string;selected:Set<string>;add:(refs:string[])=>void;remove:(ref:string)=>void}){
  const [bankNumber,setBankNumber]=useState(0),[query,setQuery]=useState(''),[limit,setLimit]=useState(8)
  const [mapNumber,setMapNumber]=useState(initialNumber||0),[proto,setProto]=useState(initialProto||'')
  const maps=data.maps||[]
  const map=maps.find(m=>m.n===mapNumber)
  const topic=map?.protos.find(t=>t.id===proto)
  const fromMap=source==='topic'
  const filtered=useMemo(()=>{
    if(fromMap)return map&&topic?exercisesForTopic(data.bank,map.n,topic.id):[]
    const terms=norm(query).trim().split(/\s+/).filter(Boolean)
    return data.bank.filter(p=>(!bankNumber||p.n===bankNumber)&&terms.every(w=>norm([p.topic,p.q,p.ref,p.src].join(' ')).includes(w)))
  },[data.bank,bankNumber,fromMap,map,topic,query])
  const available=fromMap&&topic?filtered.filter(p=>!selected.has(p.ref)):[]
  const mapExercises=useMemo(()=>{
    if(!fromMap||!map||topic)return []
    const ids=new Set(map.protos.map(t=>t.id))
    return data.bank.filter(p=>p.n===map.n&&ids.has(p.proto))
  },[fromMap,map,topic,data.bank])
  const mapAvailable=mapExercises.filter(p=>!selected.has(p.ref))
  const selectMap=(m:CatalogMap)=>{setMapNumber(m.n);setProto('');setLimit(8)}
  const back=()=>{if(topic)setProto('');else setMapNumber(0);setLimit(8)}
  return <section className="studio-block shared-library">
    {!fromMap?<><h3>Банк заданий</h3><label className="studio-search"><Icon n="book" s={17}/><input aria-label="Поиск по банку" type="search" placeholder="Тема, условие или код" value={query} onChange={e=>{setQuery(e.target.value);setLimit(8)}}/></label>
      <div className="studio-numfilters" aria-label="Номер ЕГЭ">{[0,...maps.map(m=>m.n)].map(n=><button key={n} aria-label={n?'Номер '+n:'Все номера'} aria-pressed={bankNumber===n} onClick={()=>{setBankNumber(n);setLimit(8)}}>{n||'Все'}</button>)}</div></>:
      <><div className="shared-path"><span>Карта заданий</span>{map&&<><i>/</i><span>№ {map.n}</span></>}{topic&&<><i>/</i><span>{topic.name}</span></>}</div>
      {map&&<button className="studio-link" onClick={back}><Icon n="prev" s={14}/>{topic?'Все темы номера':'Все номера'}</button>}
      <h3>{!map?'Выберите номер ЕГЭ':!topic?map.name:topic.name}</h3>
      {!map?<div className="shared-map-grid">{maps.map(m=><button key={m.n} className="shared-map-choice" disabled={!m.protos.some(p=>p.count>0)} onClick={()=>selectMap(m)}><b>№ {m.n}</b><span>{m.name}</span></button>)}</div>:
        !topic?<><div className="shared-bulk"><small>В карте: {countLabel(mapExercises.length)}. Можно взять весь номер или открыть отдельную тему.</small>
          <button className="studio-button ghost small" disabled={!mapAvailable.length} onClick={()=>add(mapAvailable.map(p=>p.ref))}><Icon n={mapAvailable.length?'plus':'ok'} s={15}/>{mapAvailable.length?'Добавить весь номер':'Весь номер в подборке'}</button></div><div className="shared-topics">{map.protos.filter(t=>t.count>0).map(t=><button key={t.id} className="shared-topic-choice" onClick={()=>{setProto(t.id);setLimit(8)}}><span>{t.name}</span><small>{countLabel(t.count)}</small><Icon n="arrow" s={15}/></button>)}</div></>:
        <div className="shared-bulk"><small>Можно выбрать отдельные условия или всю тему.</small><button className="studio-button ghost small" disabled={!available.length} onClick={()=>add(available.map(p=>p.ref))}><Icon n={available.length?'plus':'ok'} s={15}/>{available.length?'Добавить все по теме':'Вся тема в подборке'}</button></div>}</>}
    {(!fromMap||topic)&&<><div className="studio-catalog-meta">Условий: {filtered.length}<span>На экране: {Math.min(limit,filtered.length)}</span></div>
      <div className="studio-grid">{filtered.slice(0,limit).map(p=><ProblemCard key={p.ref} p={p}><button className={'studio-button small'+(selected.has(p.ref)?' ghost':'')} aria-pressed={selected.has(p.ref)} onClick={()=>selected.has(p.ref)?remove(p.ref):add([p.ref])}><Icon n={selected.has(p.ref)?'ok':'plus'} s={15}/>{selected.has(p.ref)?'В подборке':'Добавить'}</button></ProblemCard>)}</div>
      {!filtered.length&&<p className="studio-sub">Подходящих условий нет. Выберите другой номер или измените поиск.</p>}
      {filtered.length>limit&&<button className="studio-button ghost studio-more" onClick={()=>setLimit(n=>n+12)}>Показать ещё</button>}</>}
  </section>
}
