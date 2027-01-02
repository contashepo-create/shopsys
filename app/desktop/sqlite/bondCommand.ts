/** أوامر علائقية صريحة لخطابات الضمان (المرحلة 3.7): إصدار وتعديل وتسوية.
 * يتلقى الأمر مدخلات محددة ويتحقق من الجلسة والصلاحية داخل الخادم من الحالة
 * المتحقق منها، ويتحقق من المشروع الجار والسنة المالية المقفلة، ويكتب صف
 * الخطاب وقيود الإصدار/التسوية وشجرة التوافق ودليل التكرار في معاملة كتابة
 * واحدة مع تراجع كامل عند الفشل. */
import type Database from 'better-sqlite3'
import { dateInClosedYear, fiscalYearsForBranch, type FiscalYear } from '../../src/core/fiscal.ts'
import { buildBondIssueEntry, buildBondReleaseEntry, buildBondForfeitEntry, validateBond } from '../../src/core/contracting.ts'
import type { VerifiedTaskProgressSession } from './projectTaskCommand.ts'

type Row=Record<string,unknown>
export interface BondSessionClaims{userId:number|null;roleId:string;branchId:number|null;employeeId:number|null}
export interface BondIssueCommandInput{
 projectId:number|null
 bondNumber:string
 type:string
 beneficiary:string
 amountMinor:number
 marginMinor:number
 feesMinor:number
 bank:string
 issueDate:string
 expiryDate:string
 idempotencyKey:string
 session:BondSessionClaims
 expectedAppRevision:number
 expectedDataRevision:number
}
export interface BondUpdateChanges{
 bondNumber?:string
 type?:string
 beneficiary?:string
 expiryDate?:string
 projectId?:number|null
}
export interface BondUpdateCommandInput{
 bondId:number
 changes:BondUpdateChanges
 idempotencyKey:string
 session:BondSessionClaims
 expectedAppRevision:number
 expectedDataRevision:number
}
export interface BondSettleCommandInput{
 bondId:number
 outcome:'released'|'forfeited'
 idempotencyKey:string
 session:BondSessionClaims
 expectedAppRevision:number
 expectedDataRevision:number
}
export interface BondResult{
 id:number;projectId:number|null;bondNumber:string;type:string;beneficiary:string
 amountMinor:number;marginMinor:number;feesMinor:number;bank:string;issueDate:string;expiryDate:string
 status:string;issueEntryId:number;settleEntryId:number|null
 dataRevision:number;replayed:boolean
}
const MAX_IDEMPOTENCY_KEY_LENGTH=200
const BOND_LEDGER_SCHEMA=`CREATE TABLE IF NOT EXISTS domain_bond_ledger (
 idempotency_key TEXT PRIMARY KEY,
 bond_id INTEGER NOT NULL,
 project_id INTEGER,
 data_revision INTEGER NOT NULL,
 result_json TEXT NOT NULL CHECK(json_valid(result_json)),
 created_at TEXT NOT NULL
) STRICT`
const BOND_KEYS=['id','projectId','bondNumber','type','beneficiary','amountMinor','marginMinor','feesMinor','bank','issueDate','expiryDate','status','issueEntryId','settleEntryId'] as const

const object=(value:unknown):value is Row=>value!==null&&typeof value==='object'&&!Array.isArray(value)

