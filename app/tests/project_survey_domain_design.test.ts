// @vitest-environment node
import { readFileSync } from 'node:fs'
import Database from 'better-sqlite3'
import { describe,expect,it } from 'vitest'
import { importProjectSurveyDraft,exportProjectSurveyDraft } from '../desktop/sqlite/design/project-survey-domain-codec.ts'
function fixture(){const db=new Database(':memory:');db.pragma('foreign_keys=ON');db.exec('CREATE TABLE domain_projects(id INTEGER PRIMARY KEY); INSERT INTO domain_projects VALUES(1)');db.exec(readFileSync(new URL('../desktop/sqlite/design/project-survey-domain.sql',import.meta.url),'utf8'));return db}
const surveys=[{id:1,projectId:1,createdAt:'2026-01-01',lines:[{boqItemId:4,cumulativeQty:200,contractQty:500,unitPriceMinor:10,unit:'م'}],isFinal:false,revisions:[{revision:1,at:'2026-01-01',by:'مهندس',source:'manual',reason:'',isFinal:false,lines:[{boqItemId:4,cumulativeQty:100,legacy:'محفوظ'}]},{revision:2,at:'2026-01-02',by:'مهندس',source:'manual',measurementDate:'2026-01-02',reason:'تعديل',isFinal:false,lines:[{boqItemId:4,cumulativeQty:200}]}],legacy:'قديم'}]
describe('تصميم الحصر العلائقي',()=>{
 it('يحفظ السابق والتراكمي ومراجعات الحصر دون تخمين',()=>{
  const db=fixture();try{importProjectSurveyDraft(db,surveys);expect(exportProjectSurveyDraft(db)).toEqual(surveys);expect(db.prepare('SELECT cumulative_qty FROM domain_project_survey_revision_lines ORDER BY revision_position').all()).toEqual([{cumulative_qty:100},{cumulative_qty:200}])}finally{db.close()}
 })
 it('يرفض فقد آخر مراجعة أو سطر ويرجع الاستيراد عند غياب المشروع',()=>{
  const db=fixture();try{
   importProjectSurveyDraft(db,surveys);db.exec('DELETE FROM domain_project_survey_revision_lines WHERE revision_position=1')
   expect(()=>exportProjectSurveyDraft(db)).toThrow(/عدد أسطر/)
  }finally{db.close()}
  const other=fixture();try{expect(()=>importProjectSurveyDraft(other,[{...surveys[0],projectId:999}])).toThrow();expect(other.prepare('SELECT count(*) n FROM domain_project_surveys').get()).toEqual({n:0})}finally{other.close()}
 })
})
