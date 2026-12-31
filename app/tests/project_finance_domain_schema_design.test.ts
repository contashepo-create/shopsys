// @vitest-environment node
import { readFileSync } from 'node:fs'
import Database from 'better-sqlite3'
import { describe,expect,it } from 'vitest'
const names=['core-domain-draft.sql','accounting-domain-draft.sql','project-finance-domain-draft.sql']
function memory(){const db=new Database(':memory:');db.pragma('foreign_keys=ON');for(const name of names)db.exec(readFileSync(new URL(`../desktop/sqlite/design/${name}`,import.meta.url),'utf8'));return db}
const project=`INSERT INTO domain_projects(id,position,branch_id,client_id,code,name_ar,client_name,contract_value_minor,retention_percent,start_date,status,notes,extension_json) VALUES(1,0,NULL,NULL,'P','مشروع','عميل',10000,5,'2026-01-01','active','','{}')`
const journal=`INSERT INTO domain_journal_entries(id,position,entry_number,date,description,source_type,source_id,created_by,created_at,line_count,present_keys_json,extension_json) VALUES(2,0,1,'2026-01-01','قيد','project_extract',1,'مالك','2026-01-01',0,'[]','{}')`
const extract=`INSERT INTO domain_project_extracts(id,position,project_id,journal_entry_id,extract_number,date,description,payment,gross_minor,vat_minor,retention_minor,due_minor,line_count,present_keys_json,totals_extra_json,extension_json) VALUES(3,0,1,2,'PRX-3','2026-01-01','مستخلص','credit',10000,1500,500,11000,NULL,'[]','{"oldTotalField":true}','{"advanceAllocations":[{"advanceId":8,"amountMinor":250}]}')`
const cost=`INSERT INTO domain_project_costs(id,position,project_id,journal_entry_id,date,kind,description,amount_minor,payment,present_keys_json,extension_json) VALUES(4,0,1,2,'2026-01-01','material','تكلفة',2000,'cash','[]','{"lines":[{"old":1}]}')`
const release=`INSERT INTO domain_retention_releases(id,position,project_id,journal_entry_id,date,amount_minor,present_keys_json,extension_json) VALUES(5,0,1,2,'2026-02-01',500,'[]','{"allocationEvidence":{"version":1}}')`
describe('مسودة تمويل المشاريع — معزولة وغير معتمدة',()=>{
 it('تحفظ مبالغ المستخلص والمحتجز وربط المشروع والقيد وأدلة التاريخ',()=>{
  const db=memory();try{db.transaction(()=>{db.exec(extract);db.exec(cost);db.exec(release);db.exec(project);db.exec(journal)})()
   expect(db.prepare('SELECT gross_minor,vat_minor,retention_minor,due_minor,extension_json FROM domain_project_extracts').get()).toEqual({gross_minor:10000,vat_minor:1500,retention_minor:500,due_minor:11000,extension_json:'{"advanceAllocations":[{"advanceId":8,"amountMinor":250}]}'} )
   expect(db.prepare('SELECT amount_minor,extension_json FROM domain_retention_releases').get()).toEqual({amount_minor:500,extension_json:'{"allocationEvidence":{"version":1}}'})
   expect(db.pragma('foreign_key_check')).toEqual([])
  }finally{db.close()}
 })
 it('تتراجع عن كل المستندات عند فقد المشروع أو القيد، ولا تخمن بديلاً',()=>{
  for(const missing of ['project','journal']){const db=memory();try{expect(()=>db.transaction(()=>{db.exec(extract);db.exec(cost);db.exec(release);if(missing!=='project')db.exec(project);if(missing!=='journal')db.exec(journal)})()).toThrow();for(const table of ['domain_project_extracts','domain_project_costs','domain_retention_releases'])expect(db.prepare(`SELECT COUNT(*) n FROM ${table}`).get()).toEqual({n:0})}finally{db.close()}}
 })
 it('تبقي المستخلص القديم بلا قائمة أسطر مميزاً عن القائمة الفارغة',()=>{
  const db=memory();try{db.transaction(()=>{db.exec(project);db.exec(journal);db.exec(extract);db.exec(extract.replace('VALUES(3,0,','VALUES(6,1,').replace("11000,NULL,'[]'","11000,0,'[\"lines\"]'"))})()
   expect(db.prepare('SELECT line_count,present_keys_json FROM domain_project_extracts ORDER BY position').all()).toEqual([{line_count:null,present_keys_json:'[]'},{line_count:0,present_keys_json:'["lines"]'}])
  }finally{db.close()}
 })
})

