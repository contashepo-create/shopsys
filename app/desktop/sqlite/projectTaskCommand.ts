/** أمر علائقي محدود لتقدم مهمة، مع تحديث شجرة التوافق داخل معاملة الحفظ. */
import type Database from 'better-sqlite3'
import { isDeepStrictEqual } from 'node:util'
import { parseLosslessStateJson } from './design/state-tree-domain-codec.ts'
import type { FiscalYear } from '../../src/core/fiscal.ts'

type Row=Record<string,unknown>
export type ProjectTaskProgressCommand={id:number;position:number;projectId:number;previous:number;progress:number;oldStatus:string;status:string}
const object=(value:unknown):value is Row=>value!==null&&typeof value==='object'&&!Array.isArray(value)

/* ─────────────── أمر علائقي صريح لتقدم المهمة (المرحلة 3.3) ───────────────
 * المسار أعلاه (اكتشاف فرق اللقطة) بقي كاحتياطي توافق للقطات القديمة فقط.
 * المسار المسؤول يتلقى مدخلات محددة، ويتحقق من الجلسة والصلاحية والفرع
 * داخل الخادم من الحالة المتحقق منها، ويفرض مراجعة متوقعة ومفتاح تكرار،
 * ويكتب الصفوف والأدلة في معاملة واحدة. لا تعتبر الصلاحية المرسلة من
 * العميل حقيقة إلا بعد مطابقتها للجلسة المتحقق منها. */

export interface ProjectTaskProgressSessionClaims{userId:number|null;roleId:string;branchId:number|null;employeeId:number|null}
export interface ProjectTaskProgressCommandInput{taskId:number;projectId:number;progress:number;idempotencyKey:string;session:ProjectTaskProgressSessionClaims;expectedAppRevision:number;expectedDataRevision:number;expectedPreviousProgress:number}
export interface ProjectTaskProgressExplicitCommand extends ProjectTaskProgressCommandInput{status:string}
export interface VerifiedTaskProgressSession{userId:number|null;roleId:string;branchId:number|null;employeeId:number|null;branchScopeId:number|null;fiscalYears:FiscalYear[]}
export interface ProjectTaskProgressResult{taskId:number;projectId:number;previousProgress:number;progress:number;status:string;dataRevision:number;replayed:boolean}
const MAX_IDEMPOTENCY_KEY_LENGTH=200

function requireFiniteProgress(value:unknown,label:string):number{
 if(typeof value!=='number'||!Number.isFinite(value)||Object.is(value,-0)||value<0||value>100)throw new Error(`${label} يجب أن يكون عدداً بين 0 و100`)
 return value
}

