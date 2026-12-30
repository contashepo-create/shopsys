// @vitest-environment node
import { readFileSync } from 'node:fs'
import Database from 'better-sqlite3'
import { describe,expect,it } from 'vitest'
import { importVoucherDraft,exportVoucherDraft } from '../desktop/sqlite/design/voucher-domain-codec.ts'
function fixture(){const db=new Database(':memory:');db.pragma('foreign_keys=ON');db.exec('CREATE TABLE domain_journal_entries(id INTEGER PRIMARY KEY); INSERT INTO domain_journal_entries VALUES(1)');db.exec(readFileSync(new URL('../desktop/sqlite/design/voucher-domain.sql',import.meta.url),'utf8'));return db}
const voucher={id:1,voucherNumber:'RV-1',kind:'receipt',date:'2026-01-01',treasury:'1101',counterAccountCode:'1104',amountMinor:10000,description:'قبض',journalEntryId:1,allocations:[{docKey:'sale:1',docLabel:'فاتورة',appliedMinor:6000}],unallocatedMinor:4000,fx:{currencyCode:'USD',amountMinor:2667,ratePpm:3750000,decimals:2},branchTransfer:{sourceBranchId:1,destinationBranchId:2,destinationJournalEntryId:8},legacy:{note:'قديم'}}
describe('تصميم السندات العلائقي',()=>{
 it('يحفظ الطرف والتوزيع والتحويل والعملة دون إسقاط الامتداد',()=>{
  const db=fixture();try{importVoucherDraft(db,[voucher]);expect(exportVoucherDraft(db)).toEqual([voucher]);db.exec('DELETE FROM domain_voucher_allocations');expect(()=>exportVoucherDraft(db)).toThrow(/عدد توزيعات/)}finally{db.close()}
 })
 it('يميز توزيعاً غائباً أو فارغاً وعملة غائبة أو null',()=>{
  const db=fixture();try{
   const {allocations:_a,branchTransfer:_b,fx:_f,...old}=voucher
   void _a;void _b;void _f
   const rows=[old,{...old,id:2,allocations:[],fx:null}]
   importVoucherDraft(db,rows);expect(exportVoucherDraft(db)).toEqual(rows)
  }finally{db.close()}
 })
 it('يرفض السند عند غياب القيد ويرجع كامل الاستيراد',()=>{
  const db=fixture();try{expect(()=>importVoucherDraft(db,[{...voucher,journalEntryId:999}])).toThrow();expect(db.prepare('SELECT COUNT(*) n FROM domain_vouchers').get()).toEqual({n:0})}finally{db.close()}
 })
})
