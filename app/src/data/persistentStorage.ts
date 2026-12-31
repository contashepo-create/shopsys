import type { StateStorage } from 'zustand/middleware'
import { desktopBridge, type DesktopAuditEvent, type DesktopDatabaseBridge, type DesktopJournalEntry, type DesktopJournalLine } from './desktopBridge.ts'
import { secureStorage } from './secureStorage.ts'
import { assertQuantityChangeLinks } from '../core/projectExtractQuantity.ts'
import { assertFinancialEntityProfiles, type FinancialEntityProfile } from '../core/financialEntities.ts'
import { assertDailyWorkHistoryPreserved } from '../core/dailyWorkHistoryGuard.ts'
import { assertBondHistoryPreserved } from '../core/bondHistoryGuard.ts'
import { assertContactHistoriesPreserved } from '../core/customerProfile.ts'
import { assertLetterCountersPreserved } from '../core/letterCounterHistoryGuard.ts'
import { assertMaterialIssueHistoryPreserved } from '../core/materialIssueHistoryGuard.ts'
import { assertProjectSurveyHistoryPreserved } from '../core/projectSurveyHistoryGuard.ts'
import { assertProjectDocumentHistoryPreserved } from '../core/projectDocumentHistoryGuard.ts'
import { assertProjectOperationalHistoryPreserved } from '../core/projectOperationalHistoryGuard.ts'
import { assertProjectFinalHistoryPreserved, assertProjectFinancialHistoryPreserved } from '../core/projectFinancialHistoryGuard.ts'
import { assertFinalReopenHistoryPreserved } from '../core/finalExtractReopen.ts'
import { assertIfrsHistoryPreserved } from '../core/ifrsHistoryGuard.ts'
import { assertPayrollProjectHistoryPreserved } from '../core/payrollProjectHistoryGuard.ts'
import { assertJournalHistoryPreserved } from '../core/ledgerHistoryGuard.ts'
import { wipedBranchIds, withoutWipedBranchRows } from '../core/branchWipe.ts'
import { assertPurchaseExpenseCancellationsSafe } from '../core/purchaseExpenseCancellationGuard.ts'
import { assertPurchaseExpenseReversalsSafe } from '../core/purchaseExpenseReversal.ts'
import { assertProjectContractFieldsSafe } from '../core/contracting.ts'
import type { JournalEntry } from '../core/ledger.ts'
import type { BoqItem, ChangeOrder } from '../core/contracting.ts'

type CachedSnapshot = {
  revision: number
  payloadJson: string | null
}

/* لقطة سطح المكتب تُخزَّن الآن كنص JSON محلي داخل SQLite، لتجنّب ربط فتح
   البيانات بمفتاح جهاز يتعطل أو يتغير عند التحديث. التوافق مع اللقطات القديمة
   `enc:v1` باقٍ: تُفك بالمفتاح القديم عند نجاحه ثم تُحوّل إلى نص عادي مرة واحدة.
   لا تُشفّر كلمات المرور وبيانات الاعتماد هنا؛ لها secureStorage مستقل. */
const ENC_PREFIX = 'enc:v1:'

function b64uToBytes(s: string): Uint8Array {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)
  const raw = atob(b64)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

async function importAesKey(raw: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', raw as unknown as ArrayBuffer, { name: 'AES-GCM' }, false, ['decrypt'])
}

export async function decryptSnapshotForDevice(stored: string, keyBytes: Uint8Array): Promise<string> {
  const parts = stored.split(':')
  if (parts.length !== 4 || `${parts[0]}:${parts[1]}:` !== ENC_PREFIX) throw new Error('صيغة لقطة مشفرة غير معروفة')
  const iv = b64uToBytes(parts[2])
  const ct = b64uToBytes(parts[3])
  const key = await importAesKey(keyBytes)
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv as unknown as ArrayBuffer }, key, ct as unknown as ArrayBuffer)
  return new TextDecoder().decode(plain)
}

export function isEncryptedSnapshot(stored: string): boolean {
  return stored.startsWith('enc:')
}

/* v1.0.19: متاجر فشلت قراءتها من SQLite. عند الفشل لا يُعرض معالج «عميل جديد»
   ولا تُكتب الحالة الافتراضية فوق بيانات موجودة — الكتابة تُمنع حتى إعادة التشغيل. */
const failedStores = new Map<string, string>()

function reportStorageConflict(storeName: string, message: string): void {
  failedStores.set(storeName, message)
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('shopsys-storage-conflict', { detail: { storeName, message } }))
  }
}

/* 1.0.84: رسالة حارس الجلسة في العملية الرئيسية (desktop/main.ts — requireAuthorizedWebContents)؛
   الكتابة قبل الدخول تُؤجَّل لا تُسقط الترطيب. */
const UNAUTHORIZED_WRITE_MARKER = 'يلزم تسجيل الدخول قبل تنفيذ هذه العملية'
export function isUnauthorizedWriteError(error: unknown): boolean {
  return error instanceof Error && error.message.includes(UNAUTHORIZED_WRITE_MARKER)
}

/** فشل ترطيب متجر (ترحيل أو دمج أو كتابة ما بعد الترحيل) — يعرض شاشة الاسترداد بدل الانتظار اللانهائي. */
export function reportHydrationFailure(storeName: string, error: unknown): void {
  reportStorageConflict(storeName, `فشل فتح بيانات المتجر: ${error instanceof Error ? error.message : String(error)}`)
}

/** أخطاء قراءة المتاجر التي لم تُحمَّل (أو null) — تقرؤها الواجهة لعرض شاشة الاسترداد */
export function desktopStorageFailure(): string | null {
  if (failedStores.size === 0) return null
  return [...failedStores].map(([name, message]) => `${name}: ${message}`).join(' | ')
}

/** مفتاح ثابت لإعادة محاولة IPC بعد انقطاع الرد دون تكرار الحفظ. */
type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }

function isJsonRecord(value: JsonValue | undefined): value is { [key: string]: JsonValue } {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function jsonEqual(a: JsonValue | undefined, b: JsonValue | undefined): boolean {
  if (Object.is(a, b)) return true
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, index) => jsonEqual(item, b[index]))
  if (isJsonRecord(a) && isJsonRecord(b)) {
    const aKeys = Object.keys(a).sort()
    const bKeys = Object.keys(b).sort()
    return aKeys.length === bKeys.length && aKeys.every((key, index) => key === bKeys[index] && jsonEqual(a[key], b[key]))
  }
  return false
}

function arrayIdentity(items: JsonValue[]): string | null {
  const ids = items.map((item) => isJsonRecord(item) && (typeof item.id === 'string' || typeof item.id === 'number') ? String(item.id) : null)
  return ids.every((id): id is string => id !== null) && new Set(ids).size === ids.length ? 'stable-id-array' : null
}

/**
 * Three-way merge of serialized Zustand JSON. Independent object fields and
 * records with stable IDs can be combined. Concurrent edits to the same scalar
 * (or non-ID list) are rejected rather than silently choosing a stale writer.
 */
function mergeJson(base: JsonValue | undefined, local: JsonValue | undefined, remote: JsonValue | undefined, path = '$'): JsonValue | undefined {
  if (jsonEqual(local, base)) return remote
  if (jsonEqual(remote, base)) return local
  if (jsonEqual(local, remote)) return local

  if (isJsonRecord(base) && isJsonRecord(local) && isJsonRecord(remote)) {
    // حذف العرض قرار على المستند كله: لا يُدمج مع تحويله لمشروع أو تعديل محتواه
    // من نافذة أخرى، وإلا نتج مشروع بمرجع مخفي أو حذف محتوى لم يؤكد المستخدم حذفه.
    if (/\.quotations\[id=/.test(path) && (!jsonEqual(base.deletedAt, local.deletedAt) || !jsonEqual(base.deletedAt, remote.deletedAt))) {
      throw new Error(`تعارض حذف عرض سعر مع تعديل متزامن في ${path} — أعد تحميل البيانات قبل المتابعة`)
    }
    const merged: { [key: string]: JsonValue } = {}
    const keys = new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)])
    for (const key of keys) {
      const value = mergeJson(base[key], local[key], remote[key], `${path}.${key}`)
      if (value !== undefined) merged[key] = value
    }
    return merged
  }

  if (Array.isArray(base) && Array.isArray(local) && Array.isArray(remote)
      && arrayIdentity(base) !== null && arrayIdentity(local) !== null && arrayIdentity(remote) !== null) {
    const baseById = new Map(base.map((item) => [(item as { id: JsonValue }).id, item]))
    const localById = new Map(local.map((item) => [(item as { id: JsonValue }).id, item]))
    const remoteById = new Map(remote.map((item) => [(item as { id: JsonValue }).id, item]))
    const order = [...remote.map((item) => (item as { id: JsonValue }).id), ...local.map((item) => (item as { id: JsonValue }).id)]
    const merged: JsonValue[] = []
    const seen = new Set<JsonValue>()
    for (const id of order) {
      if (seen.has(id)) continue
      seen.add(id)
      const value = mergeJson(baseById.get(id), localById.get(id), remoteById.get(id), `${path}[id=${String(id)}]`)
      if (value !== undefined) merged.push(value)
    }
    return merged
  }

  throw new Error(`تعارض تعديل متزامن في ${path} — لم يُحفظ أي تعديل فوق الآخر`)
}

function isRevisionConflict(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /تعارض كتابة|تعارض إصدار|revision conflict/i.test(message)
}

function parseJsonValue(value: string | null): JsonValue | undefined {
  if (value === null) return undefined
  try { return JSON.parse(value) as JsonValue } catch { return undefined }
}

