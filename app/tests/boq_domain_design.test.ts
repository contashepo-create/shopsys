// @vitest-environment node
import { readFileSync } from 'node:fs'
import Database from 'better-sqlite3'
import { describe,expect,it } from 'vitest'
import { importBoqDraft,exportBoqDraft } from '../desktop/sqlite/design/boq-domain-codec.ts'
function fixture(){
 const db=new Database(':memory:');db.pragma('foreign_keys=ON')
 db.exec('CREATE TABLE domain_projects(id INTEGER PRIMARY KEY); INSERT INTO domain_projects VALUES(1)')
 db.exec(readFileSync(new URL('../desktop/sqlite/design/boq-domain.sql',import.meta.url),'utf8'));return db
}
describe('بنود الكميات في التصميم المعزول',()=>{
 it('يحفظ الحقول الاختيارية وترتيبها والرموز التاريخية دون تغييرها',()=>{
  const db=fixture();try{
   const rows=[{id:1,projectId:1,code:'1',descriptionAr:'وصف \ud800',unit:'م',qty:1.5,unitPriceMinor:100,estCostMinor:20,progressPercent:10,quantityChange:{orderId:2,originalBoqItemId:1,legacy:'قديم'}},{id:2,projectId:1,sectionId:null,code:'2',nameAr:'اسم',notes:'ملاحظة',descriptionAr:'وصف',unit:'عدد',qty:1,unitPriceMinor:0,estCostMinor:0,progressPercent:0}]
   importBoqDraft(db,rows);expect(exportBoqDraft(db)).toEqual(rows)
   db.exec('DELETE FROM domain_boq_quantity_changes');expect(()=>exportBoqDraft(db)).toThrow()
  }finally{db.close()}
 })
 it('يرجع جميع البنود إن لم يوجد المشروع',()=>{
  const db=fixture();try{
   expect(()=>importBoqDraft(db,[{id:1,projectId:999,code:'1',descriptionAr:'وصف',unit:'م',qty:1,unitPriceMinor:10,estCostMinor:0,progressPercent:0}])).toThrow()
   expect(db.prepare('SELECT count(*) n FROM domain_boq_items').get()).toEqual({n:0})
  }finally{db.close()}
 })
})
