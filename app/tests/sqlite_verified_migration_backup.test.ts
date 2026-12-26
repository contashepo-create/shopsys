import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it, vi } from 'vitest'
import { MIGRATIONS } from '../desktop/sqlite/schema.ts'
import { applyMigrationsTo, verifiedMigrationBackup } from '../desktop/sqlite/storage.ts'

async function oldDatabase() {
 const dir=mkdtempSync(join(tmpdir(),'verified-migration-')), path=join(dir,'db.sqlite'), db=new Database(path), backups=join(dir,'backups')
 await applyMigrationsTo(db,backups,[MIGRATIONS[0]])
 db.prepare('INSERT INTO snapshots(store_name,revision,payload_json,origin_device,origin_branch,updated_at) VALUES(?,?,?,?,?,?)').run('shopsys-data',5,'{"state":{"branches":[{"id":1}]}}','device','','2026')
 return {dir,db,backups}
}
describe('نسخة ما قبل الترحيل المتحقق منها', () => {
 it('تحفظ اللقطة وتاريخ الترحيلات قبل أي كتابة جديدة', async () => {
  const {dir,db,backups}=await oldDatabase()
  try {
   await applyMigrationsTo(db,backups)
   const files=readdirSync(backups); expect(files).toHaveLength(2); const first=files.find(name=>/^pre-migration-2-.*\.db$/.test(name)); const second=files.find(name=>/^pre-migration-3-.*\.db$/.test(name)); expect(first).toBeDefined(); expect(second).toBeDefined()
   const copy=new Database(join(backups,first!),{readonly:true})
   try {expect(copy.pragma('integrity_check',{simple:true})).toBe('ok');expect(copy.prepare('SELECT revision,payload_json FROM snapshots').get()).toEqual({revision:5,payload_json:'{"state":{"branches":[{"id":1}]}}'});expect(copy.prepare('SELECT id FROM migrations').all()).toEqual([{id:1}])} finally {copy.close()}
   expect(db.prepare('SELECT id FROM migrations ORDER BY id').all()).toEqual([{id:1},{id:2},{id:3}])
  } finally {db.close();rmSync(dir,{recursive:true,force:true})}
 })
 it('فشل إنشاء النسخة يمنع الترحيل ويحافظ على اللقطة', async () => {
  const {dir,db}=await oldDatabase();const blocked=join(dir,'file');writeFileSync(blocked,'keep')
  try {await expect(applyMigrationsTo(db,blocked)).rejects.toThrow();expect(db.prepare('SELECT id FROM migrations').all()).toEqual([{id:1}]);expect(db.prepare('SELECT revision FROM snapshots').get()).toEqual({revision:5})} finally {db.close();rmSync(dir,{recursive:true,force:true})}
 })
 it('يرفض نسخة تالفة قبل الترحيل وينظف المؤقت فقط', async () => {
  const {dir,db,backups}=await oldDatabase()
  const spy=vi.spyOn(db,'backup').mockImplementation(async (destination) => { writeFileSync(String(destination),'corrupt'); return {totalPages:1,remainingPages:0} })
  try {
   await expect(applyMigrationsTo(db,backups)).rejects.toThrow()
   expect(db.prepare('SELECT id FROM migrations').all()).toEqual([{id:1}])
   expect(db.prepare('SELECT revision FROM snapshots').get()).toEqual({revision:5})
   expect(readdirSync(backups)).toEqual([])
  } finally {spy.mockRestore();db.close();rmSync(dir,{recursive:true,force:true})}
 })
 it('يرفض نسخة سليمة فيزيائياً إذا اختلفت أدلة اللقطة', async () => {
  const {dir,db,backups}=await oldDatabase()
  const history=db.prepare('SELECT id,name,at FROM migrations').all() as {id:number;name:string;at:string}[]
  const spy=vi.spyOn(db,'backup').mockImplementation(async (destination) => {
   const fake=new Database(String(destination))
   try {fake.exec('CREATE TABLE migrations(id INTEGER,name TEXT,at TEXT); CREATE TABLE snapshots(store_name TEXT,revision INTEGER,payload_json TEXT)');const put=fake.prepare('INSERT INTO migrations VALUES(?,?,?)');for(const row of history)put.run(row.id,row.name,row.at);fake.prepare('INSERT INTO snapshots VALUES(?,?,?)').run('shopsys-data',4,'{}')} finally {fake.close()}
   return {totalPages:1,remainingPages:0}
  })
  try {
   await expect(applyMigrationsTo(db,backups)).rejects.toThrow(/لا تطابق/)
   expect(db.prepare('SELECT id FROM migrations').all()).toEqual([{id:1}]);expect(readdirSync(backups).filter(name=>name.endsWith('.review'))).toHaveLength(1)
  } finally {spy.mockRestore();db.close();rmSync(dir,{recursive:true,force:true})}
 })
 it('فشل الترحيل بعد النسخة يبقي نسخة أصلية ولا يضيف سجل ترحيل', async () => {
  const {dir,db,backups}=await oldDatabase()
  const failing=[MIGRATIONS[0],{id:2,name:'intentional failure',sql:'ALTER TABLE no_such_table ADD COLUMN x INTEGER'}]
  try {await expect(applyMigrationsTo(db,backups,failing)).rejects.toThrow();expect(db.prepare('SELECT id FROM migrations').all()).toEqual([{id:1}]);expect(readdirSync(backups).filter(x=>x.endsWith('.db'))).toHaveLength(1);expect(db.prepare('SELECT revision FROM snapshots').get()).toEqual({revision:5})} finally {db.close();rmSync(dir,{recursive:true,force:true})}
 })
})