/** يحقق من المدخلات ويعيد أمرّاً معياريًّا؛ أي قيمة غير قابلة للإثبات تُرفَض. */
export function normalizeProjectTaskProgressCommand(input:unknown):ProjectTaskProgressExplicitCommand{
 if(!object(input))throw new Error('أمر تقدم المهمة غير صحيح')
 const source=input as Record<string,unknown>
 const taskId=source.taskId,projectId=source.projectId,progress=source.progress,idempotencyKey=source.idempotencyKey
 const session=source.session,expectedAppRevision=source.expectedAppRevision,expectedDataRevision=source.expectedDataRevision,expectedPreviousProgress=source.expectedPreviousProgress
 if(typeof taskId!=='number'||!Number.isSafeInteger(taskId)||taskId<=0)throw new Error('معرف المهمة غير صالح')
 if(typeof projectId!=='number'||!Number.isSafeInteger(projectId)||projectId<=0)throw new Error('معرف المشروع غير صالح')
 const progressValue=requireFiniteProgress(progress,'نسبة الإنجاز')
 if(typeof idempotencyKey!=='string'||idempotencyKey.length===0||idempotencyKey.length>MAX_IDEMPOTENCY_KEY_LENGTH)throw new Error('مفتاح إعادة المحاولة غير صالح')
 if(!object(session))throw new Error('هوية الجلسة غير صالحة')
 const sessionSource=session as Record<string,unknown>
 const sessionClaims:ProjectTaskProgressSessionClaims={
  userId:sessionSource.userId===null||sessionSource.userId===undefined?null:(typeof sessionSource.userId==='number'&&Number.isSafeInteger(sessionSource.userId)&&sessionSource.userId>0?sessionSource.userId:(()=>{throw new Error('معرف المستخدم غير صالح')})()),
  roleId:typeof sessionSource.roleId==='string'&&sessionSource.roleId.length>0?sessionSource.roleId:(()=>{throw new Error('دور الجلسة غير صالح')})(),
  branchId:sessionSource.branchId===null||sessionSource.branchId===undefined?null:(typeof sessionSource.branchId==='number'&&Number.isSafeInteger(sessionSource.branchId)&&sessionSource.branchId>0?sessionSource.branchId:(()=>{throw new Error('معرف الفرع غير صالح')})()),
  employeeId:sessionSource.employeeId===null||sessionSource.employeeId===undefined?null:(typeof sessionSource.employeeId==='number'&&Number.isSafeInteger(sessionSource.employeeId)&&sessionSource.employeeId>0?sessionSource.employeeId:(()=>{throw new Error('معرف الموظف غير صالح')})()),
 }
 for(const revision of [expectedAppRevision,expectedDataRevision]){if(typeof revision!=='number'||!Number.isSafeInteger(revision)||revision<0)throw new Error('المراجعة المتوقعة غير صالحة')}
 const previousProgress=requireFiniteProgress(expectedPreviousProgress,'المراجعة المتوقعة للتقدم')
 if(progressValue<previousProgress)throw new Error('تقدم المهمة تراكمي لا يتراجع')
 return {taskId,projectId,progress:progressValue,idempotencyKey,session:sessionClaims,expectedAppRevision:expectedAppRevision as number,expectedDataRevision:expectedDataRevision as number,expectedPreviousProgress:previousProgress,status:progressValue>=100?'done':progressValue>0?'in_progress':'pending'}
}

/** يبني جلسة متحقق منها من لقطة التطبيق المتحقق منها في الخادم؛ لا تؤخذ
 * سلطة العميل من الحمولة وحدها. المالك له نطاق غير مقيد، والمستخدم
 * التابع يُحصر بنطاقه في الفرع المتحقق منه. يُمرَّر لقطة مخزن التطبيق
 * (shopsys-app) بشكل اختياري لقراءة السنوات المالية المقفلة. */
export function buildVerifiedTaskProgressSession(appPayloadJson:string,appStorePayloadJson?:string|null):VerifiedTaskProgressSession{
 let parsed:unknown
 try{parsed=JSON.parse(appPayloadJson)}catch{throw new Error('لقطة التطبيق المتحقق منها غير قابلة للتحليل')}
 if(!object(parsed))throw new Error('لقطة التطبيق المتحقق منها غير صالحة')
 const wrapped=parsed as {state?:unknown}
 const state=wrapped.state&&typeof wrapped.state==='object'&&!Array.isArray(wrapped.state)?wrapped.state as Record<string,unknown>:parsed as Record<string,unknown>
 const users=Array.isArray(state.appUsers)?state.appUsers:[]
 const branches=Array.isArray(state.branches)?state.branches:[]
 const currentUserId=typeof state.currentUserId==='number'?state.currentUserId:null
 let fiscalYears:FiscalYear[]=[]
 if(appStorePayloadJson){
  try{
   const parsedApp=JSON.parse(appStorePayloadJson)
   if(object(parsedApp)){
    const wrappedApp=parsedApp as {state?:unknown}
    const appState=wrappedApp.state&&typeof wrappedApp.state==='object'&&!Array.isArray(wrappedApp.state)?wrappedApp.state as Record<string,unknown>:parsedApp as Record<string,unknown>
    const years=Array.isArray(appState.fiscalYears)?appState.fiscalYears:[]
    fiscalYears=years.filter((row):row is FiscalYear=>object(row)).map((row)=>({
     id:Number(row.id),branchId:typeof row.branchId==='number'?row.branchId:undefined,
     nameAr:String(row.nameAr),startDate:String(row.startDate),endDate:String(row.endDate),
     status:row.status==='closed'?'closed':'open',
    }))
   }
  }catch{fiscalYears=[]}
 }
 if(currentUserId===null)return {userId:null,roleId:'owner',branchId:null,employeeId:null,branchScopeId:null,fiscalYears}
 const user=users.find((row):row is Record<string,unknown>=>object(row)&&row.id===currentUserId)
 if(!user)throw new Error('المستخدم الحالي غير موجود في لقطة التطبيق المتحقق منها')
 if(user.active!==true)throw new Error('المستخدم الحالي غير نشط — تُرفض العملية')
 const roleId=typeof user.roleId==='string'&&user.roleId.length>0?user.roleId:'owner'
 if(roleId==='owner')return {userId:currentUserId,roleId,branchId:typeof user.branchId==='number'?user.branchId:null,employeeId:typeof user.employeeId==='number'?user.employeeId:null,branchScopeId:null,fiscalYears}
 const branchId=typeof user.branchId==='number'?user.branchId:null
 if(branchId!==null)return {userId:currentUserId,roleId,branchId,employeeId:typeof user.employeeId==='number'?user.employeeId:null,branchScopeId:branchId,fiscalYears}
 const employeeId=typeof user.employeeId==='number'?user.employeeId:null
 if(employeeId!==null){const employee=Array.isArray(state.employees)?state.employees.find((row):row is Record<string,unknown>=>object(row)&&row.id===employeeId):null
  if(employee&&typeof employee.branchId==='number')return {userId:currentUserId,roleId,branchId:null,employeeId,branchScopeId:employee.branchId,fiscalYears}}
 const activeBranch=branches.find((row):row is Record<string,unknown>=>object(row)&&row.id===state.activeBranchId)
 if(activeBranch&&activeBranch.isMain===true&&typeof activeBranch.id==='number')return {userId:currentUserId,roleId,branchId:null,employeeId,branchScopeId:activeBranch.id,fiscalYears}
 return {userId:currentUserId,roleId,branchId:null,employeeId,branchScopeId:null,fiscalYears}
}

