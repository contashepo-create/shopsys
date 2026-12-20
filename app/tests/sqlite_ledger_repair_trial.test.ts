import {mkdtempSync,rmSync,readdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import Database from 'better-sqlite3'
import {describe,it,expect} from 'vitest'
import {ShopsysDatabase} from '../desktop/sqlite/storage.ts'
import {createLedgerRepairTrial} from '../desktop/sqlite/ledgerRepairTrial.ts'
import {reconcileLedgerEvidence} from '../desktop/sqlite/ledgerReconciliation.ts'
const lines=[{accountCode:'1101',debit:10,credit:0},{accountCode:'4101',debit:0,credit:10}]
const original={id:1,entryNumber:1,date:'2026-01-01',description:'أصل',sourceType:'manual',sourceId:null,lines,createdBy:'x',createdAt:'2026-01-01',reversedByEntryId:null,reversesEntryId:null,branchId:1}
const reversal={...original,id:2,entryNumber:2,sourceType:'reversal',sourceId:1,reversesEntryId:1,lines:lines.map(x=>({...x,debit:x.credit,credit:x.debit}))}
describe('تصحيح تجريبي لعلامات العكس على نسخة مستقلة',()=>{
 it('يتحقق من العكس ولا يغير المصدر أو اللقطة',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'ledger-repair-')),source=join(dir,'source.db'),db=await ShopsysDatabase.open(source)
  try{const payload=JSON.stringify({state:{journal:[{...original,reversedByEntryId:2},reversal],auditLog:[]}});db.saveSnapshot({storeName:'shopsys-data',expectedRevision:0,payloadJson:payload,journalEntries:[original,reversal]});const result=await createLedgerRepairTrial(source,dir);expect(result.repairedMarkers).toBe(1);expect(db.raw.prepare('SELECT reversed_by_entry_id FROM journal WHERE id=1').get()).toEqual({reversed_by_entry_id:null});const copy=new Database(join(result.directory,'repaired.db'),{readonly:true});try{expect(copy.prepare('SELECT payload_json FROM snapshots').get()).toEqual({payload_json:payload});expect(reconcileLedgerEvidence(copy).journal.mismatchedRows).toBe(0)}finally{copy.close()}}finally{db.close();rmSync(dir,{recursive:true,force:true})}
 })
 it('يرفض عكساً غير مطابق ويزيل التجربة دون مس المصدر',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'ledger-repair-bad-')),source=join(dir,'source.db'),db=await ShopsysDatabase.open(source)
  try{const bad={...reversal,lines:lines};db.saveSnapshot({storeName:'shopsys-data',expectedRevision:0,payloadJson:JSON.stringify({state:{journal:[{...original,reversedByEntryId:2},bad],auditLog:[]}}),journalEntries:[original,bad]});await expect(createLedgerRepairTrial(source,dir)).rejects.toThrow(/دليل قيد العكس/);expect(readdirSync(dir).filter(x=>x.startsWith('shopsys-ledger-trial-'))).toEqual([]);expect(db.raw.prepare('SELECT reversed_by_entry_id FROM journal WHERE id=1').get()).toEqual({reversed_by_entry_id:null})}finally{db.close();rmSync(dir,{recursive:true,force:true})}
 })
})
