/**
 * دفعات المشاريع المقدمة والضريبة (البند 3 — فجوة مؤكدة في مراجعة المشاريع والسعودية):
 * - واقعة ضريبية موثقة لكل دفعة: هل استحقت ضريبة مخرجات عند القبض (صدرت فاتورة/إشعار دفعة)
 *   أم لا (أساس مكتوب)؟ تاريخ الاستحقاق الضريبي = الأسبق من إصدار المستند والقبض.
 * - قيد القبض: خزينة مديناً بالإجمالي · 2109 دائناً بالصافي · 2102 دائناً بالضريبة المستحقة.
 * - التخصيص على المستخلص: المبلغ المسترد «شامل حصته الضريبية» يُخصم من مستحق المستخلص،
 *   دائن 2109 يُطفأ بالصافي فقط وحصة الضريبة تُقيَّد 2102 مديناً — فلا تُحتسب الضريبة مرتين.
 * - الرد: بالصافي على 2109 وبحصة الضريبة على 2102 (بإشعار دائن) مقابل الخزينة بالإجمالي.
 * - حصص الضريبة الجزئية تُحسب بفرق التقريب التراكمي (تتكامل للمبلغ الكامل عند الإقفال) مع سقف
 *   يمنع تجاوز ضريبة الدفعة بين الاسترداد والرد مهما تتابعت الأحداث.
 * هذا تصميم محاسبي قابل للمراجعة وليس إقراراً ضريبياً؛ يبقى تحديد الأهلية ونسبة التوريد وتاريخ
 * الاستحقاق القانوني مسؤولية المنشأة ومحاسبها.
 */
import type { JournalLine } from './ledger.ts'
import { assertBalanced } from './ledger.ts'
import { buildExtractEntry, type ExtractTotals } from './contracting.ts'
import { isValidExpiryDate } from './batches.ts'

export type AdvanceTaxDocumentKind = 'advance_tax_invoice' | 'advance_notice' | 'none'

export const ADVANCE_TAX_DOCUMENT_KIND_LABELS: Record<AdvanceTaxDocumentKind, string> = {
  advance_tax_invoice: 'فاتورة ضريبية للدفعة المقدمة',
  advance_notice: 'إشعار ضريبي للدفعة المقدمة',
  none: 'بلا مستند ضريبي — التزام فقط (بأساس مكتوب)',
}

/** واقعة الضريبة كما يقررها المستخدم مع مستندها — قبل احتساب الصافي والضريبة. */
export interface ProjectAdvanceTaxFact {
  /** نسبة ضريبة المخرجات المستحقة عند القبض (0 = لا ضريبة عند القبض) */
  percent: number
  /** هل المبلغ المُدخل شامل الضريبة؟ (وإلا فالضريبة تُضاف عليه والمقبوض = الصافي + الضريبة) */
  inclusive: boolean
  /** نوع المستند الضريبي الصادر للدفعة؛ إلزامي عند نسبة > 0 */
  documentKind: AdvanceTaxDocumentKind
  documentReference: string
  /** تاريخ إصدار المستند الضريبي (YYYY-MM-DD) */
  issuedDate: string
  /** أساس مكتوب لعدم استحقاق ضريبة عند القبض — إلزامي عند النسبة صفر */
  basis: string
}

/** ما يُحفظ في سجل الدفعة ويُراجع معه عند الاسترداد والرد والاستعادة. */
export interface ProjectAdvanceTaxEvidence {
  version: 1
  percent: number
  inclusive: boolean
  /** تاريخ الاستحقاق الضريبي: الأسبق من إصدار المستند والقبض؛ فارغ عند نسبة صفر */
  taxPointDate: string
  documentKind: AdvanceTaxDocumentKind
  documentReference: string
  issuedDate: string
  basis: string
  /** صافي الدفعة (التزام 2109) والضريبة المستحقة (2102)؛ المقبوض = الصافي + الضريبة */
  netMinor: number
  vatMinor: number
}

export interface ProjectAdvanceTaxPlan { receivedMinor: number; evidence: ProjectAdvanceTaxEvidence }

