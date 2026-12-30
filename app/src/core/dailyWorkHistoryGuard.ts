/** حماية أدلة الأجور المصروفة عند استبدال أو دمج الحالة، دون اختراع تاريخ قديم. */
type Row=Record<string,unknown>
const object=(v:unknown):v is Row=>!!v&&typeof v==='object'&&!Array.isArray(v)
function same(a:unknown,b:unknown):boolean{
 if(Object.is(a,b))return true
 if(Array.isArray(a)||Array.isArray(b))return Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((v,i)=>same(v,b[i]))
 if(!object(a)||!object(b))return false
 const keys=Object.keys(a).filter(key=>a[key]!==undefined).sort(),other=Object.keys(b).filter(key=>b[key]!==undefined).sort()
 return keys.length===other.length&&keys.every((key,i)=>key===other[i]&&same(a[key],b[key]))
}
function base(row:Row):Row{const copy={...row};delete copy.payments;delete copy.settled;delete copy.settlementId;return copy}
/** لا يحمي الدفعات المحذوفة قبل النسخة المحلية ولا يحل حارس القيود أو الصلاحيات. */
export function assertDailyWorkHistoryPreserved(current:Row,incoming:Row):void{
 const previous=current.dailyWorkRecords
 if(previous===undefined)return
 if(!Array.isArray(previous))throw new Error('سجلات الأجور المحلية غير صالحة')
 const protectedRows=previous.filter(row=>object(row)&&(row.settled===true||row.settlementId!=null||(Array.isArray(row.payments)&&row.payments.length>0))) as Row[]
 if(!protectedRows.length)return
 const next=incoming.dailyWorkRecords
 if(!Array.isArray(next))throw new Error('النسخة تسقط سجلات أجور مصروفة')
 const journal=incoming.journal
 for(const old of protectedRows){
  if(!Number.isSafeInteger(old.id)||(old.id as number)<=0||previous.filter(row=>object(row)&&row.id===old.id).length!==1)throw new Error('معرف سجل الأجر المحلي غير صالح أو مكرر')
  const matches=next.filter(row=>object(row)&&row.id===old.id) as Row[]
  if(matches.length!==1)throw new Error(`النسخة تسقط سجل الأجر #${old.id}`)
  const updated=matches[0]
  if(same(old,updated))continue
  if(old.settled===true||old.settlementId!=null||!same(base(old),base(updated)))throw new Error(`النسخة تغير أساس أجر مصروف #${old.id}`)
  const previousPayments=old.payments,payments=updated.payments
  if(!Array.isArray(previousPayments)||!Array.isArray(payments)||payments.length<=previousPayments.length||!previousPayments.every((value,i)=>same(value,payments[i])))throw new Error(`النسخة تسقط تخصيص أجر #${old.id}`)
  if(!Number.isSafeInteger(old.wageMinor)||(old.wageMinor as number)<=0||!Array.isArray(journal))throw new Error('أدلة أجر اليومية غير صالحة')
  let total=0
  const seen=new Set<number>()
  for(const payment of payments){
   if(!object(payment)||!Number.isSafeInteger(payment.entryId)||(payment.entryId as number)<=0||!Number.isSafeInteger(payment.amountMinor)||(payment.amountMinor as number)<=0||seen.has(payment.entryId as number))throw new Error('تخصيص أجر اليومية غير صالح')
   const entries=journal.filter(entry=>object(entry)&&entry.id===payment.entryId) as Row[]
   if(entries.length!==1||entries[0].sourceType!=='daily_wages'||entries[0].sourceId!==old.workerId||entries[0].reversedByEntryId!=null)throw new Error('قيد تخصيص أجر اليومية غير مثبت')
   seen.add(payment.entryId as number);total+=payment.amountMinor as number
  }
  const last=payments.at(-1) as Row
  if(!Number.isSafeInteger(total)||total>(old.wageMinor as number)||updated.settled!==(total===old.wageMinor)||(updated.settlementId??null)!==(total===old.wageMinor?last.entryId:null))throw new Error('رصيد أو تسوية أجر اليومية غير متسق')
 }
}
