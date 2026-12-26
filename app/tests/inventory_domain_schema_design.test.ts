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
