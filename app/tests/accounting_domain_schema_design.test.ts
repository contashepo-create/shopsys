// @vitest-environment node
import { readFileSync } from 'node:fs'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'

const core = readFileSync(new URL('../desktop/sqlite/design/core-domain-draft.sql', import.meta.url), 'utf8')
const accounting = readFileSync(new URL('../desktop/sqlite/design/accounting-domain-draft.sql', import.meta.url), 'utf8')
function database() { const db = new Database(':memory:'); db.pragma('foreign_keys = ON'); db.exec(core); db.exec(accounting); return db }
const branch = `INSERT INTO domain_warehouses(id,position,name_ar,is_main,branch_id,extension_json) VALUES(5,0,'مخزن',1,NULL,'{}'); INSERT INTO domain_branches(id,position,name_ar,is_main,warehouse_id,treasury_code,active,extension_json) VALUES(1,0,'فرع',1,5,'1101',1,'{}')`
const entry = `INSERT INTO domain_journal_entries(id,position,branch_id,entry_number,date,description,source_type,source_id,created_by,created_at,reversed_by_entry_id,reverses_entry_id,line_count,present_keys_json,extension_json) VALUES(1,0,1,10,'2026-01-01','قيد','sale',7,'مستخدم','2026-01-01',2,NULL,1,'["branchId","sourceId"]','{"evidence":{"legacy":true}}'),(2,1,1,11,'2026-01-02','عكس','reversal',1,'مستخدم','2026-01-02',NULL,1,0,'[]','{}')`
const line = `INSERT INTO domain_journal_lines(entry_id,position,account_code,debit,credit,party_kind,party_id,related_branch_id,present_keys_json,extension_json) VALUES(1,0,'1104',123,0,'customer',9,1,'["partyKind","partyId","relatedBranchId"]','{"legacyNote":null}')`

describe('مسودة اليومية والفترات — تجريبية فقط', () => {
 it('تحفظ الفرع والعكس والأدلة والسطر والفترة القديمة دون ربط فرع متخيل', () => {
  const db = database(); try {
   db.transaction(() => { db.exec(entry); db.exec(line); db.exec(branch); db.exec(`INSERT INTO domain_fiscal_years(id,position,branch_id,name_ar,start_date,end_date,status,present_keys_json,extension_json) VALUES(1,0,NULL,'سنة قديمة','2025-01-01','2025-12-31','closed','[]','{}')`) })()
   expect(db.prepare('SELECT branch_id,reversed_by_entry_id,extension_json FROM domain_journal_entries WHERE id=1').get()).toEqual({ branch_id: 1, reversed_by_entry_id: 2, extension_json: '{"evidence":{"legacy":true}}' })
   expect(db.prepare('SELECT branch_id,present_keys_json FROM domain_fiscal_years').get()).toEqual({ branch_id: null, present_keys_json: '[]' })
   expect(db.prepare('SELECT debit,party_id,extension_json FROM domain_journal_lines').get()).toEqual({ debit:123, party_id:9, extension_json:'{"legacyNote":null}' })
   expect(db.pragma('foreign_key_check')).toEqual([])
  } finally { db.close() }
 })
 it('ترفض مرجع فرع أو عكس غير موجود وتلغي المعاملة كاملة', () => {
  for (const sql of [entry.replaceAll(',1,1,11,', ',1,999,11,'), entry.replace(',2,NULL,1,', ',99,NULL,1,')]) {
   const db = database(); try { expect(() => db.transaction(() => { db.exec(branch); db.exec(sql) })()).toThrow(); expect(db.prepare('SELECT COUNT(*) n FROM domain_branches').get()).toEqual({n:0}) } finally { db.close() }
  }
 })
 it('ترفض السطور اليتيمة والترتيب المكرر وJSON غير صالح دون إسقاط السطر الأصلي', () => {
  const db=database(); try {
   db.transaction(() => { db.exec(branch); db.exec(entry); db.exec(line) })()
   expect(() => db.exec(line)).toThrow()
   expect(() => db.exec(line.replace('VALUES(1,0,','VALUES(9,0,'))).toThrow()
   expect(() => db.exec("UPDATE domain_journal_lines SET present_keys_json='{}' ")).toThrow()
   expect(db.prepare('SELECT COUNT(*) n FROM domain_journal_lines').get()).toEqual({n:1})
  } finally { db.close() }
 })
 it('تميّز دليل الحقل الغائب عن null الصريح ولا تفترض علاقات الأطراف القديمة', () => {
  const db=database(); try {
   db.exec(`INSERT INTO domain_fiscal_years(id,position,branch_id,name_ar,start_date,end_date,status,present_keys_json,extension_json) VALUES(1,0,NULL,'أ','2025-01-01','2025-12-31','open','[]','{}'),(2,1,NULL,'ب','2026-01-01','2026-12-31','open','["branchId"]','{}')`)
   expect(db.prepare('SELECT present_keys_json FROM domain_fiscal_years ORDER BY position').all()).toEqual([{present_keys_json:'[]'}, {present_keys_json:'["branchId"]'}])
  } finally { db.close() }
 })
})

