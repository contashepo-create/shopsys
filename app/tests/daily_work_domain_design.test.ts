import { readFileSync } from 'node:fs'
import Database from 'better-sqlite3'
import { describe,expect,it } from 'vitest'
import { importDailyWorkDraft,exportDailyWorkDraft } from '../desktop/sqlite/design/daily-work-domain-codec.ts'

function fixture(){
 const db=new Database(':memory:');db.pragma('foreign_keys=ON')
 db.exec('CREATE TABLE domain_projects(id INTEGER PRIMARY KEY); CREATE TABLE domain_journal_entries(id INTEGER PRIMARY KEY); INSERT INTO domain_projects VALUES(4); INSERT INTO domain_journal_entries VALUES(7),(8);')
 db.exec(readFileSync(new URL('../desktop/sqlite/design/daily-work-domain.sql',import.meta.url),'utf8'))
 return db
}
const records={
 dailyWorkers:[{id:1,nameAr:'عامل \ud800',phone:'',dailyWageMinor:20000,active:true,legacy:{note:'قديم'}}],
 dailyWorkRecords:[
  {id:1,workerId:1,projectId:4,date:'2026-01-01',days:1,wageMinor:15000,notes:'عمل',settled:false,settlementId:null,payments:[{entryId:7,amountMinor:5000,legacy:'محفوظ'}]},
  {id:2,workerId:1,projectId:null,date:'2026-01-02',days:2.5,wageMinor:50000,settled:true,settlementId:8},
  {id:3,workerId:1,projectId:null,date:'2026-01-03',days:1,wageMinor:20000,settled:false,settlementId:null,payments:[]},
 ],
}
describe('تصميم علائقي معزول لعمال اليومية',()=>{
 it('يحفظ الأجر المختلف والتخصيص الجزئي والقديم دون اختراع دفعات',()=>{
  const db=fixture();try{
   importDailyWorkDraft(db,records)
   expect(exportDailyWorkDraft(db)).toEqual(records)
   expect(db.prepare('SELECT wage_minor,payment_count FROM domain_daily_work_records ORDER BY id').all()).toEqual([{wage_minor:15000,payment_count:1},{wage_minor:50000,payment_count:null},{wage_minor:20000,payment_count:0}])
  }finally{db.close()}
 })
 it('يرفض إسقاط التخصيص أو انقطاع الترتيب',()=>{
  const db=fixture();try{
   importDailyWorkDraft(db,records)
   db.exec('DELETE FROM domain_daily_work_payments')
   expect(()=>exportDailyWorkDraft(db)).toThrow(/عدد تخصيصات/)
  }finally{db.close()}
 })
 it('يرجع الاستيراد إذا كانت المراجع المالية أو العامل مفقودة',()=>{
  const db=fixture();try{
   const broken=structuredClone(records);broken.dailyWorkRecords[0].payments![0].entryId=999
   expect(()=>importDailyWorkDraft(db,broken)).toThrow()
   expect(db.prepare('SELECT COUNT(*) n FROM domain_daily_workers').get()).toEqual({n:0})
  }finally{db.close()}
 })
})
