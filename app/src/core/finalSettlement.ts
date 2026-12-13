/**
 * التسوية الختامية للمشروع (1.0.81 — قرار المالك المُفوَّض د3، 2026-12-08):
 * «تسوية ختامية باستقطاعات اختيارية، والاعتماد ينهي المشروع، ومسودة للمراجعة لا تُقفل».
 *
 * الشكل المعتمد:
 * • **مستند محاسبي جماعي (محضر تسوية) لا قيد جديد:** يجمع ما جرى فعلاً في الدفتر —
 *   العقد الفعلي بأوامر التغيير، صافي الأعمال المستخلصة، المحتجز (المُحتجز/المُحصَّل/القائم)،
 *   الدفعات المقدمة (المقبوضة/المستردة/المتبقية)، ما دفعه العميل على المستخلصات،
 *   الإشعارات الدائنة، التوثيق الضريبي — ثم **بنود الاستقطاع/الغرامات** كتصنيف موثَّق
 *   لمبالغ **رحّلها الدفتر بالفعل** (إشعار دائن · أمر تغيير مخفِّض معتمد · قيد يدوي دائن 1104).
 *   لا يُرحَّل قيد عند الاعتماد: أثر كل استقطاع قُيِّد لحظة فرضه (IAS 37 — الالتزام
 *   يُعترف به عندما يصبح محتملًا لا عند التسوية)، والمستند يوثّقه ولا يكرّره.
 * • **مسودة → اعتماد:** المسودة لا تغيّر حالة المشروع ولا تقفل شيئًا؛ **الاعتماد وحده**
 *   يوسم المشروع «مكتمل» (إن كان جاريًا) ويثبّت لقطة الأرقام لحظة الاعتماد.
 * • **الحُرّاس:** لا تسوية بلا مستخلصات · لا اعتماد ومحتجز قائم لم يُحصَّل · لا اعتماد
 *   مع أوامر تغيير مسودة · لا تاريخ داخل سنة مقفلة · كل بند استقطاع مرتبط بمستند
 *   مرحَّل صحيح (غير معكوس، ضمن مبلغ المستند، غير مكرَّر).
 */
import type { Minor } from './money.ts'
import { netProjectExtractTotals } from './projectExtractRefundIntegrity.ts'

export type FinalSettlementStatus = 'draft' | 'approved'
export type FinalSettlementDeductionKind = 'credit_notice' | 'change_order' | 'journal_entry'

/** دليل بند الاستقطاع: مستند مرحَّل قائم في النظام — لا رقم حرّ ولا مستند خارجي بلا قيد. */
export type FinalSettlementEvidence =
  | { kind: 'credit_notice'; extractId: number; journalEntryId: number }
  | { kind: 'change_order'; changeOrderId: number }
  | { kind: 'journal_entry'; journalEntryId: number }

export interface FinalSettlementDeduction {
  id: number
  labelAr: string
  /** موجب دائمًا؛ يُعرض مطروحًا من مستحق المقاول. */
  amountMinor: Minor
  evidence: FinalSettlementEvidence
}

