import { assertProjectOperationalHistoryPreserved } from './projectOperationalHistoryGuard.ts'
import { assertJournalHistoryPreserved } from './ledgerHistoryGuard.ts'
import { assertProjectExtractOriginalIntegrity } from './projectExtractRefundIntegrity.ts'
import type { JournalEntry } from './ledger.ts'
import { isValidProjectExtractCreditEvidence } from './projectExtractCreditEvidence.ts'
import { assertFinalReopenHistoryPreserved } from './finalExtractReopen.ts'

type Row = Record<string, unknown>

/** يتحقق فقط من انتقال ختامي محلي بين قيديه؛ لا يعيد بناء أساس كل تعديل وسيط. */
function assertFinalEditEvidence(old: Row, candidate: Row, current: Row, incoming: Row): void {
  const fail = (): never => { throw new Error(`تسلسل تعديل المستخلص الختامي #${String(old.id)} غير مثبت — راجع الأدلة`) }
  if (!Number.isSafeInteger(old.journalEntryId) || (old.journalEntryId as number) <= 0 || !Number.isSafeInteger(candidate.journalEntryId) || (candidate.journalEntryId as number) <= 0 || !Array.isArray(current.journal) || !Array.isArray(incoming.journal)) return fail()
  const previous = current.journal as JournalEntry[], next = incoming.journal as JournalEntry[]
  try { assertJournalHistoryPreserved(previous, next) } catch { return fail() }
  const oldEntries = previous.filter(row => row?.id === old.journalEntryId)
  if (oldEntries.length !== 1 || oldEntries[0].sourceType !== 'project_extract' || oldEntries[0].sourceId !== old.id || oldEntries[0].reversedByEntryId != null || oldEntries[0].reversesEntryId != null) return fail()
  let entry = oldEntries[0], lastReversal: number | undefined
  const visited = new Set<number>()
  while (entry.id !== candidate.journalEntryId) {
    if (visited.has(entry.id)) return fail()
    visited.add(entry.id)
    const position = next.findIndex(row => row?.id === entry.id)
    const marked = next[position]
    const reversalPosition = next.findIndex(row => row?.id === marked?.reversedByEntryId)
    const reversal = next[reversalPosition], replacement = next[reversalPosition + 1]
    if (position < 0 || reversalPosition < previous.length || reversalPosition <= position || !reversal || !replacement || reversal.id >= Number.MAX_SAFE_INTEGER || replacement.id !== reversal.id + 1 || replacement.sourceType !== 'project_extract' || replacement.sourceId !== old.id || (replacement.sourceCollection != null && replacement.sourceCollection !== 'projectExtracts') || replacement.reversesEntryId != null || (replacement.branchId ?? null) !== (entry.branchId ?? null)) return fail()
    try { assertJournalHistoryPreserved([{ ...entry, reversedByEntryId: null }], [marked, reversal]) } catch { return fail() }
    lastReversal = reversal.id
    entry = replacement
  }
  if (lastReversal == null || candidate.editReversalEntryId !== lastReversal || entry.reversedByEntryId != null || typeof candidate.date !== 'string' || candidate.date.slice(0, 10) !== entry.date) return fail()
  try {
    assertProjectExtractOriginalIntegrity(candidate as unknown as Parameters<typeof assertProjectExtractOriginalIntegrity>[0], new Map(next.map(row => [row.id, row])))
  } catch { return fail() }
}

function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, i) => same(value, b[i]))
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  const x = a as Row, y = b as Row
  const keys = Object.keys(x).filter(key => x[key] !== undefined).sort(), other = Object.keys(y).filter(key => y[key] !== undefined).sort()
  return keys.length === other.length && keys.every((key, i) => key === other[i] && same(x[key], y[key]))
}

