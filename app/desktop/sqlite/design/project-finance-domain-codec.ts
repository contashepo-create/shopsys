import { assertDomainReadContext } from './domain-read-context.ts'
/** تحويل تجريبي في SQLite الذاكرة فقط، ليس ترحيلاً إنتاجياً. */
import type Database from 'better-sqlite3'
import { isDeepStrictEqual } from 'node:util'
type Row=Record<string,unknown>
type Field={key:string;column:string;type:'int'|'number'|'text'|'bool';required?:boolean;nullable?:boolean}
type Spec={source:string;table:string;fields:Field[];special?:'extract'}
const f=(key:string,column:string,type:Field['type'],required=false,nullable=false):Field=>({key,column,type,required,nullable})
const specs:Spec[]=[
 {source:'projectExtracts',table:'domain_project_extracts',special:'extract',fields:[f('id','id','int',true),f('projectId','project_id','int',true),f('journalEntryId','journal_entry_id','int',true),f('extractNumber','extract_number','text',true),f('date','date','text',true),f('createdAt','created_at','text',false,true),f('description','description','text',true),f('payment','payment','text',true),f('isFinal','is_final','bool',false,true),f('advanceRecoveryMinor','advance_recovery_minor','int',false,true),f('refundedMinor','refunded_minor','int',false,true),f('refundedTaxMinor','refunded_tax_minor','int',false,true),f('quantityCreditVersion','quantity_credit_version','int',false,true),f('lastEditReason','last_edit_reason','text',false,true),f('editedAt','edited_at','text',false,true),f('editReversalEntryId','edit_reversal_entry_id','int',false,true)]},
 {source:'projectCosts',table:'domain_project_costs',fields:[f('id','id','int',true),f('projectId','project_id','int',true,true),f('journalEntryId','journal_entry_id','int',true),f('expenseNumber','expense_number','text',false,true),f('invoiceRef','invoice_ref','text',false,true),f('costCenterId','cost_center_id','int',false,true),f('date','date','text',true),f('kind','kind','text',true),f('description','description','text',true),f('amountMinor','amount_minor','int',true),f('vatMinor','vat_minor','int',false,true),f('recoverableVatConfirmed','recoverable_vat_confirmed','bool',false,true),f('grossMinor','gross_minor','int',false,true),f('treasury','treasury','text',false,true),f('custodyFileId','custody_file_id','int',false,true),f('payment','payment','text',true),f('paidMinor','paid_minor','int',false,true),f('dueMinor','due_minor','int',false,true),f('supplierId','supplier_id','int',false,true),f('source','source','text',false,true),f('nonBillable','non_billable','bool',false,true)]},
 {source:'retentionReleases',table:'domain_retention_releases',fields:[f('id','id','int',true),f('projectId','project_id','int',true),f('journalEntryId','journal_entry_id','int',true),f('date','date','text',true),f('createdAt','created_at','text',false,true),f('amountMinor','amount_minor','int',true)]},
 {source:'clientAdvances',table:'domain_client_advances',fields:[f('id','id','int',true),f('projectId','project_id','int',true),f('journalEntryId','journal_entry_id','int',true),f('date','date','text',true),f('createdAt','created_at','text',false,true),f('amountMinor','amount_minor','int',true),f('recoveredMinor','recovered_minor','int',true),f('refundedMinor','refunded_minor','int',false,true),f('recoveredVatMinor','recovered_vat_minor','int',false,true),f('refundedVatMinor','refunded_vat_minor','int',false,true)]},
 {source:'clientAdvanceRefunds',table:'domain_client_advance_refunds',fields:[f('id','id','int',true),f('advanceId','advance_id','int',true),f('projectId','project_id','int',true),f('journalEntryId','journal_entry_id','int',true),f('originEntryId','origin_entry_id','int',true),f('number','document_number','text',true),f('date','date','text',true),f('amountMinor','amount_minor','int',true),f('netMinor','net_minor','int',true),f('vatMinor','vat_minor','int',true),f('treasury','treasury','text',true),f('evidenceReference','evidence_reference','text',true),f('taxNoticeReference','tax_notice_reference','text',true,true),f('reason','reason','text',true),f('confirmed','confirmed','bool',true),f('createdBy','created_by','text',true),f('createdAt','created_at','text',true)]},
]
const lineFields=[f('boqItemId','boq_item_id','int',true),f('code','code','text',true),f('descriptionAr','description_ar','text',true),f('prevProgressPercent','prev_progress_percent','number',true),f('newProgressPercent','new_progress_percent','number',true),f('lineValueMinor','line_value_minor','int',true),f('contractQty','contract_qty','number',false,true),f('unitPriceMinor','unit_price_minor','int',false,true),f('unit','unit','text',false,true),f('prevExecutedQty','prev_executed_qty','number',false,true),f('newExecutedQty','new_executed_qty','number',false,true),f('previousQtyEstimated','previous_qty_estimated','bool',false,true)]
const totalFields=[f('grossMinor','gross_minor','int',true),f('vatMinor','vat_minor','int',true),f('retentionMinor','retention_minor','int',true),f('dueMinor','due_minor','int',true)]
/** الأدلة المركبة ما زالت محفوظة كامتدادات ولم تُعتمد كعلاقات مجال مستقلة. */
export function projectFinanceDraftKnownFieldGroups():Record<string,{columns:string[];extra:string[]}>{
 return {
  projectExtracts:{columns:[...specs[0].fields.map(field=>field.key),'totals','lines'],extra:['advanceAllocations','refunds','costPlus']},
  projectCosts:{columns:specs[1].fields.map(field=>field.key),extra:['lines']},
  retentionReleases:{columns:specs[2].fields.map(field=>field.key),extra:['paymentEvidence','allocationEvidence']},
  clientAdvances:{columns:specs[3].fields.map(field=>field.key),extra:['paymentEvidence','tax']},
  clientAdvanceRefunds:{columns:specs[4].fields.map(field=>field.key),extra:['taxEvidenceSnapshot']},
  extractTotals:{columns:totalFields.map(field=>field.key),extra:[]},
  extractLines:{columns:lineFields.map(field=>field.key),extra:[]},
 }
}
const object=(v:unknown):v is Row=>v!==null && typeof v==='object' && !Array.isArray(v)
function isolated(db:Database.Database):void{if(db.name!==':memory:' || db.readonly || db.pragma('foreign_keys',{simple:true})!==1)throw new Error('يتطلب التصميم قاعدة ذاكرة مستقلة ومفاتيح خارجية مفعلة')}
function encode(row:Row,field:Field):string|number|null{
 if(!Object.hasOwn(row,field.key)){if(field.required)throw new Error(`حقل مطلوب مفقود: ${field.key}`);return null}
 const value=row[field.key]
 if(value===null && field.nullable)return null
 if(field.type==='text' && typeof value==='string')return value
 if(field.type==='int' && typeof value==='number' && Number.isSafeInteger(value))return value
 if(field.type==='number' && typeof value==='number' && Number.isFinite(value))return value
 if(field.type==='bool' && typeof value==='boolean')return value?1:0
 throw new Error(`نوع حقل غير صالح: ${field.key}`)
}
function parts(row:Row,fields:Field[],special:string[]=[]){
 const known=new Set([...fields.map(field=>field.key),...special])
 return {present:fields.filter(field=>Object.hasOwn(row,field.key)).map(field=>field.key).concat(special.filter(key=>Object.hasOwn(row,key))),extra:Object.fromEntries(Object.entries(row).filter(([key])=>!known.has(key)))}
}
function insert(db:Database.Database,table:string,row:Row,fields:Field[],fixed:Row={},special:string[]=[]):void{
 const {present,extra}=parts(row,fields,special),columns=[...Object.keys(fixed),...fields.map(field=>field.column),'present_keys_json','extension_json']
 db.prepare(`INSERT INTO ${table} (${columns.join(',')}) VALUES (${columns.map(()=>'?').join(',')})`).run(...Object.values(fixed),...fields.map(field=>encode(row,field)),JSON.stringify(present),JSON.stringify(extra))
}
function decode(row:Row,fields:Field[],special:string[]=[]):{data:Row;present:Set<string>}{
 const present:unknown=JSON.parse(String(row.present_keys_json)),extra:unknown=JSON.parse(String(row.extension_json))
 if(!Array.isArray(present)||!present.every(x=>typeof x==='string')||!object(extra))throw new Error('دليل الحقول غير صالح')
 const allowed=new Set([...fields.map(field=>field.key),...special]),used=new Set(present)
 if(used.size!==present.length||present.some(key=>!allowed.has(key))||Object.keys(extra).some(key=>allowed.has(key)))throw new Error('تعارض دليل الحقول')
 const data:Row={...extra}
 for(const field of fields){const value=row[field.column];if(used.has(field.key))data[field.key]=field.type==='bool'&&value!==null?value===1:value;else if(value!==null)throw new Error(`حقل غير معلن: ${field.key}`);encode(data,field)}
 return {data,present:used}
}
export function importProjectFinanceDraft(db:Database.Database,input:unknown):void{
 isolated(db);if(!object(input))throw new Error('مجموعات المشروع غير صالحة')
 db.transaction(()=>{
  for(const table of [...specs.map(s=>s.table),'domain_project_extract_lines','domain_project_finance_manifest'])if((db.prepare(`SELECT COUNT(*) n FROM ${table}`).get() as {n:number}).n!==0)throw new Error('هدف التصميم ليس فارغاً')
  for(const spec of specs){const rows=input[spec.source];if(!Array.isArray(rows)||!rows.every(object))throw new Error(`مجموعة غير صالحة: ${spec.source}`)
   for(const [position,row] of rows.entries()){
    if(spec.special==='extract'){
     if(!object(row.totals))throw new Error('إجماليات المستخلص غير صالحة')
     const totals=row.totals, totKeys=new Set(totalFields.map(x=>x.key)),extra=Object.fromEntries(Object.entries(totals).filter(([key])=>!totKeys.has(key)))
     const hasLines=Object.hasOwn(row,'lines')
     if(hasLines&&(!Array.isArray(row.lines)||!row.lines.every(object)))throw new Error('أسطر المستخلص غير صالحة')
     const fixed:Row={position,line_count:hasLines?(row.lines as Row[]).length:null,totals_extra_json:JSON.stringify(extra)}
     for(const field of totalFields)fixed[field.column]=encode(totals,field)
     insert(db,spec.table,row,spec.fields,fixed,['totals','lines'])
     if(hasLines)for(const [index,line] of (row.lines as Row[]).entries())insert(db,'domain_project_extract_lines',line,lineFields,{extract_id:row.id,position:index})
    }else insert(db,spec.table,row,spec.fields,{position})
   }
   db.prepare('INSERT INTO domain_project_finance_manifest(collection,row_count) VALUES(?,?)').run(spec.source,rows.length)
  }
  const result=exportProjectFinanceDraft(db)
  if(specs.some(spec=>!isDeepStrictEqual(result[spec.source],input[spec.source])))throw new Error('نتيجة التصميم لا تطابق المصدر')
 })()
}
export function exportProjectFinanceDraft(db:Database.Database):Record<string,Row[]>{
 assertDomainReadContext(db);return db.transaction(()=>{
  const manifest=db.prepare('SELECT collection,row_count FROM domain_project_finance_manifest').all() as {collection:string;row_count:number}[]
  if(manifest.length!==specs.length||manifest.some(item=>!specs.some(spec=>spec.source===item.collection)))throw new Error('دليل المجموعات غير صالح')
  return Object.fromEntries(specs.map(spec=>{
   const rows=db.prepare(`SELECT * FROM ${spec.table} ORDER BY position`).all() as Row[]
   if(manifest.find(item=>item.collection===spec.source)?.row_count!==rows.length)throw new Error('عدد سجلات المشروع لا يطابق الدليل')
   return [spec.source,rows.map((row,index)=>{
    if(row.position!==index)throw new Error('ترتيب سجلات المشروع غير متصل')
    const {data,present}=decode(row,spec.fields,spec.special==='extract'?['totals','lines']:[])
    if(spec.special==='extract'){
     if(!present.has('totals'))throw new Error('دليل الإجماليات مفقود')
     const extra:unknown=JSON.parse(String(row.totals_extra_json));if(!object(extra)||totalFields.some(field=>Object.hasOwn(extra,field.key)))throw new Error('دليل الإجماليات غير صالح')
     const totals:Row={...extra};for(const field of totalFields){totals[field.key]=row[field.column];encode(totals,field)}data.totals=totals
     const lines=db.prepare('SELECT * FROM domain_project_extract_lines WHERE extract_id=? ORDER BY position').all(row.id) as Row[]
     if(present.has('lines')){if(!Number.isSafeInteger(row.line_count)||row.line_count!==lines.length)throw new Error('عدد أسطر المستخلص لا يطابق الدليل');data.lines=lines.map((line,i)=>{if(line.position!==i)throw new Error('ترتيب أسطر المستخلص غير متصل');return decode(line,lineFields).data})}
     else if(row.line_count!==null||lines.length)throw new Error('أسطر غير معلنة في دليل المستخلص')
    }
    return data
   })]
  }))
 })()
}
