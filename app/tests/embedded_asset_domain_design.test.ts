// @vitest-environment node
import { readFileSync } from 'node:fs'
import Database from 'better-sqlite3'
import { describe,expect,it } from 'vitest'
import { importStateTreeDraft } from '../desktop/sqlite/design/state-tree-domain-codec.ts'
import { importEmbeddedAssetDraft,verifyEmbeddedAssetDraft } from '../desktop/sqlite/design/embedded-asset-domain-codec.ts'
function memory(){const db=new Database(':memory:');db.pragma('foreign_keys=ON');for(const name of ['state-tree-domain.sql','embedded-asset-domain.sql'])db.exec(readFileSync(new URL(`../desktop/sqlite/design/${name}`,import.meta.url),'utf8'));return db}
const raw={'shopsys-data':JSON.stringify({state:{documentFiles:[{dataUrl:'data:application/pdf;base64,AQID'}],patientAttachments:[{dataUrl:'data:text/plain,%41%42%00'}],nested:{signature:'data:image/png;base64,BAUG'}}}),'shopsys-app':JSON.stringify({state:{printAssets:[{dataUrl:'data:image/png;base64,AQID'}]}})}
describe('جرد المرفقات المضمنة في ذاكرة معزولة',()=>{
 it('يفك الحمولة ويربطها بالعقدة الأصلية دون حذف البيانات المضمنة',()=>{
  const db=memory();try{importStateTreeDraft(db,raw);importEmbeddedAssetDraft(db);verifyEmbeddedAssetDraft(db)
   const rows=db.prepare('SELECT encoding,hex(content) content FROM domain_embedded_assets ORDER BY id').all();expect(rows).toEqual([{encoding:'base64',content:'010203'},{encoding:'percent',content:'414200'},{encoding:'base64',content:'040506'},{encoding:'base64',content:'010203'}]);expect(db.prepare('SELECT COUNT(*) n FROM domain_embedded_asset_refs').get()).toEqual({n:4})
  }finally{db.close()}
 })
 it('يكشف فقد المرجع أو تغيير محتوى المرفق أو تسجيلاً إضافياً',()=>{
  for(const sql of ["DELETE FROM domain_embedded_asset_refs WHERE asset_id=1","UPDATE domain_embedded_assets SET content=x'FF' WHERE id=1","INSERT INTO domain_embedded_assets(id,metadata_utf16,encoding,content) VALUES(999,x'', 'percent',x'')"]){const db=memory();try{importStateTreeDraft(db,raw);importEmbeddedAssetDraft(db);db.exec(sql);expect(()=>verifyEmbeddedAssetDraft(db)).toThrow()}finally{db.close()}}
 })
 it('يرفض مرفقاً مشوهاً أو تمثيلاً ملتبساً ويتراجع عن جرده كله',()=>{
  for(const invalid of ['data:image/png;base64,AQ=','data:image/png;base64,%C1QID','data:text/plain,%GG','data:image/png;base64,AB==']){
   const db=memory();try{importStateTreeDraft(db,{'shopsys-data':JSON.stringify({state:{a:'data:image/png;base64,AQID',b:invalid}}),'shopsys-app':'{"state":{}}'});expect(()=>importEmbeddedAssetDraft(db)).toThrow();expect(db.prepare('SELECT COUNT(*) n FROM domain_embedded_assets').get()).toEqual({n:0})}finally{db.close()}
  }
 })
})