function rows(value: unknown, label: string): Row[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new Error(`${label} غير صالح — راجع الأدلة`)
  const ids = new Set<number>()
  return value.map(value => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} غير صالح — راجع الأدلة`)
    const row = value as Row
    if (!Number.isSafeInteger(row.id) || (row.id as number) <= 0 || ids.has(row.id as number)) throw new Error(`${label} يحتوي معرفاً غير صالح أو مكرراً`)
    ids.add(row.id as number)
    return row
  })
}

/** حماية هوية الختامي المحلي، بما فيها التعديلات المدعومة بالقيد. */
/** 1.0.85 (د5): الختاميات التي فتحها مستند إعادة فتح تام الأركان في إحدى النسختين — يُرفع عنها قفل أساس العقد، لا قفل هوية الختامي نفسه. */
function reopenedFinalProjects(current: Row, incoming: Row): Map<number, number> {
  const reopened = new Map<number, number>()
  for (const source of [current, incoming]) {
    const list = source.finalExtractReopens
    if (list === undefined) continue
    if (!Array.isArray(list)) throw new Error('سجل إعادة فتح الختامي غير صالح — راجع الأدلة')
    for (const row of list as Row[]) {
      if (!row || typeof row !== 'object' || Array.isArray(row) || !Number.isSafeInteger(row.id) || (row.id as number) <= 0 || !Number.isSafeInteger(row.finalExtractId) || (row.finalExtractId as number) <= 0
        || !Number.isSafeInteger(row.projectId) || (row.projectId as number) <= 0 || typeof row.number !== 'string' || !row.number || typeof row.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)
        || typeof row.reason !== 'string' || !row.reason.trim() || typeof row.evidenceReference !== 'string' || !row.evidenceReference.trim()
        || typeof row.approvedBy !== 'string' || !row.approvedBy || typeof row.requestedBy !== 'string' || typeof row.createdAt !== 'string' || !row.createdAt) {
        throw new Error('سجل إعادة فتح الختامي غير صالح — راجع الأدلة')
      }
      const prior = reopened.get(row.finalExtractId as number)
      if (prior != null && prior !== (row.projectId as number)) throw new Error('سجل إعادة فتح الختامي يناقض مشروع الختامي — راجع الأدلة')
      reopened.set(row.finalExtractId as number, row.projectId as number)
    }
  }
  return reopened
}

function assertFinalExtractsPreserved(previousExtracts: Row[], nextExtracts: Row[], current: Row, incoming: Row): void {
  const beforeExtracts = new Map(previousExtracts.map(row => [row.id, row]))
  const afterExtracts = new Map(nextExtracts.map(row => [row.id, row]))
  const reopened = reopenedFinalProjects(current, incoming)
  // النسخ القديمة التي لا تتضمن المجموعة لا تُنشئ دليلاً مختلقاً؛ إن كانت
  // محفوظة محلياً فلا يجوز إسقاطها أو تغيير أساسها بعد الختامي.
  const hasFinal = previousExtracts.some(row => row.isFinal === true)
  const beforeBoq = hasFinal && current.boqItems !== undefined ? rows(current.boqItems, 'جدول الكميات المحلي') : undefined
  const afterBoq = beforeBoq ? rows(incoming.boqItems, 'جدول الكميات الوارد') : undefined
  const nextBoqById = new Map(afterBoq?.map(row => [row.id, row]))
  const previousBoqById = new Map(beforeBoq?.map(row => [row.id, row]))
  const beforeProjects = hasFinal && current.projects !== undefined ? rows(current.projects, 'سجل المشاريع المحلي') : undefined
  const afterProjects = beforeProjects ? rows(incoming.projects, 'سجل المشاريع الوارد') : undefined
  const beforeOrders = hasFinal && current.changeOrders !== undefined ? rows(current.changeOrders, 'سجل أوامر التغيير المحلي') : undefined
  const afterOrders = beforeOrders ? rows(incoming.changeOrders, 'سجل أوامر التغيير الوارد') : undefined
  const isEffective = (row: Row) => row.status === 'approved' || row.status === 'invoiced'
  // نصون هوية الختامي المحلي وأساسه عند بقاء قيده نفسه. لا يُثبت
  // اختلاف رقم القيد وحده صحة تعديل وارد؛ باقي حراسات الدفتر مستقلة.
  for (const old of previousExtracts) {
    if (old.isFinal !== true) continue
    const candidate = afterExtracts.get(old.id)
    if (!candidate || candidate.isFinal !== true || !same(old.projectId, candidate.projectId) || !same(old.branchId, candidate.branchId) || !same(old.extractNumber, candidate.extractNumber) || !same(old.createdAt, candidate.createdAt)) throw new Error(`النسخة تسقط أو تغيّر هوية المستخلص الختامي #${String(old.id)} — راجع التاريخ`)
    if (!same(old.journalEntryId, candidate.journalEntryId)) assertFinalEditEvidence(old, candidate, current, incoming)
    else if (Array.isArray(current.journal) && Array.isArray(incoming.journal)) {
      const before = current.journal.find((entry: JournalEntry) => entry?.id === old.journalEntryId)
      const after = incoming.journal.find((entry: JournalEntry) => entry?.id === old.journalEntryId)
      if (before && before.reversedByEntryId == null && after?.reversedByEntryId != null) throw new Error(`النسخة تعكس قيد المستخلص الختامي #${String(old.id)} دون ربط القيد البديل — راجع التاريخ`)
    }
    // 1.0.85 (د5): بعد مستند إعادة فتح معتمد لهذا الختامي تُرفع حراس أساس العقد عنه وحده (العقد · الأوامر · البنود)؛
    // هوية الختامي وقيده وأساسه المالي أدناه لا تُرفع، والختامي الجديد يُعيد القفل بنفسه.
    const isReopened = reopened.get(old.id as number) === old.projectId
    const failContract = (): never => { throw new Error(`النسخة تغيّر أساس العقد بعد المستخلص الختامي #${String(old.id)} — راجع التاريخ`) }
    if (!isReopened && beforeProjects && afterProjects) {
      const priorProject = beforeProjects.find(row => row.id === old.projectId)
      if (priorProject) {
        const nextProject = afterProjects.find(row => row.id === old.projectId)
        if (!nextProject || ['contractValueMinor', 'retentionPercent', 'branchId'].some(key => !same(priorProject[key], nextProject[key]))) return failContract()
      }
    }
    if (!isReopened && beforeOrders && afterOrders) {
      const priorEffective = beforeOrders.filter(row => row.projectId === old.projectId && isEffective(row))
      const nextEffective = afterOrders.filter(row => row.projectId === old.projectId && isEffective(row))
      if (priorEffective.length !== nextEffective.length) return failContract()
      for (const order of priorEffective) {
        const next = nextEffective.find(row => row.id === order.id)
        if (!next || (order.status !== next.status && !(order.status === 'approved' && next.status === 'invoiced')) || ['projectId', 'amountMinor', 'quantityChange', 'approvedAt', 'date', 'number', 'createdAt'].some(key => !same(order[key], next[key]))) return failContract()
      }
    }
    if (!isReopened && beforeBoq && afterBoq) {
      const fail = (): never => { throw new Error(`النسخة تغيّر أساس جدول الكميات بعد المستخلص الختامي #${String(old.id)} — راجع التاريخ`) }
      const fields = ['projectId', 'branchId', 'qty', 'unitPriceMinor', 'unit', 'quantityChange']
      for (const item of beforeBoq.filter(row => row.projectId === old.projectId)) {
        const next = nextBoqById.get(item.id)
        if (!next || fields.some(key => !same(item[key], next[key]))) return fail()
        if (!same(item.progressPercent, next.progressPercent)) {
          // تعديل الختامي المشروع يعيد حساب التقدم؛ نتأكد من السطر البديل
          // أو نسبة ما قبل السطر القديم عند حذفه من إعادة الحساب.
          if (same(old.journalEntryId, candidate.journalEntryId) || !Array.isArray(candidate.lines) || candidate.lines.length === 0) return fail()
          const lines = candidate.lines.filter((line: Row) => line && line.boqItemId === item.id)
          const prior = Array.isArray(old.lines) ? old.lines.filter((line: Row) => line && line.boqItemId === item.id) : []
          if (lines.length > 1 || prior.length > 1) return fail()
          const expected = lines[0]?.newProgressPercent ?? prior[0]?.prevProgressPercent ?? item.progressPercent
          if (!same(next.progressPercent, expected)) return fail()
        }
      }
      if (afterBoq.some(row => row.projectId === old.projectId && previousBoqById.get(row.id)?.projectId !== old.projectId)) return fail()
    }
    const financialFields = ['date', 'payment', 'totals', 'lines', 'advanceRecoveryMinor', 'advanceAllocations']
    if (financialFields.some(key => !same(old[key], candidate[key]))) {
      const before = old.journalEntryId, after = candidate.journalEntryId
      if (!Number.isSafeInteger(before) || (before as number) <= 0 || !Number.isSafeInteger(after) || (after as number) <= 0 || before === after) throw new Error(`النسخة تغيّر أساس المستخلص الختامي #${String(old.id)} دون تغيير مرجع قيد صالح — راجع التاريخ`)
    }
    if (isReopened) continue
    for (const next of nextExtracts) {
      if (next.projectId !== old.projectId || next.id === old.id) continue
      const previous = beforeExtracts.get(next.id)
      // المعرفات هنا قرينة ترتيب تحفظية، لا إثبات زمني؛ السجلات القديمة
      // الملتبسة تحتاج مراجعة بدلاً من إدراج مستخلص لاحق بصمت.
      if ((!previous || previous.projectId !== old.projectId) && (next.id as number) > (old.id as number) || next.isFinal === true && (!previous || previous.projectId !== old.projectId || previous.isFinal !== true)) throw new Error(`النسخة تضيف مستخلصاً لاحقاً أو ختامياً آخر بعد المستخلص الختامي #${String(old.id)} — راجع التاريخ`)
    }
  }
}

