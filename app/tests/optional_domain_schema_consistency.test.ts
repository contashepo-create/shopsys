// @vitest-environment node
import { mkdtempSync,readFileSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { describe,expect,it } from 'vitest'
import { createOptionalUnifiedDomainSql,dropOptionalUnifiedDomainSql,optionalUnifiedDomainSql } from '../desktop/sqlite/optionalUnifiedDomainSql.ts'

describe('تعريفات مجال اليومية والبنود المضمنة',()=>{
 it('تطابق ملفات التصميم وتحذف الجداول بترتيب مراجع سليم تحت معاملة',()=>{
  const dir=mkdtempSync(join(tmpdir(),'optional-domain-schema-')),db=new Database(join(dir,'test.db')),reference=new Database(':memory:')
  try{
   for(const target of [db,reference]){target.pragma('foreign_keys=ON');target.exec('CREATE TABLE domain_projects(id INTEGER PRIMARY KEY); CREATE TABLE domain_journal_entries(id INTEGER PRIMARY KEY)')}
   for(const file of ['daily-work-domain.sql','boq-domain.sql','project-survey-domain.sql','voucher-domain.sql','project-task-domain.sql','bond-domain.sql'])reference.exec(readFileSync(new URL(`../desktop/sqlite/design/${file}`,import.meta.url),'utf8'))
   db.transaction(()=>createOptionalUnifiedDomainSql(db)).immediate()
   const query="SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name LIKE 'domain_%' AND name NOT IN ('domain_projects','domain_journal_entries') ORDER BY type,name"
   expect(db.prepare(query).all()).toEqual(reference.prepare(query).all())
   expect(optionalUnifiedDomainSql(db)).toHaveLength(6)
   db.transaction(()=>dropOptionalUnifiedDomainSql(db)).immediate()
   expect(optionalUnifiedDomainSql(db)).toHaveLength(0)
  }finally{reference.close();db.close();rmSync(dir,{recursive:true,force:true})}
 })
 it('يرفض مجموعة حصر مكتملة إن غاب مخطط البنود السابق لها',()=>{
  const db=new Database(':memory:');try{
   db.exec('CREATE TABLE domain_projects(id INTEGER PRIMARY KEY); CREATE TABLE domain_journal_entries(id INTEGER PRIMARY KEY)')
   db.exec(readFileSync(new URL('../desktop/sqlite/design/daily-work-domain.sql',import.meta.url),'utf8'))
   db.exec(readFileSync(new URL('../desktop/sqlite/design/project-survey-domain.sql',import.meta.url),'utf8'))
   expect(()=>optionalUnifiedDomainSql(db)).toThrow(/غير متسلسلة/)
  }finally{db.close()}
 })
 it('يرفض مخططاً جزئياً بدلاً من تفسيره كمخطط مكتمل',()=>{
  const db=new Database(':memory:');try{
   db.exec('CREATE TABLE domain_daily_workers(id INTEGER PRIMARY KEY)')
   expect(()=>optionalUnifiedDomainSql(db)).toThrow(/غير مكتمل/)
  }finally{db.close()}
 })
})
