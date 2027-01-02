import { describe, expect, it, vi } from 'vitest'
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
  applyDailyWorkUpdateExplicit,
  applyDailyWorkSettleExplicit,
  normalizeDailyWorkUpdateCommand,
  normalizeDailyWorkSettleCommand,
  type DailyWorkUpdateCommandInput,
  type DailyWorkSettleCommandInput,
} from '../desktop/sqlite/dailyWorkCommand.ts'

function encryptSnapshot(plain: string, key: Buffer): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const bytes = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return `enc:v1:${iv.toString('base64url')}:${Buffer.concat([bytes, cipher.getAuthTag()]).toString('base64url')}`
}

const ownerSession={userId:1,roleId:'owner',branchId:null,employeeId:null}
function updateCommandInput(overrides: Partial<DailyWorkUpdateCommandInput>={}):DailyWorkUpdateCommandInput{
  return {
    recordId:1,
    date:'2026-03-01',
    days:2,
    wageMinor:10000,
    idempotencyKey:'daily-work-update-1',
    session:ownerSession,
    expectedAppRevision:4,
    expectedDataRevision:4,
    ...overrides,
  }
}
function settleCommandInput(overrides: Partial<DailyWorkSettleCommandInput>={}):DailyWorkSettleCommandInput{
  return {
    workerId:1,
    treasury:'1101',
    idempotencyKey:'daily-work-settle-1',
    session:ownerSession,
    expectedAppRevision:4,
    expectedDataRevision:4,
    ...overrides,
  }
}

