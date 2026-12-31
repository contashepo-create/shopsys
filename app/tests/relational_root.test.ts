// @vitest-environment node
import { describe,expect,it } from 'vitest'
import { composeRelationalRoot,splitRelationalRoot } from '../desktop/sqlite/relationalRoot.ts'

describe('تركيب غلاف الحالة من بيانات مجال وحاوية مستقلة',()=>{
 it('يعيد الحقول وترتيبها ومحتوى التاريخ غير المصنف دون شجرة حالة',()=>{
  const root=JSON.parse('{"version":4,"state":{"legacy":{"nested":[1,null]},"projects":[{"id":1}],"__proto__":{"safe":true},"journal":[]},"other":"محفوظ"}')
  const parts=splitRelationalRoot(root,['projects','journal'])
  expect(Object.hasOwn(parts.remainder,'projects')).toBe(false)
  const rebuilt=composeRelationalRoot(parts)
  expect(JSON.stringify(rebuilt)).toBe(JSON.stringify(root))
  expect(Object.hasOwn((rebuilt.state as object),'__proto__')).toBe(true)
 })
 it('يرفض الدليل المكرر أو تداخل ملكية الحقول أو فقدها',()=>{
  const root={state:{legacy:'قديم',projects:[{id:1}]},version:1}
  const parts=splitRelationalRoot(root,['projects'])
  expect(()=>composeRelationalRoot({...parts,stateKeys:['projects','projects']})).toThrow(/ترتيب/)
  expect(()=>composeRelationalRoot({...parts,remainder:{...parts.remainder,projects:[]}})).toThrow(/ملكية/)
  expect(()=>composeRelationalRoot({...parts,collections:{}})).toThrow(/ملكية/)
  expect(()=>splitRelationalRoot(root,['missing'])).toThrow(/غير مكتملة/)
 })
})
