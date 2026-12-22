/**
 * جرد البيانات التاريخية — البند 10 من خطة التدقيق المحاسبي الشامل.
 * ─────────────────────────────────────────────────────────────────────────────
 * قراءة **فقط** لا تكتب ولا تصحح: تمسح مستندات الترحيل الرئيسية وتُخرج قائمة بما
 * يفتقر إلى دليل (قيد مطابق، فرع في منشأة متعددة الفروع، دليل كميات للمستخلص،
 * توزيع استرداد مقدمة، واقعة ضريبية لدفعة سعودية، تكلفة مثبتة لسطر شراء).
 *
 * المبدأ: **لا يُختلق دليل ولا يُعاد كتابة التاريخ** — السجل القديم يُعلَّم للمراجعة
 * وفق خطورته: «blocked» يُحجب معه الاعتماد على أرقامه في التقارير، و«review» يحتاج
 * قراراً محاسبياً موثقاً. الفحص يقرأ أسماء الحقول الفعلية ويقاوم السجلات الناقصة
 * (النوع الهيكلي `Record<string, unknown>` مقصود: هذه وحدة جرد لما هو موجود).
 *
 * النواة خالصة: لا تعرف Zustand ولا التخزين.
 */

export type LegacyIssueKind =
  | 'missing_journal'
  | 'invalid_date'
  | 'missing_branch'
  | 'extract_without_quantity_evidence'
  | 'extract_advance_recovery_without_allocation'
  | 'advance_without_tax_event'
  | 'purchase_line_without_cost'

export type LegacyIssueSeverity = 'blocked' | 'review'

export interface LegacyDataIssue {
  kind: LegacyIssueKind
  severity: LegacyIssueSeverity
  collection: string
  id: number
  ref: string
  date: string
  detail: string
}

export interface LegacyAuditSummary {
  checkedDocuments: number
  total: number
  blocked: number
  review: number
  byKind: Record<LegacyIssueKind, number>
}

export interface LegacyAuditResult {
  issues: LegacyDataIssue[]
  summary: LegacyAuditSummary
}

export interface LegacyAuditOptions {
  /** رمز الدولة (ISO) — يفعّل فحص الواقعة الضريبية للدفعات السعودية. */
  countryCode?: string | null
}

export const LEGACY_ISSUE_LABELS: Record<LegacyIssueKind, { label: string; severity: LegacyIssueSeverity; detail: string }> = {
  missing_journal: { label: 'مستند بلا قيد مطابق', severity: 'blocked', detail: 'المستند يحمل مرجع قيد غير موجود في دفتر اليومية (أو بلا مرجع) — أرقامه غير معتمدة حتى المراجعة.' },
  invalid_date: { label: 'تاريخ مستند غير صالح', severity: 'blocked', detail: 'تاريخ المستند ليس بصيغة YYYY-MM-DD صالحة — تقارير الفترة قد تستبعده أو تضعه في فترة خاطئة.' },
  missing_branch: { label: 'مستند بلا إسناد فرع', severity: 'review', detail: 'منشأة متعددة الفروع والمستند (وقيده) بلا فرع — لا يُختلق إسناد؛ يُراجع ويُسوَّى يدوياً.' },
  extract_without_quantity_evidence: { label: 'إشعار دائن على مستخلص بلا دليل كميات', severity: 'review', detail: 'مستخلص رُدّت منه أعمال (إشعار دائن) دون نسخة كمية تثبت البنود والكميات المتأثرة — لا تُستنتج كميات الإشعار من مبلغه، ويُراجع قبل أي إشعار آخر أو تسوية ختامية.' },
  extract_advance_recovery_without_allocation: { label: 'استرداد مقدمة بلا توزيع مثبت', severity: 'review', detail: 'المستخلص استرد مقدمة دون دليل توزيع على أرقام الدفعات — يُراجع مع سجل الدفعات.' },
  advance_without_tax_event: { label: 'دفعة مقدمة بلا واقعة ضريبية (السعودية)', severity: 'review', detail: 'دفعة سابقة للإصلاح بلا واقعة ضريبية موثقة — تُعرض للمراجعة ولا تُعدَّل تلقائياً.' },
  purchase_line_without_cost: { label: 'سطر شراء بلا تكلفة مثبتة', severity: 'review', detail: 'سطر فاتورة شراء سعره ومصاريفه وتكلفته النهائية صفر — قيمة المخزون غير مثبتة له؛ لا يُعتبر التقدير إثباتاً.' },
}

export const LEGACY_AUDITED_COLLECTIONS = [
  'purchases', 'purchaseReturns', 'sales', 'saleReturns', 'stocktakes', 'wastages', 'consumptions',
  'transfers', 'vouchers', 'projectExtracts', 'projectCosts', 'clientAdvances',
] as const

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

type Row = Record<string, unknown>