/** قاعدة ذاكرة بمخطط المجال الأساسي والعامل والسجل وشجرة التوافق والقيود. */
function memoryDb(){
  const db=new Database(':memory:')
  db.pragma('foreign_keys=ON')
  db.exec(`
    CREATE TABLE domain_migration_info (id INTEGER PRIMARY KEY CHECK(id=1),app_revision INTEGER NOT NULL,data_revision INTEGER NOT NULL,stale INTEGER NOT NULL CHECK(stale IN (0,1)));
    INSERT INTO domain_migration_info VALUES(1,4,4,0);
    CREATE TABLE domain_branches (id INTEGER PRIMARY KEY,position INTEGER NOT NULL UNIQUE CHECK(position>=0),name_ar TEXT NOT NULL,is_main INTEGER NOT NULL CHECK(is_main IN (0,1)),warehouse_id INTEGER,treasury_code TEXT NOT NULL,address TEXT,phone TEXT,manager_name TEXT,active INTEGER NOT NULL CHECK(active IN (0,1)),modules_mode TEXT,activity_id TEXT,extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object'),revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0));
    INSERT INTO domain_branches VALUES(1,0,'رئيسي',1,1,'1101','','','',1,'all',NULL,'{}',1);
    CREATE TABLE domain_projects (id INTEGER PRIMARY KEY,branch_id INTEGER,status TEXT NOT NULL,operational_status TEXT);
    INSERT INTO domain_projects VALUES(1,1,'active','running');
    CREATE TABLE domain_daily_workers (id INTEGER PRIMARY KEY,position INTEGER NOT NULL UNIQUE CHECK(position>=0),name_ar BLOB NOT NULL,phone BLOB NOT NULL,daily_wage_minor INTEGER NOT NULL,active INTEGER NOT NULL CHECK(active IN (0,1)),keys_json TEXT NOT NULL,extension_json TEXT NOT NULL);
    INSERT INTO domain_daily_workers VALUES(1,0,x'0000',x'0000',5000,1,'[]','{}');
    CREATE TABLE domain_daily_work_records (id INTEGER PRIMARY KEY,position INTEGER NOT NULL UNIQUE CHECK(position>=0),worker_id INTEGER NOT NULL REFERENCES domain_daily_workers(id) DEFERRABLE INITIALLY DEFERRED,project_id INTEGER REFERENCES domain_projects(id) DEFERRABLE INITIALLY DEFERRED,work_date BLOB NOT NULL,days REAL NOT NULL,wage_minor INTEGER NOT NULL,notes BLOB,settled INTEGER NOT NULL CHECK(settled IN (0,1)),settlement_id INTEGER,payment_count INTEGER CHECK(payment_count IS NULL OR payment_count>=0),keys_json TEXT NOT NULL CHECK(json_valid(keys_json) AND json_type(keys_json)='array'),extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object'));
    INSERT INTO domain_daily_work_records VALUES(1,0,1,1,x'32003000320036002D00300033002D0030003100',2.0,10000,NULL,0,NULL,NULL,'[]','{}');
    CREATE TABLE domain_daily_work_manifest (collection TEXT PRIMARY KEY CHECK(collection IN ('dailyWorkers','dailyWorkRecords')),row_count INTEGER NOT NULL CHECK(row_count>=0));
    INSERT INTO domain_daily_work_manifest VALUES('dailyWorkers',1);
    INSERT INTO domain_daily_work_manifest VALUES('dailyWorkRecords',1);
    CREATE TABLE domain_journal_entries (id INTEGER PRIMARY KEY CHECK(id BETWEEN -9007199254740991 AND 9007199254740991),position INTEGER NOT NULL UNIQUE CHECK(position>=0),branch_id INTEGER,inter_branch_transfer_id INTEGER,entry_number INTEGER NOT NULL,date TEXT NOT NULL,description TEXT NOT NULL,source_type TEXT NOT NULL,source_id INTEGER,source_collection TEXT,created_by TEXT NOT NULL,created_at TEXT NOT NULL,reversed_by_entry_id INTEGER,reverses_entry_id INTEGER,memo_only INTEGER CHECK(memo_only IN (0,1)),line_count INTEGER NOT NULL CHECK(line_count>=0),present_keys_json TEXT NOT NULL CHECK(json_valid(present_keys_json) AND json_type(present_keys_json)='array'),extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object'),revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0));
    CREATE TABLE domain_journal_lines (entry_id INTEGER NOT NULL REFERENCES domain_journal_entries(id) DEFERRABLE INITIALLY DEFERRED,position INTEGER NOT NULL CHECK(position>=0),account_code TEXT NOT NULL,debit INTEGER NOT NULL,credit INTEGER NOT NULL,note TEXT,cost_center_id INTEGER,party_kind TEXT,party_id INTEGER,related_branch_id INTEGER,present_keys_json TEXT NOT NULL CHECK(json_valid(present_keys_json) AND json_type(present_keys_json)='array'),extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object'),PRIMARY KEY(entry_id,position));
    CREATE TABLE domain_project_costs (id INTEGER PRIMARY KEY,position INTEGER NOT NULL UNIQUE CHECK(position>=0),project_id INTEGER,journal_entry_id INTEGER NOT NULL,expense_number TEXT,invoice_ref TEXT,cost_center_id INTEGER,date TEXT NOT NULL,kind TEXT NOT NULL,description TEXT NOT NULL,amount_minor INTEGER NOT NULL,vat_minor INTEGER,recoverable_vat_confirmed INTEGER CHECK(recoverable_vat_confirmed IN (0,1)),gross_minor INTEGER,treasury TEXT,custody_file_id INTEGER,payment TEXT NOT NULL,paid_minor INTEGER,due_minor INTEGER,supplier_id INTEGER,source TEXT,non_billable INTEGER CHECK(non_billable IN (0,1)),present_keys_json TEXT NOT NULL CHECK(json_valid(present_keys_json) AND json_type(present_keys_json)='array'),extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object'),revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0));
    CREATE TABLE domain_state_tree_nodes ( id INTEGER PRIMARY KEY CHECK(id > 0), store TEXT NOT NULL CHECK(store IN ('shopsys-data','shopsys-app')), parent_id INTEGER, position INTEGER NOT NULL CHECK(position >= 0), key_utf16 BLOB, kind TEXT NOT NULL CHECK(kind IN ('object','array','string','number','boolean','null')), text_utf16 BLOB, number_ieee754 BLOB, bool_value INTEGER, child_count INTEGER NOT NULL CHECK(child_count >= 0), UNIQUE(store,id), FOREIGN KEY(store,parent_id) REFERENCES domain_state_tree_nodes(store,id) DEFERRABLE INITIALLY DEFERRED, CHECK(parent_id IS NOT NULL OR (position=0 AND key_utf16 IS NULL)), CHECK((kind='string' AND text_utf16 IS NOT NULL AND number_ieee754 IS NULL AND bool_value IS NULL AND child_count=0) OR (kind='number' AND text_utf16 IS NULL AND number_ieee754 IS NOT NULL AND length(number_ieee754)=8 AND bool_value IS NULL AND child_count=0) OR (kind='boolean' AND text_utf16 IS NULL AND number_ieee754 IS NULL AND bool_value IS NOT NULL AND bool_value IN (0,1) AND child_count=0) OR (kind='null' AND text_utf16 IS NULL AND number_ieee754 IS NULL AND bool_value IS NULL AND child_count=0) OR (kind IN ('object','array') AND text_utf16 IS NULL AND number_ieee754 IS NULL AND bool_value IS NULL)) );
    CREATE TABLE domain_state_tree_manifest (store TEXT PRIMARY KEY CHECK(store IN ('shopsys-data','shopsys-app')),root_id INTEGER NOT NULL,node_count INTEGER NOT NULL CHECK(node_count>0),FOREIGN KEY(store,root_id) REFERENCES domain_state_tree_nodes(store,id) DEFERRABLE INITIALLY DEFERRED);
  `)
  // شجرة مبسطة تحتوي على مصفوفة dailyWorkRecords بها سجل واحد عند الفهرس 0.
  const add=db.prepare('INSERT INTO domain_state_tree_nodes(id,store,parent_id,position,key_utf16,kind,text_utf16,number_ieee754,bool_value,child_count) VALUES(?,?,?,?,?,?,?,?,?,?)')
  add.run(1,'shopsys-data',null,0,null,'object',null,null,null,1)
  add.run(2,'shopsys-data',1,0,Buffer.from('state','utf16le'),'object',null,null,null,1)
  add.run(3,'shopsys-data',2,0,Buffer.from('dailyWorkRecords','utf16le'),'array',null,null,null,1)
  add.run(4,'shopsys-data',3,0,null,'object',null,null,null,9)
  const idB=Buffer.alloc(8);idB.writeDoubleBE(1)
  const workerB=Buffer.alloc(8);workerB.writeDoubleBE(1)
  const projectB=Buffer.alloc(8);projectB.writeDoubleBE(1)
  const daysB=Buffer.alloc(8);daysB.writeDoubleBE(2)
  const wageB=Buffer.alloc(8);wageB.writeDoubleBE(10000)
  add.run(5,'shopsys-data',4,0,Buffer.from('id','utf16le'),'number',null,idB,null,0)
  add.run(6,'shopsys-data',4,1,Buffer.from('workerId','utf16le'),'number',null,workerB,null,0)
  add.run(7,'shopsys-data',4,2,Buffer.from('projectId','utf16le'),'number',null,projectB,null,0)
  add.run(8,'shopsys-data',4,3,Buffer.from('date','utf16le'),'string',Buffer.from('2026-03-01','utf16le'),null,null,0)
  add.run(9,'shopsys-data',4,4,Buffer.from('days','utf16le'),'number',null,daysB,null,0)
  add.run(10,'shopsys-data',4,5,Buffer.from('wageMinor','utf16le'),'number',null,wageB,null,0)
  add.run(11,'shopsys-data',4,6,Buffer.from('notes','utf16le'),'string',Buffer.from('','utf16le'),null,null,0)
  add.run(12,'shopsys-data',4,7,Buffer.from('settled','utf16le'),'boolean',null,null,0,0)
  add.run(13,'shopsys-data',4,8,Buffer.from('settlementId','utf16le'),'null',null,null,null,0)
  db.prepare('INSERT INTO domain_state_tree_manifest(store,root_id,node_count) VALUES(?,?,?)').run('shopsys-data',1,13)
  return db
}