/** يحوّل الواقعة إلى أرقام: المقبوض الكلي، الصافي، الضريبة، وتاريخ الاستحقاق الضريبي. */
export function planProjectAdvanceTax(args: { enteredMinor: number; fact: ProjectAdvanceTaxFact; receiptDate: string }): ProjectAdvanceTaxPlan {
  const { fact, receiptDate } = args
  if (!Number.isSafeInteger(args.enteredMinor) || args.enteredMinor <= 0) throw new Error('قيمة الدفعة المقدمة غير صالحة')
  if (!isValidExpiryDate(receiptDate)) throw new Error('تاريخ قبض الدفعة غير صالح')
  if (!Number.isFinite(fact.percent) || fact.percent < 0 || fact.percent > 100) throw new Error('نسبة ضريبة الدفعة المقدمة يجب أن تكون بين 0 و100')
  const documentReference = (fact.documentReference ?? '').trim()
  const issuedDate = (fact.issuedDate ?? '').trim()
  const basis = (fact.basis ?? '').trim()
  if (fact.documentKind !== 'advance_tax_invoice' && fact.documentKind !== 'advance_notice' && fact.documentKind !== 'none') throw new Error('نوع مستند ضريبة الدفعة غير معروف')
  if (fact.percent > 0) {
    if (fact.documentKind === 'none') throw new Error('ضريبة الدفعة المقدمة تستحق بفاتورة أو إشعار ضريبي — حدد المستند ومرجعه')
    if (!documentReference) throw new Error('مرجع المستند الضريبي للدفعة المقدمة إلزامي حين تستحق الضريبة عند القبض')
    if (!isValidExpiryDate(issuedDate)) throw new Error('تاريخ إصدار المستند الضريبي للدفعة إلزامي — YYYY-MM-DD')
    if (issuedDate > receiptDate) throw new Error('تاريخ إصدار مستند الضريبة لاحق لتاريخ القبض — راجع التاريخين؛ تاريخ الاستحقاق هو الأسبق ولا يُؤخر بصدور المستند')
  } else {
    if (fact.documentKind !== 'none') throw new Error('نسبة الضريبة صفر مع مستند ضريبي محدد — راجع الواقعة')
    if (!basis) throw new Error('أساس عدم استحقاق الضريبة عند القبض إلزامي (مثال: ضمان/كفالة أو توريد معفى موثق)')
  }
  let receivedMinor = args.enteredMinor, netMinor = args.enteredMinor
  let vatMinor = 0
  if (fact.percent > 0) {
    if (fact.inclusive) { netMinor = Math.round(args.enteredMinor / (1 + fact.percent / 100)); vatMinor = args.enteredMinor - netMinor }
    else { vatMinor = Math.round(args.enteredMinor * fact.percent / 100); receivedMinor = args.enteredMinor + vatMinor }
  }
  if (netMinor <= 0 || vatMinor < 0 || netMinor + vatMinor !== receivedMinor) throw new Error('تقسيم الدفعة بين الصافي والضريبة غير سليم')
  // خريطة الدفعة المحفوظة تشترط نسبة > 0 ⇔ ضريبة > 0؛ مبلغ أصغر من أصغر وحدة ضريبية لا يُسجَّل بوهم استحقاق بلا قيمة
  if (fact.percent > 0 && vatMinor === 0) throw new Error('الضريبة المحتسبة للدفعة صفر رغم النسبة — راجع المبلغ والنسبة قبل التسجيل')
  return {
    receivedMinor,
    evidence: { version: 1, percent: fact.percent, inclusive: Boolean(fact.inclusive), taxPointDate: fact.percent > 0 ? (issuedDate < receiptDate ? issuedDate : receiptDate) : '', documentKind: fact.documentKind, documentReference, issuedDate, basis, netMinor, vatMinor },
  }
}

