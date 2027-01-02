/** أوامر علائقية صريحة لبنود الكميات BOQ (المرحلة 3.6): إضافة بند وتعديله.
 * يتلقى الأمر مدخلات محددة ويتحقق من الجلسة والصلاحية داخل الخادم من الحالة
 * المتحقق منها، ويكتب صف البند وشجرة التوافق ودليل التكرار في معاملة كتابة
 * واحدة مع تراجع كامل عند الفشل. */
import type Database from 'better-sqlite3'
import type { VerifiedTaskProgressSession } from './projectTaskCommand.ts'

type Row=Record<string,unknown>
export interface BoqItemSessionClaims{userId:number|null;roleId:string;branchId:number|null;employeeId:number|null}
export interface BoqAddCommandInput{
 projectId:number
 sectionId?:string|null
 code:string
 nameAr?:string
 notes?:string
 descriptionAr:string
 unit:string
 qty:number
 unitPriceMinor:number
 estCostMinor?:number
 idempotencyKey:string
 session:BoqItemSessionClaims
 expectedAppRevision:number
 expectedDataRevision:number
}
export interface BoqUpdateChanges{
 code?:string
 descriptionAr?:string
 unit?:string
 qty?:number
 unitPriceMinor?:number
 estCostMinor?:number
}
export interface BoqUpdateCommandInput{
 boqItemId:number
 changes:BoqUpdateChanges
 idempotencyKey:string
 session:BoqItemSessionClaims
 expectedAppRevision:number
 expectedDataRevision:number
}
export interface BoqItemResult{
 id:number;projectId:number;sectionId:string|null;code:string;nameAr:string|null;notes:string|null
 descriptionAr:string;unit:string;qty:number;unitPriceMinor:number;estCostMinor:number;progressPercent:number
 dataRevision:number;replayed:boolean
}
const MAX_IDEMPOTENCY_KEY_LENGTH=200
const BOQ_LEDGER_SCHEMA=`CREATE TABLE IF NOT EXISTS domain_boq_ledger (
 idempotency_key TEXT PRIMARY KEY,
 boq_item_id INTEGER NOT NULL,
 project_id INTEGER NOT NULL,
 data_revision INTEGER NOT NULL,
 result_json TEXT NOT NULL CHECK(json_valid(result_json)),
 created_at TEXT NOT NULL
) STRICT`
const BOQ_ITEM_KEYS=['id','projectId','sectionId','code','nameAr','notes','descriptionAr','unit','qty','unitPriceMinor','estCostMinor','progressPercent'] as const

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
   if(db.prepare('UPDATE domain_state_tree_nodes SET text_utf16=?,number_ieee754=NULL,bool_value=NULL WHERE id=? AND kind=\'string\'').run(textBlob(String(value)),leaf.id).changes!==1)throw new Error('تعذر تحديث توافق نص البند')
  }else if(leaf.kind==='number'){
   if(db.prepare('UPDATE domain_state_tree_nodes SET number_ieee754=?,text_utf16=NULL,bool_value=NULL WHERE id=? AND kind=\'number\'').run(numberBlob(Number(value)),leaf.id).changes!==1)throw new Error('تعذر تحديث توافق عدد البند')
  }else if(leaf.kind==='boolean'){
   if(db.prepare('UPDATE domain_state_tree_nodes SET bool_value=?,text_utf16=NULL,number_ieee754=NULL WHERE id=? AND kind=\'boolean\'').run(value?1:0,leaf.id).changes!==1)throw new Error('تعذر تحديث توافق منطق البند')
  }else if(leaf.kind==='null'){
   if(value===null){if(db.prepare('UPDATE domain_state_tree_nodes SET text_utf16=NULL,number_ieee754=NULL,bool_value=NULL WHERE id=? AND kind=\'null\'').run(leaf.id).changes!==1)throw new Error('تعذر تحديث توافق البند')}
   else throw new Error('نوع قيمة البند لا يطابق الدليل')
  }else throw new Error('نوع عقدة البند غير مدعوم')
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
 if(db.prepare('UPDATE domain_state_tree_nodes SET child_count=? WHERE id=? AND kind=\'object\' AND child_count=?').run(pos.child_count+1,parentId,pos.child_count).changes!==1)throw new Error('تعذر تحديث توافق عقدة البند')
 bumpStateTreeManifest(db,store,1)
}
/** يعيد مصفوفة من شجرة الحالة كقيم JSON (تُستخدم لـ finalExtractReopens غير العلائقي). */
function readStateTreeNodeAsJson(db:Database.Database,node:Row):unknown{
 if(node.kind==='array'){
  const children=db.prepare('SELECT * FROM domain_state_tree_nodes WHERE parent_id=? ORDER BY position').all(node.id) as Row[]
  return children.map((child)=>readStateTreeNodeAsJson(db,child))
 }
 if(node.kind==='object'){
  const children=db.prepare('SELECT * FROM domain_state_tree_nodes WHERE parent_id=? ORDER BY position').all(node.id) as Row[]
  const result:Row=Object.create(null)
  for(const child of children)Object.defineProperty(result,String((child.key_utf16 as Buffer)?.toString('utf16le')),{value:readStateTreeNodeAsJson(db,child),enumerable:true,writable:true,configurable:true})
  return result
 }
 if(node.kind==='null')return null
 if(node.kind==='boolean')return node.bool_value===1
 if(node.kind==='string')return (node.text_utf16 as Buffer|null)?.toString('utf16le')??null
 if(node.kind==='number')return (node.number_ieee754 as Buffer|null)?.readDoubleBE()??null
 return null
}
function readStateTreeArrayAsJson(db:Database.Database,arrayKey:string):unknown[]{
 const arr=findStateTreeArray(db,arrayKey)
 if(!arr)return []
 const children=db.prepare('SELECT * FROM domain_state_tree_nodes WHERE parent_id=? ORDER BY position').all(arr.id) as Row[]
 return children.map((child)=>readStateTreeNodeAsJson(db,child)) as unknown[]
}