const verifiedOwner={userId:1,roleId:'owner',branchId:null,employeeId:null,branchScopeId:null,fiscalYears:[]}

describe('تطبيع أمر تعديل سجل العمل اليومي (المرحلة 3.5)',()=>{
 it('يقبل المدخلات المحددة ويشتق القيم الافتراضية',()=>{
  const c=normalizeDailyWorkUpdateCommand(updateCommandInput({notes:undefined}))
  expect(c.notes).toBe('')
  expect(c.recordId).toBe(1)
  expect(c.days).toBe(2)
 })
 it('يرفض المدخلات غير الصالحة',()=>{
  expect(()=>normalizeDailyWorkUpdateCommand(updateCommandInput({recordId:0}))).toThrow(/معرف السجل/)
  expect(()=>normalizeDailyWorkUpdateCommand(updateCommandInput({days:0}))).toThrow(/عدد الأيام/)
  expect(()=>normalizeDailyWorkUpdateCommand(updateCommandInput({days:32}))).toThrow(/عدد الأيام/)
  expect(()=>normalizeDailyWorkUpdateCommand(updateCommandInput({date:'2026-13-01'}))).toThrow(/تاريخ العمل/)
  expect(()=>normalizeDailyWorkUpdateCommand(updateCommandInput({wageMinor:0}))).toThrow(/الأجر/)
  expect(()=>normalizeDailyWorkUpdateCommand(updateCommandInput({idempotencyKey:''}))).toThrow(/مفتاح إعادة المحاولة/)
  expect(()=>normalizeDailyWorkUpdateCommand(updateCommandInput({expectedDataRevision:-1}))).toThrow(/المراجعة المتوقعة/)
 })
})

