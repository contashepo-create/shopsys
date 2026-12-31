// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { withVerifiedMigrationReservation } from '../desktop/sqlite/storage.ts'
function setup(){
 const dir=mkdtempSync(join(tmpdir(),'migration-reservation-')),path=join(dir,'source.db')
 const a=new Database(path),b=new Database(path);a.pragma('journal_mode=WAL');b.pragma('busy_timeout=0')
 a.exec("CREATE TABLE sample(id INTEGER PRIMARY KEY, value TEXT);INSERT INTO sample VALUES(1,'old')")
 return {dir,path,a,b,close(){b.close();a.close();rmSync(dir,{recursive:true,force:true})}}
}
describe('حجز SQLite مع نسخة متحققة',()=>{
 it('يمنع اتصالاً ثانياً من الكتابة أثناء المعاملة، وتبقى النسخة قبل التعديل',async()=>{
  const x=setup();try{
   const {backupPath,result}=await withVerifiedMigrationReservation(x.a,join(x.dir,'backups'),81,()=>{
    expect(()=>x.b.prepare("UPDATE sample SET value='other'").run()).toThrow(/locked/i)
    x.a.prepare("UPDATE sample SET value='new'").run();return 'ok'
   })
   expect(result).toBe('ok');expect(x.b.prepare('SELECT value FROM sample').get()).toEqual({value:'new'})
   const copy=new Database(backupPath,{readonly:true});try{expect(copy.prepare('SELECT value FROM sample').get()).toEqual({value:'old'})}finally{copy.close()}
   expect(()=>x.b.prepare("UPDATE sample SET value='later'").run()).not.toThrow()
  }finally{x.close()}
 })
 it('يرجع جميع التغييرات عند إخفاق التحقق مع الاحتفاظ بالنسخة',async()=>{
  const x=setup();try{
   await expect(withVerifiedMigrationReservation(x.a,join(x.dir,'backups'),82,()=>{x.a.exec("UPDATE sample SET value='broken'; CREATE TABLE draft(id INTEGER)");throw new Error('اختبار تحقق الأرصدة')})).rejects.toThrow('اختبار تحقق الأرصدة')
   expect(x.b.prepare('SELECT value FROM sample').get()).toEqual({value:'old'})
   expect(x.a.prepare("SELECT name FROM sqlite_master WHERE name='draft'").get()).toBeUndefined()
  }finally{x.close()}
 })
 it('يرفض callback غير متزامن ويرجع ما كُتب قبل الوعد',async()=>{
  const x=setup();try{
   await expect(withVerifiedMigrationReservation(x.a,join(x.dir,'backups'),83,()=>{x.a.exec("UPDATE sample SET value='broken'");return Promise.resolve('invalid')})).rejects.toThrow(/متزامنة/)
   expect(x.b.prepare('SELECT value FROM sample').get()).toEqual({value:'old'})
  }finally{x.close()}
 })
})
