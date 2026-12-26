/** مطابقة إضافية مستقلة للرصيد والمراجع ضمن تجربة المخطط في الذاكرة. */
import type Database from 'better-sqlite3'
type Obj=Record<string,unknown>
const obj=(v:unknown):v is Obj=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const array=(v:unknown,name:string):Obj[]=>{if(!Array.isArray(v)||!v.every(obj))throw new Error(`مجموعة التحقق غير صالحة: ${name}`);return v}
function money(v:unknown):bigint{if(typeof v!=='number'||!Number.isSafeInteger(v))throw new Error('قيمة مالية غير آمنة في التحقق');return BigInt(v)}
/** يطابق الأعداد وسطور القيود وكميات الأصناف، ولا يدّعي معالجة التاريخ غير المتوازن. */
export function verifyUnifiedMigrationEvidence(db:Database.Database, data:Obj, app:Obj):void {
 if(db.name!==':memory:'||db.readonly||db.pragma('foreign_keys',{simple:true})!==1)throw new Error('التحقق التجريبي يتطلب قاعدة ذاكرة مستقلة')
 const lists=[['branches','domain_branches'],['warehouses','domain_warehouses'],['customers','domain_customers'],['suppliers','domain_suppliers'],['items','domain_items'],['projects','domain_projects'],['sales','domain_sales'],['purchases','domain_purchases'],['journal','domain_journal_entries'],['stockMoves','domain_stock_moves'],['batches','domain_stock_batches'],['serials','domain_serial_units'],['variantStocks','domain_variant_stock']] as const
 for(const [name,table] of lists){const count=(db.prepare(`SELECT count(*) n FROM ${table}`).get() as {n:number}).n;if(count!==array(data[name],name).length)throw new Error(`اختلاف عدد ${name}`)}
 if((db.prepare('SELECT count(*) n FROM domain_fiscal_years').get() as {n:number}).n!==array(app.fiscalYears,'fiscalYears').length)throw new Error('اختلاف عدد السنوات المالية')
 const sourceLines=array(data.journal,'journal').flatMap(entry=>array(entry.lines,'journal.lines'))
 const targetLines=db.prepare('SELECT debit,credit FROM domain_journal_lines ORDER BY entry_id,position').all() as {debit:number;credit:number}[]
 if(sourceLines.length!==targetLines.length)throw new Error('اختلاف عدد سطور القيود')
 const totals=(lines:readonly Obj[])=>lines.reduce<{debit:bigint;credit:bigint}>((a,row)=>({debit:a.debit+money(row.debit),credit:a.credit+money(row.credit)}),{debit:0n,credit:0n})
 const source=totals(sourceLines),target=totals(targetLines)
 if(source.debit!==target.debit||source.credit!==target.credit)throw new Error('اختلاف مجاميع المدين أو الدائن')
 const stocks=db.prepare('SELECT id,stock_qty FROM domain_items').all() as {id:number;stock_qty:number|null}[]
 const stockById=new Map(stocks.map(x=>[x.id,x.stock_qty]))
 for(const item of array(data.items,'items')){
  if(typeof item.id!=='number'||!stockById.has(item.id))throw new Error('مرجع صنف مفقود')
  const qty=Object.hasOwn(item,'stockQty')?item.stockQty:null
  if(qty!==stockById.get(item.id))throw new Error('اختلاف كمية مخزون صنف')
 }
 if((db.pragma('foreign_key_check') as unknown[]).length)throw new Error('مراجع المخطط غير متطابقة')
}