export function mergeConcurrentSnapshots(base: string | null, local: string, remote: string | null): string {
  // إذن الصرف قرار بقيمة ومخزون ومشروع واعتماد محددين؛ لا يُركَّب من لقطة أخرى.
  // هذا خاص بدمج اللقطات ولا يحمي من كاتب لا يستعمل هذه الآلية.
  const prior = persistedState(base) ?? {}, localState = persistedState(local) ?? {}, remoteState = persistedState(remote) ?? {}
  const hasChanged = (side: Record<string, unknown>, key: string) => JSON.stringify(prior[key] ?? []) !== JSON.stringify(side[key] ?? [])
  // تغيير حالة التنفيذ وكتابة عمل جديد قراران مترابطان حتى إن اختلفت المصفوفات.
  // رفض الدمج المتعارض احتياطي على مستوى كل المشاريع، ولا يحل محل قفل الترحيل.
  const statusChanged = (side: Record<string, unknown>) => {
    const before = Array.isArray(prior.projects) ? prior.projects.filter(row => row && typeof row === 'object') : []
    const after = Array.isArray(side.projects) ? side.projects.filter(row => row && typeof row === 'object') : []
    return before.some(row => {
      const next = after.find(candidate => candidate.id === row.id)
      return next ? JSON.stringify([row.operationalStatus, row.operationalStatusHistory]) !== JSON.stringify([next.operationalStatus, next.operationalStatusHistory]) : row.operationalStatus != null || row.operationalStatusHistory != null
    })
  }
  const projectWorkChanged = (side: Record<string, unknown>) => ['projectExtracts', 'projectCosts', 'purchases', 'sales', 'clientAdvances', 'clientAdvanceRefunds', 'changeOrders', 'boqItems', 'projectSurveys', 'projectExtractDrafts', 'projectCloseouts', 'projectTasks', 'projectBudgets', 'materialRequisitions', 'custodyFiles', 'custodyTxs', 'subContracts', 'subCertificates', 'subAdvances', 'bonds', 'dailyWorkRecords', 'staffCommissions', 'payrollRuns', 'payrollSlips', 'contractCostAssets', 'onerousEstimates', 'journal'].some(key => hasChanged(side, key))
  if (!jsonEqual(parseJsonValue(local), parseJsonValue(remote)) && ((statusChanged(localState) && projectWorkChanged(remoteState)) || (statusChanged(remoteState) && projectWorkChanged(localState)))) throw new Error('تعارض تغيير حالة المشروع مع عمليات متزامنة — أعد التحميل والمراجعة')
  // العداد والخطابات قرار واحد: دمج إضافتين مستقلتين قد يحفظ رقماً واحداً مرتين
  // حتى لو اتفق الطرفان على قيمة العداد. نرفض الدمج ويعاد فتح اللقطة الأحدث.
  const letterChanged = (side: Record<string, unknown>) => hasChanged(side, 'letters') || hasChanged(side, 'letterNumberCounters')
  if (letterChanged(localState) && letterChanged(remoteState) && (!jsonEqual(localState.letters as JsonValue | undefined, remoteState.letters as JsonValue | undefined) || !jsonEqual(localState.letterNumberCounters as JsonValue | undefined, remoteState.letterNumberCounters as JsonValue | undefined))) throw new Error('تعارض تعديل الخطابات أو ترقيمها — أعد التحميل وراجع الخطاب')
  const templateChanged = (side: Record<string, unknown>) => hasChanged(side, 'letterTemplates') || hasChanged(side, 'letterDefaultTemplates')
  if (templateChanged(localState) && templateChanged(remoteState) && (!jsonEqual(localState.letterTemplates as JsonValue | undefined, remoteState.letterTemplates as JsonValue | undefined) || !jsonEqual(localState.letterDefaultTemplates as JsonValue | undefined, remoteState.letterDefaultTemplates as JsonValue | undefined))) throw new Error('تعارض تعديل قوالب الخطابات — أعد التحميل وراجع القوالب')
  const materialChanged = (side: Record<string, unknown>) => hasChanged(side, 'materialRequisitions')
  const materialBasisChanged = (side: Record<string, unknown>) => ['materialRequisitions', 'items', 'warehouses', 'transfers', 'purchases', 'sales', 'saleReturns', 'purchaseReturns', 'productionOrders', 'processingOrders', 'serials', 'batches', 'wastages', 'consumptions', 'stockMoves', 'journal', 'projectCosts', 'projects', 'employees', 'approvalFlows', 'approvalRequests', 'branches', 'activeBranchId', 'appUsers', 'currentUserId', 'loggedOut', 'roleOverrides', 'branchRoleOverrides', 'customRoles', 'customAccounts'].some(key => hasChanged(side, key))
  if (!jsonEqual(parseJsonValue(local), parseJsonValue(remote)) && ((materialChanged(localState) && materialBasisChanged(remoteState)) || (materialChanged(remoteState) && materialBasisChanged(localState)))) throw new Error('تعارض صرف المواد مع تعديل متزامن في أساس المخزون أو المشروع — أعد التحميل وراجع الإذن')
  // تسوية اليومية تعتمد على العامل وسجلاته والخزينة والقيد وتكلفة المشروع؛
  // دمج التعديلات المستقلة شكلياً قد يعتمد رصيداً أو أجراً تغير أثناء الصرف.
  const dailyChanged = (side: Record<string, unknown>) => hasChanged(side, 'dailyWorkers') || hasChanged(side, 'dailyWorkRecords')
  const dailyBasisChanged = (side: Record<string, unknown>) => ['dailyWorkers','dailyWorkRecords','journal','projectCosts','projects','treasuries','branches','activeBranchId','appUsers','currentUserId','loggedOut','roleOverrides','branchRoleOverrides','customRoles'].some(key => hasChanged(side, key))
  if (!jsonEqual(parseJsonValue(local), parseJsonValue(remote)) && ((dailyChanged(localState) && dailyBasisChanged(remoteState)) || (dailyChanged(remoteState) && dailyBasisChanged(localState)))) throw new Error('تعارض أجور اليومية مع تغيير متزامن في أساس الصرف — أعد التحميل وراجع الأجور')
  const merged = mergeJson(parseJsonValue(base), parseJsonValue(local), parseJsonValue(remote))
  // 1.0.80 — الفروع المُصفَّرة (سجلاتها في اللقطة المدمجة) لا يُعدّ غياب صفوفها إسقاطاً للتاريخ في الحرّاس أدناه
  const wipedMerge = wipedBranchIds(persistedState(JSON.stringify(merged))?.branchWipeRecords)
  if (merged === undefined) throw new Error('تعذّر دمج لقطة فارغة مع تعديل متزامن')
  const result = JSON.stringify(merged)
  const state = persistedState(result)
  if (state) {
    assertPurchaseExpenseCancellationsSafe(state)
    assertPurchaseExpenseReversalsSafe(state)
    assertProjectContractFieldsSafe(state as unknown as Record<string, unknown>)
    for (const payload of [base, local, remote]) {
      const previous = persistedState(payload)
      if (previous) {
        const prior = wipedMerge.size ? withoutWipedBranchRows(previous, wipedMerge) : previous
        assertContactHistoriesPreserved(prior, state)
        assertDailyWorkHistoryPreserved(prior, state)
        assertBondHistoryPreserved(prior, state)
        assertLetterCountersPreserved(prior, state)
        assertMaterialIssueHistoryPreserved(prior, state)
        assertProjectDocumentHistoryPreserved(prior, state)
        assertProjectSurveyHistoryPreserved(prior, state)
        assertProjectFinancialHistoryPreserved(prior, state)
        assertIfrsHistoryPreserved(prior, state)
        assertPayrollProjectHistoryPreserved(prior, state)
      }
    }
    const items = Array.isArray(state.boqItems) ? state.boqItems as BoqItem[] : []
    const orders = Array.isArray(state.changeOrders) ? state.changeOrders as ChangeOrder[] : []
    if (items.some(item => item?.quantityChange) || orders.some(order => order?.quantityChange)) assertQuantityChangeLinks(items, orders)
  }
  const deletedQuotes = new Set(Array.isArray(state?.quotationDeletionRecords) ? state.quotationDeletionRecords.map(row => row && typeof row === 'object' ? (row as { id?: unknown }).id : null).filter((id): id is number => typeof id === 'number') : [])
  if (state && deletedQuotes.size && Array.isArray(state.quotations) && state.quotations.some(row => row && typeof row === 'object' && deletedQuotes.has((row as { id: number }).id))) throw new Error('تعارض عرض محذوف مع تحديث متزامن — أعد تحميل البيانات')
  for (const name of ['projectSurveys', 'projectExtractDrafts']) {
    const rows = state?.[name]
    if (Array.isArray(rows)) {
      const ids = rows.map(row => row && typeof row === 'object' ? (row as { projectId?: unknown }).projectId : null).filter((id): id is number => typeof id === 'number')
      if (new Set(ids).size !== ids.length) throw new Error('تعارض مستندات مشروع مكررة — أعد تحميل البيانات')
    }
  }
  if (Array.isArray(state?.projectCloseouts)) {
    const seen = new Set<string>()
    for (const raw of state.projectCloseouts) {
      if (!raw || typeof raw !== 'object') continue
      const row = raw as { projectId?: unknown; basis?: unknown }
      if (typeof row.projectId !== 'number' || typeof row.basis !== 'string') continue
      const key = JSON.stringify([row.projectId, row.basis])
      if (seen.has(key)) throw new Error('تعارض محضر إقفال مكرر — أعد تحميل البيانات')
      seen.add(key)
    }
  }
  const deletedSurveys = new Set(Array.isArray(state?.surveyDeletionRecords) ? state.surveyDeletionRecords.map(row => row && typeof row === 'object' ? (row as { id?: unknown }).id : null).filter((id): id is number => typeof id === 'number') : [])
  if (state && deletedSurveys.size && Array.isArray(state.projectSurveys) && state.projectSurveys.some(row => row && typeof row === 'object' && deletedSurveys.has((row as { id: number }).id))) throw new Error('تعارض حصر محذوف مع تحديث متزامن — أعد تحميل البيانات')
  // Detect a financial link introduced on the other side of an unposted deletion.
  // Existing deletion audit records alone must not prevent later legitimate activity.
  const before = persistedState(base) ?? {}, left = persistedState(local) ?? {}, right = persistedState(remote) ?? {}
  // قيد الإقفال قرار مبني على مجمل الدفتر والصلاحيات والفروع. لا يُدمج مع
  // حركة موازية في لقطة البيانات ولو اختلفت معرفات القيود. مخزن السنوات
  // منفصل، لذا هذا الحارس لا يضمن ذرية الإقفال عبر المخزنين أو كل الكتّاب.
  const closingHistory = (source: Record<string, unknown>) => {
    const rows = Array.isArray(source.journal) ? source.journal as Array<Record<string, unknown>> : []
    const ids = new Set(rows.filter(row => row?.sourceType === 'year_closing').map(row => row.id))
    return rows.filter(row => row && (row.sourceType === 'year_closing' || ids.has(row.reversesEntryId)))
  }
  const changedClose = (side: Record<string, unknown>) => JSON.stringify(closingHistory(before)) !== JSON.stringify(closingHistory(side))
  const closeConflict = (other: Record<string, unknown>) => ['journal', 'branches', 'appUsers', 'currentUserId', 'loggedOut', 'roleOverrides', 'branchRoleOverrides', 'customRoles'].some(key => JSON.stringify(before[key]) !== JSON.stringify(other[key]))
  if ((changedClose(left) && closeConflict(right)) || (changedClose(right) && closeConflict(left))) throw new Error('تعارض إقفال السنة مع حركة دفتر أو صلاحية متزامنة — أعد تحميل البيانات وراجع الإقفال')
  // الإعداد الوصفي وارتباطاته قرار واحد؛ لا ندمج قرارين متوازيين أو تغيير فروع
  // مع قرار كيان حتى لو كانت حقول JSON قابلة للدمج. لا يحمي ذلك الكتّاب خارج آلية اللقطات.
  const changed = (side: Record<string, unknown>, key: string) => JSON.stringify(before[key] ?? []) !== JSON.stringify(side[key] ?? [])
  // رصيد العهدة مبني على حركة الملف والقيود والمستندات المشتركة. لا يُدمج
  // تغيير العهدة مع أساس مالي أو صلاحية متزامنة لم يُراجعها الكاتب.
  const custodyChanged = (side: Record<string, unknown>) => ['custodyFiles', 'custodyTxs'].some(key => changed(side, key))
  const custodyBasisChanged = (side: Record<string, unknown>) => ['custodyFiles', 'custodyTxs', 'journal', 'employees', 'projects', 'projectCosts', 'purchases', 'sales', 'payrollRuns', 'employeeAdvances', 'trips', 'tripExpenses', 'treasuries', 'branches', 'activeBranchId', 'appUsers', 'currentUserId', 'loggedOut', 'roleOverrides', 'branchRoleOverrides', 'customRoles'].some(key => changed(side, key))
  if (!jsonEqual(parseJsonValue(local), parseJsonValue(remote)) && ((custodyChanged(left) && custodyBasisChanged(right)) || (custodyChanged(right) && custodyBasisChanged(left)))) throw new Error('تعارض حركة العهدة مع تعديل متزامن في أساسها — أعد تحميل البيانات وراجع السجل')
  // الترحيل المجمّع والقسائم والخصومات أساس مشترك، ولا يصح تركيب قرار مسير
  // من نافذة على تغير مالي أو تغيير صلاحية لم يراجعه كاتب المسير.
  const payrollChanged = (side: Record<string, unknown>) => ['payrollRuns', 'payrollSlips'].some(key => changed(side, key))
  const payrollBasisChanged = (side: Record<string, unknown>) => ['payrollRuns', 'payrollSlips', 'journal', 'employees', 'projects', 'projectCosts', 'employeeAdvances', 'employeeDeductions', 'advanceRepayments', 'staffCommissions', 'driverDues', 'custodyFiles', 'custodyTxs', 'treasuries', 'branches', 'activeBranchId', 'appUsers', 'currentUserId', 'loggedOut', 'roleOverrides', 'branchRoleOverrides', 'customRoles'].some(key => changed(side, key))
  if (!jsonEqual(parseJsonValue(local), parseJsonValue(remote)) && ((payrollChanged(left) && payrollBasisChanged(right)) || (payrollChanged(right) && payrollBasisChanged(left)))) throw new Error('تعارض مسير الرواتب مع تغيير متزامن في أساسه — أعد تحميل البيانات وراجع الرواتب')
  const conflictsWithEntityEdit = (side: Record<string, unknown>) => ['financialEntityProfiles', 'branches', 'appUsers', 'currentUserId', 'loggedOut'].some(key => changed(side, key))
  if ((changed(left, 'financialEntityProfiles') && conflictsWithEntityEdit(right)) ||
      (changed(right, 'financialEntityProfiles') && conflictsWithEntityEdit(left))) {
    throw new Error('تعارض إعداد الكيانات مع تعديل متزامن للكيانات أو الفروع أو صلاحية المستخدم — أعد تحميل البيانات')
  }
  if (state && state.financialEntityProfiles != null) {
    if (!Array.isArray(state.financialEntityProfiles) || !Array.isArray(state.branches)) throw new Error('إعداد الكيانات أو الفروع غير صالح')
    assertFinancialEntityProfiles(state.financialEntityProfiles as FinancialEntityProfile[], state.branches as { id: number }[])
  }
  // محاضر الكميات لقطات تاريخية: دمج ثلاثة أطراف لا يسمح بتحرير محضر
  // سابق أو إسقاطه، حتى لو كان الطرف الآخر قد غيّر حقلاً مستقلاً فقط.
  // هذا الحارس يخص حالات تعارض اللقطات ولا يحل محل حماية كل الكتّاب.
  if (Array.isArray(before.projectCloseouts)) {
    const originals = before.projectCloseouts as JsonValue[]
    for (const side of [left, right]) {
      if (!Array.isArray(side.projectCloseouts)) throw new Error('تعارض حذف سجل محاضر الإقفال التاريخية — أعد تحميل البيانات')
      const records = side.projectCloseouts as JsonValue[]
      for (const original of originals) {
        if (!isJsonRecord(original) || (typeof original.id !== 'number' && typeof original.id !== 'string')) throw new Error('سجل محضر الإقفال التاريخي غير صالح — راجع البيانات')
        const matches = records.filter(row => isJsonRecord(row) && row.id === original.id)
        if (matches.length !== 1 || !jsonEqual(original, matches[0])) throw new Error('تعارض تعديل أو حذف محضر إقفال تاريخي — أعد تحميل البيانات')
      }
    }
  }
  const auditKeys = ['surveyDeletionRecords', 'quotationDeletionRecords']
  const ignored = new Set(['projects', 'boqItems', 'projectBudgets', 'projectTasks', 'changeOrders', 'quotations', 'quotationDeletionRecords', 'surveyDeletionRecords', 'projectDeletionRecords', 'auditLog'])
  const refers = (value: unknown, projectId: number, depth = 0): boolean => {
    if (depth > 12 || value == null) return false
    if (typeof value === 'string') {
      if (!value.includes('"projectId"') || !(value.trimStart().startsWith('{') || value.trimStart().startsWith('['))) return false
      try { return refers(JSON.parse(value), projectId, depth + 1) } catch { return true }
    }
    if (Array.isArray(value)) return value.some(row => refers(row, projectId, depth + 1))
    if (typeof value !== 'object') return false
    const row = value as Record<string, unknown>
    return row.projectId === projectId || ((row.source === 'project' || row.sourceType === 'client_advance') && row.sourceId === projectId) || Object.values(row).some(child => refers(child, projectId, depth + 1))
  }
  const checkDeletion = (deleting: Record<string, unknown>, other: Record<string, unknown>) => {
    for (const key of auditKeys) {
      const oldIds = new Set(Array.isArray(before[key]) ? (before[key] as Array<{ id?: unknown }>).map(row => row?.id) : [])
      const records = Array.isArray(deleting[key]) ? deleting[key] as Array<{ id?: unknown; projectId?: unknown }> : []
      for (const record of records) {
        if (!record || oldIds.has(record.id) || typeof record.projectId !== 'number') continue
        const projectId = record.projectId
        for (const [name, rows] of Object.entries(other)) {
          if (ignored.has(name) || !Array.isArray(rows)) continue
          const changed = rows.filter(row => refers(row, projectId))
          const old = Array.isArray(before[name]) ? (before[name] as unknown[]).filter(row => refers(row, projectId)) : []
          if (JSON.stringify(changed) !== JSON.stringify(old)) throw new Error('تعارض حذف غير مرحّل مع حركة أضيفت بالتزامن — أعد تحميل البيانات')
        }
      }
    }
  }
  const checkCloseout = (issuing: Record<string, unknown>, other: Record<string, unknown>) => {
    const oldIds = new Set(Array.isArray(before.projectCloseouts) ? (before.projectCloseouts as Array<{ id?: unknown }>).map(row => row?.id) : [])
    const records = Array.isArray(issuing.projectCloseouts) ? issuing.projectCloseouts as Array<{ id?: unknown; projectId?: unknown }> : []
    for (const record of records) {
      if (!record || oldIds.has(record.id) || typeof record.projectId !== 'number') continue
      const id = record.projectId
      for (const name of ['projects', 'boqItems', 'projectSurveys', 'projectExtractDrafts', 'projectExtracts', 'clientAdvances', 'clientAdvanceRefunds', 'changeOrders', 'contractCostAssets', 'onerousEstimates']) {
        const select = (source: Record<string, unknown>) => Array.isArray(source[name]) ? (source[name] as Array<Record<string, unknown>>).filter(row => row && (name === 'projects' ? row.id === id : row.projectId === id)) : []
        if (JSON.stringify(select(before)) !== JSON.stringify(select(other))) throw new Error('تعارض إصدار محضر مع تغيير متزامن في المشروع — أعد تحميل البيانات')
      }
      // Original journal and its reversals can change without the extract record changing.
      const extractIds = new Set([before, other].flatMap(source => Array.isArray(source.projectExtracts) ? (source.projectExtracts as Array<Record<string, unknown>>).filter(row => row?.projectId === id).map(row => row.id) : []))
      const journal = (source: Record<string, unknown>) => {
        const rows = Array.isArray(source.journal) ? source.journal as Array<Record<string, unknown>> : []
        const linked = rows.filter(row => row && row.sourceType === 'project_extract' && extractIds.has(row.sourceId))
        const entryIds = new Set(linked.flatMap(row => [row.id, row.reversedByEntryId, row.reversesEntryId]))
        return rows.filter(row => row && (entryIds.has(row.id) || entryIds.has(row.reversesEntryId)))
      }
      if (JSON.stringify(journal(before)) !== JSON.stringify(journal(other))) throw new Error('تعارض محضر مع تغيير قيد المستخلص بالتزامن — أعد تحميل البيانات')
    }
  }
  checkCloseout(left, right); checkCloseout(right, left)
  // اعتماد شريحة تغيير مع مستخلص أو تعديل أساس متزامن لا يُدمج تلقائياً.
  const checkQuantityApproval = (issuing: Record<string, unknown>, other: Record<string, unknown>) => {
    const old = Array.isArray(before.changeOrders) ? before.changeOrders as Array<Record<string, unknown>> : []
    const orders = Array.isArray(issuing.changeOrders) ? issuing.changeOrders as Array<Record<string, unknown>> : []
    for (const order of orders) {
      if (!order?.quantityChange || (order.status !== 'approved' && order.status !== 'invoiced') || typeof order.projectId !== 'number') continue
      const prior = old.find(row => row?.id === order.id)
      if (prior && (prior.status === 'approved' || prior.status === 'invoiced')) continue
      const id = order.projectId
      for (const name of ['projects', 'boqItems', 'projectExtracts', 'projectSurveys', 'projectExtractDrafts', 'changeOrders', 'clientAdvances', 'clientAdvanceRefunds', 'contractCostAssets', 'onerousEstimates']) {
        const select = (source: Record<string, unknown>) => Array.isArray(source[name]) ? (source[name] as Array<Record<string, unknown>>).filter(row => row && (name === 'projects' ? row.id === id : row.projectId === id)) : []
        if (JSON.stringify(select(before)) !== JSON.stringify(select(other))) throw new Error('تعارض اعتماد تغيير الكميات مع تعديل المشروع بالتزامن — أعد تحميل البيانات')
      }
      if (JSON.stringify(before.journal) !== JSON.stringify(other.journal)) throw new Error('تعارض اعتماد تغيير الكميات مع تغيير الدفتر بالتزامن — أعد تحميل البيانات')
    }
  }
  checkQuantityApproval(left, right); checkQuantityApproval(right, left)
  const checkFinalExtract = (issuing: Record<string, unknown>, other: Record<string, unknown>) => {
    const old = Array.isArray(before.projectExtracts) ? before.projectExtracts as Array<Record<string, unknown>> : []
    const extracts = Array.isArray(issuing.projectExtracts) ? issuing.projectExtracts as Array<Record<string, unknown>> : []
    for (const extract of extracts) {
      if (!extract?.isFinal || typeof extract.projectId !== 'number') continue
      const previous = old.find(row => row?.id === extract.id)
      if (previous?.isFinal && JSON.stringify(previous) === JSON.stringify(extract)) continue
      const id = extract.projectId
      for (const name of ['projects', 'boqItems', 'projectExtracts', 'changeOrders']) {
        const select = (source: Record<string, unknown>) => Array.isArray(source[name]) ? (source[name] as Array<Record<string, unknown>>).filter(row => row && (name === 'projects' ? row.id === id : row.projectId === id)) : []
        if (JSON.stringify(select(before)) !== JSON.stringify(select(other))) throw new Error('تعارض المستخلص الختامي مع تعديل العقد أو مستخلص متزامن — أعد تحميل البيانات')
      }
      // فواتير البيع ومرتجعاتها قد تؤثر في سقف العقد دون حقل projectId على المرتجع.
      for (const name of ['sales', 'saleReturns']) if (JSON.stringify(before[name]) !== JSON.stringify(other[name])) throw new Error('تعارض المستخلص الختامي مع فاتورة أو مرتجع متزامن — أعد تحميل البيانات')
    }
  }
  checkFinalExtract(left, right); checkFinalExtract(right, left)
  // إشعار كمي وقيده يعتمدان على المستخلص والذمة وأساس المشروع؛ لا ندمجهما
  // مع تعديل موازٍ ولو أمكن دمج حقول السجلات آلياً.
  const checkQuantityCredit = (issuing: Record<string, unknown>, other: Record<string, unknown>) => {
    const prior = Array.isArray(before.projectExtracts) ? before.projectExtracts as Array<Record<string, unknown>> : []
    const next = Array.isArray(issuing.projectExtracts) ? issuing.projectExtracts as Array<Record<string, unknown>> : []
    for (const extract of next) {
      // 1.0.82 (د2): النسخة 3 (إشعار أعاد جزءًا من المقدمة) تخضع لنفس حارس الدمج
      if ((extract?.quantityCreditVersion !== 1 && extract?.quantityCreditVersion !== 2 && extract?.quantityCreditVersion !== 3) || typeof extract.projectId !== 'number') continue
      const old = prior.find(row => row?.id === extract.id)
      if (JSON.stringify(old?.refunds ?? []) === JSON.stringify(extract.refunds ?? [])) continue
      const id = extract.projectId
      for (const name of ['projects', 'boqItems', 'projectExtracts', 'projectSurveys', 'projectExtractDrafts', 'projectCloseouts', 'clientAdvances', 'clientAdvanceRefunds', 'changeOrders', 'retentionReleases', 'contractCostAssets', 'onerousEstimates']) {
        const select = (source: Record<string, unknown>) => Array.isArray(source[name]) ? (source[name] as Array<Record<string, unknown>>).filter(row => row && (name === 'projects' ? row.id === id : row.projectId === id)) : []
        if (JSON.stringify(select(before)) !== JSON.stringify(select(other))) throw new Error('تعارض إشعار الكميات مع تعديل المشروع بالتزامن — أعد تحميل البيانات')
      }
      for (const name of ['journal', 'vouchers', 'clientSettlements', 'sales', 'saleReturns', 'cheques', 'openingBalances', 'branchOpeningBalances', 'partyOffsets', 'paymentTerminalTransactions', 'treasuries', 'paymentTerminals', 'customers', 'branches', 'activeBranchId', 'appUsers', 'currentUserId', 'loggedOut', 'roleOverrides', 'branchRoleOverrides', 'customRoles']) {
        // التحقق من الفرع والعميل والخزينة والماكينة وصلاحية المستخدم جزء من
        // قرار الترحيل، فلا ندمج إصداراً مع تغيير متزامن في أي من أسسه.
        if (JSON.stringify(before[name]) !== JSON.stringify(other[name])) throw new Error('تعارض إشعار الكميات مع حركة مالية أو أساس ترحيل متزامن — أعد تحميل البيانات')
      }
    }
  }
  checkQuantityCredit(left, right); checkQuantityCredit(right, left)
  // قرار تحصيل المحتجز وإقفال المشروع يعتمد على أسس قد تتغير في نافذة
  // أخرى. رفض التعارض هنا محافظ ومحصور بدمج لقطة البيانات، ولا يقفل
  // مخزن الفترات المستقل أو كاتباً لا يمر بهذه الآلية.
  const checkRetentionRelease = (issuing: Record<string, unknown>, other: Record<string, unknown>) => {
    const rows = (source: Record<string, unknown>, name: string) => Array.isArray(source[name]) ? source[name] as Array<Record<string, unknown>> : []
    const oldIds = new Set(rows(before, 'retentionReleases').map(row => row?.id))
    for (const release of rows(issuing, 'retentionReleases')) {
      if (!release || oldIds.has(release.id) || typeof release.projectId !== 'number') continue
      const id = release.projectId
      for (const name of ['projects', 'projectExtracts', 'retentionReleases', 'clientAdvances', 'clientAdvanceRefunds', 'boqItems', 'changeOrders', 'projectSurveys', 'projectExtractDrafts', 'projectCloseouts', 'contractCostAssets', 'onerousEstimates']) {
        const select = (source: Record<string, unknown>) => rows(source, name).filter(row => row && (name === 'projects' ? row.id === id : row.projectId === id))
        if (JSON.stringify(select(before)) !== JSON.stringify(select(other))) throw new Error('تعارض تحصيل المحتجز مع تغيير متزامن في المشروع — أعد تحميل البيانات')
      }
      for (const name of ['journal', 'vouchers', 'clientSettlements', 'sales', 'saleReturns', 'cheques', 'openingBalances', 'branchOpeningBalances', 'partyOffsets', 'paymentTerminalTransactions', 'treasuries', 'paymentTerminals', 'customers', 'branches', 'activeBranchId', 'appUsers', 'currentUserId', 'loggedOut', 'roleOverrides', 'branchRoleOverrides', 'customRoles']) {
        if (JSON.stringify(before[name]) !== JSON.stringify(other[name])) throw new Error('تعارض تحصيل المحتجز مع حركة مالية أو أساس ترحيل متزامن — أعد تحميل البيانات')
      }
    }
  }
  checkRetentionRelease(left, right); checkRetentionRelease(right, left)
  // 1.0.81 (د3): اعتماد التسوية الختامية يُقفل المشروع على أساس الدفتر لحظته — أي تعديل
  // متزامن للمشروع أو مستخلصاته أو محتجزه أو مدفوعاته أو الدفتر يرفض الدمج.
  const checkFinalSettlement = (issuing: Record<string, unknown>, other: Record<string, unknown>) => {
    const rows = (source: Record<string, unknown>, name: string) => Array.isArray(source[name]) ? source[name] as Array<Record<string, unknown>> : []
    const approvedBefore = new Set(rows(before, 'projectFinalSettlements').filter(row => row?.status === 'approved').map(row => row?.id))
    for (const settlement of rows(issuing, 'projectFinalSettlements')) {
      if (!settlement || settlement.status !== 'approved' || approvedBefore.has(settlement.id) || typeof settlement.projectId !== 'number') continue
      const id = settlement.projectId
      for (const name of ['projects', 'projectExtracts', 'retentionReleases', 'clientAdvances', 'clientAdvanceRefunds', 'boqItems', 'changeOrders', 'projectSurveys', 'projectExtractDrafts', 'projectCloseouts', 'projectFinalSettlements', 'contractCostAssets', 'onerousEstimates']) {
        const select = (source: Record<string, unknown>) => rows(source, name).filter(row => row && (name === 'projects' ? row.id === id : row.projectId === id))
        if (JSON.stringify(select(before)) !== JSON.stringify(select(other))) throw new Error('تعارض اعتماد التسوية الختامية مع تغيير متزامن في المشروع — أعد تحميل البيانات')
      }
      for (const name of ['journal', 'vouchers', 'clientSettlements', 'sales', 'saleReturns', 'cheques', 'openingBalances', 'branchOpeningBalances', 'partyOffsets', 'paymentTerminalTransactions', 'treasuries', 'paymentTerminals', 'customers', 'branches', 'activeBranchId', 'appUsers', 'currentUserId', 'loggedOut', 'roleOverrides', 'branchRoleOverrides', 'customRoles']) {
        if (JSON.stringify(before[name]) !== JSON.stringify(other[name])) throw new Error('تعارض اعتماد التسوية الختامية مع حركة مالية أو أساس ترحيل متزامن — أعد تحميل البيانات')
      }
    }
  }
  checkFinalSettlement(left, right); checkFinalSettlement(right, left)
  // استرداد المقدمة موثق حسب الدفعة: أي تحديث متزامن للأساس أو الدفتر
  // يرفض الدمج حتى لا يضيع تخصيص أو يُنسب استرداد إلى دفعة خاطئة.
  const checkAdvanceRecovery = (issuing: Record<string, unknown>, other: Record<string, unknown>) => {
    const rows = (source: Record<string, unknown>, name: string) => Array.isArray(source[name]) ? source[name] as Array<Record<string, unknown>> : []
    // رد الدفعة مستند مستقل يغيّر مردودها: يُعامل كتغيير في الدفعات ونفسه
    const all = [...rows(before, 'clientAdvances'), ...rows(issuing, 'clientAdvances'), ...rows(before, 'clientAdvanceRefunds'), ...rows(issuing, 'clientAdvanceRefunds'), ...rows(before, 'projectExtracts'), ...rows(issuing, 'projectExtracts')]
    const ids = new Set(all.map(row => row?.projectId).filter((id): id is number => typeof id === 'number'))
    for (const id of ids) {
      const select = (source: Record<string, unknown>, name: string) => rows(source, name).filter(row => row && (name === 'projects' ? row.id === id : row.projectId === id))
      const changedAdvances = JSON.stringify(select(before, 'clientAdvances')) !== JSON.stringify(select(issuing, 'clientAdvances')) || JSON.stringify(select(before, 'clientAdvanceRefunds')) !== JSON.stringify(select(issuing, 'clientAdvanceRefunds'))
      const recoveryRows = (source: Record<string, unknown>) => select(source, 'projectExtracts').filter(row => row.advanceRecoveryMinor != null && row.advanceRecoveryMinor !== 0 || row.advanceAllocations != null)
      const changedRecoveries = JSON.stringify(recoveryRows(before)) !== JSON.stringify(recoveryRows(issuing))
      if (!changedAdvances && !changedRecoveries) continue
      for (const name of ['projects', 'clientAdvances', 'clientAdvanceRefunds', 'projectExtracts', 'contractCostAssets', 'onerousEstimates']) if (JSON.stringify(select(before, name)) !== JSON.stringify(select(other, name))) throw new Error('تعارض استرداد مقدمات المشروع مع تغيير متزامن — أعد تحميل البيانات')
      // فحص محافظ للّقطة نفسها فقط: لا ندمج قرار المقدمة مع تغيير
      // صلاحية أو فرع أو أصل مالي يمكن أن يغيّر أسس الترحيل. مخزن
      // الفترات مستقل ولا تشمل هذه المقارنة التغييرات التي تقع فيه.
      for (const name of ['journal', 'vouchers', 'clientSettlements', 'sales', 'saleReturns', 'cheques', 'openingBalances', 'branchOpeningBalances', 'partyOffsets', 'retentionReleases', 'paymentTerminalTransactions', 'treasuries', 'paymentTerminals', 'customers', 'branches', 'activeBranchId', 'appUsers', 'currentUserId', 'loggedOut', 'roleOverrides', 'branchRoleOverrides', 'customRoles']) {
        if (JSON.stringify(before[name]) !== JSON.stringify(other[name])) throw new Error('تعارض مقدمة المشروع مع حركة مالية أو أساس ترحيل متزامن — أعد تحميل البيانات')
      }
    }
  }
  checkAdvanceRecovery(left, right); checkAdvanceRecovery(right, left)
  checkDeletion(left, right); checkDeletion(right, left)
  const deleted = new Set(Array.isArray(state?.projectDeletionRecords) ? state.projectDeletionRecords.map(row => row && typeof row === 'object' ? (row as { id?: unknown }).id : null).filter((id): id is number => typeof id === 'number') : [])
  if (state && deleted.size) {
    const projects = Array.isArray(state.projects) ? state.projects : []
    if (projects.some(row => row && typeof row === 'object' && deleted.has((row as { id: number }).id))) throw new Error('تعارض المشروع المحذوف مع تحديث متزامن — أعد تحميل البيانات')
    const refersToDeleted = (value: unknown, depth = 0): boolean => {
      if (depth > 12 || value == null) return false
      if (typeof value === 'string') {
        if (!value.includes('"projectId"') || !(value.trimStart().startsWith('{') || value.trimStart().startsWith('['))) return false
        try { return refersToDeleted(JSON.parse(value), depth + 1) } catch { return true }
      }
      if (Array.isArray(value)) return value.some(row => refersToDeleted(row, depth + 1))
      if (typeof value !== 'object') return false
      const row = value as Record<string, unknown>
      if (typeof row.projectId === 'number' && deleted.has(row.projectId)) return true
      if ((row.source === 'project' || row.sourceType === 'client_advance') && typeof row.sourceId === 'number' && deleted.has(row.sourceId)) return true
      return Object.values(row).some(child => refersToDeleted(child, depth + 1))
    }
    for (const [key, value] of Object.entries(state)) {
      if (['projects', 'projectDeletionRecords', 'quotationDeletionRecords', 'surveyDeletionRecords', 'auditLog'].includes(key) || !Array.isArray(value)) continue
      const activeRows = key === 'quotations' ? value.filter(row => !row || typeof row !== 'object' || !(row as { deletedAt?: unknown }).deletedAt) : value
      if (refersToDeleted(activeRows)) throw new Error('تعارض المشروع المحذوف مع مستند مرتبط أُضيف بالتزامن — أعد تحميل البيانات')
    }
  }
  // بعد فحوص التعارض المتخصصة، يضمن الدمج العام حفظ ترتيب دفتر كل طرف
  // ويرفض تركيب قيد من تعديلين متزامنين بدلاً من اختيار تاريخ صامت.
  if (state) for (const payload of [base, local, remote]) {
    const previous = persistedState(payload)
    if (previous && (previous.journal !== undefined || state.journal !== undefined)) {
      try { assertJournalHistoryPreserved((previous.journal === undefined ? [] : withoutWipedBranchRows(previous, wipedMerge).journal) as JournalEntry[], state.journal) }
      catch (error) { throw new Error(`تعارض تاريخ اليومية عند الدمج — ${error instanceof Error ? error.message : 'راجع الدفتر'}`, { cause: error }) }
    }
  }
  return result
}

