/** حماية تاريخ خطابات الضمان دون منع تعديل البيانات الإدارية أو تسوية خطاب نشط. */
type Row=Record<string,unknown>
const object=(value:unknown):value is Row=>value!==null&&typeof value==='object'&&!Array.isArray(value)
const issueFields=['amountMinor','marginMinor','feesMinor','bank','issueDate','issueEntryId'] as const
const settledFields=['projectId','bondNumber','type','beneficiary','expiryDate'] as const
const sameField=(a:Row,b:Row,key:string)=>Object.hasOwn(a,key)===Object.hasOwn(b,key)&&Object.is(a[key],b[key])

/** لا يفترض أدلة مفقودة في سجل قديم لم يتغير؛ يفحص التسوية الجديدة عند ظهورها فقط. */
export function assertBondHistoryPreserved(current:Row,incoming:Row):void{
 const old=current.bonds,next=incoming.bonds
 if(old===undefined||JSON.stringify(old)===JSON.stringify(next))return
 if(!Array.isArray(old)||!Array.isArray(next))throw new Error('سجل خطابات الضمان غير صالح أو محذوف')
 const seen=new Set<number>()
 for(const bond of old){
  if(!object(bond)||typeof bond.id!=='number'||!Number.isSafeInteger(bond.id)||bond.id<=0||seen.has(bond.id))throw new Error('معرف خطاب الضمان المحلي غير صالح أو مكرر')
  seen.add(bond.id)
  const matches=next.filter(value=>object(value)&&value.id===bond.id)
  if(matches.length!==1||!object(matches[0]))throw new Error(`النسخة تسقط أو تكرر خطاب الضمان #${bond.id}`)
  const updated=matches[0]
  if(issueFields.some(key=>!sameField(bond,updated,key)))throw new Error(`النسخة تغيّر أساس إصدار خطاب الضمان #${bond.id}`)
  if(bond.status!=='active'){
   if(!sameField(bond,updated,'status')||!sameField(bond,updated,'settleEntryId')||settledFields.some(key=>!sameField(bond,updated,key)))throw new Error(`النسخة تغيّر خطاب ضمان مسوّى #${bond.id}`)
   continue
  }
  if(updated.status==='active'){
   if(!sameField(bond,updated,'settleEntryId'))throw new Error(`النسخة تغيّر تسوية خطاب نشط #${bond.id}`)
   continue
  }
  if(updated.status!=='released'&&updated.status!=='forfeited')throw new Error(`حالة تسوية خطاب الضمان #${bond.id} غير صالحة`)
  if(bond.marginMinor===0){if(updated.settleEntryId!==null)throw new Error('خطاب بلا هامش لا ينتج قيد تسوية');continue}
  if(typeof bond.marginMinor!=='number'||!Number.isSafeInteger(bond.marginMinor)||bond.marginMinor<=0||typeof updated.settleEntryId!=='number'||!Number.isSafeInteger(updated.settleEntryId)||updated.settleEntryId<=0||!Array.isArray(incoming.journal))throw new Error('دليل تسوية خطاب الضمان غير صالح')
  const entries=incoming.journal.filter(value=>object(value)&&value.id===updated.settleEntryId)
  if(entries.length!==1||!object(entries[0])||entries[0].sourceType!=='bond_settle'||entries[0].sourceId!==bond.id||entries[0].reversedByEntryId!=null)throw new Error('قيد تسوية خطاب الضمان غير مطابق')
  const lines=entries[0].lines
  if(!Array.isArray(lines)||lines.length!==2||!lines.every(object))throw new Error('سطور تسوية خطاب الضمان غير صالحة')
  const debitAccount=updated.status==='released'?bond.bank:'5108'
  const debit=lines.filter(line=>line.accountCode===debitAccount&&line.debit===bond.marginMinor&&line.credit===0)
  const credit=lines.filter(line=>line.accountCode==='1109'&&line.debit===0&&line.credit===bond.marginMinor)
  if(debit.length!==1||credit.length!==1)throw new Error('مبلغ أو حساب تسوية خطاب الضمان غير مطابق')
 }
}
