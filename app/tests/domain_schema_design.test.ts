// @vitest-environment node
import { readFileSync } from 'node:fs'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'

const ddl = readFileSync(new URL('../desktop/sqlite/design/core-domain-draft.sql', import.meta.url), 'utf8')
function database() { const db = new Database(':memory:'); db.pragma('foreign_keys = ON'); db.exec(ddl); return db }
const branch = `INSERT INTO domain_branches(id,name_ar,is_main,warehouse_id,treasury_code,active,extension_json) VALUES(1,'فرع',1,5,'1101',1,'{}')`
const customer = `INSERT INTO domain_customers(id,branch_id,name_ar,phone,credit_limit_minor,notes,tax_number,commercial_reg,email,address,city,postal_code,building_no,national_id,extension_json) VALUES(2,1,'عميل','',0,'','','','','','','','','','{"unknown":42}')`
const project = `INSERT INTO domain_projects(id,branch_id,client_id,code,name_ar,client_name,contract_value_minor,retention_percent,start_date,status,notes,extension_json) VALUES(3,1,2,'P','مشروع','عميل',10000000,5,'2026-01-01','active','','{}')`

describe('عقد تصميم جداول المجالات - لا يُطبق على قواعد التشغيل', () => {
 it('يحفظ فروعاً وعملاء ومشاريع بأعمدة مترابطة وحقول إضافية غير معروفة', () => {
  const db=database(); try {
   db.transaction(()=>{db.exec(project);db.exec(customer);db.exec(branch);db.exec("INSERT INTO domain_branch_modules VALUES(1,0,'sales')")})()
   expect(db.prepare('SELECT p.contract_value_minor,p.name_ar,c.name_ar customer,b.name_ar branch FROM domain_projects p JOIN domain_customers c ON c.id=p.client_id JOIN domain_branches b ON b.id=p.branch_id').get()).toEqual({contract_value_minor:10000000,name_ar:'مشروع',customer:'عميل',branch:'فرع'})
   expect(db.prepare('SELECT extension_json FROM domain_customers').get()).toEqual({extension_json:'{"unknown":42}'})
   expect(db.pragma('foreign_key_check')).toEqual([])
  } finally { db.close() }
 })
 it('يمنع اعتماد علاقة ناقصة ويرجع جميع الصفوف في المعاملة', () => {
  const db=database();try {expect(()=>db.transaction(()=>{db.exec(branch);db.exec(project)})()).toThrow();expect(db.prepare('SELECT COUNT(*) n FROM domain_branches').get()).toEqual({n:0})} finally {db.close()}
 })
 it('يسمح بالانتماء غير المحدد ولا يخمن الفرع أو العميل القديم', () => {
  const db=database();try {db.exec(project.replace('VALUES(3,1,2,','VALUES(3,NULL,NULL,'));expect(db.prepare('SELECT branch_id,client_id FROM domain_projects').get()).toEqual({branch_id:null,client_id:null})} finally {db.close()}
 })
 it('يرفض محتوى إضافياً غير صالح أو معرفاً مكرراً دون تعديل الصف السابق', () => {
  const db=database();try {db.exec(branch);db.exec(customer);expect(()=>db.exec(customer)).toThrow();expect(()=>db.exec("UPDATE domain_customers SET extension_json='[]'")).toThrow();expect(db.prepare('SELECT COUNT(*) n FROM domain_customers').get()).toEqual({n:1})} finally {db.close()}
 })
 it('يحمي السجلات المشار إليها من الحذف عند نهاية المعاملة', () => {
  const db=database();try {db.exec(branch);db.exec(customer);db.exec(project);expect(()=>db.exec('DELETE FROM domain_customers WHERE id=2')).toThrow();expect(db.prepare('SELECT COUNT(*) n FROM domain_customers').get()).toEqual({n:1})} finally {db.close()}
 })
})
