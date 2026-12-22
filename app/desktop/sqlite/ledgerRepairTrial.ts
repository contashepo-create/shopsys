/** تجربة تصحيح أدلة معزولة فقط؛ لا تُستدعى من التطبيق ولا تكتب على المصدر. */
import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { copyDatabaseSafely } from '../databaseSafety.ts'
import { reconcileLedgerEvidence } from './ledgerReconciliation.ts'
type Row = Record<string, unknown>
const isRow = (x: unknown): x is Row => x !== null && typeof x === 'object' && !Array.isArray(x)
function ledger(db: Database.Database): Row[] {
  const snap=db.prepare("SELECT payload_json FROM snapshots WHERE store_name='shopsys-data'").get() as {payload_json:string} | undefined
  if (!snap?.payload_json) throw new Error('لقطة اليومية مفقودة')
  const p: unknown=JSON.parse(snap.payload_json), state=isRow(p) && Object.hasOwn(p,'state') ? p.state : p
  if (!isRow(state) || !Array.isArray(state.journal) || !state.journal.every(isRow)) throw new Error('لقطة اليومية غير صالحة')
  return state.journal
}
function opposite(a: unknown,b: unknown): boolean {
  if (!isRow(a)||!isRow(b)||typeof a.accountCode!=='string'||!a.accountCode||a.accountCode!==b.accountCode || !Number.isSafeInteger(a.debit)||!Number.isSafeInteger(a.credit) || (a.debit as number)<0 || (a.credit as number)<0 || a.debit!==b.credit || a.credit!==b.debit) return false
  return ['costCenterId','partyKind','partyId','relatedBranchId'].every(k=>(a[k]??null)===(b[k]??null))
}
/** ينسخ الأصل مرتين إلى مجلد خاص، ويتحقق من الدليل قبل تصحيح علامة SQL في النسخة فقط. */
export async function createLedgerRepairTrial(source: string, parent: string): Promise<{ directory: string; repairedMarkers: number }> {
  const dir=mkdtempSync(join(parent,'shopsys-ledger-trial-'))
  try {
    const baseline=join(dir,'original.db'), working=join(dir,'repaired.db')
    await copyDatabaseSafely(source,baseline); await copyDatabaseSafely(baseline,working)
    const before=new Database(baseline,{readonly:true,fileMustExist:true})
    let snapshot: string, changes: {id:number;reversal:number}[]
    try {
      const r=reconcileLedgerEvidence(before), j=r.journal, a=r.audit
      if (j.duplicateIds||j.invalidIds||j.missingInTable||j.extraInTable||j.invalidLinesJson||a.duplicateIds||a.invalidIds||a.missingInTable||a.extraInTable||a.mismatchedRows||Object.keys(j.mismatchesByField).some(k=>k!=='reversedByEntryId')) throw new Error('توجد اختلافات أخرى في الأدلة — لا يصحح النموذج أي شيء')
      const snap=before.prepare("SELECT payload_json FROM snapshots WHERE store_name='shopsys-data'").get() as {payload_json:string};snapshot=snap.payload_json
      const entries=ledger(before), sql=new Map((before.prepare('SELECT id,reversed_by_entry_id,reverses_entry_id FROM journal').all() as {id:number;reversed_by_entry_id:number|null;reverses_entry_id:number|null}[]).map(r=>[r.id,r]))
      changes=[]
      for (const e of entries) {
        const original=sql.get(e.id as number)
        if (!original || (original.reversed_by_entry_id??null)===(e.reversedByEntryId??null)) continue
        const revId=e.reversedByEntryId
        if (original.reversed_by_entry_id!==null||!Number.isSafeInteger(revId)||(revId as number)<=0) throw new Error('علامة العكس مختلفة أو غير صالحة — يتطلب مراجعة')
        const matches=entries.filter(r=>r.id===revId), claims=entries.filter(r=>r.reversesEntryId===e.id || (r.sourceType==='reversal'&&r.sourceId===e.id)), r=matches[0], sr=sql.get(revId as number)
        const originals=e.lines, reversals=r?.lines
        if (matches.length!==1||claims.length!==1||claims[0]!==r||!r||r.sourceType!=='reversal'||r.sourceId!==e.id||r.reversesEntryId!==e.id||r.reversedByEntryId!=null||(r.branchId??null)!==(e.branchId??null)||!sr||sr.reverses_entry_id!==e.id||sr.reversed_by_entry_id!==null||!Array.isArray(originals)||!Array.isArray(reversals)||originals.length!==reversals.length||!(originals.length>=2||(e.memoOnly===true&&originals.length===0))||!originals.every((line,i)=>opposite(line,reversals[i]))) throw new Error('دليل قيد العكس غير مكتمل — لا تعديل')
        changes.push({id:e.id as number,reversal:revId as number})
      }
      if(changes.length!==j.mismatchedRows) throw new Error('تعذرت مطابقة جميع اختلافات العكس')
    } finally {before.close()}
    const db=new Database(working,{fileMustExist:true})
    try {
      db.transaction(()=>{
        const current=db.prepare("SELECT payload_json FROM snapshots WHERE store_name='shopsys-data'").get() as {payload_json:string}
        if(current.payload_json!==snapshot) throw new Error('تغيرت اللقطة أثناء التجربة')
        const update=db.prepare('UPDATE journal SET reversed_by_entry_id=? WHERE id=? AND reversed_by_entry_id IS NULL')
        for(const row of changes) if(update.run(row.reversal,row.id).changes!==1) throw new Error('تغير دليل القيد أثناء التجربة')
      })()
    } finally {db.close()}
    const after=new Database(working,{readonly:true,fileMustExist:true})
    try {const report=reconcileLedgerEvidence(after);if(report.journal.mismatchedRows||report.journal.missingInTable||report.journal.extraInTable||report.audit.mismatchedRows) throw new Error('فشلت مطابقة الأدلة بعد التجربة');if(after.pragma('integrity_check',{simple:true})!=='ok') throw new Error('فشل فحص سلامة النسخة') } finally {after.close()}
    return {directory:dir,repairedMarkers:changes.length}
  } catch (error) {rmSync(dir,{recursive:true,force:true});throw error}
}