const LEDGER_SCHEMA=`CREATE TABLE IF NOT EXISTS domain_task_progress_ledger (
 idempotency_key TEXT PRIMARY KEY,
 task_id INTEGER NOT NULL,
 project_id INTEGER NOT NULL,
 progress REAL NOT NULL,
 status_utf16 BLOB NOT NULL,
 data_revision INTEGER NOT NULL,
 result_json TEXT NOT NULL CHECK(json_valid(result_json)),
 created_at TEXT NOT NULL
) STRICT`

/** يطبّق الأمر الصريح داخل معاملة كتابة محجوزة؛ أي فشل يرجع كل الأجزاء.
 * يُستدعى فقط بعد تحقق الحالة وبناء الجلسة المتحقق منها في الخادم. */
export function applyProjectTaskProgressExplicit(db:Database.Database,command:ProjectTaskProgressExplicitCommand,verifiedSession:VerifiedTaskProgressSession):ProjectTaskProgressResult{
 if(!db.inTransaction||db.readonly||db.pragma('foreign_keys',{simple:true})!==1)throw new Error('أمر تقدم المهمة يتطلب معاملة كتابة محجوزة')
 db.exec(LEDGER_SCHEMA)
 const ledger=db.prepare('SELECT task_id,project_id,progress,result_json FROM domain_task_progress_ledger WHERE idempotency_key=?').get(command.idempotencyKey) as {task_id:number;project_id:number;progress:number;result_json:string}|undefined
 if(ledger){
  if(ledger.task_id!==command.taskId||ledger.project_id!==command.projectId||!Object.is(ledger.progress,command.progress))throw new Error('مفتاح إعادة محاولة تقدم المهمة لا يطابق الأمر السابق — راجع البيانات قبل المتابعة')
  const replay=JSON.parse(ledger.result_json) as ProjectTaskProgressResult
  return {...replay,replayed:true}
 }
 const claims=command.session
 if(claims.userId!==verifiedSession.userId||claims.roleId!==verifiedSession.roleId||claims.branchId!==verifiedSession.branchId||claims.employeeId!==verifiedSession.employeeId)throw new Error('هوية الجلسة المرسلة لا تطابق الجلسة المتحقق منها في الخادم')
 const info=db.prepare('SELECT app_revision,data_revision,stale FROM domain_migration_info WHERE id=1').get() as {app_revision:number;data_revision:number;stale:number}|undefined
 if(!info||info.app_revision!==command.expectedAppRevision||info.data_revision!==command.expectedDataRevision||info.stale!==0)throw new Error('مراجعة المجال المتوقعة لا تطابق الحالة الحالية — أعد الفتح ثم أعد المحاولة')
 const row=db.prepare(`SELECT t.position,t.project_id,t.progress_percent,t.status_utf16,p.branch_id,p.status,p.operational_status
  FROM domain_project_tasks t JOIN domain_projects p ON p.id=t.project_id WHERE t.id=?`).get(command.taskId) as {position:number;project_id:number;progress_percent:number;status_utf16:Buffer;branch_id:number|null;status:string;operational_status:string|null}|undefined
 if(!row||row.project_id!==command.projectId)throw new Error('المهمة أو مرجع المشروع لا يطابق الأمر')
 if(verifiedSession.branchScopeId!==null&&row.branch_id!==verifiedSession.branchScopeId)throw new Error('المهمة تتبع فرعاً خارج نطاق الجلسة المتحقق منها')
 if(row.status!=='active'||(row.operational_status!==null&&row.operational_status!=='running'))throw new Error('المشروع غير قيد التشغيل — تُرفض العملية')
 if(!Object.is(row.progress_percent,command.expectedPreviousProgress))throw new Error('مراجعة المهمة المتوقعة لا تطابق التقدم الحالي — أعد المحاولة بعد إعادة الفتح')
 if(command.progress<row.progress_percent)throw new Error('تقدم المهمة تراكمي لا يتراجع')
 if(!Buffer.isBuffer(row.status_utf16))throw new Error('حالة المهمة غير قابلة للفحص')
 const field=db.prepare(`SELECT leaf.id,leaf.kind,leaf.number_ieee754,leaf.text_utf16
  FROM domain_state_tree_nodes root
  JOIN domain_state_tree_nodes state ON state.store=root.store AND state.parent_id=root.id AND state.key_utf16=?
  JOIN domain_state_tree_nodes collection ON collection.store=state.store AND collection.parent_id=state.id AND collection.key_utf16=? AND collection.kind='array'
  JOIN domain_state_tree_nodes item ON item.store=collection.store AND item.parent_id=collection.id AND item.position=? AND item.kind='object'
  JOIN domain_state_tree_nodes leaf ON leaf.store=item.store AND leaf.parent_id=item.id AND leaf.key_utf16=?
  WHERE root.store='shopsys-data' AND root.parent_id IS NULL`)
 const progress=field.get(Buffer.from('state','utf16le'),Buffer.from('projectTasks','utf16le'),row.position,Buffer.from('progressPercent','utf16le')) as {id:number;kind:string;number_ieee754:Buffer|null}|undefined
 const status=field.get(Buffer.from('state','utf16le'),Buffer.from('projectTasks','utf16le'),row.position,Buffer.from('status','utf16le')) as {id:number;kind:string;text_utf16:Buffer|null}|undefined
 if(!progress||progress.kind!=='number'||!Buffer.isBuffer(progress.number_ieee754)||progress.number_ieee754.length!==8||!Object.is(progress.number_ieee754.readDoubleBE(),row.progress_percent)||!status||status.kind!=='string'||!Buffer.isBuffer(status.text_utf16)||!status.text_utf16.equals(row.status_utf16))throw new Error('توافق المهمة في شجرة المجال غير متطابق — تُرفض العملية')
 const number=Buffer.alloc(8);number.writeDoubleBE(command.progress)
 if(db.prepare('UPDATE domain_project_tasks SET progress_percent=?,status_utf16=? WHERE id=? AND progress_percent=? AND status_utf16=?').run(command.progress,Buffer.from(command.status,'utf16le'),command.taskId,command.expectedPreviousProgress,row.status_utf16).changes!==1)throw new Error('تغيرت المهمة أثناء تنفيذ الأمر')
 if(db.prepare('UPDATE domain_state_tree_nodes SET number_ieee754=? WHERE id=? AND kind=\'number\'').run(number,progress.id).changes!==1||db.prepare('UPDATE domain_state_tree_nodes SET text_utf16=? WHERE id=? AND kind=\'string\'').run(Buffer.from(command.status,'utf16le'),status.id).changes!==1)throw new Error('تعذر تحديث توافق المهمة')
 if(db.prepare('UPDATE domain_migration_info SET data_revision=?,stale=0 WHERE id=1 AND app_revision=? AND data_revision=? AND stale=0').run(command.expectedDataRevision+1,command.expectedAppRevision,command.expectedDataRevision).changes!==1)throw new Error('تعارض مراجعة أمر المهمة')
 const result:ProjectTaskProgressResult={taskId:command.taskId,projectId:command.projectId,previousProgress:command.expectedPreviousProgress,progress:command.progress,status:command.status,dataRevision:command.expectedDataRevision+1,replayed:false}
 db.prepare('INSERT INTO domain_task_progress_ledger(idempotency_key,task_id,project_id,progress,status_utf16,data_revision,result_json,created_at) VALUES(?,?,?,?,?,?,?,?)').run(command.idempotencyKey,command.taskId,command.projectId,command.progress,Buffer.from(command.status,'utf16le'),result.dataRevision,JSON.stringify(result),new Date().toISOString())
 return result
}

