/** بناء إسقاط موحد للقطات في معاملة SQLite قائمة، دون تغيير اللقطات الأصلية. */
import Database from 'better-sqlite3'
import { isDeepStrictEqual } from 'node:util'
import { importUnifiedDomainDraft, exportUnifiedDomainDraft } from './design/unified-domain-codec.ts'
import { UNIFIED_DOMAIN_SQL } from './unifiedDomainSql.ts'
import { decryptSnapshot } from '../snapshotKeyProbe.ts'

const quote = (value: string): string => `"${value.replace(/"/g, '""')}"`
type SnapshotRow = {store_name:string;revision:number;payload_json:string|null}

/** يُستدعى فقط داخل حجز SQLite ومعاملة ذات نسخة احتياطية متحققة. */
export function materializeUnifiedDomain(db:Database.Database,key?:Buffer): {tables:number;rows:number} {
 if(!db.inTransaction || db.readonly || db.name===':memory:' || db.pragma('foreign_keys',{simple:true})!==1)throw new Error('ترحيل اللقطات يتطلب حجز قاعدة ملف ومعاملة ومفاتيح خارجية')
 if(db.prepare("SELECT 1 FROM sqlite_master WHERE name GLOB 'domain_*' LIMIT 1").get())throw new Error('جداول المجال موجودة مسبقاً — لم يُستبدل أي تاريخ')
 const snapshots=db.prepare("SELECT store_name,revision,payload_json FROM snapshots WHERE store_name IN ('shopsys-data','shopsys-app') ORDER BY store_name").all() as SnapshotRow[]
 if(snapshots.length!==2 || snapshots[0].store_name!=='shopsys-app' || snapshots[1].store_name!=='shopsys-data' || snapshots.some(row=>typeof row.payload_json!=='string'))throw new Error('اللقطتان المطلوبتان غير متاحتين — لم يبدأ الترحيل')
 const decode=(row:SnapshotRow):string=>{
  const stored=row.payload_json!
  if(!stored.startsWith('enc:'))return stored
  if(!key||key.length!==32)throw new Error(`اللقطة المشفرة ${row.store_name}: مفتاح الجهاز الأصلي غير متاح — لم يبدأ الترحيل`)
  try{return decryptSnapshot(stored,key)}catch{throw new Error(`تعذّر فك اللقطة المشفرة ${row.store_name}: المفتاح غير مطابق أو البيانات تالفة — لم يبدأ الترحيل`)}
 }
 const raw={'shopsys-app':decode(snapshots[0]), 'shopsys-data':decode(snapshots[1])}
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

/** ترقية إسقاط المصروفات التجريبي القديم فقط؛ لا تُستدعى تلقائياً على قاعدة التطبيق. */
export function upgradeLegacyProjectCostProjection(db:Database.Database):void {
 if(!db.inTransaction || db.readonly || db.name===':memory:' || db.pragma('foreign_keys',{simple:true})!==1)throw new Error('ترقية الإسقاط تتطلب حجز قاعدة ملف ومعاملة ومفاتيح خارجية')
 const ddl=UNIFIED_DOMAIN_SQL.join('\n').match(/CREATE TABLE domain_project_costs \([\s\S]*?\n\) STRICT;/)?.[0]
 if(!ddl)throw new Error('تعريف إسقاط المصروفات غير متاح')
 const legacy=ddl.replace('project_id INTEGER REFERENCES', 'project_id INTEGER NOT NULL REFERENCES')
 if(legacy===ddl)throw new Error('تعريف الإسقاط القديم غير متاح')
 const normalize=(text:string)=>text.replace(/;\s*$/, '').replace(/\s+/g,' ').trim()
 const stored=db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name='domain_project_costs'").get() as {sql:string}|undefined
 if(!stored||normalize(stored.sql)!==normalize(legacy))throw new Error('مخطط إسقاط المصروفات ليس الإصدار القديم المعروف — لم تتغير البيانات')
 const attached=db.prepare("SELECT type,name,sql FROM sqlite_schema WHERE tbl_name='domain_project_costs' AND type IN ('index','trigger') AND sql IS NOT NULL ORDER BY name").all() as {type:string;name:string;sql:string}[]
 const expected=[
  {type:'index',name:'domain_project_costs_journal',sql:'CREATE INDEX domain_project_costs_journal ON domain_project_costs(journal_entry_id)'},
  {type:'index',name:'domain_project_costs_project_date',sql:'CREATE INDEX domain_project_costs_project_date ON domain_project_costs(project_id,date,position)'},
 ]
 if(!isDeepStrictEqual(attached.map(row=>({...row,sql:normalize(row.sql)})),expected))throw new Error('فهارس أو مشغلات إسقاط المصروفات غير متوقعة — لم تتغير البيانات')
 const tables=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*'").all() as {name:string}[]
 for(const table of tables){
  const foreign=db.pragma(`foreign_key_list(${quote(table.name)})`) as {table:string}[]
  if(foreign.some(row=>row.table==='domain_project_costs'))throw new Error('مرجع خارجي غير متوقع لإسقاط المصروفات — لم تتغير البيانات')
 }
 const columns=(db.pragma('table_info(domain_project_costs)') as {name:string}[]).map(row=>quote(row.name)).join(',')
 db.exec(ddl.replace('CREATE TABLE domain_project_costs', 'CREATE TABLE domain_project_costs_upgrade'))
 db.exec(`INSERT INTO domain_project_costs_upgrade (${columns}) SELECT ${columns} FROM domain_project_costs`)
 db.exec('DROP TABLE domain_project_costs; ALTER TABLE domain_project_costs_upgrade RENAME TO domain_project_costs')
 for(const index of expected)db.exec(index.sql)
}