export async function snapshotIdempotencyKey(storeName: string, expectedRevision: number, payloadJson: string): Promise<string> {
  const data = new TextEncoder().encode(`${storeName}\u0000${expectedRevision}\u0000${payloadJson}`)
  const digest = await crypto.subtle.digest('SHA-256', data)
  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
  return `snapshot:${storeName}:${expectedRevision}:${hex}`
}

function persistedState(payloadJson: string | null): Record<string, unknown> | null {
  if (!payloadJson) return null
  try {
    const parsed: unknown = JSON.parse(payloadJson)
    if (!parsed || typeof parsed !== 'object') return null
    const state = 'state' in parsed && parsed.state && typeof parsed.state === 'object' ? parsed.state : parsed
    return state as Record<string, unknown>
  } catch {
    return null
  }
}

/** الأحداث الجديدة فقط؛ تُحفظ في جدول التدقيق داخل نفس معاملة اللقطة. */
export function newAuditEvents(nextPayloadJson: string, previousPayloadJson: string | null): DesktopAuditEvent[] {
  const next = persistedState(nextPayloadJson)
  if (!next || !Array.isArray(next.auditLog)) return []
  const previous = persistedState(previousPayloadJson)
  const known = new Set(
    previous && Array.isArray(previous.auditLog)
      ? previous.auditLog.map((event) => (event && typeof event === 'object' ? (event as { id?: unknown }).id : null)).filter((id): id is number => typeof id === 'number')
      : [],
  )
  return next.auditLog
    .filter((event): event is Record<string, unknown> => !!event && typeof event === 'object' && Number.isInteger(event.id) && !known.has(event.id))
    .map((event) => ({
      id: event.id as number,
      at: typeof event.at === 'string' ? event.at : '',
      user: typeof event.user === 'string' ? event.user : '',
      kind: typeof event.kind === 'string' ? event.kind : '',
      title: typeof event.title === 'string' ? event.title : '',
      ...(typeof event.refKey === 'string' ? { refKey: event.refKey } : {}),
    }))
}