/** يستعمل المسار القديم عند أي فرق إضافي أو حمولة غير قابلة للفحص الكامل. */
export function detectProjectTaskProgressCommand(before:string,after:string):ProjectTaskProgressCommand|null{
 try{
  parseLosslessStateJson(before);parseLosslessStateJson(after)
  const old:unknown=JSON.parse(before),next:unknown=JSON.parse(after)
  if(!object(old)||!object(old.state)||!object(next)||!object(next.state))return null
  const previous=old.state.projectTasks,updated=next.state.projectTasks
  if(!Array.isArray(previous)||!Array.isArray(updated)||previous.length!==updated.length)return null
  const changed=previous.map((row,index)=>isDeepStrictEqual(row,updated[index])?-1:index).filter(index=>index>=0)
  if(changed.length!==1)return null
  const position=changed[0],a=previous[position],b=updated[position]
  if(!object(a)||!object(b)||typeof a.id!=='number'||!Number.isSafeInteger(a.id)||a.id<=0||a.id!==b.id||typeof a.projectId!=='number'||!Number.isSafeInteger(a.projectId)||a.projectId<=0||a.projectId!==b.projectId)return null
  if(typeof a.progressPercent!=='number'||!Number.isFinite(a.progressPercent)||Object.is(a.progressPercent,-0)||typeof b.progressPercent!=='number'||!Number.isFinite(b.progressPercent)||Object.is(b.progressPercent,-0)||b.progressPercent<=a.progressPercent||b.progressPercent>100||a.progressPercent<0)return null
  const status=b.progressPercent>=100?'done':b.progressPercent>0?'in_progress':'pending'
  if(!['pending','in_progress','done'].includes(String(a.status))||b.status!==status)return null
  const originalProgress=b.progressPercent,originalStatus=b.status
  b.progressPercent=a.progressPercent;b.status=a.status
  // isDeepStrictEqual ignores object key order, but the persisted compatibility
  // tree preserves it. Do not take this shortcut if any keys were reordered.
  const onlyChange=isDeepStrictEqual(old,next)&&JSON.stringify(old)===JSON.stringify(next)
  b.progressPercent=originalProgress;b.status=originalStatus
  if(!onlyChange)return null
  return {id:a.id,position,projectId:a.projectId,previous:a.progressPercent,progress:originalProgress,oldStatus:String(a.status),status}
 }catch{return null}
}

