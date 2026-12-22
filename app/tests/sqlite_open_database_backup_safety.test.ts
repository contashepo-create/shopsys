// @vitest-environment node
import {existsSync,mkdtempSync,readdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import Database from 'better-sqlite3'
import {describe,expect,it,vi} from 'vitest'
import {ShopsysDatabase} from '../desktop/sqlite/storage.ts'
import {copyOpenDatabaseSafely} from '../desktop/databaseSafety.ts'

describe('نسخة موثوقة من قاعدة SQLite المفتوحة',()=>{
 it('تحفظ WAL الحي في ملف مستقل وتمنع استبدال القاعدة أو نسخة سابقة',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'open-backup-')),path=join(dir,'source.db'),dest=join(dir,'copy.db'),db=await ShopsysDatabase.open(path)
  try{db.raw.pragma('wal_autocheckpoint=0');db.saveSnapshot({storeName:'shopsys-data',expectedRevision:0,payloadJson:'{"state":{"branches":[{"id":1}]}}'});expect(existsSync(path+'-wal')).toBe(true);await copyOpenDatabaseSafely(db.raw,dest);const copy=new Database(dest,{readonly:true});try{expect(copy.pragma('integrity_check',{simple:true})).toBe('ok');expect(copy.pragma('journal_mode',{simple:true})).toBe('delete');expect(copy.prepare('SELECT payload_json FROM snapshots').get()).toEqual({payload_json:'{"state":{"branches":[{"id":1}]}}'})}finally{copy.close()};await expect(copyOpenDatabaseSafely(db.raw,dest)).rejects.toThrow(/لن تُستبدل/);await expect(copyOpenDatabaseSafely(db.raw,path)).rejects.toThrow(/لن تُستبدل/);expect(db.getSnapshot('shopsys-data').revision).toBe(1)}finally{db.close();rmSync(dir,{recursive:true,force:true})}
 })
 it('لا ينشر ملفاً تالفاً ويترك المصدر دون تعديل',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'open-backup-bad-')),path=join(dir,'source.db'),dest=join(dir,'copy.db'),db=await ShopsysDatabase.open(path)
  const spy=vi.spyOn(db.raw,'backup').mockImplementation(async file=>{writeFileSync(String(file),'broken');return{totalPages:1,remainingPages:0}})
  try{await expect(copyOpenDatabaseSafely(db.raw,dest)).rejects.toThrow();expect(existsSync(dest)).toBe(false);expect(readdirSync(dir).filter(x=>x.endsWith('.tmp'))).toEqual([]);expect(db.raw.pragma('integrity_check',{simple:true})).toBe('ok')}finally{spy.mockRestore();db.close();rmSync(dir,{recursive:true,force:true})}
 })
 it('لا يستبدل ملفاً أنشئ في الوجهة أثناء عمل النسخ',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'open-backup-race-')),path=join(dir,'source.db'),dest=join(dir,'copy.db'),db=await ShopsysDatabase.open(path),backup=db.raw.backup.bind(db.raw)
  const spy=vi.spyOn(db.raw,'backup').mockImplementation(async file=>{const result=await backup(file);writeFileSync(dest,'keep',{flag:'wx'});return result})
  try{await expect(copyOpenDatabaseSafely(db.raw,dest)).rejects.toThrow();expect(readFileSync(dest,'utf8')).toBe('keep');expect(db.raw.pragma('integrity_check',{simple:true})).toBe('ok')}finally{spy.mockRestore();db.close();rmSync(dir,{recursive:true,force:true})}
 })
})

it.each(['-wal', '-shm', '-journal'])('يرفض النشر بجوار ملف مرافق سابق %s دون لمسه', async suffix => {
  const dir=mkdtempSync(join(tmpdir(),'backup-sidecar-')),path=join(dir,'source.db'),dest=join(dir,'copy.db'),db=await ShopsysDatabase.open(path)
  try {
    writeFileSync(dest+suffix,'keep')
    await expect(copyOpenDatabaseSafely(db.raw,dest)).rejects.toThrow(/المرافقة/)
    expect(readFileSync(dest+suffix,'utf8')).toBe('keep'); expect(existsSync(dest)).toBe(false)
  } finally { db.close(); rmSync(dir,{recursive:true,force:true}) }
})