/** يستخدمه حفظ لقطة سطح المكتب أيضاً، دون فرض تدقيق أرصدة قديمة غير متغيرة. */
export function assertProjectFinalHistoryPreserved(current: Row, incoming: Row): void {
  const previous = rows(current.projectExtracts, 'سجل المستخلصات المحلي')
  const next = rows(incoming.projectExtracts, 'سجل المستخلصات الوارد')
  assertFinalReopenHistoryPreserved(current, incoming)
  assertFinalExtractsPreserved(previous, next, current, incoming)
}

function value(row: Row, key: string): number {
  const amount = row[key] === undefined ? 0 : row[key]
  if (!Number.isSafeInteger(amount) || (amount as number) < 0) throw new Error('مبالغ إشعار المستخلص غير صالحة — راجع التاريخ')
  return amount as number
}

/** يفحص التخصيص الموثق دون اختلاق توزيع لسجل قديم لا يحفظه. */
function allocationTotals(projectId: number, advances: Row[], extracts: Row[]): { complete: boolean; amounts: Map<unknown, number>; vat: Map<unknown, number> } {
  const byId = new Map(advances.filter(row => row.projectId === projectId).map(row => [row.id, row]))
  const amounts = new Map<unknown, number>(), vat = new Map<unknown, number>()
  let complete = true
  for (const extract of extracts) {
    if (extract.projectId !== projectId) continue
    const recovery = extract.advanceRecoveryMinor === undefined ? 0 : extract.advanceRecoveryMinor
    if (!Number.isSafeInteger(recovery) || (recovery as number) < 0) throw new Error('استرداد المستخلص غير صالح — راجع التخصيص')
    // النسخة 3 تعلن إعادة مقدمة بإشعار: بلا سجلات إشعارات لا يُقبل إعلانها (1.0.82 مسار تشغيلي لا يُختلق)
    if (extract.quantityCreditVersion === 3 && !Array.isArray(extract.refunds)) throw new Error('إعادة مقدمة بالإشعار غير مثبتة — راجع الأدلة')
    const allocations = extract.advanceAllocations
    if (allocations == null) { if (recovery !== 0) complete = false; continue }
    if (!Array.isArray(allocations)) throw new Error('توزيع استرداد المقدمة غير صالح — راجع الأدلة')
    let total = 0
    const seen = new Set<unknown>()
    for (const value of allocations) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('توزيع استرداد المقدمة غير صالح — راجع الأدلة')
      const row = value as Row, advance = byId.get(row.advanceId)
      if (!advance || seen.has(row.advanceId) || !Number.isSafeInteger(row.journalEntryId) || (row.journalEntryId as number) <= 0 || row.journalEntryId !== advance.journalEntryId || !Number.isSafeInteger(row.amountMinor) || (row.amountMinor as number) <= 0) throw new Error('توزيع استرداد المقدمة لا يطابق الدفعة — راجع الأدلة')
      seen.add(row.advanceId)
      total += row.amountMinor as number
      const sum = (amounts.get(row.advanceId) ?? 0) + (row.amountMinor as number)
      if (!Number.isSafeInteger(total) || !Number.isSafeInteger(sum)) throw new Error('مجموع تخصيص المقدمة غير آمن — راجع الأدلة')
      amounts.set(row.advanceId, sum)
      // حصة الضريبة الموثقة في التوزيع: صحيحة غير سالبة ولا تتجاوز المبلغ المسترد، وعلى دفعة تحمل واقعة ضريبية
      const share = row.vatMinor === undefined ? 0 : row.vatMinor
      if (!Number.isSafeInteger(share) || (share as number) < 0 || (share as number) > (row.amountMinor as number) || ((share as number) > 0 && !(advance.tax && typeof advance.tax === 'object'))) throw new Error('حصة ضريبة توزيع المقدمة غير صالحة — راجع الأدلة')
      const vatSum = (vat.get(row.advanceId) ?? 0) + (share as number)
      if (!Number.isSafeInteger(vatSum)) throw new Error('مجموع حصص ضريبة المقدمة غير آمن — راجع الأدلة')
      vat.set(row.advanceId, vatSum)
    }
    if (total !== recovery) throw new Error('توزيع استرداد المقدمة لا يطابق مبلغ المستخلص — راجع الأدلة')
    // 1.0.82 (د2): الإشعار الذي أعاد جزءًا من المقدمة يخصم تخصيصه المعكوس (وحصته الضريبية) من رصيد الدفعة
    if (extract.quantityCreditVersion === 3 && Array.isArray(extract.refunds)) {
      for (const refund of extract.refunds) {
        if (!refund || typeof refund !== 'object' || !Number.isSafeInteger(refund.restoredAdvanceMinor) || (refund.restoredAdvanceMinor as number) < 0) throw new Error('إعادة مقدمة بالإشعار غير مثبتة — راجع الأدلة')
        let restored = 0
        for (const value of (refund.restoredAdvanceAllocations as Row[] | undefined) ?? []) {
          if (!value || typeof value !== 'object') throw new Error('توزيع إعادة المقدمة غير صالح — راجع الأدلة')
          const row = value as Row, advance = byId.get(row.advanceId)
          if (!advance || !Number.isSafeInteger(row.amountMinor) || (row.amountMinor as number) <= 0 || row.journalEntryId !== advance.journalEntryId) throw new Error('توزيع إعادة المقدمة غير صالح — راجع الأدلة')
          restored += row.amountMinor as number
          const sum = (amounts.get(row.advanceId) ?? 0) - (row.amountMinor as number)
          if (!Number.isSafeInteger(restored) || !Number.isSafeInteger(sum) || sum < 0) throw new Error('مجموع تخصيص المقدمة غير آمن — راجع الأدلة')
          amounts.set(row.advanceId, sum)
          const share = row.vatMinor === undefined ? 0 : row.vatMinor
          if (!Number.isSafeInteger(share) || (share as number) < 0 || (share as number) > (row.amountMinor as number)) throw new Error('حصة ضريبة إعادة المقدمة غير صالحة — راجع الأدلة')
          const vatSum = (vat.get(row.advanceId) ?? 0) - (share as number)
          if (!Number.isSafeInteger(vatSum) || vatSum < 0) throw new Error('مجموع حصص ضريبة المقدمة غير آمن — راجع الأدلة')
          vat.set(row.advanceId, vatSum)
        }
        if (restored !== (refund.restoredAdvanceMinor as number)) throw new Error('توزيع إعادة المقدمة لا يطابق مبلغ الإشعار — راجع الأدلة')
      }
    }
  }
  return { complete, amounts, vat }
}