type TreeField={id:number;kind:string;number_ieee754:Buffer|null;text_utf16:Buffer|null}
/** لا يُستدعى إلا بعد التحقق من الحالة وتحت حجز المعاملة؛ لا ينشر لقطة بنفسه. */
export function applyProjectTaskProgressCommand(db:Database.Database,command:ProjectTaskProgressCommand,appRevision:number,dataRevision:number):boolean{
 if(!db.inTransaction||db.readonly||db.pragma('foreign_keys',{simple:true})!==1)throw new Error('أمر المهمة يتطلب معاملة كتابة محجوزة')
 if(!Number.isSafeInteger(command.id)||command.id<=0||!Number.isSafeInteger(command.position)||command.position<0||!Number.isSafeInteger(command.projectId)||command.projectId<=0||!Number.isFinite(command.previous)||command.previous<0||!Number.isFinite(command.progress)||command.progress<=command.previous||command.progress>100||command.status!==(command.progress>=100?'done':'in_progress')||!['pending','in_progress','done'].includes(command.oldStatus)||!Number.isSafeInteger(appRevision)||appRevision<0||!Number.isSafeInteger(dataRevision)||dataRevision<0||dataRevision>=Number.MAX_SAFE_INTEGER)throw new Error('أمر تقدم المهمة غير صالح')
 if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='domain_project_tasks'").get())return false
 const row=db.prepare(`SELECT t.position,t.project_id,t.progress_percent,t.status_utf16,p.status,p.operational_status
  FROM domain_project_tasks t JOIN domain_projects p ON p.id=t.project_id WHERE t.id=?`).get(command.id) as {position:number;project_id:number;progress_percent:number;status_utf16:Buffer;status:string;operational_status:string|null}|undefined
 if(!row||row.position!==command.position||row.project_id!==command.projectId||!Object.is(row.progress_percent,command.previous)||!Buffer.isBuffer(row.status_utf16)||!row.status_utf16.equals(Buffer.from(command.oldStatus,'utf16le'))||row.status!=='active'||(row.operational_status!==null&&row.operational_status!=='running'))return false
 const field=db.prepare(`SELECT leaf.id,leaf.kind,leaf.number_ieee754,leaf.text_utf16
  FROM domain_state_tree_nodes root
  JOIN domain_state_tree_nodes state ON state.store=root.store AND state.parent_id=root.id AND state.key_utf16=?
  JOIN domain_state_tree_nodes collection ON collection.store=state.store AND collection.parent_id=state.id AND collection.key_utf16=? AND collection.kind='array'
  JOIN domain_state_tree_nodes item ON item.store=collection.store AND item.parent_id=collection.id AND item.position=? AND item.kind='object'
  JOIN domain_state_tree_nodes leaf ON leaf.store=item.store AND leaf.parent_id=item.id AND leaf.key_utf16=?
  WHERE root.store='shopsys-data' AND root.parent_id IS NULL`)
 const progress=field.get(Buffer.from('state','utf16le'),Buffer.from('projectTasks','utf16le'),command.position,Buffer.from('progressPercent','utf16le')) as TreeField|undefined
 const status=field.get(Buffer.from('state','utf16le'),Buffer.from('projectTasks','utf16le'),command.position,Buffer.from('status','utf16le')) as TreeField|undefined
 if(!progress||progress.kind!=='number'||!Buffer.isBuffer(progress.number_ieee754)||progress.number_ieee754.length!==8||!Object.is(progress.number_ieee754.readDoubleBE(),command.previous)||!status||status.kind!=='string'||!Buffer.isBuffer(status.text_utf16)||!status.text_utf16.equals(row.status_utf16))return false
 const number=Buffer.alloc(8);number.writeDoubleBE(command.progress)
 if(db.prepare('UPDATE domain_project_tasks SET progress_percent=?,status_utf16=? WHERE id=? AND progress_percent=? AND status_utf16=?').run(command.progress,Buffer.from(command.status,'utf16le'),command.id,command.previous,row.status_utf16).changes!==1)throw new Error('تغيرت المهمة أثناء تنفيذ الأمر')
 if(db.prepare('UPDATE domain_state_tree_nodes SET number_ieee754=? WHERE id=? AND kind=\'number\'').run(number,progress.id).changes!==1||db.prepare('UPDATE domain_state_tree_nodes SET text_utf16=? WHERE id=? AND kind=\'string\'').run(Buffer.from(command.status,'utf16le'),status.id).changes!==1)throw new Error('تعذر تحديث توافق المهمة')
 if(db.prepare('UPDATE domain_migration_info SET data_revision=?,stale=0 WHERE id=1 AND app_revision=? AND data_revision=? AND stale=0').run(dataRevision+1,appRevision,dataRevision).changes!==1)throw new Error('تعارض مراجعة أمر المهمة')
 return true
}
