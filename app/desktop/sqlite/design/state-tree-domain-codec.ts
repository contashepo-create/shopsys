import { assertDomainReadContext } from './domain-read-context.ts'
/** تصميم تجريبي لمعنى JSON فقط في SQLite ذاكرة؛ لا يتصل بملف العميل أو يدّعي صحة الأعمال. */
import type Database from 'better-sqlite3'
import { isDeepStrictEqual } from 'node:util'

type Json = null | boolean | number | string | Json[] | {[key:string]:Json}
type Store = 'shopsys-data' | 'shopsys-app'
type Node = {id:number;store:Store;parent_id:number|null;position:number;key_utf16:Buffer|null;kind:string;text_utf16:Buffer|null;number_ieee754:Buffer|null;bool_value:number|null;child_count:number}
const stores:Store[]=['shopsys-data','shopsys-app']
const MAX_BYTES=32*1024*1024, MAX_DEPTH=120, MAX_NODES=500_000
const asObject=(v:Json):v is {[key:string]:Json}=>v!==null && typeof v==='object' && !Array.isArray(v)
function isolated(db:Database.Database):void{if(db.name!==':memory:'||db.readonly||db.pragma('foreign_keys',{simple:true})!==1)throw new Error('يتطلب التصميم قاعدة ذاكرة مستقلة ومفاتيح خارجية مفعلة')}
/** يطبع القيمة العشرية رياضياً للمقارنة دون تقريب، بما في ذلك الأس السالب. */
function decimalParts(value:string):string{
 const match=/^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(value)
 if(!match)throw new Error('عدد JSON غير صالح')
 let digits=(match[2]+(match[3]??'')).replace(/^0+/,'')
 if(!digits)return '0'
 let exp=BigInt(match[4]??'0')-BigInt((match[3]??'').length)
 while(digits.endsWith('0')){digits=digits.slice(0,-1);exp+=1n}
 return `${match[1]}${digits}e${exp}`
}
/** محلل رافض للمفاتيح المكررة والأعداد التي يفقدها JavaScript عند قراءتها. */
export function parseLosslessStateJson(text:string):Json{
 if(Buffer.byteLength(text,'utf8')>MAX_BYTES)throw new Error('حجم لقطة التصميم يتجاوز الحد')
 let at=0,nodes=0
 const whitespace=()=>{while(at<text.length && /[\x20\t\r\n]/.test(text[at]))at++}
 const string=():string=>{
  if(text[at]!=='"')throw new Error('نص JSON غير صالح')
  const start=at++
  while(at<text.length){const char=text[at++];if(char==='"'){try{return JSON.parse(text.slice(start,at)) as string}catch{throw new Error('نص JSON غير صالح')}}if(char==='\\'){if(at>=text.length)break;at++}}
  throw new Error('نص JSON غير مكتمل')
 }
 const value=(depth:number):Json=>{
  whitespace();if(depth>MAX_DEPTH || ++nodes>MAX_NODES)throw new Error('تعقيد لقطة التصميم يتجاوز الحد')
  const char=text[at]
  if(char==='"')return string()
  if(char==='{'){
   at++;whitespace();const result:{[key:string]:Json}=Object.create(null) as {[key:string]:Json},keys=new Set<string>()
   if(text[at]==='}'){at++;return result}
   while(true){whitespace();const key=string();if(keys.has(key))throw new Error('مفتاح JSON مكرر');keys.add(key);whitespace();if(text[at++]!==':')throw new Error('كائن JSON غير صالح');const child=value(depth+1);Object.defineProperty(result,key,{value:child,enumerable:true,writable:true,configurable:true});whitespace();const next=text[at++];if(next==='}')return result;if(next!==',')throw new Error('كائن JSON غير صالح')}
  }
  if(char==='['){at++;whitespace();const result:Json[]=[];if(text[at]===']'){at++;return result}while(true){result.push(value(depth+1));whitespace();const next=text[at++];if(next===']')return result;if(next!==',')throw new Error('قائمة JSON غير صالحة')}}
  for(const [word,parsed] of [['true',true],['false',false],['null',null]] as const)if(text.startsWith(word,at)){at+=word.length;return parsed}
  const match=/-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;match.lastIndex=at;const found=match.exec(text)
  if(!found)throw new Error('قيمة JSON غير صالحة')
  at=match.lastIndex;if(found[0].length>1024)throw new Error('عدد JSON يتجاوز الحد');const n=Number(found[0]);if(!Number.isFinite(n)||(Number.isInteger(n)&&!Number.isSafeInteger(n))||decimalParts(found[0])!==decimalParts(JSON.stringify(n)))throw new Error('عدد JSON يفقد الدقة أو خارج المجال الآمن')
  return n
 }
 const result=value(0);whitespace();if(at!==text.length)throw new Error('بيانات زائدة بعد JSON');return result
}
function textBlob(value:string):Buffer{return Buffer.from(value,'utf16le')}
function readText(value:unknown):string{if(!Buffer.isBuffer(value)||value.length%2!==0)throw new Error('ترميز نص التصميم غير صالح');return value.toString('utf16le')}
function numBlob(value:number):Buffer{const b=Buffer.alloc(8);b.writeDoubleBE(value);return b}
function writeTree(db:Database.Database,store:Store,root:Json,nextId:{value:number}):void{
 const add=db.prepare('INSERT INTO domain_state_tree_nodes(id,store,parent_id,position,key_utf16,kind,text_utf16,number_ieee754,bool_value,child_count) VALUES(?,?,?,?,?,?,?,?,?,?)')
 let count=0
 const visit=(value:Json,parent:number|null,position:number,key:string|null,depth:number):number=>{
  if(depth>MAX_DEPTH||++count>MAX_NODES)throw new Error('تعقيد لقطة التصميم يتجاوز الحد')
  const id=nextId.value++, object=asObject(value), array=Array.isArray(value)
  const kind=value===null?'null':array?'array':object?'object':typeof value
  const entries=object?Object.entries(value):array?value.map((v,i)=>[String(i),v] as [string,Json]):[]
  add.run(id,store,parent,position,key===null?null:textBlob(key),kind,typeof value==='string'?textBlob(value):null,typeof value==='number'?numBlob(value):null,typeof value==='boolean'?(value?1:0):null,entries.length)
  for(const [index,[childKey,child]] of entries.entries())visit(child,id,index,object?childKey:null,depth+1)
  return id
 }
 const rootId=visit(root,null,0,null,0)
 db.prepare('INSERT INTO domain_state_tree_manifest(store,root_id,node_count) VALUES(?,?,?)').run(store,rootId,count)
}
/** يقبل اللقطتين معاً، ويرفض التاريخ غير القابل للقراءة قبل إدراج أي صف. */
export function importStateTreeDraft(db:Database.Database,raw:Record<Store,string>):void{
 isolated(db)
 const parsed=Object.fromEntries(stores.map(store=>{if(typeof raw[store]!=='string')throw new Error('لقطة مطلوبة مفقودة');const result=parseLosslessStateJson(raw[store]);if(!asObject(result))throw new Error('جذر اللقطة ليس كائناً');return [store,result]})) as Record<Store,Json>
 db.transaction(()=>{
  for(const table of ['domain_state_tree_nodes','domain_state_tree_manifest'])if((db.prepare(`SELECT COUNT(*) n FROM ${table}`).get() as {n:number}).n!==0)throw new Error('هدف التصميم ليس فارغاً')
  const nextId={value:1};for(const store of stores)writeTree(db,store,parsed[store],nextId)
  const result=exportStateTreeDraft(db)
  // Object.create(null) يحمي المفتاح الخاص؛ تحقق المساواة بمعنى JSON لا بشكل prototype.
  for(const store of stores)if(!isDeepStrictEqual(JSON.parse(JSON.stringify(result[store])),JSON.parse(JSON.stringify(parsed[store]))))throw new Error('نتيجة التصميم لا تطابق المصدر')
 })()
}
/** يفحص العدد والأبوة والترتيب قبل إعادة بناء شجرتي اللقطتين. */
export function exportStateTreeDraft(db:Database.Database):Record<Store,Json>{
 assertDomainReadContext(db)
 return db.transaction(()=>{
  const manifest=db.prepare('SELECT store,root_id,node_count FROM domain_state_tree_manifest').all() as {store:Store;root_id:number;node_count:number}[]
  if(manifest.length!==stores.length||stores.some(store=>!manifest.some(item=>item.store===store)))throw new Error('دليل اللقطات غير صالح')
  const out={} as Record<Store,Json>
  for(const store of stores){
   const entry=manifest.find(item=>item.store===store)!, rows=db.prepare('SELECT * FROM domain_state_tree_nodes WHERE store=? ORDER BY id').all(store) as Node[]
   if(rows.length!==entry.node_count||rows.length>MAX_NODES)throw new Error('عدد عقد اللقطة لا يطابق الدليل')
   const children=new Map<number,Node[]>(),roots=rows.filter(row=>row.parent_id===null)
   for(const row of rows)if(row.parent_id!==null){const group=children.get(row.parent_id)??[];group.push(row);children.set(row.parent_id,group)}
   if(roots.length!==1||roots[0].id!==entry.root_id||roots[0].key_utf16!==null||roots[0].position!==0)throw new Error('جذر اللقطة غير صالح')
   const visited=new Set<number>()
   const build=(row:Node,depth:number):Json=>{
    if(depth>MAX_DEPTH||visited.has(row.id))throw new Error('دورة أو عمق غير صالح في اللقطة');visited.add(row.id)
    const list=(children.get(row.id)??[]).sort((a,b)=>a.position-b.position)
    if(row.child_count!==list.length||list.some((child,i)=>child.position!==i))throw new Error('عدد العقد أو ترتيبها لا يطابق الدليل')
    if(row.kind==='object'){
     const result:{[key:string]:Json}=Object.create(null) as {[key:string]:Json},keys=new Set<string>()
     for(const child of list){if(child.key_utf16===null)throw new Error('مفتاح كائن مفقود');const key=readText(child.key_utf16);if(keys.has(key))throw new Error('مفتاح كائن مكرر');keys.add(key);Object.defineProperty(result,key,{value:build(child,depth+1),enumerable:true,writable:true,configurable:true})}
     return result
    }
    if(row.kind==='array')return list.map(child=>{if(child.key_utf16!==null)throw new Error('مفتاح قائمة غير صالح');return build(child,depth+1)})
    if(list.length)throw new Error('قيمة مفردة لها أبناء')
    if(row.kind==='null')return null
    if(row.kind==='boolean'){if(row.bool_value!==0&&row.bool_value!==1)throw new Error('قيمة منطقية غير صالحة');return row.bool_value===1}
    if(row.kind==='string')return readText(row.text_utf16)
    if(row.kind==='number'){if(!Buffer.isBuffer(row.number_ieee754)||row.number_ieee754.length!==8)throw new Error('عدد غير صالح');const n=row.number_ieee754.readDoubleBE();if(!Number.isFinite(n)||(Number.isInteger(n)&&!Number.isSafeInteger(n)))throw new Error('عدد غير آمن');return n}
    throw new Error('نوع عقدة غير صالح')
   }
   const root=build(roots[0],0);if(!asObject(root)||visited.size!==rows.length)throw new Error('عقد يتيمة أو جذر غير صالح');out[store]=root
  }
  return out
 })()
}
