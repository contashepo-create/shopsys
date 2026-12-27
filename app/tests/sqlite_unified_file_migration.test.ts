import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { describe,expect,it } from 'vitest'
import { ShopsysDatabase } from '../desktop/sqlite/storage.ts'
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
 it('يقرأ الحالتين من جداول المجال ويمنع القراءة بعد تغير اللقطة',async()=>{
  const x=await fixture();try{
   await x.database.migrateUnifiedSnapshots()
   const expected=x.database.getSnapshotPair(),actual=x.database.getVerifiedUnifiedSnapshotPair()
   for(let i=0;i<2;i++){expect(actual[i].revision).toBe(expected[i].revision);expect(JSON.parse(actual[i].payloadJson)).toEqual(JSON.parse(expected[i].payloadJson!))}
   x.database.raw.prepare("UPDATE snapshots SET revision=revision+1 WHERE store_name='shopsys-app'").run()
   expect(()=>x.database.getVerifiedUnifiedSnapshotPair()).toThrow(/متقادم/)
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
   expect(fromTables.revision).toBe(result.revision);expect(JSON.parse(fromTables.payloadJson)).toEqual(payload)
   expect(x.database.raw.prepare('SELECT stale FROM domain_migration_info').get()).toEqual({stale:0})
  }finally{x.close()}
 })
 it('يحفظ الحقول التاريخية المتداخلة ويمنع إعادة محاولة متعارضة',async()=>{
  const x=await fixture();try{
   await x.database.migrateUnifiedSnapshots()
   const before=x.database.getSnapshot('shopsys-data'),payload=JSON.parse(before.payloadJson!);payload.state.unknownHistorical={nested:[null,{amountMinor:123456789,branchId:null},'قديم']}
   const input={storeName:'shopsys-data',expectedRevision:before.revision,payloadJson:JSON.stringify(payload),idempotencyKey:'history-write-01'}
   expect(x.database.saveSnapshotWithUnifiedDomain(input).revision).toBe(before.revision+1)
   expect(x.database.saveSnapshotWithUnifiedDomain(input).replayed).toBe(true)
   expect(JSON.parse(x.database.getVerifiedUnifiedSnapshotPair()[1].payloadJson).state.unknownHistorical).toEqual(payload.state.unknownHistorical)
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
