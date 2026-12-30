import { assertDomainReadContext } from './domain-read-context.ts'
/**
 * محوّل تصميم محصور في SQLite بالذاكرة لا قاعدة العميل. ليس ترحيلاً إنتاجياً.
 * يرفض البيانات أو العلاقات التي لا يمثلها المخطط بدلاً من تصحيحها أو تخمينها.
 */
import type Database from 'better-sqlite3'
import { isDeepStrictEqual } from 'node:util'

type Obj = Record<string, unknown>
type Kind = 'text' | 'int' | 'number' | 'bool'
type Field = { key: string; column: string; kind: Kind; required?: boolean; nullable?: boolean }
type Spec = { source: string; table: string; fields: Field[]; child?: { table: string; fields: Field[] } }
const f = (key: string, column: string, kind: Kind, required = false, nullable = false): Field => ({ key, column, kind, required, nullable })
const commonId = f('id', 'id', 'int', true)
const specs: Spec[] = [
 { source:'branches', table:'domain_branches', fields:[commonId,f('nameAr','name_ar','text',true),f('isMain','is_main','bool',true),f('warehouseId','warehouse_id','int',true),f('treasuryCode','treasury_code','text',true),f('active','active','bool',true),f('address','address','text'),f('phone','phone','text'),f('managerName','manager_name','text'),f('customModulesMode','modules_mode','text'),f('activityId','activity_id','text',false,true)] },
 { source:'customers', table:'domain_customers', fields:[commonId,f('branchId','branch_id','int',false,true),f('nameAr','name_ar','text',true),f('phone','phone','text',true),f('creditLimitMinor','credit_limit_minor','int',true),f('notes','notes','text',true),...['taxNumber:tax_number','commercialReg:commercial_reg','email:email','address:address','city:city','postalCode:postal_code','buildingNo:building_no','nationalId:national_id'].map(x=>{const [k,c]=x.split(':');return f(k,c,'text',true)}),f('active','active','bool'),f('priceListId','price_list_id','int',false,true),f('loyaltyPoints','loyalty_points','number'),...['customerType:customer_type','contactPerson:contact_person','contactRole:contact_role','contactPhone:contact_phone','contactEmail:contact_email'].map(x=>{const [k,c]=x.split(':');return f(k,c,'text')})] },
 { source:'warehouses', table:'domain_warehouses', fields:[commonId,f('nameAr','name_ar','text',true),f('isMain','is_main','bool',true),f('branchId','branch_id','int',false,true)] },
 { source:'suppliers', table:'domain_suppliers', fields:[commonId,f('branchId','branch_id','int',false,true),f('nameAr','name_ar','text',true),f('phone','phone','text',true),f('notes','notes','text',true),...['taxNumber:tax_number','commercialReg:commercial_reg','email:email','address:address','city:city','postalCode:postal_code','buildingNo:building_no','nationalId:national_id'].map(x=>{const [k,c]=x.split(':');return f(k,c,'text',true)}),f('contactPerson','contact_person','text'),f('category','category','text'),f('paymentTermsDays','payment_terms_days','int'),f('bankName','bank_name','text'),f('iban','iban','text'),f('active','active','bool'),f('returnWindowDays','return_window_days','int')] },
 { source:'items', table:'domain_items', fields:[commonId,f('branchId','branch_id','int',false,true),f('warehouseId','warehouse_id','int',false,true),f('nameAr','name_ar','text',true),f('sku','sku','text'),f('categoryId','category_id','int'),f('baseUnit','base_unit','text'),f('costMinor','cost_minor','int'),f('stockValueMinor','stock_value_minor','int'),f('stockQty','stock_qty','number'),f('priceMinor','price_minor','int'),f('minQty','min_qty','number'),f('trackExpiry','track_expiry','bool'),f('trackSerial','track_serial','bool'),f('warrantyMonths','warranty_months','int'),f('soldByWeight','sold_by_weight','bool'),f('isService','is_service','bool')] },
 { source:'projects', table:'domain_projects', fields:[commonId,f('branchId','branch_id','int',false,true),f('clientId','client_id','int',true,true),f('code','code','text',true),f('nameAr','name_ar','text',true),f('clientName','client_name','text',true),f('contractValueMinor','contract_value_minor','int',true),f('retentionPercent','retention_percent','number',true),f('startDate','start_date','text',true),f('status','status','text',true),f('operationalStatus','operational_status','text'),f('completedAt','completed_at','text'),f('finalSettlementId','final_settlement_id','int',false,true),f('notes','notes','text',true),f('contractNumber','contract_number','text'),f('location','location','text'),f('expectedEndDate','expected_end_date','text'),f('managerEmployeeId','manager_employee_id','int',false,true),f('actualHandoverDate','actual_handover_date','text',false,true),f('defectsLiabilityMonths','defects_liability_months','int',false,true),f('revenueRecognition','revenue_recognition','text',false,true),f('revenueRecognitionEvidence','revenue_recognition_evidence','text')] },
 { source:'sales', table:'domain_sales', fields:[commonId,f('branchId','branch_id','int',false,true),f('customerId','customer_id','int',false,true),f('projectId','project_id','int',false,true),f('warehouseId','warehouse_id','int',false,true),f('invoiceNumber','invoice_number','text'),f('refCode','ref_code','text'),f('date','sale_date','text',true),f('payment','payment','text'),f('paidMinor','paid_minor','int'),f('invoiceDiscountPercent','invoice_discount_percent','number'),f('journalEntryId','journal_entry_id','int',false,true),f('taxPercent','tax_percent','number'),f('taxInclusive','tax_inclusive','bool')], child:{table:'domain_sale_lines',fields:[f('itemId','item_id','int'),f('warehouseId','warehouse_id','int',false,true),f('nameAr','name_ar','text'),f('qty','qty','number'),f('unitPriceMinor','unit_price_minor','int'),f('unitCostMinor','unit_cost_minor','int'),f('discountPercent','discount_percent','number'),f('soldByWeight','sold_by_weight','bool')]} },
 { source:'purchases', table:'domain_purchases', fields:[commonId,f('branchId','branch_id','int',false,true),f('supplierId','supplier_id','int',false,true),f('projectId','project_id','int',false,true),f('warehouseId','warehouse_id','int',false,true),f('invoiceNumber','invoice_number','text'),f('refCode','ref_code','text'),f('date','purchase_date','text',true),f('goodsTotalMinor','goods_total_minor','int'),f('expensesTotalMinor','expenses_total_minor','int'),f('grandTotalMinor','grand_total_minor','int'),f('supplierDueMinor','supplier_due_minor','int'),f('paidMinor','paid_minor','int'),f('journalEntryId','journal_entry_id','int',false,true)], child:{table:'domain_purchase_lines',fields:[f('itemId','item_id','int'),f('warehouseId','warehouse_id','int',false,true),f('qty','qty','number'),f('orderedQty','ordered_qty','number'),f('rejectedQty','rejected_qty','number'),f('unitPriceMinor','unit_price_minor','int'),f('expenseShareMinor','expense_share_minor','int'),f('landedUnitCostMinor','landed_unit_cost_minor','int')]} },
]
/** حصر الحقول الحالية التي تبقى في الامتداد، لا اعتماداً لتصميمها النهائي. */
export function coreDraftKnownFieldGroups(): Record<string,{columns:string[];extra:string[];special:string[];legacy:string[]}> {
 const extras:Record<string,string[]>={
  branches:[],warehouses:[],customers:[],suppliers:[],
  items:['barcodes','extraUnits','tareGrams','variantColors','variantSizes','oemNumbers','fitment','activeIngredient','grade','vatOverride','minSalePriceMinor','proteinPercent','energyKcalPerKg','isControlled','requiresPrescription','isActive'],
  projects:['engineerName','customerContactHistory','legacyCustomerResolution','operationalStatusHistory','tags','boqSections','contractGrossMinor','contractVatPercent','contractType','quantityTolerancePercent','costPlusMargins','costPlusCeilingMinor'],
  sales:['salesRepEmployeeId','sourceDraftId','sourceDraftEvidence','sourceQuotationId','cashReceivedMinor','cashRoundingMinor','treasury','paymentAllocations','serialExpiryBatches','saleExpiryBatches','saleExpiryItemIds','fxCorrectionHistory','fxReconstructionEvidence','fxMemoDateHistory','roundingVersion','saleLineKindVersion','totals','expiryOverrideBy','creditLimitOverrideBy','partyKind','partyId','partyName','approvedBy','shiftId','editHistory','internalExpenses','customerCharges','customerReference','dueDate','notes','taxQrPayload','fx','projectBilling','extractIds','prescription'],
  purchases:['sourceDraftId','sourceDraftEvidence','supplierInvoiceNumber','purchaseOrderNumber','sourcePurchaseOrderId','receiptStatus','dueDate','approvedBy','purchaseExpiryBatches','expenses','discountMinor','discountPercent','paymentAllocations','treasury','custodyFileId','inputVatMinor','notes','fx','fxOutBookValueMinor','fxRepairHistory','editHistory'],
  salesLines:['lineTotalOverrideMinor','costTotalMinor','isServiceAtSale','serials','variantColor','variantSize','vatPercentOverride','notes','unitFactor','unitLabel','extendedWarrantyMonths','extendedWarrantyProvider','vatExemptPerUnitMinor','priceManual'],
  purchasesLines:['shippedQty','moisturePercent','vatPercent','inputVatMinor','notes','serials'],
 }
 const groups:Record<string,{columns:string[];extra:string[];special:string[];legacy:string[]}>=Object.fromEntries(specs.map(spec=>[spec.source,{columns:spec.fields.map(field=>field.key),extra:extras[spec.source],special:spec.source==='branches'?['enabledModules']:spec.child?['lines']:[],legacy:['sales','projects','purchases'].includes(spec.source)?['branchId']:[] }]))
 for(const spec of specs)if(spec.child)groups[`${spec.source}Lines`]={columns:spec.child.fields.map(field=>field.key),extra:extras[`${spec.source}Lines`],special:[],legacy:[]}
 return groups
}
const object = (value: unknown): value is Obj => !!value && typeof value === 'object' && !Array.isArray(value)
const own = (value: Obj, key: string): boolean => Object.hasOwn(value, key)
function encode(field: Field, row: Obj): string | number | null {
 if (!own(row,field.key)) { if(field.required) throw new Error(`حقل مطلوب مفقود في ${field.key}`); return null }
 const value=row[field.key]
 if (value === null && field.nullable) return null
 if (field.kind === 'text' && typeof value === 'string') return value
 if (field.kind === 'bool' && typeof value === 'boolean') return value ? 1 : 0
 if (field.kind === 'int' && typeof value === 'number' && Number.isSafeInteger(value)) return value
 if (field.kind === 'number' && typeof value === 'number' && Number.isFinite(value)) return value
 throw new Error(`نوع حقل غير مدعوم في ${field.key}`)
}
/** ترتيب المفاتيح يُخزن مع الصفوف الجديدة؛ الصفوف القديمة تبقى قابلة للقراءة. */
function applyRecordedOrder(row:Obj,order:unknown):Obj {
 if(order===undefined)return row
 if(!Array.isArray(order)||!order.every(key=>typeof key==='string')||new Set(order).size!==order.length||order.length!==Object.keys(row).length||order.some(key=>!Object.hasOwn(row,key)))throw new Error('دليل ترتيب حقول المجال غير صالح')
 const result:Obj={}
 for(const key of order)Object.defineProperty(result,key,{value:row[key],enumerable:true,writable:true,configurable:true})
 return result
}
/** لا يدّعي اكتمال الترتيب عندما توجد صفوف قديمة بلا دليل. */
export function hasCoreFieldOrder(db:Database.Database):boolean {
 assertDomainReadContext(db)
 const tables=[...specs.map(spec=>spec.table),...specs.flatMap(spec=>spec.child?[spec.child.table]:[])]
 return tables.every(table=>!(db.prepare(`SELECT 1 FROM ${table} WHERE json_type(extension_json,'$.order') IS NOT 'array' LIMIT 1`).get()))
}
function assertIsolated(db: Database.Database): void {
 if (db.name !== ':memory:' || db.readonly || db.pragma('foreign_keys', {simple:true}) !== 1) throw new Error('يتطلب اختبار المخطط قاعدة ذاكرة مستقلة ومفاتيح خارجية مفعلة')
}
/** يقبل لقطة JSON، ويكتب المجموعات المحددة أو يتراجع عنها جميعاً، دون كتابة في المصدر. */
export function importCoreDomainDraft(db: Database.Database, snapshot: string): void {
 assertIsolated(db)
 let parsed: unknown
 try { parsed=JSON.parse(snapshot) as unknown } catch { throw new Error('لقطة غير قابلة للتحليل') }
 if (!object(parsed)) throw new Error('لقطة غير صالحة')
 const state=own(parsed,'state') ? parsed.state : parsed
 if (!object(state)) throw new Error('حالة غير صالحة')
 db.transaction(()=>{
  if ((db.prepare('SELECT COUNT(*) AS n FROM domain_core_manifest').get() as {n:number}).n !== 0) throw new Error('هدف التصميم ليس فارغاً')
  for (const spec of specs) {
   if ((db.prepare(`SELECT COUNT(*) AS n FROM ${spec.table}`).get() as {n:number}).n !== 0) throw new Error('هدف التصميم ليس فارغاً')
   const list=state[spec.source]
   if (!Array.isArray(list) || !list.every(object)) throw new Error(`مجموعة ${spec.source} غير صالحة`)
   const columns=['position',...spec.fields.map(x=>x.column),'extension_json']
   const insert=db.prepare(`INSERT INTO ${spec.table} (${columns.join(',')}) VALUES (${columns.map(()=>'?').join(',')})`)
   for (const [position,row] of list.entries()) {
    const keys = new Set(spec.fields.map(x=>x.key)); if(spec.source==='branches') keys.add('enabledModules'); if(spec.child) keys.add('lines')
    const extra=Object.fromEntries(Object.entries(row).filter(([key])=>!keys.has(key)))
    const present=spec.fields.filter(x=>own(row,x.key)).map(x=>x.key)
    const values=spec.fields.map(field=>encode(field,row))
    let modules: string[] | null = null
    if(spec.source==='branches' && own(row,'enabledModules')) {
     if(!Array.isArray(row.enabledModules) || !row.enabledModules.every(x=>typeof x==='string')) throw new Error('أقسام الفرع غير صالحة')
     modules=row.enabledModules;present.push('enabledModules')
    }
    if (spec.child) { if (!Array.isArray(row.lines) || !row.lines.every(object)) throw new Error('أسطر المستند غير صالحة'); present.push('lines') }
    insert.run(position,...values,JSON.stringify({present,extra,order:Object.keys(row),...(spec.child ? {lineCount:(row.lines as Obj[]).length} : {}),...(modules ? {moduleCount:modules.length} : {})}))
    if (spec.child) {
     const child=spec.child, names=['document_id','position',...child.fields.map(field=>field.column),'extension_json']
     const add=db.prepare(`INSERT INTO ${child.table} (${names.join(',')}) VALUES (${names.map(()=>'?').join(',')})`)
     for (const [linePosition,line] of (row.lines as Obj[]).entries()) {
      const keys=new Set(child.fields.map(field=>field.key)), present=child.fields.filter(field=>own(line,field.key)).map(field=>field.key)
      const extra=Object.fromEntries(Object.entries(line).filter(([key])=>!keys.has(key)))
      add.run(row.id,linePosition,...child.fields.map(field=>encode(field,line)),JSON.stringify({present,extra,order:Object.keys(line)}))
     }
    }
    if(modules) {const add=db.prepare('INSERT INTO domain_branch_modules(branch_id,position,module) VALUES(?,?,?)'); modules.forEach((module,index)=>add.run(row.id,index,module))}
   }
  }
  const insertManifest = db.prepare('INSERT INTO domain_core_manifest(collection,row_count) VALUES(?,?)')
  for (const spec of specs) insertManifest.run(spec.source,(state[spec.source] as Obj[]).length)
  const roundTrip = exportCoreDomainDraft(db)
  if (specs.some(spec => !isDeepStrictEqual(roundTrip[spec.source], state[spec.source]))) throw new Error('استعادة سجلات التصميم غير مطابقة للمصدر')
 })()
}
/** استرجاع تجريبي يحافظ على الترتيب وغياب الحقل مقابل null والحقول غير المعروفة. */
export function exportCoreDomainDraft(db: Database.Database): Record<string, Obj[]> {
 assertDomainReadContext(db)
 return db.transaction(()=>{
  const manifest=db.prepare('SELECT collection,row_count FROM domain_core_manifest').all() as {collection:string;row_count:number}[]
  if(manifest.length!==specs.length || manifest.some(item=>!specs.some(spec=>spec.source===item.collection))) throw new Error('دليل مجموعات التصميم غير صالح')
  return Object.fromEntries(specs.map(spec=>{
  const rows=db.prepare(`SELECT * FROM ${spec.table} ORDER BY position`).all() as Obj[]
  if(manifest.find(item=>item.collection===spec.source)?.row_count!==rows.length) throw new Error(`عدد سجلات التصميم لا يطابق الدليل: ${spec.source}`)
  return [spec.source,rows.map((row,index)=>{
   if (row.position !== index) throw new Error('ترتيب سجلات التصميم غير متصل')
   const metadata: unknown=JSON.parse(String(row.extension_json))
   if(!object(metadata) || !Array.isArray(metadata.present) || !metadata.present.every(x=>typeof x==='string') || !object(metadata.extra)) throw new Error('دليل الحقول غير صالح')
   const present=new Set(metadata.present as string[])
   const allowed=new Set(spec.fields.map(field=>field.key)); if (spec.source==='branches') allowed.add('enabledModules'); if(spec.child) allowed.add('lines')
   if (present.size!==metadata.present.length || [...present].some(key=>!allowed.has(key)) || Object.keys(metadata.extra).some(key=>allowed.has(key))) throw new Error('دليل ملكية الحقول غير صالح')
   const result: Obj=Object.fromEntries(Object.entries(metadata.extra))
   for(const field of spec.fields) {
    if (present.has(field.key)) result[field.key]=field.kind==='bool' && row[field.column]!==null ? row[field.column]===1 : row[field.column]
    else if (row[field.column]!==null) throw new Error('حقل غير معلن في دليل التصميم')
    encode(field,result)
   }
   if (spec.child) {
    if(!present.has('lines')) throw new Error('دليل أسطر المستند مفقود')
    const child=spec.child, lines=db.prepare(`SELECT * FROM ${child.table} WHERE document_id=? ORDER BY position`).all(row.id) as Obj[]
    if(!Number.isSafeInteger(metadata.lineCount) || metadata.lineCount!==lines.length) throw new Error('عدد أسطر المستند لا يطابق الدليل')
    result.lines=lines.map((line,index)=>{
     if(line.position!==index) throw new Error('ترتيب أسطر المستند غير متصل')
     const meta: unknown=JSON.parse(String(line.extension_json))
     if(!object(meta) || !Array.isArray(meta.present) || !meta.present.every(x=>typeof x==='string') || !object(meta.extra)) throw new Error('دليل حقول السطر غير صالح')
     const found=new Set(meta.present as string[]), keys=new Set(child.fields.map(field=>field.key))
     if(found.size!==meta.present.length || [...found].some(key=>!keys.has(key)) || Object.keys(meta.extra).some(key=>keys.has(key))) throw new Error('دليل ملكية حقول السطر غير صالح')
     const decoded: Obj=Object.fromEntries(Object.entries(meta.extra))
     for(const field of child.fields) {
      if(found.has(field.key)) decoded[field.key]=field.kind==='bool' && line[field.column]!==null ? line[field.column]===1 : line[field.column]
      else if(line[field.column]!==null) throw new Error('حقل سطر غير معلن')
      encode(field,decoded)
     }
     return applyRecordedOrder(decoded,meta.order)
    })
   }
   if(spec.source==='branches') {
    const modules=db.prepare('SELECT position,module FROM domain_branch_modules WHERE branch_id=? ORDER BY position').all(row.id) as {position:number;module:string}[]
    if (modules.some((entry,index)=>entry.position!==index) || (!present.has('enabledModules') && modules.length) || (present.has('enabledModules') && (!Number.isSafeInteger(metadata.moduleCount) || metadata.moduleCount!==modules.length))) throw new Error('عدد أو ترتيب أقسام الفرع غير صالح')
    if(present.has('enabledModules')) result.enabledModules=modules.map(x=>x.module)
   }
   return applyRecordedOrder(result,metadata.order)
  })]
 }))})()
}
