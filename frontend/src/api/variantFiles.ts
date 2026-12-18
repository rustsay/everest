import { authHeader } from './client'
export async function uploadWorksheet(title: string, file: File): Promise<{id:number}> {
  const b = new FormData(); b.append('title', title); b.append('file', file)
  const r = await fetch('/api/variants/upload', {method:'POST', headers:authHeader(), body:b})
  if (!r.ok) throw new Error((await r.json().catch(()=>({}))).detail || 'Не удалось сохранить файл')
  return r.json()
}
export async function downloadWorksheet(id:number,name:string){
  const r=await fetch('/api/variants/'+id+'/file',{headers:authHeader()})
  if(!r.ok)throw new Error('Файл недоступен')
  const url=URL.createObjectURL(await r.blob()), a=document.createElement('a')
  a.href=url; a.download=name; document.body.appendChild(a); a.click(); a.remove()
  setTimeout(()=>URL.revokeObjectURL(url),60000)
}
