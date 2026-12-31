/** تحضير تغييرات صفوف المجال داخل معاملة الحفظ الفعلية قبل نشر اللقطة. */
import Database from 'better-sqlite3'
import { isDeepStrictEqual } from 'node:util'
import { importUnifiedDomainDraft,exportUnifiedDomainDraft } from './design/unified-domain-codec.ts'
import { UNIFIED_DOMAIN_SQL } from './unifiedDomainSql.ts'
import { optionalUnifiedDomainSql } from './optionalUnifiedDomainSql.ts'
import { decryptSnapshot } from '../snapshotKeyProbe.ts'
const quote=(value:string):string=>`"${value.replace(/"/g,'""')}"`
type Snapshot={store_name:string;revision:number;payload_json:string|null}
type Candidate={storeName:string;expectedRevision:number;payloadJson:string}
type UniqueIndex={name:string;unique:number;partial:number}
type IndexColumn={cid:number;name:string|null;key:number}
// تقتصر هذه المرحلة على الجداول ذات المعرف المفرد المعلن؛ تغيير ترتيب
// فريد أو مؤشر تعبيري يرجع إلى الحذف والإدراج داخل المعاملة كما كان سابقاً.
const incrementalTables=new Set([
 'domain_branches','domain_customers','domain_projects','domain_warehouses','domain_suppliers','domain_items',
 'domain_sales','domain_purchases','domain_project_extracts','domain_project_costs','domain_retention_releases',
 'domain_client_advances','domain_client_advance_refunds','domain_daily_workers','domain_daily_work_records',
 'domain_boq_items','domain_project_tasks','domain_bonds','domain_vouchers',
])
function stableUniqueKeys(db:Database.Database,table:string,columns:string[],before:unknown[],after:unknown[]):boolean{
 if(!incrementalTables.has(table))return false
 const indices=db.pragma(`index_list(${quote(table)})`) as UniqueIndex[]
 for(const index of indices){
  if(!index.unique)continue
  if(index.partial)return false
  const keys=(db.pragma(`index_xinfo(${quote(index.name)})`) as IndexColumn[]).filter(column=>column.key===1)
  if(keys.some(key=>key.cid<0||key.name===null))return false
  for(const key of keys){
   const position=columns.indexOf(key.name!)+1
   if(position===0||!isDeepStrictEqual(before[position],after[position]))return false
  }
 }
 return true
}

