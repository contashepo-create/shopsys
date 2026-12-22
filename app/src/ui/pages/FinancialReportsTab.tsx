import { QuickSelect } from '../components/KeyboardPickers.tsx'
/**
 * تبويب «القوائم المالية» بمركز التقارير (أمر المالك):
 * قائمة منسدلة لاختيار التقرير + فلتر الفترة → عرض → طباعة/PDF أو تصدير Excel:
 * ميزان المراجعة، قائمة الدخل، المركز المالي، دفتر الأستاذ العام، التدفق النقدي، تقرير الضريبة.
 */
import { Fragment, useMemo, useState } from 'react'
import { Printer, FileSpreadsheet } from 'lucide-react'
import { useDataStore } from '../../data/repo.ts'
import { formatMinor, type CurrencyConfig } from '../../core/money.ts'
import { useActivityBaseCoa } from '../activityCoa.ts'
import {
  trialBalanceDetail, validFinancialPeriod, incomeStatement, generalLedger, cashFlowReport, vatReport, toCsv,
  type FinPeriod, type TrialBalanceDetailAmounts, type VatReport,
} from '../../core/financialReports.ts'
import { Btn, inputCls } from '../components/ui.tsx'
import { printHtml } from '../print/printReceipt.ts'
import { escHtml, renderReportShell } from '../../core/reportPrint.ts'
import { useAppStore } from '../../stores/app.store.ts'
import { FinancialComparisonReview } from './FinancialComparisonReview.tsx'
import { comparisonCsvAmount } from '../../core/financialComparison.ts'
import { reviewFiscalCloseJournal } from '../../core/fiscalCloseReview.ts'
import { FinancialPositionReview } from './FinancialPositionReview.tsx'
import { VAT_BOX_LABELS, type VatBox } from '../../core/vatClassification.ts'
import { SA_RESTRICTED_INPUT_TAX_REVIEW, VAT_EVIDENCE_REASON_LABELS, VAT_EVIDENCE_STATUS_LABELS, vatInputEvidence } from '../../core/vatDeductionEvidence.ts'
import { inputTaxRecoverable } from '../../core/inputTaxEligibility.ts'

type FinReportId = 'trial_balance' | 'income' | 'balance_sheet' | 'gl' | 'cash_flow' | 'vat' | 'comparison'

/** تسميات أنشطة التدفق النقدي (IAS 7) */
const CF_ACTIVITY_LABELS = { operating: 'تشغيلي', investing: 'استثماري', financing: 'تمويلي' } as const
const TB_COLUMNS: { key: keyof TrialBalanceDetailAmounts; label: string }[] = [
  { key: 'openingDebitMinor', label: 'أول الفترة مدين' }, { key: 'openingCreditMinor', label: 'أول الفترة دائن' },
  { key: 'movementDebitMinor', label: 'حركة الفترة مدين' }, { key: 'movementCreditMinor', label: 'حركة الفترة دائن' },
  { key: 'closingDebitMinor', label: 'آخر الفترة مدين' }, { key: 'closingCreditMinor', label: 'آخر الفترة دائن' },
]
const CF_NOTICE = 'تصنيف التدفقات تقديري حسب الحساب المقابل في القيد؛ قد لا يوزع القيد المركب على أنشطة متعددة بدقة. قد تظهر التحويلات العابرة للفترة أو غير المكتملة ضمن التدفقات حفاظاً على النقدية؛ راجع التسويات والتصنيف مع المختص قبل إعداد قائمة معتمدة.'
const VAT_NOTICE = 'تلخيص لحركة حساب الضريبة بتصنيف صريح لمصدر كل قيد (مخرجات/مدخلات/تسوية/مختلط/اتجاهي)، وليس إقرار ضريبة قيمة مضافة أو مبلغاً مستحقاً معتمداً. ضريبة المدخلات هنا هي ما رُحّل دفترياً على أنه قابل للخصم وقت الترحيل؛ الخصم الفعلي يشترط فاتورة ضريبية سليمة واستخداماً في نشاط خاضع وسداد أو استحقاق المقابل — مراجعة المنشأة مع المختص قبل الإقرار.'
/** ترتيب بنود تفصيل الضريبة للعرض (مطابق لترتيب `vatReport().rows`). */
const VAT_BOX_ORDER: VatBox[] = ['output', 'mixed', 'input', 'settlement', 'directional']
/**
 * تسوية حساب الضريبة (البند 7 — الأرصدة الافتتاحية): الرصيد الوارد من نظام سابق التزام حقيقي لا يدخل
 * إقرار أي فترة، لكنه كان يختفي من التقرير فيرى المالك «صفراً» والحساب دائن. الصفوف نفسها في الشاشة
 * وCSV والطباعة؛ آخرها رصيد 2102 الدفتري آخر الفترة = رصيد أول الفترة + التعديلات الافتتاحية + صافي
 * الإقرار − السداد (موجب = مستحق للدولة، سالب = لصالح المنشأة).
 */
type VatReconciliationKey = 'openingBalanceMinor' | 'netDueMinor' | 'settledMinor' | 'openingAdjustmentsMinor' | 'closingBalanceMinor'
const VAT_RECONCILIATION_LABELS: Record<VatReconciliationKey, string> = {
  openingBalanceMinor: 'رصيد حساب الضريبة أول الفترة (وارد: الأرصدة الافتتاحية وحركة الفترات السابقة)',
  netDueMinor: '+ صافي إقرار الفترة (مخرجات − مدخلات)',
  settledMinor: '− السداد / الاسترداد المصنّف خلال الفترة',
  openingAdjustmentsMinor: '± تعديلات الأرصدة الافتتاحية داخل الفترة (على الوضع الوارد — ليست حركة ضريبية)',
  closingBalanceMinor: '= رصيد حساب الضريبة 2102 آخر الفترة — يطابق الدفتر',
}
function vatReconciliationRows(vat: VatReport): { key: VatReconciliationKey; labelAr: string; amountMinor: number; total?: boolean }[] {
  return [
    { key: 'openingBalanceMinor', labelAr: VAT_RECONCILIATION_LABELS.openingBalanceMinor, amountMinor: vat.openingBalanceMinor },
    { key: 'netDueMinor', labelAr: VAT_RECONCILIATION_LABELS.netDueMinor, amountMinor: vat.netDueMinor },
    { key: 'settledMinor', labelAr: VAT_RECONCILIATION_LABELS.settledMinor, amountMinor: -vat.settledMinor },
    { key: 'openingAdjustmentsMinor', labelAr: VAT_RECONCILIATION_LABELS.openingAdjustmentsMinor, amountMinor: vat.openingAdjustmentsMinor },
    { key: 'closingBalanceMinor', labelAr: VAT_RECONCILIATION_LABELS.closingBalanceMinor, amountMinor: vat.closingBalanceMinor, total: true },
  ]
}
const vatSignLabel = (minor: number): string => (minor > 0 ? 'مستحق للدولة' : minor < 0 ? 'لصالح المنشأة' : 'صفر')
/** التسوية تُعرض متى وُجد وضع وارد أو تعديل افتتاحي — بلا إزعاج لمنشأة بلا أرصدة افتتاحية ضريبية. */
const hasVatReconciliation = (vat: VatReport): boolean => vat.openingBalanceMinor !== 0 || vat.openingAdjustmentsMinor !== 0
/** شرح كل بند في التفصيل — ما يدخل فيه وما لا يدخل. */
const VAT_BOX_HINTS: Record<VatBox, string> = {
  output: 'صافي ضريبة المبيعات والخدمات والمستخلصات والعقود ومرتجعاتها وإشعاراتها الدائنة (دائن 2102 − مدينه).',
  input: 'صافي ضريبة المشتريات ومرتجعاتها وتكاليف المشاريع والمصروفات والعهدة بضريبة مدخلات وشراء السيارات والأصول (مدين 2102 − دائنه).',
  mixed: 'فاتورة البيع: دائن 2102 مخرجات، ومدين 2102 ضريبة مدخلات المصروفات الداخلية — كلٌّ في بنده؛ والقيد العاكس يُقلب مع أصله.',
  settlement: 'سندات القبض/الصرف على حساب الضريبة (سداد للهيئة أو استرداد) — لا تدخل في صافي الإقرار.',
  directional: 'قيود يدوية وبلا مصدر: دائن 2102 مخرجات ومدينه مدخلات حسب الاتجاه — تُعرض بصفوف مستقلة ولا تُخمَّن نيّتها؛ راجعها قبل الإقرار.',
}
const TB_NOTICE = 'ميزان الدفتر كما هو: الأرصدة الافتتاحية قبل بداية الفترة، والحركة شاملة لتاريخي البداية والنهاية، دون استبعاد معاملات بين الفروع. التوازن لا يثبت صحة القيود أو اكتمالها.'
const INCOME_NOTICE = 'عرض تشغيلي للفترة: يستبعد قيود الإقفال والافتتاح وعواكسها، ويستبعد أطراف التحويلات بين الفروع المقترنة، ويستخدم تصنيف الحسابات الحالي والتكاليف المباشرة المحددة بالنظام؛ يحتاج مراجعة المختص ولا يمثل قائمة قانونية معتمدة. كشف حركة الحساب يعرض الدفتر الخام وقد يشمل تلك القيود.'

