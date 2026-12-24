import {mkdtempSync,rmSync,readdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import Database from 'better-sqlite3'
import {describe,expect,it,vi} from 'vitest'
import {MIGRATIONS} from '../desktop/sqlite/schema.ts'
import {applyMigrationsTo,ShopsysDatabase} from '../desktop/sqlite/storage.ts'

async function old(){const dir=mkdtempSync(join(tmpdir(),'migration-guards-')),path=join(dir,'source.db'),backups=join(dir,'backups'),db=new Database(path);await applyMigrationsTo(db,backups,[MIGRATIONS[0]]);db.prepare('INSERT INTO snapshots(store_name,revision,payload_json,origin_device,origin_branch,updated_at) VALUES(?,?,?,?,?,?)').run('shopsys-data',1,'{"state":{"branches":[{"id":1}]}}','dev','','2026');return{dir,path,backups,db}}
const history=(db:Database.Database)=>db.prepare('SELECT id FROM migrations ORDER BY id').all()
describe('حماية مخطط SQLite والترحيل',()=>{
 it('يرفض إصدار meta لا يطابق سجل الترحيل قبل تعديل القاعدة',async()=>{const {dir,path,db}=await old();db.prepare("UPDATE meta SET value='2' WHERE key='schema_version'").run();db.close();try{await expect(ShopsysDatabase.open(path)).rejects.toThrow(/لا يطابق سجل الترحيلات/);const check=new Database(path,{readonly:true});try{expect(history(check)).toEqual([{id:1}]);expect(check.prepare('SELECT revision FROM snapshots').get()).toEqual({revision:1})}finally{check.close()}}finally{rmSync(dir,{recursive:true,force:true})}})
 it('يرفض تاريخ ترحيلات به فجوة بدلاً من ملئها فوق قاعدة غير معروفة',async()=>{const dir=mkdtempSync(join(tmpdir(),'migration-gap-')),path=join(dir,'source.db');const db=await ShopsysDatabase.open(path);db.raw.prepare('DELETE FROM migrations WHERE id=1').run();db.close();try{await expect(ShopsysDatabase.open(path)).rejects.toThrow(/غير متسلسل/);const check=new Database(path,{readonly:true});try{expect(history(check)).toEqual([{id:2},{id:3}])}finally{check.close()}}finally{rmSync(dir,{recursive:true,force:true})}})
 it('يرفض اختفاء جدول الترحيلات دون إنشاء قاعدة بديلة',async()=>{const {dir,path,db}=await old();db.exec('DROP TABLE migrations');db.close();try{await expect(ShopsysDatabase.open(path)).rejects.toThrow(/سجل ترحيلات القاعدة مفقود/);const check=new Database(path,{readonly:true});try{expect(check.prepare('SELECT revision FROM snapshots').get()).toEqual({revision:1})}finally{check.close()}}finally{rmSync(dir,{recursive:true,force:true})}})
 for(const writer of ['other','same'] as const) it(`يوقف الترحيل إن تغيرت بيانات غير اللقطات من اتصال ${writer} أثناء أخذ النسخة`,async()=>{const {dir,path,db,backups}=await old();const backup=db.backup.bind(db);const spy=vi.spyOn(db,'backup').mockImplementation(async (destination)=>{const result=await backup(destination);const connection=writer==='other'?new Database(path):db;try{connection.prepare("INSERT INTO meta(key,value) VALUES('concurrent','value')").run()}finally{if(connection!==db)connection.close()}return result});try{await expect(applyMigrationsTo(db,backups)).rejects.toThrow(/تغيرت القاعدة أثناء النسخ/);expect(history(db)).toEqual([{id:1}]);expect(db.prepare("SELECT value FROM meta WHERE key='concurrent'").get()).toEqual({value:'value'});expect(readdirSync(backups).filter(x=>x.endsWith('.review'))).toHaveLength(1);expect(readdirSync(backups).filter(x=>x.endsWith('.db'))).toHaveLength(0)}finally{spy.mockRestore();db.close();rmSync(dir,{recursive:true,force:true})}})
 it('فشل فحص السلامة داخل المعاملة يتراجع عن SQL وسجل الترحيل',async()=>{const {dir,db,backups}=await old();const pragma=db.pragma.bind(db);const spy=vi.spyOn(db,'pragma').mockImplementation(((source:string,options?:Database.PragmaOptions)=>source==='integrity_check'?'injected failure':pragma(source,options)) as typeof db.pragma);try{await expect(applyMigrationsTo(db,backups)).rejects.toThrow(/فشل داخل الترحيل/);expect(history(db)).toEqual([{id:1}]);expect(db.prepare("SELECT name FROM sqlite_master WHERE name='snapshot_save_receipts'").get()).toBeUndefined();expect(readdirSync(backups).filter(x=>x.endsWith('.db'))).toHaveLength(1)}finally{spy.mockRestore();db.close();rmSync(dir,{recursive:true,force:true})}})
 it('يمنع إضافة مخالفة مفتاح أجنبي حتى إن كان فحص المفاتيح معطلاً',async()=>{const {dir,db,backups}=await old();db.exec('CREATE TABLE trial_parent(id INTEGER PRIMARY KEY); CREATE TABLE trial_child(id INTEGER PRIMARY KEY,parent_id INTEGER REFERENCES trial_parent(id))');db.pragma('foreign_keys = OFF');const migrations=[MIGRATIONS[0],{id:2,name:'invalid reference',sql:'INSERT INTO trial_child(id,parent_id) VALUES (1,999)'}];try{await expect(applyMigrationsTo(db,backups,migrations)).rejects.toThrow(/مخالفة علاقات/);expect(history(db)).toEqual([{id:1}]);expect(db.prepare('SELECT COUNT(*) n FROM trial_child').get()).toEqual({n:0})}finally{db.close();rmSync(dir,{recursive:true,force:true})}})
 it('يسمح ببقاء مخالفة تاريخية لم يضفها الترحيل دون تصحيحها تلقائياً',async()=>{const {dir,db,backups}=await old();db.pragma('foreign_keys = OFF');db.exec('CREATE TABLE trial_parent(id INTEGER PRIMARY KEY); CREATE TABLE trial_child(id INTEGER PRIMARY KEY,parent_id INTEGER REFERENCES trial_parent(id)); INSERT INTO trial_child(id,parent_id) VALUES (1,999)');db.pragma('foreign_keys = ON');try{expect(db.pragma('foreign_key_check')).toHaveLength(1);await applyMigrationsTo(db,backups);expect(history(db)).toEqual([{id:1},{id:2},{id:3}]);expect(db.pragma('foreign_key_check')).toHaveLength(1)}finally{db.close();rmSync(dir,{recursive:true,force:true})}})
})

describe('عدم اعتبار قاعدة غير معروفة قاعدة جديدة', () => {
 for (const [label, sql] of [
  ['جدول بيانات', "CREATE TABLE external_records(id INTEGER PRIMARY KEY, value TEXT); INSERT INTO external_records VALUES(1,'keep')"],
  ['عرض فقط', 'CREATE VIEW external_view AS SELECT 1 AS value'],
  ['معرّف تطبيق', 'PRAGMA application_id = 12345'],
  ['إصدار مستخدم', 'PRAGMA user_version = 12'],
 ] as const) it(`يرفض ${label} قبل تغيير الملف أو وضع اليومية`, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'unknown-database-')), path = join(dir, 'unknown.db')
  const db = new Database(path); db.exec(sql); db.close()
  const before = (await import('node:fs')).readFileSync(path)
  try {
   await expect(ShopsysDatabase.open(path)).rejects.toThrow(/غير معروفة|غير معروف/)
   expect((await import('node:fs')).readFileSync(path)).toEqual(before)
   const check = new Database(path, { readonly: true, fileMustExist: true })
   try { expect(check.pragma('journal_mode', { simple: true })).toBe('delete'); expect(check.prepare("SELECT 1 FROM sqlite_schema WHERE name='migrations'").get()).toBeUndefined() } finally { check.close() }
   expect(readdirSync(dir).filter(name => name.endsWith('-wal') || name.endsWith('-shm'))).toEqual([])
  } finally { rmSync(dir, { recursive: true, force: true }) }
 })
 it('يواصل إنشاء قاعدة فارغة حقيقية بصورة طبيعية', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fresh-database-')), path = join(dir, 'fresh.db')
  try { const db = await ShopsysDatabase.open(path); try { expect(db.schemaVersion()).toBe(3) } finally { db.close() } }
  finally { rmSync(dir, { recursive: true, force: true }) }
 })
})
