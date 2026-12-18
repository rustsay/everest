import { useRef, useState } from 'react'
import { issueWork, type Preview, type Problem } from '../api/personalWork'
import { Icon } from '../design/ui'
import PersonalBank, { ProblemCard } from './PersonalBank'
import { everyone } from './personalSelection'

type Props={classId:number;data:Preview;onIssued:(n:number)=>void;onBusy:(busy:boolean)=>void;uuid:()=>string;today:()=>string;defaultDue:()=>string}
export default function SharedWork({classId,data,onIssued,onBusy,uuid,today,defaultDue}:Props){
  const [picked,setPicked]=useState<Problem>(), [stage,setStage]=useState<'choose'|'bank'|'confirm'>('choose')
  const [due,setDue]=useState(defaultDue),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const guard=useRef(false),req=useRef({sig:'',key:''})
  const rows=everyone(data.rows,picked?.ref||'')
  async function send(){
    if(!picked||stage!=='confirm'||guard.current||!rows.length||!due||due<today())return
    const sig=JSON.stringify([classId,due,rows])
    if(req.current.sig!==sig)req.current={sig,key:uuid()}
    guard.current=true;setBusy(true);onBusy(true);setError('')
    try{const r=await issueWork(classId,req.current.key,due,rows,true);onIssued(r.students)}
    catch(e){setError(e instanceof Error?e.message:'Не удалось выдать задание')}
    finally{guard.current=false;setBusy(false);onBusy(false)}
  }
  if(stage==='bank')return <PersonalBank shared bank={data.bank} name={data.class_name||'Группа'} slot={0} start={picked?.n||0} chosen={picked?[picked.ref]:[]} onSelect={p=>{setPicked(p);setStage('choose')}} onClose={()=>setStage('choose')}/>
  return <section className="studio-block studio-shared">
    {stage==='confirm'&&<button className="studio-link" disabled={busy} onClick={()=>setStage('choose')}><Icon n="prev" s={16}/>Изменить задание</button>}
    <h2>{stage==='confirm'?'Проверка общей выдачи':'Одно задание для всей группы'}</h2>
    <p className="studio-sub">{stage==='confirm'?'Проверьте условие, получателей и срок.':'Выберите одно условие из банка. Каждый получит свою копию и сдаст решение отдельно.'}</p>
    <div className="studio-shared-recipients"><b>Получатели: {data.rows.length}</b><span>Профильный ЕГЭ{data.other_exam>0?` · Не включены ученики с другим экзаменом: ${data.other_exam}`:''}</span>
      <details><summary>Посмотреть список</summary><ul>{data.rows.map(r=><li key={r.student_id}>{r.name}</li>)}</ul></details></div>
    {picked?<ProblemCard p={picked} open={stage==='confirm'}>{stage==='choose'&&<button className="studio-button ghost small" onClick={()=>setStage('bank')}>Заменить задание</button>}</ProblemCard>:<button className="studio-button ghost" onClick={()=>setStage('bank')}><Icon n="book" s={16}/>Выбрать задание</button>}
    <label className="studio-date">Срок сдачи<input type="date" disabled={busy||stage==='confirm'} value={due} min={today()} required onChange={e=>setDue(e.target.value)}/></label>
    {error&&<p className="studio-error" role="alert">{error}</p>}
    {stage==='choose'?<button className="studio-button primary" disabled={!picked||!rows.length||!due||due<today()} onClick={()=>setStage('confirm')}>Проверить выдачу <Icon n="arrow" s={16}/></button>:<button className="studio-button primary" disabled={busy} onClick={send}><Icon n="send" s={16}/>{busy?'Выдаём…':'Выдать всей группе'}</button>}
  </section>
}
