/** إعداد مجالات إضافية في معاملة محجوزة؛ لا يُستدعى تلقائياً أو عبر IPC. */
import Database from 'better-sqlite3'
import { isDeepStrictEqual } from 'node:util'
import { importUnifiedDomainDraft,exportUnifiedDomainDraft } from './design/unified-domain-codec.ts'
import { UNIFIED_DOMAIN_SQL } from './unifiedDomainSql.ts'
import { optionalUnifiedDomainSql } from './optionalUnifiedDomainSql.ts'

type Store='shopsys-app'|'shopsys-data'
const quote=(value:string)=>`"${value.replace(/"/g,'""')}"`
/** المخطط الإضافي يجب أن يكون قد أُنشئ داخل المعاملة نفسها قبل الاستدعاء. */
export function populateOptionalUnifiedDomain(db:Database.Database,roots:Record<Store,string>,preserve:ReadonlySet<string>=new Set()):void{
 if(!db.inTransaction||db.readonly||db.name===':memory:'||db.pragma('foreign_keys',{simple:true})!==1)throw new Error('إعداد المجال الاختياري يتطلب حجز قاعدة ملف')
 const optional=optionalUnifiedDomainSql(db)
 if(!optional.length)throw new Error('لا يوجد مخطط مجال اختياري')
 const memory=new Database(':memory:')
 try{
  memory.pragma('foreign_keys=ON')
  for(const sql of [...UNIFIED_DOMAIN_SQL,...optional])memory.exec(sql)
  importUnifiedDomainDraft(memory,roots)
  exportUnifiedDomainDraft(memory)
  // تُنسخ الجداول التي لم تكن في المخطط الأساسي فقط. لا تُحذف بيانات قائمة.
  const baseline=new Database(':memory:')
  let base:Set<string>
  try{baseline.pragma('foreign_keys=ON');for(const sql of UNIFIED_DOMAIN_SQL)baseline.exec(sql);base=new Set((baseline.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as {name:string}[]).map(row=>row.name))}finally{baseline.close()}
  const tables=(memory.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name GLOB 'domain_*' ORDER BY name").all() as {name:string}[]).map(row=>row.name).filter(name=>!base.has(name))
  db.pragma('defer_foreign_keys=ON')
  for(const table of tables){
   if(!/^domain_[a-z0-9_]+$/.test(table))throw new Error('اسم جدول مجال غير صالح')
   const expected=memory.pragma(`table_info(${quote(table)})`) as {name:string;type:string;notnull:number;pk:number}[]
   const actual=db.pragma(`table_info(${quote(table)})`) as {name:string;type:string;notnull:number;pk:number}[]
   const shape=(rows:typeof expected)=>rows.map(({name,type,notnull,pk})=>({name,type,notnull,pk}))
   if(!expected.length||!isDeepStrictEqual(shape(expected),shape(actual)))throw new Error(`مخطط جدول المجال غير مطابق: ${table}`)
   if(preserve.has(table))continue
   const columns=expected.map(col=>quote(col.name)).join(','),query=`SELECT ${columns} FROM ${quote(table)} ORDER BY rowid`
   if((db.prepare(`SELECT COUNT(*) n FROM ${quote(table)}`).get() as {n:number}).n!==0)throw new Error(`هدف المجال الاختياري ليس فارغاً: ${table}`)
   const rows=memory.prepare(query).safeIntegers(true).raw().all() as unknown[][]
   const insert=db.prepare(`INSERT INTO ${quote(table)} (${columns}) VALUES (${expected.map(()=>'?').join(',')})`)
   for(const row of rows)insert.run(...row)
   if(!isDeepStrictEqual(rows,db.prepare(query).safeIntegers(true).raw().all()))throw new Error(`اختلاف جدول المجال الاختياري: ${table}`)
  }
  if((db.pragma('foreign_key_check') as unknown[]).length)throw new Error('مراجع المجال الاختياري غير صالحة')
 }finally{memory.close()}
}
