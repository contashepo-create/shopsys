import { describe, expect, it } from 'vitest'
import Database from 'better-sqlite3'
import { createCipheriv, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ShopsysDatabase } from '../desktop/sqlite/storage.ts'
import { createOptionalUnifiedDomainSql } from '../desktop/sqlite/optionalUnifiedDomainSql.ts'
import { populateOptionalUnifiedDomain } from '../desktop/sqlite/optionalUnifiedDomainUpgrade.ts'
import { readVerifiedUnifiedState } from '../desktop/sqlite/unifiedDomainReader.ts'
import {
  applyBoqAddExplicit,
  applyBoqUpdateExplicit,
  normalizeBoqAddCommand,
  normalizeBoqUpdateCommand,
  type BoqAddCommandInput,
  type BoqUpdateCommandInput,
} from '../desktop/sqlite/boqCommand.ts'

function encryptSnapshot(plain: string, key: Buffer): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const bytes = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return `enc:v1:${iv.toString('base64url')}:${Buffer.concat([bytes, cipher.getAuthTag()]).toString('base64url')}`
}

const ownerSession={userId:1,roleId:'owner',branchId:null,employeeId:null}
function boqAddInput(overrides: Partial<BoqAddCommandInput>={}):BoqAddCommandInput{
  return {
    projectId:1,
    code:'1-1',
    descriptionAr:'بند وصف',
    unit:'م2',
    qty:10,
    unitPriceMinor:100,
    idempotencyKey:'boq-add-1',
    session:ownerSession,
    expectedAppRevision:4,
    expectedDataRevision:4,
    ...overrides,
  }
}
function boqUpdateInput(overrides: Partial<BoqUpdateCommandInput>={}):BoqUpdateCommandInput{
  return {
    boqItemId:1,
    changes:{qty:12},
    idempotencyKey:'boq-update-1',
    session:ownerSession,
    expectedAppRevision:4,
    expectedDataRevision:4,
    ...overrides,
  }
}

/** قاعدة ذاكرة بمخطط المجال الأساسي والمشروع والبند والأدلة، بدون شجرة حالة. */
function memoryDb(){
  const db=new Database(':memory:')
  db.pragma('foreign_keys=ON')
  db.exec(`
    CREATE TABLE domain_migration_info (id INTEGER PRIMARY KEY CHECK(id=1),app_revision INTEGER NOT NULL,data_revision INTEGER NOT NULL,stale INTEGER NOT NULL CHECK(stale IN (0,1)));
    INSERT INTO domain_migration_info VALUES(1,4,4,0);
    CREATE TABLE domain_projects (id INTEGER PRIMARY KEY,branch_id INTEGER,status TEXT NOT NULL,operational_status TEXT,extension_json TEXT NOT NULL);
    INSERT INTO domain_projects VALUES(1,1,'active','running','{}');
    CREATE TABLE domain_boq_items (id INTEGER PRIMARY KEY,position INTEGER NOT NULL UNIQUE CHECK(position>=0),project_id INTEGER NOT NULL,section_utf16 BLOB,code_utf16 BLOB NOT NULL,name_utf16 BLOB,notes_utf16 BLOB,description_utf16 BLOB NOT NULL,unit_utf16 BLOB NOT NULL,quantity REAL NOT NULL,unit_price_minor INTEGER NOT NULL,est_cost_minor INTEGER NOT NULL,progress_percent REAL NOT NULL,keys_json TEXT NOT NULL,extension_json TEXT NOT NULL);
    INSERT INTO domain_boq_items VALUES(1,0,1,NULL,x'31002D003100',NULL,NULL,x'0000',x'0000',10.0,100,50,0.0,'["id","projectId","code","descriptionAr","unit","qty","unitPriceMinor","estCostMinor","progressPercent"]','{}');
    CREATE TABLE domain_boq_manifest (id INTEGER PRIMARY KEY CHECK(id=1),row_count INTEGER NOT NULL CHECK(row_count>=0));
    INSERT INTO domain_boq_manifest VALUES(1,1);
    CREATE TABLE domain_boq_quantity_changes (boq_item_id INTEGER PRIMARY KEY,order_id INTEGER NOT NULL,original_boq_item_id INTEGER NOT NULL,keys_json TEXT NOT NULL,extension_json TEXT NOT NULL);
    CREATE TABLE domain_project_extracts (id INTEGER PRIMARY KEY,project_id INTEGER NOT NULL,is_final INTEGER NOT NULL CHECK(is_final IN (0,1)));
    CREATE TABLE domain_project_survey_lines (survey_id INTEGER NOT NULL,position INTEGER NOT NULL,boq_item_id INTEGER NOT NULL,PRIMARY KEY(survey_id,position));
    CREATE TABLE domain_project_extract_lines (extract_id INTEGER NOT NULL,position INTEGER NOT NULL,boq_item_id INTEGER NOT NULL,PRIMARY KEY(extract_id,position));
  `)
  return db
}

