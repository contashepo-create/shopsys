import { assertDomainReadContext } from './domain-read-context.ts'
/** فهارس تجريبية لبعض المستندات والصلاحيات والضرائب فوق شجرة المصدر في الذاكرة. */
import type Database from 'better-sqlite3'
import { isDeepStrictEqual } from 'node:util'
import { exportStateTreeDraft } from './state-tree-domain-codec.ts'
type Row=Record<string,unknown>
type Store='shopsys-data'|'shopsys-app'
type TreeNode={id:number;position:number}
type Spec={store:Store;key:string;table:string;columns:string[];values:(row:Row)=>unknown[];array:boolean}
const object=(x:unknown):x is Row=>x!==null&&typeof x==='object'&&!Array.isArray(x)
const i=(x:unknown):number=>{if(typeof x!=='number'||!Number.isSafeInteger(x))throw new Error('معرّف أو مبلغ غير صالح في فهرس التصميم');return x}
const ni=(x:unknown):number|null=>x===null||x===undefined?null:i(x)
const t=(x:unknown):Buffer=>{if(typeof x!=='string')throw new Error('نص غير صالح في فهرس التصميم');return Buffer.from(x,'utf16le')}
const b=(x:unknown):number=>{if(typeof x!=='boolean')throw new Error('قيمة منطقية غير صالحة في فهرس التصميم');return x?1:0}
const specs:Spec[]=[
 {store:'shopsys-data',key:'rentalInvoices',table:'domain_rental_invoice_index',columns:['record_id','invoice_number_utf16','contract_id','date_utf16','net_minor','vat_minor','total_minor','journal_entry_id'],array:true,values:r=>[i(r.id),t(r.invoiceNumber),i(r.contractId),t(r.date),i(r.netMinor),i(r.vatMinor),i(r.totalMinor),i(r.journalEntryId)]},
 {store:'shopsys-data',key:'quotations',table:'domain_quotation_index',columns:['record_id','quote_number_utf16','kind_utf16','status_utf16','client_id','project_id','branch_id','date_utf16','valid_until_utf16'],array:true,values:r=>[i(r.id),t(r.quoteNumber),t(r.kind),t(r.status),ni(r.clientId),ni(r.projectId),ni(r.branchId),t(r.date),t(r.validUntil)]},
 {store:'shopsys-data',key:'appUsers',table:'domain_app_user_index',columns:['record_id','name_utf16','role_id_utf16','active','branch_id'],array:true,values:r=>[i(r.id),t(r.nameAr),t(r.roleId),b(r.active),ni(r.branchId)]},
 {store:'shopsys-data',key:'customRoles',table:'domain_custom_role_index',columns:['role_id_utf16','name_utf16','branch_id'],array:true,values:r=>[t(r.id),t(r.nameAr),ni(r.branchId)]},
 ...(['einvoice','baseEinvoice'] as const).map(key=>({store:'shopsys-app' as const,key,table:'domain_tax_config_index',columns:['enabled','tax_number_utf16','address_utf16','print_qr'],array:false,values:(r:Row)=>[b(r.enabled),t(r.taxNumber),t(r.address),b(r.printZatcaQr)]})),
]
function isolated(db:Database.Database):void{if(db.name!==':memory:'||db.readonly||db.pragma('foreign_keys',{simple:true})!==1)throw new Error('يتطلب التصميم قاعدة ذاكرة مستقلة ومفاتيح خارجية مفعلة')}
function fieldNode(db:Database.Database,store:Store,key:string):TreeNode{
 const row=db.prepare(`SELECT field.id,field.position FROM domain_state_tree_nodes root JOIN domain_state_tree_nodes state ON state.store=root.store AND state.parent_id=root.id JOIN domain_state_tree_nodes field ON field.store=state.store AND field.parent_id=state.id WHERE root.store=? AND root.parent_id IS NULL AND state.key_utf16=? AND field.key_utf16=?`).get(store,Buffer.from('state','utf16le'),Buffer.from(key,'utf16le')) as TreeNode|undefined
 if(!row)throw new Error(`حقل مطلوب غير متوفر لفهرس التصميم: ${key}`);return row
}
function calculate(db:Database.Database):Map<string,unknown[][]>{
 const tree=exportStateTreeDraft(db),result=new Map<string,unknown[][]>()
 for(const spec of specs){
  const root=tree[spec.store];if(!object(root)||!object(root.state))throw new Error('حالة اللقطة غير صالحة')
  const value=root.state[spec.key],node=fieldNode(db,spec.store,spec.key)
  if(spec.array){
   if(!Array.isArray(value)||!value.every(object))throw new Error(`مجموعة غير صالحة في فهرس التصميم: ${spec.key}`)
   const nodes=db.prepare('SELECT id,position FROM domain_state_tree_nodes WHERE store=? AND parent_id=? ORDER BY position').all(spec.store,node.id) as TreeNode[]
   if(nodes.length!==value.length)throw new Error('عدد السجلات غير مطابق للشجرة')
   result.set(spec.key,value.map((row,index)=>{if(nodes[index].position!==index)throw new Error('ترتيب السجلات غير صالح');return [nodes[index].id,spec.store,index,...spec.values(row as Row)]}))
  }else{
   if(!object(value))throw new Error(`إعداد غير صالح في فهرس التصميم: ${spec.key}`)
   result.set(spec.key,[[node.id,spec.store,spec.key,...spec.values(value)]])
  }
 }
 return result
}
export function importBusinessAccessDraft(db:Database.Database):void{
 isolated(db);db.transaction(()=>{
  for(const table of new Set(specs.map(spec=>spec.table)))if((db.prepare(`SELECT COUNT(*) n FROM ${table}`).get() as {n:number}).n!==0)throw new Error('هدف فهرس التصميم ليس فارغاً')
  const rows=calculate(db)
  for(const spec of specs){const columns=['node_id','store',spec.array?'position':'field_name',...spec.columns],insert=db.prepare(`INSERT INTO ${spec.table} (${columns.join(',')}) VALUES (${columns.map(()=>'?').join(',')})`);for(const row of rows.get(spec.key)??[])insert.run(...row)}
  verifyBusinessAccessDraft(db)
 })()
}
export function verifyBusinessAccessDraft(db:Database.Database):void{
 assertDomainReadContext(db);db.transaction(()=>{
  const expected=calculate(db)
  for(const spec of specs){const columns=['node_id','store',spec.array?'position':'field_name',...spec.columns],where=spec.array?'':' WHERE field_name=?',stmt=db.prepare(`SELECT ${columns.join(',')} FROM ${spec.table}${where} ORDER BY node_id`).raw(),actual=spec.array?stmt.all():stmt.all(spec.key)
   if(!isDeepStrictEqual(actual,expected.get(spec.key)))throw new Error(`فهرس التصميم لا يطابق المصدر: ${spec.key}`)
  }
 })()
}
