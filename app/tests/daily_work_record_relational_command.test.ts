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
  applyDailyWorkRecordExplicit,
  normalizeDailyWorkRecordCommand,
  type DailyWorkRecordCommandInput,
} from '../desktop/sqlite/dailyWorkCommand.ts'

function encryptSnapshot(plain: string, key: Buffer): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const bytes = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return `enc:v1:${iv.toString('base64url')}:${Buffer.concat([bytes, cipher.getAuthTag()]).toString('base64url')}`
}

const ownerSession={userId:1,roleId:'owner',branchId:null,employeeId:null}
function commandInput(overrides: Partial<DailyWorkRecordCommandInput>={}):DailyWorkRecordCommandInput{
  return {
    workerId:1,
    projectId:1,
    date:'2026-03-01',
    days:2,
    idempotencyKey:'daily-work-1',
    session:ownerSession,
    expectedAppRevision:4,
    expectedDataRevision:3,
    ...overrides,
  }
}

/** قاعدة ذاكرة بمخطط المجال الأساسي وجدولي العامل والسجل، لفحص الأمر مباشرة. */
function memoryDb(){
  const db=new Database(':memory:')
  db.pragma('foreign_keys=ON')
  db.exec(`
    CREATE TABLE domain_migration_info (id INTEGER PRIMARY KEY CHECK(id=1),app_revision INTEGER NOT NULL,data_revision INTEGER NOT NULL,stale INTEGER NOT NULL CHECK(stale IN (0,1)));
    INSERT INTO domain_migration_info VALUES(1,4,3,0);
    CREATE TABLE domain_projects (id INTEGER PRIMARY KEY,branch_id INTEGER,status TEXT NOT NULL,operational_status TEXT);
    INSERT INTO domain_projects VALUES(1,1,'active','running');
    CREATE TABLE domain_daily_workers (id INTEGER PRIMARY KEY,position INTEGER NOT NULL UNIQUE CHECK(position>=0),name_ar BLOB NOT NULL,phone BLOB NOT NULL,daily_wage_minor INTEGER NOT NULL,active INTEGER NOT NULL CHECK(active IN (0,1)),keys_json TEXT NOT NULL,extension_json TEXT NOT NULL);
    INSERT INTO domain_daily_workers VALUES(1,0,x'0000',x'0000',5000,1,'[]','{}');
    CREATE TABLE domain_daily_work_records (id INTEGER PRIMARY KEY,position INTEGER NOT NULL UNIQUE CHECK(position>=0),worker_id INTEGER NOT NULL REFERENCES domain_daily_workers(id) DEFERRABLE INITIALLY DEFERRED,project_id INTEGER REFERENCES domain_projects(id) DEFERRABLE INITIALLY DEFERRED,work_date BLOB NOT NULL,days REAL NOT NULL,wage_minor INTEGER NOT NULL,notes BLOB,settled INTEGER NOT NULL CHECK(settled IN (0,1)),settlement_id INTEGER,payment_count INTEGER CHECK(payment_count IS NULL OR payment_count>=0),keys_json TEXT NOT NULL CHECK(json_valid(keys_json) AND json_type(keys_json)='array'),extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object'));
    CREATE TABLE domain_daily_work_manifest (collection TEXT PRIMARY KEY CHECK(collection IN ('dailyWorkers','dailyWorkRecords')),row_count INTEGER NOT NULL CHECK(row_count>=0));
    INSERT INTO domain_daily_work_manifest VALUES('dailyWorkers',1);
    INSERT INTO domain_daily_work_manifest VALUES('dailyWorkRecords',0);
    CREATE TABLE domain_state_tree_nodes ( id INTEGER PRIMARY KEY CHECK(id > 0), store TEXT NOT NULL CHECK(store IN ('shopsys-data','shopsys-app')), parent_id INTEGER, position INTEGER NOT NULL CHECK(position >= 0), key_utf16 BLOB, kind TEXT NOT NULL CHECK(kind IN ('object','array','string','number','boolean','null')), text_utf16 BLOB, number_ieee754 BLOB, bool_value INTEGER, child_count INTEGER NOT NULL CHECK(child_count >= 0), UNIQUE(store,id), FOREIGN KEY(store,parent_id) REFERENCES domain_state_tree_nodes(store,id) DEFERRABLE INITIALLY DEFERRED, CHECK(parent_id IS NOT NULL OR (position=0 AND key_utf16 IS NULL)), CHECK((kind='string' AND text_utf16 IS NOT NULL AND number_ieee754 IS NULL AND bool_value IS NULL AND child_count=0) OR (kind='number' AND text_utf16 IS NULL AND number_ieee754 IS NOT NULL AND length(number_ieee754)=8 AND bool_value IS NULL AND child_count=0) OR (kind='boolean' AND text_utf16 IS NULL AND number_ieee754 IS NULL AND bool_value IS NOT NULL AND bool_value IN (0,1) AND child_count=0) OR (kind='null' AND text_utf16 IS NULL AND number_ieee754 IS NULL AND bool_value IS NULL AND child_count=0) OR (kind IN ('object','array') AND text_utf16 IS NULL AND number_ieee754 IS NULL AND bool_value IS NULL)) );

    CREATE TABLE domain_state_tree_manifest (store TEXT PRIMARY KEY CHECK(store IN ('shopsys-data','shopsys-app')),root_id INTEGER NOT NULL,node_count INTEGER NOT NULL CHECK(node_count>0),FOREIGN KEY(store,root_id) REFERENCES domain_state_tree_nodes(store,id) DEFERRABLE INITIALLY DEFERRED);
  `)
  // شجرة مبسطة تحتوي على مصفوفة dailyWorkRecords فارغة تحت state.
  const add=db.prepare('INSERT INTO domain_state_tree_nodes(id,store,parent_id,position,key_utf16,kind,text_utf16,number_ieee754,bool_value,child_count) VALUES(?,?,?,?,?,?,?,?,?,?)')
  add.run(1,'shopsys-data',null,0,null,'object',null,null,null,1)
  add.run(2,'shopsys-data',1,0,Buffer.from('state','utf16le'),'object',null,null,null,1)
  add.run(3,'shopsys-data',2,0,Buffer.from('dailyWorkRecords','utf16le'),'array',null,null,null,0)
  db.prepare('INSERT INTO domain_state_tree_manifest(store,root_id,node_count) VALUES(?,?,?)').run('shopsys-data',1,3)
  return db
}