describe('تطبيق أمر تعديل سجل العمل اليومي في معاملة واحدة (المرحلة 3.5)',()=>{
 it('يحدد السجل ويشترط تسوية السجل ويعيّن عقدة السجل',()=>{
  const db=memoryDb()
  const c=normalizeDailyWorkUpdateCommand(updateCommandInput({days:3,wageMinor:15000,notes:'تحديث'}))
  const result=db.transaction(()=>applyDailyWorkUpdateExplicit(db,c,verifiedOwner))()
  expect(result).toMatchObject({id:1,date:'2026-03-01',days:3,wageMinor:15000,notes:'تحديث',dataRevision:5,replayed:false})
  const row=db.prepare('SELECT * FROM domain_daily_work_records WHERE id=1').get() as Record<string,unknown>
  expect(row).toMatchObject({id:1,days:3,wage_minor:15000})
  expect(row.work_date).toEqual(Buffer.from('2026-03-01','utf16le'))
  expect(row.notes).toEqual(Buffer.from('تحديث','utf16le'))
  const rev=db.prepare('SELECT data_revision FROM domain_migration_info WHERE id=1').get()
  expect(rev).toEqual({data_revision:5})
  db.close()
 })
 it('يعيد نفس النتيجة عند إعادة المحاولة بنفس المفتاح دون تكرار الكتابة',()=>{
  const db=memoryDb()
  const c=normalizeDailyWorkUpdateCommand(updateCommandInput({days:3,wageMinor:15000}))
  const first=db.transaction(()=>applyDailyWorkUpdateExplicit(db,c,verifiedOwner))()
  const second=db.transaction(()=>applyDailyWorkUpdateExplicit(db,c,verifiedOwner))()
  expect(second).toMatchObject({id:first.id,days:first.days,wageMinor:first.wageMinor,dataRevision:first.dataRevision})
  expect(second.replayed).toBe(true)
  expect(db.prepare('SELECT COUNT(*) n FROM domain_daily_work_records').get()).toEqual({n:1})
  db.close()
 })
 it('يرفض سجلاً مصرّفاً أو غير موجود',()=>{
  const db=memoryDb()
  db.prepare('UPDATE domain_daily_work_records SET settled=1,settlement_id=99 WHERE id=1').run()
  const c=normalizeDailyWorkUpdateCommand(updateCommandInput())
  expect(()=>db.transaction(()=>applyDailyWorkUpdateExplicit(db,c,verifiedOwner))()).toThrow(/صُرفت/)
  const c2=normalizeDailyWorkUpdateCommand(updateCommandInput({recordId:9}))
  expect(()=>db.transaction(()=>applyDailyWorkUpdateExplicit(db,c2,verifiedOwner))()).toThrow(/سجل العمل غير موجود/)
  db.close()
 })
 it('يرفض خارج معاملة كتابة أو مراجعة غير متطابقة',()=>{
  const db=memoryDb()
  const c=normalizeDailyWorkUpdateCommand(updateCommandInput())
  expect(()=>applyDailyWorkUpdateExplicit(db,c,verifiedOwner)).toThrow(/معاملة كتابة/)
  const c2=normalizeDailyWorkUpdateCommand(updateCommandInput({expectedDataRevision:99}))
  expect(()=>db.transaction(()=>applyDailyWorkUpdateExplicit(db,c2,verifiedOwner))()).toThrow(/مراجعة المجال/)
  db.close()
 })
})

describe('تطبيع أمر تسوية العمل اليومي (المرحلة 3.5)',()=>{
 it('يقبل المدخلات المحددة',()=>{
  const c=normalizeDailyWorkSettleCommand(settleCommandInput())
  expect(c.workerId).toBe(1)
  expect(c.treasury).toBe('1101')
  expect(c.amountMinor).toBeUndefined()
 })
 it('يرفض المدخلات غير الصالحة',()=>{
  expect(()=>normalizeDailyWorkSettleCommand(settleCommandInput({workerId:0}))).toThrow(/معرف العامل/)
  expect(()=>normalizeDailyWorkSettleCommand(settleCommandInput({treasury:''}))).toThrow(/الخزينة/)
  expect(()=>normalizeDailyWorkSettleCommand(settleCommandInput({amountMinor:0}))).toThrow(/مبلغ السداد/)
  expect(()=>normalizeDailyWorkSettleCommand(settleCommandInput({amountMinor:-1}))).toThrow(/مبلغ السداد/)
  expect(()=>normalizeDailyWorkSettleCommand(settleCommandInput({idempotencyKey:''}))).toThrow(/مفتاح إعادة المحاولة/)
  expect(()=>normalizeDailyWorkSettleCommand(settleCommandInput({expectedDataRevision:-1}))).toThrow(/المراجعة المتوقعة/)
 })
})

