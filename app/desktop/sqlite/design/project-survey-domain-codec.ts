import { assertDomainReadContext } from './domain-read-context.ts'
/** حفظ الحصر ومراجعاته وأسطرها دون تخمين كميات غير موجودة في المصدر. */
import type Database from 'better-sqlite3'
import { isDeepStrictEqual } from 'node:util'
type Row=Record<string,unknown>
type Field={key:string;column:string;kind:'int'|'real'|'text'|'bool';optional?:boolean;nullable?:boolean}
const survey:Field[]=[{key:'id',column:'id',kind:'int'},{key:'projectId',column:'project_id',kind:'int'},{key:'branchId',column:'branch_id',kind:'int',optional:true,nullable:true},{key:'createdAt',column:'created_at_utf16',kind:'text'},{key:'isFinal',column:'is_final',kind:'bool'}]
const revision:Field[]=[{key:'revision',column:'revision',kind:'int'},{key:'at',column:'at_utf16',kind:'text'},{key:'by',column:'by_utf16',kind:'text'},{key:'source',column:'source_utf16',kind:'text'},{key:'measurementDate',column:'measurement_date_utf16',kind:'text',optional:true},{key:'extractId',column:'extract_id',kind:'int',optional:true},{key:'reason',column:'reason_utf16',kind:'text'},{key:'isFinal',column:'is_final',kind:'bool'}]
const line:Field[]=[{key:'boqItemId',column:'boq_item_id',kind:'int'},{key:'cumulativeQty',column:'cumulative_qty',kind:'real'},{key:'contractQty',column:'contract_qty',kind:'real',optional:true},{key:'unitPriceMinor',column:'unit_price_minor',kind:'int',optional:true},{key:'unit',column:'unit_utf16',kind:'text',optional:true}]
const object=(v:unknown):v is Row=>v!==null&&typeof v==='object'&&!Array.isArray(v)
function isolated(db:Database.Database):void{if(db.name!==':memory:'||db.readonly||db.pragma('foreign_keys',{simple:true})!==1)throw new Error('يتطلب تصميم الحصر قاعدة ذاكرة ومفاتيح خارجية')}
function encode(row:Row,f:Field):number|Buffer|null{
 if(!Object.hasOwn(row,f.key)){if(f.optional)return null;throw new Error(`حقل الحصر مفقود: ${f.key}`)}
 const value=row[f.key]
 if(value===null&&f.nullable)return null
 if(f.kind==='int'&&typeof value==='number'&&Number.isSafeInteger(value))return value
 if(f.kind==='real'&&typeof value==='number'&&Number.isFinite(value))return value
 if(f.kind==='text'&&typeof value==='string')return Buffer.from(value,'utf16le')
 if(f.kind==='bool'&&typeof value==='boolean')return value?1:0
 throw new Error(`حقل الحصر غير صالح: ${f.key}`)
}
function insert(db:Database.Database,table:string,row:Row,spec:Field[],fixed:Row,special:string[]=[]):void{
 const known=new Set([...spec.map(f=>f.key),...special]),extra=Object.fromEntries(Object.entries(row).filter(([key])=>!known.has(key)))
 const columns=[...Object.keys(fixed),...spec.map(f=>f.column),'keys_json','extension_json']
 db.prepare(`INSERT INTO ${table} (${columns.join(',')}) VALUES (${columns.map(()=>'?').join(',')})`).run(...Object.values(fixed),...spec.map(f=>encode(row,f)),JSON.stringify(Object.keys(row)),JSON.stringify(extra))
}
function decode(row:Row,spec:Field[],special:Row={}):Row{
 const keys:unknown=JSON.parse(String(row.keys_json)),extra:unknown=JSON.parse(String(row.extension_json))
 if(!Array.isArray(keys)||!keys.every(k=>typeof k==='string')||new Set(keys).size!==keys.length||!object(extra))throw new Error('دليل حقول الحصر غير صالح')
 const known=new Set([...spec.map(f=>f.key),...Object.keys(special)])
 if(Object.keys(extra).some(k=>known.has(k)))throw new Error('تعارض امتداد الحصر')
 const values:Row={...extra,...special}
 for(const f of spec){const value=row[f.column]
  if(keys.includes(f.key)){
   if(f.kind==='text'&&value!==null){if(!Buffer.isBuffer(value)||value.length%2!==0)throw new Error('نص الحصر غير صالح');values[f.key]=value.toString('utf16le')}
   else values[f.key]=f.kind==='bool'&&value!==null?value===1:value
  }else if(value!==null)throw new Error(`حقل حصر غير معلن: ${f.key}`)
  encode(values,f)
 }
 if(Object.keys(values).length!==keys.length||keys.some(k=>!Object.hasOwn(values,k)))throw new Error('دليل ترتيب الحصر غير مكتمل')
 const result:Row={};for(const key of keys)Object.defineProperty(result,key,{value:values[key],writable:true,enumerable:true,configurable:true});return result
}
function rows(value:unknown,label:string):Row[]{if(!Array.isArray(value)||!value.every(object))throw new Error(`${label} غير صالحة`);return value}
export function importProjectSurveyDraft(db:Database.Database,input:unknown):void{
 isolated(db);const records=rows(input,'مجموعة الحصر')
 db.transaction(()=>{
  for(const table of ['domain_project_surveys','domain_project_survey_revisions','domain_project_survey_lines','domain_project_survey_revision_lines','domain_project_survey_manifest'])if((db.prepare(`SELECT COUNT(*) n FROM ${table}`).get() as {n:number}).n!==0)throw new Error('هدف الحصر ليس فارغاً')
  for(const [position,item] of records.entries()){
   const lines=rows(item.lines,'أسطر الحصر'),revisions=rows(item.revisions,'مراجعات الحصر')
   insert(db,'domain_project_surveys',item,survey,{position,line_count:lines.length,revision_count:revisions.length},['lines','revisions'])
   for(const [i,value] of lines.entries())insert(db,'domain_project_survey_lines',value,line,{survey_id:item.id,position:i})
   for(const [i,value] of revisions.entries()){
    const revisionLines=rows(value.lines,'أسطر مراجعة الحصر')
    insert(db,'domain_project_survey_revisions',value,revision,{survey_id:item.id,position:i,line_count:revisionLines.length},['lines'])
    for(const [j,child] of revisionLines.entries())insert(db,'domain_project_survey_revision_lines',child,line,{survey_id:item.id,revision_position:i,position:j})
   }
  }
  db.prepare('INSERT INTO domain_project_survey_manifest(id,row_count) VALUES(1,?)').run(records.length)
  if(!isDeepStrictEqual(exportProjectSurveyDraft(db),input))throw new Error('الحصر لا يطابق المصدر')
 })()
}
export function exportProjectSurveyDraft(db:Database.Database):Row[]{
 assertDomainReadContext(db)
 const manifest=db.prepare('SELECT row_count FROM domain_project_survey_manifest WHERE id=1').get() as {row_count:number}|undefined
 const surveys=db.prepare('SELECT * FROM domain_project_surveys ORDER BY position').all() as Row[]
 if(!manifest||manifest.row_count!==surveys.length)throw new Error('عدد الحصر لا يطابق الدليل')
 const readLines=(table:string,where:string,args:unknown[],count:unknown)=>{
  const values=db.prepare(`SELECT * FROM ${table} WHERE ${where} ORDER BY position`).all(...args) as Row[]
  if(values.length!==count)throw new Error('عدد أسطر الحصر لا يطابق الدليل')
  return values.map((row,index)=>{if(row.position!==index)throw new Error('ترتيب أسطر الحصر غير متصل');return decode(row,line)})
 }
 return surveys.map((row,index)=>{
  if(row.position!==index)throw new Error('ترتيب الحصر غير متصل')
  const lines=readLines('domain_project_survey_lines','survey_id=?',[row.id],row.line_count)
  const revisions=db.prepare('SELECT * FROM domain_project_survey_revisions WHERE survey_id=? ORDER BY position').all(row.id) as Row[]
  if(revisions.length!==row.revision_count)throw new Error('عدد مراجعات الحصر لا يطابق الدليل')
  const decoded=revisions.map((value,i)=>{if(value.position!==i)throw new Error('ترتيب مراجعات الحصر غير متصل');return decode(value,revision,{lines:readLines('domain_project_survey_revision_lines','survey_id=? AND revision_position=?',[row.id,i],value.line_count)})})
  return decode(row,survey,{lines,revisions:decoded})
 })
}