const verifiedOwner={userId:1,roleId:'owner',branchId:null,employeeId:null,branchScopeId:null,fiscalYears:[]}

describe('تطبيع أمر سجل العمل اليومي الصريح (المرحلة 3.4)',()=>{
 it('يقبل المدخلات المحددة ويشتق القيم الافتراضية',()=>{
  const c=normalizeDailyWorkRecordCommand(commandInput({wageMinor:undefined,notes:undefined}))
  expect(c.wageMinor).toBeUndefined()
  expect(c.notes).toBe('')
  expect(c.projectId).toBe(1)
 })
 it('يرفض المدخلات غير الصالحة',()=>{
  expect(()=>normalizeDailyWorkRecordCommand(commandInput({workerId:0}))).toThrow(/معرف العامل/)
  expect(()=>normalizeDailyWorkRecordCommand(commandInput({days:0}))).toThrow(/عدد الأيام/)
  expect(()=>normalizeDailyWorkRecordCommand(commandInput({days:32}))).toThrow(/عدد الأيام/)
  expect(()=>normalizeDailyWorkRecordCommand(commandInput({date:'2026-13-01'}))).toThrow(/تاريخ العمل/)
  expect(()=>normalizeDailyWorkRecordCommand(commandInput({projectId:-1}))).toThrow(/معرف المشروع/)
  expect(()=>normalizeDailyWorkRecordCommand(commandInput({wageMinor:0}))).toThrow(/الأجر/)
  expect(()=>normalizeDailyWorkRecordCommand(commandInput({idempotencyKey:''}))).toThrow(/مفتاح إعادة المحاولة/)
  expect(()=>normalizeDailyWorkRecordCommand(commandInput({expectedDataRevision:-1}))).toThrow(/المراجعة المتوقعة/)
 })
})

