// @vitest-environment node
import { readFileSync } from 'node:fs'
import Database from 'better-sqlite3'
import { describe,expect,it } from 'vitest'
import { importUnifiedDomainDraft,exportUnifiedDomainDraft } from '../desktop/sqlite/design/unified-domain-codec.ts'
import { verifyUnifiedMigrationEvidence } from '../desktop/sqlite/design/unified-migration-verification.ts'
type Store='shopsys-data'|'shopsys-app'
const inventory=JSON.parse(readFileSync(new URL('../../docs/جرد-حقول-مخازن-البيانات.json',import.meta.url),'utf8')) as {stores:{store:Store;fields:{key:string;type:string;disposition:string}[]}[]}
const ddl=['core-domain-draft.sql','accounting-domain-draft.sql','inventory-domain-draft.sql','project-finance-domain-draft.sql','state-tree-domain.sql','embedded-asset-domain.sql','ownership-domain.sql','business-access-domain.sql','journal-line-branch-history.sql'].map(name=>readFileSync(new URL(`../desktop/sqlite/design/${name}`,import.meta.url),'utf8'))
function memory(){const db=new Database(':memory:');db.pragma('foreign_keys=ON');for(const sql of ddl)db.exec(sql);return db}
function snapshots():Record<Store,string>{
 const states={} as Record<Store,Record<string,unknown>>
 for(const store of inventory.stores){const state:Record<string,unknown>={};for(const field of store.fields)if(field.disposition!=='session-only')state[field.key]=field.type.includes('[]')?[]:null;states[store.store]=state}
 Object.assign(states['shopsys-data'],{
  branches:[{id:1,nameAr:'فرع',isMain:true,warehouseId:2,treasuryCode:'1101',active:true,enabledModules:['sales']}],warehouses:[{id:2,nameAr:'مخزن',isMain:true,branchId:1}],
  customers:[{id:3,nameAr:'عميل',phone:'',creditLimitMinor:100,notes:'',taxNumber:'',commercialReg:'',email:'',address:'',city:'',postalCode:'',buildingNo:'',nationalId:''}],
  suppliers:[{id:4,nameAr:'مورد',phone:'',notes:'',taxNumber:'',commercialReg:'',email:'',address:'',city:'',postalCode:'',buildingNo:'',nationalId:''}],
  items:[{id:5,nameAr:'صنف',branchId:1,warehouseId:2,stockQty:1.25}],
  projects:[{id:6,branchId:1,clientId:3,code:'P',nameAr:'مشروع',clientName:'عميل',contractValueMinor:1000,retentionPercent:5,startDate:'2026-01-01',status:'active',notes:''}],
  sales:[{id:7,branchId:1,customerId:3,warehouseId:2,date:'2026-01-01',lines:[{itemId:5,warehouseId:2,qty:1.25,unitPriceMinor:100}],totals:{totalMinor:125}}],
  purchases:[{id:8,branchId:1,supplierId:0,warehouseId:2,date:'2026-01-01',lines:[{itemId:5,qty:1.25,unitPriceMinor:100}]}],
  journal:[{id:9,branchId:1,entryNumber:1,date:'2026-01-01',description:'قيد',sourceType:'manual',sourceId:null,createdBy:'مالك',createdAt:'2026-01-01',reversedByEntryId:null,reversesEntryId:null,lines:[{accountCode:'1101',debit:100,credit:0,branchId:101},{accountCode:'3101',debit:0,credit:100,branchId:null}]}],
  stockMoves:[{id:10,itemId:5,date:'2026-01-01',qtyDelta:1.25,balanceAfter:1.25,reason:'افتتاحي',docType:'opening',docId:0,byUser:'مالك'}],batches:[],serials:[],variantStocks:[],
  projectExtracts:[{id:11,projectId:6,journalEntryId:9,extractNumber:'EX',date:'2026-01-01',description:'مستخلص',payment:'credit',totals:{grossMinor:100,vatMinor:15,retentionMinor:5,dueMinor:110}}],
  projectCosts:[],retentionReleases:[],clientAdvances:[],clientAdvanceRefunds:[],
  rentalInvoices:[{id:12,invoiceNumber:'RI-12',contractId:13,date:'2026-01-01',netMinor:100,vatMinor:20,totalMinor:120,journalEntryId:9}],documentFiles:[{id:14,documentId:7,dataUrl:'data:application/pdf;base64,AQID'}],
  appUsers:[{id:15,nameAr:'مالك',roleId:'owner',active:true}],customRoles:[{id:'manager',nameAr:'مدير',permissions:['sales']}],quotations:[{id:16,quoteNumber:'QT-16',kind:'quotation',status:'draft',clientId:3,projectId:null,date:'2026-01-01',validUntil:'2026-02-01',lines:[{qty:1}]}],
  unknownLegacy:{nested:[null,true,false,'\ud800',{unknown:'محفوظ'}]}
 })
 Object.assign(states['shopsys-app'],{einvoice:{enabled:true,taxNumber:'123',address:'عنوان',printZatcaQr:true},baseEinvoice:{enabled:true,taxNumber:'123',address:'عنوان',printZatcaQr:true},fiscalYears:[{id:1,branchId:1,nameAr:'2026',startDate:'2026-01-01',endDate:'2026-12-31',status:'open'}],companySetup:{shopName:'متجر',vatPercent:15},branchBusinessProfiles:{'1':{receipt:{header:'قديم'}}},printAssets:[{id:'a',dataUrl:'data:image/png;base64,AQID'}]})
 return {'shopsys-data':JSON.stringify({state:states['shopsys-data'],version:3}),'shopsys-app':JSON.stringify({state:states['shopsys-app'],version:1})}
}
describe('تركيب تصميم اللقطتين كاملاً في ذاكرة SQLite',()=>{
 it('يعيد كل مفاتيح المخزنين وحقول المجالات الممثلة والمرفقات المضمنة دون إسقاط',()=>{
  const db=memory(),raw=snapshots();try{
   importUnifiedDomainDraft(db,raw);const result=exportUnifiedDomainDraft(db)
   for(const store of ['shopsys-data','shopsys-app'] as const)expect(JSON.parse(JSON.stringify(result[store]))).toEqual(JSON.parse(raw[store]))
   expect(db.pragma('foreign_key_check')).toEqual([])
   expect(db.prepare('SELECT entry_id,line_position,presence,branch_id FROM domain_journal_line_branch_history ORDER BY entry_id,line_position').all()).toEqual([{entry_id:9,line_position:0,presence:2,branch_id:101},{entry_id:9,line_position:1,presence:1,branch_id:null}])
  }finally{db.close()}
 })
 it('يركب سجلات اليومية وتخصيصاتها من الجداول الإضافية عند توفر تصميمها',()=>{
  const db=memory(),raw=snapshots(),data=JSON.parse(raw['shopsys-data'])
  data.state.dailyWorkers=[{id:1,nameAr:'عامل',phone:'',dailyWageMinor:20000,active:true}]
  data.state.dailyWorkRecords=[{id:2,workerId:1,projectId:6,date:'2026-01-01',days:1,wageMinor:15000,settled:false,settlementId:null,payments:[{entryId:9,amountMinor:5000}]}]
  raw['shopsys-data']=JSON.stringify(data)
  try{
   db.exec(readFileSync(new URL('../desktop/sqlite/design/daily-work-domain.sql',import.meta.url),'utf8'))
   importUnifiedDomainDraft(db,raw)
   expect(JSON.parse(JSON.stringify(exportUnifiedDomainDraft(db)['shopsys-data']))).toEqual(data)
   db.exec('UPDATE domain_daily_work_payments SET amount_minor=6000')
   expect(()=>exportUnifiedDomainDraft(db)).toThrow(/اختلاف/)
  }finally{db.close()}
 })
 it('يركب بنود الكميات من تصميم معزول مع حماية شريحة التغيير والامتداد',()=>{
  const db=memory(),raw=snapshots(),data=JSON.parse(raw['shopsys-data'])
  data.state.boqItems=[{id:20,projectId:6,sectionId:null,code:'1',nameAr:'بند',notes:'ملاحظات',descriptionAr:'وصف',unit:'م',qty:2,unitPriceMinor:100,estCostMinor:50,progressPercent:25,quantityChange:{orderId:40,originalBoqItemId:19,legacy:'قديم'}}]
  raw['shopsys-data']=JSON.stringify(data)
  try{
   db.exec(readFileSync(new URL('../desktop/sqlite/design/boq-domain.sql',import.meta.url),'utf8'))
   importUnifiedDomainDraft(db,raw)
   expect(JSON.parse(JSON.stringify(exportUnifiedDomainDraft(db)['shopsys-data']))).toEqual(data)
   db.exec('DELETE FROM domain_boq_quantity_changes')
   expect(()=>exportUnifiedDomainDraft(db)).toThrow()
  }finally{db.close()}
 })
 it('يركب مراجعات الحصر من الجداول عند وجود تصميمها',()=>{
  const db=memory(),raw=snapshots(),data=JSON.parse(raw['shopsys-data'])
  data.state.projectSurveys=[{id:1,projectId:6,createdAt:'2026-01-01',isFinal:false,lines:[{boqItemId:5,cumulativeQty:200}],revisions:[{revision:1,at:'2026-01-01',by:'مهندس',source:'manual',reason:'',isFinal:false,lines:[{boqItemId:5,cumulativeQty:100}]}]}]
  raw['shopsys-data']=JSON.stringify(data)
  try{
   db.exec(readFileSync(new URL('../desktop/sqlite/design/project-survey-domain.sql',import.meta.url),'utf8'))
   importUnifiedDomainDraft(db,raw)
   expect(JSON.parse(JSON.stringify(exportUnifiedDomainDraft(db)['shopsys-data']))).toEqual(data)
   db.exec('UPDATE domain_project_survey_revision_lines SET cumulative_qty=101')
   expect(()=>exportUnifiedDomainDraft(db)).toThrow(/اختلاف/)
  }finally{db.close()}
 })
 it('يركب السند وتوزيعاته من الجداول عند توفر التصميم',()=>{
  const db=memory(),raw=snapshots(),data=JSON.parse(raw['shopsys-data'])
  data.state.vouchers=[{id:17,voucherNumber:'RV-17',kind:'receipt',date:'2026-01-01',treasury:'1101',counterAccountCode:'1104',amountMinor:100,description:'قبض',journalEntryId:9,allocations:[{docKey:'sale:7',docLabel:'فاتورة',appliedMinor:100}],fx:null}]
  raw['shopsys-data']=JSON.stringify(data)
  try{
   db.exec(readFileSync(new URL('../desktop/sqlite/design/voucher-domain.sql',import.meta.url),'utf8'))
   importUnifiedDomainDraft(db,raw)
   expect(JSON.parse(JSON.stringify(exportUnifiedDomainDraft(db)['shopsys-data']))).toEqual(data)
   db.exec('UPDATE domain_voucher_allocations SET applied_minor=99')
   expect(()=>exportUnifiedDomainDraft(db)).toThrow(/اختلاف/)
  }finally{db.close()}
 })
 it('يركب مهام المشروع المتحققة من صفوفها',()=>{
  const db=memory(),raw=snapshots(),data=JSON.parse(raw['shopsys-data'])
  data.state.projectTasks=[{id:30,projectId:6,nameAr:'تنفيذ',startDate:'2026-01-01',endDate:'2026-02-01',progressPercent:50,status:'in_progress',boqItemId:null}]
  raw['shopsys-data']=JSON.stringify(data)
  try{
   db.exec(readFileSync(new URL('../desktop/sqlite/design/project-task-domain.sql',import.meta.url),'utf8'))
   importUnifiedDomainDraft(db,raw)
   expect(JSON.parse(JSON.stringify(exportUnifiedDomainDraft(db)['shopsys-data']))).toEqual(data)
   db.exec('UPDATE domain_project_tasks SET progress_percent=55')
   expect(()=>exportUnifiedDomainDraft(db)).toThrow(/اختلاف/)
  }finally{db.close()}
 })
 it('يركب خطاب الضمان من صفوفه ويفشل عند تغير المبلغ',()=>{
  const db=memory(),raw=snapshots(),data=JSON.parse(raw['shopsys-data'])
  data.state.bonds=[{id:31,projectId:6,bondNumber:'B-31',type:'performance',beneficiary:'جهة',amountMinor:1000,marginMinor:100,feesMinor:10,bank:'1102',issueDate:'2026-01-01',expiryDate:'2027-01-01',status:'active',issueEntryId:9,settleEntryId:null}]
  raw['shopsys-data']=JSON.stringify(data)
  try{
   db.exec(readFileSync(new URL('../desktop/sqlite/design/bond-domain.sql',import.meta.url),'utf8'))
   importUnifiedDomainDraft(db,raw)
   expect(JSON.parse(JSON.stringify(exportUnifiedDomainDraft(db)['shopsys-data']))).toEqual(data)
   db.exec('UPDATE domain_bonds SET amount_minor=999')
   expect(()=>exportUnifiedDomainDraft(db)).toThrow(/اختلاف/)
  }finally{db.close()}
 })
 it('يرفض مخطط اليومية الجزئي قبل نشر نتيجة تركيب',()=>{
  const db=memory();try{
   db.exec('CREATE TABLE domain_daily_workers(id INTEGER PRIMARY KEY)')
   expect(()=>importUnifiedDomainDraft(db,snapshots())).toThrow(/مخطط اليومية غير مكتمل/)
   expect(db.prepare('SELECT COUNT(*) n FROM domain_state_tree_nodes').get()).toEqual({n:0})
  }finally{db.close()}
 })
 it('يميّز فرع السطر الغائب وnull والرقم التاريخي، ويرفض قيمة غير قابلة للتمثيل',()=>{
  for(const value of ['absent',null,101,'invalid'] as const){
   const raw=snapshots(),data=JSON.parse(raw['shopsys-data']);if(value==='absent')delete data.state.journal[0].lines[0].branchId;else data.state.journal[0].lines[0].branchId=value;raw['shopsys-data']=JSON.stringify(data);const db=memory()
   try {if(value==='invalid'){expect(()=>importUnifiedDomainDraft(db,raw)).toThrow();expect(db.prepare('SELECT count(*) n FROM domain_state_tree_nodes').get()).toEqual({n:0})}else{importUnifiedDomainDraft(db,raw);expect(db.prepare('SELECT presence,branch_id FROM domain_journal_line_branch_history WHERE entry_id=9 AND line_position=0').get()).toEqual({presence:value==='absent'?0:value===null?1:2,branch_id:typeof value==='number'?value:null})}}finally{db.close()}
  }
 })
 it('يرفض فساد فهارس الإيجار والصلاحيات والضريبة',()=>{
  for(const sql of ["UPDATE domain_rental_invoice_index SET vat_minor=999", "UPDATE domain_app_user_index SET active=0", "DELETE FROM domain_quotation_index", "UPDATE domain_tax_config_index SET enabled=0 WHERE field_name='einvoice'", "UPDATE domain_custom_role_index SET branch_id=44", "UPDATE domain_journal_line_branch_history SET branch_id=102 WHERE presence=2"]){const db=memory();try{importUnifiedDomainDraft(db,snapshots());db.exec(sql);expect(()=>exportUnifiedDomainDraft(db)).toThrow()}finally{db.close()}}
 })
 it('يرجع كل المخطط عند فشل فهرسة مستند غير صالح',()=>{
  const raw=snapshots(),bad=JSON.parse(raw['shopsys-data']);bad.state.rentalInvoices[0].vatMinor='not-a-number';raw['shopsys-data']=JSON.stringify(bad);const db=memory()
  try{expect(()=>importUnifiedDomainDraft(db,raw)).toThrow();expect(db.prepare('SELECT COUNT(*) n FROM domain_state_tree_nodes').get()).toEqual({n:0});expect(db.prepare('SELECT COUNT(*) n FROM domain_rental_invoice_index').get()).toEqual({n:0})}finally{db.close()}
 })
 it('يرفض التحقق المستقل اختلاف العدد أو أرصدة القيود أو كمية المخزون',()=>{
  for(const sql of ["DELETE FROM domain_sale_lines; DELETE FROM domain_sales","UPDATE domain_journal_lines SET debit=101 WHERE entry_id=9 AND position=0","UPDATE domain_items SET stock_qty=8 WHERE id=5"]){
   const db=memory(),raw=snapshots(),data=JSON.parse(raw['shopsys-data']).state,app=JSON.parse(raw['shopsys-app']).state
   try{importUnifiedDomainDraft(db,raw);db.exec(sql);expect(()=>verifyUnifiedMigrationEvidence(db,data,app)).toThrow()}finally{db.close()}
  }
 })
 it('يرفض مرجعاً مؤجلاً غير موجود قبل الالتزام ويرجع المعاملة',()=>{
  const db=memory(),raw=snapshots(),data=JSON.parse(raw['shopsys-data']).state,app=JSON.parse(raw['shopsys-app']).state
  try{importUnifiedDomainDraft(db,raw);expect(()=>db.transaction(()=>{db.exec('UPDATE domain_stock_moves SET item_id=999 WHERE id=10');verifyUnifiedMigrationEvidence(db,data,app)})()).toThrow(/مراجع/);expect(db.prepare('SELECT item_id FROM domain_stock_moves WHERE id=10').get()).toEqual({item_id:5})}finally{db.close()}
 })
 it('يرفض اختلاف عمود عن شجرة القيم بدلاً من تأكيد حالة متناقضة',()=>{
  const db=memory();try{importUnifiedDomainDraft(db,snapshots());db.exec("UPDATE domain_items SET name_ar='مختلف' WHERE id=5");expect(()=>exportUnifiedDomainDraft(db)).toThrow(/اختلاف/)}finally{db.close()}
 })
 it('يرجع الشجرة والمجالات كلها إذا تعذرت علاقة مشروع أو بيانات لقطة',()=>{
  const db=memory(),raw=snapshots(),data=JSON.parse(raw['shopsys-data']);data.state.projectExtracts[0].projectId=999;raw['shopsys-data']=JSON.stringify(data)
  try{expect(()=>importUnifiedDomainDraft(db,raw)).toThrow();for(const table of ['domain_state_tree_nodes','domain_state_tree_manifest','domain_core_manifest','domain_journal_entries','domain_inventory_manifest','domain_project_finance_manifest'])expect(db.prepare(`SELECT COUNT(*) n FROM ${table}`).get()).toEqual({n:0})}finally{db.close()}
 })
})