/** الأرقام المجمَّعة من الدفتر وقت إعداد/اعتماد التسوية — تُثبَّت في السجل. */
export interface FinalSettlementSnapshot {
  contractOriginalMinor: Minor
  contractEffectiveMinor: Minor
  changeOrdersPendingMinor: Minor
  extractsCount: number
  lastExtractDate: string | null
  hasFinalExtract: boolean
  /** 1.0.85 (د5): الختامي أُعيد فتحه بمستند معتمد ولم يُصدر ختامي جديد بعده — لا تُعتمد التسوية حتى يُصدر. */
  finalReopened?: boolean
  /** صافي قيمة الأعمال المستخلصة بعد الإشعارات الدائنة (بلا ضريبة). */
  executedNetMinor: Minor
  vatChargedMinor: Minor
  retentionHeldMinor: Minor
  retentionReleasedMinor: Minor
  retentionRemainingMinor: Minor
  advancesReceivedMinor: Minor
  advancesRecoveredMinor: Minor
  advancesRefundedMinor: Minor
  advancesRemainingMinor: Minor
  /** المستحق على العميل من المستخلصات الآجلة بعد استرداد المقدمة فيها. */
  clientInvoicedMinor: Minor
  /** ما دفعه العميل على مستخلصات المشروع (تسويات العميل + سندات القبض الموزَّعة). */
  clientPaidMinor: Minor
  /** إشعارات دائنة على حساب العميل (تخفض ذمته). */
  creditNoticesMinor: Minor
  clientOutstandingMinor: Minor
  /** فواتير التوثيق الضريبي للمستخلصات (شامل الضريبة) وما بقي غير موثَّق. */
  documentedGrossMinor: Minor
  undocumentedGrossMinor: Minor
  /** مجموع بنود الاستقطاع المدرَجة في التسوية (كلها مرحَّلة سلفًا). */
  deductionsMinor: Minor
  /** ما يزال على العميل للمشروع وفق الدفتر: ذمة المستخلصات + المحتجز القائم. */
  balanceDueFromClientMinor: Minor
}

export interface ProjectFinalSettlement {
  id: number
  /** FST-0001 */
  number: string
  projectId: number
  branchId: number | null
  status: FinalSettlementStatus
  /** تاريخ التسوية الذي أدخله المستخدم — لا يُكتب داخل سنة مقفلة. */
  date: string
  createdAt: string
  createdBy: string
  notes: string
  deductions: FinalSettlementDeduction[]
  snapshot: FinalSettlementSnapshot
  approvedAt?: string
  approvedBy?: string
  /** الأرقام لحظة الاعتماد (قد تختلف عن المسودة إن تغيّر الدفتر). */
  approvalSnapshot?: FinalSettlementSnapshot
  /** الحالة المالية للمشروع قبل الاعتماد — «completed» تعني أنه أُقفل سلفًا بتحصيل المحتجز. */
  projectStatusAtApproval?: 'active' | 'completed'
}

export type FinalSettlementBlockerCode =
  | 'no_extracts' | 'retention_remaining' | 'pending_change_orders' | 'closed_year' | 'deduction_invalid' | 'project_review' | 'bad_date' | 'final_reopened'

export interface FinalSettlementBlocker {
  code: FinalSettlementBlockerCode
  message: string
}

export interface FinalSettlementStatementInput {
  contractOriginalMinor: Minor
  changeOrders: readonly { status: string; amountMinor: Minor }[]
  extracts: readonly {
    id: number; date: string; isFinal?: boolean; payment: string; advanceRecoveryMinor?: number
    totals: { grossMinor: Minor; vatMinor: Minor; retentionMinor: Minor; dueMinor: Minor }
    refundedMinor?: number; refundedTaxMinor?: number; quantityCreditVersion?: number
    refunds?: readonly { mode: string; amountMinor: Minor; journalEntryId: number; retentionMinor?: number }[]
  }[]
  retentionHeldMinor: Minor
  retentionReleasedMinor: Minor
  retentionRemainingMinor: Minor
  advances: readonly { amountMinor: Minor; recoveredMinor: Minor }[]
  advanceRefunds: readonly { amountMinor: Minor }[]
  /** مجموع ما دفعه العميل على مستخلصات المشروع (موزَّعًا على `extract:<id>`). */
  clientPaidMinor: Minor
  documentedGrossMinor: Minor
  deductions: readonly Pick<FinalSettlementDeduction, 'amountMinor'>[]
  /** 1.0.85 (د5): معرفات الختاميات التي فتحها مستند إعادة فتح معتمد. */
  reopenedFinalIds?: readonly number[]
}