const REPORTS: { id: FinReportId; nameAr: string; icon: string }[] = [
  { id: 'trial_balance', nameAr: 'ميزان المراجعة', icon: '⚖️' },
  { id: 'income', nameAr: 'قائمة الدخل (الأرباح والخسائر)', icon: '📈' },
  { id: 'balance_sheet', nameAr: 'المركز المالي (الميزانية)', icon: '🏛️' },
  { id: 'gl', nameAr: 'دفتر الأستاذ العام (حركة حساب)', icon: '📒' },
  { id: 'cash_flow', nameAr: 'التدفق النقدي (النقدية والسيولة)', icon: '💧' },
  { id: 'vat', nameAr: 'تقرير الضريبة (ض.ق.م)', icon: '🧾' },
  { id: 'comparison', nameAr: 'مقارنة القوائم التشغيلية وحقوق الملكية', icon: '📊' },
]

function downloadCsv(filename: string, csv: string) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = filename
  a.click()
  URL.revokeObjectURL(a.href)
}

/** غلاف طباعة موحّد احترافي للقوائم المالية */


export function FinancialReportsTab({ period, cur, companyName }: { period: { from: string; to: string }; cur: CurrencyConfig; companyName: string }) {
  const { customAccounts, journal, treasuries, branches, activeBranchId, financialEntityProfiles, purchases, carPurchaseInvoices, projectCosts, custodyTxs, suppliers } = useDataStore()
  const { setup, einvoice } = useAppStore()
  const branch = activeBranchId == null ? null : branches.find(row => row.id === activeBranchId)
  const scopeLabel = branch ? `فرع ${branch.nameAr} (#${branch.id})` : activeBranchId != null ? 'نطاق الفرع غير واضح — راجع الإعدادات' : branches.length ? 'كل الفروع — عرض شامل' : 'المنشأة — دون فرع محدد'
  const unassignedCount = branch ? journal.filter(entry => entry.branchId == null).length : 0
  const scopeWarning = branch
    ? `القيود دون فرع صريح قد تُسند بناءً على المستند أو الخزينة أو للفرع الرئيسي؛ الظاهر هنا ${unassignedCount}. قد توجد قيود أخرى خارج هذا النطاق؛ راجع الدفتر الشامل والإسناد قبل الاعتماد.`
    : branches.length ? 'العرض الشامل يجمع القيود المرئية ولا يثبت توحيد الكيانات أو استبعاد التعاملات بينها.' : ''
  const reviewNotice = 'تقرير تشغيلي يحتاج مراجعة واعتمادًا من المختص؛ ليس إيداعًا في قوائم أو إقرارًا زكويًا.'
  const [reportId, setReportId] = useState<FinReportId>('trial_balance')
  const [glAccount, setGlAccount] = useState('1101')
  const [returnReport, setReturnReport] = useState<'trial_balance' | 'income' | null>(null)
  /** بند تفصيل الضريبة المفتوح في التقرير؛ null = الكل مغلق */
  const [openVatBox, setOpenVatBox] = useState<VatBox | null>(null)
  const openAccount = (code: string, origin: 'trial_balance' | 'income') => {
    setGlAccount(code)
    setReturnReport(origin)
    setReportId('gl')
  }

  const fmt = (m: number) => formatMinor(m, cur, false)
  const p: FinPeriod = period
  const periodLabel = `من ${p.from} إلى ${p.to}`
  const extraNames = useMemo(() => Object.fromEntries([...treasuries.map((t) => [t.code, t.nameAr] as const), ...customAccounts.map((a) => [a.code, a.nameAr] as const)]), [treasuries, customAccounts])
  const cashCodes = useMemo(() => treasuries.map((t) => t.code), [treasuries])
  // قائمة حسابات دفتر الأستاذ مفلترة حسب النشاط (وحساب متحرك يظهر دائماً — صمام الأمان)
  const activityBase = useActivityBaseCoa()
  const accountOptions = useMemo(() => {
    const std = activityBase.filter((a) => a.isPostable).map((a) => ({ code: a.code, nameAr: a.nameAr }))
    const extra = treasuries.filter((t) => !std.some((a) => a.code === t.code)).map((t) => ({ code: t.code, nameAr: t.nameAr }))
    // الحسابات المخصصة التي أضافها المالك — تظهر في دفتر الأستاذ كأي حساب
    const customs = customAccounts.map((a) => ({ code: a.code, nameAr: a.nameAr }))
    const options = new Map([...std, ...extra, ...customs].map(account => [account.code, account]))
    for (const entry of journal) for (const line of Array.isArray(entry.lines) ? entry.lines : []) {
      if (line && typeof line.accountCode === 'string' && line.accountCode && !options.has(line.accountCode)) options.set(line.accountCode, { code: line.accountCode, nameAr: extraNames[line.accountCode] ?? line.accountCode })
    }
    return [...options.values()].sort((a, b) => a.code.localeCompare(b.code))
  }, [activityBase, treasuries, customAccounts, journal, extraNames])

  const periodValid = validFinancialPeriod(p)
  // Block ordinary report output on structurally corrupt or unsafe visible
  // entries. This is not an audit of completeness, allocation or accounting.
  const ledgerReview = useMemo(() => periodValid ? reviewFiscalCloseJournal(journal, { startDate: p.from, endDate: p.to }) : null, [journal, p.from, p.to, periodValid])
  const ready = periodValid && ledgerReview?.valid === true
  const tb = useMemo(() => (reportId === 'trial_balance' && ready ? trialBalanceDetail(journal, p, extraNames) : null), [reportId, journal, p, extraNames, ready])
  const inc = useMemo(() => (reportId === 'income' && ready ? incomeStatement(journal, p, extraNames) : null), [reportId, journal, p, extraNames, ready])
  const gl = useMemo(() => (reportId === 'gl' && ready ? generalLedger(journal, glAccount, p, extraNames) : null), [reportId, journal, glAccount, p, extraNames, ready])
  const cf = useMemo(() => (reportId === 'cash_flow' && ready ? cashFlowReport(journal, cashCodes, p, extraNames) : null), [reportId, journal, cashCodes, p, extraNames, ready])
  const vat = useMemo(() => (reportId === 'vat' && ready ? vatReport(journal, p) : null), [reportId, journal, p, ready])
  // مراجعة أدلة خصم المدخلات من السجلات فقط (بلا تخمين) — تُعرض بجانب البنود ولا تغيّرها
  const vatEvidence = useMemo(() => {
    if (!vat) return null
    let canRecover: boolean | undefined
    try { canRecover = inputTaxRecoverable({ taxRegistrationStatus: setup.taxRegistrationStatus, vatPercent: setup.vatPercent, taxNumber: einvoice.taxNumber }) } catch { canRecover = undefined }
    return vatInputEvidence(journal, p, { suppliers, purchases, carPurchaseInvoices, projectCosts, custodyTxs, businessCanRecoverInputTax: canRecover })
  }, [vat, journal, p, setup.taxRegistrationStatus, setup.vatPercent, einvoice.taxNumber, suppliers, purchases, carPurchaseInvoices, projectCosts, custodyTxs])
  const vatEvidenceFlagged = useMemo(() => vatEvidence ? vatEvidence.items.filter((i) => i.status !== 'documented') : [], [vatEvidence])
  const isSaudiVat = setup.countryCode === 'SA'

  const reportName = REPORTS.find((r) => r.id === reportId)!.nameAr

  /* ─── تصدير Excel (CSV) ─── */
  const exportExcel = () => {
    // Strings go through formula protection; numbers are trusted minor-unit
    // values serialized as exact decimals without grouping or floating point.
    const csvReport = (headers: string[], rows: (string | number)[][]) => [
      toCsv(headers, []),
      ...rows.map(row => row.map(value => typeof value === 'number' ? comparisonCsvAmount(value, cur.decimals) : toCsv([], [[value]]).replace(/^\uFEFF\n/, '')).join(',')),
    ].join('\n')
    let csv = ''
    if (tb) csv = csvReport(['الكود', 'الحساب', ...TB_COLUMNS.map(c => c.label)], [
      ...tb.rows.map(r => [r.code, r.nameAr, ...TB_COLUMNS.map(c => r[c.key])]),
      ['', 'الإجمالي', ...TB_COLUMNS.map(c => tb.totals[c.key])],
      ['', 'التوازن', tb.openingBalanced ? 'متوازن' : 'غير متوازن', '', tb.movementBalanced ? 'متوازن' : 'غير متوازن', '', tb.closingBalanced ? 'متوازن' : 'غير متوازن', ''],
    ])
    if (inc) csv = csvReport(['البند', 'المبلغ'], [
      ...inc.revenues.map((r) => [`إيراد — ${r.code} — ${r.nameAr}`, r.amountMinor]),
      ['إجمالي الإيرادات', inc.totalRevenueMinor],
      ...inc.costOfSales.map((r) => [`تكلفة مباشرة — ${r.code} — ${r.nameAr}`, r.amountMinor]),
      ['إجمالي التكاليف المباشرة', inc.totalCostOfSalesMinor],
      ['مجمل الربح', inc.grossProfitMinor],
      ...inc.operatingExpenses.map((r) => [`مصروف تشغيلي — ${r.code} — ${r.nameAr}`, r.amountMinor]),
      ['إجمالي المصروفات التشغيلية', inc.totalOperatingExpenseMinor],
      [inc.netProfitMinor >= 0 ? 'صافي الربح' : 'صافي الخسارة', Math.abs(inc.netProfitMinor)],
    ])
    if (gl) csv = csvReport(['التاريخ', 'قيد', 'البيان', 'مدين', 'دائن', 'الرصيد'], [
      ['', '', 'رصيد أول الفترة', '', '', gl.openingMinor],
      ...gl.rows.map((r) => [r.date.slice(0, 10), `#${r.entryNumber}`, r.description, r.debitMinor, r.creditMinor, r.balanceMinor]),
      ['', '', 'رصيد آخر الفترة', '', '', gl.closingMinor],
    ])
    if (cf) csv = csvReport(['البند', 'المبلغ'], [
      ['رصيد النقدية أول الفترة', cf.openingCashMinor],
      ['تسويات أرصدة افتتاحية داخل الفترة', cf.openingBalanceAdjustmentsMinor],
      ...cf.inflows.map((r) => [`داخل (${CF_ACTIVITY_LABELS[r.activity]}) — ${r.label}`, r.amountMinor]),
      ['إجمالي المقبوضات', cf.totalInMinor],
      ...cf.outflows.map((r) => [`خارج (${CF_ACTIVITY_LABELS[r.activity]}) — ${r.label}`, r.amountMinor]),
      ['إجمالي المدفوعات', cf.totalOutMinor],
      ['صافي التدفق التشغيلي', cf.operatingNetMinor],
      ['صافي التدفق الاستثماري', cf.investingNetMinor],
      ['صافي التدفق التمويلي', cf.financingNetMinor],
      ['صافي التغير', cf.netChangeMinor],
      ['رصيد النقدية آخر الفترة', cf.closingCashMinor],
    ])
    if (vat) csv = csvReport(['البند', 'التصنيف', 'عدد القيود', 'مدين 2102', 'دائن 2102', 'المبلغ'], [
      ['ضريبة المخرجات (مبيعات ومرتجعاتها)', '', '', '', '', vat.outputVatMinor],
      ...vat.rows.filter(r => r.box === 'output' || r.box === 'mixed').map(r => [r.label, VAT_BOX_LABELS[r.box], r.entries, r.debitMinor, r.creditMinor, r.outputMinor]),
      ['ضريبة المدخلات (المصادر المصنفة ومرتجعاتها)', '', '', '', '', vat.inputVatMinor],
      ...vat.rows.filter(r => r.box === 'input').map(r => [r.label, VAT_BOX_LABELS[r.box], r.entries, r.debitMinor, r.creditMinor, r.inputMinor]),
      [vat.netDueMinor >= 0 ? 'صافي الحركة الدفترية الموجب' : 'صافي الحركة الدفترية السالب', '', '', '', '', vat.netDueMinor],
      ['تسويات مصنفة كسداد / استرداد', '', '', '', '', vat.settledMinor],
      ...vat.rows.filter(r => r.box === 'settlement').map(r => [r.label, VAT_BOX_LABELS[r.box], r.entries, r.debitMinor, r.creditMinor, r.settledMinor]),
      ['قيود يدوية/بلا مصدر تحتاج مراجعة (دائن=مخرجات، مدين=مدخلات)', '', '', '', '', ''],
      ...vat.rows.filter(r => r.box === 'directional').map(r => [r.label, VAT_BOX_LABELS[r.box], r.entries, r.debitMinor, r.creditMinor, r.outputMinor - r.inputMinor]),
      ...(vatEvidence ? [
        ['مراجعة أدلة خصم المدخلات', '', '', '', '', ''],
        ['موثّق (مرجع مستند + رقم ضريبي للمورد)', '', '', '', '', vatEvidence.documentedMinor],
        ['يحتاج مراجعة (سبب صريح على كل بند)', '', '', '', '', vatEvidence.needsReviewMinor],
        ['غير قابل للتحقق من النظام (يدوي/بلا مصدر)', '', '', '', '', vatEvidence.unverifiableMinor],
        ['تخفيضات المدخلات (مرتجعات/عواكس) — لا تحتاج دليلاً', '', '', '', '', vatEvidence.reductionsMinor],
        ...vatEvidenceFlagged.map(i => [`${i.date} · ${i.label} · قيد #${i.entryId}`, VAT_EVIDENCE_STATUS_LABELS[i.status], i.documentReference ?? '— لا شيء محفوظ', '', '', i.inputMinor]),
        ...vatEvidenceFlagged.map(i => [`${i.date} · قيد #${i.entryId} · السبب`, i.reasons.map(r => VAT_EVIDENCE_REASON_LABELS[r]).join(' | '), '', '', '', '']),
      ] : []),
      [vat.remainingMinor >= 0 ? 'صافي الحركة بعد التسويات موجب' : 'صافي الحركة بعد التسويات سالب', '', '', '', '', vat.remainingMinor],
      ...(hasVatReconciliation(vat) ? [
        ['تسوية حساب الضريبة مع الدفتر (الأرصدة الافتتاحية الواردة لا تدخل إقرار الفترة)', '', '', '', '', ''],
        ...vatReconciliationRows(vat).map((r) => [r.labelAr, r.total ? ` (${vatSignLabel(r.amountMinor)})` : '', '', '', '', r.amountMinor]),
      ] : []),
    ])
    // بيانات النطاق جزء من الملف نفسه لا من اسم الملف فقط. CSV للمراجعة
    // وليس تنسيق قوائم أو إقرار الهيئة؛ يحافظ كل جزء على حماية خلايا الصيغ.
    const meta = toCsv(['بيانات التقرير', 'القيمة'], [
      ['المنشأة', companyName], ['التقرير', reportName], ['النطاق', scopeLabel], ['العملة', cur.symbol],
      ['الفترة', reportId === 'balance_sheet' ? `حتى ${p.to}` : periodLabel],
      ['تنبيه', reviewNotice], ...(tb ? [['منهج الميزان', TB_NOTICE]] : []), ...(inc ? [['منهج قائمة الدخل', INCOME_NOTICE]] : []), ...(gl ? [['الحساب', `${gl.accountCode} — ${gl.accountName}`], ['منهج الحركة', 'دفتر خام يشمل الافتتاح والإقفال وعواكسهما']] : []), ...(cf ? [['مراجعة التدفقات', CF_NOTICE]] : []), ...(vat ? [['مراجعة الضريبة', VAT_NOTICE]] : []), ...(scopeWarning ? [['مراجعة إسناد الفروع', scopeWarning]] : []),
    ])
    downloadCsv(`${reportName}-${p.from}-${p.to}.csv`, `${meta}\n\n${csv.replace(/^\uFEFF/, '')}`)
  }

  /* ─── طباعة / PDF ─── */
  const printReport = () => {
    const num = (m: number) => `<td class="num">${fmt(m)}</td>`
    let body = ''
    if (tb) body = `<p>${escHtml(TB_NOTICE)}</p><table><tr><th>الكود</th><th>الحساب</th>${TB_COLUMNS.map(c => `<th>${escHtml(c.label)}</th>`).join('')}</tr>${tb.rows.map(r => `<tr><td dir="ltr">${escHtml(r.code)}</td><td>${escHtml(r.nameAr)}</td>${TB_COLUMNS.map(c => num(r[c.key])).join('')}</tr>`).join('')}<tr class="total"><td></td><td>الإجمالي</td>${TB_COLUMNS.map(c => num(tb.totals[c.key])).join('')}</tr></table><p>توازن أول الفترة: ${tb.openingBalanced ? 'متوازن' : 'غير متوازن'} — حركة الفترة: ${tb.movementBalanced ? 'متوازنة' : 'غير متوازنة'} — آخر الفترة: ${tb.closingBalanced ? 'متوازن' : 'غير متوازن'}</p>`
    if (inc) body = `<p>${escHtml(INCOME_NOTICE)}</p><table><tr><th>البند</th><th>المبلغ</th></tr><tr class="sec"><td colspan="2">الإيرادات</td></tr>${inc.revenues.map((r) => `<tr><td>${escHtml(r.code)} — ${escHtml(r.nameAr)}</td>${num(r.amountMinor)}</tr>`).join('')}<tr class="total"><td>إجمالي الإيرادات</td>${num(inc.totalRevenueMinor)}</tr><tr class="sec"><td colspan="2">التكاليف المباشرة (تكلفة الإيراد)</td></tr>${inc.costOfSales.map((r) => `<tr><td>${escHtml(r.code)} — ${escHtml(r.nameAr)}</td>${num(r.amountMinor)}</tr>`).join('')}<tr class="total"><td>إجمالي التكاليف المباشرة</td>${num(inc.totalCostOfSalesMinor)}</tr><tr class="total"><td>مجمل الربح</td>${num(inc.grossProfitMinor)}</tr><tr class="sec"><td colspan="2">المصروفات التشغيلية</td></tr>${inc.operatingExpenses.map((r) => `<tr><td>${escHtml(r.code)} — ${escHtml(r.nameAr)}</td>${num(r.amountMinor)}</tr>`).join('')}<tr class="total"><td>إجمالي المصروفات التشغيلية</td>${num(inc.totalOperatingExpenseMinor)}</tr><tr class="total"><td>${inc.netProfitMinor >= 0 ? 'صافي الربح' : 'صافي الخسارة'}</td>${num(Math.abs(inc.netProfitMinor))}</tr></table>`
    if (gl) body = `<p>دفتر خام يشمل الافتتاح والإقفال وعواكسهما — الحساب ${escHtml(gl.accountCode)} — ${escHtml(gl.accountName)}</p><table><tr><th>التاريخ</th><th>قيد</th><th>البيان</th><th>مدين</th><th>دائن</th><th>الرصيد</th></tr><tr class="sec"><td colspan="5">رصيد أول الفترة — ${escHtml(gl.accountName)}</td>${num(gl.openingMinor)}</tr>${gl.rows.map((r) => `<tr><td dir="ltr">${r.date.slice(0, 10)}</td><td dir="ltr">#${escHtml(String(r.entryNumber))}</td><td>${escHtml(r.description)}</td>${num(r.debitMinor)}${num(r.creditMinor)}${num(r.balanceMinor)}</tr>`).join('')}<tr class="total"><td colspan="5">رصيد آخر الفترة</td>${num(gl.closingMinor)}</tr></table>`
    if (cf) body = `<p>${escHtml(CF_NOTICE)}</p><table><tr><th>البند</th><th>المبلغ</th></tr><tr><td>رصيد النقدية أول الفترة</td>${num(cf.openingCashMinor)}</tr><tr><td>تسويات أرصدة افتتاحية داخل الفترة</td>${num(cf.openingBalanceAdjustmentsMinor)}</tr><tr class="sec"><td colspan="2">المقبوضات</td></tr>${cf.inflows.map((r) => `<tr><td>${escHtml(r.label)} <small>(${CF_ACTIVITY_LABELS[r.activity]})</small></td>${num(r.amountMinor)}</tr>`).join('')}<tr class="total"><td>إجمالي المقبوضات</td>${num(cf.totalInMinor)}</tr><tr class="sec"><td colspan="2">المدفوعات</td></tr>${cf.outflows.map((r) => `<tr><td>${escHtml(r.label)} <small>(${CF_ACTIVITY_LABELS[r.activity]})</small></td>${num(r.amountMinor)}</tr>`).join('')}<tr class="total"><td>إجمالي المدفوعات</td>${num(cf.totalOutMinor)}</tr><tr class="sec"><td colspan="2">صافي التدفقات حسب التصنيف التقديري</td></tr><tr><td>التشغيلي</td>${num(cf.operatingNetMinor)}</tr><tr><td>الاستثماري</td>${num(cf.investingNetMinor)}</tr><tr><td>التمويلي</td>${num(cf.financingNetMinor)}</tr><tr class="total"><td>رصيد النقدية آخر الفترة</td>${num(cf.closingCashMinor)}</tr></table>`
    if (vat) body = `<p>${escHtml(VAT_NOTICE)}</p><table><tr><th>البند</th><th>التصنيف</th><th>قيود</th><th>مدين</th><th>دائن</th><th>الأثر</th></tr><tr class="sec"><td colspan="6">ضريبة المخرجات — ${escHtml(VAT_BOX_HINTS.output)}</td></tr>${vat.rows.filter(r => r.box === 'output' || r.box === 'mixed').map(r => `<tr><td>${escHtml(r.label)}</td><td>${escHtml(VAT_BOX_LABELS[r.box])}</td><td>${r.entries}</td><td>${num(r.debitMinor)}</td><td>${num(r.creditMinor)}</td><td>${num(r.outputMinor)}</td></tr>`).join('')}<tr class="total"><td>ضريبة المخرجات</td><td></td><td></td><td></td><td></td><td>${num(vat.outputVatMinor)}</td></tr><tr class="sec"><td colspan="6">ضريبة المدخلات — ${escHtml(VAT_BOX_HINTS.input)}</td></tr>${vat.rows.filter(r => r.box === 'input' || r.box === 'mixed').map(r => `<tr><td>${escHtml(r.label)}</td><td>${escHtml(VAT_BOX_LABELS[r.box])}</td><td>${r.entries}</td><td>${num(r.debitMinor)}</td><td>${num(r.creditMinor)}</td><td>${num(r.inputMinor)}</td></tr>`).join('')}<tr class="total"><td>ضريبة المدخلات</td><td></td><td></td><td></td><td></td><td>${num(vat.inputVatMinor)}</td></tr><tr class="total"><td>${vat.netDueMinor >= 0 ? 'صافي الحركة الدفترية الموجب' : 'صافي الحركة الدفترية السالب'}</td><td></td><td></td><td></td><td></td><td>${num(Math.abs(vat.netDueMinor))}</td></tr><tr class="sec"><td colspan="6">تسويات مصنفة كسداد / استرداد — ${escHtml(VAT_BOX_HINTS.settlement)}</td></tr>${vat.rows.filter(r => r.box === 'settlement').map(r => `<tr><td>${escHtml(r.label)}</td><td>${escHtml(VAT_BOX_LABELS[r.box])}</td><td>${r.entries}</td><td>${num(r.debitMinor)}</td><td>${num(r.creditMinor)}</td><td>${num(r.settledMinor)}</td></tr>`).join('')}<tr class="total"><td>تسويات مصنفة كسداد / استرداد</td><td></td><td></td><td></td><td></td><td>${num(vat.settledMinor)}</td></tr>${vat.rows.some(r => r.box === 'directional') ? `<tr class="sec"><td colspan="6">قيود يدوية/بلا مصدر تحتاج مراجعة — ${escHtml(VAT_BOX_HINTS.directional)}</td></tr>${vat.rows.filter(r => r.box === 'directional').map(r => `<tr><td>${escHtml(r.label)}</td><td>${escHtml(VAT_BOX_LABELS[r.box])}</td><td>${r.entries}</td><td>${num(r.debitMinor)}</td><td>${num(r.creditMinor)}</td><td>${num(r.outputMinor - r.inputMinor)}</td></tr>`).join('')}` : ''}<tr class="total"><td>${vat.remainingMinor >= 0 ? 'صافي الحركة بعد التسويات موجب' : 'صافي الحركة بعد التسويات سالب'}</td><td></td><td></td><td></td><td></td><td>${num(Math.abs(vat.remainingMinor))}</td></tr>${hasVatReconciliation(vat) ? `<tr class="sec"><td colspan="6">تسوية حساب الضريبة مع الدفتر — الرصيد الوارد من الأرصدة الافتتاحية التزام حقيقي لا يدخل إقرار الفترة</td></tr>${vatReconciliationRows(vat).map(r => `<tr class="${r.total ? 'total' : ''}"><td>${escHtml(r.labelAr)}${r.total ? ` (${escHtml(vatSignLabel(r.amountMinor))})` : ''}</td><td></td><td></td><td></td><td></td><td>${num(r.amountMinor)}</td></tr>`).join('')}` : ''}${vatEvidence ? `<tr class="sec"><td colspan="6">مراجعة أدلة خصم المدخلات من السجلات فقط — لا تحذف مبلغاً ولا تختلق مرجعاً: موثّق ${num(vatEvidence.documentedMinor)} · يحتاج مراجعة ${num(vatEvidence.needsReviewMinor)} · غير قابل للتحقق ${num(vatEvidence.unverifiableMinor)} · تخفيضات ${num(vatEvidence.reductionsMinor)}</td></tr>${vatEvidenceFlagged.map(i => `<tr><td>${escHtml(i.date)} — ${escHtml(i.label)} (#${i.entryId})</td><td>${escHtml(VAT_EVIDENCE_STATUS_LABELS[i.status])}</td><td></td><td></td><td>${escHtml(i.documentReference ?? '— لا شيء محفوظ')}</td><td>${num(i.inputMinor)}<br/><span class="small">${escHtml(i.reasons.map(r => VAT_EVIDENCE_REASON_LABELS[r]).join(' · '))}</span></td></tr>`).join('')}${isSaudiVat ? `<tr><td colspan="6">قائمة مراجعة المختص (المادة 50 — لا تُطبَّق آلياً): ${escHtml(SA_RESTRICTED_INPUT_TAX_REVIEW.map(c => c.label).join('، '))}</td></tr>` : ''}` : ''}</table>`
    // الغلاف الموحّد بإعدادات طباعة التقارير (طلب المالك: إعدادات لكل مطبوعة لا الفواتير فقط)
    const { reportPrint, receipt } = useAppStore.getState()
    printHtml(renderReportShell({
      title: reportName,
      subtitle: `${companyName} — ${scopeLabel} — ${reportId === 'balance_sheet' ? `حتى ${p.to}` : periodLabel}`,
      companyName,
      logoDataUrl: receipt.logoDataUrl,
      bodyHtml: `<p>${escHtml(reviewNotice)}</p>${scopeWarning ? `<p>${escHtml(scopeWarning)}</p>` : ''}${body}`,
      settings: reportPrint,
    }))
  }

  const card = 'rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800'
  const th = 'px-3 py-2 text-right text-[11px] font-black text-slate-400'
  const td = 'px-3 py-2 text-[12.5px]'
  const numTd = `${td} font-bold tabular-nums`
  const rowB = 'border-t border-slate-100 dark:border-slate-800'

  if (!periodValid) return <div role="alert" className="rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-800">فترة التقرير غير صالحة — راجع تاريخ البداية والنهاية.</div>

  return (
    <div className={`anim-up ${card} p-5 space-y-4`}>
      <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-900/20 dark:text-amber-200" data-financial-report-scope>
        <p className="font-bold">نطاق التقرير: {scopeLabel}</p>
        <p>{reviewNotice}</p>
        {scopeWarning && <p role="alert">{scopeWarning}</p>}
      </div>
      {/* اختيار التقرير + أدوات التصدير */}
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-[260px]">
          <div className="text-[11px] font-bold text-slate-400 mb-1">نوع التقرير</div>
          <QuickSelect value={reportId} onChange={(e) => setReportId(e.target.value as FinReportId)} className={inputCls}>
            {REPORTS.map((r) => <option key={r.id} value={r.id}>{r.icon} {r.nameAr}</option>)}
          </QuickSelect>
        </div>
        {reportId === 'gl' && (
          <div className="min-w-[240px]">
            <div className="text-[11px] font-bold text-slate-400 mb-1">الحساب</div>
            <QuickSelect value={glAccount} onChange={(e) => setGlAccount(e.target.value)} className={inputCls}>
              {accountOptions.map((a) => <option key={a.code} value={a.code}>{a.code} — {a.nameAr}</option>)}
            </QuickSelect>
          </div>
        )}
        {reportId !== 'comparison' && reportId !== 'balance_sheet' && <div className="flex gap-2 ms-auto">
          <Btn variant="ghost" disabled={!ready} className="border border-slate-200 dark:border-slate-700" onClick={printReport}><Printer size={14} /> طباعة / PDF</Btn>
          <Btn variant="ghost" disabled={!ready} className="border border-emerald-300/50 text-emerald-600" onClick={exportExcel}><FileSpreadsheet size={14} /> تصدير Excel</Btn>
        </div>}
      </div>

      {!ready && reportId !== 'comparison' && reportId !== 'balance_sheet' && <p role="alert" className="text-sm text-red-600">تعذر إعداد التقرير: قيود غير سليمة أو غير متوازنة في الدفتر المرئي حتى نهاية الفترة. راجع القيود {ledgerReview?.invalidEntryIds.slice(0, 10).map(id => `#${id}`).join('، ')}. لا يثبت الفحص البنيوي اكتمال الدفتر أو صحة الإسناد.</p>}

      {reportId === 'comparison' && <FinancialComparisonReview key={activeBranchId ?? 'all'} journal={journal} period={p} cashCodes={cashCodes} names={extraNames} cur={cur} companyName={companyName} scopeLabel={scopeLabel} scopeWarning={scopeWarning} profiles={financialEntityProfiles} branches={branches} activeBranchId={activeBranchId} />}

      {/* ─── ميزان المراجعة بالمجاميع والأرصدة ─── */}
      {tb && (
        <div className="space-y-2">
          <p className="text-xs text-slate-500">{TB_NOTICE}</p>
          <div className="rounded-xl border border-slate-200 dark:border-slate-700 overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-50 dark:bg-slate-800/50"><tr><th className={th}>الكود</th><th className={th}>الحساب</th>{TB_COLUMNS.map(c => <th key={c.key} className={th}>{c.label}</th>)}</tr></thead>
              <tbody>
                {tb.rows.length === 0 && <tr><td colSpan={8} className="p-8 text-center text-slate-400 text-[12px]">لا أرصدة أو حركة حتى نهاية الفترة</td></tr>}
                {tb.rows.map(r => <tr key={r.code} className={rowB}>
                  <td className={`${td} font-mono text-slate-400`} dir="ltr">{r.code}</td><td className={td}><button type="button" className="text-sky-700 underline dark:text-sky-400" onClick={() => openAccount(r.code, 'trial_balance')}>{r.nameAr}</button></td>
                  {TB_COLUMNS.map(c => <td key={c.key} className={numTd}>{r[c.key] ? fmt(r[c.key]) : '—'}</td>)}
                </tr>)}
                <tr className={`${rowB} bg-slate-50 dark:bg-slate-800/50 font-black`}><td className={td}></td><td className={td}>الإجمالي</td>{TB_COLUMNS.map(c => <td key={c.key} className={numTd}>{fmt(tb.totals[c.key])}</td>)}</tr>
              </tbody>
            </table>
          </div>
          <p className="text-xs font-bold">توازن أول الفترة: {tb.openingBalanced ? 'متوازن' : 'غير متوازن'} — حركة الفترة: {tb.movementBalanced ? 'متوازنة' : 'غير متوازنة'} — آخر الفترة: {tb.closingBalanced ? 'متوازن' : 'غير متوازن'}</p>
        </div>
      )}

      {/* ─── قائمة الدخل ─── */}
      {inc && (
        <div className="space-y-3">
          <p className="text-xs text-amber-700">{INCOME_NOTICE}</p>
          <div className="rounded-xl border border-slate-100 dark:border-slate-800 overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-50 dark:bg-slate-800/50"><tr><th className={th}>الكود</th><th className={th}>البند</th><th className={th}>المبلغ</th></tr></thead>
              <tbody>
                {([
                  ['الإيرادات', inc.revenues, 'إجمالي الإيرادات', inc.totalRevenueMinor],
                  ['التكاليف المباشرة (تكلفة الإيراد)', inc.costOfSales, 'إجمالي التكاليف المباشرة', inc.totalCostOfSalesMinor],
                  ['المصروفات التشغيلية', inc.operatingExpenses, 'إجمالي المصروفات التشغيلية', inc.totalOperatingExpenseMinor],
                ] as const).map(([title, rows, totalLabel, total]) => (
                  <Fragment key={title}>
                    <tr className="bg-slate-50 dark:bg-slate-800/50"><th className={td} colSpan={3}>{title}</th></tr>
                    {rows.map(r => <tr key={r.code} className={rowB}><td className={td} dir="ltr">{r.code}</td><td className={td}><button type="button" className="text-sky-700 underline dark:text-sky-400" onClick={() => openAccount(r.code, 'income')}>{r.nameAr}</button></td><td className={numTd}>{fmt(r.amountMinor)}</td></tr>)}
                    <tr className="font-bold"><td className={td} colSpan={2}>{totalLabel}</td><td className={numTd}>{fmt(total)}</td></tr>
                    {title === 'التكاليف المباشرة (تكلفة الإيراد)' && <tr className="font-bold"><td className={td} colSpan={2}>مجمل الربح</td><td className={numTd}>{fmt(inc.grossProfitMinor)}</td></tr>}
                  </Fragment>
                ))}
                <tr className="font-black"><td className={td} colSpan={2}>{inc.netProfitMinor >= 0 ? 'صافي الربح' : 'صافي الخسارة'}</td><td className={numTd}>{fmt(Math.abs(inc.netProfitMinor))}</td></tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* المركز المالي المقارن: التصنيف اليدوي لا يغير الدفتر. */}
      {reportId === 'balance_sheet' && <FinancialPositionReview key={activeBranchId ?? 'all'} journal={journal} asOf={p.to} names={extraNames} cur={cur} companyName={companyName} scopeLabel={scopeLabel} scopeWarning={scopeWarning} />}

      {/* ─── دفتر الأستاذ ─── */}
      {gl && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden overflow-x-auto">
          {returnReport && <button type="button" className="m-3 text-xs text-sky-700 underline" onClick={() => { setReportId(returnReport); setReturnReport(null) }}>العودة إلى {returnReport === 'income' ? 'قائمة الدخل' : 'ميزان المراجعة'}</button>}
          <p className="px-4 text-xs text-amber-700">حركة الدفتر الخام تشمل قيود الافتتاح والإقفال وعواكسها؛ قد تختلف عن حركة الأداء المستبعدة من قائمة الدخل.</p>
          <div className="px-4 py-2 bg-slate-50 dark:bg-slate-800/50 flex flex-wrap gap-4 text-[11.5px] font-bold">
            <span>📒 {gl.accountCode} — {gl.accountName}</span>
            <span className="text-slate-400">رصيد أول الفترة: <b className="text-slate-600 dark:text-slate-300 tabular-nums">{fmt(gl.openingMinor)}</b></span>
            <span className="text-slate-400">رصيد آخر الفترة: <b className="text-slate-600 dark:text-slate-300 tabular-nums">{fmt(gl.closingMinor)}</b></span>
          </div>
          <table className="w-full">
            <thead className="bg-slate-50 dark:bg-slate-800/50"><tr><th className={th}>التاريخ</th><th className={th}>قيد</th><th className={th}>البيان</th><th className={th}>مدين</th><th className={th}>دائن</th><th className={th}>الرصيد</th></tr></thead>
            <tbody>
              {gl.rows.length === 0 && <tr><td colSpan={6} className="p-8 text-center text-slate-400 text-[12px]">لا حركات على الحساب في الفترة</td></tr>}
              {gl.rows.map((r, i) => (
                <tr key={i} className={rowB}>
                  <td className={`${td} text-slate-400`} dir="ltr">{r.date.slice(0, 10)}</td>
                  <td className={`${td} font-mono text-slate-400`} dir="ltr">#{r.entryNumber}</td>
                  <td className={td}>{r.description}</td>
                  <td className={numTd}>{r.debitMinor ? fmt(r.debitMinor) : '—'}</td>
                  <td className={numTd}>{r.creditMinor ? fmt(r.creditMinor) : '—'}</td>
                  <td className={`${numTd} ${r.balanceMinor < 0 ? 'text-rose-500' : ''}`}>{fmt(r.balanceMinor)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* ─── التدفق النقدي ─── */}
      {cf && (
        <div className="space-y-3">
          <p className="text-xs text-amber-700">{CF_NOTICE}</p>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 text-center">
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50"><div className="text-[10px] text-slate-400">نقدية أول الفترة</div><div className="font-black tabular-nums">{fmt(cf.openingCashMinor)}</div></div>
            <div className="p-3 rounded-xl bg-amber-500/5"><div className="text-[10px] text-slate-400">افتتاحيات داخل الفترة</div><div className="font-black text-amber-600 tabular-nums">{fmt(cf.openingBalanceAdjustmentsMinor)}</div></div>
            <div className="p-3 rounded-xl bg-emerald-500/5"><div className="text-[10px] text-slate-400">إجمالي المقبوضات</div><div className="font-black text-emerald-600 tabular-nums">{fmt(cf.totalInMinor)}</div></div>
            <div className="p-3 rounded-xl bg-rose-500/5"><div className="text-[10px] text-slate-400">إجمالي المدفوعات</div><div className="font-black text-rose-600 tabular-nums">{fmt(cf.totalOutMinor)}</div></div>
            <div className="p-3 rounded-xl bg-sky-500/5"><div className="text-[10px] text-slate-400">نقدية آخر الفترة</div><div className="font-black text-sky-600 tabular-nums">{fmt(cf.closingCashMinor)}</div></div>
          </div>
          {/* صافي التدفقات حسب النشاط — IAS 7 (المقارنة العالمية: QuickBooks/Xero) */}
          <div className="grid grid-cols-3 gap-3 text-center">
            <div className="p-3 rounded-xl border border-emerald-500/15 bg-emerald-500/5"><div className="text-[10px] text-slate-400 font-bold">صافي التشغيلي</div><div className={`font-black tabular-nums ${cf.operatingNetMinor >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>{fmt(cf.operatingNetMinor)}</div></div>
            <div className="p-3 rounded-xl border border-violet-500/15 bg-violet-500/5"><div className="text-[10px] text-slate-400 font-bold">صافي الاستثماري</div><div className={`font-black tabular-nums ${cf.investingNetMinor >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>{fmt(cf.investingNetMinor)}</div></div>
            <div className="p-3 rounded-xl border border-amber-500/15 bg-amber-500/5"><div className="text-[10px] text-slate-400 font-bold">صافي التمويلي</div><div className={`font-black tabular-nums ${cf.financingNetMinor >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>{fmt(cf.financingNetMinor)}</div></div>
          </div>
          <div className="grid md:grid-cols-2 gap-4">
            <div className="rounded-xl border border-emerald-500/20 overflow-hidden">
              <div className="px-4 py-2 bg-emerald-500/5 font-black text-[12px] text-emerald-600">تدفقات داخلة</div>
              {cf.inflows.length === 0 && <div className="p-4 text-center text-slate-400 text-[12px]">لا مقبوضات</div>}
              {cf.inflows.map((r, i) => <div key={i} className={`flex justify-between px-4 py-2 ${rowB} text-[12.5px]`}><span>{r.label} <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-400 font-bold">{CF_ACTIVITY_LABELS[r.activity]}</span></span><b className="text-emerald-600 tabular-nums">{fmt(r.amountMinor)}</b></div>)}
            </div>
            <div className="rounded-xl border border-rose-500/20 overflow-hidden">
              <div className="px-4 py-2 bg-rose-500/5 font-black text-[12px] text-rose-600">تدفقات خارجة</div>
              {cf.outflows.length === 0 && <div className="p-4 text-center text-slate-400 text-[12px]">لا مدفوعات</div>}
              {cf.outflows.map((r, i) => <div key={i} className={`flex justify-between px-4 py-2 ${rowB} text-[12.5px]`}><span>{r.label} <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-400 font-bold">{CF_ACTIVITY_LABELS[r.activity]}</span></span><b className="text-rose-600 tabular-nums">{fmt(r.amountMinor)}</b></div>)}
            </div>
          </div>
        </div>
      )}

      {/* ─── تقرير الضريبة ─── */}
      {vat && (
        <div className="space-y-3">
        <p className="text-xs text-amber-700">{VAT_NOTICE}</p>
        <div className="grid sm:grid-cols-3 lg:grid-cols-5 gap-3 text-center">
          <div className="p-4 rounded-xl bg-emerald-500/5 border border-emerald-500/15"><div className="text-[11px] text-slate-400 font-bold">ضريبة المخرجات (مبيعات ومرتجعاتها)</div><div className="font-black text-xl mt-1 text-emerald-600 tabular-nums">{fmt(vat.outputVatMinor)}</div></div>
          <div className="p-4 rounded-xl bg-sky-500/5 border border-sky-500/15"><div className="text-[11px] text-slate-400 font-bold">ضريبة المدخلات (المصادر المصنفة ومرتجعاتها)</div><div className="font-black text-xl mt-1 text-sky-600 tabular-nums">{fmt(vat.inputVatMinor)}</div></div>
          <div className={`p-4 rounded-xl border ${vat.netDueMinor >= 0 ? 'bg-rose-500/5 border-rose-500/15' : 'bg-emerald-500/5 border-emerald-500/15'}`}>
            <div className="text-[11px] text-slate-400 font-bold">{vat.netDueMinor >= 0 ? 'صافي الحركة الدفترية الموجب' : 'صافي الحركة الدفترية السالب'}</div>
            <div className={`font-black text-xl mt-1 tabular-nums ${vat.netDueMinor >= 0 ? 'text-rose-600' : 'text-emerald-600'}`}>{fmt(Math.abs(vat.netDueMinor))}</div>
          </div>
          <div className="p-4 rounded-xl bg-violet-500/5 border border-violet-500/15"><div className="text-[11px] text-slate-400 font-bold">تسويات مصنفة كسداد / استرداد</div><div className="font-black text-xl mt-1 text-violet-600 tabular-nums">{fmt(vat.settledMinor)}</div></div>
          <div className={`p-4 rounded-xl border ${vat.remainingMinor > 0 ? 'bg-amber-500/5 border-amber-500/15' : 'bg-emerald-500/5 border-emerald-500/15'}`}>
            <div className="text-[11px] text-slate-400 font-bold">{vat.remainingMinor >= 0 ? 'صافي الحركة بعد التسويات موجب' : 'صافي الحركة بعد التسويات سالب'}</div>
            <div className={`font-black text-xl mt-1 tabular-nums ${vat.remainingMinor > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>{fmt(Math.abs(vat.remainingMinor))}</div>
          </div>
        </div>
        {hasVatReconciliation(vat) && (
          /* تسوية حساب الضريبة مع الدفتر — البند 7: الرصيد الوارد من الأرصدة الافتتاحية التزام حقيقي لا يدخل
             إقرار الفترة، لكنه كان يختفي فيرى المالك «المتبقي صفراً» والحساب دائن */
          <div className="rounded-xl border border-amber-500/25 bg-amber-500/[0.04] p-3" data-testid="vat-reconciliation">
            <div className="text-[11.5px] font-black text-amber-700 dark:text-amber-400 mb-2">تسوية حساب الضريبة مع الدفتر — الرصيد الوارد من الأرصدة الافتتاحية لا يدخل إقرار الفترة</div>
            <table className="w-full text-[12px]">
              <tbody>
                {vatReconciliationRows(vat).map((r) => (
                  <tr key={r.key} className={r.total ? 'border-t border-amber-500/20 font-black' : ''} data-testid={`vat-reconciliation-row-${r.key}`}>
                    <td className="py-1 text-slate-600 dark:text-slate-300">{r.labelAr}{r.total ? ` (${vatSignLabel(r.amountMinor)})` : ''}</td>
                    <td className={`py-1 text-left tabular-nums ${r.total ? (r.amountMinor > 0 ? 'text-rose-600' : r.amountMinor < 0 ? 'text-emerald-600' : 'text-slate-500') : 'text-slate-700 dark:text-slate-200'}`}>{fmt(r.amountMinor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {/* تفصيل المصادر المكوِّنة لكل بند — مطابقة البنود مع الدفتر تكشف التصنيف الخاطئ بدل إخفائه في الصافي */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-4 py-2 bg-slate-50 dark:bg-slate-900 flex items-center justify-between">
            <div className="text-[12px] font-black text-slate-500">تفصيل المصادر المكوِّنة للبنود</div>
            <div className="flex gap-1">
              <button type="button" className={`${inputCls} !py-0.5 !px-2 text-[11px]`} onClick={() => setOpenVatBox(null)}>طي الكل</button>
              {VAT_BOX_ORDER.filter((b) => vat.rows.some((r) => r.box === b)).map((b) => (
                <button key={b} type="button" className={`${inputCls} !py-0.5 !px-2 text-[11px] ${openVatBox === b ? 'font-black' : ''}`} onClick={() => setOpenVatBox(openVatBox === b ? null : b)}>{VAT_BOX_LABELS[b]}</button>
              ))}
            </div>
          </div>
          <div className="overflow-x-auto">
          <table className="w-full">
            <thead><tr className="border-b border-slate-100 dark:border-slate-800"><th className={`${th} w-16`}>#</th><th className={th}>المصدر</th><th className={`${th} w-16`}>قيود</th><th className={`${th} text-left`}>مدين 2102</th><th className={`${th} text-left`}>دائن 2102</th><th className={`${th} text-left`}>مخرجات</th><th className={`${th} text-left`}>مدخلات</th><th className={`${th} text-left`}>تسوية</th></tr></thead>
            <tbody>
            {VAT_BOX_ORDER.map((b) => {
              const boxRows = vat.rows.filter((r) => r.box === b)
              if (boxRows.length === 0) return null
              const open = openVatBox === null || openVatBox === b
              const sum = boxRows.reduce((acc, r) => ({ d: acc.d + r.debitMinor, c: acc.c + r.creditMinor, o: acc.o + r.outputMinor, i: acc.i + r.inputMinor, s: acc.s + r.settledMinor, n: acc.n + r.entries }), { d: 0, c: 0, o: 0, i: 0, s: 0, n: 0 })
              return (
                <Fragment key={b}>
                  <tr className="bg-slate-50/70 dark:bg-slate-900/40 cursor-pointer" onClick={() => setOpenVatBox(open ? null : b)}>
                    <td className={`${td} text-slate-400`}>{open ? '▾' : '▸'}</td>
                    <td className={`${td} font-black`}>{VAT_BOX_LABELS[b]} <span className="text-[10px] font-normal text-slate-400">— {VAT_BOX_HINTS[b]}</span></td>
                    <td className={`${numTd} text-center`}>{sum.n}</td>
                    <td className={`${numTd} text-left`}>{fmt(sum.d)}</td>
                    <td className={`${numTd} text-left`}>{fmt(sum.c)}</td>
                    <td className={`${numTd} text-left`}>{fmt(sum.o)}</td>
                    <td className={`${numTd} text-left`}>{fmt(sum.i)}</td>
                    <td className={`${numTd} text-left`}>{fmt(sum.s)}</td>
                  </tr>
                  {open && boxRows.map((r, i) => (
                    <tr key={`${b}-${i}`} className={rowB}>
                      <td className={`${td} text-slate-300`}>{i + 1}</td>
                      <td className={td}>{r.label}{r.sourceType ? <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-400 font-mono mr-1" dir="ltr">{r.sourceType}</span> : null}</td>
                      <td className={`${numTd} text-center`}>{r.entries}</td>
                      <td className={`${numTd} text-left`}>{fmt(r.debitMinor)}</td>
                      <td className={`${numTd} text-left`}>{fmt(r.creditMinor)}</td>
                      <td className={`${numTd} text-left`}>{fmt(r.outputMinor)}</td>
                      <td className={`${numTd} text-left`}>{fmt(r.inputMinor)}</td>
                      <td className={`${numTd} text-left`}>{fmt(r.settledMinor)}</td>
                    </tr>
                  ))}
                </Fragment>
              )
            })}
            </tbody>
          </table>
          </div>
        </div>
        {vatEvidence && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-4 py-2 bg-slate-50 dark:bg-slate-900 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-[12px] font-black text-slate-500">مراجعة أدلة خصم ضريبة المدخلات — من السجلات فقط</div>
                <div className="text-[10.5px] text-slate-400 leading-4">يقرأ النظام ما يحفظه فعلاً (مرجع فاتورة المورد/المستند الضريبي والرقم الضريبي للمورد) لكل قيد أسهم في المدخلات، ويُعلّم ما ينقص بسبب صريح. لا يحذف مبلغاً ولا يختلق مرجعاً؛ القرار للمختص بالمستندات.</div>
              </div>
              <div className="flex gap-2 text-[11px]">
                <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-bold">موثّق {fmt(vatEvidence.documentedMinor)}</span>
                <span className="px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-700 dark:text-amber-300 font-bold">يحتاج مراجعة {fmt(vatEvidence.needsReviewMinor)}</span>
                <span className="px-2 py-0.5 rounded-full bg-rose-500/10 text-rose-700 dark:text-rose-300 font-bold">غير قابل للتحقق {fmt(vatEvidence.unverifiableMinor)}</span>
                {vatEvidence.reductionsMinor !== 0 && <span className="px-2 py-0.5 rounded-full bg-slate-500/10 text-slate-600 dark:text-slate-300 font-bold">تخفيضات (مرتجعات/عواكس) {fmt(vatEvidence.reductionsMinor)}</span>}
              </div>
            </div>
            {vatEvidenceFlagged.length === 0 ? (
              <div className="p-4 text-center text-slate-400 text-[12px]">{vatEvidence.items.length === 0 ? 'لا ضريبة مدخلات في الفترة.' : 'كل بنود المدخلات تحمل مرجع مستند ورقماً ضريبياً للمورد كما حفظها النظام.'}</div>
            ) : (
              <div className="overflow-x-auto">
              <table className="w-full">
                <thead><tr className="border-b border-slate-100 dark:border-slate-800"><th className={`${th} w-24`}>التاريخ</th><th className={th}>المصدر</th><th className={`${th} w-16`}>قيد</th><th className={th}>مرجع محفوظ</th><th className={`${th} text-left`}>المدخلات</th><th className={th}>الحالة</th><th className={th}>الأسباب</th></tr></thead>
                <tbody>
                {vatEvidenceFlagged.map((i) => (
                  <tr key={i.entryId} className={rowB}>
                    <td className={`${td} tabular-nums`} dir="ltr">{i.date}</td>
                    <td className={td}>{i.label}{i.sourceType ? <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-400 font-mono mr-1" dir="ltr">{i.sourceType}</span> : null}</td>
                    <td className={`${numTd} text-center`}>#{i.entryId}</td>
                    <td className={`${td} font-mono text-[11px]`} dir="ltr">{i.documentReference ?? <span className="text-rose-500">— لا شيء محفوظ</span>}</td>
                    <td className={`${numTd} text-left`}>{fmt(i.inputMinor)}</td>
                    <td className={`${td} font-bold ${i.status === 'unverifiable' ? 'text-rose-600' : 'text-amber-700'}`}>{VAT_EVIDENCE_STATUS_LABELS[i.status]}</td>
                    <td className={`${td} text-[11.5px] leading-5`}>{i.reasons.map((r) => VAT_EVIDENCE_REASON_LABELS[r]).join(' · ')}</td>
                  </tr>
                ))}
                </tbody>
              </table>
              </div>
            )}
            {isSaudiVat && (
              <div className="px-4 py-3 border-t border-slate-100 dark:border-slate-800 bg-amber-50/40 dark:bg-amber-950/10">
                <div className="text-[11.5px] font-black text-amber-800 dark:text-amber-300 mb-1">قائمة مراجعة المختص — بنود ممنوعة من الخصم في السعودية (المادة 50 من اللائحة والاستخدام الخاص)</div>
                <div className="text-[10.5px] text-slate-500 leading-4 mb-2">النظام لا يعرف طبيعة المصروف من رمز الحساب فلا يطبّق المنع آلياً؛ راجع بنود المدخلات أعلاه على مستنداتها. القائمة للتنبيه وليست حصراً — النص الرسمي مقدم (دليل الهيئة لخصم ضريبة المدخلات، §5 و§7).</div>
                <ul className="grid sm:grid-cols-2 gap-x-4 gap-y-1 text-[11.5px] text-slate-700 dark:text-slate-300">
                  {SA_RESTRICTED_INPUT_TAX_REVIEW.map((c) => (<li key={c.code}><span className="font-bold">{c.label}</span> — {c.note}</li>))}
                </ul>
              </div>
            )}
          </div>
        )}
        </div>
      )}
    </div>
  )
}
