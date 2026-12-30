// @vitest-environment node
import { readFileSync } from 'node:fs'
import Database from 'better-sqlite3'
import { describe,expect,it } from 'vitest'
import { importProjectTaskDraft,exportProjectTaskDraft } from '../desktop/sqlite/design/project-task-domain-codec.ts'
function fixture(){const db=new Database(':memory:');db.pragma('foreign_keys=ON');db.exec('CREATE TABLE domain_projects(id INTEGER PRIMARY KEY); INSERT INTO domain_projects VALUES(1)');db.exec(readFileSync(new URL('../desktop/sqlite/design/project-task-domain.sql',import.meta.url),'utf8'));return db}
const task={id:1,projectId:1,nameAr:'تنفيذ',startDate:'2026-01-01',endDate:'2026-02-01',progressPercent:50,status:'in_progress',boqItemId:null,legacy:{note:'محفوظ'}}
describe('تصميم مهام المشروع العلائقي',()=>{
 it('يحفظ نسبة الإنجاز وحقول التاريخ القديمة',()=>{const db=fixture();try{importProjectTaskDraft(db,[task]);expect(exportProjectTaskDraft(db)).toEqual([task]);db.exec('DELETE FROM domain_project_tasks');expect(()=>exportProjectTaskDraft(db)).toThrow(/عدد المهام/)}finally{db.close()}})
 it('يرفض مرجع مشروع مفقود ويرجع الاستيراد',()=>{const db=fixture();try{expect(()=>importProjectTaskDraft(db,[{...task,projectId:999}])).toThrow();expect(db.prepare('SELECT COUNT(*) n FROM domain_project_tasks').get()).toEqual({n:0})}finally{db.close()}})
})