/** القيود الجديدة وعلامات العكس الجديدة؛ سطور القيد القديم لا تُعدّل. */
export function newJournalEntries(nextPayloadJson: string, previousPayloadJson: string | null): DesktopJournalEntry[] {
  const next = persistedState(nextPayloadJson)
  // 1.0.80 — تصفير فرع بحذف مُوثَّق (سجلات في اللقطة الجديدة): ما حُذف من بيانات ذلك الفرع
  // لا يُعدّ «إسقاط تاريخ» في حرّاس الحفظ؛ تُقارن البقية كما هي.
  const previous = persistedState(previousPayloadJson)
  const wipedOnSave = wipedBranchIds(next?.branchWipeRecords)
  const previousForGuards = previous && wipedOnSave.size ? withoutWipedBranchRows(previous, wipedOnSave) : previous
  if (next) assertPurchaseExpenseCancellationsSafe(next)
  if (next) assertPurchaseExpenseReversalsSafe(next)
  if (next) assertProjectContractFieldsSafe(next as unknown as Record<string, unknown>)
  if (previousForGuards && JSON.stringify(previousForGuards.bonds) !== JSON.stringify(next?.bonds)) {
    if (!next) throw new Error('تعذّر قراءة اللقطة الجديدة للتحقق من خطابات الضمان')
    assertBondHistoryPreserved(previousForGuards, next)
  }
  // لا يجوز إسقاط تخصيص أجر معروف حتى عند حفظ لقطة بلا تعارض مراجعات.
  if (previousForGuards && Array.isArray(previousForGuards.dailyWorkRecords)) {
    if (!next) throw new Error('تعذّر قراءة اللقطة الجديدة للتحقق من أجور اليومية — لم يُحفظ التغيير')
    if (JSON.stringify(previousForGuards.dailyWorkRecords) !== JSON.stringify(next.dailyWorkRecords) || JSON.stringify(previousForGuards.journal) !== JSON.stringify(next.journal)) assertDailyWorkHistoryPreserved(previousForGuards, next)
  }
  if (previousForGuards && Array.isArray(previousForGuards.projectSurveys) && previousForGuards.projectSurveys.length > 0) {
    if (!next) throw new Error('تعذّر قراءة اللقطة الجديدة للتحقق من تاريخ الحصر')
    if (JSON.stringify(previousForGuards.projectSurveys) !== JSON.stringify(next.projectSurveys) || JSON.stringify(previousForGuards.surveyDeletionRecords) !== JSON.stringify(next.surveyDeletionRecords)) assertProjectSurveyHistoryPreserved(previousForGuards, next)
  }
  // حماية ختامي محفوظ عند كتابة لقطة غير متعارضة أيضاً، لا عند الدمج فقط.
  // لا نختلق أساساً للسجلات القديمة، ونراجع أيضاً تغيّر جدول الكميات.
  if (previousForGuards && Array.isArray(previousForGuards.projectExtracts) && previousForGuards.projectExtracts.some(row => row && typeof row === 'object' && row.isFinal === true)) {
    if (!next) throw new Error('تعذّر قراءة اللقطة الجديدة للتحقق من المستخلص الختامي — لم يُحفظ التغيير')
    if (JSON.stringify(previousForGuards.projectExtracts) !== JSON.stringify(next.projectExtracts) || JSON.stringify(previousForGuards.journal) !== JSON.stringify(next.journal) || JSON.stringify(previousForGuards.boqItems) !== JSON.stringify(next.boqItems) || JSON.stringify(previousForGuards.projects) !== JSON.stringify(next.projects) || JSON.stringify(previousForGuards.changeOrders) !== JSON.stringify(next.changeOrders)) assertProjectFinalHistoryPreserved(previousForGuards, next)
  }
  // يمنع إسقاط سجل حالة تشغيلية محفوظة في كتابة لقطة سطح المكتب المباشرة.
  if (previousForGuards && JSON.stringify(previousForGuards.projects) !== JSON.stringify(next?.projects)) {
    if (!next) throw new Error('تعذّر قراءة اللقطة الجديدة للتحقق من حالة المشروع')
    assertProjectOperationalHistoryPreserved(previousForGuards, next)
  }
  // نفس حارس أدلة المقدمة والإشعار والمحتجز المستعمل في الدمج والاستعادة
  // يلزم أيضاً حفظ اللقطة غير المتعارض؛ لا نكتفي بحراسة القيد الختامي.
  const hasProjectFinancialHistory = (state: Record<string, unknown>) =>
    (Array.isArray(state.clientAdvances) && state.clientAdvances.length > 0) ||
    (Array.isArray(state.clientAdvanceRefunds) && state.clientAdvanceRefunds.length > 0) ||
    (Array.isArray(state.retentionReleases) && state.retentionReleases.length > 0) ||
    (Array.isArray(state.projectExtracts) && state.projectExtracts.some(row => row && typeof row === 'object' && (Array.isArray(row.refunds) && row.refunds.length > 0 || (row.refundedMinor ?? 0) !== 0 || (row.advanceRecoveryMinor ?? 0) !== 0)))
  if (previousForGuards && (hasProjectFinancialHistory(previousForGuards) || (next && hasProjectFinancialHistory(next)))) {
    if (!next) throw new Error('تعذّر قراءة اللقطة الجديدة للتحقق من تاريخ المشروع المالي — لم يُحفظ التغيير')
    const financialKeys = ['clientAdvances', 'clientAdvanceRefunds', 'projectExtracts', 'retentionReleases', 'projects', 'journal', 'paymentTerminalTransactions']
    if (financialKeys.some(key => JSON.stringify(previousForGuards[key]) !== JSON.stringify(next[key]))) assertProjectFinancialHistoryPreserved(previousForGuards, next)
  // 1.0.83 (د4): حركات IFRS 15/9 موثقة بقيد — لا تُسقط ولا تُغيَّر أصولها في الحفظ المباشر أيضًا
  for (const key of ['eclAdjustments', 'badDebtWriteOffs', 'contractCostAssets', 'onerousEstimates']) {
    if (previousForGuards && JSON.stringify(previousForGuards[key]) !== JSON.stringify(next?.[key])) {
      if (!next) throw new Error('تعذّر قراءة اللقطة الجديدة للتحقق من تاريخ حركات IFRS — لم يُحفظ التغيير')
      assertIfrsHistoryPreserved(previousForGuards, next)
    }
  }
  }
  // 1.0.85 (د5): سجلات إعادة فتح الختامي لا تُسقط ولا تُغيَّر في الحفظ المباشر — الأصل لا يُمسّ
  if (previousForGuards && Array.isArray(previousForGuards.finalExtractReopens) && previousForGuards.finalExtractReopens.length > 0 && JSON.stringify(previousForGuards.finalExtractReopens) !== JSON.stringify(next?.finalExtractReopens)) {
    if (!next) throw new Error('تعذّر قراءة اللقطة الجديدة للتحقق من سجل إعادة فتح الختامي — لم يُحفظ التغيير')
    assertFinalReopenHistoryPreserved(previousForGuards, next)
  }
  // يحمي الحفظ غير المتعارض أيضاً من حذف أو تعديل تاريخ الدفتر في اللقطة.
  // البيانات التاريخية غير المتغيرة لا تُمنع من الحفظ بسبب تلف قديم؛ لكن
  // تعديل دفتر تالف يتطلب مراجعة. لا يُفترض تاريخ عند أول استيراد.
  const checkHistory = () => {
    if (previousForGuards?.journal !== undefined && !next) throw new Error('تعذّر قراءة اللقطة الجديدة للتحقق من دفتر اليومية — لم يُحفظ التغيير')
    if (previousForGuards && next && JSON.stringify(previousForGuards.journal) !== JSON.stringify(next.journal)) {
      assertJournalHistoryPreserved((previousForGuards.journal === undefined ? [] : previousForGuards.journal) as JournalEntry[], next.journal)
    }
  }
  if (!next || !Array.isArray(next.journal)) { checkHistory(); return [] }
  const known = new Map<number, Record<string, unknown>>()
  if (previousForGuards && Array.isArray(previousForGuards.journal)) {
    for (const entry of previousForGuards.journal) {
      if (entry && typeof entry === 'object' && Number.isInteger(entry.id)) known.set(entry.id as number, entry as Record<string, unknown>)
    }
  }
  const extracted = next.journal
    .filter((entry): entry is Record<string, unknown> => {
      if (!entry || typeof entry !== 'object' || !Number.isInteger(entry.id)) return false
      const old = known.get(entry.id as number)
      if (!old) return true
      if (old.reversedByEntryId != null || entry.reversedByEntryId == null) return false
      const reversalId = entry.reversedByEntryId
      const matches = next.journal as Record<string, unknown>[]
      const reversals = matches.filter(row => row && typeof row === 'object' && row.id === reversalId)
      if (!Number.isSafeInteger(reversalId) || (reversalId as number) <= 0 || reversals.length !== 1 || reversals[0].reversesEntryId !== entry.id || matches.filter(row => row && typeof row === 'object' && row.reversesEntryId === entry.id).length !== 1) throw new Error('علامة عكس قيد اليومية بلا قيد عاكس مرتبط وفريد — راجع الدفتر')
      const reversal = reversals[0]
      const originals = Array.isArray(entry.lines) ? entry.lines : null
      const reversed = Array.isArray(reversal.lines) ? reversal.lines : null
      const exactLines = originals && reversed && originals.length === reversed.length && (originals.length >= 2 || (entry.memoOnly === true && originals.length === 0)) && originals.every((value: unknown, index: number) => {
        if (!value || typeof value !== 'object' || !reversed[index] || typeof reversed[index] !== 'object') return false
        const line = value as Record<string, unknown>, opposite = reversed[index] as Record<string, unknown>
        return typeof line.accountCode === 'string' && line.accountCode.length > 0 && line.accountCode === opposite.accountCode
          && Number.isSafeInteger(line.debit) && Number.isSafeInteger(line.credit) && (line.debit as number) >= 0 && (line.credit as number) >= 0
          && line.debit === opposite.credit && line.credit === opposite.debit
          && (line.costCenterId ?? null) === (opposite.costCenterId ?? null)
          && (line.partyKind ?? null) === (opposite.partyKind ?? null) && (line.partyId ?? null) === (opposite.partyId ?? null)
          && (line.relatedBranchId ?? null) === (opposite.relatedBranchId ?? null)
      })
      if (reversal.sourceType !== 'reversal' || reversal.sourceId !== entry.id || reversal.reversedByEntryId != null || (entry.branchId ?? null) !== (reversal.branchId ?? null) || !exactLines) throw new Error('قيد العكس لا يطابق أصل اليومية وأطرافه — راجع الدفتر قبل الحفظ')
      return true
    })
    .map((entry) => ({
      id: entry.id as number,
      entryNumber: typeof entry.entryNumber === 'number' ? entry.entryNumber : entry.id as number,
      date: typeof entry.date === 'string' ? entry.date : '',
      description: typeof entry.description === 'string' ? entry.description : '',
      sourceType: typeof entry.sourceType === 'string' ? entry.sourceType : '',
      sourceId: typeof entry.sourceId === 'number' ? entry.sourceId : null,
      lines: Array.isArray(entry.lines) ? entry.lines.map((line): DesktopJournalLine => {
        const row = line && typeof line === 'object' ? line as Record<string, unknown> : {}
        return {
          accountCode: typeof row.accountCode === 'string' ? row.accountCode : '',
          debit: typeof row.debit === 'number' ? row.debit : 0,
          credit: typeof row.credit === 'number' ? row.credit : 0,
          ...(typeof row.note === 'string' ? { note: row.note } : {}),
          ...(typeof row.costCenterId === 'number' || row.costCenterId === null ? { costCenterId: row.costCenterId } : {}),
          ...(row.partyKind === 'customer' || row.partyKind === 'supplier' || row.partyKind === null ? { partyKind: row.partyKind } : {}),
          ...(typeof row.partyId === 'number' || row.partyId === null ? { partyId: row.partyId } : {}),
          ...(typeof row.relatedBranchId === 'number' || row.relatedBranchId === null ? { relatedBranchId: row.relatedBranchId } : {}),
        }
      }) : [],
      createdBy: typeof entry.createdBy === 'string' ? entry.createdBy : '',
      createdAt: typeof entry.createdAt === 'string' ? entry.createdAt : '',
      reversedByEntryId: typeof entry.reversedByEntryId === 'number' ? entry.reversedByEntryId : null,
      reversesEntryId: typeof entry.reversesEntryId === 'number' ? entry.reversesEntryId : null,
    }))
  checkHistory()
  return extracted
}

