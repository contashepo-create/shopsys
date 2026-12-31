// @vitest-environment node
import Database from 'better-sqlite3'
import { describe,expect,it } from 'vitest'
import { verifyJournalLineBranchHistoryDraft } from '../desktop/sqlite/design/journal-line-branch-history-codec.ts'

describe('دليل فرع سطر القيد من اليومية العلائقية',()=>{
 it('يتحقق دون وجود شجرة حالة مع التمييز بين الحقل الغائب وnull والفرع',()=>{
  const db=new Database(':memory:')
  try{
   db.pragma('foreign_keys=ON')
   db.exec('CREATE TABLE domain_journal_line_branch_history(entry_id INTEGER,line_position INTEGER,presence INTEGER,branch_id INTEGER); INSERT INTO domain_journal_line_branch_history VALUES(1,0,0,NULL),(1,1,1,NULL),(1,2,2,7)')
   const journal=[{id:1,lines:[{debit:1},{branchId:null},{branchId:7}]}]
   expect(()=>verifyJournalLineBranchHistoryDraft(db,journal)).not.toThrow()
   db.exec('UPDATE domain_journal_line_branch_history SET branch_id=8 WHERE line_position=2')
   expect(()=>verifyJournalLineBranchHistoryDraft(db,journal)).toThrow(/اختلاف/)
  }finally{db.close()}
 })
 it('يرفض مدخل دفتر غير صالح حتى لو كانت جداول الدليل فارغة',()=>{
  const db=new Database(':memory:')
  try{db.pragma('foreign_keys=ON');db.exec('CREATE TABLE domain_journal_line_branch_history(entry_id INTEGER,line_position INTEGER,presence INTEGER,branch_id INTEGER)');expect(()=>verifyJournalLineBranchHistoryDraft(db,[{id:1,lines:[{branchId:'7'}]}])).toThrow(/غير قابل للتمثيل/)}finally{db.close()}
 })
})