/* ─────────────── تحققات الحالة (تُنفَّذ من الجداول العلائقية والشجرة) ─────────────── */
function assertProjectOperationalRunning(db:Database.Database,projectId:number):void{
 const project=db.prepare('SELECT status,operational_status FROM domain_projects WHERE id=?').get(projectId) as {status:string;operational_status:string|null}|undefined
 if(!project)throw new Error('المشروع غير موجود')
 if(project.status!=='active'||(project.operational_status!==null&&project.operational_status!=='running'))throw new Error('المشروع غير جارٍ أو مقفل — لا عمليات جديدة قبل مراجعته')
}
/** يحسب قفل المستخلص الختامي: أحدث مستخلص ختامي دون إعادة فتح معتمدة. */
function projectFinalLocked(db:Database.Database,projectId:number):boolean{
 const finalRow=db.prepare('SELECT id FROM domain_project_extracts WHERE project_id=? AND is_final=1 ORDER BY id DESC LIMIT 1').get(projectId) as {id:number}|undefined
 if(!finalRow)return false
 if(!stateTreeAvailable(db))return true
 const reopens=readStateTreeArrayAsJson(db,'finalExtractReopens') as Row[]
 const reopen=reopens.filter((row)=>Number(row.projectId)===projectId&&Number(row.finalExtractId)===finalRow.id).reduce<Row|null>((latest,row)=>latest==null||Number(row.id)>Number(latest.id)?row:latest,null)
 return reopen==null
}
function validateBoqItem(item:{descriptionAr:string;unit:string;qty:number;unitPriceMinor:number}):string[]{
 const errors:string[]=[]
 if(!String(item.descriptionAr).trim())errors.push('وصف البند مطلوب')
 if(!String(item.unit).trim())errors.push('وحدة القياس مطلوبة')
 if(!(item.qty>0))errors.push('الكمية يجب أن تكون موجبة')
 if(!Number.isInteger(item.unitPriceMinor)||item.unitPriceMinor<0)errors.push('سعر الوحدة غير صحيح')
 return errors
}

