import { assertDomainReadContext } from './domain-read-context.ts'
/** تصنيف تجريبي لحقول الحالة في الذاكرة؛ لا يعد مخططاً نهائياً ولا صلاحية وصول. */
import source from './domain-ownership-draft.json' with { type: 'json' }
import type Database from 'better-sqlite3'
type Store='shopsys-data'|'shopsys-app'
type Field={id:number;store:Store;key_utf16:Buffer}
type Owner=Field & {node_id:number;field_key_utf16:Buffer;responsibility:string;known:number}
const stores:Store[]=['shopsys-data','shopsys-app']
function isolated(db:Database.Database):void{if(db.name!==':memory:'||db.readonly||db.pragma('foreign_keys',{simple:true})!==1)throw new Error('يتطلب التصميم قاعدة ذاكرة مستقلة ومفاتيح خارجية مفعلة')}
function utf16(blob:unknown):string{if(!Buffer.isBuffer(blob)||blob.length%2!==0)throw new Error('مفتاح حالة غير صالح');return blob.toString('utf16le')}
function registry():Record<Store,Map<string,string>>{
 if(!source||typeof source!=='object'||Array.isArray(source))throw new Error('سجل مسؤوليات غير صالح')
 const result={} as Record<Store,Map<string,string>>
 for(const store of stores){
  const section=(source as Record<string,unknown>)[store];if(!section||typeof section!=='object'||Array.isArray(section))throw new Error('سجل مسؤوليات مفقود')
  const groups=new Map<string,string>()
  for(const [group,keys] of Object.entries(section)){if(typeof keys!=='string'||!group||group==='legacy-unclassified')throw new Error('مجموعة مسؤولية غير صالحة');for(const key of keys.split(/\s+/).filter(Boolean)){if(groups.has(key))throw new Error('مسؤولية حقل مكررة');groups.set(key,group)}}
  result[store]=groups
 }
 return result
}
function fields(db:Database.Database):Field[]{
 const result:Field[]=[]
 for(const store of stores){
  const root=db.prepare('SELECT id FROM domain_state_tree_nodes WHERE store=? AND parent_id IS NULL AND kind=\'object\'').get(store) as {id:number}|undefined
  if(!root)throw new Error('جذر اللقطة مفقود')
  const state=db.prepare('SELECT id FROM domain_state_tree_nodes WHERE store=? AND parent_id=? AND key_utf16=? AND kind=\'object\'').get(store,root.id,Buffer.from('state','utf16le')) as {id:number}|undefined
  if(!state)throw new Error('حالة المخزن مفقودة')
  const rows=db.prepare('SELECT id,store,key_utf16 FROM domain_state_tree_nodes WHERE store=? AND parent_id=? ORDER BY id').all(store,state.id) as Field[]
  for(const row of rows){if(!Buffer.isBuffer(row.key_utf16))throw new Error('مفتاح حالة مفقود');result.push(row)}
 }
 return result.sort((a,b)=>a.id-b.id)
}
/** يصنف جميع الحقول الحاضرة دون حذف غير المعروف، ويُعلِم غير المعروف للمراجعة. */
export function importOwnershipDraft(db:Database.Database):void{
 isolated(db);db.transaction(()=>{
  if((db.prepare('SELECT COUNT(*) n FROM domain_state_field_ownership').get() as {n:number}).n!==0)throw new Error('هدف الملكية ليس فارغاً')
  const map=registry(),insert=db.prepare('INSERT INTO domain_state_field_ownership(store,node_id,field_key_utf16,responsibility,known) VALUES(?,?,?,?,?)')
  for(const field of fields(db)){const owner=map[field.store].get(utf16(field.key_utf16));insert.run(field.store,field.id,field.key_utf16,owner??'legacy-unclassified',owner?1:0)}
  verifyOwnershipDraft(db)
 })()
}
export function verifyOwnershipDraft(db:Database.Database):void{
 assertDomainReadContext(db);db.transaction(()=>{
  const source=fields(db),map=registry(),owners=db.prepare('SELECT store,node_id,field_key_utf16,responsibility,known FROM domain_state_field_ownership ORDER BY node_id').all() as Owner[]
  if(source.length!==owners.length)throw new Error('عدد حقول الملكية لا يطابق الحالة')
  for(let i=0;i<source.length;i++){
   const field=source[i],owner=owners[i],group=map[field.store].get(utf16(field.key_utf16))
   if(owner.store!==field.store||owner.node_id!==field.id||!Buffer.isBuffer(owner.field_key_utf16)||!owner.field_key_utf16.equals(field.key_utf16)||owner.responsibility!==(group??'legacy-unclassified')||owner.known!==(group?1:0))throw new Error('مسؤولية حقل لا تطابق الحالة')
  }
 })()
}
