// @vitest-environment node
import { existsSync, mkdtempSync, readdirSync, rmSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { ShopsysDatabase } from '../desktop/sqlite/storage.ts'
import { copyDatabaseSafely, copyOpenDatabaseSafely } from '../desktop/databaseSafety.ts'
import { backupsToPrune, inspectBackupForRetention } from '../desktop/backupRetentionSafety.ts'

const entry = { id: 1, entryNumber: 1, date: '2026-01-01', description: 'قيد', sourceType: 'manual', sourceId: null, lines: [{ accountCode: '1101', debit: 10, credit: 0 }, { accountCode: '4101', debit: 0, credit: 10 }], createdBy: 'م', createdAt: '2026-01-01', reversedByEntryId: null, reversesEntryId: null }
const payload = JSON.stringify({ state: { journal: [entry] } })
async function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'backup-retention-')), source = join(dir, 'live.db'), db = await ShopsysDatabase.open(source)
  db.saveSnapshot({ storeName: 'shopsys-data', expectedRevision: 0, payloadJson: payload, journalEntries: [entry] })
  return { dir, source, db }
}

describe('حماية الاحتفاظ بنسخ SQLite السابقة', () => {
  it('يتحقق من نسخة صحيحة مستقلة تضم WAL ويترك القاعدة الأصلية مفتوحة', async () => {
    const { dir, db } = await fixture(), target = join(dir, 'backup.db')
    try {
      db.raw.pragma('wal_autocheckpoint=0')
      await copyOpenDatabaseSafely(db.raw, target)
      expect(inspectBackupForRetention(target)).toMatchObject({ ok: true })
      expect(db.getSnapshot('shopsys-data').payloadJson).toBe(payload)
      const copy = new Database(target, { readonly: true })
      try { expect(copy.pragma('journal_mode',{simple:true})).toBe('delete'); expect(copy.prepare('SELECT COUNT(*) n FROM journal_lines').get()).toEqual({n:2}) } finally { copy.close() }
    } finally { db.close(); rmSync(dir,{recursive:true,force:true}) }
  })
  it.each(['column', 'missing', 'orphan', 'source', 'incomplete'] as const)('يحفظ نسخة خام ولا يعتبر دليل %s المتضرر صلاحية لحذف النسخ الأقدم', async mode => {
    const { dir, db } = await fixture(), target = join(dir, 'raw.db')
    try {
      if (mode === 'column') db.raw.prepare('UPDATE journal_lines SET debit_minor=42 WHERE journal_id=1 AND line_index=0').run()
      if (mode === 'missing') db.raw.prepare('DELETE FROM journal_lines WHERE journal_id=1 AND line_index=0').run()
      if (mode === 'orphan') { db.raw.pragma('foreign_keys=OFF'); db.raw.prepare("INSERT INTO journal_lines(journal_id,line_index,raw_json) VALUES(999,0,'null')").run(); db.raw.pragma('foreign_keys=ON') }
      if (mode === 'source') db.raw.prepare("UPDATE journal SET lines_json='not-json' WHERE id=1").run()
      if (mode === 'incomplete') { db.raw.exec('DELETE FROM journal_lines; DELETE FROM journal_line_projection_state'); db.raw.prepare("INSERT INTO journal_line_projection_state(journal_id,source_digest,status,line_count) VALUES(1,?,'invalid_json',0)").run('wrong') }
      await copyOpenDatabaseSafely(db.raw,target)
      expect(existsSync(target)).toBe(true)
      expect(inspectBackupForRetention(target)).toMatchObject({ok:false})
      expect(db.getSnapshot('shopsys-data').payloadJson).toBe(payload)
      expect(readdirSync(dir).filter(name=>name.endsWith('.tmp'))).toEqual([])
    } finally { db.close(); rmSync(dir,{recursive:true,force:true}) }
  })
  it('يسجل الحالة التاريخية غير القابلة للتحليل دون حذفها أو ادعاء سلامتها', async () => {
    const { dir, db } = await fixture(), target = join(dir,'raw.db')
    try {
      db.raw.exec("DELETE FROM journal_lines; DELETE FROM journal_line_projection_state; UPDATE journal SET lines_json='not-json'")
      const { projectJournalEntryLines } = await import('../desktop/sqlite/journalLinesProjection.ts')
      projectJournalEntryLines(db.raw, 1, 'not-json')
      await copyOpenDatabaseSafely(db.raw,target)
      expect(inspectBackupForRetention(target)).toMatchObject({ok:false})
      const copy=new Database(target,{readonly:true});try{expect(copy.prepare('SELECT lines_json FROM journal').get()).toEqual({lines_json:'not-json'})}finally{copy.close()}
    } finally { db.close(); rmSync(dir,{recursive:true,force:true}) }
  })
  it('يحافظ على التوافق مع v2 التي لا تملك إسقاط أسطر', async () => {
    const { dir, db } = await fixture(), target = join(dir,'v2.db')
    try {
      await copyOpenDatabaseSafely(db.raw,target)
      const copy=new Database(target);try{copy.exec("DROP TABLE journal_lines; DROP TABLE journal_line_projection_state; DELETE FROM migrations WHERE id=3; UPDATE meta SET value='2' WHERE key='schema_version'")}finally{copy.close()}
      expect(inspectBackupForRetention(target)).toMatchObject({ok:true})
    } finally { db.close(); rmSync(dir,{recursive:true,force:true}) }
  })
  it('يحفظ نسخة من قاعدة أحدث أو ذات سجل غير متسق دون اعتمادها للتقليم', async () => {
    const { dir, db } = await fixture(), target = join(dir,'future.db'), second = join(dir,'second.db')
    try {
      await copyOpenDatabaseSafely(db.raw,target)
      const copy=new Database(target);try{copy.prepare("INSERT INTO migrations(id,name,at) VALUES(4,'future','2026')").run();copy.prepare("UPDATE meta SET value='4' WHERE key='schema_version'").run()}finally{copy.close()}
      await copyDatabaseSafely(target,second)
      expect(inspectBackupForRetention(second)).toMatchObject({ok:false});expect(existsSync(second)).toBe(true)
    } finally { db.close(); rmSync(dir,{recursive:true,force:true}) }
  })
  it('يحمي النسخة المنشورة ولو رجعت الساعة أو كان ترتيب الأسماء مضللاً', () => {
    const files=[{path:'new',mtimeMs:0},{path:'old1',mtimeMs:100},{path:'old2',mtimeMs:90},{path:'old3',mtimeMs:80}]
    expect(backupsToPrune(files,3,'new').map(x=>x.path)).toEqual(['old3'])
    expect(backupsToPrune(files,1,'new').map(x=>x.path)).toEqual(['old1','old2','old3'])
    expect(()=>backupsToPrune(files,0,'new')).toThrow()
    expect(()=>backupsToPrune(files,3,'absent')).toThrow()
    expect(()=>backupsToPrune([...files,files[0]],3,'new')).toThrow()
  })
  it('لا يحذف قديماً عند فشل الفحص، ويحتفظ بالنسخة الخام عند تلف الإسقاط', async () => {
    const { dir, db }=await fixture(), previous=join(dir,'previous.db'), next=join(dir,'next.db')
    try {
      await copyOpenDatabaseSafely(db.raw,previous)
      db.raw.prepare('DELETE FROM journal_lines WHERE journal_id=1 AND line_index=0').run()
      await copyOpenDatabaseSafely(db.raw,next)
      if(inspectBackupForRetention(next).ok) for(const f of backupsToPrune([{path:previous,mtimeMs:1},{path:next,mtimeMs:2}],1,next)) unlinkSync(f.path)
      expect(existsSync(previous)).toBe(true);expect(existsSync(next)).toBe(true)
    } finally { db.close(); rmSync(dir,{recursive:true,force:true}) }
  })
})

