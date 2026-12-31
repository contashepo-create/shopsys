// @vitest-environment node
import { readFileSync } from 'node:fs'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'

const ddl = readFileSync(new URL('../desktop/sqlite/design/core-domain-draft.sql', import.meta.url), 'utf8')
function database() { const db = new Database(':memory:'); db.pragma('foreign_keys = ON'); db.exec(ddl); return db }
const branch = `INSERT INTO domain_warehouses(id,position,name_ar,is_main,branch_id,extension_json) VALUES(5,0,'مخزن',1,NULL,'{}'); INSERT INTO domain_branches(id,position,name_ar,is_main,warehouse_id,treasury_code,active,extension_json) VALUES(1,0,'فرع',1,5,'1101',1,'{}')`
const customer = `INSERT INTO domain_customers(id,position,branch_id,name_ar,phone,credit_limit_minor,notes,tax_number,commercial_reg,email,address,city,postal_code,building_no,national_id,extension_json) VALUES(2,0,1,'عميل','',0,'','','','','','','','','','{"unknown":42}')`
const project = `INSERT INTO domain_projects(id,position,branch_id,client_id,code,name_ar,client_name,contract_value_minor,retention_percent,start_date,status,notes,extension_json) VALUES(3,0,1,2,'P','مشروع','عميل',10000000,5,'2026-01-01','active','','{}')`

describe('عقد تصميم جداول المجالات - لا يُطبق على قواعد التشغيل', () => {
 it('يحفظ فروعاً وعملاء ومشاريع بأعمدة مترابطة وحقول إضافية غير معروفة', () => {
  const db=database(); try {
   db.transaction(()=>{db.exec(project);db.exec(customer);db.exec(branch);db.exec("INSERT INTO domain_branch_modules VALUES(1,0,'sales')")})()
   expect(db.prepare('SELECT p.contract_value_minor,p.name_ar,c.name_ar customer,b.name_ar branch FROM domain_projects p JOIN domain_customers c ON c.id=p.client_id JOIN domain_branches b ON b.id=p.branch_id').get()).toEqual({contract_value_minor:10000000,name_ar:'مشروع',customer:'عميل',branch:'فرع'})
   expect(db.prepare('SELECT extension_json FROM domain_customers').get()).toEqual({extension_json:'{"unknown":42}'})
   expect(db.pragma('foreign_key_check')).toEqual([])
  } finally { db.close() }
 })
 it('يمنع اعتماد علاقة ناقصة ويرجع جميع الصفوف في المعاملة', () => {
  const db=database();try {expect(()=>db.transaction(()=>{db.exec(branch);db.exec(project)})()).toThrow();expect(db.prepare('SELECT COUNT(*) n FROM domain_branches').get()).toEqual({n:0})} finally {db.close()}
 })
 it('يسمح بالانتماء غير المحدد ولا يخمن الفرع أو العميل القديم', () => {
  const db=database();try {db.exec(project.replace('VALUES(3,0,1,2,','VALUES(3,0,NULL,NULL,'));expect(db.prepare('SELECT branch_id,client_id FROM domain_projects').get()).toEqual({branch_id:null,client_id:null})} finally {db.close()}
 })
 it('يرفض محتوى إضافياً غير صالح أو معرفاً مكرراً دون تعديل الصف السابق', () => {
  const db=database();try {db.exec(branch);db.exec(customer);expect(()=>db.exec(customer)).toThrow();expect(()=>db.exec("UPDATE domain_customers SET extension_json='[]'")).toThrow();expect(db.prepare('SELECT COUNT(*) n FROM domain_customers').get()).toEqual({n:1})} finally {db.close()}
 })
 it('يحمي السجلات المشار إليها من الحذف عند نهاية المعاملة', () => {
  const db=database();try {db.exec(branch);db.exec(customer);db.exec(project);expect(()=>db.exec('DELETE FROM domain_customers WHERE id=2')).toThrow();expect(db.prepare('SELECT COUNT(*) n FROM domain_customers').get()).toEqual({n:1})} finally {db.close()}
 })
})

