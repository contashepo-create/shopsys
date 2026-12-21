// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { existsSync, mkdtempSync, rmSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createCipheriv, randomBytes } from 'node:crypto'
import { ShopsysDatabase, type JournalEntryDto } from '../desktop/sqlite/storage.ts'
import { copyOpenDatabaseSafely } from '../desktop/databaseSafety.ts'
import { backupsToPrune, inspectPrunableHistories } from '../desktop/backupRetentionSafety.ts'

const key = randomBytes(32), wrap = (state: unknown) => JSON.stringify({ state })
const entry: JournalEntryDto = { id:1, entryNumber:1, date:'2026-01-01', description:'قيد', sourceType:'manual', sourceId:null, lines:[{accountCode:'1101',debit:10,credit:0},{accountCode:'4101',debit:0,credit:10}], createdBy:'م', createdAt:'2026-01-01', reversedByEntryId:null, reversesEntryId:null }
async function make(path:string, data:unknown, journalEntries:JournalEntryDto[] = []) {
 const db=await ShopsysDatabase.open(path)
 db.saveSnapshot({storeName:'shopsys-data',expectedRevision:0,payloadJson:typeof data === 'string' ? data : wrap(data),journalEntries})
 db.saveSnapshot({storeName:'shopsys-app',expectedRevision:0,payloadJson:wrap({fiscalYears:[]})})
 const backup=path+'.backup.db';await copyOpenDatabaseSafely(db.raw,backup);db.close();return backup
}
const base={customers:[{id:1,name:'عميل'}],projects:[{id:1}],journal:[entry],treasuries:[]}
function encrypt(payload:string,k:Buffer){const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',k,iv),buf=Buffer.concat([cipher.update(payload),cipher.final(),cipher.getAuthTag()]);return `enc:v1:${iv.toString('base64url')}:${buf.toString('base64url')}`}

describe('حماية أدلة النسخ القديمة قبل التقليم',()=>{
 it('يسمح بالتقليم عندما تحتفظ النسخة الجديدة بالأدلة المطلوبة',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'retention-history-'))
  try{const old=await make(join(dir,'old'),base,[entry]), next=await make(join(dir,'next'),{...base,customers:[...base.customers,{id:2}]},[entry]);expect(inspectPrunableHistories([{path:old}],next,key).ok).toBe(true)}finally{rmSync(dir,{recursive:true,force:true})}
 })
 it.each(['customers','projects','journal'] as const)('يحفظ النسخة القديمة عند إسقاط %s حتى لو كانت النسخة الجديدة سليمة فيزيائياً',async group=>{
  const dir=mkdtempSync(join(tmpdir(),'retention-loss-'))
  try{const old=await make(join(dir,'old'),base,[entry]),next=await make(join(dir,'next'),{...base,[group]:[]},group==='journal'?[]:[entry]);expect(inspectPrunableHistories([{path:old}],next,key)).toMatchObject({ok:false});expect(existsSync(old)).toBe(true);expect(existsSync(next)).toBe(true)}finally{rmSync(dir,{recursive:true,force:true})}
 })
 it('يفحص المرشحين جميعاً قبل حذف أي نسخة ويمنع تقليم دفعة إذا سقطت أدلة أحدها',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'retention-batch-'))
  try{
   const harmless=await make(join(dir,'old1'),{...base,customers:[]},[entry]),needed=await make(join(dir,'old2'),base,[entry]),next=await make(join(dir,'next'),{...base,customers:[]},[entry])
   const candidates=backupsToPrune([{path:harmless,mtimeMs:1},{path:needed,mtimeMs:2},{path:next,mtimeMs:3}],1,next)
   if(inspectPrunableHistories(candidates,next,key).ok) for(const candidate of candidates) unlinkSync(candidate.path)
   expect(existsSync(harmless)).toBe(true);expect(existsSync(needed)).toBe(true);expect(existsSync(next)).toBe(true)
  }finally{rmSync(dir,{recursive:true,force:true})}
 })
 it('يتوقف دون حذف إن كان مفتاح لقطة قديمة غير متاح أو كانت النسخة المرشحة مفقودة',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'retention-locked-'))
  try{const old=await make(join(dir,'old'),encrypt(wrap(base),key),[entry]),next=await make(join(dir,'next'),base,[entry]);expect(inspectPrunableHistories([{path:old}],next,randomBytes(32)).ok).toBe(false);expect(inspectPrunableHistories([{path:join(dir,'missing')}],next,key).ok).toBe(false);expect(existsSync(old)).toBe(true);expect(inspectPrunableHistories([{path:next}],next,key).ok).toBe(false)}finally{rmSync(dir,{recursive:true,force:true})}
 })
})

