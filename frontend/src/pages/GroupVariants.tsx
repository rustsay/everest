import { useEffect, useState } from 'react'
import { listVariants } from '../api/client'
import { useApp } from '../app/store'
import { Icon } from '../design/ui'
import type { VariantSummary } from '../types'

/** One shared library of teacher variants; bridge from the group workspace. */
export default function GroupVariants({classId}:{classId:number}) {
  const app=useApp()
  const [all,setAll]=useState<VariantSummary[]>([]),[error,setError]=useState('')
  useEffect(()=>{let live=true;listVariants().then(r=>{if(live)setAll(r.variants)}).catch(()=>{if(live)setError('Не удалось загрузить список вариантов.')});return()=>{live=false}},[])
  const drafts=all.filter(v=>!v.class_id), assigned=all.filter(v=>v.class_id===classId)
  return <section className="card">
    <div className="card-h"><h2>Вариант для группы</h2></div>
    <p className="muted">Соберите вариант из банка ФИПИ или загрузите свой файл. Перед выдачей его можно посмотреть.</p>
    <div className="studio-actions" style={{margin:'16px 0'}}>
      <button className="btn btn-em" onClick={()=>app.go({v:'variants',id:classId+'~fipi'})}><Icon n="book" s={16}/>Из заданий ФИПИ</button>
      <button className="btn btn-line" onClick={()=>app.go({v:'variants',id:classId+'~file'})}><Icon n="plus" s={16}/>Загрузить свой вариант</button>
    </div>
    {error&&<p role="alert">{error}</p>}
    {([[drafts,'Готовые черновики'],[assigned,'Выдано этой группе']] as const).map(([list,label])=>!!list.length&&<div key={label} style={{marginTop:16}}>
      <h3>{label}</h3>
      {list.map(v=><button className="item" key={v.id} onClick={()=>app.go({v:'variant',id:v.id+'~'+classId})}>
        <Icon n="pen" s={16}/><span className="t-strong" style={{flex:1,textAlign:'left'}}>{v.title}<small className="t-sub">{v.kind==='file'?'Свой файл':v.count+' заданий'}</small></span><span>{v.class_id?'Открыть':'Посмотреть и выдать'}</span>
      </button>)}
    </div>)}
  </section>
}

export function MyVariantLinks(){
  const app=useApp()
  const [rows,setRows]=useState<VariantSummary[]>([])
  useEffect(()=>{let live=true;listVariants().then(r=>{if(live)setRows(r.variants.filter(v=>!v.attempt))}).catch(()=>{});return()=>{live=false}},[])
  return rows.length?<section className="card"><div className="card-h"><h2>Варианты от учителя</h2></div>{rows.map(v=><button key={v.id} className="item" onClick={()=>app.go({v:'variant',id:String(v.id)})}><Icon n="pen" s={17}/><span className="t-strong">{v.title}</span><small>{v.kind==='file'?'Файл':v.count+' заданий'}{v.due?' · до '+v.due.split('-').reverse().join('.'):''}</small></button>)}</section>:null
}
