/** تجربة معزولة للمخزون والمشتريات. لا تبدّل مصدر الحقيقة أو تحفظ على قاعدة العميل. */
import { statSync } from 'node:fs'
import type Database from 'better-sqlite3'
type RecordValue = Record<string, unknown>
type SqlValue = number | string | null
const isRecord = (value: unknown): value is RecordValue => value !== null && typeof value === 'object' && !Array.isArray(value)
const int = (value: unknown, name: string): number => { if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw new Error(`عدد غير صالح في ${name}`); return value }
const optInt = (value: unknown, name: string): number | null => value == null ? null : int(value,name)
const text = (value: unknown, name: string): string => { if (typeof value !== 'string') throw new Error(`نص غير صالح في ${name}`); return value }
const optText = (value: unknown, name: string): string | null => value == null ? null : text(value,name)
const quantity = (value: unknown, name: string): number | null => { if (value == null) return null; if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`كمية غير صالحة في ${name}`); return value }
type Spec = {source: string; table: string; columns: string[]; project: (row: RecordValue) => SqlValue[]}
const SPECS: Spec[] = [
 {source:'warehouses',table:'trial_warehouses',columns:['id','branch_id','name_ar'],project:r=>[int(r.id,'warehouse.id'),optInt(r.branchId,'warehouse.branchId'),text(r.nameAr,'warehouse.nameAr')]},
 {source:'items',table:'trial_items',columns:['id','branch_id','warehouse_id','name_ar','sku','cost_minor','price_minor','stock_qty'],project:r=>[int(r.id,'item.id'),optInt(r.branchId,'item.branchId'),optInt(r.warehouseId,'item.warehouseId'),text(r.nameAr,'item.nameAr'),optText(r.sku,'item.sku'),optInt(r.costMinor,'item.costMinor'),optInt(r.priceMinor,'item.priceMinor'),quantity(r.stockQty,'item.stockQty')]},
 {source:'suppliers',table:'trial_suppliers',columns:['id','branch_id','name_ar'],project:r=>[int(r.id,'supplier.id'),optInt(r.branchId,'supplier.branchId'),text(r.nameAr,'supplier.nameAr')]},
 {source:'purchases',table:'trial_purchases',columns:['id','branch_id','supplier_id','warehouse_id','invoice_number','purchase_date','total_minor'],project:r=>[int(r.id,'purchase.id'),optInt(r.branchId,'purchase.branchId'),optInt(r.supplierId,'purchase.supplierId'),optInt(r.warehouseId,'purchase.warehouseId'),optText(r.invoiceNumber,'purchase.invoiceNumber'),text(r.date,'purchase.date'),optInt(r.grandTotalMinor,'purchase.grandTotalMinor')]},
 {source:'stockMoves',table:'trial_stock_moves',columns:['id','branch_id','item_id','move_date','quantity_delta'],project:r=>[int(r.id,'move.id'),optInt(r.branchId,'move.branchId'),optInt(r.itemId,'move.itemId'),text(r.date,'move.date'),quantity(r.qtyDelta,'move.qtyDelta')]},
]
const lineProject = (r: RecordValue): SqlValue[] => [optInt(r.itemId,'purchaseLine.itemId'),optInt(r.warehouseId,'purchaseLine.warehouseId'),quantity(r.qty,'purchaseLine.qty'),optInt(r.unitPriceMinor,'purchaseLine.unitPriceMinor')]
function stateFrom(source: Database.Database): RecordValue {
 const row=source.prepare("SELECT payload_json FROM snapshots WHERE store_name='shopsys-data'").get() as {payload_json:string|null}|undefined
 if(!row?.payload_json) throw new Error('لقطة البيانات مفقودة')
 let parsed:unknown;try{parsed=JSON.parse(row.payload_json)}catch{throw new Error('لقطة البيانات غير قابلة للتحليل')}
 if(!isRecord(parsed))throw new Error('لقطة البيانات غير صالحة')
 const state=Object.hasOwn(parsed,'state')?parsed.state:parsed
 if(!isRecord(state))throw new Error('حالة البيانات غير صالحة')
 return state
}
function rows(state:RecordValue,name:string):RecordValue[]{const value=state[name];if(!Array.isArray(value)||!value.every(isRecord))throw new Error(`مجموعة ${name} غير صالحة`);return value}
function assertSeparate(source:Database.Database,target:Database.Database):void{
 if(source===target||!source.readonly||target.readonly)throw new Error('يلزم مصدر للقراءة فقط وهدف منفصل')
 const path=(db:Database.Database)=>(db.pragma('database_list') as {name:string;file:string}[]).find(x=>x.name==='main')?.file
 const a=path(source),b=path(target);if(a&&b){const x=statSync(a),y=statSync(b);if(x.dev===y.dev&&x.ino===y.ino)throw new Error('المصدر والهدف هما الملف نفسه')}
}
export interface InventoryTrialResult {warehouses:number;items:number;suppliers:number;purchases:number;purchaseLines:number;stockMoves:number;missingItemWarehouses:number;missingPurchaseSuppliers:number;cashSupplierReferences:number;missingPurchaseWarehouses:number;missingLineItems:number;missingLineWarehouses:number;missingStockItems:number}
/** يحفظ كل المجالات في معاملة واحدة ويبلّغ الروابط غير الموجودة بلا اختلاق بيانات. */
export function buildInventoryTrial(source:Database.Database,target:Database.Database):InventoryTrialResult{
 assertSeparate(source,target)
 if(target.prepare("SELECT 1 FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' LIMIT 1").get())throw new Error('قاعدة الهدف ليست فارغة')
 target.pragma('foreign_keys = ON')
 return source.transaction(()=>{const state=stateFrom(source);return target.transaction(()=>{
  target.exec(`
   CREATE TABLE trial_warehouses(position INTEGER PRIMARY KEY,id INTEGER NOT NULL UNIQUE,branch_id INTEGER,name_ar TEXT NOT NULL,payload_json TEXT NOT NULL);
   CREATE TABLE trial_items(position INTEGER PRIMARY KEY,id INTEGER NOT NULL UNIQUE,branch_id INTEGER,warehouse_id INTEGER,name_ar TEXT NOT NULL,sku TEXT,cost_minor INTEGER,price_minor INTEGER,stock_qty REAL,payload_json TEXT NOT NULL);
   CREATE TABLE trial_suppliers(position INTEGER PRIMARY KEY,id INTEGER NOT NULL UNIQUE,branch_id INTEGER,name_ar TEXT NOT NULL,payload_json TEXT NOT NULL);
   CREATE TABLE trial_purchases(position INTEGER PRIMARY KEY,id INTEGER NOT NULL UNIQUE,branch_id INTEGER,supplier_id INTEGER,warehouse_id INTEGER,invoice_number TEXT,purchase_date TEXT NOT NULL,total_minor INTEGER,payload_json TEXT NOT NULL);
   CREATE TABLE trial_purchase_lines(purchase_position INTEGER NOT NULL REFERENCES trial_purchases(position),position INTEGER NOT NULL,item_id INTEGER,warehouse_id INTEGER,quantity REAL,unit_price_minor INTEGER,payload_json TEXT NOT NULL,PRIMARY KEY(purchase_position,position));
   CREATE TABLE trial_stock_moves(position INTEGER PRIMARY KEY,id INTEGER NOT NULL UNIQUE,branch_id INTEGER,item_id INTEGER,move_date TEXT NOT NULL,quantity_delta REAL,payload_json TEXT NOT NULL);
   CREATE INDEX trial_purchase_branch_date ON trial_purchases(branch_id,purchase_date);
   CREATE INDEX trial_stock_item_date ON trial_stock_moves(item_id,move_date);
  `)
  const counts:Record<string,number>={}
  for(const spec of SPECS){const sourceRows=rows(state,spec.source);counts[spec.source]=sourceRows.length;const cols=['position',...spec.columns,'payload_json'];const put=target.prepare(`INSERT INTO ${spec.table}(${cols.join(',')}) VALUES(${cols.map(()=>'?').join(',')})`);sourceRows.forEach((row,i)=>put.run(i,...spec.project(row),JSON.stringify(row)))}
  const putLine=target.prepare('INSERT INTO trial_purchase_lines VALUES (?,?,?,?,?,?,?)');let lineCount=0
  rows(state,'purchases').forEach((p,i)=>{if(!Array.isArray(p.lines)||!p.lines.every(isRecord))throw new Error('أسطر المشتريات غير صالحة');p.lines.forEach((line:RecordValue,j:number)=>{putLine.run(i,j,...lineProject(line),JSON.stringify(line));lineCount++})})
  verifyInventoryTrial(source,target)
  const count=(sql:string)=>(target.prepare(sql).get() as {n:number}).n
  return {warehouses:counts.warehouses,items:counts.items,suppliers:counts.suppliers,purchases:counts.purchases,purchaseLines:lineCount,stockMoves:counts.stockMoves,
   missingItemWarehouses:count('SELECT COUNT(*) n FROM trial_items i LEFT JOIN trial_warehouses w ON i.warehouse_id=w.id WHERE i.warehouse_id IS NOT NULL AND w.id IS NULL'),
   missingPurchaseSuppliers:count('SELECT COUNT(*) n FROM trial_purchases p LEFT JOIN trial_suppliers s ON p.supplier_id=s.id WHERE p.supplier_id IS NOT NULL AND p.supplier_id<>0 AND s.id IS NULL'),
   cashSupplierReferences:count('SELECT COUNT(*) n FROM trial_purchases WHERE supplier_id=0'),
   missingPurchaseWarehouses:count('SELECT COUNT(*) n FROM trial_purchases p LEFT JOIN trial_warehouses w ON p.warehouse_id=w.id WHERE p.warehouse_id IS NOT NULL AND w.id IS NULL'),
   missingLineItems:count('SELECT COUNT(*) n FROM trial_purchase_lines l LEFT JOIN trial_items i ON l.item_id=i.id WHERE l.item_id IS NOT NULL AND i.id IS NULL'),
   missingLineWarehouses:count('SELECT COUNT(*) n FROM trial_purchase_lines l LEFT JOIN trial_warehouses w ON l.warehouse_id=w.id WHERE l.warehouse_id IS NOT NULL AND w.id IS NULL'),
   missingStockItems:count('SELECT COUNT(*) n FROM trial_stock_moves m LEFT JOIN trial_items i ON m.item_id=i.id WHERE m.item_id IS NOT NULL AND i.id IS NULL')}
 })()})()
}
/** المقارنة تشمل السجل الكامل وأعمدته وترتيبه وأسطر المستندات، وليست مراجعة لقيمة المخزون. */
export function verifyInventoryTrial(source:Database.Database,target:Database.Database):void{
 const state=stateFrom(source)
 for(const spec of SPECS){const expected=rows(state,spec.source),actual=target.prepare(`SELECT position,${spec.columns.join(',')},payload_json FROM ${spec.table} ORDER BY position`).all() as RecordValue[];if(expected.length!==actual.length)throw new Error(`عدد ${spec.source} غير متطابق`);expected.forEach((r,i)=>{const values=spec.project(r),found=actual[i];if(found.position!==i||found.payload_json!==JSON.stringify(r)||spec.columns.some((col,j)=>found[col]!==values[j]))throw new Error(`سجل ${spec.source} غير متطابق`)})}
 const read=target.prepare('SELECT position,item_id,warehouse_id,quantity,unit_price_minor,payload_json FROM trial_purchase_lines WHERE purchase_position=? ORDER BY position');let count=0
 rows(state,'purchases').forEach((p,i)=>{if(!Array.isArray(p.lines)||!p.lines.every(isRecord))throw new Error('أسطر المشتريات غير صالحة');const actual=read.all(i) as RecordValue[];if(actual.length!==p.lines.length)throw new Error('عدد أسطر المشتريات غير متطابق');p.lines.forEach((line:RecordValue,j:number)=>{const found=actual[j], [item,warehouse,qty,price]=lineProject(line);if(found.position!==j||found.item_id!==item||found.warehouse_id!==warehouse||found.quantity!==qty||found.unit_price_minor!==price||found.payload_json!==JSON.stringify(line))throw new Error('سطر مشتريات غير متطابق');count++})})
 const actual=target.prepare('SELECT COUNT(*) n FROM trial_purchase_lines').get() as {n:number};if(actual.n!==count||(target.pragma('foreign_key_check') as unknown[]).length)throw new Error('أسطر مشتريات يتيمة')
}