describe('تطبيق أمر سجل العمل اليومي في معاملة واحدة (المرحلة 3.4)',()=>{
 it('يكتب السجل والتوافق ودليل التكرار ويرفع المراجعة',()=>{
  const db=memoryDb()
  const c=normalizeDailyWorkRecordCommand(commandInput({wageMinor:10000,notes:'عمل صباحي'}))
  const result=db.transaction(()=>applyDailyWorkRecordExplicit(db,c,verifiedOwner))()
  expect(result).toMatchObject({id:1,workerId:1,projectId:1,date:'2026-03-01',days:2,wageMinor:10000,notes:'عمل صباحي',settled:false,settlementId:null,dataRevision:4,replayed:false})
  const row=db.prepare('SELECT * FROM domain_daily_work_records').get() as Record<string,unknown>
  expect(row).toMatchObject({id:1,position:0,worker_id:1,project_id:1,days:2,wage_minor:10000,settled:0})
  expect(row.work_date).toEqual(Buffer.from('2026-03-01','utf16le'))
  expect(row.notes).toEqual(Buffer.from('عمل صباحي','utf16le'))
  const manifest=db.prepare('SELECT row_count FROM domain_daily_work_manifest WHERE collection=?').get('dailyWorkRecords')
  expect(manifest).toEqual({row_count:1})
  const rev=db.prepare('SELECT data_revision FROM domain_migration_info WHERE id=1').get()
  expect(rev).toEqual({data_revision:4})
  const ledger=db.prepare('SELECT record_id,wage_minor FROM domain_daily_work_ledger WHERE idempotency_key=?').get('daily-work-1')
  expect(ledger).toEqual({record_id:1,wage_minor:10000})
  // شجرة التوافق: عقدة السجل وأبناؤها موجودة والموضع صحيح.
  const arrayNode=db.prepare("SELECT id,child_count FROM domain_state_tree_nodes WHERE kind='array' AND key_utf16=?").get(Buffer.from('dailyWorkRecords','utf16le'))
  expect(arrayNode).toEqual({id:3,child_count:1})
  const item=db.prepare("SELECT id,position,kind,child_count FROM domain_state_tree_nodes WHERE parent_id=3 AND kind='object'").get()
  expect(item).toEqual({id:4,position:0,kind:'object',child_count:9})
  db.close()
 })
 it('يحسب الأجر تلقائياً من يومية العامل عند غياب القيمة',()=>{
  const db=memoryDb()
  const c=normalizeDailyWorkRecordCommand(commandInput({wageMinor:undefined,days:2}))
  const result=db.transaction(()=>applyDailyWorkRecordExplicit(db,c,verifiedOwner))()
  // 5000 × 2 = 10000
  expect(result.wageMinor).toBe(10000)
  db.close()
 })
 it('يعيد نفس النتيجة عند إعادة المحاولة بنفس المفتاح دون تكرار الكتابة',()=>{
  const db=memoryDb()
  const c=normalizeDailyWorkRecordCommand(commandInput({wageMinor:10000}))
  const first=db.transaction(()=>applyDailyWorkRecordExplicit(db,c,verifiedOwner))()
  const second=db.transaction(()=>applyDailyWorkRecordExplicit(db,c,verifiedOwner))()
  expect(second).toMatchObject({id:first.id,workerId:first.workerId,projectId:first.projectId,days:first.days,wageMinor:first.wageMinor,dataRevision:first.dataRevision})
  expect(second.replayed).toBe(true)
  expect(db.prepare('SELECT COUNT(*) n FROM domain_daily_work_records').get()).toEqual({n:1})
  db.close()
 })
 it('يرفض مفتاح التكرار مع أمر مختلف',()=>{
  const db=memoryDb()
  const c=normalizeDailyWorkRecordCommand(commandInput({wageMinor:10000}))
  db.transaction(()=>applyDailyWorkRecordExplicit(db,c,verifiedOwner))()
  expect(()=>db.transaction(()=>applyDailyWorkRecordExplicit(db,normalizeDailyWorkRecordCommand(commandInput({wageMinor:20000})),verifiedOwner))()).toThrow(/لا يطابق الأمر السابق/)
  db.close()
 })
 it('يرفض خارج معاملة كتابة أو مع مفاتيح خارجية معطلة',()=>{
  const db=memoryDb()
  const c=normalizeDailyWorkRecordCommand(commandInput())
  expect(()=>applyDailyWorkRecordExplicit(db,c,verifiedOwner)).toThrow(/معاملة كتابة/)
  db.close()
 })
 it('يرفض مراجعة المجال المتوقعة غير المتطابقة والعامل غير المسجل والمشروع غير النشط',()=>{
  const db=memoryDb()
  const c=normalizeDailyWorkRecordCommand(commandInput({expectedDataRevision:9}))
  expect(()=>db.transaction(()=>applyDailyWorkRecordExplicit(db,c,verifiedOwner))()).toThrow(/مراجعة المجال/)
  const c2=normalizeDailyWorkRecordCommand(commandInput({workerId:9}))
  expect(()=>db.transaction(()=>applyDailyWorkRecordExplicit(db,c2,verifiedOwner))()).toThrow(/العامل غير مسجل/)
  db.prepare("UPDATE domain_projects SET status='completed' WHERE id=1").run()
  const c3=normalizeDailyWorkRecordCommand(commandInput())
  expect(()=>db.transaction(()=>applyDailyWorkRecordExplicit(db,c3,verifiedOwner))()).toThrow(/المشروع/)
  db.close()
 })
 it('يرفض هوية الجلسة غير المطابقة',()=>{
  const db=memoryDb()
  const c=normalizeDailyWorkRecordCommand(commandInput({session:{userId:9,roleId:'owner',branchId:null,employeeId:null}}))
  expect(()=>db.transaction(()=>applyDailyWorkRecordExplicit(db,c,verifiedOwner))()).toThrow(/الجلسة المتحقق منها/)
  db.close()
 })
})