/* ─────────────── مساعدو شجرة الحالة (تُبقي الشجرة متوافقة مع الجداول) ─────────────── */
type StateTreeInsert=Database.Statement
function numberBlob(value:number):Buffer{const blob=Buffer.alloc(8);blob.writeDoubleBE(value);return blob}
function textBlob(value:string):Buffer{return Buffer.from(value,'utf16le')}
function buildStateTreeNode(insert:StateTreeInsert,store:string,parentId:number,position:number,key:Buffer|null,value:unknown,nextId:()=>number):number{
 const isObj=value!==null&&typeof value==='object'&&!Array.isArray(value)
 const isArr=Array.isArray(value)
 const kind=value===null?'null':isArr?'array':isObj?'object':typeof value
 const entries=isObj?Object.entries(value as Row):isArr?(value as unknown[]).map((v,i)=>[String(i),v] as [string,unknown]):[]
 const id=nextId()
 insert.run(id,store,parentId,position,key,kind,
  typeof value==='string'?textBlob(value):null,
  typeof value==='number'?numberBlob(value):null,
  typeof value==='boolean'?(value?1:0):null,
  entries.length)
 let count=1
 for(const [index,[childKey,child]] of entries.entries()){
  count+=buildStateTreeNode(insert,store,id,index,isObj?textBlob(childKey):null,child,nextId)
 }
 return count
}
function stateTreeNextId(db:Database.Database):{value:number;next:()=>number}{
 const row=db.prepare('SELECT COALESCE(MAX(id),0)+1 next_id FROM domain_state_tree_nodes').get() as {next_id:number}
 let value=row.next_id
 return {value,next:()=>value++}
}
function findStateTreeArray(db:Database.Database,arrayKey:string):{id:number;child_count:number;store:string}|undefined{
 return db.prepare(`SELECT arr.id,arr.child_count,arr.store
  FROM domain_state_tree_nodes root
  JOIN domain_state_tree_nodes state ON state.store=root.store AND state.parent_id=root.id AND state.key_utf16=?
  JOIN domain_state_tree_nodes arr ON arr.store=state.store AND arr.parent_id=state.id AND arr.key_utf16=? AND arr.kind=\'array\'
  WHERE root.store=\'shopsys-data\' AND root.parent_id IS NULL`).get(textBlob('state'),textBlob(arrayKey)) as {id:number;child_count:number;store:string}|undefined
}
function findStateTreeItem(db:Database.Database,arrayKey:string,position:number):{id:number;child_count:number;store:string}|undefined{
 return db.prepare(`SELECT item.id,item.child_count,item.store
  FROM domain_state_tree_nodes root
  JOIN domain_state_tree_nodes state ON state.store=root.store AND state.parent_id=root.id AND state.key_utf16=?
  JOIN domain_state_tree_nodes arr ON arr.store=state.store AND arr.parent_id=state.id AND arr.key_utf16=? AND arr.kind=\'array\'
  JOIN domain_state_tree_nodes item ON item.store=arr.store AND item.parent_id=arr.id AND item.position=? AND item.kind=\'object\'
  WHERE root.store=\'shopsys-data\' AND root.parent_id IS NULL`).get(textBlob('state'),textBlob(arrayKey),position) as {id:number;child_count:number;store:string}|undefined
}
function bumpStateTreeManifest(db:Database.Database,store:string,delta:number):void{
 const manifestRow=db.prepare('SELECT node_count FROM domain_state_tree_manifest WHERE store=?').get(store) as {node_count:number}|undefined
 if(!manifestRow)throw new Error('دليل شجرة المجال مفقود — تُرفض العملية')
 if(db.prepare('UPDATE domain_state_tree_manifest SET node_count=? WHERE store=? AND node_count=?').run(manifestRow.node_count+delta,store,manifestRow.node_count).changes!==1)throw new Error('تعذر تحديث دليل شجرة المجال')
}
function stateTreeAvailable(db:Database.Database):boolean{
 return !!db.prepare('SELECT 1 FROM sqlite_master WHERE type=\'table\' AND name=\'domain_state_tree_nodes\'').get()
}
/** يُلحِق كائناً بمصفوفة في شجرة المجال ويرفع الدليل وأعداد الأبناء. */
function appendToStateTreeArray(db:Database.Database,arrayKey:string,value:unknown):void{
 const arr=findStateTreeArray(db,arrayKey)
 if(!arr)return
 const pos=arr.child_count
 const insert=db.prepare('INSERT INTO domain_state_tree_nodes(id,store,parent_id,position,key_utf16,kind,text_utf16,number_ieee754,bool_value,child_count) VALUES(?,?,?,?,?,?,?,?,?,?)')
 const counter=stateTreeNextId(db)
 const count=buildStateTreeNode(insert,arr.store,arr.id,pos,null,value,counter.next)
 if(db.prepare('UPDATE domain_state_tree_nodes SET child_count=? WHERE id=? AND kind=\'array\' AND child_count=?').run(pos+1,arr.id,pos).changes!==1)throw new Error(`تعذر تحديث توافق ${arrayKey}`)
 bumpStateTreeManifest(db,arr.store,count)
}
/** يُحدِّث قيمة حقلِ عقدة كائن في الشجرة (أو يلحِقها عند الغياب) ويرفع الدليل عند الإلحاق. */
function setStateTreeObjectField(db:Database.Database,parentId:number,store:string,key:string,value:unknown):void{
 const leaf=db.prepare(`SELECT id,kind FROM domain_state_tree_nodes WHERE parent_id=? AND key_utf16=?`).get(parentId,textBlob(key)) as {id:number;kind:string}|undefined
 if(leaf){
  if(leaf.kind==='string'){
   if(db.prepare('UPDATE domain_state_tree_nodes SET text_utf16=?,number_ieee754=NULL,bool_value=NULL WHERE id=? AND kind=\'string\'').run(textBlob(String(value)),leaf.id).changes!==1)throw new Error('تعذر تحديث توافق نص الخطاب')
  }else if(leaf.kind==='number'){
   if(db.prepare('UPDATE domain_state_tree_nodes SET number_ieee754=?,text_utf16=NULL,bool_value=NULL WHERE id=? AND kind=\'number\'').run(numberBlob(Number(value)),leaf.id).changes!==1)throw new Error('تعذر تحديث توافق عدد الخطاب')
  }else if(leaf.kind==='boolean'){
   if(db.prepare('UPDATE domain_state_tree_nodes SET bool_value=?,text_utf16=NULL,number_ieee754=NULL WHERE id=? AND kind=\'boolean\'').run(value?1:0,leaf.id).changes!==1)throw new Error('تعذر تحديث توافق منطق الخطاب')
  }else if(leaf.kind==='null'){
   if(value===null){if(db.prepare('UPDATE domain_state_tree_nodes SET text_utf16=NULL,number_ieee754=NULL,bool_value=NULL WHERE id=? AND kind=\'null\'').run(leaf.id).changes!==1)throw new Error('تعذر تحديث توافق الخطاب')}
   else {
    // تحويل عقدة null إلى النوع الجديد (مثلاً مرجع تسوية من null إلى number).
    const newKind=typeof value==='string'?'string':typeof value==='number'?'number':typeof value==='boolean'?'boolean':'null'
    if(newKind==='null')throw new Error('نوع قيمة الخطاب لا يطابق الدليل')
    if(newKind==='string'){if(db.prepare('UPDATE domain_state_tree_nodes SET kind=\'string\',text_utf16=?,number_ieee754=NULL,bool_value=NULL WHERE id=? AND kind=\'null\'').run(textBlob(String(value)),leaf.id).changes!==1)throw new Error('تعذر تحديث توافق نص الخطاب')}
    else if(newKind==='number'){if(db.prepare('UPDATE domain_state_tree_nodes SET kind=\'number\',number_ieee754=?,text_utf16=NULL,bool_value=NULL WHERE id=? AND kind=\'null\'').run(numberBlob(Number(value)),leaf.id).changes!==1)throw new Error('تعذر تحديث توافق عدد الخطاب')}
    else if(newKind==='boolean'){if(db.prepare('UPDATE domain_state_tree_nodes SET kind=\'boolean\',bool_value=?,text_utf16=NULL,number_ieee754=NULL WHERE id=? AND kind=\'null\'').run(value?1:0,leaf.id).changes!==1)throw new Error('تعذر تحديث توافق منطق الخطاب')}
   }
  }else throw new Error('نوع عقدة الخطاب غير مدعوم')
  return
 }
 const pos=db.prepare('SELECT child_count FROM domain_state_tree_nodes WHERE id=? AND kind=\'object\'').get(parentId) as {child_count:number}
 const insert=db.prepare('INSERT INTO domain_state_tree_nodes(id,store,parent_id,position,key_utf16,kind,text_utf16,number_ieee754,bool_value,child_count) VALUES(?,?,?,?,?,?,?,?,?,?)')
 const counter=stateTreeNextId(db)
 const kind=value===null?'null':typeof value==='string'?'string':typeof value==='number'?'number':typeof value==='boolean'?'boolean':'object'
 const childId=counter.next()
 insert.run(childId,store,parentId,pos.child_count,textBlob(key),kind,
  typeof value==='string'?textBlob(value):null,
  typeof value==='number'?numberBlob(value):null,
  typeof value==='boolean'?(value?1:0):null,0)
 if(db.prepare('UPDATE domain_state_tree_nodes SET child_count=? WHERE id=? AND kind=\'object\' AND child_count=?').run(pos.child_count+1,parentId,pos.child_count).changes!==1)throw new Error('تعذر تحديث توافق عقدة الخطاب')
 bumpStateTreeManifest(db,store,1)
}

