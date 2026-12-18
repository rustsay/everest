import { useEffect, useState } from 'react'
import { teacherOverview } from '../api/client'
import { previewWork, type Preview } from '../api/personalWork'
import { useApp } from '../app/store'
import { Icon } from '../design/ui'
import type { TeacherOverview } from '../types'
import { TopicWork } from './Teacher'
import SharedWork from './SharedWork'
import GroupVariants from './GroupVariants'
import { localDate, uuid } from './workForm'
import './personal-studio.css'
import './personal-collection.css'

type WorkMode = 'bank' | 'variant' | 'topic'

export default function ClassWork({classId,initialTab}:{classId:number;initialTab:WorkMode}){
  const app=useApp()
  const [overview,setOverview]=useState<TeacherOverview>(),[err,setErr]=useState(''),[load,setLoad]=useState(0)
  useEffect(()=>{let live=true; setErr('');teacherOverview().then(x=>{if(live)setOverview(x)}).catch(()=>{if(live)setErr('Не удалось загрузить группы')});return()=>{live=false}},[load])
  const group=overview?.classes.find(c=>c.id===classId)
  return <div className="studio"><nav className="studio-crumb" aria-label="Хлебные крошки"><button onClick={()=>app.go('teacher')}><Icon n="prev" s={15}/>Мои {app.me.role==='tutor'?'ученики':'классы'}</button>{group&&<><i>/</i><span>{group.name}</span></>}</nav>
    <header className="studio-pagehead"><h1>Выдать работу</h1>{group&&<span className="pill p-em">Для группы</span>}</header>
    {!overview?<p role="status">{err||'Загружаем группы…'} {err&&<button className="studio-link" onClick={()=>setLoad(x=>x+1)}>Повторить</button>}</p>:
      !group?<section className="studio-block"><h2>Кому выдать работу?</h2><div className="studio-group-cards">{overview.classes.map(c=><button key={c.id} className="studio-button ghost" onClick={()=>app.go({v:'class-work',id:String(c.id)})}><Icon n="class" s={17}/>{c.name}</button>)}</div>{!overview.classes.length&&<p>Сначала создайте группу в кабинете.</p>}</section>:
      <GroupWork key={group.id+':'+initialTab} group={group} overview={overview} initialTab={initialTab}/>}
  </div>
}
function GroupWork({group,overview,initialTab}:{group:TeacherOverview['classes'][number];overview:TeacherOverview;initialTab:WorkMode}){
  const app=useApp(),[mode,setMode]=useState<WorkMode>(initialTab),[data,setData]=useState<Preview>(),[err,setErr]=useState(''),[busy,setBusy]=useState(false),[sent,setSent]=useState<number>(),[load,setLoad]=useState(0)
  useEffect(()=>{let live=true; setErr('');previewWork(group.id).then(x=>{if(live)setData(x)}).catch(()=>{if(live)setErr('Не удалось открыть список получателей и банк')});return()=>{live=false}},[group.id,load])
  return <>{overview.classes.length>1&&<div><button disabled={busy} className="studio-link" onClick={()=>app.go('class-work')}>Сменить группу</button></div>}
    <nav className="studio-tabs" aria-label="Что выдать">{([['bank','Задание из банка','book'],['variant','Вариант','pen'],['topic','По теме','map']] as const).map(([m,title,icon])=><button key={m} disabled={busy} aria-current={m===mode?'page':undefined} onClick={()=>setMode(m)}><Icon n={icon} s={16}/>{title}</button>)}</nav>
    {mode==='variant'?<GroupVariants classId={group.id}/>:mode==='topic'?<section className="studio-block"><h2>Работа по теме</h2><TopicWork classId={group.id} o={overview} onDone={()=>app.go('teacher')}/></section>:
      sent!==undefined?<section className="studio-block" role="status"><h2>Задание выдано</h2><p>Получили задачу: {sent}.</p><div className="studio-actions"><button className="studio-button ghost" onClick={()=>setSent(undefined)}>Выбрать ещё задание</button><button className="studio-link" onClick={()=>app.go('teacher')}>В кабинет</button></div></section>:
      !data?<section className="studio-block" role="status">{err||'Открываем банк…'} {err&&<button className="studio-link" onClick={()=>setLoad(x=>x+1)}>Повторить</button>}</section>:
        !data.rows.length?<section className="studio-block"><h2>В группе нет учеников профильного ЕГЭ</h2><p>Для работы по другой программе используйте «По теме».</p></section>:
        <SharedWork classId={group.id} data={data} onBusy={setBusy} onIssued={setSent} today={()=>localDate(0)} defaultDue={()=>localDate(7)} uuid={uuid}/>}
  </>
}