const verifiedOwner={userId:1,roleId:'owner',branchId:null,employeeId:null,branchScopeId:null,fiscalYears:[]}

describe('تطبيع أمر إضافة بند الكميات (المرحلة 3.6)',()=>{
 it('يقبل المدخلات المحددة',()=>{
  const c=normalizeBoqAddCommand(boqAddInput({estCostMinor:20}))
  expect(c.projectId).toBe(1)
  expect(c.code).toBe('1-1')
  expect(c.estCostMinor).toBe(20)
  expect(c.expectedDataRevision).toBe(4)
 })
 it('يرفض المدخلات غير الصالحة',()=>{
  expect(()=>normalizeBoqAddCommand(boqAddInput({projectId:0}))).toThrow(/معرف المشروع/)
  expect(()=>normalizeBoqAddCommand(boqAddInput({code:''}))).toThrow(/ترقيم البند/)
  expect(()=>normalizeBoqAddCommand(boqAddInput({qty:0}))).toThrow(/كمية البند/)
  expect(()=>normalizeBoqAddCommand(boqAddInput({unitPriceMinor:-1}))).toThrow(/سعر الوحدة/)
  expect(()=>normalizeBoqAddCommand(boqAddInput({estCostMinor:-1}))).toThrow(/التكلفة التقديرية/)
  expect(()=>normalizeBoqAddCommand(boqAddInput({idempotencyKey:''}))).toThrow(/مفتاح إعادة المحاولة/)
  expect(()=>normalizeBoqAddCommand(boqAddInput({expectedDataRevision:-1}))).toThrow(/المراجعة المتوقعة/)
 })
})

describe('تطبيق أمر إضافة بند الكميات في معاملة واحدة (المرحلة 3.6)',()=>{
 it('يكتب البند ويرفع الدليل والمراجعة',()=>{
  const db=memoryDb()
  const c=normalizeBoqAddCommand(boqAddInput({code:'2-3',nameAr:'اسم',notes:'ملاحظة',estCostMinor:30}))
  const result=db.transaction(()=>applyBoqAddExplicit(db,c,verifiedOwner))()
  expect(result).toMatchObject({id:2,projectId:1,code:'2-3',qty:10,unitPriceMinor:100,estCostMinor:30,progressPercent:0,dataRevision:5,replayed:false})
  const row=db.prepare('SELECT * FROM domain_boq_items WHERE id=2').get() as Record<string,unknown>
  expect(row).toMatchObject({id:2,position:1,project_id:1,quantity:10,unit_price_minor:100,est_cost_minor:30,progress_percent:0})
  expect(row.code_utf16).toEqual(Buffer.from('2-3','utf16le'))
  expect(row.name_utf16).toEqual(Buffer.from('اسم','utf16le'))
  expect(row.notes_utf16).toEqual(Buffer.from('ملاحظة','utf16le'))
  expect(db.prepare('SELECT row_count FROM domain_boq_manifest WHERE id=1').get()).toEqual({row_count:2})
  expect(db.prepare('SELECT data_revision FROM domain_migration_info WHERE id=1').get()).toEqual({data_revision:5})
  db.close()
 })
 it('يرفض بنداً في مشروع مقفّل أو غير جارٍ',()=>{
  const db=memoryDb()
  db.prepare('UPDATE domain_projects SET operational_status=? WHERE id=1').run('paused')
  expect(()=>db.transaction(()=>applyBoqAddExplicit(db,normalizeBoqAddCommand(boqAddInput()),verifiedOwner))()).toThrow(/غير جارٍ أو مقفل/)
  db.prepare('UPDATE domain_projects SET operational_status=? WHERE id=1').run('running')
  db.prepare('INSERT INTO domain_project_extracts VALUES(1,1,1)').run()
  expect(()=>db.transaction(()=>applyBoqAddExplicit(db,normalizeBoqAddCommand(boqAddInput()),verifiedOwner))()).toThrow(/مستخلص ختامي/)
  db.close()
 })
 it('يرفض بنداً بكمية أو سعر غير صالح',()=>{
  const db=memoryDb()
  expect(()=>db.transaction(()=>applyBoqAddExplicit(db,normalizeBoqAddCommand(boqAddInput({qty:0})),verifiedOwner))()).toThrow(/كمية البند/)
  db.close()
 })
})

