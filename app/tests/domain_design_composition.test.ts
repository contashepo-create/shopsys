// @vitest-environment node
import { readFileSync } from 'node:fs'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { importCoreDomainDraft, exportCoreDomainDraft } from '../desktop/sqlite/design/core-domain-codec.ts'
import { importAccountingDomainDraft, exportAccountingDomainDraft } from '../desktop/sqlite/design/accounting-domain-codec.ts'
import { importInventoryDomainDraft, exportInventoryDomainDraft } from '../desktop/sqlite/design/inventory-domain-codec.ts'
import { importProjectFinanceDraft, exportProjectFinanceDraft } from '../desktop/sqlite/design/project-finance-domain-codec.ts'
const ddl = ['core-domain-draft.sql','accounting-domain-draft.sql','inventory-domain-draft.sql','project-finance-domain-draft.sql'].map(name=>readFileSync(new URL(`../desktop/sqlite/design/${name}`,import.meta.url),'utf8'))
function memory() {const db=new Database(':memory:');db.pragma('foreign_keys=ON');ddl.forEach(sql=>db.exec(sql));return db}
const input = () => ({
 core:{branches:[{id:1,nameAr:'فرع',isMain:true,warehouseId:2,treasuryCode:'1101',active:true}],warehouses:[{id:2,nameAr:'مخزن',isMain:true,branchId:1}],items:[{id:3,nameAr:'صنف',branchId:1,warehouseId:2,stockQty:3}],customers:[],suppliers:[],projects:[{id:6,branchId:1,clientId:null,code:'P',nameAr:'مشروع',clientName:'عميل',contractValueMinor:1000,retentionPercent:5,startDate:'2026-01-01',status:'active',notes:''}],sales:[],purchases:[]},
 journal:[{id:4,branchId:1,entryNumber:1,date:'2026-01-01',description:'قيد',sourceType:'manual',sourceId:null,createdBy:'مالك',createdAt:'2026-01-01',reversedByEntryId:null,reversesEntryId:null,lines:[{accountCode:'1101',debit:100,credit:0},{accountCode:'3101',debit:0,credit:100}]}],
 fiscalYears:[{id:1,branchId:1,nameAr:'سنة',startDate:'2026-01-01',endDate:'2026-12-31',status:'open'}],
 projectFinance:{projectExtracts:[{id:7,projectId:6,journalEntryId:4,extractNumber:'EX',date:'2026-01-01',description:'مستخلص',payment:'credit',totals:{grossMinor:100,vatMinor:15,retentionMinor:5,dueMinor:110}}],projectCosts:[],retentionReleases:[],clientAdvances:[],clientAdvanceRefunds:[]},
 inventory:{stockMoves:[{id:5,itemId:3,date:'2026-01-01',qtyDelta:3,balanceAfter:3,reason:'افتتاحي',docType:'opening',docId:0,byUser:'مالك'}],batches:[],serials:[],variantStocks:[]},
})
describe('تركيب مسودات المجالات داخل معاملة ذاكرة مستقلة',()=>{
 it('يحفظ ويسترجع مجموعات المصدرين والمخزون معاً دون تغيير أدلة أو ترتيب',()=>{
  const db=memory(), data=input();try{
   db.transaction(()=>{importCoreDomainDraft(db,JSON.stringify(data.core));importAccountingDomainDraft(db,data.journal,data.fiscalYears);importInventoryDomainDraft(db,data.inventory);importProjectFinanceDraft(db,data.projectFinance)})()
   expect(exportCoreDomainDraft(db)).toEqual(data.core)
   expect(exportAccountingDomainDraft(db)).toEqual({journal:data.journal,fiscalYears:data.fiscalYears})
   expect(exportInventoryDomainDraft(db)).toEqual(data.inventory)
   expect(exportProjectFinanceDraft(db)).toEqual(data.projectFinance)
   expect(db.pragma('foreign_key_check')).toEqual([])
  }finally{db.close()}
 })
 it('يُرجع المجموعات الثلاث عند فشل علاقة مؤجلة في نهاية المعاملة الخارجية',()=>{
  const db=memory(), data=input();data.inventory.stockMoves[0].itemId=999
  try{
   expect(()=>db.transaction(()=>{importCoreDomainDraft(db,JSON.stringify(data.core));importAccountingDomainDraft(db,data.journal,data.fiscalYears);importInventoryDomainDraft(db,data.inventory);importProjectFinanceDraft(db,data.projectFinance)})()).toThrow()
   for(const table of ['domain_core_manifest','domain_branches','domain_journal_entries','domain_accounting_manifest','domain_stock_moves','domain_inventory_manifest','domain_project_extracts','domain_project_finance_manifest']) expect(db.prepare(`SELECT COUNT(*) n FROM ${table}`).get()).toEqual({n:0})
  }finally{db.close()}
 })
})
