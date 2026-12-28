// @vitest-environment node
import { readFileSync } from 'node:fs'
import Database from 'better-sqlite3'
import { describe,expect,it } from 'vitest'
import { importStateTreeDraft } from '../desktop/sqlite/design/state-tree-domain-codec.ts'
import { importOwnershipDraft,verifyOwnershipDraft } from '../desktop/sqlite/design/ownership-domain-codec.ts'
function memory(){const db=new Database(':memory:');db.pragma('foreign_keys=ON');for(const name of ['state-tree-domain.sql','ownership-domain.sql'])db.exec(readFileSync(new URL(`../desktop/sqlite/design/${name}`,import.meta.url),'utf8'));return db}
const raw={'shopsys-data':'{"state":{"sales":[],"appUsers":[],"legacyUnknown":{"a":1}}}','shopsys-app':'{"state":{"fiscalYears":[],"companySetup":{}}}'}
describe('مسؤوليات حالة المخزنين في تصميم الذاكرة',()=>{
 it('يصنف كل الحقول الحالية دون دمج المخزنين ويحتفظ بالحقل التاريخي غير المعروف',()=>{
  const db=memory();try{importStateTreeDraft(db,raw);importOwnershipDraft(db);verifyOwnershipDraft(db)
   expect(db.prepare('SELECT store,responsibility,known FROM domain_state_field_ownership ORDER BY node_id').all()).toEqual([
    {store:'shopsys-data',responsibility:'sales-and-procurement',known:1},{store:'shopsys-data',responsibility:'access-and-audit',known:1},{store:'shopsys-data',responsibility:'legacy-unclassified',known:0},
    {store:'shopsys-app',responsibility:'company-settings',known:1},{store:'shopsys-app',responsibility:'company-settings',known:1},
   ])
  }finally{db.close()}
 })
 it('يرفض فقد حقل أو تبديل مسؤوليته أو مفتاحه بدلاً من إقرار تصنيف خاطئ',()=>{
  for(const sql of ["DELETE FROM domain_state_field_ownership WHERE node_id=(SELECT MIN(node_id) FROM domain_state_field_ownership)","UPDATE domain_state_field_ownership SET responsibility='wrong' WHERE node_id=(SELECT MIN(node_id) FROM domain_state_field_ownership)","UPDATE domain_state_field_ownership SET field_key_utf16=x'6100' WHERE node_id=(SELECT MIN(node_id) FROM domain_state_field_ownership)"]){const db=memory();try{importStateTreeDraft(db,raw);importOwnershipDraft(db);db.exec(sql);expect(()=>verifyOwnershipDraft(db)).toThrow()}finally{db.close()}}
 })
 it('يرفض غياب حالة مخزن ويُرجع أي تصنيف جزئي',()=>{
  const db=memory();try{importStateTreeDraft(db,{'shopsys-data':'{"state":{"sales":[]}}','shopsys-app':'{"notState":{}}'});expect(()=>importOwnershipDraft(db)).toThrow(/حالة المخزن/);expect(db.prepare('SELECT COUNT(*) n FROM domain_state_field_ownership').get()).toEqual({n:0})}finally{db.close()}
 })
})
