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
  applyBondIssueExplicit,
  applyBondUpdateExplicit,
  applyBondSettleExplicit,
  normalizeBondIssueCommand,
  normalizeBondUpdateCommand,
  normalizeBondSettleCommand,
  type BondIssueCommandInput,
  type BondUpdateCommandInput,
  type BondSettleCommandInput,
} from '../desktop/sqlite/bondCommand.ts'
import type { VerifiedTaskProgressSession } from '../desktop/sqlite/projectTaskCommand.ts'

function encryptSnapshot(plain: string, key: Buffer): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const bytes = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return `enc:v1:${iv.toString('base64url')}:${Buffer.concat([bytes, cipher.getAuthTag()]).toString('base64url')}`
}

const ownerSession={userId:1,roleId:'owner',branchId:null,employeeId:null}
function bondIssueInput(overrides: Partial<BondIssueCommandInput>={}):BondIssueCommandInput{
  return {
    projectId:1,
    bondNumber:'BG-001',
    type:'performance',
    beneficiary:'عميل',
    amountMinor:100000,
    marginMinor:10000,
    feesMinor:500,
    bank:'1101',
    issueDate:'2026-03-01',
    expiryDate:'2027-03-01',
    idempotencyKey:'bond-issue-1',
    session:ownerSession,
    expectedAppRevision:4,
    expectedDataRevision:4,
    ...overrides,
  }
}
function bondUpdateInput(overrides: Partial<BondUpdateCommandInput>={}):BondUpdateCommandInput{
  return {
    bondId:1,
    changes:{bondNumber:'BG-002'},
    idempotencyKey:'bond-update-1',
    session:ownerSession,
    expectedAppRevision:4,
    expectedDataRevision:5,
    ...overrides,
  }
}
function bondSettleInput(overrides: Partial<BondSettleCommandInput>={}):BondSettleCommandInput{
  return {
    bondId:1,
    outcome:'released',
    idempotencyKey:'bond-settle-1',
    session:ownerSession,
    expectedAppRevision:4,
    expectedDataRevision:5,
    ...overrides,
  }
}

