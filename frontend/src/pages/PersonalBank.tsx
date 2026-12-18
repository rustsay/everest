import { useMemo, useState } from 'react'
import { Icon } from '../design/ui'
import ProblemText from '../components/ProblemText'
import type { Problem } from '../api/personalWork'
import { numbers } from './personalSelection'

export function ProblemCard({p, children, open=false}:{p:Problem; children?:React.ReactNode; open?:boolean}) {
  return <article className="studio-problem">
    <div className="studio-problem-meta"><b>№ {p.n}</b><span>{p.n <= 12 ? 'Часть I' : 'Часть II'}</span><code>{p.ref}</code></div>
    <h4>{p.topic || 'Задача из банка'}</h4>
    <details className="studio-condition" open={open || undefined}>
      <summary><span className="studio-excerpt">{p.q || 'Условие на изображении'}</span><span className="studio-read"><Icon n={p.img ? 'img' : 'eye'} s={15}/><span>Условие целиком</span></span></summary>
      <div className="studio-full"><ProblemText typeset q={p.q} img={p.img}/></div>
    </details>
    <div className="studio-problem-foot"><small>{p.src}</small>{children}</div>
  </article>
}

type Props={bank:Problem[];name:string;shared?:boolean;slot:number;start:number;chosen:string[];onSelect:(p:Problem)=>void;onClose:()=>void}
export default function PersonalBank({bank,name,shared=false,slot,start,chosen,onSelect,onClose}:Props) {
  const [n,setN]=useState(start), [query,setQuery]=useState(''), [limit,setLimit]=useState(8)
  const filtered=useMemo(()=>{
    const clean=(v:string)=>v.toLocaleLowerCase('ru').replace(/ё/g,'е')
    const words=clean(query.trim()).split(/\s+/).filter(Boolean)
    return bank.filter(p=>(!n || n===p.n) && words.every(w=>clean([p.topic,p.q,p.ref,p.src].join(' ')).includes(w)))
  },[bank,n,query])
  return <section className="studio-block studio-catalog">
    <button className="studio-link" onClick={onClose}><Icon n="prev" s={16}/>{shared?'К общей задаче':'К подборке ученика'}</button>
    <div className="studio-kicker">Библиотека условий</div>
    <h2>Банк заданий</h2>
    <p className="studio-sub">{name} · {shared?'Выбор задания для всей группы':'Задание '+(slot+1)}</p>
    <label className="studio-search"><svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg><input aria-label="Поиск по банку" type="search" value={query} placeholder="Тема, фрагмент условия или код" onChange={e=>{setQuery(e.target.value); setLimit(8)}}/></label>
    <div className="studio-numfilters" aria-label="Фильтр по номеру ЕГЭ">{[0,...numbers].map(k=><button key={k} aria-label={k?'Номер '+k:'Все номера'} aria-pressed={n===k} onClick={()=>{setN(k);setLimit(8)}}>{k||'Все'}</button>)}</div>
    <div className="studio-catalog-meta" role="status">Найдено: {filtered.length} <span>Показано: {Math.min(limit,filtered.length)}</span></div>
    <div className="studio-grid">{filtered.slice(0,limit).map(p=>{
      const current=p.ref===chosen[slot], occupied=chosen.some((ref,i)=>i!==slot && ref===p.ref)
      return <ProblemCard key={p.ref} p={p}><button className="studio-button small" disabled={occupied} onClick={()=>onSelect(p)}><Icon n={current?'ok':'plus'} s={15}/>{occupied?'Уже в подборке':current?'Оставить':'Выбрать'}</button></ProblemCard>
    })}</div>
    {!filtered.length && <div className="studio-empty"><Icon n="book" s={26}/><b>Ничего не найдено</b><span>Попробуйте другой номер или уберите часть запроса.</span><button className="studio-link" onClick={()=>{setQuery('');setN(0);setLimit(8)}}>Сбросить фильтры</button></div>}
    {limit<filtered.length && <button className="studio-button ghost studio-more" onClick={()=>setLimit(k=>k+8)}>Показать ещё {Math.min(8,filtered.length-limit)}</button>}
  </section>
}