import { importProjectFinanceDraft,exportProjectFinanceDraft,projectFinanceDraftKnownFieldGroups } from '../desktop/sqlite/design/project-finance-domain-codec.ts'
import ts from 'typescript'
const input=()=>({
 projectExtracts:[{id:3,projectId:1,journalEntryId:2,extractNumber:'PRX-3',date:'2026-01-01',description:'مستخلص',payment:'credit',totals:{grossMinor:10000,vatMinor:1500,retentionMinor:500,dueMinor:11000,legacyTotal:'قديم'},lines:[{boqItemId:9,code:'B',descriptionAr:'بند',prevProgressPercent:0,newProgressPercent:50,lineValueMinor:10000,contractQty:1.25,previousQtyEstimated:false,legacy:'x'}],advanceAllocations:[{advanceId:8,amountMinor:250}],refunds:[{amountMinor:50}],isFinal:false},
 {id:6,projectId:1,journalEntryId:2,extractNumber:'PRX-6',date:'2026-01-02',description:'قديم',payment:'cash',totals:{grossMinor:1,vatMinor:0,retentionMinor:0,dueMinor:1}}],
 projectCosts:[{id:4,projectId:1,journalEntryId:2,date:'2026-01-01',kind:'material',description:'تكلفة',amountMinor:2000,payment:'cash',treasury:null,nonBillable:false,lines:[{legacy:true}]}],
 retentionReleases:[{id:5,projectId:1,journalEntryId:2,date:'2026-02-01',amountMinor:500,allocationEvidence:{version:1,allocations:[{extractId:3,amountMinor:500}]}}],
 clientAdvances:[{id:8,projectId:1,journalEntryId:2,date:'2026-01-01',amountMinor:1000,recoveredMinor:250,tax:null,paymentEvidence:{version:1,treasuryCode:'1101'}}],
 clientAdvanceRefunds:[{id:9,advanceId:8,projectId:1,journalEntryId:2,originEntryId:2,number:'RF-9',date:'2026-01-02',amountMinor:100,netMinor:100,vatMinor:0,treasury:'1101',evidenceReference:'REF',taxNoticeReference:null,reason:'سبب',confirmed:true,createdBy:'مالك',createdAt:'2026-01-02',taxEvidenceSnapshot:null}],
})
it('يعيد مبالغ المستخلص وأسطُره والمصروف والمحتجز مع الغائب وnull والأدلة دون إسقاط',()=>{
 const db=memory(),data=input();try{db.transaction(()=>{db.exec(project);db.exec(journal);importProjectFinanceDraft(db,data)})();expect(exportProjectFinanceDraft(db)).toEqual(data)}finally{db.close()}
})
it('يكشف نقص آخر مستخلص أو سطره ودليل المجموعة وتغيير حقول الإجماليات',()=>{
 for(const sql of ['DELETE FROM domain_project_extracts WHERE id=6','DELETE FROM domain_project_extract_lines WHERE extract_id=3',"DELETE FROM domain_project_finance_manifest WHERE collection='retentionReleases'","UPDATE domain_project_extracts SET totals_extra_json='{\"grossMinor\":42}' WHERE id=3"]) {
  const db=memory();try{db.transaction(()=>{db.exec(project);db.exec(journal);importProjectFinanceDraft(db,input())})();db.exec(sql);expect(()=>exportProjectFinanceDraft(db)).toThrow()}finally{db.close()}
 }
})
it('يرفض نوع مبلغ غير دقيق ومرجع مشروع يتيم ويتراجع عن كل المجموعات',()=>{
 for(const failure of ['amount','project','infinite']){const db=memory(),data=input();try{
  db.exec(project);db.exec(journal)
  if(failure==='amount')data.projectCosts[0].amountMinor=1.5
  if(failure==='project')data.retentionReleases[0].projectId=999
  if(failure==='infinite')(data.projectCosts[0] as Record<string,unknown>).legacy=Infinity
  expect(()=>importProjectFinanceDraft(db,data)).toThrow()
  for(const table of ['domain_project_extracts','domain_project_extract_lines','domain_project_costs','domain_retention_releases','domain_client_advance_refunds','domain_client_advances','domain_project_finance_manifest'])expect(db.prepare(`SELECT COUNT(*) n FROM ${table}`).get()).toEqual({n:0})
 }finally{db.close()}}
})
it('يرفض قاعدة ملفية ومفاتيح خارجية معطلة وهدفاً سبق ملؤه',()=>{
 const db=memory();try{db.exec(project);db.exec(journal);importProjectFinanceDraft(db,input());expect(()=>importProjectFinanceDraft(db,input())).toThrow(/ليس فارغاً/)}finally{db.close()}
 const file=new Database(''),noForeignKeys=new Database(':memory:');try{file.pragma('foreign_keys=ON');noForeignKeys.pragma('foreign_keys=OFF');for(const candidate of [file,noForeignKeys])expect(()=>importProjectFinanceDraft(candidate,input())).toThrow(/قاعدة ذاكرة/)}finally{file.close();noForeignKeys.close()}
})

