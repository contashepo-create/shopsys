import { describe,expect,it } from 'vitest'
import { mergeConcurrentSnapshots } from '../src/data/persistentStorage.ts'
const wrap=(state:object)=>JSON.stringify({state,version:0})
const worker={id:1,nameAr:'عامل',phone:'',dailyWageMinor:20000,active:true}
const record={id:1,workerId:1,projectId:null,date:'2026-01-01',days:1,wageMinor:15000,settled:false,settlementId:null}
const base={dailyWorkers:[worker],dailyWorkRecords:[record],journal:[],projectCosts:[],projects:[],treasuries:[],branches:[],appUsers:[],auditLog:[],theme:'light'}
describe('تزامن أجور اليومية',()=>{
 it('يرفض تعديل اليومية مع تعديل أساس أجر العامل في نافذة أخرى',()=>{
  const local={...base,dailyWorkRecords:[{...record,wageMinor:16000}]}
  const remote={...base,dailyWorkers:[{...worker,dailyWageMinor:21000}]}
  expect(()=>mergeConcurrentSnapshots(wrap(base),wrap(local),wrap(remote))).toThrow(/تعارض أجور اليومية/)
 })
 it('يرفض الصرف مع تغير القيد أو الخزينة أو المشروع في نافذة أخرى',()=>{
  const local={...base,dailyWorkRecords:[{...record,settled:true,settlementId:7,payments:[{entryId:7,amountMinor:15000}]}]}
  for(const remote of [{...base,journal:[{id:9}]},{...base,treasuries:[{id:1}]},{...base,projects:[{id:1}]}])expect(()=>mergeConcurrentSnapshots(wrap(base),wrap(local),wrap(remote))).toThrow(/تعارض أجور اليومية/)
 })
 it('يسمح بتعديل مستقل لا يغير أساس الأجر',()=>{
  const local={...base,dailyWorkRecords:[{...record,notes:'ملاحظة'}]},remote={...base,theme:'dark'}
  const merged=JSON.parse(mergeConcurrentSnapshots(wrap(base),wrap(local),wrap(remote)))
  expect(merged.state.theme).toBe('dark');expect(merged.state.dailyWorkRecords[0].notes).toBe('ملاحظة')
 })
})