/** يجمع أرقام التسوية من الدفتر — دالة نقية بلا قراءة مخزن. */
export function finalSettlementStatement(input: FinalSettlementStatementInput): FinalSettlementSnapshot {
  // العقد الفعلي = الأصلي + المعتمد/المستخلص من أوامر التغيير (قد ينقص بتخفيض النطاق) — كقاعدة effectiveContractValue
  const contractEffectiveMinor = input.contractOriginalMinor + input.changeOrders.filter((o) => o.status === 'approved' || o.status === 'invoiced').reduce((s, o) => s + o.amountMinor, 0)
  const changeOrdersPendingMinor = input.changeOrders.filter((o) => o.status === 'draft').reduce((s, o) => s + Math.abs(o.amountMinor), 0)
  let executedNetMinor = 0, vatChargedMinor = 0, clientInvoicedMinor = 0, creditNoticesMinor = 0
  let lastExtractDate: string | null = null, hasFinalExtract = false, finalReopened = false, latestFinalId = 0
  const reopenedIds = new Set(input.reopenedFinalIds ?? [])
  for (const extract of input.extracts) {
    const net = netProjectExtractTotals(extract)
    executedNetMinor += net.grossMinor
    vatChargedMinor += net.vatMinor
    if (!lastExtractDate || extract.date > lastExtractDate) lastExtractDate = extract.date
    if (extract.isFinal) hasFinalExtract = true
    // الأحدث بالمعرف هو الذي يقفل الآن: ختامي جديد بعد الفتح يرفع المانع وإن بقي المفتوح في السجل
    if (extract.isFinal && extract.id > latestFinalId) { latestFinalId = extract.id; finalReopened = reopenedIds.has(extract.id) }
    if (extract.payment === 'credit') {
      const recovery = Math.min(extract.totals.dueMinor, Math.max(0, extract.advanceRecoveryMinor ?? 0))
      clientInvoicedMinor += Math.max(0, extract.totals.dueMinor - recovery)
    }
    for (const refund of extract.refunds ?? []) if (refund.mode === 'customer_credit') creditNoticesMinor += refund.amountMinor
  }
  const advancesReceivedMinor = input.advances.reduce((s, a) => s + a.amountMinor, 0)
  const advancesRecoveredMinor = input.advances.reduce((s, a) => s + a.recoveredMinor, 0)
  const advancesRefundedMinor = input.advanceRefunds.reduce((s, r) => s + r.amountMinor, 0)
  const advancesRemainingMinor = Math.max(0, advancesReceivedMinor - advancesRecoveredMinor - advancesRefundedMinor)
  const extractsWithVat = input.extracts.reduce((s, e) => { const n = netProjectExtractTotals(e); return s + n.grossMinor + n.vatMinor }, 0)
  const documentedGrossMinor = Math.min(input.documentedGrossMinor, extractsWithVat)
  const undocumentedGrossMinor = Math.max(0, extractsWithVat - documentedGrossMinor)
  const clientOutstandingMinor = Math.max(0, clientInvoicedMinor - input.clientPaidMinor - creditNoticesMinor)
  const deductionsMinor = input.deductions.reduce((s, d) => s + Math.max(0, d.amountMinor), 0)
  return {
    contractOriginalMinor: input.contractOriginalMinor,
    contractEffectiveMinor,
    changeOrdersPendingMinor,
    extractsCount: input.extracts.length,
    lastExtractDate,
    hasFinalExtract,
    finalReopened,
    executedNetMinor,
    vatChargedMinor,
    retentionHeldMinor: input.retentionHeldMinor,
    retentionReleasedMinor: input.retentionReleasedMinor,
    retentionRemainingMinor: input.retentionRemainingMinor,
    advancesReceivedMinor,
    advancesRecoveredMinor,
    advancesRefundedMinor,
    advancesRemainingMinor,
    clientInvoicedMinor,
    clientPaidMinor: input.clientPaidMinor,
    creditNoticesMinor,
    clientOutstandingMinor,
    documentedGrossMinor,
    undocumentedGrossMinor,
    deductionsMinor,
    balanceDueFromClientMinor: clientOutstandingMinor + input.retentionRemainingMinor,
  }
}

