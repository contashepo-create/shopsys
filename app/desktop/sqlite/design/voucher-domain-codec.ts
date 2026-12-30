import { assertDomainReadContext } from './domain-read-context.ts'
/** تمثيل السند وتوزيعاته دون استنتاج معلومات مالية مفقودة. */
import type Database from 'better-sqlite3'
import { isDeepStrictEqual } from 'node:util'
type Row=Record<string,unknown>
type Field={key:string;column:string;kind:'int'|'real'|'text'|'bool';optional?:boolean;nullable?:boolean}
const voucher:Field[]=[
 {key:'id',column:'id',kind:'int'},{key:'voucherNumber',column:'voucher_number_utf16',kind:'text'},
 {key:'createdAt',column:'created_at_utf16',kind:'text',optional:true},{key:'receiptCollectorEmployeeId',column:'receipt_collector_employee_id',kind:'int',optional:true,nullable:true},
 {key:'kind',column:'kind_utf16',kind:'text'},{key:'date',column:'voucher_date_utf16',kind:'text'},
 {key:'treasury',column:'treasury_utf16',kind:'text'},{key:'counterAccountCode',column:'counter_account_utf16',kind:'text'},
 {key:'amountMinor',column:'amount_minor',kind:'int'},{key:'description',column:'description_utf16',kind:'text'},
 {key:'journalEntryId',column:'journal_entry_id',kind:'int'},{key:'partyKind',column:'party_kind_utf16',kind:'text',optional:true,nullable:true},
 {key:'partyId',column:'party_id',kind:'int',optional:true,nullable:true},{key:'costCenterId',column:'cost_center_id',kind:'int',optional:true,nullable:true},
 {key:'vehicleId',column:'vehicle_id',kind:'int',optional:true,nullable:true},{key:'projectId',column:'project_id',kind:'int',optional:true,nullable:true},
 {key:'unallocatedMinor',column:'unallocated_minor',kind:'int',optional:true},{key:'purchaseExpensePayableId',column:'purchase_expense_payable_id',kind:'int',optional:true,nullable:true},
 {key:'fxOutBookValueMinor',column:'fx_out_book_value_minor',kind:'int',optional:true},{key:'reversalEntryId',column:'reversal_entry_id',kind:'int',optional:true,nullable:true},
]
const allocation:Field[]=[{key:'docKey',column:'doc_key_utf16',kind:'text'},{key:'docLabel',column:'doc_label_utf16',kind:'text'},{key:'appliedMinor',column:'applied_minor',kind:'int'}]
const transfer:Field[]=[{key:'sourceBranchId',column:'source_branch_id',kind:'int'},{key:'destinationBranchId',column:'destination_branch_id',kind:'int'},{key:'destinationJournalEntryId',column:'destination_journal_entry_id',kind:'int'},{key:'reversalEntryId',column:'reversal_entry_id',kind:'int',optional:true,nullable:true},{key:'destinationReversalEntryId',column:'destination_reversal_entry_id',kind:'int',optional:true,nullable:true}]
const fx:Field[]=[{key:'currencyCode',column:'currency_code_utf16',kind:'text'},{key:'amountMinor',column:'amount_minor',kind:'int'},{key:'ratePpm',column:'rate_ppm',kind:'int'},{key:'decimals',column:'decimals',kind:'int'}]
const object=(v:unknown):v is Row=>v!==null&&typeof v==='object'&&!Array.isArray(v)
function isolated(db:Database.Database):void{if(db.name!==':memory:'||db.readonly||db.pragma('foreign_keys',{simple:true})!==1)throw new Error('يتطلب تصميم السند قاعدة ذاكرة ومفاتيح خارجية')}
function encode(row:Row,f:Field):number|Buffer|null{
 if(!Object.hasOwn(row,f.key)){if(f.optional)return null;throw new Error(`حقل السند مفقود: ${f.key}`)}
 const value=row[f.key]
 if(value===null&&f.nullable)return null
 if(f.kind==='int'&&typeof value==='number'&&Number.isSafeInteger(value))return value
 if(f.kind==='real'&&typeof value==='number'&&Number.isFinite(value))return value
 if(f.kind==='text'&&typeof value==='string')return Buffer.from(value,'utf16le')
 if(f.kind==='bool'&&typeof value==='boolean')return value?1:0
 throw new Error(`حقل السند غير صالح: ${f.key}`)
}
function insert(db:Database.Database,table:string,row:Row,spec:Field[],fixed:Row,special:string[]=[]):void{
 const known=new Set([...spec.map(f=>f.key),...special]),extra=Object.fromEntries(Object.entries(row).filter(([key])=>!known.has(key)))
 const columns=[...Object.keys(fixed),...spec.map(f=>f.column),'keys_json','extension_json']
 db.prepare(`INSERT INTO ${table} (${columns.join(',')}) VALUES (${columns.map(()=>'?').join(',')})`).run(...Object.values(fixed),...spec.map(f=>encode(row,f)),JSON.stringify(Object.keys(row)),JSON.stringify(extra))
}
function decode(row:Row,spec:Field[],special:Row={}):Row{
 const keys:unknown=JSON.parse(String(row.keys_json)),extra:unknown=JSON.parse(String(row.extension_json))
 if(!Array.isArray(keys)||!keys.every(k=>typeof k==='string')||new Set(keys).size!==keys.length||!object(extra))throw new Error('دليل حقول السند غير صالح')
 const known=new Set([...spec.map(f=>f.key),...Object.keys(special)])
 if(Object.keys(extra).some(k=>known.has(k)))throw new Error('تعارض امتداد السند')
 const values:Row={...extra,...special}
 for(const f of spec){const value=row[f.column]
  if(keys.includes(f.key)){
   if(f.kind==='text'&&value!==null){if(!Buffer.isBuffer(value)||value.length%2!==0)throw new Error('نص السند غير صالح');values[f.key]=value.toString('utf16le')}
   else values[f.key]=f.kind==='bool'&&value!==null?value===1:value
  }else if(value!==null)throw new Error(`حقل سند غير معلن: ${f.key}`)
  encode(values,f)
 }
 if(Object.keys(values).length!==keys.length||keys.some(k=>!Object.hasOwn(values,k)))throw new Error('دليل ترتيب السند غير مكتمل')
 const result:Row={};for(const key of keys)Object.defineProperty(result,key,{value:values[key],writable:true,enumerable:true,configurable:true});return result
}
export function importVoucherDraft(db:Database.Database,input:unknown):void{
 isolated(db);if(!Array.isArray(input)||!input.every(object))throw new Error('مجموعة السندات غير صالحة')
 db.transaction(()=>{
  for(const table of ['domain_vouchers','domain_voucher_allocations','domain_voucher_transfers','domain_voucher_fx','domain_voucher_manifest'])if((db.prepare(`SELECT COUNT(*) n FROM ${table}`).get() as {n:number}).n!==0)throw new Error('هدف السندات ليس فارغاً')
  for(const [position,row] of input.entries()){
   const hasAlloc=Object.hasOwn(row,'allocations'),hasTransfer=Object.hasOwn(row,'branchTransfer'),hasFx=Object.hasOwn(row,'fx')
   if(hasAlloc&&(!Array.isArray(row.allocations)||!row.allocations.every(object)))throw new Error('توزيعات السند غير صالحة')
   if(hasTransfer&&!object(row.branchTransfer))throw new Error('تحويل فروع السند غير صالح')
   if(hasFx&&row.fx!==null&&!object(row.fx))throw new Error('عملة السند غير صالحة')
   const allocations=hasAlloc?row.allocations as Row[]:null
   insert(db,'domain_vouchers',row,voucher,{position,allocation_count:allocations?.length??null,transfer_present:hasTransfer?1:0,fx_state:!hasFx?0:row.fx===null?1:2},['allocations','branchTransfer','fx'])
   for(const [i,item] of (allocations??[]).entries())insert(db,'domain_voucher_allocations',item,allocation,{voucher_id:row.id,position:i})
   if(hasTransfer)insert(db,'domain_voucher_transfers',row.branchTransfer as Row,transfer,{voucher_id:row.id})
   if(hasFx&&row.fx!==null)insert(db,'domain_voucher_fx',row.fx as Row,fx,{voucher_id:row.id})
  }
  db.prepare('INSERT INTO domain_voucher_manifest(id,row_count) VALUES(1,?)').run(input.length)
  if(!isDeepStrictEqual(exportVoucherDraft(db),input))throw new Error('السندات لا تطابق المصدر')
 })()
}
export function exportVoucherDraft(db:Database.Database):Row[]{
 assertDomainReadContext(db)
 const manifest=db.prepare('SELECT row_count FROM domain_voucher_manifest WHERE id=1').get() as {row_count:number}|undefined
 const records=db.prepare('SELECT * FROM domain_vouchers ORDER BY position').all() as Row[]
 if(!manifest||manifest.row_count!==records.length)throw new Error('عدد السندات لا يطابق الدليل')
 return records.map((row,index)=>{
  if(row.position!==index)throw new Error('ترتيب السندات غير متصل')
  const allocations=db.prepare('SELECT * FROM domain_voucher_allocations WHERE voucher_id=? ORDER BY position').all(row.id) as Row[]
  const branch=db.prepare('SELECT * FROM domain_voucher_transfers WHERE voucher_id=?').get(row.id) as Row|undefined
  const foreign=db.prepare('SELECT * FROM domain_voucher_fx WHERE voucher_id=?').get(row.id) as Row|undefined
  if((row.transfer_present===1)!==!!branch||(row.fx_state===2)!==!!foreign||(row.fx_state!==0&&row.fx_state!==1&&row.fx_state!==2))throw new Error('دليل السند المرتبط غير مطابق')
  if(row.allocation_count===null&&allocations.length||row.allocation_count!==null&&row.allocation_count!==allocations.length)throw new Error('عدد توزيعات السند غير مطابق')
  const special:Row={}
  if(row.allocation_count!==null)special.allocations=allocations.map((item,i)=>{if(item.position!==i)throw new Error('ترتيب توزيعات السند غير متصل');return decode(item,allocation)})
  if(branch)special.branchTransfer=decode(branch,transfer)
  if(row.fx_state===1)special.fx=null
  else if(foreign)special.fx=decode(foreign,fx)
  return decode(row,voucher,special)
 })
}
