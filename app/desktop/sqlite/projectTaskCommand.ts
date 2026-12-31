/** أمر علائقي محدود لتقدم مهمة، مع تحديث شجرة التوافق داخل معاملة الحفظ. */
import type Database from 'better-sqlite3'
import { isDeepStrictEqual } from 'node:util'
import { parseLosslessStateJson } from './design/state-tree-domain-codec.ts'

type Row=Record<string,unknown>
export type ProjectTaskProgressCommand={id:number;position:number;projectId:number;previous:number;progress:number;oldStatus:string;status:string}
const object=(value:unknown):value is Row=>value!==null&&typeof value==='object'&&!Array.isArray(value)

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
