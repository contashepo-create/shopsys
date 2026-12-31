/** تحقق محافظ من زوج الاستعادة في العملية الرئيسية؛ لا يستبدل الصلاحية والنسخ والحاجز. */
import { isDeepStrictEqual } from 'node:util'
import type { ShopsysDatabase } from './storage.ts'
import { assertRestoreEvidence, readRestoreEvidence } from './restorePairEvidence.ts'
import { decryptSnapshot } from '../snapshotKeyProbe.ts'
import { assertJournalHistoryPreserved, assertFiscalYearsPreserved } from '../../src/core/ledgerHistoryGuard.ts'
import { assertJournalSnapshotSafe } from '../../src/core/ledgerSnapshotGuard.ts'
import { assertProjectDeletionSnapshotSafe } from '../../src/core/projectDeletionSnapshotGuard.ts'
import { assertProjectSurveyHistoryPreserved } from '../../src/core/projectSurveyHistoryGuard.ts'
import { assertProjectDocumentHistoryPreserved } from '../../src/core/projectDocumentHistoryGuard.ts'
import { assertProjectFinancialHistoryPreserved } from '../../src/core/projectFinancialHistoryGuard.ts'
import { assertPayrollProjectHistoryPreserved } from '../../src/core/payrollProjectHistoryGuard.ts'
import { assertMaterialIssueHistoryPreserved } from '../../src/core/materialIssueHistoryGuard.ts'
import { assertDailyWorkHistoryPreserved } from '../../src/core/dailyWorkHistoryGuard.ts'
import { assertBondHistoryPreserved } from '../../src/core/bondHistoryGuard.ts'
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
  const oldAudit = oldData.auditLog === undefined ? [] : oldData.auditLog
  const nextAudit = data.auditLog === undefined ? [] : data.auditLog
  if (!Array.isArray(oldAudit) || !Array.isArray(nextAudit)) throw new Error('سجل التدقيق غير صالح')
  const oldAuditIds = new Set<number>()
  for (const event of oldAudit) {
    if (!event || typeof event !== 'object' || Array.isArray(event)) throw new Error('حدث التدقيق المحلي غير صالح')
    const id = (event as Record<string, unknown>).id
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 || oldAuditIds.has(id)) throw new Error('معرف التدقيق المحلي غير صالح أو مكرر')
    oldAuditIds.add(id)
    const matches = nextAudit.filter(item => item && typeof item === 'object' && !Array.isArray(item) && (item as Record<string, unknown>).id === id)
    if (matches.length !== 1 || !isDeepStrictEqual(matches[0], event)) throw new Error('الاستعادة تسقط أو تغيّر حدث تدقيق محلياً')
  }
  if (Array.isArray(data.journal) && data.journal.length > (journal as unknown[]).length) {
    const nextYears = Array.isArray(app.fiscalYears) ? app.fiscalYears as FiscalYear[] : []
    assertJournalSnapshotSafe({ ...data, fiscalYears: nextYears }, nextYears, undefined, journal as JournalEntry[])
  }
  assertProjectDeletionSnapshotSafe(oldData, data)
  assertProjectDocumentHistoryPreserved(oldData, data)
  assertProjectSurveyHistoryPreserved(oldData, data)
  assertProjectFinancialHistoryPreserved(oldData, data)
  assertPayrollProjectHistoryPreserved(oldData, data)
  assertMaterialIssueHistoryPreserved(oldData, data)
  assertContactHistoriesPreserved(oldData, data)
  assertDailyWorkHistoryPreserved(oldData, data)
  assertBondHistoryPreserved(oldData, data)
  assertLetterCountersPreserved(oldData, data)
  assertRestoreRecordsPreserved(oldData, data)
  assertAttachmentRestorePreserved(oldData, data)
}

/** تجربة معزولة: الفحص والحفظ تحت حجز كتابة واحد، دون تعريض IPC. */
export function commitHistoryCheckedRestorePair(db: ShopsysDatabase, input: Pair, key: Buffer): ReturnType<ShopsysDatabase['saveSnapshotPair']> {
  return db.raw.transaction(() => {
    // علامة مستقلة لا تُنشأ إلا في المعاملة التي اجتازت فحص التاريخ. لا
    // نثق بإيصال عادي ربما أنشأته قناة حفظ أخرى دون هذا الفحص.
    db.raw.exec('CREATE TABLE IF NOT EXISTS history_checked_restore_receipts (idempotency_key TEXT PRIMARY KEY)')
    const checked = db.raw.prepare('SELECT 1 FROM history_checked_restore_receipts WHERE idempotency_key = ?').get(input?.idempotencyKey)
    if (checked) {
      // saveSnapshotPair يفحص تطابق الطلب الكامل واللقطتين الحاليتين قبل رد الإيصال.
      const replay = db.saveRestorePairWithLegacyKey(input, key)
      if (!replay.replayed) throw new Error('إيصال الاستعادة المتحقق غير مطابق — راجع البيانات')
      const data = input.snapshots.find(row => row.storeName === 'shopsys-data')
      if (!data) throw new Error('لقطة البيانات مفقودة من الإيصال')
      assertRestoreEvidence(db.raw, state(data.payloadJson, key, true), readRestoreEvidence(db.raw))
      return replay
    }
    assertRestorePairHistory(db, input, key)
    const before = readRestoreEvidence(db.raw)
    const saved = db.saveRestorePairWithLegacyKey(input, key)
    // لا نمنح علامة تحقق لإيصال عادي قديم مرّ خارج هذا المسار.
    if (saved.replayed) throw new Error('إيصال الاستعادة لم يُتحقق من تاريخه — راجع البيانات')
    const data = input.snapshots.find(row => row.storeName === 'shopsys-data')!
    assertRestoreEvidence(db.raw, state(data.payloadJson, key, true), before)
    db.raw.prepare('INSERT INTO history_checked_restore_receipts (idempotency_key) VALUES (?)').run(input.idempotencyKey)
    return saved
  }).immediate()
}
