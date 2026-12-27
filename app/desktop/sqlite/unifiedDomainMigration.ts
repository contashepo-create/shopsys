/** بناء إسقاط موحد للقطات في معاملة SQLite قائمة، دون تغيير اللقطات الأصلية. */
import Database from 'better-sqlite3'
import { isDeepStrictEqual } from 'node:util'
import { importUnifiedDomainDraft, exportUnifiedDomainDraft } from './design/unified-domain-codec.ts'
import { UNIFIED_DOMAIN_SQL } from './unifiedDomainSql.ts'

const quote = (value: string): string => `"${value.replace(/"/g, '""')}"`
type SnapshotRow = {store_name:string;revision:number;payload_json:string|null}

/** يُستدعى فقط داخل حجز SQLite ومعاملة ذات نسخة احتياطية متحققة. */
export function materializeUnifiedDomain(db:Database.Database): {tables:number;rows:number} {
 if(!db.inTransaction || db.readonly || db.name===':memory:' || db.pragma('foreign_keys',{simple:true})!==1)throw new Error('ترحيل اللقطات يتطلب حجز قاعدة ملف ومعاملة ومفاتيح خارجية')
 if(db.prepare("SELECT 1 FROM sqlite_master WHERE name GLOB 'domain_*' LIMIT 1").get())throw new Error('جداول المجال موجودة مسبقاً — لم يُستبدل أي تاريخ')
 const snapshots=db.prepare("SELECT store_name,revision,payload_json FROM snapshots WHERE store_name IN ('shopsys-data','shopsys-app') ORDER BY store_name").all() as SnapshotRow[]
 if(snapshots.length!==2 || snapshots[0].store_name!=='shopsys-app' || snapshots[1].store_name!=='shopsys-data' || snapshots.some(row=>typeof row.payload_json!=='string'||row.payload_json.startsWith('enc:')))throw new Error('اللقطتان المطلوبتان غير متاحتين كنص JSON — لم يبدأ الترحيل')
 const raw={'shopsys-app':snapshots[0].payload_json!, 'shopsys-data':snapshots[1].payload_json!}
 const memory=new Database(':memory:')
 try {
  memory.pragma('foreign_keys=ON');for(const sql of UNIFIED_DOMAIN_SQL)memory.exec(sql)
  importUnifiedDomainDraft(memory,raw)
  exportUnifiedDomainDraft(memory)
  db.pragma('defer_foreign_keys=ON')
  for(const sql of UNIFIED_DOMAIN_SQL)db.exec(sql)
  const tables=(memory.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name GLOB 'domain_*' ORDER BY name").all() as {name:string}[]).map(row=>row.name)
  let total=0
  for(const table of tables){
   if(!/^domain_[a-z0-9_]+$/.test(table))throw new Error('اسم جدول مجال غير صالح')
   const columns=(memory.pragma(`table_info(${quote(table)})`) as {name:string}[]).map(c=>c.name)
   if(!columns.length)throw new Error('تعذر قراءة أعمدة المجال')
   const names=columns.map(quote).join(','),select=`SELECT ${names} FROM ${quote(table)} ORDER BY rowid`
   const source=memory.prepare(select).safeIntegers(true).raw().all() as unknown[][]
   const insert=db.prepare(`INSERT INTO ${quote(table)} (${names}) VALUES (${columns.map(()=>'?').join(',')})`)
   for(const row of source)insert.run(...row)
   const actual=db.prepare(select).safeIntegers(true).raw().all()
   if(!isDeepStrictEqual(source,actual))throw new Error(`اختلاف بيانات جدول ${table} — أُلغي الترحيل`)
   total+=source.length
  }
  if((db.pragma('foreign_key_check') as unknown[]).length)throw new Error('اختلاف مراجع قاعدة المجال — أُلغي الترحيل')
  db.exec(`CREATE TABLE domain_migration_info (id INTEGER PRIMARY KEY CHECK(id=1), app_revision INTEGER NOT NULL, data_revision INTEGER NOT NULL, stale INTEGER NOT NULL CHECK(stale IN (0,1))) STRICT;
    CREATE TRIGGER domain_snapshot_update_stale AFTER UPDATE ON snapshots BEGIN UPDATE domain_migration_info SET stale=1 WHERE id=1; END;
    CREATE TRIGGER domain_snapshot_delete_stale AFTER DELETE ON snapshots BEGIN UPDATE domain_migration_info SET stale=1 WHERE id=1; END;
    CREATE TRIGGER domain_snapshot_insert_stale AFTER INSERT ON snapshots BEGIN UPDATE domain_migration_info SET stale=1 WHERE id=1; END;`)
  db.prepare('INSERT INTO domain_migration_info(id,app_revision,data_revision,stale) VALUES(1,?,?,0)').run(snapshots[0].revision,snapshots[1].revision)
  return {tables:tables.length,rows:total}
 } finally {memory.close()}
}
