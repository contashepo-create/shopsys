/** أمر علائقي صريح لإضافة سجل عمل يومي (المرحلة 3.4)، مطابق لقواعد repo.ts.
 * يتلقى مدخلات محددة ويتحقق من الجلسة والصلاحية داخل الخادم من الحالة
 * المتحقق منها، ويكتب صف السجل وشجرة التوافق ودليل التكرار في معاملة
 * كتابة واحدة مع تراجع كامل عند الفشل. */
import type Database from 'better-sqlite3'
import type { VerifiedTaskProgressSession } from './projectTaskCommand.ts'

type Row=Record<string,unknown>
export interface DailyWorkRecordSessionClaims{userId:number|null;roleId:string;branchId:number|null;employeeId:number|null}
export interface DailyWorkRecordCommandInput{
 workerId:number
 projectId:number|null
 date:string
 days:number
 wageMinor?:number
 notes?:string
 idempotencyKey:string
 session:DailyWorkRecordSessionClaims
 expectedAppRevision:number
 expectedDataRevision:number
}
export interface DailyWorkRecordExplicitCommand extends Omit<DailyWorkRecordCommandInput,'wageMinor'|'notes'>{
 wageMinor:number|undefined
 notes:string
}
export interface DailyWorkRecordResult{
 id:number
 workerId:number
 projectId:number|null
 date:string
 days:number
 wageMinor:number
 notes:string
 settled:boolean
 settlementId:null
 dataRevision:number
 replayed:boolean
}
const MAX_IDEMPOTENCY_KEY_LENGTH=200
const RECORD_KEYS=['id','workerId','projectId','date','days','wageMinor','notes','settled','settlementId'] as const

const object=(value:unknown):value is Row=>value!==null&&typeof value==='object'&&!Array.isArray(value)

/** يحقق من المدخلات ويعيد أمرّاً معياريًّا؛ أي قيمة غير قابلة للإثبات تُرفَض. */
export function normalizeDailyWorkRecordCommand(input:unknown):DailyWorkRecordExplicitCommand{
 if(!object(input))throw new Error('أمر سجل العمل اليومي غير صحيح')
 const source=input as Record<string,unknown>
 const workerId=source.workerId,projectId=source.projectId,date=source.date,days=source.days
 const wageMinor=source.wageMinor,notes=source.notes,idempotencyKey=source.idempotencyKey
 const session=source.session,expectedAppRevision=source.expectedAppRevision,expectedDataRevision=source.expectedDataRevision
 if(typeof workerId!=='number'||!Number.isSafeInteger(workerId)||workerId<=0)throw new Error('معرف العامل غير صالح')
 if(projectId!==null&&projectId!==undefined){if(typeof projectId!=='number'||!Number.isSafeInteger(projectId)||projectId<=0)throw new Error('معرف المشروع غير صالح')}
 if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))throw new Error('تاريخ العمل غير صحيح — استخدم صيغة YYYY-MM-DD')
 const parsed=new Date(`${date}T00:00:00Z`)
 if(Number.isNaN(parsed.getTime()))throw new Error('تاريخ العمل غير صحيح')
 if(typeof days!=='number'||!Number.isFinite(days)||Object.is(days,-0)||days<=0||days>31)throw new Error('عدد الأيام بين نصف يوم و31')
 if(wageMinor!==undefined&&wageMinor!==null){if(typeof wageMinor!=='number'||!Number.isSafeInteger(wageMinor)||wageMinor<=0)throw new Error('الأجر يجب أن يكون مبلغاً موجباً صحيحاً')}
 if(notes!==undefined&&notes!==null&&typeof notes!=='string')throw new Error('الملاحظات غير صالحة')
 if(typeof idempotencyKey!=='string'||idempotencyKey.length===0||idempotencyKey.length>MAX_IDEMPOTENCY_KEY_LENGTH)throw new Error('مفتاح إعادة المحاولة غير صالح')
 if(!object(session))throw new Error('هوية الجلسة غير صالحة')
 const sessionSource=session as Record<string,unknown>
 const sessionClaims:DailyWorkRecordSessionClaims={
  userId:sessionSource.userId===null||sessionSource.userId===undefined?null:(typeof sessionSource.userId==='number'&&Number.isSafeInteger(sessionSource.userId)&&sessionSource.userId>0?sessionSource.userId:(()=>{throw new Error('معرف المستخدم غير صالح')})()),
  roleId:typeof sessionSource.roleId==='string'&&sessionSource.roleId.length>0?sessionSource.roleId:(()=>{throw new Error('دور الجلسة غير صالح')})(),
  branchId:sessionSource.branchId===null||sessionSource.branchId===undefined?null:(typeof sessionSource.branchId==='number'&&Number.isSafeInteger(sessionSource.branchId)&&sessionSource.branchId>0?sessionSource.branchId:(()=>{throw new Error('معرف الفرع غير صالح')})()),
  employeeId:sessionSource.employeeId===null||sessionSource.employeeId===undefined?null:(typeof sessionSource.employeeId==='number'&&Number.isSafeInteger(sessionSource.employeeId)&&sessionSource.employeeId>0?sessionSource.employeeId:(()=>{throw new Error('معرف الموظف غير صالح')})()),
 }
 for(const revision of [expectedAppRevision,expectedDataRevision]){if(typeof revision!=='number'||!Number.isSafeInteger(revision)||revision<0)throw new Error('المراجعة المتوقعة غير صالحة')}
 return {
  workerId:workerId as number,
  projectId:(projectId===null||projectId===undefined?null:projectId) as number|null,
  date,
  days,
  wageMinor:(wageMinor===undefined||wageMinor===null?undefined:wageMinor) as number|undefined,
  notes:(notes===undefined||notes===null?'':notes) as string,
  idempotencyKey,
  session:sessionClaims,
  expectedAppRevision:expectedAppRevision as number,
  expectedDataRevision:expectedDataRevision as number,
 }
}

const LEDGER_SCHEMA=`CREATE TABLE IF NOT EXISTS domain_daily_work_ledger (
 idempotency_key TEXT PRIMARY KEY,
 record_id INTEGER NOT NULL,
 worker_id INTEGER NOT NULL,
 project_id INTEGER,
 days REAL NOT NULL,
 wage_minor INTEGER NOT NULL,
 data_revision INTEGER NOT NULL,
 result_json TEXT NOT NULL CHECK(json_valid(result_json)),
 created_at TEXT NOT NULL
) STRICT`

function sanitizeNotes(input:string):string{
 return input
  // التحكمية مقصودة هنا: هذا الحارس يزيل control characters قبل التخزين/العرض.
  .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g,'')
  .replace(/[<>]/g,'')
  .replace(/[\u200B\u2060\uFEFF]/g,'')
  .trim()
  .slice(0,500)
}

