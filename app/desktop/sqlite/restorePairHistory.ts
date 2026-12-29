/** تحقق محافظ من زوج الاستعادة في العملية الرئيسية؛ لا يستبدل الصلاحية والنسخ والحاجز. */
import type { ShopsysDatabase } from './storage.ts'
import { decryptSnapshot } from '../snapshotKeyProbe.ts'
import { assertJournalHistoryPreserved, assertFiscalYearsPreserved } from '../../src/core/ledgerHistoryGuard.ts'
import { assertJournalSnapshotSafe } from '../../src/core/ledgerSnapshotGuard.ts'
import { assertProjectDeletionSnapshotSafe } from '../../src/core/projectDeletionSnapshotGuard.ts'
import { assertProjectDocumentHistoryPreserved } from '../../src/core/projectDocumentHistoryGuard.ts'
import { assertProjectFinancialHistoryPreserved } from '../../src/core/projectFinancialHistoryGuard.ts'
import { assertPayrollProjectHistoryPreserved } from '../../src/core/payrollProjectHistoryGuard.ts'
import { assertMaterialIssueHistoryPreserved } from '../../src/core/materialIssueHistoryGuard.ts'
import { assertContactHistoriesPreserved } from '../../src/core/customerProfile.ts'
import { assertLetterCountersPreserved } from '../../src/core/letterCounterHistoryGuard.ts'
import { assertRestoreRecordsPreserved } from '../../src/core/restoreRecordsGuard.ts'
import { assertAttachmentRestorePreserved } from '../../src/core/attachmentRestoreGuard.ts'
import type { JournalEntry } from '../../src/core/ledger.ts'
import type { FiscalYear } from '../../src/core/fiscal.ts'

type Pair = Parameters<ShopsysDatabase['saveSnapshotPair']>[0]
function state(payload: string | null, key: Buffer, required: boolean): Record<string, unknown> {
  if (payload == null) {
    if (required) throw new Error('لقطة الاستعادة مفقودة')
    return {}
  }
  let parsed: unknown
  try { parsed = JSON.parse(payload.startsWith('enc:') ? decryptSnapshot(payload, key) : payload) as unknown }
  catch { throw new Error('تعذرت قراءة لقطة الاستعادة أو فكها') }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('لقطة الاستعادة غير صالحة')
  const root = parsed as Record<string, unknown>
  const value = Object.hasOwn(root, 'state') ? root.state : root
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('حالة الاستعادة غير صالحة')
  const result = value as Record<string, unknown>
  if (Object.keys(result).some(field => field === '__proto__' || field === 'prototype' || field === 'constructor')) throw new Error('حالة الاستعادة تحتوي حقلاً محظوراً')
  return result
}

/** يُستدعى تحت قفل SQLite نفسه الذي سيحفظ الدفعة؛ ليس قناة استعادة مستقلة. */
export function assertRestorePairHistory(db: Pick<ShopsysDatabase, 'getSnapshotPair'>, input: Pair, key: Buffer): void {
  if (!input || !Array.isArray(input.snapshots) || input.snapshots.length !== 2) throw new Error('زوج الاستعادة غير صالح')
  const nextApp = input.snapshots.filter(row => row?.storeName === 'shopsys-app')
  const nextData = input.snapshots.filter(row => row?.storeName === 'shopsys-data')
  if (nextApp.length !== 1 || nextData.length !== 1) throw new Error('يجب تحديد كل مخزن مرة واحدة')
  const [oldAppRow, oldDataRow] = db.getSnapshotPair()
  if (oldAppRow.revision !== nextApp[0].expectedRevision || oldDataRow.revision !== nextData[0].expectedRevision) throw new Error('تعارض مراجعات لقطتي الاستعادة')
  const oldApp = state(oldAppRow.payloadJson, key, false), oldData = state(oldDataRow.payloadJson, key, false)
  const app = state(nextApp[0].payloadJson, key, true), data = state(nextData[0].payloadJson, key, true)
  const journal = oldData.journal === undefined ? [] : oldData.journal
  const years = oldApp.fiscalYears === undefined ? [] : oldApp.fiscalYears
  assertJournalHistoryPreserved(journal as JournalEntry[], data.journal)
  assertFiscalYearsPreserved(years as FiscalYear[], app.fiscalYears)
  if (Array.isArray(data.journal) && data.journal.length > (journal as unknown[]).length) {
    const nextYears = Array.isArray(app.fiscalYears) ? app.fiscalYears as FiscalYear[] : []
    assertJournalSnapshotSafe({ ...data, fiscalYears: nextYears }, nextYears, undefined, journal as JournalEntry[])
  }
  assertProjectDeletionSnapshotSafe(oldData, data)
  assertProjectDocumentHistoryPreserved(oldData, data)
  assertProjectFinancialHistoryPreserved(oldData, data)
  assertPayrollProjectHistoryPreserved(oldData, data)
  assertMaterialIssueHistoryPreserved(oldData, data)
  assertContactHistoriesPreserved(oldData, data)
  assertLetterCountersPreserved(oldData, data)
  assertRestoreRecordsPreserved(oldData, data)
  assertAttachmentRestorePreserved(oldData, data)
}

/** تجربة معزولة: الفحص والحفظ تحت حجز كتابة واحد، دون تعريض IPC. */
export function commitHistoryCheckedRestorePair(db: ShopsysDatabase, input: Pair, key: Buffer): ReturnType<ShopsysDatabase['saveSnapshotPair']> {
  return db.raw.transaction(() => {
    assertRestorePairHistory(db, input, key)
    return db.saveSnapshotPair(input)
  }).immediate()
}