/* ─────────────── أمر الإضافة (المرحلة 3.6) ─────────────── */
export interface BoqAddExplicitCommand extends Omit<BoqAddCommandInput,'estCostMinor'>{estCostMinor:number|undefined}
export function normalizeBoqAddCommand(input:unknown):BoqAddExplicitCommand{
 if(!object(input))throw new Error('أمر إضافة بند الكميات غير صحيح')
 const source=input as Record<string,unknown>
 const projectId=source.projectId,sectionId=source.sectionId,code=source.code,nameAr=source.nameAr,notes=source.notes,descriptionAr=source.descriptionAr,unit=source.unit,qty=source.qty,unitPriceMinor=source.unitPriceMinor,estCostMinor=source.estCostMinor,idempotencyKey=source.idempotencyKey,session=source.session
 if(typeof projectId!=='number'||!Number.isSafeInteger(projectId)||projectId<=0)throw new Error('معرف المشروع غير صالح')
 if(sectionId!==undefined&&sectionId!==null&&typeof sectionId!=='string')throw new Error('معرف القسم غير صالح')
 if(typeof code!=='string'||code.length===0)throw new Error('ترقيم البند غير صالح')
 if(nameAr!==undefined&&nameAr!==null&&typeof nameAr!=='string')throw new Error('اسم البند غير صالح')
 if(notes!==undefined&&notes!==null&&typeof notes!=='string')throw new Error('ملاحظات البند غير صالحة')
 if(typeof descriptionAr!=='string')throw new Error('وصف البند غير صالح')
 if(typeof unit!=='string')throw new Error('وحدة البند غير صالحة')
 if(typeof qty!=='number'||!Number.isFinite(qty)||qty<=0)throw new Error('كمية البند غير صالحة')
 if(typeof unitPriceMinor!=='number'||!Number.isSafeInteger(unitPriceMinor)||unitPriceMinor<0)throw new Error('سعر الوحدة غير صحيح')
 if(estCostMinor!==undefined&&estCostMinor!==null&&(typeof estCostMinor!=='number'||!Number.isSafeInteger(estCostMinor)||estCostMinor<0))throw new Error('التكلفة التقديرية غير صحيحة')
 if(typeof idempotencyKey!=='string'||idempotencyKey.length===0||idempotencyKey.length>MAX_IDEMPOTENCY_KEY_LENGTH)throw new Error('مفتاح إعادة المحاولة غير صالح')
 if(!object(session))throw new Error('هوية الجلسة غير صالحة')
 const sessionSource=session as Record<string,unknown>
 const sessionClaims:BoqItemSessionClaims={
  userId:sessionSource.userId===null||sessionSource.userId===undefined?null:(typeof sessionSource.userId==='number'&&Number.isSafeInteger(sessionSource.userId)&&sessionSource.userId>0?sessionSource.userId:(()=>{throw new Error('معرف المستخدم غير صالح')})()),
  roleId:typeof sessionSource.roleId==='string'&&sessionSource.roleId.length>0?sessionSource.roleId:(()=>{throw new Error('دور الجلسة غير صالح')})(),
  branchId:sessionSource.branchId===null||sessionSource.branchId===undefined?null:(typeof sessionSource.branchId==='number'&&Number.isSafeInteger(sessionSource.branchId)&&sessionSource.branchId>0?sessionSource.branchId:(()=>{throw new Error('معرف الفرع غير صالح')})()),
  employeeId:sessionSource.employeeId===null||sessionSource.employeeId===undefined?null:(typeof sessionSource.employeeId==='number'&&Number.isSafeInteger(sessionSource.employeeId)&&sessionSource.employeeId>0?sessionSource.employeeId:(()=>{throw new Error('معرف الموظف غير صالح')})()),
 }
 for(const revision of [source.expectedAppRevision,source.expectedDataRevision]){if(typeof revision!=='number'||!Number.isSafeInteger(revision)||revision<0)throw new Error('المراجعة المتوقعة غير صالحة')}
 return {projectId:projectId as number,sectionId:sectionId===undefined?undefined:(sectionId as string|null),code:code as string,nameAr:nameAr as string|undefined,notes:notes as string|undefined,descriptionAr:descriptionAr as string,unit:unit as string,qty:qty as number,unitPriceMinor:unitPriceMinor as number,estCostMinor:(estCostMinor===undefined||estCostMinor===null?undefined:estCostMinor) as number|undefined,idempotencyKey,session:sessionClaims,expectedAppRevision:source.expectedAppRevision as number,expectedDataRevision:source.expectedDataRevision as number}
}
export function applyBoqAddExplicit(db:Database.Database,command:BoqAddExplicitCommand,verifiedSession:VerifiedTaskProgressSession):BoqItemResult{
 if(!db.inTransaction)throw new Error('يجب تنفيذ أمر إضافة بند الكميات داخل معاملة كتابة')
 db.exec(BOQ_LEDGER_SCHEMA)
 if(command.session.userId!==verifiedSession.userId||command.session.roleId!==verifiedSession.roleId||command.session.branchId!==verifiedSession.branchId||command.session.employeeId!==verifiedSession.employeeId)throw new Error('هوية الجلسة المرسلة لا تطابق الجلسة المتحقق منها في الخادم')
 const info=db.prepare('SELECT app_revision,data_revision,stale FROM domain_migration_info WHERE id=1').get() as {app_revision:number;data_revision:number;stale:number}|undefined
 if(!info||info.app_revision!==command.expectedAppRevision||info.data_revision!==command.expectedDataRevision||info.stale!==0)throw new Error('مراجعة المجال المتوقعة لا تطابق الحالة الحالية — أعد الفتح ثم أعد المحاولة')
 const project=db.prepare('SELECT id,branch_id,extension_json FROM domain_projects WHERE id=?').get(command.projectId) as {id:number;branch_id:number|null;extension_json:string}|undefined
 if(!project)throw new Error('المشروع غير موجود')
 assertProjectOperationalRunning(db,command.projectId)
 if(projectFinalLocked(db,command.projectId))throw new Error('صدر مستخلص ختامي — لا تُضاف بنود عقد قبل مراجعة إعادة الفتح')
 if(verifiedSession.branchScopeId!==null&&project.branch_id!==verifiedSession.branchScopeId)throw new Error('المشروع يتبع فرعاً خارج نطاق الجلسة المتحقق منها')
 if(command.sectionId!=null){
  let boqSections:Row[]=[]
  try{const ext=JSON.parse(String(project.extension_json));boqSections=Array.isArray(ext.boqSections)?ext.boqSections:[]}catch{boqSections=[]}
  if(!boqSections.some((section)=>section.id===command.sectionId))throw new Error('قسم بند المشروع غير موجود')
 }
 const estCost=command.estCostMinor??0
 const errors=validateBoqItem({descriptionAr:command.descriptionAr,unit:command.unit,qty:command.qty,unitPriceMinor:command.unitPriceMinor})
 if(errors.length)throw new Error(errors.join(' — '))
 const countRow=db.prepare('SELECT COUNT(*) n FROM domain_boq_items').get() as {n:number}
 const position=countRow.n
 const nextIdRow=db.prepare('SELECT COALESCE(MAX(id),0)+1 next_id FROM domain_boq_items').get() as {next_id:number}
 const itemId=nextIdRow.next_id
 const item:Row={id:itemId,projectId:command.projectId,sectionId:command.sectionId??null,code:command.code,descriptionAr:command.descriptionAr,unit:command.unit,qty:command.qty,unitPriceMinor:command.unitPriceMinor,estCostMinor:estCost,progressPercent:0}
 if(command.nameAr!=null)item.nameAr=command.nameAr
 if(command.notes!=null)item.notes=command.notes
 const keys=JSON.stringify(Object.keys(item))
 db.prepare(`INSERT INTO domain_boq_items (id,position,project_id,section_utf16,code_utf16,name_utf16,notes_utf16,description_utf16,unit_utf16,quantity,unit_price_minor,est_cost_minor,progress_percent,keys_json,extension_json)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
  itemId,position,command.projectId,
  command.sectionId!=null?textBlob(command.sectionId):null,
  textBlob(command.code),
  command.nameAr!=null?textBlob(command.nameAr):null,
  command.notes!=null?textBlob(command.notes):null,
  textBlob(command.descriptionAr),textBlob(command.unit),command.qty,command.unitPriceMinor,estCost,0,keys,'{}')
 if(db.prepare('UPDATE domain_boq_manifest SET row_count=? WHERE id=1 AND row_count=?').run(position+1,position).changes!==1)throw new Error('دليل عدد البنود لا يطابق الحالة — تُرفض العملية')
 if(stateTreeAvailable(db)){
  appendToStateTreeArray(db,'boqItems',item)
 }
 if(db.prepare('UPDATE domain_migration_info SET data_revision=?,stale=0 WHERE id=1 AND app_revision=? AND data_revision=? AND stale=0').run(command.expectedDataRevision+1,command.expectedAppRevision,command.expectedDataRevision).changes!==1)throw new Error('تعارض مراجعة أمر إضافة بند الكميات')
 const result:BoqItemResult={id:itemId,projectId:command.projectId,sectionId:command.sectionId??null,code:command.code,nameAr:command.nameAr??null,notes:command.notes??null,descriptionAr:command.descriptionAr,unit:command.unit,qty:command.qty,unitPriceMinor:command.unitPriceMinor,estCostMinor:estCost,progressPercent:0,dataRevision:command.expectedDataRevision+1,replayed:false}
 db.prepare('INSERT INTO domain_boq_ledger(idempotency_key,boq_item_id,project_id,data_revision,result_json,created_at) VALUES(?,?,?,?,?,?)').run(command.idempotencyKey,itemId,command.projectId,result.dataRevision,JSON.stringify(result),new Date().toISOString())
 return result
}

/* ─────────────── أمر التعديل (المرحلة 3.6) ─────────────── */
export function normalizeBoqUpdateCommand(input:unknown):BoqUpdateCommandInput{
 if(!object(input))throw new Error('أمر تعديل بند الكميات غير صحيح')
 const source=input as Record<string,unknown>
 const boqItemId=source.boqItemId,changes=source.changes,idempotencyKey=source.idempotencyKey,session=source.session
 if(typeof boqItemId!=='number'||!Number.isSafeInteger(boqItemId)||boqItemId<=0)throw new Error('معرف بند الكميات غير صالح')
 if(!object(changes))throw new Error('حقول تعديل بند الكميات غير صالحة')
 const allowed=new Set(['code','descriptionAr','unit','qty','unitPriceMinor','estCostMinor'])
 const changeKeys=Object.keys(changes)
 if(changeKeys.length===0||changeKeys.some((key)=>!allowed.has(key)))throw new Error('حقل تعديل بند الكميات غير مسموح')
 const normalized:BoqUpdateChanges={}
 for(const key of changeKeys){
  const value=changes[key]
  if(key==='code'||key==='descriptionAr'||key==='unit'){if(typeof value!=='string')throw new Error(`حقل ${key} غير صالح`);normalized[key]=value}
  else if(key==='qty'){if(typeof value!=='number'||!Number.isFinite(value))throw new Error('كمية البند غير صالحة');normalized.qty=value}
  else if(key==='unitPriceMinor'){if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0)throw new Error('سعر الوحدة غير صحيح');normalized.unitPriceMinor=value}
  else if(key==='estCostMinor'){if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0)throw new Error('التكلفة التقديرية غير صحيحة');normalized.estCostMinor=value}
 }
 if(typeof idempotencyKey!=='string'||idempotencyKey.length===0||idempotencyKey.length>MAX_IDEMPOTENCY_KEY_LENGTH)throw new Error('مفتاح إعادة المحاولة غير صالح')
 if(!object(session))throw new Error('هوية الجلسة غير صالحة')
 const sessionSource=session as Record<string,unknown>
 const sessionClaims:BoqItemSessionClaims={
  userId:sessionSource.userId===null||sessionSource.userId===undefined?null:(typeof sessionSource.userId==='number'&&Number.isSafeInteger(sessionSource.userId)&&sessionSource.userId>0?sessionSource.userId:(()=>{throw new Error('معرف المستخدم غير صالح')})()),
  roleId:typeof sessionSource.roleId==='string'&&sessionSource.roleId.length>0?sessionSource.roleId:(()=>{throw new Error('دور الجلسة غير صالح')})(),
  branchId:sessionSource.branchId===null||sessionSource.branchId===undefined?null:(typeof sessionSource.branchId==='number'&&Number.isSafeInteger(sessionSource.branchId)&&sessionSource.branchId>0?sessionSource.branchId:(()=>{throw new Error('معرف الفرع غير صالح')})()),
  employeeId:sessionSource.employeeId===null||sessionSource.employeeId===undefined?null:(typeof sessionSource.employeeId==='number'&&Number.isSafeInteger(sessionSource.employeeId)&&sessionSource.employeeId>0?sessionSource.employeeId:(()=>{throw new Error('معرف الموظف غير صالح')})()),
 }
 for(const revision of [source.expectedAppRevision,source.expectedDataRevision]){if(typeof revision!=='number'||!Number.isSafeInteger(revision)||revision<0)throw new Error('المراجعة المتوقعة غير صالحة')}
 return {boqItemId:boqItemId as number,changes:normalized,idempotencyKey,session:sessionClaims,expectedAppRevision:source.expectedAppRevision as number,expectedDataRevision:source.expectedDataRevision as number}
}
export function applyBoqUpdateExplicit(db:Database.Database,command:BoqUpdateCommandInput,verifiedSession:VerifiedTaskProgressSession):BoqItemResult{
 if(!db.inTransaction)throw new Error('يجب تنفيذ أمر تعديل بند الكميات داخل معاملة كتابة')
 db.exec(BOQ_LEDGER_SCHEMA)
 if(command.session.userId!==verifiedSession.userId||command.session.roleId!==verifiedSession.roleId||command.session.branchId!==verifiedSession.branchId||command.session.employeeId!==verifiedSession.employeeId)throw new Error('هوية الجلسة المرسلة لا تطابق الجلسة المتحقق منها في الخادم')
 const info=db.prepare('SELECT app_revision,data_revision,stale FROM domain_migration_info WHERE id=1').get() as {app_revision:number;data_revision:number;stale:number}|undefined
 if(!info||info.app_revision!==command.expectedAppRevision||info.data_revision!==command.expectedDataRevision||info.stale!==0)throw new Error('مراجعة المجال المتوقعة لا تطابق الحالة الحالية — أعد الفتح ثم أعد المحاولة')
 const row=db.prepare('SELECT * FROM domain_boq_items WHERE id=?').get(command.boqItemId) as Row|undefined
 if(!row)throw new Error('بند الكميات غير موجود')
 const cur=decodeBoqRow(row)
 if(cur.quantityChange||db.prepare('SELECT 1 FROM domain_boq_quantity_changes WHERE original_boq_item_id=?').get(command.boqItemId))throw new Error('البند مرتبط بأمر تغيير كميات معتمد — لا يعدّل مباشرة')
 const priceQtyChange=(command.changes.qty!==undefined&&command.changes.qty!==cur.qty)||(command.changes.unitPriceMinor!==undefined&&command.changes.unitPriceMinor!==cur.unitPriceMinor)
 if(priceQtyChange||(command.changes.unit!==undefined&&command.changes.unit!==cur.unit)){assertProjectOperationalRunning(db,Number(cur.projectId))}
 if((priceQtyChange||(command.changes.unit!==undefined&&command.changes.unit!==cur.unit))&&projectFinalLocked(db,Number(cur.projectId)))throw new Error('صدر مستخلص ختامي — لا يتغير أساس الكمية والسعر قبل مراجعة إعادة الفتح')
 const surveyLinked=db.prepare('SELECT 1 FROM domain_project_survey_lines WHERE boq_item_id=? LIMIT 1').get(command.boqItemId)
 if((priceQtyChange||(command.changes.unit!==undefined&&command.changes.unit!==cur.unit))&&surveyLinked)throw new Error('البند مرتبط بحصر محفوظ — لا تغير الكمية أو السعر أو الوحدة')
 const extractLinked=db.prepare('SELECT 1 FROM domain_project_extract_lines WHERE boq_item_id=? LIMIT 1').get(command.boqItemId)
 if(priceQtyChange&&(Number(cur.progressPercent)>0||extractLinked))throw new Error(`البند منفَّذ بنسبة ${cur.progressPercent}٪ — قيمته في مستخلصات مرحّلة؛ لا تُعدَّل الكمية ولا السعر (بند جديد أو أمر تغيير)`)
 if(command.changes.unit!==undefined&&command.changes.unit!==cur.unit&&extractLinked)throw new Error('البند عليه حصر سابق — لا تغير وحدة القياس؛ أنشئ بنداً جديداً')
 const merged:Row={...cur,...command.changes}
 const errors=validateBoqItem({descriptionAr:String(merged.descriptionAr),unit:String(merged.unit),qty:Number(merged.qty),unitPriceMinor:Number(merged.unitPriceMinor)})
 if(errors.length)throw new Error(errors.join(' — '))
 // تحديث الصف (جميع الأعمدة بالقيم المدمجة) والشجرة.
 const keys=JSON.stringify(Object.keys(merged))
 const curKeys=JSON.parse(String(row.keys_json)) as string[]
 if(db.prepare('UPDATE domain_boq_items SET section_utf16=?,code_utf16=?,name_utf16=?,notes_utf16=?,description_utf16=?,unit_utf16=?,quantity=?,unit_price_minor=?,est_cost_minor=?,progress_percent=?,keys_json=? WHERE id=? AND keys_json=?').run(
  merged.sectionId!=null?textBlob(String(merged.sectionId)):null,
  textBlob(String(merged.code)),
  merged.nameAr!=null?textBlob(String(merged.nameAr)):null,
  merged.notes!=null?textBlob(String(merged.notes)):null,
  textBlob(String(merged.descriptionAr)),textBlob(String(merged.unit)),Number(merged.qty),Number(merged.unitPriceMinor),Number(merged.estCostMinor),Number(merged.progressPercent),keys,command.boqItemId,JSON.stringify(curKeys)
 ).changes!==1)throw new Error('تغير بند الكميات أثناء تنفيذ الأمر')
 if(stateTreeAvailable(db)){
  const item=findStateTreeItem(db,'boqItems',Number(row.position))
  if(item){
   for(const key of BOQ_ITEM_KEYS){
    if(Object.hasOwn(merged,key))setStateTreeObjectField(db,item.id,item.store,key,merged[key])
   }
  }
 }
 if(db.prepare('UPDATE domain_migration_info SET data_revision=?,stale=0 WHERE id=1 AND app_revision=? AND data_revision=? AND stale=0').run(command.expectedDataRevision+1,command.expectedAppRevision,command.expectedDataRevision).changes!==1)throw new Error('تعارض مراجعة أمر تعديل بند الكميات')
 const result:BoqItemResult={id:command.boqItemId,projectId:Number(merged.projectId),sectionId:merged.sectionId!=null?String(merged.sectionId):null,code:String(merged.code),nameAr:merged.nameAr!=null?String(merged.nameAr):null,notes:merged.notes!=null?String(merged.notes):null,descriptionAr:String(merged.descriptionAr),unit:String(merged.unit),qty:Number(merged.qty),unitPriceMinor:Number(merged.unitPriceMinor),estCostMinor:Number(merged.estCostMinor),progressPercent:Number(merged.progressPercent),dataRevision:command.expectedDataRevision+1,replayed:false}
 db.prepare('INSERT INTO domain_boq_ledger(idempotency_key,boq_item_id,project_id,data_revision,result_json,created_at) VALUES(?,?,?,?,?,?)').run(command.idempotencyKey,command.boqItemId,Number(merged.projectId),result.dataRevision,JSON.stringify(result),new Date().toISOString())
 return result
}

/** يفكّ صف بند الكميات إلى كائن JS (يتوافق مع شكل BoqItem). */
function decodeBoqRow(row:Row):Row{
 const keys:string[]=JSON.parse(String(row.keys_json))
 const result:Row={}
 for(const key of keys){
  if(key==='sectionId')result.sectionId=row.section_utf16!=null?(row.section_utf16 as Buffer).toString('utf16le'):null
  else if(key==='code')result.code=(row.code_utf16 as Buffer).toString('utf16le')
  else if(key==='nameAr')result.nameAr=row.name_utf16!=null?(row.name_utf16 as Buffer).toString('utf16le'):null
  else if(key==='notes')result.notes=row.notes_utf16!=null?(row.notes_utf16 as Buffer).toString('utf16le'):null
  else if(key==='descriptionAr')result.descriptionAr=(row.description_utf16 as Buffer).toString('utf16le')
  else if(key==='unit')result.unit=(row.unit_utf16 as Buffer).toString('utf16le')
  else if(key==='qty')result.qty=Number(row.quantity)
  else if(key==='unitPriceMinor')result.unitPriceMinor=Number(row.unit_price_minor)
  else if(key==='estCostMinor')result.estCostMinor=Number(row.est_cost_minor)
  else if(key==='progressPercent')result.progressPercent=Number(row.progress_percent)
  else if(key==='id')result.id=Number(row.id)
  else if(key==='projectId')result.projectId=Number(row.project_id)
 }
 return result
}