it('ينشر الملف النهائي فقط بعد الفحص، أو يحتفظ بالخام خارج قائمة الاسترداد التلقائي', async () => {
  const { createRetentionCheckedBackup } = await import('../desktop/backupRetentionSafety.ts')
  const { dir, db } = await fixture(), good=join(dir,'good.db'), bad=join(dir,'bad.db')
  try {
    const ready=await createRetentionCheckedBackup(good, path=>copyOpenDatabaseSafely(db.raw,path))
    expect(ready).toMatchObject({ok:true,path:good});expect(existsSync(good)).toBe(true)
    db.raw.prepare('DELETE FROM journal_lines WHERE journal_id=1 AND line_index=0').run()
    const raw=await createRetentionCheckedBackup(bad,path=>copyOpenDatabaseSafely(db.raw,path))
    expect(raw.ok).toBe(false); expect(raw.path).toMatch(/\.review$/); expect(existsSync(raw.path)).toBe(true);expect(existsSync(bad)).toBe(false)
    expect(readdirSync(dir).filter(name=>name.endsWith('.db'))).not.toContain('bad.db')
    const check=new Database(raw.path,{readonly:true});try{expect(check.prepare('SELECT payload_json FROM snapshots').get()).toEqual({payload_json:payload})}finally{check.close()}
  } finally {db.close();rmSync(dir,{recursive:true,force:true})}
})
it.each(['', '-wal', '-shm', '-journal'])('عند تعارض النشر %s لا يستبدل الوجهة ويحفظ النسخة للمراجعة', async suffix => {
  const { createRetentionCheckedBackup } = await import('../desktop/backupRetentionSafety.ts')
  const { dir, db }=await fixture(), dest=join(dir,'existing.db')
  const { writeFileSync, readFileSync }=await import('node:fs')
  try {
    writeFileSync(dest+suffix,'keep')
    await expect(createRetentionCheckedBackup(dest,path=>copyOpenDatabaseSafely(db.raw,path))).rejects.toThrow(/الوجهة أو ملفاتها موجودة/)
    expect(readFileSync(dest+suffix,'utf8')).toBe('keep')
    expect(readdirSync(dir).some(name=>name.startsWith('existing.db.') && name.endsWith('.review'))).toBe(true)
  } finally {db.close();rmSync(dir,{recursive:true,force:true})}
})