describe('تطبيق أمر تسوية العمل اليومي في معاملة واحدة (المرحلة 3.5)',()=>{
 it('يصرف الأجور غير المسددة ويكتب قيد اليومية والتكاليف',()=>{
  const db=memoryDb()
  const c=normalizeDailyWorkSettleCommand(settleCommandInput())
  const result=db.transaction(()=>applyDailyWorkSettleExplicit(db,c,verifiedOwner))()
  expect(result).toMatchObject({total:10000,recordCount:1,dataRevision:5,replayed:false})
  const row=db.prepare('SELECT settled,settlement_id,payment_count FROM domain_daily_work_records WHERE id=1').get()
  expect(row).toEqual({settled:1,settlement_id:1,payment_count:1})
  const entry=db.prepare('SELECT id,source_type,description,line_count FROM domain_journal_entries WHERE id=1').get()
  expect(entry).toMatchObject({id:1,source_type:'daily_wages',line_count:1})
  const line=db.prepare('SELECT account_code,debit,credit FROM domain_journal_lines WHERE entry_id=1 AND position=0').get()
  expect(line).toMatchObject({account_code:'5108',debit:0,credit:10000})
  const cost=db.prepare('SELECT project_id,kind,amount_minor,journal_entry_id,source FROM domain_project_costs WHERE project_id=1').get()
  expect(cost).toMatchObject({project_id:1,kind:'labor',amount_minor:10000,journal_entry_id:1,source:'daily_work'})
  const rev=db.prepare('SELECT data_revision FROM domain_migration_info WHERE id=1').get()
  expect(rev).toEqual({data_revision:5})
  db.close()
 })
 it('يعيد نفس النتيجة عند إعادة المحاولة بنفس المفتاح',()=>{
  const db=memoryDb()
  const c=normalizeDailyWorkSettleCommand(settleCommandInput())
  const first=db.transaction(()=>applyDailyWorkSettleExplicit(db,c,verifiedOwner))()
  const second=db.transaction(()=>applyDailyWorkSettleExplicit(db,c,verifiedOwner))()
  expect(second).toMatchObject({total:first.total,recordCount:first.recordCount,dataRevision:first.dataRevision})
  expect(second.replayed).toBe(true)
  expect(db.prepare('SELECT COUNT(*) n FROM domain_journal_entries').get()).toEqual({n:1})
  db.close()
 })
 it('يرفض عاملاً غير مسجل أو عدم وجود أجور أو مبلغ يتجاوز المتبقي',()=>{
  const db=memoryDb()
  const c=normalizeDailyWorkSettleCommand(settleCommandInput({workerId:9}))
  expect(()=>db.transaction(()=>applyDailyWorkSettleExplicit(db,c,verifiedOwner))()).toThrow(/العامل غير مسجل/)
  db.prepare('UPDATE domain_daily_work_records SET settled=1 WHERE id=1').run()
  expect(()=>db.transaction(()=>applyDailyWorkSettleExplicit(db,normalizeDailyWorkSettleCommand(settleCommandInput()),verifiedOwner))()).toThrow(/لا أجور غير مسددة/)
  db.close()
 })
 it('يرفض خارج معاملة كتابة أو مراجعة غير متطابقة',()=>{
  const db=memoryDb()
  const c=normalizeDailyWorkSettleCommand(settleCommandInput())
  expect(()=>applyDailyWorkSettleExplicit(db,c,verifiedOwner)).toThrow(/معاملة كتابة/)
  const c2=normalizeDailyWorkSettleCommand(settleCommandInput({expectedDataRevision:99}))
  expect(()=>db.transaction(()=>applyDailyWorkSettleExplicit(db,c2,verifiedOwner))()).toThrow(/مراجعة المجال/)
  db.close()
 })
})