const isRow = (value: unknown): value is Row => !!value && typeof value === 'object' && !Array.isArray(value)
const rowsOf = (snapshot: Row, key: string): Row[] => {
  const value = snapshot[key]
  return Array.isArray(value) ? value.filter(isRow) : []
}
const refOf = (row: Row): string => {
  for (const key of ['invoiceNumber', 'returnNumber', 'extractNumber', 'voucherNumber', 'expenseNumber', 'number', 'stocktakeNumber', 'wastageNumber', 'transferNumber', 'consumptionNumber', 'advanceNumber']) {
    const value = row[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return `#${String(row.id ?? '?')}`
}
const dateOf = (row: Row): string => (typeof row.date === 'string' ? row.date : '')

export function auditLegacyData(snapshot: object, options: LegacyAuditOptions = {}): LegacyAuditResult {
  const snap = snapshot as Row
  const journalIds = new Set<number>()
  const journalBranch = new Map<number, unknown>()
  for (const entry of rowsOf(snap, 'journal')) {
    if (typeof entry.id === 'number' && Number.isSafeInteger(entry.id)) {
      journalIds.add(entry.id)
      journalBranch.set(entry.id, entry.branchId ?? null)
    }
  }
  const multiBranch = rowsOf(snap, 'branches').length > 1
  const saudi = (options.countryCode ?? '').toUpperCase() === 'SA'
  const issues: LegacyDataIssue[] = []
  const byKind: Record<LegacyIssueKind, number> = {
    missing_journal: 0, invalid_date: 0, missing_branch: 0, extract_without_quantity_evidence: 0,
    extract_advance_recovery_without_allocation: 0, advance_without_tax_event: 0, purchase_line_without_cost: 0,
  }
  const push = (kind: LegacyIssueKind, collection: string, row: Row, detail = LEGACY_ISSUE_LABELS[kind].detail) => {
    if (typeof row.id !== 'number' || !Number.isSafeInteger(row.id)) return
    issues.push({ kind, severity: LEGACY_ISSUE_LABELS[kind].severity, collection, id: row.id, ref: refOf(row), date: dateOf(row), detail })
    byKind[kind] += 1
  }

  let checkedDocuments = 0
  for (const collection of LEGACY_AUDITED_COLLECTIONS) {
    for (const row of rowsOf(snap, collection)) {
      checkedDocuments += 1
      const entryId = row.journalEntryId
      const date = dateOf(row)
      if (!date || !DATE_RE.test(date) || Number.isNaN(Date.parse(date))) push('invalid_date', collection, row)
      if (typeof entryId !== 'number' || !Number.isSafeInteger(entryId) || entryId <= 0 || !journalIds.has(entryId)) {
        push('missing_journal', collection, row)
      } else if (multiBranch && (row.branchId ?? null) == null && (journalBranch.get(entryId) ?? null) == null) {
        push('missing_branch', collection, row)
      }
      if (collection === 'projectExtracts') {
        // مستخلص المبلغ الإجمالي الحالي مشروع بلا دليل كمي؛ المحظور هو **إشعار دائن** بلا دليل كمي (قرار المالك).
        const hasCreditNote = (typeof row.refundedMinor === 'number' && row.refundedMinor > 0) || (Array.isArray(row.refunds) && row.refunds.length > 0)
        if (hasCreditNote && row.quantityCreditVersion == null) push('extract_without_quantity_evidence', collection, row)
        if (typeof row.advanceRecoveryMinor === 'number' && row.advanceRecoveryMinor > 0 && !Array.isArray(row.advanceAllocations)) push('extract_advance_recovery_without_allocation', collection, row)
      }
      if (collection === 'clientAdvances' && saudi && row.tax == null) push('advance_without_tax_event', collection, row)
      if (collection === 'purchases' && Array.isArray(row.lines)) {
        const zeroLines = (row.lines as unknown[]).filter(isRow).filter((line) => (line.unitPriceMinor ?? 0) === 0 && (line.expenseShareMinor ?? 0) === 0 && (line.landedUnitCostMinor ?? 0) === 0)
        if (zeroLines.length) push('purchase_line_without_cost', collection, row, `${zeroLines.length} سطر بسعر ومصاريف وتكلفة نهائية صفر — قيمة المخزون غير مثبتة له؛ لا يُعتبر التقدير إثباتاً.`)
      }
    }
  }

  issues.sort((a, b) => (a.severity === b.severity ? a.collection.localeCompare(b.collection) || a.id - b.id : a.severity === 'blocked' ? -1 : 1))
  return {
    issues,
    summary: {
      checkedDocuments,
      total: issues.length,
      blocked: byKind.missing_journal + byKind.invalid_date,
      review: issues.length - byKind.missing_journal - byKind.invalid_date,
      byKind,
    },
  }
}

/** سطر CSV موحّد — الخلايا النصية تُحاد بأقواس كما في بقية صادرات النظام (لا صيغ). */
export function legacyAuditCsvRow(issue: LegacyDataIssue): Record<string, string | number> {
  const neutralize = (text: string) => (/^[=+\-@\t\r]/.test(text) ? `'${text}` : text)
  return {
    'الخطورة': issue.severity === 'blocked' ? 'حجب' : 'مراجعة',
    'نوع الملاحظة': LEGACY_ISSUE_LABELS[issue.kind].label,
    'المجموعة': issue.collection,
    'رقم المستند': neutralize(issue.ref),
    'المعرف': issue.id,
    'التاريخ': issue.date,
    'البيان': neutralize(issue.detail),
  }
}