it.each(['-wal','-shm','-journal'])('لا يحذف نسخة لها ملف مرافق %s حتى لو كانت اللقطة مطابقة',async suffix=>{
 const {writeFileSync,readFileSync}=await import('node:fs');const dir=mkdtempSync(join(tmpdir(),'retention-sidecars-'))
 try{const old=await make(join(dir,'old'),base,[entry]),next=await make(join(dir,'next'),base,[entry]);writeFileSync(old+suffix,'keep');expect(inspectPrunableHistories([{path:old}],next,key).ok).toBe(false);expect(existsSync(old)).toBe(true);expect(readFileSync(old+suffix,'utf8')).toBe('keep')}finally{rmSync(dir,{recursive:true,force:true})}
})
it('يرفض مقارنة ملف نسخة عبر رابط رمزي أو نسخة جديدة لها ملف مرافق',async()=>{
 const {symlinkSync,writeFileSync}=await import('node:fs');const dir=mkdtempSync(join(tmpdir(),'retention-link-'))
 try{const old=await make(join(dir,'old'),base,[entry]),next=await make(join(dir,'next'),base,[entry]),link=join(dir,'link.db');if(process.platform!=='win32'){symlinkSync(old,link);expect(inspectPrunableHistories([{path:link}],next,key).ok).toBe(false)}writeFileSync(next+'-wal','keep');expect(inspectPrunableHistories([{path:old}],next,key).ok).toBe(false);expect(existsSync(old)).toBe(true)}finally{rmSync(dir,{recursive:true,force:true})}
})

it('لا يحذف نسخة قديمة تحتوي مرفقاً فقدته النسخة الأحدث رغم بقاء الفاتورة',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'retention-attachment-'))
 try{
  const attachment={id:1,documentKind:'sale',documentId:9,mime:'application/pdf',dataUrl:'data:application/pdf;base64,YWJj'},old=await make(join(dir,'old'),{...base,documentFiles:[attachment]},[entry]),next=await make(join(dir,'next'),{...base,documentFiles:[]},[entry])
  expect(inspectPrunableHistories([{path:old}],next,key).ok).toBe(false);expect(existsSync(old)).toBe(true)
 }finally{rmSync(dir,{recursive:true,force:true})}
})

it('يفحص خطتي مكانين قبل الحذف: فشل أدلة الثاني يبقي مرشحي الأول أيضاً',async()=>{
 const { inspectPruningPlans }=await import('../desktop/backupRetentionSafety.ts'),dir=mkdtempSync(join(tmpdir(),'retention-two-targets-'))
 try{
  const old1=await make(join(dir,'old1'),base,[entry]),new1=await make(join(dir,'new1'),base,[entry])
  const old2=await make(join(dir,'old2'),base,[entry]),new2=await make(join(dir,'new2'),{...base,customers:[]},[entry])
  const plans=[{publishedPath:new1,candidates:[{path:old1}]},{publishedPath:new2,candidates:[{path:old2}]}]
  if(inspectPruningPlans(plans,key).ok) for(const plan of plans) for(const file of plan.candidates) unlinkSync(file.path)
  expect(existsSync(old1)).toBe(true);expect(existsSync(old2)).toBe(true)
 }finally{rmSync(dir,{recursive:true,force:true})}
})
