import { assertDomainReadContext } from './domain-read-context.ts'
/** فهرس تاريخي معزول؛ ليس تحققاً من صلاحية الفرع ولا ترحيلاً إلى الإنتاج. */
import type Database from 'better-sqlite3'
import { isDeepStrictEqual } from 'node:util'
import { exportStateTreeDraft } from './state-tree-domain-codec.ts'
type Row=Record<string,unknown>
function isolated(db:Database.Database):void{if(db.name!==':memory:'||db.readonly||db.pragma('foreign_keys',{simple:true})!==1)throw new Error('يتطلب التصميم قاعدة ذاكرة مستقلة ومفاتيح خارجية مفعلة')}
const object=(x:unknown):x is Row=>x!==null&&typeof x==='object'&&!Array.isArray(x)
function expected(db:Database.Database,journal?:unknown):unknown[][]{
 let source=journal
 if(source===undefined){
  const root=exportStateTreeDraft(db)['shopsys-data']
  if(!object(root)||!object(root.state))throw new Error('حالة دفتر القيود غير صالحة')
  source=root.state.journal
 }
 if(!Array.isArray(source))throw new Error('حالة دفتر القيود غير صالحة')
 const rows:unknown[][]=[]
 for(const entry of source){
  if(!object(entry)||typeof entry.id!=='number'||!Number.isSafeInteger(entry.id)||!Array.isArray(entry.lines))throw new Error('قيد تاريخي غير صالح')
  entry.lines.forEach((line,position)=>{
   if(!object(line))throw new Error('سطر تاريخي غير صالح')
   if(!Object.hasOwn(line,'branchId'))rows.push([entry.id,position,0,null])
   else if(line.branchId===null)rows.push([entry.id,position,1,null])
   else if(typeof line.branchId==='number'&&Number.isSafeInteger(line.branchId)&&!Object.is(line.branchId,-0))rows.push([entry.id,position,2,line.branchId])
   else throw new Error('معرف فرع السطر التاريخي غير قابل للتمثيل')
  })
 }
 return rows.sort((a,b)=>(a[0] as number)-(b[0] as number)||(a[1] as number)-(b[1] as number))
}
export function importJournalLineBranchHistoryDraft(db:Database.Database):void{
 isolated(db);db.transaction(()=>{
  if((db.prepare('SELECT count(*) n FROM domain_journal_line_branch_history').get() as {n:number}).n!==0)throw new Error('هدف فرع السطر ليس فارغاً')
  const insert=db.prepare('INSERT INTO domain_journal_line_branch_history(entry_id,line_position,presence,branch_id) VALUES(?,?,?,?)')
  for(const row of expected(db))insert.run(...row)
  verifyJournalLineBranchHistoryDraft(db)
 })()
}
export function verifyJournalLineBranchHistoryDraft(db:Database.Database,journal?:unknown):void{
 assertDomainReadContext(db);db.transaction(()=>{
  const rows=db.prepare('SELECT entry_id,line_position,presence,branch_id FROM domain_journal_line_branch_history ORDER BY entry_id,line_position').raw().all()
  if(!isDeepStrictEqual(rows,expected(db,journal)))throw new Error('اختلاف فرع سطر القيد التاريخي عن المصدر')
 })()
}