/** يطبّق الأمر الصريح داخل معاملة كتابة محجوزة؛ أي فشل يرجع كل الأجزاء.
 * يُستدعى فقط بعد تحقق الحالة وبناء الجلسة المتحقق منها في الخادم. */
export function applyDailyWorkRecordExplicit(db:Database.Database,command:DailyWorkRecordExplicitCommand,verifiedSession:VerifiedTaskProgressSession):DailyWorkRecordResult{
 if(!db.inTransaction||db.readonly||db.pragma('foreign_keys',{simple:true})!==1)throw new Error('أمر سجل العمل اليومي يتطلب معاملة كتابة محجوزة')
 db.exec(LEDGER_SCHEMA)
 const ledger=db.prepare('SELECT record_id,worker_id,project_id,days,wage_minor,result_json FROM domain_daily_work_ledger WHERE idempotency_key=?').get(command.idempotencyKey) as {record_id:number;worker_id:number;project_id:number|null;days:number;wage_minor:number;result_json:string}|undefined
 if(ledger){
  if(ledger.worker_id!==command.workerId||ledger.project_id!==command.projectId||!Object.is(ledger.days,command.days)||ledger.wage_minor!==command.wageMinor)throw new Error('مفتاح إعادة محاولة سجل العمل اليومي لا يطابق الأمر السابق — راجع البيانات قبل المتابعة')
  const replay=JSON.parse(ledger.result_json) as DailyWorkRecordResult
  return {...replay,replayed:true}
 }
 const claims=command.session
 if(claims.userId!==verifiedSession.userId||claims.roleId!==verifiedSession.roleId||claims.branchId!==verifiedSession.branchId||claims.employeeId!==verifiedSession.employeeId)throw new Error('هوية الجلسة المرسلة لا تطابق الجلسة المتحقق منها في الخادم')
 const info=db.prepare('SELECT app_revision,data_revision,stale FROM domain_migration_info WHERE id=1').get() as {app_revision:number;data_revision:number;stale:number}|undefined
 if(!info||info.app_revision!==command.expectedAppRevision||info.data_revision!==command.expectedDataRevision||info.stale!==0)throw new Error('مراجعة المجال المتوقعة لا تطابق الحالة الحالية — أعد الفتح ثم أعد المحاولة')
 const worker=db.prepare('SELECT id,daily_wage_minor FROM domain_daily_workers WHERE id=?').get(command.workerId) as {id:number;daily_wage_minor:number}|undefined
 if(!worker||worker.id!==command.workerId)throw new Error('العامل غير مسجل')
 if(command.projectId!==null){
  const project=db.prepare('SELECT id,branch_id,status,operational_status FROM domain_projects WHERE id=?').get(command.projectId) as {id:number;branch_id:number|null;status:string;operational_status:string|null}|undefined
  if(!project||project.id!==command.projectId)throw new Error('المشروع غير موجود')
  if(project.status==='completed')throw new Error('المشروع مقفل')
  if(project.status!=='active'||(project.operational_status!==null&&project.operational_status!=='running'))throw new Error('المشروع غير جارٍ أو مقفل — لا عمليات جديدة قبل مراجعته')
  if(verifiedSession.branchScopeId!==null&&project.branch_id!==verifiedSession.branchScopeId)throw new Error('السجل يتبع فرعاً خارج نطاق الجلسة المتحقق منها')
 }
 const wage=command.wageMinor ?? Math.round(worker.daily_wage_minor*command.days)
 if(!Number.isSafeInteger(wage)||wage<=0)throw new Error('الأجر يجب أن يكون مبلغاً موجباً صحيحاً')
 const countRow=db.prepare('SELECT COUNT(*) n FROM domain_daily_work_records').get() as {n:number}
 const position=countRow.n
 const nextIdRow=db.prepare('SELECT COALESCE(MAX(id),0)+1 next_id FROM domain_daily_work_records').get() as {next_id:number}
 const recordId=nextIdRow.next_id
 const record:DailyWorkRecordResult={id:recordId,workerId:command.workerId,projectId:command.projectId,date:command.date,days:command.days,wageMinor:wage,notes:sanitizeNotes(command.notes),settled:false,settlementId:null,dataRevision:command.expectedDataRevision+1,replayed:false}
 const keys=JSON.stringify(RECORD_KEYS)
 db.prepare(`INSERT INTO domain_daily_work_records (id,position,worker_id,project_id,work_date,days,wage_minor,notes,settled,settlement_id,payment_count,keys_json,extension_json)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
   recordId,position,command.workerId,command.projectId,Buffer.from(command.date,'utf16le'),command.days,wage,
   Buffer.from(command.notes,'utf16le'),0,null,null,keys,'{}')
 // دليل عدد السجلات يطابق العدد الفعلي بعد الإدراج.
 if(db.prepare('UPDATE domain_daily_work_manifest SET row_count=? WHERE collection=? AND row_count=?').run(position+1,'dailyWorkRecords',position).changes!==1)throw new Error('دليل عدد سجلات اليومية لا يطابق الحالة — تُرفض العملية')
 // شجرة التوافق: تُضاف عقدة السجل وأبناؤها في الموضع التالي لمصفوفة
 // dailyWorkRecords، وتُرفع أعداد الأبناء وعدد العقد في الدليل.
 const arrayNode=db.prepare(`SELECT arr.id,arr.child_count,arr.parent_id,arr.store
  FROM domain_state_tree_nodes root
  JOIN domain_state_tree_nodes state ON state.store=root.store AND state.parent_id=root.id AND state.key_utf16=?
  JOIN domain_state_tree_nodes arr ON arr.store=state.store AND arr.parent_id=state.id AND arr.key_utf16=? AND arr.kind='array'
  WHERE root.store='shopsys-data' AND root.parent_id IS NULL`).get(Buffer.from('state','utf16le'),Buffer.from('dailyWorkRecords','utf16le')) as {id:number;child_count:number;parent_id:number;store:string}|undefined
 if(!arrayNode)throw new Error('مصفوفة سجلات العمل اليومي غير موجودة في شجرة المجال — تُرفض العملية')
 if(arrayNode.child_count!==position)throw new Error('توافق سجلات العمل اليومي في شجرة المجال غير متطابق — تُرفض العملية')
 const maxIdRow=db.prepare('SELECT COALESCE(MAX(id),0) max_id FROM domain_state_tree_nodes').get() as {max_id:number}
 let nextNodeId=maxIdRow.max_id+1
 const insertNode=db.prepare('INSERT INTO domain_state_tree_nodes(id,store,parent_id,position,key_utf16,kind,text_utf16,number_ieee754,bool_value,child_count) VALUES(?,?,?,?,?,?,?,?,?,?)')
 const recordNodeId=nextNodeId++
 insertNode.run(recordNodeId,arrayNode.store,arrayNode.id,position,null,'object',null,null,null,RECORD_KEYS.length)
 const leafValues:[string,string,Buffer|number|null][]=[
  ['id','number',numberBlob(recordId)],
  ['workerId','number',numberBlob(command.workerId)],
  ['projectId',command.projectId===null?'null':'number',command.projectId===null?null:numberBlob(command.projectId)],
  ['date','string',Buffer.from(command.date,'utf16le')],
  ['days','number',numberBlob(command.days)],
  ['wageMinor','number',numberBlob(wage)],
  ['notes','string',Buffer.from(command.notes,'utf16le')],
  ['settled','boolean',0],
  ['settlementId','null',null],
 ]
 for(const [index,[key,kind,value]] of leafValues.entries()){
  insertNode.run(nextNodeId++,arrayNode.store,recordNodeId,index,Buffer.from(key,'utf16le'),kind,
   kind==='string'?(value as Buffer|null):null,
   kind==='number'?(value as Buffer):null,
   kind==='boolean'?(value as number):null,0)
 }
 if(db.prepare('UPDATE domain_state_tree_nodes SET child_count=? WHERE id=? AND kind=\'array\' AND child_count=?').run(position+1,arrayNode.id,position).changes!==1)throw new Error('تعذر تحديث توافق سجلات العمل اليومي')
 const manifestRow=db.prepare('SELECT node_count FROM domain_state_tree_manifest WHERE store=?').get(arrayNode.store) as {node_count:number}|undefined
 if(!manifestRow)throw new Error('دليل شجرة المجال مفقود — تُرفض العملية')
 if(db.prepare('UPDATE domain_state_tree_manifest SET node_count=? WHERE store=? AND node_count=?').run(manifestRow.node_count+RECORD_KEYS.length+1,arrayNode.store,manifestRow.node_count).changes!==1)throw new Error('تعذر تحديث دليل شجرة المجال')
 if(db.prepare('UPDATE domain_migration_info SET data_revision=?,stale=0 WHERE id=1 AND app_revision=? AND data_revision=? AND stale=0').run(command.expectedDataRevision+1,command.expectedAppRevision,command.expectedDataRevision).changes!==1)throw new Error('تعارض مراجعة أمر سجل العمل اليومي')
 db.prepare('INSERT INTO domain_daily_work_ledger(idempotency_key,record_id,worker_id,project_id,days,wage_minor,data_revision,result_json,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(command.idempotencyKey,recordId,command.workerId,command.projectId,command.days,wage,record.dataRevision,JSON.stringify(record),new Date().toISOString())
 return record
}

function numberBlob(value:number):Buffer{
 const blob=Buffer.alloc(8)
 blob.writeDoubleBE(value)
 return blob
}

/* ─────────────── معدّلات شجرة الحالة (تُبقي الشجرة متوافقة مع الجداول) ───────────────
 * تُحذف العقدة لنفس القيمة المتوقعة في شجرة المجال عند التسوية، مع رفع
 * دليل عدد العقد وأعداد الأبناء. أي تناقض يُلغِ العملية. */
type StateTreeInsert=Database.Statement
function buildStateTreeNode(insert:StateTreeInsert,store:string,parentId:number,position:number,key:Buffer|null,value:unknown,nextId:()=>number):number{
 const isObj=value!==null&&typeof value==='object'&&!Array.isArray(value)
 const isArr=Array.isArray(value)
 const kind=value===null?'null':isArr?'array':isObj?'object':typeof value
 const entries=isObj?Object.entries(value as Row):isArr?(value as unknown[]).map((v,i)=>[String(i),v] as [string,unknown]):[]
 const id=nextId()
 insert.run(id,store,parentId,position,key,kind,
  typeof value==='string'?Buffer.from(value,'utf16le'):null,
  typeof value==='number'?numberBlob(value):null,
  typeof value==='boolean'?(value?1:0):null,
  entries.length)
 let count=1
 for(const [index,[childKey,child]] of entries.entries()){
  count+=buildStateTreeNode(insert,store,id,index,isObj?Buffer.from(childKey,'utf16le'):null,child,nextId)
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
  WHERE root.store=\'shopsys-data\' AND root.parent_id IS NULL`).get(Buffer.from('state','utf16le'),Buffer.from(arrayKey,'utf16le')) as {id:number;child_count:number;store:string}|undefined
}
function findStateTreeItem(db:Database.Database,arrayKey:string,position:number):{id:number;child_count:number;store:string}|undefined{
 return db.prepare(`SELECT item.id,item.child_count,item.store
  FROM domain_state_tree_nodes root
  JOIN domain_state_tree_nodes state ON state.store=root.store AND state.parent_id=root.id AND state.key_utf16=?
  JOIN domain_state_tree_nodes arr ON arr.store=state.store AND arr.parent_id=state.id AND arr.key_utf16=? AND arr.kind=\'array\'
  JOIN domain_state_tree_nodes item ON item.store=arr.store AND item.parent_id=arr.id AND item.position=? AND item.kind=\'object\'
  WHERE root.store=\'shopsys-data\' AND root.parent_id IS NULL`).get(Buffer.from('state','utf16le'),Buffer.from(arrayKey,'utf16le'),position) as {id:number;child_count:number;store:string}|undefined
}
function findStateTreeLeaf(db:Database.Database,arrayKey:string,position:number,leafKey:string):{id:number;kind:string}|undefined{
 return db.prepare(`SELECT leaf.id,leaf.kind
  FROM domain_state_tree_nodes root
  JOIN domain_state_tree_nodes state ON state.store=root.store AND state.parent_id=root.id AND state.key_utf16=?
  JOIN domain_state_tree_nodes arr ON arr.store=state.store AND arr.parent_id=state.id AND arr.key_utf16=? AND arr.kind=\'array\'
  JOIN domain_state_tree_nodes item ON item.store=arr.store AND item.parent_id=arr.id AND item.position=? AND item.kind=\'object\'
  JOIN domain_state_tree_nodes leaf ON leaf.store=item.store AND leaf.parent_id=item.id AND leaf.key_utf16=?
  WHERE root.store=\'shopsys-data\' AND root.parent_id IS NULL`).get(Buffer.from('state','utf16le'),Buffer.from(arrayKey,'utf16le'),position,Buffer.from(leafKey,'utf16le')) as {id:number;kind:string}|undefined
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
/** يُلحِق عقدة طفل بعقدة كائن في شجرة المجال ويرفع دليل عدد العقد. */
function appendChildToStateTreeObject(db:Database.Database,parentId:number,store:string,key:string,value:unknown):number{
 const parent=db.prepare('SELECT child_count FROM domain_state_tree_nodes WHERE id=? AND kind=\'object\'').get(parentId) as {child_count:number}|undefined
 if(!parent)throw new Error('عقدة الكائن في شجرة المجال غير موجودة — تُرفض العملية')
 const pos=parent.child_count
 const insert=db.prepare('INSERT INTO domain_state_tree_nodes(id,store,parent_id,position,key_utf16,kind,text_utf16,number_ieee754,bool_value,child_count) VALUES(?,?,?,?,?,?,?,?,?,?)')
 const counter=stateTreeNextId(db)
 const count=buildStateTreeNode(insert,store,parentId,pos,Buffer.from(key,'utf16le'),value,counter.next)
 if(db.prepare('UPDATE domain_state_tree_nodes SET child_count=? WHERE id=? AND kind=\'object\' AND child_count=?').run(pos+1,parentId,pos).changes!==1)throw new Error('تعذر تحديث توافق عقدة الكائن')
 bumpStateTreeManifest(db,store,count)
 return count
}

/* ─────────────── أوامر المرحلة 3.5: تعديل السجل، التسوية، العامل ───────────────
 * تُطبّق داخل معاملة كتابة محجوزة مع جلسة متحقق منها؛ أي فشل يرجع كل الأجزاء. */

export interface DailyWorkUpdateCommandInput{
 recordId:number
 date:string
 days:number
 wageMinor:number
 notes?:string
 idempotencyKey:string
 session:DailyWorkRecordSessionClaims
 expectedAppRevision:number
 expectedDataRevision:number
}
export interface DailyWorkUpdateExplicitCommand extends Omit<DailyWorkUpdateCommandInput,'notes'>{notes:string}
export interface DailyWorkUpdateResult{id:number;date:string;days:number;wageMinor:number;notes:string;dataRevision:number;replayed:boolean}

/** يحقق من مدخلات تعديل السجل ويعيد أمرّاً معياريًّا. */
export function normalizeDailyWorkUpdateCommand(input:unknown):DailyWorkUpdateExplicitCommand{
 if(!object(input))throw new Error('أمر تعديل سجل العمل اليومي غير صحيح')
 const source=input as Record<string,unknown>
 const recordId=source.recordId,date=source.date,days=source.days,wageMinor=source.wageMinor,notes=source.notes,idempotencyKey=source.idempotencyKey,session=source.session
 if(typeof recordId!=='number'||!Number.isSafeInteger(recordId)||recordId<=0)throw new Error('معرف السجل غير صالح')
 if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))throw new Error('تاريخ العمل غير صحيح — استخدم صيغة YYYY-MM-DD')
 const parsed=new Date(`${date}T00:00:00Z`)
 if(Number.isNaN(parsed.getTime()))throw new Error('تاريخ العمل غير صحيح')
 if(typeof days!=='number'||!Number.isFinite(days)||Object.is(days,-0)||days<=0||days>31)throw new Error('عدد الأيام غير صحيح')
 if(typeof wageMinor!=='number'||!Number.isSafeInteger(wageMinor)||wageMinor<=0)throw new Error('الأجر يجب أن يكون مبلغاً موجباً صحيحاً')
 if(notes!==undefined&&notes!==null&&typeof notes!=='string')throw new Error('الملاحظات غير صالحة')
 if(typeof idempotencyKey!=='string'||idempotencyKey.length===0||idempotencyKey.length>MAX_IDEMPOTENCY_KEY_LENGTH)throw new Error('مفتاح إعادة المحاولة غير صالح')
 if(!object(session))throw new Error('هوية الجلسة غير صالحة')
 const sessionSource=session as Record<string,unknown>
 const sessionClaims:DailyWorkRecordSessionClaims={
  userId:sessionSource.userId===null||sessionSource.userId===undefined?null:(typeof sessionSource.userId==='number'&&Number.isSafeInteger(sessionSource.userId)&&sessionSource.userId>0?sessionSource.userId:(()=>{throw new Error('معرف المستخدم غير صالح')})()),
  roleId:typeof sessionSource.roleId==='string'&&sessionSource.roleId.length>0?sessionSource.roleId:(()=>{throw new Error('دور الجلسة غير صالح')})(),
  branchId:sessionSource.branchId===null||sessionSource.branchId===undefined?null:(typeof sessionSource.branchId==='number'&&Number.isSafeInteger(sessionSource.branchId)&&sessionSource.branchId>0?sessionSource.branchId:(()=>{throw new Error('معرف الفرع غير صالح')})()),
  employeeId:sessionSource.employeeId===null||sessionSource.employeeId===undefined?null:(typeof sessionSource.employeeId==='number'&&Number.isSafeInteger(sessionSource.employeeId)&&sessionSource.employeeId>0?sessionSource.employeeId:(()=>{throw new Error('معرف الموظف غير صالح')})()),
 }
 for(const revision of [source.expectedAppRevision,source.expectedDataRevision]){if(typeof revision!=='number'||!Number.isSafeInteger(revision)||revision<0)throw new Error('المراجعة المتوقعة غير صالحة')}
 return {recordId:recordId as number,date,days,wageMinor:wageMinor as number,notes:(notes===undefined||notes===null?'':notes) as string,idempotencyKey,session:sessionClaims,expectedAppRevision:source.expectedAppRevision as number,expectedDataRevision:source.expectedDataRevision as number}
}

