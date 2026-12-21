import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { ShopsysDatabase } from '../desktop/sqlite/storage.ts'
import { projectJournalEntryLines } from '../desktop/sqlite/journalLinesProjection.ts'
import { DesktopStateStorage } from '../src/data/persistentStorage.ts'
import type { DesktopDatabaseBridge } from '../src/data/desktopBridge.ts'

const base = {id:1,entryNumber:1,date:'2026-01-01',description:'قيد',sourceType:'manual',sourceId:null,lines:[{accountCode:'1104',debit:100,credit:0,partyKind:'customer' as const,partyId:8,relatedBranchId:2,costCenterId:3},{accountCode:'4101',debit:0,credit:100}],createdBy:'م',createdAt:'2026-01-01',reversedByEntryId:null,reversesEntryId:null}
const snap=(journal:unknown[])=>JSON.stringify({state:{journal}})
const bridge=(db:ShopsysDatabase):DesktopDatabaseBridge=>({getSnapshot:async name=>db.getSnapshot(name),saveSnapshot:async input=>db.saveSnapshot(input),enqueueOutbox:async()=>({created:true}),claimOutbox:async()=>[],completeOutbox:async()=>({updated:true}),integrityCheck:async()=>({ok:true,message:'ok'}),schemaVersion:async()=>2})

it('يحفظ الطرف والفرع المقابل ومركز التكلفة في SQL للقيود الجديدة', async()=>{
 const dir=mkdtempSync(join(tmpdir(),'journal-party-new-')),path=join(dir,'db.sqlite');let db=await ShopsysDatabase.open(path)
 try{const storage=new DesktopStateStorage(bridge(db),null);await storage.setItem('shopsys-data',snap([base]));db.close();db=await ShopsysDatabase.open(path);const r=db.raw.prepare('SELECT lines_json FROM journal WHERE id=1').get() as {lines_json:string};expect(JSON.parse(r.lines_json)).toEqual(base.lines)}finally{db.close();rmSync(dir,{recursive:true,force:true})}
})
it('يسمح بعكس قيد قديم ناقص الحقول بعد مطابقة اللقطة، دون تعديل أسطره القديمة',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'journal-party-old-')),path=join(dir,'db.sqlite');let db=await ShopsysDatabase.open(path)
 try{
  const storage=new DesktopStateStorage(bridge(db),null);await storage.setItem('shopsys-data',snap([base]))
  const legacy=base.lines.map(({partyKind:_a,partyId:_b,relatedBranchId:_c,...line})=>line)
  db.raw.prepare('UPDATE journal SET lines_json=? WHERE id=1').run(JSON.stringify(legacy))
  // محاكاة ترحيل v2 قديم بعد إنشاء دليل الأسطر الذي يطابق ما كان محفوظاً.
  db.raw.exec('DELETE FROM journal_lines WHERE journal_id=1; DELETE FROM journal_line_projection_state WHERE journal_id=1')
  projectJournalEntryLines(db.raw, 1, JSON.stringify(legacy))
  const reverse={...base,id:2,entryNumber:2,sourceType:'reversal',sourceId:1,reversesEntryId:1,lines:base.lines.map(line=>({...line,debit:line.credit,credit:line.debit}))}
  const next=[{...base,reversedByEntryId:2},reverse];await storage.setItem('shopsys-data',snap(next));db.close();db=await ShopsysDatabase.open(path)
  const rows=db.raw.prepare('SELECT id,lines_json,reversed_by_entry_id FROM journal ORDER BY id').all() as {id:number;lines_json:string;reversed_by_entry_id:number|null}[]
  expect(JSON.parse(rows[0].lines_json)).toEqual(legacy);expect(rows[0].reversed_by_entry_id).toBe(2);expect(JSON.parse(rows[1].lines_json)).toEqual(reverse.lines);expect(JSON.parse(db.getSnapshot('shopsys-data').payloadJson!).state.journal).toEqual(next)
 }finally{db.close();rmSync(dir,{recursive:true,force:true})}
})
it('يرفض أدلة طرف مخالفة للقطة الأصلية ولا يكتب علامة العكس',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'journal-party-tamper-')),db=await ShopsysDatabase.open(join(dir,'db.sqlite'))
 try{const storage=new DesktopStateStorage(bridge(db),null);await storage.setItem('shopsys-data',snap([base]));const legacy=base.lines.map(({partyKind:_a,partyId:_b,relatedBranchId:_c,...line})=>line);db.raw.prepare('UPDATE journal SET lines_json=? WHERE id=1').run(JSON.stringify(legacy));const invalid={...base,reversedByEntryId:2,lines:base.lines.map((line,i)=>i===0?{...line,partyId:999}:line)};expect(()=>db.saveSnapshot({storeName:'shopsys-data',expectedRevision:1,payloadJson:snap([base]),journalEntries:[invalid]})).toThrow(/لا يطابق/);expect(db.getSnapshot('shopsys-data').revision).toBe(1);expect(db.raw.prepare('SELECT reversed_by_entry_id FROM journal WHERE id=1').get()).toEqual({reversed_by_entry_id:null})}finally{db.close();rmSync(dir,{recursive:true,force:true})}
})

it('يرفض تغيير طرف مثبت سابقاً في SQL ويتراجع عن حفظ القيد العاكس واللقطة',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'journal-party-conflict-')),db=await ShopsysDatabase.open(join(dir,'db.sqlite'))
 try{
  const storage=new DesktopStateStorage(bridge(db),null);await storage.setItem('shopsys-data',snap([base]))
  const altered=base.lines.map((line,i)=>i===0?{...line,partyId:999}:line)
  db.raw.prepare('UPDATE journal SET lines_json=? WHERE id=1').run(JSON.stringify(altered))
  const reverse={...base,id:2,entryNumber:2,sourceType:'reversal',sourceId:1,reversesEntryId:1,lines:base.lines.map(line=>({...line,debit:line.credit,credit:line.debit}))}
  await expect(storage.setItem('shopsys-data',snap([{...base,reversedByEntryId:2},reverse]))).rejects.toThrow(/لا يطابق/)
  expect(db.getSnapshot('shopsys-data')).toMatchObject({revision:1,payloadJson:snap([base])})
  expect(db.raw.prepare('SELECT COUNT(*) AS n FROM journal').get()).toEqual({n:1})
 }finally{db.close();rmSync(dir,{recursive:true,force:true})}
})