describe('تطبيق أمر تعديل بند الكميات في معاملة واحدة (المرحلة 3.6)',()=>{
 it('يحدد البند ويشترط الحالة ويعيّن القيم',()=>{
  const db=memoryDb()
  const c=normalizeBoqUpdateCommand(boqUpdateInput({changes:{qty:12,descriptionAr:'وصف جديد'}}))
  const result=db.transaction(()=>applyBoqUpdateExplicit(db,c,verifiedOwner))()
  expect(result).toMatchObject({id:1,qty:12,descriptionAr:'وصف جديد',dataRevision:5,replayed:false})
  const row=db.prepare('SELECT * FROM domain_boq_items WHERE id=1').get() as Record<string,unknown>
  expect(row).toMatchObject({id:1,quantity:12,description_utf16:Buffer.from('وصف جديد','utf16le')})
  expect(db.prepare('SELECT data_revision FROM domain_migration_info WHERE id=1').get()).toEqual({data_revision:5})
  db.close()
 })
 it('يرفض تعديل الكمية على بند منفّذ أو مرتبط بمستخلص',()=>{
  const db=memoryDb()
  db.prepare('UPDATE domain_boq_items SET progress_percent=50 WHERE id=1').run()
  expect(()=>db.transaction(()=>applyBoqUpdateExplicit(db,normalizeBoqUpdateCommand(boqUpdateInput({changes:{qty:12}})),verifiedOwner))()).toThrow(/منفَّذ/)
  db.close()
 })
 it('يرفض تعديل الكمية على بند مرتبط بحصر محفوظ',()=>{
  const db=memoryDb()
  db.prepare('INSERT INTO domain_project_survey_lines VALUES(1,0,1)').run()
  expect(()=>db.transaction(()=>applyBoqUpdateExplicit(db,normalizeBoqUpdateCommand(boqUpdateInput({changes:{qty:12}})),verifiedOwner))()).toThrow(/حصر محفوظ/)
  db.close()
 })
})

