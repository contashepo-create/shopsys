import { assertDomainReadContext } from './domain-read-context.ts'
/** تصميم مستقل لعمال اليومية؛ لا يُسجَّل كترحيل أو يُوصل بمخزن التطبيق. */
import type Database from 'better-sqlite3'
import { isDeepStrictEqual } from 'node:util'

type Row=Record<string,unknown>
type Field={key:string;column:string;kind:'int'|'real'|'text'|'bool';optional?:boolean;nullable?:boolean}
const worker:Field[]=[{key:'id',column:'id',kind:'int'},{key:'nameAr',column:'name_ar',kind:'text'},{key:'phone',column:'phone',kind:'text'},{key:'dailyWageMinor',column:'daily_wage_minor',kind:'int'},{key:'active',column:'active',kind:'bool'}]
const record:Field[]=[{key:'id',column:'id',kind:'int'},{key:'workerId',column:'worker_id',kind:'int'},{key:'projectId',column:'project_id',kind:'int',nullable:true},{key:'date',column:'work_date',kind:'text'},{key:'days',column:'days',kind:'real'},{key:'wageMinor',column:'wage_minor',kind:'int'},{key:'notes',column:'notes',kind:'text',optional:true},{key:'settled',column:'settled',kind:'bool'},{key:'settlementId',column:'settlement_id',kind:'int',nullable:true}]
const payment:Field[]=[{key:'entryId',column:'entry_id',kind:'int'},{key:'amountMinor',column:'amount_minor',kind:'int'}]
const object=(value:unknown):value is Row=>value!==null&&typeof value==='object'&&!Array.isArray(value)
function isolated(db:Database.Database):void{if(db.name!==':memory:'||db.readonly||db.pragma('foreign_keys',{simple:true})!==1)throw new Error('يتطلب تصميم اليومية قاعدة ذاكرة ومفاتيح خارجية')}
function encode(row:Row,field:Field):Buffer|number|null{
 if(!Object.hasOwn(row,field.key)){if(field.optional)return null;throw new Error(`حقل اليومية مفقود: ${field.key}`)}
 const value=row[field.key]
 if(value===null&&field.nullable)return null
 if(field.kind==='int'&&typeof value==='number'&&Number.isSafeInteger(value))return value
 if(field.kind==='real'&&typeof value==='number'&&Number.isFinite(value))return value
 if(field.kind==='text'&&typeof value==='string')return Buffer.from(value,'utf16le')
 if(field.kind==='bool'&&typeof value==='boolean')return value?1:0
 throw new Error(`حقل اليومية غير صالح: ${field.key}`)
}
function add(db:Database.Database,table:string,row:Row,fields:Field[],fixed:Row,special:string[]=[]):void{
 const keys=Object.keys(row),known=new Set([...fields.map(f=>f.key),...special])
 const extra=Object.fromEntries(Object.entries(row).filter(([key])=>!known.has(key)))
 const columns=[...Object.keys(fixed),...fields.map(f=>f.column),'keys_json','extension_json']
 db.prepare(`INSERT INTO ${table} (${columns.join(',')}) VALUES (${columns.map(()=>'?').join(',')})`).run(...Object.values(fixed),...fields.map(f=>encode(row,f)),JSON.stringify(keys),JSON.stringify(extra))
}
function decode(row:Row,fields:Field[],special:Row={}):Row{
 const keys:unknown=JSON.parse(String(row.keys_json)),extra:unknown=JSON.parse(String(row.extension_json))
 if(!Array.isArray(keys)||!keys.every(key=>typeof key==='string')||new Set(keys).size!==keys.length||!object(extra))throw new Error('دليل حقول اليومية غير صالح')
 const known=new Set([...fields.map(f=>f.key),...Object.keys(special)])
 if(Object.keys(extra).some(key=>known.has(key)))throw new Error('تعارض امتداد سجل اليومية')
 const values:Row={...extra,...special}
 for(const field of fields){
  const value=row[field.column]
  if(keys.includes(field.key)){
   if(field.kind==='text'&&value!==null){if(!Buffer.isBuffer(value)||value.length%2!==0)throw new Error('نص اليومية غير صالح');values[field.key]=value.toString('utf16le')}
   else values[field.key]=field.kind==='bool'&&value!==null?value===1:value
  }else if(value!==null)throw new Error(`حقل يومية غير معلن: ${field.key}`)
  encode(values,field)
 }
 if(Object.keys(values).length!==keys.length||keys.some(key=>!Object.hasOwn(values,key)))throw new Error('ترتيب حقول اليومية غير مكتمل')
 const result:Row={};for(const key of keys)Object.defineProperty(result,key,{value:values[key],writable:true,enumerable:true,configurable:true})
 return result
}
export function importDailyWorkDraft(db:Database.Database,input:unknown):void{
 isolated(db);if(!object(input))throw new Error('مجموعات اليومية غير صالحة')
 db.transaction(()=>{
  for(const table of ['domain_daily_workers','domain_daily_work_records','domain_daily_work_payments','domain_daily_work_manifest'])if((db.prepare(`SELECT COUNT(*) n FROM ${table}`).get() as {n:number}).n!==0)throw new Error('هدف اليومية ليس فارغاً')
  for(const [key,table,fields] of [['dailyWorkers','domain_daily_workers',worker],['dailyWorkRecords','domain_daily_work_records',record]] as const){
   const rows=input[key];if(!Array.isArray(rows)||!rows.every(object))throw new Error(`مجموعة اليومية غير صالحة: ${key}`)
   for(const [position,row] of rows.entries()){
    if(key==='dailyWorkers')add(db,table,row,fields,{position})
    else{
     const present=Object.hasOwn(row,'payments')
     if(present&&(!Array.isArray(row.payments)||!row.payments.every(object)))throw new Error('تخصيصات اليومية غير صالحة')
     const payments=present?row.payments as Row[]:null
     add(db,table,row,fields,{position,payment_count:payments?.length??null},['payments'])
     for(const [index,item] of (payments??[]).entries())add(db,'domain_daily_work_payments',item,payment,{record_id:row.id,position:index})
    }
   }
   db.prepare('INSERT INTO domain_daily_work_manifest(collection,row_count) VALUES(?,?)').run(key,rows.length)
  }
  const actual=exportDailyWorkDraft(db)
  if(!isDeepStrictEqual(actual,{dailyWorkers:input.dailyWorkers,dailyWorkRecords:input.dailyWorkRecords}))throw new Error('سجلات اليومية لا تطابق المصدر')
 })()
}
export function exportDailyWorkDraft(db:Database.Database):{dailyWorkers:Row[];dailyWorkRecords:Row[]}{
 assertDomainReadContext(db)
 const result:{dailyWorkers:Row[];dailyWorkRecords:Row[]}={dailyWorkers:[],dailyWorkRecords:[]}
 for(const [key,table,fields] of [['dailyWorkers','domain_daily_workers',worker],['dailyWorkRecords','domain_daily_work_records',record]] as const){
  const manifest=db.prepare('SELECT row_count FROM domain_daily_work_manifest WHERE collection=?').get(key) as {row_count:number}|undefined
  const rows=db.prepare(`SELECT * FROM ${table} ORDER BY position`).all() as Row[]
  if(!manifest||manifest.row_count!==rows.length)throw new Error('دليل عدد سجلات اليومية غير مطابق')
  result[key]=rows.map((row,index)=>{
   if(row.position!==index)throw new Error('ترتيب سجلات اليومية غير متصل')
   if(key==='dailyWorkers')return decode(row,fields)
   const payments=db.prepare('SELECT * FROM domain_daily_work_payments WHERE record_id=? ORDER BY position').all(row.id) as Row[]
   if(row.payment_count===null){if(payments.length)throw new Error('تخصيصات يومية غير معلنة');return decode(row,fields)}
   if(row.payment_count!==payments.length)throw new Error('عدد تخصيصات اليومية غير مطابق')
   const decoded=payments.map((item,i)=>{if(item.position!==i)throw new Error('ترتيب تخصيصات اليومية غير متصل');return decode(item,payment)})
   return decode(row,fields,{payments:decoded})
  })
 }
 return result
}