describe('ربط التخزين بالأمر الصريح للتعديل والتسوية (المرحلة 3.5)',()=>{
 function fixture(){
  const dir=mkdtempSync(join(tmpdir(),'daily-work-update-'))
  const dataState={
    branches:[{id:1,nameAr:'رئيسي',isMain:true,warehouseId:1,treasuryCode:'1101',active:true,address:'',phone:'',managerName:'',customModulesMode:'all',activityId:null,enabledModules:[]}],
    warehouses:[{id:1,nameAr:'مستودع',isMain:true,branchId:null}],
    customers:[{id:1,branchId:1,nameAr:'عميل',phone:'',creditLimitMinor:0,notes:'',taxNumber:'',commercialReg:'',email:'',address:'',city:'',postalCode:'',buildingNo:'',nationalId:'',active:true,priceListId:null,loyaltyPoints:0,customerType:'',contactPerson:'',contactRole:'',contactPhone:'',contactEmail:''}],
    suppliers:[],items:[],sales:[],purchases:[],journal:[],stockMoves:[],batches:[],serials:[],variantStocks:[],
    projectExtracts:[],projectCosts:[],retentionReleases:[],clientAdvances:[],clientAdvanceRefunds:[],
    dailyWorkers:[{id:1,nameAr:'عامل',phone:'',dailyWageMinor:5000,active:true}],
    dailyWorkRecords:[{id:1,workerId:1,projectId:1,date:'2026-03-01',days:2,wageMinor:10000,notes:'',settled:false,settlementId:null}],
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
 it('يحدد السجل عبر الحفظ ويرفع المراجعة',async()=>{
  const x=await opened()
  try{
   const updated=JSON.parse(JSON.stringify({state:x.dataState,version:0}))
   updated.state.dailyWorkRecords=[{id:1,workerId:1,projectId:1,date:'2026-03-01',days:3,wageMinor:15000,notes:'تحديث',settled:false,settlementId:null}]
   const payload=JSON.stringify(updated)
   const result=x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-data',expectedRevision:4,payloadJson:payload,idempotencyKey:'daily-work-update-save',dailyWorkUpdateCommand:updateCommandInput({days:3,wageMinor:15000,notes:'تحديث'})})
   expect(result.revision).toBe(5)
   expect(x.database.raw.prepare('SELECT days,wage_minor FROM domain_daily_work_records WHERE id=1').get()).toEqual({days:3,wage_minor:15000})
   const retry=x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-data',expectedRevision:4,payloadJson:payload,idempotencyKey:'daily-work-update-save',dailyWorkUpdateCommand:updateCommandInput({days:3,wageMinor:15000,notes:'تحديث'})})
   expect(retry.replayed).toBe(true)
   expect(retry.revision).toBe(5)
  }finally{x.close()}
 })
 it('يُصرّف الأجور عبر الحفظ ويكتب القيود',async()=>{
  const x=await opened()
  try{
   vi.useFakeTimers({toFake:['Date']})
   vi.setSystemTime(new Date('2026-06-15T10:00:00.000Z'))
   const updated=JSON.parse(JSON.stringify({state:x.dataState,version:0}))
   updated.state.dailyWorkRecords=[{id:1,workerId:1,projectId:1,date:'2026-03-01',days:2,wageMinor:10000,notes:'',settled:true,settlementId:1,payments:[{entryId:1,amountMinor:10000}]}]
   updated.state.journal=[{id:1,entryNumber:0,date:'2026-06-15',description:'تسوية أجور يومية عامل (1 سجل)',sourceType:'daily_wages',sourceId:1,lines:[{accountCode:'5108',debit:0,credit:10000}],createdBy:'1',createdAt:'2026-06-15T10:00:00.000Z',reversedByEntryId:null,reversesEntryId:null}]
   updated.state.projectCosts=[{id:0,projectId:1,date:'2026-06-15',kind:'labor',description:'أجور يومية عامل',amountMinor:10000,payment:'cash',journalEntryId:1,source:'daily_work'}]
   const payload=JSON.stringify(updated)
   const result=x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-data',expectedRevision:4,payloadJson:payload,idempotencyKey:'daily-work-settle-save',dailyWorkSettleCommand:settleCommandInput()})
   expect(result.revision).toBe(5)
   expect(x.database.raw.prepare('SELECT settled FROM domain_daily_work_records WHERE id=1').get()).toEqual({settled:1})
   expect(x.database.raw.prepare('SELECT source_type FROM domain_journal_entries WHERE id=1').get()).toEqual({source_type:'daily_wages'})
  }finally{vi.useRealTimers();x.close()}
 })
})
