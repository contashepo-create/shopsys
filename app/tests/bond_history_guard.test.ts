import { describe,expect,it } from 'vitest'
import { assertBondHistoryPreserved } from '../src/core/bondHistoryGuard.ts'
const bond={id:1,projectId:null,bondNumber:'B-1',type:'performance',beneficiary:'جهة',amountMinor:100000,marginMinor:10000,feesMinor:500,bank:'1102',issueDate:'2026-01-01',expiryDate:'2027-01-01',status:'active',issueEntryId:4,settleEntryId:null}
const settlement={id:5,sourceType:'bond_settle',sourceId:1,reversedByEntryId:null,lines:[{accountCode:'1102',debit:10000,credit:0},{accountCode:'1109',debit:0,credit:10000}]}
const state=(bonds:unknown[],journal:unknown[]=[]):Record<string,unknown>=>({bonds,journal})
describe('حماية تاريخ خطابات الضمان',()=>{
 it('يسمح بتعديل البيانات الإدارية والتسوية المثبتة',()=>{
  expect(()=>assertBondHistoryPreserved(state([bond]),state([{...bond,beneficiary:'جهة أخرى'}]))).not.toThrow()
  expect(()=>assertBondHistoryPreserved(state([bond]),state([{...bond,status:'released',settleEntryId:5}],[settlement]))).not.toThrow()
  const feeOnly={...bond,marginMinor:0}
  expect(()=>assertBondHistoryPreserved(state([feeOnly]),state([{...feeOnly,status:'released'}]))).not.toThrow()
 })
 it('يرفض إسقاط الخطاب أو تغيير مبلغ الإصدار أو إسقاط دليل التسوية',()=>{
  expect(()=>assertBondHistoryPreserved(state([bond]),state([]))).toThrow(/تسقط/)
  expect(()=>assertBondHistoryPreserved(state([bond]),state([{...bond,amountMinor:1}]))).toThrow(/أساس إصدار/)
  expect(()=>assertBondHistoryPreserved(state([bond]),state([{...bond,status:'released',settleEntryId:5}],[]))).toThrow(/قيد تسوية/)
  expect(()=>assertBondHistoryPreserved(state([bond]),state([{...bond,status:'released',settleEntryId:5}],[{...settlement,lines:[{accountCode:'1102',debit:1,credit:0},{accountCode:'1109',debit:0,credit:1}]}]))).toThrow(/مبلغ/)
  const paid={...bond,status:'released',settleEntryId:5}
  expect(()=>assertBondHistoryPreserved(state([paid],[settlement]),state([{...paid,status:'active',settleEntryId:null}],[settlement]))).toThrow(/مسوّى/)
 })
})