/**
 * يحفظ أصل دفعات المقدمة وتحصيلات المحتجز وأدلة الإشعارات الموجودة محلياً.
 * لا يختلق أدلة قديمة، ولا يثبت صحة التخصيص أو القيود أو التحصيل أو كميات الإشعار.
 * المستخلص بلا دليل إشعار غير محمي هنا كي لا نحظر تعديله المشروع بقيد عكسي.
 */
export function assertProjectFinancialHistoryPreserved(current: Row, incoming: Row): void {
  assertProjectOperationalHistoryPreserved(current, incoming)
  assertFinalReopenHistoryPreserved(current, incoming)
  const localAdvances = rows(current.clientAdvances, 'سجل دفعات المقدمة المحلي')
  const incomingAdvances = rows(incoming.clientAdvances, 'سجل دفعات المقدمة الوارد')
  const indexed = new Map(incomingAdvances.map(row => [row.id, row]))
  const changedProjects = new Set<number>()
  const addProject = (row: Row) => {
    if (!Number.isSafeInteger(row.projectId) || (row.projectId as number) <= 0) throw new Error('مشروع استرداد المقدمة غير صالح — راجع الأدلة')
    changedProjects.add(row.projectId as number)
  }
  // الحقول التي تتحرك مع مستند موثق: الاسترداد (إجماليه وحصته الضريبية) والرد (إجماليه وحصته الضريبية).
  // ما عداها أصلٌ لا يتغير؛ وحركة هذه الحقول تُفحص أدناه ولا تُقبل بصمت.
  const MOVING_ADVANCE_KEYS = new Set(['recoveredMinor', 'recoveredVatMinor', 'refundedMinor', 'refundedVatMinor'])
  const origin = (row: Row) => Object.fromEntries(Object.entries(row).filter(([key]) => !MOVING_ADVANCE_KEYS.has(key)))
  const counter = (value: unknown): number => {
    if (value === undefined || value === null) return 0
    if (!Number.isSafeInteger(value) || (value as number) < 0) throw new Error('حصة ضريبة المقدمة أو مردودها غير صالح — راجع الأدلة')
    return value as number
  }
  /** قيمة موجبة صحيحة أو صفراً؛ للحقول الجديدة التي لا يحملها سجل قديم */
  const lenient = (value: unknown): number => Number.isSafeInteger(value) && (value as number) >= 0 ? value as number : 0
  /**
   * حصة الضريبة المستردة تتحرك مع الاسترداد فقط وفي حدود ضريبة الدفعة؛ والمردود
   * وحصته الضريبية لا ينقصان ولا يُختلقان: كل مردود مُعلن في اللقطة الواردة يطابق
   * مستندات رد محفوظة، كل منها بقيد واحد على 2109/2102 مطابق، ودليل وسبب وإقرار،
   * وإشعار دائن عند وجود ضريبة. إسقاط المستند مع بقاء المردود مرفوض أيضاً.
   */
  const assertAdvanceTaxMovement = (old: Row, candidate: Row, incoming: Row): boolean => {
    const tax = old.tax && typeof old.tax === 'object' && !Array.isArray(old.tax) ? old.tax as Row : null
    const vatTotal = tax ? counter(tax.vatMinor) : 0
    const beforeRecovered = lenient(old.recoveredMinor), afterRecovered = lenient(candidate.recoveredMinor)
    const beforeRecoveredVat = counter(old.recoveredVatMinor), afterRecoveredVat = counter(candidate.recoveredVatMinor)
    if (afterRecoveredVat > vatTotal || afterRecoveredVat > afterRecovered) throw new Error('حصة ضريبة المقدمة المستردة تتجاوز الضريبة أو المسترد — راجع الأدلة')
    // الحصة تتحرك مع المسترد في الاتجاه نفسه فقط: زيادة بالاسترداد، نقصان بإعادة المقدمة بالإشعار (1.0.82)؛
    // وحركة النقصان تُطابق أدناه توزيع الإعادة الموثق وحصته، فلا تُقبل بصمت.
    const recoveredUp = afterRecovered > beforeRecovered, recoveredDown = afterRecovered < beforeRecovered
    const vatUp = afterRecoveredVat > beforeRecoveredVat, vatDown = afterRecoveredVat < beforeRecoveredVat
    if (beforeRecoveredVat !== afterRecoveredVat && (beforeRecovered === afterRecovered || (recoveredUp && vatDown) || (recoveredDown && vatUp))) throw new Error('حصة ضريبة المقدمة تغيّرت دون استرداد — راجع الأدلة')
    const beforeRefunded = counter(old.refundedMinor), afterRefunded = counter(candidate.refundedMinor)
    const beforeRefundedVat = counter(old.refundedVatMinor), afterRefundedVat = counter(candidate.refundedVatMinor)
    if (afterRefunded < beforeRefunded || afterRefundedVat < beforeRefundedVat) throw new Error('مردود الدفعة لا ينقص — راجع الأدلة')
    if (afterRefundedVat > afterRefunded || afterRecoveredVat + afterRefundedVat > vatTotal) throw new Error('حصة ضريبة المردود تتجاوز الضريبة أو المردود — راجع الأدلة')
    if (afterRefunded === 0) return beforeRefunded !== 0 || beforeRefundedVat !== 0 || beforeRecoveredVat !== afterRecoveredVat
    if (!Array.isArray(incoming.clientAdvanceRefunds)) throw new Error('مردود الدفعة بلا مستندات رد محفوظة — راجع الأدلة')
    const journal = Array.isArray(incoming.journal) ? incoming.journal as JournalEntry[] : []
    let amount = 0, vat = 0
    const seen = new Set<unknown>()
    for (const row of incoming.clientAdvanceRefunds) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('مستند رد الدفعة غير صالح — راجع الأدلة')
      if (row.advanceId !== candidate.id) continue
      if (!Number.isSafeInteger(row.id) || seen.has(row.id)) throw new Error('مستند رد الدفعة بلا معرف أو مكرر — راجع الأدلة')
      seen.add(row.id)
      const total = counter(row.amountMinor), netMinor = counter(row.netMinor), vatMinor = counter(row.vatMinor)
      if (total <= 0 || netMinor + vatMinor !== total) throw new Error('مستند رد الدفعة لا يطابق صافيه وضريبته — راجع الأدلة')
      if (row.projectId !== candidate.projectId || row.confirmed !== true || typeof row.evidenceReference !== 'string' || !row.evidenceReference.trim() || typeof row.reason !== 'string' || !row.reason.trim()) throw new Error('مستند رد الدفعة بلا دليل أو سبب أو إقرار — راجع الأدلة')
      if (vatMinor > 0 && (typeof row.taxNoticeReference !== 'string' || !row.taxNoticeReference.trim())) throw new Error('رد ضريبة الدفعة بلا إشعار دائن — راجع الأدلة')
      const entries = journal.filter(entry => entry?.sourceType === 'client_advance_refund' && entry.sourceId === row.id)
      if (entries.length !== 1 || entries[0].reversedByEntryId != null) throw new Error('رد الدفعة بلا قيد محاسبي واحد — راجع الأدلة')
      const debit = (code: string) => entries[0].lines.filter(line => line.accountCode === code).reduce((sum, line) => sum + line.debit - line.credit, 0)
      if (debit('2109') !== netMinor || debit('2102') !== vatMinor) throw new Error('قيد رد الدفعة لا يطابق الصافي والضريبة — راجع الأدلة')
      amount += total; vat += vatMinor
    }
    if (amount !== afterRefunded || vat !== afterRefundedVat) throw new Error('مردود الدفعة لا يطابق مستندات الرد — راجع الأدلة')
    return true
  }
  for (const old of localAdvances) {
    const candidate = indexed.get(old.id)
    if (!candidate || !same(origin(old), origin(candidate))) throw new Error(`النسخة تسقط أو تغيّر أصل دفعة المقدمة #${String(old.id)} — راجع الأدلة`)
    if (old.recoveredMinor !== candidate.recoveredMinor) {
      const amount = old.amountMinor, before = old.recoveredMinor, after = candidate.recoveredMinor
      if (!Number.isSafeInteger(amount) || (amount as number) <= 0 || !Number.isSafeInteger(before) || (before as number) < 0 || (before as number) > (amount as number) || !Number.isSafeInteger(after) || (after as number) < 0 || (after as number) > (amount as number)) throw new Error('تغيّر رصيد استرداد المقدمة بقيمة غير صالحة — راجع الأدلة')
      addProject(old)
    }
    // حركة الضريبة/الرد تُفحص بالدليل؛ وتُدخل المشروع في مطابقة الأرصدة أدناه
    if (assertAdvanceTaxMovement(old, candidate, incoming)) addProject(candidate)
  }
  // الدفعات القديمة لا تحفظ وسيلة الدفع: لا نخترع لها ماكينة، لكن لا
  // نمحو أو نغيّر حركة مرتبطة معروفة أو نستحدث ردها دون تسوية محاسبية.
  for (const advance of localAdvances) {
    const fail = (): never => { throw new Error(`النسخة تغيّر حركة ماكينة الدفعة المقدمة #${String(advance.id)} — راجع الأدلة`) }
    const documentId = `advance:${String(advance.projectId)}:${String(advance.journalEntryId)}`
    const linked = (value: unknown): Row[] => Array.isArray(value) ? value.filter((item): item is Row => !!item && typeof item === 'object' && !Array.isArray(item) && item.kind === 'charge' && item.documentType === 'project_extract' && item.documentId === documentId) : []
    const before = linked(current.paymentTerminalTransactions), after = linked(incoming.paymentTerminalTransactions)
    if (!same(before, after) || before.length > 1) return fail()
    for (const charge of before) {
      if (typeof charge.id !== 'string' || !charge.id) return fail()
      const matches = (value: unknown): Row[] => Array.isArray(value) ? value.filter((item): item is Row => !!item && typeof item === 'object' && !Array.isArray(item) && item.id === charge.id) : []
      if (matches(current.paymentTerminalTransactions).length !== 1 || matches(incoming.paymentTerminalTransactions).length !== 1) return fail()
      const reversals = (value: unknown): Row[] => Array.isArray(value) ? value.filter((item): item is Row => !!item && typeof item === 'object' && !Array.isArray(item) && item.originalTransactionId === charge.id && (item.kind === 'refund' || item.kind === 'void')) : []
      if (!same(reversals(current.paymentTerminalTransactions), reversals(incoming.paymentTerminalTransactions))) return fail()
    }
  }
  const localIds = new Set(localAdvances.map(row => row.id))
  for (const row of incomingAdvances) {
    if (localIds.has(row.id)) continue
    if (row.recoveredMinor !== 0) addProject(row)
    // دفعة أُضيفت ورُدّت أو استُردت ضمن لقطة واحدة: تُفحص حصصها الضريبية ومردودها بالدليل نفسه
    if (assertAdvanceTaxMovement({ ...row, recoveredMinor: 0, recoveredVatMinor: 0, refundedMinor: 0, refundedVatMinor: 0 }, row, incoming)) addProject(row)
  }

  const previousExtracts = rows(current.projectExtracts, 'سجل المستخلصات المحلي')
  const nextExtracts = rows(incoming.projectExtracts, 'سجل المستخلصات الوارد')
  const beforeExtracts = new Map(previousExtracts.map(row => [row.id, row]))
  const afterExtracts = new Map(nextExtracts.map(row => [row.id, row]))
  assertFinalExtractsPreserved(previousExtracts, nextExtracts, current, incoming)
  for (const id of new Set([...beforeExtracts.keys(), ...afterExtracts.keys()])) {
    const before = beforeExtracts.get(id), after = afterExtracts.get(id)
    const oldAmount = before?.advanceRecoveryMinor === undefined ? 0 : before.advanceRecoveryMinor
    const newAmount = after?.advanceRecoveryMinor === undefined ? 0 : after.advanceRecoveryMinor
    const allocationChanged = !same(before?.advanceAllocations, after?.advanceAllocations)
    // تغيير الوصف أو إضافة مستخلص بلا استرداد لا يغير أساس المقدمة.
    if (same(oldAmount, newAmount) && (same(before?.projectId, after?.projectId) || oldAmount === 0) && (!allocationChanged || (oldAmount === 0 && newAmount === 0))) continue
    if (before && after && Array.isArray(before.advanceAllocations)) {
      if (newAmount !== 0 && !Array.isArray(after.advanceAllocations)) throw new Error('النسخة تسقط توزيع استرداد المقدمة الموثق — راجع الأدلة')
      if (allocationChanged && Number.isSafeInteger(before.journalEntryId) && (before.journalEntryId as number) > 0 && before.journalEntryId === after.journalEntryId) throw new Error('تغيير توزيع المقدمة دون قيد مستخلص بديل — راجع الأدلة')
    }
    if (before && after && oldAmount !== 0 && before.advanceAllocations == null && Array.isArray(after.advanceAllocations) && (!Number.isSafeInteger(before.journalEntryId) || (before.journalEntryId as number) <= 0 || !Number.isSafeInteger(after.journalEntryId) || (after.journalEntryId as number) <= 0 || before.journalEntryId === after.journalEntryId)) throw new Error('لا يُختلق توزيع استرداد قديم بلا قيد مستخلص بديل — راجع الأدلة')
    if (before && oldAmount !== 0) addProject(before)
    if (after && newAmount !== 0) addProject(after)
  }
  if (changedProjects.size) {
    if (!Array.isArray(current.clientAdvances) || !Array.isArray(incoming.clientAdvances) || !Array.isArray(current.projectExtracts) || !Array.isArray(incoming.projectExtracts)) throw new Error('تعذّر مقارنة مستخلصات استرداد المقدمة — راجع الأدلة')
    for (const projectId of changedProjects) {
      const total = (records: Row[], extract = false): number => {
        let sum = 0
        for (const row of records) {
          if (row.projectId !== projectId) continue
          // 1.0.82 (د2): النسخة 3 تعكس جزءًا من المقدمة بإشعار؛ الصافي = الاسترداد − المعاد.
          // القيمتان تُفحصان قبل الطرح: null/'150' − 0 يُهرَّبان رقميًا وإلا فمرّ الفساد بصمت.
          const recovered = extract ? (row.advanceRecoveryMinor === undefined ? 0 : row.advanceRecoveryMinor) : row.recoveredMinor
          const restored = extract && row.quantityCreditVersion === 3 && Array.isArray(row.refunds) ? (row.refunds as Row[]).reduce((n, refund) => n + ((refund?.restoredAdvanceMinor as number) ?? 0), 0) : 0
          if (!Number.isSafeInteger(recovered) || (recovered as number) < 0 || !Number.isSafeInteger(restored) || restored < 0) throw new Error('مجموع استرداد المقدمة غير صالح — راجع الأدلة')
          const amount = (recovered as number) - restored
          if (!Number.isSafeInteger(sum + amount)) throw new Error('مجموع استرداد المقدمة غير صالح — راجع الأدلة')
          // المسترد مع المردود لا يتجاوز أصل الدفعة
          if (!extract && (!Number.isSafeInteger(row.amountMinor) || (row.amountMinor as number) <= 0 || (amount as number) > (row.amountMinor as number) || (amount as number) + lenient(row.refundedMinor) > (row.amountMinor as number))) throw new Error('رصيد دفعة المقدمة غير صالح — راجع الأدلة')
          sum += amount as number
        }
        return sum
      }
      const before = total(localAdvances), after = total(incomingAdvances)
      const beforeRecovery = total(previousExtracts, true), afterRecovery = total(nextExtracts, true)
      if (after - before !== afterRecovery - beforeRecovery) throw new Error('تغيّر رصيد استرداد المقدمة لا يطابق تغيّر مستخلصات المشروع — راجع الأدلة')
      const oldAllocations = allocationTotals(projectId, localAdvances, previousExtracts)
      const newAllocations = allocationTotals(projectId, incomingAdvances, nextExtracts)
      if (oldAllocations.complete && newAllocations.complete) {
        const oldById = new Map(localAdvances.filter(row => row.projectId === projectId).map(row => [row.id, row]))
        const newById = new Map(incomingAdvances.filter(row => row.projectId === projectId).map(row => [row.id, row]))
        for (const id of new Set([...oldById.keys(), ...newById.keys()])) {
          const oldRecovered = (oldById.get(id)?.recoveredMinor ?? 0) as number
          const newRecovered = (newById.get(id)?.recoveredMinor ?? 0) as number
          if (newRecovered - oldRecovered !== (newAllocations.amounts.get(id) ?? 0) - (oldAllocations.amounts.get(id) ?? 0)) throw new Error('تغيّر رصيد الدفعة لا يطابق توزيع استردادها — راجع الأدلة')
          // الحصة الضريبية المستردة تأتي من التوزيع الموثق وحده؛ لا تُختلق ولا تُحرَّف
          if (lenient(newById.get(id)?.recoveredVatMinor) !== (newAllocations.vat.get(id) ?? 0)) throw new Error('حصة الضريبة المستردة لا تطابق توزيع استردادها — راجع الأدلة')
        }
      }
    }
  }
  const localReleases = rows(current.retentionReleases, 'سجل تحصيل المحتجز المحلي')
  if (localReleases.length) {
    const next = rows(incoming.retentionReleases, 'سجل تحصيل المحتجز الوارد')
    const indexed = new Map(next.map(row => [row.id, row]))
    for (const row of localReleases) if (!indexed.has(row.id) || !same(row, indexed.get(row.id))) throw new Error(`النسخة تسقط أو تغيّر تحصيل المحتجز #${String(row.id)} — راجع الأدلة`)
    // إذا كان المشروع المحلي مقفلاً وله تحصيل محفوظ، فلا تُسقط اللقطة
    // حالته أو توقيته أو فرعه. لا نستنتج إقفالاً من تحصيل تاريخي وحده.
    if (Array.isArray(current.projects)) {
      for (const release of localReleases) {
        const projects = current.projects.filter((item): item is Row => !!item && typeof item === 'object' && !Array.isArray(item) && item.id === release.projectId)
        if (!projects.some(project => project.status === 'completed')) continue
        const candidates = Array.isArray(incoming.projects) ? incoming.projects.filter((item): item is Row => !!item && typeof item === 'object' && !Array.isArray(item) && item.id === release.projectId) : []
        const before = projects[0], after = candidates[0]
        if (projects.length !== 1 || candidates.length !== 1 || after.status !== 'completed' || !same(before.completedAt, after.completedAt) || !same(before.branchId, after.branchId)) throw new Error(`النسخة تسقط أو تغيّر إقفال المشروع المرتبط بتحصيل المحتجز #${String(release.id)} — راجع الأدلة`)
      }
    }
    // تحصيل كامل موزع يعتمد على المستخلصات التي أنشأت المحتجز وإشعاراتها.
    // حفظ التحصيل وحده لا يكفي إن أسقطت نسخة المستخلص أو بدلت أساسه.
    for (const release of localReleases) {
      if (release.allocationEvidence == null) continue // لا نخترع أدلة للسجل القديم
      const evidence = release.allocationEvidence
      const fail = (): never => { throw new Error(`النسخة تسقط أو تغيّر أساس توزيع تحصيل المحتجز #${String(release.id)} — راجع الأدلة`) }
      if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)) return fail()
      const record = evidence as Row
      if (record.version !== 1 || !Array.isArray(record.allocations) || !record.allocations.length || !Number.isSafeInteger(release.journalEntryId) || !Number.isSafeInteger(release.amountMinor)) return fail()
      let sum = 0
      const ids = new Set<unknown>()
      for (const item of record.allocations) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return fail()
        const allocation = item as Row
        if (!Number.isSafeInteger(allocation.extractId) || (allocation.extractId as number) <= 0 || ids.has(allocation.extractId) || !Number.isSafeInteger(allocation.journalEntryId) || (allocation.journalEntryId as number) <= 0 || (allocation.journalEntryId as number) >= (release.journalEntryId as number) || !Number.isSafeInteger(allocation.amountMinor) || (allocation.amountMinor as number) <= 0) return fail()
        ids.add(allocation.extractId)
        const old = beforeExtracts.get(allocation.extractId), candidate = afterExtracts.get(allocation.extractId)
        if (!old || old.projectId !== release.projectId || old.journalEntryId !== allocation.journalEntryId || !candidate || !same(old, candidate)) return fail()
        sum += allocation.amountMinor as number
        if (!Number.isSafeInteger(sum)) return fail()
      }
      if (sum !== release.amountMinor) return fail()
      // المستخلص ذو محتجز ردته الإشعارات بالكامل قد لا يظهر في قائمة
      // الحصص، ولكنه جزء من أساس التسلسل ولا يجوز إسقاطه أيضاً.
      for (const old of previousExtracts) {
        const totals = old.totals
        if (old.projectId !== release.projectId || !Number.isSafeInteger(old.journalEntryId) || (old.journalEntryId as number) >= (release.journalEntryId as number) || !totals || typeof totals !== 'object' || Array.isArray(totals) || !Number.isSafeInteger((totals as Row).retentionMinor) || ((totals as Row).retentionMinor as number) <= 0) continue
        if (!afterExtracts.has(old.id) || !same(old, afterExtracts.get(old.id))) return fail()
      }
      for (const next of nextExtracts) {
        const totals = next.totals
        if (next.projectId !== release.projectId || !Number.isSafeInteger(next.journalEntryId) || (next.journalEntryId as number) >= (release.journalEntryId as number) || !totals || typeof totals !== 'object' || Array.isArray(totals) || !Number.isSafeInteger((totals as Row).retentionMinor) || ((totals as Row).retentionMinor as number) <= 0) continue
        if (!beforeExtracts.has(next.id)) return fail()
      }
    }
    // تحصيل الماكينة الجديد يحمل لقطة للحركة؛ لا تسمح الاستعادة أو الدمج
    // بإسقاط الحركة الأصلية أو تغييرها حتى لو بقي سجل التحصيل نفسه.
    for (const row of localReleases) {
      const evidence = row.paymentEvidence
      const charge = evidence && typeof evidence === 'object' && !Array.isArray(evidence) ? (evidence as Row).terminalCharge : undefined
      if (charge == null) {
        // السجل القديم بلا لقطة ماكينة ليس إثباتاً للتسوية، لكن الروابط
        // المعروفة فيه لا تُمحى أو تُستحدث عند الاستبدال بصمت.
        const linked = (value: unknown): Row[] => Array.isArray(value) ? value.filter((item): item is Row => !!item && typeof item === 'object' && !Array.isArray(item) && item.kind === 'charge' && item.documentType === 'project_extract' && item.documentId === `retention:${String(row.id)}`) : []
        const before = linked(current.paymentTerminalTransactions), after = linked(incoming.paymentTerminalTransactions)
        if (!same(before, after)) throw new Error(`النسخة تغيّر حركة ماكينة تحصيل المحتجز التاريخية #${String(row.id)} — راجع الأدلة`)
        const ids = new Set<string>()
        for (const original of before) {
          if (typeof original.id !== 'string' || !original.id || ids.has(original.id)) throw new Error('معرّف حركة ماكينة تحصيل المحتجز التاريخية غير صالح — راجع الأدلة')
          ids.add(original.id)
          const reversals = (value: unknown): unknown[] => Array.isArray(value) ? value.filter(item => item && typeof item === 'object' && !Array.isArray(item) && (item as Row).originalTransactionId === original.id && ((item as Row).kind === 'refund' || (item as Row).kind === 'void')) : []
          if (!same(reversals(current.paymentTerminalTransactions), reversals(incoming.paymentTerminalTransactions))) throw new Error(`النسخة تغيّر رد ماكينة تحصيل المحتجز #${String(row.id)} دون تسوية مثبتة — راجع الأدلة`)
        }
        continue
      }
      if (typeof charge !== 'object' || Array.isArray(charge) || typeof (charge as Row).id !== 'string' || !(charge as Row).id) throw new Error('دليل ماكينة تحصيل المحتجز غير صالح — راجع الأدلة')
      const id = (charge as Row).id
      const matching = (value: unknown): unknown[] => Array.isArray(value) ? value.filter(item => item && typeof item === 'object' && !Array.isArray(item) && (item as Row).id === id) : []
      const before = matching(current.paymentTerminalTransactions), after = matching(incoming.paymentTerminalTransactions)
      if (before.length !== 1 || after.length !== 1 || !same(before[0], charge) || !same(after[0], charge)) throw new Error(`النسخة تسقط أو تغيّر حركة ماكينة تحصيل المحتجز #${String(row.id)} — راجع الأدلة`)
      const reversals = (value: unknown): unknown[] => Array.isArray(value) ? value.filter(item => item && typeof item === 'object' && !Array.isArray(item) && (item as Row).originalTransactionId === id && ((item as Row).kind === 'refund' || (item as Row).kind === 'void')) : []
      // لا يؤكد رد الماكينة تسوية المحتجز أو قيده؛ أي تغيير في سجل الردود
      // يتطلب مراجعة بدلاً من دمجه أو محوه وكأنه عكس محاسبي مكتمل.
      if (!same(reversals(current.paymentTerminalTransactions), reversals(incoming.paymentTerminalTransactions))) throw new Error(`النسخة تغيّر رد ماكينة تحصيل المحتجز #${String(row.id)} دون تسوية مثبتة — راجع الأدلة`)
    }
  }

  const protectedRows = previousExtracts.filter(row => row.quantityCreditVersion != null || row.refunds != null && (!Array.isArray(row.refunds) || row.refunds.length > 0) || (row.refundedMinor ?? 0) !== 0 || (row.refundedTaxMinor ?? 0) !== 0)
  if (!protectedRows.length) return
  for (const old of protectedRows) {
    const candidate = afterExtracts.get(old.id)
    if (!candidate) throw new Error(`النسخة تسقط مستخلصاً ذا إشعار #${String(old.id)} — راجع الأدلة`)
    const oldRefunds = old.refunds === undefined ? [] : old.refunds
    const newRefunds = candidate.refunds === undefined ? [] : candidate.refunds
    if (!Array.isArray(oldRefunds) || !Array.isArray(newRefunds) || newRefunds.length < oldRefunds.length || !oldRefunds.every((row, i) => same(row, newRefunds[i]))) throw new Error('النسخة تسقط أو تغيّر دليل إشعار مستخلص — راجع التاريخ')
    // لا يُعدّل أصل المستخلص بعد إشعار؛ المجاميع وحدها تزيد بإضافة إشعار.
    const base = (row: Row) => Object.fromEntries(Object.entries(row).filter(([key]) => !['refunds', 'refundedMinor', 'refundedTaxMinor', 'quantityCreditVersion'].includes(key)))
    if (!same(base(old), base(candidate))) throw new Error('النسخة تغيّر أصل مستخلص ذي إشعار — راجع التاريخ')
    if (old.quantityCreditVersion != null && old.quantityCreditVersion !== candidate.quantityCreditVersion) throw new Error('النسخة تغيّر نسخة دليل إشعار المستخلص')
    if (old.quantityCreditVersion == null && (oldRefunds.length || value(old, 'refundedMinor') || value(old, 'refundedTaxMinor')) && candidate.quantityCreditVersion != null) throw new Error('لا يُحوّل إشعار قديم بلا دليل كمي إلى دليل جديد تلقائياً')
    let amount = value(old, 'refundedMinor'), tax = value(old, 'refundedTaxMinor')
    for (const event of newRefunds.slice(oldRefunds.length)) {
      if (!event || typeof event !== 'object' || Array.isArray(event)) throw new Error('دليل إشعار مستخلص جديد غير صالح')
      const refund = event as Row, increment = value(refund, 'amountMinor'), taxIncrement = value(refund, 'taxShareMinor')
      if (increment <= 0 || !Number.isSafeInteger(amount + increment) || !Number.isSafeInteger(tax + taxIncrement)) throw new Error('مبلغ إشعار مستخلص جديد غير صالح')
      // إشعار جديد يحمل دليل مرجع ضريبي/تسوية يجب أن يتسق مع قيده؛ ولا يُقبل دليل ناقض (مرجع ضريبي بلا ضريبة معكوسة).
      if (refund.evidence != null && !isValidProjectExtractCreditEvidence(refund.evidence, taxIncrement, typeof refund.mode === 'string' ? refund.mode : '')) throw new Error('دليل إشعار مستخلص جديد لا يتسق مع قيمته الضريبية أو طريقته — راجع الأدلة')
      amount += increment; tax += taxIncrement
    }
    if (value(candidate, 'refundedMinor') !== amount || value(candidate, 'refundedTaxMinor') !== tax) throw new Error('مجاميع إشعارات المستخلص لا تطابق الأدلة المضافة')
  }
}
