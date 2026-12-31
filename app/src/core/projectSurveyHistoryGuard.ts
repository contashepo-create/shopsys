/** حماية مراجعات الحصر المحلية عند استبدال اللقطة، مع السماح بالحذف الموثق. */
type Row=Record<string,unknown>
const object=(v:unknown):v is Row=>v!==null&&typeof v==='object'&&!Array.isArray(v)
function same(a:unknown,b:unknown):boolean{
 if(Object.is(a,b))return true
 if(Array.isArray(a)||Array.isArray(b))return Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((v,i)=>same(v,b[i]))
 if(!object(a)||!object(b))return false
 const keys=Object.keys(a).filter(key=>a[key]!==undefined).sort(),other=Object.keys(b).filter(key=>b[key]!==undefined).sort()
 return keys.length===other.length&&keys.every((key,i)=>key===other[i]&&same(a[key],b[key]))
}
function base(row:Row):Row{const value={...row};delete value.lines;delete value.isFinal;delete value.revisions;return value}
/** لا يثبت اكتمال تاريخ لم يصل إلى هذا الجهاز أو صحة القيود المالية المرتبطة. */
export function assertProjectSurveyHistoryPreserved(current:Row,incoming:Row):void{
 const old=current.projectSurveys
 if(old===undefined)return
 if(!Array.isArray(old))throw new Error('سجل الحصر المحلي غير صالح')
 if(!old.length)return
 if(!Array.isArray(incoming.projectSurveys))throw new Error('النسخة تسقط سجلات الحصر المحلية')
 const next=incoming.projectSurveys
 const deletions=incoming.surveyDeletionRecords===undefined?[]:incoming.surveyDeletionRecords
 if(!Array.isArray(deletions))throw new Error('سجل حذف الحصر غير صالح')
 for(const previous of old){
  if(!object(previous)||!Number.isSafeInteger(previous.id)||(previous.id as number)<=0||old.filter(row=>object(row)&&row.id===previous.id).length!==1)throw new Error('معرف الحصر المحلي غير صالح أو مكرر')
  const matches=next.filter(row=>object(row)&&row.id===previous.id) as Row[]
  if(matches.length>1)throw new Error('معرف الحصر الوارد مكرر')
  if(!matches.length){
   const records=deletions.filter(row=>object(row)&&row.id===previous.id) as Row[]
   if(records.length!==1||records[0].projectId!==previous.projectId||typeof records[0].reason!=='string'||!records[0].reason.trim()||typeof records[0].at!=='string'||!records[0].at||typeof records[0].by!=='string'||!records[0].by)throw new Error(`النسخة تسقط الحصر #${previous.id} بلا سجل حذف موثق`)
   continue
  }
  const updated=matches[0]
  if(same(previous,updated))continue
  if(!same(base(previous),base(updated)))throw new Error(`النسخة تغير هوية الحصر #${previous.id}`)
  const before=previous.revisions,after=updated.revisions
  if(!Array.isArray(before)||!Array.isArray(after)||after.length<=before.length||!before.every((value,i)=>same(value,after[i])))throw new Error(`النسخة تسقط أو تغيّر مراجعة الحصر #${previous.id}`)
  const added=after.slice(before.length)
  if(added.some((value,index)=>!object(value)||value.revision!==before.length+index+1||!Array.isArray(value.lines)||typeof value.isFinal!=='boolean'))throw new Error('مراجعة الحصر المضافة غير صالحة')
  const latest=added.at(-1) as Row
  if(!same(updated.lines,latest.lines)||updated.isFinal!==latest.isFinal)throw new Error('الحصر الحالي لا يطابق آخر مراجعة')
 }
}