/**
 * تخزين Zustand المتوافق مع نسخة الويب ونسخة Electron.
 *
 * في المتصفح يبقى secureStorage هو المسار الحالي المشفر بمفتاحه المحلي.
 * داخل Electron تنتقل اللقطة نفسها إلى SQLite كنص عبر IPC، مع رقم إصدار
 * متفائل يمنع كاتباً قديماً من الكتابة فوق لقطة أحدث؛ enc:v1 للتوافق الرجعي فقط.
 */
/* ─── نوافذ الأقمار الحرة: تطبيق لقطات كتبتها نافذة أخرى ───────────────────
   العملية الرئيسية تبثّ «database:snapshot-changed» بعد كل حفظ ناجح. هنا
   نُبطل الذاكرة الوسيطة ونعيد القراءة في طابور المتجر نفسه، ثم نستدعي
   المطبّقات المسجلة من المتاجر (persist.rehydrate) فتظهر أحدث حالة فوراً. */
const externalSnapshotAppliers = new Set<(storeName: string) => void | PromiseLike<void>>()
const pendingExternalSnapshotApplies = new Map<string, number>()
const failedExternalSnapshotApplies = new Set<string>()

/** تسجيل مطبّق يستدعى بعد إبطال ذاكرة لقطة واردة وإعادة قراءتها */
export function registerExternalSnapshotApplier(applier: (storeName: string) => void | PromiseLike<void>): void {
  externalSnapshotAppliers.add(applier)
}