/* ─────────────── تحققات الحالة (تُنفَّذ من الجداول العلائقية والشجرة) ─────────────── */
function assertProjectOperationalRunning(db:Database.Database,projectId:number):void{
 const project=db.prepare('SELECT status,operational_status FROM domain_projects WHERE id=?').get(projectId) as {status:string;operational_status:string|null}|undefined
 if(!project)throw new Error('المشروع غير موجود')
 if(project.status!=='active'||(project.operational_status!==null&&project.operational_status!=='running'))throw new Error('المشروع غير جارٍ أو مقفل — لا عمليات جديدة قبل مراجعته')
}
/** يُتحقق من أن التاريخ لا يقع في سنة مالية مقفلة للفرع المتحقق منه. */
function assertNotInClosedYear(date:string,fiscalYears:FiscalYear[],branchScopeId:number|null,isMain:boolean):void{
 const years=fiscalYearsForBranch(fiscalYears,branchScopeId,isMain)
 const closed=dateInClosedYear(date,years)
 if(closed)throw new Error(`تاريخ الإصدار داخل السنة المالية المقفلة «${closed.nameAr}» — لا قيود في فترة مقفلة`)
}
/** يفكّ صف خطاب الضمان إلى كائن JS (يتوافق مع شكل Bond). */
function decodeBondRow(row:Row):Row{
 const keys:string[]=JSON.parse(String(row.keys_json))
 const result:Row={}
 for(const key of keys){
  if(key==='id')result.id=Number(row.id)
  else if(key==='projectId')result.projectId=row.project_id!=null?Number(row.project_id):null
  else if(key==='bondNumber')result.bondNumber=(row.bond_number_utf16 as Buffer).toString('utf16le')
  else if(key==='type')result.type=(row.type_utf16 as Buffer).toString('utf16le')
  else if(key==='beneficiary')result.beneficiary=(row.beneficiary_utf16 as Buffer).toString('utf16le')
  else if(key==='amountMinor')result.amountMinor=Number(row.amount_minor)
  else if(key==='marginMinor')result.marginMinor=Number(row.margin_minor)
  else if(key==='feesMinor')result.feesMinor=Number(row.fees_minor)
  else if(key==='bank')result.bank=(row.bank_utf16 as Buffer).toString('utf16le')
  else if(key==='issueDate')result.issueDate=(row.issue_date_utf16 as Buffer).toString('utf16le')
  else if(key==='expiryDate')result.expiryDate=(row.expiry_date_utf16 as Buffer).toString('utf16le')
  else if(key==='status')result.status=(row.status_utf16 as Buffer).toString('utf16le')
  else if(key==='issueEntryId')result.issueEntryId=Number(row.issue_entry_id)
  else if(key==='settleEntryId')result.settleEntryId=row.settle_entry_id!=null?Number(row.settle_entry_id):null
 }
 return result
}

