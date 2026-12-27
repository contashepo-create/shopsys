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