/** قاعدة ذاكرة بمخطط المجال الأساسي والضمان والقيود وشجرة التوافق. */
function memoryDb():Database.Database{
  const db=new Database(':memory:')
  db.pragma('foreign_keys=ON')
  db.exec(`
    CREATE TABLE domain_migration_info (id INTEGER PRIMARY KEY CHECK(id=1),app_revision INTEGER NOT NULL,data_revision INTEGER NOT NULL,stale INTEGER NOT NULL CHECK(stale IN (0,1)));
    INSERT INTO domain_migration_info VALUES(1,4,4,0);
    CREATE TABLE domain_branches (id INTEGER PRIMARY KEY,position INTEGER NOT NULL UNIQUE CHECK(position>=0),name_ar TEXT NOT NULL,is_main INTEGER NOT NULL CHECK(is_main IN (0,1)),warehouse_id INTEGER,treasury_code TEXT NOT NULL,address TEXT,phone TEXT,manager_name TEXT,active INTEGER NOT NULL CHECK(active IN (0,1)),modules_mode TEXT,activity_id TEXT,extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object'),revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0));
    INSERT INTO domain_branches VALUES(1,0,'رئيسي',1,1,'1101','','','',1,'all',NULL,'{}',1);
    CREATE TABLE domain_projects (id INTEGER PRIMARY KEY,branch_id INTEGER,status TEXT NOT NULL,operational_status TEXT);
    INSERT INTO domain_projects VALUES(1,1,'active','running');
    CREATE TABLE domain_bonds (id INTEGER PRIMARY KEY,position INTEGER NOT NULL UNIQUE CHECK(position>=0),project_id INTEGER REFERENCES domain_projects(id) DEFERRABLE INITIALLY DEFERRED,bond_number_utf16 BLOB NOT NULL,type_utf16 BLOB NOT NULL,beneficiary_utf16 BLOB NOT NULL,amount_minor INTEGER NOT NULL,margin_minor INTEGER NOT NULL,fees_minor INTEGER NOT NULL,bank_utf16 BLOB NOT NULL,issue_date_utf16 BLOB NOT NULL,expiry_date_utf16 BLOB NOT NULL,status_utf16 BLOB NOT NULL,issue_entry_id INTEGER NOT NULL REFERENCES domain_journal_entries(id) DEFERRABLE INITIALLY DEFERRED,settle_entry_id INTEGER REFERENCES domain_journal_entries(id) DEFERRABLE INITIALLY DEFERRED,keys_json TEXT NOT NULL CHECK(json_valid(keys_json) AND json_type(keys_json)='array'),extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object'));
    CREATE TABLE domain_bond_manifest (id INTEGER PRIMARY KEY CHECK(id=1),row_count INTEGER NOT NULL CHECK(row_count>=0)) STRICT;
    INSERT INTO domain_bond_manifest VALUES(1,0);
    CREATE TABLE domain_journal_entries (id INTEGER PRIMARY KEY CHECK(id BETWEEN -9007199254740991 AND 9007199254740991),position INTEGER NOT NULL UNIQUE CHECK(position>=0),branch_id INTEGER,inter_branch_transfer_id INTEGER,entry_number INTEGER NOT NULL,date TEXT NOT NULL,description TEXT NOT NULL,source_type TEXT NOT NULL,source_id INTEGER,source_collection TEXT,created_by TEXT NOT NULL,created_at TEXT NOT NULL,reversed_by_entry_id INTEGER,reverses_entry_id INTEGER,memo_only INTEGER CHECK(memo_only IN (0,1)),line_count INTEGER NOT NULL CHECK(line_count>=0),present_keys_json TEXT NOT NULL CHECK(json_valid(present_keys_json) AND json_type(present_keys_json)='array'),extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object'),revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0));
    CREATE TABLE domain_journal_lines (entry_id INTEGER NOT NULL REFERENCES domain_journal_entries(id) DEFERRABLE INITIALLY DEFERRED,position INTEGER NOT NULL CHECK(position>=0),account_code TEXT NOT NULL,debit INTEGER NOT NULL,credit INTEGER NOT NULL,note TEXT,cost_center_id INTEGER,party_kind TEXT,party_id INTEGER,related_branch_id INTEGER,present_keys_json TEXT NOT NULL CHECK(json_valid(present_keys_json) AND json_type(present_keys_json)='array'),extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object'),PRIMARY KEY(entry_id,position));
    CREATE TABLE domain_state_tree_nodes ( id INTEGER PRIMARY KEY CHECK(id > 0), store TEXT NOT NULL CHECK(store IN ('shopsys-data','shopsys-app')), parent_id INTEGER, position INTEGER NOT NULL CHECK(position >= 0), key_utf16 BLOB, kind TEXT NOT NULL CHECK(kind IN ('object','array','string','number','boolean','null')), text_utf16 BLOB, number_ieee754 BLOB, bool_value INTEGER, child_count INTEGER NOT NULL CHECK(child_count >= 0), UNIQUE(store,id), FOREIGN KEY(store,parent_id) REFERENCES domain_state_tree_nodes(store,id) DEFERRABLE INITIALLY DEFERRED, CHECK(parent_id IS NOT NULL OR (position=0 AND key_utf16 IS NULL)), CHECK((kind='string' AND text_utf16 IS NOT NULL AND number_ieee754 IS NULL AND bool_value IS NULL AND child_count=0) OR (kind='number' AND text_utf16 IS NULL AND number_ieee754 IS NOT NULL AND length(number_ieee754)=8 AND bool_value IS NULL AND child_count=0) OR (kind='boolean' AND text_utf16 IS NULL AND number_ieee754 IS NULL AND bool_value IS NOT NULL AND bool_value IN (0,1) AND child_count=0) OR (kind='null' AND text_utf16 IS NULL AND number_ieee754 IS NULL AND bool_value IS NULL AND child_count=0) OR (kind IN ('object','array') AND text_utf16 IS NULL AND number_ieee754 IS NULL AND bool_value IS NULL)) );
    CREATE TABLE domain_state_tree_manifest (store TEXT PRIMARY KEY CHECK(store IN ('shopsys-data','shopsys-app')),root_id INTEGER NOT NULL,node_count INTEGER NOT NULL CHECK(node_count>0),FOREIGN KEY(store,root_id) REFERENCES domain_state_tree_nodes(store,id) DEFERRABLE INITIALLY DEFERRED);
  `)
  // شجرة مبسطة تحتوي على مصفوفة bonds فارغة.
  const add=db.prepare('INSERT INTO domain_state_tree_nodes(id,store,parent_id,position,key_utf16,kind,text_utf16,number_ieee754,bool_value,child_count) VALUES(?,?,?,?,?,?,?,?,?,?)')
  add.run(1,'shopsys-data',null,0,null,'object',null,null,null,1)
  add.run(2,'shopsys-data',1,0,Buffer.from('state','utf16le'),'object',null,null,null,1)
  add.run(3,'shopsys-data',2,0,Buffer.from('bonds','utf16le'),'array',null,null,null,0)
  db.prepare('INSERT INTO domain_state_tree_manifest(store,root_id,node_count) VALUES(?,?,?)').run('shopsys-data',1,3)
  return db
}