it('لا تسمح الدفعة بحذف نسخ أي وجهة عند فشل الوجهة الأخرى أو تدهور إحداهما', async () => {
  const { mayPruneBackupBatch } = await import('../desktop/backupRetentionSafety.ts')
  expect(mayPruneBackupBatch(2,2,false)).toBe(true)
  expect(mayPruneBackupBatch(1,2,false)).toBe(false)
  expect(mayPruneBackupBatch(2,2,true)).toBe(false)
  expect(mayPruneBackupBatch(0,0,false)).toBe(false)
  expect(mayPruneBackupBatch(3,2,false)).toBe(false)
})

it('مهلة الإغلاق تمنع نشر نسخة تأخر اكتمالها وتبقي الخام والنسخة السابقة', async () => {
  const { createRetentionCheckedBackup } = await import('../desktop/backupRetentionSafety.ts')
  const { gracefulShutdown } = await import('../desktop/shutdown.ts')
  const { dir, db } = await fixture(), previous=join(dir,'previous.db'), dest=join(dir,'late.db')
  let finishCopy: (()=>void) | undefined, backupTask: Promise<unknown> | undefined
  try {
    await copyOpenDatabaseSafely(db.raw,previous)
    let closed=false, exited=false
    await gracefulShutdown({
      backup: signal => {
        backupTask=createRetentionCheckedBackup(dest,async review=>{
          await copyOpenDatabaseSafely(db.raw,review)
          await new Promise<void>(resolve=>{finishCopy=resolve})
        },signal)
        return backupTask.then(()=>undefined)
      },
      closeDb:()=>{db.close();closed=true},exit:()=>{exited=true},log:()=>{},timeoutMs:30,
    })
    expect(closed).toBe(true);expect(exited).toBe(true);expect(finishCopy).toBeDefined()
    finishCopy!()
    await expect(backupTask).rejects.toThrow()
    expect(existsSync(dest)).toBe(false);expect(existsSync(previous)).toBe(true)
    expect(readdirSync(dir).some(name=>name.startsWith('late.db.') && name.endsWith('.review'))).toBe(true)
  } finally {if(db.raw.open) db.close();rmSync(dir,{recursive:true,force:true})}
})