it('يرفض نسخة سليمة تطابق اللقطة لكن تفقد بيانات جدول آخر أو تغير BLOB', async () => {
 for (const mutation of ["DELETE FROM extra_data WHERE id=2", "UPDATE extra_data SET bytes=X'00FF' WHERE id=1"]) {
  const {dir,db,backups}=await oldDatabase()
  db.exec("CREATE TABLE extra_data(id INTEGER PRIMARY KEY, bytes BLOB, note TEXT); INSERT INTO extra_data VALUES(1,X'0001','a'),(2,X'0002','b')")
  const realBackup=db.backup.bind(db)
  const spy=vi.spyOn(db,'backup').mockImplementation(async destination=>{
   const result=await realBackup(destination)
   const copy=new Database(String(destination));try {copy.exec(mutation)}finally{copy.close()}
   return result
  })
  try {
   await expect(applyMigrationsTo(db,backups)).rejects.toThrow(/لا تطابق/)
   expect(db.prepare('SELECT count(*) n FROM extra_data').get()).toEqual({n:2})
   expect(db.prepare('SELECT hex(bytes) v FROM extra_data WHERE id=1').get()).toEqual({v:'0001'})
   expect(db.prepare('SELECT id FROM migrations').all()).toEqual([{id:1}])
   expect(readdirSync(backups).filter(name=>name.endsWith('.review'))).toHaveLength(1)
   expect(readdirSync(backups).filter(name=>name.endsWith('.db'))).toHaveLength(0)
  } finally {spy.mockRestore();db.close();rmSync(dir,{recursive:true,force:true})}
 }
})

it('يقبل جدولاً ذا قيم وأنواع وترتيب غير بسيط عند تطابق النسخة', async () => {
 const {dir,db,backups}=await oldDatabase()
 db.exec(`CREATE TABLE "strange""name" (v, x TEXT COLLATE NOCASE, b BLOB);
  INSERT INTO "strange""name" VALUES (1,'a',X'00'),(1.0,'A',X'01'),(NULL,'é',X'FF'),('1','a',NULL)`)
 try {await applyMigrationsTo(db,backups);expect(db.prepare('SELECT count(*) n FROM "strange""name"').get()).toEqual({n:4})}
 finally {db.close();rmSync(dir,{recursive:true,force:true})}
})

it('يرفض اختلاف بايتات TEXT غير صالحة في UTF-8 حتى لو فكّها JavaScript للمحرف البديل نفسه', async () => {
 const {dir,db,backups}=await oldDatabase()
 db.exec("CREATE TABLE legacy_text(id INTEGER PRIMARY KEY, value TEXT); INSERT INTO legacy_text VALUES (1,CAST(X'80' AS TEXT))")
 const realBackup=db.backup.bind(db)
 const spy=vi.spyOn(db,'backup').mockImplementation(async destination=>{
  const result=await realBackup(destination)
  const copy=new Database(String(destination));try {copy.exec("UPDATE legacy_text SET value=CAST(X'81' AS TEXT)")} finally {copy.close()}
  return result
 })
 try {
  await expect(applyMigrationsTo(db,backups)).rejects.toThrow(/لا تطابق/)
  expect(db.prepare('SELECT hex(CAST(value AS BLOB)) v FROM legacy_text').get()).toEqual({v:'80'})
  expect(db.prepare('SELECT id FROM migrations').all()).toEqual([{id:1}])
  expect(readdirSync(backups).filter(name=>name.endsWith('.review'))).toHaveLength(1)
 } finally {spy.mockRestore();db.close();rmSync(dir,{recursive:true,force:true})}
})

it('يفحص الأعمدة المولدة دون الخلط مع أعمدة SQLite الافتراضية المخفية', async () => {
 const {dir,db,backups}=await oldDatabase()
 db.exec('CREATE TABLE derived_data(id INTEGER PRIMARY KEY, n INTEGER, doubled INTEGER GENERATED ALWAYS AS (n*2) STORED); INSERT INTO derived_data(id,n) VALUES(1,7)')
 try {await applyMigrationsTo(db,backups);expect(db.prepare('SELECT doubled FROM derived_data').get()).toEqual({doubled:14})}
 finally {db.close();rmSync(dir,{recursive:true,force:true})}
})

it('يفحص جدول FTS5 وجداوله التابعة في النسخة المستقلة', async () => {
 const {dir,db,backups}=await oldDatabase()
 db.exec("CREATE VIRTUAL TABLE docs USING fts5(content); INSERT INTO docs(content) VALUES('example')")
 try {await applyMigrationsTo(db,backups);expect(db.prepare('SELECT content FROM docs').get()).toEqual({content:'example'})}
 finally {db.close();rmSync(dir,{recursive:true,force:true})}
})

it('ينشئ نسخة متحققة قابلة للاستدعاء دون تغيير الأصل أو تسجيل ترحيل', async () => {
 const {dir,db,backups}=await oldDatabase()
 try {
  const path=await verifiedMigrationBackup(db,backups,99)
  expect(readdirSync(backups)).toEqual([path.split(/[\\/]/).pop()])
  const copy=new Database(path,{readonly:true,fileMustExist:true})
  try {expect(copy.pragma('integrity_check',{simple:true})).toBe('ok');expect(copy.prepare('SELECT revision,payload_json FROM snapshots').all()).toEqual(db.prepare('SELECT revision,payload_json FROM snapshots').all())}finally{copy.close()}
  expect(db.prepare('SELECT id FROM migrations').all()).toEqual([{id:1}])
  await expect(verifiedMigrationBackup(db,backups,-1)).rejects.toThrow(/معرّف/)
  expect(readdirSync(backups)).toHaveLength(1)
 }finally{db.close();rmSync(dir,{recursive:true,force:true})}
})