import { importCoreDomainDraft, exportCoreDomainDraft, hasCoreFieldOrder } from '../desktop/sqlite/design/core-domain-codec.ts'
const state = () => ({
 branches:[{id:1,nameAr:'فرع',isMain:true,warehouseId:4,treasuryCode:'1101',active:true,enabledModules:['sales','inventory'],unknownBranch:{tag:'قديم'}},{id:9,nameAr:'فرع آخر',isMain:false,warehouseId:8,treasuryCode:'1102',active:false}],
 warehouses:[{id:4,nameAr:'المستودع',isMain:true,branchId:1,unknown:'قديم'},{id:8,nameAr:'مخزن',isMain:false}],
 items:[{id:11,branchId:1,warehouseId:4,nameAr:'صنف',sku:'A',categoryId:1,baseUnit:'كجم',costMinor:123,priceMinor:456,stockQty:1.25,trackExpiry:false,trackSerial:false,soldByWeight:true,barcodes:['123'],extraUnits:[{name:'صندوق'}]}],
 suppliers:[{id:7,branchId:1,nameAr:'مورد',phone:'',notes:'',taxNumber:'',commercialReg:'',email:'',address:'',city:'',postalCode:'',buildingNo:'',nationalId:'',active:true,paymentTermsDays:30,unknown:{a:1}}],
 customers:[{id:2,branchId:null,nameAr:'عميل',phone:'',creditLimitMinor:200,notes:'',taxNumber:'',commercialReg:'',email:'',address:'',city:'',postalCode:'',buildingNo:'',nationalId:'',active:false,unexpected:[1,{n:'x'}]}],
 sales:[{id:12,date:'2026-01-02',branchId:1,customerId:2,projectId:3,warehouseId:4,invoiceNumber:'S1',taxInclusive:true,lines:[{itemId:11,warehouseId:4,nameAr:'صنف',qty:1.25,unitPriceMinor:456,unitCostMinor:123,discountPercent:0,soldByWeight:true,oldEvidence:{x:1}}],totals:{totalMinor:570}}],
 purchases:[{id:13,date:'2026-01-03',branchId:1,supplierId:0,warehouseId:4,invoiceNumber:'P1',journalEntryId:null,grandTotalMinor:250,lines:[{itemId:11,qty:2,unitPriceMinor:125,expenseShareMinor:0,landedUnitCostMinor:125,serials:['A']}],expenses:[]}],
 projects:[{id:3,branchId:1,clientId:2,code:'P',nameAr:'مشروع',clientName:'عميل',contractValueMinor:12345,retentionPercent:2.5,startDate:'2026-01-01',status:'active',notes:'',finalSettlementId:null,legacyHistory:[{a:1}]}],
})
describe('اختبار تحويل حقول المجالات الثلاثة دون ربط بالإنتاج', () => {
 it('يحافظ على القيم والحقول المجهولة وغياب الاختياري وnull وترتيب السجلات والأقسام', () => {
  const db=database(), original=state();try {
   importCoreDomainDraft(db,JSON.stringify({state:original})); expect(exportCoreDomainDraft(db)).toEqual(original)
   expect(db.prepare('SELECT contract_value_minor,client_id,branch_id FROM domain_projects').get()).toEqual({contract_value_minor:12345,client_id:2,branch_id:1})
  } finally {db.close()}
 })
 it('يستعيد ترتيب مفاتيح السجلات والأسطر من صفوفها ويتعامل مع الدليل القديم',()=>{
  const db=database(),original=state()
  try{
   importCoreDomainDraft(db,JSON.stringify(original))
   expect(hasCoreFieldOrder(db)).toBe(true)
   const restored=exportCoreDomainDraft(db)
   for(const key of Object.keys(original) as (keyof typeof original)[])expect(JSON.stringify(restored[key])).toBe(JSON.stringify(original[key]))
   db.exec("UPDATE domain_customers SET extension_json=json_remove(extension_json,'$.order')")
   expect(hasCoreFieldOrder(db)).toBe(false)
   expect(exportCoreDomainDraft(db)).toEqual(original)
   db.exec("UPDATE domain_customers SET extension_json=json_set(extension_json,'$.order',json('[\"id\"]'))")
   expect(()=>exportCoreDomainDraft(db)).toThrow(/دليل ترتيب/)
  }finally{db.close()}
 })
 it('يرفض علاقة يتيمة ويتراجع عن مجموعات الفرع والعميل والمشروع معاً',()=>{
  const db=database(), original=state();original.projects[0].clientId=999
  try { expect(()=>importCoreDomainDraft(db,JSON.stringify(original))).toThrow();expect(db.prepare('SELECT COUNT(*) n FROM domain_branches').get()).toEqual({n:0});expect(db.prepare('SELECT COUNT(*) n FROM domain_customers').get()).toEqual({n:0}) } finally {db.close()}
 })
 it('يرفض حقل مبلغ غير صحيح وبيانات قديمة مفقودة من دون إسقاط أو تخمين',()=>{
  const db=database(), original=state();original.projects[0].contractValueMinor=2.5
  try {expect(()=>importCoreDomainDraft(db,JSON.stringify(original))).toThrow(/نوع حقل/);expect(db.prepare('SELECT COUNT(*) n FROM domain_branches').get()).toEqual({n:0})} finally {db.close()}
 })
 it('يرفض معرف مكرر وهدفاً سبق شغله',()=>{
  const db=database(),original=state();try {
   original.branches.push({...original.branches[0]});expect(()=>importCoreDomainDraft(db,JSON.stringify(original))).toThrow()
   original.branches.pop();importCoreDomainDraft(db,JSON.stringify(original));expect(()=>importCoreDomainDraft(db,JSON.stringify(original))).toThrow(/ليس فارغاً/)
  } finally {db.close()}
 })
 it('يرفض أي قاعدة ملفية حتى لو كانت فارغة ومفاتيحها الخارجية مفعلة',()=>{
  const db=new Database('');try {db.pragma('foreign_keys=ON');expect(()=>importCoreDomainDraft(db,JSON.stringify(state()))).toThrow(/قاعدة ذاكرة/)} finally {db.close()}
 })
})

