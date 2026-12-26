// @vitest-environment node
import { readFileSync } from 'node:fs'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
const core = readFileSync(new URL('../desktop/sqlite/design/core-domain-draft.sql',import.meta.url),'utf8')
const inventory = readFileSync(new URL('../desktop/sqlite/design/inventory-domain-draft.sql',import.meta.url),'utf8')
function dbMemory() { const db=new Database(':memory:');db.pragma('foreign_keys=ON');db.exec(core);db.exec(inventory);return db }
const item = `INSERT INTO domain_items(id,position,name_ar,extension_json) VALUES(2,0,'صنف','{}')`
const batch = `INSERT INTO domain_stock_batches(id,position,item_id,warehouse_id,expiry_date,qty,purchase_id,received_at,present_keys_json,extension_json) VALUES(4,0,2,NULL,NULL,1.25,NULL,'2026-01-01','["warehouseId"]','{"legacy":true}')`
const serial = `INSERT INTO domain_serial_units(id,position,item_id,serial,status,purchase_id,batch_id,sale_id,sold_at,warranty_months,received_at,present_keys_json,extension_json) VALUES(6,0,2,'ABCD','in_stock',NULL,NULL,NULL,NULL,12,'2026-01-01','[]','{"expiryLinkEvidence":{"reason":"قديم"}}')`

describe('مسودة دفاتر المخزون — ليست ترحيلاً',()=>{
 it('تحفظ كسور الكمية والدفعة القديمة غير المنسوبة وأدلة السيريال دون اشتراط مساواة الدفاتر برصيد الصنف',()=>{
  const db=dbMemory();try{
   db.transaction(()=>{db.exec(batch);db.exec(serial);db.exec(`INSERT INTO domain_variant_stock(position,item_id,color,size,qty,present_keys_json,extension_json) VALUES(0,2,'أزرق','M',0.5,'[]','{}')`);db.exec(item)})()
   expect(db.prepare('SELECT item_id,warehouse_id,qty,extension_json FROM domain_stock_batches').get()).toEqual({item_id:2,warehouse_id:null,qty:1.25,extension_json:'{"legacy":true}'})
   expect(db.prepare('SELECT batch_id,extension_json FROM domain_serial_units').get()).toEqual({batch_id:null,extension_json:'{"expiryLinkEvidence":{"reason":"قديم"}}'})
   expect(db.pragma('foreign_key_check')).toEqual([])
  }finally{db.close()}
 })
 it('تتراجع عن الدفاتر إذا فقد الصنف أو المخزن، ولا تخلق ارتباطاً تاريخياً بديلاً',()=>{
  for(const sql of [batch,batch.replace('2,NULL,NULL,1.25','2,999,NULL,1.25')]) {
   const db=dbMemory();try{expect(()=>db.transaction(()=>{if(sql!==batch)db.exec(item);db.exec(sql)})()).toThrow();expect(db.prepare('SELECT COUNT(*) n FROM domain_stock_batches').get()).toEqual({n:0})}finally{db.close()}
  }
 })
 it('لا تستنتج فرادة السيريال أو هوية الدفعة التاريخية قبل حسم قاعدة الترحيل',()=>{
  const db=dbMemory();try{db.exec(item);db.exec(serial);db.exec(serial.replace('VALUES(6,0,','VALUES(7,1,'));expect(db.prepare('SELECT COUNT(*) n FROM domain_serial_units WHERE serial=?').get('ABCD')).toEqual({n:2})}finally{db.close()}
 })
 it('ترفض نوع كمية نصياً وJSON غير صالح دون أن تزعم صحة الأرصدة',()=>{
  const db=dbMemory();try{db.exec(item);expect(()=>db.exec(batch.replace(',1.25,',",'invalid',"))).toThrow();expect(()=>db.exec(batch.replace("'[\"warehouseId\"]'","'{}'"))).toThrow()}finally{db.close()}
 })
})

