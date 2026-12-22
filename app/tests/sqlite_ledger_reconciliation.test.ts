import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { reconcileLedgerEvidence } from '../desktop/sqlite/ledgerReconciliation.ts'
import { ShopsysDatabase } from '../desktop/sqlite/storage.ts'
const entry = { id:1,entryNumber:1,date:'2026-01-01',description:'private',sourceType:'manual',sourceId:null,lines:[{accountCode:'1101',debit:10,credit:0},{accountCode:'4101',debit:0,credit:10}],createdBy:'x',createdAt:'2026-01-01',reversedByEntryId:null,reversesEntryId:null,branchId:2 }
const event={id:1,at:'2026',user:'u',kind:'note',title:'secret'}
describe('مطابقة أدلة اليومية والتدقيق',()=>{
 it('تكشف اختلاف العكس والحقول غير الممثلة دون تعديل البيانات أو كشف محتواها',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'ledger-reconcile-')),path=join(dir,'data.db'),db=await ShopsysDatabase.open(path)
  try{
   db.saveSnapshot({storeName:'shopsys-data',expectedRevision:0,payloadJson:JSON.stringify({state:{journal:[{...entry,reversedByEntryId:2}],auditLog:[event]}}),journalEntries:[entry],auditEvents:[event]})
   const ro=new Database(path,{readonly:true});try{const report=reconcileLedgerEvidence(ro);expect(report.journal).toMatchObject({snapshotRows:1,tableRows:1,mismatchedRows:1,mismatchesByField:{reversedByEntryId:1},extraSnapshotFields:{branchId:1}});expect(report.audit.mismatchedRows).toBe(0);expect(JSON.stringify(report)).not.toContain('private');expect(JSON.stringify(report)).not.toContain('secret')}finally{ro.close()}
  }finally{db.close();rmSync(dir,{recursive:true,force:true})}
 })
 it('يكشف سجلًا مفقودًا وآخر إضافيًا ويرفض اتصال كتابة',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'ledger-missing-')),path=join(dir,'data.db'),db=await ShopsysDatabase.open(path)
  try{db.saveSnapshot({storeName:'shopsys-data',expectedRevision:0,payloadJson:JSON.stringify({state:{journal:[entry],auditLog:[]}}),journalEntries:[{...entry,id:2}]});expect(()=>reconcileLedgerEvidence(db.raw)).toThrow(/للقراءة فقط/);const ro=new Database(path,{readonly:true});try{expect(reconcileLedgerEvidence(ro).journal).toMatchObject({missingInTable:1,extraInTable:1})}finally{ro.close()}}finally{db.close();rmSync(dir,{recursive:true,force:true})}
 })
})
