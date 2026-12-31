// @vitest-environment node
import { readFileSync } from 'node:fs'
import Database from 'better-sqlite3'
import { describe,expect,it } from 'vitest'
import { importBondDraft,exportBondDraft } from '../desktop/sqlite/design/bond-domain-codec.ts'
function fixture(){const db=new Database(':memory:');db.pragma('foreign_keys=ON');db.exec('CREATE TABLE domain_projects(id INTEGER PRIMARY KEY); CREATE TABLE domain_journal_entries(id INTEGER PRIMARY KEY); INSERT INTO domain_projects VALUES(1); INSERT INTO domain_journal_entries VALUES(2),(3)');db.exec(readFileSync(new URL('../desktop/sqlite/design/bond-domain.sql',import.meta.url),'utf8'));return db}
const bond={id:1,projectId:1,bondNumber:'B-1',type:'performance',beneficiary:'جهة',amountMinor:100000,marginMinor:10000,feesMinor:500,bank:'1102',issueDate:'2026-01-01',expiryDate:'2027-01-01',status:'released',issueEntryId:2,settleEntryId:3,legacy:{note:'قديم'}}
describe('تمثيل خطابات الضمان',()=>{
 it('يحفظ الإصدار والتسوية دون إنشاء قيود جديدة',()=>{const db=fixture();try{importBondDraft(db,[bond]);expect(exportBondDraft(db)).toEqual([bond]);expect(db.prepare('SELECT COUNT(*) n FROM domain_journal_entries').get()).toEqual({n:2})}finally{db.close()}})
 it('يرفض فقد السجل أو القيد المرجعي',()=>{const db=fixture();try{expect(()=>importBondDraft(db,[{...bond,issueEntryId:999}])).toThrow();expect(db.prepare('SELECT COUNT(*) n FROM domain_bonds').get()).toEqual({n:0})}finally{db.close()}})
})