/** قيد قبض دفعة مقدمة بخريطة ضريبية موثقة؛ بلا واقعة (سجل قديم) يبقى التزاماً فقط. */
export function buildClientAdvanceTaxEntry(args: { receivedMinor: number; evidence: ProjectAdvanceTaxEvidence | null; treasury: string; projectLabel: string }): JournalLine[] {
  if (!Number.isSafeInteger(args.receivedMinor) || args.receivedMinor <= 0) throw new Error('قيمة الدفعة المقدمة يجب أن تكون موجبة')
  const netMinor = args.evidence?.netMinor ?? args.receivedMinor
  const vatMinor = args.evidence?.vatMinor ?? 0
  if (netMinor + vatMinor !== args.receivedMinor) throw new Error('خريطة ضريبة الدفعة لا تطابق المقبوض')
  const lines: JournalLine[] = [
    { accountCode: args.treasury, debit: args.receivedMinor, credit: 0, note: `دفعة مقدمة — ${args.projectLabel}` },
    { accountCode: '2109', debit: 0, credit: netMinor, note: 'التزام حتى تنفيذ الأعمال' },
  ]
  if (vatMinor > 0) lines.push({ accountCode: '2102', debit: 0, credit: vatMinor, note: 'ض.ق.م مخرجات مستحقة عند قبض الدفعة المقدمة' })
  assertBalanced(lines)
  return lines
}

/**
 * قيد مستخلص يسترد دفعة مقدمة: الاسترداد «شامل حصته الضريبية» يُخصم من مستحق المستخلص،
 * ويُطفأ 2109 بالصافي بينما تُقيَّد حصة الضريبة 2102 مديناً (سبق احتسابها عند القبض).
 * حصة صفر = القيد القديم نفسه بالضبط.
 */
export function buildExtractEntryWithAdvanceTax(totals: ExtractTotals, payment: 'cash' | 'credit', extractNumber: string, treasury: string, advanceRecoveryMinor: number, recoveredVatMinor = 0): JournalLine[] {
  if (!Number.isInteger(advanceRecoveryMinor) || advanceRecoveryMinor < 0) throw new Error('استرداد الدفعة لا يكون سالباً')
  if (advanceRecoveryMinor === 0) return buildExtractEntry(totals, payment, extractNumber, treasury)
  if (advanceRecoveryMinor > totals.dueMinor) throw new Error('استرداد الدفعة أكبر من مستحق المستخلص')
  if (!Number.isSafeInteger(recoveredVatMinor) || recoveredVatMinor < 0) throw new Error('حصة ضريبة الدفعة المستردة غير صالحة')
  if (recoveredVatMinor > advanceRecoveryMinor) throw new Error('حصة ضريبة الدفعة المستردة أكبر من المبلغ المسترد — راجع خريطة الدفعة')
  if (recoveredVatMinor > totals.vatMinor) throw new Error('ضريبة الدفعة المستردة تتجاوز ضريبة المستخلص — لا يُختلق ضريبة سالبة؛ راجع نسب التوريد والمستندات')
  const netDue = totals.dueMinor - advanceRecoveryMinor
  const lines: JournalLine[] = []
  if (netDue > 0) lines.push({ accountCode: payment === 'cash' ? treasury : '1104', debit: netDue, credit: 0, note: `مستخلص ${extractNumber} بعد استرداد الدفعة` })
  if (totals.retentionMinor > 0) lines.push({ accountCode: '1105', debit: totals.retentionMinor, credit: 0, note: 'محتجز ضمان' })
  const netRecovery = advanceRecoveryMinor - recoveredVatMinor
  if (netRecovery > 0) lines.push({ accountCode: '2109', debit: netRecovery, credit: 0, note: 'استرداد من الدفعة المقدمة' })
  if (recoveredVatMinor > 0) lines.push({ accountCode: '2102', debit: recoveredVatMinor, credit: 0, note: 'ضريبة مخرجات سبقت على الدفعة المقدمة المستردة' })
  lines.push({ accountCode: '4107', debit: 0, credit: totals.grossMinor, note: 'إيراد أعمال المستخلص' })
  if (totals.vatMinor > 0) lines.push({ accountCode: '2102', debit: 0, credit: totals.vatMinor, note: 'ض.ق.م' })
  assertBalanced(lines)
  return lines
}

