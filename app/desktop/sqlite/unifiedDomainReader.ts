/** قراءة متحققة تجريبية من إسقاط المجال، لا تغيّر مسار التطبيق الفعلي. */
import Database from 'better-sqlite3'
import { isDeepStrictEqual } from 'node:util'
import { UNIFIED_DOMAIN_SQL } from './unifiedDomainSql.ts'
import { optionalUnifiedDomainSql } from './optionalUnifiedDomainSql.ts'
import { exportUnifiedDomainDraft } from './design/unified-domain-codec.ts'
import { decryptSnapshot } from '../snapshotKeyProbe.ts'
import { assertUnifiedTableShape } from './unifiedDomainSchema.ts'

type Store='shopsys-app'|'shopsys-data'
type Snapshot={store_name:Store;revision:number;payload_json:string|null;updated_at:string|null}
export type VerifiedDomainSnapshot={storeName:Store;revision:number;payloadJson:string|null;updatedAt:string|null}

/** يعيد بناء اللقطتين من الجداول فقط بعد مطابقة المراجعات وكل الأدلة؛ يفشل مغلقاً عند أي تعارض. */
function readState(db:Database.Database, key?:Buffer, archived=false):{snapshots:readonly [VerifiedDomainSnapshot,VerifiedDomainSnapshot]; roots:Record<Store,string>}{
 if(db.pragma('foreign_keys',{simple:true})!==1)throw new Error('قراءة المجال تتطلب تفعيل المفاتيح الخارجية')
 return db.transaction(()=>{
  const info=db.prepare('SELECT app_revision,data_revision,stale FROM domain_migration_info WHERE id=1').get() as {app_revision:number;data_revision:number;stale:number}|undefined
  if(!info||(!archived && info.stale!==0)||(archived && info.stale!==1))throw new Error('إسقاط المجال مفقود أو متقادم')
  const snapshots=db.prepare("SELECT store_name,revision,payload_json,updated_at FROM snapshots WHERE store_name IN ('shopsys-app','shopsys-data') ORDER BY store_name").all() as Snapshot[]
  if(snapshots.length!==2||snapshots[0].store_name!=='shopsys-app'||snapshots[1].store_name!=='shopsys-data'||(archived ? snapshots[0].revision<info.app_revision||snapshots[1].revision<info.data_revision : snapshots[0].revision!==info.app_revision||snapshots[1].revision!==info.data_revision))throw new Error('مراجعات إسقاط المجال لا تطابق اللقطات')
  const markerTable=Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='domain_snapshot_tombstones'").get())
  const markers=markerTable?db.prepare('SELECT store_name,revision FROM domain_snapshot_tombstones').all() as {store_name:string;revision:number}[]:[]
  if(markers.some(row=>!['shopsys-app','shopsys-data'].includes(row.store_name)))throw new Error('دليل حذف مخزن غير صالح')
  for(const row of snapshots){const marker=markers.find(item=>item.store_name===row.store_name);if(row.payload_json===null?marker?.revision!==row.revision:!!marker)throw new Error('دليل حذف اللقطة غير متطابق')}
  if((db.pragma('foreign_key_check') as unknown[]).length)throw new Error('مراجع قاعدة المجال غير صالحة')
  // كان النسخ للذاكرة يعيد تطبيق قيود الصفوف والفهارس؛ لا نفقد هذا الحاجز
  // عند القراءة المباشرة، حتى لو عُدلت القاعدة خارج التطبيق.
  if(db.pragma('integrity_check',{simple:true})!=='ok')throw new Error('سلامة قاعدة المجال غير صالحة')
  const memory=new Database(':memory:')
  try{
   memory.pragma('foreign_keys=ON');for(const sql of [...UNIFIED_DOMAIN_SQL,...optionalUnifiedDomainSql(db)])memory.exec(sql)
   // مرجع المخطط بالذاكرة فقط؛ البيانات تُقرأ من ملف التشغيل نفسه تحت
   // معاملة القراءة الحالية، دون نسخ جداول المجال إلى قاعدة ثانية.
   const tables=(memory.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name GLOB 'domain_*' ORDER BY name").all() as {name:string}[]).map(row=>row.name)
   for(const table of tables)assertUnifiedTableShape(memory,db,table)
   const exported=exportUnifiedDomainDraft(db)
   const roots={'shopsys-app':JSON.stringify(exported['shopsys-app']),'shopsys-data':JSON.stringify(exported['shopsys-data'])}
   const result=snapshots.map(row=>{
    const payload=roots[row.store_name]
    let stored=row.payload_json
    if(stored?.startsWith('enc:')){
     if(!key || key.length!==32)throw new Error(`اللقطة المشفرة ${row.store_name}: مفتاح الجهاز الأصلي غير متاح — لم تتغير البيانات`)
     try{stored=decryptSnapshot(stored,key)}catch{throw new Error(`تعذّر فك اللقطة المشفرة ${row.store_name}: المفتاح غير مطابق أو البيانات تالفة — لم تتغير البيانات`)}
    }
    if(!archived&&stored!==null&&!isDeepStrictEqual(JSON.parse(payload),JSON.parse(stored)))throw new Error(`بيانات المجال لا تطابق لقطة ${row.store_name}`)
    return {storeName:row.store_name,revision:row.revision,payloadJson:row.payload_json===null?null:payload,updatedAt:row.updated_at}
   })
   return {snapshots:[result[0],result[1]] as const,roots}
  } finally{memory.close()}
 })()
}

/** قراءة أرشيف الإسقاط المتقادم للتحقق قبل إعادة البناء فقط؛ لا تستخدمه كحالة حالية. */
export function readArchivedUnifiedState(db:Database.Database,key?:Buffer):ReturnType<typeof readState>{
 if(!db.inTransaction)throw new Error('قراءة أرشيف المجال تتطلب حجز معاملة')
 return readState(db,key,true)
}
export function readVerifiedUnifiedState(db:Database.Database,key?:Buffer):ReturnType<typeof readState>{return readState(db,key)}

/** لقطة محذوفة تُعاد null، مع الاحتفاظ بمحتواها التاريخي في شجرة المجال. */
export function readVerifiedUnifiedSnapshots(db:Database.Database, key?:Buffer):readonly [VerifiedDomainSnapshot,VerifiedDomainSnapshot]{return readVerifiedUnifiedState(db,key).snapshots}
