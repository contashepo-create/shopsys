import { composeRelationalRoot,splitRelationalRoot } from '../relationalRoot.ts'
import { assertDomainReadContext } from './domain-read-context.ts'
/** تركيب تجريبي لمسودات المجال مع شجرة القيم، في قاعدة ذاكرة واحدة فقط. ليس ترحيلاً إنتاجياً. */
import type Database from 'better-sqlite3'
import { isDeepStrictEqual } from 'node:util'
import { importCoreDomainDraft,exportCoreDomainDraft,hasCoreFieldOrder } from './core-domain-codec.ts'
import { importAccountingDomainDraft,exportAccountingDomainDraft } from './accounting-domain-codec.ts'
import { importInventoryDomainDraft,exportInventoryDomainDraft } from './inventory-domain-codec.ts'
import { importProjectFinanceDraft,exportProjectFinanceDraft } from './project-finance-domain-codec.ts'
import { importStateTreeDraft,exportStateTreeDraft,parseLosslessStateJson } from './state-tree-domain-codec.ts'
import { importEmbeddedAssetDraft,verifyEmbeddedAssetDraft } from './embedded-asset-domain-codec.ts'
import { importOwnershipDraft,verifyOwnershipDraft } from './ownership-domain-codec.ts'
import { importBusinessAccessDraft,verifyBusinessAccessDraft } from './business-access-domain-codec.ts'
import { importJournalLineBranchHistoryDraft,verifyJournalLineBranchHistoryDraft } from './journal-line-branch-history-codec.ts'
import { verifyUnifiedMigrationEvidence } from './unified-migration-verification.ts'
import { importDailyWorkDraft,exportDailyWorkDraft } from './daily-work-domain-codec.ts'
import { importBoqDraft,exportBoqDraft } from './boq-domain-codec.ts'
import { importProjectSurveyDraft,exportProjectSurveyDraft } from './project-survey-domain-codec.ts'
import { importVoucherDraft,exportVoucherDraft } from './voucher-domain-codec.ts'
import { importProjectTaskDraft,exportProjectTaskDraft } from './project-task-domain-codec.ts'
import { importBondDraft,exportBondDraft } from './bond-domain-codec.ts'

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
const coreCollections=['branches','customers','warehouses','suppliers','items','projects','sales','purchases'] as const
const inventory=['stockMoves','batches','serials','variantStocks'] as const
const finance=['projectExtracts','projectCosts','retentionReleases','clientAdvances','clientAdvanceRefunds'] as const
const daily=['dailyWorkers','dailyWorkRecords'] as const
// النموذج الإضافي اختياري في قواعد التصميم القديمة، ولا يُفعَّل في الإنتاج.
function hasDailyWorkSchema(db:Database.Database):boolean{
 const names=['domain_daily_workers','domain_daily_work_records','domain_daily_work_payments','domain_daily_work_manifest']
 const found=names.filter(name=>db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name))
 if(found.length!==0&&found.length!==names.length)throw new Error('مخطط اليومية غير مكتمل')
 return found.length===names.length
}
function hasBoqSchema(db:Database.Database):boolean{
 const names=['domain_boq_items','domain_boq_quantity_changes','domain_boq_manifest']
 const found=names.filter(name=>db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name))
 if(found.length!==0&&found.length!==names.length)throw new Error('مخطط بنود الكميات غير مكتمل')
 return found.length===names.length
}
function hasProjectSurveySchema(db:Database.Database):boolean{
 const names=['domain_project_surveys','domain_project_survey_revisions','domain_project_survey_lines','domain_project_survey_revision_lines','domain_project_survey_manifest']
 const found=names.filter(name=>db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name))
 if(found.length!==0&&found.length!==names.length)throw new Error('مخطط الحصر غير مكتمل')
 return found.length===names.length
}
function hasVoucherSchema(db:Database.Database):boolean{
 const names=['domain_vouchers','domain_voucher_allocations','domain_voucher_transfers','domain_voucher_fx','domain_voucher_manifest']
 const found=names.filter(name=>db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name))
 if(found.length!==0&&found.length!==names.length)throw new Error('مخطط السندات غير مكتمل')
 return found.length===names.length
}
function hasProjectTaskSchema(db:Database.Database):boolean{
 const names=['domain_project_tasks','domain_project_task_manifest']
 const found=names.filter(name=>db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name))
 if(found.length!==0&&found.length!==names.length)throw new Error('مخطط مهام المشروع غير مكتمل')
 return found.length===names.length
}
function hasBondSchema(db:Database.Database):boolean{
 const names=['domain_bonds','domain_bond_manifest']
 const found=names.filter(name=>db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name))
 if(found.length!==0&&found.length!==names.length)throw new Error('مخطط خطابات الضمان غير مكتمل')
 return found.length===names.length
}
function subset(source:Row,keys:readonly string[]):Row{return Object.fromEntries(keys.map(key=>[key,source[key]]))}
/** يحفظ ترتيب مفاتيح اللقطة القديمة عند إعادة تسلسل جذور المجال المختومة. */
function inTreeOrder(template:unknown,relational:unknown):unknown{
 if(Array.isArray(template)&&Array.isArray(relational))return template.map((child,index)=>inTreeOrder(child,relational[index]))
 if(object(template)&&object(relational)){
  const result:Row=Object.create(null) as Row
  for(const key of Object.keys(template))Object.defineProperty(result,key,{value:inTreeOrder(template[key],relational[key]),enumerable:true,writable:true,configurable:true})
  return result
 }
 return relational
}
type Accounting = {journal:Row[];fiscalYears:Row[]}
type Collections = {core:Record<string,Row[]>;accounting:Accounting;inventory:Record<string,Row[]>;finance:Record<string,Row[]>;daily?:Record<string,Row[]>;boq?:Row[];surveys?:Row[];vouchers?:Row[];tasks?:Row[];bonds?:Row[];coreOrderRecorded?:boolean}
/** تركيب الجذر من صفوف المجالات المتحققة، مع إبقاء الحقول غير المنقولة من الشجرة. */
export function composeVerifiedRelationalState(tree:Record<Store,unknown>,collections:Collections):Record<Store,unknown>{
 const data=state(tree['shopsys-data']),app=state(tree['shopsys-app'])
 const apply=(keys:readonly string[],source:Record<string,Row[]>,target:Row,label:string)=>{
  const actual=Object.keys(source)
  if(actual.length!==keys.length||keys.some(key=>!Object.hasOwn(source,key))||actual.some(key=>!keys.includes(key)))throw new Error(`دليل مجموعات ${label} غير مكتمل`)
  for(const key of keys)if(!same(source[key],target[key]))throw new Error(`اختلاف تصميم مجموعة ${key}`)
 }
 apply(coreCollections,collections.core,data,'النواة')
 apply(inventory,collections.inventory,data,'المخزون')
 apply(finance,collections.finance,data,'مالية المشاريع')
 if(collections.daily)apply(daily,collections.daily,data,'اليومية')
 if(collections.boq&&!same(collections.boq,data.boqItems))throw new Error('اختلاف تصميم بنود الكميات')
 if(collections.surveys&&!same(collections.surveys,data.projectSurveys))throw new Error('اختلاف تصميم الحصر')
 if(collections.vouchers&&!same(collections.vouchers,data.vouchers))throw new Error('اختلاف تصميم السندات')
 if(collections.tasks&&!same(collections.tasks,data.projectTasks))throw new Error('اختلاف تصميم مهام المشروع')
 if(collections.bonds&&!same(collections.bonds,data.bonds))throw new Error('اختلاف تصميم خطابات الضمان')
 if(!same(collections.accounting.journal,data.journal)||!same(collections.accounting.fiscalYears,app.fiscalYears))throw new Error('اختلاف تصميم المحاسبة')
 // التحقق الكامل يسبق أي تغيير حتى لا تُعاد حالة جزئية عند الفشل.
 for(const key of coreCollections)data[key]=collections.coreOrderRecorded?collections.core[key]:inTreeOrder(data[key],collections.core[key])
 for(const key of inventory)data[key]=inTreeOrder(data[key],collections.inventory[key])
 for(const key of finance)data[key]=inTreeOrder(data[key],collections.finance[key])
 // الجداول الاختيارية تسجل ترتيب مفاتيح كل سجل وسطر صراحةً في keys_json؛
 // لا نستنسخ ترتيبها من الشجرة، مع إبقاء المطابقة أعلاه قبل اعتمادها.
 if(collections.daily)for(const key of daily)data[key]=collections.daily[key]
 if(collections.boq)data.boqItems=collections.boq
 if(collections.surveys)data.projectSurveys=collections.surveys
 if(collections.vouchers)data.vouchers=collections.vouchers
 if(collections.tasks)data.projectTasks=collections.tasks
 if(collections.bonds)data.bonds=collections.bonds
 data.journal=inTreeOrder(data.journal,collections.accounting.journal)
 app.fiscalYears=inTreeOrder(app.fiscalYears,collections.accounting.fiscalYears)
 return tree
}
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
  if(hasDailyWorkSchema(db))importDailyWorkDraft(db,subset(data,daily))
  if(hasBoqSchema(db))importBoqDraft(db,data.boqItems)
  if(hasProjectSurveySchema(db))importProjectSurveyDraft(db,data.projectSurveys)
  if(hasVoucherSchema(db))importVoucherDraft(db,data.vouchers)
  if(hasProjectTaskSchema(db))importProjectTaskDraft(db,data.projectTasks)
  if(hasBondSchema(db))importBondDraft(db,data.bonds)
  exportUnifiedDomainDraft(db)
 })()
}
/** لا يقر الاسترجاع إذا اختلفت مجالات ممثلة عن الشجرة المرجعية. */
export function exportUnifiedDomainDraft(db:Database.Database):Record<Store,unknown>{
 assertDomainReadContext(db)
 return db.transaction(()=>{
  const tree=exportStateTreeDraft(db)
  verifyEmbeddedAssetDraft(db)
  verifyOwnershipDraft(db)
  verifyBusinessAccessDraft(db)
  const accounting=exportAccountingDomainDraft(db)
  // دليل فرع السطر يطابق اليومية العلائقية مباشرة، ولا يحتاج نسخة الدفتر من الشجرة.
  verifyJournalLineBranchHistoryDraft(db,accounting.journal)
  const result=composeVerifiedRelationalState(tree,{
   core:exportCoreDomainDraft(db),coreOrderRecorded:hasCoreFieldOrder(db),accounting,
   inventory:exportInventoryDomainDraft(db),finance:exportProjectFinanceDraft(db),
   ...(hasDailyWorkSchema(db)?{daily:exportDailyWorkDraft(db)}:{}),
   ...(hasBoqSchema(db)?{boq:exportBoqDraft(db)}:{}),
   ...(hasProjectSurveySchema(db)?{surveys:exportProjectSurveyDraft(db)}:{}),
   ...(hasVoucherSchema(db)?{vouchers:exportVoucherDraft(db)}:{}),
   ...(hasProjectTaskSchema(db)?{tasks:exportProjectTaskDraft(db)}:{}),
   ...(hasBondSchema(db)?{bonds:exportBondDraft(db)}:{}),
  })
  // الأعداد ومجاميع القيود وكميات الأصناف تتحقق من الحالة المركبة من الصفوف
  // بعد اجتياز المطابقة، لا من نسخة المجموعات في الشجرة مباشرة.
  verifyUnifiedMigrationEvidence(db,state(result['shopsys-data']),state(result['shopsys-app']))
  // الغلاف النهائي يجمع الجزء غير المصنف وصفوف المجال كلّاً على حدة؛
  // المطابقة أعلاه تبقى مطلوبة إلى اكتمال ترحيل الحاوية وحراسها.
  const dataKeys=[...coreCollections,...inventory,...finance,'journal',
   ...(hasDailyWorkSchema(db)?daily:[]),...(hasBoqSchema(db)?['boqItems']:[]),
   ...(hasProjectSurveySchema(db)?['projectSurveys']:[]),...(hasVoucherSchema(db)?['vouchers']:[]),
   ...(hasProjectTaskSchema(db)?['projectTasks']:[]),...(hasBondSchema(db)?['bonds']:[])]
  return {'shopsys-data':composeRelationalRoot(splitRelationalRoot(result['shopsys-data'],dataKeys)),
   'shopsys-app':composeRelationalRoot(splitRelationalRoot(result['shopsys-app'],['fiscalYears']))}
 })()
}