const verifiedOwner:VerifiedTaskProgressSession={userId:1,roleId:'owner',branchId:null,employeeId:null,branchScopeId:null,fiscalYears:[]}

describe('تطبيع أمر إصدار خطاب الضمان (المرحلة 3.7)',()=>{
 it('يقبل المدخلات المحددة',()=>{
  const c=normalizeBondIssueCommand(bondIssueInput())
  expect(c.bondNumber).toBe('BG-001')
  expect(c.marginMinor).toBe(10000)
  expect(c.projectId).toBe(1)
 })
 it('يرفض المدخلات غير الصالحة',()=>{
  expect(()=>normalizeBondIssueCommand(bondIssueInput({amountMinor:0}))).toThrow(/قيمة الخطاب/)
  expect(()=>normalizeBondIssueCommand(bondIssueInput({marginMinor:-1}))).toThrow(/الهامش/)
  expect(()=>normalizeBondIssueCommand(bondIssueInput({bondNumber:''}))).toThrow(/رقم الخطاب/)
  expect(()=>normalizeBondIssueCommand(bondIssueInput({issueDate:'2026-13-01'}))).toThrow(/تاريخ الإصدار/)
  expect(()=>normalizeBondIssueCommand(bondIssueInput({idempotencyKey:''}))).toThrow(/مفتاح إعادة المحاولة/)
  expect(()=>normalizeBondIssueCommand(bondIssueInput({expectedDataRevision:-1}))).toThrow(/المراجعة المتوقعة/)
 })
})