/** يطبّق تعديل السجل داخل معاملة كتابة محجوزة؛ يُستدعى بعد تحقق الحالة. */
export function applyDailyWorkUpdateExplicit(db:Database.Database,command:DailyWorkUpdateExplicitCommand,verifiedSession:VerifiedTaskProgressSession):DailyWorkUpdateResult{
 if(!db.inTransaction||db.readonly||db.pragma('foreign_keys',{simple:true})!==1)throw new Error('أمر تعديل سجل العمل اليومي يتطلب معاملة كتابة محجوزة')
 db.exec(LEDGER_SCHEMA)
 const ledger=db.prepare('SELECT record_id,result_json FROM domain_daily_work_ledger WHERE idempotency_key=? AND record_id=?').get(command.idempotencyKey,command.recordId) as {record_id:number;result_json:string}|undefined
 if(ledger){
  const replay=JSON.parse(ledger.result_json) as DailyWorkUpdateResult
  if(replay.id!==command.recordId||replay.date!==command.date||!Object.is(replay.days,command.days)||replay.wageMinor!==command.wageMinor)throw new Error('مفتاح إعادة محاولة تعديل سجل العمل اليومي لا يطابق الأمر السابق — راجع البيانات قبل المتابعة')
  return {...replay,replayed:true}
 }
 const claims=command.session
 if(claims.userId!==verifiedSession.userId||claims.roleId!==verifiedSession.roleId||claims.branchId!==verifiedSession.branchId||claims.employeeId!==verifiedSession.employeeId)throw new Error('هوية الجلسة المرسلة لا تطابق الجلسة المتحقق منها في الخادم')
 const info=db.prepare('SELECT app_revision,data_revision,stale FROM domain_migration_info WHERE id=1').get() as {app_revision:number;data_revision:number;stale:number}|undefined
 if(!info||info.app_revision!==command.expectedAppRevision||info.data_revision!==command.expectedDataRevision||info.stale!==0)throw new Error('مراجعة المجال المتوقعة لا تطابق الحالة الحالية — أعد الفتح ثم أعد المحاولة')
 const row=db.prepare('SELECT id,position,worker_id,project_id,settled,settlement_id FROM domain_daily_work_records WHERE id=?').get(command.recordId) as {id:number;position:number;worker_id:number;project_id:number|null;settled:number;settlement_id:number|null}|undefined
 if(!row||row.id!==command.recordId)throw new Error('سجل العمل غير موجود')
 if(row.settled===1||row.settlement_id!==null)throw new Error('لا يُعدّل سجل صُرفت له دفعة — يلزم تصحيح محاسبي منسق')
 if(verifiedSession.branchScopeId!==null){
  const project=row.project_id===null?null:db.prepare('SELECT branch_id FROM domain_projects WHERE id=?').get(row.project_id) as {branch_id:number|null}|undefined
  const worker=db.prepare('SELECT id FROM domain_daily_workers WHERE id=?').get(row.worker_id) as {id:number}|undefined
  if(row.project_id!==null&&(!project||project.branch_id!==verifiedSession.branchScopeId))throw new Error('السجل يتبع فرعاً خارج نطاق الجلسة المتحقق منها')
  if(!worker)throw new Error('العامل غير مسجل')
 }
 // شجرة التوافق: تُحدَّث أوراق التاريخ والأيام والأجر والملاحظات في عقدة السجل.
 const field=db.prepare(`SELECT leaf.id,leaf.kind,leaf.text_utf16,leaf.number_ieee754
  FROM domain_state_tree_nodes root
  JOIN domain_state_tree_nodes state ON state.store=root.store AND state.parent_id=root.id AND state.key_utf16=?
  JOIN domain_state_tree_nodes arr ON arr.store=state.store AND arr.parent_id=state.id AND arr.key_utf16=? AND arr.kind='array'
  JOIN domain_state_tree_nodes item ON item.store=arr.store AND item.parent_id=arr.id AND item.position=? AND item.kind='object'
  JOIN domain_state_tree_nodes leaf ON leaf.store=item.store AND leaf.parent_id=item.id AND leaf.key_utf16=?
  WHERE root.store='shopsys-data' AND root.parent_id IS NULL`)
 const dateLeaf=field.get(Buffer.from('state','utf16le'),Buffer.from('dailyWorkRecords','utf16le'),row.position,Buffer.from('date','utf16le')) as {id:number;kind:string;text_utf16:Buffer|null}|undefined
 const daysLeaf=field.get(Buffer.from('state','utf16le'),Buffer.from('dailyWorkRecords','utf16le'),row.position,Buffer.from('days','utf16le')) as {id:number;kind:string;number_ieee754:Buffer|null}|undefined
 const wageLeaf=field.get(Buffer.from('state','utf16le'),Buffer.from('dailyWorkRecords','utf16le'),row.position,Buffer.from('wageMinor','utf16le')) as {id:number;kind:string;number_ieee754:Buffer|null}|undefined
 const notesLeaf=field.get(Buffer.from('state','utf16le'),Buffer.from('dailyWorkRecords','utf16le'),row.position,Buffer.from('notes','utf16le')) as {id:number;kind:string;text_utf16:Buffer|null}|undefined
 // تحديث الصف والشجرة مع شروط تحقق من القيمة السابقة.
 const current=db.prepare('SELECT work_date,days,wage_minor,notes FROM domain_daily_work_records WHERE id=?').get(command.recordId) as {work_date:Buffer;days:number;wage_minor:number;notes:Buffer|null}|undefined
 if(!current||!Buffer.isBuffer(current.work_date))throw new Error('سجل العمل غير قابل للفحص')
 if(!dateLeaf||dateLeaf.kind!=='string'||!Buffer.isBuffer(dateLeaf.text_utf16)||!dateLeaf.text_utf16.equals(current.work_date))throw new Error('توافق سجل العمل اليومي غير متطابق — تُرفض العملية')
 if(!daysLeaf||daysLeaf.kind!=='number'||!Buffer.isBuffer(daysLeaf.number_ieee754)||daysLeaf.number_ieee754.length!==8||!Object.is(daysLeaf.number_ieee754.readDoubleBE(),current.days))throw new Error('توافق سجل العمل اليومي غير متطابق — تُرفض العملية')
 if(!wageLeaf||wageLeaf.kind!=='number'||!Buffer.isBuffer(wageLeaf.number_ieee754)||wageLeaf.number_ieee754.length!==8||!Object.is(wageLeaf.number_ieee754.readDoubleBE(),current.wage_minor))throw new Error('توافق سجل العمل اليومي غير متطابق — تُرفض العملية')
 if(db.prepare('UPDATE domain_daily_work_records SET work_date=?,days=?,wage_minor=?,notes=? WHERE id=? AND work_date=? AND days=? AND wage_minor=?').run(Buffer.from(command.date,'utf16le'),command.days,command.wageMinor,Buffer.from(command.notes,'utf16le'),command.recordId,current.work_date,current.days,current.wage_minor).changes!==1)throw new Error('تغير السجل أثناء تنفيذ الأمر')
 const daysNum=Buffer.alloc(8);daysNum.writeDoubleBE(command.days)
 const wageNum=Buffer.alloc(8);wageNum.writeDoubleBE(command.wageMinor)
 if(db.prepare('UPDATE domain_state_tree_nodes SET text_utf16=? WHERE id=? AND kind=\'string\'').run(Buffer.from(command.date,'utf16le'),dateLeaf.id).changes!==1)throw new Error('تعذر تحديث توافق التاريخ')
 if(db.prepare('UPDATE domain_state_tree_nodes SET number_ieee754=? WHERE id=? AND kind=\'number\'').run(daysNum,daysLeaf.id).changes!==1)throw new Error('تعذر تحديث توافق الأيام')
 if(db.prepare('UPDATE domain_state_tree_nodes SET number_ieee754=? WHERE id=? AND kind=\'number\'').run(wageNum,wageLeaf.id).changes!==1)throw new Error('تعذر تحديث توافق الأجر')
 if(!notesLeaf||notesLeaf.kind!=='string'||!Buffer.isBuffer(notesLeaf.text_utf16))throw new Error('توافق سجل العمل اليومي غير متطابق — تُرفض العملية')
 if(db.prepare('UPDATE domain_state_tree_nodes SET text_utf16=? WHERE id=? AND kind=\'string\'').run(Buffer.from(command.notes,'utf16le'),notesLeaf.id).changes!==1)throw new Error('تعذر تحديث توافق الملاحظات')
 if(db.prepare('UPDATE domain_migration_info SET data_revision=?,stale=0 WHERE id=1 AND app_revision=? AND data_revision=? AND stale=0').run(command.expectedDataRevision+1,command.expectedAppRevision,command.expectedDataRevision).changes!==1)throw new Error('تعارض مراجعة أمر تعديل سجل العمل اليومي')
 const result:DailyWorkUpdateResult={id:command.recordId,date:command.date,days:command.days,wageMinor:command.wageMinor,notes:command.notes,dataRevision:command.expectedDataRevision+1,replayed:false}
 db.prepare('INSERT INTO domain_daily_work_ledger(idempotency_key,record_id,worker_id,project_id,days,wage_minor,data_revision,result_json,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(command.idempotencyKey,command.recordId,row.worker_id,row.project_id,command.days,command.wageMinor,result.dataRevision,JSON.stringify(result),new Date().toISOString())
 return result
}

/* ─────────────── أمر التسوية (المرحلة 3.5) ───────────────
 * يصرف أجور العامل غير المسددة عبر قيد محاسبي واحد ويُوزّع المبلغ على
 * السجلات الأقدم أولاً. يُنشئ قيود اليومية والتكاليف والمخصصات في
 * معاملة واحدة مع تراجع كامل. */

export interface DailyWorkSettleCommandInput{
 workerId:number
 treasury:string
 amountMinor?:number
 idempotencyKey:string
 session:DailyWorkRecordSessionClaims
 expectedAppRevision:number
 expectedDataRevision:number
}
export interface DailyWorkSettleResult{total:number;recordCount:number;dataRevision:number;replayed:boolean}

/** يحقق من مدخلات التسوية ويعيد أمرّاً معياريًّا. */
export function normalizeDailyWorkSettleCommand(input:unknown):DailyWorkSettleCommandInput{
 if(!object(input))throw new Error('أمر تسوية العمل اليومي غير صحيح')
 const source=input as Record<string,unknown>
 const workerId=source.workerId,treasury=source.treasury,amountMinor=source.amountMinor,idempotencyKey=source.idempotencyKey,session=source.session
 if(typeof workerId!=='number'||!Number.isSafeInteger(workerId)||workerId<=0)throw new Error('معرف العامل غير صالح')
 if(typeof treasury!=='string'||treasury.length===0)throw new Error('الخزينة غير صالحة')
 if(amountMinor!==undefined&&amountMinor!==null&&(typeof amountMinor!=='number'||!Number.isSafeInteger(amountMinor)||amountMinor<=0))throw new Error('مبلغ السداد يجب أن يكون موجباً صحيحاً')
 if(typeof idempotencyKey!=='string'||idempotencyKey.length===0||idempotencyKey.length>MAX_IDEMPOTENCY_KEY_LENGTH)throw new Error('مفتاح إعادة المحاولة غير صالح')
 if(!object(session))throw new Error('هوية الجلسة غير صالحة')
 const sessionSource=session as Record<string,unknown>
 const sessionClaims:DailyWorkRecordSessionClaims={
  userId:sessionSource.userId===null||sessionSource.userId===undefined?null:(typeof sessionSource.userId==='number'&&Number.isSafeInteger(sessionSource.userId)&&sessionSource.userId>0?sessionSource.userId:(()=>{throw new Error('معرف المستخدم غير صالح')})()),
  roleId:typeof sessionSource.roleId==='string'&&sessionSource.roleId.length>0?sessionSource.roleId:(()=>{throw new Error('دور الجلسة غير صالح')})(),
  branchId:sessionSource.branchId===null||sessionSource.branchId===undefined?null:(typeof sessionSource.branchId==='number'&&Number.isSafeInteger(sessionSource.branchId)&&sessionSource.branchId>0?sessionSource.branchId:(()=>{throw new Error('معرف الفرع غير صالح')})()),
  employeeId:sessionSource.employeeId===null||sessionSource.employeeId===undefined?null:(typeof sessionSource.employeeId==='number'&&Number.isSafeInteger(sessionSource.employeeId)&&sessionSource.employeeId>0?sessionSource.employeeId:(()=>{throw new Error('معرف الموظف غير صالح')})()),
 }
 for(const revision of [source.expectedAppRevision,source.expectedDataRevision]){if(typeof revision!=='number'||!Number.isSafeInteger(revision)||revision<0)throw new Error('المراجعة المتوقعة غير صالحة')}
 return {workerId:workerId as number,treasury,amountMinor:(amountMinor===undefined||amountMinor===null?undefined:amountMinor) as number|undefined,idempotencyKey,session:sessionClaims,expectedAppRevision:source.expectedAppRevision as number,expectedDataRevision:source.expectedDataRevision as number}
}

/** يطبّق التسوية داخل معاملة كتابة محجوزة؛ يُستدعى بعد تحقق الحالة. */
export function applyDailyWorkSettleExplicit(db:Database.Database,command:DailyWorkSettleCommandInput,verifiedSession:VerifiedTaskProgressSession):DailyWorkSettleResult{
 if(!db.inTransaction||db.readonly||db.pragma('foreign_keys',{simple:true})!==1)throw new Error('أمر تسوية العمل اليومي يتطلب معاملة كتابة محجوزة')
 db.exec(LEDGER_SCHEMA)
 const ledger=db.prepare('SELECT record_id,result_json FROM domain_daily_work_ledger WHERE idempotency_key=? AND record_id=0').get(command.idempotencyKey) as {record_id:number;result_json:string}|undefined
 if(ledger){
  const replay=JSON.parse(ledger.result_json) as DailyWorkSettleResult
  return {...replay,replayed:true}
 }
 const claims=command.session
 if(claims.userId!==verifiedSession.userId||claims.roleId!==verifiedSession.roleId||claims.branchId!==verifiedSession.branchId||claims.employeeId!==verifiedSession.employeeId)throw new Error('هوية الجلسة المرسلة لا تطابق الجلسة المتحقق منها في الخادم')
 const info=db.prepare('SELECT app_revision,data_revision,stale FROM domain_migration_info WHERE id=1').get() as {app_revision:number;data_revision:number;stale:number}|undefined
 if(!info||info.app_revision!==command.expectedAppRevision||info.data_revision!==command.expectedDataRevision||info.stale!==0)throw new Error('مراجعة المجال المتوقعة لا تطابق الحالة الحالية — أعد الفتح ثم أعد المحاولة')
 const worker=db.prepare('SELECT id,name_ar FROM domain_daily_workers WHERE id=?').get(command.workerId) as {id:number;name_ar:Buffer}|undefined
 if(!worker||worker.id!==command.workerId)throw new Error('العامل غير مسجل في الفرع أو غير فريد')
 if(verifiedSession.branchScopeId!==null){
  const branches=db.prepare('SELECT COUNT(*) n FROM domain_branches').get() as {n:number}
  if(branches.n>1&&!db.prepare('SELECT id FROM domain_branches WHERE id=? AND is_main=1').get(verifiedSession.branchScopeId))throw new Error('حدد الفرع قبل صرف الأجور')
 }
 // السجلات غير المسددة للعامل، مرتبة بالأقدم أولاً.
 const records=db.prepare('SELECT id,worker_id,project_id,work_date,days,wage_minor,settled,settlement_id,payment_count FROM domain_daily_work_records WHERE worker_id=? AND settled=0 ORDER BY work_date ASC,id ASC').all(command.workerId) as {id:number;worker_id:number;project_id:number|null;work_date:Buffer;days:number;wage_minor:number;settled:number;settlement_id:number|null;payment_count:number|null}[]
 if(records.length===0)throw new Error('لا أجور غير مسددة')
 // يُحسب المبلغ المدفوع من التخصيصات الحالية.
 let due=0
 for(const r of records){
  if(!Number.isSafeInteger(r.wage_minor)||r.wage_minor<=0)throw new Error('بيانات سجل اليومية غير متسقة؛ راجع السجل قبل الصرف')
  const paid=r.payment_count!==null?r.payment_count:0
  if(paid>=r.wage_minor)throw new Error('رصيد سجل اليومية غير متسق')
  due+=r.wage_minor-paid
 }
 if(!Number.isSafeInteger(due))throw new Error('الرصيد خارج الحدود الآمنة')
 if(due===0)throw new Error('لا أجور غير مسددة')
 const total=command.amountMinor ?? due
 if(!Number.isSafeInteger(total)||total<=0||total>due)throw new Error('مبلغ السداد يجب أن يكون موجباً ولا يتجاوز المتبقي')
 // يُوزّع المبلغ على السجلات الأقدم أولاً.
 let remaining=total
 const allocations:{id:number;project_id:number|null;amount:number}[]=[]
 for(const r of records){
  const paid=r.payment_count!==null?r.payment_count:0
  const amount=Math.min(remaining,r.wage_minor-paid)
  if(amount>0){allocations.push({id:r.id,project_id:r.project_id,amount});remaining-=amount}
 }
 if(remaining!==0)throw new Error('توزيع السداد غير مكتمل')
 const entryId=db.prepare('SELECT COALESCE(MAX(id),0)+1 next_id FROM domain_journal_entries').get() as {next_id:number}
 const entryDate=new Date().toISOString().slice(0,10)
 const entryDescription=`تسوية أجور يومية ${worker.name_ar.toString('utf16le')} (${allocations.length} سجل)`
 // كتابة قيد اليومية (صف واحد) مع خط محاسبي واحد، وقيود التكاليف للمشاريع المرتبطة.
 const entryCreated=new Date().toISOString()
 const entryPosition=(db.prepare('SELECT COALESCE(MAX(position),-1)+1 next_position FROM domain_journal_entries').get() as {next_position:number}).next_position
 db.prepare(`INSERT INTO domain_journal_entries(id,position,entry_number,date,description,source_type,source_id,source_collection,created_by,created_at,memo_only,line_count,present_keys_json,extension_json)
  VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(entryId.next_id,entryPosition,entryPosition,entryDate,entryDescription,'daily_wages',command.workerId,null,String(verifiedSession.userId),entryCreated,null,1,JSON.stringify(['id','entryNumber','date','description','sourceType','sourceId','createdBy','createdAt','reversedByEntryId','reversesEntryId']),'{}')
 db.prepare(`INSERT INTO domain_journal_lines(entry_id,position,account_code,debit,credit,note,present_keys_json,extension_json)
  VALUES(?,?,?,?,?,?,?,?)`).run(entryId.next_id,0,'5108',0,total,null,JSON.stringify(['accountCode','debit','credit']),'{}')
 // يُحدّث سجل فرع السطر التاريخي (غياب/null/رقم) ليكون متسقاً مع القيد الجديد.
 if(db.prepare('SELECT 1 FROM sqlite_master WHERE type=\'table\' AND name=\'domain_journal_line_branch_history\'').get()){
  db.prepare('INSERT INTO domain_journal_line_branch_history(entry_id,line_position,presence,branch_id) VALUES(?,?,?,?)').run(entryId.next_id,0,0,null)
 }
 // يُحدّث دليل المحاسبة ليعكس القيد الجديد، لئلا ينكسر تناسق الدليل لاحقاً.
 if(db.prepare('SELECT 1 FROM sqlite_master WHERE type=\'table\' AND name=\'domain_accounting_manifest\'').get()){
  const journalCount=(db.prepare('SELECT COUNT(*) n FROM domain_journal_entries').get() as {n:number}).n
  const journalRow=db.prepare('SELECT row_count FROM domain_accounting_manifest WHERE collection=\'journal\'').get() as {row_count:number}|undefined
  if(journalRow){
   if(db.prepare('UPDATE domain_accounting_manifest SET row_count=? WHERE collection=? AND row_count=?').run(journalCount,'journal',journalRow.row_count).changes!==1)throw new Error('تعذر تحديث دليل المحاسبة')
  }else{
   db.prepare('INSERT INTO domain_accounting_manifest(collection,row_count) VALUES(?,?)').run('journal',journalCount)
  }
 }
 let costPosition=(db.prepare('SELECT COALESCE(MAX(position),-1)+1 next_position FROM domain_project_costs').get() as {next_position:number}).next_position
 const byProject=new Map<number,number>()
 for(const a of allocations)if(a.project_id!==null)byProject.set(a.project_id,(byProject.get(a.project_id)??0)+a.amount)
 const costObjects:Row[]=[]
 for(const [projectId,amount] of byProject){
  const costDescription=`أجور يومية ${worker.name_ar.toString('utf16le')}`
  db.prepare(`INSERT INTO domain_project_costs(id,position,project_id,date,kind,description,amount_minor,payment,journal_entry_id,source,present_keys_json,extension_json)
   VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(costPosition,costPosition,projectId,entryDate,'labor',costDescription,amount,'cash',entryId.next_id,'daily_work',JSON.stringify(['id','projectId','date','kind','description','amountMinor','payment','journalEntryId','source']),'{}')
  costObjects.push({id:costPosition,projectId,date:entryDate,kind:'labor',description:costDescription,amountMinor:amount,payment:'cash',journalEntryId:entryId.next_id,source:'daily_work'})
  costPosition++
 }
 // يُحدّث دليل تكاليف المشروع ليعكس الصف الجديد، لئلا ينكسر تناسق الدليل لاحقاً.
 if(db.prepare('SELECT 1 FROM sqlite_master WHERE type=\'table\' AND name=\'domain_project_finance_manifest\'').get()){
  const costCount=(db.prepare('SELECT COUNT(*) n FROM domain_project_costs').get() as {n:number}).n
  const costRow=db.prepare('SELECT row_count FROM domain_project_finance_manifest WHERE collection=\'projectCosts\'').get() as {row_count:number}|undefined
  if(costRow){
   if(db.prepare('UPDATE domain_project_finance_manifest SET row_count=? WHERE collection=? AND row_count=?').run(costCount,'projectCosts',costRow.row_count).changes!==1)throw new Error('تعذر تحديث دليل تكاليف المشروع')
  }else{
   db.prepare('INSERT INTO domain_project_finance_manifest(collection,row_count) VALUES(?,?)').run('projectCosts',costCount)
  }
  // يضمن وجود جميع مجموعات الدليل (خمس مجموعات) لئلا ينكسر فحص التصميم.
  const costTables=new Map<string,string>([['projectExtracts','domain_project_extracts'],['projectCosts','domain_project_costs'],['retentionReleases','domain_retention_releases'],['clientAdvances','domain_client_advances'],['clientAdvanceRefunds','domain_client_advance_refunds']])
  const existing=new Set((db.prepare('SELECT collection FROM domain_project_finance_manifest').all() as {collection:string}[]).map((r)=>r.collection))
  for(const [collection,table] of costTables){
   if(!existing.has(collection)){
    const n=(db.prepare(`SELECT COUNT(*) n FROM ${table}`).get() as {n:number}).n
    db.prepare('INSERT INTO domain_project_finance_manifest(collection,row_count) VALUES(?,?)').run(collection,n)
   }
  }
 }
 // تحديث السجلات: مخصص + تسوية + مراجعة.
 for(const a of allocations){
  const r=records.find(x=>x.id===a.id)!
  const paid=r.payment_count!==null?r.payment_count:0
  const settled=paid+a.amount===r.wage_minor
  const oldKeysRow=db.prepare('SELECT keys_json FROM domain_daily_work_records WHERE id=?').get(a.id) as {keys_json:string}
  let newKeys:string[]
  try{newKeys=JSON.parse(String(oldKeysRow.keys_json)) as string[]}catch{newKeys=[]}
  if(!newKeys.includes('payments'))newKeys.push('payments')
  db.prepare('UPDATE domain_daily_work_records SET payment_count=?,settled=?,settlement_id=?,keys_json=? WHERE id=? AND settled=0').run(paid+1,settled?1:0,settled?entryId.next_id:null,JSON.stringify(newKeys),a.id)
  if(db.prepare('SELECT 1 FROM sqlite_master WHERE type=\'table\' AND name=\'domain_daily_work_payments\'').get()){
   const payPos=(db.prepare('SELECT COALESCE(MAX(position),-1)+1 next_position FROM domain_daily_work_payments WHERE record_id=?').get(a.id) as {next_position:number}).next_position
   db.prepare(`INSERT INTO domain_daily_work_payments(record_id,position,entry_id,amount_minor,keys_json,extension_json) VALUES(?,?,?,?,?,?)`).run(a.id,payPos,entryId.next_id,a.amount,JSON.stringify(['entryId','amountMinor']),'{}')
  }
 }
 if(stateTreeAvailable(db)){
   // شجرة التوافق: تُضاف عقدة قيد اليومية وتكاليف المشاريع وتُحدَّث عقدة السجل
   // (التسوية، مرجع التسوية، مدفوعات) لتبقى الشجرة مطابقة للجداول.
   const entryObject:Row={id:entryId.next_id,entryNumber:entryPosition,date:entryDate,description:entryDescription,sourceType:'daily_wages',sourceId:command.workerId,lines:[{accountCode:'5108',debit:0,credit:total}],createdBy:String(verifiedSession.userId),createdAt:entryCreated,reversedByEntryId:null,reversesEntryId:null}
   appendToStateTreeArray(db,'journal',entryObject)
   for(const cost of costObjects)appendToStateTreeArray(db,'projectCosts',cost)
   for(const a of allocations){
    const posRow=db.prepare('SELECT position FROM domain_daily_work_records WHERE id=?').get(a.id) as {position:number}
    const settledLeaf=findStateTreeLeaf(db,'dailyWorkRecords',posRow.position,'settled')
    if(settledLeaf&&settledLeaf.kind==='boolean'){
     if(db.prepare('UPDATE domain_state_tree_nodes SET bool_value=1 WHERE id=? AND kind=\'boolean\'').run(settledLeaf.id).changes!==1)throw new Error('تعذر تحديث توافق التسوية')
    }
    const settleLeaf=findStateTreeLeaf(db,'dailyWorkRecords',posRow.position,'settlementId')
    if(settleLeaf&&settleLeaf.kind==='null'){
     if(db.prepare('UPDATE domain_state_tree_nodes SET kind=\'number\',number_ieee754=?,text_utf16=NULL,bool_value=NULL WHERE id=? AND kind=\'null\'').run(numberBlob(entryId.next_id),settleLeaf.id).changes!==1)throw new Error('تعذر تحديث توافق مرجع التسوية')
    }
    const recordItem=findStateTreeItem(db,'dailyWorkRecords',posRow.position)
    if(recordItem)appendChildToStateTreeObject(db,recordItem.id,recordItem.store,'payments',[{entryId:entryId.next_id,amountMinor:a.amount}])
   }
 }
 if(db.prepare('UPDATE domain_migration_info SET data_revision=?,stale=0 WHERE id=1 AND app_revision=? AND data_revision=? AND stale=0').run(command.expectedDataRevision+1,command.expectedAppRevision,command.expectedDataRevision).changes!==1)throw new Error('تعارض مراجعة أمر تسوية العمل اليومي')
 const result:DailyWorkSettleResult={total,recordCount:allocations.length,dataRevision:command.expectedDataRevision+1,replayed:false}
 db.prepare('INSERT INTO domain_daily_work_ledger(idempotency_key,record_id,worker_id,project_id,days,wage_minor,data_revision,result_json,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(command.idempotencyKey,0,command.workerId,null,0,total,result.dataRevision,JSON.stringify(result),new Date().toISOString())
 return result
}