function notifyExternalSnapshotAppliers(storeName: string): void {
  // تبدأ المراقبة قبل استدعاء أي مطبّق، حتى لا تُحضّر استعادة على مراجعة
  // جديدة فيما إعادة ترطيب الحالة الحية لا تزال جارية أو فشلت.
  pendingExternalSnapshotApplies.set(storeName, (pendingExternalSnapshotApplies.get(storeName) ?? 0) + 1)
  const tasks: Promise<void>[] = []
  for (const applier of externalSnapshotAppliers) {
    try { tasks.push(Promise.resolve(applier(storeName))) }
    catch { failedExternalSnapshotApplies.add(storeName) }
  }
  void Promise.allSettled(tasks).then(results => {
    if (results.some(result => result.status === 'rejected')) failedExternalSnapshotApplies.add(storeName)
    const remaining = (pendingExternalSnapshotApplies.get(storeName) ?? 1) - 1
    if (remaining) pendingExternalSnapshotApplies.set(storeName, remaining)
    else pendingExternalSnapshotApplies.delete(storeName)
  })
}

export class DesktopStateStorage implements StateStorage {
  private readonly snapshots = new Map<string, CachedSnapshot>()
  private readonly queues = new Map<string, Promise<unknown>>()
  private readonly queueFailures = new Map<string, string>()
  private paused = false

  async drain(storeName?: string): Promise<void> {
    const names = storeName ? [storeName] : [...new Set([...this.queues.keys(), ...failedStores.keys(), ...this.queueFailures.keys()])]
    await Promise.all(names.map((name) => this.queues.get(name)).filter((queue): queue is Promise<unknown> => !!queue))
    const readFailures = [...failedStores].filter(([name]) => !storeName || name === storeName)
    if (readFailures.length) throw new Error(readFailures.map(([name, message]) => `${name}: ${message}`).join(' | '))
    const writeFailures = [...this.queueFailures].filter(([name]) => !storeName || name === storeName)
    if (writeFailures.length) throw new Error(writeFailures.map(([name, message]) => `${name}: ${message}`).join(' | '))
  }

  async flush(): Promise<void> {
    this.paused = true
    await this.drain()
  }

  /** تجديد لقطة من SQLite بعد الحصول على قفل الترحيل المشترك. */
  refresh(storeName: string): Promise<void> {
    return this.enqueue(storeName, async () => {
      this.snapshots.delete(storeName)
      await this.load(storeName)
    })
  }

