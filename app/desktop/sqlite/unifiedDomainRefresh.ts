/** إعادة بناء تجريبية ذرية للإسقاط بعد كتابة لقطة؛ لا تُفعّل على التشغيل افتراضياً. */
import Database from 'better-sqlite3'
import { isDeepStrictEqual } from 'node:util'
import { importUnifiedDomainDraft,exportUnifiedDomainDraft } from './design/unified-domain-codec.ts'
import { UNIFIED_DOMAIN_SQL } from './unifiedDomainSql.ts'
const quote=(value:string):string=>`"${value.replace(/"/g,'""')}"`
type Snapshot={store_name:string;revision:number;payload_json:string|null}

/** يعاد بناء المجال داخل معاملة الكاتب؛ الفشل يرجع اللقطة والإسقاط معاً. */
export function refreshUnifiedDomain(db:Database.Database):void{
 if(!db.inTransaction||db.readonly||db.pragma('foreign_keys',{simple:true})!==1)throw new Error('تحديث المجال يتطلب معاملة كتابة ومفاتيح خارجية')
 const snapshots=db.prepare("SELECT store_name,revision,payload_json FROM snapshots WHERE store_name IN ('shopsys-app','shopsys-data') ORDER BY store_name").all() as Snapshot[]
 if(snapshots.length!==2||snapshots[0].store_name!=='shopsys-app'||snapshots[1].store_name!=='shopsys-data'||snapshots.some(row=>typeof row.payload_json!=='string'||row.payload_json.startsWith('enc:')))throw new Error('اللقطتان المطلوبتان لتحديث المجال غير متاحتين')
 const memory=new Database(':memory:')
 try{
  memory.pragma('foreign_keys=ON');for(const sql of UNIFIED_DOMAIN_SQL)memory.exec(sql)
  importUnifiedDomainDraft(memory,{'shopsys-app':snapshots[0].payload_json!,'shopsys-data':snapshots[1].payload_json!})
  exportUnifiedDomainDraft(memory)
  const tables=(memory.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name GLOB 'domain_*' ORDER BY name").all() as {name:string}[]).map(row=>row.name)
  db.pragma('defer_foreign_keys=ON')
  for(const table of tables){if(!/^domain_[a-z0-9_]+$/.test(table))throw new Error('اسم جدول مجال غير صالح');db.exec(`DELETE FROM ${quote(table)}`)}
  for(const table of tables){
   const columns=(memory.pragma(`table_info(${quote(table)})`) as {name:string}[]).map(col=>col.name)
   if(!columns.length)throw new Error('تعذر قراءة أعمدة المجال')
   const names=columns.map(quote).join(','),query=`SELECT ${names} FROM ${quote(table)} ORDER BY rowid`
   const expected=memory.prepare(query).safeIntegers(true).raw().all() as unknown[][]
   const insert=db.prepare(`INSERT INTO ${quote(table)} (${names}) VALUES (${columns.map(()=>'?').join(',')})`)
   for(const row of expected)insert.run(...row)
   if(!isDeepStrictEqual(expected,db.prepare(query).safeIntegers(true).raw().all()))throw new Error(`اختلاف تحديث جدول ${table}`)
  }
  if((db.pragma('foreign_key_check') as unknown[]).length)throw new Error('اختلاف مراجع قاعدة المجال')
  const updated=db.prepare('UPDATE domain_migration_info SET app_revision=?,data_revision=?,stale=0 WHERE id=1').run(snapshots[0].revision,snapshots[1].revision)
  if(updated.changes!==1)throw new Error('دليل مراجعة المجال مفقود')
 }finally{memory.close()}
}