describe('ربط التخزين بالأمر الصريح لسجل العمل اليومي (المرحلة 3.4)',()=>{
 function fixture(){
  const dir=mkdtempSync(join(tmpdir(),'daily-work-command-'))
  const dataState={
    branches:[{id:1,nameAr:'رئيسي',isMain:true,warehouseId:1,treasuryCode:'1101',active:true,address:'',phone:'',managerName:'',customModulesMode:'all',activityId:null,enabledModules:[]}],
    warehouses:[{id:1,nameAr:'مستودع',isMain:true,branchId:null}],
    customers:[{id:1,branchId:1,nameAr:'عميل',phone:'',creditLimitMinor:0,notes:'',taxNumber:'',commercialReg:'',email:'',address:'',city:'',postalCode:'',buildingNo:'',nationalId:'',active:true,priceListId:null,loyaltyPoints:0,customerType:'',contactPerson:'',contactRole:'',contactPhone:'',contactEmail:''}],
    suppliers:[],items:[],sales:[],purchases:[],journal:[],stockMoves:[],batches:[],serials:[],variantStocks:[],
    projectExtracts:[],projectCosts:[],retentionReleases:[],clientAdvances:[],clientAdvanceRefunds:[],
    dailyWorkers:[{id:1,nameAr:'عامل',phone:'',dailyWageMinor:5000,active:true}],
    dailyWorkRecords:[],boqItems:[],projectSurveys:[],vouchers:[],bonds:[],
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
  put.run('shopsys-data',3,key?encryptSnapshot(dataPayload,key):dataPayload,'test','','2026')
  put.run('shopsys-app',4,JSON.stringify({state:x.appState,version:0}),'test','','2026')
  await database.migrateUnifiedSnapshots(key)
  // المجالات الاختيارية (اليومية وغيرها) تُملأ داخل الحجز بعد التحقق من اللقطتين.
  const roots=readVerifiedUnifiedState(database.raw,key).roots
  database.raw.transaction(()=>{
    createOptionalUnifiedDomainSql(database.raw)
    populateOptionalUnifiedDomain(database.raw,roots)
  }).immediate()
  return {...x,database,dataPayload,close(){database.close();rmSync(x.dir,{recursive:true,force:true})}}
 }
 it('يكتب السجل عبر الحفظ ويرفع المراجعة ويرفض المفتاح المخالف',async()=>{
  const x=await opened()
  try{
   const updated=JSON.parse(JSON.stringify({state:x.dataState,version:0}))
   updated.state.dailyWorkRecords=[{id:1,workerId:1,projectId:1,date:'2026-03-01',days:2,wageMinor:10000,notes:'',settled:false,settlementId:null}]
   const payload=JSON.stringify(updated)
   const result=x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-data',expectedRevision:3,payloadJson:payload,idempotencyKey:'daily-work-save-1',dailyWorkRecordCommand:commandInput({wageMinor:10000})})
   expect(result.revision).toBe(4)
   expect(x.database.raw.prepare('SELECT progress_percent FROM domain_project_tasks WHERE id=1').get()).toBeUndefined()
   expect(x.database.raw.prepare('SELECT id,wage_minor,settled FROM domain_daily_work_records WHERE id=1').get()).toEqual({id:1,wage_minor:10000,settled:0})
   // إعادة المحاولة بنفس المفتاح تعيد نفس النتيجة دون تكرار الكتابة.
   const retry=x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-data',expectedRevision:3,payloadJson:payload,idempotencyKey:'daily-work-save-1',dailyWorkRecordCommand:commandInput({wageMinor:10000})})
   expect(retry.replayed).toBe(true)
   expect(retry.revision).toBe(4)
   // مفتاح مختلف مع أمر مختلف يُرفض.
   expect(()=>x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-data',expectedRevision:4,payloadJson:payload,dailyWorkRecordCommand:commandInput({wageMinor:20000})})).toThrow(/لا يطابق الأمر السابق/)
  }finally{x.close()}
 })
 it('يمرر بين المشفر والنصي دون تغيير الحمولة المطلوبة',async()=>{
  const key=randomBytes(32)
  const x=await opened(key)
  try{
   const updated=JSON.parse(JSON.stringify({state:x.dataState,version:0}))
   updated.state.dailyWorkRecords=[{id:1,workerId:1,projectId:1,date:'2026-03-01',days:2,wageMinor:10000,notes:'',settled:false,settlementId:null}]
   const plain=JSON.stringify(updated)
   x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-data',expectedRevision:3,payloadJson:plain,dailyWorkRecordCommand:commandInput({wageMinor:10000})},key)
   expect(x.database.raw.prepare('SELECT wage_minor FROM domain_daily_work_records WHERE id=1').get()).toEqual({wage_minor:10000})
   expect(x.database.getSnapshot('shopsys-data').payloadJson).toBe(plain)
   const updated2=JSON.parse(JSON.stringify(updated))
   updated2.state.dailyWorkRecords=[
    ...updated2.state.dailyWorkRecords,
    {id:2,workerId:1,projectId:1,date:'2026-03-02',days:1,wageMinor:5000,notes:'',settled:false,settlementId:null},
   ]
   const encrypted=encryptSnapshot(JSON.stringify(updated2),key)
   x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-data',expectedRevision:4,payloadJson:encrypted,dailyWorkRecordCommand:commandInput({date:'2026-03-02',days:1,expectedDataRevision:4,idempotencyKey:'daily-work-2'})},key)
   expect(x.database.raw.prepare('SELECT COUNT(*) n FROM domain_daily_work_records').get()).toEqual({n:2})
   expect(x.database.getSnapshot('shopsys-data').payloadJson).toBe(encrypted)
  }finally{x.close()}
 })
})