describe('ربط التخزين بأوامر إضافة وتعديل بند الكميات (المرحلة 3.6)',()=>{
 function fixture(){
  const dir=mkdtempSync(join(tmpdir(),'boq-command-'))
  const dataState={
    branches:[{id:1,nameAr:'رئيسي',isMain:true,warehouseId:1,treasuryCode:'1101',active:true,address:'',phone:'',managerName:'',customModulesMode:'all',activityId:null,enabledModules:[]}],
    warehouses:[{id:1,nameAr:'مستودع',isMain:true,branchId:null}],
    customers:[{id:1,branchId:1,nameAr:'عميل',phone:'',creditLimitMinor:0,notes:'',taxNumber:'',commercialReg:'',email:'',address:'',city:'',postalCode:'',buildingNo:'',nationalId:'',active:true,priceListId:null,loyaltyPoints:0,customerType:'',contactPerson:'',contactRole:'',contactPhone:'',contactEmail:''}],
    suppliers:[],items:[],sales:[],purchases:[],journal:[],stockMoves:[],batches:[],serials:[],variantStocks:[],
    projectExtracts:[],projectCosts:[],retentionReleases:[],clientAdvances:[],clientAdvanceRefunds:[],
    dailyWorkers:[],dailyWorkRecords:[],
    boqItems:[],projectSurveys:[],vouchers:[],bonds:[],
    rentalInvoices:[],quotations:[],customRoles:[],
    appUsers:[{id:1,nameAr:'المالك',roleId:'owner',pinHash:'',active:true,branchId:null,employeeId:null}],
    currentUserId:1,
    projects:[{id:1,branchId:1,clientId:1,code:'P-0001',nameAr:'مشروع',clientName:'عميل',contractValueMinor:0,retentionPercent:0,startDate:'2026-01-01',status:'active',operationalStatus:'running',finalSettlementId:null,notes:'',contractNumber:'',location:'',expectedEndDate:'',managerEmployeeId:null,actualHandoverDate:null,defectsLiabilityMonths:null,revenueRecognition:null}],
    projectTasks:[],
  }
  const appState={fiscalYears:[],einvoice:{enabled:false,taxNumber:'',address:'',printZatcaQr:false},baseEinvoice:{enabled:false,taxNumber:'',address:'',printZatcaQr:false}}
  return {dir,dataState,appState}
 }
 async function opened(key?:Buffer){
  const x=fixture()
  const database=await ShopsysDatabase.open(join(x.dir,'data.sqlite'),{backupsDir:join(x.dir,'backups'),deviceId:'test'})
  const put=database.raw.prepare('INSERT INTO snapshots(store_name,revision,payload_json,origin_device,origin_branch,updated_at) VALUES(?,?,?,?,?,?)')
  const dataPayload=JSON.stringify({state:x.dataState,version:0})
  put.run('shopsys-data',4,key?encryptSnapshot(dataPayload,key):dataPayload,'test','','2026')
  put.run('shopsys-app',4,JSON.stringify({state:x.appState,version:0}),'test','','2026')
  await database.migrateUnifiedSnapshots(key)
  const roots=readVerifiedUnifiedState(database.raw,key).roots
  database.raw.transaction(()=>{
    createOptionalUnifiedDomainSql(database.raw)
    populateOptionalUnifiedDomain(database.raw,roots)
  }).immediate()
  return {...x,database,dataPayload,close(){database.close();rmSync(x.dir,{recursive:true,force:true})}}
 }
 it('يضيف بند الكميات عبر الحفظ ويرفع المراجعة',async()=>{
  const x=await opened()
  try{
   const updated=JSON.parse(JSON.stringify({state:x.dataState,version:0}))
   updated.state.boqItems=[{id:1,projectId:1,sectionId:null,code:'1-1',descriptionAr:'بند وصف',unit:'م2',qty:10,unitPriceMinor:100,estCostMinor:0,progressPercent:0}]
   const payload=JSON.stringify(updated)
   const result=x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-data',expectedRevision:4,payloadJson:payload,idempotencyKey:'boq-add-save',boqAddCommand:boqAddInput({estCostMinor:0})})
   expect(result.revision).toBe(5)
   expect(x.database.raw.prepare('SELECT code_utf16 FROM domain_boq_items WHERE id=1').get()).toEqual({code_utf16:Buffer.from('1-1','utf16le')})
   const retry=x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-data',expectedRevision:4,payloadJson:payload,idempotencyKey:'boq-add-save',boqAddCommand:boqAddInput({estCostMinor:0})})
   expect(retry.replayed).toBe(true)
   expect(retry.revision).toBe(5)
  }finally{x.close()}
 })
 it('يُعدّل بند الكميات عبر الحفظ ويرفع المراجعة',async()=>{
  const x=await opened()
  try{
   // يُضاف بند أولاً عبر أمر صريح، ثم يُعدَّل في حفظ لاحق.
   const added=JSON.parse(JSON.stringify({state:x.dataState,version:0}))
   added.state.boqItems=[{id:1,projectId:1,sectionId:null,code:'1-1',descriptionAr:'بند وصف',unit:'م2',qty:10,unitPriceMinor:100,estCostMinor:0,progressPercent:0}]
   x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-data',expectedRevision:4,payloadJson:JSON.stringify(added),idempotencyKey:'boq-add-before-update',boqAddCommand:boqAddInput({estCostMinor:0})})
   const updated=JSON.parse(JSON.stringify({state:x.dataState,version:0}))
   updated.state.boqItems=[{id:1,projectId:1,sectionId:null,code:'1-1',descriptionAr:'بند وصف معدّل',unit:'م2',qty:12,unitPriceMinor:100,estCostMinor:0,progressPercent:0}]
   const result=x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-data',expectedRevision:5,payloadJson:JSON.stringify(updated),idempotencyKey:'boq-update-save',boqUpdateCommand:boqUpdateInput({boqItemId:1,changes:{qty:12,descriptionAr:'بند وصف معدّل'},expectedDataRevision:5,expectedAppRevision:4})})
   expect(result.revision).toBe(6)
   expect(x.database.raw.prepare('SELECT quantity FROM domain_boq_items WHERE id=1').get()).toEqual({quantity:12})
  }finally{x.close()}
 })
})
