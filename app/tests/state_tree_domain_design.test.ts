// @vitest-environment node
import { readFileSync } from 'node:fs'
import Database from 'better-sqlite3'
import { describe,expect,it } from 'vitest'
import { exportStateTreeDraft,importStateTreeDraft,parseLosslessStateJson } from '../desktop/sqlite/design/state-tree-domain-codec.ts'
const ddl=readFileSync(new URL('../desktop/sqlite/design/state-tree-domain.sql',import.meta.url),'utf8')
function memory(){const db=new Database(':memory:');db.pragma('foreign_keys=ON');db.exec(ddl);return db}
type Store='shopsys-data'|'shopsys-app'
const catalog=JSON.parse(readFileSync(new URL('../../docs/جرد-حقول-مخازن-البيانات.json',import.meta.url),'utf8')) as {stores:{store:Store;fields:{key:string;type:string;disposition:string}[]}[]}
function fixture(){
 const raw={} as Record<Store,string>
 for(const store of catalog.stores){
  const state:Record<string,unknown>={}
  for(const field of store.fields){if(field.disposition==='session-only')continue;state[field.key]=field.type.includes('[]')?[]:null}
  if(store.store==='shopsys-data')Object.assign(state,{
   branches:[{id:1,warehouseId:2,legacy:null}],warehouses:[{id:2,branchId:1}],customers:[{id:3,nameAr:'عميل'}],suppliers:[{id:4}],items:[{id:5,stockQty:1.25}],
   sales:[{id:6,branchId:1,lines:[{itemId:5,qty:1.25,vatMinor:15}],totals:{totalMinor:115},attachments:[{dataUrl:'data:image/png;base64,AQID'}]}],
   purchases:[{id:7,supplierId:0,lines:[{itemId:5}],expenses:[{amountMinor:10}]}],rentalInvoices:[{id:8,contractId:9,vatMinor:20}],
   journal:[{id:10,branchId:1,sourceType:'sale',sourceId:6,lines:[{debit:115,credit:0},{debit:0,credit:115}]}],
   projects:[{id:11,branchId:1}],projectExtracts:[{id:12,projectId:11,totals:{grossMinor:100,vatMinor:15,retentionMinor:5,dueMinor:110},advanceAllocations:[{advanceId:13}]}],
   clientAdvances:[{id:13,projectId:11,tax:null}],documentFiles:[{id:14,documentId:6,dataUrl:'data:application/pdf;base64,AQID'}],
   appUsers:[{id:15,roleId:'owner'}],customRoles:[{id:'manager',permissions:['sales']}],quotations:[{id:16,lines:[{qty:1}],status:'draft'}],
   futureLegacy:{nested:[null,true,false,0,'سجل\ud800',{'__proto__':'own'}]}
  })
  else Object.assign(state,{fiscalYears:[{id:1,branchId:1,status:'closed'}],companySetup:{shopName:'متجر',vatPercent:15},branchBusinessProfiles:{'1':{receipt:{header:'تاريخ'}}},einvoice:{enabled:true},printAssets:[{id:'a',dataUrl:'data:image/png;base64,AQID'}]})
  raw[store.store]=JSON.stringify({state,version:3})
 }
 return raw
}
describe('التمثيل البنيوي المعزول للقيم الكاملة',()=>{
 it('يعيد كل مفاتيح المخزنين الحالية وحقولاً متداخلة وأدلة مرفقات عبر جداول SQLite',()=>{
  const db=memory(),data=fixture();try{
   importStateTreeDraft(db,data);const actual=exportStateTreeDraft(db)
   for(const store of ['shopsys-data','shopsys-app'] as const)expect(JSON.parse(JSON.stringify(actual[store]))).toEqual(JSON.parse(data[store]))
   expect(db.pragma('foreign_key_check')).toEqual([])
   for(const store of catalog.stores){const expected=store.fields.filter(field=>field.disposition!=='session-only').map(field=>field.key);const actualState=(actual[store.store] as {state:Record<string,unknown>}).state;expect(expected.every(key=>Object.hasOwn(actualState,key))).toBe(true)}
  }finally{db.close()}
 })
 it('يحفظ الصفر السالب وسلاسل UTF-16 والاسم الخاص دون تغيير prototype أو دمج المفاتيح',()=>{
  const db=memory();try{const data={'shopsys-data':'{"state":{"__proto__":{"safe":true},"n":-0,"s":"\\ud800","empty":{},"arr":[]}}','shopsys-app':'{"state":{}}'};importStateTreeDraft(db,data);const result=exportStateTreeDraft(db)['shopsys-data'] as {state:Record<string,unknown>};expect(Object.getPrototypeOf(result.state)).toBeNull();expect(Object.hasOwn(result.state,'__proto__')).toBe(true);expect(Object.is(result.state.n,-0)).toBe(true);expect(result.state.s).toBe('\ud800')}finally{db.close()}
 })
 it('يرفض مفتاحاً مكرراً أو عدداً يفقد الدقة أو بيانات مشوهة قبل كتابة أي شيء',()=>{
  for(const invalid of ['{"x":1,"x":2}','{"n":9007199254740993}','{"n":0.1234567890123456789}','{"x":1,}','{"x":1} garbage','{"x":"\\q"}']){
   const db=memory();try{expect(()=>importStateTreeDraft(db,{'shopsys-data':'{"state":{}}','shopsys-app':invalid})).toThrow();expect(db.prepare('SELECT COUNT(*) n FROM domain_state_tree_nodes').get()).toEqual({n:0})}finally{db.close()}
  }
  expect(parseLosslessStateJson('{"x":1.00e2}')).toEqual(Object.assign(Object.create(null),{x:100}))
 })
 it('يكشف حذف عقدة أو تغير ترتيب أو دليل عدد أو نقص لقطة دون استرجاع صامت',()=>{
  for(const sql of ["DELETE FROM domain_state_tree_nodes WHERE id=(SELECT MAX(id) FROM domain_state_tree_nodes)","UPDATE domain_state_tree_nodes SET position=99999 WHERE id=(SELECT MAX(id) FROM domain_state_tree_nodes)","UPDATE domain_state_tree_manifest SET node_count=node_count+1 WHERE store='shopsys-data'","DELETE FROM domain_state_tree_manifest WHERE store='shopsys-app'"]){
   const db=memory();try{importStateTreeDraft(db,fixture());db.exec(sql);expect(()=>exportStateTreeDraft(db)).toThrow()}finally{db.close()}
  }
 })
 it('يرفض قاعدة ملفية أو مفاتيح خارجية متوقفة أو هدفاً سبق ملؤه',()=>{
  const db=memory();try{importStateTreeDraft(db,fixture());expect(()=>importStateTreeDraft(db,fixture())).toThrow(/ليس فارغاً/)}finally{db.close()}
  const file=new Database(''),off=new Database(':memory:');try{file.pragma('foreign_keys=ON');off.pragma('foreign_keys=OFF');for(const candidate of [file,off])expect(()=>importStateTreeDraft(candidate,fixture())).toThrow(/قاعدة ذاكرة/)}finally{file.close();off.close()}
 })
})