  resume(): void { this.paused = false }
  private readonly database: DesktopDatabaseBridge
  private readonly legacyStorage: StateStorage | null
  /* مفتاح توافق لقطات enc:v1 القديمة — يُجلب مرة عند الحاجة، لا للكتابات الجديدة. */
  private encryptionKey: Uint8Array | null = null
  private encryptionKeyLoaded = false
  private readonly keyLoader: () => Promise<Uint8Array | null>

  constructor(database: DesktopDatabaseBridge, legacyStorage: StateStorage | null = secureStorage, keyLoader?: () => Promise<Uint8Array | null>) {
    this.database = database
    this.legacyStorage = legacyStorage
    this.keyLoader = keyLoader ?? (async () => (database.getEncryptionKey ? await database.getEncryptionKey() : null))
  }

  /** مفتاح اللقطات القديمة أو null؛ لا حاجة إليه للقطات النصية الجديدة. */
  private async deviceKey(): Promise<Uint8Array | null> {
    if (!this.encryptionKeyLoaded) {
      this.encryptionKeyLoaded = true
      try { this.encryptionKey = await this.keyLoader() } catch { this.encryptionKey = null }
    }
    return this.encryptionKey
  }

  /** فك لقطة enc:v1 قديمة؛ اللقطات النصية تُعاد كما هي. */
  private async readPayload(stored: string | null, storeName: string): Promise<string | null> {
    if (stored == null) return null
    if (!isEncryptedSnapshot(stored)) return stored
    const key = await this.deviceKey()
    if (!key || key.length !== 32) throw new Error(`اللقطة القديمة «${storeName}» مشفرة، لكن مفتاحها الأصلي غير متاح. احفظ قاعدة البيانات كما هي؛ لا تُنشئ قاعدة بديلة.`)
    try {
      return await decryptSnapshotForDevice(stored, key)
    } catch {
      throw new Error(`تعذّر فك اللقطة القديمة «${storeName}» — المفتاح لا يطابقها أو أن بياناتها تالفة. لم تُكتب فوقها أي بيانات.`)
    }
  }

  private enqueue<T>(storeName: string, work: () => Promise<T>, isWrite = false): Promise<T> {
    const previous = this.queues.get(storeName) ?? Promise.resolve()
    const next = previous.catch(() => undefined).then(work)
    this.queues.set(storeName, next.then(
      () => { if (isWrite) this.queueFailures.delete(storeName) },
      (error: unknown) => { if (isWrite) this.queueFailures.set(storeName, error instanceof Error ? error.message : String(error)) },
    ))
    return next
  }

  private async load(storeName: string): Promise<CachedSnapshot> {
    const cached = this.snapshots.get(storeName)
    if (cached) return cached
    const snapshot = await this.database.getSnapshot(storeName)
    if (snapshot.storeName !== storeName) throw new Error('اسم مخزن SQLite غير مطابق')
    if (snapshot.payloadJson == null && this.legacyStorage) {
      // الترحيل لمرة واحدة: نثبت اللقطة في SQLite أولاً ثم نحذف النسخة القديمة.
      // إذا فشل الحفظ تبقى نسخة الويب سليمة ويمكن إعادة المحاولة عند التشغيل التالي.
      const legacyPayload = await this.legacyStorage.getItem(storeName)
      if (legacyPayload != null) {
        const migrated = await this.database.saveSnapshot({
          storeName,
          expectedRevision: snapshot.revision,
          payloadJson: legacyPayload,
          idempotencyKey: await snapshotIdempotencyKey(storeName, snapshot.revision, legacyPayload),
          auditEvents: newAuditEvents(legacyPayload, null),
          journalEntries: newJournalEntries(legacyPayload, null),
        })
        await this.legacyStorage.removeItem(storeName)
        const loaded: CachedSnapshot = { revision: migrated.revision, payloadJson: legacyPayload }
        this.snapshots.set(storeName, loaded)
        return loaded
      }
    }
    const payloadJson = await this.readPayload(snapshot.payloadJson, storeName)
    let loaded: CachedSnapshot = { revision: snapshot.revision, payloadJson }

    // ترحيل صامت لمرة واحدة: بعد فك لقطة إصدار قديم بالمفتاح الأصلي، نكتب
    // الحمولة نفسها كنص عادي بإصدار متفائل. فشل الترحيل لا يمنع القراءة ولا
    // يستبدل الأصل؛ أول حفظ عادي لاحق سيكتب النص العادي أيضاً.
    if (snapshot.payloadJson != null && isEncryptedSnapshot(snapshot.payloadJson) && payloadJson != null) {
      try {
        const migrated = await this.database.saveSnapshot({
          storeName,
          expectedRevision: snapshot.revision,
          payloadJson,
          idempotencyKey: await snapshotIdempotencyKey(storeName, snapshot.revision, payloadJson),
          auditEvents: [],
          journalEntries: [],
        })
        loaded = { revision: migrated.revision, payloadJson }
      } catch {
        // تعارض متزامن أو قرص غير متاح: لا نعرض إعداداً فارغاً ولا نلمس الأصل.
        try {
          const latest = await this.database.getSnapshot(storeName)
          if (latest.storeName === storeName && latest.payloadJson != null && !isEncryptedSnapshot(latest.payloadJson)) {
            loaded = { revision: latest.revision, payloadJson: await this.readPayload(latest.payloadJson, storeName) }
          }
        } catch { /* تبقى النسخة المفكوكة في الذاكرة؛ سيُعاد الحفظ في أول كتابة */ }
      }
    }
    this.snapshots.set(storeName, loaded)
    return loaded
  }

  getItem(name: string): Promise<string | null> {
    return this.enqueue(name, async () => {
      try {
        const value = await this.readPayload((await this.load(name)).payloadJson, name)
        failedStores.delete(name)
        return value
      } catch (error) {
        failedStores.set(name, (error as Error).message)
        throw error
      }
    })
  }

  /**
   * لقطة كتبتها نافذة حرة أخرى (بثّ العملية الرئيسية): تُسلسَل المعالجة في
   * طابور المتجر نفسه — كتاباتنا المعلّقة تُنجز أولاً، ثم يُبطل المخزن الوسيط
   * وتُعاد القراءة من SQLite، وأخيراً تُستدعى المطبّقات لتحديث حالة المتجر الحي.
   */
  handleExternalChange(name: string): void {
    if (this.paused || !this.snapshots.has(name) || failedStores.has(name)) return
    void this.enqueue(name, async () => {
      const prev = this.snapshots.get(name)
      this.snapshots.delete(name)
      const loaded = await this.load(name)
      /* لا إخطار للمطبِّقات إلا بتغيّر فعلي: بثّ يصل النافذة الكاتبة نفسها
         (صدى) أو تكرار إخطار لا يُعيد ترطيب المخازن بلا داعٍ */
      return loaded.revision !== prev?.revision || loaded.payloadJson !== prev?.payloadJson
    }).then(
      (changed) => { if (changed) notifyExternalSnapshotAppliers(name) },
      // لا يكفي أن تنجح قراءة لاحقة: الحالة الحية ربما لم تطبّق اللقطة
      // التي فشل تحميلها، لذا تبقى الاستعادة محجوبة في هذه النافذة.
      () => { failedExternalSnapshotApplies.add(name) },
    )
  }

  setItem(name: string, value: string): Promise<void> {
    if (this.paused) return Promise.reject(new Error('جارٍ حفظ البيانات وإغلاق البرنامج'))
    return this.enqueue(name, () => this.write(name, value), true)
  }

  /** مراجعة ثابتة للاستعادة: لا ندمج كتابة متزامنة ولا نؤجلها بلا جلسة. */
  prepareRestoreRevision(name: string): Promise<number> {
    if (this.paused) return Promise.reject(new Error('التخزين متوقف — لم تبدأ الاستعادة'))
    return this.enqueue(name, async () => {
      if (failedStores.has(name) || this.deferredWrites.has(name)) throw new Error('تعذر إثبات حالة المخزن أو توجد كتابة مؤجلة — لم تبدأ الاستعادة')
      if (pendingExternalSnapshotApplies.has(name) || failedExternalSnapshotApplies.has(name)) throw new Error('لم يكتمل تطبيق تحديث نافذة أخرى أو تعذّر تطبيقه — لم تبدأ الاستعادة؛ أعد فتح البرنامج عند استمرار المشكلة')
      return (await this.load(name)).revision
    })
  }

  /** يبني إدخال دفعة الاستعادة من نفس المراجعة والأدلة المستعملة في الحفظ المفرد. لا يكتب شيئاً. */
  prepareRestorePairItem(name: 'shopsys-app' | 'shopsys-data', value: string, expectedRevision: number): Promise<{
    storeName: string; expectedRevision: number; payloadJson: string; auditEvents?: readonly DesktopAuditEvent[]; journalEntries?: readonly DesktopJournalEntry[]
  }> {
    if (this.paused) return Promise.reject(new Error('التخزين متوقف — لم تبدأ الاستعادة'))
    return this.enqueue(name, async () => {
      if (failedStores.has(name) || this.deferredWrites.has(name) || this.queueFailures.has(name)) throw new Error('تعذر إثبات حالة المخزن أو توجد كتابة مؤجلة — لم تبدأ الاستعادة')
      if (pendingExternalSnapshotApplies.has(name) || failedExternalSnapshotApplies.has(name)) throw new Error('لم يكتمل تطبيق تحديث نافذة أخرى أو تعذّر تطبيقه — لم تبدأ الاستعادة')
      const current = await this.load(name)
      if (current.revision !== expectedRevision) throw new Error('تغير إصدار المخزن أثناء الاستعادة — لم تُكتب اللقطة')
      if (name === 'shopsys-app') return { storeName: name, expectedRevision, payloadJson: value }
      return { storeName: name, expectedRevision, payloadJson: value, auditEvents: newAuditEvents(value, current.payloadJson), journalEntries: newJournalEntries(value, current.payloadJson) }
    })
  }

  setRestoreItem(name: string, value: string, expectedRevision: number): Promise<void> {
    if (this.paused) return Promise.reject(new Error('التخزين متوقف — لم تبدأ الكتابة'))
    return this.enqueue(name, () => this.write(name, value, expectedRevision), true)
  }

  /**
   * 1.0.84 (تحديث طارئ): العملية الرئيسية ترفض أي كتابة قبل اعتماد جلسة الدخول
   * («يلزم تسجيل الدخول قبل تنفيذ هذه العملية»). ترطيب المتجر بعد ترحيل إصدار
   * قديم يتبعه zustand بكتابة فورية للقطة المهاجَرة — قبل صفحة الدخول — فكان
   * الرفض يُسقط الترطيب كله وتبقى الشاشة «جارٍ فتح قاعدة البيانات» بلا نهاية.
   * الحل: كتابة ما قبل الجلسة تُؤجَّل في الذاكرة (آخر قيمة لكل متجر) وتُكتب بعد
   * نجاح الدخول؛ لا تُكتب أبدًا بلا جلسة، وإن أُغلق التطبيق بلا دخول أُعيد
   * الترحيل في الإقلاع التالي (ترحيل متكرر الآمن).
   */
  private readonly deferredWrites = new Map<string, string>()