import { importAccountingDomainDraft, exportAccountingDomainDraft, accountingDraftKnownFieldGroups } from '../desktop/sqlite/design/accounting-domain-codec.ts'
import ts from 'typescript'
const accountingState = () => ({
 journal: [
  { id:1, branchId:1, entryNumber:10, date:'2026-01-01', description:'قيد', sourceType:'sale', sourceId:7, createdBy:'مالك', createdAt:'2026-01-01', reversedByEntryId:2, reversesEntryId:null, saleExpiryBatches:[{itemId:5, legacy:null}], futureEvidence:{a:1}, lines:[{accountCode:'1104',debit:100,credit:0,partyKind:'customer',partyId:9,oldFlag:true},{accountCode:'4101',debit:0,credit:100,note:null}] },
  { id:2, entryNumber:11, date:'2026-01-02', description:'عكس', sourceType:'reversal', sourceId:1, createdBy:'مالك', createdAt:'2026-01-02', reversedByEntryId:null, reversesEntryId:1, memoOnly:true, lines:[] },
 ],
 fiscalYears:[{id:1,nameAr:'قديم',startDate:'2025-01-01',endDate:'2025-12-31',status:'closed',legacyFlag:false},{id:2,branchId:null,nameAr:'جديد',startDate:'2026-01-01',endDate:'2026-12-31',status:'open'}],
})
it('يستعيد المحول المعزول اليومية والفترات دون فقد أدلة أو ترتيب أو التمييز بين الغائب وnull', () => {
 const db=database(), state=accountingState(); try {
  db.exec(branch);importAccountingDomainDraft(db,state.journal,state.fiscalYears)
  expect(exportAccountingDomainDraft(db)).toEqual(state)
  expect(db.prepare('SELECT branch_id, reversed_by_entry_id FROM domain_journal_entries WHERE id=1').get()).toEqual({branch_id:1,reversed_by_entry_id:2})
 } finally {db.close()}
})
it('يرفض نقص السطور أو تغيير ترتيبها أو التلاعب بدليل الحقول عند الاسترجاع', () => {
 for(const sql of ["DELETE FROM domain_journal_lines WHERE entry_id=1 AND position=1", "UPDATE domain_journal_lines SET position=3 WHERE entry_id=1 AND position=1", "UPDATE domain_journal_entries SET present_keys_json='[]' WHERE id=1"]) {
  const db=database(), state=accountingState();try {db.exec(branch);importAccountingDomainDraft(db,state.journal,state.fiscalYears);db.exec(sql);expect(()=>exportAccountingDomainDraft(db)).toThrow()} finally {db.close()}
 }
})
it('يرجع كل المحاسبة عند نوع غير ممثل أو علاقة يتيمة، ويرفض العمل على ملف', () => {
 for(const invalid of ['type','branch']) {
  const db=database(), state=accountingState();try {
   db.exec(branch)
   if(invalid==='type') state.journal[0].lines[0].debit=1.5
   else state.journal[0].branchId=999
   expect(()=>importAccountingDomainDraft(db,state.journal,state.fiscalYears)).toThrow()
   expect(db.prepare('SELECT COUNT(*) n FROM domain_fiscal_years').get()).toEqual({n:0})
   expect(db.prepare('SELECT COUNT(*) n FROM domain_journal_entries').get()).toEqual({n:0})
  } finally {db.close()}
 }
 const fileDb=new Database(''); try {fileDb.pragma('foreign_keys=ON');expect(()=>importAccountingDomainDraft(fileDb,[],[])).toThrow(/قاعدة ذاكرة/)} finally {fileDb.close()}
})

it('يحصي صراحة حقول القيود والأسطر والسنوات الحالية، بما في ذلك الأدلة المركبة غير المفككة',()=>{
 const entries=[['journal','../src/core/ledger.ts','JournalEntry'],['journalLines','../src/core/ledger.ts','JournalLine'],['fiscalYears','../src/core/fiscal.ts','FiscalYear']] as const
 const coverage=accountingDraftKnownFieldGroups()
 for(const [group,path,name] of entries) {
  const file=ts.createSourceFile(path,readFileSync(new URL(path,import.meta.url),'utf8'),ts.ScriptTarget.Latest,true)
  const declaration=file.statements.find(node=>ts.isInterfaceDeclaration(node) && node.name.text===name)
  if(!declaration || !ts.isInterfaceDeclaration(declaration)) throw new Error(`واجهة مفقودة: ${name}`)
  const keys=declaration.members.map(member=>{if(!ts.isPropertySignature(member) || !ts.isIdentifier(member.name)) throw new Error(`حقل غير مدعوم: ${name}`);return member.name.text})
  const mapped=[...coverage[group].columns,...coverage[group].extra]
  expect(new Set(mapped).size).toBe(mapped.length)
  expect(mapped.sort()).toEqual(keys.sort())
 }
})

it('يكتشف فقد آخر قيد أو سنة أو دليل المجموعة ولا يستعيد التاريخ منقوصاً',()=>{
 for(const sql of ["UPDATE domain_journal_entries SET reversed_by_entry_id=NULL WHERE id=1; DELETE FROM domain_journal_entries WHERE id=2", "DELETE FROM domain_fiscal_years WHERE id=2", "DELETE FROM domain_accounting_manifest WHERE collection='journal'"]) {
  const db=database(), input=accountingState();try{
   db.exec(branch);importAccountingDomainDraft(db,input.journal,input.fiscalYears)
   db.exec(sql);expect(()=>exportAccountingDomainDraft(db)).toThrow(/عدد سجلات المحاسبة/)
  } finally {db.close()}
 }
})
