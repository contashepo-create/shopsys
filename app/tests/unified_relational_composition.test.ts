// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { composeVerifiedRelationalState } from '../desktop/sqlite/design/unified-domain-codec.ts'

function fixture() {
 const core=Object.fromEntries(['branches','customers','warehouses','suppliers','items','projects','sales','purchases'].map(key=>[key,[] as Record<string,unknown>[]]))
 const inventory=Object.fromEntries(['stockMoves','batches','serials','variantStocks'].map(key=>[key,[] as Record<string,unknown>[]]))
 const finance=Object.fromEntries(['projectExtracts','projectCosts','retentionReleases','clientAdvances','clientAdvanceRefunds'].map(key=>[key,[] as Record<string,unknown>[]]))
 core.projects=[{id:1,nameAr:'مشروع',extra:{second:2,first:1}}]
 const accounting={journal:[{id:9,lines:[{credit:0,debit:100}]}],fiscalYears:[{id:2,nameAr:'سنة'}]}
 const data={...core,...inventory,...finance,journal:accounting.journal,other:{legacy:'يبقى'}}
 const app={fiscalYears:accounting.fiscalYears,other:'يبقى'}
 // نسخة مستقلة تماثل ترتيب الشجرة القديم، حتى لا يتسبب الترتيب في تغيير ختم الرجوع.
 const tree={'shopsys-data':{state:JSON.parse(JSON.stringify(data))},'shopsys-app':{state:JSON.parse(JSON.stringify(app))}}
 const relational=JSON.parse(JSON.stringify({core,inventory,finance,accounting})) as {core:typeof core;inventory:typeof inventory;finance:typeof finance;accounting:typeof accounting}
 return {tree,relational}
}
describe('تركيب اللقطة من صفوف المجالات المتحققة',()=>{
 it('يحفظ ترتيب وحقول اللقطة ويستخدم بيانات المجال بعد تحقق تام',()=>{
  const {tree,relational}=fixture(),before=JSON.stringify(tree)
  // يحاكي اختلاف ترتيب أعمدة SQL عن ترتيب المفاتيح القديمة مع تطابق القيم.
  relational.core.projects=[{extra:{first:1,second:2},nameAr:'مشروع',id:1}]
  const result=composeVerifiedRelationalState(tree,relational)
  expect(JSON.stringify(result)).toBe(before)
  expect(result['shopsys-data']).toEqual(tree['shopsys-data'])
 })
 it('يستخدم ترتيب المجال عندما يكون محفوظاً في بياناته وليس ترتيب الشجرة',()=>{
  const {tree,relational}=fixture()
  relational.core.projects=[{extra:{first:1,second:2},nameAr:'مشروع',id:1}]
  const result=composeVerifiedRelationalState(tree,{...relational,coreOrderRecorded:true})
  const project=(result['shopsys-data'] as {state:{projects:unknown[]}}).state.projects[0]
  expect(Object.keys(project as object)).toEqual(['extra','nameAr','id'])
 })
 it('يستخدم سجلات اليومية والسندات بترتيب مفاتيحها العلائقي بعد التحقق',()=>{
  const {tree,relational}=fixture()
  const data=tree['shopsys-data'].state as Record<string,unknown>
  data.dailyWorkers=[{id:1,nameAr:'عامل'}];data.dailyWorkRecords=[]
  data.vouchers=[{id:2,amountMinor:100}]
  const result=composeVerifiedRelationalState(tree,{...relational,daily:{dailyWorkers:[{nameAr:'عامل',id:1}],dailyWorkRecords:[]},vouchers:[{amountMinor:100,id:2}]})
  const state=(result['shopsys-data'] as {state:Record<string,unknown>}).state
  expect(Object.keys((state.dailyWorkers as object[])[0])).toEqual(['nameAr','id'])
  expect(Object.keys((state.vouchers as object[])[0])).toEqual(['amountMinor','id'])
 })
 it('يرفض مجموعة ناقصة أو مختلفة قبل تعديل الشجرة',()=>{
  const {tree,relational}=fixture(),before=JSON.stringify(tree)
  delete relational.core.items
  expect(()=>composeVerifiedRelationalState(tree,relational)).toThrow(/غير مكتمل/)
  expect(JSON.stringify(tree)).toBe(before)
  const other=fixture(),old=JSON.stringify(other.tree)
  other.relational.finance.projectCosts=[{id:7}]
  expect(()=>composeVerifiedRelationalState(other.tree,other.relational)).toThrow(/اختلاف/)
  expect(JSON.stringify(other.tree)).toBe(old)
 })
})