it('يرفض نقص دليل الحقول أو تغيير ترتيب السجلات عند استرجاع التصميم',()=>{
 const db=database();try {
  importCoreDomainDraft(db,JSON.stringify(state()))
  db.exec("UPDATE domain_customers SET extension_json='{}'")
  expect(()=>exportCoreDomainDraft(db)).toThrow(/دليل الحقول/)
 } finally {db.close()}
})
it('يرفض أثناء التحويل رقماً مجهولاً لا يمكن تمثيله في JSON دون فقد',()=>{
 const db=database(), input=JSON.stringify(state()).replace('"unexpected":[1,','"unexpected":[1e400,')
 try {expect(()=>importCoreDomainDraft(db,input)).toThrow(/غير مطابقة/);expect(db.prepare('SELECT COUNT(*) n FROM domain_branches').get()).toEqual({n:0})} finally {db.close()}
})

it('تعارض فرع المورد أو المخزن يتراجع عن كل المجالات دون تغيير المصدر',()=>{
 for (const kind of ['supplier','warehouse']) {
  const db=database(), original=state()
  if(kind==='supplier') original.suppliers[0].branchId=999
  else original.warehouses[0].branchId=999
  try {expect(()=>importCoreDomainDraft(db,JSON.stringify(original))).toThrow();for(const table of ['domain_branches','domain_customers','domain_projects','domain_suppliers','domain_warehouses']) expect(db.prepare(`SELECT COUNT(*) n FROM ${table}`).get()).toEqual({n:0})} finally {db.close()}
 }
})

it('يرفض فرعاً يشير إلى مستودع مفقود ويتراجع حتى مع اكتمال بقية المجالات',()=>{
 const db=database(),original=state();original.branches[0].warehouseId=999
 try {expect(()=>importCoreDomainDraft(db,JSON.stringify(original))).toThrow();expect(db.prepare('SELECT COUNT(*) n FROM domain_warehouses').get()).toEqual({n:0})} finally {db.close()}
})
it('يمنع حذف مستودع يستخدمه فرع',()=>{
 const db=database();try {db.exec(branch);expect(()=>db.exec('DELETE FROM domain_warehouses WHERE id=5')).toThrow();expect(db.prepare('SELECT COUNT(*) n FROM domain_warehouses').get()).toEqual({n:1})} finally {db.close()}
})

it('يتراجع تحويل الأصناف عن جميع المجموعات إذا كان المستودع غير موجود',()=>{
 const db=database(),original=state();original.items[0].warehouseId=999
 try {expect(()=>importCoreDomainDraft(db,JSON.stringify(original))).toThrow();expect(db.prepare('SELECT COUNT(*) n FROM domain_items').get()).toEqual({n:0});expect(db.prepare('SELECT COUNT(*) n FROM domain_branches').get()).toEqual({n:0})}finally{db.close()}
})

