/**
 * 1.0.81 (د3) — التسوية الختامية للمشروع: نموذج الطباعة.
 * مستند محاسبي جمعي يعرض أرقام الدفتر الثابتة وبنود الاستقطاع بمستنداتها المرحَّلة —
 * يوضّح أنه لا ينشئ قيدًا، وأن الاعتماد وحده أقفل المشروع (إن لم يكن مكتملًا بتحصيل المحتجز).
 */
import { renderReportShell, htmlTableHtml, escHtml } from '../../core/reportPrint.ts'
import { FINAL_SETTLEMENT_DEDUCTION_KIND_LABELS, FINAL_SETTLEMENT_STATUS_LABELS, type ProjectFinalSettlement } from '../../core/finalSettlement.ts'
import type { ReportPrintSettings } from '../../core/reportPrint.ts'

export interface FinalSettlementPrintArgs {
  shopName: string
  logoDataUrl?: string
  printedBy?: string
  settings: ReportPrintSettings
  project: { code?: string; nameAr: string; clientName?: string | null; contractNumber?: string | null }
  settlement: ProjectFinalSettlement
  currency: string
  fmt: (minor: number) => string
}

/** جداول الأرقام والاستقطاعات — مشتركة بين المعاينة والطباعة. */
export function finalSettlementBodyHtml(args: Pick<FinalSettlementPrintArgs, 'project' | 'settlement' | 'currency' | 'fmt'>): string {
  const { settlement: record, fmt } = args
  const snapshot = record.approvalSnapshot ?? record.snapshot
  const pairs: [string, number][] = [
    ['قيمة العقد الأصلية', snapshot.contractOriginalMinor],
    ['العقد الفعلي (بعد أوامر التغيير المعتمدة/المستخلصة)', snapshot.contractEffectiveMinor],
    ['أوامر تغيير معلّقة (غير محسومة)', snapshot.changeOrdersPendingMinor],
    ['صافي الأعمال المستخلصة بعد الإشعارات الدائنة', snapshot.executedNetMinor],
    ['ضريبة القيمة المضافة المحصَّلة', snapshot.vatChargedMinor],
    ['محتجز الضمان المخصوم', snapshot.retentionHeldMinor],
    ['المُفرج عنه من المحتجز', snapshot.retentionReleasedMinor],
    ['المحتجز القائم', snapshot.retentionRemainingMinor],
    ['الدفعات المقدمة المستلمة', snapshot.advancesReceivedMinor],
    ['المستردّ داخل المستخلصات', snapshot.advancesRecoveredMinor],
    ['المبالغ المقدمة المردودة نقدًا', snapshot.advancesRefundedMinor],
    ['صافي الدفعات المقدمة القائمة', snapshot.advancesRemainingMinor],
    ['المستحق على العميل من المستخلصات الآجلة', snapshot.clientInvoicedMinor],
    ['مدفوعات العميل على مستخلصات المشروع', snapshot.clientPaidMinor],
    ['الإشعارات الدائنة على حساب العميل', snapshot.creditNoticesMinor],
    ['ذمة العميل من المستخلصات', snapshot.clientOutstandingMinor],
    ['التوثيق الضريبي الصادر (شامل الضريبة)', snapshot.documentedGrossMinor],
    ['غير الموثَّق بعد', snapshot.undocumentedGrossMinor],
    ['بنود الاستقطاع المرحَّلة', snapshot.deductionsMinor],
    ['الرصيد المستحق على العميل (الذمة + المحتجز القائم)', snapshot.balanceDueFromClientMinor],
  ]
  const rows = pairs.map(([label, value]) => [label, `${fmt(value)} ${args.currency}`])
  const numbers = htmlTableHtml({ headers: ['البيان', 'المبلغ'], rows })
  const deductions = record.deductions.length
    ? htmlTableHtml({
      headers: ['#', 'البند', 'نوع المستند', 'المستند المرجعي', 'المبلغ (مطروح من مستحق المقاول)'],
      rows: record.deductions.map((row) => [row.id, row.labelAr, FINAL_SETTLEMENT_DEDUCTION_KIND_LABELS[row.evidence.kind], evidenceRef(row), `${fmt(row.amountMinor)} ${args.currency}`]),
      totalRow: ['', 'إجمالي الاستقطاعات', '', '', `${fmt(snapshot.deductionsMinor)} ${args.currency}`],
    })
    : '<p>لا بنود استقطاع في هذه التسوية.</p>'
  const extracts = `عدد المستخلصات: ${snapshot.extractsCount} — آخر مستخلص: ${snapshot.lastExtractDate ?? '—'}${snapshot.hasFinalExtract ? (snapshot.finalReopened ? ' (الختامي مُعاد فتحه — يلزم ختامي جديد)' : ' (يوجد مستخلص ختامي)') : ' (لا مستخلص ختامي)'}`
  const approval = record.status === 'approved'
    ? `اعتُمدت في ${escHtml(record.approvedAt ?? '')} بواسطة ${escHtml(record.approvedBy ?? '')} — ${record.projectStatusAtApproval === 'completed' ? 'كان المشروع مكتملًا سلفًا بتحصيل المحتجز؛ ثُبّتت التسوية كمستند ختامي.' : 'أُقفل المشروع بهذه التسوية.'}`
    : 'مسودة للمراجعة — لا تُقفل المشروع ولا تُغيّر أي رقم حتى الاعتماد.'
  return `
    <div class="meta"><span><b>المشروع:</b> ${escHtml(args.project.code ?? '')} — ${escHtml(args.project.nameAr)}</span><span><b>الجهة المالكة:</b> ${escHtml(args.project.clientName || '—')}</span>${args.project.contractNumber ? `<span><b>رقم العقد:</b> ${escHtml(args.project.contractNumber)}</span>` : ''}</div>
    <p>${escHtml(extracts)}</p>
    <h2>أرقام الدفتر لحظة ${record.status === 'approved' ? 'الاعتماد' : 'إعداد المسودة'}</h2>
    ${numbers}
    <h2>بنود الاستقطاع — كل بند مرتبط بمستند مرحَّل قائم</h2>
    ${deductions}
    ${record.notes ? `<p><b>ملاحظات:</b> ${escHtml(record.notes)}</p>` : ''}
    <div class="warning">${approval}</div>
    <p>الأثر المحاسبي: <b>لا قيد جديد</b> — الاستقطاعات وُثِّقت وأُثرت كلٌّ لحظة فرضها (إشعار دائن · أمر تغيير مخفِّض · قيد يدوي). هذا المستند يجمعها ويثبّت ختام المشروع.</p>
  `
}

function evidenceRef(row: ProjectFinalSettlement['deductions'][number]): string {
  switch (row.evidence.kind) {
    case 'credit_notice': return `مستخلص #${row.evidence.extractId} — قيد ${row.evidence.journalEntryId}`
    case 'change_order': return `أمر تغيير #${row.evidence.changeOrderId}`
    case 'journal_entry': return `قيد يومية #${row.evidence.journalEntryId}`
  }
}

/** صفحة A4 كاملة عبر غلاف التقارير (إعدادات الطباعة الحيّة). */
export function renderFinalSettlementHtml(args: FinalSettlementPrintArgs): string {
  const record = args.settlement
  return renderReportShell({
    settingsId: 'final-settlement',
    title: `التسوية الختامية ${record.number}`,
    subtitle: `${FINAL_SETTLEMENT_STATUS_LABELS[record.status]} · التاريخ ${record.date}`,
    companyName: args.shopName,
    logoDataUrl: args.logoDataUrl,
    printedBy: args.printedBy,
    headerLines: [`أُعدّت في ${record.createdAt.slice(0, 10)} بواسطة ${record.createdBy}`],
    bodyHtml: finalSettlementBodyHtml(args),
    settings: args.settings,
  })
}
