import { assertDomainReadContext } from './domain-read-context.ts'
/** محول إثبات تصميم بالذاكرة فقط، لا يقرأ قاعدة تشغيل ولا يمثل ترحيلاً إنتاجياً. */
import type Database from 'better-sqlite3'
import { isDeepStrictEqual } from 'node:util'

type Row = Record<string, unknown>
type Field = { key: string; column: string; type: 'int' | 'text' | 'bool'; required?: boolean; nullable?: boolean }
const field = (key: string, column: string, type: Field['type'], required = false, nullable = false): Field => ({key, column, type, required, nullable})
const yearFields: Field[] = [field('id','id','int',true),field('branchId','branch_id','int',false,true),field('nameAr','name_ar','text',true),field('startDate','start_date','text',true),field('endDate','end_date','text',true),field('status','status','text',true)]
const entryFields: Field[] = [field('id','id','int',true),field('branchId','branch_id','int',false,true),field('interBranchTransferId','inter_branch_transfer_id','int',false,true),field('entryNumber','entry_number','int',true),field('date','date','text',true),field('description','description','text',true),field('sourceType','source_type','text',true),field('sourceId','source_id','int',true,true),field('sourceCollection','source_collection','text',false,true),field('createdBy','created_by','text',true),field('createdAt','created_at','text',true),field('reversedByEntryId','reversed_by_entry_id','int',true,true),field('reversesEntryId','reverses_entry_id','int',true,true),field('memoOnly','memo_only','bool',false,true)]
const lineFields: Field[] = [field('accountCode','account_code','text',true),field('debit','debit','int',true),field('credit','credit','int',true),field('note','note','text',false,true),field('costCenterId','cost_center_id','int',false,true),field('partyKind','party_kind','text',false,true),field('partyId','party_id','int',false,true),field('relatedBranchId','related_branch_id','int',false,true)]
/** الأدلة المعروفة التي لا تزال مركبة في الامتدادات، وتحتاج تفكيكاً قبل الاعتماد. */
export function accountingDraftKnownFieldGroups(): Record<string, { columns: string[]; extra: string[] }> {
 return {
  fiscalYears:{columns:yearFields.map(field=>field.key),extra:[]},
  journal:{columns:[...entryFields.map(field=>field.key),'lines'],extra:['purchaseExpenseCancellation','custodyInputVatMinor','saleRepresentativeId','receiptCollectorId','saleCollectionAllocations','saleReturnOriginalSaleId','saleReturnRepresentativeId','saleRoundingVersion','saleLineKinds','saleExpiryBatches','saleExpiryItemIds','saleReturnExpiryBatches','purchaseExpiryBatches','purchaseReturnExpiryBatches','purchaseReturnSerials','insuredShift']},
  journalLines:{columns:lineFields.map(field=>field.key),extra:[]},
 }
}
const object = (value: unknown): value is Row => value !== null && typeof value === 'object' && !Array.isArray(value)
function isolated(db: Database.Database): void {
 if(db.name !== ':memory:' || db.readonly || db.pragma('foreign_keys',{simple:true}) !== 1) throw new Error('يتطلب التصميم قاعدة ذاكرة مستقلة ومفاتيح خارجية مفعلة')
}
function encode(row: Row, spec: Field): string | number | null {
 if(!Object.hasOwn(row,spec.key)) { if(spec.required) throw new Error(`حقل مطلوب مفقود: ${spec.key}`); return null }
 const value = row[spec.key]
 if(value === null && spec.nullable) return null
 if(spec.type === 'text' && typeof value === 'string') return value
 if(spec.type === 'int' && typeof value === 'number' && Number.isSafeInteger(value)) return value
 if(spec.type === 'bool' && typeof value === 'boolean') return value ? 1 : 0
 throw new Error(`نوع حقل غير صالح: ${spec.key}`)
}
function insertRow(db: Database.Database, table: string, row: Row, fields: Field[], fixed: Row, additional = new Set<string>()): void {
 const known = new Set(fields.map(f => f.key))
 for(const key of additional) known.add(key)
 const present = fields.filter(f => Object.hasOwn(row,f.key)).map(f => f.key)
 const extra = Object.fromEntries(Object.entries(row).filter(([key]) => !known.has(key)))
 const columns = [...Object.keys(fixed),...fields.map(f=>f.column),'present_keys_json','extension_json']
 const values = [...Object.values(fixed),...fields.map(f=>encode(row,f)),JSON.stringify(present),JSON.stringify(extra)]
 db.prepare(`INSERT INTO ${table} (${columns.join(',')}) VALUES (${columns.map(()=>'?').join(',')})`).run(...values)
}
function decode(row: Row, fields: Field[], additional = new Set<string>()): Row {
 const present: unknown = JSON.parse(String(row.present_keys_json)), extra: unknown = JSON.parse(String(row.extension_json))
 if(!Array.isArray(present) || !present.every(x=>typeof x==='string') || !object(extra)) throw new Error('دليل الحقول غير صالح')
 const allowed = new Set(fields.map(f=>f.key)), presentSet = new Set(present)
 if(presentSet.size!==present.length || present.some(key=>!allowed.has(key)) || Object.keys(extra).some(key=>allowed.has(key) || additional.has(key))) throw new Error('تعارض دليل الحقول')
 const result: Row = {...extra}
 for(const spec of fields) {
  const value=row[spec.column]
  if(presentSet.has(spec.key)) result[spec.key] = spec.type==='bool' && value!==null ? value === 1 : value
  else if(value!==null) throw new Error(`حقل غير معلن: ${spec.key}`)
  encode(result,spec)
 }
 return result
}
/** تقارن الجردين، ولا تدرج إلا بعد أن تكون الفروع ممثلة في قاعدة الذاكرة. */
export function importAccountingDomainDraft(db: Database.Database, journal: unknown, fiscalYears: unknown): void {
 isolated(db)
 if(!Array.isArray(journal) || !journal.every(object) || !Array.isArray(fiscalYears) || !fiscalYears.every(object)) throw new Error('مجموعات اليومية والفترات غير صالحة')
 db.transaction(()=>{
  for(const table of ['domain_journal_lines','domain_journal_entries','domain_fiscal_years','domain_accounting_manifest']) if((db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as {n:number}).n!==0) throw new Error('هدف التصميم ليس فارغاً')
  fiscalYears.forEach((year,position)=>insertRow(db,'domain_fiscal_years',year,yearFields,{position}))
  journal.forEach((entry,position)=>{
   if(!Array.isArray(entry.lines) || !entry.lines.every(object)) throw new Error('أسطر اليومية غير صالحة')
   insertRow(db,'domain_journal_entries',entry,entryFields,{position,line_count:entry.lines.length},new Set(['lines']))
   entry.lines.forEach((line: Row,index: number)=>insertRow(db,'domain_journal_lines',line,lineFields,{entry_id:entry.id,position:index}))
  })
  const addManifest=db.prepare('INSERT INTO domain_accounting_manifest(collection,row_count) VALUES(?,?)')
  addManifest.run('journal',journal.length);addManifest.run('fiscalYears',fiscalYears.length)
  const result=exportAccountingDomainDraft(db)
  if(!isDeepStrictEqual(result.journal,journal) || !isDeepStrictEqual(result.fiscalYears,fiscalYears)) throw new Error('نتيجة التصميم لا تطابق المصدر')
 })()
}
export function exportAccountingDomainDraft(db: Database.Database): {journal: Row[]; fiscalYears: Row[]} {
 assertDomainReadContext(db)
 return db.transaction(()=>{
  const years=db.prepare('SELECT * FROM domain_fiscal_years ORDER BY position').all() as Row[]
  const entries=db.prepare('SELECT * FROM domain_journal_entries ORDER BY position').all() as Row[]
  const manifest=db.prepare('SELECT collection,row_count FROM domain_accounting_manifest').all() as {collection:string;row_count:number}[]
  if(manifest.length!==2 || manifest.find(item=>item.collection==='journal')?.row_count!==entries.length || manifest.find(item=>item.collection==='fiscalYears')?.row_count!==years.length) throw new Error('عدد سجلات المحاسبة لا يطابق الدليل')
  const fiscalYears=years.map((row,index)=>{if(row.position!==index) throw new Error('ترتيب السنوات غير متصل');return decode(row,yearFields)})
  const journal=entries.map((row,index)=>{
   if(row.position!==index) throw new Error('ترتيب اليومية غير متصل')
   const entry=decode(row,entryFields,new Set(['lines'])), lines=db.prepare('SELECT * FROM domain_journal_lines WHERE entry_id=? ORDER BY position').all(row.id) as Row[]
   if(!Number.isSafeInteger(row.line_count) || row.line_count!==lines.length) throw new Error('عدد الأسطر لا يطابق الدليل')
   entry.lines=lines.map((line,i)=>{if(line.position!==i) throw new Error('ترتيب الأسطر غير متصل');return decode(line,lineFields)})
   return entry
  })
  return {journal,fiscalYears}
 })()
}
