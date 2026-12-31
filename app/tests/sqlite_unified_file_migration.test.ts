import { mkdtempSync, rmSync } from 'node:fs'
import { createCipheriv, randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { describe,expect,it } from 'vitest'
import { ShopsysDatabase, assertCompatibleSchema } from '../desktop/sqlite/storage.ts'
import { MIGRATIONS } from '../desktop/sqlite/schema.ts'
import { createOptionalUnifiedDomainSql } from '../desktop/sqlite/optionalUnifiedDomainSql.ts'
import { populateOptionalUnifiedDomain } from '../desktop/sqlite/optionalUnifiedDomainUpgrade.ts'
import { readVerifiedUnifiedState } from '../desktop/sqlite/unifiedDomainReader.ts'
import { exportUnifiedDomainDraft,importUnifiedDomainDraft } from '../desktop/sqlite/design/unified-domain-codec.ts'
import { commitHistoryCheckedRestorePair } from '../desktop/sqlite/restorePairHistory.ts'
import { useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'

async function fixture() {
 const dir=mkdtempSync(join(tmpdir(),'unified-file-migration-'))
 const database=await ShopsysDatabase.open(join(dir,'source.db'),{backupsDir:join(dir,'backups'),deviceId:'test'})
 const partialize=useAppStore.persist.getOptions().partialize
 if(!partialize)throw new Error('تعذر قراءة الإعدادات الافتراضية')
 const put=database.raw.prepare('INSERT INTO snapshots(store_name,revision,payload_json,origin_device,origin_branch,updated_at) VALUES(?,?,?,?,?,?)')
 put.run('shopsys-data',3,JSON.stringify({state:useRawDataStore.getState(),version:0}),'test','','2026')
 put.run('shopsys-app',4,JSON.stringify({state:partialize(useAppStore.getState()),version:0}),'test','','2026')
 return {dir,database,close(){database.close();rmSync(dir,{recursive:true,force:true})}}
}
describe('تركيب اللقطات في ملف SQLite منفصل تجريبياً',()=>{
 it('يحفظ النسخة القبلية ويكتب المجال في معاملة واحدة ويحدد التقادم عند تغيير اللقطة',async()=>{
  const x=await fixture();try{
   const prior=x.database.getSnapshotPair(),result=await x.database.migrateUnifiedSnapshots()
   expect(result.tables).toBeGreaterThan(0);expect(result.rows).toBeGreaterThan(0)
   expect(x.database.getSnapshotPair()).toEqual(prior)
   expect(x.database.raw.prepare('SELECT app_revision,data_revision,stale FROM domain_migration_info').get()).toEqual({app_revision:4,data_revision:3,stale:0})
   const backup=new Database(result.backupPath,{readonly:true});try{expect(backup.pragma('integrity_check',{simple:true})).toBe('ok');expect(backup.prepare("SELECT name FROM sqlite_master WHERE name='domain_migration_info'").get()).toBeUndefined()}finally{backup.close()}
   x.database.raw.prepare("UPDATE snapshots SET revision=revision+1 WHERE store_name='shopsys-app'").run()
   expect(x.database.raw.prepare('SELECT stale FROM domain_migration_info').get()).toEqual({stale:1})
  }finally{x.close()}
 })
 it('يملأ المجالات الاختيارية داخل الحجز ويحفظ تحديثاتها مع شجرة التوافق',async()=>{
  const x=await fixture();try{
   await x.database.migrateUnifiedSnapshots()
   const before=x.database.getSnapshotPair(),roots=readVerifiedUnifiedState(x.database.raw).roots
   x.database.raw.transaction(()=>{
    createOptionalUnifiedDomainSql(x.database.raw)
    populateOptionalUnifiedDomain(x.database.raw,roots)
    expect(x.database.getVerifiedUnifiedSnapshotPair().map(row=>row.revision)).toEqual(before.map(row=>row.revision))
   }).immediate()
   const payload=JSON.parse(before[1].payloadJson!)
   payload.state.dailyWorkers=[{id:1,nameAr:'عامل',phone:'',dailyWageMinor:20000,active:true}]
   payload.state.dailyWorkRecords=[{id:1,workerId:1,projectId:null,date:'2026-01-01',days:1,wageMinor:15000,settled:false,settlementId:null}]
   x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-data',expectedRevision:before[1].revision,payloadJson:JSON.stringify(payload)})
   expect(x.database.raw.prepare('SELECT wage_minor FROM domain_daily_work_records').get()).toEqual({wage_minor:15000})
   expect(JSON.parse(x.database.getVerifiedUnifiedSnapshotPair()[1].payloadJson!)).toEqual(payload)
  }finally{x.close()}
 })
 it('يرجع إنشاء المجالات الاختيارية إذا فشل نقل مرجع تاريخي',async()=>{
  const x=await fixture();try{
   const before=x.database.getSnapshot('shopsys-data'),payload=JSON.parse(before.payloadJson!)
   payload.state.dailyWorkers=[]
   payload.state.dailyWorkRecords=[{id:1,workerId:999,projectId:null,date:'2026-01-01',days:1,wageMinor:15000,settled:false,settlementId:null}]
   x.database.raw.prepare("UPDATE snapshots SET payload_json=? WHERE store_name='shopsys-data'").run(JSON.stringify(payload))
   await x.database.migrateUnifiedSnapshots()
   const roots=readVerifiedUnifiedState(x.database.raw).roots
   expect(()=>x.database.raw.transaction(()=>{createOptionalUnifiedDomainSql(x.database.raw);populateOptionalUnifiedDomain(x.database.raw,roots)})()).toThrow()
   expect(x.database.raw.prepare("SELECT name FROM sqlite_master WHERE name='domain_daily_workers'").get()).toBeUndefined()
   expect(x.database.getVerifiedUnifiedSnapshotPair()).toHaveLength(2)
  }finally{x.close()}
 })
 it('يقرأ الحالتين من جداول المجال ويمنع القراءة بعد تغير اللقطة',async()=>{
  const x=await fixture();try{
   await x.database.migrateUnifiedSnapshots()
   const expected=x.database.getSnapshotPair(),actual=x.database.getVerifiedUnifiedSnapshotPair()
   for(let i=0;i<2;i++){expect(actual[i].revision).toBe(expected[i].revision);expect(JSON.parse(actual[i].payloadJson!)).toEqual(JSON.parse(expected[i].payloadJson!))}
   x.database.raw.prepare("UPDATE snapshots SET revision=revision+1 WHERE store_name='shopsys-app'").run()
   expect(()=>x.database.getVerifiedUnifiedSnapshotPair()).toThrow(/متقادم/)
  }finally{x.close()}
 })
 it('يقرأ صفوف ملف التشغيل مباشرة داخل معاملة ويمنع استيراد المسودة إليه',async()=>{
  const x=await fixture();let runtime:ShopsysDatabase|undefined
  try{
   await x.database.transitionUnifiedRuntime('active')
   runtime=await ShopsysDatabase.open(join(x.dir,'source.db'))
   const before=runtime.getSnapshotPair(),db=runtime.raw
   expect(()=>exportUnifiedDomainDraft(db)).toThrow(/معاملة ثابتة/)
   const roots=db.transaction(()=>exportUnifiedDomainDraft(db))()
   expect(JSON.parse(JSON.stringify(roots['shopsys-data']))).toEqual(JSON.parse(before[1].payloadJson!))
   expect(()=>db.transaction(()=>importUnifiedDomainDraft(db,{'shopsys-app':before[0].payloadJson!,'shopsys-data':before[1].payloadJson!}))()).toThrow(/قاعدة ذاكرة/)
   expect(()=>db.transaction(()=>{
    db.prepare('UPDATE domain_core_manifest SET row_count=row_count+1 WHERE collection=?').run('customers')
    expect(()=>runtime!.getSnapshot('shopsys-data')).toThrow()
    throw new Error('rollback test')
   })()).toThrow(/rollback test/)
   expect(runtime.getSnapshotPair()).toEqual(before)
  }finally{runtime?.close();x.close()}
 })
 it('يرفض القراءة والكتابة الفعلية عند فقد فهرس المجال دون تغيير اللقطات',async()=>{
  const x=await fixture();let runtime:ShopsysDatabase|undefined
  try{
   await x.database.transitionUnifiedRuntime('active')
   runtime=await ShopsysDatabase.open(join(x.dir,'source.db'))
   const before=runtime.getSnapshotPair(),app=JSON.parse(before[0].payloadJson!)
   runtime.raw.exec('DROP INDEX domain_bonds_project')
   expect(()=>runtime!.getSnapshot('shopsys-app')).toThrow(/مخطط جدول المجال/)
   app.state.theme=app.state.theme==='dark'?'light':'dark'
   expect(()=>runtime!.saveSnapshot({storeName:'shopsys-app',expectedRevision:before[0].revision,payloadJson:JSON.stringify(app)})).toThrow(/مخطط جدول المجال/)
   expect(runtime.raw.prepare("SELECT revision,payload_json FROM snapshots WHERE store_name='shopsys-app'").get()).toEqual({revision:before[0].revision,payload_json:before[0].payloadJson})
  }finally{runtime?.close();x.close()}
 })
 it('يرحّل لقطة مشفرة بمفتاحها فقط ويتراجع كاملاً عند المفتاح الخاطئ أو تلف البيانات',async()=>{
  const x=await fixture();try{
   const previous=x.database.getSnapshot('shopsys-data'),history=JSON.parse(previous.payloadJson!)
   history.state.unknownHistorical={amount:123456789,branchId:null,nested:['قديم',null,{reversed:false}]}
   const key=randomBytes(32),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv)
   const bytes=Buffer.concat([cipher.update(JSON.stringify(history),'utf8'),cipher.final(),cipher.getAuthTag()])
   const encrypted=`enc:v1:${iv.toString('base64url')}:${bytes.toString('base64url')}`
   const update=x.database.raw.prepare("UPDATE snapshots SET payload_json=? WHERE store_name='shopsys-data'")
   update.run(encrypted)
   const before=x.database.getSnapshotPair()
   await expect(x.database.migrateUnifiedSnapshots(randomBytes(32))).rejects.toThrow(/المفتاح غير مطابق أو البيانات تالفة/)
   expect(x.database.getSnapshotPair()).toEqual(before)
   expect(x.database.raw.prepare("SELECT name FROM sqlite_master WHERE name='domain_migration_info'").get()).toBeUndefined()
   const damaged=`enc:v1:${iv.toString('base64url')}:${Buffer.alloc(bytes.length).toString('base64url')}`
   update.run(damaged)
   await expect(x.database.migrateUnifiedSnapshots(key)).rejects.toThrow(/المفتاح غير مطابق أو البيانات تالفة/)
   expect(x.database.getSnapshot('shopsys-data').payloadJson).toBe(damaged)
   update.run(encrypted)
   const result=await x.database.migrateUnifiedSnapshots(key)
   expect(x.database.getSnapshotPair()).toEqual(before)
   expect(JSON.parse(x.database.getVerifiedUnifiedSnapshotPair(key)[1].payloadJson!)).toEqual(history)
   const appBefore=x.database.getSnapshot('shopsys-app'),app=JSON.parse(appBefore.payloadJson!);app.state.theme=app.state.theme==='dark'?'light':'dark'
   expect(()=>x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-app',expectedRevision:appBefore.revision,payloadJson:JSON.stringify(app)})).toThrow(/مفتاح الجهاز/)
   expect(x.database.getSnapshot('shopsys-app')).toEqual(appBefore)
   x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-app',expectedRevision:appBefore.revision,payloadJson:JSON.stringify(app)},key)
   expect(JSON.parse(x.database.getVerifiedUnifiedSnapshotPair(key)[1].payloadJson!)).toEqual(history)
   expect(x.database.getSnapshot('shopsys-data').payloadJson).toBe(encrypted)
   const backup=new Database(result.backupPath,{readonly:true});try{
    expect(backup.prepare("SELECT payload_json FROM snapshots WHERE store_name='shopsys-data'").get()).toEqual({payload_json:encrypted})
    expect(backup.prepare("SELECT name FROM sqlite_master WHERE name='domain_migration_info'").get()).toBeUndefined()
   }finally{backup.close()}
  }finally{x.close()}
 })
 it('يفك اللقطة المشفرة للتحقق دون فقد التاريخ أو تعديل القاعدة عند فشل المفتاح والتراجع',async()=>{
  const x=await fixture();try{
   const prior=x.database.getSnapshot('shopsys-data'),historical=JSON.parse(prior.payloadJson!)
   historical.state.unknownHistorical={amountMinor:123456789,branchId:null,nested:['قديم',null,{reversed:false}]}
   x.database.raw.prepare("UPDATE snapshots SET payload_json=? WHERE store_name='shopsys-data'").run(JSON.stringify(historical))
   await x.database.migrateUnifiedSnapshots()
   const key=randomBytes(32),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv)
   const ciphertext=Buffer.concat([cipher.update(JSON.stringify(historical),'utf8'),cipher.final(),cipher.getAuthTag()])
   const encrypted=`enc:v1:${iv.toString('base64url')}:${ciphertext.toString('base64url')}`
   // محاكاة لقطة مشفرة متوافقة مع الإسقاط الموجود، في قاعدة اختبار مؤقتة فقط.
   x.database.raw.transaction(()=>{x.database.raw.prepare("UPDATE snapshots SET payload_json=? WHERE store_name='shopsys-data'").run(encrypted);x.database.raw.exec('UPDATE domain_migration_info SET stale=0')})()
   const original=x.database.getSnapshotPair()
   const result=x.database.getVerifiedUnifiedSnapshotPair(key)
   expect(JSON.parse(result[1].payloadJson!)).toEqual(historical)
   expect(result[1].revision).toBe(original[1].revision)
   expect(()=>x.database.getVerifiedUnifiedSnapshotPair()).toThrow(/مفتاح الجهاز الأصلي غير متاح/)
   expect(()=>x.database.getVerifiedUnifiedSnapshotPair(randomBytes(32))).toThrow(/المفتاح غير مطابق أو البيانات تالفة/)
   expect(()=>x.database.raw.transaction(()=>{x.database.getVerifiedUnifiedSnapshotPair(key);throw new Error('rollback-check')})()).toThrow('rollback-check')
   expect(x.database.getSnapshotPair()).toEqual(original)
   const damaged=`enc:v1:${iv.toString('base64url')}:${Buffer.alloc(ciphertext.length).toString('base64url')}`
   x.database.raw.transaction(()=>{x.database.raw.prepare("UPDATE snapshots SET payload_json=? WHERE store_name='shopsys-data'").run(damaged);x.database.raw.exec('UPDATE domain_migration_info SET stale=0')})()
   expect(()=>x.database.getVerifiedUnifiedSnapshotPair(key)).toThrow(/المفتاح غير مطابق أو البيانات تالفة/)
   expect(x.database.getSnapshot('shopsys-data').payloadJson).toBe(damaged)
  }finally{x.close()}
 })
 it('يرفض إسقاطاً فاسداً حتى عندما تظل مراجعات اللقطات مطابقة',async()=>{
  const x=await fixture();try{
   await x.database.migrateUnifiedSnapshots()
   x.database.raw.exec("UPDATE domain_state_tree_nodes SET text_utf16=x'6100' WHERE id=(SELECT id FROM domain_state_tree_nodes WHERE kind='string' LIMIT 1)")
   expect(()=>x.database.getVerifiedUnifiedSnapshotPair()).toThrow()
  }finally{x.close()}
 })
 it('يكتب لقطة وإسقاطها في معاملة واحدة ويقرأ المراجعة الجديدة من الجداول',async()=>{
  const x=await fixture();try{
   await x.database.migrateUnifiedSnapshots()
   const before=x.database.getSnapshot('shopsys-app'),payload=JSON.parse(before.payloadJson!);payload.state.theme=payload.state.theme==='dark'?'light':'dark'
   const result=x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-app',expectedRevision:before.revision,payloadJson:JSON.stringify(payload)})
   expect(result.revision).toBe(before.revision+1)
   const fromTables=x.database.getVerifiedUnifiedSnapshotPair()[0]
   expect(fromTables.revision).toBe(result.revision);expect(JSON.parse(fromTables.payloadJson!)).toEqual(payload)
   expect(x.database.raw.prepare('SELECT stale FROM domain_migration_info').get()).toEqual({stale:0})
  }finally{x.close()}
 })
 it('يكتب صف العميل العلائقي قبل لقطة التوافق ويعيد المحاولة دون كتابة مكررة',async()=>{
  const x=await fixture();try{
   await x.database.migrateUnifiedSnapshots()
   const before=x.database.getSnapshot('shopsys-data'),payload=JSON.parse(before.payloadJson!)
   payload.state.customers.push({id:42,nameAr:'عميل علائقي',phone:'',creditLimitMinor:0,notes:'',taxNumber:'',commercialReg:'',email:'',address:'',city:'',postalCode:'',buildingNo:'',nationalId:''})
   x.database.raw.exec(`CREATE TEMP TABLE write_order (event TEXT);
    CREATE TEMP TRIGGER log_customer AFTER INSERT ON main.domain_customers BEGIN INSERT INTO write_order VALUES('domain'); END;
    CREATE TEMP TRIGGER check_customer BEFORE UPDATE ON main.snapshots WHEN NEW.store_name='shopsys-data' BEGIN
     SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM domain_customers WHERE id=42 AND name_ar='عميل علائقي') THEN RAISE(ABORT,'domain-not-first') END;
     INSERT INTO write_order VALUES('snapshot');
    END`)
   const input={storeName:'shopsys-data',expectedRevision:before.revision,payloadJson:JSON.stringify(payload),idempotencyKey:'relational-first-01'}
   expect(x.database.saveSnapshotWithUnifiedDomain(input).revision).toBe(before.revision+1)
   expect(x.database.raw.prepare('SELECT event FROM write_order ORDER BY rowid').all()).toEqual([{event:'domain'},{event:'snapshot'}])
   expect(JSON.parse(x.database.getVerifiedUnifiedSnapshotPair()[1].payloadJson!).state.customers).toEqual(payload.state.customers)
   x.database.raw.exec('DELETE FROM write_order')
   expect(x.database.saveSnapshotWithUnifiedDomain(input).replayed).toBe(true)
   expect(x.database.raw.prepare('SELECT event FROM write_order').all()).toEqual([])
  }finally{x.close()}
 })
 it('لا يكشف الصف المحضّر أو اللقطة الجديدة لاتصال آخر قبل اعتماد المعاملة',async()=>{
  const x=await fixture();let reader:Database.Database|undefined
  try{
   await x.database.migrateUnifiedSnapshots()
   const before=x.database.getSnapshot('shopsys-data'),payload=JSON.parse(before.payloadJson!)
   payload.state.customers.push({id:42,nameAr:'معاملة معزولة',phone:'',creditLimitMinor:0,notes:'',taxNumber:'',commercialReg:'',email:'',address:'',city:'',postalCode:'',buildingNo:'',nationalId:''})
   reader=new Database(join(x.dir,'source.db'),{readonly:true})
   const seen:{count:number;revision:number}[]=[]
   x.database.raw.function('observe_other_connection',()=>{
    const count=(reader!.prepare('SELECT count(*) n FROM domain_customers WHERE id=42').get() as {n:number}).n
    const revision=(reader!.prepare("SELECT revision FROM snapshots WHERE store_name='shopsys-data'").get() as {revision:number}).revision
    seen.push({count,revision});return 0
   })
   x.database.raw.exec("CREATE TEMP TRIGGER observe_staged BEFORE UPDATE ON main.snapshots WHEN NEW.store_name='shopsys-data' BEGIN SELECT observe_other_connection(); END")
   x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-data',expectedRevision:before.revision,payloadJson:JSON.stringify(payload)})
   expect(seen).toEqual([{count:0,revision:before.revision}])
   expect(reader.prepare('SELECT name_ar FROM domain_customers WHERE id=42').get()).toEqual({name_ar:'معاملة معزولة'})
   expect(reader.prepare("SELECT revision FROM snapshots WHERE store_name='shopsys-data'").get()).toEqual({revision:before.revision+1})
  }finally{reader?.close();x.close()}
 })
 it('ينفذ أمر تقدم مهمة على الصف مباشرة ويتراجع عند فشل نشر التوافق',async()=>{
  const x=await fixture();let runtime:ShopsysDatabase|undefined
  try{
   await x.database.transitionUnifiedRuntime('active');runtime=await ShopsysDatabase.open(join(x.dir,'source.db'))
   let before=runtime.getSnapshot('shopsys-data'),data=JSON.parse(before.payloadJson!)
   data.state.projects.push({id:200,clientId:null,code:'P-200',nameAr:'مشروع',clientName:'',contractValueMinor:1000,retentionPercent:0,startDate:'2026-01-01',status:'active',notes:''})
   data.state.projectTasks.push({id:201,projectId:200,nameAr:'مهمة',startDate:'2026-01-01',endDate:'2026-02-01',progressPercent:0,status:'pending',boqItemId:null})
   runtime.saveSnapshot({storeName:'shopsys-data',expectedRevision:before.revision,payloadJson:JSON.stringify(data)})
   runtime.raw.exec("CREATE TEMP TRIGGER disallow_full_tree BEFORE DELETE ON main.domain_state_tree_nodes BEGIN SELECT RAISE(ABORT,'full-tree-rebuild'); END")
   before=runtime.getSnapshot('shopsys-data');data=JSON.parse(before.payloadJson!)
   data.state.projectTasks[0].progressPercent=40;data.state.projectTasks[0].status='in_progress'
   runtime.saveSnapshot({storeName:'shopsys-data',expectedRevision:before.revision,payloadJson:JSON.stringify(data)})
   expect(runtime.raw.prepare('SELECT progress_percent,status_utf16 FROM domain_project_tasks WHERE id=201').get()).toEqual({progress_percent:40,status_utf16:Buffer.from('in_progress','utf16le')})
   expect(JSON.parse(runtime.getSnapshot('shopsys-data').payloadJson!).state.projectTasks[0].progressPercent).toBe(40)
   before=runtime.getSnapshot('shopsys-data');data=JSON.parse(before.payloadJson!)
   data.state.projectTasks[0].progressPercent=80;data.state.projectTasks[0].nameAr='تعديل آخر'
   expect(()=>runtime!.saveSnapshot({storeName:'shopsys-data',expectedRevision:before.revision,payloadJson:JSON.stringify(data)})).toThrow(/full-tree-rebuild/)
   expect(runtime.getSnapshot('shopsys-data')).toEqual(before)
   runtime.raw.exec("CREATE TEMP TRIGGER reject_task_snapshot BEFORE UPDATE ON main.snapshots WHEN NEW.store_name='shopsys-data' BEGIN SELECT RAISE(ABORT,'task-snapshot-rejected'); END")
   data=JSON.parse(before.payloadJson!);data.state.projectTasks[0].progressPercent=80
   expect(()=>runtime!.saveSnapshot({storeName:'shopsys-data',expectedRevision:before.revision,payloadJson:JSON.stringify(data)})).toThrow(/task-snapshot-rejected/)
   expect(runtime.getSnapshot('shopsys-data')).toEqual(before)
   expect(runtime.raw.prepare('SELECT progress_percent FROM domain_project_tasks WHERE id=201').get()).toEqual({progress_percent:40})
  }finally{runtime?.close();x.close()}
 })
 it('يقبل لقطة مهمة مشفرة بمفتاحها مع بقاء التغيير والرجوع ذريين',async()=>{
  const x=await fixture();let runtime:ShopsysDatabase|undefined
  const key=randomBytes(32)
  const encrypt=(payload:string,secret:Buffer)=>{
   const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',secret,iv)
   const bytes=Buffer.concat([cipher.update(payload,'utf8'),cipher.final(),cipher.getAuthTag()])
   return `enc:v1:${iv.toString('base64url')}:${bytes.toString('base64url')}`
  }
  try{
   await x.database.transitionUnifiedRuntime('active');runtime=await ShopsysDatabase.open(join(x.dir,'source.db'),{unifiedRuntimeKey:key})
   let before=runtime.getSnapshot('shopsys-data'),data=JSON.parse(before.payloadJson!)
   data.state.projects.push({id:200,clientId:null,code:'P-200',nameAr:'مشروع',clientName:'',contractValueMinor:1000,retentionPercent:0,startDate:'2026-01-01',status:'active',notes:''})
   data.state.projectTasks.push({id:201,projectId:200,nameAr:'مهمة',startDate:'2026-01-01',endDate:'2026-02-01',progressPercent:0,status:'pending',boqItemId:null})
   runtime.saveSnapshot({storeName:'shopsys-data',expectedRevision:before.revision,payloadJson:JSON.stringify(data)})
   runtime.raw.exec("CREATE TEMP TRIGGER disallow_encrypted_tree_rebuild BEFORE DELETE ON main.domain_state_tree_nodes BEGIN SELECT RAISE(ABORT,'encrypted-tree-rebuild'); END")
   before=runtime.getSnapshot('shopsys-data');data=JSON.parse(before.payloadJson!)
   data.state.projectTasks[0].progressPercent=40;data.state.projectTasks[0].status='in_progress'
   const encrypted=encrypt(JSON.stringify(data),key)
   expect(()=>runtime!.saveSnapshot({storeName:'shopsys-data',expectedRevision:before.revision,payloadJson:encrypt(JSON.stringify(data),randomBytes(32))})).toThrow(/فك اللقطة/)
   expect(runtime.getSnapshot('shopsys-data')).toEqual(before)
   runtime.saveSnapshot({storeName:'shopsys-data',expectedRevision:before.revision,payloadJson:encrypted})
   expect(runtime.raw.prepare("SELECT payload_json FROM snapshots WHERE store_name='shopsys-data'").get()).toEqual({payload_json:encrypted})
   expect(runtime.raw.prepare('SELECT progress_percent FROM domain_project_tasks WHERE id=201').get()).toEqual({progress_percent:40})
   before=runtime.getSnapshot('shopsys-data');data=JSON.parse(before.payloadJson!);data.state.projectTasks[0].progressPercent=80
   runtime.saveSnapshot({storeName:'shopsys-data',expectedRevision:before.revision,payloadJson:JSON.stringify(data)})
   expect(runtime.raw.prepare('SELECT progress_percent FROM domain_project_tasks WHERE id=201').get()).toEqual({progress_percent:80})
  }finally{runtime?.close();x.close()}
 })
 it('يحدّث صف العامل مباشرة مع بقاء المفاتيح، ويعيد ترتيب الصفوف والتراجع ذرياً',async()=>{
  const x=await fixture();let runtime:ShopsysDatabase|undefined
  try{
   await x.database.transitionUnifiedRuntime('active');runtime=await ShopsysDatabase.open(join(x.dir,'source.db'))
   let before=runtime.getSnapshot('shopsys-data'),payload=JSON.parse(before.payloadJson!)
   payload.state.dailyWorkers=[{id:1,nameAr:'أول',phone:'',dailyWageMinor:15000,active:true},{id:2,nameAr:'ثان',phone:'',dailyWageMinor:20000,active:true}]
   runtime.saveSnapshot({storeName:'shopsys-data',expectedRevision:before.revision,payloadJson:JSON.stringify(payload)})
   runtime.raw.exec(`CREATE TEMP TABLE row_events(event TEXT NOT NULL);
    CREATE TEMP TRIGGER worker_updated AFTER UPDATE ON main.domain_daily_workers BEGIN INSERT INTO row_events VALUES('update'); END;
    CREATE TEMP TRIGGER worker_deleted AFTER DELETE ON main.domain_daily_workers BEGIN INSERT INTO row_events VALUES('delete'); END;
    CREATE TEMP TRIGGER worker_inserted AFTER INSERT ON main.domain_daily_workers BEGIN INSERT INTO row_events VALUES('insert'); END;`)
   before=runtime.getSnapshot('shopsys-data');payload=JSON.parse(before.payloadJson!);payload.state.dailyWorkers[0].dailyWageMinor=18000
   runtime.saveSnapshot({storeName:'shopsys-data',expectedRevision:before.revision,payloadJson:JSON.stringify(payload)})
   expect(runtime.raw.prepare('SELECT event FROM row_events').all()).toEqual([{event:'update'}])
   expect(runtime.raw.prepare('SELECT daily_wage_minor FROM domain_daily_workers WHERE id=1').get()).toEqual({daily_wage_minor:18000})
   runtime.raw.exec('DELETE FROM row_events')
   before=runtime.getSnapshot('shopsys-data');payload=JSON.parse(before.payloadJson!);payload.state.dailyWorkers.reverse()
   runtime.saveSnapshot({storeName:'shopsys-data',expectedRevision:before.revision,payloadJson:JSON.stringify(payload)})
   expect(runtime.raw.prepare('SELECT id FROM domain_daily_workers ORDER BY position').all()).toEqual([{id:2},{id:1}])
   expect(runtime.raw.prepare('SELECT event FROM row_events ORDER BY event').all()).toEqual([{event:'delete'},{event:'delete'},{event:'insert'},{event:'insert'}])
   before=runtime.getSnapshot('shopsys-data');payload=JSON.parse(before.payloadJson!);payload.state.dailyWorkers[0].dailyWageMinor=21000
   runtime.raw.exec("CREATE TEMP TRIGGER fail_worker_update BEFORE UPDATE ON main.domain_daily_workers BEGIN SELECT RAISE(ABORT,'worker update rejected'); END")
   expect(()=>runtime!.saveSnapshot({storeName:'shopsys-data',expectedRevision:before.revision,payloadJson:JSON.stringify(payload)})).toThrow(/worker update rejected/)
   expect(runtime.getSnapshot('shopsys-data')).toEqual(before)
   expect(runtime.raw.prepare('SELECT daily_wage_minor FROM domain_daily_workers WHERE id=2').get()).toEqual({daily_wage_minor:20000})
  }finally{runtime?.close();x.close()}
 })
 it('يحافظ على ترتيب الحقول العلائقية عبر الكتابة القديمة والرجوع وإعادة التفعيل',async()=>{
  const x=await fixture();let active:ShopsysDatabase|undefined,legacy:ShopsysDatabase|undefined,reopened:ShopsysDatabase|undefined
  try{
   await x.database.transitionUnifiedRuntime('active');active=await ShopsysDatabase.open(join(x.dir,'source.db'))
   let before=active.getSnapshot('shopsys-data'),payload=JSON.parse(before.payloadJson!)
   const customer={notes:'قديم',id:42,nameAr:'عميل',phone:'',creditLimitMinor:0,taxNumber:'',commercialReg:'',email:'',address:'',city:'',postalCode:'',buildingNo:'',nationalId:'',legacy:{second:2,first:1}}
   payload.state.customers.push(customer)
   active.saveSnapshot({storeName:'shopsys-data',expectedRevision:before.revision,payloadJson:JSON.stringify(payload)})
   expect(JSON.stringify(JSON.parse(active.getSnapshot('shopsys-data').payloadJson!).state.customers.find((row:{id:number})=>row.id===42))).toBe(JSON.stringify(customer))
   // محاكاة بيانات مجال سابقة للدليل الجديد، بلا المساس باللقطات.
   active.raw.prepare("UPDATE domain_customers SET extension_json=json_remove(extension_json,'$.order') WHERE id=42").run()
   expect(JSON.stringify(JSON.parse(active.getSnapshot('shopsys-data').payloadJson!).state.customers.find((row:{id:number})=>row.id===42))).toBe(JSON.stringify(customer))
   before=active.getSnapshot('shopsys-data');payload=JSON.parse(before.payloadJson!)
   payload.state.customers.find((row:{id:number})=>row.id===42).phone='0550000000'
   active.saveSnapshot({storeName:'shopsys-data',expectedRevision:before.revision,payloadJson:JSON.stringify(payload)})
   expect(active.raw.prepare("SELECT json_type(extension_json,'$.order') kind FROM domain_customers WHERE id=42").get()).toEqual({kind:'array'})
   const expected=active.getSnapshotPair();await active.transitionUnifiedRuntime('legacy')
   active.close();active=undefined;legacy=await ShopsysDatabase.open(join(x.dir,'source.db'))
   expect(legacy.getSnapshotPair()).toEqual(expected)
   await legacy.transitionUnifiedRuntime('active');legacy.close();legacy=undefined
   reopened=await ShopsysDatabase.open(join(x.dir,'source.db'))
   expect(reopened.getSnapshotPair()).toEqual(expected)
  }finally{reopened?.close();legacy?.close();active?.close();x.close()}
 })
 it('يحدّث بيانات العميل علائقياً قبل نشر اللقطة ويتراجع إذا فشل النشر',async()=>{
  const x=await fixture();let runtime:ShopsysDatabase|undefined
  try{
   await x.database.transitionUnifiedRuntime('active');runtime=await ShopsysDatabase.open(join(x.dir,'source.db'))
   let before=runtime.getSnapshot('shopsys-data'),payload=JSON.parse(before.payloadJson!)
   payload.state.customers.push({id:42,nameAr:'عميل',phone:'',creditLimitMinor:0,notes:'',taxNumber:'',commercialReg:'',email:'',address:'',city:'',postalCode:'',buildingNo:'',nationalId:''})
   runtime.saveSnapshot({storeName:'shopsys-data',expectedRevision:before.revision,payloadJson:JSON.stringify(payload)})
   runtime.raw.exec(`CREATE TEMP TABLE customer_events(event TEXT NOT NULL);
    CREATE TEMP TRIGGER customer_updated AFTER UPDATE ON main.domain_customers BEGIN INSERT INTO customer_events VALUES('update'); END;
    CREATE TEMP TRIGGER customer_deleted AFTER DELETE ON main.domain_customers BEGIN INSERT INTO customer_events VALUES('delete'); END;
    CREATE TEMP TRIGGER customer_inserted AFTER INSERT ON main.domain_customers BEGIN INSERT INTO customer_events VALUES('insert'); END;`)
   before=runtime.getSnapshot('shopsys-data');payload=JSON.parse(before.payloadJson!)
   payload.state.customers.find((row:{id:number})=>row.id===42).phone='0550000000'
   runtime.saveSnapshot({storeName:'shopsys-data',expectedRevision:before.revision,payloadJson:JSON.stringify(payload)})
   expect(runtime.raw.prepare('SELECT event FROM customer_events').all()).toEqual([{event:'update'}])
   expect(runtime.raw.prepare('SELECT phone FROM domain_customers WHERE id=42').get()).toEqual({phone:'0550000000'})
   runtime.raw.exec("CREATE TEMP TRIGGER fail_customer_snapshot BEFORE UPDATE ON main.snapshots WHEN NEW.store_name='shopsys-data' BEGIN SELECT RAISE(ABORT,'customer snapshot rejected'); END")
   before=runtime.getSnapshot('shopsys-data');payload=JSON.parse(before.payloadJson!)
   payload.state.customers.find((row:{id:number})=>row.id===42).phone='0660000000'
   expect(()=>runtime!.saveSnapshot({storeName:'shopsys-data',expectedRevision:before.revision,payloadJson:JSON.stringify(payload)})).toThrow(/customer snapshot rejected/)
   expect(runtime.getSnapshot('shopsys-data')).toEqual(before)
   expect(runtime.raw.prepare('SELECT phone FROM domain_customers WHERE id=42').get()).toEqual({phone:'0550000000'})
  }finally{runtime?.close();x.close()}
 })
 it('يرجع الصف العلائقي واللقطة معاً إذا فشل نشر اللقطة بعده',async()=>{
  const x=await fixture();try{
   await x.database.migrateUnifiedSnapshots()
   const before=x.database.getSnapshotPair(),payload=JSON.parse(before[1].payloadJson!)
   payload.state.customers.push({id:42,nameAr:'عميل',phone:'',creditLimitMinor:0,notes:'',taxNumber:'',commercialReg:'',email:'',address:'',city:'',postalCode:'',buildingNo:'',nationalId:''})
   x.database.raw.exec("CREATE TEMP TRIGGER fail_snapshot BEFORE UPDATE ON main.snapshots WHEN NEW.store_name='shopsys-data' BEGIN SELECT RAISE(ABORT,'fail-after-domain'); END")
   expect(()=>x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-data',expectedRevision:before[1].revision,payloadJson:JSON.stringify(payload)})).toThrow(/fail-after-domain/)
   expect(x.database.raw.prepare('SELECT id FROM domain_customers WHERE id=42').get()).toBeUndefined()
   expect(x.database.getSnapshotPair()).toEqual(before);expect(x.database.getVerifiedUnifiedSnapshotPair().map(row=>row.revision)).toEqual(before.map(row=>row.revision))
  }finally{x.close()}
 })
 it('يحضّر المجال للقطتين قبل نشر أي منهما ويرجع الكل عند فشل الثانية',async()=>{
  const x=await fixture();try{
   await x.database.migrateUnifiedSnapshots()
   const before=x.database.getSnapshotPair(),app=JSON.parse(before[0].payloadJson!),data=JSON.parse(before[1].payloadJson!)
   app.state.theme=app.state.theme==='dark'?'light':'dark'
   data.state.customers.push({id:42,nameAr:'دفعة علائقية',phone:'',creditLimitMinor:0,notes:'',taxNumber:'',commercialReg:'',email:'',address:'',city:'',postalCode:'',buildingNo:'',nationalId:''})
   const request={idempotencyKey:'relational-first-pair-01',snapshots:[{storeName:'shopsys-app',expectedRevision:before[0].revision,payloadJson:JSON.stringify(app)},{storeName:'shopsys-data',expectedRevision:before[1].revision,payloadJson:JSON.stringify(data)}]}
   x.database.raw.exec(`CREATE TEMP TRIGGER check_pair_domain BEFORE UPDATE ON main.snapshots WHEN NEW.store_name='shopsys-app' BEGIN
    SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM domain_customers WHERE id=42) THEN RAISE(ABORT,'pair-domain-not-first') END;
   END; CREATE TEMP TRIGGER fail_pair_data BEFORE UPDATE ON main.snapshots WHEN NEW.store_name='shopsys-data' BEGIN SELECT RAISE(ABORT,'pair-data-failure'); END`)
   expect(()=>x.database.saveSnapshotPairWithUnifiedDomain(request)).toThrow(/pair-data-failure/)
   expect(x.database.raw.prepare('SELECT id FROM domain_customers WHERE id=42').get()).toBeUndefined()
   expect(x.database.getSnapshotPair()).toEqual(before);expect(x.database.getVerifiedUnifiedSnapshotPair().map(row=>row.revision)).toEqual(before.map(row=>row.revision))
   x.database.raw.exec('DROP TRIGGER temp.fail_pair_data')
   expect(x.database.saveSnapshotPairWithUnifiedDomain(request).replayed).toBe(false)
   expect(x.database.saveSnapshotPairWithUnifiedDomain(request).replayed).toBe(true)
   expect(JSON.parse(x.database.getVerifiedUnifiedSnapshotPair()[1].payloadJson!).state.customers).toEqual(data.state.customers)
  }finally{x.close()}
 })
 it('يحفظ الحقول التاريخية المتداخلة ويمنع إعادة محاولة متعارضة',async()=>{
  const x=await fixture();try{
   await x.database.migrateUnifiedSnapshots()
   const before=x.database.getSnapshot('shopsys-data'),payload=JSON.parse(before.payloadJson!);payload.state.unknownHistorical={nested:[null,{amountMinor:123456789,branchId:null},'قديم']}
   const input={storeName:'shopsys-data',expectedRevision:before.revision,payloadJson:JSON.stringify(payload),idempotencyKey:'history-write-01'}
   expect(x.database.saveSnapshotWithUnifiedDomain(input).revision).toBe(before.revision+1)
   expect(x.database.saveSnapshotWithUnifiedDomain(input).replayed).toBe(true)
   expect(JSON.parse(x.database.getVerifiedUnifiedSnapshotPair()[1].payloadJson!).state.unknownHistorical).toEqual(payload.state.unknownHistorical)
   expect(()=>x.database.saveSnapshotWithUnifiedDomain({...input,payloadJson:JSON.stringify({...payload,version:99})})).toThrow()
   expect(x.database.getVerifiedUnifiedSnapshotPair()[1].revision).toBe(before.revision+1)
  }finally{x.close()}
 })
 it('يرفض إسقاطاً متقادماً قبل قبول كتابة جديدة',async()=>{
  const x=await fixture();try{
   await x.database.migrateUnifiedSnapshots()
   const original=x.database.getSnapshot('shopsys-app')
   x.database.raw.prepare("UPDATE snapshots SET revision=revision+1 WHERE store_name='shopsys-data'").run()
   expect(()=>x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-app',expectedRevision:original.revision,payloadJson:original.payloadJson!})).toThrow(/متقادم/)
   expect(x.database.getSnapshot('shopsys-app')).toEqual(original)
  }finally{x.close()}
 })
 it('يرجع اللقطة والإسقاط عند تعذر تمثيل كتابة جديدة',async()=>{
  const x=await fixture();try{
   await x.database.migrateUnifiedSnapshots()
   const before=x.database.getSnapshot('shopsys-app'),payload=JSON.parse(before.payloadJson!);payload.state.einvoice.enabled='invalid'
   expect(()=>x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-app',expectedRevision:before.revision,payloadJson:JSON.stringify(payload)})).toThrow()
   expect(x.database.getSnapshot('shopsys-app')).toEqual(before)
   expect(x.database.getVerifiedUnifiedSnapshotPair()[0].revision).toBe(before.revision)
  }finally{x.close()}
 })
 it('يحدّث صفوف الشجرة المتغيرة فقط عند تعديل حقل واحد',async()=>{
  const x=await fixture();try{
   await x.database.migrateUnifiedSnapshots()
   x.database.raw.exec("CREATE TEMP TABLE changed_nodes(n INTEGER); CREATE TEMP TRIGGER track_deleted_nodes AFTER DELETE ON main.domain_state_tree_nodes BEGIN INSERT INTO changed_nodes VALUES(1); END")
   const total=(x.database.raw.prepare('SELECT COUNT(*) n FROM domain_state_tree_nodes').get() as {n:number}).n
   const previous=x.database.getSnapshot('shopsys-app'),payload=JSON.parse(previous.payloadJson!);payload.state.theme=payload.state.theme==='dark'?'light':'dark'
   x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-app',expectedRevision:previous.revision,payloadJson:JSON.stringify(payload)})
   const changed=(x.database.raw.prepare('SELECT COUNT(*) n FROM changed_nodes').get() as {n:number}).n
   expect(changed).toBeGreaterThan(0);expect(changed).toBeLessThan(total/2)
   expect(JSON.parse(x.database.getVerifiedUnifiedSnapshotPair()[0].payloadJson!)).toEqual(payload)
  }finally{x.close()}
 })
 it('يتجاوز إعادة بناء الإسقاط عند حفظ محتوى مماثل ويحفظ المراجعة الجديدة',async()=>{
  const x=await fixture();try{
   await x.database.migrateUnifiedSnapshots()
   // القارئ يعيد JSON القياسي للجذر نفسه، وهو الإدخال الذي يتيح المسار السريع.
   const before=x.database.getVerifiedUnifiedSnapshotPair()[0]
   x.database.raw.exec("CREATE TEMP TRIGGER reject_domain_delete BEFORE DELETE ON main.domain_state_tree_nodes BEGIN SELECT RAISE(ABORT,'unnecessary-rebuild'); END; CREATE TEMP TRIGGER reject_domain_insert BEFORE INSERT ON main.domain_state_tree_nodes BEGIN SELECT RAISE(ABORT,'unnecessary-rebuild'); END")
   const result=x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-app',expectedRevision:before.revision,payloadJson:before.payloadJson!})
   expect(result.revision).toBe(before.revision+1)
   const after=x.database.getVerifiedUnifiedSnapshotPair()[0]
   expect(after.revision).toBe(result.revision);expect(JSON.parse(after.payloadJson!)).toEqual(JSON.parse(before.payloadJson!))
  }finally{x.close()}
 })
 it('يتراجع عن اللقطة والصفوف عند إخفاق في منتصف التحديث',async()=>{
  const x=await fixture();try{
   await x.database.migrateUnifiedSnapshots()
   const prior=x.database.getSnapshotPair(),payload=JSON.parse(prior[0].payloadJson!);payload.state.theme=payload.state.theme==='dark'?'light':'dark'
   x.database.raw.exec("CREATE TEMP TRIGGER fail_domain_update BEFORE INSERT ON main.domain_state_tree_nodes BEGIN SELECT RAISE(ABORT,'injected-failure'); END")
   expect(()=>x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-app',expectedRevision:prior[0].revision,payloadJson:JSON.stringify(payload)})).toThrow(/injected-failure/)
   x.database.raw.exec('DROP TRIGGER temp.fail_domain_update')
   expect(x.database.getSnapshotPair()).toEqual(prior)
   expect(x.database.getVerifiedUnifiedSnapshotPair().map(s=>s.revision)).toEqual(prior.map(s=>s.revision))
  }finally{x.close()}
 })
 it('يحفظ اللقطتين كدفعة واحدة ويتراجع إن فشل تمثيل إحداهما',async()=>{
  const x=await fixture();try{
   await x.database.migrateUnifiedSnapshots()
   const before=x.database.getSnapshotPair(),app=JSON.parse(before[0].payloadJson!),data=JSON.parse(before[1].payloadJson!)
   app.state.theme=app.state.theme==='dark'?'light':'dark';data.state.legacyBatch={values:[null,100]}
   const request={idempotencyKey:'batch-test-001',snapshots:[{storeName:'shopsys-app',expectedRevision:before[0].revision,payloadJson:JSON.stringify(app)},{storeName:'shopsys-data',expectedRevision:before[1].revision,payloadJson:JSON.stringify(data)}]}
   const result=x.database.saveSnapshotPairWithUnifiedDomain(request)
   expect(result.replayed).toBe(false);expect(x.database.saveSnapshotPairWithUnifiedDomain(request).replayed).toBe(true)
   const after=x.database.getVerifiedUnifiedSnapshotPair();expect(JSON.parse(after[0].payloadJson!)).toEqual(app);expect(JSON.parse(after[1].payloadJson!)).toEqual(data)
   const invalid=structuredClone(app);invalid.state.einvoice.enabled='invalid'
   const bad={idempotencyKey:'batch-test-002',snapshots:[{storeName:'shopsys-app',expectedRevision:after[0].revision,payloadJson:JSON.stringify(invalid)},{storeName:'shopsys-data',expectedRevision:after[1].revision,payloadJson:JSON.stringify(data)}]}
   expect(()=>x.database.saveSnapshotPairWithUnifiedDomain(bad)).toThrow()
   expect(x.database.getVerifiedUnifiedSnapshotPair()).toEqual(after)
  }finally{x.close()}
 })
 it('يرقّي مخطط المصروفات القديم بنسخة احتياطية، ويرجع التغيير إذا فشل تحقق الإسقاط',async()=>{
  const x=await fixture();const original=useRawDataStore.getState(), originalApp=useAppStore.getState();try{
   const setup={...originalApp.setup,completed:true,activityId:'contracting' as const,countryCode:'EG',allowNegativeTreasury:true}
   useAppStore.setState({setup,companySetup:setup})
   useRawDataStore.setState({...original,currentUserId:null,activeBranchId:null,branches:[],projects:[],projectCosts:[],journal:[]} as never)
   const project=useRawDataStore.getState().addProject({nameAr:'مشروع',clientName:'',contractValueMinor:10000,retentionPercent:0,startDate:'2026-01-01',notes:''})
   useRawDataStore.getState().addProjectCost({projectId:project.id,payment:'cash',amountMinor:1000,description:'تكلفة محفوظة'})
   const oldData=JSON.parse(x.database.getSnapshot('shopsys-data').payloadJson!)
   oldData.state={...oldData.state,projects:useRawDataStore.getState().projects,projectCosts:useRawDataStore.getState().projectCosts,journal:useRawDataStore.getState().journal}
   x.database.raw.prepare("UPDATE snapshots SET payload_json=? WHERE store_name='shopsys-data'").run(JSON.stringify(oldData))
   await x.database.migrateUnifiedSnapshots()
   const costsBefore=x.database.raw.prepare('SELECT * FROM domain_project_costs ORDER BY id').all()
   expect(costsBefore).toHaveLength(1)
   const schema=x.database.raw.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name='domain_project_costs'").get() as {sql:string}
   const legacy=schema.sql.replace('project_id INTEGER REFERENCES','project_id INTEGER NOT NULL REFERENCES')
   expect(legacy).not.toBe(schema.sql)
   x.database.raw.exec(`CREATE TEMP TABLE preserved_costs AS SELECT * FROM domain_project_costs; DROP TABLE domain_project_costs; ${legacy}; INSERT INTO domain_project_costs SELECT * FROM preserved_costs; DROP TABLE preserved_costs; CREATE INDEX domain_project_costs_project_date ON domain_project_costs(project_id,date,position); CREATE INDEX domain_project_costs_journal ON domain_project_costs(journal_entry_id)`)
   const snapshots=x.database.getSnapshotPair()
   x.database.raw.exec('CREATE INDEX unexpected_cost_index ON domain_project_costs(kind)')
   await expect(x.database.upgradeLegacyUnifiedProjectCosts()).rejects.toThrow(/فهارس أو مشغلات/)
   expect((x.database.raw.pragma('table_info(domain_project_costs)') as {name:string;notnull:number}[]).find(c=>c.name==='project_id')?.notnull).toBe(1)
   x.database.raw.exec('DROP INDEX unexpected_cost_index')
   // فساد دليل التقادم يمنع الترقية بعد إنشاء الجدول الجديد ويعيد القديم.
   x.database.raw.exec('UPDATE domain_migration_info SET stale=1')
   await expect(x.database.upgradeLegacyUnifiedProjectCosts()).rejects.toThrow(/متقادم/)
   expect((x.database.raw.pragma('table_info(domain_project_costs)') as {name:string;notnull:number}[]).find(c=>c.name==='project_id')?.notnull).toBe(1)
   expect(x.database.getSnapshotPair()).toEqual(snapshots)
   x.database.raw.exec('UPDATE domain_migration_info SET stale=0')
   const result=await x.database.upgradeLegacyUnifiedProjectCosts()
   const backup=new Database(result.backupPath,{readonly:true});try{
    expect((backup.pragma('table_info(domain_project_costs)') as {name:string;notnull:number}[]).find(c=>c.name==='project_id')?.notnull).toBe(1)
   }finally{backup.close()}
   expect((x.database.raw.pragma('table_info(domain_project_costs)') as {name:string;notnull:number}[]).find(c=>c.name==='project_id')?.notnull).toBe(0)
   expect(x.database.getSnapshotPair()).toEqual(snapshots)
   expect(x.database.raw.prepare('SELECT * FROM domain_project_costs ORDER BY id').all()).toEqual(costsBefore)
   expect(x.database.getVerifiedUnifiedSnapshotPair().map(row=>row.revision)).toEqual(snapshots.map(row=>row.revision))
   const general=useRawDataStore.getState().addProjectCost({projectId:null,payment:'cash',amountMinor:300,description:'عام بعد الترقية'})
   const next=JSON.parse(snapshots[1].payloadJson!)
   next.state.projectCosts=useRawDataStore.getState().projectCosts;next.state.journal=useRawDataStore.getState().journal
   x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-data',expectedRevision:snapshots[1].revision,payloadJson:JSON.stringify(next)})
   expect(x.database.raw.prepare('SELECT project_id,amount_minor FROM domain_project_costs WHERE id=?').get(general.id)).toEqual({project_id:null,amount_minor:300})
  }finally{useRawDataStore.setState(original);useAppStore.setState(originalApp);x.close()}
 })
 it('يحفظ الدفعة بعد التحقق من لقطة قديمة مشفرة دون تعديلها عند فشل المفتاح',async()=>{
  const x=await fixture();try{
   await x.database.migrateUnifiedSnapshots()
   const before=x.database.getSnapshotPair(),key=randomBytes(32),iv=randomBytes(12)
   const cipher=createCipheriv('aes-256-gcm',key,iv)
   const bytes=Buffer.concat([cipher.update(before[1].payloadJson!,'utf8'),cipher.final(),cipher.getAuthTag()])
   const encrypted=`enc:v1:${iv.toString('base64url')}:${bytes.toString('base64url')}`
   x.database.raw.transaction(()=>{x.database.raw.prepare("UPDATE snapshots SET payload_json=? WHERE store_name='shopsys-data'").run(encrypted);x.database.raw.exec('UPDATE domain_migration_info SET stale=0')})()
   const original=x.database.getSnapshotPair(),app=JSON.parse(before[0].payloadJson!),data=JSON.parse(before[1].payloadJson!)
   app.state.theme=app.state.theme==='dark'?'light':'dark';data.state.legacyBatch={history:[100,null,'محفوظ']}
   const request={idempotencyKey:'encrypted-batch-01',snapshots:[{storeName:'shopsys-app',expectedRevision:before[0].revision,payloadJson:JSON.stringify(app)},{storeName:'shopsys-data',expectedRevision:before[1].revision,payloadJson:JSON.stringify(data)}]}
   expect(()=>x.database.saveSnapshotPairWithUnifiedDomain(request,randomBytes(32))).toThrow(/المفتاح غير مطابق/)
   expect(x.database.getSnapshotPair()).toEqual(original)
   expect(x.database.saveSnapshotPairWithUnifiedDomain(request,key).replayed).toBe(false)
   expect(x.database.saveSnapshotPairWithUnifiedDomain(request,key).replayed).toBe(true)
   const after=x.database.getVerifiedUnifiedSnapshotPair(key)
   expect(JSON.parse(after[0].payloadJson!)).toEqual(app);expect(JSON.parse(after[1].payloadJson!)).toEqual(data)
  }finally{x.close()}
 })
 it('يحجز كاتب بيانات meta قبل فحص الوضع ويرفض الاتصال المتأخر بعد التفعيل',async()=>{
  const x=await fixture();let competitor:Database.Database|undefined,old:ShopsysDatabase|undefined
  try{
   old=await ShopsysDatabase.open(join(x.dir,'source.db'))
   competitor=new Database(join(x.dir,'source.db'));competitor.pragma('busy_timeout=0')
   const original=x.database.isLifecycleSealed.bind(x.database)
   let checked=false
   x.database.isLifecycleSealed=()=>{
    expect(x.database.raw.inTransaction).toBe(true)
    expect(()=>competitor!.prepare("INSERT INTO meta(key,value) VALUES('unified_runtime_mode','active')").run()).toThrow(/locked|busy/i)
    checked=true
    return original()
   }
   x.database.setMeta('test-maintenance-marker','before')
   expect(checked).toBe(true);expect(x.database.getMeta('test-maintenance-marker')).toBe('before')
   x.database.isLifecycleSealed=original
   await x.database.transitionUnifiedRuntime('active')
   expect(()=>old!.setMeta('test-maintenance-marker','late')).toThrow(/أعد تشغيل/)
   expect(x.database.getMeta('test-maintenance-marker')).toBe('before')
  }finally{competitor?.close();old?.close();x.close()}
 })
 it('يعيد التحقق من وضع الاتصال بعد النسخ وتحت حجز الترحيل والترقية',async()=>{
  const x=await fixture();try{
   const original=x.database.isLifecycleSealed.bind(x.database)
   let checks=0
   x.database.isLifecycleSealed=()=>{checks++;return checks>1||original()}
   await expect(x.database.migrateUnifiedSnapshots()).rejects.toThrow(/أعد تشغيل/)
   expect(checks).toBe(2)
   expect(x.database.raw.prepare("SELECT name FROM sqlite_master WHERE name='domain_migration_info'").get()).toBeUndefined()
   checks=0
   await expect(x.database.upgradeLegacyUnifiedProjectCosts()).rejects.toThrow(/أعد تشغيل/)
   expect(checks).toBe(2)
   expect(x.database.raw.prepare("SELECT name FROM sqlite_master WHERE name='domain_project_costs'").get()).toBeUndefined()
  }finally{x.close()}
 })
 it('يحجز عمليات outbox ويمنع الكاتب المتأخر ويرجع دفعة المطالبة عند فشلها',async()=>{
  const x=await fixture();let competitor:Database.Database|undefined,old:ShopsysDatabase|undefined
  try{
   old=await ShopsysDatabase.open(join(x.dir,'source.db'))
   competitor=new Database(join(x.dir,'source.db'));competitor.pragma('busy_timeout=0')
   const input=(id:string)=>({id,aggregateType:'test',aggregateId:id,eventType:'test',payloadJson:'{}'})
   const original=x.database.isLifecycleSealed.bind(x.database);let checks=0
   x.database.isLifecycleSealed=()=>{
    expect(x.database.raw.inTransaction).toBe(true)
    expect(()=>competitor!.prepare("INSERT INTO meta(key,value) VALUES('unified_runtime_mode','active')").run()).toThrow(/locked|busy/i)
    checks++
    return original()
   }
   x.database.enqueueOutbox(input('a'));x.database.enqueueOutbox(input('b'))
   x.database.raw.exec("CREATE TRIGGER fail_second_outbox BEFORE UPDATE ON sync_outbox WHEN NEW.id='b' BEGIN SELECT RAISE(ABORT,'claim failure'); END")
   expect(()=>x.database.claimOutbox()).toThrow(/claim failure/)
   expect(x.database.raw.prepare("SELECT id,status FROM sync_outbox ORDER BY id").all()).toEqual([{id:'a',status:'pending'},{id:'b',status:'pending'}])
   x.database.raw.exec('DROP TRIGGER fail_second_outbox')
   expect(x.database.claimOutbox()).toHaveLength(2)
   expect(x.database.completeOutbox({id:'a',status:'sent'})).toEqual({updated:true})
   expect(checks).toBe(5)
   x.database.isLifecycleSealed=original
   await x.database.transitionUnifiedRuntime('active')
   expect(()=>old!.enqueueOutbox(input('c'))).toThrow(/أعد تشغيل/)
   expect(()=>old!.claimOutbox()).toThrow(/أعد تشغيل/)
   expect(()=>old!.completeOutbox({id:'b',status:'sent'})).toThrow(/أعد تشغيل/)
   expect(x.database.raw.prepare("SELECT id,status FROM sync_outbox ORDER BY id").all()).toEqual([{id:'a',status:'sent'},{id:'b',status:'sending'}])
  }finally{competitor?.close();old?.close();x.close()}
 })
 it('يُفعّل الوضع الدائم ويعود للقديم بعد كتابات لاحقة دون فقدها',async()=>{
  const x=await fixture();let runtime:ShopsysDatabase|undefined,legacy:ShopsysDatabase|undefined
  try{
   const before=x.database.getSnapshotPair(),activation=await x.database.transitionUnifiedRuntime('active')
   const previous=new Database(activation.backupPath,{readonly:true});try{expect(previous.prepare("SELECT value FROM meta WHERE key='unified_runtime_mode'").get()).toBeUndefined()}finally{previous.close()}
   expect(()=>x.database.saveSnapshot({storeName:'shopsys-app',expectedRevision:before[0].revision,payloadJson:before[0].payloadJson!})).toThrow(/أعد تشغيل/)
   expect(()=>x.database.setMeta('unified_runtime_mode','active')).toThrow()
   runtime=await ShopsysDatabase.open(join(x.dir,'source.db'),{backupsDir:join(x.dir,'backups'),deviceId:'test'})
   expect(runtime.schemaVersion()).toBe(9)
   // الحاجز 5 يمنع إصدار المجال الأقدم من الكتابة على الصفوف الإضافية.
   expect(()=>assertCompatibleSchema(runtime!.raw,[...MIGRATIONS,{id:4}])).toThrow(/غير معروف/)
   expect(runtime.raw.prepare("SELECT name FROM sqlite_master WHERE name='domain_daily_work_records'").get()).toBeDefined()
   expect(()=>assertCompatibleSchema(runtime!.raw, MIGRATIONS)).toThrow(/غير معروف/)
   expect(runtime.getSnapshotPair().map(row=>row.revision)).toEqual(before.map(row=>row.revision))
   const app=JSON.parse(before[0].payloadJson!),data=JSON.parse(before[1].payloadJson!)
   app.state.theme=app.state.theme==='dark'?'light':'dark';data.state.unknownHistorical={nested:['كتابة لاحقة',null,123]}
   runtime.saveSnapshotPair({idempotencyKey:'lifecycle-pair-01',snapshots:[{storeName:'shopsys-app',expectedRevision:before[0].revision,payloadJson:JSON.stringify(app)},{storeName:'shopsys-data',expectedRevision:before[1].revision,payloadJson:JSON.stringify(data)}]})
   const updated=runtime.getSnapshotPair()
   await runtime.transitionUnifiedRuntime('legacy')
   expect(()=>runtime!.saveSnapshot({storeName:'shopsys-app',expectedRevision:updated[0].revision,payloadJson:updated[0].payloadJson!})).toThrow(/أعد تشغيل/)
   runtime.close();runtime=undefined
   legacy=await ShopsysDatabase.open(join(x.dir,'source.db'),{backupsDir:join(x.dir,'backups'),deviceId:'test'})
   expect(legacy.getMeta('unified_runtime_mode')).toBeNull()
   expect(legacy.schemaVersion()).toBe(3)
   expect(legacy.raw.prepare("SELECT name FROM sqlite_master WHERE name='domain_daily_work_records'").get()).toBeUndefined()
   expect(()=>assertCompatibleSchema(legacy!.raw, MIGRATIONS)).not.toThrow()
   expect(legacy.getSnapshotPair().map(row=>row.revision)).toEqual(updated.map(row=>row.revision))
   expect(JSON.parse(legacy.getSnapshot('shopsys-data').payloadJson!)).toEqual(data)
   expect(JSON.parse(legacy.getSnapshot('shopsys-app').payloadJson!)).toEqual(app)
  }finally{runtime?.close();legacy?.close();x.close()}
 })
 it('يرقي الوضع السابق 8 إلى مخطط الخطابات تحت حجز ويحافظ على اللقطات',async()=>{
  const x=await fixture();let old:ShopsysDatabase|undefined,other:ShopsysDatabase|undefined
  try{
   await x.database.transitionUnifiedRuntime('active')
   old=await ShopsysDatabase.open(join(x.dir,'source.db'))
   old.raw.transaction(()=>{
    old!.raw.exec('DROP TABLE domain_bonds; DROP TABLE domain_bond_manifest')
    old!.raw.prepare('DELETE FROM migrations WHERE id=9').run()
    old!.raw.prepare("UPDATE meta SET value='8' WHERE key='schema_version'").run()
   }).immediate()
   old.close();old=await ShopsysDatabase.open(join(x.dir,'source.db'))
   other=await ShopsysDatabase.open(join(x.dir,'source.db'))
   const before=old.getSnapshotPair();await old.transitionUnifiedRuntime('active')
   expect(()=>other!.setMeta('late','write')).toThrow(/أعد تشغيل/)
   other.close();other=undefined;old.close();old=undefined
   other=await ShopsysDatabase.open(join(x.dir,'source.db'))
   expect(other.schemaVersion()).toBe(9);expect(other.getSnapshotPair()).toEqual(before)
   expect(other.raw.prepare("SELECT name FROM sqlite_master WHERE name='domain_bonds'").get()).toBeDefined()
  }finally{other?.close();old?.close();x.close()}
 })
 it('يرقي الوضع السابق 7 إلى مخطط المهام دون فقد اللقطات أو ترك كاتب قديم',async()=>{
  const x=await fixture();let old:ShopsysDatabase|undefined,other:ShopsysDatabase|undefined
  try{
   await x.database.transitionUnifiedRuntime('active')
   old=await ShopsysDatabase.open(join(x.dir,'source.db'))
   old.raw.transaction(()=>{
    old!.raw.exec('DROP TABLE domain_bonds; DROP TABLE domain_bond_manifest; DROP TABLE domain_project_tasks; DROP TABLE domain_project_task_manifest')
    old!.raw.prepare('DELETE FROM migrations WHERE id IN (8,9)').run()
    old!.raw.prepare("UPDATE meta SET value='7' WHERE key='schema_version'").run()
   }).immediate()
   old.close();old=await ShopsysDatabase.open(join(x.dir,'source.db'))
   other=await ShopsysDatabase.open(join(x.dir,'source.db'))
   const before=old.getSnapshotPair()
   await old.transitionUnifiedRuntime('active')
   expect(()=>other!.setMeta('late','write')).toThrow(/أعد تشغيل/)
   other.close();other=undefined;old.close();old=undefined
   other=await ShopsysDatabase.open(join(x.dir,'source.db'))
   expect(other.schemaVersion()).toBe(9);expect(other.getSnapshotPair()).toEqual(before)
   expect(other.raw.prepare("SELECT name FROM sqlite_master WHERE name='domain_project_tasks'").get()).toBeDefined()
  }finally{other?.close();old?.close();x.close()}
 })
 it('يحافظ على قابلية فتح الوضع السابق 6 ويمنع كتابة اتصال قديم بعد تغيّر المخطط',async()=>{
  const x=await fixture();let old:ShopsysDatabase|undefined,reader:ShopsysDatabase|undefined
  try{
   await x.database.transitionUnifiedRuntime('active')
   old=await ShopsysDatabase.open(join(x.dir,'source.db'))
   old.raw.transaction(()=>{
    old!.raw.exec('DROP TABLE domain_bonds; DROP TABLE domain_bond_manifest; DROP TABLE domain_project_tasks; DROP TABLE domain_project_task_manifest; DROP TABLE domain_voucher_allocations; DROP TABLE domain_voucher_transfers; DROP TABLE domain_voucher_fx; DROP TABLE domain_vouchers; DROP TABLE domain_voucher_manifest')
    old!.raw.prepare('DELETE FROM migrations WHERE id IN (7,8,9)').run()
    old!.raw.prepare("UPDATE meta SET value='6' WHERE key='schema_version'").run()
   }).immediate()
   expect(()=>old!.setMeta('late','write')).toThrow(/أعد تشغيل/)
   old.close();old=undefined
   reader=await ShopsysDatabase.open(join(x.dir,'source.db'))
   expect(reader.schemaVersion()).toBe(6)
   const before=reader.getSnapshotPair()
   old=await ShopsysDatabase.open(join(x.dir,'source.db'))
   await reader.transitionUnifiedRuntime('active')
   expect(()=>old!.setMeta('late','write')).toThrow(/أعد تشغيل/)
   old.close();old=undefined;reader.close();reader=undefined
   reader=await ShopsysDatabase.open(join(x.dir,'source.db'))
   expect(reader.schemaVersion()).toBe(9)
   expect(reader.getSnapshotPair()).toEqual(before)
   expect(reader.raw.prepare("SELECT name FROM sqlite_master WHERE name='domain_vouchers'").get()).toBeDefined()
  }finally{reader?.close();old?.close();x.close()}
 })
 it('يرجع ترقية الوضع 6 إذا تعذر تمثيل سند تاريخي دون تغيير لقطاته',async()=>{
  const x=await fixture();let active:ShopsysDatabase|undefined
  try{
   await x.database.transitionUnifiedRuntime('active')
   active=await ShopsysDatabase.open(join(x.dir,'source.db'))
   active.raw.transaction(()=>{
    active!.raw.exec('DROP TABLE domain_bonds; DROP TABLE domain_bond_manifest; DROP TABLE domain_project_tasks; DROP TABLE domain_project_task_manifest; DROP TABLE domain_voucher_allocations; DROP TABLE domain_voucher_transfers; DROP TABLE domain_voucher_fx; DROP TABLE domain_vouchers; DROP TABLE domain_voucher_manifest')
    active!.raw.prepare('DELETE FROM migrations WHERE id IN (7,8,9)').run()
    active!.raw.prepare("UPDATE meta SET value='6' WHERE key='schema_version'").run()
   }).immediate()
   active.close();active=await ShopsysDatabase.open(join(x.dir,'source.db'))
   const saved=active.getSnapshot('shopsys-data'),data=JSON.parse(saved.payloadJson!)
   data.state.vouchers=[{id:1,legacy:'سند يحتاج مراجعة'}]
   active.saveSnapshot({storeName:'shopsys-data',expectedRevision:saved.revision,payloadJson:JSON.stringify(data)})
   const before=active.getSnapshotPair()
   await expect(active.transitionUnifiedRuntime('active')).rejects.toThrow(/السند/)
   expect(active.schemaVersion()).toBe(6)
   expect(active.getSnapshotPair()).toEqual(before)
   expect(active.raw.prepare("SELECT name FROM sqlite_master WHERE name='domain_vouchers'").get()).toBeUndefined()
   expect(active.isLifecycleSealed()).toBe(false)
  }finally{active?.close();x.close()}
 })
 it('يقبل وضع المجال السابق 5 ويرجع منه ويعيد التفعيل بالحصر والسندات 7',async()=>{
  const x=await fixture();let old:ShopsysDatabase|undefined,reopened:ShopsysDatabase|undefined
  try{
   await x.database.transitionUnifiedRuntime('active')
   old=await ShopsysDatabase.open(join(x.dir,'source.db'))
   // محاكاة قاعدة أُنشئت قبل إضافة جداول الحصر، دون تعديل لقطاتها.
   old.raw.transaction(()=>{
    old!.raw.exec('DROP TABLE domain_bonds; DROP TABLE domain_bond_manifest; DROP TABLE domain_project_tasks; DROP TABLE domain_project_task_manifest; DROP TABLE domain_voucher_allocations; DROP TABLE domain_voucher_transfers; DROP TABLE domain_voucher_fx; DROP TABLE domain_vouchers; DROP TABLE domain_voucher_manifest; DROP TABLE domain_project_survey_revision_lines; DROP TABLE domain_project_survey_revisions; DROP TABLE domain_project_survey_lines; DROP TABLE domain_project_surveys; DROP TABLE domain_project_survey_manifest')
    old!.raw.prepare('DELETE FROM migrations WHERE id IN (6,7,8,9)').run()
    old!.raw.prepare("UPDATE meta SET value='5' WHERE key='schema_version'").run()
   }).immediate()
   expect(()=>old!.setMeta('late','write')).toThrow(/أعد تشغيل/)
   old.close();old=await ShopsysDatabase.open(join(x.dir,'source.db'))
   expect(old.schemaVersion()).toBe(5)
   await old.transitionUnifiedRuntime('legacy');old.close();old=undefined
   reopened=await ShopsysDatabase.open(join(x.dir,'source.db'))
   await reopened.transitionUnifiedRuntime('active');reopened.close()
   reopened=await ShopsysDatabase.open(join(x.dir,'source.db'))
   expect(reopened.schemaVersion()).toBe(9)
   expect(reopened.raw.prepare("SELECT name FROM sqlite_master WHERE name='domain_project_surveys'").get()).toBeDefined()
  }finally{reopened?.close();old?.close();x.close()}
 })
 it('يرحّل اليومية والبنود مع التفعيل ويحفظها بعد الرجوع وإعادة التفعيل',async()=>{
  const x=await fixture();let active:ShopsysDatabase|undefined,legacy:ShopsysDatabase|undefined,reopened:ShopsysDatabase|undefined
  try{
   const old=x.database.getSnapshot('shopsys-data'),data=JSON.parse(old.payloadJson!)
   data.state.dailyWorkers=[{id:1,nameAr:'عامل',phone:'',dailyWageMinor:20000,active:true}]
   data.state.dailyWorkRecords=[{id:1,workerId:1,projectId:null,date:'2026-01-01',days:1,wageMinor:15000,settled:false,settlementId:null}]
   x.database.saveSnapshot({storeName:'shopsys-data',expectedRevision:old.revision,payloadJson:JSON.stringify(data)})
   await x.database.transitionUnifiedRuntime('active')
   active=await ShopsysDatabase.open(join(x.dir,'source.db'))
   expect(active.schemaVersion()).toBe(9)
   expect(active.raw.prepare('SELECT wage_minor FROM domain_daily_work_records').get()).toEqual({wage_minor:15000})
   const before=active.getSnapshot('shopsys-data'),updated=JSON.parse(before.payloadJson!)
   updated.state.dailyWorkRecords[0].wageMinor=17500
   active.saveSnapshot({storeName:'shopsys-data',expectedRevision:before.revision,payloadJson:JSON.stringify(updated)})
   expect(active.raw.prepare('SELECT wage_minor FROM domain_daily_work_records').get()).toEqual({wage_minor:17500})
   await active.transitionUnifiedRuntime('legacy');active.close();active=undefined
   legacy=await ShopsysDatabase.open(join(x.dir,'source.db'))
   expect(legacy.raw.prepare("SELECT name FROM sqlite_master WHERE name='domain_daily_work_records'").get()).toBeUndefined()
   expect(JSON.parse(legacy.getSnapshot('shopsys-data').payloadJson!).state.dailyWorkRecords[0].wageMinor).toBe(17500)
   await legacy.transitionUnifiedRuntime('active');legacy.close();legacy=undefined
   reopened=await ShopsysDatabase.open(join(x.dir,'source.db'))
   expect(reopened.raw.prepare('SELECT wage_minor FROM domain_daily_work_records').get()).toEqual({wage_minor:17500})
  }finally{reopened?.close();legacy?.close();active?.close();x.close()}
 })
 it('يعيد التفعيل بعد كتابات الوضع السابق مع إبقاء التاريخ ورفض اتصال قديم',async()=>{
  const x=await fixture();let runtime:ShopsysDatabase|undefined,legacy:ShopsysDatabase|undefined,reopened:ShopsysDatabase|undefined
  try{
   await x.database.transitionUnifiedRuntime('active')
   runtime=await ShopsysDatabase.open(join(x.dir,'source.db'))
   await runtime.transitionUnifiedRuntime('legacy');runtime.close();runtime=undefined
   legacy=await ShopsysDatabase.open(join(x.dir,'source.db'))
   const before=legacy.getSnapshotPair(),app=JSON.parse(before[0].payloadJson!),data=JSON.parse(before[1].payloadJson!)
   app.state.theme=app.state.theme==='dark'?'light':'dark';data.state.unknownHistorical={value:'بعد الرجوع',nested:[1,2]}
   legacy.saveSnapshot({storeName:'shopsys-app',expectedRevision:before[0].revision,payloadJson:JSON.stringify(app)})
   legacy.saveSnapshot({storeName:'shopsys-data',expectedRevision:before[1].revision,payloadJson:JSON.stringify(data)})
   const current=legacy.getSnapshotPair(),result=await legacy.transitionUnifiedRuntime('active')
   expect(()=>legacy!.saveSnapshot({storeName:'shopsys-app',expectedRevision:current[0].revision,payloadJson:current[0].payloadJson!})).toThrow(/أعد تشغيل/)
   const backup=new Database(result.backupPath,{readonly:true});try{expect(backup.prepare('SELECT stale FROM domain_migration_info').get()).toEqual({stale:1})}finally{backup.close()}
   reopened=await ShopsysDatabase.open(join(x.dir,'source.db'))
   expect(JSON.parse(reopened.getSnapshot('shopsys-app').payloadJson!)).toEqual(app)
   expect(JSON.parse(reopened.getSnapshot('shopsys-data').payloadJson!)).toEqual(data)
   expect(reopened.raw.prepare('SELECT stale FROM domain_migration_info').get()).toEqual({stale:0})
  }finally{reopened?.close();legacy?.close();runtime?.close();x.close()}
 })
 it('يرفض إعادة التفعيل عند غياب ختم الأرشيف أو فشل تحديث الجدول ويتراجع عن المعاملة',async()=>{
  const x=await fixture();let runtime:ShopsysDatabase|undefined,legacy:ShopsysDatabase|undefined
  try{
   await x.database.transitionUnifiedRuntime('active');runtime=await ShopsysDatabase.open(join(x.dir,'source.db'))
   await runtime.transitionUnifiedRuntime('legacy');runtime.close();runtime=undefined
   legacy=await ShopsysDatabase.open(join(x.dir,'source.db'))
   const before=legacy.getSnapshot('shopsys-app'),app=JSON.parse(before.payloadJson!);app.state.theme=app.state.theme==='dark'?'light':'dark'
   legacy.saveSnapshot({storeName:'shopsys-app',expectedRevision:before.revision,payloadJson:JSON.stringify(app)})
   const current=legacy.getSnapshotPair(),digest=legacy.getMeta('unified_rollback_roots_digest')
   expect(()=>legacy!.setMeta('unified_rollback_roots_digest','forged')).toThrow(/الصيانة المحجوز/)
   legacy.raw.prepare("DELETE FROM meta WHERE key='unified_rollback_roots_digest'").run()
   await expect(legacy.transitionUnifiedRuntime('active')).rejects.toThrow(/أصل الإسقاط/)
   expect(legacy.getSnapshotPair()).toEqual(current);expect(legacy.getMeta('unified_runtime_mode')).toBeNull()
   legacy.raw.prepare("INSERT INTO meta(key,value) VALUES('unified_rollback_roots_digest',?)").run(digest)
   legacy.raw.exec("CREATE TRIGGER fail_tree_refresh BEFORE DELETE ON domain_state_tree_nodes BEGIN SELECT RAISE(ABORT,'test refresh failure'); END")
   await expect(legacy.transitionUnifiedRuntime('active')).rejects.toThrow(/test refresh failure/)
   expect(legacy.getSnapshotPair()).toEqual(current);expect(legacy.getMeta('unified_runtime_mode')).toBeNull()
   expect(legacy.raw.prepare('SELECT stale FROM domain_migration_info').get()).toEqual({stale:1})
  }finally{legacy?.close();runtime?.close();x.close()}
 })
 it('يرفض إسقاط دليل تدقيق موجود في SQLite وحدها بعد الرجوع',async()=>{
  const x=await fixture();let runtime:ShopsysDatabase|undefined,legacy:ShopsysDatabase|undefined
  try{
   x.database.raw.prepare("INSERT INTO audit_log(id,at,user,kind,title,origin_device,updated_at) VALUES(901,'2026','مالك','قديم','دليل محفوظ','test','2026')").run()
   await x.database.transitionUnifiedRuntime('active');runtime=await ShopsysDatabase.open(join(x.dir,'source.db'))
   await runtime.transitionUnifiedRuntime('legacy');runtime.close();runtime=undefined
   legacy=await ShopsysDatabase.open(join(x.dir,'source.db'))
   const before=legacy.getSnapshot('shopsys-app'),app=JSON.parse(before.payloadJson!);app.state.theme=app.state.theme==='dark'?'light':'dark'
   legacy.saveSnapshot({storeName:'shopsys-app',expectedRevision:before.revision,payloadJson:JSON.stringify(app)})
   legacy.raw.prepare('DELETE FROM audit_log WHERE id=901').run()
   const current=legacy.getSnapshotPair()
   await expect(legacy.transitionUnifiedRuntime('active')).rejects.toThrow(/دليل التدقيق/)
   expect(legacy.getSnapshotPair()).toEqual(current);expect(legacy.getMeta('unified_runtime_mode')).toBeNull()
  }finally{legacy?.close();runtime?.close();x.close()}
 })
 it('يرفض إعادة التفعيل إذا أسقط الوضع السابق سنة مالية محفوظة',async()=>{
  const x=await fixture();let runtime:ShopsysDatabase|undefined,legacy:ShopsysDatabase|undefined
  try{
   const appBefore=x.database.getSnapshot('shopsys-app'),app=JSON.parse(appBefore.payloadJson!)
   app.state.fiscalYears=[{id:1,nameAr:'سنة',startDate:'2025-01-01',endDate:'2025-12-31',status:'closed',branchId:null}]
   x.database.saveSnapshot({storeName:'shopsys-app',expectedRevision:appBefore.revision,payloadJson:JSON.stringify(app)})
   await x.database.transitionUnifiedRuntime('active');runtime=await ShopsysDatabase.open(join(x.dir,'source.db'))
   await runtime.transitionUnifiedRuntime('legacy');runtime.close();runtime=undefined
   legacy=await ShopsysDatabase.open(join(x.dir,'source.db'))
   const before=legacy.getSnapshot('shopsys-app'),changed=JSON.parse(before.payloadJson!);changed.state.fiscalYears=[]
   legacy.saveSnapshot({storeName:'shopsys-app',expectedRevision:before.revision,payloadJson:JSON.stringify(changed)})
   const current=legacy.getSnapshotPair()
   await expect(legacy.transitionUnifiedRuntime('active')).rejects.toThrow(/السنة المالية/)
   expect(legacy.getSnapshotPair()).toEqual(current);expect(legacy.getMeta('unified_runtime_mode')).toBeNull()
  }finally{legacy?.close();runtime?.close();x.close()}
 })
 it('يفتح الوضع الدائم بلقطة قديمة مشفرة عند توفير مفتاحها ويرفض المفتاح الخاطئ دون تغييرها',async()=>{
  const x=await fixture();let runtime:ShopsysDatabase|undefined
  try{
   const prior=x.database.getSnapshot('shopsys-data'),key=randomBytes(32),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv)
   const encrypted=`enc:v1:${iv.toString('base64url')}:${Buffer.concat([cipher.update(prior.payloadJson!,'utf8'),cipher.final(),cipher.getAuthTag()]).toString('base64url')}`
   x.database.raw.prepare("UPDATE snapshots SET payload_json=? WHERE store_name='shopsys-data'").run(encrypted)
   await x.database.transitionUnifiedRuntime('active',key)
   await expect(ShopsysDatabase.open(join(x.dir,'source.db'),{backupsDir:join(x.dir,'backups'),unifiedRuntimeKey:randomBytes(32)})).rejects.toThrow(/المفتاح غير مطابق/)
   runtime=await ShopsysDatabase.open(join(x.dir,'source.db'),{backupsDir:join(x.dir,'backups'),unifiedRuntimeKey:key})
   expect(JSON.parse(runtime.getSnapshot('shopsys-data').payloadJson!)).toEqual(JSON.parse(prior.payloadJson!))
   const copy=await runtime.createUnifiedRollbackCopy(key)
   const readonly=new Database(copy.backupPath,{readonly:true});try{
    expect(readonly.prepare("SELECT value FROM meta WHERE key='unified_runtime_mode'").get()).toBeUndefined()
    expect(()=>assertCompatibleSchema(readonly, MIGRATIONS)).not.toThrow()
    expect(readonly.prepare("SELECT payload_json FROM snapshots WHERE store_name='shopsys-data'").get()).toEqual({payload_json:encrypted})
   }finally{readonly.close()}
   expect(runtime.getMeta('unified_runtime_mode')).toBe('active')
  }finally{runtime?.close();x.close()}
 })
 it('يفشل إقلاع الوضع الدائم عند تقادم الإسقاط ولا يعود سراً للمخزن القديم',async()=>{
  const x=await fixture();const other=await ShopsysDatabase.open(join(x.dir,'source.db'),{backupsDir:join(x.dir,'backups')});let runtime:ShopsysDatabase|undefined
  try{
   const initial=other.getSnapshot('shopsys-app')
   await x.database.transitionUnifiedRuntime('active')
   expect(()=>other.saveSnapshot({storeName:'shopsys-app',expectedRevision:initial.revision,payloadJson:initial.payloadJson!})).toThrow(/أعد تشغيل/)
   runtime=await ShopsysDatabase.open(join(x.dir,'source.db'),{backupsDir:join(x.dir,'backups')})
   x.database.raw.prepare("UPDATE snapshots SET revision=revision+1 WHERE store_name='shopsys-app'").run()
   const before=x.database.getSnapshotPair()
   await expect(ShopsysDatabase.open(join(x.dir,'source.db'),{backupsDir:join(x.dir,'backups')})).rejects.toThrow(/متقادم/)
   expect(x.database.getSnapshotPair()).toEqual(before)
   await expect(runtime.transitionUnifiedRuntime('legacy')).rejects.toThrow(/متقادم/)
   expect(x.database.getMeta('unified_runtime_mode')).toBe('active')
  }finally{runtime?.close();other.close();x.close()}
 })
 it('ينشئ نقطة رجوع مستقلة بعد كتابات المجال دون استبدال القاعدة أو إخفاء التغييرات اللاحقة',async()=>{
  const x=await fixture();let copy:ShopsysDatabase|undefined
  try{
   await x.database.migrateUnifiedSnapshots()
   const before=x.database.getSnapshot('shopsys-data'),data=JSON.parse(before.payloadJson!)
   data.state.unknownHistorical={nested:['بعد الترحيل',null,{amountMinor:300}]}
   x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-data',expectedRevision:before.revision,payloadJson:JSON.stringify(data)})
   const saved=x.database.getSnapshotPair(), rollback=await x.database.createUnifiedRollbackCopy()
   expect(rollback.revisions).toEqual(saved.map(({storeName,revision})=>({storeName,revision})))
   expect(x.database.getSnapshotPair()).toEqual(saved)
   copy=await ShopsysDatabase.open(rollback.backupPath,{backupsDir:join(x.dir,'rollback-backups'),deviceId:'copy'})
   expect(copy.getSnapshotPair()).toEqual(saved)
   expect(JSON.parse(copy.getSnapshot('shopsys-data').payloadJson!).state.unknownHistorical).toEqual(data.state.unknownHistorical)
   const next=JSON.parse(saved[0].payloadJson!);next.state.theme=next.state.theme==='dark'?'light':'dark'
   x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-app',expectedRevision:saved[0].revision,payloadJson:JSON.stringify(next)})
   expect(copy.getSnapshotPair()).toEqual(saved)
   expect(x.database.getSnapshot('shopsys-app').revision).toBe(saved[0].revision+1)
  }finally{copy?.close();x.close()}
 })
 it('يرفض نقطة رجوع عند فساد الإسقاط ويبقي اللقطات الحية كما هي',async()=>{
  const x=await fixture();try{
   await x.database.migrateUnifiedSnapshots()
   x.database.raw.prepare("UPDATE snapshots SET revision=revision+1 WHERE store_name='shopsys-app'").run()
   const stale=x.database.getSnapshotPair()
   await expect(x.database.createUnifiedRollbackCopy()).rejects.toThrow(/متقادم/)
   expect(x.database.getSnapshotPair()).toEqual(stale)
  }finally{x.close()}
 })
 it('يرفض كتابة نافذة ثانية بمراجعة قديمة دون إسقاط التحديث الأول',async()=>{
  const x=await fixture();let other:ShopsysDatabase|undefined
  try{
   await x.database.migrateUnifiedSnapshots();other=await ShopsysDatabase.open(join(x.dir,'source.db'),{backupsDir:join(x.dir,'backups'),deviceId:'test-2'})
   const prior=x.database.getSnapshot('shopsys-app'),first=JSON.parse(prior.payloadJson!),second=JSON.parse(prior.payloadJson!)
   first.state.theme=first.state.theme==='dark'?'light':'dark';second.state.theme='system'
   x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-app',expectedRevision:prior.revision,payloadJson:JSON.stringify(first)})
   expect(()=>other!.saveSnapshotWithUnifiedDomain({storeName:'shopsys-app',expectedRevision:prior.revision,payloadJson:JSON.stringify(second)})).toThrow(/تعارض كتابة/)
   expect(JSON.parse(other.getVerifiedUnifiedSnapshotPair()[0].payloadJson!)).toEqual(first)
  }finally{other?.close();x.close()}
 })
 it('يحذف لقطة مع حفظ تاريخها، ويحدّث المتجر الآخر ثم يستعيدها',async()=>{
  const x=await fixture();try{
   await x.database.migrateUnifiedSnapshots()
   const before=x.database.getSnapshotPair(),oldData=JSON.parse(before[1].payloadJson!)
   const deleted=x.database.deleteSnapshotWithUnifiedDomain({storeName:'shopsys-data',expectedRevision:before[1].revision})
   expect(x.database.getVerifiedUnifiedSnapshotPair()[1]).toMatchObject({revision:deleted.revision,payloadJson:null})
   const app=JSON.parse(before[0].payloadJson!);app.state.theme=app.state.theme==='dark'?'light':'dark'
   x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-app',expectedRevision:before[0].revision,payloadJson:JSON.stringify(app)})
   expect(x.database.getVerifiedUnifiedSnapshotPair()[1].payloadJson).toBeNull()
   const restored=x.database.saveSnapshotWithUnifiedDomain({storeName:'shopsys-data',expectedRevision:deleted.revision,payloadJson:before[1].payloadJson!})
   expect(restored.revision).toBe(deleted.revision+1)
   expect(JSON.parse(x.database.getVerifiedUnifiedSnapshotPair()[1].payloadJson!)).toEqual(oldData)
  }finally{x.close()}
 })
 it('يرفض حذفاً متعارضاً ويتراجع إن فشل إثبات علامة الحذف',async()=>{
  const x=await fixture();try{
   await x.database.migrateUnifiedSnapshots()
   const before=x.database.getSnapshotPair()
   expect(()=>x.database.deleteSnapshotWithUnifiedDomain({storeName:'shopsys-app',expectedRevision:0})).toThrow(/تعارض/)
   x.database.raw.exec("CREATE TABLE domain_snapshot_tombstones(store_name TEXT PRIMARY KEY,revision INTEGER NOT NULL) STRICT; CREATE TEMP TRIGGER fail_tombstone BEFORE INSERT ON main.domain_snapshot_tombstones BEGIN SELECT RAISE(ABORT,'delete-failure'); END")
   expect(()=>x.database.deleteSnapshotWithUnifiedDomain({storeName:'shopsys-app',expectedRevision:before[0].revision})).toThrow(/delete-failure/)
   expect(x.database.getSnapshotPair()).toEqual(before);expect(x.database.getVerifiedUnifiedSnapshotPair()[0].revision).toBe(before[0].revision)
  }finally{x.close()}
 })
 it('يوجه الواجهة المعتادة للمجال عند التفعيل الصريح ويختبر الدفعات والحذف والتعارض والتراجع',async()=>{
  const x=await fixture();let first:ShopsysDatabase|undefined,second:ShopsysDatabase|undefined
  try{
   await x.database.migrateUnifiedSnapshots()
   const options={backupsDir:join(x.dir,'backups'),deviceId:'test',unifiedRuntime:{}}
   first=await ShopsysDatabase.open(join(x.dir,'source.db'),options)
   second=await ShopsysDatabase.open(join(x.dir,'source.db'),options)
   const before=first.getSnapshotPair(),stale=second.getSnapshotPair()
   expect(JSON.parse(before[0].payloadJson!)).toEqual(JSON.parse(x.database.getSnapshot('shopsys-app').payloadJson!))
   const app=JSON.parse(before[0].payloadJson!),data=JSON.parse(before[1].payloadJson!)
   app.state.theme=app.state.theme==='dark'?'light':'dark';data.state.unknownHistorical={nested:[null,'قديم',{amount:25}]}
   const request={idempotencyKey:'runtime-pair-01',snapshots:[{storeName:'shopsys-app',expectedRevision:before[0].revision,payloadJson:JSON.stringify(app)},{storeName:'shopsys-data',expectedRevision:before[1].revision,payloadJson:JSON.stringify(data)}]}
   const saved=first.saveSnapshotPair(request)
   expect(first.saveSnapshotPair(request).replayed).toBe(true)
   expect(JSON.parse(first.getSnapshot('shopsys-data').payloadJson!).state.unknownHistorical).toEqual(data.state.unknownHistorical)
   expect(()=>second!.saveSnapshot({storeName:'shopsys-app',expectedRevision:stale[0].revision,payloadJson:stale[0].payloadJson!})).toThrow(/تعارض/)
   const after=first.getSnapshotPair(),invalid=JSON.parse(after[0].payloadJson!);invalid.state.einvoice.enabled='invalid'
   expect(()=>first!.saveSnapshot({storeName:'shopsys-app',expectedRevision:after[0].revision,payloadJson:JSON.stringify(invalid)})).toThrow()
   expect(first.getSnapshotPair()).toEqual(after)
   const deleted=first.deleteSnapshot({storeName:'shopsys-data',expectedRevision:saved.results.find(row=>row.storeName==='shopsys-data')!.revision})
   expect(first.getSnapshot('shopsys-data')).toMatchObject({revision:deleted.revision,payloadJson:null})
   first.saveSnapshot({storeName:'shopsys-data',expectedRevision:deleted.revision,payloadJson:JSON.stringify(data)})
   expect(JSON.parse(second.getSnapshot('shopsys-data').payloadJson!).state.unknownHistorical).toEqual(data.state.unknownHistorical)
  }finally{second?.close();first?.close();x.close()}
 })
 it('يفشل فتح الوضع الموحد عند غياب الإسقاط أو تقادمه دون تغيير اللقطات',async()=>{
  const x=await fixture();try{
   const before=x.database.getSnapshotPair(),options={backupsDir:join(x.dir,'backups'),deviceId:'test',unifiedRuntime:{}}
   await expect(ShopsysDatabase.open(join(x.dir,'source.db'),options)).rejects.toThrow()
   expect(x.database.getSnapshotPair()).toEqual(before)
   await x.database.migrateUnifiedSnapshots()
   x.database.raw.prepare("UPDATE snapshots SET revision=revision+1 WHERE store_name='shopsys-data'").run()
   await expect(ShopsysDatabase.open(join(x.dir,'source.db'),options)).rejects.toThrow(/متقادم/)
  }finally{x.close()}
 })
 it('يفشل على لقطة معطوبة ولا يترك جدول مجال أو يغير اللقطة',async()=>{
  const x=await fixture();try{
   x.database.raw.prepare("UPDATE snapshots SET payload_json=? WHERE store_name='shopsys-data'").run('{bad')
   const before=x.database.getSnapshotPair()
   await expect(x.database.migrateUnifiedSnapshots()).rejects.toThrow()
   expect(x.database.getSnapshotPair()).toEqual(before)
   expect(x.database.raw.prepare("SELECT name FROM sqlite_master WHERE name GLOB 'domain_*'").all()).toEqual([])
  }finally{x.close()}
 })
})
it('يُرحّل مصروف الشركة العام بلا مشروع ويحفظ المستند والقيد دون تخمين مشروع',async()=>{
 const x=await fixture();try{
  const snap=x.database.getSnapshot('shopsys-data'),data=JSON.parse(snap.payloadJson!)
  data.state.journal=[{id:1,entryNumber:1,date:'2026-01-01',description:'مصروف عام',sourceType:'project_cost',sourceId:1,lines:[{accountCode:'5108',debit:100,credit:0},{accountCode:'1101',debit:0,credit:100}],createdBy:'مالك',createdAt:'2026-01-01',reversedByEntryId:null,reversesEntryId:null}]
  data.state.projectCosts=[{id:1,projectId:null,journalEntryId:1,date:'2026-01-01',kind:'other',description:'عام',amountMinor:100,payment:'cash',grossMinor:100,paidMinor:100,dueMinor:0}]
  x.database.raw.prepare("UPDATE snapshots SET payload_json=? WHERE store_name='shopsys-data'").run(JSON.stringify(data))
  await x.database.migrateUnifiedSnapshots()
  expect(x.database.raw.prepare('SELECT project_id,amount_minor FROM domain_project_costs').get()).toEqual({project_id:null,amount_minor:100})
  expect(JSON.parse(x.database.getVerifiedUnifiedSnapshotPair()[1].payloadJson!).state.projectCosts).toEqual(data.state.projectCosts)
  expect(x.database.raw.pragma('foreign_key_check')).toEqual([])
 }finally{x.close()}
})
it('يجرب حجز التاريخ والأدلة والاستعادة الذرية مع مسار المجال الموحد المفعّل صراحة',async()=>{
  const x=await fixture(); let runtime:ShopsysDatabase | null=null, originalClosed=false
  try {
   await x.database.migrateUnifiedSnapshots()
   x.database.close();originalClosed=true
   runtime=await ShopsysDatabase.open(join(x.dir,'source.db'),{backupsDir:join(x.dir,'backups'),deviceId:'test',unifiedRuntime:{}})
   const before=runtime.getSnapshotPair()
   const request={idempotencyKey:'verified-restore-unified-01',snapshots:before.map(row=>({storeName:row.storeName,expectedRevision:row.revision,payloadJson:row.payloadJson!}))}
   expect(commitHistoryCheckedRestorePair(runtime,request,Buffer.alloc(0)).replayed).toBe(false)
   expect(commitHistoryCheckedRestorePair(runtime,request,Buffer.alloc(0)).replayed).toBe(true)
   const after=runtime.getVerifiedUnifiedSnapshotPair()
   expect(after.map(row=>row.revision)).toEqual(before.map(row=>row.revision+1))
   expect(after.map(row=>JSON.parse(row.payloadJson!))).toEqual(before.map(row=>JSON.parse(row.payloadJson!)))
  }finally{runtime?.close();if(!originalClosed)x.database.close();rmSync(x.dir,{recursive:true,force:true})}
 })
