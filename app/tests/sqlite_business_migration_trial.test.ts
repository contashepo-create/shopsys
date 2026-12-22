import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildBusinessTrial, verifyBusinessTrial } from '../desktop/sqlite/businessMigrationTrial.ts'

const dataset = () => ({ branches: [{ id: 1, nameAr: 'أ' }, { id: 2, nameAr: 'ب' }], customers: [{ id: 1, branchId: 1, nameAr: 'عميل', extra: { image: 'data:image/png;base64,YQ==' } }], projects: [{ id: 3, branchId: 2, clientId: 1, nameAr: 'مشروع', contractValueMinor: 100 }], sales: [{ id: 4, branchId: 1, customerId: 1, projectId: 3, date: '2026-01-01', totals: { totalMinor: 110 }, lines: [{ itemId: 2, qty: 1.5, unitPriceMinor: 100 }] }] })
function fixture(state: unknown) {
 const dir = mkdtempSync(join(tmpdir(), 'business-trial-')), path = join(dir, 'source.db'), db = new Database(path)
 db.exec('CREATE TABLE snapshots(store_name TEXT PRIMARY KEY,payload_json TEXT)')
 db.prepare('INSERT INTO snapshots VALUES (?, ?)').run('shopsys-data', JSON.stringify({ state, version: 28 })); db.close()
 return { dir, path }
}
describe('تجربة ترحيل الفروع والعملاء والمشاريع والبيع', () => {
 it('يطابق المجالات الخمسة بعد إعادة الفتح ويكتشف تغيير عمود أو سطر', () => {
  const {dir,path}=fixture(dataset()), source=new Database(path,{readonly:true}), file=join(dir,'target.db'), target=new Database(file)
  try {
   expect(buildBusinessTrial(source,target)).toEqual({branches:2,customers:1,projects:1,sales:1,saleLines:1,missingBranchLinks:0,missingCustomerLinks:0,missingProjectLinks:0})
   target.close(); const opened=new Database(file)
   try { expect(() => verifyBusinessTrial(source,opened)).not.toThrow(); opened.prepare('UPDATE trial_sale_lines SET quantity=2').run(); expect(() => verifyBusinessTrial(source,opened)).toThrow(/غير متطابق/) } finally { opened.close() }
  } finally {source.close(); if(target.open)target.close(); rmSync(dir,{recursive:true,force:true})}
 })
 it('يبلغ العلاقات المفقودة دون اختراع عميل أو تغيير التاريخ', () => {
  const data=dataset(); data.projects[0].clientId=999
  const {dir,path}=fixture(data), source=new Database(path,{readonly:true}), target=new Database(':memory:')
  try {expect(buildBusinessTrial(source,target).missingCustomerLinks).toBe(1); expect(() => verifyBusinessTrial(source,target)).not.toThrow()} finally {source.close();target.close();rmSync(dir,{recursive:true,force:true})}
 })
 it('فشل المعرفات المكررة أو المبلغ غير الآمن يتراجع عن الجداول بالكامل', () => {
  const data=dataset(); data.branches.push({...data.branches[0]})
  const {dir,path}=fixture(data), source=new Database(path,{readonly:true}), target=new Database(':memory:')
  try {expect(() => buildBusinessTrial(source,target)).toThrow(); expect(target.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()).toEqual([])} finally {source.close();target.close();rmSync(dir,{recursive:true,force:true})}
 })
 it('يرفض نفس الملف والهدف غير الفارغ والمصدر القابل للكتابة', () => {
  const {dir,path}=fixture(dataset()), source=new Database(path,{readonly:true}), same=new Database(path), target=new Database(':memory:')
  try {expect(() => buildBusinessTrial(source,same)).toThrow(/الملف نفسه/); target.exec('CREATE TABLE keep(id INTEGER)'); expect(() => buildBusinessTrial(source,target)).toThrow(/ليست فارغة/); expect(() => buildBusinessTrial(same,target)).toThrow(/للقراءة فقط/)} finally {source.close();same.close();target.close();rmSync(dir,{recursive:true,force:true})}
 })
})

it('يرفض المبالغ غير الصحيحة بدل تقريبها، ويلغي كل الجداول', () => {
 const data=dataset(); data.sales[0].totals.totalMinor=1.5
 const {dir,path}=fixture(data), source=new Database(path,{readonly:true}), target=new Database(':memory:')
 try {
  const before=source.prepare('SELECT payload_json FROM snapshots').get()
  expect(() => buildBusinessTrial(source,target)).toThrow(/قيمة عددية غير صالحة/)
  expect(target.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()).toEqual([])
  expect(source.prepare('SELECT payload_json FROM snapshots').get()).toEqual(before)
 } finally {source.close();target.close();rmSync(dir,{recursive:true,force:true})}
})
