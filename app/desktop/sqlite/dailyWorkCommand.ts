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