describe('تطبيق أمر إصدار خطاب الضمان في معاملة واحدة (المرحلة 3.7)',()=>{
 it('يكتب الصف والقيد والشجرة ويرفع المراجعة',()=>{
  const db=memoryDb()
  const c=normalizeBondIssueCommand(bondIssueInput())
  const result=db.transaction(()=>applyBondIssueExplicit(db,c,verifiedOwner))()
  expect(result).toMatchObject({id:1,bondNumber:'BG-001',status:'active',dataRevision:5,replayed:false})
  const row=db.prepare('SELECT * FROM domain_bonds WHERE id=1').get() as Record<string,unknown>
  expect(row).toMatchObject({id:1,amount_minor:100000,margin_minor:10000})
  expect(row.bond_number_utf16).toEqual(Buffer.from('BG-001','utf16le'))
  expect(row.status_utf16).toEqual(Buffer.from('active','utf16le'))
  expect(row.issue_entry_id).toBe(result.issueEntryId)
  expect(db.prepare('SELECT data_revision FROM domain_migration_info WHERE id=1').get()).toEqual({data_revision:5})
  expect(db.prepare('SELECT row_count FROM domain_bond_manifest WHERE id=1').get()).toEqual({row_count:1})
  db.close()
 })
 it('يعيد نفس النتيجة عند إعادة المحاولة بنفس المفتاح',()=>{
  const db=memoryDb()
  const c=normalizeBondIssueCommand(bondIssueInput())
  const first=db.transaction(()=>applyBondIssueExplicit(db,c,verifiedOwner))()
  const second=db.transaction(()=>applyBondIssueExplicit(db,c,verifiedOwner))()
  expect(second).toMatchObject({id:first.id,bondNumber:first.bondNumber,dataRevision:first.dataRevision})
  expect(second.replayed).toBe(true)
  expect(db.prepare('SELECT COUNT(*) n FROM domain_bonds').get()).toEqual({n:1})
  db.close()
 })
 it('يرفض خطاباً في سنة مالية مقفلة',()=>{
  const db=memoryDb()
  const session={...verifiedOwner,fiscalYears:[{id:1,nameAr:'2025',startDate:'2025-01-01',endDate:'2025-12-31',status:'closed' as const}]}
  const c=normalizeBondIssueCommand(bondIssueInput({issueDate:'2025-06-01'}))
  expect(()=>db.transaction(()=>applyBondIssueExplicit(db,c,session))()).toThrow(/مقفلة/)
  db.close()
 })
 it('يرفض مراجعة غير متطابقة أو خارج معاملة كتابة',()=>{
  const db=memoryDb()
  const c=normalizeBondIssueCommand(bondIssueInput())
  expect(()=>applyBondIssueExplicit(db,c,verifiedOwner)).toThrow(/معاملة كتابة/)
  const c2=normalizeBondIssueCommand(bondIssueInput({expectedDataRevision:99}))
  expect(()=>db.transaction(()=>applyBondIssueExplicit(db,c2,verifiedOwner))()).toThrow(/مراجعة المجال/)
  db.close()
 })
})

describe('تطبيق أمر تعديل خطاب الضمان (المرحلة 3.7)',()=>{
 it('يُعدّل الحقول المسموح بها ويترك القيم المقيدة',()=>{
  const db=memoryDb()
  const issue=normalizeBondIssueCommand(bondIssueInput())
  db.transaction(()=>applyBondIssueExplicit(db,issue,verifiedOwner))()
  const c=normalizeBondUpdateCommand(bondUpdateInput({changes:{bondNumber:'BG-002',beneficiary:'عميل جديد'}}))
  const result=db.transaction(()=>applyBondUpdateExplicit(db,c,verifiedOwner))()
  expect(result).toMatchObject({id:1,bondNumber:'BG-002',beneficiary:'عميل جديد',amountMinor:100000,marginMinor:10000,status:'active',dataRevision:6})
  const row=db.prepare('SELECT * FROM domain_bonds WHERE id=1').get() as Record<string,unknown>
  expect(row.bond_number_utf16).toEqual(Buffer.from('BG-002','utf16le'))
  expect(row.amount_minor).toBe(100000)
  expect(row.status_utf16).toEqual(Buffer.from('active','utf16le'))
  db.close()
 })
 it('يرفض تعديل خطاب مُسوَّى أو غير موجود',()=>{
  const db=memoryDb()
  const issue=normalizeBondIssueCommand(bondIssueInput())
  db.transaction(()=>applyBondIssueExplicit(db,issue,verifiedOwner))()
  db.prepare('UPDATE domain_bonds SET status_utf16=? WHERE id=1').run(Buffer.from('released','utf16le'))
  const c=normalizeBondUpdateCommand(bondUpdateInput())
  expect(()=>db.transaction(()=>applyBondUpdateExplicit(db,c,verifiedOwner))()).toThrow(/مُسوَّى/)
  const c2=normalizeBondUpdateCommand(bondUpdateInput({bondId:9}))
  expect(()=>db.transaction(()=>applyBondUpdateExplicit(db,c2,verifiedOwner))()).toThrow(/الخطاب غير موجود/)
  db.close()
 })
})

