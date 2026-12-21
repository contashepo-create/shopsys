import { describe, expect, it } from 'vitest'
import { assertAttachmentRestorePreserved } from '../src/core/attachmentRestoreGuard.ts'
const patient = { id:1, patientId:9, kind:'xray', name:'خاص', mime:'image/png', dataUrl:'data:image/png;base64,YWJj', notes:'سر' }
const doc = { id:2, documentKind:'sale', documentId:17, name:'فاتورة', mime:'application/pdf', dataUrl:'data:application/pdf;base64,eHl6' }
const local = { patientAttachments:[patient], documentFiles:[doc] }
describe('حارس المرفقات المضمنة عند الاستعادة',()=>{
 it('يقبل المرفقات المحفوظة والإضافات والشكل القديم بلا مجموعة محلية',()=>{
  expect(()=>assertAttachmentRestorePreserved(local,{patientAttachments:[{...patient},{...patient,id:3}],documentFiles:[{...doc}]})).not.toThrow()
  expect(()=>assertAttachmentRestorePreserved({},{})).not.toThrow()
 })
 it.each(['patientAttachments','documentFiles'] as const)('يرفض إسقاط مرفق %s ولا يكشف محتواه',group=>{
  let error:unknown;try{assertAttachmentRestorePreserved(local,{...local,[group]:[]})}catch(e){error=e}
  expect(String(error)).toMatch(/تسقط مرفقاً/);expect(String(error)).not.toContain('base64');expect(String(error)).not.toContain('خاص')
 })
 it.each([{group:'patientAttachments',field:'patientId',value:10},{group:'patientAttachments',field:'mime',value:'image/jpeg'},{group:'patientAttachments',field:'dataUrl',value:'data:image/png;base64,ZGVm'},{group:'documentFiles',field:'documentKind',value:'purchase'},{group:'documentFiles',field:'documentId',value:18},{group:'documentFiles',field:'dataUrl',value:'changed'}] as const)('يرفض تغيير $field في $group',({group,field,value})=>{
  expect(()=>assertAttachmentRestorePreserved(local,{...local,[group]:[{...local[group][0],[field]:value}]})).toThrow(/تغيّر محتوى مرفق أو مرجعه/)
 })
 it('يرفض معرفات مكررة أو ناقصة أو مجموعات تالفة دون إسقاط التاريخ',()=>{
  for(const value of [null,{},[patient,patient],[{...patient,id:0}],[{...patient,id:1.5}],[null]]) expect(()=>assertAttachmentRestorePreserved(local,{...local,patientAttachments:value})).toThrow()
 })
 it('لا يصلح الحقول التاريخية المفقودة ولا يخترع مرفقاً',()=>{
  const legacy={patientAttachments:[{id:1,patientId:9}]}
  expect(()=>assertAttachmentRestorePreserved(legacy,{patientAttachments:[{id:1,patientId:9}]})).not.toThrow()
  expect(()=>assertAttachmentRestorePreserved(legacy,{patientAttachments:[{id:1,patientId:9,dataUrl:'new'}]})).toThrow()
 })
})
