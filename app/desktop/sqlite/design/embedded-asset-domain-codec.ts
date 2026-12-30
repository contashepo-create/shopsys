import { assertDomainReadContext } from './domain-read-context.ts'
/** جرد تجريبي للـ data URL في الذاكرة؛ لا ينقل ملفات أو يقرأ مسارات الجهاز. */
import type Database from 'better-sqlite3'
type Store='shopsys-data'|'shopsys-app'
type StringNode={id:number;store:Store;text_utf16:Buffer}
type AssetRow=StringNode & {asset_id:number;metadata_utf16:Buffer;encoding:string;content:Buffer}
type Embedded={metadata:Buffer;encoding:'base64'|'percent';bytes:Buffer}
const MAX_TOTAL=64*1024*1024
function isolated(db:Database.Database):void{if(db.name!==':memory:'||db.readonly||db.pragma('foreign_keys',{simple:true})!==1)throw new Error('يتطلب التصميم قاعدة ذاكرة مستقلة ومفاتيح خارجية مفعلة')}
function text(blob:unknown):string{if(!Buffer.isBuffer(blob)||blob.length%2!==0)throw new Error('ترميز المرفق غير صالح');return blob.toString('utf16le')}
/** يقبل ASCII والتهريب المئوي فقط؛ لا يفترض إصلاح التمثيلات الملتبسة. */
function bytesOfAscii(value:string):Buffer{
 const bytes:number[]=[]
 for(let i=0;i<value.length;i++){
  const ch=value.charCodeAt(i)
  if(ch===37){const hex=value.slice(i+1,i+3);if(!/^[0-9a-fA-F]{2}$/.test(hex))throw new Error('تهريب مرفق غير صالح');bytes.push(parseInt(hex,16));i+=2}
  else {if(ch>127||ch<32||ch===127)throw new Error('تمثيل مرفق غير صالح');bytes.push(ch)}
 }
 return Buffer.from(bytes)
}
function parse(value:string):Embedded{
 if(!value.startsWith('data:'))throw new Error('ليس عنوان مرفق مضمن')
 const comma=value.indexOf(',');if(comma<5)throw new Error('عنوان مرفق غير صالح')
 const header=value.slice(5,comma),body=value.slice(comma+1),segments=header.split(';'),base64=segments.at(-1)?.toLowerCase()==='base64'
 const raw=bytesOfAscii(body)
 if(base64){
  if(raw.some(byte=>byte>127))throw new Error('ترميز base64 غير صالح')
  const encoded=raw.toString('ascii')
  if(!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded))throw new Error('ترميز base64 غير صالح')
  const bytes=Buffer.from(encoded,'base64');if(bytes.toString('base64')!==encoded)throw new Error('ترميز base64 ملتبس')
  return {metadata:Buffer.from(header,'utf16le'),encoding:'base64',bytes}
 }
 return {metadata:Buffer.from(header,'utf16le'),encoding:'percent',bytes:raw}
}
function sourceNodes(db:Database.Database):StringNode[]{return (db.prepare("SELECT id,store,text_utf16 FROM domain_state_tree_nodes WHERE kind='string' ORDER BY id").all() as StringNode[]).filter(node=>text(node.text_utf16).startsWith('data:'))}
/** يفشل دون إدراج جزئي إذا تعذر جرد محتوى مضمن. */
export function importEmbeddedAssetDraft(db:Database.Database):void{
 isolated(db);db.transaction(()=>{
  for(const table of ['domain_embedded_asset_refs','domain_embedded_assets'])if((db.prepare(`SELECT COUNT(*) n FROM ${table}`).get() as {n:number}).n!==0)throw new Error('هدف المرفقات ليس فارغاً')
  const count=db.prepare('SELECT COUNT(*) n FROM domain_state_tree_manifest').get() as {n:number};if(count.n!==2)throw new Error('لقطتا المصدر غير متوفرتين')
  let total=0,id=1
  const asset=db.prepare('INSERT INTO domain_embedded_assets(id,metadata_utf16,encoding,content) VALUES(?,?,?,?)'),ref=db.prepare('INSERT INTO domain_embedded_asset_refs(store,node_id,asset_id) VALUES(?,?,?)')
  for(const node of sourceNodes(db)){const parsed=parse(text(node.text_utf16));total+=parsed.bytes.length;if(total>MAX_TOTAL)throw new Error('حجم المرفقات يتجاوز الحد');asset.run(id,parsed.metadata,parsed.encoding,parsed.bytes);ref.run(node.store,node.id,id);id++}
  verifyEmbeddedAssetDraft(db)
 })()
}
/** يراجع كل مرجع ومحتوى مقابل اللقطة، ويكشف محتوى مفقوداً أو مرجعاً إضافياً. */
export function verifyEmbeddedAssetDraft(db:Database.Database):void{
 assertDomainReadContext(db);db.transaction(()=>{
  const nodes=sourceNodes(db),assets=db.prepare(`SELECT r.store,r.node_id AS id,n.text_utf16,r.asset_id,a.metadata_utf16,a.encoding,a.content FROM domain_embedded_asset_refs r JOIN domain_embedded_assets a ON a.id=r.asset_id JOIN domain_state_tree_nodes n ON n.store=r.store AND n.id=r.node_id ORDER BY r.node_id`).all() as AssetRow[]
  const total=(db.prepare('SELECT COUNT(*) n FROM domain_embedded_assets').get() as {n:number}).n
  const refs=(db.prepare('SELECT COUNT(*) n FROM domain_embedded_asset_refs').get() as {n:number}).n
  if(nodes.length!==assets.length||total!==assets.length||refs!==assets.length)throw new Error('جرد المرفقات غير مكتمل')
  let bytes=0
  for(let i=0;i<nodes.length;i++){
   const node=nodes[i],entry=assets[i];if(node.id!==entry.id||node.store!==entry.store)throw new Error('مرجع مرفق لا يطابق اللقطة')
   const parsed=parse(text(node.text_utf16));bytes+=parsed.bytes.length
   if(bytes>MAX_TOTAL||!Buffer.isBuffer(entry.metadata_utf16)||!Buffer.isBuffer(entry.content)||!entry.metadata_utf16.equals(parsed.metadata)||entry.encoding!==parsed.encoding||!entry.content.equals(parsed.bytes))throw new Error('محتوى المرفق لا يطابق اللقطة')
  }
 })()
}
