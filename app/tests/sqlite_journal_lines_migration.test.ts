// @vitest-environment node
import { describe, expect, it } from 'vitest'
import Database from 'better-sqlite3'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { MIGRATIONS } from '../desktop/sqlite/schema.ts'
import { ShopsysDatabase, applyMigrationsTo } from '../desktop/sqlite/storage.ts'
import { assertJournalLineProjectionCurrent } from '../desktop/sqlite/journalLinesProjection.ts'

const lines = [{ accountCode: '1104', debit: 500, credit: 0, note: 'بيان', costCenterId: 3, partyKind: 'customer' as const, partyId: 8, relatedBranchId: 2, extra: { old: true } }, { accountCode: '4101', debit: 0, credit: 500 }]
const entry = { id: 1, entryNumber: 1, date: '2026-01-01', description: 'قيد', sourceType: 'manual', sourceId: null, lines, createdBy: 'م', createdAt: '2026-01-01', reversedByEntryId: null, reversesEntryId: null }
async function oldDatabase() {
 const dir = mkdtempSync(join(tmpdir(), 'journal-v3-')), path = join(dir, 'old.db'), backups = join(dir, 'backups'), db = new Database(path)
 await applyMigrationsTo(db, backups, MIGRATIONS.slice(0,2))
 const insert = db.prepare('INSERT INTO journal(id,entry_number,date,description,source_type,source_id,lines_json,created_by,created_at,reversed_by_entry_id,reverses_entry_id,origin_device,origin_branch,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
 const add = (id: number, source: string) => insert.run(id,id,'2026-01-01','قديم','manual',null,source,'م','2026-01-01',null,null,'dev','','2026-01-01')
 return { dir, path, backups, db, add }
}
describe('ترحيل أسطر اليومية الإنتاجي v3', () => {
 it('ينسخ أولاً ثم يرحّل كل الأسطر إلى أعمدة دون تغيير الدليل أو اللقطات', async () => {
  const f = await oldDatabase(); f.add(1,JSON.stringify(lines)); f.db.prepare('INSERT INTO snapshots VALUES (?,?,?,?,?,?,?)').run('shopsys-data',1,'{"state":{"journal":[]}}',null,'dev','','2026'); f.db.close()
  const db = await ShopsysDatabase.open(f.path, { backupsDir: f.backups })
  try {
   expect(db.schemaVersion()).toBe(3)
   expect(db.raw.prepare('SELECT status,line_count FROM journal_line_projection_state').get()).toEqual({status:'complete',line_count:2})
   const rows = db.raw.prepare('SELECT * FROM journal_lines ORDER BY line_index').all() as Record<string,unknown>[]
   expect(rows[0]).toMatchObject({journal_id:1,line_index:0,account_code:'1104',debit_minor:500,credit_minor:0,note:'بيان',cost_center_id:3,party_kind:'customer',party_id:8,related_branch_id:2})
   expect(JSON.parse(rows[0].raw_json as string)).toEqual(lines[0]); expect(rows[1]).toMatchObject({account_code:'4101',debit_minor:0,credit_minor:500})
   expect(db.raw.prepare('SELECT lines_json FROM journal').get()).toEqual({lines_json:JSON.stringify(lines)})
   expect(db.getSnapshot('shopsys-data').payloadJson).toBe('{"state":{"journal":[]}}')
   const backup = readdirSync(f.backups).find(n=>n.startsWith('pre-migration-3-'))!; expect(backup).toBeTruthy()
   const old = new Database(join(f.backups,backup),{readonly:true}); try {expect(old.prepare('SELECT lines_json FROM journal').get()).toEqual({lines_json:JSON.stringify(lines)});expect(old.prepare('SELECT id FROM migrations ORDER BY id').all()).toEqual([{id:1},{id:2}]);expect(old.prepare("SELECT name FROM sqlite_master WHERE name='journal_lines'").get()).toBeUndefined()} finally {old.close()}
   expect(db.raw.pragma('integrity_check',{simple:true})).toBe('ok'); expect(db.raw.pragma('foreign_key_check')).toEqual([])
  } finally {db.close();rmSync(f.dir,{recursive:true,force:true})}
 })
 it('يسجل الدليل القديم التالف أو غير المدعوم دون تغيير أو تخمين محتواه', async () => {
  const f=await oldDatabase(); f.add(1,'{invalid'); f.add(2,'{"not":"array"}'); f.add(3,JSON.stringify([{accountCode:'1101',debit:'legacy',credit:0},null])); f.db.close()
  const db=await ShopsysDatabase.open(f.path,{backupsDir:f.backups})
  try {
   expect(db.raw.prepare('SELECT journal_id,status,line_count FROM journal_line_projection_state ORDER BY journal_id').all()).toEqual([{journal_id:1,status:'invalid_json',line_count:0},{journal_id:2,status:'invalid_array',line_count:0},{journal_id:3,status:'invalid_line',line_count:2}])
   const raw=db.raw.prepare('SELECT lines_json FROM journal ORDER BY id').all() as {lines_json:string}[]
   expect(raw.map(x=>x.lines_json)).toEqual(['{invalid','{"not":"array"}',JSON.stringify([{accountCode:'1101',debit:'legacy',credit:0},null])])
   expect(db.raw.prepare('SELECT debit_minor,raw_json FROM journal_lines WHERE journal_id=3 ORDER BY line_index').all()).toEqual([{debit_minor:null,raw_json:'{"accountCode":"1101","debit":"legacy","credit":0}'},{debit_minor:null,raw_json:'null'}])
  } finally {db.close();rmSync(f.dir,{recursive:true,force:true})}
 })
 it('يحفظ قيداً جديداً وأسطره واللقطة في معاملة واحدة ويمر بإعادة الفتح', async () => {
  const dir=mkdtempSync(join(tmpdir(),'journal-v3-new-')), path=join(dir,'db');let db=await ShopsysDatabase.open(path)
  try {
   db.saveSnapshot({storeName:'shopsys-data',expectedRevision:0,payloadJson:JSON.stringify({state:{journal:[entry]}}),journalEntries:[entry]})
   db.close();db=await ShopsysDatabase.open(path)
   expect(db.raw.prepare('SELECT COUNT(*) n FROM journal_lines').get()).toEqual({n:2})
   expect(()=>assertJournalLineProjectionCurrent(db.raw,1,JSON.stringify(lines))).not.toThrow()
  } finally {db.close();rmSync(dir,{recursive:true,force:true})}
 })
 it('فشل إدراج الأسطر يلغي اللقطة والقيد والتدقيق معاً', async () => {
  const dir=mkdtempSync(join(tmpdir(),'journal-v3-rollback-')),db=await ShopsysDatabase.open(join(dir,'db'))
  try {
   db.raw.exec("CREATE TRIGGER fail_line BEFORE INSERT ON journal_lines BEGIN SELECT RAISE(ABORT, 'line failure'); END")
   expect(()=>db.saveSnapshot({storeName:'shopsys-data',expectedRevision:0,payloadJson:JSON.stringify({state:{journal:[entry]}}),journalEntries:[entry],auditEvents:[{id:1,at:'2026',user:'م',kind:'test',title:'x'}]})).toThrow('line failure')
   for(const table of ['snapshots','journal','journal_lines','journal_line_projection_state','audit_log']) expect(db.raw.prepare(`SELECT COUNT(*) n FROM ${table}`).get()).toEqual({n:0})
  } finally {db.close();rmSync(dir,{recursive:true,force:true})}
 })
 it('يرفض التعديل على القيد عندما تتلف أعمدة الإسقاط أو يتغير دليله', async () => {
  const dir=mkdtempSync(join(tmpdir(),'journal-v3-tamper-')),db=await ShopsysDatabase.open(join(dir,'db'))
  try {
   const payload=JSON.stringify({state:{journal:[entry]}});db.saveSnapshot({storeName:'shopsys-data',expectedRevision:0,payloadJson:payload,journalEntries:[entry]})
   db.raw.prepare('UPDATE journal_lines SET debit_minor=1 WHERE journal_id=1 AND line_index=0').run()
   expect(()=>db.saveSnapshot({storeName:'shopsys-data',expectedRevision:1,payloadJson:payload,journalEntries:[{...entry,reversedByEntryId:2}]})).toThrow(/إسقاط أسطر القيد/)
   expect(db.getSnapshot('shopsys-data').revision).toBe(1);expect(db.raw.prepare('SELECT reversed_by_entry_id FROM journal').get()).toEqual({reversed_by_entry_id:null})
  } finally {db.close();rmSync(dir,{recursive:true,force:true})}
 })
 it('فشل الترحيل بعد النسخ يتراجع عن الجداول والنسخة الأصلية باقية', async () => {
  const f=await oldDatabase(); f.add(1,JSON.stringify(lines))
  const failed=[...MIGRATIONS.slice(0,2),{...MIGRATIONS[2],apply:(db:Database.Database)=>{MIGRATIONS[2].apply!(db);throw new Error('injected')}}]
  try {
   await expect(applyMigrationsTo(f.db,f.backups,failed)).rejects.toThrow('injected')
   expect(f.db.prepare('SELECT id FROM migrations ORDER BY id').all()).toEqual([{id:1},{id:2}]);expect(f.db.prepare("SELECT name FROM sqlite_master WHERE name='journal_lines'").get()).toBeUndefined()
   expect(f.db.prepare('SELECT lines_json FROM journal').get()).toEqual({lines_json:JSON.stringify(lines)})
   expect(readdirSync(f.backups).some(n=>n.startsWith('pre-migration-3-'))).toBe(true)
  } finally {f.db.close();rmSync(f.dir,{recursive:true,force:true})}
 })
})

it('يرحّل صفحات متعددة بما فيها معرفات سالبة وصفرية دون إغفال قيد', async () => {
 const f=await oldDatabase(); for(let id=-2;id<201;id++) f.add(id,JSON.stringify(lines));f.db.close()
 const db=await ShopsysDatabase.open(f.path,{backupsDir:f.backups})
 try {expect(db.raw.prepare('SELECT COUNT(*) n FROM journal_line_projection_state').get()).toEqual({n:203});expect(db.raw.prepare('SELECT COUNT(*) n FROM journal_lines').get()).toEqual({n:406});expect(db.raw.pragma('integrity_check',{simple:true})).toBe('ok')} finally {db.close();rmSync(f.dir,{recursive:true,force:true})}
})