export const FINAL_SETTLEMENT_DEDUCTION_KIND_LABELS: Record<FinalSettlementDeductionKind, string> = {
  credit_notice: 'إشعار دائن على مستخلص',
  change_order: 'أمر تغيير مخفِّض معتمد',
  journal_entry: 'قيد يدوي دائن للعميل (1104)',
}

/** صفوف الاستقطاع المتاحة للاختيار — كل صف مستند مرحَّل قابل للإشارة في التسوية. */
export interface FinalSettlementEvidenceOption {
  key: string
  kind: FinalSettlementDeductionKind
  refId: number
  journalEntryId?: number
  labelAr: string
  /** أقصى مبلغ يُدرَج من هذا المستند. */
  maxMinor: Minor
}

export function finalSettlementEvidenceOptions(input: {
  /** عميل المشروع — قيود 1104 اليدوية لا تُعرض إلا لسطر يحمل الطرف نفسه (AUDIT-011)؛ null = لا خيارات قيود */
  clientId: number | null
  extracts: readonly { id: number; extractNumber: string; refunds?: readonly { mode: string; amountMinor: Minor; journalEntryId: number }[] }[]
  changeOrders: readonly { id: number; number: string; titleAr: string; status: string; amountMinor: Minor }[]
  journal: readonly { id: number; entryNumber?: number; date: string; description: string; sourceType: string; reversesEntryId: number | null; reversedByEntryId: number | null; lines: readonly { accountCode: string; credit: number; partyKind?: 'customer' | 'supplier' | null; partyId?: number | null }[] }[]
}): FinalSettlementEvidenceOption[] {
  const options: FinalSettlementEvidenceOption[] = []
  for (const extract of input.extracts) {
    for (const refund of extract.refunds ?? []) {
      if (refund.mode !== 'customer_credit' || refund.amountMinor <= 0) continue
      options.push({ key: `credit_notice:${refund.journalEntryId}`, kind: 'credit_notice', refId: extract.id, journalEntryId: refund.journalEntryId, labelAr: `إشعار دائن على مستخلص ${extract.extractNumber} — قيد #${refund.journalEntryId}`, maxMinor: refund.amountMinor })
    }
  }
  for (const order of input.changeOrders) {
    if ((order.status !== 'approved' && order.status !== 'invoiced') || order.amountMinor >= 0) continue
    options.push({ key: `change_order:${order.id}`, kind: 'change_order', refId: order.id, labelAr: `أمر تغيير مخفِّض ${order.number} — ${order.titleAr}`, maxMinor: -order.amountMinor })
  }
  // قيد يدوي دائن للعميل: سطر 1104 يحمل الطرف إلزاميًا في القيد اليدوي — يُحتسب ما يخص عميل المشروع
  // نفسه فقط، فلا يُربط استقطاع المشروع بقيد يخص عميلًا آخر أو فرعًا آخر
  if (input.clientId != null) for (const entry of input.journal) {
    if (entry.sourceType !== 'manual' || entry.reversesEntryId != null || entry.reversedByEntryId != null) continue
    const credit = entry.lines.filter((line) => line.accountCode === '1104' && line.partyKind === 'customer' && line.partyId === input.clientId).reduce((s, line) => s + Math.max(0, line.credit), 0)
    if (credit <= 0) continue
    options.push({ key: `journal_entry:${entry.id}`, kind: 'journal_entry', refId: entry.id, journalEntryId: entry.id, labelAr: `قيد يدوي #${entry.entryNumber ?? entry.id} (${entry.date}) — ${entry.description}`, maxMinor: credit })
  }
  return options
}

