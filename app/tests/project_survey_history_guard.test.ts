import { describe,expect,it } from 'vitest'
import { assertProjectSurveyHistoryPreserved } from '../src/core/projectSurveyHistoryGuard.ts'
import { newJournalEntries } from '../src/data/persistentStorage.ts'
const first={revision:1,at:'2026-01-01',by:'مهندس',source:'manual',reason:'',isFinal:false,lines:[{boqItemId:1,cumulativeQty:100}]}
const survey={id:1,projectId:1,createdAt:'2026-01-01',isFinal:false,lines:first.lines,revisions:[first]}
const before={projectSurveys:[survey],surveyDeletionRecords:[],journal:[]}
describe('حماية تاريخ مراجعات الحصر',()=>{
 it('يسمح بإضافة حصر تراكمي 200 مع إبقاء السابق 100',()=>{
  const next={revision:2,at:'2026-01-02',by:'مهندس',source:'manual',reason:'',isFinal:false,lines:[{boqItemId:1,cumulativeQty:200}]}
  const after={...before,projectSurveys:[{...survey,lines:next.lines,revisions:[first,next]}]}
  expect(()=>assertProjectSurveyHistoryPreserved(before,after)).not.toThrow()
 })
 it('يرفض تعديل المراجعة السابقة أو إسقاطها أو تغيير الكمية بلا مراجعة',()=>{
  const edited={...first,lines:[{boqItemId:1,cumulativeQty:90}]}
  const candidates=[{...survey,revisions:[edited]},{...survey,revisions:[]},{...survey,lines:[{boqItemId:1,cumulativeQty:200}]}]
  for(const row of candidates)expect(()=>assertProjectSurveyHistoryPreserved(before,{...before,projectSurveys:[row]})).toThrow()
 })
 it('يسمح بحذف موثق ويرفض حذفاً صامتاً في الحفظ المباشر',()=>{
  const deleted={...before,projectSurveys:[],surveyDeletionRecords:[{id:1,projectId:1,reason:'تكرار',at:'2026-01-02',by:'مالك'}]}
  expect(()=>assertProjectSurveyHistoryPreserved(before,deleted)).not.toThrow()
  const wrap=(state:object)=>JSON.stringify({state,version:0})
  expect(()=>newJournalEntries(wrap({...before,projectSurveys:[]}),wrap(before))).toThrow(/بلا سجل حذف/)
 })
})