/** قيد رد دفعة مقدمة: 2109 مديناً بالصافي + 2102 مديناً بحصة الضريبة مقابل الخزينة بالإجمالي. */
export function buildAdvanceRefundEntry(args: { grossMinor: number; netMinor: number; vatMinor: number; treasury: string; projectLabel: string }): JournalLine[] {
  if (!Number.isSafeInteger(args.grossMinor) || args.grossMinor <= 0) throw new Error('قيمة رد الدفعة يجب أن تكون موجبة')
  if (!Number.isSafeInteger(args.netMinor) || args.netMinor < 0 || !Number.isSafeInteger(args.vatMinor) || args.vatMinor < 0 || args.netMinor + args.vatMinor !== args.grossMinor) throw new Error('تقسيم رد الدفعة بين الصافي والضريبة غير سليم')
  const lines: JournalLine[] = [
    { accountCode: '2109', debit: args.netMinor, credit: 0, note: `رد دفعة مقدمة — ${args.projectLabel}` },
  ]
  if (args.vatMinor > 0) lines.push({ accountCode: '2102', debit: args.vatMinor, credit: 0, note: 'عكس ضريبة مخرجات الدفعة المقدمة المردودة' })
  lines.push({ accountCode: args.treasury, debit: 0, credit: args.grossMinor, note: 'المردود إلى العميل' })
  assertBalanced(lines)
  return lines
}

/** الأرقام التراكمية المعروفة لدفعة قبل الحدث الجديد. */
export interface AdvanceTaxCumulative { recoveredMinor: number; recoveredVatMinor: number; refundedMinor: number; refundedVatMinor: number }

/**
 * حصة الضريبة لحدث جزئي (استرداد أو رد) من دفعة خاضعة: فرق التقريب التراكمي على إجمالي الدفعة
 * (يتكامل تماماً عند استهلاك الدفعة كلها) مع سقف يمنع تجاوز ضريبة الدفعة بين الجانبين.
 * سجل بلا واقعة ضريبية (قديم أو نسبة صفر) ⇒ صفر دائماً.
 */
export function advanceTaxPortion(tax: ProjectAdvanceTaxEvidence | null | undefined, cumulative: AdvanceTaxCumulative, side: 'recover' | 'refund', amountMinor: number): number {
  if (!tax || !Number.isSafeInteger(tax.vatMinor) || tax.vatMinor <= 0 || !Number.isSafeInteger(tax.netMinor) || tax.netMinor <= 0) return 0
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) return 0
  const total = tax.netMinor + tax.vatMinor
  const before = side === 'recover' ? cumulative.recoveredMinor : cumulative.refundedMinor
  const consumed = cumulative.recoveredMinor + cumulative.refundedMinor
  const assigned = (cumulative.recoveredVatMinor ?? 0) + (cumulative.refundedVatMinor ?? 0)
  if (!Number.isSafeInteger(before) || before < 0 || consumed + amountMinor > total) return 0
  const remainingVat = tax.vatMinor - assigned
  if (remainingVat <= 0) return 0
  if (consumed + amountMinor === total) return remainingVat
  const portion = Math.round(((before + amountMinor) * tax.vatMinor) / total) - Math.round((before * tax.vatMinor) / total)
  return Math.max(0, Math.min(portion, remainingVat, amountMinor))
}

/** يتحقق من خريطة الدفعة المحفوظة: أعداد صحيحة، صافٍ موجب، ضريبة بين صفر والمقبوض، وحقول المستند متسقة. */
export function isValidAdvanceTaxEvidence(tax: unknown): tax is ProjectAdvanceTaxEvidence {
  if (!tax || typeof tax !== 'object') return false
  const row = tax as Partial<ProjectAdvanceTaxEvidence>
  const percent = row.percent, netMinor = row.netMinor, vatMinor = row.vatMinor
  if (row.version !== 1) return false
  if (!Number.isSafeInteger(percent) || (percent as number) < 0 || (percent as number) > 100) return false
  if (!Number.isSafeInteger(netMinor) || (netMinor as number) <= 0) return false
  if (!Number.isSafeInteger(vatMinor) || (vatMinor as number) < 0) return false
  if (vatMinor === 0 && percent !== 0) return false
  if (vatMinor! > 0 && percent === 0) return false
  if (row.documentKind !== 'advance_tax_invoice' && row.documentKind !== 'advance_notice' && row.documentKind !== 'none') return false
  if (vatMinor! > 0) {
    if (row.documentKind === 'none' || typeof row.documentReference !== 'string' || !row.documentReference.trim()) return false
    if (typeof row.issuedDate !== 'string' || !isValidExpiryDate(row.issuedDate) || typeof row.taxPointDate !== 'string' || !isValidExpiryDate(row.taxPointDate)) return false
  } else {
    if (row.documentKind !== 'none' || typeof row.basis !== 'string' || !row.basis.trim()) return false
  }
  return true
}