it('إلغاء كل النسخ الدوارة الجارية يمنع نشرها بعد الإغلاق ويحفظ الملفات القديمة', async () => {
 const { createRetentionCheckedBackup } = await import('../desktop/backupRetentionSafety.ts')
 const { BackupCancellationGroup } = await import('../desktop/backupCancellationGroup.ts')
 const { copyFileSync } = await import('node:fs')
 const {dir,db}=await fixture(),seed=join(dir,'previous.db'),group=new BackupCancellationGroup(),resolvers:(()=>void)[]=[]
 try {
  await copyOpenDatabaseSafely(db.raw,seed)
  const paths=[join(dir,'first.db'),join(dir,'second.db')]
  const work=paths.map(path=>group.run(undefined,signal=>createRetentionCheckedBackup(path,async review=>{
   copyFileSync(seed,review);await new Promise<void>(resolve=>resolvers.push(resolve))
  },signal)))
  expect(resolvers).toHaveLength(2);group.cancelAll();db.close();resolvers.forEach(resolve=>resolve())
  const results=await Promise.allSettled(work);expect(results.map(result=>result.status)).toEqual(['rejected','rejected'])
  expect(paths.every(path=>!existsSync(path))).toBe(true);expect(existsSync(seed)).toBe(true)
  expect(readdirSync(dir).filter(name=>name.endsWith('.review'))).toHaveLength(2)
 } finally {if(db.raw.open) db.close();rmSync(dir,{recursive:true,force:true})}
})

it('مهلة النسخة قبل التحديث لا تنشر النسخة المتأخرة وتحفظ التاريخ والاتصال',async()=>{
 const {createRetentionCheckedBackup}=await import('../desktop/backupRetentionSafety.ts')
 const {withAbortDeadline}=await import('../desktop/updateLifecycle.ts')
 const {dir,db}=await fixture(),old=join(dir,'old.db'),next=join(dir,'update.db')
 let finish:(()=>void)|undefined,late:Promise<unknown>|undefined
 try {
  await copyOpenDatabaseSafely(db.raw,old)
  await expect(withAbortDeadline(signal=>{
   late=createRetentionCheckedBackup(next,async review=>{await copyOpenDatabaseSafely(db.raw,review);await new Promise<void>(resolve=>{finish=resolve})},signal)
   return late
  },30,'مهلة نسخة التحديث')).rejects.toThrow(/مهلة نسخة التحديث/)
  expect(finish).toBeDefined();finish!();await expect(late).rejects.toThrow()
  expect(existsSync(old)).toBe(true);expect(existsSync(next)).toBe(false);expect(db.getSnapshot('shopsys-data').payloadJson).toBe(payload)
  expect(readdirSync(dir).some(x=>x.startsWith('update.db.')&&x.endsWith('.review'))).toBe(true)
 } finally {db.close();rmSync(dir,{recursive:true,force:true})}
})

it('لا تعتبر مسارين لنفس المجلد وجهتي نسخ مختلفتين',async()=>{
 const {backupDestinationsDistinct}=await import('../desktop/backupRetentionSafety.ts')
 const {mkdirSync,symlinkSync}=await import('node:fs')
 const dir=mkdtempSync(join(tmpdir(),'backup-dirs-')),a=join(dir,'one'),b=join(dir,'two')
 try {
  mkdirSync(a);mkdirSync(b)
  expect(backupDestinationsDistinct([a,b])).toBe(true)
  expect(backupDestinationsDistinct([a,a])).toBe(false)
  expect(backupDestinationsDistinct([a,join(a,'..','one')])).toBe(false)
  expect(backupDestinationsDistinct([a,join(dir,'missing')])).toBe(false)
  expect(backupDestinationsDistinct([a])).toBe(false)
  if(process.platform!=='win32') {const alias=join(dir,'alias');symlinkSync(a,alias,'dir');expect(backupDestinationsDistinct([a,alias])).toBe(false)}
 } finally {rmSync(dir,{recursive:true,force:true})}
})