/* ─────────────── كتابة قيود اليومية وأسطرها (تُستخدم في الإصدار والتسوية) ─────────────── */
function insertJournalEntry(db:Database.Database,verifiedSession:VerifiedTaskProgressSession,entry:{
 date:string;description:string;sourceType:string;sourceId:number;createdAt:string;lines:Row[]
}):number{
 const entryId=db.prepare('SELECT COALESCE(MAX(id),0)+1 next_id FROM domain_journal_entries').get() as {next_id:number}
 const entryPosition=(db.prepare('SELECT COALESCE(MAX(position),-1)+1 next_position FROM domain_journal_entries').get() as {next_position:number}).next_position
 db.prepare(`INSERT INTO domain_journal_entries(id,position,entry_number,date,description,source_type,source_id,source_collection,created_by,created_at,memo_only,line_count,present_keys_json,extension_json)
  VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(entryId.next_id,entryPosition,entryPosition,entry.date,entry.description,entry.sourceType,entry.sourceId,null,String(verifiedSession.userId),entry.createdAt,null,entry.lines.length,JSON.stringify(['id','entryNumber','date','description','sourceType','sourceId','createdBy','createdAt','reversedByEntryId','reversesEntryId']),'{}')
 const entryLines=entry.lines.map((line)=>({accountCode:String(line.accountCode),debit:Number(line.debit),credit:Number(line.credit),note:line.note!=null?String(line.note):null}))
 entryLines.forEach((line,position)=>{
  db.prepare(`INSERT INTO domain_journal_lines(entry_id,position,account_code,debit,credit,note,present_keys_json,extension_json)
   VALUES(?,?,?,?,?,?,?,?)`).run(entryId.next_id,position,line.accountCode,line.debit,line.credit,line.note,JSON.stringify(['accountCode','debit','credit','note']),'{}')
  if(db.prepare('SELECT 1 FROM sqlite_master WHERE type=\'table\' AND name=\'domain_journal_line_branch_history\'').get()){
   db.prepare('INSERT INTO domain_journal_line_branch_history(entry_id,line_position,presence,branch_id) VALUES(?,?,?,?)').run(entryId.next_id,position,0,null)
  }
 })
 if(db.prepare('SELECT 1 FROM sqlite_master WHERE type=\'table\' AND name=\'domain_accounting_manifest\'').get()){
  const journalCount=(db.prepare('SELECT COUNT(*) n FROM domain_journal_entries').get() as {n:number}).n
  const journalRow=db.prepare('SELECT row_count FROM domain_accounting_manifest WHERE collection=\'journal\'').get() as {row_count:number}|undefined
  if(journalRow){
   if(db.prepare('UPDATE domain_accounting_manifest SET row_count=? WHERE collection=? AND row_count=?').run(journalCount,'journal',journalRow.row_count).changes!==1)throw new Error('تعذر تحديث دليل المحاسبة')
  }else{
   db.prepare('INSERT INTO domain_accounting_manifest(collection,row_count) VALUES(?,?)').run('journal',journalCount)
  }
 }
 if(stateTreeAvailable(db)){
  const entryObject:Row={id:entryId.next_id,entryNumber:entryPosition,date:entry.date,description:entry.description,sourceType:entry.sourceType,sourceId:entry.sourceId,lines:entryLines,createdBy:String(verifiedSession.userId),createdAt:entry.createdAt,reversedByEntryId:null,reversesEntryId:null}
  appendToStateTreeArray(db,'journal',entryObject)
 }
 return entryId.next_id
}

/* ─────────────── أمر الإصدار (المرحلة 3.7) ─────────────── */
export interface BondIssueExplicitCommand extends BondIssueCommandInput{}
export function normalizeBondIssueCommand(input:unknown):BondIssueExplicitCommand{
 if(!object(input))throw new Error('أمر إصدار خطاب الضمان غير صحيح')
 const source=input as Record<string,unknown>
 const projectId=source.projectId,bondNumber=source.bondNumber,type=source.type,beneficiary=source.beneficiary
 const amountMinor=source.amountMinor,marginMinor=source.marginMinor,feesMinor=source.feesMinor,bank=source.bank
 const issueDate=source.issueDate,expiryDate=source.expiryDate,idempotencyKey=source.idempotencyKey,session=source.session
 if(projectId!==null&&projectId!==undefined&&(typeof projectId!=='number'||!Number.isSafeInteger(projectId)||projectId<=0))throw new Error('معرف المشروع غير صالح')
 if(typeof bondNumber!=='string'||bondNumber.length===0)throw new Error('رقم الخطاب غير صالح')
 if(typeof type!=='string'||type.length===0)throw new Error('نوع الخطاب غير صالح')
 if(typeof beneficiary!=='string'||beneficiary.length===0)throw new Error('الجهة المستفيدة غير صالحة')
 if(typeof amountMinor!=='number'||!Number.isSafeInteger(amountMinor)||amountMinor<=0)throw new Error('قيمة الخطاب غير صالحة')
 if(typeof marginMinor!=='number'||!Number.isSafeInteger(marginMinor)||marginMinor<0)throw new Error('الهامش غير صحيح')
 if(typeof feesMinor!=='number'||!Number.isSafeInteger(feesMinor)||feesMinor<0)throw new Error('المصاريف غير صالحة')
 if(typeof bank!=='string'||bank.length===0)throw new Error('حساب البنك غير صالح')
 if(typeof issueDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(issueDate)||Number(issueDate.slice(5,7))<1||Number(issueDate.slice(5,7))>12||Number(issueDate.slice(8,10))<1||Number(issueDate.slice(8,10))>31)throw new Error('تاريخ الإصدار غير صحيح — استخدم صيغة YYYY-MM-DD')
 if(typeof expiryDate!=='string'||expiryDate.length===0)throw new Error('تاريخ الانتهاء غير صالح')
 if(typeof idempotencyKey!=='string'||idempotencyKey.length===0||idempotencyKey.length>MAX_IDEMPOTENCY_KEY_LENGTH)throw new Error('مفتاح إعادة المحاولة غير صالح')
 if(!object(session))throw new Error('هوية الجلسة غير صالحة')
 const sessionSource=session as Record<string,unknown>
 const sessionClaims:BondSessionClaims={
  userId:sessionSource.userId===null||sessionSource.userId===undefined?null:(typeof sessionSource.userId==='number'&&Number.isSafeInteger(sessionSource.userId)&&sessionSource.userId>0?sessionSource.userId:(()=>{throw new Error('معرف المستخدم غير صالح')})()),
  roleId:typeof sessionSource.roleId==='string'&&sessionSource.roleId.length>0?sessionSource.roleId:(()=>{throw new Error('دور الجلسة غير صالح')})(),
  branchId:sessionSource.branchId===null||sessionSource.branchId===undefined?null:(typeof sessionSource.branchId==='number'&&Number.isSafeInteger(sessionSource.branchId)&&sessionSource.branchId>0?sessionSource.branchId:(()=>{throw new Error('معرف الفرع غير صالح')})()),
  employeeId:sessionSource.employeeId===null||sessionSource.employeeId===undefined?null:(typeof sessionSource.employeeId==='number'&&Number.isSafeInteger(sessionSource.employeeId)&&sessionSource.employeeId>0?sessionSource.employeeId:(()=>{throw new Error('معرف الموظف غير صالح')})()),
 }
 for(const revision of [source.expectedAppRevision,source.expectedDataRevision]){if(typeof revision!=='number'||!Number.isSafeInteger(revision)||revision<0)throw new Error('المراجعة المتوقعة غير صالحة')}
 return {projectId:projectId===undefined?null:(projectId as number|null),bondNumber:bondNumber as string,type:type as string,beneficiary:beneficiary as string,amountMinor:amountMinor as number,marginMinor:marginMinor as number,feesMinor:feesMinor as number,bank:bank as string,issueDate:issueDate as string,expiryDate:expiryDate as string,idempotencyKey,session:sessionClaims,expectedAppRevision:source.expectedAppRevision as number,expectedDataRevision:source.expectedDataRevision as number}
}
export function applyBondIssueExplicit(db:Database.Database,command:BondIssueExplicitCommand,verifiedSession:VerifiedTaskProgressSession):BondResult{
 if(!db.inTransaction)throw new Error('يجب تنفيذ أمر إصدار خطاب الضمان داخل معاملة كتابة')
 db.exec(BOND_LEDGER_SCHEMA)
 const ledger=db.prepare('SELECT bond_id,result_json FROM domain_bond_ledger WHERE idempotency_key=?').get(command.idempotencyKey) as {bond_id:number;result_json:string}|undefined
 if(ledger){
  const replay=JSON.parse(ledger.result_json) as BondResult
  return {...replay,replayed:true}
 }
 if(command.session.userId!==verifiedSession.userId||command.session.roleId!==verifiedSession.roleId||command.session.branchId!==verifiedSession.branchId||command.session.employeeId!==verifiedSession.employeeId)throw new Error('هوية الجلسة المرسلة لا تطابق الجلسة المتحقق منها في الخادم')
 const info=db.prepare('SELECT app_revision,data_revision,stale FROM domain_migration_info WHERE id=1').get() as {app_revision:number;data_revision:number;stale:number}|undefined
 if(!info||info.app_revision!==command.expectedAppRevision||info.data_revision!==command.expectedDataRevision||info.stale!==0)throw new Error('مراجعة المجال المتوقعة لا تطابق الحالة الحالية — أعد الفتح ثم أعد المحاولة')
 // حارس السنة المقفلة: قيد الإصدار يقع اليوم — لا قيود في سنة مالية مقفلة.
 assertNotInClosedYear(command.issueDate,verifiedSession.fiscalYears,verifiedSession.branchScopeId,false)
 // تحققات المشروع والمراجعة.
 if(command.projectId!==null){
  assertProjectOperationalRunning(db,command.projectId)
  const project=db.prepare('SELECT branch_id FROM domain_projects WHERE id=?').get(command.projectId) as {branch_id:number|null}|undefined
  if(!project)throw new Error('المشروع غير موجود')
  if(verifiedSession.branchScopeId!==null&&project.branch_id!==verifiedSession.branchScopeId)throw new Error('المشروع يتبع فرعاً خارج نطاق الجلسة المتحقق منها')
 }
 const label=`${command.bondNumber} — ${command.beneficiary}`
 const errors=validateBond({bondNumber:command.bondNumber,beneficiary:command.beneficiary,amountMinor:command.amountMinor,marginMinor:command.marginMinor,feesMinor:command.feesMinor,expiryDate:command.expiryDate})
 if(errors.length)throw new Error(errors.join(' — '))
 // تُحفظ البيانات النصية مقصوصة الطرفين كما تُدخل من الشاشة (والترقيم يطابق ما يُطبع).
 const bondNumber=command.bondNumber.trim()
 const beneficiary=command.beneficiary.trim()
 const lines=buildBondIssueEntry(command.marginMinor,command.feesMinor,command.bank,label)
 const now=new Date().toISOString()
 const today=now.slice(0,10)
 const entryId=insertJournalEntry(db,verifiedSession,{date:today,description:`إصدار خطاب ضمان ${label}`,sourceType:'bond_issue',sourceId:0,createdAt:now,lines:lines as unknown as Row[]})
 // يُحسب معرّف الصف من العدد الأعلى الحالي.
 const nextIdRow=db.prepare('SELECT COALESCE(MAX(id),0)+1 next_id FROM domain_bonds').get() as {next_id:number}
 const bondId=nextIdRow.next_id
 const countRow=db.prepare('SELECT COUNT(*) n FROM domain_bonds').get() as {n:number}
 const position=countRow.n
 const bond:Row={id:bondId,projectId:command.projectId,bondNumber,type:command.type,beneficiary,amountMinor:command.amountMinor,marginMinor:command.marginMinor,feesMinor:command.feesMinor,bank:command.bank,issueDate:command.issueDate,expiryDate:command.expiryDate,status:'active',issueEntryId:entryId,settleEntryId:null}
 const keys=JSON.stringify(Object.keys(bond))
 db.prepare(`INSERT INTO domain_bonds (id,position,project_id,bond_number_utf16,type_utf16,beneficiary_utf16,amount_minor,margin_minor,fees_minor,bank_utf16,issue_date_utf16,expiry_date_utf16,status_utf16,issue_entry_id,settle_entry_id,keys_json,extension_json)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
  bondId,position,command.projectId,
  textBlob(bondNumber),textBlob(command.type),textBlob(beneficiary),
  command.amountMinor,command.marginMinor,command.feesMinor,
  textBlob(command.bank),textBlob(command.issueDate),textBlob(command.expiryDate),textBlob('active'),
  entryId,null,keys,'{}')
 if(db.prepare('UPDATE domain_bond_manifest SET row_count=? WHERE id=1 AND row_count=?').run(position+1,position).changes!==1)throw new Error('دليل عدد الخطابات لا يطابق الحالة — تُرفض العملية')
 if(stateTreeAvailable(db)){
  appendToStateTreeArray(db,'bonds',bond)
 }
 if(db.prepare('UPDATE domain_migration_info SET data_revision=?,stale=0 WHERE id=1 AND app_revision=? AND data_revision=? AND stale=0').run(command.expectedDataRevision+1,command.expectedAppRevision,command.expectedDataRevision).changes!==1)throw new Error('تعارض مراجعة أمر إصدار خطاب الضمان')
 const result:BondResult={id:bondId,projectId:command.projectId,bondNumber,type:command.type,beneficiary,amountMinor:command.amountMinor,marginMinor:command.marginMinor,feesMinor:command.feesMinor,bank:command.bank,issueDate:command.issueDate,expiryDate:command.expiryDate,status:'active',issueEntryId:entryId,settleEntryId:null,dataRevision:command.expectedDataRevision+1,replayed:false}
 db.prepare('INSERT INTO domain_bond_ledger(idempotency_key,bond_id,project_id,data_revision,result_json,created_at) VALUES(?,?,?,?,?,?)').run(command.idempotencyKey,bondId,command.projectId,result.dataRevision,JSON.stringify(result),new Date().toISOString())
 return result
}