it('يراجع تغطية حقول المستخلص والمصروف والمحتجز وإجمالياته وسطوره الحالية',()=>{
 const repo=ts.createSourceFile('repo.ts',readFileSync(new URL('../src/data/repo.ts',import.meta.url),'utf8'),ts.ScriptTarget.Latest,true)
 const contract=ts.createSourceFile('contracting.ts',readFileSync(new URL('../src/core/contracting.ts',import.meta.url),'utf8'),ts.ScriptTarget.Latest,true)
 const declarations=[['projectExtracts',repo,'ProjectExtract'],['projectCosts',repo,'ProjectCost'],['retentionReleases',repo,'RetentionRelease'],['extractTotals',contract,'ExtractTotals']] as const
 const coverage=projectFinanceDraftKnownFieldGroups()
 function assertFields(group:string,members:ts.NodeArray<ts.TypeElement>){
  const keys=members.map(member=>{if(!ts.isPropertySignature(member)||!ts.isIdentifier(member.name))throw new Error('حقل غير مدعوم');return member.name.text})
  const expected=[...coverage[group].columns,...coverage[group].extra]
  expect(new Set(expected).size).toBe(expected.length);expect(expected.sort()).toEqual(keys.sort())
 }
 for(const [group,file,name] of declarations){const node=file.statements.find(node=>ts.isInterfaceDeclaration(node)&&node.name.text===name);if(!node||!ts.isInterfaceDeclaration(node))throw new Error(`واجهة مفقودة: ${name}`);assertFields(group,node.members)}
 const extract=repo.statements.find(node=>ts.isInterfaceDeclaration(node)&&node.name.text==='ProjectExtract')
 if(!extract||!ts.isInterfaceDeclaration(extract))throw new Error('واجهة مفقودة')
 const lines=extract.members.find(member=>ts.isPropertySignature(member)&&member.name.getText(repo)==='lines')
 if(!lines||!ts.isPropertySignature(lines)||!lines.type||!ts.isArrayTypeNode(lines.type)||!ts.isTypeLiteralNode(lines.type.elementType))throw new Error('شكل الأسطر تغير')
 assertFields('extractLines',lines.type.elementType.members)
 const dataState=repo.statements.find(node=>ts.isInterfaceDeclaration(node)&&node.name.text==='DataState')
 if(!dataState||!ts.isInterfaceDeclaration(dataState))throw new Error('مخزن البيانات مفقود')
 for(const name of ['clientAdvances','clientAdvanceRefunds']){
  const member=dataState.members.find(node=>ts.isPropertySignature(node)&&node.name.getText(repo)===name)
  if(!member||!ts.isPropertySignature(member)||!member.type||!ts.isArrayTypeNode(member.type)||!ts.isTypeLiteralNode(member.type.elementType))throw new Error(`شكل الدفعات تغير: ${name}`)
  assertFields(name,member.type.elementType.members)
 }

})

it('يحافظ على دليل الدفعة والرد ويرفض رداً لدفعة غير موجودة مع التراجع عن مجموعات المشروع',()=>{
 const db=memory(), data=input();try{
  db.exec(project);db.exec(journal);data.clientAdvanceRefunds[0].advanceId=999
  expect(()=>importProjectFinanceDraft(db,data)).toThrow()
  for(const table of ['domain_project_extracts','domain_client_advances','domain_client_advance_refunds','domain_project_finance_manifest'])expect(db.prepare(`SELECT COUNT(*) n FROM ${table}`).get()).toEqual({n:0})
 }finally{db.close()}
})
it('يحفظ المصروف العام الصريح null دون مشروع ولا يجيز مشروعاً يتيماً',()=>{
 const db=memory(),data=input();try{
  db.exec(project);db.exec(journal)
  ;(data.projectCosts[0] as {projectId:number|null}).projectId=null
  importProjectFinanceDraft(db,data)
  expect(exportProjectFinanceDraft(db)).toEqual(data)
  expect(db.pragma('foreign_key_check')).toEqual([])
 }finally{db.close()}
})
