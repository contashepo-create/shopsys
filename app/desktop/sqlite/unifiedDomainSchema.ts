/** تحقق بنية جداول التشغيل قبل قراءة الصفوف أو تحديثها؛ لا يعتمد على أسماء الأعمدة وحدها. */
import type Database from 'better-sqlite3'
import { isDeepStrictEqual } from 'node:util'

const quote=(name:string):string=>`"${name.replace(/"/g,'""')}"`
type Index={name:string;unique:number;origin:string;partial:number}

/** يقارن تعريف الجدول وقيوده والأعمدة المخفية والمراجع والفهارس. */
export function assertUnifiedTableShape(reference:Database.Database,actual:Database.Database,table:string):void{
 if(!/^domain_[a-z0-9_]+$/.test(table))throw new Error('اسم جدول مجال غير صالح')
 const shape=(db:Database.Database)=>{
  const stored=db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name=?").get(table) as {sql:string|null}|undefined
  // SQLite يقتبس اسم الجدول عند ALTER TABLE ... RENAME فقط؛ لا نزيل
  // الاقتباسات أو المسافات من بقية SQL كي لا نخفي تغييراً داخل CHECK.
  const sql=stored?.sql?.replace(new RegExp(`^CREATE TABLE\\s+(?:"${table}"|${table})\\s*`, 'i'),`CREATE TABLE ${table} `)??null
  const flags=db.prepare("SELECT wr,strict FROM pragma_table_list WHERE schema='main' AND name=?").get(table)
  const columns=db.pragma(`table_xinfo(${quote(table)})`)
  const foreign=db.pragma(`foreign_key_list(${quote(table)})`)
  const indices=(db.pragma(`index_list(${quote(table)})`) as Index[])
   .map(({name,unique,origin,partial})=>({name,unique,origin,partial,columns:db.pragma(`index_xinfo(${quote(name)})`),sql:(db.prepare("SELECT sql FROM sqlite_schema WHERE type='index' AND name=?").get(name) as {sql:string|null}|undefined)?.sql??null}))
   .sort((a,b)=>a.name.localeCompare(b.name,'en'))
  return {sql,flags,columns,foreign,indices}
 }
 const expected=shape(reference),found=shape(actual)
 if(!expected.sql||!Array.isArray(expected.columns)||expected.columns.length===0||!isDeepStrictEqual(expected,found))throw new Error(`مخطط جدول المجال غير مطابق: ${table}`)
}
