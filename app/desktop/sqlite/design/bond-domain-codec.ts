import { assertDomainReadContext } from './domain-read-context.ts'
/** تمثيل خطابات الضمان وقيودها التاريخية دون إجراء قيود جديدة. */
import type Database from 'better-sqlite3'
import { isDeepStrictEqual } from 'node:util'
type Row=Record<string,unknown>
type Field={key:string;column:string;kind:'int'|'real'|'text';optional?:boolean;nullable?:boolean}
const fields:Field[]=[{key:'id',column:'id',kind:'int'},{key:'projectId',column:'project_id',kind:'int',nullable:true},{key:'bondNumber',column:'bond_number_utf16',kind:'text'},{key:'type',column:'type_utf16',kind:'text'},{key:'beneficiary',column:'beneficiary_utf16',kind:'text'},{key:'amountMinor',column:'amount_minor',kind:'int'},{key:'marginMinor',column:'margin_minor',kind:'int'},{key:'feesMinor',column:'fees_minor',kind:'int'},{key:'bank',column:'bank_utf16',kind:'text'},{key:'issueDate',column:'issue_date_utf16',kind:'text'},{key:'expiryDate',column:'expiry_date_utf16',kind:'text'},{key:'status',column:'status_utf16',kind:'text'},{key:'issueEntryId',column:'issue_entry_id',kind:'int'},{key:'settleEntryId',column:'settle_entry_id',kind:'int',nullable:true}]
const object=(x:unknown):x is Row=>x!==null&&typeof x==='object'&&!Array.isArray(x)
function isolated(db:Database.Database):void{if(db.name!==':memory:'||db.readonly||db.pragma('foreign_keys',{simple:true})!==1)throw new Error('يتطلب تصميم الخطابات قاعدة ذاكرة ومفاتيح خارجية')}
function encode(row:Row,f:Field):number|Buffer|null{
 if(!Object.hasOwn(row,f.key)){if(f.optional)return null;throw new Error(`حقل الخطاب مفقود: ${f.key}`)}
 const value=row[f.key]
 if(value===null&&f.nullable)return null
 if(f.kind==='int'&&typeof value==='number'&&Number.isSafeInteger(value))return value
 if(f.kind==='real'&&typeof value==='number'&&Number.isFinite(value))return value
 if(f.kind==='text'&&typeof value==='string')return Buffer.from(value,'utf16le')
 throw new Error(`حقل الخطاب غير صالح: ${f.key}`)
}
function insert(db:Database.Database,table:string,row:Row,spec:Field[],fixed:Row,special:string[]=[]):void{
 const known=new Set([...spec.map(f=>f.key),...special]),extra=Object.fromEntries(Object.entries(row).filter(([key])=>!known.has(key)))
 const columns=[...Object.keys(fixed),...spec.map(f=>f.column),'keys_json','extension_json']
 db.prepare(`INSERT INTO ${table} (${columns.join(',')}) VALUES (${columns.map(()=>'?').join(',')})`).run(...Object.values(fixed),...spec.map(f=>encode(row,f)),JSON.stringify(Object.keys(row)),JSON.stringify(extra))
}
function decode(row:Row,spec:Field[],special:Row={}):Row{
 const keys:unknown=JSON.parse(String(row.keys_json)),extra:unknown=JSON.parse(String(row.extension_json))
 if(!Array.isArray(keys)||!keys.every(k=>typeof k==='string')||new Set(keys).size!==keys.length||!object(extra))throw new Error('دليل حقول الخطاب غير صالح')
 const known=new Set([...spec.map(f=>f.key),...Object.keys(special)])
 if(Object.keys(extra).some(k=>known.has(k)))throw new Error('تعارض امتداد الخطاب')
 const values:Row={...extra,...special}
 for(const f of spec){
  const value=row[f.column]
  if(keys.includes(f.key)){
   if(f.kind==='text'&&value!==null){if(!Buffer.isBuffer(value)||value.length%2!==0)throw new Error('نص الخطاب غير صالح');values[f.key]=value.toString('utf16le')}
   else values[f.key]=value
  }else if(value!==null)throw new Error(`حقل بند غير معلن: ${f.key}`)
  encode(values,f)
 }
 if(Object.keys(values).length!==keys.length||keys.some(k=>!Object.hasOwn(values,k)))throw new Error('دليل ترتيب الخطاب غير مكتمل')
 const result:Row={};for(const key of keys)Object.defineProperty(result,key,{value:values[key],writable:true,enumerable:true,configurable:true});return result
}
export function importBondDraft(db:Database.Database,input:unknown):void{
 isolated(db);if(!Array.isArray(input)||!input.every(object))throw new Error('مجموعة الخطابات غير صالحة')
 db.transaction(()=>{
  for(const table of ['domain_bonds','domain_bond_manifest'])if((db.prepare(`SELECT COUNT(*) n FROM ${table}`).get() as {n:number}).n!==0)throw new Error('هدف الخطابات ليس فارغاً')
  for(const [position,row] of input.entries())insert(db,'domain_bonds',row,fields,{position})
  db.prepare('INSERT INTO domain_bond_manifest(id,row_count) VALUES(1,?)').run(input.length)
  if(!isDeepStrictEqual(exportBondDraft(db),input))throw new Error('الخطابات لا تطابق المصدر')
 })()
}
export function exportBondDraft(db:Database.Database):Row[]{
 assertDomainReadContext(db)
 const manifest=db.prepare('SELECT row_count FROM domain_bond_manifest WHERE id=1').get() as {row_count:number}|undefined
 const records=db.prepare('SELECT * FROM domain_bonds ORDER BY position').all() as Row[]
 if(!manifest||manifest.row_count!==records.length)throw new Error('عدد الخطابات لا يطابق الدليل')
 return records.map((row,index)=>{if(row.position!==index)throw new Error('ترتيب الخطابات غير متصل');return decode(row,fields)})
}