/* ─────────────── أمر التعديل (المرحلة 3.7) ─────────────── */
export interface BondUpdateExplicitCommand extends BondUpdateCommandInput{}
export function normalizeBondUpdateCommand(input:unknown):BondUpdateExplicitCommand{
 if(!object(input))throw new Error('أمر تعديل خطاب الضمان غير صحيح')
 const source=input as Record<string,unknown>
 const bondId=source.bondId,changes=source.changes,idempotencyKey=source.idempotencyKey,session=source.session
 if(typeof bondId!=='number'||!Number.isSafeInteger(bondId)||bondId<=0)throw new Error('معرف الخطاب غير صالح')
 if(!object(changes))throw new Error('حقول تعديل خطاب الضمان غير صالحة')
 // القيم والمقيدة لا تُعدَّل (amountMinor/marginMinor/feesMinor/bank/status/entryIds).
 const allowed=new Set(['bondNumber','type','beneficiary','expiryDate','projectId'])
 const changeKeys=Object.keys(changes)
 if(changeKeys.length===0||changeKeys.some((key)=>!allowed.has(key)))throw new Error('حقل تعديل خطاب الضمان غير مسموح')
 const normalized:BondUpdateChanges={}
 for(const key of changeKeys){
  const value=changes[key]
  if(key==='bondNumber'||key==='type'||key==='beneficiary'||key==='expiryDate'){if(typeof value!=='string')throw new Error(`حقل ${key} غير صالح`);normalized[key]=value}
  else if(key==='projectId'){if(value!==null&&(typeof value!=='number'||!Number.isSafeInteger(value)||value<=0))throw new Error('معرف المشروع غير صالح');normalized.projectId=value===undefined?null:value}
 }
 if(typeof idempotencyKey!=='string'||idempotencyKey.length===0||idempotencyKey.length>MAX_IDEMPOTENCY_KEY_LENGTH)throw new Error('مفتاح إعادة المحاولة غير صالح')
 if(!object(session))throw new Error('هوية الجلسة غير صالحة')
 const sessionSource=session as Record<string,unknown>
 const sessionClaims:BondSessionClaims={
  userId:sessionSource.userId===null||sessionSource.userId===undefined?null:(typeof sessionSource.userId==='number'&&Number.isSafeInteger(sessionSource.userId)&&sessionSource.userId>0?sessionSource.userId:(()=>{throw new Error('معرف المستخدم غير صالح')})()),
  roleId:typeof sessionSource.roleId==='string'&&sessionSource.roleId.length>0?sessionSource.roleId:(()=>{throw new Error('دور الجلسة غير صالح')})(),
  branchId:sessionSource.branchId===null||sessionSource.branchId===undefined?null:(typeof sessionSource.branchId==='number'&&Number.isSafeInteger(sessionSource.branchId)&&sessionSource.branchId>0?sessionSource.branchId:(()=>{throw new Error('معرف الفرع غير صالح')})()),
  employeeId:sessionSource.employeeId===null||sessionSource.employeeId===undefined?null:(typeof sessionSource.employeeId==='number'&&Number.isSafeInteger(sessionSource.employeeId)&&sessionSource.employeeId>0?sessionSource.employeeId:(()=>{throw new Error('معرف الموظف غير صالح')})()),
 }
 for(const revision of [source.expectedAppRevision,source.expectedDataRevision]){if(typeof revision!=='number'||!Number.isSafeInteger(revision)||revision<0)throw new Error('المراجعة المتوقعة غير صالحة')}
 return {bondId:bondId as number,changes:normalized,idempotencyKey,session:sessionClaims,expectedAppRevision:source.expectedAppRevision as number,expectedDataRevision:source.expectedDataRevision as number}
}
export function applyBondUpdateExplicit(db:Database.Database,command:BondUpdateExplicitCommand,verifiedSession:VerifiedTaskProgressSession):BondResult{
 if(!db.inTransaction)throw new Error('يجب تنفيذ أمر تعديل خطاب الضمان داخل معاملة كتابة')
 db.exec(BOND_LEDGER_SCHEMA)
 const ledger=db.prepare('SELECT bond_id,result_json FROM domain_bond_ledger WHERE idempotency_key=? AND bond_id=?').get(command.idempotencyKey,command.bondId) as {bond_id:number;result_json:string}|undefined
 if(ledger){
  const replay=JSON.parse(ledger.result_json) as BondResult
  return {...replay,replayed:true}
 }
 if(command.session.userId!==verifiedSession.userId||command.session.roleId!==verifiedSession.roleId||command.session.branchId!==verifiedSession.branchId||command.session.employeeId!==verifiedSession.employeeId)throw new Error('هوية الجلسة المرسلة لا تطابق الجلسة المتحقق منها في الخادم')
 const info=db.prepare('SELECT app_revision,data_revision,stale FROM domain_migration_info WHERE id=1').get() as {app_revision:number;data_revision:number;stale:number}|undefined
 if(!info||info.app_revision!==command.expectedAppRevision||info.data_revision!==command.expectedDataRevision||info.stale!==0)throw new Error('مراجعة المجال المتوقعة لا تطابق الحالة الحالية — أعد الفتح ثم أعد المحاولة')
 const row=db.prepare('SELECT * FROM domain_bonds WHERE id=?').get(command.bondId) as Row|undefined
 if(!row)throw new Error('الخطاب غير موجود')
 const cur=decodeBondRow(row)
 if(cur.status!=='active')throw new Error('الخطاب مُسوَّى — لا يُعدَّل')
 const merged:Row={...cur,...command.changes}
 // القيم والمقيدة لا تُمس (تم التحقق من السماح بالحقول أعلاه).
 merged.amountMinor=cur.amountMinor
 merged.marginMinor=cur.marginMinor
 merged.feesMinor=cur.feesMinor
 merged.bank=cur.bank
 merged.status=cur.status
 merged.issueEntryId=cur.issueEntryId
 merged.settleEntryId=cur.settleEntryId
 merged.bondNumber=command.changes.bondNumber!=null?command.changes.bondNumber.trim():cur.bondNumber
 merged.beneficiary=command.changes.beneficiary!=null?command.changes.beneficiary.trim():cur.beneficiary
 const errors=validateBond({bondNumber:String(merged.bondNumber),beneficiary:String(merged.beneficiary),amountMinor:Number(merged.amountMinor),marginMinor:Number(merged.marginMinor),feesMinor:Number(merged.feesMinor),expiryDate:String(merged.expiryDate)})
 if(errors.length)throw new Error(errors.join(' — '))
 // ربط الخطاب بمشروع عند التعديل يخضع للشرط نفسه عند الإصدار: المشروع جارٍ.
 if(merged.projectId!=null){
  assertProjectOperationalRunning(db,Number(merged.projectId))
  const project=db.prepare('SELECT branch_id FROM domain_projects WHERE id=?').get(Number(merged.projectId)) as {branch_id:number|null}|undefined
  if(!project)throw new Error('المشروع غير موجود')
  if(verifiedSession.branchScopeId!==null&&project.branch_id!==verifiedSession.branchScopeId)throw new Error('المشروع يتبع فرعاً خارج نطاق الجلسة المتحقق منها')
 }
 const keys=JSON.stringify(Object.keys(merged))
 const curKeys=JSON.parse(String(row.keys_json)) as string[]
 if(db.prepare('UPDATE domain_bonds SET project_id=?,bond_number_utf16=?,type_utf16=?,beneficiary_utf16=?,amount_minor=?,margin_minor=?,fees_minor=?,bank_utf16=?,issue_date_utf16=?,expiry_date_utf16=?,status_utf16=?,issue_entry_id=?,settle_entry_id=?,keys_json=? WHERE id=? AND keys_json=?').run(
  merged.projectId!=null?Number(merged.projectId):null,
  textBlob(String(merged.bondNumber)),textBlob(String(merged.type)),textBlob(String(merged.beneficiary)),
  Number(merged.amountMinor),Number(merged.marginMinor),Number(merged.feesMinor),textBlob(String(merged.bank)),
  textBlob(String(merged.issueDate)),textBlob(String(merged.expiryDate)),textBlob(String(merged.status)),
  Number(merged.issueEntryId),merged.settleEntryId!=null?Number(merged.settleEntryId):null,keys,command.bondId,JSON.stringify(curKeys)
 ).changes!==1)throw new Error('تغير خطاب الضمان أثناء تنفيذ الأمر')
 if(stateTreeAvailable(db)){
  const item=findStateTreeItem(db,'bonds',Number(row.position))
  if(item){
   for(const key of BOND_KEYS){
    if(Object.hasOwn(merged,key))setStateTreeObjectField(db,item.id,item.store,key,merged[key])
   }
  }
 }
 if(db.prepare('UPDATE domain_migration_info SET data_revision=?,stale=0 WHERE id=1 AND app_revision=? AND data_revision=? AND stale=0').run(command.expectedDataRevision+1,command.expectedAppRevision,command.expectedDataRevision).changes!==1)throw new Error('تعارض مراجعة أمر تعديل خطاب الضمان')
 const result:BondResult={id:command.bondId,projectId:merged.projectId!=null?Number(merged.projectId):null,bondNumber:String(merged.bondNumber),type:String(merged.type),beneficiary:String(merged.beneficiary),amountMinor:Number(merged.amountMinor),marginMinor:Number(merged.marginMinor),feesMinor:Number(merged.feesMinor),bank:String(merged.bank),issueDate:String(merged.issueDate),expiryDate:String(merged.expiryDate),status:String(merged.status),issueEntryId:Number(merged.issueEntryId),settleEntryId:merged.settleEntryId!=null?Number(merged.settleEntryId):null,dataRevision:command.expectedDataRevision+1,replayed:false}
 db.prepare('INSERT INTO domain_bond_ledger(idempotency_key,bond_id,project_id,data_revision,result_json,created_at) VALUES(?,?,?,?,?,?)').run(command.idempotencyKey,command.bondId,result.projectId,result.dataRevision,JSON.stringify(result),new Date().toISOString())
 return result
}

