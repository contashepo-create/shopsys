import { assertDomainReadContext } from './domain-read-context.ts'
/** محول اختبارات للذاكرة فقط، لا يقرأ أو يكتب قاعدة تشغيل. */
import type Database from 'better-sqlite3'
import { isDeepStrictEqual } from 'node:util'

type Row = Record<string, unknown>
type Kind = 'text' | 'int' | 'number'
type Field = { key: string; column: string; kind: Kind; required?: boolean; nullable?: boolean }
type Spec = { source: string; table: string; fields: Field[] }
const f = (key: string, column: string, kind: Kind, required = false, nullable = false): Field => ({key,column,kind,required,nullable})
const specs: Spec[] = [
 {source:'stockMoves',table:'domain_stock_moves',fields:[f('id','id','int',true),f('date','date','text',true),f('itemId','item_id','int',true),f('qtyDelta','qty_delta','number',true),f('balanceAfter','balance_after','number',true),f('reason','reason','text',true),f('docType','doc_type','text',true),f('docId','doc_id','int',true),f('byUser','by_user','text',true)]},
 {source:'batches',table:'domain_stock_batches',fields:[f('id','id','int',true),f('itemId','item_id','int',true),f('warehouseId','warehouse_id','int',false,true),f('lotNumber','lot_number','text',false,true),f('expiryDate','expiry_date','text',true,true),f('qty','qty','number',true),f('purchaseId','purchase_id','int',true,true),f('receivedAt','received_at','text',true)]},
 {source:'serials',table:'domain_serial_units',fields:[f('id','id','int',true),f('itemId','item_id','int',true),f('serial','serial','text',true),f('status','status','text',true),f('purchaseId','purchase_id','int',true,true),f('batchId','batch_id','int',false,true),f('saleId','sale_id','int',true,true),f('insuredClaimId','insured_claim_id','int',false,true),f('maintenanceTicketId','maintenance_ticket_id','int',false,true),f('saleReturnId','sale_return_id','int',false,true),f('soldAt','sold_at','text',true,true),f('warrantyMonths','warranty_months','int',true),f('receivedAt','received_at','text',true),f('extendedWarrantyMonths','extended_warranty_months','int',false,true),f('extendedWarrantyProvider','extended_warranty_provider','text',false,true)]},
 {source:'variantStocks',table:'domain_variant_stock',fields:[f('itemId','item_id','int',true),f('color','color','text',true),f('size','size','text',true),f('qty','qty','number',true)]},
]
/** توثيق حقول الواجهة التي تبقى مركبة في الأدلة الإضافية حتى يُحسم تصميمها. */
export function inventoryDraftKnownFieldGroups(): Record<string, { columns: string[]; extra: string[] }> {
 return Object.fromEntries(specs.map(spec=>[spec.source, {columns:spec.fields.map(field=>field.key), extra:spec.source==='serials' ? ['expiryBatch','expiryLinkEvidence'] : []}]))
}
const object = (v: unknown): v is Row => v !== null && typeof v === 'object' && !Array.isArray(v)
function isolated(db: Database.Database): void {
 if(db.name!==':memory:' || db.readonly || db.pragma('foreign_keys',{simple:true})!==1) throw new Error('يتطلب التصميم قاعدة ذاكرة مستقلة ومفاتيح خارجية مفعلة')
}
function encode(row: Row, field: Field): string | number | null {
 if(!Object.hasOwn(row,field.key)) {if(field.required) throw new Error(`حقل مطلوب مفقود: ${field.key}`);return null}
 const value=row[field.key]
 if(value===null && field.nullable) return null
 if(field.kind==='text' && typeof value==='string') return value
 if(field.kind==='int' && typeof value==='number' && Number.isSafeInteger(value)) return value
 if(field.kind==='number' && typeof value==='number' && Number.isFinite(value)) return value
 throw new Error(`نوع حقل غير صالح: ${field.key}`)
}
function decode(row: Row, fields: Field[]): Row {
 const present: unknown = JSON.parse(String(row.present_keys_json)), extra: unknown = JSON.parse(String(row.extension_json))
 if(!Array.isArray(present) || !present.every(x=>typeof x==='string') || !object(extra)) throw new Error('دليل الحقول غير صالح')
 const allowed=new Set(fields.map(x=>x.key)), used=new Set(present)
 if(used.size!==present.length || present.some(x=>!allowed.has(x)) || Object.keys(extra).some(x=>allowed.has(x))) throw new Error('تعارض دليل الحقول')
 const decoded: Row={...extra}
 for(const field of fields) {
  if(used.has(field.key)) decoded[field.key]=row[field.column]
  else if(row[field.column]!==null) throw new Error(`حقل غير معلن: ${field.key}`)
  encode(decoded,field)
 }
 return decoded
}
/** لا تقبل إلا قاعدة ذاكرة بعد تمثيل الأصناف والمستودعات؛ تتراجع عند أي فرق. */
export function importInventoryDomainDraft(db: Database.Database, input: unknown): void {
 isolated(db)
 if(!object(input)) throw new Error('مجموعات المخزون غير صالحة')
 db.transaction(()=>{
  if((db.prepare('SELECT COUNT(*) n FROM domain_inventory_manifest').get() as {n:number}).n!==0) throw new Error('هدف التصميم ليس فارغاً')
  for(const spec of specs) {
   if((db.prepare(`SELECT COUNT(*) n FROM ${spec.table}`).get() as {n:number}).n!==0) throw new Error('هدف التصميم ليس فارغاً')
   const list=input[spec.source]
   if(!Array.isArray(list) || !list.every(object)) throw new Error(`مجموعة غير صالحة: ${spec.source}`)
   const columns=['position',...spec.fields.map(x=>x.column),'present_keys_json','extension_json']
   const insert=db.prepare(`INSERT INTO ${spec.table} (${columns.join(',')}) VALUES (${columns.map(()=>'?').join(',')})`)
   for(const [position,row] of list.entries()) {
    const keys=new Set(spec.fields.map(x=>x.key)), present=spec.fields.filter(x=>Object.hasOwn(row,x.key)).map(x=>x.key)
    const extra=Object.fromEntries(Object.entries(row).filter(([key])=>!keys.has(key)))
    insert.run(position,...spec.fields.map(field=>encode(row,field)),JSON.stringify(present),JSON.stringify(extra))
   }
   db.prepare('INSERT INTO domain_inventory_manifest(collection,row_count) VALUES(?,?)').run(spec.source,list.length)
  }
  const result=exportInventoryDomainDraft(db)
  if(specs.some(spec=>!isDeepStrictEqual(result[spec.source],input[spec.source]))) throw new Error('نتيجة التصميم لا تطابق المصدر')
 })()
}
export function exportInventoryDomainDraft(db: Database.Database): Record<string, Row[]> {
 assertDomainReadContext(db)
 return db.transaction(()=>{
  const manifest=db.prepare('SELECT collection,row_count FROM domain_inventory_manifest').all() as {collection:string;row_count:number}[]
  if(manifest.length!==specs.length || manifest.some(m=>!specs.some(spec=>spec.source===m.collection))) throw new Error('دليل المجموعات غير صالح')
  return Object.fromEntries(specs.map(spec=>{
   const rows=db.prepare(`SELECT * FROM ${spec.table} ORDER BY position`).all() as Row[]
   const expected=manifest.find(m=>m.collection===spec.source)
   if(!expected || expected.row_count!==rows.length) throw new Error(`عدد السجلات لا يطابق الدليل: ${spec.source}`)
   return [spec.source,rows.map((row,index)=>{if(row.position!==index) throw new Error('ترتيب سجلات المخزون غير متصل');return decode(row,spec.fields)})]
  }))
 })()
}