it('يرفض سطر فاتورة يتيمًا ويتراجع عن الفواتير والأصناف معاً',()=>{
 const db=database(),original=state();original.sales[0].lines[0].itemId=999
 try{expect(()=>importCoreDomainDraft(db,JSON.stringify(original))).toThrow();for(const t of ['domain_sales','domain_items','domain_branches']) expect(db.prepare(`SELECT COUNT(*) n FROM ${t}`).get()).toEqual({n:0})}finally{db.close()}
})
it('يكتشف فقد أو تلاعب ترتيب أسطر المستند بدل استعادتها بصمت',()=>{
 const db=database();try{importCoreDomainDraft(db,JSON.stringify(state()));db.exec('UPDATE domain_sale_lines SET position=3');expect(()=>exportCoreDomainDraft(db)).toThrow(/ترتيب أسطر/)}finally{db.close()}
})

it('يكشف فقد آخر سطر أو قسم في المسودة باستخدام دليل العدد',()=>{
 for(const sql of ['DELETE FROM domain_sale_lines WHERE document_id=12','DELETE FROM domain_branch_modules WHERE branch_id=1 AND position=1']) {
  const db=database();try{importCoreDomainDraft(db,JSON.stringify(state()));db.exec(sql);expect(()=>exportCoreDomainDraft(db)).toThrow(/عدد/)}finally{db.close()}
 }
})

it('يكشف فقد آخر سجل مجموعة أو دليل مجموعتها دون استرجاع لقطة منقوصة',()=>{
 for(const sql of ["DELETE FROM domain_purchase_lines WHERE document_id=13; DELETE FROM domain_purchases WHERE id=13", "DELETE FROM domain_core_manifest WHERE collection='suppliers'"]) {
  const db=database();try{importCoreDomainDraft(db,JSON.stringify(state()));db.exec(sql);expect(()=>exportCoreDomainDraft(db)).toThrow(/دليل/)}finally{db.close()}
 }
})

import { coreDraftKnownFieldGroups } from '../desktop/sqlite/design/core-domain-codec.ts'
import ts from 'typescript'
import { fileURLToPath } from 'node:url'
it('يحصي كل حقل حالي لمجالات النواة وأسطُر الفواتير في عمود أو امتداد معلن',()=>{
 const path=fileURLToPath(new URL('../src/data/repo.ts',import.meta.url))
 const program=ts.createProgram([path],{noEmit:true,allowImportingTsExtensions:true,target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,moduleResolution:ts.ModuleResolutionKind.Bundler,skipLibCheck:true,jsx:ts.JsxEmit.ReactJSX})
 const checker=program.getTypeChecker(),source=program.getSourceFile(path)
 const state=source?.statements.find(node=>ts.isInterfaceDeclaration(node)&&node.name.text==='DataState')
 if(!source||!state||!ts.isInterfaceDeclaration(state))throw new Error('مخزن البيانات مفقود')
 const groups=coreDraftKnownFieldGroups()
 for(const group of ['branches','warehouses','customers','suppliers','items','projects','sales','purchases']) {
  const member=state.members.find(node=>ts.isPropertySignature(node)&&node.name.getText(source)===group)
  if(!member)throw new Error(`مجموعة مفقودة: ${group}`)
  const rowType=checker.getTypeArguments(checker.getTypeAtLocation(member) as ts.TypeReference)[0]
  if(!rowType)throw new Error(`نوع قائمة غير صالح: ${group}`)
  const verify=(key:string,type:ts.Type)=>{
   const entry=groups[key],all=[...entry.columns,...entry.special,...entry.extra]
   expect(new Set(all).size).toBe(all.length)
   expect(all.filter(field=>!entry.legacy.includes(field)).sort()).toEqual(checker.getPropertiesOfType(type).map(property=>property.name).sort())
   expect(entry.legacy.every(field=>entry.columns.includes(field))).toBe(true)
  }
  verify(group,rowType)
  if(group==='sales'||group==='purchases'){
   const lines=checker.getPropertyOfType(rowType,'lines');if(!lines||!lines.valueDeclaration)throw new Error('الأسطر مفقودة')
   const lineType=checker.getTypeArguments(checker.getTypeOfSymbolAtLocation(lines,lines.valueDeclaration) as ts.TypeReference)[0]
   if(!lineType)throw new Error('نوع الأسطر غير صالح')
   verify(`${group}Lines`,lineType)
  }
 }
})