describe('تطبيق أمر تسوية خطاب الضمان (المرحلة 3.7)',()=>{
 it('يسوّي خطاباً بهامش بقيد تسوية ويحدّث الحالة',()=>{
  const db=memoryDb()
  const issue=normalizeBondIssueCommand(bondIssueInput())
  db.transaction(()=>applyBondIssueExplicit(db,issue,verifiedOwner))()
  const c=normalizeBondSettleCommand(bondSettleInput({outcome:'released'}))
  const result=db.transaction(()=>applyBondSettleExplicit(db,c,verifiedOwner))()
  expect(result).toMatchObject({id:1,status:'released',settleEntryId:result.settleEntryId,dataRevision:6,replayed:false})
  expect(result.settleEntryId).toBeTruthy()
  const row=db.prepare('SELECT * FROM domain_bonds WHERE id=1').get() as Record<string,unknown>
  expect(row.status_utf16).toEqual(Buffer.from('released','utf16le'))
  expect(row.settle_entry_id).toBe(result.settleEntryId)
  db.close()
 })
 it('يسوّي خطاباً بلا هامش بلا قيد (تسوية إدارية)',()=>{
  const db=memoryDb()
  const issue=normalizeBondIssueCommand(bondIssueInput({marginMinor:0,feesMinor:500}))
  db.transaction(()=>applyBondIssueExplicit(db,issue,verifiedOwner))()
  const c=normalizeBondSettleCommand(bondSettleInput({outcome:'forfeited'}))
  const result=db.transaction(()=>applyBondSettleExplicit(db,c,verifiedOwner))()
  expect(result).toMatchObject({id:1,status:'forfeited',settleEntryId:null,dataRevision:6})
  const row=db.prepare('SELECT * FROM domain_bonds WHERE id=1').get() as Record<string,unknown>
  expect(row.status_utf16).toEqual(Buffer.from('forfeited','utf16le'))
  expect(row.settle_entry_id).toBeNull()
  db.close()
 })
 it('يرفض تسوية خطاب مُسوَّى بالفعل',()=>{
  const db=memoryDb()
  const issue=normalizeBondIssueCommand(bondIssueInput())
  db.transaction(()=>applyBondIssueExplicit(db,issue,verifiedOwner))()
  const settle=normalizeBondSettleCommand(bondSettleInput({outcome:'released'}))
  db.transaction(()=>applyBondSettleExplicit(db,settle,verifiedOwner))()
  const again=normalizeBondSettleCommand(bondSettleInput({outcome:'forfeited',idempotencyKey:'bond-settle-2',expectedDataRevision:6}))
  expect(()=>db.transaction(()=>applyBondSettleExplicit(db,again,verifiedOwner))()).toThrow(/مُسوَّى بالفعل/)
  db.close()
 })
})

