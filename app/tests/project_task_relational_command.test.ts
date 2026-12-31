// @vitest-environment node
import { describe,expect,it } from 'vitest'
import { detectProjectTaskProgressCommand } from '../desktop/sqlite/projectTaskCommand.ts'
const wrap=(tasks:unknown[],extra:Record<string,unknown>={})=>JSON.stringify({version:1,state:{projectTasks:tasks,...extra}})
const task={id:1,projectId:2,nameAr:'مهمة',startDate:'2026-01-01',endDate:'2026-02-01',progressPercent:20,status:'in_progress',boqItemId:null}
describe('تحديد أمر تقدم مهمة مستقل',()=>{
 it('يحدد تغيير نسبة وحالة مهمة واحدة فقط',()=>{
  expect(detectProjectTaskProgressCommand(wrap([task]),wrap([{...task,progressPercent:100,status:'done'}]))).toEqual({id:1,position:0,projectId:2,previous:20,progress:100,oldStatus:'in_progress',status:'done'})
 })
 it('يعيد المسار المحافظ عند فرق إضافي أو تراجع أو حالة أو JSON غير صالح',()=>{
  expect(detectProjectTaskProgressCommand(wrap([task]),wrap([{...task,nameAr:'آخر',progressPercent:30}]))).toBeNull()
  expect(detectProjectTaskProgressCommand(wrap([task]),wrap([{...task,progressPercent:10}]))).toBeNull()
  expect(detectProjectTaskProgressCommand(wrap([task]),wrap([{...task,progressPercent:100,status:'pending'}]))).toBeNull()
  expect(detectProjectTaskProgressCommand(wrap([task]),wrap([{...task,progressPercent:30}],{other:1}))).toBeNull()
  const {id,...remaining}=task
  expect(detectProjectTaskProgressCommand(wrap([task]),wrap([{...remaining,id,progressPercent:30}]))).toBeNull()
  expect(detectProjectTaskProgressCommand(JSON.stringify({version:1,state:{projectTasks:[task],metadata:{a:1,b:2}}}),JSON.stringify({version:1,state:{projectTasks:[{...task,progressPercent:30}],metadata:{b:2,a:1}}}))).toBeNull()
  expect(detectProjectTaskProgressCommand(wrap([task]),'{"state":{"projectTasks":[],"projectTasks":[]}}')).toBeNull()
 })
})