/** يتحقق أن كل بند استقطاع مرتبط بمستند مرحَّل صحيح وغير مكرَّر وضمن مبلغ المستند. */
export function validateFinalSettlementDeductions(deductions: readonly Omit<FinalSettlementDeduction, 'id'>[], options: readonly FinalSettlementEvidenceOption[]): string[] {
  const errors: string[] = []
  const byKey = new Map(options.map((o) => [o.key, o]))
  const used = new Map<string, number>()
  deductions.forEach((deduction, index) => {
    const prefix = `بند الاستقطاع ${index + 1}`
    if (typeof deduction.labelAr !== 'string' || !deduction.labelAr.trim()) errors.push(`${prefix}: اكتب وصفًا للبند`)
    if (!Number.isSafeInteger(deduction.amountMinor) || deduction.amountMinor <= 0) errors.push(`${prefix}: المبلغ مبلغ صحيح موجب`)
    const evidence = deduction.evidence as FinalSettlementEvidence | undefined
    const key = !evidence ? '' : evidence.kind === 'credit_notice' ? `credit_notice:${evidence.journalEntryId}` : evidence.kind === 'change_order' ? `change_order:${evidence.changeOrderId}` : `journal_entry:${evidence.journalEntryId}`
    const option = byKey.get(key)
    if (!option) { errors.push(`${prefix}: المستند المرجعي غير موجود أو غير صالح${evidence && evidence.kind in FINAL_SETTLEMENT_DEDUCTION_KIND_LABELS ? ` (${FINAL_SETTLEMENT_DEDUCTION_KIND_LABELS[evidence.kind]})` : ''}`); return }
    const total = (used.get(key) ?? 0) + deduction.amountMinor
    used.set(key, total)
    if (total > option.maxMinor) errors.push(`${prefix}: مجموع الاستقطاع على «${option.labelAr}» (${total}) يتجاوز مبلغ المستند (${option.maxMinor})`)
  })
  return errors
}

/** موانع اعتماد التسوية — تُحسب من اللقطة والبيانات الحية. */
export function finalSettlementBlockers(args: {
  snapshot: FinalSettlementSnapshot
  settlementDate: string
  closedYearName: string | null
  deductionErrors: readonly string[]
}): FinalSettlementBlocker[] {
  const blockers: FinalSettlementBlocker[] = []
  if (args.snapshot.extractsCount === 0) blockers.push({ code: 'no_extracts', message: 'لا مستخلصات للمشروع — لا تُسوَّى أعمال لم تُستخلص' })
  if (args.snapshot.retentionRemainingMinor > 0) blockers.push({ code: 'retention_remaining', message: `المحتجز القائم ${args.snapshot.retentionRemainingMinor} لم يُحصَّل — سجّل «الإفراج عن المحتجز» أولًا (يُقفل المشروع) ثم اعتمد التسوية كمستند ختامي` })
  if (args.snapshot.finalReopened === true) blockers.push({ code: 'final_reopened', message: 'المستخلص الختامي أُعيد فتحه بمستند معتمد — أصدر مستخلصاً ختامياً جديداً بتاريخه الفعلي قبل اعتماد التسوية' })
  if (args.snapshot.changeOrdersPendingMinor > 0) blockers.push({ code: 'pending_change_orders', message: `أوامر تغيير مسودة بقيمة ${args.snapshot.changeOrdersPendingMinor} — اعتمدها أو ارفضها قبل التسوية` })
  if (args.closedYearName) blockers.push({ code: 'closed_year', message: `تاريخ التسوية داخل السنة المالية المقفلة «${args.closedYearName}»` })
  for (const error of args.deductionErrors) blockers.push({ code: 'deduction_invalid', message: error })
  return blockers
}

export const FINAL_SETTLEMENT_STATUS_LABELS: Record<FinalSettlementStatus, string> = {
  draft: 'مسودة — للمراجعة، لا تُقفل المشروع',
  approved: 'معتمدة — أُقفل المشروع بهذه التسوية',
}