/* ─────────────── أمر التسوية (المرحلة 3.7) ─────────────── */
export interface BondSettleExplicitCommand extends BondSettleCommandInput{}
export function normalizeBondSettleCommand(input:unknown):BondSettleExplicitCommand{
 if(!object(input))throw new Error('أمر تسوية خطاب الضمان غير صحيح')
 const source=input as Record<string,unknown>
 const bondId=source.bondId,outcome=source.outcome,idempotencyKey=source.idempotencyKey,session=source.session
 if(typeof bondId!=='number'||!Number.isSafeInteger(bondId)||bondId<=0)throw new Error('معرف الخطاب غير صالح')
 if(outcome!=='released'&&outcome!=='forfeited')throw new Error('نتيجة التسوية غير صالحة')
 if(typeof idempotencyKey!=='string'||idempotencyKey.length===0||idempotencyKey.length>MAX_IDEMPOTENCY_KEY_LENGTH)throw new Error('مفتاح إعادة المحاولة غير صالح')
 if(!object(session))throw new Error('هوية الجلسة غير صالحة')
 const sessionSource=session as Record<string,unknown>
 const sessionClaims:BondSessionClaims={
  userId:sessionSource.userId===null||sessionSource.userId===undefined?null:(typeof sessionSource.userId==='number'&&Number.isSafeInteger(sessionSource.userId)&&sessionSource.userId>0?sessionSource.userId:(()=>{throw new Error('معرف المستخدم غير صالح')})()),
  roleId:typeof sessionSource.roleId==='string'&&sessionSource.roleId.length>0?sessionSource.roleId:(()=>{throw new Error('دور الجلسة غير صالح')})(),
  branchId:sessionSource.branchId===null||sessionSource.branchId===undefined?null:(typeof sessionSource.branchId==='number'&&Number.isSafeInteger(sessionSource.branchId)&&sessionSource.branchId>0?sessionSource.branchId:(()=>{throw new Error('معرف الفرع غير صالح')})()),
  employeeId:sessionSource.employeeId===null||sessionSource.employeeId===undefined?null:(typeof sessionSource.employeeId==='number'&&Number.isSafeInteger(sessionSource.employeeId)&&sessionSource.employeeId>0?sessionSource.employeeId:(()=>{throw new Error('معرف الموظف غير صالح')})()),
 }
 for(const revision of [source.expectedAppRevision,source.expectedDataRevision]){if(typeof revision!=='number'||!Number.isSafeInteger(revision)||revision<0)throw new Error('المراجعة المتوقعة غير صالحة')}
 return {bondId:bondId as number,outcome:outcome as 'released'|'forfeited',idempotencyKey,session:sessionClaims,expectedAppRevision:source.expectedAppRevision as number,expectedDataRevision:source.expectedDataRevision as number}
}
export function applyBondSettleExplicit(db:Database.Database,command:BondSettleExplicitCommand,verifiedSession:VerifiedTaskProgressSession):BondResult{
 if(!db.inTransaction)throw new Error('يجب تنفيذ أمر تسوية خطاب الضمان داخل معاملة كتابة')
 db.exec(BOND_LEDGER_SCHEMA)
 const ledger=db.prepare('SELECT bond_id,result_json FROM domain_bond_ledger WHERE idempotency_key=? AND bond_id=?').get(command.idempotencyKey,command.bondId) as {bond_id:number;result_json:string}|undefined
 if(ledger){
  const replay=JSON.parse(ledger.result_json) as BondResult
  return {...replay,replayed:true}
 }
 if(command.session.userId!==verifiedSession.userId||command.session.roleId!==verifiedSession.roleId||command.session.branchId!==verifiedSession.branchId||command.session.employeeId!==verifiedSession.employeeId)throw new Error('هوية الجلسة المرسلة لا تطابق الجلسة المتحقق منها في الخادم')
 const info=db.prepare('SELECT app_revision,data_revision,stale FROM domain_migration_info WHERE id=1').get() as {app_revision:number;data_revision:number;stale:number}|undefined
 if(!info||info.app_revision!==command.expectedAppRevision||info.data_revision!==command.expectedDataRevision||info.stale!==0)throw new Error('مراجعة المجال المتوقعة لا تطابق الحالة الحالية — أعد الفتح ثم أعد المحاولة')
 const row=db.prepare('SELECT * FROM domain_bonds WHERE id=?').get(command.bondId) as Row|undefined
 if(!row)throw new Error('الخطاب غير موجود')
 const cur=decodeBondRow(row)
 if(cur.status!=='active')throw new Error('الخطاب مُسوَّى بالفعل')
 const label=`${cur.bondNumber} — ${cur.beneficiary}`
 const now=new Date().toISOString()
 const today=now.slice(0,10)
 // خطاب بمصاريف فقط (بلا هامش) يُرد أو يُصادَر تُسوَّى حالته إداريًا بلا قيد.
 let settleEntryId:number|null=null
 if(Number(cur.marginMinor)>0){
  // حارس السنة المقفلة: تسوية بها قيد لا تقع في سنة مالية مقفلة.
  assertNotInClosedYear(today,verifiedSession.fiscalYears,verifiedSession.branchScopeId,false)
  const lines=command.outcome==='released'
   ? buildBondReleaseEntry(Number(cur.marginMinor),String(cur.bank),label)
   : buildBondForfeitEntry(Number(cur.marginMinor),label)
  settleEntryId=insertJournalEntry(db,verifiedSession,{date:today,description:command.outcome==='released'?`رد خطاب ضمان ${label}`:`مصادرة خطاب ضمان ${label}`,sourceType:'bond_settle',sourceId:command.bondId,createdAt:now,lines:lines as unknown as Row[]})
 }
 const merged:Row={...cur,status:command.outcome,settleEntryId}
 const keys=JSON.stringify(Object.keys(merged))
 const curKeys=JSON.parse(String(row.keys_json)) as string[]
 if(db.prepare('UPDATE domain_bonds SET project_id=?,bond_number_utf16=?,type_utf16=?,beneficiary_utf16=?,amount_minor=?,margin_minor=?,fees_minor=?,bank_utf16=?,issue_date_utf16=?,expiry_date_utf16=?,status_utf16=?,issue_entry_id=?,settle_entry_id=?,keys_json=? WHERE id=? AND keys_json=?').run(
  merged.projectId!=null?Number(merged.projectId):null,
  textBlob(String(merged.bondNumber)),textBlob(String(merged.type)),textBlob(String(merged.beneficiary)),
  Number(merged.amountMinor),Number(merged.marginMinor),Number(merged.feesMinor),textBlob(String(merged.bank)),
  textBlob(String(merged.issueDate)),textBlob(String(merged.expiryDate)),textBlob(String(merged.status)),
  Number(merged.issueEntryId),merged.settleEntryId!=null?Number(merged.settleEntryId):null,keys,command.bondId,JSON.stringify(curKeys)
 ).changes!==1)throw new Error('تغير خطاب الضمان أثناء تنفيذ أمر التسوية')
 if(stateTreeAvailable(db)){
  const item=findStateTreeItem(db,'bonds',Number(row.position))
  if(item){
   for(const key of BOND_KEYS){
    if(Object.hasOwn(merged,key))setStateTreeObjectField(db,item.id,item.store,key,merged[key])
   }
  }
 }
 if(db.prepare('UPDATE domain_migration_info SET data_revision=?,stale=0 WHERE id=1 AND app_revision=? AND data_revision=? AND stale=0').run(command.expectedDataRevision+1,command.expectedAppRevision,command.expectedDataRevision).changes!==1)throw new Error('تعارض مراجعة أمر تسوية خطاب الضمان')
 const result:BondResult={id:command.bondId,projectId:merged.projectId!=null?Number(merged.projectId):null,bondNumber:String(merged.bondNumber),type:String(merged.type),beneficiary:String(merged.beneficiary),amountMinor:Number(merged.amountMinor),marginMinor:Number(merged.marginMinor),feesMinor:Number(merged.feesMinor),bank:String(merged.bank),issueDate:String(merged.issueDate),expiryDate:String(merged.expiryDate),status:String(merged.status),issueEntryId:Number(merged.issueEntryId),settleEntryId:merged.settleEntryId!=null?Number(merged.settleEntryId):null,dataRevision:command.expectedDataRevision+1,replayed:false}
 db.prepare('INSERT INTO domain_bond_ledger(idempotency_key,bond_id,project_id,data_revision,result_json,created_at) VALUES(?,?,?,?,?,?)').run(command.idempotencyKey,command.bondId,result.projectId,result.dataRevision,JSON.stringify(result),new Date().toISOString())
 return result
}
