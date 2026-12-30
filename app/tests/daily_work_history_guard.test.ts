import { describe,expect,it } from 'vitest'
import { assertDailyWorkHistoryPreserved } from '../src/core/dailyWorkHistoryGuard.ts'
import { newJournalEntries } from '../src/data/persistentStorage.ts'
const row={id:1,workerId:2,projectId:null,date:'2026-01-01',days:2.5,wageMinor:50000,settled:false,settlementId:null,payments:[{entryId:10,amountMinor:30000}]}
const entry=(id:number)=>({id,sourceType:'daily_wages',sourceId:2,reversedByEntryId:null})
const current={dailyWorkRecords:[row],journal:[entry(10)]}
describe('تاريخ تسويات أجور اليومية',()=>{
 it('يحفظ تخصيص 300 من 500 ويقبل استكمال 200 مع قيده',()=>{
  const next={dailyWorkRecords:[{...row,settled:true,settlementId:11,payments:[...row.payments,{entryId:11,amountMinor:20000}]}],journal:[entry(10),entry(11)]}
  expect(()=>assertDailyWorkHistoryPreserved(current,next)).not.toThrow()
 })
 it('يرفض حذف السجل أو المبلغ أو تغيير الأجر أو استكمالاً بلا قيد',()=>{
  const dropped={dailyWorkRecords:[],journal:[entry(10)]}
  const edited={dailyWorkRecords:[{...row,wageMinor:60000}],journal:[entry(10)]}
  const erased={dailyWorkRecords:[{...row,payments:[]}],journal:[entry(10)]}
  const unproved={dailyWorkRecords:[{...row,settled:true,settlementId:11,payments:[...row.payments,{entryId:11,amountMinor:20000}]}],journal:[entry(10)]}
  for(const next of [dropped,edited,erased,unproved])expect(()=>assertDailyWorkHistoryPreserved(current,next)).toThrow()
 })
 it('يرفض إسقاط التخصيص حتى في حفظ لقطة مباشرة بلا تعارض',()=>{
  const wrap=(state:unknown)=>JSON.stringify({state,version:0})
  expect(()=>newJournalEntries(wrap({...current,dailyWorkRecords:[]}),wrap(current))).toThrow(/سجل الأجر/)
 })
 it('يحفظ التسوية القديمة بلا تخصيص ولا يختلق لها دليلاً',()=>{
  const historical={dailyWorkRecords:[{id:3,workerId:2,wageMinor:50000,settled:true,settlementId:10}],journal:[entry(10)]}
  expect(()=>assertDailyWorkHistoryPreserved(historical,structuredClone(historical))).not.toThrow()
  expect(()=>assertDailyWorkHistoryPreserved(historical,{...historical,dailyWorkRecords:[{...historical.dailyWorkRecords[0],settled:false}]})).toThrow()
 })
})