/** يُحضّر الإسقاط في الذاكرة وتُحدّث صفوف الملف المتغيرة؛ الفشل يرجع كل شيء. */
export function refreshUnifiedDomain(db:Database.Database, archived:Record<'shopsys-app'|'shopsys-data',string>,key?:Buffer,candidates?:readonly Candidate[]):void{
 if(!db.inTransaction||db.readonly||db.pragma('foreign_keys',{simple:true})!==1)throw new Error('تحديث المجال يتطلب معاملة كتابة ومفاتيح خارجية')
 const snapshots=db.prepare("SELECT store_name,revision,payload_json FROM snapshots WHERE store_name IN ('shopsys-app','shopsys-data') ORDER BY store_name").all() as Snapshot[]
 if(snapshots.length!==2||snapshots[0].store_name!=='shopsys-app'||snapshots[1].store_name!=='shopsys-data')throw new Error('اللقطتان المطلوبتان لتحديث المجال غير متاحتين')
 // في الحفظ العلائقي أولاً لا تُعدّل اللقطات هنا: نستعمل نسخاً محلية
 // بالمراجعات المقبلة داخل معاملة الكاتب نفسها، ثم تُنشر اللقطات بعد الصفوف.
 if(candidates){
  const seen=new Set<string>()
  for(const candidate of candidates){
   const row=snapshots.find(item=>item.store_name===candidate.storeName)
   if(!row||seen.has(candidate.storeName)||!Number.isSafeInteger(candidate.expectedRevision)||row.revision!==candidate.expectedRevision||typeof candidate.payloadJson!=='string')throw new Error('تعارض مراجعة اللقطة قبل تحضير صفوف المجال')
   seen.add(candidate.storeName);row.revision++;row.payload_json=candidate.payloadJson
  }
  if(!seen.size)throw new Error('لا توجد لقطة لتحضير المجال')
 }

 // قد يبقى المخزن الآخر مشفراً بعد أول كتابة؛ لا يُعدّل الأصل إلا
 // من واجهة الحفظ نفسها، ويُستخدم النص المفكوك في الإسقاط داخل المعاملة.
 for(const row of snapshots)if(row.payload_json?.startsWith('enc:')){
  if(!key||key.length!==32)throw new Error(`اللقطة المشفرة ${row.store_name}: مفتاح الجهاز الأصلي غير متاح`)
  try{row.payload_json=decryptSnapshot(row.payload_json,key)}catch{throw new Error(`تعذّر فك اللقطة المشفرة ${row.store_name}: المفتاح غير مطابق أو البيانات تالفة`)}
 }
 // لا حاجة إلى إعادة إنشاء الإسقاط إذا لم يتغير محتوى أي من الجذرين.
 // المقارنة النصية تحفظ المسار المحافظ: أي اختلاف يعيد التحقق الكامل.
 if((snapshots[0].payload_json??archived['shopsys-app'])===archived['shopsys-app'] &&
    (snapshots[1].payload_json??archived['shopsys-data'])===archived['shopsys-data']){
  const updated=db.prepare('UPDATE domain_migration_info SET app_revision=?,data_revision=?,stale=0 WHERE id=1').run(snapshots[0].revision,snapshots[1].revision)
  if(updated.changes!==1)throw new Error('دليل مراجعة المجال مفقود')
  return
 }
 const memory=new Database(':memory:')
 try{
  memory.pragma('foreign_keys=ON');for(const sql of [...UNIFIED_DOMAIN_SQL,...optionalUnifiedDomainSql(db)])memory.exec(sql)
  importUnifiedDomainDraft(memory,{'shopsys-app':snapshots[0].payload_json??archived['shopsys-app'],'shopsys-data':snapshots[1].payload_json??archived['shopsys-data']})
  exportUnifiedDomainDraft(memory)
  const tables=(memory.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name GLOB 'domain_*' ORDER BY name").all() as {name:string}[]).map(row=>row.name)
  db.pragma('defer_foreign_keys=ON')
  // الصف ذو المفاتيح الفريدة الثابتة يحدّث بأمر UPDATE مستقل؛ عند تبديل
  // ترتيب أو مفتاح فريد تُحذف الصفوف المتغيرة أولاً لتفادي تعارض الترتيب.
  const changes:{table:string;columns:string[];expected:unknown[][];remove:unknown[];insert:unknown[][];update:unknown[][]}[]=[]
  for(const table of tables){
   if(!/^domain_[a-z0-9_]+$/.test(table))throw new Error('اسم جدول مجال غير صالح')
   const columns=(memory.pragma(`table_info(${quote(table)})`) as {name:string}[]).map(col=>col.name)
   if(!columns.length||columns.some(col=>col.toLowerCase()==='rowid'))throw new Error('أعمدة المجال غير صالحة للتحديث')
   const names=columns.map(quote).join(','),query=`SELECT rowid,${names} FROM ${quote(table)} ORDER BY rowid`
   const expected=memory.prepare(query).safeIntegers(true).raw().all() as unknown[][]
   const actual=db.prepare(query).safeIntegers(true).raw().all() as unknown[][]
   const before=new Map(actual.map(row=>[row[0],row])),after=new Map(expected.map(row=>[row[0],row]))
   const update=expected.filter(row=>{const old=before.get(row[0]);return old!==undefined&&!isDeepStrictEqual(row,old)&&stableUniqueKeys(db,table,columns,old,row)})
   const updated=new Set(update.map(row=>row[0]))
   const remove=actual.filter(row=>!updated.has(row[0])&&(!after.has(row[0])||!isDeepStrictEqual(row,after.get(row[0])))).map(row=>row[0])
   const insert=expected.filter(row=>!updated.has(row[0])&&(!before.has(row[0])||!isDeepStrictEqual(row,before.get(row[0]))))
   changes.push({table,columns,expected,remove,insert,update})
  }
  for(const {table,remove} of changes){const removeRow=db.prepare(`DELETE FROM ${quote(table)} WHERE rowid=?`);for(const id of remove)removeRow.run(id)}
  for(const {table,columns,update} of changes){
   if(!update.length)continue
   const set=columns.map(column=>`${quote(column)}=?`).join(',')
   const statement=db.prepare(`UPDATE ${quote(table)} SET ${set} WHERE rowid=?`)
   for(const row of update)if(statement.run(...row.slice(1),row[0]).changes!==1)throw new Error(`تعذر تحديث صف المجال: ${table}`)
  }
  for(const {table,columns,expected,insert} of changes){
   const names=columns.map(quote).join(',')
   const add=db.prepare(`INSERT INTO ${quote(table)} (rowid,${names}) VALUES (${Array(columns.length+1).fill('?').join(',')})`)
   for(const row of insert)add.run(...row)
   const actual=db.prepare(`SELECT rowid,${names} FROM ${quote(table)} ORDER BY rowid`).safeIntegers(true).raw().all()
   if(!isDeepStrictEqual(expected,actual))throw new Error(`اختلاف تحديث جدول ${table}`)
  }
  if((db.pragma('foreign_key_check') as unknown[]).length)throw new Error('اختلاف مراجع قاعدة المجال')
  const updated=db.prepare('UPDATE domain_migration_info SET app_revision=?,data_revision=?,stale=0 WHERE id=1').run(snapshots[0].revision,snapshots[1].revision)
  if(updated.changes!==1)throw new Error('دليل مراجعة المجال مفقود')
 }finally{memory.close()}
}