import { importInventoryDomainDraft, exportInventoryDomainDraft, inventoryDraftKnownFieldGroups } from '../desktop/sqlite/design/inventory-domain-codec.ts'
import ts from 'typescript'
const state = () => ({
 stockMoves:[{id:1,itemId:2,date:'2026-01-01',qtyDelta:1.25,balanceAfter:1.25,reason:'شراء',docType:'purchase',docId:7,byUser:'مالك',legacy:{present:null}}],
 batches:[{id:4,itemId:2,expiryDate:null,qty:1.25,purchaseId:null,receivedAt:'2026-01-01',lotNumber:null,unknown:[1,{x:2}]},{id:5,itemId:2,warehouseId:null,expiryDate:'2027-01-01',qty:0.5,purchaseId:0,receivedAt:'2026-01-02'}],
 serials:[{id:6,itemId:2,serial:'ABCD',status:'in_stock',purchaseId:null,saleId:null,soldAt:null,warrantyMonths:12,receivedAt:'2026-01-01',expiryBatch:{id:4,legacy:true},expiryLinkEvidence:{reason:'قديم',at:'2026-01-01',by:'مالك'}}],
 variantStocks:[{itemId:2,color:'أزرق',size:'M',qty:0.5,legacy:false},{itemId:2,color:'',size:'L',qty:0}],
})
it('يستعيد الحركات والدفعات والسيريالات والمتغيرات بترتيبها وأدلتها دون تسوية أرصدة',()=>{
 const db=dbMemory(), input=state();try{db.exec(item);importInventoryDomainDraft(db,input);expect(exportInventoryDomainDraft(db)).toEqual(input);expect(db.pragma('foreign_key_check')).toEqual([])}finally{db.close()}
})
it('يرفض فقد آخر سجل أو تبديل الترتيب أو التلاعب بدليل الحقول',()=>{
 for(const sql of ['DELETE FROM domain_stock_batches WHERE id=5','UPDATE domain_variant_stock SET position=4 WHERE position=1',"UPDATE domain_serial_units SET present_keys_json='[]' WHERE id=6", "DELETE FROM domain_inventory_manifest WHERE collection='serials'"]) {
  const db=dbMemory();try{db.exec(item);importInventoryDomainDraft(db,state());db.exec(sql);expect(()=>exportInventoryDomainDraft(db)).toThrow()}finally{db.close()}
 }
})
it('يتراجع عن كل دفاتر المخزون عند مرجع يتيم أو قيمة غير قابلة للتمثيل دون فقد',()=>{
 for(const failure of ['item','infinite','unknown','negative-zero']) {
  const db=dbMemory(), input=state();try{
   db.exec(item)
   if(failure==='item') input.batches[1].itemId=999
   if(failure==='infinite') input.variantStocks[0].qty=Infinity
   if(failure==='unknown') (input.serials[0] as Record<string,unknown>).unknown=Infinity
   if(failure==='negative-zero') input.variantStocks[0].qty=-0
   expect(()=>importInventoryDomainDraft(db,input)).toThrow()
   for(const table of ['domain_stock_moves','domain_stock_batches','domain_serial_units','domain_variant_stock','domain_inventory_manifest']) expect(db.prepare(`SELECT COUNT(*) n FROM ${table}`).get()).toEqual({n:0})
  }finally{db.close()}
 }
})
it('يرفض هدفاً غير فارغ وقاعدة ملفية أو مفاتيح خارجية معطلة',()=>{
 const db=dbMemory();try{db.exec(item);importInventoryDomainDraft(db,state());expect(()=>importInventoryDomainDraft(db,state())).toThrow(/ليس فارغاً/)}finally{db.close()}
 const file=new Database(''), noForeignKeys=new Database(':memory:')
 try{file.pragma('foreign_keys=ON');noForeignKeys.pragma('foreign_keys=OFF');for(const candidate of [file,noForeignKeys]) expect(()=>importInventoryDomainDraft(candidate,state())).toThrow(/قاعدة ذاكرة/)}finally{file.close();noForeignKeys.close()}
})

it('يسجل كل حقل حالي في أنواع المخزون صراحة في عمود أو دليل مركب دون تداخل',()=>{
 const entries=[['stockMoves','../src/core/projectOps.ts','StockMove'],['batches','../src/core/batches.ts','StockBatch'],['serials','../src/core/serials.ts','SerialUnit'],['variantStocks','../src/core/variants.ts','VariantStock']] as const
 const coverage=inventoryDraftKnownFieldGroups()
 for(const [group,path,name] of entries) {
  const file=ts.createSourceFile(path,readFileSync(new URL(path,import.meta.url),'utf8'),ts.ScriptTarget.Latest,true)
  const declaration=file.statements.find(node=>ts.isInterfaceDeclaration(node) && node.name.text===name)
  if(!declaration || !ts.isInterfaceDeclaration(declaration)) throw new Error(`واجهة مفقودة: ${name}`)
  const keys=declaration.members.map(member=>{if(!ts.isPropertySignature(member) || !ts.isIdentifier(member.name)) throw new Error(`حقل غير مدعوم: ${name}`);return member.name.text})
  const mapped=[...coverage[group].columns,...coverage[group].extra]
  expect(new Set(mapped).size).toBe(mapped.length)
  expect(mapped.sort()).toEqual(keys.sort())
 }
})
