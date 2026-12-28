/** تركيب تجريبي لمسودات المجال مع شجرة القيم، في قاعدة ذاكرة واحدة فقط. ليس ترحيلاً إنتاجياً. */
import type Database from 'better-sqlite3'
import { isDeepStrictEqual } from 'node:util'
import { importCoreDomainDraft,exportCoreDomainDraft } from './core-domain-codec.ts'
import { importAccountingDomainDraft,exportAccountingDomainDraft } from './accounting-domain-codec.ts'
import { importInventoryDomainDraft,exportInventoryDomainDraft } from './inventory-domain-codec.ts'
import { importProjectFinanceDraft,exportProjectFinanceDraft } from './project-finance-domain-codec.ts'
import { importStateTreeDraft,exportStateTreeDraft,parseLosslessStateJson } from './state-tree-domain-codec.ts'
import { importEmbeddedAssetDraft,verifyEmbeddedAssetDraft } from './embedded-asset-domain-codec.ts'
import { importOwnershipDraft,verifyOwnershipDraft } from './ownership-domain-codec.ts'
import { importBusinessAccessDraft,verifyBusinessAccessDraft } from './business-access-domain-codec.ts'
import { importJournalLineBranchHistoryDraft,verifyJournalLineBranchHistoryDraft } from './journal-line-branch-history-codec.ts'
import { verifyUnifiedMigrationEvidence } from './unified-migration-verification.ts'

type Store='shopsys-data'|'shopsys-app'
type Row=Record<string,unknown>
const object=(value:unknown):value is Row=>value!==null&&typeof value==='object'&&!Array.isArray(value)
function state(root:unknown):Row{if(!object(root)||!object(root.state))throw new Error('لقطة Zustand غير صالحة أو بلا حالة');return root.state}
function isolated(db:Database.Database):void{if(db.name!==':memory:'||db.readonly||db.pragma('foreign_keys',{simple:true})!==1)throw new Error('يتطلب التصميم قاعدة ذاكرة مستقلة ومفاتيح خارجية مفعلة')}
/** يقارن القيم دون اعتبار prototype أو تغيير -0؛ لا يقرأ بيانات من التخزين الفعلي. */
function plain(value:unknown):unknown{
 if(Array.isArray(value))return value.map(plain)
 if(object(value)){const result:Row={};for(const [key,child] of Object.entries(value))Object.defineProperty(result,key,{value:plain(child),enumerable:true,writable:true,configurable:true});return result}
 return value
}
function same(a:unknown,b:unknown):boolean{return isDeepStrictEqual(plain(a),plain(b))}
const inventory=['stockMoves','batches','serials','variantStocks'] as const
const finance=['projectExtracts','projectCosts','retentionReleases','clientAdvances','clientAdvanceRefunds'] as const
function subset(source:Row,keys:readonly string[]):Row{return Object.fromEntries(keys.map(key=>[key,source[key]]))}
/** تفشل المجموعة كلها إذا تعذر تمثيل إحداها أو تعارضت مع الشجرة المحفوظة. */
export function importUnifiedDomainDraft(db:Database.Database,raw:Record<Store,string>):void{
 isolated(db)
 const data=state(plain(parseLosslessStateJson(raw['shopsys-data']))),app=state(plain(parseLosslessStateJson(raw['shopsys-app'])))
 db.transaction(()=>{
  importStateTreeDraft(db,raw)
  importEmbeddedAssetDraft(db)
  importOwnershipDraft(db)
  importBusinessAccessDraft(db)
  importCoreDomainDraft(db,JSON.stringify(data))
  importAccountingDomainDraft(db,data.journal,app.fiscalYears)
  importJournalLineBranchHistoryDraft(db)
  importInventoryDomainDraft(db,subset(data,inventory))
  importProjectFinanceDraft(db,subset(data,finance))
  exportUnifiedDomainDraft(db)
 })()
}
/** لا يقر الاسترجاع إذا اختلفت مجالات ممثلة عن الشجرة المرجعية. */
export function exportUnifiedDomainDraft(db:Database.Database):Record<Store,unknown>{
 isolated(db)
 return db.transaction(()=>{
  const tree=exportStateTreeDraft(db),data=state(tree['shopsys-data']),app=state(tree['shopsys-app'])
  verifyEmbeddedAssetDraft(db)
  verifyOwnershipDraft(db)
  verifyBusinessAccessDraft(db)
  verifyJournalLineBranchHistoryDraft(db)
  verifyUnifiedMigrationEvidence(db,data,app)
  const core=exportCoreDomainDraft(db)
  for(const [key,value] of Object.entries(core))if(!same(value,data[key]))throw new Error(`اختلاف تصميم مجموعة ${key}`)
  const accounting=exportAccountingDomainDraft(db)
  if(!same(accounting.journal,data.journal)||!same(accounting.fiscalYears,app.fiscalYears))throw new Error('اختلاف تصميم المحاسبة')
  if(!same(exportInventoryDomainDraft(db),subset(data,inventory)))throw new Error('اختلاف تصميم المخزون')
  if(!same(exportProjectFinanceDraft(db),subset(data,finance)))throw new Error('اختلاف تصميم مالية المشاريع')
  return tree
 })()
}
