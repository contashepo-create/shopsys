import { assertDomainReadContext } from './domain-read-context.ts'
/** حفظ مهام المشروع ونسبة الإنجاز دون اشتقاق أو تغيير التاريخ. */
import type Database from 'better-sqlite3'
import { isDeepStrictEqual } from 'node:util'
type Row=Record<string,unknown>
type Field={key:string;column:string;kind:'int'|'real'|'text';optional?:boolean;nullable?:boolean}
const fields:Field[]=[{key:'id',column:'id',kind:'int'},{key:'projectId',column:'project_id',kind:'int'},{key:'nameAr',column:'name_utf16',kind:'text'},{key:'startDate',column:'start_utf16',kind:'text'},{key:'endDate',column:'end_utf16',kind:'text'},{key:'progressPercent',column:'progress_percent',kind:'real'},{key:'status',column:'status_utf16',kind:'text'},{key:'boqItemId',column:'boq_item_id',kind:'int',nullable:true}]
const object=(x:unknown):x is Row=>x!==null&&typeof x==='object'&&!Array.isArray(x)
function isolated(db:Database.Database):void{if(db.name!==':memory:'||db.readonly||db.pragma('foreign_keys',{simple:true})!==1)throw new Error('يتطلب تصميم المهام قاعدة ذاكرة ومفاتيح خارجية')}
function encode(row:Row,f:Field):number|Buffer|null{
 if(!Object.hasOwn(row,f.key)){if(f.optional)return null;throw new Error(`حقل المهمة مفقود: ${f.key}`)}
 const value=row[f.key]
 if(value===null&&f.nullable)return null
 if(f.kind==='int'&&typeof value==='number'&&Number.isSafeInteger(value))return value
 if(f.kind==='real'&&typeof value==='number'&&Number.isFinite(value))return value
 if(f.kind==='text'&&typeof value==='string')return Buffer.from(value,'utf16le')
 throw new Error(`حقل المهمة غير صالح: ${f.key}`)
}
function insert(db:Database.Database,table:string,row:Row,spec:Field[],fixed:Row,special:string[]=[]):void{
 const known=new Set([...spec.map(f=>f.key),...special]),extra=Object.fromEntries(Object.entries(row).filter(([key])=>!known.has(key)))
 const columns=[...Object.keys(fixed),...spec.map(f=>f.column),'keys_json','extension_json']
 db.prepare(`INSERT INTO ${table} (${columns.join(',')}) VALUES (${columns.map(()=>'?').join(',')})`).run(...Object.values(fixed),...spec.map(f=>encode(row,f)),JSON.stringify(Object.keys(row)),JSON.stringify(extra))
}
function decode(row:Row,spec:Field[],special:Row={}):Row{
 const keys:unknown=JSON.parse(String(row.keys_json)),extra:unknown=JSON.parse(String(row.extension_json))
 if(!Array.isArray(keys)||!keys.every(k=>typeof k==='string')||new Set(keys).size!==keys.length||!object(extra))throw new Error('دليل حقول المهمة غير صالح')
 const known=new Set([...spec.map(f=>f.key),...Object.keys(special)])
 if(Object.keys(extra).some(k=>known.has(k)))throw new Error('تعارض امتداد المهمة')
 const values:Row={...extra,...special}
 for(const f of spec){
  const value=row[f.column]
  if(keys.includes(f.key)){
   if(f.kind==='text'&&value!==null){if(!Buffer.isBuffer(value)||value.length%2!==0)throw new Error('نص المهمة غير صالح');values[f.key]=value.toString('utf16le')}
   else values[f.key]=value
  }else if(value!==null)throw new Error(`حقل بند غير معلن: ${f.key}`)
  encode(values,f)
 }
 if(Object.keys(values).length!==keys.length||keys.some(k=>!Object.hasOwn(values,k)))throw new Error('دليل ترتيب المهمة غير مكتمل')
 const result:Row={};for(const key of keys)Object.defineProperty(result,key,{value:values[key],writable:true,enumerable:true,configurable:true});return result
}
export function importProjectTaskDraft(db:Database.Database,input:unknown):void{
 isolated(db);if(!Array.isArray(input)||!input.every(object))throw new Error('مجموعة مهام المشروع غير صالحة')
 db.transaction(()=>{
  for(const table of ['domain_project_tasks','domain_project_task_manifest'])if((db.prepare(`SELECT COUNT(*) n FROM ${table}`).get() as {n:number}).n!==0)throw new Error('هدف المهام ليس فارغاً')
  for(const [position,row] of input.entries())insert(db,'domain_project_tasks',row,fields,{position})
  db.prepare('INSERT INTO domain_project_task_manifest(id,row_count) VALUES(1,?)').run(input.length)
  if(!isDeepStrictEqual(exportProjectTaskDraft(db),input))throw new Error('المهام لا تطابق المصدر')
 })()
}
export function exportProjectTaskDraft(db:Database.Database):Row[]{
 assertDomainReadContext(db)
 const manifest=db.prepare('SELECT row_count FROM domain_project_task_manifest WHERE id=1').get() as {row_count:number}|undefined
 const records=db.prepare('SELECT * FROM domain_project_tasks ORDER BY position').all() as Row[]
 if(!manifest||manifest.row_count!==records.length)throw new Error('عدد المهام لا يطابق الدليل')
 return records.map((row,index)=>{if(row.position!==index)throw new Error('ترتيب المهام غير متصل');return decode(row,fields)})
}