describe('ربط التخزين بأوامر إصدار وتعديل وتسوية خطاب الضمان (المرحلة 3.7)',()=>{
 function fixture(){
  const dir=mkdtempSync(join(tmpdir(),'bond-command-'))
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
 it('يصدر خطاب ضمان عبر الحفظ ويرفع المراجعة',async()=>{
  const x=await opened()
  try{
   vi.useFakeTimers({toFake:['Date']})
   vi.setSystemTime(new Date('2026-06-15T10:00:00.000Z'))
   const updated=JSON.parse(JSON.stringify({state:x.dataState,version:0}))
   updated.state.bonds=[{id:1,projectId:1,bondNumber:'BG-001',type:'performance',beneficiary:'عميل',amountMinor:100000,marginMinor:10000,feesMinor:500,bank:'1101',issueDate:'2026-03-01',expiryDate:'2027-03-01',status:'active',issueEntryId:1,settleEntryId:null}]
   updated.state.journal=[{id:1,entryNumber:0,date:'2026-06-15',description:'إصدار خطاب ضمان BG-001 — عميل',sourceType:'bond_issue',sourceId:0,lines:[{accountCode:'1109',debit:10000,credit:0,note:'هامش خطاب BG-001 — عميل'},{accountCode:'5108',debit:500,credit:0,note:'مصاريف إصدار الخطاب'},{accountCode:'1101',debit:0,credit:10500,note:'المحجوز من البنك'}],createdBy:'1',createdAt:'2026-06-15T10:00:00.000Z',reversedByEntryId:null,reversesEntryId:null}]
   const payload=JSON.stringify(updated)
   const result=x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-data',expectedRevision:4,payloadJson:payload,idempotencyKey:'bond-issue-save',bondIssueCommand:bondIssueInput()})
   expect(result.revision).toBe(5)
   expect(x.database.raw.prepare('SELECT bond_number_utf16 FROM domain_bonds WHERE id=1').get()).toEqual({bond_number_utf16:Buffer.from('BG-001','utf16le')})
   const retry=x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-data',expectedRevision:4,payloadJson:payload,idempotencyKey:'bond-issue-save',bondIssueCommand:bondIssueInput()})
   expect(retry.replayed).toBe(true)
   expect(retry.revision).toBe(5)
  }finally{vi.useRealTimers();x.close()}
 })
 it('يُعدّل خطاب ضمان عبر الحفظ ويرفع المراجعة',async()=>{
  const x=await opened()
  try{
   vi.useFakeTimers({toFake:['Date']})
   vi.setSystemTime(new Date('2026-06-15T10:00:00.000Z'))
   const added=JSON.parse(JSON.stringify({state:x.dataState,version:0}))
   added.state.bonds=[{id:1,projectId:1,bondNumber:'BG-001',type:'performance',beneficiary:'عميل',amountMinor:100000,marginMinor:10000,feesMinor:500,bank:'1101',issueDate:'2026-03-01',expiryDate:'2027-03-01',status:'active',issueEntryId:1,settleEntryId:null}]
   added.state.journal=[{id:1,entryNumber:0,date:'2026-06-15',description:'إصدار خطاب ضمان BG-001 — عميل',sourceType:'bond_issue',sourceId:0,lines:[{accountCode:'1109',debit:10000,credit:0,note:'هامش خطاب BG-001 — عميل'},{accountCode:'5108',debit:500,credit:0,note:'مصاريف إصدار الخطاب'},{accountCode:'1101',debit:0,credit:10500,note:'المحجوز من البنك'}],createdBy:'1',createdAt:'2026-06-15T10:00:00.000Z',reversedByEntryId:null,reversesEntryId:null}]
   x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-data',expectedRevision:4,payloadJson:JSON.stringify(added),idempotencyKey:'bond-issue-before-update',bondIssueCommand:bondIssueInput()})
   const updated=JSON.parse(JSON.stringify({state:x.dataState,version:0}))
   updated.state.bonds=[{id:1,projectId:1,bondNumber:'BG-002',type:'performance',beneficiary:'عميل معدّل',amountMinor:100000,marginMinor:10000,feesMinor:500,bank:'1101',issueDate:'2026-03-01',expiryDate:'2027-03-01',status:'active',issueEntryId:1,settleEntryId:null}]
   updated.state.journal=[{id:1,entryNumber:0,date:'2026-06-15',description:'إصدار خطاب ضمان BG-001 — عميل',sourceType:'bond_issue',sourceId:0,lines:[{accountCode:'1109',debit:10000,credit:0,note:'هامش خطاب BG-001 — عميل'},{accountCode:'5108',debit:500,credit:0,note:'مصاريف إصدار الخطاب'},{accountCode:'1101',debit:0,credit:10500,note:'المحجوز من البنك'}],createdBy:'1',createdAt:'2026-06-15T10:00:00.000Z',reversedByEntryId:null,reversesEntryId:null}]
   const result=x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-data',expectedRevision:5,payloadJson:JSON.stringify(updated),idempotencyKey:'bond-update-save',bondUpdateCommand:bondUpdateInput({expectedDataRevision:5,changes:{bondNumber:'BG-002',beneficiary:'عميل معدّل'}})})
   expect(result.revision).toBe(6)
   expect(x.database.raw.prepare('SELECT bond_number_utf16 FROM domain_bonds WHERE id=1').get()).toEqual({bond_number_utf16:Buffer.from('BG-002','utf16le')})
  }finally{vi.useRealTimers();x.close()}
 })
 it('يُسوي خطاب ضمان عبر الحفظ ويرفع المراجعة',async()=>{
  const x=await opened()
  try{
   vi.useFakeTimers({toFake:['Date']})
   vi.setSystemTime(new Date('2026-06-15T10:00:00.000Z'))
   const issueJournal=[{id:1,entryNumber:0,date:'2026-06-15',description:'إصدار خطاب ضمان BG-001 — عميل',sourceType:'bond_issue',sourceId:0,lines:[{accountCode:'1109',debit:10000,credit:0,note:'هامش خطاب BG-001 — عميل'},{accountCode:'5108',debit:500,credit:0,note:'مصاريف إصدار الخطاب'},{accountCode:'1101',debit:0,credit:10500,note:'المحجوز من البنك'}],createdBy:'1',createdAt:'2026-06-15T10:00:00.000Z',reversedByEntryId:null,reversesEntryId:null}]
   const added=JSON.parse(JSON.stringify({state:x.dataState,version:0}))
   added.state.bonds=[{id:1,projectId:1,bondNumber:'BG-001',type:'performance',beneficiary:'عميل',amountMinor:100000,marginMinor:10000,feesMinor:500,bank:'1101',issueDate:'2026-03-01',expiryDate:'2027-03-01',status:'active',issueEntryId:1,settleEntryId:null}]
   added.state.journal=issueJournal
   x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-data',expectedRevision:4,payloadJson:JSON.stringify(added),idempotencyKey:'bond-issue-before-settle',bondIssueCommand:bondIssueInput()})
   const settleJournal=[...issueJournal,{id:2,entryNumber:1,date:'2026-06-15',description:'رد خطاب ضمان BG-001 — عميل',sourceType:'bond_settle',sourceId:1,lines:[{accountCode:'1101',debit:10000,credit:0,note:'رد هامش خطاب BG-001 — عميل'},{accountCode:'1109',debit:0,credit:10000,note:'تحرير الهامش'}],createdBy:'1',createdAt:'2026-06-15T10:00:00.000Z',reversedByEntryId:null,reversesEntryId:null}]
   const settled=JSON.parse(JSON.stringify({state:x.dataState,version:0}))
   settled.state.bonds=[{id:1,projectId:1,bondNumber:'BG-001',type:'performance',beneficiary:'عميل',amountMinor:100000,marginMinor:10000,feesMinor:500,bank:'1101',issueDate:'2026-03-01',expiryDate:'2027-03-01',status:'released',issueEntryId:1,settleEntryId:2}]
   settled.state.journal=settleJournal
   const result=x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-data',expectedRevision:5,payloadJson:JSON.stringify(settled),idempotencyKey:'bond-settle-save',bondSettleCommand:bondSettleInput({expectedDataRevision:5})})
   expect(result.revision).toBe(6)
   const row=x.database.raw.prepare('SELECT * FROM domain_bonds WHERE id=1').get() as Record<string,unknown>
   expect(row.status_utf16).toEqual(Buffer.from('released','utf16le'))
   expect(row.settle_entry_id).toBe(2)
  }finally{vi.useRealTimers();x.close()}
 })
})