  async flushDeferredWrites(): Promise<void> {
    for (const name of [...this.deferredWrites.keys()]) {
      await this.enqueue(name, async () => {
        const pending = this.deferredWrites.get(name)
        if (pending == null) return
        this.deferredWrites.delete(name)
        await this.write(name, pending)
      }, true).catch(() => undefined /* ما زال بلا جلسة أو تعذّر الكتابة: تبقى/تعود مؤجَّلة أو مسجَّلة فاشلة */)
    }
  }

  private async write(name: string, value: string, restoreRevision?: number): Promise<void> {
      if (failedStores.has(name)) {
        throw new Error(`لم تُحمَّل بيانات «${name}» — منع الحفظ حتى لا تُكتب فوقها. ${failedStores.get(name)}`)
      }
      // قيمة أحدث من المكوّن تحل محل أي لقطة مؤجَّلة أقدم للمتجر نفسه
      if (restoreRevision !== undefined && this.deferredWrites.has(name)) throw new Error('توجد كتابة مؤجلة — لم تُكتب الاستعادة')
      if (restoreRevision === undefined) this.deferredWrites.delete(name)
      const current = await this.load(name)
      if (restoreRevision !== undefined && current.revision !== restoreRevision) throw new Error('تغير إصدار المخزن أثناء الاستعادة — لم تُكتب هذه اللقطة')
      /* حارس الصدى (نوافذ الأقمار): قيمة مطابقة حرفياً لما في القاعدة تعني أن
         «الحفظ» مجرد انعكاس لتطبيق لقطة واردة من نافذة أخرى — تمريرها كان
         سيبثّ «تغيّرت اللقطة» من جديد في حلقة لا نهائية بين النوافذ. */
      if (restoreRevision === undefined && current.payloadJson === value) return
      // تخزين SQLite النصي مقصود: لا تعتمد البيانات الجديدة على مفتاح جهاز
      // أو safeStorage. اللقطات القديمة تُفك وتُرحَّل تلقائيًا عند أول قراءة.
      const saveFrom = async (base: CachedSnapshot) => this.database.saveSnapshot({
        storeName: name,
        expectedRevision: base.revision,
        payloadJson: value,
        idempotencyKey: await snapshotIdempotencyKey(name, base.revision, value),
        auditEvents: newAuditEvents(value, base.payloadJson),
        journalEntries: newJournalEntries(value, base.payloadJson),
      })
      let result: Awaited<ReturnType<typeof saveFrom>>
      try {
        result = await saveFrom(current)
      } catch (error) {
        // الاستعادة ليست كتابة ترطيب عادية: أي رفض أو تعارض يفشل صراحةً،
        // ولا يجوز دمجها أو اعتبار تأجيلها نجاحاً.
        if (restoreRevision !== undefined) throw error
        if (isUnauthorizedWriteError(error)) { this.deferredWrites.set(name, value); return }
        /* تعارض مراجعة: نعيد قراءة اللقطة الأحدث ثم ندمج حقول/سجلات مستقلة
           وفق قاعدة ثلاثية. لا نختار فائزاً صامتاً إذا عدّل الطرفان الحقل نفسه. */
        if (!isRevisionConflict(error)) throw error
        this.snapshots.delete(name)
        const fresh = await this.load(name)
        if (fresh.payloadJson === value) return
        let merged: string
        try {
          merged = mergeConcurrentSnapshots(current.payloadJson, value, fresh.payloadJson)
        } catch (mergeError) {
          const message = mergeError instanceof Error ? mergeError.message : String(mergeError)
          reportStorageConflict(name, message)
          throw mergeError
        }
        try {
          result = await this.database.saveSnapshot({
            storeName: name,
            expectedRevision: fresh.revision,
            payloadJson: merged,
            idempotencyKey: await snapshotIdempotencyKey(name, fresh.revision, merged),
            auditEvents: newAuditEvents(merged, fresh.payloadJson),
            journalEntries: newJournalEntries(merged, fresh.payloadJson),
          })
        } catch (retryError) {
          if (isUnauthorizedWriteError(retryError)) { this.deferredWrites.set(name, value); return }
          if (isRevisionConflict(retryError)) {
            reportStorageConflict(name, 'تكررت تغييرات متزامنة أثناء الدمج؛ أُوقف الحفظ لمنع استبدال بيانات نافذة أخرى')
          }
          throw retryError
        }
        this.snapshots.set(name, { revision: result.revision, payloadJson: merged })
        if (merged !== value) notifyExternalSnapshotAppliers(name)
        return
      }
      this.snapshots.set(name, { revision: result.revision, payloadJson: value })
  }

  removeItem(name: string): Promise<void> {
    if (this.paused) return Promise.reject(new Error('جارٍ حفظ البيانات وإغلاق البرنامج'))
    return this.enqueue(name, async () => {
      if (failedStores.has(name)) throw new Error(`لم تُحمَّل بيانات «${name}» — منع الحذف`)
      const current = await this.load(name)
      if (this.database.deleteSnapshot) {
        const result = await this.database.deleteSnapshot({ storeName: name, expectedRevision: current.revision })
        if (this.legacyStorage) await this.legacyStorage.removeItem(name)
        this.snapshots.set(name, { revision: result.revision, payloadJson: null })
        return
      }
      // توافق مؤقت مع preload قديم: لا نرسل لقطة فارغة غير قابلة للفك، بل نرفض بوضوح.
      throw new Error('نسخة جسر SQLite لا تدعم حذف اللقطة — حدّث نسخة سطح المكتب')
    }, true)
  }
}

const activeDesktopStores = new Set<DesktopStateStorage>()

/** 1.0.84: بعد نجاح تسجيل الدخول تُكتب اللقطات المؤجَّلة لكل متجرات سطح المكتب النشطة. */
export async function flushDeferredDesktopWrites(): Promise<void> {
  await Promise.all([...activeDesktopStores].map((store) => store.flushDeferredWrites()))
}
const registeredPersistenceBridges = new WeakSet<object>()
const registeredSnapshotBridges = new WeakSet<object>()

type DesktopStorageCache = { database: DesktopDatabaseBridge; storage: DesktopStateStorage }
let appStorageCache: DesktopStorageCache | null = null
let settingsStorageCache: DesktopStorageCache | null = null

export async function flushPendingDesktopSnapshots(storeName?: string): Promise<void> {
  await Promise.all([...activeDesktopStores].map((storage) => storage.drain(storeName)))
}

/** لقطة SQLite مشتركة إن دعمها الجسر؛ اللقطة القديمة المشفرة تُفك دون تعديلها. */
export async function readDesktopBackupPair(): Promise<{ appRaw: string | null; storeRaw: string | null } | null> {
  const database = desktopBridge()?.database
  if (!database?.getSnapshotPair) return null // توافق الغلاف القديم
  const pair = await database.getSnapshotPair()
  if (!Array.isArray(pair) || pair.length !== 2 || pair[0]?.storeName !== 'shopsys-app' || pair[1]?.storeName !== 'shopsys-data') throw new Error('قراءة لقطتي SQLite غير صالحة')
  let key: Uint8Array | null | undefined
  const decode = async (raw: string | null): Promise<string | null> => {
    if (raw == null) return null
    if (typeof raw !== 'string') throw new Error('حمولة لقطة SQLite غير صالحة')
    if (!isEncryptedSnapshot(raw)) return raw
    if (key === undefined) key = database.getEncryptionKey ? await database.getEncryptionKey() : null
    if (!key || key.length !== 32) throw new Error('تعذّر قراءة لقطة SQLite القديمة — مفتاح التوافق غير متاح')
    return decryptSnapshotForDevice(raw, key)
  }
  return { appRaw: await decode(pair[0].payloadJson), storeRaw: await decode(pair[1].payloadJson) }
}

export async function refreshDesktopSnapshot(storeName: string): Promise<void> {
  await Promise.all([...activeDesktopStores].map((storage) => storage.refresh(storeName)))
}

function registerDesktopStorage(storage: DesktopStateStorage): DesktopStateStorage {
  const bridge = desktopBridge()
  activeDesktopStores.add(storage)
  const persistence = bridge?.persistence
  if (persistence && !registeredPersistenceBridges.has(persistence)) {
    registeredPersistenceBridges.add(persistence)
    persistence.onFlush(async () => {
      await Promise.all([...activeDesktopStores].map(store => store.flush()))
    })
    persistence.onResume(() => { for (const store of activeDesktopStores) store.resume() })
  }
  /* مزامنة النوافذ الحرة: بثّ «تغيّرت اللقطة» من العملية الرئيسية يُمرَّر
     لكل مخازن سطح المكتب النشطة في هذه النافذة */
  const database = bridge?.database
  if (database?.onSnapshotChanged && !registeredSnapshotBridges.has(database)) {
    registeredSnapshotBridges.add(database)
    database.onSnapshotChanged(({ storeName }) => {
      for (const store of activeDesktopStores) store.handleExternalChange(storeName)
    })
  }
  return storage
}

function cachedDesktopStorage(
  cache: DesktopStorageCache | null,
  database: DesktopDatabaseBridge,
  legacyStorage: StateStorage | null,
): { cache: DesktopStorageCache; storage: DesktopStateStorage } {
  if (cache?.database === database) {
    return { cache, storage: registerDesktopStorage(cache.storage) }
  }
  if (cache) activeDesktopStores.delete(cache.storage)
  const storage = registerDesktopStorage(new DesktopStateStorage(database, legacyStorage))
  return { cache: { database, storage }, storage }
}

/** مصدر persist الوحيد: SQLite في Electron، والتخزين المشفر الحالي في الويب. */
export function appStorage(): StateStorage {
  const bridge = desktopBridge()
  if (!bridge) return secureStorage
  const cached = cachedDesktopStorage(appStorageCache, bridge.database, null)
  appStorageCache = cached.cache
  return cached.storage
}

/** localStorage الخام كما هو — لمتجر الإعدادات في الويب (سلوك اليوم بلا تغيير). */
const rawLocalStorage: StateStorage = {
  getItem: (name) => localStorage.getItem(name),
  setItem: (name, value) => localStorage.setItem(name, value),
  removeItem: (name) => localStorage.removeItem(name),
}

/**
 * §101 التنفيذية: متجر الإعدادات (shopsys-app) — في Electron ينتقل إلى SQLite
 * (مع ترحيل لمرة واحدة من localStorage الخاص بالنسخة المكتبية القديمة)،
 * وفي المتصفح يبقى localStorage الخام **كما هو حرفياً** فلا يفقد مستخدم الويب
 * إعداداته ولا يتبدل تنسيق التخزين لديه.
 */
export function settingsAppStorage(): StateStorage {
  const bridge = desktopBridge()
  if (!bridge) return rawLocalStorage
  const cached = cachedDesktopStorage(settingsStorageCache, bridge.database, rawLocalStorage)
  settingsStorageCache = cached.cache
  return cached.storage
}
